import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  contrasts,
  enterArea,
  markTutorialComplete,
  sceneBoxes,
  startNewGame,
} from './game-helpers'

/**
 * Intent: a player can see everything the map holds, such as every wall and stalagmite in Crystal
 * Caves. Source: a bug where the map drawing had no picture for either, so what stops the monsters
 * there looked like empty floor.
 */

// Starting a game takes most of a minute on a busy computer
test.slow()

const AREAS: { areaId: string }[] = JSON.parse(
  readFileSync('public/assets/data/areas.json', 'utf8'),
)

interface MapReading {
  /** How many squares hold each kind of thing, by the generator's number for it. */
  readonly held: Record<number, number>
  /** How many of them look like bare floor, which is one flat color. */
  readonly bare: Record<number, number>
}

async function readMap(page: Page): Promise<MapReading> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        const { width: columns, height: rows, objectLayer } = world.lastGeneratedMap
        const { width, height } = world.physics.world.bounds
        const side = width / columns
        const parts = [world.proceduralMapGraphics, ...world.decorationSprites].sort(
          (a, b) => a.depth - b.depth,
        )
        const picture = world.make.renderTexture({ width, height }, false).draw(parts)
        picture.snapshot((image: HTMLImageElement) => {
          picture.destroy()
          const context = Object.assign(document.createElement('canvas'), {
            width,
            height,
          }).getContext('2d')!
          context.drawImage(image, 0, 0)

          const isBare = (column: number, row: number): boolean => {
            const square = context.getImageData(column * side, row * side, side, side)
            const colors = new Uint32Array(square.data.buffer)
            return colors.every((color) => color === colors[0])
          }
          const held: Record<number, number> = {}
          const bare: Record<number, number> = {}
          for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
              const kind = objectLayer[row * columns + column]
              if (kind < 0) continue
              held[kind] = (held[kind] ?? 0) + 1
              if (isBare(column, row)) bare[kind] = (bare[kind] ?? 0) + 1
            }
          }
          resolve({ held, bare })
        })
      }),
  )
}

test('every area shows everything its map holds', async ({ page }) => {
  const [WALL, OTHER_WALL, STALAGMITE] = [13, 14, 30]
  await startNewGame(page)
  await clearMonsters(page)
  for (const { areaId } of AREAS) {
    await enterArea(page, areaId)
    const { held, bare } = await readMap(page)
    expect.soft(bare, `squares that look empty in ${areaId}`).toEqual({})
    if (areaId !== 'crystal-caves') continue
    for (const kind of [WALL, OTHER_WALL, STALAGMITE]) {
      expect.soft(held[kind], `squares of kind ${kind} in ${areaId}`).toBeGreaterThan(0)
    }
  }
})

test('the quest line can be read over the wall of the caves', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  // The tip a first visit opens lies over the map and dims it
  await markTutorialComplete(page, 'tutorial-first-area-transition')
  await enterArea(page, 'crystal-caves')
  const zoomed = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { cameras, player } = (window as any).game.scene.getScene('WorldScene')
    player.sprite.body.reset(200, 100)
    cameras.main.resetFX().centerOn(200, 100)
    const { centerX, centerY, zoom } = cameras.main
    return { centerX, centerY, zoom }
  })
  const line = (await sceneBoxes(page, 'WorldScene')).find(({ text }) =>
    text.endsWith('No active quests'),
  )
  const PICTURE_WIDTH = 17 // of the clipboard before the letters
  const inWindow = (place: number, middle: number): number =>
    middle + (place - middle) * zoomed.zoom
  const letters = {
    text: line!.text,
    left: inWindow(line!.left + PICTURE_WIDTH, zoomed.centerX),
    right: inWindow(line!.right, zoomed.centerX),
    top: inWindow(line!.top, zoomed.centerY),
    bottom: inWindow(line!.bottom, zoomed.centerY),
  }
  await expect.poll(async () => (await contrasts(page, [letters]))[0]).toBeGreaterThan(3)
})
