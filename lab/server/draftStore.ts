import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  checkDraft,
  freeDraftId,
  parseDraft,
  renameDraftId,
  type LabDraft,
  type LabRules,
} from '../shared/draft'
import { isSafeId } from '../shared/draftId'

/**
 * Drafts on disk, one folder per monster. Starters are tracked in git and never
 * written to; saving one puts a personal copy with the same id in the ignored
 * drafts folder, and that copy wins until it is deleted.
 */

export class DraftError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export interface DraftImages {
  readonly battle: Buffer
  readonly icon: Buffer
  readonly source?: Buffer
}

export interface DraftEntry {
  readonly draft: LabDraft
  readonly origin: 'starter' | 'personal'
  /** A personal copy of a starter goes back to the starter when deleted. */
  readonly hasStarter: boolean
  readonly hasSource: boolean
  readonly updatedAt: number
}

export interface DraftList {
  readonly entries: ReadonlyArray<DraftEntry>
  /** Saved folders that cannot be opened, and why. */
  readonly unreadable: ReadonlyArray<{ readonly id: string; readonly problem: string }>
}

export type ImageName = 'battle' | 'icon' | 'source'

const DRAFT_FILE = 'draft.json'
const SOURCE_TYPES = ['png', 'jpg', 'webp'] as const
type SourceType = (typeof SOURCE_TYPES)[number]

