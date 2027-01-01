import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  answer,
  buttonOf,
  clearMonsters,
  clickMiddle,
  clickText,
  enterArea,
  markTutorialComplete,
  meetMonster,
  menuBoxes,
  pressAtTime,
  pressContinue,
  press,
  readToTheEnd,
  QUICK_FIGHT,
  saveNamed,
  sceneBoxes,
  setFightSpeed,
  startNewGame,
  storeSaves,
  talkTo,
  throwCapsule,
  waitForScene,
} from './game-helpers'

/**
 * Intent: a player who does what a badge asks sees its pop-up on the map, finds it marked in the
 * menu's Badges tab and gets the gold and items it lists, once, each item shown by its name.
 * Source: a bug where no badge was ever earned, no pop-up ever showed, and three badges listed items
 * by codes the game has no item for.
 *
 * Intent: pop-ups take turns, wait for a level up or a tip to close, and stay while the player walks
 * on. Source: the pop-up was written to go at any press, which on a phone is each step.
 */

// Turns the game's touch buttons on, for the direction pad
test.use({ hasTouch: true })

// A busy computer draws few frames, and the game's own clock then runs slow
const eventually = expect.configure({ timeout: 60_000 })

const HEADER = '🏆 Badge earned!'
const COVERS = ['LEVEL UP!', 'Game Saved!', 'Exploring New Areas']

interface PopUp {
  /** The badge's name, and what the pop-up says it gives. */
  readonly badge: string
  readonly gives: string
  readonly wasCovered: boolean
}

/** Notes every badge pop-up the map shows from now on, in turn. */
async function followPopUps(page: Page): Promise<() => Promise<PopUp[]>> {
  const shown = await page.evaluateHandle(
    ({ header, covers }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const { game } = window as any
      const shown: { badge: string; gives: string; wasCovered: boolean }[] = []
      const seen = new Map<object, (typeof shown)[number]>()
      game.events.on('poststep', () => {
        const objects: any[] = game.scene.getScene('WorldScene').children.list
        const isCovered = objects
          .flatMap((object) => object.list ?? [object])
          .some(({ text, visible }) => visible && covers.includes(text))
        for (const box of objects.filter(({ list }) => list?.some((t: any) => t.text === header))) {
          const words = box.list.filter(({ type }: any) => type === 'Text').map((t: any) => t.text)
          const entry = seen.get(box) ?? { badge: words[2], gives: words[4], wasCovered: false }
          if (!seen.has(box)) shown.push(entry)
          seen.set(box, entry)
          entry.wasCovered ||= isCovered
        }
      })
      return shown
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    { header: HEADER, covers: COVERS },
  )
  return () => shown.jsonValue()
}

const namesOf = async (popUps: () => Promise<PopUp[]>): Promise<string[]> =>
  (await popUps()).map(({ badge }) => badge)

const mapTexts = async (page: Page): Promise<string[]> =>
  (await sceneBoxes(page, 'WorldScene')).map(({ text }) => text)

/** Presses a key, as the level ups and tips ask, until none is left. */
async function closeCover(page: Page, title: string): Promise<void> {
  await eventually.poll(() => mapTexts(page)).toContain(title)
  await expect(async () => {
    await page.keyboard.press('KeyQ')
    expect(await mapTexts(page)).not.toContain(title)
  }).toPass()
}

const readState = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { player, inventory, achievementStats } =
      window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return {
      gold: player.gold,
      goldEarned: achievementStats.goldEarned,
      bag: Object.fromEntries(inventory.items.map(({ item, quantity }) => [item.name, quantity])),
    }
  })

/** Gives the hero these counts, as if they had done as much before. */
const count = (page: Page, stats: Record<string, number>): Promise<void> =>
  page.evaluate((stats) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      achievementStats: { ...state.achievementStats, ...stats },
    })
  }, stats)

/** Lets the map run for this long by its own clock, which a busy computer slows. */
const letMapRun = (page: Page, ms: number): Promise<void> =>
  page.evaluate(
    (ms) =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        world.time.delayedCall(ms, () => resolve())
      }),
    ms,
  )

