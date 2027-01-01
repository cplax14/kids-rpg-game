/**
 * What the map's two quest windows share: the place that takes a press, the X key hint, the folded
 * tab and its bounce, and the fade that lets the map show through.
 */
import Phaser from 'phaser'
import { COLORS, TEXT_STYLES } from '../../config'
import { shouldShowTouchControls } from '../../utils/mobile'

export interface FoldableWindow {
  /** Whether there is a window or tab on the map to fold. */
  hasWindow(): boolean
  isFolded(): boolean
  setFolded(folded: boolean): void
  /** Bounces the tab for news it has not shown yet, once the map can be seen. */
  playNews(isUncovered: boolean): void
  /** The open window's place on a map that has not scrolled, or null while it is folded or empty. */
  getOpenArea(): Phaser.Geom.Rectangle | null
  /** Lets the map show through the window, or not. This folds nothing. */
  setSeeThrough(isSeeThrough: boolean): void
}

export const TAB_HEIGHT = 36
/** A tab's press area, which also reaches the window's edges: a fingertip needs more than the tab. */
export const TAB_PRESS_WIDTH = 134
export const TAB_PRESS_REACH = 10

export const SIGN_COLOR = '#90caf9'

/** Faint enough to read a hint behind the window's words, and still a window to see and press. */
export const SEE_THROUGH_ALPHA = 0.15

export function createPressZone(
  scene: Phaser.Scene,
  onPress: (pointer: Phaser.Input.Pointer) => void,
  sign: () => Phaser.GameObjects.Text,
): Phaser.GameObjects.Zone {
  const zone = scene.add
    .zone(0, 0, 1, 1)
    .setOrigin(0)
    // Phaser looks for clicks by the part's own scroll factor, not by the window's
    .setScrollFactor(0)
    .setInteractive({ useHandCursor: true })
  zone.on('pointerdown', onPress)
  zone.on('pointerover', () => sign().setColor('#ffffff'))
  zone.on('pointerout', () => sign().setColor(SIGN_COLOR))
  return zone
}

/** Takes the place of a fade under way, since a tip can open or close in the middle of one. */
export function fadeTo(
  scene: Phaser.Scene,
  container: Phaser.GameObjects.Container,
  alpha: number,
  onComplete?: () => void,
): void {
  scene.tweens.killTweensOf(container)
  scene.tweens.add({ targets: container, alpha, duration: 200, onComplete })
}

/** The key that folds the windows, drawn around a point. Touch screens have their own X button. */
export function createKeyHint(
  scene: Phaser.Scene,
  x: number,
  y: number,
): Phaser.GameObjects.Container | null {
  if (shouldShowTouchControls()) return null

  const cap = scene.add.graphics()
  cap.fillStyle(0x2a2a48, 1)
  cap.fillRoundedRect(-7, -7, 14, 14, 3)
  cap.lineStyle(1, 0x90caf9, 1)
  cap.strokeRoundedRect(-7, -7, 14, 14, 3)
  const letter = scene.add
    .text(0, 0, 'X', {
      ...TEXT_STYLES.SMALL,
      fontSize: '10px',
      fontStyle: 'bold',
      color: SIGN_COLOR,
    })
    .setOrigin(0.5)
  return scene.add.container(x, y, [cap, letter])
}

export function drawTab(
  graphics: Phaser.GameObjects.Graphics,
  x: number,
  width: number,
  isGood: boolean,
): void {
  graphics.clear()
  graphics.fillStyle(COLORS.DARK_BG, 0.92)
  graphics.fillRoundedRect(x, 0, width, TAB_HEIGHT, 10)
  graphics.lineStyle(2, isGood ? COLORS.SUCCESS : COLORS.PRIMARY, isGood ? 1 : 0.6)
  graphics.strokeRoundedRect(x, 0, width, TAB_HEIGHT, 10)
}

/**
 * Grows a window's container and shrinks it back once, about a point of its own. The home place is
 * where the container stands at its own size.
 */
export function bounceOnce(
  scene: Phaser.Scene,
  container: Phaser.GameObjects.Container,
  home: Readonly<{ x: number; y: number }>,
  pivot: Readonly<{ x: number; y: number }>,
): void {
  const grow = (by: number): void => {
    container.setScale(1 + by)
    container.setPosition(home.x - pivot.x * by, home.y - pivot.y * by)
  }
  scene.tweens.addCounter({
    from: 0,
    to: 0.15,
    duration: 200,
    yoyo: true,
    ease: 'Sine.easeInOut',
    onUpdate: (tween) => grow(tween.getValue() ?? 0),
    onComplete: () => grow(0),
  })
}
