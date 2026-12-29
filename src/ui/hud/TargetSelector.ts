import Phaser from 'phaser'
import type { BattleCombatant } from '../../models/types'
import { COLORS, TEXT_STYLES, DEPTH } from '../../config'

export interface TargetPosition {
  readonly combatantId: string
  readonly x: number
  readonly y: number
}

/** The square that chooses a target when clicked. The target's mark is in its middle. */
export interface TargetArea extends TargetPosition {
  readonly size: number
  /** Radius of the mark, when the thing to pick is larger than a fighter's mark */
  readonly radius?: number
}

/** A fighter, or something else in the fight that an attack can be aimed at. */
export type TargetChoice = Pick<BattleCombatant, 'combatantId' | 'name'>

export class TargetSelector {
  private scene: Phaser.Scene
  private container: Phaser.GameObjects.Container | null = null
  private targetIndicators: Map<string, Phaser.GameObjects.Graphics> = new Map()
  private selectedIndex: number = 0
  private validTargets: ReadonlyArray<TargetChoice> = []
  private targetAreas: ReadonlyArray<TargetArea> = []
  private onSelectCallback: ((targetId: string) => void) | null = null
  private onCancelCallback: (() => void) | null = null
  private keyboardEnabled: boolean = false
  private instructionText: Phaser.GameObjects.Text | null = null
  private cancelButton: Phaser.GameObjects.Container | null = null

  constructor(scene: Phaser.Scene) {
    this.scene = scene
  }

  show(
    validTargets: ReadonlyArray<TargetChoice>,
    targetAreas: ReadonlyArray<TargetArea>,
    onSelect: (targetId: string) => void,
    onCancel: () => void,
  ): void {
    this.hide()

    this.validTargets = validTargets
    this.targetAreas = targetAreas
    this.onSelectCallback = onSelect
    this.onCancelCallback = onCancel
    this.selectedIndex = 0

    if (validTargets.length === 0) {
      onCancel()
      return
    }

    this.container = this.scene.add.container(0, 0)
    this.container.setDepth(DEPTH.UI + 2)

    // Create selection indicators for each target
    this.createTargetIndicators()

    // Create instruction text
    this.createInstructionText()

    // Create cancel button
    this.createCancelButton()

    // Enable keyboard controls
    this.enableKeyboardControls()

    // Highlight the first target
    this.highlightTarget(this.selectedIndex)
  }

  hide(): void {
    this.disableKeyboardControls()

    if (this.container) {
      this.container.destroy()
      this.container = null
    }

    this.targetIndicators.clear()
    this.instructionText = null
    this.cancelButton = null
    this.validTargets = []
    this.targetAreas = []
    this.onSelectCallback = null
    this.onCancelCallback = null
  }

  destroy(): void {
    this.hide()
  }

  private createTargetIndicators(): void {
    this.validTargets.forEach((target, index) => {
      const area = this.targetAreas.find((a) => a.combatantId === target.combatantId)
      if (!area) return

      // Create indicator graphics
      const indicator = this.scene.add.graphics()
      indicator.setDepth(DEPTH.UI + 2)
      this.targetIndicators.set(target.combatantId, indicator)
      this.container?.add(indicator)

      // Create clickable area
      const hitArea = this.scene.add.rectangle(area.x, area.y, area.size, area.size)
      hitArea.setInteractive({ useHandCursor: true })

      hitArea.on('pointerover', () => {
        this.selectedIndex = index
        this.highlightTarget(index)
      })

      hitArea.on('pointerdown', () => {
        // A tap is reported before the pointerover it causes, so the mark may still be elsewhere.
        this.selectedIndex = index
        this.confirmSelection()
      })

      this.container?.add(hitArea)

      // Draw initial indicator (unselected)
      this.drawIndicator(indicator, area, false)
    })
  }

  private drawIndicator(
    graphics: Phaser.GameObjects.Graphics,
    { x, y, radius = 50 }: TargetArea,
    isSelected: boolean,
  ): void {
    graphics.clear()

    if (isSelected) {
      // Selected: bright pulsing ring
      graphics.lineStyle(4, COLORS.WARNING, 1)
      graphics.strokeCircle(x, y, radius + 5)

      // Arrow pointing down
      graphics.fillStyle(COLORS.WARNING, 1)
      graphics.fillTriangle(
        x, y - radius + 5,
        x - 10, y - radius - 10,
        x + 10, y - radius - 10,
      )
    } else {
      // Unselected: thinner ring, edged so that it shows against sky and grass alike
      graphics.lineStyle(7, 0x16213e, 0.8)
      graphics.strokeCircle(x, y, radius)
      graphics.lineStyle(3, COLORS.PRIMARY, 1)
      graphics.strokeCircle(x, y, radius)
    }
  }

  private highlightTarget(index: number): void {
    this.validTargets.forEach((target, i) => {
      const indicator = this.targetIndicators.get(target.combatantId)
      const area = this.targetAreas.find((a) => a.combatantId === target.combatantId)

      if (indicator && area) {
        this.drawIndicator(indicator, area, i === index)
      }
    })

    // Update instruction text with current target name
    const currentTarget = this.validTargets[index]
    if (this.instructionText && currentTarget) {
      this.instructionText.setText(`Select target: ${currentTarget.name}`)
    }
  }

