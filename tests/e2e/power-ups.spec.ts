import { test, expect, type Page } from '@playwright/test'
import {
  clearMonsters,
  type Box,
  buttonOf,
  clickBattleCommand,
  clickCanvas,
  clickMiddle,
  enterArea,
  expectAllReadable,
  markTutorialComplete,
  outside,
  overlaps,
  press,
  pressContinue,
  pressKey,
  sceneBoxes,
  setFightSpeed,
  startFullTeamFight,
  startNewGame,
  victoryMessage,
  waitForPlayerTurn,
  waitForScene,
  waitForTestExports,
  withRolls,
  QUICK_FIGHT,
} from './game-helpers'

/**
 * Intent: in battle, a Power-ups button opens a tray of the icons with counts, a pet can use one as
 * its turn, power-ups are found in chests, shops and boss rewards, saved games keep them and old
 * saves still load.
 * Source: the asks for Fire, Lightning, Plant, Speed and Strength power-ups, then Size and Copy. A
 * grown pet is drawn bigger, a shrunken enemy smaller, and a grown pet's vine is bigger. Copy with
 * no move to repeat says so and uses nothing up.
 */

type Counts = Record<string, number>

const TEAM = ['magmawyrm', 'thunder-wave', 'plant-grower', 'pebblit']
const EVERY_ID = ['fire', 'lightning', 'plant', 'size', 'speed', 'strength', 'copy']
// The Power-ups button, under the six battle commands.
const BUTTON = { x: 165, y: 690 }

/** A full team fight, past the first-catch hint, which would draw while the rolls are held still. */
async function startFight(page: Page, wild?: string[]): Promise<void> {
  await startFullTeamFight(page, 1, { monsters: TEAM, wild })
  await markTutorialComplete(page, 'tutorial-first-capture')
}

/** Puts these power-ups in the bag, in place of what it held. */
async function giveBag(page: Page, counts: Counts): Promise<void> {
  await page.evaluate((counts) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    const { GameStateManager } = __TEST_EXPORTS__
    const state = GameStateManager.getGameState(game)
    const items = Object.entries(counts).map(([id, quantity]) => ({
      item: game.cache.json
        .get('items-data')
        .find((item: { itemId: string }) => item.itemId === `power-up-${id}`),
      quantity,
    }))
    GameStateManager.setGameState(game, { ...state, inventory: { ...state.inventory, items } })
  }, counts)
}

/** How many of each power-up the bag holds. */
async function bag(page: Page): Promise<Counts> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    const { inventory } = __TEST_EXPORTS__.GameStateManager.getGameState(game)
    return Object.fromEntries(
      (inventory.items as { item: { itemId: string }; quantity: number }[])
        .filter(({ item }) => item.itemId.startsWith('power-up-'))
        .map(({ item, quantity }) => [item.itemId.replace('power-up-', ''), quantity]),
    )
  })
}

/** Whose turn it is, by species; the hero has none. */
async function actorOfTurn(page: Page): Promise<string> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    return scene.battle.turnOrder[scene.currentTurnIndex].speciesId ?? 'hero'
  })
}

/** Defends until it is this fighter's turn. */
async function turnOf(page: Page, speciesId: string): Promise<void> {
  for (let turn = 0; turn < 15; turn++) {
    await waitForPlayerTurn(page)
    if ((await actorOfTurn(page)) === speciesId) return
    await clickBattleCommand(page, 'defend')
  }
  throw new Error(`No turn came for ${speciesId}`)
}

/**
 * Gives the fighters round numbers, so a hit can be worked out by hand: magic attack 100 against
 * magic defence 50 doubles a power. The enemies lose their element and the spirit bonus is cleared.
 */
async function levelNumbers(page: Page): Promise<void> {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const even = { attack: 100, defense: 50, magicAttack: 100, magicDefense: 50, luck: 0 }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const level = (c: any) => ({
      ...c,
      stats: { ...c.stats, ...even },
      abilities: c.isPlayer ? c.abilities : [],
    })
    scene.battle = {
      ...scene.battle,
      battleSpirit: 0,
      playerSquad: scene.battle.playerSquad.map(level),
      enemySquad: scene.battle.enemySquad.map(level),
      turnOrder: scene.battle.turnOrder.map(level),
    }
  })
}

