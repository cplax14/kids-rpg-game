import { test, expect, type Page } from '@playwright/test'
import {
  type Area,
  type Box,
  clickCanvas,
  openMenuWith,
  outside,
  overlaps,
  sceneBoxes,
  waitForScene,
} from './game-helpers'

// Intent: a player can see and press Save and Reset Defaults on the Settings page, both in the menu
// and from the title screen, and finds what they saved when the page opens again.

type Place = 'MenuScene' | 'TitleScene'

const VIEW: Record<Place, Area> = {
  // Inside the menu's frame
  MenuScene: { left: 40, right: 1240, top: 30, bottom: 690 },
  TitleScene: { left: 0, right: 1280, top: 0, bottom: 720 },
}
/** The page itself on the title screen */
const SETTINGS_PAGE: Area = { left: 340, right: 900, top: 160, bottom: 598 }
const DEFAULTS = { musicVolume: 0.7, sfxVolume: 0.8, textSpeed: 'normal', screenShake: true }
const CHANGED = { ...DEFAULTS, musicVolume: 0.25, textSpeed: 'fast', screenShake: false }

/** The lowest text with these words, since the menu also has a tab called Save. */
const lowest = (boxes: Box[], words: string): Box => {
  const [found] = boxes.filter(({ text }) => text === words).sort((a, b) => b.top - a.top)
  if (!found) throw new Error(`The page does not show ${words}`)
  return found
}

const clickMiddle = (page: Page, { left, right, top, bottom }: Area): Promise<void> =>
  clickCanvas(page, (left + right) / 2, (top + bottom) / 2)

const expectShown = (page: Page, place: Place, words: string): Promise<void> =>
  expect.poll(async () => (await sceneBoxes(page, place)).map(({ text }) => text)).toContain(words)

/** Presses a button once all of it is in view with nothing else on it. */
async function press(page: Page, place: Place, words: string): Promise<void> {
  const boxes = await sceneBoxes(page, place)
  const label = lowest(boxes, words)
  const button = boxes.find((box) => box.text === 'click area' && !outside(label, box))!
  expect(outside(button, VIEW[place]), `${words} at ${JSON.stringify(button)} is cut off`).toBe(
    false,
  )
  expect(
    boxes.filter((other) => other !== button && other !== label && overlaps(button, other)),
    `${words} has nothing else on it`,
  ).toEqual([])
  await clickMiddle(page, button)
}

async function openSettings(page: Page, place: Place): Promise<void> {
  if (place === 'MenuScene') await openMenuWith(page, 'toughchunkice', 5)
  else {
    await page.goto('/')
    await waitForScene(page, place)
  }
  await pressSettings(page, place)
}

async function pressSettings(page: Page, place: Place): Promise<void> {
  await expectShown(page, place, 'Settings')
  await clickMiddle(page, lowest(await sceneBoxes(page, place), 'Settings'))
  await expectShown(page, place, 'Reset Defaults')
}

const savedSettings = (page: Page): Promise<unknown> =>
  page.evaluate(() => window.__TEST_EXPORTS__!.Storage.loadFromStorage('settings'))

async function changeAndSave(page: Page, place: Place): Promise<void> {
  const boxes = await sceneBoxes(page, place)
  const volume = lowest(boxes, 'Music Volume')
  await clickCanvas(page, volume.left + 55, volume.top + 24) // A quarter along its slider
  await clickMiddle(page, lowest(boxes, 'Fast'))
  const shake = lowest(boxes, 'On')
  await clickCanvas(page, shake.left - 40, (shake.top + shake.bottom) / 2) // Its switch
  await press(page, place, 'Save')
  await expectShown(page, place, 'Settings saved!')
  expect(await savedSettings(page)).toEqual(CHANGED)
}

async function resetAndSave(page: Page, place: Place): Promise<void> {
  await press(page, place, 'Reset Defaults')
  await expectShown(page, place, '70%')
  await press(page, place, 'Save')
  await expect.poll(() => savedSettings(page)).toEqual(DEFAULTS)
}

test('saves and resets settings in the menu', async ({ page }) => {
  await openSettings(page, 'MenuScene')
  await changeAndSave(page, 'MenuScene')
  await resetAndSave(page, 'MenuScene')
})

