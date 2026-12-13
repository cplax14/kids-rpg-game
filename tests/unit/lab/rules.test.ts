import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AbilitySchema, MonsterSpeciesSchema } from '../../../src/models/schemas'
import {
  animationFor,
  attackNumbers,
  buildAttack,
  POWER_STEP,
} from '../../../lab/shared/attackRules'
import {
  checkDraft,
  createDraft,
  customAttackId,
  draftAttacks,
  pickedAttacks,
  renameDraftId,
  withAttacks,
  type LabDraft,
} from '../../../lab/shared/draft'
import { isSafeId, slugify, uniqueId } from '../../../lab/shared/draftId'
import {
  balancedNotches,
  fitStatsToPool,
  fitToPool,
  growthFor,
  LAB_RARITIES,
  LAB_STATS,
  moveStat,
  notchesToStats,
  notchToValue,
  setNotch,
  statsToNotches,
  totalNotches,
  valueToNotch,
} from '../../../lab/shared/statRules'
import { gameData, PROJECT_ROOT, rules } from './fixtures'

const { species } = gameData
const { stats, attacks } = rules

describe('stat pool', () => {
  it('takes its limits from normal monsters, not bosses or legendaries', () => {
    const iceboxer = species.find((s) => s.speciesId === 'iceboxer')
    expect(stats.ranges.maxHp).toMatchObject({ min: 72, max: 170 })
    expect(stats.ranges.attack.max).toBe(iceboxer?.baseStats.attack)
    expect(stats.pools.common).toBeLessThan(stats.pools.uncommon)
    expect(stats.pools.uncommon).toBeLessThan(stats.pools.rare)
  })

  it('gives every notch its own value and reads it back', () => {
    for (const stat of LAB_STATS) {
      const range = stats.ranges[stat]
      for (let notch = 0; notch <= range.notches; notch++) {
        expect(valueToNotch(range, notchToValue(range, notch))).toBe(notch)
      }
    }
  })

  it('spends exactly the pool on a balanced monster', () => {
    for (const rarity of LAB_RARITIES) {
      expect(totalNotches(balancedNotches(stats, rarity))).toBe(stats.pools[rarity])
    }
  })

  it('stops a slider when the points run out and frees them when it drops', () => {
    const full = balancedNotches(stats, 'common')
    expect(setNotch(stats, 'common', full, 'attack', 10)).toEqual(full)
    const lowered = setNotch(stats, 'common', full, 'speed', 0)
    const raised = setNotch(stats, 'common', lowered, 'attack', 10)
    expect(raised.attack).toBe(full.attack + full.speed)
    expect(totalNotches(raised)).toBe(stats.pools.common)
  })

  it('lets an overspent slider go down step by step but never up', () => {
    const over = balancedNotches(stats, 'rare')
    expect(setNotch(stats, 'common', over, 'attack', over.attack + 1)).toEqual(over)
    expect(setNotch(stats, 'common', over, 'attack', over.attack - 1).attack).toBe(over.attack - 1)
  })

  it('changes only the stat that was moved and keeps every other exact value', () => {
    const notches = balancedNotches(stats, 'common')
    const growth = growthFor(stats, notches)
    const exact = notchesToStats(stats, notches)
    const block = {
      baseStats: {
        ...exact,
        maxHp: 999,
        currentHp: 999,
        maxMp: exact.maxMp + 1,
        currentMp: exact.maxMp + 1,
      },
      statGrowth: { ...growth, defense: growth.defense + 7 },
    }
    const slower = moveStat(stats, 'rare', block, 'speed', 0)
    expect(slower.baseStats).toEqual({ ...block.baseStats, speed: stats.ranges.speed.min })
    expect(slower.statGrowth).toEqual({ ...block.statGrowth, speed: stats.growth.speed.min })

    const { notches: top, max } = stats.ranges.maxHp
    expect(moveStat(stats, 'rare', block, 'maxHp', top).baseStats).toEqual({
      ...block.baseStats,
      maxHp: max,
      currentHp: max,
    })
    const magic = statsToNotches(stats.ranges, block.baseStats).maxMp
    expect(moveStat(stats, 'rare', block, 'maxMp', magic)).toBe(block)
    expect(fitStatsToPool(stats, 'rare', block)).toEqual(block)
  })

  it('takes points back when a monster becomes more common', () => {
    const rare = balancedNotches(stats, 'rare')
    expect(totalNotches(fitToPool(stats, 'common', rare))).toBe(stats.pools.common)
    expect(totalNotches(rare)).toBe(stats.pools.rare)
  })
})

