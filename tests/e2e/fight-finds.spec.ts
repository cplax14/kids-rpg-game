import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  clickCanvas,
  markTutorialComplete,
  QUICK_FIGHT,
  sceneBoxes,
  setFightSpeed,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
  withRolls,
} from './game-helpers'

/**
 * Intent: when a player has taken Supply Run or Herbal Helper, what a fight gives raises the quest's
 * count, on the map and in the save the game then writes.
 * Source: a bug where the finds reached the bag after the count was drawn and the game was saved,
 * and the quest never counted them.
 */

/** Starts a fight with a Pebblit and a Mossbun one blow from the end, both quests taken. */
async function startFight(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem } =
      window.__TEST_EXPORTS__!
    type State = ReturnType<typeof GameStateManager.getGameState>
    const items: State['inventory']['items'][number]['item'][] = game.cache.json.get('items-data')
    const taken = (questId: string, objectiveId: string, count: number) => ({
      questId,
      status: 'active' as const,
      objectiveProgress: { [objectiveId]: count },
      acceptedAt: '2026-12-01T00:00:00.000Z',
      completedAt: null,
    })
    const has = (id: string, quantity: number) => ({
      item: items.find(({ itemId }) => itemId === id)!,
      quantity,
    })
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      // Before a save's first catch no enemy can be beaten.
      achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
      activeQuests: [
        taken('supply-run', 'collect-bones', 1),
        taken('herbal-helper', 'collect-fur', 2),
      ],
      inventory: { ...state.inventory, items: [has('monster-bone', 1), has('soft-fur', 2)] },
    })
    const wild = ['pebblit', 'mossbun']
    game.scene.getScene('WorldScene').scene.start('BattleScene', {
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer('Hero', CharacterSystem.calculateStatsForLevel(20), [
          MonsterSystem.getAbility('tackle')!,
        ]),
      ],
      enemyCombatants: wild.map((speciesId) => {
        const species = MonsterSystem.getSpecies(speciesId)!
        return CombatSystem.createCombatantFromEnemy(
          `${species.name} Lv.1`,
          { ...MonsterSystem.calculateMonsterStats(species, 1), currentHp: 1 },
          species.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(species, 1),
          true,
          speciesId,
        )
      }),
      enemySpeciesIds: wild,
      areaId: 'sunlit-village',
    })
  })
  await waitForScene(page, 'BattleScene')
  await setFightSpeed(page, QUICK_FIGHT)
}

const enemiesLeft = (page: Page): Promise<number> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    return battle.battle.enemySquad.filter(
      ({ stats }: { stats: { currentHp: number } }) => stats.currentHp > 0,
    ).length
  })

const ENEMY_SPRITES = [
  { x: 192, y: 180 },
  { x: 452, y: 180 },
]

// Loot rolls that give a shard and a bone from the Pebblit and one fur from the Mossbun
const LOOT = [0.21, 0.3] as const

// The whole game is loaded, and the village drawn, without a graphics card.
test.slow()

test('what a fight gives counts toward the quests that ask for it, on the map and in the save', async ({
  page,
}) => {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await startFight(page)

  await waitForPlayerTurn(page)
  await clickBattleCommand(page, 'attack')
  await clickCanvas(page, ENEMY_SPRITES[0].x, ENEMY_SPRITES[0].y)
  await expect.poll(() => enemiesLeft(page)).toBe(1)
  await waitForPlayerTurn(page)
  await withRolls(page, LOOT, async () => {
    await clickBattleCommand(page, 'attack')
    await page.waitForFunction(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => (window as any).game.scene.getScene('BattleScene').phase === 'victory',
    )
  })
  await waitForScene(page, 'WorldScene')

  // The list on the map leaves out a quest that is ready to turn in.
  const counts = (await sceneBoxes(page, 'WorldScene')).filter(({ text }) =>
    /^\d+\/\d+$/.test(text),
  )
  expect(counts.map(({ text }) => text)).toEqual(['2/5'])

  const saved = await page.evaluate(() => {
    const { activeQuests, inventory } = window.__TEST_EXPORTS__!.SaveSystem.loadSaveGame(0)!
    return {
      quests: activeQuests!.map(({ questId, status }) => `${questId} ${status}`),
      bag: inventory.items.map(({ item, quantity }) => `${item.itemId} ${quantity}`),
    }
  })
  expect(saved).toEqual({
    quests: ['supply-run active', 'herbal-helper completed'],
    bag: ['monster-bone 2', 'soft-fur 3', 'earth-shard 1'],
  })
})
