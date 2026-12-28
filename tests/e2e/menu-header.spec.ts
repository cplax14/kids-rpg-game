import { test, expect } from '@playwright/test'
import { clickMiddle, edgesOf, offMiddle, openMenuWith, readFrame } from './game-helpers'

/**
 * Intent: the box at the top of the menu ends inside the menu, the word Close sits in the middle of
 * its red button, and a press anywhere on the red closes the menu.
 * Source: a bug where the box ran 15 pixels past the menu's right edge, and Close sat near the top
 * of its button and was the only part of it that took a press.
 */

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

test("keeps the menu's top box inside the menu, and closes from the red beside the word Close", async ({
  page,
}) => {
  await openMenuWith(page, 'toughchunkice', 5)
  const colorAt = await readFrame(page)

  // Only the top box crosses the first row here, and nothing but the menu's sheet and its frame, at
  // 1240, crosses the second.
  const columns = Array.from({ length: 280 }, (_, i) => 1000 + i)
  const boxEnd = Math.max(...columns.filter((x) => `${colorAt(x, 100)}` !== `${colorAt(x, 600)}`))
  expect(boxEnd, "the last column of the top box is inside the menu's frame").toBeLessThan(1239)

  // Everything else in this corner is blue.
  const corner = { left: 1000, right: 1280, top: 0, bottom: 125 }
  const button = edgesOf(colorAt, corner, ([red, , blue]) => red > blue + 10)
  const word = edgesOf(colorAt, button, ([red]) => red > 160)
  const off = offMiddle(word, button)
  expect(Math.abs(off.across), `Close is ${off.across} off the middle`).toBeLessThan(2)
  expect(Math.abs(off.down), `Close is ${off.down} off the middle`).toBeLessThan(2)

  await clickMiddle(page, { ...button, right: button.left + 10, top: button.bottom - 10 })
  const isMenuOpen = () =>
    page.evaluate(() =>
      (window as unknown as { game: Phaser.Game }).game.scene.isActive('MenuScene'),
    )
  await expect.poll(isMenuOpen, 'a press on the red beside the word closes the menu').toBe(false)
})
