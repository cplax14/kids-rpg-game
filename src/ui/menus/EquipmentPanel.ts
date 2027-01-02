import Phaser from 'phaser'
import type { CharacterStats, Equipment, EquipmentSlot } from '../../models/types'
import { DEPTH, FONTS } from '../../config'
import { getGameState, setGameState } from '../../systems/GameStateManager'
import { applyEquipmentStats, compareEquipment, equipItem, unequipItem } from '../../systems/EquipmentSystem'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import { addArrows, addButton, addItemPicture, addWords, draggedRows, toWholeUnits, FRAME_DATA, MENU_COLORS, MIN_BUTTON, type Area } from './menuParts'
import { ARROW_DATA, PICKED_DATA } from './MenuKeys'
import { DOUBLE_CLICK_MS } from './SaveLoadPanel'
import type { Direction } from './nearestInDirection'

/** What the player has picked on the page, kept while it is drawn again. */
export interface GearPicks {
  slot: EquipmentSlot
  /** Which piece of the slot's list is being tried, counted from its start. */
  tried: number | null
  firstRow: number
  /** What the last press of Wear it or Take off did. */
  message: string | null
}

export const newGearPicks = (): GearPicks => ({ slot: 'weapon', tried: null, firstRow: 0, message: null })

const SLOT_WORDS: Readonly<Record<EquipmentSlot, { one: string; many: string }>> = {
  helmet: { one: 'Helmet', many: 'Helmets' },
  armor: { one: 'Armor', many: 'Armor' },
  weapon: { one: 'Weapon', many: 'Weapons' },
  accessory: { one: 'Accessory', many: 'Accessories' },
}

/** The slots as they stand around the hero, row by row. */
const SLOTS: readonly EquipmentSlot[] = ['helmet', 'armor', 'weapon', 'accessory']

const STAT_WORDS: ReadonlyArray<readonly [keyof CharacterStats, string]> = [
  ['attack', 'Attack'],
  ['defense', 'Defense'],
  ['magicAttack', 'Magic attack'],
  ['magicDefense', 'Magic defense'],
  ['speed', 'Speed'],
  ['luck', 'Luck'],
  ['maxHp', 'Health'],
  ['maxMp', 'Magic points'],
]

const PAD = 15
const GAP = 12
const DOLL_WIDTH = 462
const HEADING_HEIGHT = 36
const COMPARE_HEIGHT = 196
const WEAR_WIDTH = 200
const WEAR_HEIGHT = 88
const SOFT = '#c5cfe6'
const BETTER = { words: '#9df0ac', bar: 0x66bb6a, stripe: 0xb9f6c6 }
const WORSE = { words: '#ffaaa8', bar: 0xef5350, stripe: 0xffb9b7 }

export class EquipmentPanel {
  private scene: Phaser.Scene
  private area: Area
  private upright: boolean
  private picks: GearPicks
  private onPlayerChanged: () => void
  /** Takes the keyboard's ring to the picked button. */
  private moveRing: () => void
  /** When Wear it was last pressed, to tell a double press. */
  private wornAt = -Infinity
  private container: Phaser.GameObjects.Container
  /** The list's boxes on the screen, for a finger dragged over them. */
  private grid: Area | null = null
  private rowHeight = 0
  private visibleRows = 0
  private rowCount = 0

  constructor(
    scene: Phaser.Scene,
    area: Area,
    upright: boolean,
    picks: GearPicks,
    onPlayerChanged: () => void,
    moveRing: () => void,
  ) {
    this.scene = scene
    this.area = area
    this.upright = upright
    this.picks = picks
    this.onPlayerChanged = onPlayerChanged
    this.moveRing = moveRing
    this.container = scene.add.container(area.x + PAD, area.y + PAD).setDepth(DEPTH.OVERLAY + 2)
    this.container.setData(FRAME_DATA, true)
    scene.input.on('pointerup', this.onDragEnd, this)
    this.draw()
  }

  private inBag(slot: EquipmentSlot): Equipment[] {
    return getGameState(this.scene).inventory.equipment.filter((piece) => piece.slot === slot)
  }

