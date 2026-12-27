import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import sharp from 'sharp'
import { clickText, menuBoxes, openMenuWith, overlaps, type Box } from './game-helpers'

// Intent: the squad page lists every attack a monster knows, up to six, without covering the
// buttons below the list. The longest monster name stays inside its squad slot and its picture
// box, and the Squad heading can be read.

type Area = Omit<Box, 'text'>

/** The first squad slot, up to where its element dot starts. */
const SLOT_NAME_AREA: Area = { left: 70, right: 249, top: 205, bottom: 275 }
const PICTURE_BOX: Area = { left: 680, right: 850, top: 175, bottom: 555 }

const outside = (box: Area, area: Area): boolean =>
  box.left < area.left || box.right > area.right || box.top < area.top || box.bottom > area.bottom

test('lists all six attacks of a monster clear of the buttons', async ({ page }) => {
  const { name, attacks } = await openMenuWith(page, 'chimeradrake', 20)
  expect(attacks).toHaveLength(6)
  await clickText(page, 'Squad')
  await clickText(page, name)
  await expect
    .poll(async () => (await menuBoxes(page)).map(({ text }) => text))
    .toEqual(expect.arrayContaining(['Remove', 'Nickname']))

  const boxes = await menuBoxes(page)
  const listed = boxes.filter(({ text }) => text.startsWith('• '))
  expect(listed.map(({ text }) => text.slice(2))).toEqual(attacks)
  for (const attack of listed) {
    expect(
      boxes.filter((other) => other !== attack && overlaps(attack, other)),
      `${attack.text} covers nothing else`,
    ).toEqual([])
  }
})

test('keeps the longest monster name inside its squad slot and its picture box', async ({
  page,
}) => {
  const monsters: { speciesId: string; name: string }[] = JSON.parse(
    readFileSync('public/assets/data/monsters.json', 'utf8'),
  )
  const longest = monsters.reduce((a, b) => (b.name.length > a.name.length ? b : a))
  const { name } = await openMenuWith(page, longest.speciesId, 20)
  await clickText(page, 'Squad')
  await clickText(page, name)
  const shown = async () => (await menuBoxes(page)).filter(({ text }) => text === name)
  await expect.poll(async () => (await shown()).length).toBe(3)

  const [inSlot, , underPicture] = (await shown()).sort((a, b) => a.left - b.left)
  expect(outside(inSlot, SLOT_NAME_AREA), `${JSON.stringify(inSlot)} leaves its slot`).toBe(false)
  expect(outside(underPicture, PICTURE_BOX), `${JSON.stringify(underPicture)} leaves its box`).toBe(
    false,
  )
  const texts = (await menuBoxes(page)).filter(({ text }) => text !== 'click area' && text !== name)
  for (const drawn of [inSlot, underPicture]) {
    expect(texts.filter((other) => overlaps(drawn, other))).toEqual([])
  }
})

/** WCAG relative luminance of an sRGB color. */
const luminance = (color: readonly number[]): number => {
  const [r, g, b] = color.map((value) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

test('draws the Squad heading so it stands out from the panel', async ({ page }) => {
  await openMenuWith(page, 'toughchunkice', 5)
  await clickText(page, 'Squad')
  const headings = async () =>
    (await menuBoxes(page)).filter(({ text, top }) => text === 'Squad' && top > 170)
  await expect.poll(async () => (await headings()).length).toBe(1)
  // The heading exists before the frame that draws it, so a picture taken now could miss it.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => new Promise((drawn) => (window as any).game.events.once('postrender', drawn)),
  )

  const [heading] = await headings()
  const canvas = (await page.locator('canvas').boundingBox())!
  const scale = canvas.width / 1280
  const picture = await page.screenshot({
    clip: {
      x: canvas.x + heading.left * scale,
      y: canvas.y + heading.top * scale,
      width: (heading.right - heading.left) * scale,
      height: (heading.bottom - heading.top) * scale,
    },
  })
  const pixels = await sharp(picture).removeAlpha().raw().toBuffer()
  const lights = Array.from({ length: pixels.length / 3 }, (_, i) =>
    luminance([...pixels.subarray(i * 3, i * 3 + 3)]),
  )
  const [panel] = lights
  const contrast = Math.max(
    ...lights.map((light) => (Math.max(light, panel) + 0.05) / (Math.min(light, panel) + 0.05)),
  )
  expect(contrast).toBeGreaterThan(4.5)
})
