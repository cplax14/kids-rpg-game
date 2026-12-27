import { test, expect, type Page } from '@playwright/test'
import {
  battleListTexts,
  clickBattleCommand,
  clickBattleListText,
  expectAllReadable,
  pickedFromBattleList,
  QUICK_FIGHT,
  setFightSpeed,
  startFullTeamFight,
  waitForPlayerTurn,
} from './game-helpers'

/**
 * Intent: with five or more kinds of usable item in the bag, the battle Item list shows every one
 * and Back fully on screen, each can be picked, and Back leaves without using one.
 * Source: a bug where the fifth kind and every later one, and Back, ran off the bottom of the screen.
 *
 * Intent: the list closes as soon as an item is picked.
 * Source: a bug where it stayed open, over the team, until the item's message had passed.
 */

/** What using an item would change: the bag, and whose turn it is. */
async function bagAndTurn(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const battle = (window as any).game.scene.getScene('BattleScene')
    const { inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(battle)
    return {
      bag: inventory.items.map(({ item, quantity }) => `${item.name} x${quantity}`),
      phase: battle.phase as string,
      turn: battle.currentTurnIndex as number,
      commandsShown: battle.hud.elements.commandMenu.visible as boolean,
    }
  })
}

test.describe('The battle Item list', () => {
  // These fights are drawn without a graphics card.
  test.slow()

  for (const kindCount of [5, 'every kind'] as const) {
    test(`shows and picks every item, and goes back, with ${kindCount === 5 ? 'five kinds' : kindCount} in the bag`, async ({
      page,
    }) => {
      const { usable: items } = await startFullTeamFight(page, kindCount)
      expect(items.length).toBeGreaterThanOrEqual(5)
      const before = await bagAndTurn(page)
      expect(before).toMatchObject({ phase: 'player_input', commandsShown: true })

      await clickBattleCommand(page, 'item')
      const texts = await battleListTexts(page)
      expect(texts.map(({ text }) => text).sort()).toEqual(
        [...items.flatMap(({ name }) => [name, 'x5']), '< Back'].sort(),
      )
      expectAllReadable(texts)

      await clickBattleListText(page, '< Back')
      expect(await battleListTexts(page)).toEqual([])
      expect(await bagAndTurn(page)).toEqual(before)

      for (const { id, name } of items) {
        await clickBattleCommand(page, 'item')
        // Held, since the next turn would close the list in any case.
        await setFightSpeed(page, 0)
        await clickBattleListText(page, name)
        expect(await pickedFromBattleList(page), `the item picked by clicking ${name}`).toBe(id)
        expect(await battleListTexts(page), `the list after picking ${name}`).toEqual([])
        await setFightSpeed(page, QUICK_FIGHT)
        await waitForPlayerTurn(page)
      }
    })
  }
})
