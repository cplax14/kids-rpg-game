import { test, expect, type Page } from '@playwright/test'
import {
  type Area,
  clickMiddle,
  clickText,
  contrastIn,
  edgesOf,
  longestNamedMonster,
  menuBoxes,
  overlaps,
  pressAtTime,
  readFrame,
} from './game-helpers'
import {
  giveMonsters,
  hitButtons,
  nextStep,
  openMenuFromMap,
  readButtons,
  readSquad,
  type SeededMonster,
} from './menu-helpers'

// Intent: the squad page shows each monster's picture, element, level and health on a card, swaps a
// full squad in one step without losing or doubling a monster, and never rests the last one. Six
// attacks and the longest monster name stay clear of everything else, headings can be read, and a bar
// with almost nothing keeps its color inside its track, and with nothing has none.

/** The words now on the menu that are exactly these. */
const shown = async (page: Page, words: string) =>
  (await menuBoxes(page)).filter(({ text }) => text === words)

async function openSquad(page: Page, squad: SeededMonster[], resting: SeededMonster[] = []) {
  await openMenuFromMap(page, { items: [] })
  await giveMonsters(page, squad, resting)
}

async function press(page: Page, words: string): Promise<void> {
  await clickText(page, words)
  await nextStep(page)
}

/** Everything a monster is, apart from whether it is in the squad and what it is called. */
const savedNumbers = (page: Page) =>
  page.evaluate(() => {
    const { GameStateManager } = window.__TEST_EXPORTS__!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { squad, monsterStorage } = GameStateManager.getGameState((window as any).game)
    return [...squad, ...monsterStorage]
      .map((monster) => ({ ...monster, isInSquad: undefined, nickname: undefined }))
      .sort((a, b) => a.instanceId.localeCompare(b.instanceId))
  })

const four = ['One', 'Two', 'Three', 'Four'].map((nickname) => ({ species: 'mossbun', nickname }))

test('shows each squad monster\'s picture, element, level and health, and who rests', async ({ page }) => {
  await openSquad(page, [{ species: 'mossbun', level: 7, maxHp: 90, hp: 45 }], [{ species: 'pebblit' }])
  const words = (await menuBoxes(page)).map(({ text }) => text)
  expect(words).toEqual(
    expect.arrayContaining(['Mossbun', 'Neutral', 'Lv 7', '45/90', 'Resting', 'Pebblit']),
  )
  const pictures = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scene = (window as any).game.scene.getScene('MenuScene')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const keys = (list: any[]): string[] =>
      list.flatMap((o) => (o.list ? keys(o.list) : o.type === 'Image' ? [o.texture.key] : []))
    return keys(scene.children.list).filter((key) => key.startsWith('monster-'))
  })
  expect(pictures).toHaveLength(2)
})

test('a full squad swaps in one step, and no monster is lost, doubled or changed', async ({ page }) => {
  const resting = [{ species: 'pebblit', nickname: 'Pip', hp: 0 }, { species: 'flamepup', nickname: 'Ash' }]
  await openSquad(page, four, resting)
  const before = await savedNumbers(page)

  await press(page, 'Pip')
  await press(page, 'Never mind')
  expect(await readSquad(page)).toEqual({ squad: ['One', 'Two', 'Three', 'Four'], resting: ['Pip', 'Ash'] })

  await press(page, 'Pip')
  await press(page, 'Two')
  expect(await readSquad(page)).toEqual({ squad: ['One', 'Pip', 'Three', 'Four'], resting: ['Two', 'Ash'] })
  expect(await shown(page, 'Pip is in. Two is resting.')).toHaveLength(1)
  expect(await savedNumbers(page)).toEqual(before)
})

test('sends a monster to rest and takes it back, but never the last one', async ({ page }) => {
  await openSquad(page, four.slice(0, 2))
  await press(page, 'Two')
  await press(page, 'Send to rest')
  expect(await readSquad(page)).toEqual({ squad: ['One'], resting: ['Two'] })

  await press(page, 'One')
  expect(await shown(page, 'Back')).toHaveLength(1)
  expect(await shown(page, 'Send to rest')).toHaveLength(0)
  await press(page, 'Back')

  await press(page, 'Two')
  expect(await readSquad(page)).toEqual({ squad: ['One', 'Two'], resting: [] })
})

test('names a monster Fluffy from beside Send to rest, and takes the name back', async ({ page }) => {
  await openSquad(page, [{ species: 'mossbun' }, { species: 'pebblit' }])
  await press(page, 'Mossbun')
  const [[rest], [nickname]] = [await shown(page, 'Send to rest'), await shown(page, 'Nickname')]
  expect(nickname.left).toBeGreaterThan(rest.right)
  expect(Math.abs(nickname.top - rest.top)).toBeLessThan(2)
  const names = () =>
    page.evaluate(() => {
      const { GameStateManager } = window.__TEST_EXPORTS__!
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return GameStateManager.getGameState((window as any).game).squad.map((m) => m.nickname)
    })
  await press(page, 'Nickname')
  expect(await names()).toEqual(['Fluffy', null])
  expect(await shown(page, 'Fluffy')).toHaveLength(1)
  await press(page, 'Nickname')
  expect(await names()).toEqual([null, null])
})

