import { readFileSync } from 'node:fs'
import { test, expect, Page } from '@playwright/test'
import {
  waitForGameLoad,
  waitForScene,
  waitForTestExports,
  clickCanvas,
  clickBattleCommand,
  startNewGame,
  enterWorld,
  waitForPlayerTurn,
  withRolls,
  throwCapsule,
  getBattleState,
  isCaptureHintVisible,
  isCaptureButtonHighlighted,
  isTutorialComplete,
  markTutorialComplete,
  resetTutorials,
} from './game-helpers'

/**
 * Intent: a new player's first battle is gentle and teaches catching. It has one
 * enemy, a popup explains it, a hint points at Capture once the enemy is worn down,
 * a worn down enemy is easier to catch, and the first catch gets its own popup.
 * Source: the first battle tutorial. The hint lasts until the first catch, not the
 * first battle, since the popup that opens a battle already ends its tutorial.
 *
 * Intent: the first catch popup stays until the player closes it, and then counts as seen.
 * Source: a bug where the fight ended behind the popup and took it away unread.
 *
 * Intent: no one takes a turn in the first battle until the player closes its popup.
 * Source: a bug where a monster that moved first attacked unseen behind the popup.
 */

interface Tutorial {
  readonly id: string
  readonly trigger: 'first_battle' | 'first_capture'
  readonly title: string
  readonly message: string
  readonly position: 'top' | 'center' | 'bottom'
}

interface DrawnText {
  readonly text: string
  /** Middle of the text, in game pixels. */
  readonly x: number
  readonly y: number
}

const TUTORIALS: ReadonlyArray<Tutorial> = JSON.parse(
  readFileSync('public/assets/data/tutorials.json', 'utf8'),
)
const FIRST_BATTLE = TUTORIALS.find((t) => t.trigger === 'first_battle')!
const FIRST_CAPTURE = TUTORIALS.find((t) => t.trigger === 'first_capture')!

const HINT = 'The monster is getting tired! Try using Capture to make it your friend!'

const COMMAND_GRID = [
  ['Attack', 'Ability'],
  ['Item', 'Capture'],
  ['Defend', 'Flee'],
]

// Popups are slow to load on a busy machine, so these waits end only with the test's own limit
const eventually = expect.configure({ timeout: 0 })

/** Every text a scene is showing, inside its panels too. */
async function drawnTexts(page: Page, scene = 'BattleScene'): Promise<DrawnText[]> {
  return page.evaluate((scene) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const texts = (objects: any[]): DrawnText[] =>
      objects
        .filter((o) => o.visible && o.alpha > 0)
        .flatMap((o) => {
          if (o.list) return texts(o.list)
          if (o.type !== 'Text') return []
          const { centerX, centerY } = o.getBounds()
          return [{ text: o.text, x: centerX, y: centerY }]
        })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return texts((window as any).game.scene.getScene(scene).children.list)
  }, scene)
}

async function isPopupShown(page: Page, tutorial: Tutorial, scene?: string): Promise<boolean> {
  const texts = (await drawnTexts(page, scene)).map((t) => t.text)
  return texts.includes(tutorial.title) && texts.includes(tutorial.message)
}

/** Closes a popup or hint with a click where the screen has nothing to press. */
async function dismiss(page: Page): Promise<void> {
  await clickCanvas(page, 640, 20)
}

/** Waits by the game's own clock, which a busy machine slows down along with the fight. */
async function letGameRun(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (ms) =>
      new Promise<void>((resolve) => {
        let left = ms
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { events } = (window as any).game
        const step = (_time: number, delta: number) => {
          left -= delta
          if (left > 0) return
          events.off('step', step)
          resolve()
        }
        events.on('step', step)
      }),
    ms,
  )
}

// A low roll as a fight starts brings a second enemy, unless the game allows only one
const ALONE = [0.9, 1] as const
const WITH_COMPANY = [0, 0.1] as const

/**
 * Puts the player on a roaming monster, which starts a fight the way walking into
 * it does. Whatever the village spawned, the monster met is the same each time.
 */
async function meetMonster(page: Page, rolls: readonly [number, number] = ALONE): Promise<void> {
  await withRolls(page, rolls, async () => {
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      for (const monster of world.roamingMonsters) {
        Object.assign(monster, { speciesId: 'madcheeks', level: 1 })
      }
      const { x, y } = world.roamingMonsters[0].sprite
      world.player.sprite.body.reset(x, y)
    })
    await waitForScene(page, 'BattleScene')
  })
}

