import Phaser from 'phaser'
import type { AchievementDefinition } from '../../models/types'
import { COLORS, TEXT_STYLES, DEPTH } from '../../config'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import { getItem } from '../../systems/InventorySystem'
import { readingMs } from '../hud/MapNews'

/** As wide and as far from the window's edges as the quest steps it lies over. */
const BOX_WIDTH = 300
const MARGIN = 16
const TEXT_X = 48

const CONFETTI_COLORS = [0xffd54f, 0x66bb6a, 0x42a5f5, 0xef5350, 0x7e57c2, 0xffa726]

const RARITY_COLORS: Record<string, number> = {
  bronze: 0xcd7f32,
  silver: 0xc0c0c0,
  gold: 0xffd54f,
  platinum: 0xe5e4e2,
}

const CATEGORY_ICONS: Record<string, string> = {
  combat: '⚔️',
  collection: '📦',
  exploration: '🗺️',
  social: '💬',
  mastery: '⭐',
}

export class AchievementUnlock {
  private scene: Phaser.Scene
  private container: Phaser.GameObjects.Container
  private dismissTimer: Phaser.Time.TimerEvent | null = null
  private onDismiss: () => void
  private viewport: { width: number; height: number; offsetX: number; offsetY: number }

  constructor(scene: Phaser.Scene, achievement: AchievementDefinition, onDismiss: () => void) {
    this.scene = scene
    this.onDismiss = onDismiss
    this.viewport = this.getVisibleViewport()

    // Position off-screen to the right, accounting for zoom
    const startX = this.viewport.offsetX + this.viewport.width + 50
    this.container = scene.add.container(startX, this.viewport.offsetY + MARGIN)
    this.container.setDepth(DEPTH.OVERLAY + 200)
    this.container.setScrollFactor(0)

    const words = this.createNotification(achievement)

    // Play unlock sound
    playSfx(SFX_KEYS.QUEST_COMPLETE)

    // Confetti for gold/platinum achievements
    if (achievement.rarity === 'gold' || achievement.rarity === 'platinum') {
      this.createConfetti()
    }

    // Slide in from right within visible viewport
    const targetX = this.viewport.offsetX + this.viewport.width - BOX_WIDTH - MARGIN
    scene.tweens.add({
      targets: this.container,
      x: targetX,
      duration: 400,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.dismissTimer = scene.time.delayedCall(readingMs(words), () => this.dismiss())
      },
    })
  }

  /**
   * Get visible viewport dimensions accounting for camera zoom.
   */
  private getVisibleViewport(): {
    width: number
    height: number
    offsetX: number
    offsetY: number
  } {
    const camera = this.scene.cameras.main
    const zoom = camera.zoom || 1

    const visibleWidth = this.scene.scale.width / zoom
    const visibleHeight = this.scene.scale.height / zoom
    const offsetX = (this.scene.scale.width - visibleWidth) / 2
    const offsetY = (this.scene.scale.height - visibleHeight) / 2

    return { width: visibleWidth, height: visibleHeight, offsetX, offsetY }
  }

  /** Draws the box around its words, and answers them. */
  private createNotification(achievement: AchievementDefinition): string {
    const rarityColor = RARITY_COLORS[achievement.rarity] ?? COLORS.PRIMARY

    const header = this.scene.add.text(12, 14, '🏆 Badge earned!', {
      ...TEXT_STYLES.SMALL,
      fontSize: '12px',
      color: '#ffd54f',
    })

    const categoryIcon = this.scene.add.text(10, 38, CATEGORY_ICONS[achievement.category] ?? '🎯', {
      fontSize: '28px',
    })

    const name = this.scene.add.text(TEXT_X, 34, achievement.name, {
      ...TEXT_STYLES.BODY,
      fontSize: '16px',
      fontStyle: 'bold',
      color: '#ffffff',
    })

    const wordWrap = { width: BOX_WIDTH - TEXT_X - 12 }
    const description = this.scene.add.text(TEXT_X, 56, achievement.description, {
      ...TEXT_STYLES.SMALL,
      fontSize: '12px',
      color: '#b0bec5',
      wordWrap,
    })

    const rewards = [
      ...(achievement.rewardGold > 0 ? [`💰 ${achievement.rewardGold} Gold`] : []),
      ...achievement.rewardItems.map(
        ({ itemId, quantity }) => `📦 ${getItem(itemId)?.name ?? itemId} x${quantity}`,
      ),
    ]
    const reward = this.scene.add.text(
      TEXT_X,
      Math.ceil(description.y + description.height) + 4,
      rewards.join('   '),
      { ...TEXT_STYLES.SMALL, fontSize: '12px', color: '#ffd54f', wordWrap },
    )

    const boxHeight = Math.ceil(reward.y + reward.height) + 12

    const glow = this.scene.add.graphics()
    glow.fillStyle(rarityColor, 0.3)
    glow.fillRoundedRect(-5, -5, BOX_WIDTH + 10, boxHeight + 10, 14)
    this.scene.tweens.add({
      targets: glow,
      alpha: 0.5,
      duration: 500,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    })

    const background = this.scene.add.graphics()
    background.fillStyle(COLORS.DARK_BG, 1)
    background.fillRoundedRect(0, 0, BOX_WIDTH, boxHeight, 12)
    background.lineStyle(2, rarityColor)
    background.strokeRoundedRect(0, 0, BOX_WIDTH, boxHeight, 12)

    const rarityBar = this.scene.add.graphics()
    rarityBar.fillStyle(rarityColor, 0.8)
    rarityBar.fillRoundedRect(0, 0, BOX_WIDTH, 6, { tl: 12, tr: 12, bl: 0, br: 0 })

    // Only a press on the box itself puts it away: the direction pad's presses are for walking on
    const pressZone = this.scene.add
      .zone(0, 0, BOX_WIDTH, boxHeight)
      .setOrigin(0)
      // Phaser looks for presses by the zone's own scroll factor, not by the container's
      .setScrollFactor(0)
      .setInteractive({ useHandCursor: true })
    pressZone.on('pointerdown', () => this.dismiss())

    const texts = [header, categoryIcon, name, description, reward]
    this.container.add([glow, background, rarityBar, ...texts, pressZone])
    return texts.map(({ text }) => text).join(' ')
  }

  private createConfetti(): void {
    for (let i = 0; i < 20; i++) {
      const x = Phaser.Math.Between(0, 300)
      const startY = Phaser.Math.Between(-50, -10)
      const color = CONFETTI_COLORS[Phaser.Math.Between(0, CONFETTI_COLORS.length - 1)]
      const size = Phaser.Math.Between(4, 8)

      const particle = this.scene.add.rectangle(x, startY, size, size, color)
      particle.setAlpha(0.9)
      this.container.add(particle)

      const fallDuration = Phaser.Math.Between(1500, 2500)
      const endY = 120
      const sway = Phaser.Math.Between(-30, 30)

      this.scene.tweens.add({
        targets: particle,
        y: endY,
        x: x + sway,
        rotation: Phaser.Math.Between(-2, 2),
        alpha: 0,
        duration: fallDuration,
        delay: Phaser.Math.Between(0, 500),
        ease: 'Sine.easeIn',
      })
    }
  }

  /** Does nothing while the box still slides in or already slides out. */
  private dismiss(): void {
    if (!this.dismissTimer) return
    this.dismissTimer.remove()
    this.dismissTimer = null

    // Slide out to the right of the visible viewport
    const exitX = this.viewport.offsetX + this.viewport.width + 50
    this.scene.tweens.add({
      targets: this.container,
      x: exitX,
      alpha: 0,
      duration: 300,
      ease: 'Power2',
      onComplete: () => {
        this.destroy()
        this.onDismiss()
      },
    })
  }

  private destroy(): void {
    this.scene.tweens.killTweensOf(this.container.list)
    this.container.destroy()
  }
}
