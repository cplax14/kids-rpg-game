import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPlayerAbilitiesAtLevel,
  calculateStatsForLevel,
} from '../../../src/systems/CharacterSystem'
import { createBattle, createCombatantFromPlayer } from '../../../src/systems/CombatSystem'
import {
  canDodge,
  canStrikeHazards,
  createDragonFight,
  dodge,
  hazardsOf,
  noteTurn,
  strikeHazard,
  takeDragonTurn,
  type DragonFight,
} from '../../../src/systems/DarkDragonFight'
import {
  createMonsterInstance,
  getAbility,
  loadAbilityData,
  loadSpeciesData,
} from '../../../src/systems/MonsterSystem'
import { createSquadCombatants } from '../../../src/systems/SquadSystem'
import { createBossEncounter, loadBossData } from '../../../src/systems/WorldSystem'
import type { Battle, BattleAction } from '../../../src/models/types'

// Intent: the three tips on Dark Dragon's marsh sign work. He goes Power Ball, Spikes, Giant Claw,
// with a plain hit between, and shows each big attack and who it is aimed at one turn ahead.
// "Dodge his POWER BALL": the one aimed at takes nothing. "Make his SPIKES crash early!": hitting
// either group takes 20% of his full health. "Hit his GIANT CLAW before it lands": one hit cancels
// it. An answered attack still uses up its cooldown and magic; an ignored one lands. He has more
// health, as do the other three late bosses, so that a hero in good gear is still challenged; the
// first four bosses keep their kind's health.

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Events: {
      EventEmitter: class {
        emit() {}
      },
    },
  },
}))

const read = (file: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, '../../../public/assets/data', file), 'utf8'))

beforeAll(() => {
  loadSpeciesData(read('monsters.json'))
  loadAbilityData(read('abilities.json'))
  loadBossData(read('bosses.json'))
})

