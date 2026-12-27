import { test, expect } from '@playwright/test'
import { clickText, menuBoxes, openMenuWith, overlaps } from './game-helpers'

// Intent: the Bestiary lists every attack a species can learn, up to six, without covering the
// capture difficulty line below the list.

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
