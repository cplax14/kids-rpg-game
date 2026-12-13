import { readFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { loadLabRules } from '../../../lab/server/labApi'
import type { Raster, Rgb } from '../../../lab/image/background'
import type { Ability, BossDefinition, MonsterSpecies } from '../../../src/models/types'

export const PROJECT_ROOT = path.resolve(__dirname, '../../..')
export const rules = loadLabRules(PROJECT_ROOT)

const readGameFile = (name: string) =>
  JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'public/assets/data', name), 'utf8'))
export const gameData = {
  species: readGameFile('monsters.json') as MonsterSpecies[],
  abilities: readGameFile('abilities.json') as Ability[],
  bosses: readGameFile('bosses.json') as BossDefinition[],
}

export function raster(
  width: number,
  height: number,
  colorAt: (x: number, y: number) => Rgb | null,
): Raster {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = colorAt(x, y)
      if (color) data.set([...color, 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

export async function loadDrawing(file: string): Promise<Raster> {
  const { data, info } = await sharp(path.join(PROJECT_ROOT, 'art-evaluation/our_drawings', file))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) }
}

export function png(size: number, color = '#ff0000'): Promise<Buffer> {
  return sharp({ create: { width: size, height: size, channels: 4, background: color } })
    .png()
    .toBuffer()
}
