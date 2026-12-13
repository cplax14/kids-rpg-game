import type { CharacterStats, MonsterSpecies, StatGrowthRates } from '../../src/models/types'

/**
 * Slider limits and point pools, worked out from the monsters already in the
 * game so a new monster lands in the same range. One slider notch costs one
 * point, whichever stat it is on.
 */

export const LAB_STATS = [
  'maxHp',
  'maxMp',
  'attack',
  'defense',
  'magicAttack',
  'magicDefense',
  'speed',
  'luck',
] as const
export type LabStat = (typeof LAB_STATS)[number]

export const STAT_LABELS: Readonly<Record<LabStat, readonly [name: string, help: string]>> = {
  maxHp: ['Health', 'How many hits it can take'],
  maxMp: ['Magic power', 'Pays for attacks that cost magic'],
  attack: ['Attack', 'Makes physical attacks stronger'],
  defense: ['Defense', 'Blocks physical attacks'],
  magicAttack: ['Magic attack', 'Makes magical attacks stronger'],
  magicDefense: ['Magic defense', 'Blocks magical attacks'],
  speed: ['Speed', 'Goes first and runs away more easily'],
  luck: ['Luck', 'More critical hits'],
}

export const LAB_RARITIES = ['common', 'uncommon', 'rare'] as const
export type LabRarity = (typeof LAB_RARITIES)[number]

export type StatNotches = Readonly<Record<LabStat, number>>

/** Notches per slider, unless the game's range for that stat is narrower. */
const MAX_NOTCHES = 10

const GROWTH_KEYS: Readonly<Record<Exclude<LabStat, 'luck'>, keyof StatGrowthRates>> = {
  maxHp: 'hp',
  maxMp: 'mp',
  attack: 'attack',
  defense: 'defense',
  magicAttack: 'magicAttack',
  magicDefense: 'magicDefense',
  speed: 'speed',
}

export interface StatRange {
  readonly min: number
  readonly max: number
  readonly notches: number
}

export interface StatRules {
  readonly ranges: Readonly<Record<LabStat, StatRange>>
  readonly pools: Readonly<Record<LabRarity, number>>
  readonly growth: Readonly<Record<keyof StatGrowthRates, { min: number; max: number }>>
  readonly captureDifficulty: Readonly<Record<LabRarity, number>>
}

function median(values: ReadonlyArray<number>): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function rangeOf(values: ReadonlyArray<number>): { min: number; max: number } {
  return { min: Math.min(...values), max: Math.max(...values) }
}

function isLabRarity(rarity: string): rarity is LabRarity {
  return (LAB_RARITIES as ReadonlyArray<string>).includes(rarity)
}

/** Bosses and legendaries are left out: they are far stronger on purpose. */
export function createStatRules(
  species: ReadonlyArray<MonsterSpecies>,
  bossSpeciesIds: ReadonlyArray<string>,
): StatRules {
  const normal = species.filter(
    (s) => isLabRarity(s.rarity) && !bossSpeciesIds.includes(s.speciesId),
  )
  const ofRarity = (rarity: LabRarity) => normal.filter((s) => s.rarity === rarity)

  if (LAB_RARITIES.some((rarity) => ofRarity(rarity).length === 0)) {
    throw new Error('Monster Lab needs common, uncommon and rare monsters to work out stat limits')
  }

  const ranges = Object.fromEntries(
    LAB_STATS.map((stat) => {
      const { min, max } = rangeOf(normal.map((s) => s.baseStats[stat]))
      return [stat, { min, max, notches: Math.max(1, Math.min(MAX_NOTCHES, max - min)) }]
    }),
  ) as Record<LabStat, StatRange>

  const spent = (s: MonsterSpecies) => totalNotches(statsToNotches(ranges, s.baseStats))

  return {
    ranges,
    pools: perRarity((rarity) => Math.round(median(ofRarity(rarity).map(spent)))),
    growth: Object.fromEntries(
      Object.values(GROWTH_KEYS).map((key) => [key, rangeOf(normal.map((s) => s.statGrowth[key]))]),
    ) as StatRules['growth'],
    // Some evolution-only monsters carry 0 because they are never met in the wild.
    captureDifficulty: perRarity((rarity) =>
      median(
        ofRarity(rarity)
          .map((s) => s.captureBaseDifficulty)
          .filter((d) => d > 0),
      ),
    ),
  }
}

function perRarity(fn: (rarity: LabRarity) => number): Record<LabRarity, number> {
  return { common: fn('common'), uncommon: fn('uncommon'), rare: fn('rare') }
}

export function notchToValue(range: StatRange, notch: number): number {
  return Math.round(range.min + ((range.max - range.min) * notch) / range.notches)
}

export function valueToNotch(range: StatRange, value: number): number {
  const notch = Math.round(((value - range.min) / (range.max - range.min)) * range.notches)
  return Math.max(0, Math.min(range.notches, notch))
}

