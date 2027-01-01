import { test, expect, type Page } from '@playwright/test'
import { clickText, sceneBoxes, waitForScene } from './game-helpers'
import { COMPUTER, SIDEWAYS, TABS, UPRIGHT, gameSize, nextStep, openMenuFromMap, readButtons } from './menu-helpers'

/**
 * Intent: the menu has eight large picture tabs, down the left on a wide screen and in two rows at
 * the bottom of an upright one, with buttons and words a child can press and read. The map comes back
 * at its own size.
 * Source: the request for the menu's new frame: "eight picture tabs of 150 by 82 game units down the
 * left. Held upright, the menu turns to 720 by 1280 with the tabs in two rows at the bottom, and the
 * map comes back at 1280 by 720 when it closes", "Buttons are at least 82 units in their shorter
 * direction and menu words at least 22", "A picked box keeps a dark fill with a gold edge".
 */

const ITEMS: [string, number][] = [
  ['potion-small', 3],
  ['capture-capsule', 2],
  ['soft-fur', 1],
  ['old-key', 1],
]

/** The smallest words the frame and the Inventory page draw, in game units. */
const smallestWords = (page: Page): Promise<number> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('MenuScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sizes = (list: any[]): number[] =>
      list.flatMap((o) => (o.list ? sizes(o.list) : o.type === 'Text' ? [parseFloat(o.style.fontSize)] : []))
    return Math.min(...sizes(scene.children.list))
  })

const tabBoxes = async (page: Page) => {
  const { buttons } = await readButtons(page)
  return TABS.map((label) => buttons.find((button) => button.label === label)!)
}

async function expectBigEnough(page: Page): Promise<void> {
  const { buttons } = await readButtons(page)
  expect(buttons.filter(({ width, height }) => Math.min(width, height) < 81.5)).toEqual([])
  expect(await smallestWords(page)).toBeGreaterThanOrEqual(22)
}

for (const [name, device] of [
  ['a computer', COMPUTER],
  ['a phone held sideways', SIDEWAYS],
] as const) {
  test.describe(name, () => {
    test.use(device)

    test('has the tabs down the left, with big buttons and words', async ({ page }) => {
      await openMenuFromMap(page, { items: ITEMS })
      expect(await gameSize(page)).toEqual([1280, 720])
      const tabs = await tabBoxes(page)
      for (const [index, tab] of tabs.entries()) {
        expect(tab.width).toBeCloseTo(150, 0)
        expect(tab.height).toBeGreaterThanOrEqual(82)
        expect(tab.left).toBe(tabs[0].left)
        if (index) expect(tab.top).toBeGreaterThan(tabs[index - 1].top + 82)
      }
      await expectBigEnough(page)
    })
  })
}

test.describe('a phone held upright', () => {
  test.use(UPRIGHT)

  test('turns the menu upright with two rows of tabs, and gives the map its own size back', async ({ page }) => {
    await openMenuFromMap(page, { items: ITEMS })
    expect(await gameSize(page)).toEqual([720, 1280])
    const tabs = await tabBoxes(page)
    const rows = [...new Set(tabs.map(({ top }) => Math.round(top)))]
    expect(rows).toHaveLength(2)
    expect(Math.max(...tabs.map(({ top, height }) => top + height))).toBeGreaterThan(1250)
    await expectBigEnough(page)
    // The menu fills the phone's width
    const canvas = (await page.locator('canvas').boundingBox())!
    expect([canvas.x, canvas.width]).toEqual([0, 390])

    await clickText(page, 'Close')
    await waitForScene(page, 'WorldScene')
    await nextStep(page)
    expect(await gameSize(page)).toEqual([1280, 720])
    const camera = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { width, height } = (window as any).game.scene.getScene('WorldScene').cameras.main
      return [width, height]
    })
    expect(camera).toEqual([1280, 720])
  })

  test('keeps the page and the picked item when the phone turns', async ({ page }) => {
    await openMenuFromMap(page, { items: ITEMS })
    await clickText(page, 'Soft Fur')
    const picked = async () => {
      const texts = (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text)
      return texts.filter((text) => text === 'Soft Fur').length
    }
    // Once on its box and once beside it
    await expect.poll(picked).toBe(2)

    await page.setViewportSize({ width: 844, height: 390 })
    await expect.poll(() => gameSize(page)).toEqual([1280, 720])
    await expect.poll(picked).toBe(2)
    await expectBigEnough(page)
  })
})
