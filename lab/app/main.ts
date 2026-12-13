import type { Ability, BossDefinition, Item, MonsterSpecies } from '../../src/models/types'
import { getMonsterBattleKey, MONSTER_ICON_NUMBERS } from '../../src/config/spriteMapping'
import {
  checkDraft,
  createDraft,
  createLabRules,
  draftAttacks,
  freeDraftId,
  limitProblems,
  MAX_NAME_LENGTH,
  renameDraftId,
  type LabDraft,
} from '../shared/draft'
import type { Fighter } from '../battle/setupBattle'
import type { FightResult } from '../battle/runFight'
import * as api from './api'
import { createAttacksPanel } from './attacksPanel'
import { ask, h, notify } from './dom'
import { createDrawingEditor } from './drawingEditor'
import {
  ACCEPT_ATTRIBUTE,
  blobToBase64,
  dataUrlToBase64,
  loadImage,
  placeholderSprites,
  readPicture,
  type SpriteUrls,
} from './pictures'
import { createStatsPanel, elementChip } from './statsPanel'

interface Workspace {
  readonly draft: LabDraft
  /** Null until the first save. */
  readonly entry: api.DraftEntry | null
  readonly sprites: SpriteUrls
  readonly source: Blob | null
  readonly hasNewPicture: boolean
  readonly isDirty: boolean
}

interface LabData {
  readonly species: ReadonlyArray<MonsterSpecies>
  readonly abilities: ReadonlyArray<Ability>
  readonly items: ReadonlyArray<Item>
  readonly bosses: ReadonlyArray<BossDefinition>
}

/** Shown beside the new sprite so its size and style can be compared. */
const COMPARE_WITH = ['toughchunkice', 'flamepup', 'chimeradrake']
const FIGHT_LEVELS = [5, 10, 20, 30]

const FIGHT_RESULTS: Readonly<Record<FightResult, string>> = {
  victory: 'won the fight!',
  captured: 'caught the other monster! It was only practice, so it is free again.',
  defeat: 'lost this one. Try changing its stats or attacks.',
  fled: 'ran away safely.',
  stopped: 'is back in the lab.',
}

async function loadData(): Promise<LabData> {
  const read = async (name: string) => {
    const response = await fetch(`/assets/data/${name}.json`)
    if (!response.ok) throw new Error(`The game file ${name}.json could not be loaded`)
    return response.json()
  }
  const [species, abilities, items, bosses] = await Promise.all(
    ['monsters', 'abilities', 'items', 'bosses'].map(read),
  )
  return { species, abilities, items, bosses }
}

function gameSprite(speciesId: string): string {
  const icon = MONSTER_ICON_NUMBERS[speciesId]
  return getMonsterBattleKey(speciesId)
    ? `/assets/sprites/monsters/battle/Battle${icon}.png`
    : `/assets/sprites/monsters/Icon${icon}.png`
}

