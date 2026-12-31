import { test, expect, type Page } from '@playwright/test'
import {
  press,
  pressAtTime,
  readSlots,
  saveOf,
  sceneBoxes,
  signIn,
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

/** Signs in to a stand-in cloud with Ada's save in slot 1, on a computer without saves. */
async function signInWithCloudSave(page: Page, reads: 'answered' | 'refused' | 'silent') {
  const ada = { slot_number: 0, player_name: 'Ada', save_data: JSON.parse(saveOf('Ada')) }
  const cloud = new Map<number, { player_name: string }>([[0, ada]])
  await signIn(page, async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const row = request.postDataJSON()
      cloud.set(row.slot_number, row)
      return route.fulfill({ status: 201, json: [{ slot_number: row.slot_number }] })
    }
    if (reads === 'silent') return
    if (reads === 'refused') {
      return route.fulfill({ status: 503, json: { message: 'Service unavailable' } })
    }
    const slot = Number(new URL(request.url()).searchParams.get('slot_number')?.replace('eq.', ''))
    const json = cloud.get(slot)
    // The service's own answer when a slot has no save
    return route.fulfill(json ? { json } : { status: 406, json: { code: 'PGRST116' } })
  })
  return { ada, cloud }
}

test('a new game leaves a slot whose save is only in the cloud', async ({ page }) => {
  const { ada, cloud } = await signInWithCloudSave(page, 'answered')
  await pressNewGame(page)
  const before = [JSON.stringify(ada.save_data), null, null]
  expect(await saveNewGame(page, before, 'player')).toEqual([2])
  await expect.poll(() => cloud.get(1)?.player_name, { timeout: 0 }).toBe('Hero')
  expect(cloud.get(0)).toBe(ada)
})

for (const reads of ['refused', 'silent'] as const) {
  test(`a new game asks before it takes a slot when the cloud's answer is ${reads}`, async ({
    page,
  }) => {
    await signInWithCloudSave(page, reads)
    await pressNewGame(page)
    await pickSlot(page, 'Empty Slot')
    await expectShown(page, 'The cloud may have a save in slot 1.\nOverwrite it?')

    await press(page, 'Confirm', 'TitleScene')
    expect(await saveNewGame(page, [null, null, null], 'player')).toEqual([1])
  })
}
