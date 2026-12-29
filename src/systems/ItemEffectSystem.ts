import type {
  Item,
  ItemEffect,
  BattleCombatant,
  PlayerCharacter,
  CharacterStats,
  ActiveStatusEffect,
  StatusEffectType,
} from '../models/types'

// The item data's magnitude for a full restore, far above any hero's most HP or MP.
const FULL_RESTORE_MAGNITUDE = 9999

// ── Result Types ──

export interface ItemUseResult {
  readonly success: boolean
  readonly message: string
  /** The HP and MP recovered, added up. */
  readonly healAmount?: number
  readonly statusCured?: string
  readonly buffApplied?: string
}

export interface CombatantItemResult {
  readonly combatant: BattleCombatant
  readonly result: ItemUseResult
}

export interface PlayerItemResult {
  readonly player: PlayerCharacter
  readonly result: ItemUseResult
}

// ── Restoring HP and MP ──

function restoredBy({ type, magnitude, mpMagnitude = 0 }: ItemEffect): { hp: number; mp: number } {
  return type === 'heal_hp' ? { hp: magnitude, mp: mpMagnitude } : { hp: 0, mp: magnitude }
}

const joinWords = (...words: ReadonlyArray<string | false>): string =>
  words.filter(Boolean).join(' and ')

function restoreStats(
  effect: ItemEffect,
  name: string,
  stats: CharacterStats,
): { readonly stats: CharacterStats; readonly result: ItemUseResult } {
  const { hp, mp } = restoredBy(effect)
  // Never below zero, since an item must not take away HP or MP above the most.
  const hpGain = Math.max(0, Math.min(hp, stats.maxHp - stats.currentHp))
  const mpGain = Math.max(0, Math.min(mp, stats.maxMp - stats.currentMp))

  if (hpGain + mpGain === 0) {
    const full = joinWords(hp > 0 && 'HP', mp > 0 && 'MP')
    const verb = hp > 0 && mp > 0 ? 'are' : 'is'
    return {
      stats,
      result: {
        success: false,
        message: `${name}'s ${full} ${verb} already full.`,
      },
    }
  }

  const gained = joinWords(hpGain > 0 && `${hpGain} HP`, mpGain > 0 && `${mpGain} MP`)
  return {
    stats: {
      ...stats,
      currentHp: stats.currentHp + hpGain,
      currentMp: stats.currentMp + mpGain,
    },
    result: {
      success: true,
      message: `${name} recovered ${gained}!`,
      healAmount: hpGain + mpGain,
    },
  }
}

// ── Battle Usage (on BattleCombatant) ──

export function useItemOnCombatant(item: Item, target: BattleCombatant): CombatantItemResult {
  if (!item.useEffect) {
    return {
      combatant: target,
      result: { success: false, message: `${item.name} has no effect.` },
    }
  }

  switch (item.useEffect.type) {
    case 'heal_hp':
    case 'heal_mp': {
      const { stats, result } = restoreStats(item.useEffect, target.name, target.stats)
      return { combatant: { ...target, stats }, result }
    }
    case 'cure_status':
      return applyCureStatusCombatant(item, target)
    case 'buff':
      return applyBuffCombatant(item, target)
    default:
      return {
        combatant: target,
        result: { success: false, message: `${item.name} cannot be used in battle.` },
      }
  }
}

/** The effects a cure is for, and what to say about a fighter with none of them. */
function cureFor(magnitude: number): {
  readonly types: ReadonlyArray<StatusEffectType>
  readonly notNeeded: string
} {
  if (magnitude === 0) return { types: ['poison'], notNeeded: 'is not poisoned' }
  if (magnitude === 1) return { types: ['sleep'], notNeeded: 'is not asleep' }
  // Only the harmful effects, since a fighter who has just a boost would lose it to a Remedy.
  return { types: ['poison', 'sleep', 'slow'], notNeeded: 'has nothing to cure' }
}

