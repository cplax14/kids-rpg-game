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
 * the map's camera and stopped the whole game.
 */

// These games are drawn without a graphics card.
test.slow()

// The first frames after a resize can be slow on a busy computer
const eventually = expect.configure({ timeout: 15_000 })

const readFrame = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { game: Phaser.Game }).game.loop.frame)

const readTurn = (page: Page): Promise<string> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    return `${battle.battle.turnCount} ${battle.currentTurnIndex}`
  })

/** Changes the window's size, waits for the game to fit it, and expects the game to go on. */
async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(
    (width) => document.querySelector('canvas')!.getBoundingClientRect().width === width,
    width,
  )
  const frame = await readFrame(page)
  await eventually
    .poll(() => readFrame(page), `the game draws on in a window of ${width} by ${height}`)
    .toBeGreaterThan(frame + 1)
}

/** Gives a command and expects the fight to come to its next turn. */
async function expectNextTurn(page: Page): Promise<void> {
  const turn = await readTurn(page)
  await clickBattleCommand(page, 'defend')
  await eventually.poll(() => readTurn(page)).not.toBe(turn)
  await waitForPlayerTurn(page)
}

test('a fight goes on in a resized window, and the quest panel folds after it', async ({ page }) => {
  await startFullTeamFight(page, 1)
  await resize(page, 900, 720)
  await resize(page, 1280, 720)
  await expectNextTurn(page)

  await enterWorld(page)
  await resize(page, 900, 720)
  await resize(page, 1280, 720)
  // The panel's button, 60 in from the window's right edge and as far down
  await page.mouse.click(1220, 60)
  await eventually
    .poll(() =>
      page.evaluate(
        () =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).game.scene.getScene('WorldScene').guidanceHUD.collapseButton.text,
      ),
    )
    .toBe('+')
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('a fight goes on when the phone turns, and the menu button opens the menu after it', async ({
    page,
  }) => {
    await startFullTeamFight(page, 1)
    // On a mobile page Playwright also tells the page that its screen turned
    await resize(page, 720, 1280)
    await resize(page, 1280, 720)
    await expectNextTurn(page)

    await enterWorld(page)
    await resize(page, 720, 1280)
    await resize(page, 1280, 720)
    // The ☰ button, at the right edge above the A button
    await page.touchscreen.tap(1202, 470)
    await waitForScene(page, 'MenuScene')
  })
})
