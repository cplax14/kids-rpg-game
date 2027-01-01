import type { ChestObject, Equipment } from '../models/types'
import { getEquipment } from './EquipmentSystem'
import { updateInventory, type GameState } from './GameStateManager'
import { getAllQuests } from './QuestSystem'
import { getAllAreas, getAllBosses } from './WorldSystem'

/**
 * Puts a piece of gear in the bag, whatever the hero's level, unless they already have it. Gear can
 * be worn and taken off but never leaves the hero, so having it means it was given.
 */
export function giveGear(
  state: GameState,
  equipmentId: string | null | undefined,
): { readonly state: GameState; readonly piece: Equipment | null } {
  const piece = equipmentId ? getEquipment(equipmentId) : undefined
  const { inventory, player } = state
  const has = [...inventory.equipment, ...Object.values(player.equipment)].some(
    (held) => held?.equipmentId === equipmentId,
  )
  if (!piece || has) return { state, piece: null }

  return {
    state: updateInventory(state, { ...inventory, equipment: [...inventory.equipment, piece] }),
    piece,
  }
}

/**
 * Gives every piece the game has earned and not received: a save can have finished a quest, beaten a
 * boss or opened a chest before it gave gear.
 */
export function giveEarnedGear(state: GameState): {
  readonly state: GameState
  readonly pieces: ReadonlyArray<Equipment>
} {
  const earned = [
    ...getAllQuests()
      .filter(({ questId }) => state.completedQuestIds.includes(questId))
      .map(({ rewards }) => rewards.equipmentId),
    ...getAllBosses()
      .filter(({ bossId }) => state.defeatedBosses.includes(bossId))
      .map(({ rewards }) => rewards.equipmentId),
    ...getAllAreas()
      .flatMap(({ interactables }) => interactables)
      .filter(({ objectId }) => state.openedChests.includes(objectId))
      .map((object) => (object as Partial<ChestObject>).contents?.equipmentId),
  ]

  let next = state
  const pieces: Equipment[] = []
  for (const equipmentId of earned) {
    const given = giveGear(next, equipmentId)
    next = given.state
    if (given.piece) pieces.push(given.piece)
  }

  return { state: next, pieces }
}
