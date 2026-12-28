import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { clearMonsters, enterArea, startNewGame } from './game-helpers'

/**
 * Intent: on the map, trees, bushes, rocks and logs show their whole picture, without straight cuts.
 * Source: a bug where the sheets were cut into frames smaller than their pictures, so a tree ended in
 * a straight line at its canopy or trunk.
 */

const AREAS: { areaId: string }[] = JSON.parse(
  readFileSync('public/assets/data/areas.json', 'utf8'),
)
/** The other areas draw simple shapes instead of pictures. */
const KINDS: Record<string, string[]> = {
  'sunlit-village': ['bush', 'rock', 'stump'],
  'whispering-forest': ['bush', 'rock', 'tree'],
  'crystal-caves': ['rock'],
}

/** The kinds of picture on the map, and each one that is cut or passes the edge of the map. */
async function readPictures(page: Page): Promise<{ kinds: string[]; cut: string[] }> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const map: Phaser.Geom.Rectangle = world.physics.world.bounds
    const kindOf = (key: string): string | undefined =>
      key.match(/^tileset-(tree|bush|rock|stump)/)?.[1]
    const pictures = (world.children.list as Phaser.GameObjects.Sprite[]).filter(
      ({ type, texture }) => type === 'Sprite' && kindOf(texture.key),
    )

    const sheets = new Map<string, ImageData>()
    const readSheet = ({ key, source }: Phaser.Textures.Texture): ImageData => {
      if (!sheets.has(key)) {
        const { image, width, height } = source[0]
        const context = Object.assign(document.createElement('canvas'), {
          width,
          height,
        }).getContext('2d')!
        context.drawImage(image as HTMLImageElement, 0, 0)
        sheets.set(key, context.getImageData(0, 0, width, height))
      }
      return sheets.get(key)!
    }

    const isCut = ({ texture, frame }: Phaser.GameObjects.Sprite): boolean => {
      const { data, width, height } = readSheet(texture)
      const colorAt = (x: number, y: number): string | null => {
        const at = (y * width + x) * 4
        const isDrawn = x >= 0 && x < width && y >= 0 && y < height && data[at + 3] > 0
        return isDrawn ? data.slice(at, at + 3).join() : null
      }
      // Two neighbors in a sheet can touch, but only with the outline each picture has around it
      const OUTLINE = '84,62,27'
      const goesOn = (inside: string | null, outside: string | null): boolean =>
        inside !== null && outside !== null && !(inside === OUTLINE && outside === OUTLINE)
      const { cutX: left, cutY: top, cutWidth, cutHeight } = frame
      const [right, bottom] = [left + cutWidth - 1, top + cutHeight - 1]
      const columns = Array.from({ length: cutWidth }, (_, i) => left + i)
      const rows = Array.from({ length: cutHeight }, (_, i) => top + i)
      return (
        columns.some(
          (x) =>
            goesOn(colorAt(x, top), colorAt(x, top - 1)) ||
            goesOn(colorAt(x, bottom), colorAt(x, bottom + 1)),
        ) ||
        rows.some(
          (y) =>
            goesOn(colorAt(left, y), colorAt(left - 1, y)) ||
            goesOn(colorAt(right, y), colorAt(right + 1, y)),
        )
      )
    }

    const passesMapEdge = (picture: Phaser.GameObjects.Sprite): boolean => {
      const { left, right, top, bottom } = picture.getBounds()
      return left < map.left || right > map.right || top < map.top || bottom > map.bottom
    }

    const distinct = (list: string[]): string[] => [...new Set(list)].sort()
    return {
      kinds: distinct(pictures.map(({ texture }) => kindOf(texture.key)!)),
      cut: distinct(
        pictures
          .filter((picture) => isCut(picture) || passesMapEdge(picture))
          .map(({ texture, frame }) => `${texture.key} ${frame.name}`),
      ),
    }
  })
}

test('every area draws its trees, bushes, rocks and logs whole', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  for (const { areaId } of AREAS) {
    await enterArea(page, areaId)
    const { kinds, cut } = await readPictures(page)
    expect.soft(kinds, `kinds of picture in ${areaId}`).toEqual(KINDS[areaId] ?? [])
    expect.soft(cut, `cut pictures in ${areaId}`).toEqual([])
  }
})