describe('attack limits', () => {
  it('keeps power inside what the game already uses', () => {
    expect(attackNumbers(attacks, 5).power).toBe(attacks.minPower)
    expect(attackNumbers(attacks, 9999).power).toBe(attacks.maxPower)
    expect(attackNumbers(attacks, 52).power).toBe(50)
  })

  it('always charges more for more power, within existing costs', () => {
    let previous = -1
    for (let power = attacks.minPower; power <= attacks.maxPower; power += POWER_STEP) {
      const { mpCost } = attackNumbers(attacks, power)
      expect(mpCost).toBeGreaterThan(previous)
      expect(mpCost).toBeLessThanOrEqual(Math.max(...attacks.reference.map((a) => a.mpCost)))
      previous = mpCost
    }
  })

  it('names the animation the battle will really play', () => {
    expect(animationFor('water', 'magical')).toBe('tidal-tiger-splash')
    expect(animationFor('fire', 'physical')).toBe('bonk')
    expect(animationFor('light', 'healing')).toBeNull()
  })
})

describe('ids', () => {
  it('accepts only plain lowercase words', () => {
    expect(isSafeId('dark-dragon-2')).toBe(true)
    for (const bad of [
      '',
      '..',
      '../x',
      'a/b',
      'a\\b',
      'A',
      'a--b',
      '-a',
      'a.b',
      'a b',
      'a\n',
      'x'.repeat(41),
      7,
    ]) {
      expect(isSafeId(bad)).toBe(false)
    }
  })

  it('makes a safe, free id from any name', () => {
    expect(slugify('  Señor Boom!! ')).toBe('senor-boom')
    expect(slugify('!!!')).toBe('monster')
    for (const name of ['../../etc/passwd', 'x'.repeat(90), 'a'.repeat(39) + ' b']) {
      expect(isSafeId(slugify(name))).toBe(true)
    }
    const taken = new Set(['blob', 'blob-2'])
    expect(uniqueId('blob', (id) => taken.has(id))).toBe('blob-3')
  })
})

describe('draft checks', () => {
  const draft = createDraft(rules, 'Test Blob', () => false)
  const changed = (species: Partial<LabDraft['species']>): LabDraft => ({
    ...draft,
    species: { ...draft.species, ...species },
  })
  const zap = buildAttack(attacks, {
    abilityId: customAttackId(rules, draft.species.speciesId, 'Zap', new Set()),
    name: 'Zap',
    element: 'wind',
    type: 'magical',
    power: 60,
  })
  const withZap = withAttacks(rules, draft, [...draftAttacks(rules, draft), zap])
  const problems = (input: unknown) => {
    const result = checkDraft(rules, input)
    return result.ok ? '' : result.problems.join('; ')
  }

  it('accepts a new monster and a built attack', () => {
    expect(problems(draft)).toBe('')
    expect(problems(withZap)).toBe('')
  })

  it('refuses names already used by the game', () => {
    expect(createDraft(rules, 'Flamepup', () => false).species.speciesId).toBe('flamepup-2')
    expect(problems(changed({ speciesId: 'flamepup', spriteKey: 'flamepup' }))).toContain('already')
  })

  it('refuses unsafe ids, wrong shapes and missing names', () => {
    expect(problems(changed({ speciesId: '../evil', spriteKey: '../evil' }))).toContain('safe id')
    expect(problems(changed({ name: '   ' }))).toContain('missing')
    expect(problems(null)).not.toBe('')
    expect(problems({ ...draft, status: 'approved' })).not.toBe('')
  })

  it('refuses stats over the pool or outside the range', () => {
    const tooMany = notchesToStats(stats, balancedNotches(stats, 'rare'))
    expect(problems(changed({ baseStats: tooMany }))).toContain('stat points')
    const tooBig = { ...draft.species.baseStats, attack: 999 }
    expect(problems(changed({ baseStats: tooBig }))).toContain('Attack must be between')
  })

  it('refuses attacks that are unknown, unused, doubled or too strong', () => {
    const learn = (abilityId: string) => ({ abilityId, learnAtLevel: 1 })
    expect(problems(changed({ abilities: [] }))).toContain('between 1 and 4')
    expect(problems(changed({ abilities: [learn('nope')] }))).toContain('does not exist')
    expect(problems(changed({ abilities: [learn('bite'), learn('bite')] }))).toContain('twice')
    expect(problems({ ...draft, customAbilities: [zap] })).toContain('not used')
    for (const cheat of [{ power: 500 }, { mpCost: 0 }, { accuracy: 100 }]) {
      const customAbilities = [{ ...zap, ...cheat }]
      expect(problems({ ...withZap, customAbilities })).toContain("outside the lab's limits")
    }
  })

  it('keeps missing and approved attacks as they are while another one changes', () => {
    const gone = { abilityId: 'gone-attack', learnAtLevel: 1 }
    const { species: zapped } = withZap
    const old = { ...withZap, species: { ...zapped, abilities: [gone, ...zapped.abilities] } }
    const approved = {
      ...rules,
      gameAbilities: new Map(rules.gameAbilities).set(zap.abilityId, { ...zap, power: 10 }),
    }
    const picked = pickedAttacks(approved, old)
    expect(picked.map((a) => a.abilityId)).toEqual(['gone-attack', 'tackle', zap.abilityId])

    const edited = withAttacks(
      approved,
      old,
      picked.filter((a) => a.abilityId !== 'tackle'),
    )
    expect(edited.species.abilities.map((a) => a.abilityId)).toEqual(['gone-attack', zap.abilityId])
    expect(edited.customAbilities).toEqual([zap])
    expect(draftAttacks(approved, edited)).toEqual([zap])
  })

  it('keeps built attacks working under a new id', () => {
    const copy = renameDraftId(rules, withZap, 'test-blob-copy', 'Test Blob copy')
    expect(problems(copy)).toBe('')
    expect(draftAttacks(rules, copy).map((a) => a.name)).toEqual(['Tackle', 'Zap'])
    expect(copy.customAbilities[0].abilityId).toBe('test-blob-copy-zap')
  })

  it.each([
    ['Shadow', 'Strike'],
    ['Water', 'Splash'],
    ['Ice', 'Shard'],
  ])('never gives a built attack the id of a game attack: %s + %s', (monster, attack) => {
    const speciesId = slugify(monster)
    const gameId = `${speciesId}-${slugify(attack)}`
    expect(rules.gameAbilities.has(gameId)).toBe(true)

    const onBuild = customAttackId(rules, speciesId, attack, new Set())
    expect(rules.gameAbilities.has(onBuild)).toBe(false)

    const unnamed = createDraft(rules, 'New monster', () => false)
    let built = unnamed
    for (const power of [40, 60]) {
      const known = draftAttacks(rules, built)
      const used = new Set(known.map((a) => a.abilityId))
      const abilityId = customAttackId(rules, unnamed.species.speciesId, attack, used)
      const strike = buildAttack(attacks, {
        abilityId,
        name: attack,
        element: 'dark',
        type: 'physical',
        power,
      })
      built = withAttacks(rules, built, [...known, strike])
    }

    const named = renameDraftId(rules, built, speciesId, monster)
    expect(problems(named)).toBe('')
    const edited = withAttacks(rules, named, draftAttacks(rules, named))
    expect(edited.customAbilities.map((a) => a.power)).toEqual([40, 60])
  })
})

