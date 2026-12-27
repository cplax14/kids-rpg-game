import { test, expect, type Page } from '@playwright/test'
import {
  type Box,
  clickText,
  expectAllReadable,
  sceneBoxes,
  waitForScene,
  waitForTestExports,
} from './game-helpers'

/**
 * Intent: a player with many kinds of items or gear can see and pick every one in the shop's Sell
 * list and on the menu's Equipment page.
 * Source: a bug where later rows of both lists ran off the bottom of the screen, and the box that
 * compares stats covered gear from the sixth row on.
 */

/** Opens a scene with two of every kind the shop buys, up to a full bag, and with every weapon. */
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
    const sellable = items
      .filter(({ sellPrice }) => sellPrice > 0)
      .slice(0, state.inventory.maxSlots)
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
        items: sellable.map((item) => ({ item, quantity: 2 })),
        equipment: weapons,
      },
    })
    game.scene.getScene('TitleScene').scene.start(scene, { shopId: 'village-shop', mode: 'sell' })
    return {
      items: sellable.map(({ name }) => name),
      weapons: weapons.map(({ name }) => name),
    }
  }, scene)
  await waitForScene(page, scene)
  return owned
}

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

/** Playwright's own click waits for several drawn frames, which takes long without a graphics card. */
const clickMiddle = (page: Page, { left, right, top, bottom }: Box) =>
  page.mouse.click((left + right) / 2, (top + bottom) / 2)

// These lists are drawn without a graphics card.
test.slow()

test('the Sell list shows and sells every kind of item in a full bag', async ({ page }) => {
  const { items } = await openWithFullBag(page, 'ShopScene')
  expect(items.length).toBeGreaterThan(12)
  const texts = await shownTexts(page, 'ShopScene')
  const bag = items.map((name) => `${name} x2`)
  expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(bag))
  expectAllReadable(texts)

  for (const [index, name] of items.entries()) {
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
