import Phaser from 'phaser'
import type { InventorySlot, ItemCategory } from '../../models/types'
import { DEPTH, FONTS } from '../../config'
import { getGameState, setGameState, updateInventory } from '../../systems/GameStateManager'
import { useItem, sortInventory, removeItem } from '../../systems/InventorySystem'
import { calculateItemSellPrice, getShopInventory } from '../../systems/ShopSystem'
import { useItemOnPlayer, type ItemUseResult } from '../../systems/ItemEffectSystem'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import { addButton, addItemPicture, addWords, toWholeUnits, drawBox, FRAME_DATA, MENU_COLORS, MIN_BUTTON, MIN_WORD, type Area } from './menuParts'
import { ARROW_DATA, FIRST_DATA, PICKED_DATA, AROUND_DATA } from './MenuKeys'
import type { Direction } from './nearestInDirection'

type CategoryFilter = 'all' | ItemCategory

/** What the player has picked on the page, kept while it is drawn again. */
export interface BagPicks {
  filter: CategoryFilter
  itemId: string | null
  firstRow: number
  /** The answer to the last press of Use. */
  result: ItemUseResult | null
}

export const newBagPicks = (): BagPicks => ({ filter: 'all', itemId: null, firstRow: 0, result: null })

const KINDS: ReadonlyArray<readonly [ItemCategory, string]> = [
  ['consumable', 'Items'],
  ['capture_device', 'Capture'],
  ['material', 'Materials'],
  ['evolution_item', 'Evolution'],
  ['key_item', 'Key'],
  ['power_up', 'Power-ups'],
]

const PAD = 15
const GAP = 12
const COLUMNS = 4
const SIDE_WIDTH = 318
const SOFT = '#c5cfe6'

export class InventoryPanel {
  private scene: Phaser.Scene
  private area: Area
  private upright: boolean
  private picks: BagPicks
  private onPlayerChanged: () => void
  private container: Phaser.GameObjects.Container
  private question: Phaser.GameObjects.Container | null = null
  /** The grid's boxes on the screen, for a finger dragged over them. */
  private grid: Area | null = null
  private rowHeight = 0
  private visibleRows = 0
  private rowCount = 0

  constructor(
    scene: Phaser.Scene,
    area: Area,
    upright: boolean,
    picks: BagPicks,
    onPlayerChanged: () => void,
  ) {
    this.scene = scene
    this.area = area
    this.upright = upright
    this.picks = picks
    this.onPlayerChanged = onPlayerChanged
    this.container = scene.add.container(area.x + PAD, area.y + PAD).setDepth(DEPTH.OVERLAY + 2)
    this.container.setData(FRAME_DATA, true)
    scene.input.on('pointerup', this.onDragEnd, this)
    this.draw()
  }

  private slots(): InventorySlot[] {
    return [...sortInventory(getGameState(this.scene).inventory).items]
  }

  private shown(): InventorySlot[] {
    const { filter } = this.picks
    return this.slots().filter((slot) => filter === 'all' || slot.item.category === filter)
  }

  private draw(): void {
    this.drawContents()
    toWholeUnits(this.container)
  }

  private drawContents(): void {
    this.container.removeAll(true)
    this.grid = null

    const slots = this.slots()
    const width = this.area.width - 2 * PAD
    const height = this.area.height - 2 * PAD
    if (!slots.some((slot) => slot.item.category === this.picks.filter)) this.picks.filter = 'all'

    if (slots.length === 0) {
      const words = 'Your bag is empty!\n\nDefeat monsters and explore\nto find items.'
      const empty = addWords(this.scene, width / 2, height / 2, words, 28, { align: 'center', color: SOFT })
      this.container.add(empty.setOrigin(0.5))
      if (this.picks.result) {
        const said = this.resultWords(this.picks.result, width)
        this.container.add(said.setPosition(width / 2, height / 2 + 120).setOrigin(0.5, 0))
      }
      return
    }

    const shown = this.shown()
    if (!shown.some((slot) => slot.item.itemId === this.picks.itemId)) {
      this.picks.itemId = shown[0].item.itemId
    }
    const picked = shown.find((slot) => slot.item.itemId === this.picks.itemId)!

    const leftWidth = this.upright ? width : width - SIDE_WIDTH - 16
    const chipsHeight = this.drawChips(slots, leftWidth)
    const top = chipsHeight + GAP
    const tileHeight = this.upright ? 130 : 146
    const rows = this.upright ? 3 : Math.floor((height - top + GAP) / (tileHeight + GAP))
    this.drawGrid(shown, { x: 0, y: top, width: leftWidth, height: rows * (tileHeight + GAP) - GAP }, rows, tileHeight)

    if (this.upright) {
      const y = top + rows * (tileHeight + GAP)
      this.drawUprightDetail(picked, { x: 0, y, width, height: height - y })
    } else {
      const edge = this.scene.add.graphics()
      edge.fillStyle(MENU_COLORS.BORDER, 1)
      edge.fillRect(leftWidth + 16, 0, 3, height)
      this.container.add(edge)
      this.drawSideDetail(picked, { x: leftWidth + 33, y: 0, width: SIDE_WIDTH - 17, height })
    }
  }