describe('starter drafts', () => {
  const dir = path.join(PROJECT_ROOT, 'lab/starters')
  const expected: Record<string, string[]> = {
    'dark-dragon': ['Power Ball', 'Spikes', 'Giant Claw'],
    'dirt-duster': ['Dust Cloud', 'Dirt Trail', 'Dirt Dustquake'],
    fireflamer: ['Lava Beam', 'Fire Wave', 'Lava Crush'],
    'glue-globber': ['Toxic Spray', 'Slime Ball', 'Goo Beam'],
    'lightning-electric': ['Lightning Sword', 'Lightning X', 'Lightning Quake', 'Energy Beam'],
    'plant-grower': ['Plant', 'Vine Blast', 'Plant Ball'],
    'thunder-wave': ['Lightning Chasm', 'Lightning Wave', 'Lightning Ball'],
  }

  it('has all seven', () => {
    expect(readdirSync(dir).sort()).toEqual(Object.keys(expected))
  })

  it.each(Object.entries(expected))('%s passes every check', (id, attackNames) => {
    const raw = JSON.parse(readFileSync(path.join(dir, id, 'draft.json'), 'utf8'))
    const result = checkDraft(rules, raw)
    if (!result.ok) throw new Error(result.problems.join('; '))
    const { draft } = result
    expect(draft.species.speciesId).toBe(id)
    expect(draft.temporaryArt).toBe(true)
    expect(draft.customAbilities.map((a) => a.name).sort()).toEqual([...attackNames].sort())
    // The game's own schemas take the pieces as they are.
    expect(MonsterSpeciesSchema.parse(draft.species)).toEqual(draft.species)
    expect(() => draft.customAbilities.map((a) => AbilitySchema.parse(a))).not.toThrow()
    expect(Object.keys(draft.species).sort()).toEqual(Object.keys(species[0]).sort())
    expect(statsToNotches(stats.ranges, draft.species.baseStats)).toBeDefined()
  })
})
