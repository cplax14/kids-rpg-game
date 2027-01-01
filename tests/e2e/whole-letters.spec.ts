import { readFileSync } from 'node:fs'
import { devices, test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import {
  clickText,
  longestNamedMonster,
  menuBoxes,
  openMenuWith,
  sceneBoxes,
  setFightSpeed,
  startFullTeamFight,
  startNewGame,
} from './game-helpers'

/**
 * Intent: every text is drawn with whole, even letters, in a window of any size, in the game, on
 * phones and in the Monster Lab. Source: a bug where a graphics card that counts positions in 16 bits
 * dropped and doubled columns of the letters in the Inventory hint, Umbral Sovereign, Magmawyrm and
 * other texts, a bug where the map's zoom of 1.5 drew some strokes of a letter twice as thick as
 * others, and a bug where the browser stretched the game's picture to fit the window, which doubled
 * columns of letters in every size but 1280 by 720.
 */

// Drawing without a graphics card never shows the 16-bit bug, so these tests ask for the real one.
test.use({
  launchOptions: { args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl'] },
})

/**
 * Draws each shown text inside the window alone, on black, and compares it with the letters the
 * browser wrote for it, pixel for pixel. Then has the browser write them again with more room, to
 * see if any was cut. Answers them from left to right.
 */
async function readLetters(
  page: Page,
  scene: string,
  words?: string[],
): Promise<{ text: string; left: number; isWhole: boolean }[]> {
  return page.evaluate(
    ({ scene, words }) => {
      type Part = Phaser.GameObjects.Text | Phaser.GameObjects.Container
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const game: Phaser.Game = (window as any).game
      const renderer = game.renderer as Phaser.Renderer.WebGL.WebGLRenderer
      const { gl } = renderer
      const { width, height } = game.canvas
      const { cameras, children } = game.scene.getScene(scene)
      const camera = cameras.main
      const leaves = (objects: Phaser.GameObjects.GameObject[]): Part[] =>
        (objects as Part[])
          .filter(({ visible }) => visible)
          .flatMap((object) => ('list' in object ? leaves(object.list) : [object]))
      const shown = leaves(children.list)
      const texts = shown.filter(
        (object): object is Phaser.GameObjects.Text =>
          object.type === 'Text' && (!words || words.includes((object as { text?: string }).text!)),
      )
      const others = game.scene.scenes.filter(
        ({ sys }) => sys.isVisible() && sys !== children.systems,
      )
      others.forEach(({ sys }) => sys.setVisible(false))
      // A fade or shake still running would dim or move the letters.
      camera.resetFX()

      const read = (text: Phaser.GameObjects.Text) => {
        const family: Part[] = [text]
        while (family[0].parentContainer) family.unshift(family[0].parentContainer)
        const alphas = family.map(({ alpha }) => alpha)
        family.forEach((part) => part.setAlpha(1))
        text.setVisible(true)
        renderer.preRender()
        game.scene.render(renderer)
        renderer.flush()
        const screen = new Uint8Array(width * height * 4)
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, screen)
        renderer.postRender()
        text.setVisible(false)
        family.forEach((part, i) => part.setAlpha(alphas[i]))

        const perUnit = width / game.scale.width
        // Zoomed or enlarged by part of a pixel, a text can move by up to one of the game's own
        const isWholeZoom = Number.isInteger(camera.zoom) && Number.isInteger(perUnit)
        const reach = isWholeZoom ? 0 : Math.ceil(camera.zoom * perUnit)
        // The camera zooms around its middle. The canvas can hold room around the text
        const inPicture = (
          place: number,
          size: number,
          scroll: number,
          middle: number,
          canvasSize: number,
        ): number => {
          const own = (place - scroll - middle) * camera.zoom + middle
          const room = (canvasSize - size * camera.zoom * perUnit) / 2
          return Math.round((isWholeZoom ? Math.round(own) : own) * perUnit - room)
        }
        const { x, y, width: wide, height: high } = text.getBounds()
        const [{ scrollFactorX, scrollFactorY }] = family
        const { canvas, context, padding, style } = text
        const [across, down] = [canvas.width, canvas.height]
        const left = inPicture(x, wide, camera.scrollX * scrollFactorX, camera.centerX, across)
        const top = inPicture(y, high, camera.scrollY * scrollFactorY, camera.centerY, down)
        const isInWindow =
          left >= 2 && top >= 2 && left + across <= width - 2 && top + down <= height - 2

        const letters = context.getImageData(0, 0, across, down).data
        const isWrittenAt = (left: number, top: number): boolean => {
          for (let i = 0; i < letters.length; i += 4) {
            const x = left + ((i / 4) % across)
            // The screen is read from the bottom up
            const y = height - 1 - top - Math.floor(i / 4 / across)
            const red = (letters[i] * letters[i + 3]) / 255
            if (Math.abs(screen[(y * width + x) * 4] - red) > 2) return false
          }
          return true
        }
        const steps = Array.from({ length: 2 * reach + 1 }, (_, i) => i - reach)
        const isEven = steps.some((x) => steps.some((y) => isWrittenAt(left + x, top + y)))

        const ROOM = 8
        const { left: ownLeft, right, top: ownTop, bottom } = padding
        const more = ROOM / style.resolution
        text.setPadding(ownLeft! + more, ownTop! + more, right! + more, bottom! + more)
        const roomy = context.getImageData(0, 0, canvas.width, canvas.height).data
        // A background fills the room too
        const isCut =
          !style.backgroundColor &&
          roomy.some((value, i) => {
            const x = ((i >> 2) % canvas.width) - ROOM
            const y = Math.floor((i >> 2) / canvas.width) - ROOM
            return i % 4 === 3 && value > 0 && (x < 0 || y < 0 || x >= across || y >= down)
          })
        text.setPadding(ownLeft!, ownTop, right, bottom)
        const isWhole = isEven && !isCut
        return { text: text.text, left: x, isInWindow, isWhole }
      }

      shown.forEach((object) => object.setVisible(false))
      const answers = texts.map(read)
      shown.forEach((object) => object.setVisible(true))
      others.forEach(({ sys }) => sys.setVisible(true))
      return answers
        .filter(({ isInWindow }) => isInWindow)
        .map(({ text, left, isWhole }) => ({ text, left, isWhole }))
        .sort((a, b) => a.left - b.left)
    },
    { scene, words },
  )
}

/**
 * Checks that the page shows the game's picture as the game drew it: each of its pixels fills one
 * pixel of the screen, or in a very large window a square of them. `readLetters` reads the game's
 * picture, so it cannot see the browser stretch it.
 */
async function expectShownAsDrawn(
  page: Page,
  takePicture: () => Promise<Buffer> = () => page.screenshot(),
): Promise<void> {
  const drawn = await page.evaluate(
    () =>
      new Promise<{ picture: string; left: number; top: number; across: number }>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const game: Phaser.Game = (window as any).game
        const renderer = game.renderer as Phaser.Renderer.WebGL.WebGLRenderer
        // Held, so the page keeps showing this frame
        game.loop.sleep()
        renderer.snapshot((image) => {
          const { left, top, width } = game.canvas.getBoundingClientRect()
          resolve({
            picture: (image as HTMLImageElement).src,
            left: Math.round(left * devicePixelRatio),
            top: Math.round(top * devicePixelRatio),
            across: width * devicePixelRatio,
          })
        })
        renderer.preRender()
        game.scene.render(renderer)
        renderer.postRender()
      }),
  )
  const read = (image: sharp.Sharp) =>
    image.removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const file = sharp(Buffer.from(drawn.picture.split(',')[1], 'base64'))
  const size = await file.metadata()
  const times = Math.max(1, Math.round(drawn.across / size.width))
  const [width, height] = [size.width * times, size.height * times]
  const picture = await read(file.resize(width, height, { kernel: 'nearest' }))
  const { left, top } = drawn
  const shown = await read(sharp(await takePicture()).extract({ left, top, width, height }))
  const differing = picture.data.filter((value, i) => Math.abs(value - shown.data[i]) > 1).length
  expect.soft(differing, `values that differ in the ${width} by ${height} picture`).toBe(0)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).game.loop.wake())
}