  private draw(): void {
    this.container.removeAll(true)
    this.grid = null

    const width = this.area.width - 2 * PAD
    const height = this.area.height - 2 * PAD
    const dollWidth = this.upright ? width : DOLL_WIDTH
    const dollHeight = this.upright ? 330 : height
    this.drawDoll(dollWidth, dollHeight)

    const x = this.upright ? 0 : DOLL_WIDTH + 18
    const y = this.upright ? dollHeight + GAP : 0
    const right = width - x
    const heading = addWords(this.scene, x, y + HEADING_HEIGHT / 2, `${SLOT_WORDS[this.picks.slot].many} to try`, 31, {
      fontFamily: FONTS.HEADING,
    }).setOrigin(0, 0.5)
    this.container.add(heading)

    const list = this.inBag(this.picks.slot)
    if (this.picks.tried !== null && this.picks.tried >= list.length) this.picks.tried = null
    const worn = getGameState(this.scene).player.equipment[this.picks.slot]
    // As tall as the piece in this list that changes the most needs, so the boxes keep still
    const most = Math.max(0, ...list.map((piece) => Object.keys(compareEquipment(worn, piece)).length))
    const compareHeight = most > 4 ? 96 + Math.ceil(most / 2) * 44 : COMPARE_HEIGHT

    const top = y + HEADING_HEIGHT + GAP
    const gridHeight = height - top - GAP - compareHeight
    this.drawGrid(list, { x, y: top, width: right, height: gridHeight })
    this.drawCompare(list, { x, y: height - compareHeight, width: right, height: compareHeight })
    toWholeUnits(this.container)
  }

  /** The hero with what they wear around them. */
  private drawDoll(width: number, height: number): void {
    const back = this.scene.add.graphics()
    back.fillStyle(MENU_COLORS.TILE, 1)
    back.fillRoundedRect(0, 0, width, height, 16)
    for (let share = 1; share > 0.3; share -= 0.14) {
      back.fillStyle(0x35538f, 0.16)
      back.fillCircle(width / 2, height / 2, (Math.min(width, height) / 2) * share)
    }
    const size = this.upright ? 300 : 236
    this.container.add([back, this.scene.add.image(width / 2, height / 2, 'hero-battle').setDisplaySize(size, size)])

    // Wide enough for the longest word in any piece's name, "Dragonscale"
    const slotWidth = this.upright ? 170 : 146
    const rowHeight = (height - 20 - GAP) / 2
    const slotHeight = Math.min(rowHeight, 210)
    SLOTS.forEach((slot, index) => {
      this.drawSlot(slot, {
        x: index % 2 === 0 ? 10 : width - 10 - slotWidth,
        y: 10 + Math.floor(index / 2) * (rowHeight + GAP) + (rowHeight - slotHeight) / 2,
        width: slotWidth,
        height: slotHeight,
      })
    })
  }

  private drawSlot(slot: EquipmentSlot, area: Area): void {
    const worn = getGameState(this.scene).player.equipment[slot]
    const selected = slot === this.picks.slot
    const middle = area.width / 2
    const label = addWords(this.scene, middle, 0, SLOT_WORDS[slot].one, 22, { color: '#9fd8ff' }).setOrigin(0.5, 0)
    const name = addWords(this.scene, middle, 0, worn ? worn.name : 'Empty', 22, {
      align: 'center',
      color: worn ? '#ffffff' : SOFT,
      wordWrap: { width: area.width - 8 },
    }).setOrigin(0.5, 0)
    const size = this.pictureSize(area.height - label.height - name.height - 14)
    const top = (area.height - label.height - size - name.height - 6) / 2
    label.setY(top)
    name.setY(top + label.height + size + 6)
    const content: Phaser.GameObjects.GameObject[] = [label, name]
    if (worn) content.push(addItemPicture(this.scene, middle, top + label.height + 3 + size / 2, worn.equipmentId, size))

    const { button, press } = addButton(
      this.scene,
      area,
      {
        fill: MENU_COLORS.PANEL,
        edge: selected ? MENU_COLORS.GOLD : MENU_COLORS.TILE_BORDER,
        edgeWidth: selected ? 5 : 3,
      },
      () => {
        playSfx(SFX_KEYS.MENU_SELECT)
        Object.assign(this.picks, { slot, tried: null, firstRow: 0, message: null })
        this.draw()
      },
      content,
    )
    press.setData(PICKED_DATA, selected && this.picks.tried === null)
    this.container.add(button)
  }

  /** The largest picture that fits the room, in steps that keep its pixels even. */
  private pictureSize(room: number): number {
    return Phaser.Math.Clamp(Math.floor(room / 16) * 16, 48, 80)
  }

