import { readFileSync } from 'node:fs'
import { test, expect, type Page, type Route } from '@playwright/test'
import {
  type Box,
  clickMiddle,
  clickText,
  menuBoxes,
  openMenuWith,
  outside,
  overlaps,
  sceneBoxes,
  signIn,
  waitForScene,
} from './game-helpers'

// Starting the game can take over a minute on a busy computer without a graphics card.
test.slow()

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

const shownTexts = async (page: Page, scene = 'MenuScene'): Promise<string[]> =>
  (await sceneBoxes(page, scene)).map(({ text }) => text)

// A cloud sync waits for the frames the game is drawing, so on a busy computer it has no known longest
// time. These waits end only with the test's own limit.
const eventually = expect.configure({ timeout: 0 })

const expectShown = (page: Page, words: string, scene?: string): Promise<void> =>
  eventually.poll(() => shownTexts(page, scene)).toContain(words)

const MARKS = ['Synced', 'Syncing...', 'Sync failed', 'Not synced']

/** The cloud mark inside each slot's row and clear of the row's other texts, or null without one. */
async function marks(page: Page, scene?: string): Promise<(string | null)[]> {
  const boxes = await sceneBoxes(page, scene ?? 'MenuScene')
  return [1, 2, 3].map((slot) => {
    const label = boxes.find(({ text }) => text === `Slot ${slot}`)
    const row = boxes.find((box) => box.text === 'click area' && label && !outside(label, box))
    const texts = boxes.filter((box) => box.text !== 'click area' && row && !outside(box, row))
    const own = texts.filter(
      (mark) =>
        MARKS.includes(mark.text) &&
        !texts.some((other) => other !== mark && overlaps(mark, other)),
    )
    return own.map(({ text }) => text).join() || null
  })
}

const expectMarks = (page: Page, expected: (string | null)[], scene?: string): Promise<void> =>
  eventually.poll(() => marks(page, scene)).toEqual(expected)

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

/**
 * Signs in to a stand-in cloud, which holds back its answers about some slots until released. It
 * refuses every upload to the slots in `refused`, and every read of those in `unreadable`.
 */
async function signInToCloud(page: Page, heldSlots: number[] = []) {
  const cloud = new Map<number, unknown>()
  const refused = new Set<number>()
  const unreadable = new Set<number>()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await signIn(page, async (route: Route) => {
    const request = route.request()
    const method = request.method()
    const row = method === 'POST' && request.postDataJSON()
    const filter = new URL(request.url()).searchParams.get('slot_number')
    const slot = row ? row.slot_number : Number(filter?.replace('eq.', ''))
    if (heldSlots.includes(slot)) await released
    if ((method === 'POST' && refused.has(slot)) || (method === 'GET' && unreadable.has(slot))) {
      return route.fulfill({ status: 503, json: { message: 'Service unavailable' } })
    }
    if (method === 'POST') cloud.set(slot, row)
    else if (method === 'DELETE') cloud.delete(slot)
    else {
      const json = cloud.get(slot)
      // The service's own answer when a slot has no save
      return route.fulfill(json ? { json } : { status: 406, json: { code: 'PGRST116' } })
    }
    return route.fulfill({ status: 204 })
  })
  return { cloud, refused, unreadable, release }
}

const slotsIn = (cloud: Map<number, unknown>): number[] => [...cloud.keys()].sort()

test('keeps the question open when a cloud sync ends, and deletes the cloud copy too', async ({
  page,
}) => {
  const { cloud, release } = await signInToCloud(page, [2])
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
  await eventually.poll(() => slotsIn(cloud)).toEqual([1, 2])
})

test('deletes a save whose cloud sync is under way, and leaves no cloud mark on the next page', async ({
  page,
}) => {
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  const { cloud, release } = await signInToCloud(page, [0, 1])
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
  await eventually.poll(() => slotsIn(cloud)).toEqual([1, 2])
  expect(await storedSaves(page)).toEqual([null, robin, juno])
  expect((await shownTexts(page)).filter((text) => MARKS.includes(text))).toEqual([])
  expect(errors).toEqual([])
})

// Intent: after a player saves in the menu's Save page, the words Game saved! show for a moment. For a
// signed-in player, each save on the Save and Load pages shows its own cloud mark, such as synced or
// failed, inside its row.

test('shows Game saved! for a moment after a save', async ({ page }) => {
  await openMenuWithSaves(page, ['Ada', null, null])
  await press(page, 'Save')
  await press(page, 'Empty Slot', 2)
  await expectShown(page, 'Game saved!')
  await eventually.poll(() => shownTexts(page)).not.toContain('Game saved!')
})

test('marks each save in its row by how its own cloud copy fares', async ({ page }) => {
  const { refused, release } = await signInToCloud(page, [1])
  await openMenuWithSaves(page, ['Ada', 'Robin', null])
  await press(page, 'Save')
  await expectMarks(page, ['Synced', 'Syncing...', null])
  release()
  await expectMarks(page, ['Synced', 'Synced', null])

  // The cloud still has the older save, which the failed one must not take its mark from
  refused.add(1)
  await press(page, 'Robin - Lv.1')
  await expectShown(page, 'Confirm')
  await press(page, 'Confirm')
  await expectShown(page, 'Game saved!')
  await expectMarks(page, ['Synced', 'Sync failed', null])
})

/** Opens the title screen's Load page with one save, the signed-in player's in slot 1. */
async function openLoadPage(page: Page): Promise<string> {
  const stored = JSON.parse(readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'))
  const save: string = stored['kids-rpg:save-slot-0']
  await page.addInitScript(
    (save) => localStorage.setItem('kids-rpg:save-slot-player-0', save),
    save,
  )
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  return save
}

async function pressContinue(page: Page): Promise<void> {
  await expectShown(page, 'Continue', 'TitleScene')
  await clickText(page, 'Continue', 'TitleScene')
}

test('marks the saves on the Load page', async ({ page }) => {
  const { refused } = await signInToCloud(page)
  refused.add(0)
  await openLoadPage(page)
  await expectMarks(page, ['Sync failed', null, null], 'TitleScene')

  refused.clear()
  await clickText(page, 'Cancel', 'TitleScene')
  await pressContinue(page)
  await expectMarks(page, ['Synced', null, null], 'TitleScene')
})

// Intent: when a sync cannot read the cloud's copy of a slot, both saves stay as they are and the slot's
// mark reads Sync failed. When it cannot tell which save was made last, it asks and does not guess.
test('keeps both saves when the cloud cannot be read, and asks once it can', async ({ page }) => {
  const { cloud, unreadable } = await signInToCloud(page)
  const other = {
    slot_number: 0,
    player_name: 'Robin',
    play_time: 60,
    // Two minutes after the save here, by the clock of the computer it was made on
    save_data: { timestamp: '2026-12-27T17:46:17.804Z' },
  }
  cloud.set(0, other)
  unreadable.add(0)
  const here = await openLoadPage(page)
  await expectMarks(page, ['Sync failed', null, null], 'TitleScene')
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[here, null, null], other])

  unreadable.clear()
  await clickText(page, 'Cancel', 'TitleScene')
  await pressContinue(page)
  await expectMarks(page, ['Not synced', null, null], 'TitleScene')
  await clickText(page, 'Hero - Lv.1', 'TitleScene')
  await expectShown(page, 'Save Conflict', 'TitleScene')
  expect(await shownTexts(page, 'TitleScene')).not.toContain('NEWER')
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[here, null, null], other])
})
