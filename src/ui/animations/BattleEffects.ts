import Phaser from 'phaser'
import { DEPTH, GAME_HEIGHT, GAME_WIDTH } from '../../config'
import { playSfx, SFX_KEYS } from '../../systems/AudioSystem'
import type { BattleEffectPlan } from './battleEffectPlan'

/**
 * Battle attack animations: Bonk!, CRITICAL HIT!!, Tidal Tiger Splash, the
 * fire, leaf and lightning looks, the Plant power-up's vines, Copy's arrow and star, and Knocked
 * Out!. Built from the ninja-adventure fx strips (32x32 frames); vines, arrow and star are drawn.
 * For an attack, selectBattleEffect() in battleEffectPlan.ts decides which one plays.
 * playKnockout() plays Knocked Out! alone.
 */

export type EffectSprite = Phaser.GameObjects.Sprite | Phaser.GameObjects.Rectangle

// ── FX strips ──

interface FxStrip {
  readonly key: string
  readonly file: number
  readonly frames: number
}

/** Only the strips these animations use. Key doubles as texture and anim key. */
export const BATTLE_FX = {
  STAR_BURST: { key: 'battle-fx-star-burst', file: 3, frames: 7 },
  X_SLASH: { key: 'battle-fx-x-slash', file: 7, frames: 4 },
  WATER_SWIRL: { key: 'battle-fx-water-swirl', file: 14, frames: 6 },
  SPLASH: { key: 'battle-fx-splash', file: 15, frames: 6 },
  IMPACT: { key: 'battle-fx-impact', file: 16, frames: 5 },
  SMOKE: { key: 'battle-fx-smoke', file: 18, frames: 6 },
  FIRE: { key: 'battle-fx-fire', file: 12, frames: 5 },
  RING: { key: 'battle-fx-ring', file: 2, frames: 5 },
  TWINKLE: { key: 'battle-fx-twinkle', file: 5, frames: 6 },
} as const satisfies Record<string, FxStrip>

const FX_STRIPS: ReadonlyArray<FxStrip> = Object.values(BATTLE_FX)

export function preloadBattleFx(scene: Phaser.Scene): void {
  for (const strip of FX_STRIPS) {
    scene.load.spritesheet(strip.key, `assets/ninja-adventure/fx/${strip.file}.png`, {
      frameWidth: 32,
      frameHeight: 32,
    })
  }
}

export function createBattleFxAnims(scene: Phaser.Scene): void {
  for (const strip of FX_STRIPS) {
    if (scene.anims.exists(strip.key) || !scene.textures.exists(strip.key)) continue
    scene.anims.create({
      key: strip.key,
      frames: scene.anims.generateFrameNumbers(strip.key, { start: 0, end: strip.frames - 1 }),
      frameRate: 15,
      repeat: 0,
    })
  }
}

// ── Public entry point ──

export interface BattleEffectContext {
  readonly scene: Phaser.Scene
  readonly attacker: EffectSprite | undefined
}

/** One monster the attack damaged. */
export interface BattleHit {
  readonly target: EffectSprite
  readonly damage: number
  readonly plan: BattleEffectPlan
}

/** At least one hit, all sharing the same look. */
type Hits = readonly [BattleHit, ...BattleHit[]]

/** Longest any effect may hold up the battle before the next turn starts anyway. */
const EFFECT_WATCHDOG_MS = 4000

/** Play the planned animation on every monster hit; resolves when the next turn may start. */
export function playBattleEffect(
  ctx: BattleEffectContext,
  hits: ReadonlyArray<BattleHit>,
): Promise<void> {
  const [first, ...others] = hits
  if (!first) return Promise.resolve()
  return withWatchdog(ctx.scene, runEffect(ctx, [first, ...others]))
}

/** Play Knocked Out! on a fighter no attack brought down; resolves when the next turn may start. */
export function playKnockout(scene: Phaser.Scene, target: EffectSprite): Promise<void> {
  const direction = knockDirection({ scene, attacker: undefined }, target)
  return withWatchdog(scene, playKnockedOut(scene, target, direction, true))
}

/**
 * Never rejects, and resolves after EFFECT_WATCHDOG_MS at the latest, so a broken
 * effect can never stall the battle.
 */
function withWatchdog(scene: Phaser.Scene, effect: Promise<void>): Promise<void> {
  return Promise.race([effect.catch(() => undefined), wait(scene, EFFECT_WATCHDOG_MS)])
}

async function runEffect(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const look = hits[0].plan.hit
  if (look === 'tidal-tiger-splash') {
    await playTidalTigerSplash(ctx, hits)
  } else if (look === 'fire') {
    await playFire(ctx, hits)
  } else if (look === 'leaf') {
    await playLeaf(ctx, hits)
  } else if (look === 'lightning') {
    await playLightning(ctx, hits)
  } else if (look === 'vine' || look === 'giant-vine') {
    await playVines(ctx, hits, look === 'giant-vine')
  } else if (hits.some((hit) => hit.plan.critical)) {
    await playCriticalHit(ctx, hits)
  } else {
    await playBonk(ctx, hits)
  }

  await Promise.all(
    hits
      .filter((hit) => hit.plan.knockedOut)
      .map((hit, i) =>
        playKnockedOut(ctx.scene, hit.target, knockDirection(ctx, hit.target), i === 0),
      ),
  )
}

// ── The animations ──
//
// The caster moves once per attack and every monster hit gets its own impact.
// Sounds play once, and so does any full-screen effect.

/** BONK! Lunge, impact burst, knockback, bouncy number. ~0.7s */
async function playBonk(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const returnAttacker = await lunge(ctx, hits[0].target, 220)

  playSfx(SFX_KEYS.ATTACK_HIT)
  squash(ctx.scene, ctx.attacker)
  const knocks = hits.map((hit) => bonkImpact(ctx, hit))

  await Promise.all([returnAttacker(), ...knocks])
}

