import type Phaser from 'phaser'
import type { BattleCombatant } from '../models/types'
import { getAbility, getSpecies } from './MonsterSystem'

/**
 * The power-ups a pet can use as its turn. They are carried in the bag as items of the
 * `power_up` category. Every number here is a draft, to be tuned in play.
 */

export type PowerUpId = 'fire' | 'lightning' | 'plant' | 'size' | 'speed' | 'strength' | 'copy'

export interface PowerUp {
  readonly id: PowerUpId
  readonly itemId: string
  readonly name: string
}

const powerUp = (id: PowerUpId, name: string): PowerUp => ({ id, name, itemId: `power-up-${id}` })

export const POWER_UPS = {
  fire: powerUp('fire', 'Fire'),
  lightning: powerUp('lightning', 'Lightning'),
  plant: powerUp('plant', 'Plant'),
  size: powerUp('size', 'Size'),
  speed: powerUp('speed', 'Speed'),
  strength: powerUp('strength', 'Strength'),
  copy: powerUp('copy', 'Copy'),
} as const satisfies Record<PowerUpId, PowerUp>

/** Loads each power-up's picture under its item's id, for a scene's preload. */
export function preloadPowerUpIcons(load: Phaser.Loader.LoaderPlugin): void {
  for (const { id, itemId } of Object.values(POWER_UPS)) {
    load.image(itemId, `assets/ui/power-ups/${id}.png`)
  }
}

/** The tray's two rows. */
export const TRAY_ROWS: ReadonlyArray<ReadonlyArray<PowerUpId>> = [
  ['fire', 'lightning', 'plant', 'size'],
  ['speed', 'strength', 'copy'],
]

export const STRIKE_POWER = 60
export const MATCHING_STRIKE_POWER = 90
export const VINE_POWER = 60
export const GIANT_VINE_POWER = 40
export const GIANT_VINE_COUNT = 3
export const SPEED_TURNS = 3
export const STRENGTH_TURNS = 3
export const STRENGTH_MULTIPLIER = 1.3
export const SIZE_TURNS = 3
/** How much harder a grown fighter hits, and how much bigger it and its vines are drawn. */
export const GROWN_FACTOR = 1.3
/** The same for a shrunken one: softer and smaller. */
export const SHRUNK_FACTOR = 0.7

export function getSizeFactor(combatant: BattleCombatant): number {
  const has = (type: string) => combatant.statusEffects.some((se) => se.effect.type === type)
  return has('big') ? GROWN_FACTOR : has('small') ? SHRUNK_FACTOR : 1
}

export function findPowerUp(itemId: string): PowerUp | undefined {
  return Object.values(POWER_UPS).find((p) => p.itemId === itemId)
}

// Saved monsters carry their own copy of each attack, which can be older than the game's data,
// so the look is read from the data, as the battle's animations read it.
function knowsLook(combatant: BattleCombatant, look: string): boolean {
  return combatant.abilities.some(
    (ability) => (getAbility(ability.abilityId) ?? ability).animation === look,
  )
}

/**
 * Whether this pet is better at this power-up: a fire pet by its element, a lightning or plant pet
 * by knowing an attack with that look. The game has no lightning or plant element.
 */
export function isMatchingPet(combatant: BattleCombatant, id: PowerUpId): boolean {
  switch (id) {
    case 'fire':
      return getSpecies(combatant.speciesId ?? '')?.element === 'fire'
    case 'lightning':
      return knowsLook(combatant, 'lightning')
    case 'plant':
      return knowsLook(combatant, 'leaf')
    default:
      return false
  }
}

/**
 * Whether the player picks who it is for: any pet or enemy for Size, and an enemy otherwise. A
 * plant pet's giant vines pick their own.
 */
export function powerUpNeedsTarget(combatant: BattleCombatant, id: PowerUpId): boolean {
  if (id === 'fire' || id === 'lightning' || id === 'size' || id === 'copy') return true
  return id === 'plant' && !isMatchingPet(combatant, id)
}