const enemyHp = (page: Page): Promise<number[]> =>
  page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).game.scene
      .getScene('BattleScene')
      .battle.enemySquad.map((e: { stats: { currentHp: number } }) => e.stats.currentHp),
  )

const message = (page: Page): Promise<string> =>
  page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).game.scene.getScene('BattleScene').hud.messageText.text,
  )

interface Entry extends Box {
  readonly name: string
  readonly count: string
  readonly icon: { key: string; width: number; height: number }
}

/** The tray's power-ups, or nothing while it is closed. */
async function tray(page: Page): Promise<Entry[]> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const menu = (window as any).game.scene.getScene('BattleScene').hud.elements.abilityMenu
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ((menu?.list ?? []) as any[])
      .filter(({ type }) => type === 'Container')
      .map((entry) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const of = (type: string): any[] => entry.list.filter((part: any) => part.type === type)
        const [icon] = of('Image')
        const [name, count] = of('Text')
        const { left, right } = icon.getBounds()
        return {
          text: name.text,
          name: name.text,
          count: count.text,
          icon: { key: icon.texture.key, width: icon.displayWidth, height: icon.displayHeight },
          left,
          right,
          top: count.getBounds().top,
          bottom: name.getBounds().bottom,
        }
      })
  })
}

const openTray = async (page: Page): Promise<void> => {
  await clickCanvas(page, BUTTON.x, BUTTON.y)
  await expect.poll(async () => (await tray(page)).length).toBe(EVERY_ID.length)
}

/**
 * Picks from the open tray. A pick that deals damage at once is made with every roll at one half: no
 * spread and no critical hit. Others draw new texts in the same click, which held rolls can break.
 */
async function pick(page: Page, name: string, rolls: 'held' | 'free' = 'held'): Promise<void> {
  const entry = (await tray(page)).find((e) => e.name === name)!
  if (rolls === 'free') return clickMiddle(page, entry)
  await withRolls(page, [0.5, 0.500001], () => clickMiddle(page, entry))
}

/** Clicks the first enemy to aim at it, with the rolls held the same way. */
async function confirmTarget(page: Page): Promise<void> {
  const { x, y } = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [first] = (window as any).game.scene.getScene('BattleScene').enemyPositions
    return { x: first.x as number, y: first.y as number }
  })
  const area = { left: x, right: x, top: y - 40, bottom: y - 40 }
  await withRolls(page, [0.5, 0.500001], () => clickMiddle(page, area))
}

const teammateBoxes = async (page: Page): Promise<Box[]> =>
  (await sceneBoxes(page, 'BattleScene')).filter(({ text }) => /^\d+\/\d+$/.test(text))

test('a pet opens the tray from its own button, and the hero has none', async ({ page }) => {
  await startFight(page)
  await giveBag(page, { fire: 2, lightning: 1, plant: 3, speed: 2 })

  await turnOf(page, 'hero')
  await clickCanvas(page, BUTTON.x, BUTTON.y)
  await page.waitForTimeout(300)
  expect(await tray(page)).toEqual([])
  expect((await sceneBoxes(page, 'BattleScene')).map(({ text }) => text)).not.toContain('Power-ups')

  await turnOf(page, 'thunder-wave')
  await openTray(page)
  const entries = await tray(page)
  expect(entries.map((e) => [e.name, e.count, e.icon])).toEqual(
    [
      ['Fire', 'x2', 'fire'],
      ['Lightning', 'x1', 'lightning'],
      ['Plant', 'x3', 'plant'],
      ['Size', 'x0', 'size'],
      ['Speed', 'x2', 'speed'],
      ['Strength', 'x0', 'strength'],
      ['Copy', 'x0', 'copy'],
    ].map(([name, count, id]) => [name, count, { key: `power-up-${id}`, width: 64, height: 64 }]),
  )
  const texts = (await sceneBoxes(page, 'BattleScene')).filter(({ text }) => text !== 'click area')
  const inTray = texts.filter(({ text }) =>
    [...entries.flatMap((e) => [e.name, e.count]), '< Back'].includes(text),
  )
  expect(
    inTray.filter((box) => outside(box, { left: 0, top: 0, right: 1280, bottom: 720 })),
  ).toEqual([])
  expectAllReadable(inTray)
  const panel = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { abilityMenu } = (window as any).game.scene.getScene('BattleScene').hud.elements
    const { left, right, top, bottom } = abilityMenu.getBounds()
    return { left, right, top, bottom }
  })
  expect(panel.bottom).toBeLessThanOrEqual(720)
  expect((await teammateBoxes(page)).filter((box) => overlaps(box, panel))).toEqual([])

  // None of this one in the bag: a click does nothing.
  await clickMiddle(page, entries[5])
  await page.waitForTimeout(300)
  expect(await tray(page)).toHaveLength(EVERY_ID.length)

  const back = (await sceneBoxes(page, 'BattleScene')).find(({ text }) => text === '< Back')!
  await clickMiddle(page, back)
  await expect.poll(async () => (await tray(page)).length).toBe(0)
  expect(await bag(page)).toEqual({ fire: 2, lightning: 1, plant: 3, speed: 2 })
  expect(await actorOfTurn(page)).toBe('thunder-wave')
})

