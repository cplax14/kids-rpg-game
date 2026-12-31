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

/** The Plant power-up's vine, which no attack can ask for. */
export type VineEffect = 'vine' | 'giant-vine'

export interface BattleEffectPlan {
  readonly hit: HitEffect | VineEffect
  /** Adds the CRITICAL HIT!! treatment (gold number, stamp, big shake). Only Bonk and the
   * water splash also freeze-zoom. */
  readonly critical: boolean
  /** Shows the "SUPER EFFECTIVE!" pop (not on Bonk). */
  readonly superEffective: boolean
  /** Plays Knocked Out! after the hit because the target reached 0 HP. */
  readonly knockedOut: boolean
  /** A grown pet's vine is drawn this many times bigger. */
  readonly vineSize?: number
}

/** The plan for an attack, which never plays a vine. */
export type AttackEffectPlan = BattleEffectPlan & { readonly hit: HitEffect }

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
): AttackEffectPlan | null {
  if (result.damage <= 0) return null

  const hit = selectHit(ability)
  return {
    hit,
    critical: result.isCritical,
    superEffective: hit !== 'bonk' && result.isEffective === 'super',
    knockedOut: targetHpAfter <= 0,
  }
}

/**
 * Plans for a Fire, Lightning or Plant power-up, one for each strike in order. Giant vines can
 * strike a monster more than once, so only its last strike knocks it out.
 *
 * @param hpAfter each monster's HP after the whole action
 * @param vineSize how much bigger than usual the caster's vine is drawn
 */
export function selectPowerUpEffects(
  hit: 'fire' | 'lightning' | VineEffect,
  results: ReadonlyArray<ResultLike & { readonly targetId: string }>,
  hpAfter: (targetId: string) => number,
  vineSize = 1,
): ReadonlyArray<BattleEffectPlan> {
  return results.map((result, index) => ({
    hit,
    vineSize,
    critical: result.isCritical,
    superEffective: result.isEffective === 'super',
    knockedOut:
      hpAfter(result.targetId) <= 0 &&
      !results.slice(index + 1).some((later) => later.targetId === result.targetId),
  }))
}
