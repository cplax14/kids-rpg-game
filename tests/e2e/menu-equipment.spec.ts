import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { clickText, overlaps, pressAtTime, sceneBoxes } from './game-helpers'
import { COMPUTER, SIDEWAYS, UPRIGHT, gameSize, nextStep, openMenuFromMap, readButtons, tapAt, type Button } from './menu-helpers'

/**
 * Intent: on the Equipment page a child sees every piece of gear by its full name, learns in words
 * what gets better or worse or which level it needs, and wears and takes off gear. The top bar shows
 * the HP and MP the hero has in a fight.
 * Source: the request for the redesigned Equipment page: "Gear shows full names, and words such as
 * Magic attack replace codes such as MATK. What gets better or worse stays on screen after a press, a
 * tap or a key. Gear above the hero's level says which level it needs", "all 55 pieces are reachable
 * with nothing cut; removing gear opens its list", and "Make the top bar agree with the fight, hurt
 * heroes included".
 */

const GEAR: { equipmentId: string; name: string; slot: string; levelRequirement: number }[] = JSON.parse(
  readFileSync('public/assets/data/equipment.json', 'utf8'),
)
const SLOTS = [
  ['helmet', 'Helmet'],
  ['armor', 'Armor'],
  ['weapon', 'Weapon'],
  ['accessory', 'Accessory'],
] as const

/** Opens the Equipment page for a hero of this level with these pieces worn and those in the bag. */
async function openGear(
  page: Page,
  { level = 1, worn = [] as string[], bag = [] as string[], hurt = 0 },
): Promise<void> {
  await openMenuFromMap(page, { items: [] })
  await page.evaluate(
    ({ level, worn, bag, hurt }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { game, __TEST_EXPORTS__ } = window as any
      const { CharacterSystem, GameStateManager } = __TEST_EXPORTS__
      const gear: { equipmentId: string; slot: string }[] = game.cache.json.get('equipment-data')
      const piece = (id: string) => gear.find((g) => g.equipmentId === id)!
      const state = GameStateManager.getGameState(game)
      const stats = CharacterSystem.calculateStatsForLevel(level)
      GameStateManager.setGameState(game, {
        ...state,
        player: {
          ...state.player,
          level,
          stats: { ...stats, currentHp: stats.maxHp - hurt },
          equipment: worn.reduce((all, id) => ({ ...all, [piece(id).slot]: piece(id) }), state.player.equipment),
        },
        inventory: { ...state.inventory, equipment: bag.map(piece) },
      })
      game.scene.getScene('MenuScene').scene.restart()
    },
    { level, worn, bag, hurt },
  )
  await nextStep(page)
  await clickText(page, 'Equipment')
  await nextStep(page)
}

const shown = async (page: Page): Promise<string[]> =>
  (await sceneBoxes(page, 'MenuScene')).map(({ text }) => text.replaceAll('\n', ' '))

const named = (button: Button): string => button.label.replaceAll('\n', ' ')

async function tap(page: Page, matches: (label: string) => boolean): Promise<void> {
  const { buttons } = await readButtons(page)
  const button = buttons.find((b) => matches(named(b)))
  if (!button) throw new Error(`No such button among ${buttons.map(named).join(', ')}`)
  await tapAt(page, button.left + button.width / 2, button.top + button.height / 2)
}

/** A tile's words are the piece's name, with the level it needs when that is above the hero's. */
const tileOf = (name: string) => (label: string) => label === name || label.startsWith(`${name} Lv `)

