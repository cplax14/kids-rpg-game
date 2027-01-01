import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import type { Equipment, Item } from '../../src/models/types'
import {
  clickMiddle,
  clickText,
  expectReadableTabs,
  filledWidth,
  menuBoxes,
  oldSize,
  oldX,
  openQuestsPage,
  questData,
  readFrame,
} from './game-helpers'

/**
 * Intent: the menu's Quests page opens with a hint to select a quest on its right side. A press
 * anywhere on a quest's row opens it, its progress ring included, its details name each reward item
 * and piece of gear as the rest of the game does, and the bar of a quest at 0 percent is empty.
 * Source: a bug where the right side stayed blank until a press on a tab or a quest, a press on the
 * ring did nothing, a reward read potion-small x3, and the empty bar had a speck of color at its left
 * end.
 *
 * Intent: the words on the page's two tabs are easy to read, lit or not, at 4.5 to 1 or more.
 * Source: a bug where the lit tab's word was white on blue, at 3.1 to 1.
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
const ROW = { left: oldX(70), right: oldX(610) }

const quest = (id: string) => questData().find(({ questId }) => questId === id)!

/** The lines of a quest's rewards, with each item's and piece's name from the game's own data. */
function rewardLines(id: string): string[] {
  const items: Item[] = JSON.parse(readFileSync('public/assets/data/items.json', 'utf8'))
  const gear: Equipment[] = JSON.parse(readFileSync('public/assets/data/equipment.json', 'utf8'))
  const { items: held, equipmentId } = quest(id).rewards
  return [
    ...held.map(
      ({ itemId, quantity }) => `${items.find((item) => item.itemId === itemId)!.name} x${quantity}`,
    ),
    ...gear.filter((piece) => piece.equipmentId === equipmentId).map(({ name }) => name),
  ]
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
  const filled = (id: string): number => {
    const name = boxes.find(({ text }) => text === quest(id).name)!
    const left = Math.round(name.left)
    const top = Math.round(name.top + oldSize(35))
    return filledWidth(colorAt, { left, top, width: Math.round(oldSize(380)), height: Math.round(oldSize(6)) })
  }
  expect(filled(NOT_STARTED.questId)).toBe(0)
  // Two fifths of 380, so the width above does read the bar.
  expect(Math.abs(filled(TWO_OF_FIVE.questId) - oldSize(152))).toBeLessThan(3)
})

test('the words on both tabs are easy to read, whichever is lit', async ({ page }) => {
  await openQuestsPage(page, {})
  const expectReadable = async (lit: string, list: string) => {
    const shown = async () => (await menuBoxes(page)).map(({ text }) => text)
    await expect.poll(shown, `the page with ${lit} lit`).toContain(list)
    const tabs = (await menuBoxes(page)).filter(({ text }) =>
      ['Active', 'Completed'].includes(text),
    )
    expect(tabs).toHaveLength(2)
    await expectReadableTabs(page, tabs, lit)
  }
  await expectReadable('Active', 'No active quests')
  await clickText(page, 'Completed')
  await expectReadable('Completed', 'No completed quests')
  await clickText(page, 'Active')
  await expectReadable('Active', 'No active quests')
})
