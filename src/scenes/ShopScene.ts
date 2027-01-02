import Phaser from 'phaser'
import { SCENE_KEYS, GAME_WIDTH, GAME_HEIGHT, COLORS, DEPTH, TEXT_STYLES } from '../config'
import {
  getShopInventory,
  getShopStock,
  calculateBuyPrice,
  calculateItemSellPrice,
  canAfford,
  getShopItemDetails,
  type ShopInventory,
  type ShopItem,
} from '../systems/ShopSystem'
import { getGameState, setGameState, updatePlayer, updateInventory } from '../systems/GameStateManager'
import { earnGold } from '../systems/AchievementRewardSystem'
import { updatePlayerGold, PLAYER_ABILITY_PROGRESSION } from '../systems/CharacterSystem'
import { getAbility } from '../systems/MonsterSystem'
import { addItem, removeItem, getItem } from '../systems/InventorySystem'
import { getEquipment, compareEquipment } from '../systems/EquipmentSystem'
import type { Inventory, Equipment, EquipmentSlot } from '../models/types'
import { initAudioSystem, playSfx, SFX_KEYS } from '../systems/AudioSystem'

interface ShopSceneData {
  readonly shopId: string
  readonly mode?: string
}

type ShopMode = 'buy' | 'gear' | 'sell'

const TITLES: Readonly<Record<ShopMode, string>> = {
  buy: 'Buy Items',
  gear: 'Buy Gear',
  sell: 'Sell Items',
}

/** In the order the gear list shows them, which at full stock gives the weapons a column. */
const SLOT_NAMES: Readonly<Record<EquipmentSlot, string>> = {
  weapon: 'Weapon',
  armor: 'Armor',
  helmet: 'Helmet',
  accessory: 'Accessory',
}
const SLOT_ORDER = Object.keys(SLOT_NAMES)

const STAT_NAMES: Readonly<Record<string, string>> = {
  maxHp: 'HP',
  maxMp: 'MP',
  attack: 'Attack',
  defense: 'Defense',
  magicAttack: 'Magic Atk',
  magicDefense: 'Magic Def',
  speed: 'Speed',
  luck: 'Luck',
}

/** A staff adds only to magic attacks, and the hero has none before this level. */
const firstMagicAttackLevel = (): number =>
  PLAYER_ABILITY_PROGRESSION.find(({ abilityId }) => getAbility(abilityId)?.type === 'magical')!
    .level
const isStaff = ({ slot, statModifiers }: Equipment): boolean =>
  slot === 'weapon' && (statModifiers.magicAttack ?? 0) > 0

export class ShopScene extends Phaser.Scene {
  private shop!: ShopInventory
  private mode: ShopMode = 'buy'
  /** The row whose details show, or null while none do. */
  private selectedIndex: number | null = null
  private goldText!: Phaser.GameObjects.Text
  private itemListContainer!: Phaser.GameObjects.Container
  private detailContainer!: Phaser.GameObjects.Container
  private messageText!: Phaser.GameObjects.Text

  constructor() {
    super({ key: SCENE_KEYS.SHOP })
  }

  create(data: ShopSceneData): void {
    const shop = getShopInventory(data.shopId ?? 'village-shop')
    if (!shop) {
      this.closeShop()
      return
    }

    this.shop = shop
    this.mode = data.mode === 'sell' || data.mode === 'gear' ? data.mode : 'buy'
    this.selectedIndex = null

    initAudioSystem(this)
    this.createBackground()
    this.createHeader()
    this.createItemList()
    this.createDetailPanel()
    this.createMessageBar()
    this.refreshItemList()

    this.input.keyboard?.on('keydown-ESC', () => this.closeShop())
  }

  private createBackground(): void {
    const bg = this.add.graphics()
    bg.fillStyle(0x000000, 0.7)
    bg.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT)
    bg.setDepth(DEPTH.OVERLAY)