function bonkImpact(ctx: BattleEffectContext, { target, damage }: BattleHit): Promise<void> {
  const { scene } = ctx
  playFx(scene, BATTLE_FX.IMPACT, target.x, target.y, spriteSize(target) * 0.9, 320)
  bonkStamp(scene, target.x, target.y - target.displayHeight * 0.2)
  hitFlash(scene, target, 2)
  const knock = knockback(scene, target, knockDirection(ctx, target), 0.12, 12, 420)
  popNumber(scene, `-${damage}`, target.x, numberY(target), { size: 30 })
  return knock
}

/** CRITICAL HIT!! Freeze-zoom, X-slash, star bursts, big shake, gold number + stamp. ~1.2s */
async function playCriticalHit(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const { scene } = ctx
  const returnAttacker = await lunge(ctx, hits[0].target, 200)

  const criticals = hits.filter((hit) => hit.plan.critical)
  const freeze = freezeZoomIn(scene, criticals[0].target)
  await wait(scene, 240)

  playSfx(SFX_KEYS.ATTACK_HIT)
  for (const { target } of criticals) {
    playFx(scene, BATTLE_FX.X_SLASH, target.x, target.y, spriteSize(target) * 1.4, 380)
  }
  await wait(scene, 200)

  freeze.release()
  const knocks = hits.map((hit) => {
    if (!hit.plan.critical) return bonkImpact(ctx, hit)
    criticalImpact(ctx, hit)
    return knockback(scene, hit.target, knockDirection(ctx, hit.target), 0.18, 18, 600)
  })

  await Promise.all([returnAttacker(), ...knocks])
}

/** Tidal Tiger Splash: roar + swirl, droplet wave, splash on target. ~1.2s */
async function playTidalTigerSplash(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const { scene, attacker } = ctx

  // Roar: the caster crouches and swells while water swirls around it
  if (attacker) {
    roar(scene, attacker)
    playFx(scene, BATTLE_FX.WATER_SWIRL, attacker.x, attacker.y, spriteSize(attacker), 440)
    await wait(scene, 330)
  }

  // A wave of droplets arcs across to each target
  const critical = hits.find((hit) => hit.plan.critical)
  const freeze = critical ? freezeZoomIn(scene, critical.target) : null
  if (attacker) {
    await Promise.all(hits.map((hit) => dropletWave(scene, attacker, hit.target)))
  }
  freeze?.release()

  // SPLASH!
  playSfx(SFX_KEYS.ATTACK_HIT)
  if (!critical) scene.cameras.main.shake(260, 0.005)
  const knocks = hits.map((hit) => {
    const { target, damage, plan } = hit
    const size = spriteSize(target)
    playFx(scene, BATTLE_FX.SPLASH, target.x, target.y - size * 0.05, size * 1.2, 460)
    playFx(scene, BATTLE_FX.WATER_SWIRL, target.x, target.y + size * 0.1, size * 0.9, 500, true)
    hitFlash(scene, target, 2, 0x6ec6ff)
    const knock = knockback(scene, target, knockDirection(ctx, target), 0.08, 10, 420)

    if (plan.critical) {
      criticalImpact(ctx, hit)
    } else {
      popNumber(scene, `-${damage}`, target.x, numberY(target), { size: 30 })
    }
    if (plan.superEffective) superEffectivePop(scene, hits, target, 0x29b6f6)

    dripDrops(scene, target)
    return knock
  })
  await Promise.all(knocks)
}

/** Fire: a glowing ball arcs over, then a fire burst with a gold ring. ~1.3s */
async function playFire(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const { scene, attacker } = ctx

  if (attacker) {
    roar(scene, attacker)
    playFx(scene, BATTLE_FX.FIRE, attacker.x, attacker.y, spriteSize(attacker) * 0.9, 440)
    await wait(scene, 330)
    await Promise.all(hits.map((hit) => fireBall(scene, attacker, hit.target)))
  }

  playSfx(SFX_KEYS.ATTACK_HIT)
  // Criticals keep this flash and add none, so there is one per attack
  scene.cameras.main.flash(200, 255, 150, 50)
  if (!hits.some((hit) => hit.plan.critical)) scene.cameras.main.shake(320, 0.011)
  const knocks = hits.map((hit) => {
    const { target } = hit
    const size = spriteSize(target)
    playFx(scene, BATTLE_FX.FIRE, target.x, target.y - size * 0.05, size * 1.35, 560)
    playFx(scene, BATTLE_FX.RING, target.x, target.y, size * 1.5, 420)
    sparks(scene, target.x, target.y, [0xff5722, 0xffc107, 0xff7a1a], size * 0.75)
    hitFlash(scene, target, 2, 0xff8a3d)
    lookNumber(ctx, hits, hit, false)
    return knockback(scene, target, knockDirection(ctx, target), 0.12, 12, 460)
  })
  await Promise.all(knocks)
}

/** Leaf: leaves fly over and circle the target through three light hits. ~1.3s */
async function playLeaf(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const { scene, attacker } = ctx
  if (attacker) roar(scene, attacker)
  for (const { target } of hits) swirlLeaves(scene, attacker ?? target, target)
  await wait(scene, 420)

  for (let n = 0; n < 2; n++) {
    playSfx(SFX_KEYS.ATTACK_HIT)
    const jolts = hits.map(({ target }) => {
      hitFlash(scene, target, 1, 0xb9f36b)
      return knockback(scene, target, n % 2 ? 1 : -1, 0.05, 8, 190)
    })
    // A knockback returns to wherever it started, so the last one has to be
    // over before the next, or a slow frame leaves the monster out of place
    await Promise.all([wait(scene, 210), ...jolts])
  }

  playSfx(SFX_KEYS.ATTACK_HIT)
  const firstCritical = hits.findIndex((hit) => hit.plan.critical)
  if (firstCritical < 0) scene.cameras.main.shake(320, 0.006)
  const knocks = hits.map((hit, i) => {
    const { target } = hit
    playFx(scene, BATTLE_FX.IMPACT, target.x, target.y, spriteSize(target), 340)
    hitFlash(scene, target, 1, 0xb9f36b)
    lookNumber(ctx, hits, hit, i === firstCritical)
    return knockback(scene, target, knockDirection(ctx, target), 0.08, 10, 420)
  })
  await Promise.all(knocks)
}

