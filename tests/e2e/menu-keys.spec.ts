import { test, expect, type Page } from '@playwright/test'
import { clickText, waitForScene } from './game-helpers'
import {
  COMPUTER,
  TABS,
  UPRIGHT,
  allItemIds,
  giveMonsters,
  hitButtons,
  nextStep,
  openMenuFromMap,
  readBag,
  readButtons,
  readSquad,
  type Button,
} from './menu-helpers'

/**
 * Intent: a player can work the whole menu from the keyboard: arrow keys move a white ring to the
 * nearest button on every page, Enter presses it, Escape goes back a step and then closes, M closes.
 * Source: the request for the menu's new frame, in those words, with "every button is reached by
 * arrow keys alone".
 */

async function arrow(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key)
  await nextStep(page)
}

/** The name `walk` gives a button: where it stands, as `place` has it, or the words on it. */
type NameBy = 'place' | 'words'

const place = ({ label, left, top }: Button): string => `${label} ${Math.round(left)},${Math.round(top)}`

/**
 * Presses every arrow from every button the ring gets to, and returns what those buttons are. It runs
 * in the page and steps the game without drawing it: the hundreds of presses of a full bag take minutes
 * when each is sent by itself or waits for a drawn frame.
 */
const walk = (page: Page, by: NameBy): Promise<string[]> =>
  page.evaluate((by) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { keys } = game.scene.getScene('MenuScene')
    const ARROWS = [
      ['ArrowLeft', 37],
      ['ArrowRight', 39],
      ['ArrowUp', 38],
      ['ArrowDown', 40],
    ] as const
    game.loop.sleep()
    let time = game.loop.time
    const step = () => game.headlessStep((time += 16), 16)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const words = (object: any): string[] =>
      object.list ? object.list.flatMap(words) : object.type === 'Text' ? [object.text] : []
    const name = (): string => {
      const object = keys.focus
      // Named as `readButtons` names them
      const own = object.parentContainer?.list.filter((o: { input?: unknown }) => o.input).length === 1
      const label = object.type === 'Text' ? object.text : own ? words(object.parentContainer).join(' ') : ''
      const { x, y } = object.getBounds()
      return by === 'words' ? label.replace('\n', ' ') : `${label} ${Math.round(x)},${Math.round(y)}`
    }
    const press = (index: number): string => {
      const [key, keyCode] = ARROWS[index]
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { key, keyCode }))
      step()
      return name()
    }

    const moves = new Map<string, Map<number, string>>()
    const untried = (at: string) => ARROWS.findIndex((_, i) => !moves.get(at)?.has(i))
    let here = press(3)
    for (let presses = 0; presses < 2000; presses++) {
      if (!moves.has(here)) moves.set(here, new Map())
      let key = untried(here)
      if (key < 0) {
        // The first press of a shortest known way to a button with an arrow not yet tried
        const ways: [string, number][] = [[here, -1]]
        const seen = new Set([here])
        for (const [at, first] of ways) {
          if (first >= 0 && untried(at) >= 0) {
            key = first
            break
          }
          for (const [k, to] of moves.get(at) ?? []) {
            if (seen.has(to)) continue
            seen.add(to)
            ways.push([to, first >= 0 ? first : k])
          }
        }
        if (key < 0) break
      }
      const next = press(key)
      moves.get(here)!.set(key, next)
      here = next
    }
    game.loop.wake()
    return [...moves.keys()]
  }, by)

