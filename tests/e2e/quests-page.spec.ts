import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import type { Item } from '../../src/models/types'
import {
  clickMiddle,
  clickText,
  edgesOf,
  menuBoxes,
  openQuestsPage,
  questData,
  readFrame,
} from './game-helpers'

/**
 * Intent: the menu's Quests page opens with a hint to select a quest on its right side. A press
 * anywhere on a quest's row opens it, its progress ring included, its details name each reward item
 * as the rest of the game does, and the bar of a quest at 0 percent is empty.
 * Source: a bug where the right side stayed blank until a press on a tab or a quest, a press on the
 * ring did nothing, a reward read potion-small x3, and the empty bar had a speck of color at its left
 * end.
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

/** Where a row is drawn from and to, in the game's own 1280 by 720 units. */
const ROW = { left: 70, right: 610 }

const quest = (id: string) => questData().find(({ questId }) => questId === id)!

/** The lines of a quest's rewards, with each item's name from the game's own data. */
function rewardLines(id: string): string[] {
  const items: Item[] = JSON.parse(readFileSync('public/assets/data/items.json', 'utf8'))
  return quest(id).rewards.items.map(
    ({ itemId, quantity }) => `${items.find((item) => item.itemId === itemId)!.name} x${quantity}`,
  )
}

/** The middle of a text on the page, which for a ring's percent is the middle of the ring. */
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

test('the page opens with a hint to select a quest on its right side', async ({ page }) => {
  await openQuestsPage(page, { active: [NOT_STARTED] })
  const hints = async () =>
    (await menuBoxes(page))
      .filter(({ text }) => text === 'Select a quest to view details')
      .map(({ left }) => (left > ROW.right ? 'right side' : 'left side'))
  await expect.poll(hints).toEqual(['right side'])
})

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

test('the bar of a quest at 0 percent is empty', async ({ page }) => {
  await openQuestsPage(page, { active: [NOT_STARTED, TWO_OF_FIVE] })
  const boxes = await menuBoxes(page)
  const colorAt = await readFrame(page)
  const coloredWidth = (id: string): number => {
    const name = boxes.find(({ text }) => text === quest(id).name)!
    const left = Math.round(name.left)
    const top = Math.round(name.top)
    // The bar is 380 wide and 6 high, 35 below the top of the name, with 2 more on each side here.
    const bar = { left: left - 2, right: left + 382, top: top + 33, bottom: top + 43 }
    // The track has no color and the row behind it a faint blue, 24 apart.
    const colored = edgesOf(colorAt, bar, (color) => Math.max(...color) - Math.min(...color) > 60)
    // With no color at all, the right edge comes out left of the left one.
    return Math.max(0, colored.right - colored.left)
  }
  expect(coloredWidth(NOT_STARTED.questId)).toBe(0)
  // Two fifths of 380, so the width above does read the bar.
  expect(Math.abs(coloredWidth(TWO_OF_FIVE.questId) - 152)).toBeLessThan(3)
})
