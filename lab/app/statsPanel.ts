import { ELEMENT_COLORS } from '../../src/config/spriteMapping'
import { MonsterElementSchema } from '../../src/models/schemas'
import type { LabDraft, LabRules } from '../shared/draft'
import {
  fitToPool,
  growthFor,
  LAB_RARITIES,
  LAB_STATS,
  notchesToStats,
  setNotch,
  statsToNotches,
  totalNotches,
  type LabRarity,
  type LabStat,
  type StatNotches,
} from '../shared/statRules'
import { h } from './dom'

export const ELEMENTS = MonsterElementSchema.options

const STAT_LABELS: Readonly<Record<LabStat, readonly [name: string, help: string]>> = {
  maxHp: ['Health', 'How many hits it can take'],
  maxMp: ['Magic power', 'Pays for attacks that cost magic'],
  attack: ['Attack', 'Makes physical attacks stronger'],
  defense: ['Defense', 'Blocks physical attacks'],
  magicAttack: ['Magic attack', 'Makes magical attacks stronger'],
  magicDefense: ['Magic defense', 'Blocks magical attacks'],
  speed: ['Speed', 'Goes first and runs away more easily'],
  luck: ['Luck', 'More critical hits'],
}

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
  let notches: StatNotches = statsToNotches(rules.stats.ranges, draft.species.baseStats)

  const left = h('strong', { className: 'points' })
  const leftNote = h('span', { className: 'hint' })
  const rows = new Map<LabStat, { input: HTMLInputElement; value: HTMLElement }>()

  function show(): void {
    const stats = notchesToStats(rules.stats, notches)
    const remaining = rules.stats.pools[rarity] - totalNotches(notches)
    left.textContent = String(remaining)
    leftNote.textContent =
      remaining > 0
        ? remaining === 1
          ? 'point left to spend'
          : 'points left to spend'
        : 'points left. To raise one slider, lower another first.'
    for (const [stat, row] of rows) {
      row.input.value = String(notches[stat])
      row.value.textContent = String(stats[stat])
    }
  }

  function apply(next: StatNotches): void {
    notches = next
    show()
    onChange({
      rarity,
      baseStats: notchesToStats(rules.stats, notches),
      statGrowth: growthFor(rules.stats, notches),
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
      oninput: () => apply(setNotch(rules.stats, rarity, notches, stat, Number(input.value))),
    })
    rows.set(stat, { input, value })
    return h('label', { className: 'stat', title: help }, h('span', {}, name), input, value)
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
        choice(
          'rarity',
          name,
          name === rarity,
          `${name} (${rules.stats.pools[name]} points)`,
          () => {
            rarity = name
            apply(fitToPool(rules.stats, rarity, notches))
          },
        ),
      ),
    ),
    h('p', { className: 'pool', 'aria-live': 'polite' }, left, ' ', leftNote),
    h('div', { className: 'stats' }, ...sliders),
  )
}