const brokenOnes = (texts: { text: string; isWhole: boolean }[]): string[] =>
  texts.filter(({ isWhole }) => !isWhole).map(({ text }) => text)

/** For tests of the 16-bit bug. The map's bug shows without a graphics card too. */
async function skipWithoutGraphicsCard(page: Page): Promise<void> {
  const card = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')
    const names = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && names ? String(gl.getParameter(names.UNMASKED_RENDERER_WEBGL)) : 'none'
  })
  test.skip(/none|SwiftShader|llvmpipe/.test(card), `No graphics card to draw with: ${card}`)
}

test('draws every monster name in battle with whole letters', async ({ page }) => {
  await skipWithoutGraphicsCard(page)
  await startFullTeamFight(page, 0)
  const monsters: { name: string }[] = JSON.parse(
    readFileSync('public/assets/data/monsters.json', 'utf8'),
  )
  for (const { name } of monsters) {
    await page.evaluate((name) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { hud, battle, enemyPositions } = (window as any).game.scene.getScene('BattleScene')
      const rename = (fighters: object[], name: string) =>
        fighters.map((fighter) => ({ ...fighter, name }))
      hud.updatePlayerStats(rename(battle.playerSquad, name))
      hud.updateEnemyStats(rename(battle.enemySquad, `${name} Lv.20`), enemyPositions)
    }, name)
    const labels = await readLetters(page, 'BattleScene', [name, `${name} Lv.20`])
    expect(labels).toHaveLength(6)
    expect.soft(brokenOnes(labels)).toEqual([])
  }
})

