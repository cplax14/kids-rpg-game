import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { clearMonsters, enterArea, startNewGame } from './game-helpers'

/**
 * Intent: on the map, trees, bushes, rocks and logs show their whole picture, without straight cuts.
 * Source: a bug where the sheets were cut into frames smaller than their pictures, so a tree ended in
 * a straight line at its canopy or trunk. The whole pictures then showed a dash of the sheet's next
 * picture beside some of them.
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

/**
 * The kinds of picture on the map, each one of them that is cut or passes the edge of the map, and
 * every map picture, paving and grass too, that can show a piece of its neighbor in the sheet.
 */
async function readPictures(
  page: Page,
): Promise<{ kinds: string[]; cut: string[]; besideNeighbor: string[] }> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const world = (window as any).game.scene.getScene('WorldScene')
    const map: Phaser.Geom.Rectangle = world.physics.world.bounds
    const kindOf = (key: string): string | undefined =>
      key.match(/^tileset-(tree|bush|rock|stump)/)?.[1]
    const sheetPictures = (world.children.list as Phaser.GameObjects.Sprite[]).filter(
      ({ type, texture }) => type === 'Sprite' && texture.key.startsWith('tileset-'),
    )
    const pictures = sheetPictures.filter(({ texture }) => kindOf(texture.key))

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

    type ColorAt = (x: number, y: number) => string | null
    const colorsOf = (texture: Phaser.Textures.Texture): ColorAt => {
      const { data, width, height } = readSheet(texture)
      return (x, y) => {
        const at = (y * width + x) * 4
        const isDrawn = x >= 0 && x < width && y >= 0 && y < height && data[at + 3] > 0
        return isDrawn ? data.slice(at, at + 3).join() : null
      }
    }
    const span = (start: number, length: number): number[] =>
      Array.from({ length }, (_, i) => start + i)

    const isCut = ({ texture, frame }: Phaser.GameObjects.Sprite): boolean => {
      const colorAt = colorsOf(texture)
      // Two neighbors in a sheet can touch, but only with the outline each picture has around it
      const OUTLINE = '84,62,27'
      const goesOn = (inside: string | null, outside: string | null): boolean =>
        inside !== null && outside !== null && !(inside === OUTLINE && outside === OUTLINE)
      const { cutX: left, cutY: top, cutWidth, cutHeight } = frame
      const [right, bottom] = [left + cutWidth - 1, top + cutHeight - 1]
      return (
        span(left, cutWidth).some(
          (x) =>
            goesOn(colorAt(x, top), colorAt(x, top - 1)) ||
            goesOn(colorAt(x, bottom), colorAt(x, bottom + 1)),
        ) ||
        span(top, cutHeight).some(
          (y) =>
            goesOn(colorAt(left, y), colorAt(left - 1, y)) ||
            goesOn(colorAt(right, y), colorAt(right + 1, y)),
        )
      )
    }

    // Where a picture's edge falls on the middle of a screen pixel, WebGL reads the sheet exactly at the
    // edge of the part it was given, which can be the row or column past the frame
    const canShowNeighbor = ({ texture, frame }: Phaser.GameObjects.Sprite): boolean => {
      const colorAt = colorsOf(texture)
      const { cutX, cutY, cutWidth, cutHeight, u0, v0, u1, v1, source } = frame
      const ROUNDING = 1e-6
      const pastFrame = (from: number, to: number, start: number, length: number): number[] =>
        [Math.ceil(from - ROUNDING) - 1, Math.floor(to + ROUNDING)].filter(
          (at) => at < start || at >= start + length,
        )
      return (
        pastFrame(u0 * source.width, u1 * source.width, cutX, cutWidth).some((x) =>
          span(cutY, cutHeight).some((y) => colorAt(x, y)),
        ) ||
        pastFrame(v0 * source.height, v1 * source.height, cutY, cutHeight).some((y) =>
          span(cutX, cutWidth).some((x) => colorAt(x, y)),
        )
      )
    }

    const passesMapEdge = (picture: Phaser.GameObjects.Sprite): boolean => {
      const { left, right, top, bottom } = picture.getBounds()
      return left < map.left || right > map.right || top < map.top || bottom > map.bottom
    }

    const distinct = (list: string[]): string[] => [...new Set(list)].sort()
    const named = (list: Phaser.GameObjects.Sprite[]): string[] =>
      distinct(list.map(({ texture, frame }) => `${texture.key} ${frame.name}`))
    return {
      kinds: distinct(pictures.map(({ texture }) => kindOf(texture.key)!)),
      cut: named(pictures.filter((picture) => isCut(picture) || passesMapEdge(picture))),
      besideNeighbor: named(sheetPictures.filter(canShowNeighbor)),
    }
  })
}

test('every area draws its trees, bushes, rocks and logs whole', async ({ page }) => {
  await startNewGame(page)
  await clearMonsters(page)
  for (const { areaId } of AREAS) {
    await enterArea(page, areaId)
    const { kinds, cut, besideNeighbor } = await readPictures(page)
    expect.soft(kinds, `kinds of picture in ${areaId}`).toEqual(KINDS[areaId] ?? [])
    expect.soft(cut, `cut pictures in ${areaId}`).toEqual([])
    expect.soft(besideNeighbor, `pictures showing a neighbor in ${areaId}`).toEqual([])
  }
})
