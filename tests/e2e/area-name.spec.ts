import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { enterArea, startNewGame, type Area } from './game-helpers'

/**
 * Intent: when a player enters an area, its name, such as Sunlit Village, shows at the top of the
 * window and fades. Source: a bug where the map's zoom carried the name above the window.
 */

// The map is drawn without a graphics card, and loading the game takes most of the time.
test.slow()

const AREAS: { areaId: string; name: string }[] = JSON.parse(
  readFileSync('public/assets/data/areas.json', 'utf8'),
)
const QUESTS: { questId: string; objectives: { objectiveId: string }[] }[] = JSON.parse(
  readFileSync('public/assets/data/quests.json', 'utf8'),
)

interface ShownName {
  readonly text: string
  /** Where the name is in the window, and the edges of what is drawn beside and below it. */
  readonly box: Area
  readonly questListRight: number
  readonly milestonesLeft: number
  /** Not a number where the Village Guide is not. */
  readonly villageGuideTop: number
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
  // A panel's bounds leave out its drawn background, so its width comes from the game's own module
  const questListWidth = await page.evaluate<number>(
    `import('/src/ui/hud/QuestTrackerHUD.ts').then(({ TRACKER_WIDTH }) => TRACKER_WIDTH)`,
  )
  return page.evaluate(
    ({ tipTitle, questListWidth }) =>
      new Promise<ShownName>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const game = (window as any).game
        const world = game.scene.getScene('WorldScene')
        // The camera enlarges around its middle
        const windowX = (x: number): number => {
          const { centerX, zoom } = world.cameras.main
          return centerX + (x - centerX) * zoom
        }
        const windowY = (y: number): number => {
          const { centerY, zoom } = world.cameras.main
          return centerY + (y - centerY) * zoom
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

          const { left, right, top, bottom } = name.getBounds()
          const box = {
            left: windowX(left),
            right: windowX(right),
            top: windowY(top),
            bottom: windowY(bottom),
          }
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
          const villageGuide = world.children.list.find(
            (object: Phaser.GameObjects.Text) => object.text === 'Village Guide',
          )
          resolve({
            text: name.text,
            box,
            questListRight: windowX(world.questTrackerHUD.container.x + questListWidth),
            milestonesLeft: windowX(world.guidanceHUD.container.x),
            villageGuideTop: windowY(villageGuide?.getBounds().top - world.cameras.main.scrollY),
            hiddenPixels,
          })
        }
        game.events.on('postrender', read)
      }),
    { tipTitle, questListWidth },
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
  // From here the name has at most 2.5 seconds left. Its fade runs on the game's own clock, which falls
  // behind real time when frames are slow, so this waits on that clock.
  const alphaLater = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const world = (window as any).game.scene.getScene('WorldScene')
        world.tweens.addCounter({
          duration: 3000,
          onComplete: () => resolve(world.areaNameText.alpha),
        })
      }),
  )
  expect(alphaLater, 'the name still shows').toBe(0)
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
    expect.soft(shown.box.left, `${name} and the quest list`).toBeGreaterThan(shown.questListRight)
    expect.soft(shown.box.right, `${name} and the milestones`).toBeLessThan(shown.milestonesLeft)
    if (areaId === 'sunlit-village') {
      expect.soft(shown.box.bottom, `${name} and Village Guide`).toBeLessThan(shown.villageGuideTop)
    }
  }
})
