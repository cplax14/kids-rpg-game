import Phaser from 'phaser'
import type { WorldScene } from './WorldScene'
import { SCENE_KEYS, GAME_WIDTH, GAME_HEIGHT, DEPTH } from '../config'
import { InventoryPanel, newBagPicks, type BagPicks } from '../ui/menus/InventoryPanel'
import { EquipmentPanel, newGearPicks, type GearPicks } from '../ui/menus/EquipmentPanel'
import { SquadPanel, newSquadPicks, type SquadPicks } from '../ui/menus/SquadPanel'
import { BestiaryPanel } from '../ui/menus/BestiaryPanel'
import { SettingsPanel } from '../ui/menus/SettingsPanel'
import { SaveLoadPanel } from '../ui/menus/SaveLoadPanel'
import { QuestLogPanel } from '../ui/menus/QuestLogPanel'
import { AchievementPanel } from '../ui/menus/AchievementPanel'
import { createMenuHeader } from '../ui/menus/MenuHeader'
import { menuLayout, UPRIGHT_HEIGHT, UPRIGHT_WIDTH, type MenuLayout } from '../ui/menus/menuLayout'
import { AROUND_DATA, MenuKeys, PICKED_DATA } from '../ui/menus/MenuKeys'
import { addIcon, addWords, drawBox, FRAME_DATA, MENU_COLORS, type Area } from '../ui/menus/menuParts'
import type { MenuIcon } from '../ui/menus/menuIcons'
import { initAudioSystem, playSfx, SFX_KEYS } from '../systems/AudioSystem'
import { getSavePlace, worldStartFrom, type SavePlace } from '../systems/SaveSystem'

const PANEL_START_Y = 175

type MenuTab = 'inventory' | 'equipment' | 'squad' | 'bestiary' | 'quests' | 'badges' | 'settings' | 'save'

const TABS: ReadonlyArray<{ label: string; tab: MenuTab; icon: MenuIcon }> = [
  { label: 'Inventory', tab: 'inventory', icon: 'chest' },
  { label: 'Equipment', tab: 'equipment', icon: 'sword' },
  { label: 'Squad', tab: 'squad', icon: 'paw' },
  { label: 'Bestiary', tab: 'bestiary', icon: 'book' },
  { label: 'Quests', tab: 'quests', icon: 'scroll' },
  { label: 'Badges', tab: 'badges', icon: 'cup' },
  { label: 'Settings', tab: 'settings', icon: 'cog' },
  { label: 'Save', tab: 'save', icon: 'disk' },
]

export class MenuScene extends Phaser.Scene {
  private activeTab: MenuTab = 'inventory'
  private inventoryPanel: InventoryPanel | null = null
  private equipmentPanel: EquipmentPanel | null = null
  private squadPanel: SquadPanel | null = null
  private bestiaryPanel: BestiaryPanel | null = null
  private settingsPanel: SettingsPanel | null = null
  private saveLoadPanel: SaveLoadPanel | null = null
  private questLogPanel: QuestLogPanel | null = null
  private achievementPanel: AchievementPanel | null = null
  private header: Phaser.GameObjects.Container | null = null
  private frame: Phaser.GameObjects.GameObject[] = []
  private tabButtons: Phaser.GameObjects.Container[] = []
  private oldPage!: Phaser.GameObjects.Container
  private layout: MenuLayout = menuLayout(false)
  private bagPicks: BagPicks = newBagPicks()
  private squadPicks: SquadPicks = newSquadPicks()
  private gearPicks: GearPicks = newGearPicks()
  private keys!: MenuKeys
  private playTime: number = 0

  constructor() {
    super({ key: SCENE_KEYS.MENU })
  }

  init(data: { playTime?: number }): void {
    this.playTime = data?.playTime ?? 0
  }

