import { devices, test, expect } from '@playwright/test'
import { startNewGame } from './game-helpers'

/**
 * Intent: on a phone's sharp screen, a finger resting near the middle of the direction pad leaves the
 * hero standing, and one on an arrow walks the hero that way.
 * Source: drawing the game in the screen's own pixels makes its picture larger on a phone. The pad
 * measured the still part around its middle in that picture's pixels, so the part would shrink.
 */

test.use({
  userAgent: devices['Pixel 7'].userAgent,
  hasTouch: true,
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 3,
})

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

test('the hero walks for a finger on an arrow, and stands for one near the middle', async ({
  page,
}) => {
  await startNewGame(page)
  const touch = await page.context().newCDPSession(page)

  /** How far the hero gets, while a finger rests this far right of the pad's middle, in game units. */
  const walkedRight = async (fingerRight: number): Promise<number> => {
    const finger = await page.evaluate((fingerRight) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { inputSystem, cameras } = game.scene.getScene('WorldScene')
      const { centerX, centerY, zoom } = cameras.main
      const pad = inputSystem.dpad.container
      const canvas = game.canvas.getBoundingClientRect()
      const scale = canvas.width / 1280
      // The camera enlarges around its middle
      return {
        x: canvas.left + (centerX + (pad.x - centerX) * zoom + fingerRight) * scale,
        y: canvas.top + (centerY + (pad.y - centerY) * zoom) * scale,
      }
    }, fingerRight)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
    const walked = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { game } = window as any
          const hero = game.scene.getScene('WorldScene').player
          const start = hero.getPosition().x
          let steps = 0
          const count = (): void => {
            if (++steps < 20) return
            game.events.off('poststep', count)
            resolve(hero.getPosition().x - start)
          }
          game.events.on('poststep', count)
        }),
    )
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return walked
  }

  expect(await walkedRight(12), 'near the middle').toBe(0)
  expect(await walkedRight(45), 'on the right arrow').toBeGreaterThan(5)
})
