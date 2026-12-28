import type { Ability, Battle, BattleAction, BattleCombatant } from '../models/types'
import {
  applyCombatantDamage,
  executeAction,
  isAbilityOnCooldown,
  rollAbilityAccuracy,
  spendAbility,
  type ActionResult,
} from './CombatSystem'
import { randomInt } from '../utils/math'

/**
 * Dark Dragon's fight, as the three tips on the marsh sign describe it: he shows each big attack
 * and who it is aimed at one turn ahead, and the players can answer it.
 */

export const DARK_DRAGON_BOSS_ID = 'dark-dragon'

export type BigAttack = 'power-ball' | 'spikes' | 'giant-claw'

/** His turns, over and over; null is a plain hit, after which the next big attack is shown. */
const TURNS: ReadonlyArray<BigAttack | null> = [
  null,
  'power-ball',
  null,
  'spikes',
  null,
  'giant-claw',
]

export const BIG_ATTACKS: Record<BigAttack, { readonly abilityId: string; readonly name: string }> = {
  'power-ball': { abilityId: 'dark-dragon-power-ball', name: 'POWER BALL' },
  spikes: { abilityId: 'dark-dragon-spikes', name: 'SPIKES' },
  'giant-claw': { abilityId: 'dark-dragon-giant-claw', name: 'GIANT CLAW' },
}

/** How much of his full health the spikes take from him when they crash. */
export const SPIKES_CRASH_SHARE = 0.2

export interface Hazard {
  readonly combatantId: string
  readonly name: string
}

const HAZARDS: Record<BigAttack, ReadonlyArray<Hazard>> = {
  'power-ball': [],
  spikes: [
    { combatantId: 'hazard-spikes-left', name: 'Spikes on the left' },
    { combatantId: 'hazard-spikes-right', name: 'Spikes on the right' },
  ],
  'giant-claw': [{ combatantId: 'hazard-claw', name: 'Giant Claw' }],
}

export interface Warning {
  readonly attack: BigAttack
  readonly targetId: string
  readonly isAnswered: boolean
  /** Players who have had a turn since this warning was shown, so could answer it. */
  readonly hadTurn: ReadonlyArray<string>
}

export interface DragonFight {
  /** How many of his turns are over. */
  readonly turn: number
  readonly warning: Warning | null
}

export function createDragonFight(): DragonFight {
  return { turn: 0, warning: null }
}

export function noteTurn(fight: DragonFight, combatantId: string): DragonFight {
  const { warning } = fight
  if (!warning) return fight
  return { ...fight, warning: { ...warning, hadTurn: [...warning.hadTurn, combatantId] } }
}

/** Moves the aim to another player when the one aimed at is knocked out. */
export function aimAgain(fight: DragonFight, battle: Battle): DragonFight {
  const { warning } = fight
  if (!warning) return fight
  const alive = living(battle)
  if (alive.length === 0 || alive.some((p) => p.combatantId === warning.targetId)) return fight
  return {
    ...fight,
    warning: { ...warning, targetId: pick(alive).combatantId, hadTurn: [] },
  }
}

export function canDodge(fight: DragonFight, actorId: string): boolean {
  const { warning } = fight
  return warning?.attack === 'power-ball' && !warning.isAnswered && warning.targetId === actorId
}

export function dodge(fight: DragonFight): DragonFight {
  return answer(fight)
}

export function hazardsOf(fight: DragonFight): ReadonlyArray<Hazard> {
  const { warning } = fight
  return warning && !warning.isAnswered ? HAZARDS[warning.attack] : []
}

export function canStrikeHazards(ability: Ability | null): boolean {
  if (!ability) return true
  const isSingle = ability.targetType === 'single_enemy' || ability.targetType === 'adjacent_enemies'
  return isSingle && ability.power > 0 && ability.type !== 'healing'
}

export interface HazardStrike {
  readonly fight: DragonFight
  readonly battle: Battle
  readonly message: string
  readonly isHit: boolean
  /** What the crashing spikes took from Dark Dragon. */
  readonly crashDamage: number
}

/** A player's attack or ability aimed at the spikes or the claw instead of at Dark Dragon. */
export function strikeHazard(
  fight: DragonFight,
  battle: Battle,
  action: BattleAction,
  dragonId: string,
): HazardStrike {
  const nothing = { fight, battle, isHit: false, crashDamage: 0 }
  const actor = battle.playerSquad.find((p) => p.combatantId === action.actorId)
  const dragon = battle.enemySquad.find((e) => e.combatantId === dragonId)
  const { warning } = fight
  if (!actor || !dragon || !warning || !hazardsOf(fight).some((h) => h.combatantId === action.targetId)) {
    return { ...nothing, message: 'Invalid target.' }
  }

  let paid = battle
  if (action.abilityId) {
    const ability = actor.abilities.find((a) => a.abilityId === action.abilityId)
    if (!ability || isAbilityOnCooldown(actor, ability.abilityId) || actor.stats.currentMp < ability.mpCost) {
      return { ...nothing, message: `${actor.name} can't use that now!` }
    }
    paid = spendAbility(battle, actor.combatantId, ability)
    if (!rollAbilityAccuracy(paid, actor, ability)) {
      return { ...nothing, battle: paid, message: `${actor.name} used ${ability.name} but it missed!` }
    }
  }

  if (warning.attack === 'giant-claw') {
    return {
      fight: answer(fight),
      battle: paid,
      isHit: true,
      crashDamage: 0,
      message: `${actor.name} hit the GIANT CLAW and stopped it!`,
    }
  }

  const crashDamage = Math.round(dragon.stats.maxHp * SPIKES_CRASH_SHARE)
  return {
    fight: answer(fight),
    battle: applyCombatantDamage(paid, dragonId, crashDamage),
    isHit: true,
    crashDamage,
    message: `The SPIKES crashed and bounced back! Dark Dragon lost ${crashDamage} HP!`,
  }
}

