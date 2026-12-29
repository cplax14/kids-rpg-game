import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  enterArea,
  markTutorialComplete,
  outside,
  overlaps,
  sceneBoxes,
  startNewGame,
  type Box,
} from './game-helpers'

/**
 * Intent: on the map, the Saved! badge after a save, and what a fight, a boss or a chest gave, show
 * inside the window, clear of the other panels. Source: a bug where the map's zoom carried them all
 * out of the window, so no player saw them.
 *
 * Intent: a chest names what it held as the bag does, such as Large Potion x3. Source: a bug where
 * its message listed the items' ids, such as potion-large x3.
 */

// Turns the game's touch buttons on, so every panel the map can show is on it
test.use({ hasTouch: true })

// The whole game is loaded, and drawn without a graphics card.
test.slow()

// A busy computer draws few frames, and the game's own clock then runs slow
const eventually = expect.configure({ timeout: 40_000 })

interface Rewards {
  readonly experience: number
  readonly gold: number
  readonly stardust: number
}

interface ChestContents {
  readonly items: { itemId: string; quantity: number }[]
  readonly gold: number
}

const BOSSES: { bossId: string; rewards: Rewards }[] = JSON.parse(
  readFileSync('public/assets/data/bosses.json', 'utf8'),
)
const ITEMS: { itemId: string; name: string }[] = JSON.parse(
  readFileSync('public/assets/data/items.json', 'utf8'),
)
const AREAS: { interactables: { objectId: string; contents?: ChestContents }[] }[] = JSON.parse(
  readFileSync('public/assets/data/areas.json', 'utf8'),
)
const WINDOW = { left: 0, right: 1280, top: 0, bottom: 720 }

interface Message extends Box {
  /** Solid pixels of its letters that the window shows in another color, or not at all. */
  readonly hiddenPixels: number
}

interface Shown {
  readonly messages: Message[]
  /** Everything else that keeps its place in the window while the map moves. */
  readonly panels: Box[]
}

/** Returns to the village the way a won fight does, or a beaten boss's when it is named. */
async function returnFromFight(page: Page, rewards: Rewards, bossId?: string): Promise<void> {
  await page.evaluate(
    ({ rewards, bossId }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const world = (window as any).game.scene.getScene('WorldScene')
      world.scene.start('WorldScene', {
        newGame: false,
        areaId: 'sunlit-village',
        battleResult: 'victory',
        rewards,
        loot: [],
        ...(bossId && { bossDefeated: bossId, bossRewards: { ...rewards, items: [] } }),
      })
    },
    { rewards, bossId },
  )
}

/** Makes the hero one whom no fight levels up, with as many quests as the list shows. */
async function becomeSeasoned(page: Page): Promise<void> {
  // The tips put the milestones away
  await markTutorialComplete(page, 'tutorial-first-save-reminder')
  await markTutorialComplete(page, 'tutorial-first-area-transition')
  await page.evaluate(async () => {
    const [constants, quests] = ['/src/models/constants.ts', '/src/systems/QuestSystem.ts']
    const { MAX_LEVEL } = await import(constants)
    const { acceptQuest, getQuest } = await import(quests)
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      player: { ...state.player, level: MAX_LEVEL },
      activeQuests: ['fire-and-water', 'herbal-helper', 'slime-slayer'].reduce(
        (active, id) => acceptQuest(getQuest(id), active),
        [],
      ),
    })
  })
}

/**
 * Does `act`, then waits until the map has faded in and shows a text that starts with each of these
 * words, and in full a panel with the title `beside` them. Reads the window from that drawn frame.
 * Watches from before `act`: a message lasts 3 seconds, which a busy computer can take to answer.
 */