test('Fire and Lightning hit harder from a matching pet, and cancelling uses nothing', async ({
  page,
}) => {
  await startFight(page, ['pebblit', 'pebblit'])
  await giveBag(page, { fire: 2, lightning: 2 })
  await turnOf(page, 'magmawyrm')
  await levelNumbers(page)

  await openTray(page)
  await pick(page, 'Fire', 'free')
  // Cancel has the Power-ups button's place to itself.
  const choosing = (await sceneBoxes(page, 'BattleScene')).map(({ text }) => text)
  expect(choosing).toContain('Cancel (Esc)')
  expect(choosing).not.toContain('Power-ups')
  await pressKey(page, 'Escape')
  await waitForPlayerTurn(page)
  expect(await bag(page)).toEqual({ fire: 2, lightning: 2 })
  expect(await actorOfTurn(page)).toBe('magmawyrm')

  // A fire pet: power 90.
  const before = await enemyHp(page)
  await openTray(page)
  await pick(page, 'Fire', 'free')
  await setFightSpeed(page, 0)
  await confirmTarget(page)
  expect(await message(page)).toBe('Magmawyrm used the Fire power-up! 180 damage!')
  expect((await enemyHp(page)).map((hp, i) => before[i] - hp).sort()).toEqual([0, 180])
  expect(await bag(page)).toEqual({ fire: 1, lightning: 2 })
  await setFightSpeed(page, QUICK_FIGHT)

  // The turn has passed.
  await waitForPlayerTurn(page)
  expect(await actorOfTurn(page)).not.toBe('magmawyrm')

  // No lightning attack: power 60.
  await turnOf(page, 'magmawyrm')
  await levelNumbers(page)
  await openTray(page)
  await pick(page, 'Lightning', 'free')
  await setFightSpeed(page, 0)
  await confirmTarget(page)
  expect(await message(page)).toBe('Magmawyrm used the Lightning power-up! 120 damage!')
  expect(await bag(page)).toEqual({ fire: 1, lightning: 1 })
})

test('Plant raises one vine for a plain pet and three giant vines for a plant pet', async ({
  page,
}) => {
  await startFight(page)
  await giveBag(page, { plant: 2 })
  await turnOf(page, 'thunder-wave')
  await levelNumbers(page)
  const [start] = await enemyHp(page)
  await openTray(page)
  await pick(page, 'Plant')
  await waitForPlayerTurn(page)
  expect(await enemyHp(page)).toEqual([start - 120])

  // One enemy: all three giant vines hit it, with no target to pick.
  await turnOf(page, 'plant-grower')
  await levelNumbers(page)
  const [before] = await enemyHp(page)
  await openTray(page)
  await setFightSpeed(page, 0)
  await pick(page, 'Plant')
  expect(await message(page)).toBe('Plant Grower raised three giant vines! 240 damage!')
  expect(await enemyHp(page)).toEqual([before - 240])
  expect(await bag(page)).toEqual({})
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)

  // The enemy is left standing where it was.
  const places = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const [sprite] = (window as any).game.scene.getScene('BattleScene').enemySprites
    return { alpha: sprite.alpha, angle: sprite.angle, visible: sprite.visible }
  })
  expect(places).toEqual({ alpha: 1, angle: 0, visible: true })
})

