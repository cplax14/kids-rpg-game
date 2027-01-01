import { test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import {
  clearMonsters,
  enterArea,
  enterWorld,
  markTutorialComplete,
  pictureBoxes,
  startNewGame,
  waitForScene,
  type Area,
} from './game-helpers'

/**
 * Intent: a press anywhere on a quest window of the map folds it to a tab and a press on the tab
 * opens it; X does both windows; the fold is kept until a new game; a folded list's tab still says
 * when a quest is ready; and what closes a level up or a tip folds nothing.
 * Source: the accepted plan for folding the map's quest windows.
 *
 * Intent: the villager or sign the hero stands beside, and its hint, can be seen while a quest window
 * lies open over them, and this never changes the fold.
 * Source: a bug where Your Quest hid the Evolution Sage and the signs near the east side of four areas.
 */

type Fold = 'open' | 'folded' | 'partly'
interface Windows {
  readonly list: Fold
  readonly steps: Fold
}

const BOTH_OPEN: Windows = { list: 'open', steps: 'open' }
const BOTH_FOLDED: Windows = { list: 'folded', steps: 'folded' }

/** Places in the window at 1280 by 720, each well away from the minus and plus signs. */
const LIST_BODY = { x: 120, y: 260 }
const STEPS_BODY = { x: 900, y: 340 }
const LIST_TAB = { x: 90, y: 40 }
const STEPS_TAB = { x: 1160, y: 50 }

/** What each window draws: quest rows or a tab's words, and the steps or a tab's count. */
async function readWindows(page: Page): Promise<Windows> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { questTrackerHUD, guidanceHUD } = (window as any).game.scene.getScene('WorldScene')
    const fold = (parts: { visible: boolean }[], hasTab: boolean) => {
      const shown = parts.filter(({ visible }) => visible).length
      if (shown === parts.length && !hasTab) return 'open'
      return shown === 0 && hasTab ? 'folded' : 'partly'
    }
    return {
      list: fold(
        [...questTrackerHUD.questEntries.values()].map((entry) => entry.container),
        questTrackerHUD.tab.visible,
      ),
      steps: fold(
        [...guidanceHUD.stepTexts, ...guidanceHUD.stepIcons],
        guidanceHUD.collapseButton.text === '+',
      ),
    } as const
  })
}

const QUESTS = ['slime-slayer', 'herbal-helper', 'monster-friendship']
/** With a quest of two goals, all ready to turn in, the list is its longest and reaches 399 down. */
const LONG_LIST = ['slime-slayer', 'herbal-helper', 'fire-and-water']

/** Takes three quests, the most the list shows, with those named ready to turn in. */
async function takeQuests(page: Page, ready: string[] = [], taken = QUESTS): Promise<void> {
  await page.evaluate(async ({ ready, taken }) => {
    const path = '/src/systems/QuestSystem.ts'
    const { acceptQuest, getQuest } = await import(path)
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const quests = taken
      .reduce((all, id) => acceptQuest(getQuest(id), all), [])
      .map((quest: { questId: string }) =>
        ready.includes(quest.questId)
          ? {
              ...quest,
              status: 'completed',
              objectiveProgress: Object.fromEntries(
                getQuest(quest.questId).objectives.map(
                  (o: { objectiveId: string; requiredCount: number }) => [
                    o.objectiveId,
                    o.requiredCount,
                  ],
                ),
              ),
            }
          : quest,
      )
    GameStateManager.setGameState(world, {
      ...GameStateManager.getGameState(world),
      activeQuests: quests,
    })
    // A scene that is away keeps the state for the map it comes back to
    world.updateQuestTracker?.call(world)
  }, { ready, taken })
}

/** Walks into a wild monster in the forest, the way a fight starts on the map. */
async function startFightFromMap(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    world.triggerRoamingEncounter({ speciesId: 'pebblit', level: 1, destroy: () => {} })
  })
  await waitForScene(page, 'BattleScene')
}

