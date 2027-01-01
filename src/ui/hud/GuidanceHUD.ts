/**
 * GuidanceHUD - Persistent panel showing all milestone progress
 *
 * Displays all milestones in a kid-friendly checklist format:
 * - ✓ Completed steps shown with strikethrough
 * - ⭐ Current step highlighted
 * - ○ Future steps shown dimmed
 * - Folds to a tab (press it, or X)
 * - Pulsing animation on new goals
 */

import Phaser from 'phaser'
import { COLORS, DEPTH, TEXT_STYLES } from '../../config'
import type { GuidanceMilestone, GuidanceMilestoneId } from '../../models/types'
import { shouldShowTouchControls } from '../../utils/mobile'
import { isFolded, isNewStep, setFolded } from '../../systems/QuestWindowFolds'
import {
  TAB_HEIGHT,
  TAB_PRESS_REACH,
  TAB_PRESS_WIDTH,
  SEE_THROUGH_ALPHA,
  SIGN_COLOR,
  bounceOnce,
  createKeyHint,
  createPressZone,
  drawTab,
  fadeTo,
  type FoldableWindow,
} from './foldParts'

const HUD_WIDTH = 300
const HUD_HEADER_HEIGHT = 36
const HUD_STEP_HEIGHT = 24
const HUD_PADDING = 12
const HUD_MARGIN = 16
const MAX_VISIBLE_STEPS = 8
const TAB_WIDTH = 96
const TAB_X = HUD_WIDTH - TAB_WIDTH

// Short labels for each milestone (kid-friendly, platform-aware)
function getMilestoneLabels(): Record<GuidanceMilestoneId, string> {
  const isTouch = shouldShowTouchControls()
  return {
    'talk-to-npc': isTouch ? 'Talk to villagers (Tap A)' : 'Talk to villagers (Press E)',
    'leave-village': 'Explore outside',
    'win-battle': 'Win a battle',
    'capture-monster': 'Catch a monster',
    'open-menu': isTouch ? 'Open the menu' : 'Open the menu (Press M)',
    'save-game': isTouch ? 'Save your game' : 'Save your game (Press F5)',
    'visit-shop': 'Visit the shop',
    'explore-new-area': 'Find new areas',
  }
}

export class GuidanceHUD implements FoldableWindow {
  private scene: Phaser.Scene
  private container: Phaser.GameObjects.Container
  private background!: Phaser.GameObjects.Graphics
  private headerIcon!: Phaser.GameObjects.Text
  private headerText!: Phaser.GameObjects.Text
  private collapseButton!: Phaser.GameObjects.Text
  private stepTexts: Phaser.GameObjects.Text[] = []
  private stepIcons: Phaser.GameObjects.Text[] = []

  private keyHint: Phaser.GameObjects.Container | null = null
  private pressZone!: Phaser.GameObjects.Zone
  private hasNews: boolean = false
  private readonly canPress: (pointer: Phaser.Input.Pointer) => boolean
  private home!: { x: number; y: number }

  private isVisible: boolean = true
  private isSeeThrough: boolean = false
  private currentMilestoneId: GuidanceMilestoneId | null = null
  private completedMilestones: ReadonlyArray<GuidanceMilestoneId> = []
  private allMilestones: ReadonlyArray<GuidanceMilestone> = []
  private allCompleteHandled: boolean = false

  /** @param canPress Whether a press is the panel's to take. */
  constructor(scene: Phaser.Scene, canPress: (pointer: Phaser.Input.Pointer) => boolean) {
    this.scene = scene
    this.canPress = canPress
    this.container = this.createContainer()
  }

  private getExpandedHeight(): number {
    return HUD_HEADER_HEIGHT + this.allMilestones.length * HUD_STEP_HEIGHT + HUD_PADDING
  }