  /** A chip for each kind the bag holds. Returns how tall they are together. */
  private drawChips(slots: InventorySlot[], width: number): number {
    const chips: [CategoryFilter, string][] = [
      ['all', 'All'],
      ...KINDS.filter(([kind]) => slots.some((slot) => slot.item.category === kind)).map(
        ([kind, label]): [CategoryFilter, string] => [kind, label],
      ),
    ]
    const gap = 5
    const words = chips.map(([, label]) => addWords(this.scene, 0, 0, label, 22).setOrigin(0.5))
    // One row shares the spare room out after each word has its own. Held upright they stand four to a row
    const needed = words.map((word) => Math.max(MIN_BUTTON, word.width + 10))
    const spare = (width - (chips.length - 1) * gap - needed.reduce((sum, w) => sum + w, 0)) / chips.length
    const widths = this.upright ? chips.map(() => (width - 3 * gap) / 4) : needed.map((w) => w + spare)
    const perRow = this.upright ? 4 : chips.length
    let x = 0

    chips.forEach(([filter], index) => {
      const chipWidth = widths[index]
      if (index % perRow === 0) x = 0
      const active = filter === this.picks.filter
      const { button, press } = addButton(
        this.scene,
        {
          x,
          y: Math.floor(index / perRow) * (MIN_BUTTON + gap),
          width: chipWidth,
          height: MIN_BUTTON,
        },
        {
          fill: active ? MENU_COLORS.ACTIVE : MENU_COLORS.TILE,
          edge: active ? MENU_COLORS.GOLD : MENU_COLORS.TILE_BORDER,
          edgeWidth: active ? 5 : 3,
        },
        () => {
          playSfx(SFX_KEYS.MENU_SELECT)
          Object.assign(this.picks, { filter, itemId: null, firstRow: 0, result: null })
          this.draw()
        },
        [words[index].setPosition(chipWidth / 2, MIN_BUTTON / 2)],
      )
      x += chipWidth + gap
      press.setData(AROUND_DATA, true)
      this.container.add(button)
    })

    return Math.ceil(chips.length / perRow) * (MIN_BUTTON + gap) - gap
  }

  private drawGrid(shown: InventorySlot[], area: Area, rows: number, tileHeight: number): void {
    const gridWidth = area.width - MIN_BUTTON - GAP
    const tileWidth = (gridWidth - (COLUMNS - 1) * GAP) / COLUMNS
    this.visibleRows = rows
    this.rowCount = Math.ceil(shown.length / COLUMNS)
    this.rowHeight = tileHeight + GAP
    this.picks.firstRow = Phaser.Math.Clamp(this.picks.firstRow, 0, Math.max(0, this.rowCount - rows))
    const { x, y } = this.container
    this.grid = { x: x + area.x, y: y + area.y, width: gridWidth, height: area.height }

    const first = this.picks.firstRow * COLUMNS
    shown.slice(first, first + rows * COLUMNS).forEach((slot, index) => {
      const row = Math.floor(index / COLUMNS)
      this.drawTile(slot, row, {
        x: area.x + (index % COLUMNS) * (tileWidth + GAP),
        y: area.y + row * this.rowHeight,
        width: tileWidth,
        height: tileHeight,
      })
    })

    const arrowHeight = (area.height - GAP) / 2
    const arrows: ReadonlyArray<readonly ['▲' | '▼', -1 | 1, number]> = [
      ['▲', -1, area.y],
      ['▼', 1, area.y + arrowHeight + GAP],
    ]
    for (const [label, way, arrowY] of arrows) {
      const canMove = way < 0 ? this.picks.firstRow > 0 : this.picks.firstRow + rows < this.rowCount
      const { button, press } = addButton(
        this.scene,
        { x: area.x + gridWidth + GAP, y: arrowY, width: MIN_BUTTON, height: arrowHeight },
        { fill: MENU_COLORS.PANEL, edge: MENU_COLORS.QUIET },
        () => this.scroll(way * (this.visibleRows - 1)),
        [addWords(this.scene, MIN_BUTTON / 2, arrowHeight / 2, label, 40).setOrigin(0.5)],
      )
      button.setAlpha(canMove ? 1 : 0.35)
      press.setData(AROUND_DATA, true)
      this.container.add(button)
    }
  }