/** Lightning: the screen darkens and a jagged bolt strikes from above. ~1.2s */
async function playLightning(ctx: BattleEffectContext, hits: Hits): Promise<void> {
  const { scene, attacker } = ctx
  const dim = scene.add.rectangle(
    GAME_WIDTH / 2,
    GAME_HEIGHT / 2,
    GAME_WIDTH * 2,
    GAME_HEIGHT * 2,
    0x0a0830,
  )
  dim.setDepth(DEPTH.PLAYER - 1).setAlpha(0)
  scene.tweens.add({ targets: dim, alpha: 0.62, duration: 220 })
  if (attacker) {
    roar(scene, attacker)
    for (let i = 0; i < 4; i++) {
      const x = attacker.x + Phaser.Math.Between(-60, 60)
      const y = attacker.y + Phaser.Math.Between(-70, 50)
      playFx(scene, BATTLE_FX.TWINKLE, x, y, 64, 420)
    }
  }
  await wait(scene, 420)

  const bolts = hits.map(({ target }) => createBolt(scene, target))
  playSfx(SFX_KEYS.ATTACK_HIT)
  // Criticals keep this flash and add none, so there is one per attack
  scene.cameras.main.flash(110, 255, 255, 220)
  if (!hits.some((hit) => hit.plan.critical)) scene.cameras.main.shake(320, 0.014)
  for (const hit of hits) {
    const { target } = hit
    const size = spriteSize(target)
    playFx(scene, BATTLE_FX.STAR_BURST, target.x, target.y, size * 1.2, 460)
    sparks(scene, target.x, target.y, [0xffeb3b, 0xffffff, 0x64d8ff], size * 0.7)
    hitFlash(scene, target, 3, 0xfff59d)
    lookNumber(ctx, hits, hit, false)
  }

  // The bolts flicker between shapes before they fade
  for (let i = 0; i < 4; i++) {
    await wait(scene, 85)
    for (const bolt of bolts) bolt.redraw()
  }
  for (const { graphics } of bolts) {
    scene.tweens.add({
      targets: graphics,
      alpha: 0,
      duration: 120,
      onComplete: () => graphics.destroy(),
    })
  }
  scene.tweens.add({ targets: dim, alpha: 0, duration: 320, onComplete: () => dim.destroy() })
  await Promise.all(
    hits.map(({ target }) => knockback(scene, target, knockDirection(ctx, target), 0.1, 10, 420)),
  )
}

/**
 * The Plant power-up: a vine grows out of the ground under each target and smashes it in a burst
 * of leaves. A monster struck more than once gets its vines side by side. ~1.4s
 */
async function playVines(ctx: BattleEffectContext, hits: Hits, giant: boolean): Promise<void> {
  const { scene, attacker } = ctx
  if (attacker) roar(scene, attacker)

  // One jolt per monster: a second knockback started before the first ends leaves it out of place
  const byTarget = new Map<EffectSprite, BattleHit[]>()
  for (const hit of hits) byTarget.set(hit.target, [...(byTarget.get(hit.target) ?? []), hit])
  const struck = [...byTarget]

  const vines = struck.flatMap(([target, strikes]) =>
    strikes.map((hit, i) =>
      createVine(scene, target, giant, spread(i, strikes.length), hit.plan.vineSize),
    ),
  )
  await Promise.all(vines.map((vine) => vine.grow()))

  playSfx(SFX_KEYS.ATTACK_HIT)
  if (!hits.some((hit) => hit.plan.critical)) {
    scene.cameras.main.shake(320, giant ? 0.014 : 0.008)
  }
  const knocks = struck.map(([target, strikes]) => {
    const size = spriteSize(target)
    swirlLeaves(scene, target, target)
    playFx(scene, BATTLE_FX.IMPACT, target.x, target.y, size, 340)
    hitFlash(scene, target, 2, 0xb9f36b)
    const critical = strikes.find((hit) => hit.plan.critical)
    strikes.forEach((hit, i) => {
      if (hit === critical) return
      const x = target.x + spread(i, strikes.length) * size * 0.55
      popNumber(scene, `-${hit.damage}`, x, numberY(target), { size: 30 })
    })
    // Its gold number rises from the middle, so it follows the white ones
    if (critical) scene.time.delayedCall(260, () => criticalImpact(ctx, critical, false))
    if (strikes.some((hit) => hit.plan.superEffective)) {
      superEffectivePop(scene, hits, target, 0x558b2f, critical ? 72 : 0)
    }
    return knockback(scene, target, knockDirection(ctx, target), 0.14, 14, 460)
  })
  await Promise.all(knocks)
  await Promise.all(vines.map((vine) => vine.wither()))
}

/** Places of several things side by side, from -1 to 1, with a single one in the middle. */
function spread(index: number, count: number): number {
  return count < 2 ? 0 : (index / (count - 1)) * 2 - 1
}

