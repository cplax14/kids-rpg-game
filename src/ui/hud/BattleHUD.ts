import Phaser from 'phaser'
import type { BattleCombatant, Ability, InventorySlot, MonsterElement, AbilityCooldown } from '../../models/types'
import { BATTLE_SPIRIT_MAX } from '../../models/constants'
import { GAME_WIDTH, GAME_HEIGHT, COLORS, TEXT_STYLES, DEPTH } from '../../config'
import { drawElementIndicator, ELEMENT_INDICATORS } from '../../utils/accessibility'
import { wholePixelCenter, wrapWithin } from '../../utils/text'
import { TargetSelector, type TargetPosition } from './TargetSelector'

export type CommandChoice = 'attack' | 'ability' | 'defend' | 'item' | 'capture' | 'flee'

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

export class BattleHUD {
  private scene: Phaser.Scene
  private elements: HudElements
  private onCommand: ((choice: CommandChoice, targetId?: string, abilityId?: string) => void) | null = null
  private messageText!: Phaser.GameObjects.Text
  private targetSelector: TargetSelector
  private activeCombatantId: string | null = null
  private commandButtonRefs: Map<CommandChoice, ButtonRef> = new Map()
  private highlightGraphics: Phaser.GameObjects.Graphics | null = null
  private highlightTween: Phaser.Tweens.Tween | null = null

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

  showCommandMenu(): void {
    this.elements.commandMenu.setVisible(true)
    this.hideAbilityMenu()
  }

  hideCommandMenu(): void {
    this.elements.commandMenu.setVisible(false)
  }

  showAbilityMenu(
    abilities: ReadonlyArray<Ability>,
    actorMp: number,
    cooldowns: ReadonlyArray<AbilityCooldown> = [],
  ): void {
    this.hideAbilityMenu()

    // The hero learns ten attacks, and one column of those would cover the names above it or leave
    // the screen.
    const twoColumns = abilities.length > 4
    const rowCount = twoColumns ? Math.ceil(abilities.length / 2) : abilities.length
    const rowWidth = twoColumns ? 225 : 380
    const costX = twoColumns ? 145 : 270
    const elementX = twoColumns ? 205 : 350
    const menuWidth = twoColumns ? 480 : 400
    const menuHeight = rowCount * 45 + 38

    // Two columns fill the gap between the Ability button, where the second click of a double
    // click would pick an attack, and the bottom left monster of a full team.
    const menuX = twoColumns ? 300 : GAME_WIDTH / 2 - 200
    const menuY = Math.min(GAME_HEIGHT - 220, GAME_HEIGHT - 8 - menuHeight)

    const container = this.scene.add.container(menuX, menuY)
    container.setDepth(DEPTH.UI + 1)

    // Background
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, menuWidth, menuHeight, 12)
    bg.lineStyle(2, COLORS.SECONDARY)
    bg.strokeRoundedRect(0, 0, menuWidth, menuHeight, 12)
    container.add(bg)

    abilities.forEach((ability, index) => {
      const x = 10 + Math.floor(index / rowCount) * (rowWidth + 10)
      const y = 10 + (index % rowCount) * 45
      const cooldown = cooldowns.find((cd) => cd.abilityId === ability.abilityId)
      const isOnCooldown = cooldown && cooldown.turnsRemaining > 0
      const hasMp = actorMp >= ability.mpCost
      const canUse = hasMp && !isOnCooldown
      const alpha = canUse ? 1.0 : 0.4

      const btn = this.scene.add.graphics()
      // Use different background color for cooldown abilities
      if (isOnCooldown) {
        btn.fillStyle(0x555555, 0.4)
      } else {
        btn.fillStyle(COLORS.SECONDARY, 0.3)
      }
      btn.fillRoundedRect(x, y, rowWidth, 38, 8)
      container.add(btn)

      const nameText = this.scene.add.text(x + 10, y + 8, ability.name, {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
      })
      nameText.setAlpha(alpha)
      container.add(nameText)

      // Show cooldown badge or MP cost
      if (isOnCooldown) {
        // Cooldown badge with turns remaining
        const cdBadge = this.scene.add.graphics()
        cdBadge.fillStyle(0xff6b00, 0.9)
        cdBadge.fillRoundedRect(x + costX - 20, y + 4, 60, 24, 4)
        container.add(cdBadge)

        const cdText = this.scene.add.text(x + costX + 10, y + 8, `${cooldown!.turnsRemaining}`, {
          fontFamily: 'Arial Black, Arial, sans-serif',
          fontSize: '14px',
          color: '#ffffff',
        })
        cdText.setOrigin(0.5, 0)
        container.add(cdText)

        // Show hourglass icon or "CD" label
        const cdLabel = this.scene.add.text(x + costX - 10, y + 8, '\u23F3', {
          fontSize: '12px',
        })
        container.add(cdLabel)
      } else {
        const mpText = this.scene.add.text(x + costX, y + 8, `MP: ${ability.mpCost}`, {
          ...TEXT_STYLES.SMALL,
          color: hasMp ? '#42a5f5' : '#ef5350',
        })
        container.add(mpText)
      }

      // Element indicator with shape for accessibility
      const elemIndicator = this.scene.add.graphics()
      drawElementIndicator(elemIndicator, x + elementX, y + 19, ability.element as MonsterElement, 14)
      container.add(elemIndicator)

      if (canUse) {
        const hitArea = this.scene.add.rectangle(x + rowWidth / 2, y + 19, rowWidth, 38)
        hitArea.setInteractive({ useHandCursor: true })
        hitArea.on('pointerdown', () => {
          this.onCommand?.('ability', undefined, ability.abilityId)
        })
        hitArea.on('pointerover', () => btn.clear().fillStyle(COLORS.SECONDARY, 0.6).fillRoundedRect(x, y, rowWidth, 38, 8))
        hitArea.on('pointerout', () => btn.clear().fillStyle(COLORS.SECONDARY, 0.3).fillRoundedRect(x, y, rowWidth, 38, 8))
        container.add(hitArea)
      }
    })

