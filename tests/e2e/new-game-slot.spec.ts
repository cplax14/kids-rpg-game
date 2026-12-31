import { test, expect, type Page } from '@playwright/test'
import {
  press,
  pressAtTime,
  readSlots,
  rowOf,
  saveNamed,
  sceneBoxes,
  signInToCloud,
  type Slots,
  slotsSavedSince,
  storeSaves,
  waitForScene,
  waitOutDoubleClick,
} from './game-helpers'

/**
 * Intent: a new game takes a slot that has no save, or asks which one to use when there is none, and
 * saves to that slot. It replaces no save the player did not choose.
 * Source: a bug where every new game took the first slot, so its first save went over the save of
 * whoever plays from there.
 */

const PAGE = 'Pick a slot for your new game'

async function pressNewGame(page: Page): Promise<void> {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await press(page, 'New Game', 'TitleScene')
}

const shownTexts = async (page: Page): Promise<string[]> =>
  (await sceneBoxes(page, 'TitleScene')).map(({ text }) => text)

const expectShown = (page: Page, words: string): Promise<void> =>
  expect.poll(() => shownTexts(page), { timeout: 0 }).toContain(words)

async function pickSlot(page: Page, words: string): Promise<void> {
  await expectShown(page, PAGE)
  await waitOutDoubleClick(page)
  await press(page, words, 'TitleScene')
}

/** Saves the game that has started, and answers which slots changed. */
async function saveNewGame(page: Page, before: Slots, user?: string): Promise<number[]> {
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('Control+KeyS')
  return slotsSavedSince(page, before, user)
}

test('a new game saves to the first empty slot', async ({ page }) => {
  const before = await storeSaves(page, ['Ada', null, 'Robin'])
  await pressNewGame(page)
  expect(await saveNewGame(page, before)).toEqual([2])
})

test('a new game asks for the slot when each has a save, and replaces only that one', async ({
  page,
}) => {
  const before = await storeSaves(page, ['Ada', 'Robin', 'Juno'])
  await pressNewGame(page)
  await pickSlot(page, 'Robin - Lv.1')
  await expectShown(page, 'Overwrite the save in slot 2?')
  expect(await readSlots(page), 'before Confirm').toEqual(before)

  await press(page, 'Confirm', 'TitleScene')
  expect(await saveNewGame(page, before)).toEqual([2])
})

test('a double click on New Game picks no slot', async ({ page }) => {
  await storeSaves(page, ['Ada', 'Robin', 'Juno'])
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await expectShown(page, 'New Game')
  const button = (await sceneBoxes(page, 'TitleScene')).find(({ text }) => text === 'New Game')!
  const time = await page.evaluate(() => performance.now())
  await pressAtTime(page, button, time)
  await expectShown(page, PAGE)
  await pressAtTime(page, button, time + 300)
  expect(await shownTexts(page)).not.toContain('Overwrite the save in slot 1?')
})

test('a new game leaves a slot whose save is only in the cloud', async ({ page }) => {
  const { cloud } = await signInToCloud(page)
  const ada = rowOf(0, saveNamed('Ada'))
  cloud.set(0, ada)
  await pressNewGame(page)
  const before = [JSON.stringify(ada.save_data), null, null]
  expect(await saveNewGame(page, before, 'player')).toEqual([2])
  await expect.poll(() => cloud.get(1)?.player_name, { timeout: 0 }).toBe('Hero')
  expect(cloud.get(0)).toBe(ada)
})

const ALL_SLOTS = [0, 1, 2]

for (const reads of ['refused', 'silent']) {
  test(`a new game asks before it takes a slot when the cloud's answer is ${reads}`, async ({
    page,
  }) => {
    const { unreadable } = await signInToCloud(page, reads === 'silent' ? ALL_SLOTS : [])
    if (reads === 'refused') ALL_SLOTS.forEach((slot) => unreadable.add(slot))
    await pressNewGame(page)
    await pickSlot(page, 'Empty Slot')
    await expectShown(page, 'The cloud may have a save in slot 1.\nOverwrite it?')

    await press(page, 'Confirm', 'TitleScene')
    expect(await saveNewGame(page, [null, null, null], 'player')).toEqual([1])
  })
}