  private createInstructionText(): void {
    this.instructionText = this.scene.add.text(
      this.scene.scale.width / 2,
      30,
      'Select a target (Arrow keys to change, Enter to confirm)',
      {
        ...TEXT_STYLES.BODY,
        fontSize: '18px',
        backgroundColor: '#16213e',
        padding: { x: 16, y: 10 },
      },
    )
    this.instructionText.setOrigin(0.5, 0)
    this.instructionText.setDepth(DEPTH.UI + 3)
    this.container?.add(this.instructionText)
  }

  private createCancelButton(): void {
    // Under the command buttons. The attack list opens over the bottom middle of the screen and closes
    // on a pick, so the second click of a double click would land on a Cancel placed there.
    const btnX = 165
    const btnY = this.scene.scale.height - 30

    this.cancelButton = this.scene.add.container(btnX, btnY)
    this.cancelButton.setDepth(DEPTH.UI + 3)

    const bg = this.scene.add.graphics()
    bg.fillStyle(0x16213e, 0.95)
    bg.fillRoundedRect(-80, -20, 160, 40, 8)
    bg.lineStyle(2, COLORS.HP_RED)
    bg.strokeRoundedRect(-80, -20, 160, 40, 8)
    this.cancelButton.add(bg)

    const text = this.scene.add.text(0, 0, 'Cancel (Esc)', {
      ...TEXT_STYLES.BUTTON,
      fontSize: '16px',
      color: '#ef5350',
    })
    text.setOrigin(0.5)
    this.cancelButton.add(text)

    const hitArea = this.scene.add.rectangle(0, 0, 160, 40)
    hitArea.setInteractive({ useHandCursor: true })
    hitArea.on('pointerdown', () => this.cancelSelection())
    hitArea.on('pointerover', () => {
      bg.clear()
      bg.fillStyle(COLORS.HP_RED, 0.3)
      bg.fillRoundedRect(-80, -20, 160, 40, 8)
      bg.lineStyle(2, COLORS.HP_RED)
      bg.strokeRoundedRect(-80, -20, 160, 40, 8)
    })
    hitArea.on('pointerout', () => {
      bg.clear()
      bg.fillStyle(0x16213e, 0.95)
      bg.fillRoundedRect(-80, -20, 160, 40, 8)
      bg.lineStyle(2, COLORS.HP_RED)
      bg.strokeRoundedRect(-80, -20, 160, 40, 8)
    })
    this.cancelButton.add(hitArea)

    this.container?.add(this.cancelButton)
  }

  private enableKeyboardControls(): void {
    if (this.keyboardEnabled) return
    this.keyboardEnabled = true

    this.scene.input.keyboard?.on('keydown-LEFT', this.onLeftKey, this)
    this.scene.input.keyboard?.on('keydown-RIGHT', this.onRightKey, this)
    this.scene.input.keyboard?.on('keydown-UP', this.onLeftKey, this)
    this.scene.input.keyboard?.on('keydown-DOWN', this.onRightKey, this)
    this.scene.input.keyboard?.on('keydown-ENTER', this.onEnterKey, this)
    this.scene.input.keyboard?.on('keydown-SPACE', this.onEnterKey, this)
    this.scene.input.keyboard?.on('keydown-ESC', this.onEscKey, this)
  }

  private disableKeyboardControls(): void {
    if (!this.keyboardEnabled) return
    this.keyboardEnabled = false

    this.scene.input.keyboard?.off('keydown-LEFT', this.onLeftKey, this)
    this.scene.input.keyboard?.off('keydown-RIGHT', this.onRightKey, this)
    this.scene.input.keyboard?.off('keydown-UP', this.onLeftKey, this)
    this.scene.input.keyboard?.off('keydown-DOWN', this.onRightKey, this)
    this.scene.input.keyboard?.off('keydown-ENTER', this.onEnterKey, this)
    this.scene.input.keyboard?.off('keydown-SPACE', this.onEnterKey, this)
    this.scene.input.keyboard?.off('keydown-ESC', this.onEscKey, this)
  }

  private onLeftKey = (): void => {
    if (this.validTargets.length === 0) return
    this.selectedIndex = (this.selectedIndex - 1 + this.validTargets.length) % this.validTargets.length
    this.highlightTarget(this.selectedIndex)
  }

  private onRightKey = (): void => {
    if (this.validTargets.length === 0) return
    this.selectedIndex = (this.selectedIndex + 1) % this.validTargets.length
    this.highlightTarget(this.selectedIndex)
  }

  private onEnterKey = (): void => {
    this.confirmSelection()
  }

  private onEscKey = (): void => {
    this.cancelSelection()
  }

  private confirmSelection(): void {
    const target = this.validTargets[this.selectedIndex]
    if (target && this.onSelectCallback) {
      const callback = this.onSelectCallback
      this.hide()
      callback(target.combatantId)
    }
  }

  private cancelSelection(): void {
    if (this.onCancelCallback) {
      const callback = this.onCancelCallback
      this.hide()
      callback()
    }
  }
}
