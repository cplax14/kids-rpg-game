import type { ItemDrop } from '../models/types'
import { updateActiveQuests, updateInventory, type GameState } from './GameStateManager'
import {
  addItem,
  getItem,
  getItemQuantity,
  getStackRoom,
  type AddItemOptions,
} from './InventorySystem'
import { syncCollectObjectivesWithInventory, trackItemCollection } from './QuestSystem'

export interface SortedFinds {
  readonly kept: ReadonlyArray<ItemDrop>
  readonly leftBehind: ReadonlyArray<ItemDrop>
}

/**
 * Puts what a fight gave in the bag, as much as each stack takes, and counts it toward the quests
 * that ask for it. Answers what went in and what did not.
 */
export function addFightFinds(
  state: GameState,
  finds: ReadonlyArray<ItemDrop>,
  options: AddItemOptions = {},
): SortedFinds & { readonly state: GameState } {
  let { inventory, activeQuests } = state
  const kept: ItemDrop[] = []
  const leftBehind: ItemDrop[] = []

  for (const { itemId, quantity } of finds) {
    const fitting = options.pastMaxStack
      ? quantity
      : Math.min(quantity, getStackRoom(inventory, itemId))
    const filled = addItem(inventory, itemId, fitting, options)
    if (filled) {
      inventory = filled
      activeQuests = trackItemCollection(activeQuests, itemId, fitting)
      kept.push({ itemId, quantity: fitting })
    }
    const left = filled ? quantity - fitting : quantity
    if (left > 0) leftBehind.push({ itemId, quantity: left })
  }

  // Saves from before finds were counted hold items their quest never counted. This comes after the
  // finds are counted: the bag already holds them, so before, they would count twice.
  activeQuests = syncCollectObjectivesWithInventory(activeQuests, (itemId) =>
    getItemQuantity(inventory, itemId),
  )

  return {
    state: updateActiveQuests(updateInventory(state, inventory), activeQuests),
    kept,
    leftBehind,
  }
}

/** The end of the victory message, on a line of its own for what stayed behind. */
export function describeFinds({ kept, leftBehind }: SortedFinds, gearName?: string): string {
  const list = (items: ReadonlyArray<ItemDrop>): string =>
    items
      .map(({ itemId, quantity }) => `${getItem(itemId)?.name ?? itemId} x${quantity}`)
      .join(', ')

  const found = [gearName, list(kept)].filter(Boolean).join(', ')

  return [
    found ? ` Found: ${found}` : '',
    leftBehind.length > 0 ? `\nNo room, left behind: ${list(leftBehind)}` : '',
  ].join('')
}