  private drawTile(slot: InventorySlot, row: number, area: Area): void {
    const picked = slot.item.itemId === this.picks.itemId
    const iconSize = this.upright ? 64 : 80
    const iconTop = this.upright ? 8 : 10
    const nameTop = iconTop + iconSize + 2
    const name = addWords(this.scene, area.width / 2, (nameTop + area.height) / 2, slot.item.name, 22, {
      align: 'center',
      wordWrap: { width: area.width - 8 },
    }).setOrigin(0.5)

    const content: Phaser.GameObjects.GameObject[] = [
      addItemPicture(this.scene, area.width / 2, iconTop + iconSize / 2, slot.item.itemId, iconSize),
      name,
    ]
    if (slot.quantity > 1) {
      // Clear of the box's gold edge, which the badge's round corners would let through
      const count = addWords(this.scene, area.width - 16, 11, `${slot.quantity}`, 24, { color: '#ffd54f' })
      count.setOrigin(1, 0)
      const back = this.scene.add.graphics()
      back.fillStyle(MENU_COLORS.TRACK, 1)
      back.fillRoundedRect(area.width - 22 - count.width, 10, count.width + 12, 30, 8)
      content.push(back, count)
    }

    const { button, press } = addButton(
      this.scene,
      area,
      {
        fill: MENU_COLORS.TILE,
        edge: picked ? MENU_COLORS.GOLD : MENU_COLORS.TILE_BORDER,
        edgeWidth: picked ? 5 : 3,
      },
      () => {
        playSfx(SFX_KEYS.MENU_SELECT)
        Object.assign(this.picks, { itemId: slot.item.itemId, result: null })
        this.draw()
      },
      content,
    )
    press.setData(PICKED_DATA, picked)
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
    const { grid, question } = this
    if (!grid || question) return
    const { downX, downY } = pointer
    const inside = downX >= grid.x && downX <= grid.x + grid.width && downY >= grid.y && downY <= grid.y + grid.height
    const rows = Math.round((downY - pointer.upY) / this.rowHeight)
    if (inside && rows !== 0) this.scroll(rows)
  }

  /** Why pressing Use would do nothing, for an item that is there to be used. */
  private whyNot({ item }: InventorySlot): string | null {
    if (item.category !== 'consumable' || !item.useEffect) return null
    const { result } = useItemOnPlayer(item, getGameState(this.scene).player)
    return result.success ? null : result.message
  }

  private canUse(slot: InventorySlot): boolean {
    const { category, useEffect } = slot.item
    return category === 'consumable' && useEffect !== null && this.whyNot(slot) === null
  }

  private sellWords({ item }: InventorySlot): string | null {
    // The village shop is the only one that buys, and it pays less than the item's own sellPrice
    const shop = getShopInventory('village-shop')
    if (!shop || item.sellPrice <= 0) return null
    return `Sells for ${calculateItemSellPrice(item, shop)} gold`
  }

  private resultWords({ success, message }: ItemUseResult, width: number): Phaser.GameObjects.Text {
    return addWords(this.scene, 0, 0, message, 22, {
      color: success ? '#8ef0a0' : '#ffa726',
      wordWrap: { width },
    })
  }

