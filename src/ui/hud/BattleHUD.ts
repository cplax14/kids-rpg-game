import Phaser from 'phaser'
import type { BattleCombatant, Ability, InventorySlot, MonsterElement, AbilityCooldown } from '../../models/types'
import { BATTLE_SPIRIT_MAX } from '../../models/constants'
import { atTextSpeed } from '../../systems/SettingsManager'
import { GAME_WIDTH, GAME_HEIGHT, COLORS, TEXT_STYLES, DEPTH } from '../../config'
import { drawElementIndicator, ELEMENT_INDICATORS } from '../../utils/accessibility'
import { wrapWithin } from '../../utils/text'
import { POWER_UPS, TRAY_ROWS, type PowerUpId } from '../../systems/PowerUpSystem'
import { TargetSelector, type TargetArea, type TargetPosition, type TargetChoice } from './TargetSelector'

export type CommandChoice =
  | 'attack'
  | 'ability'
  | 'defend'
  | 'item'
  | 'capture'
  | 'flee'
  | 'power_up'

interface HudElements {
  readonly commandMenu: Phaser.GameObjects.Container
  readonly playerPanel: Phaser.GameObjects.Container
  readonly enemyPanel: Phaser.GameObjects.Container
  readonly messageBox: Phaser.GameObjects.Container
  readonly abilityMenu: Phaser.GameObjects.Container | null
  readonly activeTurnIndicator: Phaser.GameObjects.Container | null
  readonly battleSpiritIndicator: Phaser.GameObjects.Container
}

interface ButtonRef {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

// A wider turn tag over the bottom left monster of a full team would run under the Item list, and
// one over the top right monster would leave the screen.
const TURN_TAG_TEXT_WIDTH = 194

interface ListEntry {
  readonly id: string
  readonly name: string
  readonly canPick: boolean
  readonly isResting?: boolean
  /** Draws what follows the name, given the top left corner of the entry's row. */
  readonly drawDetails: (x: number, y: number) => ReadonlyArray<Phaser.GameObjects.GameObject>
}

interface ListLayout {
  readonly x: number
  readonly columnCount: number
  readonly rowWidth: number
  readonly color: number
  readonly emptyMessage?: string
}

// Lists open between the Ability and Capture buttons, where the second click of a double click would
// pick a row, and the label of the bottom left monster of a full team, which starts at x 787.
const LIST_X = 300

// The tray ends short of the turn tag of the bottom left monster of a full team, which can start at
// x 751, and begins past the Power-ups button, where a double click would pick from it.
const TRAY_X = 318
const TRAY_CELL = 104
const TRAY_WIDTH = TRAY_CELL * 4 + 12
const TRAY_HEIGHT = TRAY_CELL * 2 + 44

const MESSAGE_TOP = 20
/** The message box's usual height, which two lines fit. */
const MESSAGE_HEIGHT = 60
const MESSAGE_BOTTOM = MESSAGE_TOP + MESSAGE_HEIGHT
const TOP_ROW_LABEL_Y = GAME_HEIGHT * 0.35 + 85
const LABEL_HEIGHT = 65
const TOP_ROW_LABEL_BOTTOM = TOP_ROW_LABEL_Y + LABEL_HEIGHT
/** Clear of the borders drawn around the message and the labels. */
const TAG_GAP = 4

export class BattleHUD {
  private scene: Phaser.Scene
  private elements: HudElements
  private onCommand: ((choice: CommandChoice, targetId?: string, abilityId?: string) => void) | null = null
  private messageText!: Phaser.GameObjects.Text
  private messageBackground!: Phaser.GameObjects.Graphics
  private targetSelector: TargetSelector
  private activeCombatantId: string | null = null
  private commandButtonRefs: Map<CommandChoice, ButtonRef> = new Map()
  private defendText: Phaser.GameObjects.Text | null = null
  private highlightGraphics: Phaser.GameObjects.Graphics | null = null
  private highlightTween: Phaser.Tweens.Tween | null = null
  private powerUpButton!: Phaser.GameObjects.Container
  private powerUpButtonBg!: Phaser.GameObjects.Graphics
  /** Puts the message back as it was before the tray's prompt. Set while the tray is open. */
  private closeTray: (() => void) | null = null
  private powerUpsAllowed = false

  constructor(scene: Phaser.Scene) {
    this.scene = scene
    this.targetSelector = new TargetSelector(scene)
    this.elements = {
      commandMenu: this.createCommandMenu(),
      playerPanel: this.createPlayerPanel(),
      enemyPanel: this.createEnemyPanel(),
      messageBox: this.createMessageBox(),
      abilityMenu: null,
      activeTurnIndicator: null,
      battleSpiritIndicator: this.createBattleSpiritIndicator(),
    }
    this.hideAll()
  }

  setCommandCallback(
    callback: (choice: CommandChoice, targetId?: string, abilityId?: string) => void,
  ): void {
    this.onCommand = callback
  }

  /** Defend reads Dodge while the one acting has something to dodge. */
  setDefendLabel(label: 'Defend' | 'Dodge'): void {
    this.defendText?.setText(label)
  }

  showCommandMenu(): void {
    this.elements.commandMenu.setVisible(true)
    this.hideAbilityMenu()
  }

  /** Only a pet can use a power-up, so the button is there on a pet's turn alone. */
  setPowerUpsAllowed(allowed: boolean): void {
    this.powerUpsAllowed = allowed
    this.powerUpButton.setVisible(allowed)
  }

  hideCommandMenu(): void {
    this.elements.commandMenu.setVisible(false)
  }