    const panel = this.add.graphics()
    panel.fillStyle(COLORS.DARK_BG, 0.95)
    panel.fillRoundedRect(80, 40, GAME_WIDTH - 160, GAME_HEIGHT - 80, 16)
    panel.lineStyle(2, COLORS.GOLD)
    panel.strokeRoundedRect(80, 40, GAME_WIDTH - 160, GAME_HEIGHT - 80, 16)
    panel.setDepth(DEPTH.OVERLAY)
  }

  private createHeader(): void {
    const container = this.add.container(100, 55)
    container.setDepth(DEPTH.OVERLAY + 1)

    const title = this.add.text(0, 0, TITLES[this.mode], {
      ...TEXT_STYLES.HEADING,
      fontSize: '24px',
    })
    container.add(title)

    // Mode toggle buttons
    const tabs: ReadonlyArray<readonly [ShopMode, string]> = [
      ['buy', 'Items'],
      ['gear', 'Gear'],
      ['sell', 'Sell'],
    ]
    tabs.forEach(([mode, label], index) => {
      const tab = this.createTabButton(300 + index * 100, 0, label, this.mode === mode, () => {
        playSfx(SFX_KEYS.MENU_SELECT)
        this.mode = mode
        this.refreshAll()
      })
      container.add(tab)
    })

    // Gold display
    const state = getGameState(this)
    this.goldText = this.add.text(900, 0, `Gold: ${state.player.gold}`, {
      ...TEXT_STYLES.BODY,
      fontSize: '18px',
      color: '#ffd54f',
    })
    container.add(this.goldText)

    // Close button
    const closeBtn = this.add.text(1000, 0, 'X Close', {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      color: '#ef5350',
    })
    closeBtn.setInteractive({ useHandCursor: true })
    closeBtn.on('pointerdown', () => this.closeShop())
    container.add(closeBtn)
  }

  private createTabButton(
    x: number,
    y: number,
    label: string,
    active: boolean,
    onClick: () => void,
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y)

    const bg = this.add.graphics()
    bg.fillStyle(active ? COLORS.PRIMARY : COLORS.PANEL_BG, active ? 0.8 : 0.5)
    bg.fillRoundedRect(0, 0, 80, 30, 6)
    container.add(bg)

    const text = this.add.text(40, 15, label, {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
      // White, as on the other tab, reads at only 2.5 to 1 on the lit tab's blue.
      color: active ? '#1a1a2e' : TEXT_STYLES.BODY.color,
    })
    text.setOrigin(0.5)
    container.add(text)

    const hitArea = this.add.rectangle(40, 15, 80, 30)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerdown', onClick)
    container.add(hitArea)

    return container
  }

  private createItemList(): void {
    this.itemListContainer = this.add.container(100, 100)
    this.itemListContainer.setDepth(DEPTH.OVERLAY + 1)
  }

  private createDetailPanel(): void {
    // The gear list as a whole is wider than the others
    this.detailContainer = this.add.container(this.mode === 'gear' ? 800 : 700, 100)
    this.detailContainer.setDepth(DEPTH.OVERLAY + 1)
  }

  private createMessageBar(): void {
    this.messageText = this.add.text(GAME_WIDTH / 2, GAME_HEIGHT - 60, '', {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      color: '#66bb6a',
    })
    this.messageText.setOrigin(0.5)
    this.messageText.setDepth(DEPTH.OVERLAY + 2)
  }

  private refreshAll(): void {
    // Recreate header for mode toggle
    this.scene.restart({
      shopId: this.shop.shopId,
      mode: this.mode,
    })
  }

  private refreshItemList(): void {
    this.itemListContainer.removeAll(true)

    const isGear = this.mode === 'gear'
    const items = this.mode === 'sell' ? this.getShopSellList() : this.getShopBuyList()

    if (items.length === 0) {
      const emptyText = this.add.text(0, 0, this.mode === 'sell' ? 'Nothing to sell' : 'Nothing to buy', {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
        color: '#b0bec5',
      })
      this.itemListContainer.add(emptyText)
      return
    }

    // One column has room for 12 rows above the message line. Two hold the 30 kinds a bag can carry,
    // and all the gear.
    const columnCount = items.length > 12 ? 2 : 1
    const rowCount = Math.ceil(items.length / columnCount)
    const rowSpacing = Math.min(42, Math.floor(540 / rowCount))
    // With every area's gear the rows are close, so a gear row's two lines move together.
    const isTight = isGear && rowSpacing < 40
    const rowHeight = rowSpacing - (isTight ? 2 : 4)
    // A gear row has a second line, so its price and button sit on the first.
    const rowWidth = isGear ? 335 : columnCount === 2 ? 275 : 560
    const priceX = isGear ? 225 : columnCount === 2 ? 178 : 400
    const actionX = isGear ? 298 : columnCount === 2 ? 235 : 500
    const drawBackgrounds: Array<() => void> = []

    items.forEach((entry, index) => {
      const x = Math.floor(index / rowCount) * (rowWidth + 10)
      const y = (index % rowCount) * rowSpacing
      const textY = isGear ? y + (isTight ? 1 : 3) : y + rowHeight / 2 - 10

      const bg = this.add.graphics()
      const drawBackground = () => {
        const isSelected = index === this.selectedIndex
        bg.clear()
        bg.fillStyle(isSelected ? COLORS.PRIMARY : COLORS.PANEL_BG, isSelected ? 0.4 : 0.3)
        bg.fillRoundedRect(x, y, rowWidth, rowHeight, 6)
      }
      drawBackground()
      drawBackgrounds.push(drawBackground)
      this.itemListContainer.add(bg)

      const select = () => {
        this.selectedIndex = index
        drawBackgrounds.forEach((draw) => draw())
        this.showDetail(entry)
      }

      const nameText = this.add.text(x + 12, textY, entry.name, {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
      })
      this.itemListContainer.add(nameText)

      const priceText = this.add.text(x + priceX, textY, `${entry.price} G`, {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
        color: '#ffd54f',
      })
      this.itemListContainer.add(priceText)

      if (entry.type === 'equipment' && entry.equipment) {
        this.itemListContainer.add(this.createGearNote(x + 12, textY + (isTight ? 17 : 18), entry.equipment))
      }

      // Row hover hit area (added BEFORE button so button is on top)
      const hitArea = this.add.rectangle(x + rowWidth / 2, y + rowHeight / 2, rowWidth, rowHeight)
      hitArea.setInteractive()
      hitArea.on('pointerover', select)
      this.itemListContainer.add(hitArea)

      // Buy/Sell button (added AFTER hitArea so it's on top and receives clicks)
      const actionLabel = this.mode === 'sell' ? 'Sell' : 'Buy'
      const actionBtn = this.add.text(x + actionX, textY, actionLabel, {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
        color: '#66bb6a',
      })
      actionBtn.setInteractive({ useHandCursor: true })
      actionBtn.on('pointerover', select)
      actionBtn.on('pointerdown', () => {
        // A tap presses the button without pointing at it first.
        select()
        if (this.mode === 'sell') {
          this.handleSell(entry.id, entry.price)
        } else {
          this.handleBuy(entry.id, entry.type, entry.price)
        }
      })
      this.itemListContainer.add(actionBtn)
    })
  }

  /** A gear row's second line, which says what the player must know before paying. */
  private createGearNote(x: number, y: number, gear: Equipment): Phaser.GameObjects.Text {
    const tooHigh = gear.levelRequirement > getGameState(this).player.level
    const parts = [
      SLOT_NAMES[gear.slot],
      `${tooHigh ? 'Needs ' : ''}Lv ${gear.levelRequirement}`,
      ...(isStaff(gear) ? [`Magic attacks, first at Lv ${firstMagicAttackLevel()}`] : []),
    ]
    return this.add.text(x, y, parts.join(' · '), {
      ...TEXT_STYLES.BODY,
      fontSize: '12px',
      color: tooHigh ? '#ffab91' : '#b0bec5',
    })
  }

  private getShopBuyList(): ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly description: string
    readonly price: number
    readonly type: 'item' | 'equipment'
    readonly equipment: Equipment | null
  }> {
    const type = this.mode === 'gear' ? 'equipment' : 'item'
    const list = getShopStock(this.shop, getGameState(this).visitedAreas)
      .filter((shopItem) => shopItem.type === type)
      .map((shopItem) => {
        const details = getShopItemDetails(shopItem)
        if (!details) return null
        const equipment = shopItem.type === 'equipment' ? getEquipment(shopItem.id) : null
        return {
          id: shopItem.id,
          name: details.name,
          description: details.description,
          price: calculateBuyPrice(shopItem, this.shop),
          type: shopItem.type,
          equipment: equipment ?? null,
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const rank = ({ equipment }: (typeof list)[number]): number =>
      equipment ? SLOT_ORDER.indexOf(equipment.slot) * 100 + equipment.levelRequirement : 0
    return list.sort((a, b) => rank(a) - rank(b))
  }

  private getShopSellList(): ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly description: string
    readonly price: number
    readonly type: 'item' | 'equipment'
    readonly equipment: Equipment | null
  }> {
    const state = getGameState(this)
    return state.inventory.items
      .filter((slot) => slot.item.sellPrice > 0)
      .map((slot) => ({
        id: slot.item.itemId,
        name: `${slot.item.name} x${slot.quantity}`,
        description: slot.item.description,
        price: calculateItemSellPrice(slot.item, this.shop),
        type: 'item' as const,
        equipment: null,
      }))
  }

  private showDetail(entry: {
    readonly name: string
    readonly description: string
    readonly price: number
    readonly equipment: Equipment | null
  }): void {
    this.detailContainer.removeAll(true)

    const bg = this.add.graphics()
    this.detailContainer.add(bg)

    const addText = (
      x: number,
      y: number,
      text: string,
      fontSize: number,
      color: string,
      width = 350,
    ): Phaser.GameObjects.Text => {
      const added = this.add.text(x, y, text, {
        ...TEXT_STYLES.BODY,
        fontSize: `${fontSize}px`,
        color,
        wordWrap: { width },
      })
      this.detailContainer.add(added)
      return added
    }

    addText(15, 15, entry.name, 18, '#ffffff')
    const desc = addText(15, 45, entry.description, 14, '#cccccc')
    const nextY = entry.equipment
      ? this.showGearFacts(entry.equipment, desc.y + desc.height + 10, addText)
      : 140
    const price = addText(15, nextY, `Price: ${entry.price} G`, 16, '#ffd54f')

    bg.fillStyle(COLORS.PANEL_BG, 0.6)
    bg.fillRoundedRect(0, 0, 380, Math.max(200, price.y + price.height + 15), 10)
  }

  /** Writes what a piece of gear is and does, and returns where the next line goes. */
  private showGearFacts(
    gear: Equipment,
    top: number,
    addText: (
      x: number,
      y: number,
      text: string,
      fontSize: number,
      color: string,
      width?: number,
    ) => Phaser.GameObjects.Text,
  ): number {
    const { level, equipment } = getGameState(this).player
    const worn = equipment[gear.slot]
    let y = top

    addText(15, y, `Slot: ${SLOT_NAMES[gear.slot]}`, 13, '#90caf9')
    addText(190, y, `Level: ${gear.levelRequirement}`, 13, '#90caf9')
    y += 22
    if (gear.levelRequirement > level) {
      const warning = `You are level ${level}. You can wear this at level ${gear.levelRequirement}.`
      y += addText(15, y, warning, 13, '#ffab91').height + 6
    }

    // What it adds on the left, and on the right what would change from what the hero wears
    const versus = worn ? `Next to your ${worn.name}:` : 'Next to wearing nothing:'
    const headerHeight = Math.max(
      addText(15, y, 'Adds:', 13, '#ffffff').height,
      addText(190, y, versus, 13, '#ffffff', 175).height,
    )
    y += headerHeight + 4

    const signed = (stat: string, value: number): string =>
      `${STAT_NAMES[stat] ?? stat}: ${value > 0 ? '+' : ''}${value}`
    const colorOf = (value: number): string => (value > 0 ? '#66bb6a' : '#ef5350')
    const adds = Object.entries(gear.statModifiers).filter(([, value]) => value)
    const changes = Object.entries(compareEquipment(worn, gear))
    adds.forEach(([stat, value], row) => {
      addText(25, y + row * 20, signed(stat, value as number), 13, colorOf(value as number))
    })
    changes.forEach(([stat, value], row) => {
      addText(200, y + row * 20, signed(stat, value), 13, colorOf(value))
    })
    if (changes.length === 0) addText(200, y, 'No change', 13, '#b0bec5')
    y += Math.max(adds.length, changes.length, 1) * 20 + 8

    if (isStaff(gear)) {
      const note = `Helps magic attacks. You learn your first one at level ${firstMagicAttackLevel()}.`
      y += addText(15, y, note, 13, '#ffcc80').height + 6
    }
    if (gear.specialEffect) {
      y += addText(15, y, `Special: ${gear.specialEffect}`, 13, '#ce93d8').height + 6
    }
    return y + 4
  }

  private handleBuy(itemId: string, type: 'item' | 'equipment', price: number): void {
    const state = getGameState(this)

    if (!canAfford(state.player, price)) {
      playSfx(SFX_KEYS.ERROR)
      this.showMessage("Not enough gold!", '#ef5350')
      return
    }

    if (type === 'item') {
      const newInventory = addItem(state.inventory, itemId, 1)
      if (!newInventory) {
        playSfx(SFX_KEYS.ERROR)
        this.showMessage("Inventory is full!", '#ef5350')
        return
      }

      const updatedPlayer = updatePlayerGold(state.player, -price)
      setGameState(this, { ...state, player: updatedPlayer, inventory: newInventory })
    } else {
      const equipment = getEquipment(itemId)
      if (!equipment) return

      const updatedPlayer = updatePlayerGold(state.player, -price)
      const updatedInventory: Inventory = {
        ...state.inventory,
        equipment: [...state.inventory.equipment, equipment],
      }
      setGameState(this, { ...state, player: updatedPlayer, inventory: updatedInventory })
    }

    playSfx(SFX_KEYS.SHOP_BUY)
    playSfx(SFX_KEYS.COIN, 0.6)
    this.goldText.setText(`Gold: ${getGameState(this).player.gold}`)
    this.showMessage("Purchased!", '#66bb6a')
    this.refreshItemList()
  }

  private handleSell(itemId: string, price: number): void {
    const state = getGameState(this)

    const newInventory = removeItem(state.inventory, itemId, 1)
    if (!newInventory) {
      playSfx(SFX_KEYS.ERROR)
      this.showMessage("Cannot sell this item!", '#ef5350')
      return
    }

    setGameState(this, earnGold({ ...state, inventory: newInventory }, price))

    playSfx(SFX_KEYS.SHOP_SELL)
    playSfx(SFX_KEYS.COIN, 0.6)
    this.goldText.setText(`Gold: ${getGameState(this).player.gold}`)
    this.showMessage("Sold!", '#66bb6a')

    const left = this.getShopSellList().find(({ id }) => id === itemId)
    if (!left) this.selectedIndex = null
    this.refreshItemList()
    if (left) this.showDetail(left)
    else this.detailContainer.removeAll(true)
  }

  private showMessage(text: string, color: string): void {
    this.messageText.setText(text)
    this.messageText.setColor(color)
    this.time.delayedCall(1500, () => {
      this.messageText.setText('')
    })
  }

  private closeShop(): void {
    playSfx(SFX_KEYS.MENU_CONFIRM)
    const worldScene = this.scene.get(SCENE_KEYS.WORLD)
    if (worldScene) {
      this.scene.resume(SCENE_KEYS.WORLD)
    }
    this.scene.stop()
  }
}
