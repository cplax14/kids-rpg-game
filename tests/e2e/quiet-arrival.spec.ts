import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { startNewGame } from './game-helpers'

/**
 * Intent: walking into an area gives the player a moment to look around: no monster starts close
 * enough to open a fight or give chase the moment the map appears.
 * Source: a bug where monsters outside the village could start beside the hero, so a fight opened
 * before the player could read the area's first tip.
 */

// These maps are drawn without a graphics card.
test.slow()

interface Spot {
  readonly x: number
  readonly y: number
}

const AREAS: {
  areaId: string
  transitions: { targetAreaId: string; targetPosition: Spot }[]
}[] = JSON.parse(readFileSync('public/assets/data/areas.json', 'utf8'))

test('no monster starts near a hero who walks into an area', async ({ page }) => {
  await startNewGame(page)
  for (const { areaId: from, transitions } of AREAS) {
    for (const { targetAreaId: areaId, targetPosition: spawnPosition } of transitions) {
      const monsters = await page.evaluate(
        (arrival) =>
          new Promise<Spot[]>((resolve) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const world = (window as any).game.scene.getScene('WorldScene')
            // Read in the create event, before any monster has taken a step
            world.events.once('create', () =>
              resolve(
                world.roamingMonsters.map(({ sprite: { x, y } }: { sprite: Spot }) => ({ x, y })),
              ),
            )
            world.scene.start('WorldScene', { newGame: false, ...arrival })
          }),
        { areaId, spawnPosition },
      )
      const arrival = `from ${from} into ${areaId}`
      expect(monsters.length, `monsters met ${arrival}`).toBeGreaterThan(0)
      const nearest = Math.min(
        ...monsters.map(({ x, y }) => Math.hypot(x - spawnPosition.x, y - spawnPosition.y)),
      )
      // A monster notices the hero from 128 away and walks 50 a second, so 278 keeps one off for 3 seconds
      expect(nearest, `nearest monster ${arrival}`).toBeGreaterThan(278)
    }
  }
})