  private drawGrid(list: Equipment[], area: Area): void {
    if (list.length === 0) {
      const words = 'Nothing else in your bag for this place.'
      const empty = addWords(this.scene, area.x + area.width / 2, area.y + area.height / 2, words, 24, {
        align: 'center',
        color: SOFT,
        wordWrap: { width: area.width - 40 },
      })
      this.container.add(empty.setOrigin(0.5))
      return
    }

    // Four stand across an upright screen, unless a word in one of the names needs a wider box
    const across = (area.width - MIN_BUTTON - GAP - 3 * GAP) / 4
    const columns = this.upright && this.widestName(list, across) <= across ? 4 : 3
    const rows = this.upright ? 1 : 2
    const tileHeight = Math.min(180, Math.floor((area.height - (rows - 1) * GAP) / rows))
    this.visibleRows = rows
    this.rowCount = Math.ceil(list.length / columns)
    this.rowHeight = tileHeight + GAP
    this.picks.firstRow = Phaser.Math.Clamp(this.picks.firstRow, 0, Math.max(0, this.rowCount - rows))
    const more = this.rowCount > rows
    const gridWidth = area.width - (more ? MIN_BUTTON + GAP : 0)
    const tileWidth = (gridWidth - (columns - 1) * GAP) / columns
    const shownHeight = rows * this.rowHeight - GAP
    const { x, y } = this.container
    this.grid = { x: x + area.x, y: y + area.y, width: gridWidth, height: shownHeight }

    const first = this.picks.firstRow * columns
    list.slice(first, first + rows * columns).forEach((piece, index) => {
      const row = Math.floor(index / columns)
      this.drawTile(piece, first + index, row, {
        x: area.x + (index % columns) * (tileWidth + GAP),
        y: area.y + row * this.rowHeight,
        width: tileWidth,
        height: tileHeight,
      })
    })

    if (!more) return
    this.container.add(
      addArrows(
        this.scene,
        { x: area.x + gridWidth + GAP, y: area.y, height: shownHeight },
        { up: this.picks.firstRow > 0, down: this.picks.firstRow + rows < this.rowCount },
        (way) => this.scroll(way),
      ),
    )
  }

  /** How wide the names are once wrapped to boxes of this width. Only a long word stays wider. */
  private widestName(list: Equipment[], width: number): number {
    const probe = addWords(this.scene, 0, 0, '', 22, { wordWrap: { width: width - 8 } })
    const widest = Math.max(...list.map((piece) => probe.setText(piece.name).width))
    probe.destroy()
    return widest
  }

  private drawTile(piece: Equipment, index: number, row: number, area: Area): void {
    const tried = index === this.picks.tried
    const tooHigh = piece.levelRequirement > getGameState(this.scene).player.level
    const name = addWords(this.scene, area.width / 2, 0, piece.name, 22, {
      align: 'center',
      wordWrap: { width: area.width - 8 },
    }).setOrigin(0.5, 0)
    const size = this.pictureSize(area.height - name.height - 12)
    const space = (area.height - size - name.height) / 3
    name.setY(size + 2 * space)
    const picture = addItemPicture(this.scene, area.width / 2, space + size / 2, piece.equipmentId, size)
    const content: Phaser.GameObjects.GameObject[] = [picture, name]
    if (tooHigh) {
      picture.setAlpha(0.4)
      const level = addWords(this.scene, 13, 8, `Lv ${piece.levelRequirement}`, 22, { color: '#ffcf8a' })
      const back = this.scene.add.graphics()
      back.fillStyle(MENU_COLORS.TRACK, 1)
      back.fillRoundedRect(6, 6, level.width + 14, 30, 8)
      content.push(back, level)
    }

    const { button, press } = addButton(
      this.scene,
      area,
      {
        fill: MENU_COLORS.TILE,
        edge: tried ? MENU_COLORS.GOLD : MENU_COLORS.TILE_BORDER,
        edgeWidth: tried ? 5 : 3,
      },
      () => {
        playSfx(SFX_KEYS.MENU_SELECT)
        Object.assign(this.picks, { tried: index, message: null })
        this.draw()
      },
      content,
    )
    press.setData(PICKED_DATA, tried)
    // Past the rows on show, up and down bring the next row to the ring
    press.setData(ARROW_DATA, (direction: Direction): boolean => {
      if (direction === 'down' && row === this.visibleRows - 1) return this.scroll(1)
      if (direction === 'up' && row === 0) return this.scroll(-1)
      return false
    })
    this.container.add(button)
  }

  private scroll(rows: number): boolean {
    const last = Math.max(0, this.rowCount - this.visibleRows)
    const firstRow = Phaser.Math.Clamp(this.picks.firstRow + rows, 0, last)
    if (firstRow === this.picks.firstRow) return false
    this.picks.firstRow = firstRow
    this.draw()
    return true
  }

