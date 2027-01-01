import { test, expect, type Page } from '@playwright/test'
import { overlaps, sceneBoxes } from './game-helpers'
import {
  COMPUTER,
  SIDEWAYS,
  UPRIGHT,
  allItemIds,
  nextStep,
  openMenuFromMap,
  readBag,
  readButtons,
  type Bag,
  type Button,
} from './menu-helpers'

/**
 * Intent: on the Inventory page a child can pick an item, use it, drop one after a question, narrow
 * the list to a kind the bag holds, and see every kind of a full bag with nothing cut, by touch.
 * Source: the request for the redesigned Inventory: "big up and down arrows, filters only for kinds
 * the bag holds (Power-ups and Evolution included), a question before Drop, no Sort button", "30 kinds
 * of item fit with nothing cut", and "Untouched: saved games".
 */

const shown = async (page: Page): Promise<string[]> =>
  (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text.replace('\n', ' '))

async function tap(page: Page, label: string): Promise<void> {
  const { buttons } = await readButtons(page)
  const button = buttons.find((b) => b.label.replace('\n', ' ').replace(/ \d+$/, '') === label)
  if (!button) throw new Error(`No button ${label} among ${buttons.map((b) => b.label).join(', ')}`)
  await tapAt(page, button.left + button.width / 2, button.top + button.height / 2)
}

async function tapAt(page: Page, x: number, y: number): Promise<void> {
  const { left, top, scale } = await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    const { left, top, width } = game.canvas.getBoundingClientRect()
    return { left, top, scale: width / game.scale.gameSize.width }
  })
  await page.touchscreen.tap(left + x * scale, top + y * scale)
  await nextStep(page)
}

for (const [name, device] of [
  ['held sideways', SIDEWAYS],
  ['held upright', UPRIGHT],
] as const) {
  test.describe(`on a phone ${name}`, () => {
    test.use(device)

    test('uses an item, and drops one only after a yes', async ({ page }) => {
      await openMenuFromMap(page, { items: [['potion-small', 2], ['soft-fur', 2]], hp: 10 })
      await tap(page, 'Small Potion')
      expect(await shown(page)).toContain('Restores 30 HP to one ally.')
      await tap(page, 'Use')
      expect(await readBag(page)).toEqual({ items: [['potion-small', 1], ['soft-fur', 2]], hp: 40 })
      // The answer shows, and the bar at the top follows at once
      expect(await shown(page)).toContain('Hero recovered 30 HP!')
      expect((await shown(page)).find((text) => text.startsWith('40/'))).toBeDefined()

      await tap(page, 'Soft Fur')
      await tap(page, 'Drop one')
      expect(await shown(page)).toContain('You cannot pick it up again.')
      await tap(page, 'Keep it')
      expect((await readBag(page)).items).toEqual([['potion-small', 1], ['soft-fur', 2]])
      await tap(page, 'Drop one')
      await tap(page, 'Drop it')
      expect((await readBag(page)).items).toEqual([['potion-small', 1], ['soft-fur', 1]])
    })

    test('offers a filter for each kind the bag holds, and no other', async ({ page }) => {
      await openMenuFromMap(page, { items: [['power-up-fire', 1], ['stardust-charm', 1], ['old-key', 1]] })
      const kinds = ['All', 'Items', 'Capture', 'Materials', 'Evolution', 'Key', 'Power-ups']
      const labels = (await readButtons(page)).buttons.map(({ label }) => label)
      expect(labels.filter((label) => kinds.includes(label))).toEqual(['All', 'Evolution', 'Key', 'Power-ups'])
      expect(await shown(page)).not.toContain('Sort')

      await tap(page, 'Evolution')
      expect(await shown(page)).toContain('Stardust Charm')
      expect(await shown(page)).not.toContain('Old Key')
      // A key cannot be sold, and so cannot be dropped for good
      await tap(page, 'Key')
      expect(await shown(page)).not.toContain('Drop one')
    })

    test('says why an item cannot be used, with no Use button', async ({ page }) => {
      await openMenuFromMap(page, { items: [['potion-small', 1], ['antidote', 1]], hp: 120 })
      await tap(page, 'Antidote')
      expect(await shown(page)).toContain('Antidote works only in battle.')
      expect(await shown(page)).not.toContain('Use')
      await tap(page, 'Small Potion')
      expect(await shown(page)).toContain("Hero's HP is already full.")
      expect(await shown(page)).not.toContain('Use')
    })
  })
}

for (const [name, device] of [
  ['a computer', COMPUTER],
  ['a phone held sideways', SIDEWAYS],
  ['a phone held upright', UPRIGHT],
] as const) {
  test.describe(name, () => {
    test.use({ ...device, hasTouch: true })

    test('shows all thirty kinds of a full bag with the arrows and a finger, nothing cut', async ({ page }) => {
      await openMenuFromMap(page, { items: [] })
      const kinds = (await allItemIds(page)).slice(0, 30)
      await page.keyboard.press('m')
      const items: Bag['items'] = kinds.map(({ itemId }) => [itemId, 99])
      await openMenuFromMap(page, { items })
      const names = kinds.map((kind) => kind.name)
      const seen = new Set<string>()

      const readRows = async (): Promise<Button[]> => {
        const { buttons } = await readButtons(page)
        const tiles = buttons.filter(({ label }) => names.includes(label.replace('\n', ' ').replace(/ \d+$/, '')))
        const words = await sceneBoxes(page, 'MenuScene')
        for (const tile of tiles) {
          const kind = tile.label.replace('\n', ' ').replace(/ \d+$/, '')
          seen.add(kind)
          const box = { left: tile.left, top: tile.top, right: tile.left + tile.width, bottom: tile.top + tile.height }
          const inside = words.filter((w) => w.text !== 'click area' && overlaps(w, box))
          for (const word of inside) {
            expect(word.left >= box.left && word.right <= box.right, `${word.text} in ${kind}'s box`).toBe(true)
            expect(word.top >= box.top && word.bottom <= box.bottom, `${word.text} in ${kind}'s box`).toBe(true)
          }
        }
        // Every word of the page stays on the screen
        const [width, height] = await page.evaluate(() => {
          const { gameSize } = (window as unknown as { game: Phaser.Game }).game.scale
          return [gameSize.width, gameSize.height]
        })
        expect(words.filter((w) => w.text !== 'click area' && (w.right > width || w.bottom > height))).toEqual([])
        return tiles
      }

      let tiles = await readRows()
      for (let presses = 0; presses < 10 && seen.size < names.length; presses++) {
        await tap(page, '▼')
        tiles = await readRows()
      }
      expect(names.filter((kind) => !seen.has(kind))).toEqual([])

      // A finger drawn down the boxes brings the earlier rows back
      const top = tiles[0]
      const firstShown = async () => (await readRows())[0].label
      const before = await firstShown()
      const touch = await page.context().newCDPSession(page)
      const { left, y, scale } = await page.evaluate(() => {
        const { game } = window as unknown as { game: Phaser.Game }
        const { left, top, width } = game.canvas.getBoundingClientRect()
        return { left, y: top, scale: width / game.scale.gameSize.width }
      })
      const at = (dy: number) => [{ x: left + (top.left + 20) * scale, y: y + (top.top + 20 + dy) * scale }]
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      await nextStep(page)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(top.height) })
      await nextStep(page)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect.poll(firstShown).not.toBe(before)

      // Looking through the bag changes nothing in it, not even the order
      expect((await readBag(page)).items).toEqual(items)
    })
  })
}
