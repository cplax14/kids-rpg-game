import { afterEach, describe, it, expect, vi } from 'vitest'
import { generateMap } from '../../../src/utils/mapGenerator'

/**
 * Intent: trees show their whole picture on the map without covering a boss, chest or sign. Source:
 * a whole tree stands 113px tall where a cut one stood 96, which reached over Elderwood's circle.
 */
describe('tree clearance', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves the squares a large tree would reach up from free of trees', () => {
    // The lowest roll plants a tree on every square that may have one
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const TREES = [8, 9]
    // Elderwood's place in Whispering Forest, in square 30 across and 20 down
    const { objectLayer } = generateMap({
      width: 40,
      height: 40,
      terrainType: 'forest',
      entryPoints: [],
      exitPoints: [],
      reservedPositions: [{ x: 960, y: 640 }],
    })
    const rowsWithTrees = Array.from({ length: 40 }, (_, row) => row).filter((row) =>
      objectLayer.slice(row * 40 + 28, row * 40 + 33).some((tile) => TREES.includes(tile)),
    )

    expect(rowsWithTrees.filter((row) => row >= 15 && row <= 26)).toEqual([15, 16, 17, 24, 25, 26])
  })
})
