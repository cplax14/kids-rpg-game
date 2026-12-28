import { test, expect, type Page } from '@playwright/test'
import { clickMiddle, sceneBoxes, startNewGame, waitForScene } from './game-helpers'

/**
 * Intent: a player who finishes a quest finds the reward it names in the bag.
 * Source: a bug where Monster Friendship waited for a talk with a person who had left the game, and
 * where a reward that would take a stack past its limit was left out without a word.
 */

/** Sets the hero down beside a person in the village and talks to them. */
async function talkTo(page: Page, npcId: string): Promise<void> {
  await page.evaluate(
    (npcId) =>
      new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game } = window as any
        const world = game.scene.getScene('WorldScene')
        const { x, y } = world.npcs
          .find((npc: { getNpcId(): string }) => npc.getNpcId() === npcId)
          .getInteractionZone()
        // A fight with a passing monster would take the place of the talk.
        for (const monster of world.roamingMonsters) monster.destroy()
        world.roamingMonsters = []
        world.player.sprite.body.reset(x, y + 34)
        // The game learns who is near on one step and reads the key on the next.
        game.events.once('poststep', () => game.events.once('poststep', () => resolve()))
      }),
    npcId,
  )
  await page.keyboard.press('KeyE')
  await waitForScene(page, 'DialogScene')
}

/** Skips the rest of a text that is still being typed out. */
async function readToTheEnd(page: Page): Promise<void> {
  const typing = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const dialog = (window as any).game.scene.getScene('DialogScene')
      return dialog.isTyping as boolean
    })
  if (await typing()) await page.keyboard.press('Space')
  await expect.poll(typing).toBe(false)
}

async function answer(page: Page, choice: string): Promise<void> {
  await readToTheEnd(page)
  const shown = () => sceneBoxes(page, 'DialogScene')
  await expect.poll(async () => (await shown()).map(({ text }) => text)).toContain(choice)
  await clickMiddle(page, (await shown()).find(({ text }) => text === choice)!)
}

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
