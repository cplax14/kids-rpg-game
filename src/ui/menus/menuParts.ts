import Phaser from 'phaser'
import { FONTS } from '../../config'
import { itemPicture, MENU_ICON_SHEET, MENU_ICONS, type MenuIcon } from './menuIcons'
import { AROUND_DATA } from './MenuKeys'

export const MENU_COLORS = {
  DIM: 0x0a0a14,
  PANEL: 0x16213e,
  BORDER: 0x2c3c66,
  TILE: 0x1d2c52,
  TILE_BORDER: 0x3b4f80,
  ACTIVE: 0x274a78,
  GOLD: 0xffd54f,
  QUIET: 0x5b6c99,
  TRACK: 0x0b1020,
} as const

/** Marks what the menu draws where it is shown. The rest is an old page, which the menu scales. */
export const FRAME_DATA = 'menuFrame'

/** Buttons are at least this many units in their shorter direction, so a child's finger finds them. */
export const MIN_BUTTON = 82
/** No word in the frame is smaller than this many units. */
export const MIN_WORD = 22

export interface Area {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Moves what a container holds, at any depth, to whole units. The camera rounds a position between two
 * down and the text is then written across screen pixels, which drops or doubles letter columns.
 */
export function toWholeUnits(object: Phaser.GameObjects.GameObject): void {
  const part = object as Phaser.GameObjects.Container
  part.setPosition(Math.round(part.x), Math.round(part.y))
  if (part instanceof Phaser.GameObjects.Container) part.list.forEach(toWholeUnits)
}

export function addWords(
  scene: Phaser.Scene,
  x: number,
  y: number,
  words: string,
  size: number,
  style: Phaser.Types.GameObjects.Text.TextStyle = {},
): Phaser.GameObjects.Text {
  return scene.add.text(x, y, words, {
    fontFamily: FONTS.BODY,
    fontSize: `${size}px`,
    fontStyle: 'bold',
    color: '#ffffff',
    ...style,
  })
}

export function drawBox(
  graphics: Phaser.GameObjects.Graphics,
  { x, y, width, height }: Area,
  fill: number,
  edge: number,
  edgeWidth = 3,
  radius = 14,
): void {
  graphics.fillStyle(fill, 1)
  graphics.fillRoundedRect(x, y, width, height, radius)
  graphics.lineStyle(edgeWidth, edge, 1)
  const half = edgeWidth / 2
  graphics.strokeRoundedRect(x + half, y + half, width - edgeWidth, height - edgeWidth, radius - half)
}

export interface ButtonLook {
  readonly fill: number
  readonly edge: number
  readonly edgeWidth?: number
  readonly radius?: number
}

/** A box that takes a press, with its middle free for the caller's words and pictures. */
export function addButton(
  scene: Phaser.Scene,
  area: Area,
  look: ButtonLook,
  onPress: () => void,
  content: Phaser.GameObjects.GameObject[] = [],
): { button: Phaser.GameObjects.Container; press: Phaser.GameObjects.Rectangle } {
  const { x, y, width, height } = area
  const button = scene.add.container(x, y)
  const back = scene.add.graphics()
  const local = { x: 0, y: 0, width, height }
  drawBox(back, local, look.fill, look.edge, look.edgeWidth, look.radius)
  const light = scene.add.rectangle(width / 2, height / 2, width - 10, height - 10, 0xffffff, 0.08)
  light.setVisible(false)
  const press = scene.add.rectangle(width / 2, height / 2, width, height)
  press.setInteractive({ useHandCursor: true })
  press.on('pointerdown', onPress)
  press.on('pointerover', () => light.setVisible(true))
  press.on('pointerout', () => light.setVisible(false))
  button.add([back, light, ...content, press])
  return { button, press }
}

/** A pixel picture `size` units wide. Multiples of 16 keep its pixels even. */
export function addIcon(scene: Phaser.Scene, x: number, y: number, icon: MenuIcon, size: number): Phaser.GameObjects.Image {
  return scene.add.image(x, y, MENU_ICON_SHEET, MENU_ICONS.indexOf(icon)).setDisplaySize(size, size)
}

export function addItemPicture(scene: Phaser.Scene, x: number, y: number, itemId: string, size: number): Phaser.GameObjects.Image {
  const { key, frame } = itemPicture(itemId)
  return scene.add.image(x, y, key, frame).setDisplaySize(size, size)
}

/** The least of a bar that shows while anything is left of what it counts. */
const LEAST_FILL = 6

/**
 * A round-ended bar. The fill is the track's own shape cut off at its share, so however little is
 * left, its color stays inside the track.
 */
export function drawBar(graphics: Phaser.GameObjects.Graphics, { x, y, width, height }: Area, share: number, color: number): void {
  const radius = height / 2
  graphics.fillStyle(MENU_COLORS.TRACK, 1)
  graphics.fillRoundedRect(x, y, width, height, radius)
  if (share <= 0) return

  const end = x + Math.max(LEAST_FILL, width * Math.min(share, 1))
  // Down the round right end and back up the left one, with nothing right of the cut
  const points = Array.from({ length: 34 }, (_, i) => {
    const turn = (Math.PI * (i % 17)) / 16 + (i < 17 ? -Math.PI / 2 : Math.PI / 2)
    const middle = i < 17 ? x + width - radius : x + radius
    return new Phaser.Math.Vector2(
      Math.min(middle + radius * Math.cos(turn), end),
      y + radius + radius * Math.sin(turn),
    )
  })
  graphics.fillStyle(color, 1)
  graphics.fillPoints(points, true)
}

/** The tall ▲ and ▼ beside a list of boxes, faded where the list ends. */
export function addArrows(
  scene: Phaser.Scene,
  { x, y, height }: Pick<Area, 'x' | 'y' | 'height'>,
  canMove: { readonly up: boolean; readonly down: boolean },
  onPress: (way: -1 | 1) => void,
): Phaser.GameObjects.Container[] {
  const each = (height - 12) / 2
  const arrows = [
    ['▲', -1, y, canMove.up],
    ['▼', 1, y + each + 12, canMove.down],
  ] as const
  return arrows.map(([label, way, top, can]) => {
    const { button, press } = addButton(
      scene,
      { x, y: top, width: MIN_BUTTON, height: each },
      { fill: MENU_COLORS.PANEL, edge: MENU_COLORS.QUIET },
      () => onPress(way),
      [addWords(scene, MIN_BUTTON / 2, each / 2, label, 40).setOrigin(0.5)],
    )
    press.setData(AROUND_DATA, true)
    return button.setAlpha(can ? 1 : 0.35)
  })
}

/** How many rows a finger drawn over the boxes moves them. */
export function draggedRows(pointer: Phaser.Input.Pointer, grid: Area, rowHeight: number): number {
  const { downX, downY, upY } = pointer
  const inside = downX >= grid.x && downX <= grid.x + grid.width && downY >= grid.y && downY <= grid.y + grid.height
  return inside ? Math.round((downY - upY) / rowHeight) : 0
}
