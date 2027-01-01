import { test, expect, type Page, type Response } from '@playwright/test'
import {
  type Area,
  type Box,
  type CloudRow,
  clearMonsters,
  clickMiddle,
  clickText,
  edgesOf,
  menuBoxes,
  offMiddle,
  openMenuWith,
  outside,
  overlaps,
  pressAtTime,
  pressContinue,
  readFrame,
  rowOf,
  saveNamed,
  sceneBoxes,
  signInToCloud,
  storedSave,
  waitForScene,
  waitOutDoubleClick,
} from './game-helpers'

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
      const save = SaveSystem.createSaveGame(state, settings, 60)
      SaveSystem.saveGame(slot, save, SaveSystem.currentOwner())
    })
  }, players)
  return storedSaves(page)
}

const storedSaves = (page: Page): Promise<Slots> =>
  page.evaluate(() =>
    [0, 1, 2].map((slot) => {
      const { currentOwner, loadSaveGame } = window.__TEST_EXPORTS__!.SaveSystem
      const save = loadSaveGame(slot, currentOwner())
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

const slotsIn = (cloud: Map<number, CloudRow>): number[] => [...cloud.keys()].sort()

test('keeps the question open when a cloud sync ends, and deletes the cloud copy too', async ({
  page,
}) => {
  const { cloud, release } = await signInToCloud(page, [2])
  const [, robin, juno] = await openMenuWithSaves(page, ['Ada', 'Robin', 'Juno'])
  // Juno's save is only in the cloud, so the page shows it once its sync has ended
  cloud.set(2, rowOf(2, JSON.parse(juno!)))
  await page.evaluate(() => window.__TEST_EXPORTS__!.SaveSystem.deleteSave(2, 'player'))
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
  // Once the sync has ended, the delete looks at what the cloud has in the slot
  const look = page.waitForRequest(/slot_number=eq\.0/)
  release()
  await (await look).response()
  await eventually.poll(() => slotsIn(cloud)).toEqual([1, 2])
  expect(await storedSaves(page)).toEqual([null, robin, juno])
  expect((await shownTexts(page)).filter((text) => MARKS.includes(text))).toEqual([])
  expect(errors).toEqual([])
})

// Intent: when a signed-in player deletes a save and the cloud refuses, or the game closes before the
// delete is sent, the save does not come back. The game deletes it again at a later sync.

const isDelete = (response: Response): boolean => response.request().method() === 'DELETE'

test('keeps a save deleted that the cloud refuses to delete, and deletes it there later', async ({
  page,
}) => {
  const { cloud, refused } = await signInToCloud(page)
  const [, robin] = await openMenuWithSaves(page, ['Ada', 'Robin', null])
  await press(page, 'Save')
  await expectMarks(page, ['Synced', 'Synced', null])
  refused.add(0)
  const refusal = page.waitForResponse(isDelete)
  await press(page, 'Delete', 1)
  await expectShown(page, 'Confirm')
  await press(page, 'Confirm')
  await refusal

  const refusedAgain = page.waitForResponse(isDelete)
  await press(page, 'Inventory')
  await press(page, 'Save')
  await refusedAgain
  await expectMarks(page, [null, 'Synced', null])
  expect([await storedSaves(page), slotsIn(cloud)]).toEqual([
    [null, robin, null],
    [0, 1],
  ])

  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  refused.clear()
  await pressContinue(page)
  await eventually.poll(() => slotsIn(cloud)).toEqual([1])
  await expectMarks(page, [null, 'Synced', null], 'TitleScene')
  expect(await storedSaves(page)).toEqual([null, robin, null])
})

test('keeps a save deleted when the game closes before the cloud is asked', async ({ page }) => {
  const { cloud, release } = await signInToCloud(page, [0])
  const [ada, robin] = await openMenuWithSaves(page, ['Ada', 'Robin', null])
  cloud.set(0, rowOf(0, JSON.parse(ada!)))
  await press(page, 'Save')
  await press(page, 'Delete', 1)
  await expectShown(page, 'Confirm')
  await press(page, 'Confirm')
  await page.goto('/')
  expect(slotsIn(cloud)).toContain(0)

  release()
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  await eventually.poll(() => slotsIn(cloud)).toEqual([1])
  await expectMarks(page, [null, 'Synced', null], 'TitleScene')
  expect(await storedSaves(page)).toEqual([null, robin, null])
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

/** Opens the title screen with these saves of the signed-in player, from slot 1 on. */
async function openTitle(page: Page, saves: string[]): Promise<void> {
  await page.addInitScript(
    (saves) =>
      saves.forEach((save, slot) =>
        localStorage.setItem(`kids-rpg:save-slot-player-${slot}`, save),
      ),
    saves,
  )
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await expectShown(page, 'Continue', 'TitleScene')
}

/** Opens the title screen's Load page with these saves of the signed-in player, from slot 1 on. */
async function openLoadPage(page: Page, saves = [storedSave]): Promise<string[]> {
  await openTitle(page, saves)
  await pressContinue(page)
  return saves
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
  // Two minutes after the save here, by the clock of the computer it was made on
  const other = rowOf(0, saveNamed('Robin', '2026-12-27T17:46:17.804Z'))
  cloud.set(0, other)
  unreadable.add(0)
  const [here] = await openLoadPage(page)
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

// Intent: when a save differs from its cloud copy, the Save Conflict box opens over the middle of the
// Load page, inside the page's own area. There it covers the page's saves, which no press on it reaches.

/**
 * Opens the Load page with a save in each slot, where the first and the last have a later cloud copy. The
 * cloud holds back its answers about the slots a test adds to `heldSlots`, so a save pressed by mistake
 * keeps the mark Syncing...
 */
async function openConflictingSaves(page: Page) {
  const heldSlots: number[] = []
  const { cloud, release } = await signInToCloud(page, heldSlots)
  const saves = ['Ada', 'Robin', 'Juno'].map((name) => saveNamed(name))
  saves.forEach((save, slot) => {
    const timestamp = slot === 1 ? save.timestamp : '2026-12-27T19:44:17.804Z'
    cloud.set(slot, rowOf(slot, { ...save, timestamp }))
  })
  await openLoadPage(
    page,
    saves.map((save) => JSON.stringify(save)),
  )
  await expectMarks(page, ['Not synced', 'Synced', 'Not synced'], 'TitleScene')
  return { heldSlots, release }
}

/** The edges of a frame drawn in one color, as the screen shows it. */
async function frameIn(page: Page, color: number): Promise<Area> {
  const colorAt = await readFrame(page)
  const screen = { left: 0, right: 1280, top: 0, bottom: 720 }
  return edgesOf(colorAt, screen, ([r, g, b]) => (r << 16) + (g << 8) + b === color)
}

/** Where the open box has these words. It is drawn last, over a page that has a Cancel too. */
async function onBox(page: Page, words: string, scene = 'TitleScene'): Promise<Box> {
  return (await sceneBoxes(page, scene)).findLast(({ text }) => text === words)!
}

/** A time well after every real click so far, by the page's clock. */
const wellAfter = (page: Page): Promise<number> => page.evaluate(() => performance.now() + 1000)

/** Waits for the box, and answers a time well after the press that opened it. */
async function boxOpens(page: Page, scene: string): Promise<number> {
  await expectShown(page, 'Save Conflict', scene)
  return wellAfter(page)
}

/** Opens the box for the first save on the Load page. */
async function openBox(page: Page): Promise<number> {
  await clickText(page, 'Ada - Lv.1', 'TitleScene')
  return boxOpens(page, 'TitleScene')
}

test('opens the Save Conflict box in the middle of the Load page', async ({ page }) => {
  await openConflictingSaves(page)
  const loadPage = await frameIn(page, 0x4fc3f7)
  await openBox(page)
  const box = await frameIn(page, 0xffa726)
  expect(offMiddle(box, loadPage)).toEqual({ across: 0, down: 0 })
  expect(outside(box, loadPage), JSON.stringify({ box, loadPage })).toBe(false)
})

test('keeps presses on the Save Conflict box from the saves under it', async ({ page }) => {
  const { heldSlots } = await openConflictingSaves(page)
  const later = await openBox(page)
  heldSlots.push(0, 1, 2)
  await pressAtTime(page, await onBox(page, 'Cloud Save'), later)
  expect(await shownTexts(page, 'TitleScene'), 'beside the buttons').not.toContain('Syncing...')

  const cancel = await onBox(page, 'Cancel')
  await pressAtTime(page, cancel, later + 1000)
  expect(await shownTexts(page, 'TitleScene')).not.toContain('Save Conflict')
  await pressAtTime(page, cancel, later + 1100)
  expect(await shownTexts(page, 'TitleScene'), 'double click').not.toContain('Syncing...')
})

test('picks no save when a double click opens the Save Conflict box', async ({ page }) => {
  await openConflictingSaves(page)
  const later = await openBox(page)
  const useCloud = await onBox(page, 'Use Cloud')
  await pressAtTime(page, await onBox(page, 'Cancel'), later)

  // The third save lies where the button comes up
  await pressAtTime(page, useCloud, later + 1000)
  const words = 'Slot 3 has different saves locally and in the cloud.'
  await expectShown(page, words, 'TitleScene')
  await pressAtTime(page, useCloud, later + 1100)
  expect(await shownTexts(page, 'TitleScene')).toContain(words)
})

// Intent: pressing a save while the game still checks its cloud copy never loads it without the Save
// Conflict question.

/** Whether the title screen is loading a save, which it begins at once by fading out. */
const isLoading = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    const { isRunning, isComplete } = game.scene.getScene('TitleScene').cameras.main.fadeEffect
    return isRunning || isComplete
  })

/**
 * Presses the first save, and this one while the cloud still holds back its answer about the first. Waits
 * for the box, and answers the time of the second press.
 */
async function pressDuringCheck(page: Page, words: string): Promise<number> {
  const { heldSlots, release } = await openConflictingSaves(page)
  heldSlots.push(0, 2)
  await clickText(page, 'Ada - Lv.1', 'TitleScene')
  await expectMarks(page, ['Syncing...', 'Synced', 'Not synced'], 'TitleScene')
  const time = await wellAfter(page)
  await pressAtTime(page, await onBox(page, words), time)
  expect(await isLoading(page), 'before the answer').toBe(false)
  release()
  await expectShown(page, 'Save Conflict', 'TitleScene')
  return time
}

const questions = async (page: Page): Promise<string[]> =>
  (await shownTexts(page, 'TitleScene')).filter((text) => text.includes('has different saves'))

test('asks about a save pressed again while its cloud copy is checked', async ({ page }) => {
  const time = await pressDuringCheck(page, 'Ada - Lv.1')
  const question = 'Slot 1 has different saves locally and in the cloud.'
  expect(await questions(page)).toEqual([question])

  await pressAtTime(page, await onBox(page, 'Cancel'), time + 1000)
  expect(await questions(page), 'after Cancel').toEqual([])
  await pressAtTime(page, await onBox(page, 'Ada - Lv.1'), time + 2000)
  await eventually.poll(() => questions(page)).toEqual([question])
})

test('asks about the save pressed last when a cloud check still runs', async ({ page }) => {
  await pressDuringCheck(page, 'Juno - Lv.1')
  expect(await questions(page)).toEqual(['Slot 3 has different saves locally and in the cloud.'])
})

// Intent: when a signed-in player saves to a slot whose cloud save was made on another computer and never
// reached this one, the game asks which to keep before the cloud's is replaced.

/** Another computer's save of slot 1 reaches the cloud, then the player here saves over that slot. */
async function saveOverSlotOne(page: Page, cloud: Map<number, CloudRow>): Promise<CloudRow> {
  const other = rowOf(0, saveNamed('Robin', new Date().toISOString()))
  await press(page, 'Save')
  await expectMarks(page, ['Synced', null, null])
  cloud.set(0, other)
  await press(page, 'Ada - Lv.1')
  await expectShown(page, 'Overwrite the save in slot 1?')
  await press(page, 'Confirm')
  return other
}

test("asks before a save replaces another computer's, and keeps both on Cancel", async ({
  page,
}) => {
  const { cloud } = await signInToCloud(page)
  const [before] = await openMenuWithSaves(page, ['Ada', null, null])
  const other = await saveOverSlotOne(page, cloud)
  const later = await boxOpens(page, 'MenuScene')
  const [here] = await storedSaves(page)
  expect(here).not.toBe(before)
  expect(cloud.get(0), 'before an answer').toBe(other)

  // The empty third slot lies under the button
  const cancel = await onBox(page, 'Cancel', 'MenuScene')
  await pressAtTime(page, cancel, later)
  expect(await shownTexts(page)).not.toContain('Save Conflict')
  await pressAtTime(page, cancel, later + 100)
  expect(await storedSaves(page), 'after a double click').toEqual([here, null, null])
  await expectMarks(page, ['Not synced', null, null])
  expect(cloud.get(0)).toBe(other)
})

test('takes Escape as Cancel on the Save Conflict box', async ({ page }) => {
  const { cloud } = await signInToCloud(page)
  await openMenuWithSaves(page, ['Ada', null, null])
  const other = rowOf(0, saveNamed('Robin', new Date().toISOString()))
  await press(page, 'Save')
  await expectMarks(page, ['Synced', null, null])
  cloud.set(0, other)
  // A quick Confirm, as a child gives it. The box then counts presses from the one on the slot
  const time = await wellAfter(page)
  await pressAtTime(page, await find(page, 'Ada - Lv.1'), time)
  await expectShown(page, 'Overwrite the save in slot 1?')
  await pressAtTime(page, await find(page, 'Confirm'), time + 100)
  await expectShown(page, 'Save Conflict')
  const [here] = await storedSaves(page)

  await page.keyboard.press('Escape')
  await eventually.poll(() => shownTexts(page)).not.toContain('Save Conflict')
  await waitForScene(page, 'MenuScene')
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[here, null, null], other])
})

/** Loads Ada from the signed-in player's slot 1, plays, and opens the menu. */
async function playAda(page: Page): Promise<void> {
  await openLoadPage(page, [JSON.stringify(saveNamed('Ada'))])
  await expectMarks(page, ['Synced', null, null], 'TitleScene')
  await clickText(page, 'Ada - Lv.1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  await clearMonsters(page)
  await page.keyboard.press('Escape')
  await waitForScene(page, 'MenuScene')
}

test("goes on from the cloud's save when it is picked for the slot being played", async ({
  page,
}) => {
  const { cloud } = await signInToCloud(page)
  await playAda(page)

  const other = await saveOverSlotOne(page, cloud)
  const later = await boxOpens(page, 'MenuScene')
  await pressAtTime(page, await onBox(page, 'Use Cloud', 'MenuScene'), later)
  await waitForScene(page, 'WorldScene')
  expect(JSON.parse((await storedSaves(page))[0]!)).toEqual(other.save_data)

  await page.keyboard.press('F5')
  await eventually.poll(() => cloud.get(0)).not.toBe(other)
  expect(cloud.get(0)!.player_name, 'the next save on the map').toBe('Robin')
})

test('asks before a save replaces one that a sync has brought since the page was drawn', async ({
  page,
}) => {
  const { cloud } = await signInToCloud(page)
  await openMenuWithSaves(page, ['Ada', null, null])
  const other = rowOf(2, saveNamed('Robin'))
  cloud.set(2, other)
  const looks: (() => void)[] = []
  await page.route(/slot_number=eq\.2/, async (route) => {
    await new Promise<void>((resolve) => looks.push(resolve))
    return route.fallback()
  })
  await press(page, 'Save')
  await eventually.poll(() => looks.length).toBe(1)
  await press(page, 'Inventory')
  await press(page, 'Save')

  // The first page's sync brings the save. The second page's own begins after it, and waits.
  looks[0]()
  await eventually.poll(() => looks.length).toBe(2)
  await press(page, 'Empty Slot', 3)
  expect(JSON.parse((await storedSaves(page))[2]!)).toEqual(other.save_data)
  await expectShown(page, 'Overwrite the save in slot 3?')
  expect(cloud.get(2)).toBe(other)
})

// Intent: when a signed-in player deletes a slot whose cloud save was made on another computer and never
// reached this one, the game says so before the cloud's save is deleted too.

/** The question about a save that only the cloud has, or undefined while the page does not show it. */
const cloudQuestion = async (page: Page): Promise<string | undefined> =>
  (await shownTexts(page)).find((text) => text.startsWith('The cloud has another save'))

const expectCloudQuestion = (
  page: Page,
  slot: number,
  player: string,
  asks = 'Delete it too',
): Promise<void> =>
  eventually
    .poll(() => cloudQuestion(page))
    .toMatch(
      new RegExp(
        `^The cloud has another save in slot ${slot}:\\n${player} - Lv.1\\n.+\\n${asks}\\?$`,
      ),
    )

/** Another computer's save of a slot reaches the cloud while the Save page is open, with its own synced. */
async function landInCloud(page: Page, cloud: Map<number, CloudRow>, slot: number, name: string) {
  await eventually.poll(async () => (await marks(page))[slot]).toBe('Synced')
  const other = rowOf(slot, saveNamed(name, new Date().toISOString()))
  cloud.set(slot, other)
  return other
}

/** Presses Delete on a slot, and answers where its question has Confirm. */
async function askToDelete(page: Page, slot: number): Promise<Box> {
  await press(page, 'Delete', slot)
  await expectShown(page, `Delete the save in slot ${slot}?`)
  return find(page, 'Confirm')
}

test("asks before Delete removes another computer's save from the cloud", async ({ page }) => {
  const { cloud } = await signInToCloud(page)
  await openMenuWithSaves(page, ['Ada', null, null])
  await press(page, 'Save')
  const other = await landInCloud(page, cloud, 0, 'Robin')
  const confirm = await askToDelete(page, 1)
  const time = await wellAfter(page)
  await pressAtTime(page, confirm, time)
  await expectCloudQuestion(page, 1, 'Robin')
  const [deleteIt, keepIt] = [await find(page, 'Delete it'), await find(page, 'Keep it')]

  await pressAtTime(page, keepIt, time + 200)
  await pressAtTime(page, deleteIt, time + 400)
  expect(await cloudQuestion(page), 'after a double click').toBeDefined()
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[null, null, null], other])

  await pressAtTime(page, deleteIt, time + 2000)
  await eventually.poll(() => slotsIn(cloud)).toEqual([])
  expect(await cloudQuestion(page)).toBeUndefined()
  expect(await storedSaves(page)).toEqual([null, null, null])
})

test("goes on from the cloud's save when it is kept for the slot being played", async ({
  page,
}) => {
  const { cloud } = await signInToCloud(page)
  await openMenuWithSaves(page, ['Ada', null, null])
  await press(page, 'Save')
  const other = await landInCloud(page, cloud, 0, 'Robin')
  const confirm = await askToDelete(page, 1)
  const time = await wellAfter(page)
  await pressAtTime(page, confirm, time)
  await expectCloudQuestion(page, 1, 'Robin')
  await pressAtTime(page, await find(page, 'Keep it'), time + 1000)
  await waitForScene(page, 'WorldScene')
  expect(JSON.parse((await storedSaves(page))[0]!)).toEqual(other.save_data)

  // The deleted game would otherwise go on, and its next save would replace the one just kept
  await page.keyboard.press('F5')
  await eventually.poll(() => cloud.get(0)).not.toBe(other)
  expect(cloud.get(0)!.player_name, 'the next save on the map').toBe('Robin')
})

test('takes Escape on "Delete it too?" as no answer, and the game goes on', async ({ page }) => {
  const { cloud } = await signInToCloud(page)
  await playAda(page)
  await press(page, 'Save')
  const other = await landInCloud(page, cloud, 0, 'Robin')
  const confirm = await askToDelete(page, 1)
  await pressAtTime(page, confirm, await wellAfter(page))
  await expectCloudQuestion(page, 1, 'Robin')

  await page.keyboard.press('Escape')
  await eventually.poll(() => cloudQuestion(page)).toBeUndefined()
  // Had Keep it been picked, the slot would hold Robin's save and no question would come back
  await press(page, 'Inventory')
  await press(page, 'Save')
  await expectCloudQuestion(page, 1, 'Robin', 'Play it instead of this game')
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[null, null, null], other])
  const playing = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    return __TEST_EXPORTS__.GameStateManager.getGameState(game).player.name
  })
  expect(playing).toBe('Ada')
})