export function statsToNotches(
  ranges: StatRules['ranges'],
  stats: Readonly<Record<LabStat, number>>,
): StatNotches {
  return Object.fromEntries(
    LAB_STATS.map((stat) => [stat, valueToNotch(ranges[stat], stats[stat])]),
  ) as StatNotches
}

export function totalNotches(notches: StatNotches): number {
  return LAB_STATS.reduce((sum, stat) => sum + notches[stat], 0)
}

export function notchesToStats(rules: StatRules, notches: StatNotches): CharacterStats {
  const value = (stat: LabStat) => notchToValue(rules.ranges[stat], notches[stat])
  return {
    maxHp: value('maxHp'),
    currentHp: value('maxHp'),
    maxMp: value('maxMp'),
    currentMp: value('maxMp'),
    attack: value('attack'),
    defense: value('defense'),
    magicAttack: value('magicAttack'),
    magicDefense: value('magicDefense'),
    speed: value('speed'),
    luck: value('luck'),
  }
}

/** A monster that starts strong in a stat also grows faster in it. */
export function growthFor(rules: StatRules, notches: StatNotches): StatGrowthRates {
  return Object.fromEntries(
    Object.entries(GROWTH_KEYS).map(([stat, key]) => {
      const { min, max } = rules.growth[key]
      const ratio = notches[stat as LabStat] / rules.ranges[stat as LabStat].notches
      return [key, Math.round(min + (max - min) * ratio)]
    }),
  ) as unknown as StatGrowthRates
}

export function isInRange(range: StatRange, value: number): boolean {
  return value >= range.min && value <= range.max
}

export interface StatBlock {
  readonly baseStats: CharacterStats
  readonly statGrowth: StatGrowthRates
}

/** Write some stats from their notches. The rest keep their exact values, even outside the limits. */
function writeStats(
  rules: StatRules,
  block: StatBlock,
  notches: StatNotches,
  changed: ReadonlyArray<LabStat>,
): StatBlock {
  const values = notchesToStats(rules, notches)
  const growth = growthFor(rules, notches)
  const growthKeys = changed.flatMap((stat) => (stat === 'luck' ? [] : [GROWTH_KEYS[stat]]))
  const baseStats = {
    ...block.baseStats,
    ...Object.fromEntries(changed.map((stat) => [stat, values[stat]])),
  }
  return {
    baseStats: { ...baseStats, currentHp: baseStats.maxHp, currentMp: baseStats.maxMp },
    statGrowth: {
      ...block.statGrowth,
      ...Object.fromEntries(growthKeys.map((key) => [key, growth[key]])),
    },
  }
}

/** Change one stat by its slider. Returns the same block when the slider cannot move. */
export function moveStat(
  rules: StatRules,
  rarity: LabRarity,
  block: StatBlock,
  stat: LabStat,
  wanted: number,
): StatBlock {
  const before = statsToNotches(rules.ranges, block.baseStats)
  const after = setNotch(rules, rarity, before, stat, wanted)
  const isStuck =
    after[stat] === before[stat] && isInRange(rules.ranges[stat], block.baseStats[stat])
  return isStuck ? block : writeStats(rules, block, after, [stat])
}

/** Lower only as many stats as the pool for this rarity needs. */
export function fitStatsToPool(rules: StatRules, rarity: LabRarity, block: StatBlock): StatBlock {
  const before = statsToNotches(rules.ranges, block.baseStats)
  const after = fitToPool(rules, rarity, before)
  return writeStats(
    rules,
    block,
    after,
    LAB_STATS.filter((stat) => after[stat] !== before[stat]),
  )
}

/** Move one slider, stopping where the pool runs out. Lowering one is always allowed. */
export function setNotch(
  rules: StatRules,
  rarity: LabRarity,
  notches: StatNotches,
  stat: LabStat,
  wanted: number,
): StatNotches {
  const spentElsewhere = totalNotches(notches) - notches[stat]
  const affordable = Math.max(notches[stat], rules.pools[rarity] - spentElsewhere)
  const notch = Math.max(0, Math.min(wanted, affordable, rules.ranges[stat].notches))
  return { ...notches, [stat]: notch }
}

/** Take points back, always from the tallest slider, until the pool is respected. */
export function fitToPool(rules: StatRules, rarity: LabRarity, notches: StatNotches): StatNotches {
  let result = notches
  while (totalNotches(result) > rules.pools[rarity]) {
    const tallest = LAB_STATS.reduce((a, b) => (result[b] > result[a] ? b : a))
    result = { ...result, [tallest]: result[tallest] - 1 }
  }
  return result
}

/** An even spread that uses the whole pool. */
export function balancedNotches(rules: StatRules, rarity: LabRarity): StatNotches {
  let result = Object.fromEntries(LAB_STATS.map((stat) => [stat, 0])) as StatNotches
  while (totalNotches(result) < rules.pools[rarity]) {
    const open = LAB_STATS.filter((stat) => result[stat] < rules.ranges[stat].notches)
    if (open.length === 0) break
    const lowest = open.reduce((a, b) => (result[b] < result[a] ? b : a))
    result = { ...result, [lowest]: result[lowest] + 1 }
  }
  return result
}