  private createContainer(): Phaser.GameObjects.Container {
    const container = this.scene.add.container(0, 0)
    container.setScrollFactor(0)
    container.setDepth(DEPTH.UI)

    // Position based on camera viewport (accounts for zoom)
    this.updatePosition(container)
    this.home = { x: container.x, y: container.y }

    // Background panel
    this.background = this.scene.add.graphics()
    this.drawBackground(HUD_HEADER_HEIGHT + HUD_PADDING)
    container.add(this.background)

    // Header icon (trophy or star)
    this.headerIcon = this.scene.add.text(HUD_PADDING, HUD_PADDING, '📋', {
      fontSize: '18px',
    })
    container.add(this.headerIcon)

    // Header text
    this.headerText = this.scene.add.text(
      HUD_PADDING + 26,
      HUD_PADDING + 2,
      'Your Quest',
      {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
        color: '#ffd54f',
        fontStyle: 'bold',
      },
    )
    container.add(this.headerText)

    // Collapse/expand button
    this.collapseButton = this.scene.add.text(
      HUD_WIDTH - HUD_PADDING - 16,
      HUD_PADDING,
      '−',
      {
        ...TEXT_STYLES.BODY,
        fontSize: '18px',
        color: SIGN_COLOR,
      },
    )
    container.add(this.collapseButton)

    this.keyHint = createKeyHint(this.scene, HUD_WIDTH - HUD_PADDING - 30, HUD_PADDING + 11)
    if (this.keyHint) container.add(this.keyHint)

    this.pressZone = createPressZone(
      this.scene,
      (pointer) => {
        // The panel can still be clicked while it fades away
        if (this.hasWindow() && this.canPress(pointer)) this.setFolded(!this.isFolded())
      },
      () => this.collapseButton,
    )
    container.add(this.pressZone)

    return container
  }

  private drawBackground(height: number): void {
    this.background.clear()
    this.background.fillStyle(COLORS.DARK_BG, 0.92)
    this.background.fillRoundedRect(0, 0, HUD_WIDTH, height, 10)
    this.background.lineStyle(2, COLORS.PRIMARY, 0.6)
    this.background.strokeRoundedRect(0, 0, HUD_WIDTH, height, 10)
  }

  private updatePosition(container: Phaser.GameObjects.Container): void {
    const camera = this.scene.cameras.main
    const zoom = camera.zoom || 1

    // Calculate visible area within camera viewport
    const visibleWidth = this.scene.scale.width / zoom
    const visibleHeight = this.scene.scale.height / zoom
    const offsetX = (this.scene.scale.width - visibleWidth) / 2
    const offsetY = (this.scene.scale.height - visibleHeight) / 2

    // Position in top-right of the VISIBLE area
    const x = offsetX + visibleWidth - HUD_WIDTH - HUD_MARGIN
    const y = offsetY + HUD_MARGIN

    container.setPosition(x, y)
  }

  hasWindow(): boolean {
    return this.isVisible
  }

  isFolded(): boolean {
    return isFolded('steps')
  }

  setFolded(folded: boolean): void {
    setFolded('steps', folded)
    this.applyFold()
  }

  playNews(isUncovered: boolean): void {
    // A tip hides the panel, and its news waits for it
    if (!this.hasNews || !isUncovered || !this.isVisible) return
    this.hasNews = false
    if (this.isFolded()) {
      bounceOnce(this.scene, this.container, this.home, {
        x: TAB_X + TAB_WIDTH / 2,
        y: TAB_HEIGHT / 2,
      })
    }
  }

  getOpenArea(): Phaser.Geom.Rectangle | null {
    if (this.isFolded()) return null
    return new Phaser.Geom.Rectangle(this.home.x, this.home.y, HUD_WIDTH, this.getExpandedHeight())
  }

  setSeeThrough(isSeeThrough: boolean): void {
    if (isSeeThrough === this.isSeeThrough) return
    this.isSeeThrough = isSeeThrough
    // A panel that a tip hides comes back this way when the tip closes
    if (this.isVisible) this.fadeIn()
  }

  private fadeIn(): void {
    fadeTo(this.scene, this.container, this.isSeeThrough ? SEE_THROUGH_ALPHA : 1)
  }

