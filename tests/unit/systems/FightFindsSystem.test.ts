import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Item, QuestDefinition } from '../../../src/models/types'
import { addFightFinds, describeFinds } from '../../../src/systems/FightFindsSystem'
import { createInitialGameState, type GameState } from '../../../src/systems/GameStateManager'
import { getItem, loadItemData } from '../../../src/systems/InventorySystem'
import { getQuest, loadQuestData } from '../../../src/systems/QuestSystem'

// Intent: once a player has taken Supply Run or Herbal Helper, every item it asks for that a fight
// gives counts once, and the quest can be turned in when enough are found.
// Source: a bug where finds went into the bag and the quest never counted them, so it stayed stuck.
//
// Intent: when a fight or a boss gives an item whose stack is full, the player gets it or is told it
// was left behind, and the victory message says Found only for what reached the bag, by item name.
// Source: a bug where a full stack refused a find while the message said Found: potion-small x1.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const DATA = path.resolve(__dirname, '../../../public/assets/data')
const read = <T>(file: string): T[] => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'))

/** A player who took a quest, with what it has counted and what is in the bag. */
function taken(questId: string, counted: number, inBag: number): GameState {
  const [{ objectiveId, targetId }] = getQuest(questId)!.objectives
  const state = createInitialGameState('Hero')
  return {
    ...state,
    inventory: {
      ...state.inventory,
      items: inBag > 0 ? [{ item: getItem(targetId)!, quantity: inBag }] : [],
    },
    activeQuests: [
      {
        questId,
        status: 'active',
        objectiveProgress: { [objectiveId]: counted },
        acceptedAt: '2026-12-01T00:00:00.000Z',
        completedAt: null,
      },
    ],
  }
}

/** A player whose bag holds these amounts, by item code. */
function carrying(amounts: Record<string, number>): GameState {
  const state = createInitialGameState('Hero')
  const items = Object.entries(amounts).map(([itemId, quantity]) => ({
    item: getItem(itemId)!,
    quantity,
  }))
  return { ...state, inventory: { ...state.inventory, items } }
}

const amountsIn = ({ inventory }: GameState) =>
  Object.fromEntries(inventory.items.map(({ item, quantity }) => [item.itemId, quantity]))

const progress = ({ activeQuests: [quest] }: GameState) => [
  ...Object.values(quest.objectiveProgress),
  quest.status,
]

describe('what a fight gives', () => {
  beforeAll(() => {
    loadItemData(read<Item>('items.json'))
    loadQuestData(read<QuestDefinition>('quests.json'))
  })

  it.each([
    { questId: 'supply-run', itemId: 'monster-bone', asked: 5 },
    { questId: 'herbal-helper', itemId: 'soft-fur', asked: 3 },
  ])('counts once toward $questId until it has all $asked', ({ questId, itemId, asked }) => {
    const { state: first } = addFightFinds(taken(questId, 1, 1), [{ itemId, quantity: 1 }])
    expect(progress(first)).toEqual([2, 'active'])

    const { state: rest } = addFightFinds(first, [{ itemId, quantity: asked - 2 }])
    expect(progress(rest)).toEqual([asked, 'completed'])
  })

  it('brings in the finds an older save never counted', () => {
    const { state: found } = addFightFinds(taken('supply-run', 0, 3), [
      { itemId: 'monster-bone', quantity: 1 },
    ])
    expect(progress(found)).toEqual([4, 'active'])
  })

  it('adds to what was counted before the player sold it', () => {
    const { state: found } = addFightFinds(taken('supply-run', 3, 0), [
      { itemId: 'monster-bone', quantity: 1 },
    ])
    expect(progress(found)).toEqual([4, 'active'])
  })

  it('fills a stack to its limit and tells what stayed behind', () => {
    const { state, ...finds } = addFightFinds(carrying({ 'potion-small': 19, 'soft-fur': 99 }), [
      { itemId: 'monster-bone', quantity: 2 },
      { itemId: 'potion-small', quantity: 3 },
      { itemId: 'soft-fur', quantity: 1 },
    ])
    expect(amountsIn(state)).toEqual({ 'potion-small': 20, 'soft-fur': 99, 'monster-bone': 2 })
    expect(describeFinds(finds)).toBe(
      ' Found: Monster Bone x2, Small Potion x1\nNo room, left behind: Small Potion x2, Soft Fur x1',
    )
  })

  it('says Found for nothing when every stack is full', () => {
    const { state, ...finds } = addFightFinds(carrying({ 'potion-small': 20 }), [
      { itemId: 'potion-small', quantity: 1 },
    ])
    expect(amountsIn(state)).toEqual({ 'potion-small': 20 })
    expect(describeFinds(finds)).toBe('\nNo room, left behind: Small Potion x1')
  })
})
