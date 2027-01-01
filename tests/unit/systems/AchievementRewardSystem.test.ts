import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AchievementDefinition, AchievementStats, Item } from '../../../src/models/types'
import { earnAchievements, earnGold } from '../../../src/systems/AchievementRewardSystem'
import { incrementStat, loadAchievementData } from '../../../src/systems/AchievementSystem'
import { createInitialGameState, type GameState } from '../../../src/systems/GameStateManager'
import { getItem, loadItemData } from '../../../src/systems/InventorySystem'
import { gameStateFromSave } from '../../../src/systems/SaveSystem'

// Intent: a player who does what a badge asks has it marked as earned and gets the gold and items it
// lists, once.
// Source: a bug where no badge was ever earned. A new game's list of badges was empty and nothing
// filled it, most of what badges count was never counted, and no code paid what they list.

vi.mock('../../../src/events/EventBus', () => ({ EventBus: { emit: vi.fn() } }))

const DATA = path.resolve(__dirname, '../../../public/assets/data')
const read = <T>(file: string): T[] => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'))

const badges = read<AchievementDefinition>('achievements.json')

const marked = (ids: string[]): GameState['achievements'] =>
  ids.map((achievementId) => ({
    achievementId,
    isUnlocked: true,
    unlockedAt: '2026-12-01T00:00:00.000Z',
    currentProgress: {},
  }))

const counting = (state: GameState, stats: Partial<AchievementStats>): GameState => ({
  ...state,
  achievementStats: { ...state.achievementStats, ...stats },
})

const earnedIds = (state: GameState): string[] =>
  earnAchievements(state).earned.map(({ achievementId }) => achievementId)

const markedIds = ({ achievements }: GameState): string[] =>
  achievements.filter(({ isUnlocked }) => isUnlocked).map(({ achievementId }) => achievementId)

const bag = ({ inventory }: GameState) =>
  inventory.items.map(({ item, quantity }) => ({ itemId: item.itemId, quantity }))