/** A new game in the village, with three quests and no monster to walk into. */
async function startInVillage(page: Page): Promise<void> {
  await startNewGame(page)
  await clearMonsters(page)
  await takeQuests(page)
  await waitForClearMap(page)
}

/** Waits for the map to have faded in, with nothing lying over it. */
async function waitForClearMap(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    return world.covers.size === 0 && !world.cameras.main.fadeEffect.isRunning
  })
  await nextFrames(page)
}

/** A press counts from the frame after the window is drawn, and a key is read in the one after it. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        game.events.once('postrender', () => game.events.once('postrender', () => resolve()))
      }),
  )
}

async function click(page: Page, { x, y }: { x: number; y: number }): Promise<void> {
  await page.mouse.click(x, y)
  await nextFrames(page)
}

async function pressX(page: Page): Promise<void> {
  await page.keyboard.press('KeyX')
  await nextFrames(page)
}

interface ListTab {
  readonly words: string
  readonly edge: 'green' | 'blue'
}

async function readListTab(page: Page): Promise<ListTab> {
  const words = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = (window as any).game.scene.getScene('WorldScene').questTrackerHUD
    return `${list.tabIcon.text} ${list.tabWords.text}`
  })
  // The middle of the tab's left edge
  const [green, blue] = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        game.renderer.snapshotPixel(15, 42, (color: { green: number; blue: number }) =>
          resolve([color.green, color.blue]),
        )
      }),
  )
  return { words, edge: green > blue ? 'green' : 'blue' }
}

/** Counts each time a window's container grows from its own size, on this map and later ones. */
async function countBounces(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const counts = { list: 0, steps: 0 }
    const grown = { list: false, steps: false }
    Object.assign(window, { bounces: counts })
    game.events.on('poststep', () => {
      const world = game.scene.getScene('WorldScene')
      for (const [name, hud] of [
        ['list', world.questTrackerHUD],
        ['steps', world.guidanceHUD],
      ] as const) {
        const isGrown = (hud?.container.scaleX ?? 1) > 1
        if (isGrown && !grown[name]) counts[name]++
        grown[name] = isGrown
      }
    })
  })
}

/** The bounces counted once any that is due has had its time. */
async function readBounces(page: Page): Promise<{ list: number; steps: number }> {
  await waitForClearMap(page)
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        world.time.delayedCall(1000, () => resolve())
      }),
  )
  return page.evaluate(() => ({
    ...(window as unknown as { bounces: { list: number; steps: number } }).bounces,
  }))
}

test('a press anywhere on a window folds it, and one on its tab opens it', async ({ page }) => {
  await startInVillage(page)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)

  await click(page, LIST_BODY)
  expect(await readWindows(page)).toEqual({ list: 'folded', steps: 'open' })
  expect(await readListTab(page)).toEqual({ words: '📋 3 quests', edge: 'blue' })

  await click(page, STEPS_BODY)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)

  await click(page, LIST_TAB)
  expect(await readWindows(page)).toEqual({ list: 'open', steps: 'folded' })

  await click(page, STEPS_TAB)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)
})

test('X folds what is open, and opens both when both are folded', async ({ page }) => {
  await startInVillage(page)

  await pressX(page)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)
  await pressX(page)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)

  await click(page, LIST_BODY)
  await pressX(page)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)
})

test('folds last through a new area, a fight and a reload, and a new game opens both', async ({
  page,
}) => {
  await startInVillage(page)
  await pressX(page)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)

  await enterArea(page, 'whispering-forest')
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)

  await startFightFromMap(page)
  await enterArea(page, 'whispering-forest')
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)

  await page.reload()
  await waitForScene(page, 'TitleScene')
  await enterWorld(page)
  await takeQuests(page)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)

  await startNewGame(page)
  await takeQuests(page)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)
})

