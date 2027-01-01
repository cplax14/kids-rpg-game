import Phaser from 'phaser'
import { COLORS, TEXT_STYLES, DEPTH } from '../../config'
import { ARROW_DATA, NO_ENTER_DATA } from '../menus/MenuKeys'
import type { Direction } from '../menus/nearestInDirection'

export interface SliderOptions {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height?: number
  readonly min?: number
  readonly max?: number
  readonly value: number
  readonly label: string
  readonly showValue?: boolean
  readonly onValueChange?: (value: number) => void
  /** Called once per press, when the player lets go */
  readonly onRelease?: () => void
}

const HANDLE_SIZE = 18

export class Slider {
  private container: Phaser.GameObjects.Container
  private track: Phaser.GameObjects.Graphics
  private fill: Phaser.GameObjects.Graphics
  private handle: Phaser.GameObjects.Ellipse
  private pressArea: Phaser.GameObjects.Rectangle
  private valueText: Phaser.GameObjects.Text | null = null
  private labelText: Phaser.GameObjects.Text

  private width: number
  private height: number
  private min: number
  private max: number
  private value: number
  private onValueChange?: (value: number) => void
  private onRelease?: () => void

  constructor(scene: Phaser.Scene, options: SliderOptions) {
    this.width = options.width
    this.height = options.height ?? 8
    this.min = options.min ?? 0
    this.max = options.max ?? 1
    this.value = Math.max(this.min, Math.min(this.max, options.value))
    this.onValueChange = options.onValueChange
    this.onRelease = options.onRelease

    this.container = scene.add.container(options.x, options.y)
    this.container.setDepth(DEPTH.OVERLAY + 3)

    // Label
    this.labelText = scene.add.text(0, -20, options.label, {
      ...TEXT_STYLES.BODY,
      fontSize: '14px',
    })
    this.container.add(this.labelText)

    // Track background
    this.track = scene.add.graphics()
    this.track.fillStyle(0x333333, 1)
    this.track.fillRoundedRect(0, 0, this.width, this.height, this.height / 2)
    this.container.add(this.track)

    // Fill
    this.fill = scene.add.graphics()
    this.container.add(this.fill)

    // Handle
    const handleX = this.valueToX(this.value)
    this.handle = scene.add.ellipse(
      handleX,
      this.height / 2,
      HANDLE_SIZE,
      HANDLE_SIZE,
      COLORS.PRIMARY,
    )
    this.handle.setStrokeStyle(2, 0xffffff)
    this.container.add(this.handle)

    // Value text
    if (options.showValue !== false) {
      this.valueText = scene.add.text(this.width + 15, -4, this.formatValue(this.value), {
        ...TEXT_STYLES.BODY,
        fontSize: '14px',
      })
      this.container.add(this.valueText)
    }

    // Half the handle sticks out past either end of the track, and it can be pressed there too
    this.pressArea = scene.add.rectangle(
      this.width / 2,
      this.height / 2,
      this.width + HANDLE_SIZE,
      24,
    )
    this.pressArea.setInteractive({ useHandCursor: true, draggable: true })
    this.container.add(this.pressArea)

    this.updateFill()
    this.setupInput()
  }

  private setupInput(): void {
    const follow = (pointer: Phaser.Input.Pointer): void => {
      // The menu shows its older pages scaled, so the track's place is not the container's own
      const { x } = this.container.getWorldTransformMatrix().applyInverse(pointer.x, pointer.y)
      this.setValue(this.xToValue(x))
      this.onValueChange?.(this.value)
    }
    // Left and right move it a tenth, as one whole press and release
    const step = (direction: Direction): boolean => {
      if (direction !== 'left' && direction !== 'right') return false
      const tenth = (this.max - this.min) / 10
      this.setValue(this.value + (direction === 'left' ? -tenth : tenth))
      this.onValueChange?.(this.value)
      this.onRelease?.()
      return true
    }
    this.pressArea.setData(ARROW_DATA, step).setData(NO_ENTER_DATA, true)

    this.pressArea.on('pointerdown', follow)
    this.pressArea.on('drag', follow)
    this.pressArea.on('dragend', (pointer: Phaser.Input.Pointer) => {
      // Phaser hears no mouse moves outside the canvas, only where the button came up
      follow(pointer)
      this.onRelease?.()
    })
  }

  private valueToX(value: number): number {
    const ratio = (value - this.min) / (this.max - this.min)
    return ratio * this.width
  }

  private xToValue(x: number): number {
    const ratio = x / this.width
    return this.min + ratio * (this.max - this.min)
  }

  private updateFill(): void {
    this.fill.clear()
    this.fill.fillStyle(COLORS.PRIMARY, 1)
    const fillWidth = this.valueToX(this.value)
    if (fillWidth > 0) {
      this.fill.fillRoundedRect(0, 0, fillWidth, this.height, this.height / 2)
    }
  }

  private updateValueText(): void {
    if (this.valueText) {
      this.valueText.setText(this.formatValue(this.value))
    }
  }

  private formatValue(value: number): string {
    return `${Math.round(value * 100)}%`
  }

  getValue(): number {
    return this.value
  }

  setValue(value: number): void {
    this.value = Math.max(this.min, Math.min(this.max, value))
    this.handle.setX(this.valueToX(this.value))
    this.updateFill()
    this.updateValueText()
  }

  setEnabled(enabled: boolean): void {
    if (enabled) this.pressArea.setInteractive()
    else this.pressArea.disableInteractive()
    this.handle.setAlpha(enabled ? 1 : 0.5)
  }

  getContainer(): Phaser.GameObjects.Container {
    return this.container
  }

  destroy(): void {
    this.container.destroy()
  }
}