  create(): void {
    this.activeTab = 'inventory'
    this.bagPicks = newBagPicks()
    this.squadPicks = newSquadPicks()
    this.gearPicks = newGearPicks()
    this.frame = []
    this.tabButtons = []

    initAudioSystem(this)

    this.fitToScreen()
    this.oldPage = this.own(this.add.container(0, 0)).setDepth(DEPTH.OVERLAY + 3)
    this.keys = new MenuKeys(this, { onBack: () => this.back(), onClose: () => this.closeMenu() })
    this.own(this.keys.getRing())
    this.drawFrame()
    this.showTab(this.activeTab)

    this.scale.on(Phaser.Scale.Events.RESIZE, this.onScreenResize, this)
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, this.afterStep, this)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.leave())
  }

  private own<T extends Phaser.GameObjects.GameObject>(object: T): T {
    object.setData(FRAME_DATA, true)
    return object
  }

  /** A screen held upright gets the menu 720 wide and 1280 tall, which fills it. */
  private fitToScreen(): void {
    const { parentSize } = this.scale
    const upright = parentSize.height > parentSize.width
    const width = upright ? UPRIGHT_WIDTH : GAME_WIDTH
    if (this.scale.gameSize.width !== width) {
      this.resizeGame(width, upright ? UPRIGHT_HEIGHT : GAME_HEIGHT)
    }
    this.layout = menuLayout(upright, TABS.length)
  }

  /** The map's camera takes the new size too, and has to stay on the hero. */
  private resizeGame(width: number, height: number): void {
    this.scale.setGameSize(width, height)
    const world = this.scene.get(SCENE_KEYS.WORLD) as WorldScene | null
    world?.centerCameraOnHero()
  }

  private onScreenResize(): void {
    const { upright } = this.layout
    this.fitToScreen()
    if (this.layout.upright === upright) return

    this.drawFrame()
    this.placeOldPage()
    if (this.inventoryPanel) {
      this.inventoryPanel.destroy()
      this.inventoryPanel = this.createInventoryPanel()
    }
    if (this.squadPanel) {
      this.squadPanel.destroy()
      this.squadPanel = this.createSquadPanel()
    }
    if (this.equipmentPanel) {
      this.equipmentPanel.destroy()
      this.equipmentPanel = this.createEquipmentPanel()
    }
  }

  private drawFrame(): void {
    for (const object of this.frame) object.destroy()
    const { width, height, page } = this.layout

    const dim = this.add.graphics()
    dim.fillStyle(MENU_COLORS.DIM, 0.86)
    dim.fillRect(0, 0, width, height)
    const box = this.add.graphics()
    drawBox(box, page, MENU_COLORS.PANEL, MENU_COLORS.BORDER, 3, 18)
    this.frame = [dim, box].map((object) => this.own(object).setDepth(DEPTH.OVERLAY))
    this.drawHeader()
    this.drawTabs()
  }

  private drawHeader(): void {
    this.header?.destroy()
    const { header, upright } = this.layout
    this.header = this.own(createMenuHeader(this, header, upright, () => this.closeMenu()))
    this.header.setDepth(DEPTH.OVERLAY + 1)
  }

  private drawTabs(): void {
    for (const button of this.tabButtons) button.destroy()
    this.tabButtons = TABS.map((tab, index) => this.createTab(tab, this.layout.tabs[index]))
  }

  private createTab(
    { label, tab, icon }: (typeof TABS)[number],
    { x, y, width, height }: Area,
  ): Phaser.GameObjects.Container {
    const active = tab === this.activeTab
    const button = this.own(this.add.container(x, y)).setDepth(DEPTH.OVERLAY + 1)

    const back = this.add.graphics()
    drawBox(
      back,
      { x: 0, y: 0, width, height },
      active ? MENU_COLORS.ACTIVE : MENU_COLORS.PANEL,
      active ? MENU_COLORS.GOLD : MENU_COLORS.BORDER,
      active ? 5 : 3,
    )

    // Held upright the tabs are wider, and the picture goes beside the word
    const words = addWords(this, 0, 0, label, this.layout.upright ? 23 : 24).setOrigin(0.5)
    const picture = addIcon(this, 0, 0, icon, 48)
    if (this.layout.upright) {
      const left = Math.round((width - 36 - 5 - words.width) / 2)
      picture.setDisplaySize(32, 32).setPosition(left + 16, height / 2)
      words.setPosition(left + 37 + Math.round(words.width / 2), height / 2)
    } else {
      picture.setPosition(width / 2, 30)
      words.setPosition(width / 2, height - 17)
    }

    const press = this.add.rectangle(width / 2, height / 2, width, height)
    press.setInteractive({ useHandCursor: true })
    press.setData(AROUND_DATA, true).setData(PICKED_DATA, false)
    press.on('pointerdown', () => {
      playSfx(SFX_KEYS.MENU_SELECT)
      this.openTab(tab)
    })
    press.on('pointerover', () => words.setColor('#ffd54f'))
    press.on('pointerout', () => words.setColor('#ffffff'))

    button.add([back, picture, words, press])
    return button
  }

  private openTab(tab: MenuTab): void {
    this.activeTab = tab
    this.bagPicks = newBagPicks()
    this.squadPicks = newSquadPicks()
    this.keys.leaveQuestion()
    this.gearPicks = newGearPicks()
    this.showTab(tab)
    this.drawTabs()
  }

  private createInventoryPanel(): InventoryPanel {
    return new InventoryPanel(this, this.layout.page, this.layout.upright, this.bagPicks, () =>
      this.drawHeader(),
    )
  }

  private createSquadPanel(): SquadPanel {
    return new SquadPanel(this, this.layout.page, this.layout.upright, this.squadPicks)
  }

  private createEquipmentPanel(): EquipmentPanel {
    return new EquipmentPanel(
      this,
      this.layout.page,
      this.layout.upright,
      this.gearPicks,
      () => this.drawHeader(),
      (x, y) => this.keys.moveTo(x, y),
    )
  }

  private showTab(tab: MenuTab): void {
    this.destroyPanels()

    if (tab === 'inventory') {
      this.inventoryPanel = this.createInventoryPanel()
    } else if (tab === 'equipment') {
      this.equipmentPanel = this.createEquipmentPanel()
    } else if (tab === 'squad') {
      this.squadPanel = this.createSquadPanel()
    } else if (tab === 'bestiary') {
      this.bestiaryPanel = new BestiaryPanel(this, 70, PANEL_START_Y)
    } else if (tab === 'quests') {
      this.questLogPanel = new QuestLogPanel(this, 70, PANEL_START_Y)
    } else if (tab === 'badges') {
      this.achievementPanel = new AchievementPanel(this, 70, PANEL_START_Y)
    } else if (tab === 'settings') {
      this.settingsPanel = new SettingsPanel(this, 70, PANEL_START_Y)
    } else if (tab === 'save') {
      this.saveLoadPanel = new SaveLoadPanel(this, 70, PANEL_START_Y, {
        mode: 'save',
        playTime: this.playTime,
        onSelect: (place) => this.playFrom(place),
        onCancel: () => this.openTab('inventory'),
      })
    }
    this.scaleOldPages()
    this.placeOldPage()
  }

  /**
   * The pages not yet redesigned draw straight on the scene, at their places on the old menu. Moving
   * what they add into one container shows them inside the frame, at every screen shape.
   */
  private scaleOldPages(): void {
    const added = this.children.list.filter((object) => !object.getData(FRAME_DATA))
    for (const object of added) this.oldPage.add(object)
  }

  private placeOldPage(): void {
    const { x, y, scale } = this.layout.oldPage
    this.oldPage.setPosition(x, y).setScale(scale)
  }

  private afterStep(): void {
    // A page can add to the scene after a press or an answer from the cloud
    this.scaleOldPages()
    this.keys.update()
  }

  private destroyPanels(): void {
    if (this.inventoryPanel) {
      this.inventoryPanel.destroy()
      this.inventoryPanel = null
    }
    if (this.equipmentPanel) {
      this.equipmentPanel.destroy()
      this.equipmentPanel = null
    }
    if (this.squadPanel) {
      this.squadPanel.destroy()
      this.squadPanel = null
    }
    if (this.bestiaryPanel) {
      this.bestiaryPanel.destroy()
      this.bestiaryPanel = null
    }
    if (this.settingsPanel) {
      this.settingsPanel.destroy()
      this.settingsPanel = null
    }
    if (this.saveLoadPanel) {
      this.saveLoadPanel.destroy()
      this.saveLoadPanel = null
    }
    if (this.questLogPanel) {
      this.questLogPanel.destroy()
      this.questLogPanel = null
    }
    if (this.achievementPanel) {
      this.achievementPanel.destroy()
      this.achievementPanel = null
    }
  }

  /**
   * Goes on from the cloud's save that the player picked. When it went into the slot being played, the
   * game would otherwise write over it with its next automatic save.
   */
  private playFrom(place: SavePlace): void {
    const worldStart = place.slot === getSavePlace().slot && worldStartFrom(place)
    if (!worldStart) return

    this.destroyPanels()
    this.scene.start(SCENE_KEYS.WORLD, worldStart)
  }

  /** Escape goes back a step before it closes the menu. */
  private back(): boolean {
    return Boolean(
      this.inventoryPanel?.back() ||
        this.squadPanel?.back() ||
        this.settingsPanel?.back() ||
        this.saveLoadPanel?.back(),
    )
  }

  private closeMenu(): void {
    playSfx(SFX_KEYS.MENU_CONFIRM)
    this.destroyPanels()

    const worldScene = this.scene.get(SCENE_KEYS.WORLD)
    if (worldScene) {
      this.scene.resume(SCENE_KEYS.WORLD)
    }

    this.scene.stop()
  }

  /** Gives the game back its own size, however the menu was left. */
  private leave(): void {
    this.destroyPanels()
    this.scale.off(Phaser.Scale.Events.RESIZE, this.onScreenResize, this)
    this.events.off(Phaser.Scenes.Events.POST_UPDATE, this.afterStep, this)
    this.header = null
    this.frame = []
    this.tabButtons = []
    if (this.scale.gameSize.width !== GAME_WIDTH) this.resizeGame(GAME_WIDTH, GAME_HEIGHT)
  }
}