    // Back button
    const backText = this.scene.add.text(menuWidth / 2, rowCount * 45 + 20, '< Back', {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
      color: '#b0bec5',
      padding: { x: 20, y: 5 },
    })
    backText.setOrigin(0.5)
    backText.setInteractive({ useHandCursor: true })
    backText.on('pointerdown', () => {
      this.hideAbilityMenu()
      this.showCommandMenu()
    })
    container.add(backText)

    this.elements = { ...this.elements, abilityMenu: container }
  }

  hideAbilityMenu(): void {
    if (this.elements.abilityMenu) {
      this.elements.abilityMenu.destroy()
      this.elements = { ...this.elements, abilityMenu: null }
    }
  }

  showCaptureDeviceMenu(devices: ReadonlyArray<InventorySlot>): void {
    this.hideAbilityMenu()

    const container = this.scene.add.container(GAME_WIDTH / 2 - 200, GAME_HEIGHT - 220)
    container.setDepth(DEPTH.UI + 1)

    const menuHeight = Math.max(devices.length, 1) * 45 + 20
    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, 400, menuHeight, 12)
    bg.lineStyle(2, COLORS.WARNING)
    bg.strokeRoundedRect(0, 0, 400, menuHeight, 12)
    container.add(bg)

    if (devices.length === 0) {
      const emptyText = this.scene.add.text(200, menuHeight / 2, 'No capture devices!', {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
        color: '#666666',
      })
      emptyText.setOrigin(0.5)
      container.add(emptyText)
    } else {
      devices.forEach((slot, index) => {
        const y = 10 + index * 45
        const hasQty = slot.quantity > 0

        const btn = this.scene.add.graphics()
        btn.fillStyle(COLORS.WARNING, 0.3)
        btn.fillRoundedRect(10, y, 380, 38, 8)
        container.add(btn)

        const nameText = this.scene.add.text(20, y + 8, slot.item.name, {
          ...TEXT_STYLES.BODY,
          fontSize: '16px',
        })
        nameText.setAlpha(hasQty ? 1.0 : 0.4)
        container.add(nameText)

        // Show capture rate modifier
        const multiplier = slot.item.useEffect?.magnitude ?? 1.0
        const modText = this.scene.add.text(240, y + 8, `${multiplier}x`, {
          ...TEXT_STYLES.SMALL,
          color: '#ffa726',
        })
        container.add(modText)

        const qtyText = this.scene.add.text(320, y + 8, `x${slot.quantity}`, {
          ...TEXT_STYLES.SMALL,
          color: hasQty ? '#ffa726' : '#ef5350',
        })
        container.add(qtyText)

        if (hasQty) {
          const hitArea = this.scene.add.rectangle(200, y + 19, 380, 38)
          hitArea.setInteractive({ useHandCursor: true })
          hitArea.on('pointerdown', () => {
            this.onCommand?.('capture', undefined, slot.item.itemId)
          })
          hitArea.on('pointerover', () => btn.clear().fillStyle(COLORS.WARNING, 0.6).fillRoundedRect(10, y, 380, 38, 8))
          hitArea.on('pointerout', () => btn.clear().fillStyle(COLORS.WARNING, 0.3).fillRoundedRect(10, y, 380, 38, 8))
          container.add(hitArea)
        }
      })
    }

    // Back button
    const backY = Math.max(devices.length, 1) * 45 + 10
    const backText = this.scene.add.text(200, backY - 15, '< Back', {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
      color: '#b0bec5',
    })
    backText.setOrigin(0.5)
    backText.setInteractive({ useHandCursor: true })
    backText.on('pointerdown', () => {
      this.hideAbilityMenu()
      this.showCommandMenu()
    })
    container.add(backText)

    this.elements = { ...this.elements, abilityMenu: container }
  }

  showItemMenu(items: ReadonlyArray<InventorySlot>): void {
    this.hideAbilityMenu()

    // A bag can hold 15 kinds of usable item, and one column has room for only four.
    const columnCount = items.length > 4 ? 3 : 1
    const rowCount = Math.max(1, Math.ceil(items.length / columnCount))
    const rowWidth = columnCount === 3 ? 180 : 380
    const quantityX = columnCount === 3 ? 140 : 290
    const menuWidth = columnCount * (rowWidth + 10) + 10
    const menuHeight = rowCount * 45 + 38

    // Three columns fill the gap between the Item button, where the second click of a double click
    // would use an item, and the turn tag of the bottom left monster of a full team.
    const menuX = columnCount === 3 ? 170 : GAME_WIDTH / 2 - 200
    const menuY = Math.min(GAME_HEIGHT - 220, GAME_HEIGHT - 8 - menuHeight)

    const container = this.scene.add.container(menuX, menuY)
    container.setDepth(DEPTH.UI + 1)

    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, menuWidth, menuHeight, 12)
    bg.lineStyle(2, COLORS.SUCCESS)
    bg.strokeRoundedRect(0, 0, menuWidth, menuHeight, 12)
    container.add(bg)

    if (items.length === 0) {
      const emptyText = this.scene.add.text(menuWidth / 2, 29, 'No items to use', {
        ...TEXT_STYLES.BODY,
        fontSize: '16px',
        color: '#666666',
      })
      emptyText.setOrigin(0.5)
      container.add(emptyText)
    } else {
      items.forEach((slot, index) => {
        const x = 10 + Math.floor(index / rowCount) * (rowWidth + 10)
        const y = 10 + (index % rowCount) * 45
        const hasQty = slot.quantity > 0

        const btn = this.scene.add.graphics()
        btn.fillStyle(COLORS.SUCCESS, 0.3)
        btn.fillRoundedRect(x, y, rowWidth, 38, 8)
        container.add(btn)

        const nameText = this.scene.add.text(x + 10, y + 8, slot.item.name, {
          ...TEXT_STYLES.BODY,
          fontSize: '16px',
        })
        nameText.setAlpha(hasQty ? 1.0 : 0.4)
        container.add(nameText)

        const qtyText = this.scene.add.text(x + quantityX, y + 8, `x${slot.quantity}`, {
          ...TEXT_STYLES.SMALL,
          color: hasQty ? '#66bb6a' : '#ef5350',
        })
        container.add(qtyText)

        if (hasQty) {
          const hitArea = this.scene.add.rectangle(x + rowWidth / 2, y + 19, rowWidth, 38)
          hitArea.setInteractive({ useHandCursor: true })
          hitArea.on('pointerdown', () => {
            this.onCommand?.('item', undefined, slot.item.itemId)
          })
          hitArea.on('pointerover', () => btn.clear().fillStyle(COLORS.SUCCESS, 0.6).fillRoundedRect(x, y, rowWidth, 38, 8))
          hitArea.on('pointerout', () => btn.clear().fillStyle(COLORS.SUCCESS, 0.3).fillRoundedRect(x, y, rowWidth, 38, 8))
          container.add(hitArea)
        }
      })
    }

    // Back button
    const backText = this.scene.add.text(menuWidth / 2, rowCount * 45 + 20, '< Back', {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
      color: '#b0bec5',
      padding: { x: 20, y: 5 },
    })
    backText.setOrigin(0.5)
    backText.setInteractive({ useHandCursor: true })
    backText.on('pointerdown', () => {
      this.hideAbilityMenu()
      this.showCommandMenu()
    })
    container.add(backText)

    this.elements = { ...this.elements, abilityMenu: container }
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
    const topRowY = GAME_HEIGHT * 0.35 + 85  // Below top row sprites (matches BattleScene topRowY)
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
    if (isWrapped) name.setPosition(wholePixelCenter(x, name.width), labelY + 3)
    return { name, isWrapped }
  }

  showMessage(text: string): Promise<void> {
    this.elements.messageBox.setVisible(true)
    this.messageText.setText(text)

    return new Promise((resolve) => {
      this.scene.time.delayedCall(1500, () => {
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
    validTargets: ReadonlyArray<BattleCombatant>,
    targetPositions: ReadonlyArray<TargetPosition>,
    onSelect: (targetId: string) => void,
    onCancel: () => void,
  ): void {
    // Keep command menu visible so user can click Attack/Ability again for quick targeting
    this.hideAbilityMenu()
    this.targetSelector.show(validTargets, targetPositions, onSelect, onCancel)
  }

  hideTargetSelection(): void {
    this.targetSelector.hide()
  }

  showActiveTurnIndicator(combatant: BattleCombatant, x: number, y: number): void {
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
        this.onCommand?.(cmd.command)
      })

      container.add(hitArea)
    })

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
    // Position just below the Battle Spirit container in upper right
    const container = this.scene.add.container(GAME_WIDTH - 620, 90)
    container.setDepth(DEPTH.UI + 10)

    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(0, 0, 600, 60, 12)
    bg.lineStyle(2, COLORS.PRIMARY)
    bg.strokeRoundedRect(0, 0, 600, 60, 12)
    container.add(bg)

    this.messageText = this.scene.add.text(300, 30, '', {
      ...TEXT_STYLES.BODY,
      fontSize: '18px',
      wordWrap: { width: 580 },
    })
    this.messageText.setOrigin(0.5)
    container.add(this.messageText)

    return container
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
    const labelHeight = 65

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
