import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  overlaps,
  startFullTeamFight,
  waitForPlayerTurn,
} from './game-helpers'

/**
 * Intent: no battle list covers a teammate's name or health bar, and Back has a row of its own.
 * Source: a bug where the lists lay over the bottom left monster of a full team, and Back lay over
 * the last capsule.
 */

/** Where each teammate's name and health bar are drawn. Every bar is 125 wide, under the name. */
async function nameAndBarPlaces(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { hud } = (window as any).game.scene.getScene('BattleScene')
    const texts = (hud.elements.playerPanel.list as Phaser.GameObjects.Text[]).filter(
      ({ type }) => type === 'Text',
    )
    const isHealth = ({ text }: { text: string }) => /^\d+\/\d+$/.test(text)
    const healths = texts.filter(isHealth)
    return texts
      .filter((text) => !isHealth(text))
      .map((name, index) => {
        const { left, right, top } = name.getBounds()
        const health = healths[index].getBounds()
        return {
          text: name.text,
          left: Math.min(left, health.centerX - 62.5),
          right: Math.max(right, health.centerX + 62.5),
          top,
          bottom: health.bottom,
        }
      })
  })
}

/**
 * Pictures of each teammate's name and health bar, cut from one frame the game drew. A browser
 * screenshot of each takes several times as long, which ran this test out of time on a busy computer.
 */
async function pictureTeam(page: Page): Promise<Record<string, string>> {
  const places = await nameAndBarPlaces(page)
  return page.evaluate(
    (places) =>
      new Promise((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { renderer } = (window as any).game
        renderer.snapshot((frame: HTMLImageElement) => {
          const canvas = document.createElement('canvas')
          const pictures = places.map(({ text, left, right, top, bottom }) => {
            canvas.width = Math.ceil(right - left)
            canvas.height = Math.ceil(bottom - top)
            canvas.getContext('2d')!.drawImage(frame, -Math.floor(left), -Math.floor(top))
            return [text, canvas.toDataURL()]
          })
          resolve(Object.fromEntries(pictures))
        })
      }),
    places,
  )
}

/** The click areas of the open list's rows. */
async function battleListRows(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const menu = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    return (menu.list as Phaser.GameObjects.Rectangle[])
      .filter(({ type }) => type === 'Rectangle')
      .map((row, index) => {
        const { left, right, top, bottom } = row.getBounds()
        return { text: `row ${index + 1}`, left, right, top, bottom }
      })
  })
}

/** Opens a list, checks what it lies over, goes back, and answers how many rows it had. */
async function expectClearOfTeam(
  page: Page,
  list: 'ability' | 'item' | 'capture',
): Promise<number> {
  const before = await pictureTeam(page)
  await clickBattleCommand(page, list)
  const rows = await battleListRows(page)
  expect(rows.length).toBeGreaterThan(0)
  const back = (await battleListTexts(page)).find(({ text }) => text === '< Back')!
  expect(
    rows.filter((row) => overlaps(row, back)),
    `rows under Back in the ${list} list`,
  ).toEqual([])

  const withList = await pictureTeam(page)
  expect(
    Object.keys(before).filter((name) => withList[name] !== before[name]),
    `teammates under the ${list} list`,
  ).toEqual([])
  await clickBattleListText(page, '< Back')
  return rows.length
}

test.describe("With a full team, no name or health bar is under a battle list's panel", () => {
  // These fights are drawn without a graphics card.
  test.slow()

  test('four kinds of item, and every capsule', async ({ page }) => {
    await startFullTeamFight(page, 4)
    expect(await nameAndBarPlaces(page)).toHaveLength(5)
    await expectClearOfTeam(page, 'item')
    await expectClearOfTeam(page, 'capture')
  })

  test('few attacks, more, and the most', async ({ page }) => {
    await startFullTeamFight(page, 1)
    // How many attacks a fighter knows shapes the list, and this team knows four, six or ten.
    const sizes = new Set<number>()
    for (let turn = 1; turn <= 5 && sizes.size < 3; turn++) {
      sizes.add(await expectClearOfTeam(page, 'ability'))
      await clickBattleCommand(page, 'defend')
      await waitForPlayerTurn(page)
    }
    expect(sizes.size, 'different numbers of attacks in this team').toBe(3)
  })

  test('every kind of item', async ({ page }) => {
    await startFullTeamFight(page, 'every kind')
    await expectClearOfTeam(page, 'item')
  })
})
