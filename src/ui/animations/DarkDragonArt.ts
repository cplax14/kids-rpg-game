import Phaser from 'phaser'
import { DEPTH, TEXT_STYLES } from '../../config'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import type { BigAttack, DragonOutcome } from '../../systems/DarkDragonFight'
import type { EffectSprite } from './BattleEffects'

/** Dark Dragon's power ball, spikes and giant claw, drawn in the colours of the designer's poster. */

interface Spot {
  readonly x: number
  readonly y: number
}

/** A hazard that can be picked: its middle, the radius of its mark and the width of its hit area. */
export interface HazardPlace extends Spot {
  readonly radius: number
  readonly size: number
}

/**
 * The open middle of the battle screen, between Dark Dragon and a full team. The two spikes places
 * are far enough apart that their marks and hit areas do not overlap.
 */
export const HAZARD_PLACES: Readonly<Record<string, HazardPlace>> = {
  'hazard-spikes-left': { x: 510, y: 280, radius: 52, size: 110 },
  'hazard-spikes-right': { x: 626, y: 280, radius: 52, size: 110 },
  'hazard-claw': { x: 565, y: 270, radius: 100, size: 180 },
}

const BALL = { x: 565, y: 265 }
const CLAW = HAZARD_PLACES['hazard-claw']
const SPIKES = [HAZARD_PLACES['hazard-spikes-left'], HAZARD_PLACES['hazard-spikes-right']] as const
const PILL = { x: 565, y: 440 }

const HIGHLIGHT = 0xffd54f
const OUTLINE = 0x2a0a4a

/** How a big attack ends once it sets off; one that waits has not set off. */
type Arrival = Exclude<DragonOutcome, 'waiting'> | 'missed'

export interface WarningView {
  readonly attack: BigAttack
  readonly isAnswered: boolean
  readonly title: string
  readonly hint: string
  readonly target: Spot
}

export class DarkDragonArt {
  private readonly scene: Phaser.Scene
  /** What flies at the players: one ball, two groups of spikes or one claw. */
  private pieces: Phaser.GameObjects.Container[] = []
  private notes: Phaser.GameObjects.GameObject[] = []
  private shown: string | null = null

  constructor(scene: Phaser.Scene) {
    this.scene = scene
  }

  /** Draws the warning as it now stands; drawing the same one again changes nothing. */
  show(view: WarningView | null): void {
    const key = view && JSON.stringify(view)
    if (key === this.shown) return
    this.clear()
    this.shown = key
    if (!view) return

    // A stopped claw or crashed spikes are gone; a dodged ball has still to fly.
    if (view.isAnswered && view.attack !== 'power-ball') return

    this.pieces =
      view.attack === 'power-ball'
        ? [this.drawBall()]
        : view.attack === 'spikes'
          ? [this.drawSpikes(SPIKES[0], 1), this.drawSpikes(SPIKES[1], -1)]
          : [this.drawClaw()]
    this.drawAim(view.target)
    this.drawPill(view.title, view.isAnswered ? 'Ready to dodge!' : view.hint)
  }

  clear(): void {
    this.pieces.forEach((piece) => piece.destroy())
    this.notes.forEach((note) => note.destroy())
    this.pieces = []
    this.notes = []
    this.shown = null
  }

  /** The big attack arrives: it hits the one aimed at, or flies past on a dodge or a miss. */
  async land(outcome: Arrival, target: EffectSprite | undefined): Promise<void> {
    const pieces = this.takePieces()
    if (!target || outcome === 'stopped') {
      pieces.forEach((piece) => piece.destroy())
      return
    }
    if (outcome === 'dodged') {
      this.scene.tweens.add({ targets: target, x: target.x + 60, duration: 250, yoyo: true, hold: 150 })
    }
    const fliesPast = outcome !== 'attacked'
    await Promise.all(
      pieces.map((piece) =>
        this.tween({
          targets: piece,
          x: fliesPast ? target.x + (target.x - piece.x) * 0.6 : target.x,
          y: fliesPast ? target.y + (target.y - piece.y) * 0.6 : target.y,
          scale: 0.6,
          alpha: fliesPast ? 0 : 0.85,
          duration: 450,
          ease: 'Quad.easeIn',
        }),
      ),
    )
    pieces.forEach((piece) => piece.destroy())
  }