/** A winding stem with leaves, drawn from the ground at a monster's feet up over its head. */
function createVine(
  scene: Phaser.Scene,
  target: EffectSprite,
  giant: boolean,
  place: number,
  bigger = 1,
): { grow: () => Promise<void>; wither: () => Promise<void> } {
  const size = spriteSize(target)
  const baseX = target.x + place * size * 0.6
  // The ground is under the picture's feet, which a shrunken monster does not carry at its middle.
  const baseY = target.getBounds().bottom
  const height = Math.min(baseY - 10, size * (giant ? 1.5 : 1.05) * bigger)
  const width = (giant ? 30 : 18) * bigger
  const lean = place === 0 ? 1 : -Math.sign(place)
  const graphics = scene.add.graphics()
  graphics.setDepth(DEPTH.ABOVE_PLAYER + 1)

  const at = (t: number) =>
    new Phaser.Math.Vector2(
      baseX + lean * Math.sin(t * Math.PI * 2.2) * width * 1.4,
      baseY - height * t,
    )

  const draw = (grown: number): void => {
    graphics.clear()
    graphics.fillStyle(0x5d4037, 1)
    graphics.fillEllipse(baseX, baseY, width * 3.4, width * 1.1)
    for (const [extra, color] of [
      [8, 0x1b5e20],
      [0, 0x4caf50],
    ]) {
      graphics.fillStyle(color, 1)
      for (let t = 0; t <= grown; t += 0.02) {
        const { x, y } = at(t)
        graphics.fillCircle(x, y, (width * (1 - t * 0.6) + extra) / 2)
      }
    }
    for (let i = 1; i <= 4; i++) {
      const t = i * 0.22
      if (t > grown) break
      const { x, y } = at(t)
      const side = i % 2 ? 1 : -1
      graphics.fillStyle(0x8bd450, 1)
      graphics.lineStyle(3, 0x1b5e20, 1)
      const tip = new Phaser.Math.Vector2(x + side * width * 1.9, y - width * 0.5)
      const leaf = [
        new Phaser.Math.Vector2(x, y),
        new Phaser.Math.Vector2(x + side * width, y - width * 0.8),
        tip,
        new Phaser.Math.Vector2(x + side * width, y + width * 0.3),
      ]
      graphics.fillPoints(leaf, true)
      graphics.strokePoints(leaf, true)
    }
  }

  return {
    grow: () =>
      new Promise((resolve) => {
        scene.tweens.addCounter({
          from: 0,
          to: 1,
          duration: 480,
          ease: 'Back.easeOut',
          onUpdate: (tw) => draw(Math.min(1, tw.getValue() ?? 0)),
          onComplete: () => {
            draw(1)
            resolve()
          },
        })
      }),
    wither: () =>
      tween(scene, { targets: graphics, alpha: 0, duration: 240 }).then(() => graphics.destroy()),
  }
}

/** Knocked Out! Dizzy stars + wobble, tip over, smoke poof. ~1s */
async function playKnockedOut(
  scene: Phaser.Scene,
  target: EffectSprite,
  direction: number,
  withSound: boolean,
): Promise<void> {
  if (withSound) playSfx(SFX_KEYS.MONSTER_FAINT)
  const startAngle = target.angle

  dizzyStars(scene, target, 560)
  // Wobble side to side
  await new Promise<void>((resolve) => {
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 560,
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0
        target.setAngle(startAngle + Math.sin(p * Math.PI * 4) * 11 * (1 - p * 0.3))
      },
      onComplete: () => {
        target.setAngle(startAngle)
        resolve()
      },
    })
  })

  // Tip over backwards (away from the attacker)
  await tween(scene, {
    targets: target,
    angle: startAngle + direction * 80,
    y: target.y + target.displayHeight * 0.2,
    duration: 260,
    ease: 'Cubic.easeIn',
  })

  playFx(scene, BATTLE_FX.SMOKE, target.x, target.y, spriteSize(target) * 1.1, 480)
  await tween(scene, { targets: target, alpha: 0, duration: 180 })
}

/**
 * Copy, drawn as its icon: a brown arrow swings from the monster copied to the pet copying it, and
 * a gold star pops over the pet. ~1.1s
 */
export function playCopy(
  scene: Phaser.Scene,
  from: EffectSprite,
  to: EffectSprite,
): Promise<void> {
  return withWatchdog(scene, drawCopy(scene, from, to))
}

async function drawCopy(scene: Phaser.Scene, from: EffectSprite, to: EffectSprite): Promise<void> {
  const start = new Phaser.Math.Vector2(from.x, from.y - 30)
  const end = new Phaser.Math.Vector2(to.x, to.y - 50)
  const over = new Phaser.Math.Vector2((start.x + end.x) / 2, Math.min(start.y, end.y) - 170)
  const curve = new Phaser.Curves.QuadraticBezier(start, over, end)
  const arrow = scene.add.graphics()
  arrow.setDepth(DEPTH.UI + 4)

  const draw = (drawn: number): void => {
    const steps = Math.max(2, Math.ceil(drawn * 40))
    const points = Array.from({ length: steps + 1 }, (_, i) => curve.getPoint((drawn * i) / steps))
    const tip = points[points.length - 1]
    const along = curve.getTangent(drawn)
    const head = [
      new Phaser.Math.Vector2(tip.x + along.x * 30, tip.y + along.y * 30),
      new Phaser.Math.Vector2(tip.x - along.y * 22, tip.y + along.x * 22),
      new Phaser.Math.Vector2(tip.x + along.y * 22, tip.y - along.x * 22),
    ]
    arrow.clear()
    for (const [width, color] of [
      [18, 0x3e2723],
      [10, 0xa1662f],
    ]) {
      arrow.lineStyle(width, color, 1)
      arrow.strokePoints(points)
    }
    arrow.fillStyle(0xa1662f, 1)
    arrow.fillPoints(head, true)
    arrow.lineStyle(4, 0x3e2723, 1)
    arrow.strokePoints(head, true)
  }

  playSfx(SFX_KEYS.MENU_CONFIRM)
  await new Promise<void>((resolve) => {
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 500,
      ease: 'Sine.easeInOut',
      onUpdate: (tw) => draw(tw.getValue() ?? 0),
      onComplete: () => {
        draw(1)
        resolve()
      },
    })
  })

  const star = scene.add.star(end.x, end.y - 6, 5, 18, 42, 0xffd54f)
  star.setStrokeStyle(4, 0x5d4037)
  star.setDepth(DEPTH.UI + 5)
  star.setScale(0.2)
  await tween(scene, { targets: star, scale: 1, angle: 72, duration: 260, ease: 'Back.easeOut' })
  await wait(scene, 260)
  await tween(scene, { targets: [star, arrow], alpha: 0, duration: 180 })
  star.destroy()
  arrow.destroy()
}

// ── Building blocks ──

function wait(scene: Phaser.Scene, ms: number): Promise<void> {
  return new Promise((resolve) => scene.time.delayedCall(ms, resolve))
}

function tween(scene: Phaser.Scene, config: Phaser.Types.Tweens.TweenBuilderConfig): Promise<void> {
  return new Promise((resolve) => {
    scene.tweens.add({ ...config, onComplete: () => resolve() })
  })
}

function spriteSize(sprite: EffectSprite): number {
  return Phaser.Math.Clamp(Math.max(sprite.displayWidth, sprite.displayHeight), 96, 320)
}

function numberY(target: EffectSprite): number {
  return target.y - target.displayHeight * 0.45
}

