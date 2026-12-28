import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  clickMiddle,
  clickText,
  menuBoxes,
  openMenuWith,
  pictureBoxes,
  sceneBoxes,
  startNewGame,
  waitForScene,
} from './game-helpers'

/**
 * Intent: the shop and the menu's Equipment page tell the player the right number, a well-spelled
 * title and an (empty) they can read.
 * Source: a bug where the shop's details kept the count from before a sale, the list of accessories
 * was titled Accessorys, and the gray (empty) vanished on the blue of the selected slot.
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
  const sell = (await sceneBoxes(page, 'ShopScene'))
    .filter(({ text, top, bottom }) => text === 'Sell' && top < row.bottom && bottom > row.top)
    .sort((a, b) => b.left - a.left)[0]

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

/**
 * How far the letters in each box stand out from what is behind them, from 1 for not at all to 21
 * for white on black, read from one frame the game drew. This is the contrast ratio of the web's
 * accessibility rules.
 */
async function contrasts(page: Page, boxes: Box[]): Promise<number[]> {
  const pictures = await pictureBoxes(
    page,
    boxes.map((box, index) => ({ ...box, text: String(index) })),
  )
  return page.evaluate(
    (pictures) =>
      Promise.all(
        pictures.map(async (picture) => {
          const image = new Image()
          image.src = picture
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width
          canvas.height = image.height
          const context = canvas.getContext('2d')!
          context.drawImage(image, 0, 0)
          const { data } = context.getImageData(0, 0, image.width, image.height)
          const lights = Array.from({ length: data.length / 4 }, (_, pixel) => {
            const [red, green, blue] = [0, 1, 2].map((part) => {
              const value = data[pixel * 4 + part] / 255
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
            })
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue
          })
          // The top left corner of a text's box is never part of a letter.
          const [behind] = lights
          return Math.max(
            ...lights.map(
              (light) => (Math.max(light, behind) + 0.05) / (Math.min(light, behind) + 0.05),
            ),
          )
        }),
      ),
    Object.values(pictures),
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