  private onDragEnd(pointer: Phaser.Input.Pointer): void {
    if (!this.grid) return
    const rows = draggedRows(pointer, this.grid, this.rowHeight)
    if (rows !== 0) this.scroll(rows)
  }

  /** The tried piece against the worn one, or else the worn one. It stays until something else is picked. */
  private drawCompare(list: Equipment[], area: Area): void {
    const line = this.scene.add.graphics()
    line.fillStyle(MENU_COLORS.BORDER, 1)
    line.fillRect(area.x, area.y, area.width, 3)
    this.container.add(line)

    const inside = { x: area.x, y: area.y + 10, width: area.width, height: area.height - 10 }
    const tried = this.picks.tried === null ? null : list[this.picks.tried]
    const worn = getGameState(this.scene).player.equipment[this.picks.slot]
    if (tried) this.drawTried(tried, worn, inside)
    else if (worn) this.drawWorn(worn, inside)
    else {
      const words = this.picks.message ?? 'Press something to try it.'
      const hint = addWords(this.scene, inside.x + inside.width / 2, inside.y + inside.height / 2, words, 24, {
        align: 'center',
        color: this.picks.message ? '#b9f6c6' : SOFT,
        wordWrap: { width: inside.width },
      })
      this.container.add(hint.setOrigin(0.5))
    }
  }

  private nameWords(x: number, piece: Equipment, width: number): Phaser.GameObjects.Text {
    return addWords(this.scene, x, 0, piece.name, 31, { fontFamily: FONTS.HEADING, wordWrap: { width } })
  }

  private drawWorn(worn: Equipment, area: Area): void {
    const width = area.width - WEAR_WIDTH - 18
    const bonuses = STAT_WORDS.filter(([stat]) => worn.statModifiers[stat])
      .map(([stat, word]) => `${word} +${worn.statModifiers[stat]}`)
      .join(', ')
    const texts = [
      this.nameWords(area.x, worn, width),
      addWords(this.scene, area.x, 0, bonuses, 24, { wordWrap: { width } }),
      addWords(this.scene, area.x, 0, this.picks.message ?? 'You are wearing this.', 24, {
        color: this.picks.message ? '#b9f6c6' : SOFT,
        wordWrap: { width },
      }),
    ]
    const tall = texts.reduce((sum, text) => sum + text.height + 8, -8)
    let y = area.y + Math.max(0, (area.height - tall) / 2)
    for (const text of texts) {
      this.container.add(text.setY(y))
      y += text.height + 8
    }
    this.addAction('Take off', area, area.y + (area.height - WEAR_HEIGHT) / 2, false, () => this.takeOff())
  }

  private drawTried(piece: Equipment, worn: Equipment | null, area: Area): void {
    const { player } = getGameState(this.scene)
    const now = applyEquipmentStats(player.stats, player.equipment)
    const diff = compareEquipment(worn, piece)
    const changes = STAT_WORDS.filter(([stat]) => diff[stat])
    // Up to two changes stand under the name, beside the button. More take the whole width below both
    const narrow = changes.length <= 2
    const nameWidth = area.width - WEAR_WIDTH - 18
    const name = this.nameWords(area.x, piece, nameWidth)
    const head = narrow ? name.height : Math.max(name.height, WEAR_HEIGHT)
    const rows = narrow ? changes.length : Math.ceil(changes.length / 2)
    const rowHeight = narrow ? 50 : 44
    const body = changes.length === 0 ? 36 : rows * rowHeight
    const top = area.y + Math.max(0, (area.height - head - body - 4) / 2)
    this.container.add(name.setY(top + (head - name.height) / 2))

    const below = top + head + 4
    if (changes.length === 0) this.container.add(addWords(this.scene, area.x, below + 4, 'Just as strong.', 24))
    const columnWidth = narrow ? nameWidth : (area.width - GAP) / 2
    changes.forEach(([stat, word], index) => {
      const x = narrow ? area.x : area.x + (index % 2) * (columnWidth + GAP)
      const y = below + (narrow ? index : Math.floor(index / 2)) * rowHeight
      const size = narrow ? 24 : 22
      this.drawChange(word, now[stat], diff[stat]!, { x, y, width: columnWidth, height: rowHeight }, size)
    })

    const buttonY = narrow ? area.y + (area.height - WEAR_HEIGHT) / 2 : top + (head - WEAR_HEIGHT) / 2
    if (piece.levelRequirement > player.level) {
      const words = `You can wear it at level ${piece.levelRequirement}.`
      const locked = addWords(this.scene, area.x + area.width - WEAR_WIDTH / 2, buttonY + WEAR_HEIGHT / 2, words, 24, {
        align: 'center',
        color: '#ffcf8a',
        wordWrap: { width: WEAR_WIDTH },
      })
      this.container.add(locked.setOrigin(0.5))
    } else {
      this.addAction('Wear it', area, buttonY, true, () => this.wear(piece))
    }
  }