/** -1 when the target should fly left, 1 when it should fly right. */
function knockDirection(ctx: BattleEffectContext, target: EffectSprite): number {
  const fromX = ctx.attacker?.x ?? GAME_WIDTH / 2
  if (target.x === fromX) return target.x < GAME_WIDTH / 2 ? -1 : 1
  return target.x < fromX ? -1 : 1
}

/** Play one fx strip once at a point, sized in pixels, then destroy it. */
function playFx(
  scene: Phaser.Scene,
  strip: FxStrip,
  x: number,
  y: number,
  size: number,
  duration: number,
  flip = false,
): void {
  if (!scene.anims.exists(strip.key)) return
  const fx = scene.add.sprite(x, y, strip.key, 0)
  fx.setDisplaySize(size, size)
  fx.setDepth(DEPTH.ABOVE_PLAYER)
  fx.setFlipX(flip)
  fx.setFlipY(flip)
  fx.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => fx.destroy())
  fx.play({ key: strip.key, duration })
}

/**
 * Move the attacker most of the way to the target. Resolves at the moment of
 * contact with a function that sends the attacker home.
 */
async function lunge(
  ctx: BattleEffectContext,
  target: EffectSprite,
  duration: number,
): Promise<() => Promise<void>> {
  const { scene, attacker } = ctx
  if (!attacker) return () => Promise.resolve()

  const homeX = attacker.x
  const homeY = attacker.y
  const homeDepth = attacker.depth
  const dx = target.x - homeX
  const dy = target.y - homeY
  const distance = Math.hypot(dx, dy)
  const stopShort = target.displayWidth * 0.45 + attacker.displayWidth * 0.3
  const travel = distance > 0 ? Math.max(0, distance - stopShort) / distance : 0

  attacker.setDepth(DEPTH.PLAYER + 1)
  await tween(scene, {
    targets: attacker,
    x: homeX + dx * travel,
    y: homeY + dy * travel - 8,
    duration,
    ease: 'Back.easeIn',
  })

  return async () => {
    await wait(scene, 80)
    await tween(scene, {
      targets: attacker,
      x: homeX,
      y: homeY,
      duration: 240,
      ease: 'Sine.easeOut',
    })
    attacker.setDepth(homeDepth)
  }
}

/** Attacker squashes on contact. */
function squash(scene: Phaser.Scene, attacker: EffectSprite | undefined): void {
  if (!attacker) return
  const sx = attacker.scaleX
  const sy = attacker.scaleY
  scene.tweens.add({
    targets: attacker,
    scaleX: sx * 1.12,
    scaleY: sy * 0.9,
    duration: 60,
    yoyo: true,
    onComplete: () => attacker.setScale(sx, sy),
  })
}

/** Caster crouches then swells, like a roar. */
function roar(scene: Phaser.Scene, attacker: EffectSprite): void {
  const sx = attacker.scaleX
  const sy = attacker.scaleY
  scene.tweens.chain({
    targets: attacker,
    tweens: [
      { scaleX: sx * 1.08, scaleY: sy * 0.9, duration: 150, ease: 'Sine.easeOut' },
      { scaleX: sx * 1.1, scaleY: sy * 1.1, duration: 120, ease: 'Sine.easeOut' },
      { scaleX: sx, scaleY: sy, duration: 160, ease: 'Sine.easeIn' },
    ],
    onComplete: () => attacker.setScale(sx, sy),
  })
}

/** Knock the target back and tilt it, then return it home. */
function knockback(
  scene: Phaser.Scene,
  target: EffectSprite,
  direction: number,
  distanceRatio: number,
  tiltDegrees: number,
  duration: number,
): Promise<void> {
  const homeX = target.x
  const homeY = target.y
  const homeAngle = target.angle
  const push = Phaser.Math.Clamp(spriteSize(target) * distanceRatio * 2, 24, 80)
  return tween(scene, {
    targets: target,
    x: homeX + direction * push,
    y: homeY - 6,
    angle: homeAngle + direction * tiltDegrees,
    duration: duration * 0.3,
    ease: 'Cubic.easeOut',
  }).then(() =>
    tween(scene, {
      targets: target,
      x: homeX,
      y: homeY,
      angle: homeAngle,
      duration: duration * 0.7,
      ease: 'Back.easeOut',
    }),
  )
}

/** Flash the target white (or a tint) a few times. */
function hitFlash(
  scene: Phaser.Scene,
  target: EffectSprite,
  times: number,
  color = 0xffffff,
): void {
  const step = 90
  for (let i = 0; i < times; i++) {
    scene.time.delayedCall(i * step * 2, () => {
      if (!target.active) return
      if (target instanceof Phaser.GameObjects.Sprite) target.setTintFill(color)
      else target.setAlpha(0.4)
    })
    scene.time.delayedCall(i * step * 2 + step, () => {
      if (!target.active) return
      if (target instanceof Phaser.GameObjects.Sprite) target.clearTint()
      else target.setAlpha(1)
    })
  }
}

interface FreezeHandle {
  release(): void
}

/** Dim the scene and zoom toward the target; release() zooms back out. */
function freezeZoomIn(scene: Phaser.Scene, target: EffectSprite): FreezeHandle {
  const cam = scene.cameras.main
  const zoom = 1.2
  const halfW = GAME_WIDTH / (2 * zoom)
  const halfH = GAME_HEIGHT / (2 * zoom)
  // Keep the zoomed view inside the battle backdrop
  const focusX = Phaser.Math.Clamp(target.x, halfW, GAME_WIDTH - halfW)
  const focusY = Phaser.Math.Clamp(target.y, halfH, GAME_HEIGHT - halfH)

  const dim = scene.add.rectangle(
    GAME_WIDTH / 2,
    GAME_HEIGHT / 2,
    GAME_WIDTH * 2,
    GAME_HEIGHT * 2,
    0x0a0820,
  )
  dim.setScrollFactor(0)
  dim.setDepth(DEPTH.PLAYER - 1)
  dim.setAlpha(0)
  scene.tweens.add({ targets: dim, alpha: 0.45, duration: 120 })

  cam.pan(focusX, focusY, 160, 'Sine.easeOut', true)
  cam.zoomTo(zoom, 160, 'Sine.easeOut', true)

  return {
    release: () => {
      cam.pan(GAME_WIDTH / 2, GAME_HEIGHT / 2, 240, 'Sine.easeIn', true)
      cam.zoomTo(
        1,
        240,
        'Sine.easeIn',
        true,
        (_camera: Phaser.Cameras.Scene2D.Camera, progress: number) => {
          if (progress >= 1) cam.setZoom(1).centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2)
        },
      )
      scene.tweens.add({
        targets: dim,
        alpha: 0,
        duration: 200,
        onComplete: () => dim.destroy(),
      })
    },
  }
}

