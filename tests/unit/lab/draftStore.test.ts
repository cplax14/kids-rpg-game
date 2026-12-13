import { mkdtempSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DraftStore, type DraftImages } from '../../../lab/server/draftStore'
import { API_PREFIX, createLabHandler, refusalFor } from '../../../lab/server/labApi'
import {
  createDraft,
  createLabRules,
  customAttackId,
  draftAttacks,
  limitProblems,
  withAttacks,
  type LabDraft,
} from '../../../lab/shared/draft'
import { buildAttack } from '../../../lab/shared/attackRules'
import { gameData, png, rules } from './fixtures'

// Every test works in its own temporary folder, never in the project's drafts.
let root: string
let store: DraftStore
let images: DraftImages
const blob = createDraft(rules, 'Blob', () => false)
const starter = createDraft(rules, 'Starter', () => false)

const draftsDir = () => path.join(root, 'drafts')
const startersDir = () => path.join(root, 'starters')
const readTree = async (dir: string): Promise<Record<string, string>> => {
  const files = await fs.readdir(dir, { recursive: true, withFileTypes: true })
  const entries = files
    .filter((file) => file.isFile())
    .map(async (file) => {
      const full = path.join(file.parentPath, file.name)
      return [path.relative(dir, full), (await fs.readFile(full)).toString('base64')] as const
    })
  return Object.fromEntries(await Promise.all(entries))
}

beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'monster-lab-'))
  images = { battle: await png(128), icon: await png(32) }
  const dir = path.join(startersDir(), 'starter')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'draft.json'), JSON.stringify(starter))
  await fs.writeFile(path.join(dir, 'battle.png'), images.battle)
  await fs.writeFile(path.join(dir, 'icon.png'), images.icon)
  store = new DraftStore({ startersDir: startersDir(), draftsDir: draftsDir(), rules })
})

afterEach(() => fs.rm(root, { recursive: true, force: true }))