async function start(root: HTMLElement, arena: HTMLElement): Promise<void> {
  const data = await loadData()
  const rules = createLabRules(data.species, data.abilities, data.bosses)
  let { entries, unreadable } = await api.listDrafts()
  let work = openEntry(entries[0])
  let isBusy = false
  let opponentId = 'game:flamepup'
  let level = 10

  const roster = h('nav', { className: 'roster', 'aria-label': 'Monsters' })
  const steps = h('main', { className: 'steps' })
  const stage = h('aside', { className: 'stage' })
  root.replaceChildren(roster, steps, stage)

  // ── Workspace ──

  async function loadEntries(): Promise<void> {
    ;({ entries, unreadable } = await api.listDrafts())
  }

  function openEntry(entry: api.DraftEntry | undefined): Workspace {
    if (!entry) return newWorkspace()
    return {
      draft: entry.draft,
      entry,
      sprites: { battle: api.imageUrl(entry, 'battle'), icon: api.imageUrl(entry, 'icon') },
      source: null,
      hasNewPicture: false,
      isDirty: false,
    }
  }

  function newWorkspace(): Workspace {
    return {
      draft: createDraft(rules, 'New monster', isTaken),
      entry: null,
      sprites: placeholderSprites(),
      source: null,
      hasNewPicture: true,
      isDirty: false,
    }
  }

  function isTaken(id: string): boolean {
    return (
      entries.some((e) => e.draft.species.speciesId === id) || unreadable.some((u) => u.id === id)
    )
  }

  function update(next: Partial<Workspace>): void {
    work = { ...work, ...next, isDirty: true }
    renderStage()
    renderRoster()
  }

  function updateSpecies(species: Partial<LabDraft['species']>): void {
    update({ draft: { ...work.draft, species: { ...work.draft.species, ...species } } })
  }

  async function mayLeave(): Promise<boolean> {
    if (!work.isDirty) return true
    const answer = await ask<'save' | 'drop' | 'stay'>(
      `Save ${work.draft.species.name || 'this monster'} first?`,
      'You have changes that are not saved yet.',
      [
        { label: 'Save it', value: 'save', kind: 'main' },
        { label: 'Throw changes away', value: 'drop', kind: 'danger' },
        { label: 'Keep working', value: 'stay' },
      ],
      'stay',
    )
    if (answer === 'save') return save()
    return answer === 'drop'
  }

  async function show(next: Workspace): Promise<void> {
    work = next
    renderAll()
    steps.scrollTo({ top: 0 })
  }

  /** Run one action at a time, with the page locked so no edit is lost halfway. */
  async function attempt(action: () => Promise<void>): Promise<boolean> {
    if (isBusy) return false
    isBusy = true
    root.inert = true
    try {
      await action()
      return true
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Something went wrong', 'bad')
      return false
    } finally {
      isBusy = false
      root.inert = false
    }
  }

  // ── Actions ──

  function save(): Promise<boolean> {
    return attempt(async () => {
      const { draft, entry, sprites, source, hasNewPicture } = work
      if (!draft.species.name.trim()) throw new Error('Give your monster a name first')
      const check = checkDraft(rules, draft)
      if (!check.ok) throw new Error(`Not saved: ${check.problems.join('; ')}`)
      const saved = await api.saveDraft(check.draft, {
        createOnly: entry === null,
        images: hasNewPicture
          ? {
              battle: dataUrlToBase64(sprites.battle),
              icon: dataUrlToBase64(sprites.icon),
              ...(source ? { source: await blobToBase64(source) } : {}),
            }
          : undefined,
      })
      await loadEntries()
      work = openEntry(saved)
      renderAll()
      notify(`${saved.draft.species.name} is saved in the lab.`)
    })
  }

  async function remove(): Promise<void> {
    const { entry } = work
    if (!entry) return
    const { name, speciesId } = entry.draft.species
    const answer = await ask(
      entry.hasStarter ? `Go back to the starter ${name}?` : `Delete ${name}?`,
      entry.hasStarter
        ? 'Your changes to this monster will be gone for good.'
        : 'The monster and its drawing will be gone for good.',
      [
        { label: entry.hasStarter ? 'Go back' : 'Delete it', value: true, kind: 'danger' },
        { label: 'Keep it', value: false, kind: 'main' },
      ],
      false,
    )
    if (!answer) return
    await attempt(async () => {
      await api.deleteDraft(speciesId)
      await loadEntries()
      const same = entries.find((e) => e.draft.species.speciesId === speciesId)
      await show(openEntry(same ?? entries[0]))
      notify(entry.hasStarter ? `${name} is back to the starter.` : `${name} is deleted.`)
    })
  }

  async function duplicate(): Promise<void> {
    const id = work.draft.species.speciesId
    if (!(await mayLeave())) return
    await attempt(async () => {
      const copy = await api.duplicateDraft(id)
      await loadEntries()
      await show(openEntry(copy))
      notify(`Made ${copy.draft.species.name}.`)
    })
  }

  /** Put back the picture `before` had, keeping any other edits made since. */
  function restorePicture(before: Workspace): void {
    const { sprites, source, hasNewPicture } = before
    const draft = { ...work.draft, temporaryArt: before.draft.temporaryArt }
    const isDirty = before.isDirty || JSON.stringify(draft) !== JSON.stringify(before.draft)
    work = { ...work, draft, sprites, source, hasNewPicture, isDirty }
    renderStage()
    renderRoster()
  }

  async function importPicture(file: Blob, isReopened = false): Promise<void> {
    await attempt(async () => {
      const raster = await readPicture(file)
      const before = work
      const editor = createDrawingEditor(
        raster,
        isReopened,
        (sprites) =>
          sprites
            ? update({
                sprites,
                source: file,
                hasNewPicture: true,
                draft: { ...work.draft, temporaryArt: false },
              })
            : restorePicture(before),
        () => renderSteps(),
      )
      document.querySelector('#drawing')?.replaceChildren(editor)
    })
  }

  // ── Fight ──

  async function opponent(): Promise<Fighter> {
    const [kind, id] = opponentId.split(':')
    const entry = kind === 'lab' && entries.find((e) => e.draft.species.speciesId === id)
    if (entry) {
      return {
        species: entry.draft.species,
        attacks: draftAttacks(rules, entry.draft),
        image: await loadImage(api.imageUrl(entry, 'battle')),
      }
    }
    const species = data.species.find((s) => s.speciesId === id) ?? data.species[0]
    return { species }
  }

  async function fight(): Promise<void> {
    await attempt(async () => {
      const name = work.draft.species.name.trim() || 'Your monster'
      const [{ runFight }, rival, image] = await Promise.all([
        import('../battle/runFight'),
        opponent(),
        loadImage(work.sprites.battle),
      ])
      const ring = h('div', { className: 'ring' })
      let stop = () => {}
      arena.replaceChildren(
        ring,
        h(
          'button',
          { type: 'button', className: 'leave', onclick: () => stop() },
          'Back to the lab',
        ),
      )
      arena.hidden = false
      await new Promise<void>((done) => {
        stop = runFight({
          parent: ring,
          hero: {
            species: { ...work.draft.species, name },
            attacks: draftAttacks(rules, work.draft),
            image,
          },
          opponent: rival,
          level,
          data,
          onEnd: (result) => {
            arena.hidden = true
            arena.replaceChildren()
            notify(`${name} ${FIGHT_RESULTS[result]}`)
            done()
          },
        })
      })
    })
  }

  // ── Views ──

  function renderRoster(): void {
    const currentId = work.entry?.draft.species.speciesId
    const card = (entry: api.DraftEntry) => {
      const { speciesId, name } = entry.draft.species
      const isCurrent = speciesId === currentId
      return h(
        'button',
        {
          type: 'button',
          className: 'card',
          'aria-current': String(isCurrent),
          onclick: async () => {
            if (!isCurrent && (await mayLeave())) {
              const fresh = entries.find((e) => e.draft.species.speciesId === speciesId)
              void show(openEntry(fresh))
            }
          },
        },
        h('img', {
          src: isCurrent ? work.sprites.icon : api.imageUrl(entry, 'icon'),
          alt: '',
          width: 48,
          height: 48,
        }),
        h(
          'span',
          {},
          h('strong', {}, isCurrent ? work.draft.species.name || 'No name' : name),
          h(
            'small',
            {},
            isCurrent && work.isDirty
              ? 'not saved yet'
              : entry.origin === 'starter'
                ? 'starter'
                : 'saved',
          ),
          limitProblems(rules, isCurrent ? work.draft : entry.draft).length > 0 &&
            h('small', { className: 'problem' }, 'needs a fix'),
        ),
      )
    }
    roster.replaceChildren(
      h('h1', {}, 'Monster Lab'),
      h(
        'button',
        {
          type: 'button',
          className: 'main',
          onclick: async () => {
            if (await mayLeave()) void show(newWorkspace())
          },
        },
        'New monster',
      ),
      (work.entry === null &&
        h(
          'button',
          { type: 'button', className: 'card', 'aria-current': 'true' },
          h('img', { src: work.sprites.icon, alt: '', width: 48, height: 48 }),
          h(
            'span',
            {},
            h('strong', {}, work.draft.species.name || 'No name'),
            h('small', {}, 'not saved yet'),
          ),
        )) ||
        '',
      ...entries.map(card),
      ...unreadable.map(({ id, problem }) =>
        h(
          'div',
          { className: 'card', role: 'alert' },
          h(
            'span',
            {},
            h('strong', {}, id),
            h('small', { className: 'problem' }, `Cannot be opened. ${problem}`),
          ),
        ),
      ),
    )
  }

  function drawingStep(): HTMLElement {
    const input = h('input', {
      type: 'file',
      accept: ACCEPT_ATTRIBUTE,
      id: 'drawing-file',
      onchange: () => {
        const file = input.files?.[0]
        input.value = ''
        if (file) void importPicture(file)
      },
    })
    const entry = work.entry
    const reopen =
      work.source !== null
        ? () => importPicture(work.source as Blob, true)
        : entry?.hasSource
          ? async () => {
              const response = await fetch(api.imageUrl(entry, 'source'))
              if (response.ok) await importPicture(await response.blob(), true)
              else notify('The original drawing could not be loaded', 'bad')
            }
          : null

    return h(
      'section',
      {},
      h('h2', {}, h('span', { className: 'step' }, '1'), 'Add a drawing'),
      h(
        'div',
        { id: 'drawing' },
        h(
          'label',
          { className: 'drop' },
          input,
          h('strong', {}, 'Drop a picture here, or click to choose one'),
          h('span', { className: 'hint' }, 'PNG, JPG or WebP. A plain background works best.'),
        ),
        reopen &&
          h(
            'button',
            { type: 'button', onclick: () => void reopen() },
            'Clean up the drawing again',
          ),
      ),
      h('h3', {}, 'Next to monsters from the game'),
      h(
        'div',
        { className: 'compare' },
        h('img', { src: work.sprites.battle, alt: 'Your monster', id: 'compare-mine' }),
        ...COMPARE_WITH.map((id) =>
          h('img', {
            src: gameSprite(id),
            alt: data.species.find((s) => s.speciesId === id)?.name ?? id,
          }),
        ),
      ),
    )
  }

  function renderSteps(): void {
    const { draft } = work
    const name = h('input', {
      type: 'text',
      id: 'monster-name',
      maxLength: MAX_NAME_LENGTH,
      value: draft.species.name,
      oninput: () => {
        // Until the first save the id follows the name; after that it never changes.
        if (work.entry === null && name.value.trim()) {
          const id = freeDraftId(rules, name.value, isTaken)
          update({ draft: renameDraftId(rules, work.draft, id, name.value) })
        } else {
          updateSpecies({ name: name.value })
        }
      },
    })
    const about = h('textarea', {
      rows: 2,
      maxLength: 240,
      value: draft.species.description,
      oninput: () => updateSpecies({ description: about.value }),
    })

    steps.replaceChildren(
      drawingStep(),
      h(
        'section',
        {},
        h('h2', {}, h('span', { className: 'step' }, '2'), 'Name it and set its stats'),
        h('label', { className: 'field' }, h('span', {}, 'Name'), name),
        h('label', { className: 'field' }, h('span', {}, 'About it'), about),
        createStatsPanel(rules, draft, updateSpecies),
      ),
      h(
        'section',
        {},
        h('h2', {}, h('span', { className: 'step' }, '3'), 'Choose its attacks'),
        createAttacksPanel(
          rules,
          () => work.draft,
          (next) => update({ draft: next }),
        ),
      ),
    )
  }

  function opponentPicker(): HTMLElement {
    const bossIds = new Set(data.bosses.map((b) => b.speciesId))
    const ownId = work.draft.species.speciesId
    const option = (value: string, label: string) =>
      h('option', { value, selected: value === opponentId }, label)
    const gameOptions = (isBoss: boolean) =>
      data.species
        .filter((s) => bossIds.has(s.speciesId) === isBoss)
        .map((s) => option(`game:${s.speciesId}`, s.name))
    const labOptions = entries
      .filter((e) => e.draft.species.speciesId !== ownId)
      .map((e) => option(`lab:${e.draft.species.speciesId}`, e.draft.species.name))

    if (opponentId === `lab:${ownId}`) opponentId = 'game:flamepup'
    return h(
      'select',
      {
        id: 'opponent',
        onchange: (e: Event) => (opponentId = (e.target as HTMLSelectElement).value),
      },
      h('optgroup', { label: 'Game monsters' }, ...gameOptions(false)),
      h('optgroup', { label: 'Lab monsters' }, ...labOptions),
      h('optgroup', { label: 'Bosses (very strong)' }, ...gameOptions(true)),
    )
  }

  function renderStage(): void {
    const { draft, entry, sprites, isDirty } = work
    const limits = limitProblems(rules, draft)
    const compare = document.querySelector<HTMLImageElement>('#compare-mine')
    if (compare) compare.src = sprites.battle

    stage.replaceChildren(
      h(
        'div',
        { className: 'portrait' },
        h('img', { src: sprites.battle, alt: draft.species.name, width: 256, height: 256 }),
        draft.temporaryArt && h('span', { className: 'tag' }, 'Temporary art'),
      ),
      h('h2', {}, draft.species.name || 'No name'),
      h(
        'p',
        { className: 'facts' },
        elementChip(draft.species.element),
        ` ${draft.species.rarity} `,
        h('img', { src: sprites.icon, alt: 'Small icon', width: 32, height: 32 }),
      ),
      (limits.length > 0 &&
        h(
          'div',
          { className: 'limits', role: 'status' },
          h('p', { className: 'problem' }, "Does not fit the game's limits right now:"),
          h('ul', {}, ...limits.map((problem) => h('li', {}, problem))),
          h('p', { className: 'hint' }, 'Fix these before saving any changes.'),
        )) ||
        '',
      h(
        'div',
        { className: 'versus' },
        h('label', { className: 'field' }, h('span', {}, 'Fight against'), opponentPicker()),
        h(
          'label',
          { className: 'field' },
          h('span', {}, 'Both at level'),
          h(
            'select',
            {
              id: 'level',
              onchange: (e: Event) => (level = Number((e.target as HTMLSelectElement).value)),
            },
            ...FIGHT_LEVELS.map((n) => h('option', { value: n, selected: n === level }, String(n))),
          ),
        ),
        h(
          'button',
          { type: 'button', className: 'fight', id: 'fight', onclick: () => void fight() },
          'Fight!',
        ),
        h('p', { className: 'hint' }, 'Practice only. Your saved game is never touched.'),
      ),
      h(
        'div',
        { className: 'row' },
        h(
          'button',
          {
            type: 'button',
            className: 'main',
            id: 'save',
            disabled: !isDirty && entry !== null,
            onclick: () => void save(),
          },
          'Save to the lab',
        ),
        entry && h('button', { type: 'button', onclick: () => void duplicate() }, 'Make a copy'),
        entry?.origin === 'personal' &&
          h(
            'button',
            { type: 'button', className: 'danger', onclick: () => void remove() },
            entry.hasStarter ? 'Back to starter' : 'Delete',
          ),
      ),
    )
  }

  function renderAll(): void {
    renderRoster()
    renderSteps()
    renderStage()
  }

  // ── Whole-page events ──

  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    document.body.classList.add('dragging')
  })
  window.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) document.body.classList.remove('dragging')
  })
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    document.body.classList.remove('dragging')
    const file = event.dataTransfer?.files[0]
    if (file && arena.hidden) void importPicture(file)
  })
  window.addEventListener('beforeunload', (event) => {
    if (work.isDirty) event.preventDefault()
  })

  renderAll()
}

const root = document.querySelector<HTMLElement>('#lab')
const arena = document.querySelector<HTMLElement>('#arena')
if (root && arena) {
  start(root, arena).catch((error: unknown) => {
    root.textContent = error instanceof Error ? error.message : 'The lab could not start'
  })
}
