import { test, expect, type Page } from '@playwright/test'
import { clickText, sceneBoxes, waitForScene } from './game-helpers'
import {
  COMPUTER,
  SIDEWAYS,
  TABS,
  UPRIGHT,
  gameSize,
  giveMonsters,
  hitButtons,
  nextStep,
  openMenuFromMap,
  readButtons,
  readSquad,
  tapAt,
} from './menu-helpers'

/**
 * Intent: the menu has eight large picture tabs, down the left on a wide screen and in two rows at
 * the bottom of an upright one, with buttons and words a child can press and read. The map comes back
 * at its own size.
 * Source: the request for the menu's new frame: "eight picture tabs of 150 by 82 game units down the
 * left. Held upright, the menu turns to 720 by 1280 with the tabs in two rows at the bottom, and the
 * map comes back at 1280 by 720 when it closes", "every button is reached by arrow keys
 * alone and by touch both ways", "Buttons are at least 82 units in their shorter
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

  test('leaves the map centred on the hero at once when it closes', async ({ page }) => {
    await openMenuFromMap(page, { items: ITEMS })
    const scroll = () =>
      page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { scrollX, scrollY } = (window as any).game.scene.getScene('WorldScene').cameras.main
        return [Math.round(scrollX), Math.round(scrollY)]
      })
    const close = async () => {
      await tapButton(page, 'Close')
      await waitForScene(page, 'WorldScene')
      await nextStep(page)
    }
    await close()
    // Wherever the camera started, it has settled once it stays put
    let before: number[] = []
    await expect
      .poll(async () => {
        const last = before
        before = await scroll()
        return before.join() === last.join()
      })
      .toBe(true)

    await page.keyboard.press('m')
    await waitForScene(page, 'MenuScene')
    await nextStep(page)
    await close()
    expect(await scroll()).toEqual(before)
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

/** Taps the button with these words in its middle. */
async function tapButton(page: Page, label: string): Promise<void> {
  const button = (await hitButtons(page)).find((b) => b.label === label)!
  await tapAt(page, button.left + button.width / 2, button.top + button.height / 2)
}

/**
 * Taps each of the page's own buttons, and answers the ones the finger did not reach. A tap is only
 * noted: what a button does, such as leaving the page or saving, would move the ones still to tap.
 */
async function missedTaps(page: Page): Promise<{ count: number; missed: string[] }> {
  // Every button the page has, whether or not a press gets to it, so that a covered one is missed
  const own = await page.evaluate((frame) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const page = window as any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leaves = (list: any[]): any[] =>
      list.filter((o) => o.visible).flatMap((o) => (o.list ? leaves(o.list) : [o]))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const words = (object: any): string[] =>
      object.list ? object.list.flatMap(words) : object.type === 'Text' ? [object.text] : []
    page.tapped = []
    return leaves(page.game.scene.getScene('MenuScene').children.list)
      .filter((o) => o.input?.enabled && o.listenerCount('pointerdown') > 0)
      .map((object) => {
        const { x, y, width, height } = object.getBounds()
        const label = object.type === 'Text' ? object.text : words(object.parentContainer).join(' ')
        return { object, label, left: x, top: y, width, height }
      })
      .filter(({ label }) => !frame.includes(label))
      .map(({ object, ...button }, index) => {
        object.removeAllListeners('pointerdown').on('pointerdown', () => page.tapped.push(index))
        return button
      })
  }, [...TABS, 'Close'])
  // Stepped without drawing, as the arrow walk is: a drawn frame for each tap takes minutes
  const frame = await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    game.loop.sleep()
    const { left, top, width } = game.canvas.getBoundingClientRect()
    return { left, top, scale: width / game.scale.gameSize.width }
  })
  const missed: string[] = []
  for (const [index, { label, left, top, width, height }] of own.entries()) {
    await page.touchscreen.tap(
      frame.left + (left + width / 2) * frame.scale,
      frame.top + (top + height / 2) * frame.scale,
    )
    const last = await page.evaluate(() => {
      const { game, tapped } = window as unknown as { game: Phaser.Game; tapped: number[] }
      game.headlessStep(game.loop.time + 16, 16)
      return tapped.at(-1)
    })
    if (last !== index) missed.push(`${label} ${Math.round(left)},${Math.round(top)}`)
  }
  await page.evaluate(() => (window as unknown as { game: Phaser.Game }).game.loop.wake())
  return { count: own.length, missed }
}