test("a folded list's tab turns green and bounces once when a quest is ready, also after a fight", async ({
  page,
}) => {
  await startInVillage(page)
  // The tip a first new area opens would lie over the map
  await markTutorialComplete(page, 'tutorial-first-area-transition')
  await enterArea(page, 'whispering-forest')
  await click(page, LIST_BODY)
  await countBounces(page)

  await takeQuests(page, ['monster-friendship'])
  expect(await readBounces(page)).toEqual({ list: 1, steps: 0 })
  expect(await readListTab(page)).toEqual({ words: '✓ 1 ready', edge: 'green' })
  expect(await readWindows(page)).toEqual({ list: 'folded', steps: 'open' })

  // Another quest finishes while the map is away
  await startFightFromMap(page)
  await takeQuests(page, ['monster-friendship', 'slime-slayer'])
  await enterArea(page, 'whispering-forest')
  expect(await readBounces(page)).toEqual({ list: 2, steps: 0 })
  expect(await readListTab(page)).toEqual({ words: '✓ 2 ready', edge: 'green' })

  // A map loaded with nothing new does not bounce again
  await enterArea(page, 'whispering-forest')
  expect(await readBounces(page)).toEqual({ list: 2, steps: 0 })
})

test("a step finished while Your Quest is folded counts on its tab, which bounces once", async ({
  page,
}) => {
  await startInVillage(page)
  await click(page, STEPS_BODY)
  await countBounces(page)

  await page.keyboard.press('F5') // Saves, which is one of the steps
  await page.waitForFunction(
    () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).game.scene.getScene('WorldScene').guidanceHUD.headerText.text === '1/8',
  )

  expect(await readBounces(page)).toEqual({ list: 0, steps: 1 })
})

/**
 * Comes back to the map from a won fight with a level up or with the first save's tip, and waits
 * until it takes the click or key that closes it. The two come up together when both are due, so each
 * is brought up alone.
 */
async function showCover(page: Page, cover: 'level up' | 'tip'): Promise<void> {
  await page.evaluate((cover) => {
    const { TutorialSystem } = window.__TEST_EXPORTS__!
    if (cover === 'tip') TutorialSystem.resetAllTutorials()
    else TutorialSystem.markTutorialComplete('tutorial-first-save-reminder')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    // Whatever closed the last cover by one kind of input still waits for the other
    world.input.removeAllListeners('pointerdown')
    world.input.keyboard.removeAllListeners('keydown')
    world.scene.start('WorldScene', {
      newGame: false,
      battleResult: 'victory',
      rewards: { experience: cover === 'tip' ? 0 : 5000, gold: 0, stardust: 0 },
    })
  }, cover)
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    return world.covers.size > 0 && world.input.listenerCount('pointerdown') > 0
  })
  await nextFrames(page)
}

for (const cover of ['level up', 'tip'] as const) {
  test(`what closes a ${cover} leaves both windows as they were`, async ({ page }) => {
    await startInVillage(page)

    await showCover(page, cover)
    await click(page, LIST_BODY)
    await waitForClearMap(page)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)

    await showCover(page, cover)
    await click(page, STEPS_BODY)
    await waitForClearMap(page)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)

    await showCover(page, cover)
    await pressX(page)
    await waitForClearMap(page)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)
  })
}

/** Puts the hero down and waits until the view rests there and no window is fading. */
async function standAt(page: Page, [x, y]: readonly [number, number]): Promise<void> {
  await page.evaluate(
    ([x, y]) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).game.scene.getScene('WorldScene').player.sprite.body.reset(x, y),
    [x, y],
  )
  await waitForRest(page)
}

/**
 * Waits until ten frames in a row show the same part of the map, no window is fading and no praise
 * for a finished step is left, as each line of it flashes Your Quest.
 */
async function waitForRest(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        const { cameras, tweens, news, questTrackerHUD, guidanceHUD } =
          game.scene.getScene('WorldScene')
        let last = ''
        let still = 0
        const read = (): void => {
          const { scrollX, scrollY } = cameras.main
          const at = `${Math.round(scrollX)} ${Math.round(scrollY)}`
          const isFading = [questTrackerHUD, guidanceHUD].some(({ container }) =>
            tweens.isTweening(container),
          )
          const isPraising = news.waiting.length > 0
          still = at === last && !isFading && !isPraising ? still + 1 : 0
          last = at
          if (still < 10) return
          game.events.off('postrender', read)
          resolve()
        }
        game.events.on('postrender', read)
      }),
  )
}

