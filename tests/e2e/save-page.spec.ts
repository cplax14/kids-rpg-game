import { test, expect, type Page, type Route } from '@playwright/test'
import { type Box, clickMiddle, menuBoxes, openMenuWith, signIn } from './game-helpers'

// Intent: pressing Delete on a save in the menu's Save page asks whether to delete it, and Confirm
// removes that save and leaves the others alone.

type Slots = (string | null)[]

/** Opens the menu with these players' saves in the three slots, and answers each save as stored. */
async function openMenuWithSaves(page: Page, players: Slots): Promise<Slots> {
  await openMenuWith(page, 'toughchunkice', 5)
  await page.evaluate((players) => {
    const { GameStateManager, SaveSystem } = window.__TEST_EXPORTS__!
    const settings = {
      musicVolume: 0.7,
      sfxVolume: 0.8,
      textSpeed: 'normal',
      screenShake: true,
    } as const
    players.forEach((name, slot) => {
      if (!name) return
      const state = GameStateManager.createInitialGameState(name)
      SaveSystem.saveGame(slot, SaveSystem.createSaveGame(state, settings, 60))
    })
  }, players)
  return storedSaves(page)
}

const storedSaves = (page: Page): Promise<Slots> =>
  page.evaluate(() =>
    [0, 1, 2].map((slot) => {
      const save = window.__TEST_EXPORTS__!.SaveSystem.loadSaveGame(slot)
      return save && JSON.stringify(save)
    }),
  )

const shownTexts = async (page: Page): Promise<string[]> =>
  (await menuBoxes(page)).map(({ text }) => text)

/** A cloud sync makes several requests, which take longer than the usual 5 seconds on a busy computer. */
const expectShown = (page: Page, words: string): Promise<void> =>
  expect.poll(() => shownTexts(page), { timeout: 20000 }).toContain(words)

/** The first text with these words from the top of a slot down, or anywhere without one. */
async function find(page: Page, words: string, slot?: number): Promise<Box> {
  const boxes = await menuBoxes(page)
  const from = slot ? boxes.find(({ text }) => text === `Slot ${slot}`)!.top : 0
  const [found] = boxes
    .filter(({ text, bottom }) => text === words && bottom > from)
    .sort((a, b) => a.top - b.top)
  if (!found) throw new Error(`The menu does not show ${words}`)
  return found
}

const press = async (page: Page, words: string, slot?: number): Promise<void> =>
  clickMiddle(page, await find(page, words, slot))

test('deletes the save whose Delete is pressed and leaves the others alone', async ({ page }) => {
  const [ada, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  await press(page, 'Save')
  await press(page, 'Delete', 2)
  await expectShown(page, 'Delete the save in slot 2?')
  expect(await storedSaves(page), 'before Confirm').toEqual([ada, robin, juno])
  await press(page, 'Confirm')
  await expectShown(page, 'Empty Slot')
  expect(await storedSaves(page)).toEqual([ada, null, juno])
})

test('keeps a double click on Confirm from saving into an empty slot', async ({ page }) => {
  const [, , juno] = await openMenuWithSaves(page, ['Ada', null, 'Juno'])
  await press(page, 'Save')
  await press(page, 'Delete', 1)
  await expectShown(page, 'Delete the save in slot 1?')
  const confirm = await find(page, 'Confirm')
  await clickMiddle(page, confirm)
  await clickMiddle(page, confirm)
  expect(await storedSaves(page)).toEqual([null, null, juno])
})

test('keeps a press on an open question from the empty slots under it', async ({ page }) => {
  const [ada] = await openMenuWithSaves(page, ['Ada', null, null])
  await press(page, 'Save')
  const words = 'Overwrite the save in slot 1?'
  await press(page, 'Ada - Lv.1')
  await expectShown(page, words)

  const question = await find(page, words)
  const { top } = await find(page, 'Confirm')
  await clickMiddle(page, { ...question, top: question.bottom, bottom: top })
  await press(page, 'Empty Slot', 2)
  expect(await shownTexts(page)).toContain(words)
  expect(await storedSaves(page)).toEqual([ada, null, null])
})

/** Signs in to a stand-in cloud, which holds back its answers about one slot until released. */
async function signInToCloud(page: Page, heldSlot: number) {
  const cloud = new Map<number, unknown>()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await signIn(page, async (route: Route) => {
    const request = route.request()
    const method = request.method()
    const row = method === 'POST' && request.postDataJSON()
    const filter = new URL(request.url()).searchParams.get('slot_number')
    const slot = row ? row.slot_number : Number(filter?.replace('eq.', ''))
    if (slot === heldSlot) await released
    if (method === 'POST') cloud.set(slot, row)
    else if (method === 'DELETE') cloud.delete(slot)
    else {
      const json = cloud.get(slot)
      // The service's own answer when a slot has no save
      return route.fulfill(json ? { json } : { status: 406, json: { code: 'PGRST116' } })
    }
    return route.fulfill({ status: 204 })
  })
  return { cloud, release }
}

const slotsIn = (cloud: Map<number, unknown>): number[] => [...cloud.keys()].sort()

test('keeps the question open when a cloud sync ends, and deletes the cloud copy too', async ({
  page,
}) => {
  const { cloud, release } = await signInToCloud(page, 2)
  const [, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  // Juno's save is only in the cloud, so the page shows it once its sync has ended
  cloud.set(2, { slot_number: 2, save_data: JSON.parse(juno!) })
  await page.evaluate(() => window.__TEST_EXPORTS__!.SaveSystem.deleteSave(2))
  await press(page, 'Save')
  await press(page, 'Delete', 1)
  await expectShown(page, 'Delete the save in slot 1?')
  release()
  await expectShown(page, 'Juno - Lv.1')
  await press(page, 'Confirm')
  await expectShown(page, 'Empty Slot')
  expect(await storedSaves(page)).toEqual([null, robin, juno])
  await expect.poll(() => slotsIn(cloud), { timeout: 20000 }).toEqual([1, 2])
})

test('deletes a save whose cloud sync is under way, and leaves no cloud mark on the next page', async ({
  page,
}) => {
  const { cloud, release } = await signInToCloud(page, 0)
  const [, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  await press(page, 'Save')
  await press(page, 'Delete', 1)
  await expectShown(page, 'Delete the save in slot 1?')
  await press(page, 'Confirm')
  await expectShown(page, 'Empty Slot')
  await press(page, 'Inventory')
  const deleted = page.waitForResponse((response) => response.request().method() === 'DELETE')
  release()
  await deleted
  await expect.poll(() => slotsIn(cloud), { timeout: 20000 }).toEqual([1, 2])
  expect(await storedSaves(page)).toEqual([null, robin, juno])
  expect(await shownTexts(page)).not.toContain('☁️')
})
