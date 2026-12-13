import type { KeepMask, Raster, Rect, Rgb } from './background'

/**
 * Shrinks a cut-out drawing to the game's two sprite sizes. Each small pixel
 * takes the most common palette color of the area it covers, never an average,
 * so edges stay hard and the palette stays small.
 */

export const BATTLE_SIZE = 128
export const ICON_SIZE = 32
export const DEFAULT_COLORS = 32

export interface PixelArtSettings {
  readonly colors: number
  readonly flip: boolean
}

export interface SpritePair {
  readonly battle: Raster
  readonly icon: Raster
}

export function keepBounds(mask: KeepMask, width: number): Rect | null {
  let left = Infinity
  let right = -1
  let top = Infinity
  let bottom = -1
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const x = i % width
    const y = (i - x) / width
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = y
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

interface ColorBin {
  readonly color: Rgb
  readonly count: number
}

function spread(bins: ReadonlyArray<ColorBin>): { channel: 0 | 1 | 2; size: number } {
  const size = ([0, 1, 2] as const).map((c) => {
    const values = bins.map((b) => b.color[c])
    return Math.max(...values) - Math.min(...values)
  })
  const channel = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2
  return { channel, size: size[channel] }
}

/**
 * Median cut. Boxes are split by how much their colors differ, weighted only
 * lightly by how many pixels they hold, so small bright eyes keep their color.
 */
export function buildPalette(raster: Raster, mask: KeepMask, colors: number): Rgb[] {
  const bins = new Map<number, { sum: [number, number, number]; count: number }>()
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const o = i * 4
    const [r, g, b] = [raster.data[o], raster.data[o + 1], raster.data[o + 2]]
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const bin = bins.get(key) ?? { sum: [0, 0, 0], count: 0 }
    bin.sum[0] += r
    bin.sum[1] += g
    bin.sum[2] += b
    bin.count++
    bins.set(key, bin)
  }
  if (bins.size === 0) return []

  const all: ColorBin[] = [...bins.values()].map(({ sum, count }) => ({
    color: [sum[0] / count, sum[1] / count, sum[2] / count],
    count,
  }))
  const total = (box: ReadonlyArray<ColorBin>) => box.reduce((sum, b) => sum + b.count, 0)
  const boxes: ColorBin[][] = [all]

  while (boxes.length < colors) {
    let best = -1
    let bestScore = 0
    boxes.forEach((box, i) => {
      if (box.length < 2) return
      const score = spread(box).size * Math.sqrt(Math.sqrt(total(box)))
      if (score > bestScore) {
        best = i
        bestScore = score
      }
    })
    if (best < 0) break
    const box = boxes[best]
    const { channel } = spread(box)
    const sorted = [...box].sort((a, b) => a.color[channel] - b.color[channel])
    const half = total(sorted) / 2
    let cut = 1
    for (let seen = sorted[0].count; cut < sorted.length - 1 && seen < half; cut++) {
      seen += sorted[cut].count
    }
    boxes.splice(best, 1, sorted.slice(0, cut), sorted.slice(cut))
  }

  return boxes.map((box) => {
    const weight = total(box)
    const mean = (c: 0 | 1 | 2) =>
      Math.round(box.reduce((sum, b) => sum + b.color[c] * b.count, 0) / weight)
    return [mean(0), mean(1), mean(2)]
  })
}

/** Palette number for every kept pixel, -1 elsewhere. */
function toIndexes(raster: Raster, mask: KeepMask, palette: ReadonlyArray<Rgb>): Int16Array {
  const indexes = new Int16Array(mask.length).fill(-1)
  const cache = new Map<number, number>()
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const o = i * 4
    const [r, g, b] = [raster.data[o], raster.data[o + 1], raster.data[o + 2]]
    const key = (r << 16) | (g << 8) | b
    let nearest = cache.get(key)
    if (nearest === undefined) {
      let best = Infinity
      nearest = 0
      for (let p = 0; p < palette.length; p++) {
        const d = (palette[p][0] - r) ** 2 + (palette[p][1] - g) ** 2 + (palette[p][2] - b) ** 2
        if (d < best) {
          best = d
          nearest = p
        }
      }
      cache.set(key, nearest)
    }
    indexes[i] = nearest
  }
  return indexes
}

function shrink(
  indexes: Int16Array,
  sourceWidth: number,
  bounds: Rect,
  palette: ReadonlyArray<Rgb>,
  size: number,
  flip: boolean,
): Raster {
  const data = new Uint8ClampedArray(size * size * 4)
  const padding = Math.max(1, Math.round(size / 64))
  const scale = (size - padding * 2) / Math.max(bounds.width, bounds.height)
  const outWidth = Math.max(1, Math.round(bounds.width * scale))
  const outHeight = Math.max(1, Math.round(bounds.height * scale))
  const offsetX = Math.floor((size - outWidth) / 2)
  const offsetY = Math.floor((size - outHeight) / 2)
  const counts = new Uint32Array(palette.length)

  for (let oy = 0; oy < outHeight; oy++) {
    const y0 = bounds.y + Math.floor((oy * bounds.height) / outHeight)
    const y1 = Math.max(y0 + 1, bounds.y + Math.floor(((oy + 1) * bounds.height) / outHeight))
    for (let ox = 0; ox < outWidth; ox++) {
      const x0 = bounds.x + Math.floor((ox * bounds.width) / outWidth)
      const x1 = Math.max(x0 + 1, bounds.x + Math.floor(((ox + 1) * bounds.width) / outWidth))
      counts.fill(0)
      let filled = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const index = indexes[y * sourceWidth + x]
          if (index < 0) continue
          counts[index]++
          filled++
        }
      }
      // A little under half keeps thin horns and claws from breaking up.
      if (filled < (y1 - y0) * (x1 - x0) * 0.4) continue
      let winner = 0
      for (let p = 1; p < counts.length; p++) if (counts[p] > counts[winner]) winner = p
      const targetX = offsetX + (flip ? outWidth - 1 - ox : ox)
      const o = ((offsetY + oy) * size + targetX) * 4
      data[o] = palette[winner][0]
      data[o + 1] = palette[winner][1]
      data[o + 2] = palette[winner][2]
      data[o + 3] = 255
    }
  }
  return { width: size, height: size, data }
}

/** Returns null when nothing is left to draw. */
export function makeSprites(
  raster: Raster,
  mask: KeepMask,
  settings: PixelArtSettings,
): SpritePair | null {
  const bounds = keepBounds(mask, raster.width)
  if (!bounds) return null
  const palette = buildPalette(raster, mask, settings.colors)
  const indexes = toIndexes(raster, mask, palette)
  const draw = (size: number) => shrink(indexes, raster.width, bounds, palette, size, settings.flip)
  return { battle: draw(BATTLE_SIZE), icon: draw(ICON_SIZE) }
}