/**
 * The payoff of a critical: gold flash, big shake, stars, gold number, CRITICAL! stamp.
 * A flash asked for while one is running is ignored, so several criticals at once
 * still flash the screen once.
 */
function criticalImpact(ctx: BattleEffectContext, hit: BattleHit, withFlash = true): void {
  const { scene } = ctx
  const { target, damage } = hit
  const size = spriteSize(target)
  const cam = scene.cameras.main
  if (withFlash) cam.flash(260, 255, 213, 79)
  cam.shake(500, 0.02)
  hitFlash(scene, target, 4)
  popNumber(scene, `-${damage}`, target.x, numberY(target), { size: 46, color: '#ffd54f' })
  scene.time.delayedCall(100, () => {
    criticalStamp(scene, target.x, target.y + target.displayHeight * 0.15)
  })
  for (let i = 0; i < 5; i++) {
    playFx(
      scene,
      BATTLE_FX.STAR_BURST,
      target.x + Phaser.Math.FloatBetween(-0.45, 0.45) * target.displayWidth,
      target.y + Phaser.Math.FloatBetween(-0.4, 0.3) * target.displayHeight,
      size * 0.4,
      460,
    )
  }
}

interface PopOptions {
  readonly size: number
  readonly color?: string
}

/** A damage number that pops in big, bounces down to size, then floats away. */
function popNumber(
  scene: Phaser.Scene,
  text: string,
  x: number,
  y: number,
  opts: PopOptions,
): void {
  const label = scene.add.text(x, y, text, {
    fontFamily: 'Arial Black, Arial, sans-serif',
    fontSize: `${opts.size}px`,
    color: opts.color ?? '#ffffff',
    stroke: '#000000',
    strokeThickness: Math.max(4, Math.round(opts.size / 7)),
  })
  label.setOrigin(0.5)
  label.setDepth(DEPTH.UI + 5)
  label.setScale(0.2)
  scene.tweens.chain({
    targets: label,
    tweens: [
      { scale: 1.4, y: y - 14, duration: 170, ease: 'Quad.easeOut' },
      { scale: 1, y: y - 22, duration: 160, ease: 'Bounce.easeOut' },
      { y: y - 34, duration: 600 },
      { y: y - 64, alpha: 0, scale: 0.9, duration: 420, ease: 'Quad.easeIn' },
    ],
    onComplete: () => label.destroy(),
  })
}

/** A rounded label ("SUPER EFFECTIVE!") that pops in and floats away. */
function tagPop(
  scene: Phaser.Scene,
  text: string,
  x: number,
  y: number,
  bg: number,
  fontSize: number,
): void {
  const label = scene.add.text(0, 0, text, {
    fontFamily: 'Arial Black, Arial, sans-serif',
    fontSize: `${fontSize}px`,
    color: '#ffffff',
    stroke: '#000000',
    strokeThickness: 4,
  })
  label.setOrigin(0.5)
  const box = scene.add.graphics()
  const w = label.width + 24
  const h = label.height + 8
  box.fillStyle(bg, 1)
  box.fillRoundedRect(-w / 2, -h / 2, w, h, 10)
  box.lineStyle(3, 0x000000, 0.8)
  box.strokeRoundedRect(-w / 2, -h / 2, w, h, 10)

  const tag = scene.add.container(x, y, [box, label])
  tag.setDepth(DEPTH.UI + 5)
  tag.setScale(0.2)
  tag.setAlpha(0)
  scene.tweens.chain({
    targets: tag,
    tweens: [
      { scale: 1.2, alpha: 1, y: y - 12, duration: 200, ease: 'Quad.easeOut' },
      { scale: 1, y: y - 18, duration: 160, ease: 'Bounce.easeOut' },
      { y: y - 30, duration: 550 },
      { y: y - 56, alpha: 0, duration: 350, ease: 'Quad.easeIn' },
    ],
    onComplete: () => tag.destroy(),
  })
}

/** A tilted gold "BONK!" starburst. */
function bonkStamp(scene: Phaser.Scene, x: number, y: number): void {
  const burst = scene.add.graphics()
  burst.fillStyle(0xffd54f, 1)
  burst.lineStyle(3, 0x3b1f00, 1)
  const points: Phaser.Math.Vector2[] = []
  const spikes = 12
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? 62 : 40
    const a = (i / (spikes * 2)) * Math.PI * 2
    points.push(new Phaser.Math.Vector2(Math.cos(a) * r, Math.sin(a) * r * 0.72))
  }
  burst.fillPoints(points, true)
  burst.strokePoints(points, true)
  const label = scene.add.text(0, 0, 'BONK!', {
    fontFamily: 'Arial Black, Arial, sans-serif',
    fontSize: '26px',
    color: '#3b1f00',
  })
  label.setOrigin(0.5)

  const stamp = scene.add.container(x, y, [burst, label])
  stamp.setDepth(DEPTH.UI + 4)
  stamp.setAngle(-15)
  stamp.setScale(0.2)
  scene.tweens.chain({
    targets: stamp,
    tweens: [
      { scale: 1.2, angle: -8, y: y - 10, duration: 140, ease: 'Quad.easeOut' },
      { scale: 1, duration: 120, ease: 'Bounce.easeOut' },
      { y: y - 20, alpha: 0, duration: 260, delay: 220 },
    ],
    onComplete: () => stamp.destroy(),
  })
}

