import type { Area } from './menuParts'

export type Direction = 'left' | 'right' | 'up' | 'down'

const STEPS: Record<Direction, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
}

/**
 * The box an arrow key goes to from `from`, as its place in `boxes`, or -1. What shares the row or
 * column wins over what is nearer but off to the side.
 */
export function nearestInDirection(from: Area, boxes: readonly Area[], direction: Direction): number {
  const [dx, dy] = STEPS[direction]
  let best = -1
  let bestScore = Infinity
  boxes.forEach((box, index) => {
    const acrossOverlap = Math.min(from.x + from.width, box.x + box.width) - Math.max(from.x, box.x)
    const downOverlap = Math.min(from.y + from.height, box.y + box.height) - Math.max(from.y, box.y)
    const midX = box.x + box.width / 2 - (from.x + from.width / 2)
    const midY = box.y + box.height / 2 - (from.y + from.height / 2)
    const ahead = dx ? midX * dx : midY * dy
    let score: number
    if (acrossOverlap > 6 && downOverlap > 6) {
      // One lies on the other, as Delete lies on its save's row: only their middles tell them apart
      if (ahead <= 8) return
      score = ahead + Math.abs(dx ? midY : midX)
    } else {
      const gap =
        dx > 0 ? box.x - (from.x + from.width)
        : dx < 0 ? from.x - (box.x + box.width)
        : dy > 0 ? box.y - (from.y + from.height)
        : from.y - (box.y + box.height)
      if (gap < -6 || ahead <= 0) return
      const shared = dx ? downOverlap : acrossOverlap
      const off = Math.max(0, -shared) + (shared > 2 ? 0 : 40)
      score = Math.max(0, gap) + off * 3 + Math.abs(dx ? midY : midX) * 0.25 + (dx && off ? 400 : 0)
    }
    if (score < bestScore) {
      bestScore = score
      best = index
    }
  })
  return best
}
