import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  buttonOf,
  clickMiddle,
  clickText,
  contrastIn,
  menuBoxes,
  openMenuWith,
  pictureBoxes,
  sceneBoxes,
  startNewGame,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the shop and the menu's Inventory and Equipment pages tell the player the right number, a
 * well-spelled title and an (empty) they can read.
 * Source: a bug where the shop's details kept the count from before a sale, the list of accessories
 * was titled Accessorys, and the gray (empty) vanished on the blue of the selected slot. Another
 * where the Inventory page's Sell Value was twice what the shop pays.
 */

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

test("the shop's details count down with each sale and empty with the last", async ({ page }) => {
  await startNewGame(page)
  await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    game.scene.getScene('WorldScene').scene.launch('ShopScene', {
      shopId: 'village-shop',
      mode: 'sell',
    })
  })
  await waitForScene(page, 'ShopScene')

  const potions = async () =>
    (await sceneBoxes(page, 'ShopScene'))
      .filter(({ text }) => text.startsWith('Small Potion'))
      .sort((a, b) => a.left - b.left)
  const [row] = await potions()
  const sell = buttonOf(await sceneBoxes(page, 'ShopScene'), row.text, 'Sell')

  await page.mouse.move(row.left + 1, (row.top + row.bottom) / 2)
  // A new player has five: the row and the details each name them.
  await expect
    .poll(async () => (await potions()).map(({ text }) => text))
    .toEqual(['Small Potion x5', 'Small Potion x5'])
  for (const left of [4, 3, 2, 1]) {
    await clickMiddle(page, sell)
    await expect
      .poll(async () => (await potions()).map(({ text }) => text))
      .toEqual([`Small Potion x${left}`, `Small Potion x${left}`])
  }
  await clickMiddle(page, sell)
  await expect.poll(potions).toEqual([])
})

test('the Inventory page names the gold a sale in the shop brings', async ({ page }) => {
  await startNewGame(page)
  const goTo = async (from: string, to: string) => {
    await page.evaluate(
      ({ from, to }) => {
        const { game } = window as unknown as { game: Phaser.Game }
        game.scene.getScene(from).scene.start(to, { shopId: 'village-shop', mode: 'sell' })
      },
      { from, to },
    )
    await waitForScene(page, to)
  }
  const gold = () =>
    page.evaluate(() => {
      const { game } = window as unknown as { game: Phaser.Game }
      return window.__TEST_EXPORTS__!.GameStateManager.getGameState(game).player.gold
    })

  await goTo('WorldScene', 'MenuScene')
  await clickText(page, 'Small Potion')
  const sellValues = async () =>
    (await menuBoxes(page)).filter(({ text }) => text.startsWith('Sell Value'))
  await expect.poll(sellValues).toHaveLength(1)
  const [{ text: shown }] = await sellValues()

  await goTo('MenuScene', 'ShopScene')
  const before = await gold()
  const texts = await sceneBoxes(page, 'ShopScene')
  const row = texts.find(({ text }) => text.startsWith('Small Potion'))!
  await clickMiddle(page, buttonOf(texts, row.text, 'Sell'))
  await expect.poll(gold).toBeGreaterThan(before)
  expect(shown).toBe(`Sell Value: ${(await gold()) - before} gold`)
})

/** The contrast of the text in each box, read from one frame the game drew. */
async function contrasts(page: Page, boxes: Box[]): Promise<number[]> {
  const pictures = await pictureBoxes(
    page,
    boxes.map((box, index) => ({ ...box, text: String(index) })),
  )
  return Promise.all(
    boxes.map((_, index) => contrastIn(Buffer.from(pictures[index].split(',')[1], 'base64'))),
  )
}

test('the Equipment page titles each list and shows (empty) as clearly on the selected slot', async ({
  page,
}) => {
  await openMenuWith(page, 'toughchunkice', 5)
  await clickText(page, 'Equipment')

  for (const [slot, title] of [
    ['Helmet', 'Available Helmets'],
    ['Armor', 'Available Armors'],
    ['Accessory', 'Available Accessories'],
    ['Weapon', 'Available Weapons'],
  ]) {
    await clickText(page, slot)
    await expect.poll(async () => (await menuBoxes(page)).map(({ text }) => text)).toContain(title)

    const boxes = await menuBoxes(page)
    const label = boxes.find(({ text }) => text === slot)!
    const isUnderLabel = ({ left, right, top }: Box) =>
      left < label.right && right > label.left && top > label.bottom && top < label.bottom + 20
    const empties = boxes.filter(({ text }) => text === '(empty)')
    expect(empties).toHaveLength(4)
    const [selected, ...others] = await contrasts(page, [
      ...empties.filter(isUnderLabel),
      ...empties.filter((box) => !isUnderLabel(box)),
    ])
    expect(others).toHaveLength(3)
    expect(selected, `(empty) on the selected ${slot} slot`).toBeGreaterThanOrEqual(
      Math.max(...others),
    )
  }
})
