import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  clickMiddle,
  clickText,
  expectAllReadable,
  sceneBoxes,
  startNewGame,
  waitForScene,
  waitForTestExports,
} from './game-helpers'

/**
 * Intent: a player with many kinds of items, gear or quests can see and pick every one in the shop's
 * Sell list and on the menu's Equipment, Inventory and Quests pages.
 * Source: a bug where later rows of all four ran off the bottom of the screen, and the box that
 * compares stats covered gear from the sixth row on.
 */

/**
 * Opens a scene with every weapon and a bag filled up to its limit, with every kind of item for the
 * menu and with the kinds the shop buys for the shop.
 */
async function openWithFullBag(page: Page, scene: 'ShopScene' | 'MenuScene') {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  const owned = await page.evaluate((scene) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    type State = ReturnType<typeof GameStateManager.getGameState>
    const items: State['inventory']['items'][number]['item'][] = game.cache.json.get('items-data')
    const gear: State['inventory']['equipment'][number][] = game.cache.json.get('equipment-data')
    const state = GameStateManager.createInitialGameState('Hero')
    const bag = items
      .filter(({ sellPrice }) => scene === 'MenuScene' || sellPrice > 0)
      .slice(0, state.inventory.maxSlots)
      .map((item) => ({ item, quantity: Math.min(2, item.maxStack) }))
    const weapons = gear.filter(({ slot }) => slot === 'weapon')
    GameStateManager.setGameState(game, {
      ...state,
      player: {
        ...state.player,
        level: Math.max(...weapons.map(({ levelRequirement }) => levelRequirement)),
        equipment: { ...state.player.equipment, weapon: null },
      },
      inventory: {
        ...state.inventory,
        items: bag,
        equipment: weapons,
      },
    })
    game.scene.getScene('TitleScene').scene.start(scene, { shopId: 'village-shop', mode: 'sell' })
    return {
      items: bag,
      maxKinds: state.inventory.maxSlots,
      weapons: weapons.map(({ name }) => name),
    }
  }, scene)
  await waitForScene(page, scene)
  return owned
}

const tireHero = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    const stats = { ...state.player.stats, currentHp: 1, currentMp: 1 }
    GameStateManager.setGameState(game, { ...state, player: { ...state.player, stats } })
  })

async function bagAndWeapon(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    const { inventory, player } = __TEST_EXPORTS__.GameStateManager.getGameState(game)
    return {
      bag: inventory.items.map(
        ({ item, quantity }: { item: { name: string }; quantity: number }) =>
          `${item.name} x${quantity}`,
      ) as string[],
      weapon: (player.equipment.weapon?.name ?? null) as string | null,
    }
  })
}

const shownTexts = async (page: Page, scene: string): Promise<Box[]> =>
  (await sceneBoxes(page, scene)).filter(({ text }) => text !== 'click area')

/** The button nearest to the right of a row's name. */
function buttonOf(texts: Box[], name: string, button: string): Box {
  const row = texts.find(({ text }) => text === name)
  if (!row) throw new Error(`The list does not show ${name}`)
  const [nearest] = texts
    .filter(
      ({ text, left, top, bottom }) =>
        text === button && left > row.right && top < row.bottom && bottom > row.top,
    )
    .sort((a, b) => a.left - b.left)
  return nearest
}

// These lists are drawn without a graphics card.
test.slow()

test('the Sell list shows and sells every kind of item in a full bag', async ({ page }) => {
  const { items } = await openWithFullBag(page, 'ShopScene')
  expect(items.length).toBeGreaterThan(12)
  const texts = await shownTexts(page, 'ShopScene')
  const bag = items.map(({ item }) => `${item.name} x2`)
  expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(bag))
  expectAllReadable(texts)

  for (const [index, { item }] of items.entries()) {
    const { name } = item
    await clickMiddle(page, buttonOf(texts, `${name} x2`, 'Sell'))
    bag[index] = `${name} x1`
    await expect
      .poll(async () => (await bagAndWeapon(page)).bag, `the bag after selling ${name}`)
      .toEqual(bag)
  }
})

test('the Equipment page shows and equips every weapon, however many there are', async ({
  page,
}) => {
  const { weapons } = await openWithFullBag(page, 'MenuScene')
  expect(weapons.length).toBeGreaterThan(7)
  await clickText(page, 'Equipment')

  const listed = async () =>
    (await shownTexts(page, 'MenuScene')).filter(({ text }) => weapons.includes(text))
  const seen: string[] = []
  for (;;) {
    const rows = await listed()
    expectAllReadable(rows)
    seen.push(...rows.map(({ text }) => text))
    const lowest = rows[rows.length - 1]
    await page.mouse.move(lowest.left + 1, lowest.top + 1)
    await expect
      .poll(async () => (await shownTexts(page, 'MenuScene')).map(({ text }) => text))
      .toContain('Stat Bonus:')
    const texts = await shownTexts(page, 'MenuScene')
    expectAllReadable(texts)
    const next = texts.find(({ text }) => text === '▼')
    if (!next) break
    await clickMiddle(page, next)
    await expect.poll(async () => (await listed())[0].text).not.toBe(rows[0].text)
  }
  expect(seen).toEqual(weapons)

  // From the last piece back, since the last page then loses its only piece.
  for (const name of [...weapons].reverse()) {
    let texts = await shownTexts(page, 'MenuScene')
    if (!texts.some(({ text }) => text === name)) {
      await clickMiddle(page, texts.find(({ text }) => text === '▲')!)
      await expect.poll(async () => (await listed()).map(({ text }) => text)).toContain(name)
      texts = await shownTexts(page, 'MenuScene')
    }
    await clickMiddle(page, buttonOf(texts, name, 'Equip'))
    await expect.poll(async () => (await bagAndWeapon(page)).weapon).toBe(name)
    expect(await listed(), `the list after equipping ${name}`).not.toEqual([])
  }
})