test('saves, shows again and resets settings from the title screen', async ({ page }) => {
  await openSettings(page, 'TitleScene')
  await changeAndSave(page, 'TitleScene')
  await clickMiddle(page, lowest(await sceneBoxes(page, 'TitleScene'), 'Close'))
  await pressSettings(page, 'TitleScene')
  await expectShown(page, 'TitleScene', '25%')
  await resetAndSave(page, 'TitleScene')
})

test('saves and resets settings below the account of a signed-in player', async ({ page }) => {
  // Cloud saves are set up when the server starts, and this one starts without them.
  await page.route('**/src/config.ts*', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(
      'import.meta.env = {',
      'import.meta.env = {"VITE_SUPABASE_URL": "http://cloud.test", "VITE_SUPABASE_ANON_KEY": "key", ',
    )
    await route.fulfill({ response, body })
  })
  await page.route('http://cloud.test/**', (route) => route.fulfill({ json: [] }))
  await page.addInitScript(() =>
    localStorage.setItem(
      'kids-rpg-auth',
      JSON.stringify({
        access_token: 'access',
        refresh_token: 'refresh',
        token_type: 'bearer',
        expires_at: Date.now() / 1000 + 3600,
        user: { id: 'player', email: 'player@example.com', app_metadata: {}, user_metadata: {} },
      }),
    ),
  )
  await openSettings(page, 'MenuScene')
  await expectShown(page, 'MenuScene', 'Sign Out')
  await changeAndSave(page, 'MenuScene')
  await resetAndSave(page, 'MenuScene')
})

/** Saves a new game for each player, from the first slot on. */
const saveGames = (page: Page, players: string[]): Promise<void> =>
  page.evaluate((players) => {
    const { GameStateManager, SaveSystem } = window.__TEST_EXPORTS__!
    const settings = {
      musicVolume: 1,
      sfxVolume: 1,
      textSpeed: 'normal',
      screenShake: true,
    } as const
    players.forEach((name, slot) => {
      const state = GameStateManager.createInitialGameState(name)
      SaveSystem.saveGame(slot, SaveSystem.createSaveGame(state, settings, 60))
    })
  }, players)

// Intent: a press on an open list of saves never reaches a button hidden under it. Import Save lies
// there, and it opens the browser's file picker.
test('keeps a press on a list of saves from the button under it', async ({ page }) => {
  await openSettings(page, 'TitleScene')
  await saveGames(page, ['Hero'])
  const save = await page.evaluate(() => {
    document.getElementById('save-import-input')!.addEventListener('click', (press) => {
      press.preventDefault()
      document.title = 'File picker opened'
    })
    return window.__TEST_EXPORTS__!.SaveSystem.exportSaveToJson(0)!
  })
  const shown = () => sceneBoxes(page, 'TitleScene')
  const cancelList = async () => {
    await clickMiddle(page, lowest(await shown(), 'Cancel'))
    await expect.poll(async () => (await shown()).map(({ text }) => text)).not.toContain('Cancel')
  }

  await clickMiddle(page, lowest(await shown(), '📥 Export Save'))
  await expectShown(page, 'TitleScene', 'Cancel')
  const cancel = lowest(await shown(), 'Cancel')
  await clickCanvas(page, cancel.left - 20, (cancel.top + cancel.bottom) / 2)
  await cancelList()
  await expect(page, 'beside Cancel in the Export list').not.toHaveTitle('File picker opened')

  await page.setInputFiles('#save-import-input', {
    name: 'save.json',
    mimeType: 'application/json',
    buffer: Buffer.from(save),
  })
  await expectShown(page, 'TitleScene', 'Slot 3: Empty')
  const rows = await shown()
  const gap = (lowest(rows, 'Slot 2: Empty').bottom + lowest(rows, 'Slot 3: Empty').top) / 2
  await clickCanvas(page, cancel.left, gap)
  await cancelList()
  await expect(page, 'between two rows of the Import list').not.toHaveTitle('File picker opened')
})

