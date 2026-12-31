import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ability, BattleCombatant, MonsterSpecies } from '../../../src/models/types'
import {
  calculateTurnOrder,
  createBattle,
  createCombatantFromEnemy,
  executeAction,
  processStatusEffects,
} from '../../../src/systems/CombatSystem'
import {
  getLearnedAbilitiesAtLevel,
  getSpecies,
  loadAbilityData,
  loadSpeciesData,
} from '../../../src/systems/MonsterSystem'
import { powerUpNeedsTarget } from '../../../src/systems/PowerUpSystem'

// Intent: what each power-up does when a pet uses it.
// Source: the ask for Fire, Lightning, Plant, Speed and Strength power-ups. Fire and Lightning hit
// with power 60, or 90 on a matching pet; Plant raises a vine of 60, and a plant pet three of 40 on
// random enemies; Speed goes first for 3 turns; Strength makes attacks 30% stronger for 3 turns.
// The ask for Size and Copy. Size: any pet or enemy; a grown pet hits 30% harder and a shrunken
// enemy 30% softer, for 3 turns. Copy: the pet repeats the last move the chosen enemy made, at the
// pet's own strength and at no magic cost; with no last move yet, nothing is used up.

const read = <T>(file: string): T[] =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../public/assets/data', file), 'utf8'))

// Magic attack 100 against magic defence 50 doubles a power. With every roll at one half there is
// no spread and no critical hit.
const STATS = {
  maxHp: 9999,
  currentHp: 9999,
  maxMp: 999,
  currentMp: 999,
  attack: 100,
  defense: 50,
  magicAttack: 100,
  magicDefense: 50,
  speed: 10,
  luck: 0,
}

const pet = (speciesId: string): BattleCombatant => ({
  ...createCombatantFromEnemy(
    speciesId,
    STATS,
    getSpecies(speciesId)!.element,
    getLearnedAbilitiesAtLevel(getSpecies(speciesId)!, 20),
    false,
    speciesId,
  ),
  isPlayer: true,
  // Ids are made from random numbers, which these tests hold still.
  combatantId: 'pet',
})

// No species, so no element helps or hinders.
const wild = (name: string): BattleCombatant => ({
  ...createCombatantFromEnemy(name, { ...STATS, speed: 90 }, 'neutral', [], false),
  combatantId: name,
})

function fight(actor: BattleCombatant, enemies = [wild('one')]) {
  const battle = createBattle([actor], enemies)
  const use = (from: typeof battle, id: string, targetId: string | null = enemies[0].combatantId) =>
    executeAction(from, {
      type: 'power_up',
      actorId: actor.combatantId,
      targetId,
      targetIds: [],
      abilityId: null,
      itemId: `power-up-${id}`,
    })
  return { battle, use }
}