for (const [name, device] of [
  ['a computer', COMPUTER],
  ['a phone held sideways', SIDEWAYS],
  ['a phone held upright', UPRIGHT],
] as const) {
  test.describe(name, () => {
    test.use({ ...device, hasTouch: true })

    test('reaches all 55 pieces of gear by touch, with nothing cut', async ({ page }) => {
      await openGear(page, { bag: GEAR.map((g) => g.equipmentId) })
      const [width, height] = await gameSize(page)
      for (const [slot, title] of SLOTS) {
        await tap(page, (label) => label.startsWith(`${title} `))
        const pieces = GEAR.filter((g) => g.slot === slot)
        const seen = new Set<string>()
        for (let presses = 0; presses <= pieces.length; presses++) {
          const { buttons } = await readButtons(page)
          const words = (await sceneBoxes(page, 'MenuScene')).filter((w) => w.text !== 'click area')
          expect(words.filter((w) => w.left < 0 || w.top < 0 || w.right > width || w.bottom > height)).toEqual([])
          for (const piece of pieces) {
            const tile = buttons.find((b) => tileOf(piece.name)(named(b)))
            if (!tile) continue
            seen.add(piece.name)
            const box = { left: tile.left, top: tile.top, right: tile.left + tile.width, bottom: tile.top + tile.height }
            const cut = words
              .filter((w) => overlaps(w, box))
              .filter((w) => w.left < box.left || w.right > box.right || w.top < box.top || w.bottom > box.bottom)
            expect(cut, `cut in the box of ${piece.name}`).toEqual([])
          }
          if (seen.size === pieces.length) break
          await tap(page, (label) => label === '▼')
        }
        expect([...seen].sort()).toEqual(pieces.map((p) => p.name).sort())
        // The last one needs a level far above this hero's
        const last = pieces[pieces.length - 1]
        await tap(page, tileOf(last.name))
        expect(await shown(page)).toContain(`You can wear it at level ${last.levelRequirement}.`)
        expect(await shown(page)).not.toContain('Wear it')
      }
    })
  })
}

test.describe('on a phone held sideways', () => {
  test.use(SIDEWAYS)

  test('keeps what gets better or worse on screen after a tap, in words', async ({ page }) => {
    await openGear(page, { level: 5, worn: ['iron-sword'], bag: ['iron-staff'] })
    await tap(page, tileOf('Iron Staff'))
    // Nothing else is touched while the game runs on
    await page.waitForTimeout(1000)
    const words = await shown(page)
    expect(words).toEqual(expect.arrayContaining(['Attack', 'Magic attack']))
    expect(words.filter((w) => /^[▲▼] \d+ to \d+$/.test(w)).map((w) => w[0])).toEqual(['▼', '▲'])
    expect(words.filter((w) => /ATK|DEF|MATK|MDEF|SPD|LCK/.test(w))).toEqual([])
  })

  test('shows the HP and MP a fight gives a hurt hero, as gear is worn and taken off', async ({ page }) => {
    const plate = ['mythril-sword', 'mythril-fortress-plate', 'mythril-crown']
    await openGear(page, { level: 15, worn: plate, bag: ['mythril-charm'], hurt: 100 })
    // A level 15 hero has 288 HP and 96 MP. The plate and crown add 55 HP
    expect(await shown(page)).toEqual(expect.arrayContaining(['243/343', '96/96']))

    await tap(page, (label) => label.startsWith('Accessory '))
    await tap(page, tileOf('Mythril Charm'))
    await tap(page, (label) => label === 'Wear it')
    expect(await shown(page)).toEqual(expect.arrayContaining(['263/363', '111/111', 'You are wearing the Mythril Charm.']))

    // Longer than a double press
    await page.waitForTimeout(600)
    await tap(page, (label) => label === 'Take off')
    expect(await shown(page)).toEqual(
      expect.arrayContaining(['243/343', '96/96', 'Mythril Charm is back in your bag.']),
    )
    // Its list is open, with the piece back in it
    expect((await readButtons(page)).buttons.map(named)).toContain('Mythril Charm')
  })

  test('keeps a piece on when Wear it is pressed twice quickly', async ({ page }) => {
    await openGear(page, { bag: ['wooden-sword'] })
    await tap(page, tileOf('Wooden Sword'))
    const wearIt = (await sceneBoxes(page, 'MenuScene')).find(({ text }) => text === 'Wear it')!
    // Take off comes up where Wear it was
    const time = await page.evaluate(() => performance.now() + 1000)
    await pressAtTime(page, wearIt, time)
    await pressAtTime(page, wearIt, time + 200)
    expect(await shown(page)).toContain('You are wearing the Wooden Sword.')
    // A later press there is a new one
    await pressAtTime(page, wearIt, time + 900)
    expect(await shown(page)).toContain('Wooden Sword is back in your bag.')
  })
})