// Intent: with three saves, the Export Save list shows Cancel below the third save, with neither
// covering the other.
test('shows Cancel below the third save of the Export list', async ({ page }) => {
  await openSettings(page, 'TitleScene')
  await saveGames(page, ['Ada', 'Robin', 'Hero'])
  await clickMiddle(page, lowest(await sceneBoxes(page, 'TitleScene'), '📥 Export Save'))
  await expectShown(page, 'TitleScene', 'Cancel')

  const boxes = await sceneBoxes(page, 'TitleScene')
  const cancel = lowest(boxes, 'Cancel')
  const third = lowest(boxes, 'Slot 3: Hero (Lv.1)')
  // The list and the save's own button both lie around its words. The button is the smaller.
  const [button, list] = boxes
    .filter((box) => box.text === 'click area' && !outside(third, box))
    .sort((a, b) => a.bottom - a.top - (b.bottom - b.top))
  expect(cancel.top, 'Cancel starts below the third save').toBeGreaterThanOrEqual(button.bottom)
  expect(outside(cancel, list), 'Cancel is inside the list').toBe(false)
})

// Intent: on the title screen's Settings page Close is drawn over the dark backdrop and clear of the
// page's edge, so it looks like a button that can be pressed.
test('shows Close in full color inside the page on the title screen', async ({ page }) => {
  await openSettings(page, 'TitleScene')
  const boxes = await sceneBoxes(page, 'TitleScene')
  const label = lowest(boxes, 'Close')
  const button = boxes.find((box) => box.text === 'click area' && !outside(label, box))!
  expect(outside(button, SETTINGS_PAGE), `Close at ${JSON.stringify(button)}`).toBe(false)

  const red = await page.evaluate(
    ({ x, y }) =>
      new Promise<number>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { renderer } = (window as any).game
        renderer.snapshotPixel(x, y, (color: Phaser.Display.Color) => resolve(color.red))
      }),
    { x: button.left + 8, y: (button.top + button.bottom) / 2 },
  )
  expect(
    red,
    'red of 239 the button is painted with, of which the backdrop takes 70%',
  ).toBeGreaterThan(200)

  await press(page, 'TitleScene', 'Close')
  await expectShown(page, 'TitleScene', 'New Game')
})

// Intent: a player can press a volume slider's handle and drag it to change Music Volume or Sound
// Effects, with a mouse or a finger.

interface Pointer {
  press(x: number, y: number): Promise<unknown>
  move(x: number, y: number): Promise<unknown>
  release(): Promise<unknown>
}

/** Drags each handle past the low end, then back by the half of it that sticks out there. */
async function dragVolumes(page: Page, place: Place, pointer: Pointer): Promise<void> {
  const boxes = await sceneBoxes(page, place)
  // A control can be pressed only from the game's next step after it appears.
  await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    return new Promise<void>((resolve) => game.events.once('poststep', () => resolve()))
  })
  // Places along the bar, which is 220 long
  for (const { name, handle, to, shows } of [
    { name: 'Music Volume', handle: 154, to: 55, shows: '25%' },
    { name: 'Sound Effects', handle: 176, to: 99, shows: '45%' },
  ]) {
    const { left, top } = lowest(boxes, name)
    const bar = top + 24
    await pointer.press(left + handle, bar)
    await pointer.move(left - 30, bar)
    await expectShown(page, place, '0%')
    await pointer.release()

    await pointer.press(left - 6, bar)
    await pointer.move(left + to, bar)
    await expectShown(page, place, shows)
    await pointer.release()
  }
  await press(page, place, 'Save')
  await expect
    .poll(() => savedSettings(page))
    .toEqual({ ...DEFAULTS, musicVolume: 0.25, sfxVolume: 0.45 })
}

test('drags the volume sliders with the mouse', async ({ page }) => {
  await openSettings(page, 'TitleScene')
  await dragVolumes(page, 'TitleScene', {
    press: async (x, y) => {
      await page.mouse.move(x, y)
      await page.mouse.down()
    },
    move: (x, y) => page.mouse.move(x, y),
    // Moving on shows that the slider was let go.
    release: async () => {
      await page.mouse.up()
      await page.mouse.move(640, 285)
    },
  })
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })

  test('drags the volume sliders with a finger', async ({ page }) => {
    await openSettings(page, 'MenuScene')
    const browser = await page.context().newCDPSession(page)
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      touchPoints: { x: number; y: number }[],
    ) => browser.send('Input.dispatchTouchEvent', { type, touchPoints })
    await dragVolumes(page, 'MenuScene', {
      press: (x, y) => touch('touchStart', [{ x, y }]),
      move: (x, y) => touch('touchMove', [{ x, y }]),
      release: () => touch('touchEnd', []),
    })
  })
})