for (const [name, device] of [
  ['on a wide screen', COMPUTER],
  ['on an upright screen', UPRIGHT],
] as const) {
  test.describe(name, () => {
    test.use(device)

    test('arrow keys alone reach every button of every page', async ({ page }) => {
      await openMenuFromMap(page, { items: [['potion-small', 2], ['soft-fur', 1]] })
      for (const tab of TABS) {
        await clickText(page, tab)
        await nextStep(page)
        const buttons = (await hitButtons(page)).map(place)
        expect(buttons.length, tab).toBeGreaterThan(TABS.length)
        const reached = await walk(page, 'place')
        expect(buttons.filter((button) => !reached.includes(button)), `not reached on ${tab}`).toEqual([])
      }
    })

    test('arrow keys alone reach every squad button and all fifty resting monsters', async ({ page }) => {
      await openMenuFromMap(page, { items: [] })
      const squad = ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname }))
      const resting = Array.from({ length: 50 }, (_, i) => ({ species: 'pebblit', nickname: `Rest ${i + 1}` }))
      await giveMonsters(page, squad, resting)
      // The cards, then a card that is open, then the swap with its Never mind
      const expectAllReached = async (view: string) => {
        const buttons = (await hitButtons(page)).map(({ label }) => label.replace('\n', ' '))
        const reached = await walk(page, 'words')
        expect(buttons.filter((button) => !reached.includes(button)), `not reached on ${view}`).toEqual([])
        return reached
      }
      const reached = await expectAllReached('the cards')
      expect(resting.filter(({ nickname }) => !reached.includes(nickname))).toEqual([])
      await clickText(page, 'Two')
      await nextStep(page)
      await expectAllReached('an open card')
      await clickText(page, 'Back')
      await nextStep(page)
      // The walk leaves the shelf wherever it ends, so any resting monster on show will do
      const onShow = (await hitButtons(page)).find(({ label }) => label.startsWith('Rest '))!
      await clickText(page, onShow.label)
      await nextStep(page)
      await expectAllReached('a swap')
    })

    test('arrow keys alone reach all thirty kinds of a full bag', async ({ page }) => {
      await openMenuFromMap(page, { items: [] })
      const kinds = (await allItemIds(page)).slice(0, 30)
      await page.keyboard.press('m')
      await waitForScene(page, 'WorldScene')
      await openMenuFromMap(page, { items: kinds.map(({ itemId }) => [itemId, 1]) })
      // By words alone, since a box moves up as the rows scroll
      const reached = await walk(page, 'words')
      expect(kinds.map((kind) => kind.name).filter((kind) => !reached.includes(kind))).toEqual([])
    })

    test('arrow keys alone reach every piece of gear in each slot’s list', async ({ page }) => {
      await openMenuFromMap(page, { items: [] })
      const gear = await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { game, __TEST_EXPORTS__ } = window as any
        const { GameStateManager } = __TEST_EXPORTS__
        const all: { name: string; slot: string }[] = game.cache.json.get('equipment-data')
        const state = GameStateManager.getGameState(game)
        GameStateManager.setGameState(game, { ...state, inventory: { ...state.inventory, equipment: all } })
        return all.map(({ name, slot }) => ({ name, slot }))
      })
      await clickText(page, 'Equipment')
      await nextStep(page)
      for (const [slot, title] of [['helmet', 'Helmet'], ['armor', 'Armor'], ['weapon', 'Weapon'], ['accessory', 'Accessory']]) {
        await clickText(page, title)
        await nextStep(page)
        // A level 1 hero's boxes say the level they need after the name
        const reached = (await walk(page, 'words')).map((label) => label.replace(/ Lv \d+$/, ''))
        const names = gear.filter((piece) => piece.slot === slot).map((piece) => piece.name)
        expect(names.filter((name) => !reached.includes(name)), `${title} not reached`).toEqual([])
      }
    })
  })
}

test('Enter presses, Escape goes back a step and then closes, and M opens and closes', async ({ page }) => {
  await openMenuFromMap(page, { items: [['potion-small', 2]], hp: 10 })
  // The ring starts on the picked item
  await arrow(page, 'ArrowDown')
  expect((await readButtons(page)).focus!.label).toContain('Small Potion')

  const goTo = async (label: string) => {
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown']) {
      if ((await readButtons(page)).focus!.label === label) return
      await arrow(page, key)
    }
    expect((await readButtons(page)).focus!.label).toBe(label)
  }

  await goTo('Use')
  await arrow(page, 'Enter')
  expect(await readBag(page)).toEqual({ items: [['potion-small', 1]], hp: 40 })

  await goTo('Drop one')
  await arrow(page, 'Enter')
  expect((await readButtons(page)).focus!.label).toBe('Keep it')
  await arrow(page, 'Escape')
  expect((await readButtons(page)).focus!.label).toBe('Drop one')
  expect((await readBag(page)).items).toEqual([['potion-small', 1]])

  await arrow(page, 'Enter')
  await arrow(page, 'ArrowRight')
  await arrow(page, 'Enter')
  expect((await readBag(page)).items).toEqual([])

  await page.keyboard.press('Escape')
  await waitForScene(page, 'WorldScene')
  await page.keyboard.press('m')
  await waitForScene(page, 'MenuScene')
  await nextStep(page)
  expect(await page.evaluate(() => (window as unknown as { game: Phaser.Game }).game.scene.isActive('MenuScene'))).toBe(true)
  await page.keyboard.press('m')
  await waitForScene(page, 'WorldScene')
})