describe('earnAchievements', () => {
  beforeAll(() => {
    loadAchievementData(badges)
    loadItemData(read<Item>('items.json'))
  })

  it.each(badges)('earns $name at what it asks for, not before, and pays it once', (badge) => {
    const { achievementId, conditions, rewardGold, rewardItems } = badge
    const others = badges.map((other) => other.achievementId).filter((id) => id !== achievementId)
    const start = { ...createInitialGameState('Hero'), achievements: marked(others) }
    const reached = Object.fromEntries(
      conditions.map(({ statKey, requiredValue }) => [statKey, requiredValue]),
    )

    for (const { statKey, requiredValue } of conditions) {
      // A count the game does not keep would leave its badge out of reach
      expect(start.achievementStats).toHaveProperty(statKey)
      expect(earnedIds(counting(start, { ...reached, [statKey]: requiredValue - 1 }))).toEqual([])
    }

    const { state, earned } = earnAchievements(counting(start, reached))
    expect(earned).toEqual([badge])
    expect(markedIds(state)).toContain(achievementId)
    expect(state.player.gold).toBe(start.player.gold + rewardGold)
    expect(bag(state)).toEqual(rewardItems)

    const again = earnAchievements(state)
    expect(again.earned).toEqual([])
    expect(again.state).toEqual(state)
  })

  it('earns nothing in a new game, and lists every badge as still to earn', () => {
    const { state, earned } = earnAchievements(createInitialGameState('Hero'))
    expect(earned).toEqual([])
    expect(state.player.gold).toBe(100)
    expect(state.achievements.map(({ achievementId }) => achievementId)).toEqual(
      badges.map(({ achievementId }) => achievementId),
    )
  })

  it.each<[string, string, (state: GameState) => GameState]>([
    [
      'the first area after the home village',
      'first-explorer',
      (state) => ({ ...state, visitedAreas: ['sunlit-village', 'whispering-forest'] }),
    ],
    [
      'five species met',
      'species-hunter',
      (state) => ({ ...state, discoveredSpecies: ['a', 'b', 'c', 'd', 'e'] }),
    ],
    ['a boss beaten', 'boss-hunter', (state) => ({ ...state, defeatedBosses: ['thornwarden'] })],
    ['level 5', 'level-5', (state) => ({ ...state, player: { ...state.player, level: 5 } })],
    ['a quest done', 'quest-starter', (state) => ({ ...state, completedQuestIds: ['supply-run'] })],
    ['gold paid out', 'treasure-hunter', (state) => earnGold(state, 1000)],
  ])('takes %s from the game itself', (_deed, badgeId, doIt) => {
    expect(earnedIds(doIt(createInitialGameState('Hero')))).toEqual([badgeId])
  })

  it('also earns a badge that the gold of another one completes', () => {
    const nearly = earnGold(createInitialGameState('Hero'), 950)
    expect(earnedIds(nearly)).toEqual([])
    const { state, earned } = earnAchievements(counting(nearly, { battlesWon: 1 }))
    expect(earned.map(({ name }) => name)).toEqual(['First Victory', 'Treasure Hunter'])
    // 100 to start with, 950 earned, and 50 and 250 from the badges
    expect(state.player.gold).toBe(1350)
    expect(state.achievementStats.goldEarned).toBe(1250)
  })

  it('counts gold that was spent since', () => {
    const rich = earnGold(createInitialGameState('Hero'), 999)
    const poor = { ...rich, player: { ...rich.player, gold: 0 } }
    expect(earnedIds(poor)).toEqual([])
    expect(earnedIds(earnGold(poor, 1))).toEqual(['treasure-hunter'])
  })

  it('pays items past a full stack', () => {
    const item = getItem('capture-capsule')!
    const state = createInitialGameState('Hero')
    const full = { ...state.inventory, items: [{ item, quantity: item.maxStack }] }
    const caught = counting({ ...state, inventory: full }, { monstersCaptured: 1 })
    expect(bag(earnAchievements(caught).state)).toEqual([
      { itemId: 'capture-capsule', quantity: item.maxStack + 3 },
    ])
  })

  it('makes up for what a save from before badges were counted holds', () => {
    const slots = JSON.parse(readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'))
    const save = gameStateFromSave(JSON.parse(slots['kids-rpg:save-slot-0']))
    expect(earnedIds(save)).toEqual(['first-victory', 'first-capture'])

    const veteran = counting(save, { battlesWon: 27, monstersCaptured: 2 })
    expect(earnedIds({ ...veteran, player: { ...veteran.player, gold: 1100 } })).toEqual([
      'first-victory',
      'battle-veteran',
      'monster-slayer',
      'first-capture',
      'treasure-hunter',
    ])

    const [mossbun, miniflame] = save.squad
    const evolved = {
      ...save,
      squad: [{ ...mossbun, previousForms: ['a'] }, miniflame],
      monsterStorage: [
        { ...mossbun, previousForms: ['a', 'b'] },
        { ...mossbun, previousForms: ['a'] },
      ],
    }
    expect(earnedIds(evolved)).toEqual(['first-victory', 'first-capture', 'first-evolution'])
    expect(earnAchievements(evolved).state.achievementStats.monstersEvolved).toBe(4)
  })

  it('counts monsters evolved in a save from before monsters could evolve', () => {
    const slots = JSON.parse(readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'))
    const save = JSON.parse(slots['kids-rpg:save-slot-0'])
    delete save.achievementStats.monstersEvolved
    for (const monster of save.squad) delete monster.previousForms

    const { state } = earnAchievements(gameStateFromSave(save))
    expect(state.squad.map(({ previousForms }) => previousForms)).toEqual([[], []])
    expect(state.achievementStats.monstersEvolved).toBe(0)
    const evolvedOne = incrementStat(state.achievementStats, 'monstersEvolved', 1)
    expect(earnedIds(counting(state, evolvedOne))).toEqual(['first-evolution'])
  })
})