test("keeps an open question when the cloud answers about another slot's delete", async ({
  page,
}) => {
  const heldSlots: number[] = []
  const { cloud, release } = await signInToCloud(page, heldSlots)
  const [, , juno] = await openMenuWithSaves(page, ['Ada', 'Hero', 'Juno'])
  await press(page, 'Save')
  const other = await landInCloud(page, cloud, 0, 'Robin')
  await expectMarks(page, ['Synced', 'Synced', 'Synced'])
  heldSlots.push(0)
  await clickMiddle(page, await askToDelete(page, 1))
  const confirm = await askToDelete(page, 2)
  const answer = page.waitForResponse(/slot_number=eq\.0/)
  release()
  await answer
  const time = await wellAfter(page)
  expect(await shownTexts(page)).toContain('Delete the save in slot 2?')
  expect(await cloudQuestion(page)).toBeUndefined()

  await pressAtTime(page, confirm, time)
  await expectCloudQuestion(page, 1, 'Robin')
  await eventually.poll(() => slotsIn(cloud)).toEqual([0, 2])
  expect([await storedSaves(page), cloud.get(0)]).toEqual([[null, null, juno], other])
})

// Intent: when another computer's save gets to the slot being played, as after that slot was deleted, the
// next automatic save never replaces it without the player choosing.

