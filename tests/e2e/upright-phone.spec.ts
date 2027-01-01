import { devices, test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import {
  clearMonsters,
  markTutorialComplete,
  sceneBoxes,
  startFullTeamFight,
  startNewGame,
  waitForPlayerTurn,
  waitForScene,
} from './game-helpers'

/**
 * Intent: on a phone held upright, the whole game shows inside the screen, so every button can be
 * reached, in fights and on the map.
 * Source: a bug where the game's picture never got narrower than 640, so an upright phone cut off both
 * sides of it, with the Attack and Item buttons and the direction pad.
 */

const DENSITY = 3

test.use({
  userAgent: devices['Pixel 7'].userAgent,
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: DENSITY,
})

// The first frames can be slow on a busy computer, so these waits end only with the test's own limit
const eventually = expect.configure({ timeout: 0 })

/** Where a place in the game's own units is on the page. The menu turns them to suit the screen. */
async function onPage(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const { left, top, scale } = await page.evaluate(() => {
    const { left, top, width } = document.querySelector('canvas')!.getBoundingClientRect()
    const { game } = window as unknown as { game: Phaser.Game }
    return { left, top, scale: width / game.scale.gameSize.width }
  })
  return { x: left + x * scale, y: top + y * scale }
}

async function tap(page: Page, place: { x: number; y: number }): Promise<void> {
  const { x, y } = await onPage(page, place.x, place.y)
  await page.touchscreen.tap(x, y)
}

async function tapText(page: Page, scene: string, label: string): Promise<void> {
  const boxes = await sceneBoxes(page, scene)
  const { left, right, top, bottom } = boxes.find(({ text }) => text === label)!
  await tap(page, { x: (left + right) / 2, y: (top + bottom) / 2 })
}

async function expectWholeGameOnScreen(page: Page): Promise<void> {
  const edges = await page.evaluate(() => {
    const { left, right, top, bottom } = document.querySelector('canvas')!.getBoundingClientRect()
    return { left, right, isInHeight: top >= 0 && bottom <= innerHeight }
  })
  expect(edges).toEqual({ left: 0, right: 390, isInHeight: true })
}

/** Which turn it is, or how the fight ended. */
const readFight = (page: Page): Promise<string> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fight = (window as any).game.scene.getScene('BattleScene')
    return fight.phase === 'fled' ? 'fled' : `${fight.battle.turnCount} ${fight.currentTurnIndex}`
  })

test('every button of a fight answers a tap', async ({ page }) => {
  await startFullTeamFight(page, 1)
  // After the first attack this tip would cover the buttons
  await markTutorialComplete(page, 'tutorial-first-capture')
  await expectWholeGameOnScreen(page)

  const isListOpen = async (): Promise<boolean> =>
    (await sceneBoxes(page, 'BattleScene')).some(({ text }) => text === '< Back')
  for (const command of ['Ability', 'Item', 'Capture', 'Power-ups']) {
    await tapText(page, 'BattleScene', command)
    await eventually.poll(isListOpen, `the list of ${command} is open`).toBe(true)
    await tapText(page, 'BattleScene', '< Back')
    await eventually.poll(isListOpen, `the list of ${command} is open`).toBe(false)
  }
  for (const command of ['Attack', 'Defend']) {
    const turn = await readFight(page)
    await tapText(page, 'BattleScene', command)
    await eventually.poll(() => readFight(page), `the turn after ${command}`).not.toBe(turn)
    await waitForPlayerTurn(page)
  }
  // Escaping is a roll that can fail, so Flee is tapped until it works
  while ((await readFight(page)) !== 'fled') {
    const turn = await readFight(page)
    await tapText(page, 'BattleScene', 'Flee')
    await eventually.poll(() => readFight(page), 'the turn after Flee').not.toBe(turn)
    if ((await readFight(page)) !== 'fled') await waitForPlayerTurn(page)
  }
})

test('the tag over a fighter whose turn it is reaches past its words', async ({ page }) => {
  await startFullTeamFight(page, 1)
  const boxes = await sceneBoxes(page, 'BattleScene')
  const { left, right, top, bottom } = boxes.find(({ text }) => text.endsWith("'s turn"))!
  const { data, info } = await sharp(await page.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  // Inside the padding, which is 12 at the sides and 8 above and below
  for (const [x, y] of [
    [left + 4, top + 4],
    [right - 4, top + 4],
    [left + 4, bottom - 4],
    [right - 4, bottom - 4],
  ]) {
    const place = await onPage(page, x, y)
    const across = Math.round(place.x * DENSITY)
    const down = Math.round(place.y * DENSITY)
    const start = (down * info.width + across) * 3
    expect([...data.subarray(start, start + 3)], `the color at ${Math.round(x)}, ${y}`).toEqual([
      22, 33, 62,
    ])
  }
})

test('the buttons at both edges of the map answer a tap', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  await expectWholeGameOnScreen(page)

  const readHeroX = (): Promise<number> =>
    page.evaluate(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).game.scene.getScene('WorldScene').player.getPosition().x,
    )
  const start = await readHeroX()
  const touch = await page.context().newCDPSession(page)
  // The direction pad's left arrow
  const finger = await onPage(page, 75, 518)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
  await eventually.poll(readHeroX, 'how far right the hero is').toBeLessThan(start - 5)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })

  // The ☰ button, at the right edge above the A button
  await tap(page, { x: 1202, y: 470 })
  await waitForScene(page, 'MenuScene')
  await tapText(page, 'MenuScene', 'Close')
  await waitForScene(page, 'WorldScene')
})