export function sniffImage(data: Buffer): SourceType | null {
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (data.length > 24 && data.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png'
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg'
  if (
    data.length > 12 &&
    data.toString('latin1', 0, 4) === 'RIFF' &&
    data.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'webp'
  }
  return null
}

function assertSpritePng(data: Buffer, size: number, label: string): void {
  const isRightSize =
    sniffImage(data) === 'png' && data.readUInt32BE(16) === size && data.readUInt32BE(20) === size
  if (!isRightSize) throw new DraftError(400, `The ${label} must be a ${size}x${size} PNG`)
}

async function exists(target: string): Promise<boolean> {
  return fs.access(target).then(
    () => true,
    () => false,
  )
}

export interface DraftStoreOptions {
  readonly startersDir: string
  readonly draftsDir: string
  readonly rules: LabRules
}

export class DraftStore {
  /** Writes run one at a time so two quick saves cannot tangle. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: DraftStoreOptions) {}

  async list(): Promise<DraftList> {
    const [starters, personal] = await Promise.all([
      this.idsIn(this.options.startersDir),
      this.idsIn(this.options.draftsDir),
    ])
    const ids = [...new Set([...starters, ...personal])].sort()
    const results = await Promise.all(
      ids.map((id) =>
        this.read(id).catch((error: unknown) => {
          // One damaged draft must not hide the others, or itself.
          if (error instanceof DraftError) return { id, problem: error.message }
          throw error
        }),
      ),
    )
    return {
      entries: results.filter((r) => 'draft' in r),
      unreadable: results.filter((r) => 'problem' in r),
    }
  }

  async read(id: string): Promise<DraftEntry> {
    const { dir, origin } = await this.locate(id)
    const file = path.join(dir, DRAFT_FILE)
    const raw: unknown = await fs
      .readFile(file, 'utf8')
      .then(JSON.parse)
      .catch(() => {
        throw new DraftError(500, `The saved file for "${id}" cannot be read`)
      })
    const checked = parseDraft(raw)
    if (!checked.ok) {
      throw new DraftError(500, `The saved draft "${id}" is broken: ${checked.problems.join('; ')}`)
    }
    if (checked.draft.species.speciesId !== id) {
      throw new DraftError(500, `The saved draft in "${id}" belongs to another monster`)
    }
    return {
      draft: checked.draft,
      origin,
      hasStarter: await exists(path.join(this.options.startersDir, id, DRAFT_FILE)),
      hasSource: (await this.findSource(dir)) !== null,
      updatedAt: (await fs.stat(file)).mtimeMs,
    }
  }

  async readImage(id: string, name: ImageName): Promise<{ data: Buffer; type: SourceType }> {
    const { dir } = await this.locate(id)
    const found =
      name === 'source' ? await this.findSource(dir) : { file: `${name}.png`, type: 'png' as const }
    if (!found) throw new DraftError(404, 'This draft has no original drawing saved')
    const target = path.join(dir, found.file)
    await this.assertNotLink(target)
    const data = await fs.readFile(target).catch(() => {
      throw new DraftError(404, 'Picture not found')
    })
    return { data, type: found.type }
  }

  /** Save to the personal folder. Without `images`, the current pictures are kept. */
  save(
    id: string,
    input: unknown,
    images?: DraftImages,
    options: { readonly createOnly?: boolean } = {},
  ): Promise<DraftEntry> {
    return this.exclusive(async () => {
      this.personalDir(id)
      const checked = checkDraft(this.options.rules, input)
      if (!checked.ok) throw new DraftError(400, checked.problems.join('; '))
      if (checked.draft.species.speciesId !== id) {
        throw new DraftError(400, 'The draft id does not match its address')
      }
      if (options.createOnly && (await this.isTaken(id))) {
        throw new DraftError(409, `A draft called "${id}" already exists`)
      }
      await this.write(checked.draft, images ?? (await this.currentImages(id)))
      return this.read(id)
    })
  }

  duplicate(id: string): Promise<DraftEntry> {
    return this.exclusive(async () => {
      const { draft } = await this.read(id)
      const taken = new Set([
        ...(await this.idsIn(this.options.startersDir)),
        ...(await this.idsIn(this.options.draftsDir)),
      ])
      const name = `${draft.species.name.slice(0, 19).trim()} copy`
      const newId = freeDraftId(this.options.rules, name, (candidate) => taken.has(candidate))
      await this.write(
        renameDraftId(this.options.rules, draft, newId, name),
        await this.currentImages(id),
      )
      return this.read(newId)
    })
  }

  remove(id: string): Promise<void> {
    return this.exclusive(async () => {
      const dir = this.personalDir(id)
      await this.assertNotLink(dir)
      if (!(await exists(dir))) {
        const isStarter = await exists(path.join(this.options.startersDir, id))
        throw isStarter
          ? new DraftError(403, 'Starter monsters cannot be deleted')
          : new DraftError(404, `There is no draft called "${id}"`)
      }
      await fs.rm(dir, { recursive: true })
    })
  }

  // ── Internals ──

  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** The only place an id becomes a path. */
  private folder(root: string, id: string): string {
    if (!isSafeId(id)) throw new DraftError(400, 'That is not a safe draft id')
    const dir = path.resolve(root, id)
    if (path.dirname(dir) !== path.resolve(root)) {
      throw new DraftError(400, 'That draft is outside the drafts folder')
    }
    return dir
  }

  private personalDir(id: string): string {
    return this.folder(this.options.draftsDir, id)
  }

  private async isTaken(id: string): Promise<boolean> {
    return (
      (await exists(this.personalDir(id))) ||
      (await exists(this.folder(this.options.startersDir, id)))
    )
  }

  /** A link could lead out of the drafts folder, so none is ever followed. */
  private async assertNotLink(target: string): Promise<void> {
    const stat = await fs.lstat(target).catch(() => null)
    if (stat?.isSymbolicLink()) throw new DraftError(400, 'Links are not allowed in drafts')
  }

  private async locate(id: string): Promise<{ dir: string; origin: DraftEntry['origin'] }> {
    const personal = this.personalDir(id)
    const starter = this.folder(this.options.startersDir, id)
    for (const [dir, origin] of [
      [personal, 'personal'],
      [starter, 'starter'],
    ] as const) {
      const file = path.join(dir, DRAFT_FILE)
      await this.assertNotLink(dir)
      await this.assertNotLink(file)
      if (await exists(file)) return { dir, origin }
    }
    throw new DraftError(404, `No saved draft was found for "${id}"`)
  }

  private async idsIn(root: string): Promise<ReadonlyArray<string>> {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return entries.filter((e) => e.isDirectory() && isSafeId(e.name)).map((e) => e.name)
  }

  private async findSource(dir: string): Promise<{ file: string; type: SourceType } | null> {
    for (const type of SOURCE_TYPES) {
      const file = `source.${type}`
      if (await exists(path.join(dir, file))) return { file, type }
    }
    return null
  }

  private async currentImages(id: string): Promise<DraftImages> {
    const located = await this.locate(id).catch(() => null)
    if (!located) throw new DraftError(400, 'A new monster needs a picture')
    const [battle, icon] = await Promise.all([
      this.readImage(id, 'battle'),
      this.readImage(id, 'icon'),
    ])
    const source = (await this.findSource(located.dir)) && (await this.readImage(id, 'source'))
    return { battle: battle.data, icon: icon.data, ...(source ? { source: source.data } : {}) }
  }

  /** Build the whole folder to one side, then swap it in, so a crash cannot half-save. */
  private async write(draft: LabDraft, images: DraftImages): Promise<void> {
    const dir = this.personalDir(draft.species.speciesId)
    assertSpritePng(images.battle, 128, 'battle picture')
    assertSpritePng(images.icon, 32, 'icon')
    const sourceType = images.source ? sniffImage(images.source) : null
    if (images.source && !sourceType) {
      throw new DraftError(400, 'The drawing must be a PNG, JPG or WebP picture')
    }

    await this.assertNotLink(dir)
    await fs.mkdir(this.options.draftsDir, { recursive: true })
    // The dot keeps these out of list(): it is not allowed in an id.
    const work = path.join(this.options.draftsDir, `.saving-${randomUUID()}`)
    const old = path.join(this.options.draftsDir, `.old-${randomUUID()}`)
    try {
      await fs.mkdir(work)
      await fs.writeFile(path.join(work, DRAFT_FILE), `${JSON.stringify(draft, null, 2)}\n`)
      await fs.writeFile(path.join(work, 'battle.png'), images.battle)
      await fs.writeFile(path.join(work, 'icon.png'), images.icon)
      if (images.source && sourceType) {
        await fs.writeFile(path.join(work, `source.${sourceType}`), images.source)
      }
      const replacing = await exists(dir)
      if (replacing) await fs.rename(dir, old)
      try {
        await fs.rename(work, dir)
      } catch (error) {
        if (replacing) await fs.rename(old, dir)
        throw error
      }
    } finally {
      await fs.rm(work, { recursive: true, force: true })
    }
    await fs.rm(old, { recursive: true, force: true })
  }
}