/** Plays Ada from slot 1 and deletes that slot. Robin's save lands there, and the page is opened again. */
async function arriveInPlayedSlot(
  page: Page,
): Promise<{ cloud: Map<number, CloudRow>; other: CloudRow }> {
  const { cloud } = await signInToCloud(page)
  await playAda(page)
  await press(page, 'Save')
  await expectMarks(page, ['Synced', null, null])
  await clickMiddle(page, await askToDelete(page, 1))
  await eventually.poll(() => slotsIn(cloud)).toEqual([])
  const other = rowOf(0, saveNamed('Robin', new Date().toISOString()))
  cloud.set(0, other)
  await press(page, 'Inventory')
  await press(page, 'Save')
  await expectCloudQuestion(page, 1, 'Robin', 'Play it instead of this game')
  await waitOutDoubleClick(page)
  return { cloud, other }
}

test("keeps another computer's save in the cloud when the game goes on in its slot", async ({
  page,
}) => {
  const { cloud, other } = await arriveInPlayedSlot(page)
  await press(page, 'Not now')
  await press(page, 'Close')
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('F5')
  await eventually.poll(async () => (await storedSaves(page))[0]).toContain('"name":"Ada"')

  // The page's own look at the cloud waits until that save is done with it
  await page.keyboard.press('Escape')
  await waitForScene(page, 'MenuScene')
  await press(page, 'Save')
  await expectShown(page, 'Save Game')
  await eventually.poll(() => marks(page)).not.toContain('Syncing...')
  expect(cloud.get(0)).toBe(other)
  expect(await marks(page)).toEqual(['Not synced', null, null])
})