function applyCureStatusCombatant(item: Item, target: BattleCombatant): CombatantItemResult {
  const magnitude = item.useEffect!.magnitude
  const { types, notNeeded } = cureFor(magnitude)

  if (!target.statusEffects.some(({ effect }) => types.includes(effect.type))) {
    return {
      combatant: target,
      result: { success: false, message: `${target.name} ${notNeeded}.` },
    }
  }

  let clearedEffects: ReadonlyArray<ActiveStatusEffect>
  let curedName: string

  if (magnitude >= 99) {
    // Cure all
    curedName = 'all status effects'
    clearedEffects = []
  } else if (magnitude === 0) {
    // Cure poison specifically
    curedName = 'Poison'
    clearedEffects = target.statusEffects.filter((se) => se.effect.type !== 'poison')
  } else if (magnitude === 1) {
    // Cure sleep specifically
    curedName = 'Sleep'
    clearedEffects = target.statusEffects.filter((se) => se.effect.type !== 'sleep')
  } else {
    curedName = 'status effects'
    clearedEffects = []
  }

  const updatedCombatant: BattleCombatant = {
    ...target,
    statusEffects: clearedEffects,
  }

  return {
    combatant: updatedCombatant,
    result: {
      success: true,
      message: `${target.name} was cured of ${curedName}!`,
      statusCured: curedName,
    },
  }
}

function applyBuffCombatant(item: Item, target: BattleCombatant): CombatantItemResult {
  const magnitude = item.useEffect!.magnitude

  // Determine buff type from item name
  let buffType: 'attack_up' | 'defense_up' | 'haste' = 'attack_up'
  let buffName = 'Attack Up'

  if (item.itemId.includes('shield') || item.itemId.includes('defense')) {
    buffType = 'defense_up'
    buffName = 'Defense Up'
  } else if (item.itemId.includes('speed') || item.itemId.includes('haste')) {
    buffType = 'haste'
    buffName = 'Haste'
  }

  const newEffect: ActiveStatusEffect = {
    effect: {
      id: buffType,
      name: buffName,
      type: buffType,
      duration: 5,
      magnitude,
    },
    turnsRemaining: 5,
    appliedBy: target.combatantId,
  }

  const updatedCombatant: BattleCombatant = {
    ...target,
    statusEffects: [...target.statusEffects, newEffect],
  }

  return {
    combatant: updatedCombatant,
    result: {
      success: true,
      message: `${target.name} gained ${buffName}!`,
      buffApplied: buffName,
    },
  }
}

// ── Description ──

const describeAmount = (amount: number): string =>
  amount >= FULL_RESTORE_MAGNITUDE ? 'Full' : `+${amount}`

export function describeItemEffect(effect: ItemEffect): string {
  switch (effect.type) {
    case 'heal_hp':
    case 'heal_mp': {
      const { hp, mp } = restoredBy(effect)
      return joinWords(hp > 0 && `${describeAmount(hp)} HP`, mp > 0 && `${describeAmount(mp)} MP`)
    }
    case 'cure_status':
      return 'Cures status in battle'
    case 'buff':
      return 'Boost in battle'
    default:
      return 'Special effect'
  }
}

// ── Overworld Usage (on PlayerCharacter) ──

export function useItemOnPlayer(item: Item, player: PlayerCharacter): PlayerItemResult {
  if (!item.useEffect) {
    return {
      player,
      result: { success: false, message: `${item.name} has no effect.` },
    }
  }

  switch (item.useEffect.type) {
    case 'heal_hp':
    case 'heal_mp': {
      const { stats, result } = restoreStats(item.useEffect, player.name, player.stats)
      return { player: { ...player, stats }, result }
    }
    case 'cure_status':
    case 'buff':
      return {
        player,
        result: { success: false, message: `${item.name} works only in battle.` },
      }
    default:
      return {
        player,
        result: { success: false, message: `${item.name} cannot be used here.` },
      }
  }
}