async function readWindow(
  page: Page,
  words: string[],
  beside: string,
  act: () => Promise<unknown>,
): Promise<Shown> {
  const watch = await page.evaluateHandle(
    async ({ words, beside }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const modules = ['/src/ui/components/AutoSaveIndicator.ts', '/src/ui/hud/QuestTrackerHUD.ts']
      const { BADGE_WIDTH, BADGE_HEIGHT } = await import(modules[0])
      const { TRACKER_WIDTH } = await import(modules[1])
      const { game } = window as any
      const world = game.scene.getScene('WorldScene')

      const leaves = (list: any[]): any[] =>
        list
          .filter(({ visible }) => visible)
          .flatMap((object) => (object.list ? leaves(object.list) : [object]))
      // The camera enlarges around its middle
      const place = (text: string, left: number, top: number, width: number, height: number) => {
        const { centerX, centerY, zoom } = world.cameras.main
        return {
          text,
          left: centerX + (left - centerX) * zoom,
          right: centerX + (left + width - centerX) * zoom,
          top: centerY + (top - centerY) * zoom,
          bottom: centerY + (top + height - centerY) * zoom,
        }
      }
      const boxOf = (object: any, name = object.text) => {
        const { left, top, width, height } = object.getBounds()
        return place(name, left, top, width, height)
      }

      const strengthOf = ({ alpha, parentContainer }: any): number =>
        parentContainer ? alpha * strengthOf(parentContainer) : alpha

      const countHidden = (text: any, screen: Uint8Array): number => {
        const { width, height } = game.canvas
        const { left, top } = boxOf(text)
        const letters = text.context.getImageData(0, 0, text.canvas.width, text.canvas.height)
        const hiddenAt = (moveX: number, moveY: number): number => {
          let hidden = 0
          for (let i = 0; i < letters.data.length; i += 4) {
            if (letters.data[i + 3] < 255) continue
            const x = Math.round(left) + moveX + ((i / 4) % letters.width)
            const y = Math.round(top) + moveY + Math.floor(i / 4 / letters.width)
            // The screen is read from the bottom up
            const at = ((height - 1 - y) * width + x) * 4
            const isShown = [0, 1, 2].every(
              (color) => Math.abs(screen[at + color] - letters.data[i + color]) <= 2,
            )
            if (!isShown) hidden++
          }
          return hidden
        }
        // Rounding to the map's own pixels first moves a text up to 2 on the screen
        const moves = [0, -1, 1, -2, 2]
        return Math.min(...moves.flatMap((x) => moves.map((y) => hiddenAt(x, y))))
      }

      // A panel's bounds leave out its drawn background, so these take its size from the game
      const readPanels = () => {
        const { questTrackerHUD, guidanceHUD, inputSystem } = world
        const quests = questTrackerHUD.container
        const [lastQuest] = [...questTrackerHUD.questEntries.values()].slice(-1)
        const steps = guidanceHUD.container
        const pad = inputSystem.dpad
        return [
          place(
            'quest list',
            quests.x,
            quests.y,
            TRACKER_WIDTH,
            // The ring sits in the middle of its quest
            lastQuest ? lastQuest.container.y + 2 * lastQuest.progressRing.getContainer().y : 0,
          ),
          place(
            'milestones',
            steps.x,
            steps.y,
            steps.getBounds().right - steps.x,
            guidanceHUD.getExpandedHeight(),
          ),
          place(
            'direction pad',
            pad.container.x - pad.dpadRadius,
            pad.container.y - pad.dpadRadius,
            2 * pad.dpadRadius,
            2 * pad.dpadRadius,
          ),
          boxOf(inputSystem.actionButton.container, 'A button'),
          boxOf(inputSystem.menuButton.container, 'menu button'),
          boxOf(inputSystem.cancelButton.container, 'X button'),
        ]
      }

      const shown = new Promise<Shown>((resolve) => {
        const read = (): void => {
          // Between two maps there is none
          if (!world.autoSaveIndicator) return
          const badge = world.autoSaveIndicator.container
          const texts = world.children.list
            .filter(({ scrollFactorX }: any) => scrollFactorX === 0)
            .flatMap((object: any) => leaves([object]))
            .filter(({ type }: any) => type === 'Text')
          const found = words.map((word) => texts.find(({ text }: any) => text.startsWith(word)))
          const title = texts.find(({ text }: any) => text === beside)
          if (found.includes(undefined) || !title || strengthOf(title) < 1) return
          if (world.cameras.main.fadeEffect.isRunning || badge.scale !== 1) return
          game.events.off('postrender', read)

          const { gl, width, height } = game.renderer
          const screen = new Uint8Array(width * height * 4)
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, screen)
          resolve({
            messages: found.map((text) => ({
              ...(badge.list.includes(text)
                ? place(text.text, badge.x, badge.y, BADGE_WIDTH, BADGE_HEIGHT)
                : boxOf(text)),
              hiddenPixels: countHidden(text, screen),
            })),
            panels: [
              ...texts
                .filter((text: any) => !found.includes(text) && !badge.list.includes(text))
                .map((text: any) => boxOf(text)),
              ...readPanels(),
            ],
          })
        }
        game.events.on('postrender', read)
      })
      // In an object, so that the watch is handed back before it has seen anything
      return { shown }
      /* eslint-enable @typescript-eslint/no-explicit-any */
    },
    { words, beside },
  )
  await act()
  return watch.evaluate(({ shown }) => shown)
}

