import Phaser from 'phaser'
import { DEPTH, TEXT_STYLES } from '../../config'
import { atTextSpeed } from '../../systems/SettingsManager'

export interface NewsLine {
  readonly text: string
  readonly color: string
  /** Called as the line appears, for what goes with it. */
  readonly onShow?: () => void
}

/**
 * Middle of the line, in window pixels: under the Saved! badge, and high enough that the map's lower
 * row of messages does not reach it as it rises. The upper row does, so the map waits for that one.
 */
const WINDOW_Y = 560
/** Two words a second, the pace of a child who has just learned to read. */
const MS_PER_WORD = 500
const SHORTEST_MS = 2500
const FADE_MS = 500

/** How long words stay up on the map, which goes on meanwhile, for a player to read them. */
export const readingMs = (words: string): number =>
  atTextSpeed(Math.max(SHORTEST_MS, words.split(' ').length * MS_PER_WORD))

/**
 * Lines that tell what the player just did, at the bottom middle of the map: praise for a finished
 * milestone and a monster's level up. They take turns, each for as long as it takes to read.
 *
 * The waiting lines outlive the map, so one finished on the way out of an area shows in the next.
 */
export class MapNews {
  private waiting: NewsLine[] = []
  private shown: Phaser.GameObjects.Text | null = null

  constructor(private readonly scene: Phaser.Scene) {}

  add(line: NewsLine): void {
    this.waiting.push(line)
  }

  clear(): void {
    this.waiting = []
  }

  /** Shows the next line if its turn has come. The map calls this on each step while it is in full view. */
  update(): void {
    // A closing map takes its texts with it
    if (this.shown?.active || this.waiting.length === 0) return

    const { text: words, color, onShow } = this.waiting[0]
    const { centerX, centerY, zoom } = this.scene.cameras.main
    const text = this.scene.add.text(centerX, centerY + (WINDOW_Y - centerY) / zoom, words, {
      ...TEXT_STYLES.BODY,
      fontSize: '18px',
      color,
      stroke: '#000000',
      strokeThickness: 4,
    })
    text.setOrigin(0.5)
    text.setScrollFactor(0)
    // Above the tip the menu opens as it closes, which can come while a line is up
    text.setDepth(DEPTH.OVERLAY + 60)
    this.shown = text
    onShow?.()

    this.scene.tweens.add({
      targets: text,
      alpha: 0,
      delay: readingMs(words),
      duration: FADE_MS,
      ease: 'Power2',
      onComplete: () => {
        text.destroy()
        // Only now: a line that a fight or a walk out cuts short shows again on the next map
        this.waiting.shift()
      },
    })
  }
}