/** The red-and-gold "CRITICAL!" stamp that slams in. */
function criticalStamp(scene: Phaser.Scene, x: number, y: number): void {
  const label = scene.add.text(0, 0, 'CRITICAL!', {
    fontFamily: 'Arial Black, Arial, sans-serif',
    fontSize: '28px',
    color: '#ffd54f',
    stroke: '#000000',
    strokeThickness: 4,
  })
  label.setOrigin(0.5)
  const box = scene.add.graphics()
  const w = label.width + 28
  const h = label.height + 10
  box.fillStyle(0xef5350, 1)
  box.fillRoundedRect(-w / 2, -h / 2, w, h, 10)
  box.lineStyle(4, 0xffd54f, 1)
  box.strokeRoundedRect(-w / 2, -h / 2, w, h, 10)

  const stamp = scene.add.container(x, y, [box, label])
  stamp.setDepth(DEPTH.UI + 5)
  stamp.setAngle(-25)
  stamp.setScale(3)
  stamp.setAlpha(0)
  scene.tweens.chain({
    targets: stamp,
    tweens: [
      { scale: 1, angle: -8, alpha: 1, duration: 200, ease: 'Back.easeOut' },
      { scale: 1.05, duration: 700, ease: 'Sine.easeInOut' },
      { alpha: 0, scale: 1, duration: 250 },
    ],
    onComplete: () => stamp.destroy(),
  })
}

/** Blue droplets arc from the caster to the target. Resolves as they land. */
function dropletWave(scene: Phaser.Scene, from: EffectSprite, to: EffectSprite): Promise<void> {
  const count = 12
  const flight = 380
  const stagger = 22
  for (let i = 0; i < count; i++) {
    const sx = from.x + Phaser.Math.Between(-12, 12)
    const sy = from.y + Phaser.Math.Between(-24, 24)
    const ex = to.x + Phaser.Math.Between(-40, 40)
    const ey = to.y + Phaser.Math.Between(-50, 50)
    const arc = Phaser.Math.Between(70, 160)
    const drop = scene.add.circle(sx, sy, Phaser.Math.Between(7, 11), 0x6ec6ff)
    drop.setStrokeStyle(2, 0xe1f5fe)
    drop.setDepth(DEPTH.ABOVE_PLAYER)
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: flight,
      delay: i * stagger,
      ease: 'Sine.easeIn',
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0
        drop.setPosition(sx + (ex - sx) * p, sy + (ey - sy) * p - arc * Math.sin(p * Math.PI))
      },
      onComplete: () => drop.destroy(),
    })
  }
  return wait(scene, flight + (count - 1) * stagger * 0.5)
}

/** A few drips run down the soaked target. */
function dripDrops(scene: Phaser.Scene, target: EffectSprite): void {
  for (let i = 0; i < 6; i++) {
    const x = target.x + Phaser.Math.FloatBetween(-0.3, 0.3) * target.displayWidth
    const y = target.y + Phaser.Math.FloatBetween(-0.2, 0.1) * target.displayHeight
    const drip = scene.add.circle(x, y, 5, 0x6ec6ff)
    drip.setDepth(DEPTH.ABOVE_PLAYER)
    scene.tweens.add({
      targets: drip,
      y: y + target.displayHeight * 0.4,
      alpha: 0,
      duration: 600,
      delay: 120 + i * 80,
      ease: 'Quad.easeIn',
      onComplete: () => drip.destroy(),
    })
  }
}

/** Three stars orbit the target's head. */
function dizzyStars(scene: Phaser.Scene, target: EffectSprite, duration: number): void {
  const cx = target.x
  const cy = target.y - target.displayHeight * 0.45
  const rx = Math.max(48, target.displayWidth * 0.35)
  const ry = rx * 0.3
  for (let i = 0; i < 3; i++) {
    const star = scene.add.graphics()
    star.fillStyle(i === 1 ? 0xfff176 : 0xffd54f, 1)
    star.lineStyle(2, 0x5d4037, 1)
    const points: Phaser.Math.Vector2[] = []
    for (let k = 0; k < 10; k++) {
      const r = k % 2 === 0 ? 20 : 9
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2
      points.push(new Phaser.Math.Vector2(Math.cos(a) * r, Math.sin(a) * r))
    }
    star.fillPoints(points, true)
    star.strokePoints(points, true)
    star.setDepth(DEPTH.UI + 4)
    const offset = (i / 3) * Math.PI * 2
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration,
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0
        const a = offset + p * Math.PI * 4
        star.setPosition(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry)
        star.setScale(0.8 + 0.2 * Math.sin(a))
        star.setAngle(p * 360)
      },
      onComplete: () => star.destroy(),
    })
  }
}

/** The damage number, critical treatment and super effective tag of a fire, leaf or lightning hit. */
function lookNumber(
  ctx: BattleEffectContext,
  hits: Hits,
  hit: BattleHit,
  withCriticalFlash: boolean,
): void {
  const { target, damage, plan } = hit
  if (plan.critical) criticalImpact(ctx, hit, withCriticalFlash)
  else popNumber(ctx.scene, `-${damage}`, target.x, numberY(target), { size: 30 })
  // The CRITICAL! stamp sits where the tag would, so the tag goes below it
  if (plan.superEffective) {
    superEffectivePop(ctx.scene, hits, target, 0xef6c00, plan.critical ? 72 : 0)
  }
}

function superEffectivePop(
  scene: Phaser.Scene,
  hits: Hits,
  target: EffectSprite,
  color: number,
  drop = 0,
): void {
  // Squad monsters stand closer together than a full-size tag is wide
  const fontSize = hits.length > 1 ? 15 : 22
  scene.time.delayedCall(220, () => {
    const y = target.y + target.displayHeight * 0.15 + drop
    tagPop(scene, 'SUPER EFFECTIVE!', target.x, y, color, fontSize)
  })
}

/** Square sparks thrown out in a circle. */
function sparks(
  scene: Phaser.Scene,
  x: number,
  y: number,
  colors: ReadonlyArray<number>,
  reach: number,
): void {
  const count = 16
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2
    const d = reach * Phaser.Math.FloatBetween(0.7, 1.2)
    const side = Phaser.Math.Between(8, 14)
    const bit = scene.add.rectangle(x, y, side, side, colors[i % colors.length])
    bit.setDepth(DEPTH.ABOVE_PLAYER + 1)
    scene.tweens.add({
      targets: bit,
      x: x + Math.cos(a) * d,
      y: y + Math.sin(a) * d,
      alpha: 0,
      scale: 0.3,
      duration: 620,
      ease: 'Quad.easeOut',
      onComplete: () => bit.destroy(),
    })
  }
}

