import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  buttonOf,
  clickMiddle,
  clickText,
  expectAllReadable,
  openQuestsPage,
  questData,
  sceneBoxes,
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

  // A long name is on two lines in its box, and shows again beside the slot that wears it and below
  const texts = async () =>
    (await shownTexts(page, 'MenuScene')).map((box) => ({ ...box, text: box.text.replaceAll('\n', ' ') }))
  /** The names in the list's boxes, right of the hero. */
  const listed = async () => {
    const all = await texts()
    const heading = all.find(({ text }) => text === 'Weapons to try')!
    const below = all.find(({ text }) => text === 'Wear it' || text === 'Take off' || text.startsWith('You can wear'))
    return all.filter(
      (box) => weapons.includes(box.text) && box.left >= heading.left && (!below || box.bottom < below.top - 20),
    )
  }
  const press = async (label: string) => clickMiddle(page, (await texts()).find(({ text }) => text === label)!)

  const seen = new Set<string>()
  for (let presses = 0; presses <= weapons.length; presses++) {
    const boxes = await listed()
    expectAllReadable(boxes)
    for (const { text } of boxes) seen.add(text)
    if (seen.size === weapons.length) break
    await press('▼')
    await expect.poll(async () => (await listed()).map(({ text }) => text)).not.toEqual(boxes.map(({ text }) => text))
  }
  expect([...seen].sort()).toEqual([...weapons].sort())

  // From the last piece back, since the last rows then lose their only piece.
  for (const name of [...weapons].reverse()) {
    for (let presses = 0; presses < 8 && !(await listed()).some(({ text }) => text === name); presses++) {
      await press('▲')
    }
    await clickMiddle(page, (await listed()).find(({ text }) => text === name)!)
    await press('Wear it')
    await expect.poll(async () => (await bagAndWeapon(page)).weapon).toBe(name)
    expect(await listed(), `the list after equipping ${name}`).not.toEqual([])
  }
})

/** Scrolls the Inventory page's boxes until the item's is on show, and clicks it. */
async function pickItem(page: Page, name: string): Promise<void> {
  // A long name is on two lines in its box, and the picked item's name shows beside the boxes too
  const box = async () =>
    (await shownTexts(page, 'MenuScene'))
      .filter(({ text }) => text.replace('\n', ' ') === name)
      .sort((a, b) => a.left - b.left)
      .find(({ left }) => left < 900)
  for (const arrow of ['▲', '▼']) {
    for (let presses = 0; presses < 4 && !(await box()); presses++) {
      await clickText(page, arrow)
    }
  }
  await clickMiddle(page, (await box())!)
}

// In halves that run side by side, since every item together takes most of the time limit on a busy
// computer.
for (const half of ['first', 'second']) {
  test(`the Inventory page shows, uses and drops every kind of item in a full bag, ${half} half`, async ({
    page,
  }) => {
    const { items, maxKinds } = await openWithFullBag(page, 'MenuScene')
    expect(items).toHaveLength(maxKinds)
    expectAllReadable(await shownTexts(page, 'MenuScene'))

    const left = items.map(({ item, quantity }) => ({ name: item.name, quantity }))
    const middle = Math.ceil(items.length / 2)
    const mine = [...items.entries()].filter(([index]) => index < middle === (half === 'first'))
    for (const [index, { item }] of mine) {
      await pickItem(page, item.name)
      let texts: Box[] = []
      await expect
        .poll(async () => {
          texts = await shownTexts(page, 'MenuScene')
          return texts.map(({ text }) => text)
        }, `the details beside the boxes after a click on ${item.name}`)
        .toContain(item.description)
      expectAllReadable(texts)

      const presses = [
        ...(item.useEffect?.type.startsWith('heal') ? ['Use'] : []),
        ...(item.sellPrice > 0 ? ['Drop one'] : []),
      ]
      // An item that has nothing to restore has no Use button
      if (presses.includes('Use')) {
        await tireHero(page)
        // The page looks at the hero again when it is drawn
        await clickText(page, 'All')
        await pickItem(page, item.name)
      }
      for (const press of presses) {
        await clickText(page, press)
        if (press === 'Drop one') await clickText(page, 'Drop it')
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

for (const tab of ['Active', 'Completed'] as const) {
  test(`the Quests page shows and opens every quest on the ${tab} tab`, async ({ page }) => {
    const quests = questData()
    expect(quests.length).toBeGreaterThan(6)
    await openQuestsPage(
      page,
      tab === 'Active'
        ? { active: quests.map(({ questId }) => ({ questId })) }
        : { completed: quests.map(({ questId }) => questId) },
    )
    await clickText(page, tab)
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
