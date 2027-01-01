import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import {
  answer,
  buttonOf,
  clearMonsters,
  clickMiddle,
  clickText,
  enterArea,
  expectAllReadable,
  markTutorialComplete,
  pictureBoxes,
  pressContinue,
  readToTheEnd,
  sceneBoxes,
  startNewGame,
  talkTo,
  waitForScene,
  waitForTestExports,
} from './game-helpers'

/**
 * Intent: the village shop sells more gear as the player reaches new areas, says so once on the map,
 * and tells what a piece is, what it changes and whether the hero can wear it before the player pays.
 * Source: the plan for the gear no player could get: the shop takes 23 of the pieces.
 */

const NEWS = 'The village shop has new gear!'
const AREAS = ['whispering-forest', 'crystal-caves', 'volcanic-peak', 'shadow-marsh']

const equipment: {
  name: string
  slot: string
  levelRequirement: number
  statModifiers: { magicAttack?: number }
  specialEffect?: string
}[] = JSON.parse(readFileSync('public/assets/data/equipment.json', 'utf8'))

async function openGearList(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    game.scene.getScene('WorldScene').scene.launch('ShopScene', {
      shopId: 'village-shop',
      mode: 'gear',
    })
  })
  await waitForScene(page, 'ShopScene')
}

const shopTexts = async (page: Page) =>
  (await sceneBoxes(page, 'ShopScene')).filter(({ text }) => text !== 'click area')

const gearNames = async (page: Page): Promise<string[]> =>
  (await shopTexts(page))
    .map(({ text }) => text)
    .filter((text) => equipment.some(({ name }) => name === text))

/** The lines of news still waiting to be shown, or showing now. */
const waitingNews = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { news } = game.scene.getScene('WorldScene')
    return news.waiting.map(({ text }: { text: string }) => text)
  })