/** A glowing ball arcs from the caster to the target, shedding embers. Resolves as it lands. */
function fireBall(scene: Phaser.Scene, from: EffectSprite, to: EffectSprite): Promise<void> {
  const ball = scene.add.container(from.x, from.y, [
    scene.add.circle(0, 0, 40, 0xff5722, 0.45),
    scene.add.circle(0, 0, 29, 0xff7a1a),
    scene.add.circle(-3, -3, 19, 0xffc107),
    scene.add.circle(-6, -6, 9, 0xfffde7),
  ])
  ball.setDepth(DEPTH.ABOVE_PLAYER + 2)
  const sx = from.x
  const sy = from.y
  let lastEmber = 0

  return new Promise((resolve) => {
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 480,
      ease: 'Sine.easeIn',
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0
        ball.setPosition(sx + (to.x - sx) * p, sy + (to.y - sy) * p - 130 * Math.sin(p * Math.PI))
        ball.setScale(0.8 + p * 0.6)
        if (p - lastEmber <= 0.05) return
        lastEmber = p
        const color = p % 0.2 > 0.1 ? 0xff7a1a : 0xffc107
        const x = ball.x + Phaser.Math.Between(-10, 10)
        const y = ball.y + Phaser.Math.Between(-10, 10)
        const ember = scene.add.rectangle(x, y, 16, 16, color)
        ember.setDepth(DEPTH.ABOVE_PLAYER)
        scene.tweens.add({
          targets: ember,
          y: y + 26,
          alpha: 0,
          scale: 0.2,
          duration: 420,
          onComplete: () => ember.destroy(),
        })
      },
      onComplete: () => {
        ball.destroy()
        resolve()
      },
    })
  })
}

/** Leaves fly to the target and circle it, passing behind and in front. */
function swirlLeaves(scene: Phaser.Scene, from: EffectSprite, target: EffectSprite): void {
  const size = spriteSize(target)
  const greens = [0x66bb3a, 0x8bd450, 0x2e8b36, 0xc6e05a]
  const outline = [
    [-18, 0],
    [-9, -9],
    [3, -10],
    [18, 0],
    [3, 10],
    [-9, 9],
  ].map(([x, y]) => new Phaser.Math.Vector2(x, y))
  const count = 22
  for (let i = 0; i < count; i++) {
    const leaf = scene.add.graphics()
    leaf.fillStyle(greens[i % greens.length], 1)
    leaf.lineStyle(3, 0x1b5e20, 1)
    leaf.fillPoints(outline, true)
    leaf.strokePoints(outline, true)
    leaf.lineBetween(-18, 0, 12, 0)
    leaf.setDepth(DEPTH.ABOVE_PLAYER + 1)
    leaf.setPosition(from.x, from.y)
    leaf.setScale(0.3)
    const start = (i / count) * Math.PI * 2
    const radius = size * Phaser.Math.FloatBetween(0.45, 0.68)
    const height = Phaser.Math.FloatBetween(-0.35, 0.35) * size
    const centre = { x: target.x, y: target.y }
    scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 1050,
      delay: i * 14,
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0
        const a = start + p * Math.PI * 5
        const orbitX = centre.x + Math.cos(a) * radius
        const orbitY =
          centre.y + height * (1 - p * 0.4) + Math.sin(a) * radius * 0.32 - p * size * 0.12
        const arrived = Math.min(1, p / 0.28)
        leaf.setPosition(from.x + (orbitX - from.x) * arrived, from.y + (orbitY - from.y) * arrived)
        leaf.setAngle(p * 900 + i * 40)
        leaf.setScale(0.3 + 0.8 * arrived)
        const inFront = Math.sin(a) > 0 || arrived < 1
        leaf.setDepth(inFront ? DEPTH.ABOVE_PLAYER + 1 : DEPTH.PLAYER - 1)
        leaf.setAlpha(p > 0.85 ? (1 - p) / 0.15 : 1)
      },
      onComplete: () => leaf.destroy(),
    })
  }
}

/** A forked bolt from the top of the screen to the target; redraw() gives it a new shape. */
function createBolt(
  scene: Phaser.Scene,
  target: EffectSprite,
): { graphics: Phaser.GameObjects.Graphics; redraw: () => void } {
  const graphics = scene.add.graphics()
  graphics.setDepth(DEPTH.ABOVE_PLAYER + 1)
  const endX = target.x
  const endY = target.y

  const redraw = () => {
    const points: Array<[number, number]> = [[endX + Phaser.Math.Between(-40, 40), -20]]
    let y = -20
    while (y < endY) {
      y = Math.min(endY, y + Phaser.Math.Between(34, 58))
      points.push([y < endY ? endX + Phaser.Math.Between(-46, 46) : endX, y])
    }
    graphics.clear()
    for (const [width, color, alpha] of [
      [30, 0xffeb3b, 0.35],
      [15, 0xffeb3b, 1],
      [6, 0xffffff, 1],
    ]) {
      graphics.lineStyle(width, color, alpha)
      strokeLine(graphics, points)
    }
    const [forkX, forkY] = points[Math.floor(points.length / 2)]
    graphics.lineStyle(6, 0xffeb3b, 1)
    for (const side of [-1, 1]) {
      strokeLine(graphics, [
        [forkX, forkY],
        [forkX + side * 44, forkY + 26],
        [forkX + side * 34, forkY + 58],
      ])
    }
  }
  redraw()
  return { graphics, redraw }
}

function strokeLine(
  graphics: Phaser.GameObjects.Graphics,
  [[startX, startY], ...rest]: ReadonlyArray<[number, number]>,
): void {
  graphics.beginPath()
  graphics.moveTo(startX, startY)
  for (const [x, y] of rest) graphics.lineTo(x, y)
  graphics.strokePath()
}
