import { test, expect, type Page } from '@playwright/test'
import { startNewGame } from './game-helpers'

/**
 * Intent: a click or a tap on the minus of the map's Your Quest panel folds the panel, and the plus
 * opens it again. Folded, its tab counts the finished steps.
 * Source: a bug where the map's zoom carried the button's click area past the window's right edge,
 * and the accepted plan for folding the map's quest windows.
 */

interface Panel {
  readonly title: string
  readonly sign: string
  readonly steps: string[]
  /** How many lines through finished steps show. */
  readonly crossedOut: number
  /** Whether the panel's dark sheet lies over most of the map where the steps go. */
  readonly coversMap: boolean
}

/**
 * Reads what the panel shows from one drawn frame, once the map has faded in. A finished step makes
 * the panel's sheet flash, which lets the map through, so it waits for that to end too.
 */
async function readPanel(page: Page): Promise<Panel> {
  return page.evaluate(
    () =>
      new Promise<Panel>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        const { cameras, guidanceHUD, tweens } = game.scene.getScene('WorldScene')
        const shown = <T extends { visible: boolean }>(parts: Iterable<T>): T[] =>
          [...parts].filter(({ visible }) => visible)
        const read = (): void => {
          if (cameras.main.fadeEffect.isRunning) return
          if (tweens.isTweening(guidanceHUD.background)) return
          game.events.off('prerender', read)
          const stepTexts: Phaser.GameObjects.Text[] = shown(guidanceHUD.stepTexts)
          const panel = {
            title: guidanceHUD.headerText.text,
            sign: guidanceHUD.collapseButton.text,
            steps: stepTexts.map(({ text }) => text),
            crossedOut: shown(guidanceHUD.strikethroughLines.values()).length,
          }
          // Where the steps go in the window, below the title row, in the picture's own pixels
          const [x, y, width, height] = [806, 100, 450, 280].map((place) =>
            Math.round((place * game.canvas.width) / 1280),
          )
          game.renderer.snapshotArea(x, y, width, height, (picture: HTMLImageElement) => {
            const canvas = document.createElement('canvas')
            canvas.width = picture.width
            canvas.height = picture.height
            const context = canvas.getContext('2d')!
            context.drawImage(picture, 0, 0)
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
            let dark = 0
            // The sheet is a dark blue. The village's grass, paths and stones have more green.
            for (let i = 0; i < data.length; i += 4) if (data[i + 2] > data[i + 1]) dark++
            resolve({ ...panel, coversMap: dark > data.length / 4 / 2 })
          })
        }
        game.events.on('prerender', read)
      }),
  )
}

const FOLDED: Panel = { title: '0/8', sign: '+', steps: [], crossedOut: 0, coversMap: false }

/** The middle of the drawn minus or plus, on the page. */
async function signPlace(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { cameras, guidanceHUD } = game.scene.getScene('WorldScene')
    const { centerX, centerY, zoom } = cameras.main
    const sign = guidanceHUD.collapseButton.getBounds()
    const canvas = game.canvas.getBoundingClientRect()
    // The camera enlarges around its middle, and the page fits the game's 1280 across into itself
    const scale = canvas.width / 1280
    return {
      x: canvas.left + (centerX + (sign.centerX - centerX) * zoom) * scale,
      y: canvas.top + (centerY + (sign.centerY - centerY) * zoom) * scale,
    }
  })
}

async function clickSign(page: Page): Promise<void> {
  const { x, y } = await signPlace(page)
  await page.mouse.click(x, y)
}

test('a click on the minus folds the panel and a click on the plus opens it', async ({ page }) => {
  await startNewGame(page)
  const open = await readPanel(page)
  expect(open).toMatchObject({ sign: '−', coversMap: true })
  expect(open.steps).toContain('1. Talk to villagers (Press E)')

  await clickSign(page)
  expect(await readPanel(page)).toEqual(FOLDED)

  await clickSign(page)
  expect(await readPanel(page)).toEqual(open)
})

test('a step finished while the panel is folded shows only once it opens', async ({ page }) => {
  await startNewGame(page)
  await readPanel(page) // The button takes clicks from the first drawn frame on
  await clickSign(page)
  await page.keyboard.press('F5') // Saves, which is one of the steps
  await page.waitForFunction(
    () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).game.scene.getScene('WorldScene').guidanceHUD.strikethroughLines.size === 1,
  )
  expect(await readPanel(page)).toEqual({ ...FOLDED, title: '1/8' })

  await clickSign(page)
  expect(await readPanel(page)).toMatchObject({ sign: '−', crossedOut: 1, coversMap: true })
})

test.describe('on a phone-sized touch screen', () => {
  test.use({ hasTouch: true })

  test('a tap a little beside the minus folds the panel and one beside the plus opens it', async ({
    page,
  }) => {
    await startNewGame(page)
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForFunction(
      () => document.querySelector('canvas')!.getBoundingClientRect().height <= 390,
    )
    const open = await readPanel(page)
    const { x, y } = await signPlace(page)
    // A fingertip covers about 24 pixels here, and the sign is 9 wide
    await page.touchscreen.tap(x - 12, y)
    expect(await readPanel(page)).toEqual(FOLDED)
    await page.touchscreen.tap(x + 12, y)
    expect(await readPanel(page)).toEqual(open)
  })
})
