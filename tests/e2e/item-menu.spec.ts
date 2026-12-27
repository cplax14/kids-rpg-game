import { test, expect, type Page } from '@playwright/test'
import {
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  expectAllReadable,
  pickedFromBattleList,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: with five or more kinds of usable item in the bag, the battle Item list shows every one
 * and Back fully on screen, each can be used, and Back leaves without using one.
 * Source: a bug where the fifth kind and every later one, and Back, ran off the bottom of the screen.
 */

/**
 * Starts a fight with the first kinds of usable item in the game's own data in the bag, and
 * answers them. The team is full, so that most turns are the player's.
 */
async function startFight(
  page: Page,
  kindCount: number | 'every kind',
): Promise<{ id: string; name: string }[]> {
  await startNewGame(page)
  const items = await page.evaluate((kindCount) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { scene, cache } = (window as any).game
    const { CharacterSystem, CombatSystem, GameStateManager, MonsterSystem, SquadSystem } =
      window.__TEST_EXPORTS__!
    type Inventory = ReturnType<typeof GameStateManager.getGameState>['inventory']
    const usable = (cache.json.get('items-data') as Inventory['items'][number]['item'][])
      .filter(({ category }) => category === 'consumable')
      .slice(0, kindCount === 'every kind' ? undefined : kindCount)
    const world = scene.getScene('WorldScene')
    const state = GameStateManager.getGameState(world)
    GameStateManager.setGameState(world, {
      ...state,
      inventory: { ...state.inventory, items: usable.map((item) => ({ item, quantity: 5 })) },
    })
    const pebblit = MonsterSystem.getSpecies('pebblit')!
    const lasting = { maxHp: 9999, currentHp: 5000, maxMp: 999, currentMp: 500 }
    world.scene.start('BattleScene', {
      playerCombatants: [
        CombatSystem.createCombatantFromPlayer(
          'Hero',
          CharacterSystem.calculateStatsForLevel(20),
          [],
        ),
        ...SquadSystem.createSquadCombatants(
          ['magmawyrm', 'thunder-wave', 'chimeradrake', 'plant-grower'].map(
            (speciesId) => MonsterSystem.createMonsterInstance(speciesId, 20)!,
          ),
        ),
      ].map((fighter) => ({ ...fighter, stats: { ...fighter.stats, ...lasting } })),
      enemyCombatants: [
        CombatSystem.createCombatantFromEnemy(
          'Pebblit Lv.1',
          { ...MonsterSystem.calculateMonsterStats(pebblit, 1), ...lasting },
          pebblit.element,
          MonsterSystem.getLearnedAbilitiesAtLevel(pebblit, 1),
          true,
          'pebblit',
        ),
      ],
      enemySpeciesIds: ['pebblit'],
      areaId: 'sunlit-village',
    })
    return usable.map(({ itemId, name }) => ({ id: itemId, name }))
  }, kindCount)
  await waitForScene(page, 'BattleScene')
  // Each item holds the fight for a message, and 15 of those at full length reach the test's limit.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    battle.time.timeScale = 10
    battle.tweens.timeScale = 10
  })
  await waitForPlayerTurn(page)
  return items
}

/** What using an item would change: the bag, and whose turn it is. */
async function bagAndTurn(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    const { inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(battle)
    return {
      bag: inventory.items.map(({ item, quantity }) => `${item.name} x${quantity}`),
      phase: battle.phase as string,
      turn: battle.currentTurnIndex as number,
      commandsShown: battle.hud.elements.commandMenu.visible as boolean,
    }
  })
}

test.describe('The battle Item list', () => {
  // These fights play in real time, drawn without a graphics card.
  test.slow()

  for (const kindCount of [5, 'every kind'] as const) {
    test(`shows and uses every item, and goes back, with ${kindCount === 5 ? 'five kinds' : kindCount} in the bag`, async ({
      page,
    }) => {
      const items = await startFight(page, kindCount)
      expect(items.length).toBeGreaterThanOrEqual(5)
      const before = await bagAndTurn(page)
      expect(before).toMatchObject({ phase: 'player_input', commandsShown: true })

      await clickBattleCommand(page, 'item')
      const texts = await battleListTexts(page)
      expect(texts.map(({ text }) => text).sort()).toEqual(
        [...items.flatMap(({ name }) => [name, 'x5']), '< Back'].sort(),
      )
      expectAllReadable(texts)

      await clickBattleListText(page, '< Back')
      expect(await battleListTexts(page)).toEqual([])
      expect(await bagAndTurn(page)).toEqual(before)

      for (const { id, name } of items) {
        await clickBattleCommand(page, 'item')
        await clickBattleListText(page, name)
        expect(await pickedFromBattleList(page), `the item used by clicking ${name}`).toBe(id)
        await waitForPlayerTurn(page)
      }
    })
  }
})
