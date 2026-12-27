import { test, expect } from '@playwright/test'
import { clickText, menuBoxes, openMenuWith, overlaps } from './game-helpers'

// Intent: the squad page lists every attack a monster knows, up to six, without covering the
// buttons below the list.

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
