import { devices, type Page } from '@playwright/test'
import { clickText, waitForScene, waitForTestExports } from './game-helpers'

export const COMPUTER = { viewport: { width: 1280, height: 720 } }
const phone = (width: number, height: number) => ({
  userAgent: devices['Pixel 7'].userAgent,
  viewport: { width, height },
  deviceScaleFactor: 2,
  hasTouch: true,
  isMobile: true,
})
export const SIDEWAYS = phone(844, 390)
export const UPRIGHT = phone(390, 844)

export const TABS = ['Inventory', 'Equipment', 'Squad', 'Bestiary', 'Quests', 'Badges', 'Settings', 'Save']

/** Opens the village with a hurt hero and the given items, and then the menu over it. */
export async function openMenuFromMap(
  page: Page,
  { items, hp = 60 }: { items: [string, number][]; hp?: number },
): Promise<void> {
  await page.goto('/')
  await waitForScene(page, 'TitleScene')
  await waitForTestExports(page)
  await page.evaluate(
    ({ items, hp }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { GameStateManager } = __TEST_EXPORTS__
      const data: { itemId: string }[] = game.cache.json.get('items-data')
      const gear: { equipmentId: string }[] = game.cache.json.get('equipment-data')
      const state = GameStateManager.createInitialGameState('Hero')
      GameStateManager.setGameState(game, {
        ...state,
        player: { ...state.player, gold: 346, stats: { ...state.player.stats, currentHp: hp } },
        inventory: {
          ...state.inventory,
          items: items.map(([id, quantity]) => ({ item: data.find((x) => x.itemId === id), quantity })),
          equipment: gear.filter((x) => x.equipmentId === 'wooden-sword'),
        },
      })
      game.scene.getScene('TitleScene').scene.start('WorldScene', { newGame: false, areaId: 'village' })
    },
    { items, hp },
  )
  await waitForScene(page, 'WorldScene')
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).game.scene.getScene('WorldScene').openMenu()
  })
  await waitForScene(page, 'MenuScene')
  await nextStep(page)
}

/** Waits until the game has taken in what was just pressed and drawn it. */
export const nextStep = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const { game } = window as unknown as { game: Phaser.Game }
        game.events.once('poststep', () => game.events.once('poststep', () => resolve()))
      }),
  )

export interface Bag {
  readonly items: [string, number][]
  readonly hp: number
}

export const readBag = (page: Page): Promise<Bag> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    const { inventory, player } = __TEST_EXPORTS__.GameStateManager.getGameState(game)
    return {
      items: inventory.items.map(
        ({ item, quantity }: { item: { itemId: string }; quantity: number }) => [item.itemId, quantity],
      ),
      hp: player.stats.currentHp,
    }
  })

export const gameSize = (page: Page): Promise<[number, number]> =>
  page.evaluate(() => {
    const { width, height } = (window as unknown as { game: Phaser.Game }).game.scale.gameSize
    return [width, height]
  })

export const allItemIds = (page: Page): Promise<{ itemId: string; name: string }[]> =>
  page.evaluate(async () => (await fetch('/assets/data/items.json')).json())

export interface Button {
  /** The words on it, which tell buttons of one page apart. */
  readonly label: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The buttons a press can reach on the menu, and the one the keyboard's ring is on. */
export const readButtons = (page: Page): Promise<{ buttons: Button[]; focus: Button | null }> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { keys } = (window as any).game.scene.getScene('MenuScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const words = (object: any): string[] =>
      object.list ? object.list.flatMap(words) : object.type === 'Text' ? [object.text] : []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const read = (object: any) => {
      const { x, y, width, height } = object.getBounds()
      // An older page keeps all its buttons in one container, so only a button's own has its words
      const own = object.parentContainer?.list.filter((o: { input?: unknown }) => o.input).length === 1
      const label = object.type === 'Text' ? object.text : own ? words(object.parentContainer).join(' ') : ''
      return { label, left: x, top: y, width, height }
    }
    return { buttons: keys.targets().map(read), focus: keys.focus ? read(keys.focus) : null }
  })

