import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { waitForScene, clickCanvas, enterWorld } from './game-helpers'

// Intent: low-level enemies roam the grass outside the central village, in a new game, an older
// save and on returning, so a new player can build a roster before Whispering Forest. They stay out
// of the square and never spawn on the player or by the south exit.

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Roamer {
  readonly level: number
  readonly x: number
  readonly y: number
}

// The drawn cobblestone square, tiles 8 to 21, in pixels
const SQUARE = { min: 8 * 32, max: 22 * 32 }
const inSquare = (p: { x: number; y: number }): boolean =>
  p.x >= SQUARE.min && p.x < SQUARE.max && p.y >= SQUARE.min && p.y < SQUARE.max

async function openTitle(page: Page): Promise<void> {
  await page.goto('/')
  // The first load fetches every asset, which can take a long while on a busy machine, so this
  // wait ends only with the test's own limit
  await page.waitForFunction(() => (window as any).game?.scene?.isActive('TitleScene') === true, undefined, {
    timeout: 0,
  })
  await page.waitForTimeout(900)
}

async function startNewGame(page: Page): Promise<void> {
  await openTitle(page)
  await clickCanvas(page, 640, 300) // New Game
  await waitForScene(page, 'WorldScene')
}

async function readWorld(page: Page): Promise<{ area: string; player: { x: number; y: number }; roaming: Roamer[] }> {
  return page.evaluate(() => {
    const scene = (window as any).game.scene.getScene('WorldScene')
    return {
      area: scene.currentAreaId,
      player: { x: scene.player.sprite.x, y: scene.player.sprite.y },
      roaming: scene.roamingMonsters.map((m: any) => ({ level: m.level, x: m.sprite.x, y: m.sprite.y })),
    }
  })
}

async function expectVillageMonsters(page: Page): Promise<void> {
  const world = await readWorld(page)
  expect(world.area).toBe('sunlit-village')
  expect(world.roaming.length).toBeGreaterThan(0)
  for (const m of world.roaming) {
    expect(m.level).toBeLessThanOrEqual(3)
    expect(inSquare(m)).toBe(false)
  }
}

test('a new game has low-level monsters roaming the village grass, none in the square', async ({ page }) => {
  await startNewGame(page)
  await expectVillageMonsters(page)
})

test('a save from before roaming monsters has them in the village', async ({ page }) => {
  const save = JSON.parse(readFileSync('tests/e2e/fixtures/pre-roaming-save.json', 'utf8'))
  await page.addInitScript((entries: Record<string, string>) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
  }, save)
  await openTitle(page)
  await clickCanvas(page, 640, 370) // Continue
  await page.waitForTimeout(500)
  await clickCanvas(page, 600, 260) // Slot 1
  await waitForScene(page, 'WorldScene')
  await expectVillageMonsters(page)
})

test('the village has monsters again after a trip to Whispering Forest', async ({ page }) => {
  await startNewGame(page)
  await page.evaluate(() => {
    const scene = (window as any).game.scene.getScene('WorldScene')
    // Turn back as soon as the forest is built, before a forest monster can reach the player
    scene.events.once('create', () => {
      scene.handleTransition(scene.currentArea.transitions.find((t: any) => t.targetAreaId === 'sunlit-village'))
    })
    scene.handleTransition(scene.currentArea.transitions[0])
  })
  await page.waitForFunction(() => {
    const scene = (window as any).game.scene.getScene('WorldScene')
    return scene.currentAreaId === 'sunlit-village' && !scene.transitionInProgress
  })
  await expectVillageMonsters(page)
})

test('monsters never spawn near a player returning from a fight, or by the south exit', async ({ page }) => {
  await startNewGame(page)
  // A spot in the west grass, handed back the way the battle screen hands back the player's position
  const spot = { x: 144, y: 400 }
  for (let round = 0; round < 8; round++) {
    // Read in the create event, before any monster has taken a step
    const spawned = await page.evaluate(
      (spawnPosition) =>
        new Promise<Roamer[]>((resolve) => {
          const scene = (window as any).game.scene.getScene('WorldScene')
          scene.events.once('create', () =>
            resolve(scene.roamingMonsters.map((m: any) => ({ level: m.level, x: m.sprite.x, y: m.sprite.y }))),
          )
          scene.scene.restart({ newGame: false, areaId: 'sunlit-village', spawnPosition })
        }),
      spot,
    )
    expect(spawned.length).toBeGreaterThan(0)
    for (const m of spawned) {
      // Four tiles: the distance at which a monster notices the player
      expect(Math.hypot(m.x - spot.x, m.y - spot.y)).toBeGreaterThan(128)
      // The exit spans x 352 to 608 from y 800 down
      const toExit = Math.hypot(Math.max(352 - m.x, 0, m.x - 608), Math.max(800 - m.y, 0))
      expect(toExit).toBeGreaterThan(128)
    }
  }
})

