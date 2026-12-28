import { test, expect, type Page } from '@playwright/test'
import {
  clickMiddle,
  expectAllReadable,
  menuBoxes,
  waitForScene,
  waitForTestExports,
} from './game-helpers'

/**
 * Intent: on the menu's Inventory page, an item's details say how much HP or MP it restores, and Use
 * Item either works or says why it cannot.
 * Source: a bug where every potion read +0 HP, Use Item did nothing for battle items without a word,
 * and a potion at full HP was spent for nothing.
 */

/** Opens the Inventory page with a new hero, who has 120 HP and 40 MP at most. */
async function openBag(
  page: Page,
  bag: Record<string, number>,
  stats: { currentHp?: number } = {},
) {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  await page.evaluate(
    ({ bag, stats }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game } = window as any
      const { GameStateManager } = window.__TEST_EXPORTS__!
      type State = ReturnType<typeof GameStateManager.getGameState>
      const items: State['inventory']['items'][number]['item'][] = game.cache.json.get('items-data')
      const state = GameStateManager.createInitialGameState('Hero')
      GameStateManager.setGameState(game, {
        ...state,
        player: { ...state.player, stats: { ...state.player.stats, ...stats } },
        inventory: {
          ...state.inventory,
          items: Object.entries(bag).map(([name, quantity]) => ({
            item: items.find((item) => item.name === name)!,
            quantity,
          })),
        },
      })
      game.scene.getScene('TitleScene').scene.start('MenuScene')
    },
    { bag, stats },
  )
  await waitForScene(page, 'MenuScene')
}

const hpAndBag = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { player, inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return {
      hp: player.stats.currentHp,
      bag: Object.fromEntries(inventory.items.map(({ item, quantity }) => [item.name, quantity])),
    }
  })

const shownTexts = async (page: Page) =>
  (await menuBoxes(page)).filter(({ text }) => text !== 'click area')

async function clickAndRead(page: Page, label: string, expected: (string | RegExp)[]) {
  await clickMiddle(page, (await shownTexts(page)).find(({ text }) => text === label)!)
  for (const words of expected) {
    await expect
      .poll(async () => (await shownTexts(page)).map(({ text }) => text), `after ${label}`)
      .toContainEqual(expect.stringMatching(words))
  }
  expectAllReadable(await shownTexts(page))
}

test('a potion shows what it restores, and using it heals, down to the last one', async ({
  page,
}) => {
  await openBag(page, { 'Small Potion': 2 }, { currentHp: 40 })
  await clickAndRead(page, 'Small Potion', [/\+30 HP$/])

  await clickAndRead(page, 'Use Item', ['Hero recovered 30 HP!', '70/120'])
  expect(await hpAndBag(page)).toEqual({ hp: 70, bag: { 'Small Potion': 1 } })

  await clickAndRead(page, 'Use Item', ['Hero recovered 30 HP!', '100/120'])
  expect(await hpAndBag(page)).toEqual({ hp: 100, bag: {} })
})

test('Use Item says why an item cannot be used, and keeps it', async ({ page }) => {
  const bag = { 'Small Potion': 1, 'Small Ether': 1, Antidote: 1, 'Power Seed': 1 }
  await openBag(page, bag)
  for (const [name, reason] of [
    ['Small Potion', /HP is already full/],
    ['Small Ether', /MP is already full/],
    ['Antidote', /only in battle/],
    ['Power Seed', /only in battle/],
  ] as const) {
    await clickAndRead(page, name, ['^Use Item$'])
    await expect
      .poll(
        async () =>
          (await shownTexts(page)).filter(({ text }) => /already full|only in battle/.test(text)),
        `the last item's answer, once ${name} is picked`,
      )
      .toEqual([])
    await clickAndRead(page, 'Use Item', [reason])
    expect(await hpAndBag(page), `after ${name}`).toEqual({ hp: 120, bag })
  }
})
