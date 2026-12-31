import { test, expect, type Page } from '@playwright/test'
import { setFightSpeed, startFullTeamFight } from './game-helpers'

/**
 * Intent: in a window of any size, no fighter shows a line of its picture's other side at its edge.
 * Source: a bug where an edge on the middle of a screen pixel did so, such as the top of a monster's
 * head under its feet, once the game drew at the window's own size.
 */

// Drawing without a graphics card never reads past a picture's edge, so this asks for the real one.
test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl'] },
})

/**
 * How many of a fighter's pixels show no color their part of the picture file has, for each fighter
 * with any. Draws each alone, at eight places a unit apart.
 */
async function strayPixels(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { gl } = game.renderer
    const { width, height } = game.canvas
    const perUnit = width / 1280
    const battle = game.scene.getScene('BattleScene')
    const fighters: Phaser.GameObjects.Sprite[] = [...battle.playerSprites, ...battle.enemySprites]
    battle.children.list.forEach((object: Phaser.GameObjects.Sprite) => object.setVisible(false))

    const screen = new Uint8Array(width * height * 4)
    const countStray = (fighter: Phaser.GameObjects.Sprite, step: number): number => {
      const { frame, flipX, scaleX, scaleY, x, y } = fighter
      fighter.setPosition(Math.round(x) + step, Math.round(y) + step)
      const { left, top } = fighter.getBounds()
      game.renderer.preRender()
      game.scene.render(game.renderer)
      game.renderer.flush()
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, screen)
      game.renderer.postRender()
      fighter.setPosition(x, y)

      const { cutX, cutY, cutWidth, cutHeight } = frame
      const file = Object.assign(document.createElement('canvas'), {
        width: cutWidth,
        height: cutHeight,
      })
      const context = file.getContext('2d')!
      context.drawImage(frame.source.image as HTMLImageElement, -cutX, -cutY)
      const { data } = context.getImageData(0, 0, cutWidth, cutHeight)

      /** The file's color on black, as the screen shows it. */
      const isColorAt = (column: number, row: number, at: number): boolean => {
        if (column < 0 || column >= cutWidth || row < 0 || row >= cutHeight) return false
        const own = (row * cutWidth + column) * 4
        return [0, 1, 2].every(
          (i) => Math.abs((data[own + i] * data[own + 3]) / 255 - screen[at + i]) <= 2,
        )
      }
      // Places in the window are rounded to whole units, and then to the screen's pixels
      const NEAR = [-1, 0, 1]
      let stray = 0
      for (let at = 0; at < screen.length; at += 4) {
        if (screen[at] + screen[at + 1] + screen[at + 2] === 0) continue
        const across = (((at / 4) % width) + 0.5) / perUnit
        // The screen is read from the bottom up
        const down = (height - Math.floor(at / 4 / width) - 0.5) / perUnit
        const fromLeft = Math.floor((across - left) / scaleX)
        const column = flipX ? cutWidth - 1 - fromLeft : fromLeft
        const row = Math.floor((down - top) / scaleY)
        if (!NEAR.some((x) => NEAR.some((y) => isColorAt(column + x, row + y, at)))) stray++
      }
      return stray
    }

    const found: Record<string, number> = {}
    for (const fighter of fighters) {
      fighter.setVisible(true)
      const stray = [0, 1, 2, 3, 4, 5, 6, 7].reduce(
        (sum, step) => sum + countStray(fighter, step),
        0,
      )
      fighter.setVisible(false)
      if (stray > 0) found[fighter.texture.key] = stray
    }
    return found
  })
}

test('a fight draws its fighters without stray lines at their edges', async ({ page }) => {
  await startFullTeamFight(page, 0, { wild: ['magmawyrm', 'plant-grower'] })
  await setFightSpeed(page, 0)
  expect(await strayPixels(page)).toEqual({})
})