test("takes Escape as Not now on the cloud's question", async ({ page }) => {
  const { cloud, other } = await arriveInPlayedSlot(page)
  const saves = await storedSaves(page)
  await page.keyboard.press('Escape')
  await eventually.poll(() => cloudQuestion(page)).toBeUndefined()
  await waitForScene(page, 'MenuScene')
  expect([await storedSaves(page), cloud.get(0)]).toEqual([saves, other])
})

test("goes on from another computer's save when the player plays it instead", async ({ page }) => {
  const { cloud, other } = await arriveInPlayedSlot(page)
  await press(page, 'Play it')
  await waitForScene(page, 'WorldScene')
  expect(JSON.parse((await storedSaves(page))[0]!)).toEqual(other.save_data)

  await page.keyboard.press('F5')
  await eventually.poll(() => cloud.get(0)).not.toBe(other)
  expect(cloud.get(0)!.player_name, 'the next save on the map').toBe('Robin')
})

// Intent: on the title screen, a double click on Continue only opens the Load page, and never picks the
// save that comes up under the pointer.

/** Opens the title screen with a save in each slot, and answers where Continue is. */
async function openTitleWithSaves(page: Page): Promise<Box> {
  await openTitle(page, [storedSave, storedSave, storedSave])
  return (await sceneBoxes(page, 'TitleScene')).find(({ text }) => text === 'Continue')!
}

test('opens one Load page when Continue is pressed again before it is up', async ({ page }) => {
  await signInToCloud(page)
  const place = await openTitleWithSaves(page)
  await pressAtTime(page, place, 1000, 1060)
  await expectShown(page, 'Load Game', 'TitleScene')
  const shown = await shownTexts(page, 'TitleScene')
  expect(shown.filter((text) => text === 'Load Game')).toHaveLength(1)
})

test('picks no save when a double click on Continue lands on the Load page', async ({ page }) => {
  const heldSlots: number[] = []
  await signInToCloud(page, heldSlots)
  const place = await openTitleWithSaves(page)
  await pressAtTime(page, place, 1000)
  await expectMarks(page, ['Synced', 'Synced', 'Synced'], 'TitleScene')

  // The cloud holds back its answers from here on, so a save once pressed keeps the mark Syncing...
  heldSlots.push(0, 1, 2)
  await pressAtTime(page, place, 1400)
  expect(await marks(page, 'TitleScene')).toEqual(['Synced', 'Synced', 'Synced'])

  // Continue lay over the second save, which a press of its own does pick
  await pressAtTime(page, place, 2400)
  expect(await marks(page, 'TitleScene')).toEqual(['Synced', 'Syncing...', 'Synced'])
})
