import { test, expect, type Page } from '@playwright/test'
import { clickMiddle, clickText, menuBoxes, waitForScene, waitForTestExports } from './game-helpers'

/**
 * Intent: pressing Remove under a worn piece of gear on the menu's Equipment page takes it off and
 * puts it back in the list.
 * Source: a bug where the click area of the whole card lay over Remove and took the press.
 */

const SLOTS = [
  { slot: 'helmet', title: 'Helmet' },
  { slot: 'weapon', title: 'Weapon' },
  { slot: 'armor', title: 'Armor' },
  { slot: 'accessory', title: 'Accessory' },
] as const

type Slot = (typeof SLOTS)[number]['slot']

/** Opens the menu with the first piece of each slot worn and every other piece in the bag. */
async function openMenuWearingGear(page: Page) {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  const worn = await page.evaluate(
    (slots) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { GameStateManager } = window.__TEST_EXPORTS__!
      type State = ReturnType<typeof GameStateManager.getGameState>
      const gear: State['inventory']['equipment'][number][] = game.cache.json.get('equipment-data')
      const first = (slot: string) => gear.find((piece) => piece.slot === slot)!
      const [helmet, weapon, armor, accessory] = slots.map(first)
      const state = GameStateManager.createInitialGameState('Hero')
      GameStateManager.setGameState(game, {
        ...state,
        player: { ...state.player, equipment: { helmet, weapon, armor, accessory } },
        inventory: {
          ...state.inventory,
          equipment: gear.filter((piece) => first(piece.slot) !== piece),
        },
      })
      game.scene.getScene('TitleScene').scene.start('MenuScene')
      return {
        helmet: helmet.name,
        weapon: weapon.name,
        armor: armor.name,
        accessory: accessory.name,
      }
    },
    SLOTS.map(({ slot }) => slot),
  )
  await waitForScene(page, 'MenuScene')
  return worn
}

const ownedGear = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { player, inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    const { helmet, weapon, armor, accessory } = player.equipment
    return {
      worn: {
        helmet: helmet?.name ?? null,
        weapon: weapon?.name ?? null,
        armor: armor?.name ?? null,
        accessory: accessory?.name ?? null,
      },
      bag: inventory.equipment.map(({ name }) => name),
    }
  })

async function clickRemoveUnder(page: Page, title: string) {
  const texts = await menuBoxes(page)
  const card = texts.find(({ text }) => text === title)!
  const middle = (card.left + card.right) / 2
  const [remove] = texts
    .filter(
      ({ text, left, right, top }) =>
        text === 'Remove' && left < middle && right > middle && top > card.bottom,
    )
    .sort((a, b) => a.top - b.top)
  await clickMiddle(page, remove)
}

// Without a graphics card the menu takes long to draw.
test.slow()

test('Remove takes off that piece of gear and shows it in its list', async ({ page }) => {
  const worn: Record<Slot, string | null> = await openMenuWearingGear(page)
  const { bag } = await ownedGear(page)
  await clickText(page, 'Equipment')

  for (const { slot, title } of SLOTS) {
    const piece = worn[slot]!
    await clickRemoveUnder(page, title)
    worn[slot] = null
    bag.push(piece)
    await expect
      .poll(() => ownedGear(page), `the gear after removing ${piece}`)
      .toEqual({
        worn,
        bag,
      })
    expect((await menuBoxes(page)).map(({ text }) => text)).toContain(piece)
  }
})
