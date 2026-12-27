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

/** Pictures of the two strips of screen that hold the team's names and health bars. */
async function pictureTeam(page: Page): Promise<Record<string, Buffer>> {
  const places = await nameAndBarPlaces(page)
  const pictures: Record<string, Buffer> = {}
  for (const top of new Set(places.map((place) => place.top))) {
    const strip = places.filter((place) => place.top === top)
    const x = Math.min(...strip.map(({ left }) => left))
    pictures[strip.map(({ text }) => text).join(', ')] = await page.screenshot({
      clip: {
        x,
        y: top,
        width: Math.max(...strip.map(({ right }) => right)) - x,
        height: Math.max(...strip.map(({ bottom }) => bottom)) - top,
      },
    })
  }
  return pictures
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

async function whoseTurn(page: Page): Promise<string> {
  return page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('BattleScene').hud.getActiveCombatantId(),
  )
}

/** Opens a list, checks what it lies over, and goes back. */
async function expectClearOfTeam(page: Page, list: 'ability' | 'item' | 'capture'): Promise<void> {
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
  for (const [names, picture] of Object.entries(before)) {
    expect(withList[names].equals(picture), `the ${list} list leaves ${names} in view`).toBe(true)
  }
  await clickBattleListText(page, '< Back')
}

test.describe("With a full team, no name or health bar is under a battle list's panel", () => {
  // These fights are drawn without a graphics card.
  test.slow()

  test('attacks on every turn, four kinds of item, and every capsule', async ({ page }) => {
    await startFullTeamFight(page, 4)
    expect(await nameAndBarPlaces(page)).toHaveLength(5)

    await expectClearOfTeam(page, 'item')
    await expectClearOfTeam(page, 'capture')
    // Everyone knows different attacks, and how many there are shapes the list.
    const seen = new Set<string>()
    while (seen.size < 5) {
      seen.add(await whoseTurn(page))
      await expectClearOfTeam(page, 'ability')
      await clickBattleCommand(page, 'defend')
      await waitForPlayerTurn(page)
    }
  })

  test('every kind of item', async ({ page }) => {
    await startFullTeamFight(page, 'every kind')
    await expectClearOfTeam(page, 'item')
  })
})
