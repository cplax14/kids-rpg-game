import { GAME_HEIGHT, GAME_WIDTH } from '../../config'
import type { Area } from './menuParts'

export const UPRIGHT_WIDTH = GAME_HEIGHT
export const UPRIGHT_HEIGHT = GAME_WIDTH

export interface MenuLayout {
  readonly upright: boolean
  readonly width: number
  readonly height: number
  readonly header: Area
  readonly page: Area
  readonly tabs: readonly Area[]
  /** Where a page not yet redesigned is shown, scaled from its place on the old 1280 by 720 menu. */
  readonly oldPage: { readonly x: number; readonly y: number; readonly scale: number }
}

// The part of the old menu its pages drew in, below its header and tabs
const OLD_PAGE: Area = { x: 45, y: 166, width: 1190, height: 524 }

function placeOldPage(page: Area, upright: boolean): MenuLayout['oldPage'] {
  const scale = Math.min((page.width - 6) / OLD_PAGE.width, (page.height - 6) / OLD_PAGE.height)
  const left = page.x + (page.width - OLD_PAGE.width * scale) / 2
  const top = upright ? page.y + 3 : page.y + (page.height - OLD_PAGE.height * scale) / 2
  return { x: left - OLD_PAGE.x * scale, y: top - OLD_PAGE.y * scale, scale }
}

export function menuLayout(upright: boolean, tabCount = 8): MenuLayout {
  const gap = 5
  if (upright) {
    const page = { x: 12, y: 206, width: 696, height: 881 }
    const across = tabCount / 2
    // Whole units: a word centred between two of them loses letter columns
    const width = Math.floor((696 - (across - 1) * gap) / across)
    const tabs = Array.from({ length: tabCount }, (_, i) => ({
      x: 12 + (i % across) * (width + gap),
      y: 1099 + Math.floor(i / across) * (82 + gap),
      width,
      height: 82,
    }))
    return {
      upright,
      width: UPRIGHT_WIDTH,
      height: UPRIGHT_HEIGHT,
      header: { x: 12, y: 12, width: 696, height: 182 },
      page,
      tabs,
      oldPage: placeOldPage(page, upright),
    }
  }
  const page = { x: 174, y: 120, width: 1094, height: 588 }
  const height = Math.floor((696 - (tabCount - 1) * gap) / tabCount)
  const tabs = Array.from({ length: tabCount }, (_, i) => ({
    x: 12,
    y: 12 + i * (height + gap),
    width: 150,
    height,
  }))
  return {
    upright,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    header: { x: 174, y: 12, width: 1094, height: 96 },
    page,
    tabs,
    oldPage: placeOldPage(page, upright),
  }
}