  /** A player's hit: the spikes crash together and bounce back at him, or the claw breaks. */
  async strike(dragon: EffectSprite | undefined): Promise<void> {
    const pieces = this.takePieces()
    if (pieces.length === 2) {
      const meet = { x: (SPIKES[0].x + SPIKES[1].x) / 2, y: SPIKES[0].y }
      await Promise.all(
        pieces.map((piece) => this.tween({ targets: piece, ...meet, duration: 180, ease: 'Quad.easeIn' })),
      )
      this.burst(meet)
      if (dragon) {
        await Promise.all(
          pieces.map((piece, i) =>
            this.tween({
              targets: piece,
              x: dragon.x,
              y: dragon.y,
              angle: i === 0 ? -180 : 180,
              alpha: 0.4,
              duration: 380,
              ease: 'Quad.easeIn',
            }),
          ),
        )
      }
    } else if (pieces.length === 1) {
      this.burst(CLAW)
      await this.tween({
        targets: pieces[0],
        y: pieces[0].y - 90,
        scale: 1.2,
        angle: 14,
        alpha: 0,
        duration: 450,
        ease: 'Quad.easeOut',
      })
    }
    pieces.forEach((piece) => piece.destroy())
  }

  /** Hands the pieces to an animation, and takes the words and the aim off the screen. */
  private takePieces(): Phaser.GameObjects.Container[] {
    const pieces = this.pieces
    this.pieces = []
    this.clear()
    return pieces
  }

  private tween(config: Phaser.Types.Tweens.TweenBuilderConfig): Promise<void> {
    return new Promise((resolve) => {
      this.scene.tweens.add({ ...config, onComplete: () => resolve() })
    })
  }

  private piece(at: Spot): [Phaser.GameObjects.Container, Phaser.GameObjects.Graphics] {
    const graphics = this.scene.add.graphics()
    const container = this.scene.add.container(at.x, at.y, [graphics])
    container.setDepth(DEPTH.ABOVE_PLAYER)
    return [container, graphics]
  }

  private drawBall(): Phaser.GameObjects.Container {
    const [container, g] = this.piece(BALL)
    for (const [radius, alpha] of [[90, 0.12], [76, 0.18], [62, 0.28]]) {
      g.fillStyle(0xd946ef, alpha)
      g.fillCircle(0, 0, radius)
    }
    g.fillStyle(OUTLINE, 1)
    g.fillCircle(0, 0, 52)
    g.fillStyle(0xb026e0, 1)
    g.fillCircle(0, 0, 46)
    g.fillStyle(0xe26bff, 1)
    g.fillCircle(-6, -6, 32)
    g.fillStyle(0xffd6ff, 1)
    g.fillCircle(-12, -12, 14)
    g.lineStyle(4, 0xffffff, 0.95)
    g.beginPath()
    g.moveTo(-22, -2)
    g.lineTo(-4, 8)
    g.lineTo(-10, 19)
    g.lineTo(21, 32)
    g.strokePath()
    return container
  }

  /** One group of three spikes, pointing toward the middle. */
  private drawSpikes(at: Spot, direction: 1 | -1): Phaser.GameObjects.Container {
    const [container, g] = this.piece(at)
    for (const [dx, dy] of [[-4, -28], [4, 0], [-4, 28]]) {
      const points = [[-30, -13], [30, 0], [-30, 13], [-18, 0]].map(
        ([x, y]) => new Phaser.Math.Vector2((x + dx) * direction, y + dy),
      )
      g.fillStyle(0xc77dff, 1)
      g.fillPoints(points, true)
      g.lineStyle(4, OUTLINE, 1)
      g.strokePoints(points, true)
      g.lineStyle(3, 0xe9c6ff, 0.7)
      g.lineBetween((dx - 44) * direction, dy, (dx - 26) * direction, dy)
    }
    g.lineStyle(3, HIGHLIGHT, 1)
    g.strokeCircle(0, 0, 52)
    return container
  }

