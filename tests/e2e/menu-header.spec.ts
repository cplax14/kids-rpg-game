import { test, expect } from '@playwright/test'
import { clickMiddle, menuBoxes, openMenuWith, outside, overlaps } from './game-helpers'
import { menuLayout } from '../../src/ui/menus/menuLayout'

/**
 * Intent: the box at the top of the menu holds who the player is, the word Close sits in the middle of
 * its button, and a press anywhere on the button closes the menu.
 * Source: a bug where the box ran 15 pixels past the menu's right edge, and Close sat near the top
 * of its button and was the only part of it that took a press.
 */

test('keeps the words of the top box inside it, and closes from beside the word Close', async ({
  page,
}) => {
  await openMenuWith(page, 'toughchunkice', 5)
  const { header } = menuLayout(false)
  const box = { left: header.x, right: header.x + header.width, top: header.y, bottom: header.y + header.height }
  const boxes = await menuBoxes(page)
  const words = ['Hero', 'Level 1', 'HP', 'MP', 'To level 2', 'Close'].map(
    (word) => boxes.find(({ text }) => text === word)!,
  )
  expect(words.filter((word) => outside(word, box))).toEqual([])

  const close = words[words.length - 1]
  const button = boxes.find((b) => b.text === 'click area' && !outside(close, b) && !outside(b, box))!
  expect(Math.abs(close.left - button.left - (button.right - close.right))).toBeLessThan(2)
  expect(Math.abs(close.top - button.top - (button.bottom - close.bottom))).toBeLessThan(2)

  await clickMiddle(page, { ...button, right: button.left + 10, top: button.bottom - 10 })
  const isMenuOpen = () =>
    page.evaluate(() =>
      (window as unknown as { game: Phaser.Game }).game.scene.isActive('MenuScene'),
    )
  await expect.poll(isMenuOpen, 'a press beside the word closes the menu').toBe(false)
})

// Source: a level 25 hero, the top level, was told "To level 26".
test('tells a hero at the top level that there is none above', async ({ page }) => {
  await openMenuWith(page, 'toughchunkice', 5)
  await page.evaluate(() => {
    const { game, __TEST_EXPORTS__ } = window as any // eslint-disable-line @typescript-eslint/no-explicit-any
    const { GameStateManager } = __TEST_EXPORTS__
    const state = GameStateManager.getGameState(game)
    const player = { ...state.player, level: 25, experience: 0, experienceToNextLevel: 0 }
    GameStateManager.setGameState(game, { ...state, player })
    game.scene.getScene('MenuScene').scene.restart()
  })
  const words = async () => (await menuBoxes(page)).map(({ text }) => text)
  await expect.poll(words).toContain('Top level')
  expect(await words()).not.toContain('To level 26')
})

// Source: a long hero name, as an imported save can bring, ran over the word HP beside it.
for (const [screen, size] of [
  ['wide', { width: 1280, height: 720 }],
  ['upright', { width: 390, height: 844 }],
] as const) {
  test(`cuts a long hero name short of the words beside it, on a ${screen} screen`, async ({ page }) => {
    await page.setViewportSize(size)
    await openMenuWith(page, 'toughchunkice', 5)
    await page.evaluate(() => {
      const { game, __TEST_EXPORTS__ } = window as any // eslint-disable-line @typescript-eslint/no-explicit-any
      const { GameStateManager } = __TEST_EXPORTS__
      const state = GameStateManager.getGameState(game)
      const player = { ...state.player, name: 'Bartholomew-Maximilian' }
      GameStateManager.setGameState(game, { ...state, player })
      game.scene.getScene('MenuScene').scene.restart()
    })
    const name = async () => (await menuBoxes(page)).find(({ text }) => text.startsWith('Bar'))
    await expect.poll(async () => (await name())?.text).toMatch(/…$/)
    const box = (await name())!
    const others = (await menuBoxes(page)).filter(({ text }) => ['HP', 'MP', 'To level 2'].includes(text))
    expect(others.filter((other) => overlaps(box, other))).toEqual([])
  })
}