/** Where what shows a hint is drawn in the window, from the top of its hint down. */
async function besideHero(page: Page): Promise<Area> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const { worldView, zoom } = world.cameras.main
    const place = [...world.npcs, ...world.interactables].find((it) => it.promptText.visible)
    const { x, y } = place.getPosition()
    return {
      left: (x - 20 - worldView.x) * zoom,
      right: (x + 20 - worldView.x) * zoom,
      top: (place.promptText.getBounds().top - worldView.y) * zoom,
      bottom: (y + 14 - worldView.y) * zoom,
    }
  })
}

/**
 * How much of the map the two windows hide in a part of the picture, from 0 for none to 1 for all:
 * how far they pull its colors toward their dark sheet. A solid window reads about 0.9, less where it
 * has bright words. Read from the same frame as the player sees it and with no window.
 */
async function hiddenShare(page: Page, area: Area): Promise<number> {
  const draw = async (): Promise<Buffer> => {
    const { part } = await pictureBoxes(page, [{ text: 'part', ...area }])
    return sharp(Buffer.from(part.split(',')[1], 'base64'))
      .removeAlpha()
      .raw()
      .toBuffer()
  }
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).game.scene.getScene('WorldScene').scene.pause()
  })
  const seen = await draw()
  const shown = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { questTrackerHUD, guidanceHUD } = (window as any).game.scene.getScene('WorldScene')
    return [questTrackerHUD, guidanceHUD].map(({ container }): boolean => {
      const { visible } = container
      container.setVisible(false)
      return visible
    })
  })
  const map = await draw()
  await page.evaluate((shown) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const windows = [world.questTrackerHUD, world.guidanceHUD]
    windows.forEach(({ container }, i) => container.setVisible(shown[i]))
    world.scene.resume()
  }, shown)
  const sheet = [26, 26, 46]
  const sum = (of: (i: number) => number): number =>
    map.reduce((total, _, i) => total + Math.abs(map[i] - of(i)), 0)
  return sum((i) => seen[i]) / sum((i) => sheet[i % 3])
}

/** Checks that a window lies over the place, faint enough to see what is under it. */
async function expectSeenThrough(page: Page, place: Area): Promise<void> {
  const share = await hiddenShare(page, place)
  expect(share, 'a window is still there').toBeGreaterThan(0.05)
  expect(share, 'the map shows through it').toBeLessThan(0.25)
}

const storedFold = (page: Page): Promise<string | null> =>
  page.evaluate(() => localStorage.getItem('kids-rpg:quest-windows'))

/** Places the hero can stand, beside what a window lies over and where no hint shows. */
const BESIDE_SAGE = [672, 500] as const
const BELOW_SAGE = [672, 590] as const

for (const { covered, area, beside, away } of [
  {
    covered: 'the Evolution Sage under Your Quest',
    area: 'sunlit-village',
    beside: BESIDE_SAGE,
    away: BELOW_SAGE,
  },
  {
    covered: 'the east sign of the forest under Your Quest',
    area: 'whispering-forest',
    beside: [1132, 682],
    away: [1132, 750],
  },
  {
    covered: 'the west sign of the grotto under the quest list',
    area: 'seaside-grotto',
    beside: [170, 589],
    away: [170, 654],
  },
] as const) {
  test(`shows ${covered} while the hero stands beside`, async ({ page }) => {
    await startInVillage(page)
    await takeQuests(page, LONG_LIST, LONG_LIST)
    // The tip a first new area opens would lie over the map
    await markTutorialComplete(page, 'tutorial-first-area-transition')
    await enterArea(page, area)
    await waitForClearMap(page)
    const fold = await storedFold(page)

    await standAt(page, beside)
    const place = await besideHero(page)
    await expectSeenThrough(page, place)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)

    await standAt(page, away)
    expect(await hiddenShare(page, place)).toBeGreaterThan(0.6)
    expect(await storedFold(page)).toBe(fold)
  })
}

