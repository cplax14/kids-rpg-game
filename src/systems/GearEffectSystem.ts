import type { BattleCombatant, EquipmentSlots, GearEffects } from '../models/types'

/**
 * What each piece of gear with a special effect does in a fight, by its equipmentId. The shop shows
 * the same effects in words, from `specialEffect` in the gear's data. Where those words name no
 * number, the number here is a draft, to be tuned in play.
 */
export const GEAR_EFFECTS: Readonly<Record<string, GearEffects>> = {
  blazeblade: { burnChance: 0.3 },
  'arcane-rod': { mpDiscountPercent: 10 },
  'windcaller-bow': { secondStrikeChance: 0.25 },
  'dragonscale-armor': { fireDamageCut: 0.25 },
  'celestial-robe': { mpPerTurn: 0.05 },
  'guardian-plate': { allyDamageCut: 0.1 },
  'helm-of-the-phoenix': { reviveHp: 0.25 },
  'crown-of-stars': { criticalChance: 0.15 },
  'champions-helm': { partyAttack: 0.05 },
  'amulet-of-the-cosmos': { bonusExperience: 0.2 },
  'ring-of-eternity': { hpPerTurn: 0.03 },
}

/** The fighter with the special effects of the gear they wear. */
export function wearGear(fighter: BattleCombatant, worn: EquipmentSlots): BattleCombatant {
  const gearEffects: GearEffects = Object.assign(
    {},
    ...Object.values(worn).map((piece) => piece && GEAR_EFFECTS[piece.equipmentId]),
  )
  const { mpDiscountPercent = 0 } = gearEffects
  return {
    ...fighter,
    gearEffects,
    // Set on the attacks themselves, so the list shows what each really costs. Rounded down, or the
    // cheap ones would cost as much as before.
    abilities: fighter.abilities.map((ability) => ({
      ...ability,
      mpCost: Math.floor((ability.mpCost * (100 - mpDiscountPercent)) / 100),
    })),
  }
}
