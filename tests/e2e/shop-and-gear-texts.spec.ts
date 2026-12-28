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
 * well-spelled title and an (empty) they can read, and the shop lights only the row it describes.
 * Source: a bug where the shop's details kept the count from before a sale, the list of accessories
 * was titled Accessorys, and the gray (empty) vanished on the blue of the selected slot. Another
 * where the Inventory page's Sell Value was twice what the shop pays. A third where the shop's first
 * row stayed lit beside the one pointed at, and the next row was lit after an item's last sale.
 */

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

async function openShop(page: Page, mode: 'buy' | 'sell'): Promise<void> {
  await startNewGame(page)
  await page.evaluate((mode) => {
    const { game } = window as unknown as { game: Phaser.Game }
    game.scene.getScene('WorldScene').scene.launch('ShopScene', { shopId: 'village-shop', mode })
  }, mode)
  await waitForScene(page, 'ShopScene')
}

/** The name on each row of the shop's list: the nearest text to the left of a price. */
const rowNames = (texts: Box[]): Box[] =>
  texts
    .filter(({ text }) => /^\d+ G$/.test(text))
    .map(
      (price) =>
        texts
          .filter(
            ({ text, right, top, bottom }) =>
              text !== 'click area' &&
              right < price.left &&
              top < price.bottom &&
              bottom > price.top,
          )
          .sort((a, b) => b.right - a.right)[0],
    )

/** The contrast inside each box, read from one frame the game drew. */
async function contrasts(page: Page, boxes: Box[]): Promise<number[]> {
  const pictures = await pictureBoxes(
    page,
    boxes.map((box, index) => ({ ...box, text: String(index) })),
  )
  return Promise.all(
    boxes.map((_, index) => contrastIn(Buffer.from(pictures[index].split(',')[1], 'base64'))),
  )
}

/** The rows drawn lit, and the rows whose name the details panel repeats. */
async function litAndDescribed(page: Page) {
  const texts = await sceneBoxes(page, 'ShopScene')
  const names = rowNames(texts)
  // Each picture starts on the panel, left of the row, and ends on the row, left of its name.
  const edges = names.map((name) => ({ ...name, left: name.left - 20, right: name.left - 4 }))
  const steps = await contrasts(page, edges)
  return {
    lit: names.filter((_, index) => steps[index] > 1.5).map(({ text }) => text),
    described: names
      .map(({ text }) => text)
      .filter((name) => texts.filter(({ text }) => text === name).length > 1),
  }
}

for (const [mode, action] of [
  ['buy', 'Buy'],
  ['sell', 'Sell'],
] as const) {
  test(`the shop's ${action} list lights only the row whose details show`, async ({ page }) => {
    await openShop(page, mode)
    const texts = await sceneBoxes(page, 'ShopScene')
    const names = rowNames(texts)
    expect(names.length).toBeGreaterThan(1)
    expect(await litAndDescribed(page)).toEqual({ lit: [], described: [] })

    const button = (name: Box) => buttonOf(texts, name.text, action)
    const parts: Array<(name: Box) => number> = [
      (name) => name.left + 1,
      (name) => button(name).left - 10,
      (name) => button(name).left + 1,
    ]
    for (const x of parts) {
      for (const name of [names[names.length - 1], names[0]]) {
        await page.mouse.move(x(name), (name.top + name.bottom) / 2)
        await expect
          .poll(() => litAndDescribed(page), `the shop with the pointer at ${x(name)}`)
          .toEqual({ lit: [name.text], described: [name.text] })
      }
    }
    await page.mouse.move(1270, 710)
    expect(await litAndDescribed(page)).toEqual({
      lit: [names[0].text],
      described: [names[0].text],
    })
  })
}

test("the shop's details and lit row follow each sale, down to an item's last and on to the next", async ({
  page,
}) => {
  await openShop(page, 'sell')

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
  await page.mouse.down()
  await expect.poll(potions).toEqual([])
  expect(await litAndDescribed(page)).toEqual({ lit: [], described: [] })
  // The next item has moved up under the pointer, which the game notices when the button is let go.
  await page.mouse.up()
  await expect
    .poll(() => litAndDescribed(page))
    .toEqual({ lit: ['Capture Capsule x5'], described: ['Capture Capsule x5'] })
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