async function startFirstBattle(page: Page): Promise<void> {
  await meetMonster(page)
  await eventually.poll(() => isPopupShown(page, FIRST_BATTLE)).toBe(true)
  await dismiss(page)
  await eventually.poll(() => isPopupShown(page, FIRST_BATTLE)).toBe(false)
}

/** One average hit, never a critical one, then the fight up to the player's next turn. */
async function attack(page: Page): Promise<void> {
  await waitForPlayerTurn(page)
  await withRolls(page, [0.4, 0.6], () => clickBattleCommand(page, 'attack'))
  await waitForPlayerTurn(page)
}

async function enemyHealthPercent(page: Page): Promise<number> {
  return (await getBattleState(page)).enemies[0].hpPercent
}

/** Attacks until the enemy is under half health. By then the hint has had time to appear. */
async function wearDownEnemy(page: Page): Promise<void> {
  while ((await enemyHealthPercent(page)) >= 50) await attack(page)
}

test('game loads successfully and test exports are available', async ({ page }) => {
  await page.goto('/')
  await waitForGameLoad(page)
  await expect(page.locator('canvas')).toBeVisible()
  await expect
    .poll(async () => (await drawnTexts(page, 'TitleScene')).map((t) => t.text), {
      timeout: 0,
    })
    .toContain('New Game')

  await waitForTestExports(page)
  const exports = await page.evaluate(() => Object.keys(window.__TEST_EXPORTS__!))
  expect(exports).toEqual(
    expect.arrayContaining(['CombatSystem', 'MonsterSystem', 'WorldSystem', 'TutorialSystem']),
  )
})

test.describe('First Battle Tutorial Experience', () => {
  test.beforeEach(({ page }) => startNewGame(page))

  test('first battle has exactly 1 enemy (not 2)', async ({ page }) => {
    await meetMonster(page, WITH_COMPANY)
    expect((await getBattleState(page)).enemyCount).toBe(1)
  })

  test('a second enemy can join once the first battle is over', async ({ page }) => {
    await markTutorialComplete(page, FIRST_BATTLE.id)
    await enterWorld(page)
    await meetMonster(page, WITH_COMPANY)
    expect((await getBattleState(page)).enemyCount).toBe(2)
  })

  test('first battle tutorial popup appears with correct content', async ({ page }) => {
    await meetMonster(page)
    await eventually
      .poll(async () => (await drawnTexts(page)).map((t) => t.text))
      .toEqual(expect.arrayContaining([FIRST_BATTLE.title, FIRST_BATTLE.message]))
  })

  test('first battle tutorial popup shows once, until the tutorials are reset', async ({
    page,
  }) => {
    await startFirstBattle(page)
    await eventually.poll(() => isTutorialComplete(page, FIRST_BATTLE.id)).toBe(true)

    await enterWorld(page)
    await meetMonster(page)
    await waitForPlayerTurn(page)
    expect(await isPopupShown(page, FIRST_BATTLE)).toBe(false)

    await resetTutorials(page)
    await enterWorld(page)
    await meetMonster(page)
    await eventually.poll(() => isPopupShown(page, FIRST_BATTLE)).toBe(true)
  })

  test('no one takes a turn until the player closes the first battle popup', async ({ page }) => {
    await meetMonster(page)
    // The monster moves first, and its attack is the first thing the fight says after its opening line
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      scene.battle = {
        ...scene.battle,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        enemySquad: scene.battle.enemySquad.map((c: any) => ({
          ...c,
          stats: { ...c.stats, speed: 999 },
        })),
      }
    })
    const message = () =>
      page.evaluate(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        () => (window as any).game.scene.getScene('BattleScene').hud.messageText.text as string,
      )
    await eventually.poll(() => isPopupShown(page, FIRST_BATTLE)).toBe(true)

    // A fight that does not wait for the popup has the monster's attack over in under 4 seconds
    await letGameRun(page, 6000)
    expect(await isPopupShown(page, FIRST_BATTLE)).toBe(true)
    expect(await message()).toBe('A wild monster appeared!')
    expect((await getBattleState(page)).phase).toBe('intro')

    await dismiss(page)
    await eventually.poll(message).toContain('Mad Cheeks')
  })

  test('every tutorial popup shows its words from tutorials.json where the file says', async ({
    page,
  }) => {
    const titleHeights = { top: [] as number[], center: [] as number[], bottom: [] as number[] }
    for (const tutorial of TUTORIALS) {
      await page.evaluate((trigger) => {
        const { TutorialSystem } = window.__TEST_EXPORTS__!
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        void TutorialSystem.checkAndShowTutorial(world, trigger)
      }, tutorial.trigger)
      await eventually
        .poll(async () => (await drawnTexts(page, 'WorldScene')).map((t) => t.text))
        .toEqual(expect.arrayContaining([tutorial.title, tutorial.message]))
      const title = (await drawnTexts(page, 'WorldScene')).find((t) => t.text === tutorial.title)!
      titleHeights[tutorial.position].push(title.y)
      await dismiss(page)
      await eventually.poll(() => isPopupShown(page, tutorial, 'WorldScene')).toBe(false)
    }
    expect(Math.max(...titleHeights.top)).toBeLessThan(Math.min(...titleHeights.center))
    expect(Math.max(...titleHeights.center)).toBeLessThan(Math.min(...titleHeights.bottom))
  })

  test('first catch popup stays until the player closes it, and only then counts as seen', async ({
    page,
  }) => {
    await startFirstBattle(page)
    expect(await throwCapsule(page, 0)).toContain('Caught')
    await eventually.poll(() => isPopupShown(page, FIRST_CAPTURE)).toBe(true)

    // A fight that does not wait for the popup is over, and the popup with it, in under 5 seconds
    await letGameRun(page, 6000)
    expect(await isPopupShown(page, FIRST_CAPTURE)).toBe(true)
    expect(await isTutorialComplete(page, FIRST_CAPTURE.id)).toBe(false)

    await dismiss(page)
    await eventually.poll(() => isTutorialComplete(page, FIRST_CAPTURE.id)).toBe(true)
    await waitForScene(page, 'WorldScene')
  })

  test('a throw that a healthy monster breaks free from catches it once weakened', async ({
    page,
  }) => {
    await page.evaluate(() => {
      const { GameStateManager } = window.__TEST_EXPORTS__!
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      const state = GameStateManager.getGameState(world)
      // Before a save's first catch every throw succeeds
      GameStateManager.setGameState(world, {
        ...state,
        achievementStats: { ...state.achievementStats, monstersCaptured: 1 },
      })
    })
    await startFirstBattle(page)
    // A basic capsule catches this monster 1 time in 20 at full health, and
    // more than 4 times in 10 once it is below half
    const roll = 0.3
    expect(await throwCapsule(page, roll)).toContain('broke free')
    await wearDownEnemy(page)
    expect(await throwCapsule(page, roll)).toContain('Caught')
  })
})

