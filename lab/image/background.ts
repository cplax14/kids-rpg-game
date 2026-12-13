/**
 * Background removal for drawings. Works on plain, white and painted-on
 * checkerboard backgrounds. Plain data in, plain data out: no canvas here, so it
 * runs the same in the browser and in tests.
 *
 * Only background reached from the picture's edge is removed. Eyes, teeth and
 * highlights in the same color are safe because the monster surrounds them.
 */

export interface Raster {
  readonly width: number
  readonly height: number
  /** RGBA, row by row. */
  readonly data: Uint8ClampedArray
}

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Point {
  readonly x: number
  readonly y: number
}

export interface EraserDab extends Point {
  readonly radius: number
}

export type Rgb = readonly [number, number, number]

/** Colors that belong to one background: one for a plain one, more for a checkerboard. */
export type BackgroundGroup = ReadonlyArray<Rgb>

export interface RemovalSettings {
  /** How different from the background a pixel may be and still go. 0 to 100. */
  readonly tolerance: number
  /** Part of the picture to use; null for all of it. */
  readonly crop: Rect | null
  readonly removeSpecks: boolean
  readonly eraser: ReadonlyArray<EraserDab>
  /** Clicked spots: the patch of similar color around each one is cleared. */
  readonly patches: ReadonlyArray<Point>
}

export const DEFAULT_REMOVAL: RemovalSettings = {
  tolerance: 32,
  crop: null,
  removeSpecks: true,
  eraser: [],
  patches: [],
}

/** 1 where the monster is, 0 where it was cleared. */
export type KeepMask = Uint8Array

const OPAQUE = 128
/** A color must cover this share of the edge before it counts as background. */
const MIN_EDGE_SHARE = 0.05
/** A colorful edge color this much rarer than the main one is the monster, not background. */
const MIN_COLORFUL_SHARE_OF_MAIN = 0.25
const NEUTRAL_SPREAD = 24
const SAME_COLOR = 18
/** The two shades of a checkerboard are never further apart than this. */
const CHECKER_REACH = 110

function distance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function isNeutral([r, g, b]: Rgb): boolean {
  return Math.max(r, g, b) - Math.min(r, g, b) <= NEUTRAL_SPREAD
}

function colorAt(raster: Raster, index: number): Rgb {
  const o = index * 4
  return [raster.data[o], raster.data[o + 1], raster.data[o + 2]]
}

export function clampRect(rect: Rect | null, width: number, height: number): Rect {
  if (!rect) return { x: 0, y: 0, width, height }
  const x = Math.max(0, Math.min(width - 1, Math.floor(rect.x)))
  const y = Math.max(0, Math.min(height - 1, Math.floor(rect.y)))
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(rect.width))),
    height: Math.max(1, Math.min(height - y, Math.round(rect.height))),
  }
}

function edgeIndexes(width: number, area: Rect): number[] {
  const indexes: number[] = []
  const right = area.x + area.width - 1
  const bottom = area.y + area.height - 1
  for (let x = area.x; x <= right; x++) {
    indexes.push(area.y * width + x, bottom * width + x)
  }
  for (let y = area.y + 1; y < bottom; y++) {
    indexes.push(y * width + area.x, y * width + right)
  }
  return indexes
}

/** Look along the edge for the colors that make up the background. */
export function detectBackground(raster: Raster, crop: Rect | null = null): BackgroundGroup[] {
  const area = clampRect(crop, raster.width, raster.height)
  const edge = edgeIndexes(raster.width, area)
  const colors = edge.filter((i) => raster.data[i * 4 + 3] >= OPAQUE).map((i) => colorAt(raster, i))
  // Already see-through all round: there is no painted background to look for.
  if (colors.length < edge.length * 0.1) return []

  const buckets = new Map<number, { count: number; sum: [number, number, number] }>()
  for (const [r, g, b] of colors) {
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] }
    bucket.count++
    bucket.sum[0] += r
    bucket.sum[1] += g
    bucket.sum[2] += b
    buckets.set(key, bucket)
  }

  const clusters: { color: Rgb; count: number }[] = []
  for (const { count, sum } of [...buckets.values()].sort((a, b) => b.count - a.count)) {
    const color: Rgb = [sum[0] / count, sum[1] / count, sum[2] / count]
    const near = clusters.find((c) => distance(c.color, color) <= SAME_COLOR)
    if (near) near.count += count
    else clusters.push({ color, count })
  }
  clusters.sort((a, b) => b.count - a.count)

  const main = clusters[0]?.count ?? 0
  const background = clusters.filter(
    ({ color, count }) =>
      count >= colors.length * MIN_EDGE_SHARE &&
      (isNeutral(color) || count >= main * MIN_COLORFUL_SHARE_OF_MAIN),
  )

  const groups: Rgb[][] = []
  for (const { color } of background) {
    const group = groups.find((members) =>
      members.some((m) => isNeutral(m) && isNeutral(color) && distance(m, color) <= CHECKER_REACH),
    )
    if (group) group.push(color)
    else groups.push([color])
  }
  return groups
}