for (const [name, device] of [
  ['held sideways', SIDEWAYS],
  ['held upright', UPRIGHT],
] as const) {
  test.describe(`on a phone ${name}`, () => {
    test.use(device)

    test('reaches every tab, every button of every page, and Close by touch', async ({ page }) => {
      await openMenuFromMap(page, { items: ITEMS })
      const openTab = () =>
        page.evaluate(
          () =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (window as any).game.scene.getScene('MenuScene').activeTab as string,
        )
      let buttons = 0
      for (const tab of [...TABS.slice(1), TABS[0]]) {
        await tapButton(page, tab)
        expect(await openTab()).toBe(tab.toLowerCase())
        if (tab === 'Save') {
          // A save in a slot brings its Delete
          await tapButton(page, 'Slot 1 Empty Slot')
          await expect.poll(async () => (await hitButtons(page)).map(({ label }) => label)).toContain('Delete')
        }
        const { count, missed } = await missedTaps(page)
        expect(missed, `not reached on ${tab}`).toEqual([])
        buttons += count
      }
      expect(buttons).toBeGreaterThan(TABS.length)
      await tapButton(page, 'Close')
      await waitForScene(page, 'WorldScene')
    })

    test('reaches every squad button by touch, and a swipe along the shelf moves nobody', async ({ page }) => {
      await openMenuFromMap(page, { items: [] })
      const squad = ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname }))
      const resting = Array.from({ length: 8 }, (_, i) => ({ species: 'pebblit', nickname: `Rest ${i + 1}` }))
      await giveMonsters(page, squad, resting)
      const named = async (label: string) => (await hitButtons(page)).find((b) => b.label.includes(label))!
      const tap = async (label: string) => {
        const { left, top, width, height } = await named(label)
        await tapAt(page, left + width / 2, top + height / 2)
      }

      // A finger drawn from the third tile to the first brings later monsters, and joins none
      const middle = async (label: string) => {
        const { left, top, width, height } = await named(label)
        const box = (await page.locator('canvas').boundingBox())!
        const scale = box.width / (await gameSize(page))[0]
        return { x: box.x + (left + width / 2) * scale, y: box.y + (top + height / 2) * scale }
      }
      const [from, to] = [await middle('Rest 3'), await middle('Rest 1')]
      const finger = await page.context().newCDPSession(page)
      await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
      await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await nextStep(page)
      expect(await named('Rest 1')).toBeUndefined()
      expect(await readSquad(page)).toEqual({
        squad: ['One', 'Two', 'Three', 'Four'],
        resting: resting.map((m) => m.nickname),
      })

      await tap('◀')
      await tap('▶')
      await tap('◀')
      await tap('Rest 1')
      await tap('Never mind')
      await tap('Rest 2')
      await tap('Three')
      expect((await readSquad(page)).squad).toEqual(['One', 'Two', 'Rest 2', 'Four'])
      await tap('One')
      await tap('Nickname')
      await tap('Back')
      // One had a name, so the first press took it back
      await tap('Mossbun')
      await tap('Send to rest')
      expect((await readSquad(page)).squad).toEqual(['Two', 'Rest 2', 'Four'])
      // With room in the squad, one tap is enough
      await tap('Rest 1')
      expect((await readSquad(page)).squad).toEqual(['Two', 'Rest 2', 'Four', 'Rest 1'])
    })
  })
}