describe('power-ups', () => {
  beforeAll(() => {
    loadAbilityData(read<Ability>('abilities.json'))
    loadSpeciesData(read<MonsterSpecies>('monsters.json'))
  })
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['fire', 'pebblit', 120],
    ['fire', 'magmawyrm', 180],
    ['lightning', 'magmawyrm', 120],
    ['lightning', 'thunder-wave', 180],
    ['plant', 'magmawyrm', 120],
  ])('%s used by %s does %i damage', (id, speciesId, damage) => {
    const { battle, use } = fight(pet(speciesId))
    const result = use(battle, id)
    expect(result.damage).toBe(damage)
    expect(result.battle.enemySquad[0].stats.currentHp).toBe(9999 - damage)
  })

  it('gives a plant pet three vines of 80 each, on whichever enemies they pick', () => {
    const actor = pet('plant-grower')
    const { battle, use } = fight(actor, [wild('one'), wild('two'), wild('three')])
    vi.mocked(Math.random)
      .mockReturnValueOnce(0) // the first vine picks the first enemy
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.9) // the second picks the last
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0) // the third picks the first again
    const result = use(battle, 'plant', null)
    expect(result.targetResults.map((hit) => hit.damage)).toEqual([80, 80, 80])
    expect(result.battle.enemySquad.map((enemy) => 9999 - enemy.stats.currentHp)).toEqual([
      160, 0, 80,
    ])
  })

  it('lets the player aim everything but the giant vines, Speed and Strength', () => {
    const plain = pet('magmawyrm')
    const planter = pet('plant-grower')
    expect(
      (['fire', 'lightning', 'plant', 'size', 'speed', 'strength', 'copy'] as const).map((id) => [
        powerUpNeedsTarget(plain, id),
        powerUpNeedsTarget(planter, id),
      ]),
    ).toEqual([
      [true, true],
      [true, true],
      [true, false],
      [true, true],
      [false, false],
      [false, false],
      [true, true],
    ])
  })

  it('puts a slow pet first for the three rounds after Speed, however often it was used', () => {
    const actor = pet('magmawyrm')
    const { battle, use } = fight(actor)
    let current = use(use(battle, 'speed', null).battle, 'speed', null).battle
    expect(current.playerSquad[0].statusEffects.map((s) => s.turnsRemaining)).toEqual([3])
    const first: boolean[] = []
    for (let round = 0; round < 4; round++) {
      const order = calculateTurnOrder([...current.playerSquad, ...current.enemySquad])
      first.push(order[0].combatantId === actor.combatantId)
      current = processStatusEffects(current, actor.combatantId)
    }
    expect(first).toEqual([true, true, true, false])
  })

  it('makes the next three turns of attacks 30% stronger after Strength, without stacking', () => {
    const actor = pet('magmawyrm')
    const { battle, use } = fight(actor)
    const target = battle.enemySquad[0].combatantId
    const attack = (from: typeof battle, abilityId: string | null) =>
      executeAction(from, {
        type: abilityId ? 'ability' : 'attack',
        actorId: actor.combatantId,
        targetId: target,
        targetIds: [],
        abilityId,
        itemId: null,
      }).damage

    let current = use(use(battle, 'strength', null).battle, 'strength', null).battle
    const turns: number[][] = []
    for (let turn = 0; turn < 4; turn++) {
      // A turn starts by counting statuses down, then the pet acts.
      current = processStatusEffects(current, actor.combatantId)
      turns.push([
        attack(current, null),
        attack(current, 'fireball'),
        use(current, 'lightning').damage,
      ])
    }
    expect(turns).toEqual([
      [104, 182, 156],
      [104, 182, 156],
      [104, 182, 156],
      [80, 140, 120],
    ])
  })

  const move = (
    from: ReturnType<typeof createBattle>,
    actorId: string,
    targetId: string,
    abilityId: string | null = null,
  ) =>
    executeAction(from, {
      type: abilityId ? 'ability' : 'attack',
      actorId,
      targetId,
      targetIds: [],
      abilityId,
      itemId: null,
    })

  /** What the fighter's normal attack does at each of its next four turns. */
  function nextAttacks(
    from: ReturnType<typeof createBattle>,
    actorId: string,
    targetId: string,
  ): number[] {
    let current = from
    return [1, 2, 3, 4].map(() => {
      // A turn starts by counting statuses down, then the fighter acts.
      current = processStatusEffects(current, actorId)
      return move(current, actorId, targetId).damage
    })
  }

  it('makes a grown pet hit 30% harder, power-ups included, for its next three turns', () => {
    const actor = pet('magmawyrm')
    const { battle, use } = fight(actor)
    const sized = use(use(battle, 'size', 'pet').battle, 'size', 'pet').battle
    expect(sized.playerSquad[0].statusEffects.map((s) => s.effect.type)).toEqual(['big'])
    expect(nextAttacks(sized, 'pet', 'one')).toEqual([104, 104, 104, 80])
    expect(use(processStatusEffects(sized, 'pet'), 'lightning').damage).toBe(156)
  })

  it('makes a shrunken enemy hit 30% softer for its next three turns', () => {
    const { battle, use } = fight(pet('magmawyrm'))
    const result = use(battle, 'size', 'one')
    expect(result.message).toBe('one shrinks! Its attacks hit 30% softer for 3 turns.')
    expect(result.damage).toBe(0)
    expect(nextAttacks(result.battle, 'one', 'pet')).toEqual([56, 56, 56, 80])
  })

  it('lets a pet grow another pet', () => {
    const friend = { ...pet('pebblit'), combatantId: 'friend' }
    const battle = createBattle([pet('magmawyrm'), friend], [wild('one')])
    const result = executeAction(battle, {
      type: 'power_up',
      actorId: 'pet',
      targetId: 'friend',
      targetIds: [],
      abilityId: null,
      itemId: 'power-up-size',
    })
    expect(result.message).toBe('pebblit grows bigger! Its attacks hit 30% harder for 3 turns.')
    expect(nextAttacks(result.battle, 'friend', 'one')[0]).toBe(104)
  })

  const enemyKnowing = (...abilityIds: string[]): BattleCombatant => ({
    ...wild('one'),
    abilities: read<Ability>('abilities.json').filter(({ abilityId }) =>
      abilityIds.includes(abilityId),
    ),
  })

  it("repeats an enemy's normal attack at the pet's own strength", () => {
    const strong = { ...wild('one'), stats: { ...STATS, attack: 300 } }
    const { battle, use } = fight(pet('magmawyrm'), [strong])
    const after = move(battle, 'one', 'pet').battle
    const result = use(after, 'copy')
    expect(result.message).toMatch(/^Copy! magmawyrm attacks one /)
    expect(result.damage).toBe(80)
    expect(result.battle.enemySquad[0].stats.currentHp).toBe(9999 - 80)
  })

  it("repeats an enemy's ability on it without spending the pet's magic", () => {
    const tired = { ...pet('magmawyrm'), stats: { ...STATS, currentMp: 0 } }
    const { battle, use } = fight(tired, [enemyKnowing('fireball')])
    const after = move(battle, 'one', 'pet', 'fireball').battle
    const result = use(after, 'copy')
    // Power 70 doubled, then halved: an enemy that knows only fire attacks is a fire one.
    expect(result.damage).toBe(70)
    expect(result.copied).toMatchObject({ fromId: 'one', ability: { abilityId: 'fireball' } })
    expect(result.battle.playerSquad[0].stats.currentMp).toBe(0)
    expect(result.battle.playerSquad[0].cooldowns).toEqual(tired.cooldowns)
  })

  it('gives the pet the heal an enemy gave itself', () => {
    const hurt = { ...pet('magmawyrm'), stats: { ...STATS, currentHp: 5000 } }
    const { battle, use } = fight(hurt, [enemyKnowing('heal')])
    const after = move(battle, 'one', 'one', 'heal').battle
    const result = use(after, 'copy')
    expect(result.battle.playerSquad[0].stats.currentHp).toBeGreaterThan(5000)
    expect(result.battle.enemySquad).toEqual(after.enemySquad)
  })

  it('copies the move made last', () => {
    const { battle, use } = fight(pet('magmawyrm'), [enemyKnowing('fireball')])
    const threw = move(battle, 'one', 'pet', 'fireball').battle
    const then = move(threw, 'one', 'pet').battle
    expect(use(then, 'copy').damage).toBe(80)
  })

  it('has nothing to copy from an enemy that has not attacked, or could not', () => {
    const spent = enemyKnowing('fireball')
    const { battle, use } = fight(pet('magmawyrm'), [
      { ...spent, stats: { ...spent.stats, currentMp: 0 } },
    ])
    const refused = move(battle, 'one', 'pet', 'fireball').battle
    const result = use(refused, 'copy')
    expect(result.message).toBe('There is no move to copy.')
    expect(result.battle).toBe(refused)
  })
})
