import { test, expect } from '@playwright/test'
import {
  type Area,
  clickText,
  contrastIn,
  filledWidth,
  longestNamedMonster,
  menuBoxes,
  oldSize,
  oldX,
  onOldPage,
  openMenuWith,
  outside,
  overlaps,
  readFrame,
} from './game-helpers'

// Intent: the squad page lists every attack a monster knows, up to six, without covering the
// buttons below the list. The longest monster name stays inside its squad slot and its picture
// box, and the Squad heading can be read. The health, XP and bond bars of a monster with none of them
// are empty, after a bug where each had a speck of color at its left end.

/** The first squad slot, up to where its element dot starts. */
const SLOT_NAME_AREA = onOldPage({ left: 70, right: 249, top: 205, bottom: 275 })
const PICTURE_BOX = onOldPage({ left: 680, right: 850, top: 175, bottom: 555 })

test('lists all six attacks of a monster clear of the buttons', async ({ page }) => {
  const { name, attacks } = await openMenuWith(page, 'chimeradrake', 20)
  expect(attacks).toHaveLength(6)
  await clickText(page, 'Squad')
  await clickText(page, name)
  await expect
    .poll(async () => (await menuBoxes(page)).map(({ text }) => text))
    .toEqual(expect.arrayContaining(['Remove', 'Nickname']))

  const boxes = await menuBoxes(page)
  const listed = boxes.filter(({ text }) => text.startsWith('• '))
  expect(listed.map(({ text }) => text.slice(2))).toEqual(attacks)
  for (const attack of listed) {
    expect(
      boxes.filter((other) => other !== attack && overlaps(attack, other)),
      `${attack.text} covers nothing else`,
    ).toEqual([])
  }
})

test('keeps the longest monster name inside its squad slot and its picture box', async ({
  page,
}) => {
  const { name } = await openMenuWith(page, longestNamedMonster().speciesId, 20)
  await clickText(page, 'Squad')
  await clickText(page, name)
  const shown = async () => (await menuBoxes(page)).filter(({ text }) => text === name)
  await expect.poll(async () => (await shown()).length).toBe(3)

  const [inSlot, , underPicture] = (await shown()).sort((a, b) => a.left - b.left)
  expect(outside(inSlot, SLOT_NAME_AREA), `${JSON.stringify(inSlot)} leaves its slot`).toBe(false)
  expect(outside(underPicture, PICTURE_BOX), `${JSON.stringify(underPicture)} leaves its box`).toBe(
    false,
  )
  const texts = (await menuBoxes(page)).filter(({ text }) => text !== 'click area' && text !== name)
  for (const drawn of [inSlot, underPicture]) {
    expect(texts.filter((other) => overlaps(drawn, other))).toEqual([])
  }
})

test('draws the Squad heading so it stands out from the panel', async ({ page }) => {
  await openMenuWith(page, 'toughchunkice', 5)
  await clickText(page, 'Squad')
  const headings = async () =>
    (await menuBoxes(page)).filter(({ text, left }) => text === 'Squad' && left > oldX(45))
  await expect.poll(async () => (await headings()).length).toBe(1)
  // The heading exists before the frame that draws it, so a picture taken now could miss it.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => new Promise((drawn) => (window as any).game.events.once('postrender', drawn)),
  )

  const [heading] = await headings()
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

test('the health, XP and bond bars of a monster with none of them are empty', async ({ page }) => {
  await openMenuWith(page, 'mossbun', 5)
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { game } = window as any
    const { CharacterSystem, GameStateManager } = window.__TEST_EXPORTS__!
    const state = GameStateManager.getGameState(game)
    const [monster] = state.squad
    const holding = (nickname: string, share: number) => ({
      ...monster,
      instanceId: nickname,
      nickname,
      experience: CharacterSystem.getXpToNextLevel(monster.level) * share,
      bondLevel: 100 * share,
      stats: { ...monster.stats, currentHp: monster.stats.maxHp * share },
    })
    GameStateManager.setGameState(game, {
      ...state,
      squad: [holding('None', 0), holding('Half', 0.5)],
    })
  })
  await clickText(page, 'Squad')

  const shown = async (words: string) =>
    (await menuBoxes(page)).filter(({ text }) => text === words).sort((a, b) => a.top - b.top)
  /** The filled width of a bar, by how far it is from the top left of the words beside it. */
  const filled = async (words: Area, across: number, down: number, width: number, height: number) =>
    filledWidth(await readFrame(page), {
      left: Math.round(words.left + oldSize(across)),
      top: Math.round(words.top + oldSize(down)),
      width: Math.round(oldSize(width)),
      height: Math.round(oldSize(height)),
    })

  await expect.poll(async () => (await shown('Lv. 5')).length).toBe(2)
  const [none, half] = await shown('Lv. 5')
  // Read before a row is open, since an open row is blue all over.
  const health = {
    None: await filled(none, 0, 20, 140, 8),
    Half: await filled(half, 0, 20, 140, 8),
  }
  const widthsOf = async (name: 'None' | 'Half', bond: string) => {
    await clickText(page, name)
    await expect.poll(async () => (await shown(bond)).length).toBe(1)
    const [[xpWords], [bondWords]] = [await shown('XP:'), await shown('Bond:')]
    return {
      health: health[name],
      xp: await filled(xpWords, 30, 2, 180, 10),
      bond: await filled(bondWords, 55, 2, 150, 12),
    }
  }
  expect(await widthsOf('None', '0%')).toEqual({ health: 0, xp: 0, bond: 0 })
  // Half of each bar, so the widths above do read the bars.
  const halfFull = await widthsOf('Half', '50%')
  for (const [bar, length] of [['health', 140], ['xp', 180], ['bond', 150]] as const) {
    expect(Math.abs(halfFull[bar] - oldSize(length / 2)), bar).toBeLessThan(3)
  }
})
