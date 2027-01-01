import { test, expect } from '@playwright/test'
import {
  answer,
  clearMonsters,
  press,
  pressContinue,
  readToTheEnd,
  sceneBoxes,
  storeSaves,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the Travel Hub takes a player with an older save to each place their beaten bosses and opened
 * chests show they have been.
 * Source: a bug. Saves listed only the area they were made in as visited.
 */
test('takes the player of an older save to the places they have been', async ({ page }) => {
  await storeSaves(page, ['Ada', null, null], {
    visitedAreas: ['sunlit-village'],
    defeatedBosses: ['thornwarden', 'elderwood', 'crystallix'],
    openedChests: ['volcano-chest-1'],
  })
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  await press(page, 'Ada - Lv.1', 'TitleScene')
  // What the save had already earned comes first, with a message
  await waitForScene(page, 'DialogScene')
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  await waitForScene(page, 'WorldScene')
  await clearMonsters(page)

  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).game.scene.getScene('WorldScene').player.sprite.body.reset(500, 500)
  })
  await page.keyboard.press('KeyE')
  await waitForScene(page, 'DialogScene')
  await readToTheEnd(page)
  const texts = (await sceneBoxes(page, 'DialogScene')).map(({ text }) => text)
  expect(texts).toEqual(expect.arrayContaining(['Crystal Caves', 'Volcanic Peak', 'Stay here']))
  expect(texts).not.toContain('Seaside Grotto')

  // Only the opened chest shows they have been here
  await answer(page, 'Volcanic Peak')
  await page.waitForFunction(() => {
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return GameStateManager.getGameState((window as any).game).currentAreaId === 'volcanic-peak'
  })
})