  /** What the last press of Use answered, or else why a press would do nothing. */
  private noteFor(slot: InventorySlot, width: number): Phaser.GameObjects.Text | null {
    const why = this.whyNot(slot)
    const result = this.picks.result ?? (why ? { success: false, message: why } : null)
    return result ? this.resultWords(result, width) : null
  }

  private detailWords(slot: InventorySlot, width: number, descriptionSize = 24): Phaser.GameObjects.Text[] {
    const align = this.upright ? 'left' : 'center'
    const name = addWords(this.scene, 0, 0, slot.item.name, 31, {
      fontFamily: FONTS.HEADING,
      align,
      wordWrap: { width },
    })
    const description = addWords(this.scene, 0, 0, slot.item.description, descriptionSize, {
      fontStyle: 'normal',
      align,
      wordWrap: { width },
    })
    const texts = [name, description]
    const sells = this.sellWords(slot)
    if (sells) texts.push(addWords(this.scene, 0, 0, sells, 22, { color: SOFT, align }))
    const note = this.noteFor(slot, width)
    if (note) texts.push(note.setAlign(align))
    return texts
  }

  private static heightOf(texts: Phaser.GameObjects.Text[]): number {
    return texts.reduce((sum, text) => sum + text.height + 4, 0)
  }

  private useButton(slot: InventorySlot, area: Area): Phaser.GameObjects.Container | null {
    if (!this.canUse(slot)) return null
    const words = addWords(this.scene, area.width / 2, area.height / 2, 'Use', 30).setOrigin(0.5)
    return addButton(
      this.scene,
      area,
      { fill: 0x2e9e46, edge: 0x8ef0a0 },
      () => this.use(slot),
      [words],
    ).button
  }

  private dropButton(slot: InventorySlot, area: Area): Phaser.GameObjects.Container | null {
    // What the shop will not buy cannot be got back, such as a key
    if (slot.item.sellPrice <= 0) return null
    const words = addWords(this.scene, area.width / 2, area.height / 2, 'Drop one', 24).setOrigin(0.5)
    return addButton(
      this.scene,
      area,
      { fill: MENU_COLORS.PANEL, edge: 0xef7f7d },
      () => this.askToDrop(slot),
      [words],
    ).button
  }

  private drawSideDetail(slot: InventorySlot, area: Area): void {
    const drop = this.dropButton(slot, { x: area.x, y: area.height - 82, width: area.width, height: 82 })
    const useTop = area.height - (drop ? 82 + GAP : 0) - 84
    const use = this.useButton(slot, { x: area.x, y: useTop, width: area.width, height: 84 })
    const buttonsTop = use ? useTop : drop ? area.height - 82 : area.height
    const texts = this.detailWords(slot, area.width)
    // The picture takes the room the words and buttons leave, in steps that keep its pixels even
    const room = buttonsTop - InventoryPanel.heightOf(texts) - 24
    const size = Phaser.Math.Clamp(Math.floor(room / 16) * 16, 64, 192)
    const middle = area.x + area.width / 2
    this.container.add(addItemPicture(this.scene, middle, size / 2 + 6, slot.item.itemId, size))
    let y = size + 18
    for (const text of texts) {
      this.container.add(text.setOrigin(0.5, 0).setPosition(middle, y))
      y += text.height + 4
    }
    for (const button of [use, drop]) if (button) this.container.add(button)
  }

  private drawUprightDetail(slot: InventorySlot, area: Area): void {
    const size = 128
    const buttonWidth = 190
    const textX = size + 22
    const textWidth = area.width - textX - buttonWidth - GAP
    this.container.add(addItemPicture(this.scene, size / 2, area.y + area.height / 2, slot.item.itemId, size))

    let texts = this.detailWords(slot, textWidth)
    // A long description with an answer under it needs the smallest word size
    if (InventoryPanel.heightOf(texts) > area.height) {
      for (const text of texts) text.destroy()
      texts = this.detailWords(slot, textWidth, MIN_WORD)
    }
    let y = area.y + Math.max(0, (area.height - InventoryPanel.heightOf(texts)) / 2)
    for (const text of texts) {
      this.container.add(text.setPosition(textX, y))
      y += text.height + 4
    }

    const x = area.width - buttonWidth
    const top = area.y + (area.height - 84 - GAP - 82) / 2
    const use = this.useButton(slot, { x, y: top, width: buttonWidth, height: 84 })
    const drop = this.dropButton(slot, { x, y: top + 84 + GAP, width: buttonWidth, height: 82 })
    for (const button of [use, drop]) if (button) this.container.add(button)
  }

