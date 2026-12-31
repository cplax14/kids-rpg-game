import { test, expect } from '@playwright/test'
import {
  clickText,
  filledWidth,
  menuBoxes,
  readFrame,
  startNewGame,
  waitForScene,
} from './game-helpers'

/**
 * Intent: on the menu's Badges page the bar in the details of a badge at 0 percent is empty.
 * Source: a bug where the empty bar had a speck of color at its left end.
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
      top: Math.round(heading.top) + 50,
      width: 350,
      height: 12,
    })
  }
  expect(await filledFor(NOT_STARTED.short, '0%')).toBe(0)
  // Two fifths of 350, so the width above does read the bar.
  expect(await filledFor(TEN_OF_25.short, '40%')).toBe(140)
})