  /** Draws the panel open or as its tab, and puts the press area where that is. */
  private applyFold(): void {
    const isTab = this.isFolded()

    this.stepTexts.forEach((text) => text.setVisible(!isTab))
    this.stepIcons.forEach((icon) => icon.setVisible(!isTab))
    this.strikethroughLines.forEach((line) => line.setVisible(!isTab))
    this.keyHint?.setVisible(!isTab)
    this.drawHeader()

    if (isTab) {
      drawTab(this.background, TAB_X, TAB_WIDTH, this.isAllComplete())
      this.headerIcon.setPosition(TAB_X + 9, TAB_HEIGHT / 2 - this.headerIcon.height / 2)
      this.headerText.setPosition(TAB_X + 33, TAB_HEIGHT / 2 - this.headerText.height / 2)
      this.collapseButton.setText('+')
      this.collapseButton.setPosition(
        HUD_WIDTH - 13 - this.collapseButton.width / 2,
        TAB_HEIGHT / 2 - this.collapseButton.height / 2,
      )
      // The window's right edge is the margin past the panel, and its top edge the margin above
      this.pressZone
        .setPosition(HUD_WIDTH + HUD_MARGIN - TAB_PRESS_WIDTH, -HUD_MARGIN)
        .setSize(TAB_PRESS_WIDTH, HUD_MARGIN + TAB_HEIGHT + TAB_PRESS_REACH)
    } else {
      this.drawBackground(this.getExpandedHeight())
      this.headerIcon.setPosition(HUD_PADDING, HUD_PADDING)
      this.headerText.setPosition(HUD_PADDING + 26, HUD_PADDING + 2)
      this.collapseButton.setText('−')
      this.collapseButton.setPosition(HUD_WIDTH - HUD_PADDING - 16, HUD_PADDING)
      this.pressZone.setPosition(0, 0).setSize(HUD_WIDTH, this.getExpandedHeight())
    }
  }

  private isAllComplete(): boolean {
    return (
      this.currentMilestoneId === null &&
      this.completedMilestones.length >= this.allMilestones.length
    )
  }

  /** The title of the open panel, or the count of finished steps on its tab. */
  private drawHeader(): void {
    const isTab = this.isFolded()
    const isDone = this.isAllComplete()
    this.headerIcon.setText(isDone ? '🏆' : isTab ? '⭐' : '📋')
    this.headerText.setText(
      isTab
        ? `${this.completedMilestones.length}/${this.allMilestones.length}`
        : isDone
          ? 'All Complete!'
          : 'Your Quest',
    )
    this.headerText.setColor(isDone ? '#66bb6a' : '#ffd54f')
  }

  /**
   * Initialize the HUD with all milestones.
   */
  setMilestones(milestones: ReadonlyArray<GuidanceMilestone>): void {
    this.allMilestones = milestones

    // Clear existing step UI
    this.stepTexts.forEach((text) => text.destroy())
    this.stepIcons.forEach((icon) => icon.destroy())
    this.stepTexts = []
    this.stepIcons = []

    // Create step UI elements
    let yOffset = HUD_HEADER_HEIGHT

    milestones.forEach((milestone, index) => {
      // Step icon (will be updated based on completion status)
      const icon = this.scene.add.text(HUD_PADDING, yOffset, '○', {
        fontSize: '14px',
        color: '#666666',
      })
      this.container.add(icon)
      this.stepIcons.push(icon)

      // Step label
      const labels = getMilestoneLabels()
      const label = labels[milestone.id] || milestone.message
      const text = this.scene.add.text(
        HUD_PADDING + 22,
        yOffset,
        `${index + 1}. ${label}`,
        {
          ...TEXT_STYLES.BODY,
          fontSize: '12px',
          color: '#666666',
        },
      )
      this.container.add(text)
      this.stepTexts.push(text)

      yOffset += HUD_STEP_HEIGHT
    })

    this.applyFold()
  }

