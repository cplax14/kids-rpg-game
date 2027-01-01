import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  AchievementDefinition,
  GameAreaDefinition,
  Item,
  QuestDefinition,
} from '../../../src/models/types'
import { createInitialGameState } from '../../../src/systems/GameStateManager'
import { isChestObject, openChest } from '../../../src/systems/InteractableSystem'
import { getItem, getItemQuantity, loadItemData } from '../../../src/systems/InventorySystem'

// Intent: every item a treasure chest, a quest or a badge names as a reward is one the game has, and what a
// chest holds is in the player's bag once it is open.
// Source: a bug where two chests and two quests named items the game has no data for, and a chest
// kept back whatever would take a stack past its limit. Both were left out without a word. Three badges
// also named items the game has no data for.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const DATA = path.resolve(__dirname, '../../../public/assets/data')
const read = <T>(file: string): T[] => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'))

const chests = read<GameAreaDefinition>('areas.json').flatMap(({ interactables }) =>
  interactables.filter(isChestObject),
)
const quests = read<QuestDefinition>('quests.json')
const badges = read<AchievementDefinition>('achievements.json')

describe('rewards', () => {
  beforeAll(() => loadItemData(read<Item>('items.json')))

  it('of every chest, quest and badge are items the game has', () => {
    const rewards = [
      ...chests.flatMap(({ contents }) => contents.items),
      ...quests.flatMap((quest) => quest.rewards.items),
      ...badges.flatMap(({ rewardItems }) => rewardItems),
    ]
    expect(rewards).not.toEqual([])
    expect(rewards.map(({ itemId }) => itemId).filter((itemId) => !getItem(itemId))).toEqual([])
  })

  it.each(chests)('of $objectId are in the bag once it is open, even on full stacks', (chest) => {
    const { items } = chest.contents
    const limits = new Map(items.map(({ itemId }) => [itemId, getItem(itemId)!.maxStack]))
    const state = createInitialGameState('Hero')
    const full = items.map(({ itemId }) => ({
      item: getItem(itemId)!,
      quantity: limits.get(itemId)!,
    }))
    const { inventory } = openChest(chest, {
      ...state,
      inventory: { ...state.inventory, items: full },
    }).newState

    const added = items.map(({ itemId }) => ({
      itemId,
      quantity: getItemQuantity(inventory, itemId) - limits.get(itemId)!,
    }))
    expect(added).toEqual(items)
  })
})
