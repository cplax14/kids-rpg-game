import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { waitForScene, clickCanvas } from './game-helpers'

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
  // The first load fetches every asset, which outlasts waitForScene's 15 s on a busy machine
  await page.waitForFunction(() => (window as any).game?.scene?.isActive('TitleScene') === true, undefined, {
    timeout: 40_000,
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

test('a chasing monster stops at the square, and fights only once the player is in the grass', async ({ page }) => {
  await startNewGame(page)

  // A monster's bob animation holds its height, so stand level with one west of the square
  await page.waitForFunction(
    ({ min, max }) => {
      const scene = (window as any).game.scene.getScene('WorldScene')
      const found = scene.roamingMonsters.find(
        (m: any) => m.sprite.y > min + 32 && m.sprite.y < max - 32 && m.sprite.x < min,
      )
      if (!found) {
        scene.scene.restart({ newGame: false, areaId: 'sunlit-village' })
        return false
      }
      found.sprite.x = min - 56
      scene.player.sprite.body.reset(min + 40, found.sprite.y - 6)
      ;(window as any).chaser = found
      return true
    },
    SQUARE,
    { polling: 500 },
  )
  // Two seconds of game time, long enough to cover the 44 px to the square several times over
  const since = await page.evaluate(() => (window as any).game.scene.getScene('WorldScene').time.now as number)
  // A fight also ends the wait: it stops the world's clock, and the assertion below reports it
  await page.waitForFunction((from) => {
    const game = (window as any).game
    return game.scene.isActive('BattleScene') || game.scene.getScene('WorldScene').time.now - from > 2000
  }, since)

  const held = await page.evaluate(() => ({
    x: (window as any).chaser.sprite.x as number,
    fighting: (window as any).game.scene.isActive('BattleScene') as boolean,
  }))
  expect(held.fighting).toBe(false)
  expect(held.x).toBeGreaterThan(SQUARE.min - 56) // it did chase
  expect(held.x).toBeLessThan(SQUARE.min)
  for (const m of (await readWorld(page)).roaming) expect(inSquare(m)).toBe(false)

  await page.evaluate((edge) => {
    const scene = (window as any).game.scene.getScene('WorldScene')
    scene.player.sprite.body.reset(edge - 8, scene.player.sprite.y)
  }, SQUARE.min)
  await waitForScene(page, 'BattleScene')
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
  // Checked every frame: a forest fight can close the world scene within a second of arriving
  await page.waitForFunction(tipOnScreen)
})
