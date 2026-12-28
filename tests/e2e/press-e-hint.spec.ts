import { test, expect, type Page } from '@playwright/test'
import { enterArea, pictureBoxes, sceneBoxes, startNewGame, waitForScene } from './game-helpers'

/**
 * Intent: the Press E hint is drawn above the villager, sign or crystal the hero stands beside, can
 * be read, stands above the one that E uses, and goes away when the hero walks off. Source: a bug
 * where the map hid each hint again before it drew the frame, so no player ever saw one.
 */

// The map is drawn without a graphics card, and loading the game takes most of the time.
test.slow()

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Puts the hero at a place on the map and waits until it is drawn there. */
async function standAt(page: Page, x: number, y: number): Promise<void> {
  await page.evaluate(
    ([x, y]) =>
      new Promise<void>((resolve) => {
        const { game } = window as any
        game.scene.getScene('WorldScene').player.sprite.body.reset(x, y)
        game.events.once('postrender', () => game.events.once('postrender', () => resolve()))
      }),
    [x, y],
  )
}

/** What each hint stood above in the next 20 drawn frames, without the repeats. */
async function hintsDrawn(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const { game } = window as any
        const world = game.scene.getScene('WorldScene')
        const places = [
          ...world.npcs.map((npc: any) => ({ name: npc.getNpcName(), ...npc.getPosition() })),
          ...world.interactables.map((it: any) => ({ name: it.getType(), ...it.getPosition() })),
        ].sort((a, b) => a.y - b.y)
        const frames: string[] = []
        const read = (): void => {
          const below = world.children.list
            .filter(({ text, visible }: any) => text === 'Press E' && visible)
            .map((hint: any) => places.find(({ x, y }) => x === hint.x && y > hint.y)?.name)
          frames.push(below.join(' and ') || 'no hint')
          if (frames.length < 20) return
          game.events.off('postrender', read)
          resolve([...new Set(frames)])
        }
        game.events.on('postrender', read)
      }),
  )
}

/**
 * Holds a key until the hero has walked two tiles. The page lets go of it, since word from the test
 * can come so late on a busy computer that the hero reaches the next villager.
 */
async function walk(page: Page, code: string): Promise<void> {
  const start = await page.evaluate(() =>
    (window as any).game.scene.getScene('WorldScene').player.getPosition(),
  )
  await page.keyboard.down(code)
  await page.waitForFunction(
    ({ x, y, code }) => {
      const now = (window as any).game.scene.getScene('WorldScene').player.getPosition()
      if (Math.hypot(now.x - x, now.y - y) < 64) return false
      window.dispatchEvent(new KeyboardEvent('keyup', { code }))
      return true
    },
    { ...start, code },
  )
  await page.keyboard.up(code)
}

for (const { above, x, y, awayKey, after, opens } of [
  { above: 'Healer', x: 560, y: 490, awayKey: 'ArrowDown', after: 'no hint', opens: 'Healer' },
  // Within the Village Guide's reach too
  { above: 'sign', x: 440, y: 384, awayKey: 'ArrowUp', after: 'Village Guide', opens: 'Sign' },
  // Within the Healer's reach too
  {
    above: 'waypoint',
    x: 500,
    y: 500,
    awayKey: 'ArrowDown',
    after: 'no hint',
    opens: 'Travel Hub',
  },
]) {
  test(`draws the hint above the ${above} beside the hero, and E uses it`, async ({ page }) => {
    await startNewGame(page)
    await standAt(page, x, y)
    expect(await hintsDrawn(page)).toEqual([above])

    await walk(page, awayKey)
    expect(await hintsDrawn(page)).toEqual([after])

    await standAt(page, x, y)
    await page.keyboard.press('KeyE')
    await waitForScene(page, 'DialogScene')
    expect((await sceneBoxes(page, 'DialogScene')).map(({ text }) => text)).toContain(opens)
  })
}

test('takes the hint away from a chest once the hero has opened it', async ({ page }) => {
  await startNewGame(page)
  await enterArea(page, 'whispering-forest')
  await page.evaluate(() => {
    const world = (window as any).game.scene.getScene('WorldScene')
    // A fight with a passing monster would take the place of the chest.
    for (const monster of world.roamingMonsters) monster.destroy()
    world.roamingMonsters = []
  })
  await standAt(page, 256, 545)
  expect(await hintsDrawn(page)).toEqual(['chest'])

  await page.keyboard.press('KeyE')
  await page.waitForFunction(() =>
    (window as any).game.scene.getScene('WorldScene').interactables.some((it: any) => it.isUsed()),
  )
  expect(await hintsDrawn(page)).toEqual(['no hint'])
})

test('keeps the hint up in frames without a physics step, as on a fast screen', async ({
  page,
}) => {
  await startNewGame(page)
  await page.evaluate(() =>
    (window as any).game.scene.getScene('WorldScene').physics.world.setFPS(2),
  )
  await standAt(page, 560, 490)
  expect(await hintsDrawn(page)).toEqual(['Healer'])
})

test('keeps the quest mark and the arrow off the hint', async ({ page }) => {
  await startNewGame(page)
  // The left edge of the Shopkeeper's reach, where the arrow is still at its strongest
  await standAt(page, 280, 448)
  const picture = async (): Promise<string> => {
    const hint = await page.evaluate(() => {
      const { children, cameras } = (window as any).game.scene.getScene('WorldScene')
      const { zoom, worldView } = cameras.main
      const { left, right, top, bottom } = children.list
        .find(({ text, visible }: any) => text === 'Press E' && visible)
        .getBounds()
      return {
        text: 'Press E',
        left: (left - worldView.x) * zoom,
        right: (right - worldView.x) * zoom,
        top: (top - worldView.y) * zoom,
        bottom: (bottom - worldView.y) * zoom,
      }
    })
    return (await pictureBoxes(page, [hint]))[hint.text]
  }
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const { game } = window as any
        const world = game.scene.getScene('WorldScene')
        world.scene.pause()
        // The view follows the hero and brightens even while the map is paused
        world.cameras.main.stopFollow().centerOn(280, 448).resetFX()
        // The lowest point of its bounce
        world.npcs[0].questIndicatorTween.seek(0)
        game.events.once('postrender', () => resolve())
      }),
  )
  const shown = await picture()
  await page.evaluate(() => {
    const world = (window as any).game.scene.getScene('WorldScene')
    world.npcs[0].questIndicator.setVisible(false)
    world.objectiveMarker.container.setVisible(false)
  })
  expect(shown).toBe(await picture())
})