test('Speed goes first for three rounds, and Strength makes attacks 30% stronger', async ({
  page,
}) => {
  await startFight(page)
  await giveBag(page, { speed: 1, strength: 1 })
  await turnOf(page, 'pebblit')
  await openTray(page)
  await pick(page, 'Speed', 'free')
  await waitForPlayerTurn(page)

  for (let round = 1; round <= 3; round++) {
    // The first player turn of a new round is the fast pet's.
    await turnOf(page, 'pebblit')
    const place = await page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      () => (window as any).game.scene.getScene('BattleScene').currentTurnIndex,
    )
    expect(place, `place in round ${round}`).toBe(0)
    if (round === 1) {
      await openTray(page)
      await pick(page, 'Strength', 'free')
    } else {
      await clickBattleCommand(page, 'defend')
    }
    await waitForPlayerTurn(page)
  }
  expect(await bag(page)).toEqual({})

  // Strength was picked a round after Speed, so one of its turns is left.
  await turnOf(page, 'pebblit')
  await levelNumbers(page)
  const [before] = await enemyHp(page)
  await setFightSpeed(page, 0)
  await withRolls(page, [0.5, 0.500001], () => clickBattleCommand(page, 'attack'))
  expect(await enemyHp(page)).toEqual([before - 104])
})

/** How big each fighter is drawn, against how big it started, and where its feet are. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const of = (sprite: any) => ({
      scale: Math.round(sprite.scaleY * 1000) / 1000,
      feet: Math.round(sprite.getBounds().bottom),
    })
    return { pets: scene.playerSprites.map(of), enemies: scene.enemySprites.map(of) }
  })

/** Clicks a fighter's place to aim at it. */
async function aimAt(page: Page, side: 'player' | 'enemy', index: number): Promise<void> {
  const place = await page.evaluate(
    ([side, index]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      const areas = scene.getTargetAreas()
      const squad = side === 'player' ? scene.battle.playerSquad : scene.battle.enemySquad
      const id = squad[index as number].combatantId
      return areas.find((area: { combatantId: string }) => area.combatantId === id) as {
        x: number
        y: number
      }
    },
    [side, index] as const,
  )
  await clickMiddle(page, { left: place.x, right: place.x, top: place.y, bottom: place.y })
}

/** Records the widest mound of earth a vine has risen from, which grows with the vine. */
const watchVines = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const graphics = scene.add.graphics.bind(scene.add)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vine = ((window as any).vine = { width: 0 })
    scene.add.graphics = (...args: unknown[]) => {
      const made = graphics(...args)
      const fillEllipse = made.fillEllipse.bind(made)
      made.fillEllipse = (x: number, y: number, width: number, height: number) => {
        vine.width = Math.max(vine.width, width)
        return fillEllipse(x, y, width, height)
      }
      return made
    }
  })

test('Size draws a grown pet bigger and a shrunken enemy smaller, until it wears off', async ({
  page,
}) => {
  await startFight(page, ['pebblit', 'pebblit'])
  await giveBag(page, { size: 2 })
  await turnOf(page, 'thunder-wave')
  const before = await drawn(page)
  const place = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    return scene.battle.playerSquad.findIndex(
      (c: { speciesId?: string }) => c.speciesId === 'thunder-wave',
    ) as number
  })

  await openTray(page)
  await pick(page, 'Size', 'free')
  await aimAt(page, 'player', place)
  await waitForPlayerTurn(page)
  const grown = await drawn(page)
  expect(grown.pets[place].scale).toBeCloseTo(before.pets[place].scale * 1.3, 2)
  expect(grown.pets[place].feet).toBe(before.pets[place].feet)

  await turnOf(page, 'pebblit')
  await openTray(page)
  await pick(page, 'Size', 'free')
  await aimAt(page, 'enemy', 0)
  await waitForPlayerTurn(page)
  const shrunk = await drawn(page)
  expect(shrunk.enemies[0].scale).toBeCloseTo(before.enemies[0].scale * 0.7, 2)
  expect(shrunk.enemies[0].feet).toBe(before.enemies[0].feet)
  expect(shrunk.enemies[1]).toEqual(before.enemies[1])
  expect(await bag(page)).toEqual({})

  // Both are back to their own size once their turns have gone by. How many player turns that takes
  // depends on the fighters' order, which speed rolls decide; the unit tests count the three turns.
  const anySized = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { battle } = (window as any).game.scene.getScene('BattleScene')
      return [...battle.playerSquad, ...battle.enemySquad].some(
        (c: { statusEffects: { effect: { type: string } }[] }) =>
          c.statusEffects.some(({ effect }) => effect.type === 'big' || effect.type === 'small'),
      )
    })
  for (let turn = 0; turn < 40 && (await anySized()); turn++) {
    await clickBattleCommand(page, 'defend')
    await waitForPlayerTurn(page)
  }
  expect(await anySized()).toBe(false)
  await expect.poll(() => drawn(page)).toEqual(before)
})