describe('DraftStore', () => {
  it('saves, reloads, copies and deletes a draft', async () => {
    await store.save('blob', blob, { ...images, source: await png(300) })
    const entry = await store.read('blob')
    expect(entry).toMatchObject({ draft: blob, origin: 'personal', hasSource: true })

    const copy = await store.duplicate('blob')
    expect(copy.draft.species).toMatchObject({ speciesId: 'blob-copy', name: 'Blob copy' })
    expect(copy.hasSource).toBe(true)

    await store.remove('blob')
    expect((await store.list()).entries.map((e) => e.draft.species.speciesId)).toEqual([
      'blob-copy',
      'starter',
    ])
    expect((await fs.readdir(draftsDir())).sort()).toEqual(['blob-copy'])
  })

  it('never writes to a starter', async () => {
    const before = await readTree(startersDir())
    const edited: LabDraft = {
      ...starter,
      species: { ...starter.species, description: 'Changed' },
    }
    expect(await store.save('starter', edited)).toMatchObject({
      origin: 'personal',
      hasStarter: true,
      draft: { species: { description: 'Changed' } },
    })
    await store.remove('starter')
    expect((await store.read('starter')).draft).toEqual(starter)
    await expect(store.remove('starter')).rejects.toMatchObject({ status: 403 })
    expect(await readTree(startersDir())).toEqual(before)
  })

  it('swaps the picture and keeps everything else, or the other way round', async () => {
    await store.save('blob', blob, { ...images, source: await png(300) })
    const jpg = await sharp(await png(90))
      .jpeg()
      .toBuffer()
    const blue = { battle: await png(128, '#0000ff'), icon: await png(32, '#0000ff'), source: jpg }
    await store.save('blob', blob, blue)
    expect((await store.read('blob')).draft).toEqual(blob)
    expect((await store.readImage('blob', 'battle')).data).toEqual(blue.battle)
    expect((await store.readImage('blob', 'source')).type).toBe('jpg')
    expect((await fs.readdir(path.join(draftsDir(), 'blob'))).sort()).toEqual([
      'battle.png',
      'draft.json',
      'icon.png',
      'source.jpg',
    ])

    await store.save('blob', { ...blob, species: { ...blob.species, name: 'Bob' } })
    expect((await store.readImage('blob', 'battle')).data).toEqual(blue.battle)
  })

  it.each(['..', '../evil', '../../etc', 'a/b', '/etc', '.', '', 'A', 'blob\0', '.old-1'])(
    'refuses the unsafe id %j everywhere',
    async (id) => {
      const before = await readTree(root)
      const refused = { status: 400 }
      await expect(store.read(id)).rejects.toMatchObject(refused)
      await expect(store.readImage(id, 'battle')).rejects.toMatchObject(refused)
      await expect(store.save(id, blob, images)).rejects.toMatchObject(refused)
      await expect(store.duplicate(id)).rejects.toMatchObject(refused)
      await expect(store.remove(id)).rejects.toMatchObject(refused)
      expect(await readTree(root)).toEqual(before)
    },
  )

  it('does not follow links out of the drafts folder', async () => {
    const outside = path.join(root, 'outside')
    await fs.cp(path.join(startersDir(), 'starter'), outside, { recursive: true })
    await fs.mkdir(draftsDir())
    await fs.symlink(outside, path.join(draftsDir(), 'blob'))
    const before = await readTree(outside)
    await expect(store.read('blob')).rejects.toMatchObject({ status: 400 })
    await expect(store.save('blob', blob, images)).rejects.toMatchObject({ status: 400 })
    await expect(store.remove('blob')).rejects.toMatchObject({ status: 400 })
    expect(await readTree(outside)).toEqual(before)
  })

  it('refuses bad drafts and bad pictures without leaving anything behind', async () => {
    const bad = { status: 400 }
    const text = Buffer.from('<svg onload="alert(1)"></svg>')
    await expect(store.save('blob', { hello: 1 }, images)).rejects.toMatchObject(bad)
    await expect(store.save('other', blob, images)).rejects.toMatchObject(bad)
    await expect(store.save('blob', blob)).rejects.toMatchObject(bad)
    await expect(
      store.save('blob', blob, { ...images, battle: await png(64) }),
    ).rejects.toMatchObject(bad)
    await expect(store.save('blob', blob, { ...images, source: text })).rejects.toMatchObject(bad)
    expect(await fs.readdir(draftsDir()).catch(() => [])).toEqual([])
  })

  it('does not replace a draft when asked to make a new one', async () => {
    await store.save('blob', blob, images, { createOnly: true })
    await expect(store.save('blob', blob, images, { createOnly: true })).rejects.toMatchObject({
      status: 409,
    })
    await expect(
      store.save('starter', starter, images, { createOnly: true }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it.each([
    ['damaged', '{oops', 'cannot be read'],
    ['missing parts', JSON.stringify({ ...blob, species: { name: 'Blob' } }), 'species.speciesId'],
    ['another monster', JSON.stringify(starter), 'belongs to another monster'],
    [
      'an unsafe id',
      JSON.stringify({ ...blob, species: { ...blob.species, spriteKey: '../evil' } }),
      'is not a safe id',
    ],
  ])('reports a draft file that is %s and still lists the rest', async (_name, file, problem) => {
    await store.save('blob', blob, images)
    await fs.writeFile(path.join(draftsDir(), 'blob/draft.json'), file)
    const { entries, unreadable } = await store.list()
    expect(entries.map((e) => e.draft.species.speciesId)).toEqual(['starter'])
    expect(unreadable).toEqual([{ id: 'blob', problem: expect.stringContaining(problem) }])
  })

  it('keeps every saved draft when the game data changes, and says what no longer fits', async () => {
    const quake = buildAttack(rules.attacks, {
      abilityId: customAttackId(rules, 'blob', 'Quake', new Set()),
      name: 'Quake',
      element: 'earth',
      type: 'physical',
      power: 75,
    })
    const draft = withAttacks(rules, blob, [...draftAttacks(rules, blob), quake])
    await store.save('blob', draft, images)

    const changedRules = createLabRules(
      gameData.species.map((s) => ({
        ...s,
        baseStats: { ...s.baseStats, maxHp: s.baseStats.maxHp + 500 },
      })),
      gameData.abilities.map((a) => ({ ...a, mpCost: a.mpCost + 3 })),
      gameData.bosses,
    )
    const later = new DraftStore({
      startersDir: startersDir(),
      draftsDir: draftsDir(),
      rules: changedRules,
    })

    const { entries, unreadable } = await later.list()
    expect(unreadable).toEqual([])
    expect(entries.map((e) => e.draft)).toEqual([draft, starter])
    const problems = limitProblems(changedRules, entries[0].draft).join('; ')
    expect(problems).toMatch(/Health must be between \d+ and \d+, not \d+/)
    expect(problems).toContain(`magic cost is ${quake.mpCost}, should be ${quake.mpCost + 3}`)

    await expect(later.save('blob', draft)).rejects.toMatchObject({ status: 400 })
    expect((await later.duplicate('blob')).draft.species.speciesId).toBe('blob-copy')
  })

  it('keeps a draft listed after its monster and attacks join the game', async () => {
    const zap = buildAttack(rules.attacks, {
      abilityId: customAttackId(rules, 'starter', 'Zap', new Set()),
      name: 'Zap',
      element: 'wind',
      type: 'magical',
      power: 60,
    })
    const draft = withAttacks(rules, starter, [...draftAttacks(rules, starter), zap])
    await fs.writeFile(path.join(startersDir(), 'starter/draft.json'), JSON.stringify(draft))
    const approved = createLabRules(
      [...gameData.species, draft.species],
      [...gameData.abilities, ...draft.customAbilities],
      gameData.bosses,
    )
    const later = new DraftStore({
      startersDir: startersDir(),
      draftsDir: draftsDir(),
      rules: approved,
    })
    const { entries, unreadable } = await later.list()
    expect(unreadable).toEqual([])
    expect(entries.map((e) => e.draft)).toEqual([draft])
    const problems = limitProblems(approved, entries[0].draft)
    expect(problems).toContain('"starter" is already a monster in the game')
    expect(problems).toContain('attack "starter-zap" is already in the game')
  })
})

describe('refusalFor', () => {
  const host = '127.0.0.1:3100'
  const origin = `http://${host}`

  it('lets the lab page read and write', () => {
    expect(refusalFor({ method: 'GET', headers: { host } })).toBeNull()
    expect(
      refusalFor({ method: 'PUT', headers: { host, origin, 'sec-fetch-site': 'same-origin' } }),
    ).toBeNull()
  })

  it.each([
    ['another website', 'GET', { host, origin: 'https://evil.example' }],
    ['another port on this computer', 'PUT', { host, origin: 'http://127.0.0.1:3000' }],
    ['a sandboxed page', 'PUT', { host, origin: 'null' }],
    ['a cross-site image tag', 'GET', { host, 'sec-fetch-site': 'cross-site' }],
    ['a name pointed at this computer', 'GET', { host: 'evil.example:3100' }],
    ['a change with no origin', 'DELETE', { host }],
  ])('refuses %s', (_name, method, headers) => {
    expect(refusalFor({ method, headers })).not.toBeNull()
  })
})

describe('the endpoint', () => {
  let server: Server
  let base: string

  beforeEach(async () => {
    const handle = createLabHandler(store)
    server = createServer((req, res) => void handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(() => new Promise((resolve) => server.close(resolve)))

  const send = (method: string, url: string, body?: unknown, headers = {}) =>
    fetch(`${base}${API_PREFIX}${url}`, {
      method,
      headers: { Origin: base, 'Content-Type': 'application/json', ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  it('saves a draft and serves its picture', async () => {
    const encoded = {
      battle: images.battle.toString('base64'),
      icon: images.icon.toString('base64'),
    }
    const saved = await send('PUT', '/blob', { draft: blob, images: encoded })
    expect(saved.status).toBe(200)
    const picture = await send('GET', '/blob/battle')
    expect(picture.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await picture.arrayBuffer())).toEqual(images.battle)
  })

  it('refuses encoded paths, other websites and other content types', async () => {
    const before = await readTree(root)
    expect((await send('DELETE', '/..%2fstarters')).status).toBe(400)
    expect((await send('GET', '/%zz')).status).toBe(400)
    expect(
      (await send('DELETE', '/starter', undefined, { Origin: 'http://evil.example' })).status,
    ).toBe(403)
    expect(
      (await send('PUT', '/blob', { draft: blob }, { 'Content-Type': 'text/plain' })).status,
    ).toBe(415)
    expect(await readTree(root)).toEqual(before)
  })
})
