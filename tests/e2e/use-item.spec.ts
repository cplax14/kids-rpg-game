import { test, expect, type Page } from '@playwright/test'
import {
  clickMiddle,
  contrasts,
  edgesOf,
  clickText,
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
 * Intent: the words on the page's filters and item boxes, lit or not, are easy to read, at 4.5 to 1
 * or more.
 * Source: a bug where words for an item's kind were white on yellow, green and blue, at 1.8 to 4.4
 * to 1.
 */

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
  await clickMiddle(page, (await shownTexts(page)).find(({ text }) => text.replace('\n', ' ') === label)!)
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
  await clickAndRead(page, 'Small Potion', [/^Restores 30 HP/])

  await clickAndRead(page, 'Use', ['Hero recovered 30 HP!', '70/120'])
  expect(await hpAndBag(page)).toEqual({ hp: 70, bag: { 'Small Potion': 1 } })

  await clickAndRead(page, 'Use', ['Hero recovered 30 HP!', '100/120'])
  expect(await hpAndBag(page)).toEqual({ hp: 100, bag: {} })
})

test('says why an item cannot be used, without a Use button to press', async ({ page }) => {
  const bag = { 'Small Potion': 1, 'Small Ether': 1, Antidote: 1, 'Power Seed': 1 }
  await openBag(page, bag)
  for (const [name, reason] of [
    ['Small Potion', /HP is already full/],
    ['Small Ether', /MP is already full/],
    ['Antidote', /only in battle/],
    ['Power Seed', /only in battle/],
  ] as const) {
    // A long name is on two lines in its box
    await clickAndRead(page, name, [reason])
    expect((await shownTexts(page)).filter(({ text }) => text === 'Use')).toEqual([])
    expect(await hpAndBag(page), `after ${name}`).toEqual({ hp: 120, bag })
  }
})

test("an item box's count sits in the middle of its dark badge", async ({ page }) => {
  await openBag(page, { 'Small Potion': 7 })
  const { left, right, top, bottom } = (await shownTexts(page)).find(({ text }) => text === '7')!

  const colorAt = await readFrame(page)
  const nearby = {
    left: Math.floor(left) - 10,
    right: Math.ceil(right) + 10,
    top: Math.floor(top) - 6,
    bottom: Math.ceil(bottom) + 6,
  }
  // The badge is the only thing near the number darker than the box
  const badge = edgesOf(colorAt, nearby, ([red, green, blue]) => red < 20 && green < 24 && blue < 40)
  // The box shows at the badge's rounded corners, and the number is the only yellow in the badge
  const number = edgesOf(colorAt, badge, ([red, , blue]) => red > 150 && blue < 120)
  const off = offMiddle(number, badge)
  expect(Math.abs(off.across), `the count is ${off.across} off the middle`).toBeLessThan(3)
  expect(Math.abs(off.down), `the count is ${off.down} off the middle`).toBeLessThan(3)
})

test('an Elixir shows and restores both HP and MP, and is kept once both are full', async ({
  page,
}) => {
  await openBag(page, { Elixir: 3 }, { currentHp: 10, currentMp: 5, maxMp: 90 })
  await clickAndRead(page, 'Elixir', [/100 HP and 50 MP/])
  await clickAndRead(page, 'Use', ['Hero recovered 100 HP and 50 MP!', '110/120', '55/90'])
  await clickAndRead(page, 'Use', ['Hero recovered 10 HP and 35 MP!', '120/120', '90/90'])
  expect((await shownTexts(page)).filter(({ text }) => text === 'Use')).toEqual([])
  expect(await hpAndBag(page)).toEqual({ hp: 120, bag: { Elixir: 1 } })
})

test('the words on the filters and item boxes are easy to read, lit or not', async ({ page }) => {
  const names = ['Small Potion', 'Capture Capsule', 'Old Key', 'Fire Power-up']
  await openBag(page, Object.fromEntries(names.map((name) => [name, 1])))
  const words = ['All', 'Items', 'Capture', 'Key', 'Power-ups']
  const read = async () => {
    const boxes = (await shownTexts(page)).filter(({ text }) =>
      [...words, ...names].includes(text.replace('\n', ' ')),
    )
    const readings = await contrasts(page, boxes)
    for (const [index, { text }] of boxes.entries()) {
      expect.soft(readings[index], text).toBeGreaterThanOrEqual(4.5)
    }
  }
  // All is lit and the first box picked, and then Key and its own box
  await read()
  await clickText(page, 'Key')
  await expect.poll(async () => (await shownTexts(page)).map(({ text }) => text)).not.toContain('Small Potion')
  await read()
})
