import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  clickBattleCommand,
  clickCanvas,
  longestNamedMonster,
  pictureBoxes,
  sceneBoxes,
  setFightSpeed,
  startFullTeamFight,
  waitForPlayerTurn,
} from './game-helpers'

/**
 * Intent: the turn tag of the hero and of the two monsters in the top row can be read in full while
 * the last message is still up. The message shares its place with the prompt for choosing a target,
 * so only one of them is up at a time.
 * Source: a bug where the message box covered the upper half of every turn tag in the top row, and
 * one where the prompt stayed up after Defend was picked instead of a target. A pet grown by Size
 * has a higher head, and its tag must still cover neither the message nor the top row's health bars.
 */

async function battleText(page: Page, part: string): Promise<Box | undefined> {
  return (await sceneBoxes(page, 'BattleScene')).find(({ text }) => text.includes(part))
}

/** The last message, or nothing while its box is hidden. */
async function shownMessage(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { elements, messageText } = (window as any).game.scene.getScene('BattleScene').hud
    return elements.messageBox.visible ? messageText.text : null
  })
}

/** Checks that a text looks the same in one paused frame with the message and without it. */
async function expectClearOfMessage(page: Page, box: Box): Promise<void> {
  const change = (isPaused: boolean, isMessageVisible: boolean) =>
    page.evaluate(
      ({ isPaused, isMessageVisible }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { sys, hud } = (window as any).game.scene.getScene('BattleScene')
        if (isPaused) sys.pause()
        else sys.resume()
        hud.elements.messageBox.setVisible(isMessageVisible)
      },
      { isPaused, isMessageVisible },
    )

  const wasVisible = (await shownMessage(page)) !== null
  await change(true, wasVisible)
  const seen = await pictureBoxes(page, [box])
  await change(true, false)
  const whole = await pictureBoxes(page, [box])
  await change(false, wasVisible)
  expect(seen[box.text] === whole[box.text], `${box.text} is clear of the message`).toBe(true)
}

/** Clicks Attack, which asks for a target against two monsters, and answers the prompt. */
async function startChoosingTarget(page: Page): Promise<Box> {
  await clickBattleCommand(page, 'attack')
  const prompt = await battleText(page, 'Select target')
  expect(prompt).toBeDefined()
  return prompt!
}

test.describe('The battle message', () => {
  test.beforeEach(async ({ page }) => {
    // The longest name has the highest turn tag, on two lines, and the widest prompt.
    const { speciesId } = longestNamedMonster()
    await startFullTeamFight(page, 1, {
      monsters: Array(4).fill(speciesId),
      wild: [speciesId, speciesId],
    })
  })

  test('leaves every turn tag in the top row in full view', async ({ page }) => {
    const places: number[] = []
    for (let turn = 1; turn <= 5; turn++) {
      const tag = (await battleText(page, "'s turn"))!
      const isTopRow = tag.bottom < 360
      if (isTopRow) {
        expect(await shownMessage(page)).toBeTruthy()
        await expectClearOfMessage(page, tag)
        places.push((tag.left + tag.right) / 2)
      }
      await clickBattleCommand(page, 'defend')
      await waitForPlayerTurn(page)
    }
    expect(places.sort((a, b) => a - b)).toEqual([770, 950, 1130])
  })

  test("keeps a grown pet's tag off the message and the top row's health bars", async ({ page }) => {
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      const big = {
        effect: { id: 'power-up-big', name: 'Big', type: 'big', duration: 99, magnitude: 0 },
        turnsRemaining: 99,
        appliedBy: 'test',
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const grow = (c: any) => (c.isPlayer && c.isMonster ? { ...c, statusEffects: [big] } : c)
      scene.battle = {
        ...scene.battle,
        playerSquad: scene.battle.playerSquad.map(grow),
        turnOrder: scene.battle.turnOrder.map(grow),
      }
    })
    // Sizes are drawn as a turn starts.
    await clickBattleCommand(page, 'defend')
    await waitForPlayerTurn(page)

    // The top row's boxes start at 337 and are 65 tall; the lower row's turn tags are below the middle.
    const barsBottom = 402
    const rows = new Set<string>()
    for (let turn = 1; turn <= 6; turn++) {
      const tag = (await battleText(page, "'s turn"))!
      if (!tag.text.startsWith('Hero')) {
        if (tag.bottom < 360) {
          rows.add('top')
          await expectClearOfMessage(page, tag)
        } else {
          rows.add('lower')
          expect(tag.top, `${tag.text} is below the bars`).toBeGreaterThanOrEqual(barsBottom)
        }
      }
      await clickBattleCommand(page, 'defend')
      await waitForPlayerTurn(page)
    }
    expect([...rows].sort()).toEqual(['lower', 'top'])
  })

  test('makes room for the prompt for choosing a target, and is back after Cancel', async ({
    page,
  }) => {
    const message = await shownMessage(page)
    expect(message).toBeTruthy()

    await expectClearOfMessage(page, await startChoosingTarget(page))
    const cancel = (await battleText(page, 'Cancel'))!
    await clickCanvas(page, (cancel.left + cancel.right) / 2, (cancel.top + cancel.bottom) / 2)
    expect(await battleText(page, 'Select target')).toBeUndefined()
    expect(await shownMessage(page)).toBe(message)
  })

  test('takes the place of the prompt when Defend is picked instead of a target', async ({
    page,
  }) => {
    await startChoosingTarget(page)
    await setFightSpeed(page, 0)
    await clickBattleCommand(page, 'defend')
    expect(await shownMessage(page)).toContain('is defending!')
    expect(await battleText(page, 'Select target')).toBeUndefined()
  })
})