  showAbilityMenu(
    abilities: ReadonlyArray<Ability>,
    actorMp: number,
    cooldowns: ReadonlyArray<AbilityCooldown> = [],
  ): void {
    // The hero learns ten attacks, and one column of those would cover the names above it or leave
    // the screen.
    const twoColumns = abilities.length > 4
    const costX = twoColumns ? 145 : 270
    const elementX = twoColumns ? 205 : 350

    const entries = abilities.map((ability): ListEntry => {
      const cooldown = cooldowns.find((cd) => cd.abilityId === ability.abilityId)
      const turnsResting = cooldown?.turnsRemaining ?? 0
      const hasMp = actorMp >= ability.mpCost
      return {
        id: ability.abilityId,
        name: ability.name,
        canPick: hasMp && turnsResting <= 0,
        isResting: turnsResting > 0,
        drawDetails: (x, y) => {
          // Element indicator with shape for accessibility
          const element = this.scene.add.graphics()
          drawElementIndicator(element, x + elementX, y + 19, ability.element as MonsterElement, 14)

          return turnsResting > 0
            ? [...this.drawCooldownBadge(x + costX - 20, y + 4, turnsResting), element]
            : [this.drawDetail(x + costX, y, `MP: ${ability.mpCost}`, hasMp ? '#42a5f5' : '#ef5350'), element]
        },
      }
    })

    this.showList('ability', entries, {
      x: LIST_X,
      columnCount: twoColumns ? 2 : 1,
      rowWidth: twoColumns ? 225 : 380,
      color: COLORS.SECONDARY,
    })
  }

  /** Opens the tray of power-ups, with how many of each the bag holds. */
  showPowerUpTray(
    counts: Readonly<Record<PowerUpId, number>>,
    actorName: string,
    notice?: string,
  ): void {
    this.hideAbilityMenu()
    const wasShown = this.elements.messageBox.visible
    const before = this.messageText.text

    const container = this.createListPanel(
      TRAY_X,
      GAME_HEIGHT - 8 - TRAY_HEIGHT,
      TRAY_WIDTH,
      TRAY_HEIGHT,
      COLORS.PRIMARY,
    )

    TRAY_ROWS.forEach((places, row) => {
      // The shorter second row sits between the places of the first.
      const left = 6 + ((TRAY_ROWS[0].length - places.length) * TRAY_CELL) / 2
      places.forEach((id, column) => {
        container.add(
          this.createTrayEntry(left + column * TRAY_CELL, 6 + row * TRAY_CELL, id, counts[id]),
        )
      })
    })

    container.add(this.createBackLink(TRAY_WIDTH / 2, TRAY_HEIGHT - 19))

    this.elements = { ...this.elements, abilityMenu: container }
    this.drawPowerUpButton(true)
    const prompt = Object.values(counts).some((count) => count > 0)
      ? `Pick a power-up for ${actorName}`
      : 'No power-ups yet. Find them in chests and shops.'
    this.messageText.setText(notice ?? prompt)
    this.elements.messageBox.setVisible(true)
    this.closeTray = () => {
      this.messageText.setText(before)
      this.elements.messageBox.setVisible(wasShown)
      this.drawPowerUpButton(false)
    }
  }

  private createTrayEntry(
    x: number,
    y: number,
    id: PowerUpId,
    count: number,
  ): Phaser.GameObjects.Container {
    const entry = this.scene.add.container(x, y)
    const highlight = this.scene.add.graphics()
    const icon = this.scene.add.image(TRAY_CELL / 2, 40, POWER_UPS[id].itemId)
    const name = this.scene.add.text(TRAY_CELL / 2, 86, POWER_UPS[id].name, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
    })
    name.setOrigin(0.5)
    const badge = this.scene.add.graphics()
    badge.fillStyle(0x0b1020, 1)
    badge.fillCircle(TRAY_CELL - 18, 16, 14)
    badge.lineStyle(2, 0xffffff, count > 0 ? 0.9 : 0.4)
    badge.strokeCircle(TRAY_CELL - 18, 16, 14)
    const amount = this.scene.add.text(TRAY_CELL - 18, 16, `x${count}`, {
      ...TEXT_STYLES.SMALL,
      color: count > 0 ? '#ffffff' : '#ef5350',
    })
    amount.setOrigin(0.5)
    entry.add([highlight, icon, name, badge, amount])

    if (count <= 0) {
      icon.setAlpha(0.35)
      name.setAlpha(0.4)
      return entry
    }

