import Phaser from 'phaser'
import { DEPTH } from '../../config'
import type { Area } from './menuParts'
import { nearestInDirection, type Direction } from './nearestInDirection'

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
}

/** Set on a pressable object that takes an arrow itself, such as a slider. True means it did. */
export const ARROW_DATA = 'menuArrow'
/** Set on what Enter must leave alone: a press at no place would move a slider. */
export const NO_ENTER_DATA = 'menuNoEnter'
/**
 * Set on the button the ring goes to when a question opens. Where one question can follow another,
 * each gives its own name, so the ring moves to the next one's button.
 */
export const FIRST_DATA = 'menuFirst'
/** Set on the tabs and other buttons around a page, which the ring does not start on. */
export const AROUND_DATA = 'menuAround'
/** Set on the button the ring starts on, such as the picked item. */
export const PICKED_DATA = 'menuPicked'

type Target = Phaser.GameObjects.GameObject & {
  getBounds(): Phaser.Geom.Rectangle
}

interface MenuKeysOptions {
  /** Goes back one step. False when there is no step to go back. */
  readonly onBack: () => boolean
  readonly onClose: () => void
}

/**
 * Moves a white ring between the buttons of whatever the menu shows. It finds them by what takes a
 * press, so a page needs nothing of its own for the keyboard to reach it.
 */
export class MenuKeys {
  private scene: Phaser.Scene
  private options: MenuKeysOptions
  private ring: Phaser.GameObjects.Graphics
  private focus: Target | null = null
  /** Where the ring was last, to find its button again after a page is drawn anew. */
  private spot: { x: number; y: number } | null = null
  /** Where the ring was before a question took it. */
  private before: { x: number; y: number } | null = null
  /** What the open question's button is marked with, or null with no question. */
  private question: unknown = null

  constructor(scene: Phaser.Scene, options: MenuKeysOptions) {
    this.scene = scene
    this.options = options
    this.ring = scene.add.graphics().setDepth(DEPTH.OVERLAY + 30)
    scene.input.keyboard?.on('keydown', this.onKey, this)
    scene.input.on('pointerdown', this.hide, this)
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      scene.input.keyboard?.off('keydown', this.onKey, this)
      scene.input.off('pointerdown', this.hide, this)
    })
  }

  getRing(): Phaser.GameObjects.Graphics {
    return this.ring
  }

  /** For a press that leaves the page: the ring stays by what was pressed when the question goes. */
  leaveQuestion(): void {
    this.question = null
  }

  /** Takes the ring, if it shows, to the button nearest this place. */
  moveTo(x: number, y: number): void {
    if (!this.spot) return
    this.setFocus(null)
    this.spot = { x, y }
  }

  private hide(): void {
    this.setFocus(null)
    this.spot = null
    this.before = null
    this.draw()
  }

  private onKey(event: KeyboardEvent): void {
    const direction = ARROWS[event.key]
    if (direction) {
      event.preventDefault()
      this.move(direction)
    } else if (event.key === 'Enter') {
      if (!event.repeat) this.press()
    } else if (event.key === 'Escape') {
      if (!event.repeat && !this.options.onBack()) this.options.onClose()
    } else if (event.key === 'm' || event.key === 'M') {
      if (!event.repeat) this.options.onClose()
    }
  }

  private move(direction: Direction): void {
    const targets = this.targets()
    if (!this.focus || !targets.includes(this.focus)) {
      this.settle(targets)
      if (!this.focus) this.setFocus(this.startOf(targets))
    } else if (!(this.focus.getData(ARROW_DATA) as ((d: Direction) => boolean) | undefined)?.(direction)) {
      const others = targets.filter((target) => target !== this.focus)
      const next = nearestInDirection(this.boundsOf(this.focus), others.map((t) => this.boundsOf(t)), direction)
      if (next >= 0) this.setFocus(others[next])
    }
    this.draw()
  }

  private press(): void {
    const targets = this.targets()
    const target = this.focus
    if (!target || !targets.includes(target) || target.getData(NO_ENTER_DATA)) return
    // The pages tell a double click by when the pointer last went down
    const pointer = this.scene.input.activePointer
    pointer.downTime = performance.now()
    target.emit('pointerdown', pointer)
  }

  /** Every button a press would reach, which leaves out those under a question. */
  private targets(): Target[] {
    const interactive: Target[] = []
    const walk = (list: Phaser.GameObjects.GameObject[]): void => {
      for (const object of list) {
        if (!(object as unknown as { visible?: boolean }).visible) continue
        if (object instanceof Phaser.GameObjects.Container) walk(object.list)
        else if (object.input?.enabled) interactive.push(object as Target)
      }
    }
    this.scene.children.depthSort()
    walk(this.scene.children.list)
    const bounds = interactive.map((object) => object.getBounds())
    return interactive.filter((object, index) => {
      if (object.listenerCount('pointerdown') === 0) return false
      const { centerX, centerY } = bounds[index]
      return !bounds.some((above, i) => i > index && above.contains(centerX, centerY))
    })
  }

  private boundsOf(target: Target): Area {
    const { x, y, width, height } = target.getBounds()
    return { x, y, width, height }
  }

  private centerOf(target: Target): { x: number; y: number } {
    const { centerX, centerY } = target.getBounds()
    return { x: centerX, y: centerY }
  }

  private startOf(targets: Target[]): Target | null {
    return (
      targets.find((t) => t.getData(PICKED_DATA)) ??
      targets.find((t) => !t.getData(AROUND_DATA)) ??
      targets[0] ??
      null
    )
  }

  private nearestTo(targets: Target[], spot: { x: number; y: number }): Target | null {
    const far = (target: Target): number => {
      const { x, y } = this.centerOf(target)
      return Math.hypot(x - spot.x, y - spot.y)
    }
    return targets.reduce<Target | null>((best, t) => (!best || far(t) < far(best) ? t : best), null)
  }

  /** Keeps the ring on a button while pages are drawn again and questions open and close. */
  private settle(targets: Target[]): void {
    const first = targets.find((t) => t.getData(FIRST_DATA))
    const question: unknown = first?.getData(FIRST_DATA) ?? null
    if (first && question !== this.question) {
      this.question = question
      this.before = this.spot
      if (this.spot) this.setFocus(first)
    } else if (!first && this.question !== null) {
      this.question = null
      this.spot = this.before
      this.focus = null
    }
    if (this.spot && (!this.focus || !targets.includes(this.focus))) {
      this.setFocus(this.nearestTo(targets, this.spot))
    }
  }

  private setFocus(target: Target | null): void {
    if (target !== this.focus) {
      if (this.focus?.active) this.focus.emit('pointerout')
      target?.emit('pointerover')
      this.focus = target
    }
    if (target) this.spot = this.centerOf(target)
  }

  /** Called once a step, after every press has done its work. */
  update(): void {
    if (!this.spot) return
    this.settle(this.targets())
    this.draw()
  }

  private draw(): void {
    this.ring.clear()
    if (!this.focus?.active) return
    const { x, y, width, height } = this.focus.getBounds()
    this.ring.lineStyle(9, 0x000000, 0.7)
    this.ring.strokeRoundedRect(x - 4, y - 4, width + 8, height + 8, 14)
    this.ring.lineStyle(5, 0xffffff, 1)
    this.ring.strokeRoundedRect(x - 4, y - 4, width + 8, height + 8, 14)
  }
}
