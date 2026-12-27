import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { enterArea, overlaps, startNewGame, type Area } from './game-helpers'

/**
 * Intent: when a player enters an area, its name, such as Sunlit Village, shows at the top of the
 * window and fades. Source: a bug where the map's zoom carried the name above the window.
 */

const AREAS: { areaId: string; name: string }[] = JSON.parse(
  readFileSync('public/assets/data/areas.json', 'utf8'),
)
const QUESTS: { questId: string; objectives: { objectiveId: string }[] }[] = JSON.parse(
  readFileSync('public/assets/data/quests.json', 'utf8'),
)

interface ShownName {
  readonly text: string
  /** Where the name, the quest list and the milestones are in the window. */
  readonly box: Area
  readonly questList: Area
  readonly milestones: Area
  /** Solid pixels of the name that the window shows in another color, or not at all. */
  readonly hiddenPixels: number
}

/** Empties each area of monsters: one that starts on the player opens a fight, which hides the map. */
async function clearMonsters(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const clear = (): void => {
      world.roamingMonsters.forEach((monster: { destroy: () => void }) => monster.destroy())
      world.roamingMonsters = []
    }
    clear()
    world.events.on('create', clear)
  })
}

/**
 * Waits for the area, its name and any tip with this title to fade in fully, and reads the name from
 * that drawn frame.
 */
async function readShownName(page: Page, tipTitle?: string): Promise<ShownName> {
  return page.evaluate(
    (tipTitle) =>
      new Promise<ShownName>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const game = (window as any).game
        const world = game.scene.getScene('WorldScene')
        const inWindow = (object: Phaser.GameObjects.Text | Phaser.GameObjects.Container): Area => {
          const { left, right, top, bottom } = object.getBounds()
          const { centerX, centerY, zoom } = world.cameras.main
          return {
            left: centerX + (left - centerX) * zoom,
            right: centerX + (right - centerX) * zoom,
            top: centerY + (top - centerY) * zoom,
            bottom: centerY + (bottom - centerY) * zoom,
          }
        }
        const read = (): void => {
          const name: Phaser.GameObjects.Text = world.areaNameText
          const tip = world.children.list.find((object: Phaser.GameObjects.Container) =>
            object.list?.some((part) => (part as Phaser.GameObjects.Text).text === tipTitle),
          )
          if (tipTitle && tip?.alpha !== 1) return
          if (name.alpha < 1 || world.cameras.main.fadeEffect.isRunning) return
          game.events.off('postrender', read)
          const gl: WebGLRenderingContext = game.renderer.gl
          const { width, height } = game.canvas
          const screen = new Uint8Array(width * height * 4)
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, screen)

          const box = inWindow(name)
          const letters = name.context.getImageData(0, 0, name.width, name.height)
          let hiddenPixels = 0
          for (let i = 0; i < letters.data.length; i += 4) {
            if (letters.data[i + 3] < 255) continue
            const x = Math.round(box.left) + ((i / 4) % letters.width)
            // The screen is read from the bottom up
            const y = height - 1 - Math.round(box.top) - Math.floor(i / 4 / letters.width)
            const at = (y * width + x) * 4
            const isShown = [0, 1, 2].every(
              (color) => Math.abs(screen[at + color] - letters.data[i + color]) <= 2,
            )
            if (!isShown) hiddenPixels++
          }
          resolve({
            text: name.text,
            box,
            questList: inWindow(world.questTrackerHUD.container),
            milestones: inWindow(world.guidanceHUD.container),
            hiddenPixels,
          })
        }
        game.events.on('postrender', read)
      }),
    tipTitle,
  )
}

function expectAtTheTop({ text, box, hiddenPixels }: ShownName): void {
  expect.soft(hiddenPixels, `hidden pixels of ${text}`).toBe(0)
  expect.soft((box.left + box.right) / 2, `middle of ${text}`).toBeCloseTo(640, -1)
  // The first visit tip's box starts 90 from the top
  expect.soft(box.bottom, `bottom of ${text}`).toBeLessThan(90)
}

test('walking into the forest shows its name above the first visit tip, then fades it', async ({
  page,
}) => {
  await startNewGame(page)
  await clearMonsters(page)
  await page.keyboard.down('ArrowDown')
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('WorldScene').currentAreaId === 'whispering-forest',
  )
  await page.keyboard.up('ArrowDown')
  const shown = await readShownName(page, 'Exploring New Areas')

  expect(shown.text).toBe('Whispering Forest')
  expectAtTheTop(shown)
  await expect
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .poll(() =>
      page.evaluate(() => (window as any).game.scene.getScene('WorldScene').areaNameText.alpha),
    )
    .toBe(0)
})

test('every area shows its own name between a full quest list and the milestones', async ({
  page,
}) => {
  await startNewGame(page)
  await clearMonsters(page)
  await page.evaluate(
    (quests) => {
      const { GameStateManager, TutorialSystem } = window.__TEST_EXPORTS__!
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      // The first visit tip puts the milestones away
      TutorialSystem.markTutorialComplete('tutorial-first-area-transition')
      GameStateManager.setGameState(
        world,
        GameStateManager.updateActiveQuests(
          GameStateManager.getGameState(world),
          quests.map(({ questId, objectives }) => ({
            questId,
            status: 'active',
            objectiveProgress: Object.fromEntries(
              objectives.map(({ objectiveId }) => [objectiveId, 0]),
            ),
            acceptedAt: '2026-01-01T00:00:00.000Z',
            completedAt: null,
          })),
        ),
      )
    },
    // The list shows three at most. Exploring quests would leave it on entering their area.
    QUESTS.filter(({ questId }) =>
      ['fire-and-water', 'slime-slayer', 'herbal-helper'].includes(questId),
    ),
  )
  for (const { areaId, name } of AREAS) {
    await enterArea(page, areaId)
    const shown = await readShownName(page)
    expect(shown.text).toBe(name)
    expectAtTheTop(shown)
    expect.soft(overlaps(shown.box, shown.questList), `${name} over the quest list`).toBe(false)
    expect.soft(overlaps(shown.box, shown.milestones), `${name} over the milestones`).toBe(false)
  }
})