  /**
   * Update the displayed progress.
   */
  update(
    currentMilestone: GuidanceMilestone | null,
    completedMilestones: ReadonlyArray<GuidanceMilestoneId>,
  ): void {
    const previousMilestoneId = this.currentMilestoneId
    this.currentMilestoneId = currentMilestone?.id ?? null
    this.completedMilestones = completedMilestones

    const allComplete = currentMilestone === null && completedMilestones.length >= this.allMilestones.length

    // Auto-hide after a brief celebration
    if (allComplete && !this.allCompleteHandled) {
      this.allCompleteHandled = true
      this.scene.time.delayedCall(3000, () => {
        this.hide()
      })
    }

    if (isNewStep(completedMilestones.length)) this.hasNews = true

    // Update each step's visual state
    this.allMilestones.forEach((milestone, index) => {
      const icon = this.stepIcons[index]
      const text = this.stepTexts[index]

      if (!icon || !text) return

      const isCompleted = completedMilestones.includes(milestone.id)
      const isCurrent = milestone.id === this.currentMilestoneId

      if (isCompleted) {
        // Completed: green checkmark with strikethrough
        icon.setText('✓')
        icon.setColor('#66bb6a')
        text.setColor('#66bb6a')
        text.setAlpha(0.7)
        // Add strikethrough effect by drawing a line
        this.addStrikethrough(text, index)
      } else if (isCurrent) {
        // Current: yellow star, highlighted
        icon.setText('⭐')
        icon.setColor('#ffd54f')
        text.setColor('#ffffff')
        text.setAlpha(1)
        this.removeStrikethrough(index)
      } else {
        // Future: dimmed circle
        icon.setText('○')
        icon.setColor('#555555')
        text.setColor('#555555')
        text.setAlpha(0.6)
        this.removeStrikethrough(index)
      }
    })

    this.applyFold()

    // Play animation if milestone changed
    const isNewMilestone = currentMilestone !== null && previousMilestoneId !== this.currentMilestoneId
    if (isNewMilestone) {
      this.playNewMilestoneAnimation()
    }
  }

  private strikethroughLines: Map<number, Phaser.GameObjects.Graphics> = new Map()

  private addStrikethrough(text: Phaser.GameObjects.Text, index: number): void {
    // Remove existing line if any
    this.removeStrikethrough(index)

    const line = this.scene.add.graphics()
    line.lineStyle(1, 0x66bb6a, 0.6)
    const y = text.y + text.height / 2
    line.lineBetween(text.x, y, text.x + text.width, y)
    // A step can finish while the panel is folded
    line.setVisible(!this.isFolded())
    this.container.add(line)
    this.strikethroughLines.set(index, line)
  }

  private removeStrikethrough(index: number): void {
    const line = this.strikethroughLines.get(index)
    if (line) {
      line.destroy()
      this.strikethroughLines.delete(index)
    }
  }

  /** Flashes the panel for a finished milestone, beside the map's line of praise. */
  celebrate(): void {
    this.scene.tweens.add({
      targets: this.background,
      alpha: { from: 1, to: 0.5 },
      duration: 200,
      yoyo: true,
      repeat: 2,
    })
  }

  private playNewMilestoneAnimation(): void {
    // Find and animate the current step's icon
    const currentIndex = this.allMilestones.findIndex((m) => m.id === this.currentMilestoneId)
    if (currentIndex >= 0 && this.stepIcons[currentIndex]) {
      const icon = this.stepIcons[currentIndex]
      this.scene.tweens.add({
        targets: icon,
        scaleX: 1.3,
        scaleY: 1.3,
        duration: 300,
        yoyo: true,
        repeat: 2,
        ease: 'Sine.easeInOut',
      })
    }

    // Highlight the container briefly
    const highlight = this.scene.add.graphics()
    highlight.fillStyle(0xffd54f, 0.2)
    if (this.isFolded()) {
      highlight.fillRoundedRect(TAB_X, 0, TAB_WIDTH, TAB_HEIGHT, 10)
    } else {
      highlight.fillRoundedRect(0, 0, HUD_WIDTH, this.getExpandedHeight(), 10)
    }
    this.container.addAt(highlight, 1)

    this.scene.tweens.add({
      targets: highlight,
      alpha: 0,
      duration: 500,
      onComplete: () => highlight.destroy(),
    })
  }

  /**
   * Show the HUD (if it was hidden).
   */
  show(): void {
    if (!this.isVisible) {
      this.isVisible = true
      this.container.setVisible(true)
      this.fadeIn()
    }
  }

  /**
   * Hide the HUD.
   */
  hide(): void {
    if (this.isVisible) {
      this.isVisible = false
      fadeTo(this.scene, this.container, 0, () => this.container.setVisible(false))
    }
  }

  /**
   * Check if the HUD is currently visible.
   */
  getIsVisible(): boolean {
    return this.isVisible
  }

  /**
   * Clean up resources.
   */
  destroy(): void {
    this.strikethroughLines.forEach((line) => line.destroy())
    this.strikethroughLines.clear()
    this.container.destroy()
  }
}
