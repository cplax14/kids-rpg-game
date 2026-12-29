import { test, expect, type Page } from '@playwright/test'
import {
  clickMiddle,
  contrasts,
  edgesOf,
  expectAllReadable,
  menuBoxes,
  offMiddle,
  readFrame,
  waitForScene,
  waitForTestExports,
} from './game-helpers'

/**
 * Intent: on the menu's Inventory page, an item's details say how much HP or MP it restores, and Use
 * Item either works or says why it cannot. The word for the item's kind sits in the middle of its
 * badge.
 * Source: a bug where every potion read +0 HP, Use Item did nothing for battle items without a word,
 * and a potion at full HP was spent for nothing. Another where the word Consumable sat against the
 * top edge of its badge.
 *
 * Intent: an Elixir restores up to 100 HP and up to 50 MP, and its details say both.
 * Source: a bug where it left MP as it was, and was refused at full HP with MP missing.
 *
 * Intent: the words for an item's kind on its badge, in the grid, picked or not, and in the details,
 * and the word Key on its filter while that is on, are easy to read, at 4.5 to 1 or more.
 * Source: a bug where they were white on yellow, green and blue, at 1.8 to 3.7 to 1, and on the lit
 * filter at 4.4.
 */

// The game is drawn without a graphics card, and loading it takes most of the time.
test.slow()

/** Opens the Inventory page with a new hero, who has 120 HP and 40 MP at most. */
async function openBag(
  page: Page,
  bag: Record<string, number>,
  stats: { currentHp?: number; currentMp?: number; maxMp?: number } = {},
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

test("an item's details show its kind in the middle of the badge", async ({ page }) => {
  await openBag(page, { 'Small Potion': 1 })
  await clickAndRead(page, 'Small Potion', ['^Consumable$'])
  const { left, right, top, bottom } = (await shownTexts(page)).find(
    ({ text }) => text === 'Consumable',
  )!

  const colorAt = await readFrame(page)
  // The badge is the only green this near the word.
  const nearby = {
    left: Math.floor(left) - 20,
    right: Math.ceil(right) + 20,
    top: Math.floor(top) - 20,
    bottom: Math.ceil(bottom) + 20,
  }
  const badge = edgesOf(colorAt, nearby, ([red, green, blue]) => green > Math.max(red, blue) + 20)
  // The page is as dark as the word, and shows at the badge's rounded corners.
  const withinCorners = {
    left: badge.left + 3,
    right: badge.right - 3,
    top: badge.top + 3,
    bottom: badge.bottom - 3,
  }
  const word = edgesOf(colorAt, withinCorners, ([, green]) => green < 90)
  const off = offMiddle(word, badge)
  expect(Math.abs(off.across), `Consumable is ${off.across} off the middle`).toBeLessThan(2)
  expect(Math.abs(off.down), `Consumable is ${off.down} off the middle`).toBeLessThan(2)
})

test('an Elixir shows and restores both HP and MP, and is kept once both are full', async ({
  page,
}) => {
  await openBag(page, { Elixir: 3 }, { currentHp: 10, currentMp: 5, maxMp: 90 })
  await clickAndRead(page, 'Elixir', [/\+100 HP and \+50 MP$/])
  await clickAndRead(page, 'Use Item', ['Hero recovered 100 HP and 50 MP!', '110/120', '55/90'])
  await clickAndRead(page, 'Use Item', ['Hero recovered 10 HP and 35 MP!', '120/120', '90/90'])
  await clickAndRead(page, 'Use Item', [/HP and MP are already full/])
  expect(await hpAndBag(page)).toEqual({ hp: 120, bag: { Elixir: 1 } })
})

test("an item's kind and the lit Key filter are easy to read", async ({ page }) => {
  const kinds = [
    ['Small Potion', 'Item', 'Consumable'],
    ['Capture Capsule', 'Capture', 'Capture'],
    ['Old Key', 'Key', 'Key Item'],
  ] as const
  await openBag(page, Object.fromEntries(kinds.map(([name]) => [name, 1])))
  // Capture and Key are each the word on a filter too, above the grid.
  const inGrid = async (word: string) =>
    (await shownTexts(page)).filter(({ text }) => text === word).sort((a, b) => b.top - a.top)[0]

  for (const [name, short, kind] of kinds) {
    const badge = await inGrid(short)
    const [notPicked] = await contrasts(page, [badge])
    expect.soft(notPicked, `${short} in the grid`).toBeGreaterThanOrEqual(4.5)

    await clickMiddle(page, badge)
    const inDetails = async () =>
      (await shownTexts(page)).find(({ text, left }) => text === kind && left > 750)
    await expect.poll(inDetails, `the details of ${name}`).toBeDefined()
    const [picked, details] = await contrasts(page, [badge, (await inDetails())!])
    expect.soft(picked, `${short} in the grid, once picked`).toBeGreaterThanOrEqual(4.5)
    expect.soft(details, `${kind} in the details`).toBeGreaterThanOrEqual(4.5)
  }

  const [filter] = (await shownTexts(page))
    .filter(({ text }) => text === 'Key')
    .sort((a, b) => a.top - b.top)
  await clickMiddle(page, filter)
  await expect.poll(() => inGrid('Small Potion'), 'the Key filter').toBeUndefined()
  const [lit] = await contrasts(page, [filter])
  expect.soft(lit, 'Key on its lit filter').toBeGreaterThanOrEqual(4.5)
})
