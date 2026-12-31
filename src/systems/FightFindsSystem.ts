import type { ItemDrop } from '../models/types'
import { updateActiveQuests, updateInventory, type GameState } from './GameStateManager'
import { addItem, getItemQuantity } from './InventorySystem'
import { syncCollectObjectivesWithInventory, trackItemCollection } from './QuestSystem'

/** Puts what a fight gave in the bag and counts it toward the quests that ask for it. */
export function addFightFinds(state: GameState, finds: ReadonlyArray<ItemDrop>): GameState {
  let { inventory, activeQuests } = state

  for (const { itemId, quantity } of finds) {
    const filled = addItem(inventory, itemId, quantity)
    if (!filled) continue
    inventory = filled
    activeQuests = trackItemCollection(activeQuests, itemId, quantity)
  }

  // Saves from before finds were counted hold items their quest never counted. This comes after the
  // finds are counted: the bag already holds them, so before, they would count twice.
  activeQuests = syncCollectObjectivesWithInventory(activeQuests, (itemId) =>
    getItemQuantity(inventory, itemId),
  )

  return updateActiveQuests(updateInventory(state, inventory), activeQuests)
}