function expectClear({ messages, panels }: Shown): void {
  for (const message of messages) {
    const { text, hiddenPixels } = message
    expect.soft(hiddenPixels, `hidden pixels of ${text}`).toBe(0)
    expect.soft(outside(message, WINDOW), `${text} leaves the window`).toBe(false)
    expect
      .soft(
        [...messages, ...panels].filter((other) => other !== message && overlaps(message, other)),
        `what ${text} touches`,
      )
      .toEqual([])
  }
}

const mapTexts = async (page: Page): Promise<string[]> =>
  (await sceneBoxes(page, 'WorldScene')).map(({ text }) => text)

test('a won fight shows what it gave and that it was saved, with the tip a first save opens', async ({
  page,
}) => {
  await startNewGame(page)
  // About what a level 1 Mossbun gives, too little for a new hero to level up
  const rewards = { experience: 36, gold: 20, stardust: 10 }
  expectClear(
    await readWindow(page, ['+36 XP  +20 Gold  +10 Stardust', 'Saved!'], 'Game Saved!', () =>
      returnFromFight(page, rewards),
    ),
  )
})

test('the largest boss reward shows clear of every panel, then goes', async ({ page }) => {
  const { bossId, rewards } = BOSSES.reduce((a, b) =>
    b.rewards.experience > a.rewards.experience ? b : a,
  )
  const line = `+${rewards.experience} XP  +${rewards.gold} Gold  +${rewards.stardust} Stardust`
  await startNewGame(page)
  await becomeSeasoned(page)
  expectClear(
    await readWindow(page, [`Boss defeated! ${line}`, line, 'Saved!'], 'Fire and Water', () =>
      returnFromFight(page, rewards, bossId),
    ),
  )
  await eventually
    .poll(async () => (await mapTexts(page)).filter((text) => /XP|Saved!/.test(text)))
    .toEqual([])
})

test('what a boss gave waits until every level up it brought is closed', async ({ page }) => {
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-save-reminder')
  const { bossId, rewards } = BOSSES[0]
  await returnFromFight(page, rewards, bossId)

  // The boss's reward and the fight's own each level a new hero up
  const levelUps = async () => (await mapTexts(page)).filter((text) => text === 'LEVEL UP!').length
  await eventually.poll(levelUps).toBe(2)
  expect((await mapTexts(page)).filter((text) => /XP|Saved!/.test(text))).toEqual([])
  const closeLevelUps = () =>
    expect(async () => {
      await page.keyboard.press('KeyQ')
      expect(await levelUps()).toBe(0)
    }).toPass()
  expectClear(
    await readWindow(
      page,
      ['Boss defeated! +250 XP', '+250 XP', 'Saved!'],
      'Your Quest',
      closeLevelUps,
    ),
  )
})

