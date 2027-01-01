import { test, expect, type Page } from '@playwright/test'
import {
  answer,
  clearMonsters,
  clickBattleCommand,
  enterArea,
  markTutorialComplete,
  meetBoss,
  press,
  pressContinue,
  pressKey,
  QUICK_FIGHT,
  readSlots,
  readToTheEnd,
  sceneBoxes,
  setFightSpeed,
  startNewGame,
  storeSaves,
  talkTo,
  victoryMessage,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: quests, bosses and treasure chests give gear. The player reads the piece's name in the
 * reward message and has it in the bag at once. A saved game that had already earned a piece gets it
 * once, the next time it loads.
 */

const bagGear = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return inventory.equipment.map(({ equipmentId }) => equipmentId)
  })

const texts = async (page: Page, scene: string): Promise<string[]> =>
  (await sceneBoxes(page, scene)).map(({ text }) => text)

const isActive = (page: Page, scene: string): Promise<boolean> =>
  page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (scene) => (window as any).game.scene.isActive(scene),
    scene,
  )

test('a finished quest names its gear and puts it in the bag', async ({ page }) => {
  await startNewGame(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    GameStateManager.setGameState(game, {
      ...GameStateManager.getGameState(game),
      activeQuests: [
        {
          questId: 'fire-and-water',
          status: 'completed',
          objectiveProgress: {},
          acceptedAt: '2026-01-01T00:00:00.000Z',
          completedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
  })

  await talkTo(page, 'shopkeeper')
  await answer(page, 'Any work available?')
  await answer(page, 'Turn in a quest')
  await answer(page, 'Complete Fire and Water')
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  await expect.poll(() => texts(page, 'DialogScene')).toContain('Swift Anklet (Equipment)')
  // The hero is level 1 and the anklet asks for level 5
  expect(await bagGear(page)).toEqual(['swift-anklet'])

  // The box takes all its lines: none lies on another
  await expect.poll(() => texts(page, 'DialogScene')).toContain('Click or press any key to continue')
  const boxes = (await sceneBoxes(page, 'DialogScene')).filter(({ text }) =>
    /Equipment|Shard|Click or press|^"/.test(text),
  )
  const sorted = boxes.sort((a, b) => a.top - b.top)
  sorted.slice(1).forEach((box, i) => expect(box.top).toBeGreaterThanOrEqual(sorted[i].bottom - 1))
})

test('a beaten boss names its gear and puts it in the bag', async ({ page }) => {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await clearMonsters(page)
  await meetBoss(page, 'thornwarden')
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const weak = (c: any) => (c.isPlayer ? c : { ...c, stats: { ...c.stats, currentHp: 1 } })
    scene.battle = {
      ...scene.battle,
      enemySquad: scene.battle.enemySquad.map(weak),
      turnOrder: scene.battle.turnOrder.map(weak),
    }
  })
  await clickBattleCommand(page, 'attack')
  await waitForScene(page, 'DialogScene')
  while (await isActive(page, 'DialogScene')) await pressKey(page, 'Space')

  expect(await victoryMessage(page)).toContain('Found: Iron Breastplate, ')
  await waitForScene(page, 'WorldScene')
  expect(await bagGear(page)).toEqual(['iron-breastplate'])
})

test('an opened chest names its gear and puts it in the bag once', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  await enterArea(page, 'whispering-forest')
  const open = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      const chest = world.interactables.find(
        (object: { getDefinition(): { objectId: string } }) =>
          object.getDefinition().objectId === 'forest-chest-1',
      )
      world.handleChestInteraction(chest.getDefinition(), chest)
    })

  await open()
  await expect
    .poll(async () => (await texts(page, 'WorldScene')).find((text) => text.startsWith('Found: ')))
    .toMatch(/^Found: Wizard's Hat, .+ gold!$/)
  await open()
  expect(await bagGear(page)).toEqual(['wizards-hat'])
})

test('a saved game gets the gear it had earned once, when it loads', async ({ page, context }) => {
  await storeSaves(page, ['Ada', null, null], {
    completedQuestIds: ['slime-slayer', 'supply-run'],
    defeatedBosses: ['thornwarden'],
    openedChests: ['forest-chest-1'],
  })
  const load = async (page: Page) => {
    await page.goto('/')
    await waitForScene(page, 'TitleScene')
    await pressContinue(page)
    await press(page, 'Ada - Lv.1', 'TitleScene')
    await waitForScene(page, 'WorldScene')
  }
  const earned = ['padded-tunic', 'iron-breastplate', 'wizards-hat']

  await load(page)
  await waitForScene(page, 'DialogScene')
  await readToTheEnd(page)
  expect(await texts(page, 'DialogScene')).toContain(
    "For what you did before, your bag now has: Padded Tunic, Iron Breastplate and Wizard's Hat.",
  )
  expect(await bagGear(page)).toEqual(earned)
  // Kept at once: closing the game now loses nothing and brings no second message
  const saved = JSON.parse((await readSlots(page))[0]!)
  expect(saved.inventory.equipment).toHaveLength(3)
  await page.keyboard.press('Space')
  await waitForScene(page, 'WorldScene')

  // A new tab, since this one puts the save as it was back each time it opens the game
  await page.close()
  const later = await context.newPage()
  await load(later)
  // The message would open a moment after the map
  await later.waitForTimeout(2000)
  expect(await isActive(later, 'DialogScene')).toBe(false)
  expect(await bagGear(later)).toEqual(earned)
})