    const hitArea = this.scene.add.rectangle(TRAY_CELL / 2, TRAY_CELL / 2, TRAY_CELL, TRAY_CELL)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerover', () => {
      highlight.fillStyle(COLORS.SECONDARY, 0.6).fillRoundedRect(2, 0, TRAY_CELL - 4, 100, 10)
      highlight.lineStyle(3, COLORS.GOLD).strokeRoundedRect(2, 0, TRAY_CELL - 4, 100, 10)
    })
    hitArea.on('pointerout', () => highlight.clear())
    hitArea.on('pointerdown', () => {
      this.hideAbilityMenu()
      this.onCommand?.('power_up', undefined, POWER_UPS[id].itemId)
    })
    entry.add(hitArea)
    return entry
  }

  private drawPowerUpButton(isOpen: boolean, isHovered = false): void {
    this.powerUpButtonBg.clear()
    this.powerUpButtonBg.fillStyle(0x16213e, 0.95).fillRoundedRect(0, 207, 290, 46, 12)
    this.powerUpButtonBg
      .fillStyle(COLORS.SECONDARY, isOpen || isHovered ? 0.9 : 0.6)
      .fillRoundedRect(0, 207, 290, 46, 12)
    this.powerUpButtonBg
      .lineStyle(isOpen ? 4 : 2, isOpen ? COLORS.GOLD : COLORS.PRIMARY)
      .strokeRoundedRect(0, 207, 290, 46, 12)
  }

  private createPowerUpButton(): Phaser.GameObjects.Container {
    const button = this.scene.add.container(0, 0)
    this.powerUpButtonBg = this.scene.add.graphics()
    this.drawPowerUpButton(false)
    const label = this.scene.add.text(145, 230, 'Power-ups', {
      ...TEXT_STYLES.BUTTON,
      fontSize: '20px',
    })
    label.setOrigin(0.5)
    const hitArea = this.scene.add.rectangle(145, 230, 290, 46)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerover', () => this.drawPowerUpButton(this.closeTray !== null, true))
    hitArea.on('pointerout', () => this.drawPowerUpButton(this.closeTray !== null))
    hitArea.on('pointerdown', () => this.onCommand?.('power_up'))
    button.add([this.powerUpButtonBg, label, hitArea])
    button.setVisible(false)
    return button
  }

  hideAbilityMenu(): void {
    const closeTray = this.closeTray
    this.closeTray = null
    closeTray?.()
    if (this.elements.abilityMenu) {
      this.elements.abilityMenu.destroy()
      this.elements = { ...this.elements, abilityMenu: null }
    }
  }

  showCaptureDeviceMenu(devices: ReadonlyArray<InventorySlot>): void {
    const entries = devices.map(({ item, quantity }): ListEntry => ({
      id: item.itemId,
      name: item.name,
      canPick: quantity > 0,
      drawDetails: (x, y) => [
        this.drawDetail(x + 230, y, `${item.useEffect?.magnitude ?? 1.0}x`, '#ffa726'),
        this.drawDetail(x + 310, y, `x${quantity}`, quantity > 0 ? '#ffa726' : '#ef5350'),
      ],
    }))

    this.showList('capture', entries, {
      x: LIST_X,
      columnCount: 1,
      rowWidth: 380,
      color: COLORS.WARNING,
      emptyMessage: 'No capture devices!',
    })
  }

  showItemMenu(items: ReadonlyArray<InventorySlot>): void {
    // A bag can hold 15 kinds of usable item, and one column has room for only four.
    const threeColumns = items.length > 4
    const quantityX = threeColumns ? 140 : 290

    const entries = items.map(({ item, quantity }): ListEntry => ({
      id: item.itemId,
      name: item.name,
      canPick: quantity > 0,
      drawDetails: (x, y) => [
        this.drawDetail(x + quantityX, y, `x${quantity}`, quantity > 0 ? '#66bb6a' : '#ef5350'),
      ],
    }))

    this.showList('item', entries, {
      // Three columns need more room, and only the Item button, which opens this list, must stay clear.
      x: threeColumns ? 170 : LIST_X,
      columnCount: threeColumns ? 3 : 1,
      rowWidth: threeColumns ? 180 : 380,
      color: COLORS.SUCCESS,
      emptyMessage: 'No items to use',
    })
  }

  private createListPanel(
    x: number,
    y: number,
    width: number,
    height: number,
    border: number,
  ): Phaser.GameObjects.Container {
    const container = this.scene.add.container(x, y)
    container.setDepth(DEPTH.UI + 1)
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, width, height, 12)
    bg.lineStyle(2, border)
    bg.strokeRoundedRect(0, 0, width, height, 12)
    container.add(bg)
    return container
  }

  private createBackLink(x: number, y: number): Phaser.GameObjects.Text {
    const back = this.scene.add.text(x, y, '< Back', {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
      color: '#b0bec5',
      padding: { x: 20, y: 5 },
    })
    back.setOrigin(0.5)
    back.setInteractive({ useHandCursor: true })
    back.on('pointerdown', () => {
      this.hideAbilityMenu()
      this.showCommandMenu()
    })
    return back
  }

  /** Opens a list that fills each column from the top, with Back on a row of its own below. */
  private showList(
    choice: 'ability' | 'item' | 'capture',
    entries: ReadonlyArray<ListEntry>,
    { x: menuX, columnCount, rowWidth, color, emptyMessage }: ListLayout,
  ): void {
    this.hideAbilityMenu()

    const rowCount = Math.max(1, Math.ceil(entries.length / columnCount))
    const menuWidth = columnCount * (rowWidth + 10) + 10
    const menuHeight = rowCount * 45 + 38
    const menuY = Math.min(GAME_HEIGHT - 220, GAME_HEIGHT - 8 - menuHeight)

    const container = this.createListPanel(menuX, menuY, menuWidth, menuHeight, color)

    if (entries.length === 0 && emptyMessage) {
      const emptyText = this.scene.add.text(menuWidth / 2, 29, emptyMessage, {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
        color: '#666666',
      })
      emptyText.setOrigin(0.5)
      container.add(emptyText)
    }

    entries.forEach((entry, index) => {
      const x = 10 + Math.floor(index / rowCount) * (rowWidth + 10)
      const y = 10 + (index % rowCount) * 45

      const row = this.scene.add.graphics()
      const drawRow = (fill: number, alpha: number): void => {
        row.clear().fillStyle(fill, alpha).fillRoundedRect(x, y, rowWidth, 38, 8)
      }
      if (entry.isResting) {
        drawRow(0x555555, 0.4)
      } else {
        drawRow(color, 0.3)
      }

      const nameText = this.scene.add.text(x + 10, y + 8, entry.name, {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
      })
      nameText.setAlpha(entry.canPick ? 1.0 : 0.4)
      container.add([row, nameText, ...entry.drawDetails(x, y)])

      if (entry.canPick) {
        const hitArea = this.scene.add.rectangle(x + rowWidth / 2, y + 19, rowWidth, 38)
        hitArea.setInteractive({ useHandCursor: true })
        hitArea.on('pointerdown', () => {
          this.hideAbilityMenu()
          this.onCommand?.(choice, undefined, entry.id)
        })
        hitArea.on('pointerover', () => drawRow(color, 0.6))
        hitArea.on('pointerout', () => drawRow(color, 0.3))
        container.add(hitArea)
      }
    })

    container.add(this.createBackLink(menuWidth / 2, rowCount * 45 + 20))

    this.elements = { ...this.elements, abilityMenu: container }
  }

  private drawDetail(x: number, rowY: number, text: string, color: string): Phaser.GameObjects.Text {
    return this.scene.add.text(x, rowY + 8, text, { ...TEXT_STYLES.SMALL, color })
  }

  private drawCooldownBadge(
    x: number,
    y: number,
    turnsRemaining: number,
  ): ReadonlyArray<Phaser.GameObjects.GameObject> {
    const badge = this.scene.add.graphics()
    badge.fillStyle(0xff6b00, 0.9)
    badge.fillRoundedRect(x, y, 60, 24, 4)

    const turns = this.scene.add.text(x + 30, y + 4, `${turnsRemaining}`, {
      fontFamily: 'Arial Black, Arial, sans-serif',
      fontSize: '14px',
      // White reads at only 3.3 to 1 on the badge's orange.
      color: '#1a1a2e',
    })
    turns.setOrigin(0.5, 0)

    const hourglass = this.scene.add.text(x + 10, y + 4, '\u23F3', { fontSize: '12px' })
    return [badge, turns, hourglass]
  }

  updatePlayerStats(combatants: ReadonlyArray<BattleCombatant>): void {
    this.elements.playerPanel.removeAll(true)
    // Position individual stat labels under each sprite using 2-row layout
    const positions = this.calculateSquadPositions(combatants.length)
    this.buildIndividualStatLabels(this.elements.playerPanel, combatants, positions)
  }

  private calculateSquadPositions(squadCount: number): Array<{ x: number; y: number }> {
    // Match the layout from BattleScene
    const centerX = 950
    const topRowY = TOP_ROW_LABEL_Y  // Below top row sprites (matches BattleScene topRowY)
    const bottomRowY = GAME_HEIGHT * 0.75 + 85  // Below bottom row sprites (matches BattleScene bottomRowY)
    const spacing = 180

    let topRowCount: number
    let bottomRowCount: number

    switch (squadCount) {
      case 1:
        topRowCount = 1
        bottomRowCount = 0
        break
      case 2:
        topRowCount = 2
        bottomRowCount = 0
        break
      case 3:
        topRowCount = 2
        bottomRowCount = 1
        break
      case 4:
        topRowCount = 2
        bottomRowCount = 2
        break
      case 5:
        topRowCount = 3
        bottomRowCount = 2
        break
      case 6:
      default:
        topRowCount = 3
        bottomRowCount = squadCount - 3
        break
    }

    const positions: Array<{ x: number; y: number }> = []

    const topRowStartX = centerX - ((topRowCount - 1) * spacing) / 2
    for (let i = 0; i < topRowCount; i++) {
      positions.push({
        x: topRowStartX + i * spacing,
        y: topRowY,
      })
    }

    if (bottomRowCount > 0) {
      const bottomRowStartX = centerX - ((bottomRowCount - 1) * spacing) / 2
      for (let i = 0; i < bottomRowCount; i++) {
        positions.push({
          x: bottomRowStartX + i * spacing,
          y: bottomRowY,
        })
      }
    }

    return positions
  }

  updateEnemyStats(
    combatants: ReadonlyArray<BattleCombatant>,
    enemyPositions: ReadonlyArray<TargetPosition>,
  ): void {
    this.elements.enemyPanel.removeAll(true)
    this.buildIndividualEnemyLabels(this.elements.enemyPanel, combatants, enemyPositions)
  }

  private buildIndividualEnemyLabels(
    container: Phaser.GameObjects.Container,
    combatants: ReadonlyArray<BattleCombatant>,
    enemyPositions: ReadonlyArray<TargetPosition>,
  ): void {
    const labelWidth = 160
    const labelHeight = 55

    combatants.forEach((c) => {
      const position = enemyPositions.find((p) => p.combatantId === c.combatantId)
      if (!position || c.stats.currentHp <= 0) return

      const x = position.x
      const labelY = position.y + 140 // Below larger sprites

      // Background panel
      const bg = this.scene.add.graphics()
      bg.fillStyle(0x16213e, 0.85)
      bg.fillRoundedRect(x - labelWidth / 2, labelY, labelWidth, labelHeight, 8)
      bg.lineStyle(1, COLORS.PRIMARY, 0.6)
      bg.strokeRoundedRect(x - labelWidth / 2, labelY, labelWidth, labelHeight, 8)
      container.add(bg)

      // Name (centered)
      const { name, isWrapped } = this.drawLabelName(x, labelY, labelWidth, c.name, '#ffffff')
      container.add(name)
      const hpY = labelY + (isWrapped ? 34 : 26)

      // HP bar
      const barWidth = labelWidth - 20
      const hpRatio = c.stats.maxHp > 0 ? c.stats.currentHp / c.stats.maxHp : 0
      const hpColor = hpRatio > 0.5 ? COLORS.HP_GREEN : hpRatio > 0.25 ? COLORS.HP_YELLOW : COLORS.HP_RED

      const hpBg = this.scene.add.graphics()
      hpBg.fillStyle(0x333333, 1)
      hpBg.fillRoundedRect(x - barWidth / 2, hpY, barWidth, 14, 3)
      container.add(hpBg)

      if (hpRatio > 0) {
        const hpFill = this.scene.add.graphics()
        hpFill.fillStyle(hpColor, 1)
        hpFill.fillRoundedRect(x - barWidth / 2, hpY, barWidth * hpRatio, 14, 3)
        container.add(hpFill)
      }

      // HP text with contrast
      const hpText = this.scene.add.text(x, hpY - 1, `${c.stats.currentHp}/${c.stats.maxHp}`, {
        fontFamily: 'Arial, sans-serif',
        fontSize: '14px',
        color: '#ffffff',
        stroke: '#000000',
        strokeThickness: 3,
      })
      hpText.setOrigin(0.5, 0)
      container.add(hpText)
    })
  }

  /** Draws a name at the top of a stat label, on two lines when the label is too narrow for one. */
  private drawLabelName(
    x: number,
    labelY: number,
    labelWidth: number,
    text: string,
    color: string,
  ): { name: Phaser.GameObjects.Text; isWrapped: boolean } {
    const name = this.scene.add.text(x, labelY + 6, text, {
      ...TEXT_STYLES.BODY,
      fontSize: '13px',
      color,
      align: 'center',
      wordWrap: wrapWithin(labelWidth - 4),
    })
    name.setOrigin(0.5, 0)

    // Two lines of name and the bars only fit the label if the name starts higher.
    const isWrapped = name.getWrappedText().length > 1
    if (isWrapped) name.setY(labelY + 3)
    return { name, isWrapped }
  }

  showMessage(text: string): Promise<void> {
    // Another command can end a target choice without a pick, and its prompt stands in this place.
    this.targetSelector.hide()
    this.elements.messageBox.setVisible(true)
    this.messageText.setText(text)
    this.fitMessageBox()

    return new Promise((resolve) => {
      this.scene.time.delayedCall(atTextSpeed(1500), () => {
        resolve()
      })
    })
  }

  hideMessage(): void {
    this.elements.messageBox.setVisible(false)
  }

  showHealNumber(x: number, y: number, amount: number): void {
    const text = this.scene.add.text(x, y, `+${amount}`, {
      fontFamily: 'Arial Black, Arial, sans-serif',
      fontSize: '22px',
      color: '#66bb6a',
      stroke: '#000000',
      strokeThickness: 3,
    })
    text.setOrigin(0.5)
    text.setDepth(DEPTH.UI + 5)

    // Float up slightly while fully visible
    this.scene.tweens.add({
      targets: text,
      y: y - 25,
      duration: 600,
      ease: 'Power1',
    })

    // Then fade out after a delay
    this.scene.tweens.add({
      targets: text,
      y: y - 60,
      alpha: 0,
      delay: 600,
      duration: 800,
      ease: 'Power2',
      onComplete: () => text.destroy(),
    })
  }

  showTargetSelection(
    validTargets: ReadonlyArray<TargetChoice>,
    targetAreas: ReadonlyArray<TargetArea>,
    onSelect: (targetId: string) => void,
    onCancel: () => void,
  ): void {
    // Keep command menu visible so user can click Attack/Ability again for quick targeting
    this.hideAbilityMenu()
    // The prompt naming the target stands in the message's place at the top of the screen.
    this.hideMessage()
    // The target selector's Cancel button takes the Power-ups button's place.
    this.powerUpButton.setVisible(false)
    this.targetSelector.show(validTargets, targetAreas, onSelect, () => {
      this.elements.messageBox.setVisible(true)
      this.powerUpButton.setVisible(this.powerUpsAllowed)
      onCancel()
    })
  }

  hideTargetSelection(): void {
    this.targetSelector.hide()
    this.powerUpButton.setVisible(this.powerUpsAllowed)
  }

  /** @param rise how much higher than usual the picture's head is, which the tag follows */
  showActiveTurnIndicator(combatant: BattleCombatant, x: number, y: number, rise = 0): void {
    this.hideActiveTurnIndicator()

    const container = this.scene.add.container(x, y - 100)
    container.setDepth(DEPTH.UI + 1)

    // "Choose action for" text
    const nameText = this.scene.add.text(0, 18, `${combatant.name}'s turn`, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      backgroundColor: '#16213e',
      padding: { x: 12, y: 8 },
      align: 'center',
      wordWrap: wrapWithin(TURN_TAG_TEXT_WIDTH),
    })
    nameText.setOrigin(0.5, 1)
    // A second line grows up toward the label of the monster above, so it gives up some padding.
    if (nameText.getWrappedText().length > 1) nameText.setPadding(12, 4)
    container.add(nameText)

    // The tag follows a raised head only until it meets what is above it: the message for the top
    // row, the top row's health bars for the lower one. From there it overlaps the head instead.
    const top = container.y + nameText.y - nameText.height
    const ceiling = y > GAME_HEIGHT / 2 ? TOP_ROW_LABEL_BOTTOM : MESSAGE_BOTTOM
    container.y -= Phaser.Math.Clamp(top - ceiling - TAG_GAP, 0, rise)

    // Pulsing arrow pointing down
    const arrow = this.scene.add.graphics()
    arrow.fillStyle(COLORS.WARNING, 1)
    arrow.fillTriangle(0, 30, -10, 15, 10, 15)
    container.add(arrow)

    // Add pulse animation
    this.scene.tweens.add({
      targets: arrow,
      alpha: 0.4,
      duration: 600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    })

    this.elements = { ...this.elements, activeTurnIndicator: container }
    this.activeCombatantId = combatant.combatantId
  }

  hideActiveTurnIndicator(): void {
    if (this.elements.activeTurnIndicator) {
      this.elements.activeTurnIndicator.destroy()
      this.elements = { ...this.elements, activeTurnIndicator: null }
    }
    this.activeCombatantId = null
  }

  getActiveCombatantId(): string | null {
    return this.activeCombatantId
  }

  destroy(): void {
    this.elements.commandMenu.destroy()
    this.elements.playerPanel.destroy()
    this.elements.enemyPanel.destroy()
    this.elements.messageBox.destroy()
    this.elements.battleSpiritIndicator.destroy()
    this.hideAbilityMenu()
    this.hideActiveTurnIndicator()
    this.targetSelector.destroy()
  }

  private hideAll(): void {
    this.elements.commandMenu.setVisible(false)
    this.elements.messageBox.setVisible(false)
  }

  private createCommandMenu(): Phaser.GameObjects.Container {
    const container = this.scene.add.container(20, GAME_HEIGHT - 260)
    container.setDepth(DEPTH.UI)

    // Larger menu background
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, 290, 200, 12)
    bg.lineStyle(2, COLORS.PRIMARY)
    bg.strokeRoundedRect(0, 0, 290, 200, 12)
    container.add(bg)

    const commands: ReadonlyArray<{ label: string; command: CommandChoice }> = [
      { label: 'Attack', command: 'attack' },
      { label: 'Ability', command: 'ability' },
      { label: 'Item', command: 'item' },
      { label: 'Capture', command: 'capture' },
      { label: 'Defend', command: 'defend' },
      { label: 'Flee', command: 'flee' },
    ]

    // Larger buttons with more spacing
    const btnWidth = 125
    const btnHeight = 52
    const btnSpacing = 60

    commands.forEach((cmd, index) => {
      const col = index % 2
      const row = Math.floor(index / 2)
      const x = 15 + col * (btnWidth + 10)
      const y = 12 + row * btnSpacing

      // Store button reference for highlighting
      this.commandButtonRefs.set(cmd.command, {
        x,
        y,
        width: btnWidth,
        height: btnHeight,
      })

      const btnBg = this.scene.add.graphics()
      btnBg.fillStyle(COLORS.SECONDARY, 0.4)
      btnBg.fillRoundedRect(x, y, btnWidth, btnHeight, 8)
      container.add(btnBg)

      const text = this.scene.add.text(x + btnWidth / 2, y + btnHeight / 2, cmd.label, {
        ...TEXT_STYLES.BUTTON,
        fontSize: '20px',
      })
      text.setOrigin(0.5)
      container.add(text)
      if (cmd.command === 'defend') this.defendText = text

      const hitArea = this.scene.add.rectangle(x + btnWidth / 2, y + btnHeight / 2, btnWidth, btnHeight)
      hitArea.setInteractive({ useHandCursor: true })

      hitArea.on('pointerover', () => {
        btnBg.clear()
        btnBg.fillStyle(COLORS.SECONDARY, 0.7)
        btnBg.fillRoundedRect(x, y, btnWidth, btnHeight, 8)
      })
      hitArea.on('pointerout', () => {
        btnBg.clear()
        btnBg.fillStyle(COLORS.SECONDARY, 0.4)
        btnBg.fillRoundedRect(x, y, btnWidth, btnHeight, 8)
      })
      hitArea.on('pointerdown', () => {
        // The tray opens beside these buttons, so one can be clicked while it is open.
        if (this.closeTray) this.hideAbilityMenu()
        this.onCommand?.(cmd.command)
      })

      container.add(hitArea)
    })

    this.powerUpButton = this.createPowerUpButton()
    container.add(this.powerUpButton)

    return container
  }

  private createPlayerPanel(): Phaser.GameObjects.Container {
    const container = this.scene.add.container(0, 0)
    container.setDepth(DEPTH.UI)
    return container
  }

  private createEnemyPanel(): Phaser.GameObjects.Container {
    const container = this.scene.add.container(0, 0)
    container.setDepth(DEPTH.UI)
    return container
  }

  private createMessageBox(): Phaser.GameObjects.Container {
    // Lower down it would cover the turn tags of the top row, which start at y 124 on two lines (a
    // grown pet's rises to this box's foot), and further left the damage numbers that rise over a second wild monster.
    const container = this.scene.add.container(520, MESSAGE_TOP)
    container.setDepth(DEPTH.UI + 10)

    this.messageBackground = this.scene.add.graphics()
    container.add(this.messageBackground)

    this.messageText = this.scene.add.text(265, 0, '', {
      ...TEXT_STYLES.BODY,
      fontSize: '18px',
      wordWrap: { width: 516 },
    })
    this.messageText.setOrigin(0.5)
    container.add(this.messageText)
    this.fitMessageBox()

    return container
  }

  /**
   * Draws the box around the message. Two lines fit its usual height. A victory message that names
   * finds can take five, which reach lower than a turn tag of the top row, but no tag is up by then.
   */
  private fitMessageBox(): void {
    const height = Math.max(MESSAGE_HEIGHT, this.messageText.height + 18)
    this.messageBackground
      .clear()
      .fillStyle(0x16213e, 0.95)
      .fillRoundedRect(0, 0, 530, height, 12)
      .lineStyle(2, COLORS.PRIMARY)
      .strokeRoundedRect(0, 0, 530, height, 12)
    this.messageText.setY(height / 2)
  }

  private buildStatPanel(
    container: Phaser.GameObjects.Container,
    combatants: ReadonlyArray<BattleCombatant>,
    startX: number,
    startY: number,
  ): void {
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.9)
    bg.fillRoundedRect(startX, startY, 300, combatants.length * 50 + 10, 10)
    bg.lineStyle(1, COLORS.PRIMARY, 0.5)
    bg.strokeRoundedRect(startX, startY, 300, combatants.length * 50 + 10, 10)
    container.add(bg)

    combatants.forEach((c, i) => {
      const y = startY + 10 + i * 50
      const isDead = c.stats.currentHp <= 0

      // Name
      const name = this.scene.add.text(startX + 10, y, c.name, {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
        color: isDead ? '#ef5350' : '#ffffff',
      })
      container.add(name)

      // HP bar
      const hpRatio = c.stats.maxHp > 0 ? c.stats.currentHp / c.stats.maxHp : 0
      const hpColor = hpRatio > 0.5 ? COLORS.HP_GREEN : hpRatio > 0.25 ? COLORS.HP_YELLOW : COLORS.HP_RED

      const hpBg = this.scene.add.graphics()
      hpBg.fillStyle(0x333333, 1)
      hpBg.fillRoundedRect(startX + 10, y + 20, 180, 10, 3)
      container.add(hpBg)

      if (hpRatio > 0) {
        const hpFill = this.scene.add.graphics()
        hpFill.fillStyle(hpColor, 1)
        hpFill.fillRoundedRect(startX + 10, y + 20, 180 * hpRatio, 10, 3)
        container.add(hpFill)
      }

      const hpText = this.scene.add.text(
        startX + 200,
        y + 18,
        `${c.stats.currentHp}/${c.stats.maxHp}`,
        { ...TEXT_STYLES.SMALL, fontSize: '12px' },
      )
      container.add(hpText)

      // MP bar
      const mpRatio = c.stats.maxMp > 0 ? c.stats.currentMp / c.stats.maxMp : 0
      const mpBg = this.scene.add.graphics()
      mpBg.fillStyle(0x333333, 1)
      mpBg.fillRoundedRect(startX + 10, y + 33, 180, 6, 2)
      container.add(mpBg)

      if (mpRatio > 0) {
        const mpFill = this.scene.add.graphics()
        mpFill.fillStyle(COLORS.MP_BLUE, 1)
        mpFill.fillRoundedRect(startX + 10, y + 33, 180 * mpRatio, 6, 2)
        container.add(mpFill)
      }
    })
  }

  private buildIndividualStatLabels(
    container: Phaser.GameObjects.Container,
    combatants: ReadonlyArray<BattleCombatant>,
    positions: ReadonlyArray<{ x: number; y: number }>,
  ): void {
    const labelWidth = 145
    const labelHeight = LABEL_HEIGHT

    combatants.forEach((c, index) => {
      const { x, y: labelY } = positions[index]
      const isDead = c.stats.currentHp <= 0

      // Background panel for this character's stats
      const bg = this.scene.add.graphics()
      bg.fillStyle(0x16213e, 0.85)
      bg.fillRoundedRect(x - labelWidth / 2, labelY, labelWidth, labelHeight, 8)
      bg.lineStyle(1, isDead ? COLORS.HP_RED : COLORS.PRIMARY, 0.6)
      bg.strokeRoundedRect(x - labelWidth / 2, labelY, labelWidth, labelHeight, 8)
      container.add(bg)

      // Name (centered)
      const nameColor = isDead ? '#ef5350' : '#ffffff'
      const { name, isWrapped } = this.drawLabelName(x, labelY, labelWidth, c.name, nameColor)
      container.add(name)
      const hpY = labelY + (isWrapped ? 34 : 26)
      const mpY = labelY + (isWrapped ? 52 : 48)

      // HP bar
      const barWidth = labelWidth - 20
      const hpRatio = c.stats.maxHp > 0 ? c.stats.currentHp / c.stats.maxHp : 0
      const hpColor = hpRatio > 0.5 ? COLORS.HP_GREEN : hpRatio > 0.25 ? COLORS.HP_YELLOW : COLORS.HP_RED

      const hpBg = this.scene.add.graphics()
      hpBg.fillStyle(0x333333, 1)
      hpBg.fillRoundedRect(x - barWidth / 2, hpY, barWidth, 14, 3)
      container.add(hpBg)

      if (hpRatio > 0) {
        const hpFill = this.scene.add.graphics()
        hpFill.fillStyle(hpColor, 1)
        hpFill.fillRoundedRect(x - barWidth / 2, hpY, barWidth * hpRatio, 14, 3)
        container.add(hpFill)
      }

      // HP text with better contrast
      const hpText = this.scene.add.text(x, hpY - 1, `${c.stats.currentHp}/${c.stats.maxHp}`, {
        fontFamily: 'Arial, sans-serif',
        fontSize: '14px',
        color: '#ffffff',
        stroke: '#000000',
        strokeThickness: 3,
      })
      hpText.setOrigin(0.5, 0)
      container.add(hpText)

      // MP bar (smaller)
      const mpRatio = c.stats.maxMp > 0 ? c.stats.currentMp / c.stats.maxMp : 0
      const mpBg = this.scene.add.graphics()
      mpBg.fillStyle(0x333333, 1)
      mpBg.fillRoundedRect(x - barWidth / 2, mpY, barWidth, 8, 2)
      container.add(mpBg)

      if (mpRatio > 0) {
        const mpFill = this.scene.add.graphics()
        mpFill.fillStyle(COLORS.MP_BLUE, 1)
        mpFill.fillRoundedRect(x - barWidth / 2, mpY, barWidth * mpRatio, 8, 2)
        container.add(mpFill)
      }
    })
  }

  private buildEnemyStatPanel(
    container: Phaser.GameObjects.Container,
    combatants: ReadonlyArray<BattleCombatant>,
    startX: number,
    startY: number,
  ): void {
    combatants.forEach((c, i) => {
      if (c.stats.currentHp <= 0) return

      const y = startY + i * 40

      const name = this.scene.add.text(startX, y, c.name, {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
      })
      container.add(name)

      const hpRatio = c.stats.maxHp > 0 ? c.stats.currentHp / c.stats.maxHp : 0
      const hpColor = hpRatio > 0.5 ? COLORS.HP_GREEN : hpRatio > 0.25 ? COLORS.HP_YELLOW : COLORS.HP_RED

      const hpBg = this.scene.add.graphics()
      hpBg.fillStyle(0x333333, 1)
      hpBg.fillRoundedRect(startX, y + 20, 150, 8, 3)
      container.add(hpBg)

      if (hpRatio > 0) {
        const hpFill = this.scene.add.graphics()
        hpFill.fillStyle(hpColor, 1)
        hpFill.fillRoundedRect(startX, y + 20, 150 * hpRatio, 8, 3)
        container.add(hpFill)
      }
    })
  }

  /**
   * Highlight a command button with a pulsing glow effect
   * Used for tutorial guidance (e.g., highlighting Capture button)
   */
  highlightButton(command: CommandChoice): void {
    this.clearHighlight()

    const buttonRef = this.commandButtonRefs.get(command)
    if (!buttonRef) return

    // Get command menu position
    const menuX = this.elements.commandMenu.x
    const menuY = this.elements.commandMenu.y

    // Create highlight graphics
    this.highlightGraphics = this.scene.add.graphics()
    this.highlightGraphics.setDepth(DEPTH.UI + 5)

    const { x, y, width, height } = buttonRef
    const padding = 6

    // Draw initial highlight
    const drawHighlight = (alpha: number, scale: number): void => {
      if (!this.highlightGraphics) return
      this.highlightGraphics.clear()

      // Outer glow
      this.highlightGraphics.lineStyle(4 * scale, COLORS.GOLD, alpha * 0.6)
      this.highlightGraphics.strokeRoundedRect(
        menuX + x - padding * scale,
        menuY + y - padding * scale,
        width + padding * 2 * scale,
        height + padding * 2 * scale,
        12,
      )

      // Inner glow
      this.highlightGraphics.lineStyle(2, COLORS.WARNING, alpha)
      this.highlightGraphics.strokeRoundedRect(
        menuX + x - padding / 2,
        menuY + y - padding / 2,
        width + padding,
        height + padding,
        10,
      )
    }

    drawHighlight(1, 1)

    // Create pulsing animation
    const pulseObj = { alpha: 1, scale: 1 }
    this.highlightTween = this.scene.tweens.add({
      targets: pulseObj,
      alpha: 0.5,
      scale: 1.2,
      duration: 600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
      onUpdate: () => drawHighlight(pulseObj.alpha, pulseObj.scale),
    })
  }

  /**
   * Remove the button highlight effect
   */
  clearHighlight(): void {
    if (this.highlightTween) {
      this.highlightTween.stop()
      this.highlightTween = null
    }
    if (this.highlightGraphics) {
      this.highlightGraphics.destroy()
      this.highlightGraphics = null
    }
  }

  /**
   * Get the screen position of a command button center
   * Used for positioning tooltips near buttons
   */
  getButtonPosition(command: CommandChoice): { x: number; y: number } | null {
    const buttonRef = this.commandButtonRefs.get(command)
    if (!buttonRef) return null

    const menuX = this.elements.commandMenu.x
    const menuY = this.elements.commandMenu.y

    return {
      x: menuX + buttonRef.x + buttonRef.width / 2,
      y: menuY + buttonRef.y + buttonRef.height / 2,
    }
  }

  private getElementColor(element: string): number {
    const colors: Record<string, number> = {
      fire: 0xef5350,
      water: 0x42a5f5,
      earth: 0x8d6e63,
      wind: 0x66bb6a,
      light: 0xffd54f,
      dark: 0x7e57c2,
      neutral: 0xbdbdbd,
    }
    return colors[element] ?? 0xbdbdbd
  }

  /**
   * Create the Battle Spirit indicator (glowing crystal that fills each round).
   * Shows at top-left of the screen.
   */
  private createBattleSpiritIndicator(): Phaser.GameObjects.Container {
    const container = this.scene.add.container(GAME_WIDTH - 220, 20)
    container.setDepth(DEPTH.UI)

    // Background panel
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.9)
    bg.fillRoundedRect(0, 0, 200, 60, 10)
    bg.lineStyle(2, COLORS.GOLD, 0.8)
    bg.strokeRoundedRect(0, 0, 200, 60, 10)
    container.add(bg)

    // "Battle Spirit" label
    const label = this.scene.add.text(100, 8, 'Battle Spirit', {
      ...TEXT_STYLES.SMALL,
      fontSize: '12px',
      color: '#ffd700',
    })
    label.setOrigin(0.5, 0)
    container.add(label)

    // Crystal gems (5 segments representing spirit levels 1-5)
    const gemStartX = 22
    const gemY = 38
    const gemSpacing = 35
    const gemRadius = 12

    for (let i = 0; i < BATTLE_SPIRIT_MAX; i++) {
      const x = gemStartX + i * gemSpacing

      // Empty gem background
      const gemBg = this.scene.add.graphics()
      gemBg.fillStyle(0x333333, 0.8)
      gemBg.fillCircle(x, gemY, gemRadius)
      gemBg.lineStyle(2, 0x666666, 0.6)
      gemBg.strokeCircle(x, gemY, gemRadius)
      container.add(gemBg)
    }

    return container
  }

  /**
   * Update the Battle Spirit indicator to show the current level.
   * @param level Current spirit level (0-5)
   * @param animate Whether to animate the new gem lighting up
   */
  updateBattleSpirit(level: number, animate: boolean = false): void {
    const container = this.elements.battleSpiritIndicator

    // Remove old filled gems (keeping background and label)
    const toRemove = container.list.filter(
      (obj) => obj.name === 'spiritGem',
    )
    toRemove.forEach((obj) => obj.destroy())

    const gemStartX = 22
    const gemY = 38
    const gemSpacing = 35
    const gemRadius = 12

    // Draw filled gems for current spirit level
    for (let i = 0; i < level && i < BATTLE_SPIRIT_MAX; i++) {
      const x = gemStartX + i * gemSpacing

      const gem = this.scene.add.graphics()
      gem.name = 'spiritGem'

      // Gradient-like effect with multiple fills
      gem.fillStyle(0xff6b00, 1) // Orange core
      gem.fillCircle(x, gemY, gemRadius - 2)
      gem.fillStyle(0xffd700, 0.8) // Golden highlight
      gem.fillCircle(x - 3, gemY - 3, 4)

      // Glow effect
      gem.fillStyle(0xffa500, 0.3)
      gem.fillCircle(x, gemY, gemRadius + 3)

      container.add(gem)

      // Animate the newest gem
      if (animate && i === level - 1) {
        gem.setAlpha(0)
        gem.setScale(0.5)
        this.scene.tweens.add({
          targets: gem,
          alpha: 1,
          scaleX: 1,
          scaleY: 1,
          duration: 400,
          ease: 'Back.easeOut',
        })

        // Add pulse effect to the new gem
        this.scene.tweens.add({
          targets: gem,
          scaleX: 1.2,
          scaleY: 1.2,
          duration: 200,
          delay: 400,
          yoyo: true,
          ease: 'Sine.easeInOut',
        })
      }
    }
  }

  /**
   * Show a floating message when Battle Spirit increases.
   * @param level The new spirit level
   */
  showSpiritIncrease(level: number): void {
    const bonusPercent = level * 8
    const text = this.scene.add.text(GAME_WIDTH - 120, 70, `+${bonusPercent}% Power!`, {
      fontFamily: 'Arial Black, Arial, sans-serif',
      fontSize: '16px',
      color: '#ffd700',
      stroke: '#000000',
      strokeThickness: 3,
    })
    text.setOrigin(0.5)
    text.setDepth(DEPTH.UI + 5)

    // Float up and fade out
    this.scene.tweens.add({
      targets: text,
      y: 40,
      alpha: 0,
      duration: 1500,
      ease: 'Power2',
      onComplete: () => text.destroy(),
    })
  }
}