test('a window folded beside the Evolution Sage is a solid tab, and opened there it shows them', async ({
  page,
}) => {
  await startInVillage(page)
  await standAt(page, BESIDE_SAGE)
  const place = await besideHero(page)

  await pressX(page)
  await waitForRest(page)
  expect(await readWindows(page)).toEqual(BOTH_FOLDED)
  const tab = { left: 1130, right: 1240, top: 34, bottom: 68 }
  expect(await hiddenShare(page, tab)).toBeGreaterThan(0.6)

  await pressX(page)
  await waitForRest(page)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)
  await expectSeenThrough(page, place)
})

test('Your Quest still shows the Evolution Sage when it comes back from a tip', async ({
  page,
}) => {
  await startInVillage(page)
  await standAt(page, BESIDE_SAGE)
  const place = await besideHero(page)

  await page.evaluate(() => {
    window.__TEST_EXPORTS__!.TutorialSystem.resetAllTutorials()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    void (window as any).game.scene
      .getScene('WorldScene')
      .showTutorialCoordinated('first_area_transition')
  })
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    return world.covers.size > 0 && world.input.listenerCount('pointerdown') > 0
  })
  await nextFrames(page)
  await click(page, LIST_BODY)
  await waitForClearMap(page)
  await waitForRest(page)
  expect(await readWindows(page)).toEqual(BOTH_OPEN)
  await expectSeenThrough(page, place)
})

test.describe('on a phone-sized touch screen', () => {
  test.use({ hasTouch: true })

  /** Taps a place given in the game's 1280 by 720, wherever the game lies on the page. */
  async function tap(page: Page, x: number, y: number): Promise<void> {
    const box = (await page.locator('canvas').boundingBox())!
    const scale = box.width / 1280
    await page.touchscreen.tap(box.x + x * scale, box.y + y * scale)
    await nextFrames(page)
  }

  async function startOnPhone(page: Page, ready: string[] = [], taken = QUESTS): Promise<void> {
    await startInVillage(page)
    await takeQuests(page, ready, taken)
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForFunction(
      () => document.querySelector('canvas')!.getBoundingClientRect().height <= 390,
    )
    await nextFrames(page)
  }

  test('the X button folds and opens both, with no X key drawn', async ({ page }) => {
    await startOnPhone(page)
    const keyHints = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { questTrackerHUD, guidanceHUD } = (window as any).game.scene.getScene('WorldScene')
      return [questTrackerHUD.keyHint, guidanceHUD.keyHint]
    })
    expect(keyHints).toEqual([null, null])

    await tap(page, 1097, 574)
    expect(await readWindows(page)).toEqual(BOTH_FOLDED)
    await tap(page, 1097, 574)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)
  })

  test('a tap a little past a tab opens it', async ({ page }) => {
    await startOnPhone(page)
    await tap(page, LIST_BODY.x, LIST_BODY.y)
    await tap(page, STEPS_BODY.x, STEPS_BODY.y)
    expect(await readWindows(page)).toEqual(BOTH_FOLDED)

    // The list's tab ends at 189 by 69, and Your Quest's starts at 1112 and ends 78 down
    await tap(page, 196, 80)
    await tap(page, 1085, 88)
    expect(await readWindows(page)).toEqual(BOTH_OPEN)
  })

  test('the open list takes no press the direction pad takes', async ({ page }) => {
    // The list reaches far into the pad's circle, which starts 291 down and ends 362 across
    await startOnPhone(page, LONG_LIST, LONG_LIST)

    for (const [x, y] of [
      [135, 350],
      [300, 384],
    ]) {
      await tap(page, x, y)
      expect(await readWindows(page), `a tap at ${x} by ${y}`).toEqual(BOTH_OPEN)
    }
    await tap(page, 420, 384)
    expect(await readWindows(page)).toEqual({ list: 'folded', steps: 'open' })
  })
})