  private use(slot: InventorySlot): void {
    const state = getGameState(this.scene)
    const { player, result } = useItemOnPlayer(slot.item, state.player)
    const inventory = result.success ? useItem(state.inventory, slot.item.itemId) : null
    if (!inventory) return

    playSfx(SFX_KEYS.MENU_CONFIRM)
    const next = this.neighbor(slot)
    setGameState(this.scene, { ...state, player, inventory })
    if (!inventory.items.some((s) => s.item.itemId === slot.item.itemId)) this.picks.itemId = next
    this.picks.result = result
    this.draw()
    this.onPlayerChanged()
  }

  /** The item to pick once the last of this one has gone. */
  private neighbor(slot: InventorySlot): string | null {
    const shown = this.shown()
    const index = shown.findIndex((s) => s.item.itemId === slot.item.itemId)
    return (shown[index + 1] ?? shown[index - 1])?.item.itemId ?? null
  }

  private drop(slot: InventorySlot): void {
    const state = getGameState(this.scene)
    const inventory = removeItem(state.inventory, slot.item.itemId, 1)
    if (!inventory) return

    const next = this.neighbor(slot)
    setGameState(this.scene, updateInventory(state, inventory))
    if (!inventory.items.some((s) => s.item.itemId === slot.item.itemId)) this.picks.itemId = next
    this.picks.result = { success: true, message: `You dropped one ${slot.item.name}.` }
    this.draw()
  }

  private askToDrop(slot: InventorySlot): void {
    playSfx(SFX_KEYS.MENU_SELECT)
    const { width, height } = this.scene.scale
    const question = this.scene.add.container(0, 0).setDepth(DEPTH.OVERLAY + 10)
    question.setData(FRAME_DATA, true)
    const dim = this.scene.add.rectangle(0, 0, width, height, MENU_COLORS.DIM, 0.86).setOrigin(0)
    // Takes every press that misses the two buttons
    dim.setInteractive()

    const box = { x: (width - 620) / 2, y: (height - 420) / 2, width: 620, height: 420 }
    const back = this.scene.add.graphics()
    drawBox(back, box, MENU_COLORS.PANEL, MENU_COLORS.GOLD, 4, 18)
    const middle = width / 2
    const title = addWords(this.scene, middle, box.y + 160, `Drop one ${slot.item.name}?`, 31, {
      fontFamily: FONTS.HEADING,
      align: 'center',
      wordWrap: { width: box.width - 40 },
    }).setOrigin(0.5)
    question.add([
      dim,
      back,
      addItemPicture(this.scene, middle, box.y + 76, slot.item.itemId, 96),
      title,
      addWords(this.scene, middle, box.y + 230, 'You cannot pick it up again.', 24, { color: SOFT }).setOrigin(0.5),
    ])

    const answer = (x: number, label: string, fill: number, edge: number, onPress: () => void) => {
      const { button, press } = addButton(
        this.scene,
        { x, y: box.y + 300, width: 270, height: 90 },
        { fill, edge },
        onPress,
        [addWords(this.scene, 135, 45, label, 28).setOrigin(0.5)],
      )
      question.add(button)
      return press
    }
    answer(box.x + 30, 'Keep it', MENU_COLORS.TILE, MENU_COLORS.QUIET, () => this.closeQuestion()).setData(FIRST_DATA, true)
    answer(box.x + 320, 'Drop it', 0x9c3b3a, 0xef7f7d, () => {
      playSfx(SFX_KEYS.MENU_CONFIRM)
      this.closeQuestion()
      this.drop(slot)
    })
    toWholeUnits(question)
    this.question = question
  }

  private closeQuestion(): void {
    this.question?.destroy()
    this.question = null
  }

  /** Goes back one step, if there is one to go back. */
  back(): boolean {
    if (!this.question) return false
    this.closeQuestion()
    return true
  }

  destroy(): void {
    this.scene.input.off('pointerup', this.onDragEnd, this)
    this.closeQuestion()
    this.container.destroy()
  }
}