test('the first fight earns its badges once, and the Badges tab marks them', async ({ page }) => {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await markTutorialComplete(page, 'tutorial-first-capture')
  const popUps = await followPopUps(page)
  const before = await readState(page)

  await meetMonster(page)
  // Another could catch the idle hero on the map after it, and that fight would hide the pop-ups
  await clearMonsters(page)
  await setFightSpeed(page, QUICK_FIGHT)
  await throwCapsule(page, 0)
  await waitForScene(page, 'WorldScene')
  await closeCover(page, 'Game Saved!')
  await eventually.poll(popUps).toEqual([
    { badge: 'Monster Tamer', gives: '💰 50 Gold   📦 Capture Capsule x3', wasCovered: false },
    { badge: 'First Victory', gives: '💰 50 Gold', wasCovered: false },
  ])
  const after = await readState(page)
  expect(after.gold).toBe(before.gold + 100)
  // One was thrown
  expect(after.bag['Capture Capsule']).toBe(before.bag['Capture Capsule'] - 1 + 3)

  const expectMarked = async (): Promise<void> => {
    await page.keyboard.press('Escape')
    await waitForScene(page, 'MenuScene')
    await clickText(page, 'Badges')
    await clickText(page, 'Collection')
    const texts = async () => (await menuBoxes(page)).map(({ text }) => text)
    await expect.poll(texts).toContain('Achievements: 2/25 (8%)')
    await clickText(page, 'Monster ..')
    await expect
      .poll(texts)
      .toEqual(expect.arrayContaining(['Monster Tamer', '✓ Unlocked', '📦 Capture Capsule x3']))
  }
  await expectMarked()

  // The fight's own save holds them, so the game goes on from there
  await page.reload()
  await waitForScene(page, 'TitleScene')
  const popUpsAfterLoad = await followPopUps(page)
  await pressContinue(page)
  await press(page, 'Slot 1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  await letMapRun(page, 2000)
  expect(await popUpsAfterLoad()).toEqual([])
  expect(await readState(page)).toEqual(after)
  await expectMarked()
})

// Source: a bug. Saves listed only the area they were made in as visited.
test('an older save earns the badges for the areas its bosses and chests prove', async ({ page }) => {
  const { player, achievementStats } = saveNamed('Ada')
  await storeSaves(page, ['Ada', null, null], {
    visitedAreas: ['sunlit-village'],
    defeatedBosses: ['thornwarden'],
    openedChests: ['caves-chest-1', 'volcano-chest-1'],
    achievementStats: { ...achievementStats, battlesWon: 0, monstersCaptured: 0 },
  })
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  const popUps = await followPopUps(page)
  await pressContinue(page)
  await press(page, 'Ada - Lv.1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  // The boss and the chests also gave gear, which is told first
  await waitForScene(page, 'DialogScene')
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  await waitForScene(page, 'WorldScene')
  await clearMonsters(page)
  const earned = ['First Steps', 'Adventurer', 'Boss Hunter']
  await eventually.poll(() => namesOf(popUps)).toEqual(earned)
  expect((await readState(page)).gold).toBe(player.gold + 25 + 200 + 300)
})

test('pop-ups stay while the hero walks, go when pressed, and take turns', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  await count(page, { battlesWon: 10 })
  const popUps = await followPopUps(page)
  await enterArea(page, 'sunlit-village')
  await eventually.poll(() => namesOf(popUps)).toEqual(['First Victory'])

  /** Where the pop-up's name and the direction pad's right arrow are in the window. */
  const places = () =>
    page.evaluate((header) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const world = (window as any).game.scene.getScene('WorldScene')
      const { centerX, centerY, zoom } = world.cameras.main
      const box = world.children.list.find((object: any) =>
        object.list?.some(({ text }: any) => text === header),
      )
      const { left, right, top, bottom } = box.list
        .find(({ text }: any) => text === 'First Victory')
        .getBounds()
      const pad = world.inputSystem.dpad
      const across = (x: number) => centerX + (x - centerX) * zoom
      const down = (y: number) => centerY + (y - centerY) * zoom
      return {
        isMoving: world.tweens.isTweening(box) as boolean,
        name: { left: across(left), right: across(right), top: down(top), bottom: down(bottom) },
        rightArrow: { x: across(pad.container.x + 0.7 * pad.dpadRadius), y: down(pad.container.y) },
        heroX: world.player.getPosition().x as number,
      }
      /* eslint-enable @typescript-eslint/no-explicit-any */
    }, HEADER)
  await eventually.poll(async () => (await places()).isMoving).toBe(false)

  const { name, rightArrow, heroX } = await places()
  const touch = await page.context().newCDPSession(page)
  const canvas = (await page.locator('canvas').boundingBox())!
  const finger = {
    x: canvas.x + (rightArrow.x * canvas.width) / 1280,
    y: canvas.y + (rightArrow.y * canvas.width) / 1280,
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
  await letMapRun(page, 500)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  const walked = await places()
  expect(walked.heroX).toBeGreaterThan(heroX)
  expect(walked).toMatchObject({ isMoving: false, name })

  // The second press comes as the pop-up leaves, and is not for the next one
  const now = await page.evaluate(() => performance.now())
  await pressAtTime(page, name, now, now + 50)
  await eventually.poll(() => namesOf(popUps)).toEqual(['First Victory', 'Battle Veteran'])
  await letMapRun(page, 2000)
  expect(await mapTexts(page)).toContain('Battle Veteran')
})

test('a pop-up waits for a level up to close, and shows again when a walk out cuts it short', async ({
  page,
}) => {
  await startNewGame(page)
  await clearMonsters(page)
  await markTutorialComplete(page, 'tutorial-first-save-reminder')
  const popUps = await followPopUps(page)
  // The way a won fight comes back to the map, with enough for the next level
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).game.scene.getScene('WorldScene').scene.start('WorldScene', {
      newGame: false,
      battleResult: 'victory',
      rewards: { experience: 150, gold: 20, stardust: 0 },
    })
  })
  await eventually.poll(() => mapTexts(page)).toContain('LEVEL UP!')
  await letMapRun(page, 3000)
  expect(await popUps()).toEqual([])
  await closeCover(page, 'LEVEL UP!')
  await eventually.poll(() => namesOf(popUps)).toEqual(['First Victory'])

  const paid = await readState(page)
  expect(paid).toMatchObject({ gold: 170, goldEarned: 70 })
  await enterArea(page, 'sunlit-village')
  await eventually.poll(() => namesOf(popUps)).toEqual(['First Victory', 'First Victory'])
  expect(await readState(page)).toEqual(paid)
  expect((await popUps()).filter(({ wasCovered }) => wasCovered)).toEqual([])
})

