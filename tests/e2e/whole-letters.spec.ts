import { readFileSync } from 'node:fs'
import { devices, test, expect, type Page } from '@playwright/test'
import {
  clickText,
  longestNamedMonster,
  menuBoxes,
  openMenuWith,
  setFightSpeed,
  startFullTeamFight,
} from './game-helpers'

/**
 * Intent: every text is drawn with whole, even letters, in the game, on phones and in the Monster
 * Lab. Source: a bug where a graphics card that counts positions in 16 bits dropped and doubled
 * columns of the letters in the Inventory hint, Umbral Sovereign, Magmawyrm and other texts.
 */

// Drawing without a graphics card never shows the bug, so these tests ask for the real one.
test.use({
  launchOptions: { args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl-egl'] },
})

/**
 * Draws only the texts that read exactly this, on black, and compares each with the letters the
 * browser wrote for it. Answers them from left to right.
 */
async function drawOnly(
  page: Page,
  scene: string,
  words: string[],
): Promise<{ left: number; isWhole: boolean }[]> {
  return page.evaluate(
    async ({ scene, words }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const game: Phaser.Game = (window as any).game
      const { gl } = game.renderer as Phaser.Renderer.WebGL.WebGLRenderer
      const texts: Phaser.GameObjects.Text[] = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const showOnlyWords = (objects: any[]): void =>
        objects.forEach((object) => {
          if (object.list) return showOnlyWords(object.list)
          const isWanted = object.type === 'Text' && words.includes(object.text)
          object.setVisible(isWanted)
          if (isWanted) texts.push(object)
        })
      const { cameras, children } = game.scene.getScene(scene)
      showOnlyWords(children.list)
      // A fade or shake still running would dim or move the letters.
      cameras.main.resetFX()

      const { width, height } = game.canvas
      const screen = new Uint8Array(width * height * 4)
      await new Promise<void>((resolve) => {
        game.events.once('postrender', () => {
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, screen)
          resolve()
        })
      })

      const isWhole = (text: Phaser.GameObjects.Text): boolean => {
        const { left, top } = text.getBounds()
        const { data, width: columns } = text.context.getImageData(0, 0, text.width, text.height)
        for (let i = 0; i < data.length; i += 4) {
          const x = Math.round(left) + ((i / 4) % columns)
          // The screen is read from the bottom up
          const y = height - 1 - Math.round(top) - Math.floor(i / 4 / columns)
          const red = (data[i] * data[i + 3]) / 255
          if (Math.abs(screen[(y * width + x) * 4] - red) > 2) return false
        }
        return true
      }
      return texts
        .map((text) => ({ left: text.getBounds().left, isWhole: isWhole(text) }))
        .sort((a, b) => a.left - b.left)
    },
    { scene, words },
  )
}

test.beforeEach(async ({ page }) => {
  const card = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl')
    const names = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && names ? String(gl.getParameter(names.UNMASKED_RENDERER_WEBGL)) : 'none'
  })
  test.skip(/none|SwiftShader|llvmpipe/.test(card), `No graphics card to draw with: ${card}`)
})

test('draws every monster name in battle with whole letters', async ({ page }) => {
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
    const labels = await drawOnly(page, 'BattleScene', [name, `${name} Lv.20`])
    expect(labels).toHaveLength(6)
    expect
      .soft(
        labels.filter(({ isWhole }) => !isWhole),
        `broken labels of ${name}`,
      )
      .toEqual([])
  }
})

for (const { speciesId, name } of [
  longestNamedMonster(),
  { speciesId: 'umbralsovereign', name: 'Umbral Sovereign' },
]) {
  test(`draws ${name} with whole letters under its Bestiary picture`, async ({ page }) => {
    await openMenuWith(page, speciesId, 20)
    await clickText(page, 'Bestiary')
    const cell = `${name.slice(0, 7)}...`
    while (!(await menuBoxes(page)).some(({ text }) => text === cell)) await clickText(page, '▼')
    await clickText(page, cell)
    await expect
      .poll(async () => (await menuBoxes(page)).filter(({ text }) => text === name).length)
      .toBe(2)
    const [, underPicture] = await drawOnly(page, 'MenuScene', [name])
    expect(underPicture.isWhole).toBe(true)
  })
}

/** Opens the menu on its first tab, where the hint and the Close button used to break. */
async function expectWholeMenu(page: Page, pipeline: string): Promise<void> {
  await openMenuWith(page, 'umbralsovereign', 20)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const drawnBy = await page.evaluate(() => (window as any).game.renderer.pipelines.default.name)
  expect(drawnBy).toBe(pipeline)
  const words = (await menuBoxes(page)).map(({ text }) => text)
  expect(words).toEqual(expect.arrayContaining(['Close', 'Select an item\nto see details']))
  const texts = await drawOnly(page, 'MenuScene', words)
  expect(texts.filter(({ isWhole }) => !isWhole)).toEqual([])
}

test('draws every text of the menu with whole letters', async ({ page }) => {
  await expectWholeMenu(page, 'MultiPipeline')
})

test.describe('on a phone', () => {
  test.use({ userAgent: devices['Pixel 7'].userAgent })

  test('draws every text of the menu with whole letters', async ({ page }) => {
    await expectWholeMenu(page, 'MobilePipeline')
  })
})

test('draws the name of a Monster Lab monster with whole letters in its fight', async ({
  page,
}) => {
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
  const labels = await drawOnly(page, 'BattleScene', ['Umbral Sovereign'])
  expect(labels.map(({ isWhole }) => isWhole)).toEqual([true])
})