test('a chest names what it held, and then shows that it is empty', async ({ page }) => {
  const { items, gold } = AREAS.flatMap(({ interactables }) => interactables).find(
    ({ objectId }) => objectId === 'forest-chest-1',
  )!.contents!
  const held = items.map(({ itemId, quantity }) => {
    const { name } = ITEMS.find((item) => item.itemId === itemId)!
    return `${name} x${quantity}`
  })
  await startNewGame(page)
  await becomeSeasoned(page)
  await clearMonsters(page)
  await enterArea(page, 'whispering-forest')
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        const world = game.scene.getScene('WorldScene')
        const chest = world.interactables.find(
          (object: { getDefinition(): { objectId: string } }) =>
            object.getDefinition().objectId === 'forest-chest-1',
        )
        const { x, y } = chest.getDefinition().position
        world.player.sprite.body.reset(x, y + 34)
        // The game learns what is near on one step and reads the key on the next.
        game.events.once('poststep', () => game.events.once('poststep', () => resolve()))
      }),
  )
  const opened = await readWindow(page, ['Found: ', 'Saved!'], 'Fire and Water', () =>
    Promise.all([page.keyboard.press('KeyE'), page.keyboard.press('F5')]),
  )
  expectClear(opened)
  expect(opened.messages[0].text).toBe(`Found: ${[...held, `${gold} gold`].join(', ')}!`)

  expectClear(
    await readWindow(page, ['This chest is empty.'], 'Fire and Water', () =>
      page.keyboard.press('KeyE'),
    ),
  )
  expect((await mapTexts(page)).filter((text) => text.startsWith('Found: '))).toEqual([])
})

test('a save made on the way to another area shows once the player is there', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  const walkOut = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { player, currentArea } = (window as any).game.scene.getScene('WorldScene')
      const [{ x, y, width, height }] = currentArea.transitions.map(
        ({ triggerBounds }: { triggerBounds: object }) => triggerBounds,
      )
      player.sprite.body.reset(x + width / 2, y + height / 2)
    })
  // The tip a first visit opens
  expectClear(await readWindow(page, ['Saved!'], 'Exploring New Areas', walkOut))

  // What choosing a place at a travel stone does
  const travelHome = () =>
    page.evaluate(async () => {
      const [bus, names] = ['/src/events/EventBus.ts', '/src/events/GameEvents.ts']
      const { EventBus } = await import(bus)
      const { GAME_EVENTS } = await import(names)
      EventBus.emit(GAME_EVENTS.FAST_TRAVEL_REQUESTED, { targetAreaId: 'sunlit-village' })
    })
  expectClear(await readWindow(page, ['Saved!'], 'Sunlit Village', travelHome))
})

test('a save made while the last badge fades shows as long as any other', async ({ page }) => {
  await startNewGame(page)
  // The game stops in the middle of the fade until the key is in
  const midFade = await page.evaluateHandle(() => ({
    reached: new Promise<void>((resolve) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const badge = game.scene.getScene('WorldScene').autoSaveIndicator.container
      let wasFull = false
      const watch = (): void => {
        wasFull ||= badge.visible && badge.alpha === 1
        if (!wasFull || badge.alpha === 1) return
        game.events.off('poststep', watch)
        game.loop.sleep()
        resolve()
      }
      game.events.on('poststep', watch)
    }),
  }))
  await page.keyboard.press('F5')
  await midFade.evaluate(({ reached }) => reached)
  await page.keyboard.press('F5')
  const badge = await page.evaluate(
    () =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        const { tweens, autoSaveIndicator } = game.scene.getScene('WorldScene')
        const { container } = autoSaveIndicator
        // Longer than the fade takes
        tweens.addCounter({
          duration: 800,
          onComplete: () => resolve({ visible: container.visible, alpha: container.alpha }),
        })
        game.loop.wake()
      }),
  )
  expect(badge).toEqual({ visible: true, alpha: 1 })
})
