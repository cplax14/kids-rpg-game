import type { Ability, MonsterElement } from '../../src/models/types'
import {
  selectBattleEffect,
  type AttackLook,
  type HitEffect,
} from '../../src/ui/animations/battleEffectPlan'

/**
 * Limits for attacks built in the lab, worked out from the game's own plain
 * single-target attacks. Attacks already moved in from the lab are left out:
 * counting them would shift the limits they were built to. Power is the only
 * dial: cost, accuracy and rest turns follow from it, so a stronger attack
 * always costs more.
 */

export const POWER_STEP = 5

/** One for each level in LEARN_LEVELS: a fifth attack would have no level to be learned at. */
export const MAX_ATTACKS = 4

export interface AttackRules {
  readonly minPower: number
  readonly maxPower: number
  readonly reference: ReadonlyArray<
    Pick<Ability, 'power' | 'mpCost' | 'accuracy' | 'cooldownTurns'>
  >
}

export interface AttackNumbers {
  readonly power: number
  readonly mpCost: number
  readonly accuracy: number
  readonly cooldownTurns: number
}

export type BuiltAttackType = 'physical' | 'magical'

/** Ends every built attack's description. It is how one moved into the game is still told apart. */
const LAB_MADE = 'made in the Monster Lab.'

export function createAttackRules(abilities: ReadonlyArray<Ability>): AttackRules {
  const reference = abilities.filter(
    (a) =>
      (a.type === 'physical' || a.type === 'magical') &&
      a.targetType === 'single_enemy' &&
      a.statusEffect === null &&
      !a.description.endsWith(LAB_MADE),
  )
  if (reference.length < 2) {
    throw new Error('Monster Lab needs at least two plain attacks to work out attack limits')
  }
  const powers = reference.map((a) => a.power)
  return { minPower: Math.min(...powers), maxPower: Math.max(...powers), reference }
}

/** Straight-line fit of one attack number against power. */
function trend(rules: AttackRules, key: 'mpCost' | 'accuracy', power: number): number {
  const n = rules.reference.length
  const meanX = rules.reference.reduce((sum, a) => sum + a.power, 0) / n
  const meanY = rules.reference.reduce((sum, a) => sum + a[key], 0) / n
  const top = rules.reference.reduce((sum, a) => sum + (a.power - meanX) * (a[key] - meanY), 0)
  const bottom = rules.reference.reduce((sum, a) => sum + (a.power - meanX) ** 2, 0)
  return meanY + (bottom === 0 ? 0 : top / bottom) * (power - meanX)
}

function within(value: number, values: ReadonlyArray<number>): number {
  return Math.max(Math.min(...values), Math.min(Math.max(...values), value))
}

export function snapPower(rules: AttackRules, power: number): number {
  const stepped = Math.round(power / POWER_STEP) * POWER_STEP
  return Math.max(rules.minPower, Math.min(rules.maxPower, stepped))
}

export function attackNumbers(rules: AttackRules, wantedPower: number): AttackNumbers {
  const power = snapPower(rules, wantedPower)
  const nearest = Math.min(...rules.reference.map((a) => Math.abs(a.power - power)))
  const peers = rules.reference.filter((a) => Math.abs(a.power - power) === nearest)
  const cooldown = peers.reduce((sum, a) => sum + a.cooldownTurns, 0) / peers.length

  return {
    power,
    mpCost: within(
      Math.round(trend(rules, 'mpCost', power)),
      rules.reference.map((a) => a.mpCost),
    ),
    accuracy: within(
      Math.round(trend(rules, 'accuracy', power) / 5) * 5,
      rules.reference.map((a) => a.accuracy),
    ),
    cooldownTurns: Math.round(cooldown),
  }
}

/** Which hit animation an attack will play. `animation` is what its data names, if anything. */
export function animationFor(
  element: MonsterElement,
  type: Ability['type'],
  animation?: string,
): HitEffect | null {
  if (type !== 'physical' && type !== 'magical') return null
  const plan = selectBattleEffect(
    { element, type, animation },
    { damage: 1, isCritical: false, isEffective: 'normal' },
    1,
  )
  return plan?.hit ?? null
}

export function buildAttack(
  rules: AttackRules,
  input: {
    readonly abilityId: string
    readonly name: string
    readonly element: MonsterElement
    readonly type: BuiltAttackType
    readonly power: number
    /** Left out, the element decides between Bonk! and the water splash. */
    readonly look?: AttackLook
  },
): Ability {
  return {
    abilityId: input.abilityId,
    name: input.name,
    description: `A ${input.type} ${input.element} attack ${LAB_MADE}`,
    element: input.element,
    type: input.type,
    ...attackNumbers(rules, input.power),
    targetType: 'single_enemy',
    statusEffect: null,
    animation: animationFor(input.element, input.type, input.look) ?? 'bonk',
  }
}
