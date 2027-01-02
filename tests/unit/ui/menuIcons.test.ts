import { existsSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import { describe, it, expect } from 'vitest'
import { itemPicture, MENU_ICON_SIZE } from '../../../src/ui/menus/menuIcons'

/**
 * Intent: every item and every piece of gear in the game has a picture on the menu.
 * Source: the request for the redesigned page, "Simple pixel pictures for all 37 items" and
 * "Simple pixel pictures for all 55 pieces of gear".
 */
const items: { itemId: string }[] = JSON.parse(readFileSync('public/assets/data/items.json', 'utf8'))
const gear: { equipmentId: string }[] = JSON.parse(readFileSync('public/assets/data/equipment.json', 'utf8'))
const SHEET = 'public/assets/ui/menu-icons.png'

describe("the menu's pictures", () => {
  it('has a picture that is not blank for every item and piece of gear', async () => {
    const { width, height } = await sharp(SHEET).metadata()
    const columns = width! / MENU_ICON_SIZE
    const missing: string[] = []
    for (const itemId of [...items.map((i) => i.itemId), ...gear.map((g) => g.equipmentId)]) {
      const { key, frame } = itemPicture(itemId)
      if (frame === undefined) {
        // A power-up's picture is a file of its own, loaded for fights under the item's id
        if (!existsSync(`public/assets/ui/power-ups/${key.replace('power-up-', '')}.png`)) missing.push(itemId)
        continue
      }
      const top = Math.floor(frame / columns) * MENU_ICON_SIZE
      if (frame < 0 || top >= height!) {
        missing.push(itemId)
        continue
      }
      const cell = await sharp(SHEET)
        .extract({ left: (frame % columns) * MENU_ICON_SIZE, top, width: MENU_ICON_SIZE, height: MENU_ICON_SIZE })
        .png()
        .toBuffer()
      const alpha = (await sharp(cell).stats()).channels[3]
      if (alpha.max === 0) missing.push(itemId)
    }
    expect(missing).toEqual([])
  })
})
