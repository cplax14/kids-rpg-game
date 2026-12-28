import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { test, expect, type Page } from '@playwright/test'
import type { Item } from '../../src/models/types'
import {
  type Area,
  clickMiddle,
  clickText,
  menuBoxes,
  openQuestsPage,
  pictureBoxes,
  questData,
} from './game-helpers'

/**
 * Intent: on the menu's Quests page a press anywhere on a quest's row opens it, its progress ring
 * included, its details name each reward item as the rest of the game does, and the bar of a quest
 * at 0 percent is empty.
 * Source: a bug where a press on the ring did nothing, a reward read potion-small x3, and the empty
 * bar had a speck of color at its left end.
 */

const NOT_STARTED = { questId: 'slime-slayer' }
const TWO_OF_FIVE = { questId: 'supply-run', objectiveProgress: { 'collect-bones': 2 } }
// Its ring grows and shrinks, and it rewards two kinds of item.
const READY = {
  questId: 'guardians-challenge',
  status: 'completed' as const,
  objectiveProgress: { 'defeat-guardian': 1 },
}
const FINISHED = 'fire-and-water'

/** The row as it is drawn, in the game's own 1280 by 720 units. Its name starts at 122. */
const ROW = { left: 70, right: 610, height: 52 }

const quest = (id: string) => questData().find(({ questId }) => questId === id)!

/** The lines of a quest's rewards, with each item's name from the game's own data. */
function rewardLines(id: string): string[] {
  const items: Item[] = JSON.parse(readFileSync('public/assets/data/items.json', 'utf8'))
  return quest(id).rewards.items.map(
    ({ itemId, quantity }) => `${items.find((item) => item.itemId === itemId)!.name} x${quantity}`,
  )
}

/** The middle of the text of a row, which for a ring's percent is the middle of the ring. */
async function middleOf(page: Page, text: string): Promise<{ x: number; y: number }> {
  const box = (await menuBoxes(page)).find((shown) => shown.text === text)
  if (!box) throw new Error(`The page does not show ${text}`)
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
}

const press = (page: Page, { x, y }: { x: number; y: number }) =>
  clickMiddle(page, { left: x, right: x, top: y, bottom: y })

async function expectOpen(page: Page, id: string, place: string): Promise<void> {
  await expect
    .poll(
      async () => (await menuBoxes(page)).map(({ text }) => text),
      `the page after a press on ${place} of ${quest(id).name}`,
    )
    .toEqual(expect.arrayContaining([quest(id).description, ...rewardLines(id)]))
}

// The whole game is loaded, and drawn without a graphics card.
test.slow()

test('a quest opens from its ring and both ends of its row, and names its rewards', async ({
  page,
}) => {
  await openQuestsPage(page, {
    active: [NOT_STARTED, TWO_OF_FIVE, READY],
    completed: [FINISHED],
  })
  const rings = [
    { id: NOT_STARTED.questId, percent: '0%' },
    { id: TWO_OF_FIVE.questId, percent: '40%' },
    { id: READY.questId, percent: '100%' },
  ]
  // Each press is on another quest than the one before, so one that does nothing shows.
  for (const { id, percent } of rings) {
    await press(page, await middleOf(page, percent))
    await expectOpen(page, id, 'the ring')
  }
  for (const [place, x] of [
    ['the left end', ROW.left + 1],
    ['the right end', ROW.right - 1],
  ] as const) {
    for (const { id, percent } of rings) {
      await press(page, { x, y: (await middleOf(page, percent)).y })
      await expectOpen(page, id, place)
    }
  }

  await clickText(page, 'Completed')
  await press(page, { x: ROW.right - 1, y: (await middleOf(page, quest(FINISHED).name)).y })
  await expectOpen(page, FINISHED, 'the right end')
})

/** How many of the bar's columns hold a pixel with color, not the grey of the track. */
async function coloredColumns(picture: string): Promise<number> {
  const { data, info } = await sharp(Buffer.from(picture.split(',')[1], 'base64'))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const columns = new Set<number>()
  for (let i = 0; i < data.length; i += 3) {
    const channels = [...data.subarray(i, i + 3)]
    // The track has no color and the row behind it a faint blue, 24 apart.
    if (Math.max(...channels) - Math.min(...channels) > 60) columns.add((i / 3) % info.width)
  }
  return columns.size
}

test('the bar of a quest at 0 percent is empty', async ({ page }) => {
  await openQuestsPage(page, { active: [NOT_STARTED, TWO_OF_FIVE] })
  const boxes = await menuBoxes(page)
  const barOf = (id: string): Area & { text: string } => {
    const { left, top } = boxes.find(({ text }) => text === quest(id).name)!
    // The bar is 380 wide and 6 high, 35 below the top of the name, with 2 more on each side here.
    return { text: id, left: left - 2, right: left + 382, top: top + 33, bottom: top + 43 }
  }
  const pictures = await pictureBoxes(page, [
    barOf(NOT_STARTED.questId),
    barOf(TWO_OF_FIVE.questId),
  ])
  expect(await coloredColumns(pictures[NOT_STARTED.questId])).toBe(0)
  // Two fifths of 380, so the count above does read the bar.
  expect(Math.abs((await coloredColumns(pictures[TWO_OF_FIVE.questId])) - 152)).toBeLessThan(3)
})