test('on Squad, Enter opens and swaps, and Escape goes back a step before closing', async ({ page }) => {
  await openMenuFromMap(page, { items: [] })
  await giveMonsters(
    page,
    ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname })),
    [{ species: 'pebblit', nickname: 'Pip' }],
  )
  const focus = async () => (await readButtons(page)).focus!.label
  await arrow(page, 'ArrowDown')
  expect(await focus()).toContain('One')
  await arrow(page, 'ArrowRight')
  await arrow(page, 'Enter')
  // The ring goes to Back as a card opens, and to the card again as Escape closes it
  expect(await focus()).toBe('Back')
  await arrow(page, 'Escape')
  expect(await focus()).toContain('Two')

  await arrow(page, 'ArrowDown')
  await arrow(page, 'Enter')
  expect(await focus()).toContain('One')
  await arrow(page, 'Escape')
  expect(await focus()).toContain('Pip')
  expect((await readSquad(page)).resting).toEqual(['Pip'])

  await arrow(page, 'Enter')
  await arrow(page, 'ArrowRight')
  await arrow(page, 'ArrowRight')
  await arrow(page, 'Enter')
  expect(await readSquad(page)).toEqual({ squad: ['One', 'Two', 'Pip', 'Four'], resting: ['Three'] })

  await page.keyboard.press('Escape')
  await waitForScene(page, 'WorldScene')
})

test('on Squad, picking a resting monster from an open card takes the ring to the first card', async ({ page }) => {
  await openMenuFromMap(page, { items: [] })
  await giveMonsters(
    page,
    ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname })),
    Array.from({ length: 5 }, (_, i) => ({ species: 'pebblit', nickname: `Rest ${i + 1}` })),
  )
  const focus = async () => (await readButtons(page)).focus!.label
  await arrow(page, 'ArrowDown')
  await arrow(page, 'Enter')
  expect(await focus()).toBe('Back')
  // Down to the shelf and along it to its last tile
  await arrow(page, 'ArrowDown')
  for (let i = 0; i < 5 && !(await focus()).includes('Rest 5'); i++) await arrow(page, 'ArrowRight')
  expect(await focus()).toContain('Rest 5')
  await arrow(page, 'Enter')
  expect(await focus()).toContain('One')
  await arrow(page, 'Escape')
  expect(await focus()).toContain('Rest 5')
})

test('Escape answers no to the Save page question, and only then closes the menu', async ({ page }) => {
  await openMenuFromMap(page, { items: [] })
  await clickText(page, 'Save')
  const slots = () =>
    page.evaluate(() => Object.keys(localStorage).filter((key) => /save/i.test(key)).map((key) => localStorage.getItem(key)))
  await clickText(page, 'Slot 2')
  await nextStep(page)
  const saved = await slots()
  // A second press on the slot within half a second counts as a double click and asks nothing
  await page.waitForTimeout(600)
  await clickText(page, 'Slot 2')
  await nextStep(page)
  const labels = async () => (await readButtons(page)).buttons.map(({ label }) => label)
  // The question covers the tabs and Close, so no key or press gets past it
  expect(await labels()).toHaveLength(2)
  await arrow(page, 'Escape')
  expect(await labels()).toContain('Close')
  expect(await slots()).toEqual(saved)
  await page.keyboard.press('Escape')
  await waitForScene(page, 'WorldScene')
})

test('on Squad, a tab pressed with a card open or a swap waiting keeps the ring', async ({ page }) => {
  await openMenuFromMap(page, { items: [] })
  await giveMonsters(
    page,
    ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname })),
    [{ species: 'pebblit', nickname: 'Rest' }],
  )
  const focus = async () => (await readButtons(page)).focus!.label
  const pressTab = async (tab: string) => {
    // Left to the column of tabs, then down it from its top
    for (let i = 0; i < 6 && !/Inventory|Equipment|Squad|Bestiary|Quests|Badges|Settings|Save/.test(await focus()); i++) {
      await arrow(page, 'ArrowLeft')
    }
    for (let i = 0; i < 8 && !(await focus()).includes('Inventory'); i++) await arrow(page, 'ArrowUp')
    for (let i = 0; i < 8 && !(await focus()).includes(tab); i++) await arrow(page, 'ArrowDown')
    expect(await focus()).toContain(tab)
    await arrow(page, 'Enter')
    await expect.poll(focus).toContain(tab)
  }

  // The card
  await arrow(page, 'ArrowDown')
  await arrow(page, 'Enter')
  expect(await focus()).toBe('Back')
  await pressTab('Bestiary')

  // The swap
  for (let i = 0; i < 8 && !(await focus()).includes('Squad'); i++) await arrow(page, 'ArrowUp')
  expect(await focus()).toContain('Squad')
  await arrow(page, 'Enter')
  for (let i = 0; i < 4 && !(await focus()).includes('Rest'); i++) await arrow(page, i ? 'ArrowDown' : 'ArrowRight')
  expect(await focus()).toContain('Rest')
  await arrow(page, 'Enter')
  expect(await focus()).toContain('One')
  await pressTab('Quests')
})

