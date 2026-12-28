import { test, expect, type Page, type Route } from '@playwright/test'
import { type Box, clickCanvas, clickText, menuBoxes, openMenuWith, signIn } from './game-helpers'

// Intent: pressing Delete on a save in the menu's Save page asks whether to delete it, and Confirm
// removes that save and leaves the others alone.

const DELETE = 'Delete this save?'
const OVERWRITE = 'Overwrite existing save?'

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

const expectShown = (page: Page, words: string): Promise<void> =>
  expect.poll(() => shownTexts(page)).toContain(words)

const middle = ({ left, right, top, bottom }: Box): [number, number] => [
  (left + right) / 2,
  (top + bottom) / 2,
]

/** The first text with these words under a slot's heading, or level with it. */
async function inSlot(page: Page, slot: number, words: string): Promise<Box> {
  const boxes = await menuBoxes(page)
  const heading = boxes.find(({ text }) => text === `Slot ${slot}`)!
  const [found] = boxes
    .filter(({ text, bottom }) => text === words && bottom > heading.top)
    .sort((a, b) => a.top - b.top)
  if (!found) throw new Error(`Slot ${slot} does not show ${words}`)
  return found
}

async function pressDelete(page: Page, slot: number): Promise<void> {
  await clickCanvas(page, ...middle(await inSlot(page, slot, 'Delete')))
  await expectShown(page, DELETE)
}

test('deletes the save whose Delete is pressed and leaves the others alone', async ({ page }) => {
  const [ada, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  await clickText(page, 'Save')
  await pressDelete(page, 2)
  expect(await storedSaves(page), 'before Confirm').toEqual([ada, robin, juno])
  await clickText(page, 'Confirm')
  await expectShown(page, 'Empty Slot')
  expect(await storedSaves(page)).toEqual([ada, null, juno])
})

test('keeps a double click on Confirm from saving into an empty slot', async ({ page }) => {
  const [, , juno] = await openMenuWithSaves(page, ['Ada', null, 'Juno'])
  await clickText(page, 'Save')
  await pressDelete(page, 1)
  const confirm = (await menuBoxes(page)).find(({ text }) => text === 'Confirm')!
  await page.mouse.dblclick(...middle(confirm))
  await expect.poll(() => shownTexts(page)).not.toContain('Ada - Lv.1')
  expect(await storedSaves(page)).toEqual([null, null, juno])
})

test('keeps a press on an open question from the empty slots under it', async ({ page }) => {
  const [ada] = await openMenuWithSaves(page, ['Ada', null, null])
  await clickText(page, 'Save')
  await clickCanvas(page, ...middle(await inSlot(page, 1, 'Ada - Lv.1')))
  await expectShown(page, OVERWRITE)

  const boxes = await menuBoxes(page)
  const question = boxes.find(({ text }) => text === OVERWRITE)!
  const confirm = boxes.find(({ text }) => text === 'Confirm')!
  const cancel = boxes.find(({ text, top }) => text === 'Cancel' && top === confirm.top)!
  await clickCanvas(page, middle(question)[0], (question.bottom + confirm.top) / 2)
  await clickCanvas(page, ...middle(await inSlot(page, 2, 'Empty Slot')))
  expect(await shownTexts(page)).toContain(OVERWRITE)
  await clickCanvas(page, ...middle(cancel))
  await expect.poll(() => shownTexts(page)).not.toContain(OVERWRITE)
  expect(await storedSaves(page)).toEqual([ada, null, null])
})

test('keeps the question open when a cloud sync ends, and deletes the cloud copy too', async ({
  page,
}) => {
  const cloud = new Map<number, unknown>()
  let endSync = () => {}
  const questionOpen = new Promise<void>((resolve) => (endSync = resolve))
  await signIn(page, async (route: Route) => {
    const request = route.request()
    const slot = Number(new URL(request.url()).searchParams.get('slot_number')?.replace('eq.', ''))
    if (request.method() === 'POST') {
      const row = request.postDataJSON()
      cloud.set(row.slot_number, row)
    } else if (request.method() === 'DELETE') cloud.delete(slot)
    else {
      if (slot === 2) await questionOpen
      const row = cloud.get(slot)
      // The service's own answer when a slot has no save
      return route.fulfill(row ? { json: row } : { status: 406, json: { code: 'PGRST116' } })
    }
    return route.fulfill({ status: 204 })
  })
  const [, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  // Juno's save is only in the cloud, so the page shows it once its sync has ended
  cloud.set(2, { slot_number: 2, save_data: JSON.parse(juno!) })
  await page.evaluate(() => window.__TEST_EXPORTS__!.SaveSystem.deleteSave(2))
  await clickText(page, 'Save')
  await pressDelete(page, 1)
  endSync()
  await expectShown(page, 'Juno - Lv.1')
  await clickText(page, 'Confirm')
  await expectShown(page, 'Empty Slot')
  expect(await storedSaves(page)).toEqual([null, robin, juno])
  expect([...cloud.keys()].sort()).toEqual([1, 2])
})
