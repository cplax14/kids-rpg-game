import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Ability,
  Battle,
  BattleCombatant,
  CharacterStats,
  Equipment,
  EquipmentSlots,
} from '../../../src/models/types'
import {
  addGearExperience,
  createBattle,
  createCombatantFromEnemy,
  createCombatantFromPlayer,
  describeRevival,
  executeAction,
  processStatusEffects,
  recoverFromGear,
} from '../../../src/systems/CombatSystem'
import { GEAR_EFFECTS, wearGear } from '../../../src/systems/GearEffectSystem'

// Intent: in a fight each piece of level 20 gear does what its special effect says in the shop.
// Source: a bug where the shop showed eleven such effects and no code made any of them work.

const read = <T>(file: string): T[] =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../public/assets/data', file), 'utf8'))
const GEAR = read<Equipment>('equipment.json')
const ATTACKS = read<Ability>('abilities.json')

// Attack 100 against defense 50 doubles a power. With every roll at one half there is no spread, no
// critical hit and no luck for a chance, so a normal attack, of power 40, does 80.
const STATS: CharacterStats = {
  maxHp: 1000,
  currentHp: 1000,
  maxMp: 100,
  currentMp: 100,
  attack: 100,
  defense: 50,
  magicAttack: 100,
  magicDefense: 50,
  speed: 10,
  luck: 0,
}
const NOTHING: EquipmentSlots = { weapon: null, armor: null, helmet: null, accessory: null }

function hero(piece: string | null, stats: Partial<CharacterStats> = {}): BattleCombatant {
  const worn = GEAR.find(({ equipmentId }) => equipmentId === piece)
  const attacks = ['tackle', 'heal', 'power-strike', 'light-beam', 'radiance']
  const fighter = createCombatantFromPlayer(
    'Hero',
    { ...STATS, ...stats },
    attacks.map((id) => ATTACKS.find(({ abilityId }) => abilityId === id)!),
  )
  return wearGear(
    // Ids are made from random numbers, which these tests hold still.
    { ...fighter, combatantId: 'Hero' },
    worn ? { ...NOTHING, [worn.slot]: worn } : NOTHING,
  )
}

/** An enemy who knows a fire attack. Slower than the hero, since a tie is settled by a roll. */
const fighter = (name: string, stats: Partial<CharacterStats> = {}): BattleCombatant => ({
  ...createCombatantFromEnemy(
    name,
    { ...STATS, speed: 5, ...stats },
    'neutral',
    ATTACKS.filter(({ abilityId }) => abilityId === 'ember'),
    false,
  ),
  combatantId: name,
})
// A fire attack of its own would make it resist fire.
const pet = (): BattleCombatant => ({
  ...fighter('Pet', { speed: 7 }),
  isPlayer: true,
  abilities: [],
})

const act = (
  battle: Battle,
  actorId: string,
  targetId: string,
  abilityId: string | null = null,
  options?: Parameters<typeof executeAction>[2],
) =>
  executeAction(
    battle,
    {
      type: abilityId ? 'ability' : 'attack',
      actorId,
      targetId,
      targetIds: [],
      abilityId,
      itemId: null,
    },
    options,
  )

/** Sets the next rolls once the battle is made, since making one rolls too. */
function rolling(battle: Battle, ...rolls: number[]): Battle {
  rolls.forEach((value) => vi.mocked(Math.random).mockReturnValueOnce(value))
  return battle
}
const statsOf = (battle: Battle, id: string): CharacterStats =>
  [...battle.playerSquad, ...battle.enemySquad].find((c) => c.combatantId === id)!.stats