test('the shop gets new gear with each new area, says so once, and keeps it after a load', async ({
  page,
}) => {
  await startNewGame(page)
  await clearMonsters(page)
  await waitForTestExports(page)
  const tutorials: { id: string }[] = JSON.parse(
    readFileSync('public/assets/data/tutorials.json', 'utf8'),
  )
  for (const { id } of tutorials) await markTutorialComplete(page, id)

  await openGearList(page)
  expect(await gearNames(page)).toHaveLength(7)
  await clickText(page, 'X Close', 'ShopScene')

  await enterArea(page, 'whispering-forest')
  await expect
    .poll(async () => (await sceneBoxes(page, 'WorldScene')).map(({ text }) => text))
    .toContain(NEWS)
  await expect.poll(() => waitingNews(page), { timeout: 60_000 }).not.toContain(NEWS)
  await enterArea(page, 'sunlit-village')
  await enterArea(page, 'whispering-forest')
  expect(await waitingNews(page)).not.toContain(NEWS)

  await enterArea(page, 'sunlit-village')
  await openGearList(page)
  const sold = await gearNames(page)
  expect(sold).toHaveLength(13)
  await clickText(page, 'X Close', 'ShopScene')

  await page.keyboard.press('F5')
  await page.reload()
  await waitForScene(page, 'TitleScene')
  await pressContinue(page)
  await clickText(page, 'Slot 1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
  expect(await waitingNews(page)).not.toContain(NEWS)
  await openGearList(page)
  expect(await gearNames(page)).toEqual(sold)
})

test('the full gear list can be read, and says what a piece does before the player pays', async ({
  page,
}) => {
  await startNewGame(page)
  await waitForTestExports(page)
  await page.evaluate((areas) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    const worn = game.cache.json
      .get('equipment-data')
      .find(({ equipmentId }: { equipmentId: string }) => equipmentId === 'wooden-sword')
    GameStateManager.setGameState(game, {
      ...state,
      player: {
        ...state.player,
        level: 3,
        gold: 5000,
        equipment: { ...state.player.equipment, weapon: worn },
      },
      visitedAreas: ['sunlit-village', ...areas],
    })
  }, AREAS)
  await openGearList(page)

  const list = await shopTexts(page)
  const names = await gearNames(page)
  expect(names).toHaveLength(29)
  expectAllReadable(list)
  const noteUnder = (name: string): string => {
    const row = list.find(({ text }) => text === name)!
    return list.find(
      ({ text, left, top }) =>
        text.includes(' · ') &&
        Math.abs(left - row.left) < 5 &&
        top >= row.bottom - 3 &&
        top < row.bottom + 10,
    )!.text
  }
  expect(noteUnder('Wooden Sword')).toBe('Weapon · Lv 1')
  expect(noteUnder('Iron Sword')).toBe('Weapon · Needs Lv 5')
  expect(noteUnder('Wooden Staff')).toBe('Weapon · Lv 1 · Magic attacks, first at Lv 15')
  expect(noteUnder('Mythril Staff')).toBe('Weapon · Needs Lv 15 · Magic attacks, first at Lv 15')

  // The pointer on each row in turn, so that the longest details are read beside the whole list
  for (const name of names) {
    const row = list.find(({ text }) => text === name)!
    await page.mouse.move(row.left + 1, row.top + 1)
    const texts = await shopTexts(page)
    expectAllReadable(texts)
    const { slot, levelRequirement, statModifiers, specialEffect } = equipment.find(
      (piece) => piece.name === name,
    )!
    const shown = texts.map(({ text }) => text.replace(/\n/g, ' '))
    expect(shown).toContain(`Level: ${levelRequirement}`)
    const isWeapon = slot === 'weapon'
    expect(shown).toContain(isWeapon ? 'Next to your Wooden Sword:' : 'Next to wearing nothing:')
    expect(shown.some((text) => text.startsWith('You are level 3.'))).toBe(levelRequirement > 3)
    expect(shown.some((text) => text.startsWith('Helps magic attacks.'))).toBe(
      isWeapon && !!statModifiers.magicAttack,
    )
    if (specialEffect) expect(shown).toContain(`Special: ${specialEffect}`)
  }

  const row = list.find(({ text }) => text === 'Iron Sword')!
  await page.mouse.move(row.left + 1, row.top + 1)
  expect((await shopTexts(page)).map(({ text }) => text)).toEqual(
    expect.arrayContaining(['Attack: +12', 'Attack: +7', 'Price: 400 G']),
  )
  await clickMiddle(page, buttonOf(list, 'Iron Sword', 'Buy'))
  const owned = await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    const { player, inventory } = window.__TEST_EXPORTS__!.GameStateManager.getGameState(game)
    return { gold: player.gold, gear: inventory.equipment.map(({ name }) => name) }
  })
  expect(owned.gold).toBe(4600)
  expect(owned.gear).toContain('Iron Sword')
})

test("the shopkeeper's menu holds all its choices, and Buy gear opens the gear list", async ({
  page,
}) => {
  await startNewGame(page)
  await talkTo(page, 'shopkeeper')
  await readToTheEnd(page)

  // The box has no bounds of its own to ask for, so its lower edge is looked for under the last
  // choice, which ends 30 below its words' middle
  const last = (await sceneBoxes(page, 'DialogScene')).find(({ text }) => text === 'Just looking')!
  const top = (last.top + last.bottom) / 2 + 32
  const under = { text: 'under', left: 270, right: 274, top, bottom: top + 40 }
  const { under: url } = await pictureBoxes(page, [under])
  const { data, info } = await sharp(Buffer.from(url.split(',')[1], 'base64'))
    .raw()
    .toBuffer({ resolveWithObject: true })
  const pixels = Array.from({ length: info.width * info.height }, (_, index) =>
    data.subarray(index * info.channels, index * info.channels + 3),
  )
  // The edge is the bright blue of the choices' frames, unlike the box and the dimmed map
  expect(pixels.some(([red, , blue]) => blue > 180 && red < 130)).toBe(true)

  await answer(page, 'Buy gear')
  await waitForScene(page, 'ShopScene')
  expect(await gearNames(page)).toHaveLength(7)
})
