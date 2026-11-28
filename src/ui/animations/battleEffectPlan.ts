import type { Ability } from '../../models/types'
import type { ActionResult } from '../../systems/CombatSystem'

/**
 * Pure selection logic for battle attack animations. Kept free of Phaser so it
 * can be unit tested; BattleEffects.ts plays whatever plan this returns.
 */

/** The hit animation played on the target of a damaging action. */
export type HitEffect = 'bonk' | 'tidal-tiger-splash'

export interface BattleEffectPlan {
  readonly hit: HitEffect
  /** Adds the CRITICAL HIT!! treatment (freeze-zoom, gold number, stamp, big shake). */
  readonly critical: boolean
  /** Shows the "SUPER EFFECTIVE!" pop (element spells only). */
  readonly superEffective: boolean
  /** Plays Knocked Out! after the hit because the target reached 0 HP. */
  readonly knockedOut: boolean
}

type AbilityLike = Pick<Ability, 'element' | 'type'>
type ResultLike = Pick<ActionResult, 'damage' | 'isCritical' | 'isEffective'>

function isDamagingAbility(ability: AbilityLike): boolean {
  return ability.type === 'physical' || ability.type === 'magical'
}

function selectHit(ability: AbilityLike | null): HitEffect {
  if (ability && isDamagingAbility(ability) && ability.element === 'water') {
    return 'tidal-tiger-splash'
  }
  return 'bonk'
}

/**
 * Choose the animation for one resolved action.
 *
 * @param ability the ability used, or null for a basic attack
 * @param result the action result from CombatSystem.executeAction
 * @param targetHpAfter the primary target's HP after the action resolved
 * @returns the plan to play, or null when the action dealt no damage
 */
export function selectBattleEffect(
  ability: AbilityLike | null,
  result: ResultLike,
  targetHpAfter: number,
): BattleEffectPlan | null {
  if (result.damage <= 0) return null

  const hit = selectHit(ability)
  return {
    hit,
    critical: result.isCritical,
    superEffective: hit === 'tidal-tiger-splash' && result.isEffective === 'super',
    knockedOut: targetHpAfter <= 0,
  }
}
