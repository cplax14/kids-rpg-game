import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  clickText,
  longestNamedMonster,
  menuBoxes,
  openMenuWith,
  startFullTeamFight,
} from './game-helpers'

/**
 * Intent: monster names are drawn with whole, even letters in every battle label and under the
 * Bestiary picture. Source: a bug where a graphics card that counts positions in 16 bits dropped
 * and doubled columns of the letters in Umbral Sovereign, Magmawyrm and ten other names.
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
      showOnlyWords(game.scene.getScene(scene).children.list)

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
