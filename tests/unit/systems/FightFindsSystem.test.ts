import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Item, QuestDefinition } from '../../../src/models/types'
import { addFightFinds } from '../../../src/systems/FightFindsSystem'
import { createInitialGameState, type GameState } from '../../../src/systems/GameStateManager'
import { getItem, loadItemData } from '../../../src/systems/InventorySystem'
import { getQuest, loadQuestData } from '../../../src/systems/QuestSystem'

// Intent: once a player has taken Supply Run or Herbal Helper, every item it asks for that a fight
// gives counts once, and the quest can be turned in when enough are found.
// Source: a bug where finds went into the bag and the quest never counted them, so it stayed stuck.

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
    const first = addFightFinds(taken(questId, 1, 1), [{ itemId, quantity: 1 }])
    expect(progress(first)).toEqual([2, 'active'])

    const rest = addFightFinds(first, [{ itemId, quantity: asked - 2 }])
    expect(progress(rest)).toEqual([asked, 'completed'])
  })

  it('brings in the finds an older save never counted', () => {
    const found = addFightFinds(taken('supply-run', 0, 3), [
      { itemId: 'monster-bone', quantity: 1 },
    ])
    expect(progress(found)).toEqual([4, 'active'])
  })

  it('adds to what was counted before the player sold it', () => {
    const found = addFightFinds(taken('supply-run', 3, 0), [
      { itemId: 'monster-bone', quantity: 1 },
    ])
    expect(progress(found)).toEqual([4, 'active'])
  })
})
