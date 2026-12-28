import { test, expect } from '@playwright/test'
import {
  type Area,
  clickText,
  longestNamedMonster,
  menuBoxes,
  openMenuWith,
  outside,
  overlaps,
} from './game-helpers'

// Intent: the Bestiary lists every attack a species can learn, up to six, without covering the
// capture difficulty line below the list. The longest monster name stays inside its picture box.

// The menu is drawn without a graphics card, and loading the game takes most of the time.
test.slow()

const PICTURE_BOX: Area = { left: 910, right: 1190, top: 175, bottom: 595 }

test('lists all six attacks a species can learn clear of the capture line', async ({ page }) => {
  const { learnable } = await openMenuWith(page, 'magmawyrm', 20)
  expect(learnable).toHaveLength(6)
  await clickText(page, 'Bestiary')
  await clickText(page, 'Magmawy...')
  await expect
    .poll(async () => (await menuBoxes(page)).map(({ text }) => text))
    .toContainEqual(expect.stringMatching(/^Capture Difficulty: /))

  const boxes = await menuBoxes(page)
  const listed = boxes.filter(({ text }) => text.startsWith('Lv.'))
  expect(listed.map(({ text }) => text)).toEqual(
    learnable.map(({ level, name }) => `Lv.${level}: ${name}`),
  )
  for (const attack of listed) {
    expect(
      boxes.filter((other) => other !== attack && overlaps(attack, other)),
      `${attack.text} covers nothing else`,
    ).toEqual([])
  }
})

test('keeps the longest monster name inside its picture box', async ({ page }) => {
  const { name } = await openMenuWith(page, longestNamedMonster().speciesId, 20)
  await clickText(page, 'Bestiary')
  const cell = `${name.slice(0, 7)}...`
  while (!(await menuBoxes(page)).some(({ text }) => text === cell)) await clickText(page, '▼')
  await clickText(page, cell)
  const shown = async () => (await menuBoxes(page)).filter(({ text }) => text === name)
  await expect.poll(async () => (await shown()).length).toBe(2)

  const [, underPicture] = (await shown()).sort((a, b) => a.left - b.left)
  expect(outside(underPicture, PICTURE_BOX), `${JSON.stringify(underPicture)} leaves its box`).toBe(
    false,
  )
  expect(
    (await menuBoxes(page)).filter((other) => other.text !== name && overlaps(underPicture, other)),
  ).toEqual([])
})