  private drawClaw(): Phaser.GameObjects.Container {
    const [container, g] = this.piece(CLAW)
    const points = (list: number[][]) => list.map(([x, y]) => new Phaser.Math.Vector2(x, y))
    const shape = (color: number, list: number[][]) => {
      g.fillStyle(color, 1)
      g.fillPoints(points(list), true)
      g.lineStyle(5, 0x120520, 1)
      g.strokePoints(points(list), true)
    }
    // The arm comes in from above the top of the screen
    shape(0x4c1d95, [[-48, -50], [-40, -CLAW.y - 10], [40, -CLAW.y - 10], [50, -50]])
    g.fillStyle(0x5b21b6, 1)
    g.fillEllipse(0, -28, 170, 108)
    g.lineStyle(5, 0x120520, 1)
    g.strokeEllipse(0, -28, 170, 108)
    g.lineStyle(4, 0xc04ae0, 1)
    g.beginPath()
    g.arc(0, -18, 76, Math.PI * 1.12, Math.PI * 1.88)
    g.strokePath()
    for (const [x, lean] of [[-52, -18], [-2, -10], [48, -4]]) {
      shape(0xefe4ff, [[x - 17, 4], [x + 17, 8], [x + lean, 84]])
    }
    g.lineStyle(3, HIGHLIGHT, 1)
    g.strokeCircle(0, 0, 100)
    return container
  }

  /** A ring at the feet of the one aimed at, clear of the turn tag over their head. */
  private drawAim(target: Spot): void {
    const ring = this.scene.add.graphics()
    ring.setDepth(DEPTH.PLAYER - 1)
    ring.fillStyle(0xef5350, 0.3)
    ring.fillEllipse(target.x, target.y + 68, 140, 36)
    ring.lineStyle(4, 0xef5350, 1)
    ring.strokeEllipse(target.x, target.y + 68, 140, 36)
    this.notes.push(ring)
  }

  private drawPill(title: string, hint: string): void {
    const text = this.scene.add.text(PILL.x, PILL.y, `${title}\n${hint}`, {
      ...TEXT_STYLES.BODY,
      fontSize: '18px',
      align: 'center',
      wordWrap: { width: 310 },
    })
    text.setOrigin(0.5, 0)
    text.setDepth(DEPTH.ABOVE_PLAYER + 1)
    const width = text.width + 28
    const back = this.scene.add.graphics()
    back.setDepth(DEPTH.ABOVE_PLAYER)
    back.fillStyle(0x140a24, 0.96)
    back.fillRoundedRect(PILL.x - width / 2, PILL.y - 10, width, text.height + 20, 12)
    back.lineStyle(3, HIGHLIGHT, 1)
    back.strokeRoundedRect(PILL.x - width / 2, PILL.y - 10, width, text.height + 20, 12)
    this.notes.push(back, text)
  }

  private burst(at: Spot): void {
    playSfx(SFX_KEYS.ATTACK_HIT)
    const flash = this.scene.add.graphics({ x: at.x, y: at.y })
    flash.setDepth(DEPTH.ABOVE_PLAYER + 2)
    flash.lineStyle(6, 0xffffff, 1)
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2
      flash.lineBetween(Math.cos(angle) * 30, Math.sin(angle) * 30, Math.cos(angle) * 62, Math.sin(angle) * 62)
    }
    this.scene.tweens.add({
      targets: flash,
      scale: 1.4,
      alpha: 0,
      duration: 400,
      onComplete: () => flash.destroy(),
    })
  }
}