  /** One thing that gets better or worse: its word, the two numbers and a bar with the difference. */
  private drawChange(word: string, now: number, change: number, area: Area, size: number): void {
    const { x, y, width, height } = area
    const look = change > 0 ? BETTER : WORSE
    const numbers = `${change > 0 ? '▲' : '▼'} ${now} to ${now + change}`
    this.container.add([
      addWords(this.scene, x, y, word, size, { fontStyle: 'normal' }),
      addWords(this.scene, x + width, y, numbers, size, { color: look.words }).setOrigin(1, 0),
    ])

    const barHeight = height - size - 12
    const barY = y + size + 5
    const full = Math.max(now, now + change) * 1.15
    const at = (value: number): number => x + (width * Math.max(0, value)) / full
    const bar = this.scene.add.graphics()
    bar.fillStyle(MENU_COLORS.TRACK, 1)
    bar.fillRoundedRect(x, barY, width, barHeight, barHeight / 2)
    bar.fillStyle(0x4fc3f7, 1)
    const filled = at(now) - x
    if (filled >= barHeight) bar.fillRoundedRect(x, barY, filled, barHeight, barHeight / 2)
    else if (filled > 0) bar.fillRect(x, barY, filled, barHeight)
    const from = at(Math.min(now, now + change))
    const to = at(Math.max(now, now + change))
    bar.fillStyle(look.bar, 1)
    bar.fillRect(from, barY, to - from, barHeight)
    bar.fillStyle(look.stripe, 1)
    for (let stripe = from; stripe + 7 <= to; stripe += 14) bar.fillRect(stripe, barY, 7, barHeight)
    this.container.add(bar)
  }

  private addAction(label: string, area: Area, y: number, main: boolean, onPress: () => void): void {
    const words = addWords(this.scene, WEAR_WIDTH / 2, WEAR_HEIGHT / 2, label, main ? 31 : 24, {
      fontFamily: main ? FONTS.HEADING : FONTS.BODY,
    }).setOrigin(0.5)
    const { button } = addButton(
      this.scene,
      { x: area.x + area.width - WEAR_WIDTH, y, width: WEAR_WIDTH, height: WEAR_HEIGHT },
      main ? { fill: 0x2e9e46, edge: 0x8ef0a0 } : { fill: MENU_COLORS.PANEL, edge: MENU_COLORS.QUIET },
      onPress,
      [words],
    )
    this.container.add(button)
  }

  private wear(piece: Equipment): void {
    const state = getGameState(this.scene)
    const result = equipItem(state.player, piece)
    if (!result) return

    playSfx(SFX_KEYS.MENU_CONFIRM)
    this.wornAt = this.scene.input.activePointer.downTime
    const owned = state.inventory.equipment
    const index = owned.findIndex((e) => e.equipmentId === piece.equipmentId)
    const rest = owned.filter((_, i) => i !== index)
    const equipment = result.unequipped ? [...rest, result.unequipped] : rest
    setGameState(this.scene, { ...state, player: result.player, inventory: { ...state.inventory, equipment } })
    this.picks.tried = null
    this.picks.message = `You are wearing the ${piece.name}.`
    this.afterChange()
  }

  private takeOff(): void {
    // Take off comes up where Wear it was, so a double press would take the piece straight off
    if (this.scene.input.activePointer.downTime - this.wornAt < DOUBLE_CLICK_MS) return
    const state = getGameState(this.scene)
    const { player, unequipped } = unequipItem(state.player, this.picks.slot)
    if (!unequipped) return

    playSfx(SFX_KEYS.MENU_CONFIRM)
    const equipment = [...state.inventory.equipment, unequipped]
    setGameState(this.scene, { ...state, player, inventory: { ...state.inventory, equipment } })
    this.picks.message = `${unequipped.name} is back in your bag.`
    // The piece joins the end of its slot's list, so show the list's end
    this.picks.firstRow = Number.MAX_SAFE_INTEGER
    this.afterChange()
  }

  /** The ring goes to the slot, so a second Enter does not undo the first. */
  private afterChange(): void {
    this.draw()
    this.onPlayerChanged()
    this.moveRing()
  }

  destroy(): void {
    this.scene.input.off('pointerup', this.onDragEnd, this)
    this.container.destroy()
  }
}
