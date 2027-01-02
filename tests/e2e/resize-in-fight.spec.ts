import { test, expect, type Page } from '@playwright/test'
import {
  clickBattleCommand,
  enterWorld,
  startFullTeamFight,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: resizing the window or turning the phone during a fight leaves the fight running, and the
 * map's panels still sit in the right place after it.
 * Source: a bug where the panels of the closed map still heard of the window's new size, looked for
 * the map's camera and stopped the whole game, and one where the game kept its old size after a turn.
 */

// The first frames after a resize can be slow on a busy computer, so these waits end only with the test's own limit
const eventually = expect.configure({ timeout: 0 })

const readFrame = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { game: Phaser.Game }).game.loop.frame)

const readTurn = (page: Page): Promise<string> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    return `${battle.battle.turnCount} ${battle.currentTurnIndex}`
  })

/** Expects the game to be as wide as the page, which each size here allows, and to draw on. */
async function expectFitAndRunning(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!
  const size = `in a window of ${width} by ${height}`
  await eventually
    .poll(
      () => page.evaluate(() => document.querySelector('canvas')!.getBoundingClientRect().width),
      `the game's width ${size}`,
    )
    .toBe(width)
  const frame = await readFrame(page)
  await eventually
    .poll(() => readFrame(page), `the game draws on ${size}`)
    .toBeGreaterThan(frame + 1)
}

async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height })
  await expectFitAndRunning(page)
}

/**
 * Turns the phone. A phone can tell of its turn before the game's next frame, and a computer rarely
 * does, so this holds that frame back.
 */
async function turnPhone(page: Page, width: number, height: number): Promise<void> {
  const told = page.evaluate(async () => {
    const { loop } = (window as unknown as { game: Phaser.Game }).game
    loop.sleep()
    await Promise.all([
      new Promise((resolve) => addEventListener('resize', resolve, { once: true })),
      new Promise((resolve) =>
        screen.orientation.addEventListener('change', resolve, { once: true }),
      ),
    ])
    loop.wake()
  })
  await page.setViewportSize({ width, height })
  await told
  await expectFitAndRunning(page)
}

/** Gives a command and expects the fight to come to its next turn. */
async function expectNextTurn(page: Page): Promise<void> {
  const turn = await readTurn(page)
  await clickBattleCommand(page, 'defend')
  await eventually.poll(() => readTurn(page)).not.toBe(turn)
  await waitForPlayerTurn(page)
}

test.describe('with a mouse and a touch screen', () => {
  test.use({ hasTouch: true })

  test('a fight goes on in a resized window, and the panels of the map after it answer', async ({
    page,
  }) => {
    await startFullTeamFight(page, 1)
    await resize(page, 900, 720)
    await resize(page, 1280, 720)
    await expectNextTurn(page)

    await enterWorld(page)
    await resize(page, 900, 720)
    await resize(page, 1280, 720)
    // The quest panel's button, 60 in from the window's right edge and as far down. A badge pop-up can
    // lie over it and take a press to close itself, so this presses again until the panel folds.
    await expect(async () => {
      await page.mouse.click(1220, 60)
      const sign = await page.evaluate(
        () =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).game.scene.getScene('WorldScene').guidanceHUD.collapseButton.text,
      )
      expect(sign).toBe('+')
    }).toPass()
    // The ☰ button, at the right edge above the A button
    await page.touchscreen.tap(1202, 470)
    await waitForScene(page, 'MenuScene')
  })
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('a fight fits the screen and goes on when the phone turns', async ({ page }) => {
    await startFullTeamFight(page, 1)
    await turnPhone(page, 720, 1280)
    await turnPhone(page, 1280, 720)
    await expectNextTurn(page)
  })
})