// Every roll in the middle: attacks hit, nothing is critical.
beforeEach(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const DRAGON = () => createBossEncounter('dark-dragon')!.combatant

function start(): { battle: Battle; dragonId: string } {
  const hero = createCombatantFromPlayer(
    'Hero',
    calculateStatsForLevel(30),
    getPlayerAbilitiesAtLevel(30).map((a) => getAbility(a)!),
  )
  const squad = createSquadCombatants(
    ['fireflamer', 'plant-grower'].map((id) => createMonsterInstance(id, 30)!),
  )
  const dragon = DRAGON()
  return { battle: createBattle([hero, ...squad], [dragon]), dragonId: dragon.combatantId }
}

/** Plays his turns until this big attack is on screen and everyone has had a turn. */
function until(attack: string) {
  const { dragonId, ...begun } = start()
  let battle = begun.battle
  let fight: DragonFight = createDragonFight()
  while (fight.warning?.attack !== attack) {
    for (const player of battle.playerSquad) fight = noteTurn(fight, player.combatantId)
    const turn = takeDragonTurn(fight, battle, dragonId)
    fight = turn.fight
    battle = turn.battle
  }
  for (const player of battle.playerSquad) fight = noteTurn(fight, player.combatantId)
  // Healed, as the same one is aimed at every time with a fixed roll
  battle = {
    ...battle,
    playerSquad: battle.playerSquad.map((p) => ({
      ...p,
      stats: { ...p.stats, currentHp: p.stats.maxHp },
    })),
  }
  return { fight, battle, dragonId }
}

const health = (battle: Battle) => battle.playerSquad.map((p) => p.stats.currentHp)
const dragonOf = (battle: Battle) => battle.enemySquad[0]

const attackOn = (actorId: string, targetId: string): BattleAction => ({
  type: 'attack',
  actorId,
  targetId,
  targetIds: [],
  abilityId: null,
  itemId: null,
})

describe("Dark Dragon's fight", () => {
  it('shows each big attack one turn ahead, in order, with a plain hit between', () => {
    const { dragonId, ...begun } = start()
    let battle = begun.battle
    let fight = createDragonFight()
    const turns: Array<[string | null, string | null]> = []
    for (let i = 0; i < 7; i++) {
      for (const player of battle.playerSquad) fight = noteTurn(fight, player.combatantId)
      const turn = takeDragonTurn(fight, battle, dragonId)
      fight = turn.fight
      battle = turn.battle
      turns.push([turn.action.abilityId, fight.warning?.attack ?? null])
    }

    expect(turns).toEqual([
      [null, 'power-ball'],
      ['dark-dragon-power-ball', null],
      [null, 'spikes'],
      ['dark-dragon-spikes', null],
      [null, 'giant-claw'],
      ['dark-dragon-giant-claw', null],
      [null, 'power-ball'],
    ])
  })

  it('lands on the one it was aimed at when nobody answers', () => {
    for (const attack of ['power-ball', 'spikes', 'giant-claw']) {
      vi.mocked(Math.random).mockReturnValue(0.5)
      const { fight, battle, dragonId } = until(attack)
      const aimed = battle.playerSquad.findIndex((p) => p.combatantId === fight.warning!.targetId)
      // A new pick would now fall on someone else, so only the warning's aim finds this one
      vi.mocked(Math.random).mockReturnValue(aimed === 1 ? 0.1 : 0.5)

      const turn = takeDragonTurn(fight, battle, dragonId)

      expect(turn.outcome).toBe('attacked')
      expect(health(turn.battle)[aimed]).toBeLessThan(health(battle)[aimed])
    }
  })

  it('does nothing to the one who dodges the Power Ball, and he still pays for it', () => {
    const { fight, battle, dragonId } = until('power-ball')
    const [aimed, other] = [
      fight.warning!.targetId,
      battle.playerSquad.find((p) => p.combatantId !== fight.warning!.targetId)!.combatantId,
    ]
    expect(canDodge(fight, other)).toBe(false)
    expect(canDodge(fight, aimed)).toBe(true)

    const turn = takeDragonTurn(dodge(fight), battle, dragonId)

    expect(turn.outcome).toBe('dodged')
    expect(health(turn.battle)).toEqual(health(battle))
    expect(dragonOf(turn.battle).stats.currentMp).toBe(dragonOf(battle).stats.currentMp - 8)
    expect(dragonOf(turn.battle).cooldowns.map((c) => c.abilityId)).toContain(
      'dark-dragon-power-ball',
    )
    // Thrown, so Copy can repeat it.
    expect(dragonOf(turn.battle).lastMove?.ability?.abilityId).toBe('dark-dragon-power-ball')
  })

  it.each(['hazard-spikes-left', 'hazard-spikes-right'])(
    'takes a fifth of his health when %s is hit, and the spikes never arrive',
    (hazard) => {
      const { fight, battle, dragonId } = until('spikes')

      const strike = strikeHazard(
        fight,
        battle,
        attackOn(battle.playerSquad[0].combatantId, hazard),
        dragonId,
      )

      // A fifth of 1705
      expect(dragonOf(strike.battle).stats.currentHp).toBe(dragonOf(battle).stats.currentHp - 341)
      expect(hazardsOf(strike.fight)).toEqual([])
      const turn = takeDragonTurn(strike.fight, strike.battle, dragonId)
      expect(turn.outcome).toBe('stopped')
      expect(health(turn.battle)).toEqual(health(battle))
      expect(dragonOf(turn.battle).stats.currentMp).toBe(dragonOf(battle).stats.currentMp - 4)
    },
  )

  it('cancels the Giant Claw with one hit, which costs him no health', () => {
    const { fight, battle, dragonId } = until('giant-claw')

    const strike = strikeHazard(
      fight,
      battle,
      attackOn(battle.playerSquad[1].combatantId, 'hazard-claw'),
      dragonId,
    )
    const turn = takeDragonTurn(strike.fight, strike.battle, dragonId)

    expect(turn.outcome).toBe('stopped')
    expect(health(turn.battle)).toEqual(health(battle))
    expect(dragonOf(turn.battle).stats.currentHp).toBe(dragonOf(battle).stats.currentHp)
    expect(dragonOf(turn.battle).stats.currentMp).toBe(dragonOf(battle).stats.currentMp - 13)
    // Stopped before he made it, so it is no move for Copy.
    expect(dragonOf(turn.battle).lastMove).toEqual(dragonOf(battle).lastMove)
  })

  it('holds the attack back until someone who could answer has had a turn', () => {
    const { fight, battle, dragonId } = until('giant-claw')
    const fresh = { ...fight, warning: { ...fight.warning!, hadTurn: [] } }

    const turn = takeDragonTurn(fresh, battle, dragonId)

    expect(turn.outcome).toBe('waiting')
    expect(turn.fight.warning?.attack).toBe('giant-claw')
    expect(health(turn.battle)).toEqual(health(battle))
  })

  it('lets a single attack hit the spikes or claw, but not one on everyone or a heal', () => {
    expect(canStrikeHazards(null)).toBe(true)
    expect(canStrikeHazards(getAbility('flame-burst')!)).toBe(false)
    expect(canStrikeHazards(getAbility('dark-dragon-power-ball')!)).toBe(true)
    expect(canStrikeHazards(getAbility('heal')!)).toBe(false)
  })

  it('gives the four late bosses more health than their kinds have, and not the first four', () => {
    // At their levels the kinds have 672, 820, 958 and 1104
    const healths = [
      'thornwarden',
      'elderwood',
      'dragonrockking',
      'crystallix',
      'emberlord',
      'pearlqueen',
      'dark-dragon',
      'umbralsovereign',
    ].map((id) => createBossEncounter(id)!.combatant.stats)
    const late = healths.slice(4)

    expect(late.map((stats) => stats.maxHp)).toEqual([1075, 1189, 1705, 1380])
    expect(late.map((stats) => stats.currentHp)).toEqual([1075, 1189, 1705, 1380])
    const scaled = (read('bosses.json') as Array<{ bossId: string; healthScale?: number }>).filter(
      (boss) => boss.healthScale !== undefined,
    )
    expect(scaled.map((boss) => boss.bossId)).toEqual([
      'emberlord',
      'pearlqueen',
      'dark-dragon',
      'umbralsovereign',
    ])
  })
})
