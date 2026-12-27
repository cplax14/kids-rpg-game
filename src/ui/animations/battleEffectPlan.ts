import type { Ability } from '../../models/types'
import type { ActionResult } from '../../systems/CombatSystem'

/**
 * Pure selection logic for battle attack animations. Kept free of Phaser so it
 * can be unit tested; BattleEffects.ts plays whatever plan this returns.
 */

/** Looks an attack asks for by name, in the `animation` field of its data. */
export const ATTACK_LOOKS = ['fire', 'leaf', 'lightning'] as const

export type AttackLook = (typeof ATTACK_LOOKS)[number]

/** The hit animation played on the target of a damaging action. */
export type HitEffect = 'bonk' | 'tidal-tiger-splash' | AttackLook

export interface BattleEffectPlan {
  readonly hit: HitEffect
  /** Adds the CRITICAL HIT!! treatment (gold number, stamp, big shake). Only Bonk and the
   * water splash also freeze-zoom. */
  readonly critical: boolean
  /** Shows the "SUPER EFFECTIVE!" pop (not on Bonk). */
  readonly superEffective: boolean
  /** Plays Knocked Out! after the hit because the target reached 0 HP. */
  readonly knockedOut: boolean
}

type AbilityLike = Pick<Ability, 'element' | 'type'> & Partial<Pick<Ability, 'animation'>>
type ResultLike = Pick<ActionResult, 'damage' | 'isCritical' | 'isEffective'>

function isDamagingAbility(ability: AbilityLike): boolean {
  return ability.type === 'physical' || ability.type === 'magical'
}

export function isAttackLook(animation: string | undefined): animation is AttackLook {
  return ATTACK_LOOKS.some((look) => look === animation)
}

// A look is never guessed from the element: earth also covers rock and slime,
// and wind also covers gusts.
function selectHit(ability: AbilityLike | null): HitEffect {
  if (!ability || !isDamagingAbility(ability)) return 'bonk'
  if (isAttackLook(ability.animation)) return ability.animation
  return ability.element === 'water' ? 'tidal-tiger-splash' : 'bonk'
}

/**
 * Choose the animation for one monster hit by a resolved action.
 *
 * @param ability the ability used, or null for a basic attack
 * @param result what the action did to that monster
 * @param targetHpAfter that monster's HP after the action resolved
 * @returns the plan to play, or null when that monster took no damage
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
    superEffective: hit !== 'bonk' && result.isEffective === 'super',
    knockedOut: targetHpAfter <= 0,
  }
}