/**
 * Every button on the menu that a press at its middle lands on, as the game's own input finds it. It
 * asks nothing of the keyboard's list, so a test can hold that list against it.
 */
export const hitButtons = (page: Page): Promise<Button[]> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('MenuScene')
    const { input } = scene
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leaves = (list: any[]): any[] =>
      list.filter((o) => o.visible).flatMap((o) => (o.list ? leaves(o.list) : [o]))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const words = (object: any): string[] =>
      object.list ? object.list.flatMap(words) : object.type === 'Text' ? [object.text] : []
    const pointer = input.activePointer
    const { x: wasX, y: wasY } = pointer
    scene.children.depthSort()
    const found = leaves(scene.children.list)
      .filter((object) => object.input?.enabled && object.listenerCount('pointerdown') > 0)
      .filter((object) => {
        const { centerX, centerY } = object.getBounds()
        pointer.x = centerX
        pointer.y = centerY
        return input.sortGameObjects(input.hitTestPointer(pointer), pointer)[0] === object
      })
    pointer.x = wasX
    pointer.y = wasY
    return found.map((object) => {
      const { x, y, width, height } = object.getBounds()
      // Named as `readButtons` names them
      const own = object.parentContainer?.list.filter((o: { input?: unknown }) => o.input).length === 1
      const label = object.type === 'Text' ? object.text : own ? words(object.parentContainer).join(' ') : ''
      return { label, left: x, top: y, width, height }
    })
  })

/** Taps a place given in game units with a finger. */
export async function tapAt(page: Page, x: number, y: number): Promise<void> {
  const { left, top, scale } = await page.evaluate(() => {
    const { game } = window as unknown as { game: Phaser.Game }
    const { left, top, width } = game.canvas.getBoundingClientRect()
    return { left, top, scale: width / game.scale.gameSize.width }
  })
  await page.touchscreen.tap(left + x * scale, top + y * scale)
  await nextStep(page)
}

export interface SeededMonster {
  readonly species: string
  readonly nickname?: string
  readonly level?: number
  /** The health it has left. Full health unless given. */
  readonly hp?: number
  readonly maxHp?: number
  readonly bond?: number
  readonly experience?: number
}

/** Gives the open game these monsters, each one's id its nickname or species, and opens Squad anew. */
export async function giveMonsters(
  page: Page,
  squad: SeededMonster[],
  resting: SeededMonster[] = [],
): Promise<void> {
  await page.evaluate(
    async ({ squad, resting }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { MonsterSystem, GameStateManager } = __TEST_EXPORTS__
      const data = async (file: string) => (await fetch(`/assets/data/${file}`)).json()
      MonsterSystem.loadSpeciesData(await data('monsters.json'))
      MonsterSystem.loadAbilityData(await data('abilities.json'))
      const make = (seed: SeededMonster) => {
        const monster = MonsterSystem.createMonsterInstance(seed.species, seed.level ?? 5)
        const maxHp = seed.maxHp ?? monster.stats.maxHp
        return {
          ...monster,
          instanceId: seed.nickname ?? seed.species,
          nickname: seed.nickname ?? null,
          bondLevel: seed.bond ?? 0,
          experience: seed.experience ?? 0,
          stats: { ...monster.stats, maxHp, currentHp: seed.hp ?? maxHp },
        }
      }
      GameStateManager.setGameState(game, {
        ...GameStateManager.getGameState(game),
        squad: squad.map(make),
        monsterStorage: resting.map(make),
      })
    },
    { squad, resting },
  )
  await clickText(page, 'Squad')
  await nextStep(page)
}

/** Which monsters are in the squad and which rest, by id and in order. */
export const readSquad = (page: Page): Promise<{ squad: string[]; resting: string[] }> =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game, __TEST_EXPORTS__ } = window as any
    const { squad, monsterStorage } = __TEST_EXPORTS__.GameStateManager.getGameState(game)
    const ids = (list: { instanceId: string }[]) => list.map((monster) => monster.instanceId)
    return { squad: ids(squad), resting: ids(monsterStorage) }
  })
