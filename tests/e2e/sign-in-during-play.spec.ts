import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  press,
  pressContinue,
  readSlots,
  rowOf,
  saveNamed,
  sceneBoxes,
  sessionOf,
  signInToCloud,
  storeSaves,
  waitForScene,
  waitOutDoubleClick,
} from './game-helpers'

/**
 * Intent: a game goes on saving to the save it started or was loaded from when the player's sign-in ends
 * or comes back during play. It never replaces the save in the same slot of the other set: there are three
 * slots for play without a sign-in, and three for each player who signs in.
 * Source: a bug where each save went to the slots of whoever was signed in at that moment.
 */

const readBothSets = async (page: Page) => ({
  player: await readSlots(page, 'player'),
  signedOut: await readSlots(page),
})

/** Does something that saves, and answers which slots that changed. */
async function slotsSavedBy(page: Page, save: () => Promise<void>): Promise<string[]> {
  const before = await readBothSets(page)
  await save()
  await expect.poll(() => readBothSets(page), { timeout: 0 }).not.toEqual(before)
  const after = await readBothSets(page)
  return (['player', 'signedOut'] as const).flatMap((set) =>
    [1, 2, 3]
      .filter((slot) => after[set][slot - 1] !== before[set][slot - 1])
      .map((slot) => `${set} ${slot}`),
  )
}

const saveByKey = (page: Page) => (): Promise<void> => page.keyboard.press('Control+KeyS')

async function openMenu(page: Page, tab: string): Promise<void> {
  await page.keyboard.press('Escape')
  await waitForScene(page, 'MenuScene')
  await press(page, tab, 'MenuScene')
}

async function closeMenu(page: Page): Promise<void> {
  await press(page, 'Close', 'MenuScene')
  await waitForScene(page, 'WorldScene')
}

/** Loads Ada from the player's slot 1, with Robin in slot 1 of the other set, and signs out in the menu. */
async function playAdaAndSignOut(page: Page) {
  const { cloud } = await signInToCloud(page)
  await storeSaves(page, ['Ada', null, null], {}, 'player')
  await storeSaves(page, ['Robin', null, null])
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  await press(page, 'Ada - Lv.1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  await clearMonsters(page)
  await openMenu(page, 'Settings')
  await press(page, 'Sign Out', 'MenuScene')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('kids-rpg-auth')), { timeout: 0 })
    .toBeNull()
  return cloud
}

/** Tells the game of a sign-in as the sign-in client of another tab does. */
const signInInAnotherTab = (page: Page): Promise<void> =>
  page.evaluate(async (session) => {
    const channel = 'kids-rpg-auth'
    localStorage.setItem(channel, JSON.stringify(session))
    const [tab, last] = [new BroadcastChannel(channel), new BroadcastChannel(channel)]
    // The channel opened last gets the message last, so the game has it by then
    const heard = new Promise((resolve) => last.addEventListener('message', resolve))
    tab.postMessage({ event: 'SIGNED_IN', session })
    await heard
  }, sessionOf())

test('a loaded game keeps its slot when the player signs out, and is in the cloud again once they are back', async ({
  page,
}) => {
  const cloud = await playAdaAndSignOut(page)
  await closeMenu(page)
  expect(await slotsSavedBy(page, saveByKey(page)), 'signed out').toEqual(['player 1'])

  await signInInAnotherTab(page)
  expect(await slotsSavedBy(page, saveByKey(page)), 'signed in again').toEqual(['player 1'])
  const [saved] = await readSlots(page, 'player')
  await expect.poll(() => JSON.stringify(cloud.get(0)?.save_data), { timeout: 0 }).toBe(saved)
})

// Intent: when another computer's save gets to the slot being played, as after that slot was deleted, the
// next automatic save never replaces it without the player choosing.
test("a sign-in that comes back brings no other computer's save into the slot being played", async ({
  page,
}) => {
  const cloud = await playAdaAndSignOut(page)
  await press(page, 'Save', 'MenuScene')
  await press(page, 'Delete', 'MenuScene')
  await press(page, 'Confirm', 'MenuScene')
  await expect.poll(() => readSlots(page, 'player'), { timeout: 0 }).toEqual([null, null, null])
  await closeMenu(page)
  const other = rowOf(0, saveNamed('Juno', new Date().toISOString()))
  cloud.set(0, other)

  // The sign-in starts a look at each slot in the cloud in turn, so the first is done by the last
  const lastLook = page.waitForResponse(/slot_number=eq\.2/)
  await signInInAnotherTab(page)
  await lastLook
  expect(await slotsSavedBy(page, saveByKey(page))).toEqual(['player 1'])

  // The page's own look at the cloud waits until that save is done with it
  const texts = async (): Promise<string[]> =>
    (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text)
  await openMenu(page, 'Save')
  await expect.poll(texts, { timeout: 0 }).toContain('Save Game')
  await expect.poll(texts, { timeout: 0 }).not.toContain('Syncing...')
  expect(await texts()).toContain('Not synced')
  expect(cloud.get(0)).toBe(other)
})

test("a game started signed out leaves the player's save alone when they sign in", async ({
  page,
}) => {
  await signInToCloud(page)
  await page.addInitScript(() => localStorage.removeItem('kids-rpg-auth'))
  await storeSaves(page, ['Ada', null, null], {}, 'player')
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await press(page, 'New Game', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  await clearMonsters(page)
  expect(await slotsSavedBy(page, saveByKey(page)), 'signed out').toEqual(['signedOut 1'])

  await signInInAnotherTab(page)
  await openMenu(page, 'Settings')
  await press(page, 'player@example.com', 'MenuScene')
  await closeMenu(page)
  expect(await slotsSavedBy(page, saveByKey(page)), 'signed in').toEqual(['signedOut 1'])
})

test('the Save page and an import keep to the slots of the game being played after a sign-out', async ({
  page,
}) => {
  await playAdaAndSignOut(page)
  await page.setInputFiles('#save-import-input', {
    name: 'juno.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saveNamed('Juno'))),
  })
  const shown = async (): Promise<string[]> =>
    (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text)
  await expect.poll(shown, { timeout: 0 }).toContain('Import to Slot')
  const [first] = (await shown()).filter((text) => text.startsWith('Slot 1: '))
  expect(first).toContain('Ada')
  expect(await slotsSavedBy(page, () => press(page, first, 'MenuScene'))).toEqual(['player 1'])

  await press(page, 'Save', 'MenuScene')
  await expect.poll(shown, { timeout: 0 }).toContain('Juno - Lv.1')
  await waitOutDoubleClick(page)
  await press(page, 'Juno - Lv.1', 'MenuScene')
  const confirm = (): Promise<void> => press(page, 'Confirm', 'MenuScene')
  expect(await slotsSavedBy(page, confirm)).toEqual(['player 1'])
})