test('handing in a quest earns Quest Starter', async ({ page }) => {
  await startNewGame(page)
  const popUps = await followPopUps(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    GameStateManager.setGameState(game, {
      ...GameStateManager.getGameState(game),
      activeQuests: [
        {
          questId: 'monster-friendship',
          status: 'completed',
          objectiveProgress: { 'talk-evolution-sage': 1 },
          acceptedAt: '2026-12-01T00:00:00.000Z',
          completedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    })
  })
  await talkTo(page, 'evolution-sage')
  await answer(page, 'Turn in Monster Friendship quest')
  await expect(async () => {
    await page.keyboard.press('Space')
    expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.evaluate(() => (window as any).game.scene.isActive('DialogScene') as boolean),
    ).toBe(false)
  }).toPass()
  await eventually
    .poll(popUps)
    .toEqual([{ badge: 'Quest Starter', gives: '💰 75 Gold', wasCovered: false }])
  // 10 from the quest and 75 from the badge
  expect(await readState(page)).toMatchObject({ gold: 185, goldEarned: 85 })
})

test('evolving a monster at the Evolution Sage counts toward the badges for it', async ({
  page,
}) => {
  await startNewGame(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager, MonsterSystem } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      // Enough for both of its evolutions
      player: { ...state.player, stardust: 350 },
      squad: [MonsterSystem.createMonsterInstance('miniflame', 12)!],
    })
  })
  const popUps = await followPopUps(page)

  const evolve = async (): Promise<void> => {
    await talkTo(page, 'evolution-sage')
    await answer(page, 'I want to evolve a monster!')
    await waitForScene(page, 'EvolutionScene')
    await clickText(page, 'Evolve!', 'EvolutionScene')
    await eventually
      .poll(async () => (await sceneBoxes(page, 'EvolutionScene')).map(({ text }) => text))
      .toContainEqual(expect.stringContaining('Evolution complete!'))
    await clickText(page, 'X Close', 'EvolutionScene')
  }
  await evolve()
  await eventually.poll(() => namesOf(popUps)).toEqual(['First Evolution'])
  await count(page, { monstersEvolved: 4 })
  await evolve()
  await eventually.poll(popUps).toEqual([
    { badge: 'First Evolution', gives: '💰 200 Gold', wasCovered: false },
    { badge: 'Evolution Master', gives: '💰 600 Gold', wasCovered: false },
  ])
})

test('gold from a sale and from a chest each earns the badge it was short of', async ({ page }) => {
  const { gold: inChest } = JSON.parse(readFileSync('public/assets/data/areas.json', 'utf8'))
    .flatMap(({ interactables }: { interactables: object[] }) => interactables)
    .find(({ objectId }: { objectId: string }) => objectId === 'forest-chest-1').contents
  const FOR_A_SMALL_POTION = 12

  await startNewGame(page)
  await clearMonsters(page)
  await markTutorialComplete(page, 'tutorial-first-area-transition')
  const popUps = await followPopUps(page)

  await count(page, { goldEarned: 1000 - FOR_A_SMALL_POTION })
  await talkTo(page, 'shopkeeper')
  await answer(page, 'Sell items')
  await waitForScene(page, 'ShopScene')
  await clickMiddle(page, buttonOf(await sceneBoxes(page, 'ShopScene'), 'Small Potion x5', 'Sell'))
  await expect.poll(async () => (await readState(page)).goldEarned).toBe(1000)
  await clickText(page, 'X Close', 'ShopScene')
  await eventually.poll(() => namesOf(popUps)).toEqual(['Treasure Hunter'])

  await enterArea(page, 'whispering-forest')
  await count(page, { goldEarned: 5000 - inChest })
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const chest = world.interactables.find(
      (object: { getDefinition(): { objectId: string } }) =>
        object.getDefinition().objectId === 'forest-chest-1',
    )
    const { x, y } = chest.getDefinition().position
    world.player.sprite.body.reset(x, y - 34)
  })
  await page.keyboard.press('KeyE')
  await eventually.poll(() => namesOf(popUps)).toContain('Wealthy Adventurer')
})
