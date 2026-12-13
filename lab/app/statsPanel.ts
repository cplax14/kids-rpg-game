import { ELEMENT_COLORS } from '../../src/config/spriteMapping'
import { MonsterElementSchema } from '../../src/models/schemas'
import type { LabDraft, LabRules } from '../shared/draft'
import {
  fitStatsToPool,
  isInRange,
  LAB_RARITIES,
  LAB_STATS,
  moveStat,
  STAT_LABELS,
  statsToNotches,
  totalNotches,
  type LabRarity,
  type LabStat,
  type StatBlock,
} from '../shared/statRules'
import { h } from './dom'

export const ELEMENTS = MonsterElementSchema.options

export function elementColor(element: string): string {
  return `#${(ELEMENT_COLORS[element] ?? 0x9e9e9e).toString(16).padStart(6, '0')}`
}

export function elementChip(element: string): HTMLElement {
  return h(
    'span',
    { className: 'element' },
    h('span', { className: 'swatch', style: `background:${elementColor(element)}` }),
    element,
  )
}

/** Element, strength and stat sliders for one draft. */
export function createStatsPanel(
  rules: LabRules,
  draft: LabDraft,
  onChange: (species: Partial<LabDraft['species']>) => void,
): HTMLElement {
  let rarity: LabRarity = draft.species.rarity
  let block: StatBlock = draft.species

  const left = h('strong', { className: 'points' })
  const leftNote = h('span', { className: 'hint' })
  const rows = new Map<
    LabStat,
    { row: HTMLElement; input: HTMLInputElement; value: HTMLElement; problem: HTMLElement }
  >()

  function show(): void {
    const notches = statsToNotches(rules.stats.ranges, block.baseStats)
    const remaining = rules.stats.pools[rarity] - totalNotches(notches)
    left.textContent = String(Math.abs(remaining))
    leftNote.textContent =
      remaining < 0
        ? `${remaining === -1 ? 'point' : 'points'} too many. Lower some sliders.`
        : remaining === 0
          ? 'points left. To raise one slider, lower another first.'
          : remaining === 1
            ? 'point left to spend'
            : 'points left to spend'
    left.classList.toggle('problem', remaining < 0)
    for (const [stat, { row, input, value, problem }] of rows) {
      const range = rules.stats.ranges[stat]
      const actual = block.baseStats[stat]
      const isWrong = !isInRange(range, actual)
      input.value = String(notches[stat])
      value.textContent = String(actual)
      row.classList.toggle('wrong', isWrong)
      problem.hidden = !isWrong
      problem.textContent =
        actual > range.max
          ? `Too high. The most is ${range.max}. Move the slider to fix it.`
          : `Too low. The least is ${range.min}. Move the slider to fix it.`
    }
  }

  function move(stat: LabStat, wanted: number): void {
    const next = moveStat(rules.stats, rarity, block, stat, wanted)
    const hasMoved = next !== block
    block = next
    show()
    if (hasMoved) onChange({ baseStats: block.baseStats, statGrowth: block.statGrowth })
  }

  function pickRarity(next: LabRarity): void {
    rarity = next
    block = fitStatsToPool(rules.stats, rarity, block)
    show()
    onChange({
      rarity,
      baseStats: block.baseStats,
      statGrowth: block.statGrowth,
      captureBaseDifficulty: rules.stats.captureDifficulty[rarity],
    })
  }

  const sliders = LAB_STATS.map((stat) => {
    const [name, help] = STAT_LABELS[stat]
    const value = h('output', {})
    const input = h('input', {
      type: 'range',
      min: '0',
      max: String(rules.stats.ranges[stat].notches),
      step: '1',
      'aria-label': name,
      oninput: () => move(stat, Number(input.value)),
    })
    const problem = h('small', { className: 'problem' })
    const row = h(
      'label',
      { className: 'stat', title: help },
      h('span', {}, name),
      input,
      value,
      problem,
    )
    rows.set(stat, { row, input, value, problem })
    return row
  })

  const choice = (
    group: string,
    value: string,
    checked: boolean,
    content: Node | string,
    onPick: () => void,
  ) =>
    h(
      'label',
      { className: 'choice' },
      h('input', { type: 'radio', name: group, value, checked, onchange: onPick }),
      content,
    )

  show()

  return h(
    'div',
    {},
    h(
      'fieldset',
      { className: 'choices' },
      h('legend', {}, 'Element'),
      ...ELEMENTS.map((element) =>
        choice('element', element, element === draft.species.element, elementChip(element), () =>
          onChange({ element }),
        ),
      ),
    ),
    h(
      'fieldset',
      { className: 'choices' },
      h('legend', {}, 'How rare is it? Rarer monsters get more points.'),
      ...LAB_RARITIES.map((name) =>
        choice('rarity', name, name === rarity, `${name} (${rules.stats.pools[name]} points)`, () =>
          pickRarity(name),
        ),
      ),
    ),
    h('p', { className: 'pool', 'aria-live': 'polite' }, left, ' ', leftNote),
    h('div', { className: 'stats' }, ...sliders),
  )
}
