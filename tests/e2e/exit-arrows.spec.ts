import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  edgesOf,
  enterArea,
  luminance,
  markTutorialComplete,
  readFrame,
  startNewGame,
  type Area,
  type Color,
} from './game-helpers'

/**
 * Intent: at both exits of Crystal Caves a player can clearly see a white arrow pointing out, at
 * least as well as before the caves showed their brick wall. Source: two bugs. The arrow to
 * Volcanic Peak was drawn past the map's edge, and the brick swallowed the see-through arrow to
 * Whispering Forest.
 */

// Starting a game takes most of a minute on a busy computer
test.slow()

/** The west arrow's contrast with the bare floor, read before the brick was drawn there. */
const CONTRAST_BEFORE_THE_WALL = { brightest: 3.79, dimmest: 1.99 }
const GLOW = { brightest: 1, dimmest: 0.4 }

/** Shows an exit with every glow held at one strength, and where that exit is on the screen. */
async function lookAt(page: Page, targetAreaId: string, glow: number): Promise<Area> {
  const area = await page.evaluate(
    ([targetAreaId, glow]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      const { triggerBounds: exit } = world.currentArea.transitions.find(
        (transition: { targetAreaId: string }) => transition.targetAreaId === targetAreaId,
      )
      for (const tween of world.tweens.getTweens()) {
        for (const target of tween.targets) {
          if (!world.decorationSprites.includes(target)) continue
          tween.pause()
          target.setAlpha(glow)
        }
      }
      const { main } = world.cameras
      // From above, so that the list of first quests stays clear of the exit
      main.stopFollow().resetFX().centerOn(exit.x, exit.y)
      main.preRender()
      const { zoom, worldView } = main
      return {
        left: (exit.x - worldView.x) * zoom,
        right: (exit.x + exit.width - worldView.x) * zoom,
        top: (exit.y - worldView.y) * zoom,
        bottom: (exit.y + exit.height - worldView.y) * zoom,
      }
    },
    [targetAreaId, glow] as const,
  )
  return {
    left: Math.max(0, Math.round(area.left)),
    right: Math.min(1280, Math.round(area.right)),
    top: Math.round(area.top),
    bottom: Math.round(area.bottom),
  }
}

const isWhite = (color: Color): boolean => color.every((part) => part >= 250)

/** The lowest contrast of a white shape with the pixels that touch it. */
function contrastAround(colorAt: (x: number, y: number) => Color, shape: Area): number {
  const around: number[] = []
  for (let y = shape.top - 1; y <= shape.bottom; y++) {
    for (let x = Math.max(0, shape.left - 1); x <= Math.min(1279, shape.right); x++) {
      const touches = [-1, 0, 1].some((down) =>
        [-1, 0, 1].some((across) => isWhite(colorAt(x + across, y + down))),
      )
      if (touches && !isWhite(colorAt(x, y))) around.push(luminance(colorAt(x, y)))
    }
  }
  return (luminance([255, 255, 255]) + 0.05) / (Math.max(...around) + 0.05)
}

for (const { exit, targetAreaId, tip } of [
  { exit: 'west', targetAreaId: 'whispering-forest', tip: 'left' },
  { exit: 'east', targetAreaId: 'volcanic-peak', tip: 'right' },
] as const) {
  test(`the ${exit} exit of the caves shows a clear white arrow pointing out`, async ({ page }) => {
    await startNewGame(page)
    await clearMonsters(page)
    // The tip a first visit opens lies over the map and dims it
    await markTutorialComplete(page, 'tutorial-first-area-transition')
    await enterArea(page, 'crystal-caves')

    for (const moment of ['brightest', 'dimmest'] as const) {
      const place = await lookAt(page, targetAreaId, GLOW[moment])
      const colorAt = await readFrame(page)
      const arrow = edgesOf(colorAt, place, isWhite)
      const height = arrow.bottom - arrow.top
      // 14 by 20 on the map is 21 by 30 on the screen, less a pixel or two where a corner falls
      // between pixels
      expect(arrow.right - arrow.left, `the ${moment} arrow's width`).toBeGreaterThanOrEqual(19)
      expect(height, `the ${moment} arrow's height`).toBeGreaterThanOrEqual(27)

      const whiteIn = (x: number): number =>
        Array.from({ length: height }, (_, i) => colorAt(x, arrow.top + i)).filter(isWhite).length
      const outer = tip === 'left' ? arrow.left : arrow.right - 1
      const inner = tip === 'left' ? arrow.right - 1 : arrow.left
      expect(whiteIn(outer), `the ${moment} arrow points ${tip}`).toBeLessThan(whiteIn(inner) / 2)

      expect(
        contrastAround(colorAt, arrow),
        `the arrow's contrast at the glow's ${moment}`,
      ).toBeGreaterThanOrEqual(CONTRAST_BEFORE_THE_WALL[moment])
    }
  })
}
