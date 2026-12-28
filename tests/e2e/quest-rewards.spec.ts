import { test, expect, type Page } from '@playwright/test'
import { answer, readToTheEnd, startNewGame, talkTo, waitForScene } from './game-helpers'

/**
 * Intent: a player who finishes a quest finds the reward it names in the bag.
 * Source: a bug where Monster Friendship waited for a talk with a person who had left the game, and
 * where a reward that would take a stack past its limit was left out without a word.
 */

const inBag = (page: Page, itemId: string): Promise<number> =>
  page.evaluate((itemId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return inventory.items.find(({ item }) => item.itemId === itemId)?.quantity ?? 0
  }, itemId)

// The whole game is loaded, and the village drawn once, without a graphics card.
test.slow()

test('Monster Friendship can be taken and finished, and adds its Stardust Charm to a full stack', async ({
  page,
}) => {
  await startNewGame(page)
  const limit = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    type State = ReturnType<typeof GameStateManager.getGameState>
    const items: State['inventory']['items'][number]['item'][] = game.cache.json.get('items-data')
    const charm = items.find(({ itemId }) => itemId === 'stardust-charm')!
    const state = GameStateManager.getGameState(game)
    GameStateManager.setGameState(game, {
      ...state,
      inventory: { ...state.inventory, items: [{ item: charm, quantity: charm.maxStack }] },
    })
    // The village goes on but is not drawn: without a graphics card each frame of it takes so long
    // that a busy computer runs the test out of time.
    game.scene.getScene('WorldScene').scene.setVisible(false)
    return charm.maxStack
  })

  await talkTo(page, 'guide')
  await answer(page, 'Any quests for me?')
  await answer(page, 'Monster Friendship (Lv.1)')
  await answer(page, "I'll visit her!")
  await readToTheEnd(page)
  await page.keyboard.press('Space')
  await waitForScene(page, 'WorldScene')

  await talkTo(page, 'evolution-sage')
  await answer(page, 'Turn in Monster Friendship quest')
  await expect.poll(() => inBag(page, 'stardust-charm')).toBe(limit + 1)
})