test.describe('on a computer', () => {
  test.use({ ...COMPUTER, hasTouch: true })

  // "Magic defense" is the longest word, and both its numbers can pass 100
  test('keeps a word apart from its numbers when three digits stand on both sides', async ({ page }) => {
    await openGear(page, { level: 20, worn: ['celestial-robe', 'ring-of-fortitude'], bag: ['crown-of-stars'] })
    await tap(page, (label) => label.startsWith('Helmet '))
    await tap(page, tileOf('Crown of Stars'))
    const words = await sceneBoxes(page, 'MenuScene')
    const word = words.find(({ text }) => text === 'Magic defense')!
    const numbers = words.find(({ text, top }) => /^[▲▼] \d{3} to \d{3}$/.test(text) && Math.abs(top - word.top) < 8)!
    expect(numbers.left - word.right).toBeGreaterThanOrEqual(6)
  })

  test('tries, wears and takes off by keys, with the ring going to the slot', async ({ page }) => {
    await openGear(page, { bag: ['wooden-sword'] })
    const press = async (key: string) => {
      await page.keyboard.press(key)
      await nextStep(page)
    }
    const focus = async () => named((await readButtons(page)).focus!)
    const go = async (key: string, label: string) => {
      for (let presses = 0; presses < 6; presses++) {
        await press(key)
        if ((await focus()) === label) return
      }
      expect(await focus()).toBe(label)
    }
    await press('ArrowDown')
    expect(await focus()).toBe('Weapon Empty')
    await go('ArrowRight', 'Wooden Sword')
    await press('Enter')
    expect(await shown(page)).toContain('▲ 18 to 23')
    await press('ArrowDown')
    await go('ArrowRight', 'Wear it')
    await press('Enter')
    expect(await focus()).toBe('Weapon Wooden Sword')
    expect(await shown(page)).toContain('You are wearing the Wooden Sword.')
    // A second Enter on the slot takes nothing off
    await press('Enter')
    expect(await shown(page)).toContain('Take off')
    // Longer than a double press
    await page.waitForTimeout(600)
    await go('ArrowRight', 'Take off')
    await press('Enter')
    expect(await shown(page)).toContain('Wooden Sword is back in your bag.')
    expect(await focus()).toBe('Weapon Empty')
  })
})

test.describe('on a phone that turns', () => {
  test.use(UPRIGHT)

  test('keeps the slot and the piece being tried', async ({ page }) => {
    await openGear(page, { bag: ['cloth-cap'] })
    await tap(page, (label) => label.startsWith('Helmet '))
    await tap(page, tileOf('Cloth Cap'))
    await page.setViewportSize({ width: 844, height: 390 })
    await expect.poll(() => gameSize(page)).toEqual([1280, 720])
    await expect.poll(() => shown(page)).toEqual(expect.arrayContaining(['Helmets to try', 'Wear it']))
  })
})

for (const [name, device] of [
  ['a computer', COMPUTER],
  ['a phone held upright', UPRIGHT],
] as const) {
  test.describe(name, () => {
    test.use(device)

    // "Dragonscale" is the longest word in any piece's name
    test('keeps the longest word of a worn name inside its slot', async ({ page }) => {
      await openGear(page, { level: 25, worn: ['dragonscale-armor'] })
      const slot = (await readButtons(page)).buttons.find((b) => named(b).startsWith('Armor '))!
      const word = (await sceneBoxes(page, 'MenuScene')).find((w) => w.text.replace('\n', ' ') === 'Dragonscale Armor')!
      expect(word.left).toBeGreaterThanOrEqual(slot.left)
      expect(word.right).toBeLessThanOrEqual(slot.left + slot.width)
    })
  })
}
