import { test, expect } from '@playwright/test'
import {
  clickText,
  expectReadableTabs,
  filledWidth,
  menuBoxes,
  oldSize,
  openMenuWith,
  readFrame,
  startNewGame,
  waitForScene,
} from './game-helpers'

/**
 * Intent: on the menu's Badges page the bar in the details of a badge at 0 percent is empty.
 * Source: a bug where the empty bar had a speck of color at its left end.
 *
 * Intent: the words on the page's tabs are easy to read, lit or not, at 4.5 to 1 or more.
 * Source: a bug where the lit tab's word was white on blue, at 2.8 to 2.9 to 1.
 */

/** Two gold badges, by the short name in the grid, and how far each is. */
const NOT_STARTED = { id: 'battle-master', short: 'Battle M..', stat: 'battlesWon', count: 0 }
const TEN_OF_25 = {
  id: 'master-collector',
  short: 'Master C..',
  stat: 'monstersCaptured',
  count: 10,
}

test('the bar of a badge at 0 percent is empty', async ({ page }) => {
  // The page looks badges up in a list that only entering the village fills.
  await startNewGame(page)
  await page.evaluate(
    (badges) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { GameStateManager } = window.__TEST_EXPORTS__!
      GameStateManager.setGameState(game, {
        ...GameStateManager.getGameState(game),
        achievements: badges.map(({ id, stat, count }) => ({
          achievementId: id,
          isUnlocked: false,
          unlockedAt: null,
          currentProgress: { [stat]: count },
        })),
      })
      game.scene.getScene('WorldScene').scene.start('MenuScene')
    },
    [NOT_STARTED, TEN_OF_25],
  )
  await waitForScene(page, 'MenuScene')
  await clickText(page, 'Badges')

  /** Opens a badge and answers the filled width of the bar in its details. */
  const filledFor = async (short: string, percent: string): Promise<number> => {
    await clickText(page, short)
    await expect
      .poll(async () => (await menuBoxes(page)).map(({ text }) => text))
      .toContain(percent)
    const heading = (await menuBoxes(page)).find(({ text }) => text === 'Progress')!
    return filledWidth(await readFrame(page), {
      left: Math.round(heading.left),
      top: Math.round(heading.top + oldSize(50)),
      width: Math.round(oldSize(350)),
      height: Math.round(oldSize(12)),
    })
  }
  expect(await filledFor(NOT_STARTED.short, '0%')).toBe(0)
  // Two fifths of 350, so the width above does read the bar.
  expect(Math.abs((await filledFor(TEN_OF_25.short, '40%')) - oldSize(140))).toBeLessThan(3)
})

test("the words on the page's tabs are easy to read, whichever is lit", async ({ page }) => {
  await openMenuWith(page, 'toughchunkice', 5)
  await clickText(page, 'Badges')
  const labels = ['All', 'Combat', 'Collection', 'Explore', 'Social', 'Mastery']
  const tabs = async () => (await menuBoxes(page)).filter(({ text }) => labels.includes(text))
  await expect.poll(async () => (await tabs()).map(({ text }) => text)).toEqual(labels)
  await expectReadableTabs(page, await tabs(), 'All')

  await clickText(page, 'Combat')
  await expectReadableTabs(page, await tabs(), 'Combat')
})