/**
 * Words that run into each other or off the menu, or lie partly on a button, among those on the
 * Squad page itself.
 */
async function crowded(page: Page): Promise<string[]> {
  // The page's own words, which stand inside the frame
  const words = (await menuBoxes(page)).filter(
    ({ text, left, top }) => text !== 'click area' && left > 170 && top > 115,
  )
  const buttons = (await hitButtons(page)).map(({ label, left, top, width, height }) => ({
    text: label,
    left,
    top,
    right: left + width,
    bottom: top + height,
  }))
  const inside = (word: Area, box: Area) =>
    word.left >= box.left && word.right <= box.right && word.top >= box.top && word.bottom <= box.bottom
  return words.flatMap((word, i) => [
    ...buttons
      .filter((button) => overlaps(word, button) && !inside(word, button))
      .map((button) => `${word.text} partly on the button ${button.text}`),
    ...(word.right > 1268 || word.bottom > 708 ? [`${word.text} is off the page`] : []),
    ...words.slice(i + 1).filter((other) => overlaps(word, other)).map((other) => `${word.text} on ${other.text}`),
  ])
}

test('fits the longest name and six attacks on the card, the shelf, the open card and the swap', async ({
  page,
}) => {
  const longest = longestNamedMonster()
  const attacks = async () =>
    page.evaluate(() => {
      const { GameStateManager } = window.__TEST_EXPORTS__!
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [monster] = GameStateManager.getGameState((window as any).game).squad
      return monster.learnedAbilities.map(({ name }) => name)
    })
  await openSquad(
    page,
    [
      { species: 'chimeradrake', level: 20 },
      { species: longest.speciesId, level: 20 },
      { ...four[0], level: 6 },
      four[1],
    ],
    [{ species: longest.speciesId, nickname: longest.name }, { species: 'pebblit' }],
  )
  expect(await shown(page, longest.name)).toHaveLength(2)
  expect(await crowded(page)).toEqual([])

  const known = await attacks()
  expect(known).toHaveLength(6)
  // Three attacks, with the shelf at its tallest under them
  await press(page, 'One')
  // Tackle, Scratch and Heal, however they are set out
  expect((await menuBoxes(page)).filter(({ text }) => /^Tackle\W+Scratch\W+Heal$/.test(text))).toHaveLength(1)
  expect(await crowded(page)).toEqual([])
  await press(page, 'Back')

  await press(page, 'Dragon Horn Tusk')
  expect(await shown(page, known.join(', '))).toHaveLength(1)
  expect(await crowded(page)).toEqual([])
  await press(page, 'Back')

  // The squad has this name too, so press the lower one, on the shelf
  const lowest = (await shown(page, longest.name)).sort((a, b) => b.top - a.top)[0]
  await clickMiddle(page, lowest)
  await nextStep(page)
  expect(await shown(page, 'Never mind')).toHaveLength(1)
  expect(await crowded(page)).toEqual([])
})

/** The colored part of a bar, found among the pixels around where its track stands. */
const colored = async (page: Page, { left, right, top, bottom }: Area) => {
  const frame = await readFrame(page)
  const around = {
    left: Math.round(left) - 4,
    right: Math.round(right) + 4,
    top: Math.round(top),
    bottom: Math.round(bottom),
  }
  // The track has no color and the box behind it 53 between its strongest and weakest part
  return edgesOf(frame, around, (color) => Math.max(...color) - Math.min(...color) > 60)
}

