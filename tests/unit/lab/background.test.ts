import { describe, expect, it } from 'vitest'
import {
  DEFAULT_REMOVAL,
  detectBackground,
  removeBackground,
  type Rgb,
} from '../../../lab/image/background'
import { makeSprites } from '../../../lab/image/pixelArt'
import { loadDrawing, raster } from './fixtures'

const WHITE: Rgb = [255, 255, 255]
const GREY: Rgb = [232, 232, 232]
const BLACK: Rgb = [0, 0, 0]
const RED: Rgb = [200, 30, 30]
const SIZE = 64

const checker = (x: number, y: number): Rgb =>
  (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? WHITE : GREY
const inBox = (x: number, y: number, from: number, to: number) =>
  x >= from && x < to && y >= from && y < to

/** A red monster with a black outline and a white eye, on any background. */
const monster =
  (background: (x: number, y: number) => Rgb) =>
  (x: number, y: number): Rgb => {
    if (inBox(x, y, 28, 34)) return WHITE
    if (inBox(x, y, 18, 46)) return RED
    if (inBox(x, y, 16, 48)) return BLACK
    return background(x, y)
  }

const keptAt = (mask: Uint8Array, x: number, y: number) => mask[y * SIZE + x] === 1

describe('removeBackground', () => {
  it.each([
    ['white', () => WHITE],
    ['a plain color', (): Rgb => [255, 0, 255]],
    ['a painted checkerboard', checker],
  ])('clears %s and keeps the monster, outline and eye', (_name, background) => {
    const mask = removeBackground(raster(SIZE, SIZE, monster(background)), DEFAULT_REMOVAL)
    expect(keptAt(mask, 2, 2)).toBe(false)
    expect(keptAt(mask, 60, 30)).toBe(false)
    expect(keptAt(mask, 16, 16)).toBe(true)
    expect(keptAt(mask, 30, 30)).toBe(true)
    expect(mask.reduce((sum, kept) => sum + kept, 0)).toBe(32 * 32)
  })

  it('does not let a black bar eat the black outline beside a checkerboard', () => {
    const picture = raster(SIZE, SIZE, (x, y) => (y < 8 ? BLACK : monster(checker)(x, y)))
    const mask = removeBackground(picture, DEFAULT_REMOVAL)
    expect(keptAt(mask, 30, 2)).toBe(false)
    expect(keptAt(mask, 16, 16)).toBe(true)
  })

  it('clears a trapped patch only when it is clicked', () => {
    const picture = raster(SIZE, SIZE, (x, y) =>
      inBox(x, y, 36, 44) ? checker(x, y) : monster(checker)(x, y),
    )
    expect(keptAt(removeBackground(picture, DEFAULT_REMOVAL), 40, 40)).toBe(true)
    const clicked = { ...DEFAULT_REMOVAL, patches: [{ x: 40, y: 40 }] }
    const mask = removeBackground(picture, clicked)
    expect(keptAt(mask, 37, 37)).toBe(false)
    expect(keptAt(mask, 42, 42)).toBe(false)
    expect(keptAt(mask, 30, 30)).toBe(true)
  })

  it('removes leftover specks from an already transparent picture', () => {
    const picture = raster(SIZE, SIZE, (x, y) => {
      if (x === 4 && y === 4) return GREY
      return inBox(x, y, 16, 48) ? RED : null
    })
    expect(detectBackground(picture)).toEqual([])
    expect(keptAt(removeBackground(picture, DEFAULT_REMOVAL), 4, 4)).toBe(false)
    const untidy = removeBackground(picture, { ...DEFAULT_REMOVAL, removeSpecks: false })
    expect(keptAt(untidy, 4, 4)).toBe(true)
  })

  it('obeys the eraser, the crop and the tolerance', () => {
    const picture = raster(
      SIZE,
      SIZE,
      monster(() => WHITE),
    )
    const erased = removeBackground(picture, {
      ...DEFAULT_REMOVAL,
      eraser: [{ x: 20, y: 20, radius: 3 }],
    })
    expect(keptAt(erased, 20, 20)).toBe(false)
    expect(keptAt(erased, 26, 20)).toBe(true)

    const crop = { x: 0, y: 0, width: 64, height: 32 }
    const cropped = removeBackground(picture, { ...DEFAULT_REMOVAL, crop })
    expect(keptAt(cropped, 20, 20)).toBe(true)
    expect(keptAt(cropped, 20, 40)).toBe(false)

    const pale = raster(SIZE, SIZE, (x, y): Rgb => (inBox(x, y, 16, 48) ? [215, 215, 215] : WHITE))
    expect(keptAt(removeBackground(pale, { ...DEFAULT_REMOVAL, tolerance: 10 }), 30, 30)).toBe(true)
    expect(keptAt(removeBackground(pale, { ...DEFAULT_REMOVAL, tolerance: 90 }), 30, 30)).toBe(
      false,
    )
  })
})

describe('makeSprites', () => {
  const settings = { colors: 8, flip: false }

  it('makes hard-edged 128px and 32px sprites with a small palette', async () => {
    const picture = await loadDrawing('gemini_flamepup.png')
    const sprites = makeSprites(picture, removeBackground(picture, DEFAULT_REMOVAL), {
      colors: 32,
      flip: false,
    })
    for (const [sprite, size] of [
      [sprites?.battle, 128],
      [sprites?.icon, 32],
    ] as const) {
      if (!sprite) throw new Error('no sprite')
      expect([sprite.width, sprite.height]).toEqual([size, size])
      const alphas = new Set<number>()
      const colors = new Set<string>()
      for (let o = 0; o < sprite.data.length; o += 4) {
        alphas.add(sprite.data[o + 3])
        if (sprite.data[o + 3]) colors.add(sprite.data.slice(o, o + 3).join())
      }
      expect([...alphas].sort()).toEqual([0, 255])
      expect(colors.size).toBeLessThanOrEqual(32)
    }
  })

  it('flips left and right', () => {
    const picture = raster(SIZE, SIZE, (x): Rgb => (x < 32 ? RED : BLACK))
    const mask = new Uint8Array(SIZE * SIZE).fill(1)
    const left = (flip: boolean) =>
      makeSprites(picture, mask, { ...settings, flip })?.battle.data[(64 * 128 + 10) * 4]
    expect(left(false)).toBe(200)
    expect(left(true)).toBe(0)
  })

  it('returns nothing when everything was cleared', () => {
    const picture = raster(SIZE, SIZE, () => WHITE)
    expect(makeSprites(picture, new Uint8Array(SIZE * SIZE), settings)).toBeNull()
  })
})

describe('real drawings', () => {
  it.each([
    'gemini_breezling.png',
    'gemini_tough_chunk_ice.png',
    'gemini_windy_leaf_blower.png',
    'gemini_chubby_mad_cheeks.png',
    'gemini_fire_dead_x.png',
  ])('clears the background of %s but keeps the monster', async (file) => {
    const picture = await loadDrawing(file)
    const mask = removeBackground(picture, DEFAULT_REMOVAL)
    let border = 0
    let keptOnBorder = 0
    let kept = 0
    for (let i = 0; i < mask.length; i++) {
      const x = i % picture.width
      const y = (i - x) / picture.width
      kept += mask[i]
      if (x < 4 || y < 4 || x >= picture.width - 4 || y >= picture.height - 4) {
        border++
        keptOnBorder += mask[i]
      }
    }
    // Not zero: in some drawings a hand or tail really does reach the edge.
    expect(keptOnBorder / border).toBeLessThan(0.02)
    expect(kept / mask.length).toBeGreaterThan(0.05)
    expect(kept / mask.length).toBeLessThan(0.6)
  })
})
