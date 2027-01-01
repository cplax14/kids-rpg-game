import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  clickCanvas,
  markTutorialComplete,
  QUICK_FIGHT,
  sceneBoxes,
  setFightSpeed,
  startNewGame,
  victoryMessage,
  waitForPlayerTurn,
  waitForScene,
  withRolls,
} from './game-helpers'

/**
 * Intent: when a player has taken Supply Run or Herbal Helper, what a fight gives raises the quest's
 * count, on the map and in the save the game then writes.
 * Source: a bug where the finds reached the bag after the count was drawn and the game was saved,
 * and the quest never counted them.
 *
 * Intent: when a fight or a boss gives an item whose stack is full, the player gets it or is told it
 * was left behind, and the victory message says Found only for what reached the bag, by item name.
 * Source: a bug where a full stack refused a find while the message said Found: potion-small x1.
 *
 * Intent: beating a boss adds its XP, gold, stardust and items once. Source: a bug where the fight and
 * the map each paid a boss's reward.
 */

/**
 * Starts a fight that a blow to each monster ends, with both quests taken and these amounts in the
 * bag. Without a boss, the monsters are a Pebblit and a Mossbun.
 */
async function startFight(page: Page, bag: Record<string, number>, bossId?: string): Promise<void> {
  await page.evaluate(
    ({ bag, bossId }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem, WorldSystem } =
        window.__TEST_EXPORTS__!
      type State = ReturnType<typeof GameStateManager.getGameState>
      const items: State['inventory']['items'][number]['item'][] = game.cache.json.get('items-data')
      const badges: { achievementId: string }[] = game.cache.json.get('achievements-data')
      const taken = (questId: string, objectiveId: string, count: number) => ({
        questId,
        status: 'active' as const,
        objectiveProgress: { [objectiveId]: count },
        acceptedAt: '2026-12-01T00:00:00.000Z',
        completedAt: null,
      })
      const state = GameStateManager.getGameState(game)
      GameStateManager.setGameState(game, {
        ...state,
        // Before a save's first catch no enemy can be beaten.
        achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
        // A badge pays gold and items too, so none is left to earn here.
        achievements: badges.map(({ achievementId }) => ({
          achievementId,
          isUnlocked: true,
          unlockedAt: '2026-12-01T00:00:00.000Z',
          currentProgress: {},
        })),
        activeQuests: [
          taken('supply-run', 'collect-bones', 1),
          taken('herbal-helper', 'collect-fur', 2),
        ],
        inventory: {
          ...state.inventory,
          items: Object.entries(bag).map(([id, quantity]) => ({
            item: items.find(({ itemId }) => itemId === id)!,
            quantity,
          })),
        },
      })
      const boss = bossId ? WorldSystem.createBossEncounter(bossId)! : null
      const wild = ['pebblit', 'mossbun']
      game.scene.getScene('WorldScene').scene.start('BattleScene', {
        playerCombatants: [
          CombatSystem.createCombatantFromPlayer(
            'Hero',
            CharacterSystem.calculateStatsForLevel(20),
            [MonsterSystem.getAbility('tackle')!],
          ),
        ],
        enemyCombatants: boss
          ? [{ ...boss.combatant, stats: { ...boss.combatant.stats, currentHp: 1 } }]
          : wild.map((speciesId) => {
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
        enemySpeciesIds: boss ? [boss.speciesId] : wild,
        isBossBattle: boss !== null,
        bossData: boss?.boss,
        areaId: 'sunlit-village',
      })
    },
    { bag, bossId },
  )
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

const FIRST_ENEMY = { x: 192, y: 180 }

// Loot rolls that give a shard and a bone from the Pebblit and one fur from the Mossbun
const LOOT = [0.21, 0.3] as const

/** Beats the Pebblit and the Mossbun, and answers what the victory message says. */
async function beatBoth(page: Page): Promise<string> {
  await waitForPlayerTurn(page)
  await clickBattleCommand(page, 'attack')
  await clickCanvas(page, FIRST_ENEMY.x, FIRST_ENEMY.y)
  await expect.poll(() => enemiesLeft(page)).toBe(1)
  await waitForPlayerTurn(page)
  return withRolls(page, LOOT, async () => {
    await clickBattleCommand(page, 'attack')
    return victoryMessage(page)
  })
}

const bagOnMap = (page: Page): Promise<Record<string, number>> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return Object.fromEntries(inventory.items.map(({ item, quantity }) => [item.itemId, quantity]))
  })

test.beforeEach(async ({ page }) => {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
})

test('what a fight gives counts toward the quests that ask for it, on the map and in the save', async ({
  page,
}) => {
  await startFight(page, { 'monster-bone': 1, 'soft-fur': 2 })
  await beatBoth(page)
  await waitForScene(page, 'WorldScene')

  const counts = (await sceneBoxes(page, 'WorldScene')).filter(({ text }) =>
    /^\d+\/\d+$/.test(text),
  )
  expect(counts.map(({ text }) => text)).toEqual(['2/5', '3/3'])

  const saved = await page.evaluate(() => {
    const { activeQuests, inventory, achievementStats } =
      window.__TEST_EXPORTS__!.SaveSystem.loadSaveGame(0, null)!
    return {
      beaten: achievementStats!.monstersDefeated,
      quests: activeQuests!.map(({ questId, status }) => `${questId} ${status}`),
      bag: inventory.items.map(({ item, quantity }) => `${item.itemId} ${quantity}`),
    }
  })
  expect(saved).toEqual({
    beaten: 2,
    quests: ['supply-run active', 'herbal-helper completed'],
    bag: ['monster-bone 2', 'soft-fur 3', 'earth-shard 1'],
  })
})

test('a find whose stack is full is left behind, and the victory message says so', async ({
  page,
}) => {
  await startFight(page, { 'monster-bone': 1, 'soft-fur': 99 })
  expect(await beatBoth(page)).toMatch(
    /! Found: Earth Shard x1, Monster Bone x1\nNo room, left behind: Soft Fur x1$/,
  )

  await waitForScene(page, 'WorldScene')
  expect(await bagOnMap(page)).toEqual({ 'monster-bone': 2, 'soft-fur': 99, 'earth-shard': 1 })
})

test('a boss pays its reward once, and its items past a full stack', async ({ page }) => {
  await startFight(page, { 'potion-medium': 15 }, 'thornwarden')
  await waitForPlayerTurn(page)
  await clickBattleCommand(page, 'attack')
  await waitForScene(page, 'DialogScene')
  const isTalking = () =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate(() => (window as any).game.scene.isActive('DialogScene') as boolean)
  while (await isTalking()) await page.keyboard.press('Space')
  expect(await victoryMessage(page)).toMatch(
    /! Found: Iron Breastplate, Medium Potion x2, Plant Power-up x1, Speed Power-up x1$/,
  )

  await waitForScene(page, 'WorldScene')
  const { experience, gold, stardust } = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    return window.__TEST_EXPORTS__!.GameStateManager.getGameState(game).player
  })
  // Thornwarden's reward, on top of the 100 gold a new hero has
  expect({ bag: await bagOnMap(page), experience, gold, stardust }).toEqual({
    bag: { 'potion-medium': 17, 'power-up-plant': 1, 'power-up-speed': 1 },
    experience: 250,
    gold: 300,
    stardust: 15,
  })
})