// In halves that run side by side, since every item together takes most of the time limit on a busy
// computer.
for (const half of ['first', 'second']) {
  test(`the Inventory page shows, uses and drops every kind of item in a full bag, ${half} half`, async ({
    page,
  }) => {
    const { items, maxKinds } = await openWithFullBag(page, 'MenuScene')
    expect(items).toHaveLength(maxKinds)
    const fullPage = await shownTexts(page, 'MenuScene')
    expectAllReadable(fullPage)
    const boxes = items.map(({ item }) => {
      // A long name is on two lines in its box.
      const box = fullPage.find(({ text }) => text.replace('\n', ' ') === item.name)
      if (!box) throw new Error(`The page does not show ${item.name}`)
      return box
    })
    const boxesEnd = Math.max(...boxes.map(({ right }) => right))

    const left = items.map(({ item, quantity }) => ({ name: item.name, quantity }))
    const middle = Math.ceil(items.length / 2)
    const mine = [...items.entries()].filter(([index]) => index < middle === (half === 'first'))
    // From the last kind back, so that a kind that runs out moves none of the boxes still to click.
    for (const [index, { item }] of mine.reverse()) {
      await clickMiddle(page, boxes[index])
      let details: Box[] = []
      await expect
        .poll(async () => {
          details = (await shownTexts(page, 'MenuScene')).filter((text) => text.left > boxesEnd)
          return details.map(({ text }) => text)
        }, `the details beside the boxes after a click on ${item.name}`)
        .toContain(item.name)
      expectAllReadable(details)

      const presses = [
        ...(item.useEffect?.type.startsWith('heal') ? ['Use Item'] : []),
        ...(item.sellPrice > 0 ? ['Drop'] : []),
      ]
      // An item that has nothing to restore is refused.
      if (presses.includes('Use Item')) await tireHero(page)
      for (const press of presses) {
        await clickMiddle(page, details.find(({ text }) => text === press)!)
        left[index].quantity -= 1
        await expect
          .poll(
            async () => (await bagAndWeapon(page)).bag,
            `the bag after ${press} on ${item.name}`,
          )
          .toEqual(
            left
              .filter(({ quantity }) => quantity > 0)
              .map((kind) => `${kind.name} x${kind.quantity}`),
          )
      }
    }
  })
}

/** Opens the menu's Quests page with every quest the game has, all active or all completed. */
async function openWithEveryQuest(page: Page, tab: 'Active' | 'Completed') {
  // The page looks quests up in a list that only entering the village fills.
  await startNewGame(page)
  const quests = await page.evaluate((tab) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const quests: { questId: string; name: string; description: string }[] =
      game.cache.json.get('quests-data')
    const ids = quests.map(({ questId }) => questId)
    GameStateManager.setGameState(game, {
      ...GameStateManager.getGameState(game),
      activeQuests:
        tab === 'Active'
          ? ids.map((questId) => ({
              questId,
              status: 'active' as const,
              objectiveProgress: {},
              acceptedAt: '2026-01-01T00:00:00.000Z',
              completedAt: null,
            }))
          : [],
      completedQuestIds: tab === 'Completed' ? ids : [],
    })
    game.scene.getScene('WorldScene').scene.start('MenuScene')
    return quests
  }, tab)
  await waitForScene(page, 'MenuScene')
  await clickText(page, 'Quests')
  await clickText(page, tab)
  return quests
}

for (const tab of ['Active', 'Completed'] as const) {
  test(`the Quests page shows and opens every quest on the ${tab} tab`, async ({ page }) => {
    const quests = await openWithEveryQuest(page, tab)
    expect(quests.length).toBeGreaterThan(6)
    const rows = await shownTexts(page, 'MenuScene')
    expectAllReadable(rows)

    for (const { name, description } of quests) {
      const row = rows.find(({ text }) => text === name)
      if (!row) throw new Error(`The page does not show ${name}`)
      await clickMiddle(page, row)
      let texts: Box[] = []
      await expect
        .poll(async () => {
          texts = await shownTexts(page, 'MenuScene')
          return texts.map(({ text }) => text)
        }, `the page after a click on ${name}`)
        .toContain(description)
      expectAllReadable(texts)
    }
  })
}