/** Distance to the nearest color in the group, or to any blend of two of them. */
function groupDistance(color: Rgb, group: BackgroundGroup): number {
  let best = Infinity
  for (let i = 0; i < group.length; i++) {
    best = Math.min(best, distance(color, group[i]))
    for (let j = i + 1; j < group.length; j++) {
      const a = group[i]
      const b = group[j]
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const lengthSquared = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2
      if (lengthSquared === 0) continue
      const t =
        ((color[0] - a[0]) * ab[0] + (color[1] - a[1]) * ab[1] + (color[2] - a[2]) * ab[2]) /
        lengthSquared
      if (t <= 0 || t >= 1) continue
      best = Math.min(best, distance(color, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]))
    }
  }
  return best
}

/** Clear every kept pixel that matches and can be reached from the seeds. */
function flood(
  raster: Raster,
  mask: KeepMask,
  seeds: Iterable<number>,
  matches: (color: Rgb) => boolean,
): void {
  const { width, height } = raster
  const stack: number[] = []
  const visit = (index: number) => {
    if (mask[index] && matches(colorAt(raster, index))) {
      mask[index] = 0
      stack.push(index)
    }
  }
  for (const seed of seeds) visit(seed)
  while (stack.length > 0) {
    const index = stack.pop() as number
    const x = index % width
    if (x > 0) visit(index - 1)
    if (x < width - 1) visit(index + 1)
    if (index >= width) visit(index - width)
    if (index < width * (height - 1)) visit(index + width)
  }
}

function isBeside(
  width: number,
  height: number,
  index: number,
  test: (neighbor: number) => boolean,
): boolean {
  const x = index % width
  return (
    (x > 0 && test(index - 1)) ||
    (x < width - 1 && test(index + 1)) ||
    (index >= width && test(index - width)) ||
    (index < width * (height - 1) && test(index + width))
  )
}

/**
 * Clear one background from the seeds, then trim the pale ring left where the
 * drawing was blended into it. Only edges this background touched are trimmed:
 * a black bar elsewhere in the picture is no reason to thin a black outline.
 */
function clearBackground(
  raster: Raster,
  mask: KeepMask,
  seeds: Iterable<number>,
  distanceTo: (color: Rgb) => number,
  tolerance: number,
): void {
  const before = mask.slice()
  const wasCleared = (i: number) => before[i] === 1 && mask[i] === 0
  flood(raster, mask, seeds, (color) => distanceTo(color) <= tolerance)
  for (let pass = 0; pass < 2; pass++) {
    const ring: number[] = []
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || !isBeside(raster.width, raster.height, i, wasCleared)) continue
      if (distanceTo(colorAt(raster, i)) <= tolerance * 2) ring.push(i)
    }
    for (const i of ring) mask[i] = 0
  }
}

/** Remove loose bits too small or too thin to show up in a 128px sprite. */
function clearSpecks(raster: Raster, mask: KeepMask): void {
  const { width, height } = raster
  const pixelSize = Math.max(width, height) / 128
  const minArea = Math.max(2, 3 * pixelSize * pixelSize)
  const seen = new Uint8Array(mask.length)

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    const part = [start]
    seen[start] = 1
    let isThick = false
    for (let n = 0; n < part.length; n++) {
      const index = part[n]
      const x = index % width
      const y = (index - x) / width
      if (!isBeside(width, height, index, (n) => !mask[n])) isThick = true
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const next = ny * width + nx
          if (mask[next] && !seen[next]) {
            seen[next] = 1
            part.push(next)
          }
        }
      }
    }
    // On tiny pixel-art inputs every line is thin, so thickness only counts on big ones.
    if (part.length < minArea || (pixelSize >= 4 && !isThick)) {
      for (const index of part) mask[index] = 0
    }
  }
}

export function removeBackground(raster: Raster, settings: RemovalSettings): KeepMask {
  const { width, height, data } = raster
  const area = clampRect(settings.crop, width, height)
  const mask: KeepMask = new Uint8Array(width * height)
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const i = y * width + x
      if (data[i * 4 + 3] >= OPAQUE) mask[i] = 1
    }
  }

  const { tolerance } = settings
  const groups = detectBackground(raster, settings.crop)
  const edge = edgeIndexes(width, area)
  // One group at a time: a black bar beside a checkerboard must not let the
  // flood carry on into the monster's own black outline.
  for (const group of groups) {
    clearBackground(raster, mask, edge, (color) => groupDistance(color, group), tolerance)
  }

  for (const patch of settings.patches) {
    const x = Math.floor(patch.x)
    const y = Math.floor(patch.y)
    if (x < 0 || y < 0 || x >= width || y >= height) continue
    const seed = y * width + x
    const clicked = colorAt(raster, seed)
    const group = groups.find((g) => groupDistance(clicked, g) <= tolerance)
    if (group) {
      clearBackground(raster, mask, [seed], (color) => groupDistance(color, group), tolerance)
    } else {
      // Wide enough to cross from one checkerboard square to the next.
      flood(raster, mask, [seed], (color) => distance(color, clicked) <= tolerance * 1.5)
    }
  }

  if (settings.removeSpecks) clearSpecks(raster, mask)

  for (const dab of settings.eraser) {
    const top = Math.max(0, Math.floor(dab.y - dab.radius))
    const bottom = Math.min(height - 1, Math.ceil(dab.y + dab.radius))
    const left = Math.max(0, Math.floor(dab.x - dab.radius))
    const right = Math.min(width - 1, Math.ceil(dab.x + dab.radius))
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        if (Math.hypot(x - dab.x, y - dab.y) <= dab.radius) mask[y * width + x] = 0
      }
    }
  }
  return mask
}