export type DragonOutcome =
  /** A plain hit, or a big attack nobody answered. */
  | 'attacked'
  | 'dodged'
  | 'stopped'
  /** Those who could answer have had no turn yet, so he holds the attack back. */
  | 'waiting'

export interface DragonTurn {
  readonly fight: DragonFight
  readonly battle: Battle
  readonly outcome: DragonOutcome
  /** The big attack this turn was for, or null for a plain hit. */
  readonly attack: BigAttack | null
  readonly targetId: string
  readonly action: BattleAction
  /** Set only when he attacked. */
  readonly result: ActionResult | null
  readonly message: string
}

export function takeDragonTurn(fight: DragonFight, battle: Battle, dragonId: string): DragonTurn {
  const aimed = aimAgain(fight, battle)
  const { warning } = aimed
  const attack = warning?.attack ?? null
  const ability = attack ? findBigAttack(battle, dragonId, attack) : undefined
  const targetId = warning?.targetId ?? pick(living(battle)).combatantId
  const target = battle.playerSquad.find((p) => p.combatantId === targetId)!
  const action: BattleAction = {
    type: ability ? 'ability' : 'attack',
    actorId: dragonId,
    targetId,
    targetIds: [],
    abilityId: ability?.abilityId ?? null,
    itemId: null,
  }
  const turn = { attack, targetId, action, result: null }

  if (warning && !warning.isAnswered && !couldAnswer(warning)) {
    return {
      ...turn,
      fight: aimed,
      battle,
      outcome: 'waiting',
      message: `Dark Dragon is still getting his ${BIG_ATTACKS[warning.attack].name} ready!`,
    }
  }

  if (warning?.isAnswered && ability) {
    const spent = spendAbility(battle, dragonId, ability)
    return {
      ...turn,
      fight: showNext(aimed, spent, dragonId),
      battle: spent,
      outcome: warning.attack === 'power-ball' ? 'dodged' : 'stopped',
      message:
        warning.attack === 'power-ball'
          ? `${target.name} dodged the POWER BALL!`
          : warning.attack === 'spikes'
            ? "Dark Dragon's SPIKES are gone!"
            : "Dark Dragon's GIANT CLAW was stopped!",
    }
  }

  const result = executeAction(battle, action)
  return {
    ...turn,
    fight: showNext(aimed, result.battle, dragonId),
    battle: result.battle,
    outcome: 'attacked',
    result,
    message: result.message,
  }
}

/** The warning on screen, in words: what is coming and how to answer it. */
export function warningText(
  warning: Warning,
  targetName: string,
): { readonly announcement: string; readonly title: string; readonly hint: string } {
  const title = `${BIG_ATTACKS[warning.attack].name} aimed at ${targetName}`
  switch (warning.attack) {
    case 'power-ball':
      return {
        announcement: `Dark Dragon is charging his POWER BALL at ${targetName}!`,
        title,
        hint: `${targetName} can Dodge it!`,
      }
    case 'spikes':
      return {
        announcement: `Dark Dragon's SPIKES are flying in at ${targetName}!`,
        title,
        hint: 'Hit one group to crash them!',
      }
    case 'giant-claw':
      return {
        announcement: `Dark Dragon raises his GIANT CLAW over ${targetName}!`,
        title,
        hint: 'Hit the claw to stop it!',
      }
  }
}

function answer(fight: DragonFight): DragonFight {
  return fight.warning ? { ...fight, warning: { ...fight.warning, isAnswered: true } } : fight
}

function couldAnswer(warning: Warning): boolean {
  return warning.attack === 'power-ball'
    ? warning.hadTurn.includes(warning.targetId)
    : warning.hadTurn.length > 0
}

/** Ends his turn and, when the next one is a big attack he can pay for, shows it. */
function showNext(fight: DragonFight, battle: Battle, dragonId: string): DragonFight {
  const turn = fight.turn + 1
  const attack = TURNS[turn % TURNS.length]
  const ability = attack ? findBigAttack(battle, dragonId, attack) : undefined
  const alive = living(battle)
  const dragon = battle.enemySquad.find((e) => e.combatantId === dragonId)
  if (!attack || !ability || !dragon || dragon.stats.currentMp < ability.mpCost || alive.length === 0) {
    return { turn, warning: null }
  }
  return {
    turn,
    warning: { attack, targetId: pick(alive).combatantId, isAnswered: false, hadTurn: [] },
  }
}

function findBigAttack(battle: Battle, dragonId: string, attack: BigAttack): Ability | undefined {
  const dragon = battle.enemySquad.find((e) => e.combatantId === dragonId)
  return dragon?.abilities.find((a) => a.abilityId === BIG_ATTACKS[attack].abilityId)
}

function living(battle: Battle): ReadonlyArray<BattleCombatant> {
  return battle.playerSquad.filter((p) => p.stats.currentHp > 0)
}

function pick(players: ReadonlyArray<BattleCombatant>): BattleCombatant {
  return players[randomInt(0, players.length - 1)]
}