for (const { speciesId, name } of [
  longestNamedMonster(),
  { speciesId: 'umbralsovereign', name: 'Umbral Sovereign' },
]) {
  test(`draws ${name} with whole letters under its Bestiary picture`, async ({ page }) => {
    await skipWithoutGraphicsCard(page)
    await openMenuWith(page, speciesId, 20)
    await clickText(page, 'Bestiary')
    const cell = `${name.slice(0, 7)}...`
    while (!(await menuBoxes(page)).some(({ text }) => text === cell)) await clickText(page, '▼')
    await clickText(page, cell)
    await expect
      .poll(async () => (await menuBoxes(page)).filter(({ text }) => text === name).length)
      .toBe(2)
    const [, underPicture] = await readLetters(page, 'MenuScene', [name])
    expect(underPicture.isWhole).toBe(true)
  })
}

/** Opens the menu on its first tab, where a line of words and the Close button used to break. */
async function expectWholeMenu(page: Page, pipeline: string): Promise<void> {
  await skipWithoutGraphicsCard(page)
  await openMenuWith(page, 'umbralsovereign', 20)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const drawnBy = await page.evaluate(() => (window as any).game.renderer.pipelines.default.name)
  expect(drawnBy).toBe(pipeline)
  const words = (await menuBoxes(page)).map(({ text }) => text)
  const emptyBag = 'Your bag is empty!\n\nDefeat monsters and explore\nto find items.'
  expect(words).toEqual(expect.arrayContaining(['Close', 'Inventory', emptyBag]))
  const texts = await readLetters(page, 'MenuScene', words)
  expect(brokenOnes(texts)).toEqual([])
}

/** Reads the map, or a screen over it, with these texts among those it shows. */
async function expectWhole(page: Page, scene: string, words: string[]): Promise<void> {
  const texts = await readLetters(page, scene)
  expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(words))
  expect.soft(brokenOnes(texts)).toEqual([])
}

/**
 * Holds the village still with three quests on the list, each hint showing and a mark for a finished
 * quest, and reads it. Then does so again with the mark grown and the view moved, which puts the
 * texts between the screen's pixels.
 */