test("a grown plant pet's vines are bigger", async ({ page }) => {
  await startFight(page)
  await giveBag(page, { size: 1, plant: 2 })
  await turnOf(page, 'plant-grower')
  await watchVines(page)
  await openTray(page)
  await pick(page, 'Plant', 'free')
  await waitForPlayerTurn(page)
  const widest = () =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate(() => (window as any).vine.width as number)
  const usual = await widest()

  await turnOf(page, 'plant-grower')
  const place = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    return scene.currentTurnIndex as number
  })
  const own = await page.evaluate((turn) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    const id = scene.battle.turnOrder[turn].combatantId
    return scene.battle.playerSquad.findIndex(
      (c: { combatantId: string }) => c.combatantId === id,
    ) as number
  }, place)
  await openTray(page)
  await pick(page, 'Size', 'free')
  await aimAt(page, 'player', own)

  await turnOf(page, 'plant-grower')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => ((window as any).vine.width = 0))
  await openTray(page)
  await pick(page, 'Plant', 'free')
  await waitForPlayerTurn(page)
  expect(await widest()).toBeCloseTo(usual * 1.3, 1)
})

test('Copy repeats the move an enemy made, and says when there is none', async ({ page }) => {
  await startFight(page, ['pebblit', 'pebblit'])
  await giveBag(page, { copy: 2 })
  // The first turns can come before any enemy's: the move each has made is cleared to be sure.
  await turnOf(page, 'thunder-wave')
  const setMoves = (moved: boolean[]) =>
    page.evaluate((moved) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const scene = (window as any).game.scene.getScene('BattleScene')
      scene.battle = {
        ...scene.battle,
        enemySquad: scene.battle.enemySquad.map((enemy: object, i: number) => ({
          ...enemy,
          lastMove: moved[i] ? { ability: null } : undefined,
        })),
      }
    }, moved)

  await setMoves([false, false])
  await openTray(page)
  await pick(page, 'Copy', 'free')
  expect(await message(page)).toBe('No enemy has made a move yet.')
  expect(await tray(page)).toHaveLength(EVERY_ID.length)
  expect(await bag(page)).toEqual({ copy: 2 })

  // One has moved: the player picks, and the other one has nothing to give.
  await setMoves([true, false])
  await pick(page, 'Copy', 'free')
  await aimAt(page, 'enemy', 1)
  expect(await message(page)).toMatch(/^Pebblit.* has not made a move yet\.$/)
  expect(await bag(page)).toEqual({ copy: 2 })
  expect(await actorOfTurn(page)).toBe('thunder-wave')

  await levelNumbers(page)
  await setMoves([true, false])
  const before = await enemyHp(page)
  await pick(page, 'Copy', 'free')
  await setFightSpeed(page, 0)
  await withRolls(page, [0.5, 0.500001], () => aimAt(page, 'enemy', 0))
  expect(await message(page)).toMatch(/^Copy! Thunder Wave attacks Pebblit.* for 80 damage!$/)
  expect((await enemyHp(page)).map((hp, i) => before[i] - hp)).toEqual([80, 0])
  expect(await bag(page)).toEqual({ copy: 1 })
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  expect(await actorOfTurn(page)).not.toBe('thunder-wave')
})

