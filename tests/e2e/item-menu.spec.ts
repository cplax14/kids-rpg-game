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
 *
 * Intent: a potion or ether used on a fighter whose HP or MP is already full says so, is kept and does
 * not cost the turn, and an Elixir restores up to 100 HP and up to 50 MP.
 * Source: a bug where a fighter at full HP lost the potion and the turn, and one where an Elixir left
 * MP as it was.
 *
 * Intent: an item that would do nothing, such as a cure the fighter does not need, says so, is kept and
 * does not cost the turn.
 * Source: a bug where a cure or a Monster Treat that did nothing cost the turn.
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

/**
 * Uses an item from the list, and answers what the fight says once the next turn starts. The fight is
 * held while that is read, since it runs so fast that an enemy's message could take its place.
 */
async function useItem(page: Page, name: string): Promise<string> {
  await clickBattleCommand(page, 'item')
  await setFightSpeed(page, 0)
  await clickBattleListText(page, name)
  const said = await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { phase, hud } = (window as any).game.scene.getScene('BattleScene')
    return phase === 'executing' && (hud.messageText.text as string)
  })
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  return said.jsonValue() as Promise<string>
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

  test('keeps an item that would do nothing, and the turn', async ({ page }) => {
    await startFullTeamFight(page, 'every kind', { isRested: true })
    const before = await bagAndTurn(page)
    expect(await useItem(page, 'Small Potion')).toMatch(/'s HP is already full\.$/)
    expect(await bagAndTurn(page)).toEqual(before)
    expect(await useItem(page, 'Small Ether')).toMatch(/'s MP is already full\.$/)
    expect(await bagAndTurn(page)).toEqual(before)
    expect(await useItem(page, 'Elixir')).toMatch(/'s HP and MP are already full\.$/)
    expect(await bagAndTurn(page)).toEqual(before)
    expect(await useItem(page, 'Wake Herb')).toMatch(/ is not asleep\.$/)
    expect(await bagAndTurn(page)).toEqual(before)
    expect(await useItem(page, 'Monster Treat')).toBe('Monster Treat has no effect.')
    expect(await bagAndTurn(page)).toEqual(before)

    await clickBattleCommand(page, 'defend')
    await expect.poll(async () => (await bagAndTurn(page)).turn).not.toBe(before.turn)
  })

  test('restores both HP and MP with an Elixir, which uses the turn', async ({ page }) => {
    await startFullTeamFight(page, 'every kind')
    const before = await bagAndTurn(page)
    expect(await useItem(page, 'Elixir')).toMatch(/ recovered 100 HP and 50 MP!$/)
    const after = await bagAndTurn(page)
    expect(after.turn).not.toBe(before.turn)
    expect(after.bag).toEqual(before.bag.map((entry) => entry.replace('Elixir x5', 'Elixir x4')))
  })
})