describe('special effects of worn gear', () => {
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('has an effect for each piece that lists one, with the number its text names', () => {
    const listed = GEAR.filter(({ specialEffect }) => specialEffect)
    expect(Object.keys(GEAR_EFFECTS).sort()).toEqual(
      listed.map(({ equipmentId }) => equipmentId).sort(),
    )
    for (const { equipmentId, specialEffect } of listed) {
      const percent = specialEffect!.match(/(\d+)%/)?.[1]
      if (!percent) continue
      const [[effect, value]] = Object.entries(GEAR_EFFECTS[equipmentId])
      expect(effect === 'mpDiscountPercent' ? value : value * 100, equipmentId).toBe(
        Number(percent),
      )
    }
  })

  describe('Blazeblade', () => {
    const start = (stats?: Partial<CharacterStats>) =>
      createBattle([hero('blazeblade')], [fighter('Wild', stats)])

    it('can burn an enemy it hits, for three of its turns', () => {
      const result = act(rolling(start(), 0.5, 0.5, 0.29), 'Hero', 'Wild')
      expect(result.message).toBe('Hero attacks Wild for 80 damage! Wild is burned!')
      let { battle } = result
      const left = [1, 2, 3, 4].map(() => {
        battle = processStatusEffects(battle, 'Wild')
        return statsOf(battle, 'Wild').currentHp
      })
      expect(left).toEqual([870, 820, 770, 770])
    })

    it('leaves an enemy unburned on a higher roll, or once the hit knocks it out', () => {
      const messages = [
        act(rolling(start(), 0.5, 0.5, 0.31), 'Hero', 'Wild').message,
        act(rolling(start({ currentHp: 1 }), 0.5, 0.5, 0), 'Hero', 'Wild').message,
      ]
      expect(messages).toEqual(Array(2).fill('Hero attacks Wild for 80 damage!'))
    })

    it('does not burn an enemy below the HP that is kept for a first catch', () => {
      const { battle } = act(rolling(start({ currentHp: 90 }), 0.5, 0.5, 0), 'Hero', 'Wild')
      const burned = processStatusEffects(battle, 'Wild', { enemyMinHp: 5 })
      expect(statsOf(burned, 'Wild').currentHp).toBe(5)
    })
  })

  it('Arcane Rod takes at least 10% off everything that costs MP', () => {
    const costs = (piece: string | null) => hero(piece).abilities.map(({ mpCost }) => mpCost)
    expect(costs(null)).toEqual([0, 5, 6, 6, 10])
    expect(costs('arcane-rod')).toEqual([0, 4, 5, 5, 9])
  })

  describe('Windcaller Bow', () => {
    it('can strike a second time in one turn, for no more MP', () => {
      const battle = createBattle([hero('windcaller-bow')], [fighter('Wild')])
      // Whether it lands, its spread and a critical hit, then the chance
      const result = act(rolling(battle, 0.5, 0.5, 0.5, 0.24), 'Hero', 'Wild', 'power-strike')
      expect(result.strikes!.map(({ battle }) => statsOf(battle, 'Wild').currentHp)).toEqual([
        840, 680,
      ])
      expect(result.damage).toBe(320)
      expect(statsOf(result.battle, 'Wild').currentHp).toBe(680)
      expect(statsOf(result.battle, 'Hero').currentMp).toBe(94)
      expect(result.message).toContain('Hero strikes again for 160 damage!')
    })

    it('strikes once on a higher roll, or when the first strike knocks the enemy out', () => {
      const start = (currentHp: number) =>
        createBattle([hero('windcaller-bow')], [fighter('Wild', { currentHp })])
      expect(act(rolling(start(1000), 0.5, 0.5, 0.26), 'Hero', 'Wild').damage).toBe(80)
      expect(act(rolling(start(1), 0.5, 0.5, 0), 'Hero', 'Wild').damage).toBe(80)
    })
  })

  it.each(['blazeblade', 'windcaller-bow'])(
    'a power-up used with %s on only does its own',
    (weapon) => {
      const battle = createBattle([hero(weapon)], [fighter('Wild')])
      const result = executeAction(rolling(battle, 0.5, 0.5, 0), {
        type: 'power_up',
        actorId: 'Hero',
        targetId: 'Wild',
        targetIds: [],
        abilityId: null,
        itemId: 'power-up-lightning',
      })
      expect(result.damage).toBeGreaterThan(0)
      expect(result.strikes).toBeUndefined()
      expect(result.statusApplied).toBeNull()
    },
  )

  it('Crown of Stars adds 15 points to the chance of a critical hit', () => {
    const isCritical = (piece: string | null, chance: number) => {
      const battle = createBattle([hero(piece)], [fighter('Wild')])
      return act(rolling(battle, 0.5, chance), 'Hero', 'Wild').isCritical
    }
    // Without luck the chance is 5%
    expect([isCritical(null, 0.06), isCritical('crown-of-stars', 0.06)]).toEqual([false, true])
    expect(isCritical('crown-of-stars', 0.21)).toBe(false)
  })

  it('Dragonscale Armor takes 25% off fire damage to its wearer alone', () => {
    const battle = createBattle([hero('dragonscale-armor'), pet()], [fighter('Wild')])
    expect(act(battle, 'Wild', 'Hero', 'ember').damage).toBe(60)
    expect(act(battle, 'Wild', 'Pet', 'ember').damage).toBe(80)
    expect(act(battle, 'Wild', 'Hero').damage).toBe(80)
  })

  it("Guardian Plate takes 10% off all damage to the wearer's teammates", () => {
    const poison = ATTACKS.find(({ abilityId }) => abilityId === 'poison-sting')!.statusEffect!
    const poisoned = {
      ...pet(),
      statusEffects: [{ effect: poison, turnsRemaining: 3, appliedBy: 'Wild' }],
    }
    const battle = createBattle([hero('guardian-plate'), poisoned], [fighter('Wild')])
    expect(act(battle, 'Wild', 'Pet').damage).toBe(72)
    expect(act(battle, 'Wild', 'Pet', 'ember').damage).toBe(72)
    expect(statsOf(processStatusEffects(battle, 'Pet'), 'Pet').currentHp).toBe(910)
    expect(act(battle, 'Wild', 'Hero').damage).toBe(80)
  })

  it.each([
    ['ring-of-eternity', 530, 50],
    ['celestial-robe', 500, 55],
  ])('%s gives back a share as a turn starts, never past full', (piece, hp, mp) => {
    const after = (stats: Partial<CharacterStats>) => {
      const battle = createBattle([hero(piece, stats)], [fighter('Wild')])
      const { currentHp, currentMp } = statsOf(recoverFromGear(battle, 'Hero'), 'Hero')
      return [currentHp, currentMp]
    }
    expect(after({ currentHp: 500, currentMp: 50 })).toEqual([hp, mp])
    expect(after({ currentHp: 1000, currentMp: 100 })).toEqual([1000, 100])
    // Knocked out, so there is no turn to start
    expect(after({ currentHp: 0, currentMp: 50 })).toEqual([0, 50])
  })

  it('Helm of the Phoenix brings its wearer back with 25% HP, once a fight', () => {
    const start = createBattle([hero('helm-of-the-phoenix', { currentHp: 1 })], [fighter('Wild')])
    const first = act(start, 'Wild', 'Hero')
    expect(statsOf(first.battle, 'Hero').currentHp).toBe(250)
    expect(first.message).toBe(
      'Wild attacks Hero for 80 damage! Hero rises like a phoenix with 250 HP!',
    )
    let { battle } = first
    for (let hit = 0; hit < 4; hit++) battle = act(battle, 'Wild', 'Hero').battle
    expect(statsOf(battle, 'Hero').currentHp).toBe(0)
    expect(describeRevival(first.battle, battle)).toBeNull()
  })

  it("Champion's Helm makes everyone on the wearer's side attack 5% harder", () => {
    const battle = createBattle([hero('champions-helm'), pet()], [fighter('Wild')])
    const damage = ['Hero', 'Pet'].map((id) => act(battle, id, 'Wild').damage)
    expect(damage).toEqual([84, 84])
    expect(act(battle, 'Hero', 'Wild', 'power-strike').damage).toBe(168)
    expect(act(battle, 'Wild', 'Pet').damage).toBe(80)
  })

  it('Amulet of the Cosmos adds to the experience of a won fight', () => {
    const experience = (piece: string | null) =>
      addGearExperience(createBattle([hero(piece), pet()], [fighter('Wild')]), 250)
    expect([experience(null), experience('amulet-of-the-cosmos')]).toEqual([250, 300])
  })
})
