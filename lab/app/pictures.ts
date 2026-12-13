import type { Raster } from '../image/background'
import { BATTLE_SIZE, ICON_SIZE } from '../image/pixelArt'

/** Browser-side picture helpers: files in, rasters and PNG data URLs out. */

export interface SpriteUrls {
  readonly battle: string
  readonly icon: string
}

/** Big photos are scaled down first; 1200px is far more than a 128px sprite needs. */
const MAX_WORK_SIZE = 1200
const MAX_FILE_BYTES = 25 * 1024 * 1024
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
export const ACCEPT_ATTRIBUTE = ACCEPTED.join(',')

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('This browser cannot draw pictures')
  return ctx
}

export async function readPicture(file: Blob): Promise<Raster> {
  if (!ACCEPTED.includes(file.type)) throw new Error('Please use a PNG, JPG or WebP picture')
  if (file.size > MAX_FILE_BYTES) throw new Error('That picture is too big. The limit is 25 MB')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('That picture could not be opened')
  })
  const scale = Math.min(1, MAX_WORK_SIZE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = context(canvas)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { width: canvas.width, height: canvas.height, data }
}

export function paintRaster(canvas: HTMLCanvasElement, raster: Raster): void {
  canvas.width = raster.width
  canvas.height = raster.height
  context(canvas).putImageData(
    new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height),
    0,
    0,
  )
}

export function rasterToUrl(raster: Raster): string {
  const canvas = document.createElement('canvas')
  paintRaster(canvas, raster)
  return canvas.toDataURL('image/png')
}

export function dataUrlToBase64(url: string): string {
  return url.slice(url.indexOf(',') + 1)
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(dataUrlToBase64(String(reader.result)))
    reader.onerror = () => reject(new Error('That picture could not be read'))
    reader.readAsDataURL(blob)
  })
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode().catch(() => {
    throw new Error('A monster picture could not be loaded')
  })
  return image
}

/** A question-mark egg, so a monster can be built before it has a drawing. */
export function placeholderSprites(): SpriteUrls {
  const draw = (size: number) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = context(canvas)
    const unit = size / 32
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const reach = Math.hypot((x - 15.5) / 10, (y - 17) / (y < 17 ? 14 : 11))
        if (reach > 1) continue
        ctx.fillStyle = reach > 0.88 ? '#1d3b36' : x + y < 26 ? '#f4fbf6' : '#cfe3da'
        ctx.fillRect(x * unit, y * unit, unit, unit)
      }
    }
    ctx.fillStyle = '#1d3b36'
    const mark = ['01110', '11011', '00011', '00110', '00100', '00000', '00100']
    mark.forEach((line, y) =>
      [...line].forEach((on, x) => {
        if (on === '1') ctx.fillRect((x * 2 + 11) * unit, (y * 2 + 10) * unit, unit * 2, unit * 2)
      }),
    )
    return canvas.toDataURL('image/png')
  }
  return { battle: draw(BATTLE_SIZE), icon: draw(ICON_SIZE) }
}