async function expectWholeVillage(page: Page, pipeline: string, words: string[]): Promise<void> {
  const drawnBy = await page.evaluate(async () => {
    const questModule = '/src/systems/QuestSystem.ts'
    const { acceptQuest, getQuest } = await import(questModule)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const world = game.scene.getScene('WorldScene')
    world.scene.pause()
    world.questTrackerHUD.update(
      ['fire-and-water', 'herbal-helper', 'slime-slayer'].reduce(
        (quests, id) => acceptQuest(getQuest(id), quests),
        [],
      ),
    )
    for (const place of [...world.npcs, ...world.interactables]) place.showPrompt()
    world.npcs[0].setQuestIndicator('ready')
    world.cameras.main.stopFollow()
    return game.renderer.pipelines.default.name
  })
  expect(drawnBy).toBe(pipeline)
  for (const { markScale, step } of [
    { markScale: 1, step: 0 },
    { markScale: 1.1, step: 1 },
    { markScale: 1.3, step: 1 },
  ]) {
    await page.evaluate(
      ({ markScale, step }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { npcs, cameras } = (window as any).game.scene.getScene('WorldScene')
        npcs[0].questIndicator.setScale(markScale)
        cameras.main.setScroll(cameras.main.scrollX + step, cameras.main.scrollY + step)
      },
      { markScale, step },
    )
    await expectWhole(page, 'WorldScene', [
      'Shopkeeper',
      'Healer',
      'Village Guide',
      'Evolution Sage',
      '?',
      'Fire and Water',
      'Your Quest',
      ...words,
    ])
  }
}

test('draws every text of the menu with whole letters', async ({ page }) => {
  await expectWholeMenu(page, 'MultiPipeline')
})

test('draws every text of the village with whole letters', async ({ page }) => {
  await startNewGame(page)
  await expectWholeVillage(page, 'MultiPipeline', ['Press E'])
})

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  // The largest with every pixel drawn, and one past it
  { width: 2560, height: 1440 },
  { width: 2720, height: 1530 },
]) {
  test.describe(`in a window of ${width} by ${height}`, () => {
    test.use({ viewport: { width, height } })

    test('draws every text of the village with whole letters', async ({ page }) => {
      await startNewGame(page)
      await expectWholeVillage(page, 'MultiPipeline', ['Press E'])
      await expectShownAsDrawn(page)
    })

    test('draws every text of the menu with whole letters', async ({ page }) => {
      await expectWholeMenu(page, 'MultiPipeline')
      await expectShownAsDrawn(page)
    })
  })
}

test('draws whole letters again after the window or only its density changes', async ({ page }) => {
  await openMenuWith(page, 'umbralsovereign', 20)
  const words = async () => (await menuBoxes(page)).map(({ text }) => text)
  const expectWholeAt = async (width: number, takePicture?: () => Promise<Buffer>) => {
    await expect
      .poll(() => page.evaluate(() => document.querySelector('canvas')!.width))
      .toBe(width)
    expect.soft(brokenOnes(await readLetters(page, 'MenuScene'))).toEqual([])
    await expectShownAsDrawn(page, takePicture)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await expectWholeAt(1440)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expectWholeAt(1280)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1.25,
    mobile: false,
  })
  // Playwright's own screenshot first sets the density back to the one the test began with
  await expectWholeAt(1600, async () => {
    const { data } = await devtools.send('Page.captureScreenshot')
    return Buffer.from(data, 'base64')
  })
  await clickText(page, 'Bestiary')
  await expect.poll(words).toContainEqual(expect.stringMatching(/^Discovered: 1\//))
})

test('draws the tip and the new level after a fight with whole letters', async ({ page }) => {
  await startNewGame(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    world.applyBattleRewards({ experience: 500, gold: 0, stardust: 0 })
  })
  const words = ['LEVEL UP!', 'Game Saved!']
  await expect
    .poll(async () => (await sceneBoxes(page, 'WorldScene')).map(({ text }) => text))
    .toEqual(expect.arrayContaining(words))
  await expectWhole(page, 'WorldScene', words)
})