test('keeps a bar just above 0 inside its track, and one at 0 empty', async ({ page }) => {
  await openSquad(page, [
    { species: 'mossbun', nickname: 'Low', maxHp: 2000, hp: 1, bond: 1, experience: 1 },
    { species: 'mossbun', nickname: 'None', maxHp: 2000, hp: 0 },
  ])
  /** The card's health bar: it ends 10 short of its number and starts 10 inside the card. */
  const health = async (amount: RegExp, cardLeft: number): Promise<Area> => {
    // Friendship adds a little to the most health, so only the health left is certain
    const words = (await menuBoxes(page)).find(({ text, top }) => top > 115 && amount.test(text))!
    const middle = (words.top + words.bottom) / 2
    return { left: cardLeft + 10, right: words.left - 10, top: middle - 13, bottom: middle + 13 }
  }
  const low = await health(/^1\/\d{4}$/, 189)
  const filled = await colored(page, low)
  expect(filled.left).toBeGreaterThanOrEqual(Math.floor(low.left))
  expect(filled.right - filled.left).toBeGreaterThan(0)
  expect(filled.right - filled.left).toBeLessThan(9)
  // The second of four cards across, each 257 wide with 12 between them
  const none = await colored(page, await health(/^0\/\d{4}$/, 189 + 269))
  expect(none.right).toBeLessThan(none.left)

  const openBars = async (name: string) => {
    await press(page, name)
    const widths: Record<string, number> = {}
    for (const label of ['HP', 'Friendship', 'To level 6']) {
      // The header has words of its own for the hero, above the page
      const words = (await shown(page, label)).find(({ top }) => top > 115)!
      const middle = (words.top + words.bottom) / 2
      const bar = { left: words.left + 172, right: words.left + 260, top: middle - 9, bottom: middle + 9 }
      const { left, right } = await colored(page, bar)
      widths[label] = Math.max(0, right - left)
      if (widths[label]) expect(left).toBeGreaterThanOrEqual(Math.floor(bar.left))
    }
    await press(page, 'Back')
    return widths
  }
  for (const width of Object.values(await openBars('Low'))) {
    expect(width).toBeGreaterThan(0)
    expect(width).toBeLessThan(9)
  }
  expect(await openBars('None')).toEqual({ HP: 0, Friendship: 0, 'To level 6': 0 })
})

test('draws the Resting heading so it stands out from the panel', async ({ page }) => {
  await openSquad(page, [{ species: 'toughchunkice' }])
  const [heading] = await shown(page, 'Resting')
  // The heading exists before the frame that draws it, so a picture taken now could miss it.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => new Promise((drawn) => (window as any).game.events.once('postrender', drawn)),
  )
  const canvas = (await page.locator('canvas').boundingBox())!
  const scale = canvas.width / 1280
  const picture = await page.screenshot({
    clip: {
      x: canvas.x + heading.left * scale,
      y: canvas.y + heading.top * scale,
      width: (heading.right - heading.left) * scale,
      height: (heading.bottom - heading.top) * scale,
    },
  })
  expect(await contrastIn(picture)).toBeGreaterThan(4.5)
})

/** Two presses on one place, as close together as a double click or double tap makes them. */
async function doubleClick(page: Page, place: Area): Promise<void> {
  const now = await page.evaluate(() => performance.now())
  await pressAtTime(page, place, now)
  await pressAtTime(page, place, now + 100)
  await nextStep(page)
}

async function wordsAt(page: Page, words: string): Promise<Area> {
  const [word] = await shown(page, words)
  return word
}

test('the second press of a double click does nothing to what the first one brought up', async ({ page }) => {
  const resting = ['Pip', 'Ash', 'Bo', 'Cy', 'Dee']
  await openSquad(page, four, resting.map((nickname) => ({ species: 'pebblit', nickname })))
  const opened = async () => (await shown(page, 'Back')).length
  const unchanged = { squad: ['One', 'Two', 'Three', 'Four'], resting }

  // Where Nickname and Send to rest come up over the fourth card
  await press(page, 'Four')
  const places = [await wordsAt(page, 'Nickname'), await wordsAt(page, 'Send to rest')]
  await press(page, 'Back')
  for (const place of places) {
    await page.waitForTimeout(600)
    await doubleClick(page, place)
    expect(await opened()).toBe(1)
    expect(await readSquad(page)).toEqual(unchanged)
    expect(await shown(page, 'Fluffy')).toHaveLength(0)
    await page.waitForTimeout(600)
    // Back lies over the fourth card too, which stays shut
    await doubleClick(page, await wordsAt(page, 'Back'))
    expect(await opened()).toBe(0)
  }

  // The swap bar takes the shelf's place, and its Never mind comes up over the fifth tile's picture
  await page.waitForTimeout(600)
  const fifth = await wordsAt(page, 'Dee')
  await clickMiddle(page, fifth)
  await nextStep(page)
  const neverMind = await wordsAt(page, 'Never mind')
  await page.waitForTimeout(600)
  await clickMiddle(page, neverMind)
  await nextStep(page)
  await page.waitForTimeout(600)
  await doubleClick(page, { ...fifth, top: neverMind.top, bottom: neverMind.bottom })
  expect((await readButtons(page)).buttons.map(({ label }) => label)).toContain('Never mind')
  expect(await readSquad(page)).toEqual(unchanged)
})

test('a double click on a resting monster brings in that one alone', async ({ page }) => {
  await openSquad(page, four.slice(0, 2), [{ species: 'pebblit', nickname: 'Pip' }, { species: 'flamepup', nickname: 'Ash' }])
  // Ash moves into Pip's place under the second press
  await doubleClick(page, await wordsAt(page, 'Pip'))
  expect(await readSquad(page)).toEqual({ squad: ['One', 'Two', 'Pip'], resting: ['Ash'] })
})