// Intent: monsters walk and chase in every direction, bob as they go, and stay out of the square.
// Source: a bug where the bob held each monster at the height it started at, so none could walk up
// or down, or reach a player above or below it.
test('village monsters walk up and down as well as sideways, bobbing, and never enter the square', async ({
  page,
}) => {
  await startNewGame(page)
  // Every drawn frame of ten seconds of game time
  const walks = await page.evaluate(
    (square) =>
      new Promise<{ sideways: number; upDown: number; bob: number; enteredSquare: boolean }[]>(
        (resolve) => {
          const game = (window as any).game
          const scene = game.scene.getScene('WorldScene')
          const range = (values: number[]): number => Math.max(...values) - Math.min(...values)
          const seen = scene.roamingMonsters.map(({ sprite }: any) => ({
            sprite,
            x: [] as number[],
            y: [] as number[],
            // The top of the picture, measured from the body that bumps into things
            lift: [] as number[],
          }))
          const since = scene.time.now
          const look = (): void => {
            for (const { sprite, x, y, lift } of seen) {
              x.push(sprite.x)
              y.push(sprite.y)
              lift.push(sprite.body.y - sprite.getBounds().y)
            }
            if (scene.time.now - since < 10_000) return
            game.events.off('postrender', look)
            const inside = (at: number): boolean => at >= square.min && at < square.max
            resolve(
              seen.map(({ x, y, lift }: { x: number[]; y: number[]; lift: number[] }) => ({
                sideways: range(x),
                upDown: range(y),
                bob: range(lift),
                enteredSquare: x.some((at, frame) => inside(at) && inside(y[frame])),
              })),
            )
          }
          game.events.on('postrender', look)
        },
      ),
    SQUARE,
  )
  // A monster walks 50 px a second and turns every two to four seconds
  expect(Math.max(...walks.map(({ upDown }) => upDown))).toBeGreaterThan(50)
  expect(Math.max(...walks.map(({ sideways }) => sideways))).toBeGreaterThan(50)
  for (const { bob, enteredSquare } of walks) {
    expect(bob).toBeGreaterThan(2)
    expect(enteredSquare).toBe(false)
  }
})

test('a chasing monster stops at each side of the square, and fights only once the player is in the grass', async ({
  page,
}) => {
  await startNewGame(page)
  const middle = (SQUARE.min + SQUARE.max) / 2
  const sides = [
    { side: 'north', axis: 'y', edge: SQUARE.min, out: -1 },
    { side: 'south', axis: 'y', edge: SQUARE.max, out: 1 },
    { side: 'west', axis: 'x', edge: SQUARE.min, out: -1 },
    { side: 'east', axis: 'x', edge: SQUARE.max, out: 1 },
  ] as const

  for (const { side, axis, edge, out } of sides) {
    /** A spot on the line out of the square through the middle of this side. */
    const spot = (beyond: number): { x: number; y: number } => ({
      x: middle,
      y: middle,
      [axis]: edge + out * beyond,
    })
    await page.evaluate(
      ({ monster, player }) => {
        const scene = (window as any).game.scene.getScene('WorldScene')
        const [chaser, ...others] = scene.roamingMonsters
        for (const other of others) other.destroy()
        scene.roamingMonsters = [chaser]
        chaser.sprite.body.reset(monster.x, monster.y)
        scene.player.sprite.body.reset(player.x, player.y)
      },
      { monster: spot(56), player: spot(-40) },
    )
    // Two seconds of game time, long enough to cover the 44 px to the square several times over
    const since = await page.evaluate(
      () => (window as any).game.scene.getScene('WorldScene').time.now as number,
    )
    // A fight also ends the wait: it stops the world's clock, and the assertion below reports it
    await page.waitForFunction((from) => {
      const game = (window as any).game
      return (
        game.scene.isActive('BattleScene') ||
        game.scene.getScene('WorldScene').time.now - from > 2000
      )
    }, since)

    expect(
      await page.evaluate(() => (window as any).game.scene.isActive('BattleScene')),
      side,
    ).toBe(false)
    const [held] = (await readWorld(page)).roaming
    const beyond = (held[axis] - edge) * out
    expect(beyond, `${side}: it came closer`).toBeLessThan(20)
    expect(beyond, `${side}: it stayed out`).toBeGreaterThan(0)

    await page.evaluate(
      ({ x, y }) =>
        (window as any).game.scene.getScene('WorldScene').player.sprite.body.reset(x, y),
      spot(8),
    )
    await waitForScene(page, 'BattleScene')
    await enterWorld(page)
  }
})

// Intent: village fights reload the village, and the one-time area tip with its warning about
// stronger monsters still waits for the first trip out of it.
test('the Exploring New Areas tip waits for Whispering Forest', async ({ page }) => {
  await startNewGame(page)
  // Runs in the page, so it cannot call anything declared out here
  const tipOnScreen = (): boolean => {
    const shows = (objects: any[]): boolean =>
      objects.some((o) => o.text === 'Exploring New Areas' || (o.list !== undefined && shows(o.list)))
    return shows((window as any).game.scene.getScene('WorldScene').children.list)
  }

  // Back in the village the way the battle screen returns the player
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const scene = (window as any).game.scene.getScene('WorldScene')
        scene.events.once('create', () => scene.time.delayedCall(600, resolve))
        scene.scene.restart({ newGame: false, areaId: 'sunlit-village' })
      }),
  )
  expect(await page.evaluate(tipOnScreen)).toBe(false)

  await page.evaluate(() => {
    const scene = (window as any).game.scene.getScene('WorldScene')
    scene.handleTransition(scene.currentArea.transitions[0])
  })
  await page.waitForFunction(tipOnScreen)
})