test('chests, the village shop and a boss put power-ups in the bag', async ({ page }) => {
  // The game's item data is loaded by the time the world is up.
  await startNewGame(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.createInitialGameState('Hero')
    GameStateManager.setGameState(game, { ...state, player: { ...state.player, gold: 5000 } })
    game.scene
      .getScene('WorldScene')
      .scene.start('ShopScene', { shopId: 'village-shop', mode: 'buy' })
  })
  await waitForScene(page, 'ShopScene')
  const shop = (await sceneBoxes(page, 'ShopScene')).filter(({ text }) => text !== 'click area')
  expectAllReadable(shop)
  for (const id of EVERY_ID) {
    const name = `${id[0].toUpperCase()}${id.slice(1)} Power-up`
    const now = (await sceneBoxes(page, 'ShopScene')).filter(({ text }) => text !== 'click area')
    await clickMiddle(page, buttonOf(now, name, 'Buy'))
    await expect.poll(async () => (await bag(page))[id], `${name} bought`).toBe(1)
  }

  // A chest, opened in the world.
  await startNewGame(page)
  await markTutorialComplete(page, 'tutorial-first-battle')
  await markTutorialComplete(page, 'tutorial-first-capture')
  // A wandering monster would start its own fight in place of the boss's.
  await clearMonsters(page)
  await enterArea(page, 'whispering-forest')
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const chest = game.cache.json
      .get('areas-data')
      .flatMap((area: { interactables: unknown[] }) => area.interactables)
      .find((thing: { objectId: string }) => thing.objectId === 'forest-chest-1')
    game.scene.getScene('WorldScene').handleChestInteraction(chest, { markAsUsed: () => {} })
  })
  expect(await bag(page)).toEqual({ plant: 2 })

  // A boss, met and beaten: its own reward comes home, past a full stack too.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    const items = state.inventory.items.map((slot) =>
      slot.item.itemId === 'power-up-plant' ? { ...slot, quantity: slot.item.maxStack } : slot,
    )
    GameStateManager.setGameState(game, { ...state, inventory: { ...state.inventory, items } })
    const boss = game.cache.json
      .get('bosses-data')
      .find((b: { bossId: string }) => b.bossId === 'thornwarden')
    game.scene.getScene('WorldScene').triggerBossEncounter(boss)
  })
  const active = (scene: string) =>
    page.evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (scene) => (window as any).game.scene.isActive(scene),
      scene,
    )
  await expect
    .poll(
      async () => {
        await pressKey(page, 'Space')
        return active('BattleScene')
      },
      { timeout: 30000 },
    )
    .toBe(true)
  await setFightSpeed(page, QUICK_FIGHT)
  await waitForPlayerTurn(page)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('BattleScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const weak = (c: any) => (c.isPlayer ? c : { ...c, stats: { ...c.stats, currentHp: 1 } })
    scene.battle = {
      ...scene.battle,
      enemySquad: scene.battle.enemySquad.map(weak),
      turnOrder: scene.battle.turnOrder.map(weak),
    }
  })
  await clickBattleCommand(page, 'attack')
  await waitForScene(page, 'DialogScene')
  while (await active('DialogScene')) await pressKey(page, 'Space')
  expect(await victoryMessage(page)).toContain('Plant Power-up x1, Speed Power-up x1')
  await waitForScene(page, 'WorldScene')
  // Plant goes one past its stack of 10. The second payment of a boss's prizes keeps the limit,
  // so Speed's count is left open here.
  expect((await bag(page)).plant).toBe(11)
  expect((await bag(page)).speed).toBeGreaterThan(0)
})

async function reloadAndContinue(page: Page): Promise<void> {
  await page.reload()
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  await pressContinue(page)
  await press(page, 'Slot 1', 'TitleScene')
  await waitForScene(page, 'WorldScene')
}

for (const [title, held] of [
  ['a saved game keeps its power-ups', { fire: 4, strength: 1 }],
  ['an old save with a full bag and no power-ups still loads', {}],
] as const) {
  test(title, async ({ page }) => {
    await startNewGame(page)
    const kinds = await page.evaluate((held) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { GameStateManager } = __TEST_EXPORTS__
      const state = GameStateManager.getGameState(game)
      const data: { itemId: string; category: string }[] = game.cache.json.get('items-data')
      const power = Object.entries(held).map(([id, quantity]) => ({
        item: data.find((item) => item.itemId === `power-up-${id}`)!,
        quantity,
      }))
      // What a save from before power-ups holds: every slot filled with other things.
      const others = data
        .filter((item) => item.category !== 'power_up')
        .slice(0, state.inventory.maxSlots - power.length)
        .map((item) => ({ item, quantity: 1 }))
      const items = [...others, ...power]
      GameStateManager.setGameState(game, { ...state, inventory: { ...state.inventory, items } })
      return items.length
    }, held)
    await pressKey(page, 'F5')

    await reloadAndContinue(page)
    expect(await bag(page)).toEqual(held)
    expect(
      await page.evaluate(
        () =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).__TEST_EXPORTS__.GameStateManager.getGameState((window as any).game)
            .inventory.items.length,
      ),
    ).toBe(kinds)
  })
}