test.describe('Capture hint', () => {
  test.beforeEach(({ page }) => startNewGame(page))

  test('capture hint appears when enemy HP drops below 50%', async ({ page }) => {
    await startFirstBattle(page)
    await waitForPlayerTurn(page)
    // A hit always takes at least 1 health, so a party with no attack power takes exactly 1
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const set = (c: any) => {
        const change = c.isPlayer ? { attack: 0 } : { currentHp: c.stats.maxHp / 2 + 1 }
        return { ...c, stats: { ...c.stats, ...change } }
      }
      const { playerSquad, enemySquad, turnOrder } = scene.battle
      scene.battle = {
        ...scene.battle,
        playerSquad: playerSquad.map(set),
        enemySquad: enemySquad.map(set),
        turnOrder: turnOrder.map(set),
      }
    })

    await attack(page)
    expect(await enemyHealthPercent(page)).toBe(50)
    expect(await isCaptureHintVisible(page)).toBe(false)

    await attack(page)
    expect(await enemyHealthPercent(page)).toBe(49)
    expect(await isCaptureHintVisible(page)).toBe(true)
  })

  test('capture hint only shows once per battle', async ({ page }) => {
    await startFirstBattle(page)
    await wearDownEnemy(page)
    expect(await isCaptureHintVisible(page)).toBe(true)
    await dismiss(page)
    await eventually.poll(() => isCaptureHintVisible(page)).toBe(false)

    await attack(page)
    expect(await enemyHealthPercent(page)).toBeGreaterThan(0)
    expect(await isCaptureHintVisible(page)).toBe(false)
  })

  test('capture hint keeps showing after the first battle, until a monster has been caught', async ({
    page,
  }) => {
    await markTutorialComplete(page, FIRST_BATTLE.id)
    await enterWorld(page)
    await meetMonster(page)
    await wearDownEnemy(page)
    expect(await isCaptureHintVisible(page)).toBe(true)

    await markTutorialComplete(page, FIRST_CAPTURE.id)
    await enterWorld(page)
    await meetMonster(page)
    await wearDownEnemy(page)
    expect(await isCaptureHintVisible(page)).toBe(false)
  })

  test('capture hint highlights the Capture button and no other, until dismissed', async ({
    page,
  }) => {
    await startFirstBattle(page)
    await wearDownEnemy(page)

    expect(await isCaptureButtonHighlighted(page)).toBe(true)
    // The glow redraws every frame, so the next ring drawn is the one on screen
    const ring = await page.evaluate(
      () =>
        new Promise<{ x: number; y: number; right: number; bottom: number }>((resolve) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const glow = (window as any).game.scene.getScene('BattleScene').hud.highlightGraphics
          const draw = glow.strokeRoundedRect
          glow.strokeRoundedRect = (x: number, y: number, w: number, h: number, radius: number) => {
            resolve({ x, y, right: x + w, bottom: y + h })
            return draw.call(glow, x, y, w, h, radius)
          }
        }),
    )
    const inside = (await drawnTexts(page)).filter(
      (t) => t.x > ring.x && t.x < ring.right && t.y > ring.y && t.y < ring.bottom,
    )
    expect(inside.map((t) => t.text)).toEqual(['Capture'])

    await dismiss(page)
    await eventually.poll(() => isCaptureButtonHighlighted(page)).toBe(false)
  })

  test('capture hint points down at the Capture button and closes by itself after 8 seconds', async ({
    page,
  }) => {
    await startFirstBattle(page)
    // Game time the hint is up for, counted from before the hit that brings it, and
    // no further than 10 seconds so that a hint left open is reported
    const timeShown = page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const scene = (window as any).game.scene.getScene('BattleScene')
          let shown = 0
          scene.events.on('update', (_time: number, delta: number) => {
            if (scene.activeTooltip && shown < 10_000) shown += delta
            else if (shown > 0) resolve(shown)
          })
        }),
    )
    await wearDownEnemy(page)

    const texts = await drawnTexts(page)
    expect(texts.map((t) => t.text)).toContain(HINT)
    const hint = texts.find((t) => t.text === HINT)!
    const button = texts.find((t) => t.text === 'Capture')!
    const arrows = await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parts: any[] = (window as any).game.scene.getScene('BattleScene').activeTooltip
        .container.list
      // The arrow is the one part drawn pointing up and turned to face its target
      return parts
        .filter((o) => o.type === 'Graphics' && o.angle !== 0)
        .map(({ x, y, angle }) => ({ x, y, angle: Math.abs(angle) }))
    })
    expect(arrows).toEqual([{ x: expect.any(Number), y: expect.any(Number), angle: 180 }])
    expect(Math.abs(arrows[0].x - button.x)).toBeLessThan(5)
    expect(hint.y).toBeLessThan(arrows[0].y)
    expect(arrows[0].y).toBeLessThan(button.y)

    // 8 seconds and a short fade
    expect(await timeShown).toBeGreaterThan(8000)
    expect(await timeShown).toBeLessThan(9000)
  })
})