test('draws a finished quest over the map with whole letters as it grows', async ({ page }) => {
  await startNewGame(page)
  await page.evaluate(async () => {
    const questModule = '/src/systems/QuestSystem.ts'
    const { acceptQuest, getQuest } = await import(questModule)
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const [quest] = acceptQuest(getQuest('herbal-helper'), [])
    GameStateManager.setGameState(world, {
      ...GameStateManager.getGameState(world),
      activeQuests: [{ ...quest, status: 'completed' }],
    })
    const giver = getQuest('herbal-helper').turnInNpcId
    world.handleNpcInteraction(
      world.npcs.find((npc: { getNpcId(): string }) => npc.getNpcId() === giver),
    )
  })
  const waitForText = (label: string): Promise<void> =>
    expect
      .poll(async () => (await sceneBoxes(page, 'DialogScene')).map(({ text }) => text))
      .toContain(label)
  await waitForText('Healer')
  // Shows the greeting at once, which is otherwise typed out letter by letter
  await page.keyboard.press('Space')
  for (const choice of ['Any quests?', 'Turn in a quest', 'Complete Herbal Helper']) {
    await waitForText(choice)
    await clickText(page, choice, 'DialogScene')
  }
  await waitForText('Tap to continue...')
  await page.keyboard.press('Space')
  const words = ['QUEST COMPLETE!', '+75 Experience']
  await waitForText(words[0])
  await page.evaluate((words) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dialog = (window as any).game.scene.getScene('DialogScene')
    dialog.scene.pause()
    dialog.children.list
      .flatMap((object: Phaser.GameObjects.Container) => object.list ?? [])
      .filter(({ text }: { text?: string }) => words.includes(text!))
      .forEach((text: Phaser.GameObjects.Text) => text.setScale(1.05))
  }, words)
  await expectWhole(page, 'DialogScene', words)
})

test.describe('on a phone', () => {
  test.use({ userAgent: devices['Pixel 7'].userAgent, hasTouch: true })

  test('draws every text of the village with whole letters', async ({ page }) => {
    await startNewGame(page)
    await expectWholeVillage(page, 'MobilePipeline', ['Tap A', '☰'])
  })

  test('draws every text of the menu with whole letters', async ({ page }) => {
    await expectWholeMenu(page, 'MobilePipeline')
  })

  test.describe('lying down, with three screen pixels to each of the page', () => {
    test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3 })

    test('draws every text of the village with whole letters', async ({ page }) => {
      await startNewGame(page)
      await expectWholeVillage(page, 'MobilePipeline', ['Tap A', '☰'])
      await expectShownAsDrawn(page)
    })
  })
})

test('draws the name of a Monster Lab monster with whole letters in its fight', async ({
  page,
}) => {
  await skipWithoutGraphicsCard(page)
  await page.route('**/api/lab/drafts**', (route) =>
    route.fulfill({ json: { entries: [], unreadable: [] } }),
  )
  await page.goto(`http://127.0.0.1:${process.env.LAB_PORT}/lab.html`)
  await page.locator('#monster-name').fill('Umbral Sovereign')
  // The lab keeps its game to itself, so take it from the battle screen as that starts.
  await page.evaluate(async () => {
    const battleModule = '/src/scenes/BattleScene.ts'
    const { BattleScene } = await import(battleModule)
    const { create } = BattleScene.prototype
    BattleScene.prototype.create = function (this: Phaser.Scene, ...data: unknown[]) {
      Object.assign(window, { game: this.game })
      return create.apply(this, data)
    }
  })
  await page.getByRole('button', { name: 'Fight!' }).click()
  await page.waitForFunction(() => 'game' in window)
  await setFightSpeed(page, 0)
  const labels = await readLetters(page, 'BattleScene', ['Umbral Sovereign'])
  expect(labels.map(({ isWhole }) => isWhole)).toEqual([true])
})
