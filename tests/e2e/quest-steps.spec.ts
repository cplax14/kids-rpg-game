import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  press,
  pressContinue,
  readSlots,
  startNewGame,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the key that the menu step of the map's Your Quest panel names opens the menu.
 * Source: a bug where the step said Press M and only Esc opened it.
 *
 * Intent: a save finishes the panel's save step, on the menu's Save page as on the map, and the game
 * loaded from that save shows the step finished. Source: a bug where the Save page left the step open,
 * and where a game's first save did not hold the step it had finished.
 */

/** Each step of the panel behind its mark: ✓ for a finished one, ⭐ for the next, ○ for a later one. */
const steps = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { stepIcons, stepTexts } = (window as any).game.scene.getScene('WorldScene').guidanceHUD
    return stepTexts.map(({ text }: { text: string }, i: number) => `${stepIcons[i].text} ${text}`)
  })

const SAVE_STEP = '6. Save your game (Press F5)'

test('the key that the menu step names opens the menu', async ({ page }) => {
  await startNewGame(page)
  const [, key] = (await steps(page)).join('\n').match(/Open the menu \(Press (.+)\)/)!
  await page.keyboard.press(key)
  await waitForScene(page, 'MenuScene')
})

for (const { place, save } of [
  {
    place: "on the menu's Save page",
    save: async (page: Page) => {
      await page.keyboard.press('Escape')
      await waitForScene(page, 'MenuScene')
      await press(page, 'Save', 'MenuScene')
      await press(page, 'Empty Slot', 'MenuScene')
      await press(page, 'Close', 'MenuScene')
      await waitForScene(page, 'WorldScene')
    },
  },
  { place: 'on the map', save: (page: Page) => page.keyboard.press('F5') },
]) {
  test(`a first save ${place} finishes the save step, also once it is loaded`, async ({ page }) => {
    await startNewGame(page)
    await clearMonsters(page)
    expect(await steps(page)).toContain(`○ ${SAVE_STEP}`)
    await save(page)
    await expect.poll(() => steps(page), { timeout: 0 }).toContain(`✓ ${SAVE_STEP}`)
    expect((await readSlots(page)).map(Boolean)).toEqual([true, false, false])

    await page.goto('/')
    await waitForScene(page, 'TitleScene')
    await pressContinue(page)
    await press(page, 'Slot 1', 'TitleScene')
    await waitForScene(page, 'WorldScene')
    expect(await steps(page)).toContain(`✓ ${SAVE_STEP}`)
  })
}