test.describe('Battle Command System', () => {
  test.beforeEach(async ({ page }) => {
    await startNewGame(page)
    await startFirstBattle(page)
    await waitForPlayerTurn(page)
  })

  test('all battle commands are present in HUD', async ({ page }) => {
    const texts = (await drawnTexts(page)).map((t) => t.text)
    expect(texts).toEqual(expect.arrayContaining(COMMAND_GRID.flat()))
  })

  test('command button positions form 2x3 grid', async ({ page }) => {
    const labels = (await drawnTexts(page)).filter((t) => COMMAND_GRID.flat().includes(t.text))
    const rows = [...new Set(labels.map((t) => t.y))].sort((a, b) => a - b)
    expect(
      rows.map((y) =>
        labels
          .filter((t) => t.y === y)
          .sort((a, b) => a.x - b.x)
          .map((t) => t.text),
      ),
    ).toEqual(COMMAND_GRID)
  })

  test('BattleHUD getButtonPosition returns correct coordinates for capture', async ({ page }) => {
    const position = await page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).game.scene.getScene('BattleScene').hud.getButtonPosition('capture'),
    )
    const label = (await drawnTexts(page)).find((t) => t.text === 'Capture')!
    expect(Math.abs(position.x - label.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(position.y - label.y)).toBeLessThanOrEqual(1)

    await clickCanvas(page, position.x, position.y)
    await eventually
      .poll(async () => (await drawnTexts(page)).map((t) => t.text))
      .toContain('Capture Capsule')
  })
})
