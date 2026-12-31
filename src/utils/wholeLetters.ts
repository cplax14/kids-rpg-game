import Phaser from 'phaser'

const { MultiPipeline, MobilePipeline, MULTI_PIPELINE, MOBILE_PIPELINE } =
  Phaser.Renderer.WebGL.Pipelines

/**
 * Moves a picture's edge off the middle of a screen pixel. Graphics cards can take a pixel that is
 * exactly on the edge from past it, which draws a stray line from the picture's other side or from
 * its neighbor. All edges move the same way, so tiles still meet.
 */
const offMiddle = (place: number, perUnit: number, step: number): number => {
  const pixels = place * perUnit
  const isOnMiddle = Math.abs(pixels - Math.floor(pixels) - 0.5) < 0.01
  return isOnMiddle ? (pixels + step) / perUnit : place
}

/** Makes a drawing program of Phaser's draw letters whole. */
const withWholeLetters = (Pipeline: typeof MultiPipeline): typeof MultiPipeline =>
  class extends Pipeline {
    /** Pixels for each of the game's units. Kept for a frame, as asking a canvas is slow. */
    private perUnitX = 1
    private perUnitY = 1

    boot(): void {
      this.config.vertShader = this.config.vertShader?.replace('mediump', 'highp')
      super.boot()
    }

    onPreRender(): void {
      const { canvas, width, height } = this.renderer
      this.perUnitX = canvas.width / width
      this.perUnitY = canvas.height / height
    }

    /**
     * Phaser keeps to the game's own units, and only while the camera's zoom is a whole number.
     * Between the screen's pixels, a graphics card drops and doubles columns of the letters. A text
     * can also ask for part of a pixel more than its canvas holds, so it takes its size from the
     * canvas.
     */
    batchQuad(
      object: Phaser.GameObjects.GameObject | null,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
      u0: number,
      v0: number,
      u1: number,
      v1: number,
      tintTL: number,
      tintTR: number,
      tintBL: number,
      tintBR: number,
      tintEffect: number | boolean,
      texture?: Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper,
      unit?: number,
    ): boolean {
      // The corners go from the upper left down and around
      const { perUnitX, perUnitY } = this
      if (object instanceof Phaser.GameObjects.Text && texture) {
        const isUpright = x1 === x0 && y3 === y0
        const isWrittenAtThisSize =
          Math.abs((x3 - x0) * perUnitX - texture.width) < 1.5 &&
          Math.abs((y1 - y0) * perUnitY - texture.height) < 1.5
        if (isUpright && isWrittenAtThisSize) {
          // A half goes down, and so does one that rounding errors put a little higher, or a text
          // would shake as the map moves
          const left = Math.ceil(x0 * perUnitX - 0.501)
          const top = Math.ceil(y0 * perUnitY - 0.501)
          x0 = x1 = left / perUnitX
          y0 = y3 = top / perUnitY
          x3 = x2 = (left + texture.width) / perUnitX
          y1 = y2 = (top + texture.height) / perUnitY
        }
      } else if (object) {
        // The way an AMD card draws such a pixel, so there every picture stays where it was
        x0 = offMiddle(x0, perUnitX, -0.02)
        x1 = offMiddle(x1, perUnitX, -0.02)
        x2 = offMiddle(x2, perUnitX, -0.02)
        x3 = offMiddle(x3, perUnitX, -0.02)
        y0 = offMiddle(y0, perUnitY, 0.02)
        y1 = offMiddle(y1, perUnitY, 0.02)
        y2 = offMiddle(y2, perUnitY, 0.02)
        y3 = offMiddle(y3, perUnitY, 0.02)
      }
      // prettier-ignore
      return super.batchQuad(
        object, x0, y0, x1, y1, x2, y2, x3, y3,
        u0, v0, u1, v1, tintTL, tintTR, tintBL, tintBR, tintEffect, texture, unit,
      )
    }
  }

const MOST_PER_UNIT = 2

/**
 * Draws the game's picture with one pixel for each pixel of the screen it covers. Phaser would draw
 * it at 1280 by 720 and leave the browser to stretch it, which doubles some columns of a letter and
 * not others. Only the picture grows: Phaser still counts in the game's units, so every screen keeps
 * its places. Its effects and cameras for a part of the window set their own size in those units, so
 * a game that uses them must set theirs here too.
 *
 * Every pixel costs time in each frame, so past two for each unit, one pixel drawn fills a square of
 * two by two of the screen's, or more. The browser then enlarges all letters alike, and they are
 * still sharper than at 1280 by 720.
 */
function drawAtScreenSize(
  { canvas, scale }: Phaser.Game,
  renderer: Phaser.Renderer.WebGL.WebGLRenderer,
): void {
  let density = 0
  const fit = (): void => {
    density = window.devicePixelRatio
    const { displaySize, parentSize, canvasBounds, displayScale } = scale
    // Between two of the screen's pixels, the browser would stretch the picture again. Some browsers,
    // such as Chromium while it plays a phone, stretch it to whole pixels of the page as well
    const page = Number.isInteger(density) ? density : 1
    const across = Math.round(displaySize.width * density)
    const enlarged = Math.max(1, Math.ceil(across / (MOST_PER_UNIT * scale.width)))
    const step = page * enlarged
    const shownWidth = Math.max(1, Math.round(across / step)) * step
    const shownHeight =
      Math.max(1, Math.round((shownWidth * scale.height) / scale.width / step)) * step
    const margin = (room: number, size: number): string =>
      `${(Math.round((room * density - size) / 2 / page) * page) / density}px`
    const [width, height] = [shownWidth / enlarged, shownHeight / enlarged]
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    Object.assign(canvas.style, {
      width: `${shownWidth / density}px`,
      height: `${shownHeight / density}px`,
      marginLeft: margin(parentSize.width, shownWidth),
      marginTop: margin(parentSize.height, shownHeight),
    })
    scale.updateBounds()
    displayScale.set(scale.width / canvasBounds.width, scale.height / canvasBounds.height)
  }
  scale.on(Phaser.Scale.Events.RESIZE, fit)
  renderer.on(Phaser.Renderer.Events.PRE_RENDER_CLEAR, () => {
    // Taking the window to another screen can change the density and no size Phaser looks at
    if (window.devicePixelRatio !== density) fit()
    renderer.gl.viewport(0, 0, canvas.width, canvas.height)
    renderer.gl.scissor(0, 0, canvas.width, canvas.height)
  })
}

type DrawText = (
  renderer: Phaser.Renderer.WebGL.WebGLRenderer,
  text: Phaser.GameObjects.Text,
  camera: Phaser.Cameras.Scene2D.Camera,
  parentMatrix?: Phaser.GameObjects.Components.TransformMatrix,
) => void

// Phaser's types leave this out
const { renderWebGL } = Phaser.GameObjects.Text.prototype as unknown as { renderWebGL: DrawText }

/**
 * A text with room around its letters. Phaser measures them at the text's own size, and written at
 * another they can reach past that, where the canvas would cut them off. The room is only on the
 * canvas: the text's size, place and lines stay as Phaser measured them.
 */
class RoomyText extends Phaser.GameObjects.Text {
  /** In the text's own units, and whole pixels on the canvas, so the letters keep their shape. */
  private get room(): number {
    const { resolution, backgroundColor, fixedWidth, fixedHeight } = this.style
    // At its own size a text stays as Phaser writes it. A colored background or a fixed size would
    // take in the room
    if (resolution === 1 || backgroundColor || fixedWidth || fixedHeight) return 0
    // The arrow over a quest's place reaches the furthest seen, a sixteenth of its height
    const reach = this.style.getTextMetrics().fontSize / 10
    const room = (Math.ceil(reach * resolution) + 2) / resolution
    // Phaser rounds a place to whole units with the room taken in, which half a unit would move
    return Number.isInteger(resolution) ? Math.ceil(room) : room
  }

  updateText(): this {
    const { padding, room, style } = this
    const { backgroundColor } = style
    const own = { ...padding }
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      padding[side] = (padding[side] ?? 0) + room
    }
    // Phaser scales a background twice, so behind a text written smaller it ends before the letters do
    style.backgroundColor = ''
    super.updateText()
    style.backgroundColor = backgroundColor
    if (backgroundColor) this.fillBehind(backgroundColor)
    Object.assign(padding, own)
    this.width -= 2 * room
    this.height -= 2 * room
    this.updateDisplayOrigin()
    if (this.input && !this.input.customHitArea) {
      Object.assign(this.input.hitArea, { width: this.width, height: this.height })
    }
    return this
  }

  private fillBehind(color: string): void {
    const { canvas, context, frame } = this
    context.save()
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = color
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.restore()
    frame.source.update()
  }

  renderWebGL(...args: Parameters<DrawText>): void {
    const { originX, originY, room } = this
    this.setDisplayOrigin(this.displayOriginX + room, this.displayOriginY + room)
    renderWebGL(...args)
    this.setOrigin(originX, originY)
  }
}

function writeAtScale(objects: Phaser.GameObjects.GameObject[], scale: number): void {
  for (const object of objects) {
    if (object instanceof Phaser.GameObjects.Container) {
      if (object.visible) writeAtScale(object.list, scale * object.scaleX)
    } else if (object instanceof Phaser.GameObjects.Text && object.visible) {
      const shownScale = scale * object.scaleX
      // Phaser divides by the resolution, so it can never be zero
      if (shownScale > 0 && object.style.resolution !== shownScale) object.setResolution(shownScale)
    }
  }
}

/**
 * Has the browser write each text at the size it has on the screen, also while it grows or shrinks.
 * Phaser would write it at its own size and stretch the letters, some strokes to two pixels and
 * others to one.
 */
function writeTextsAtShownSize({ canvas, scale, scene }: Phaser.Game): void {
  for (const { sys } of scene.scenes) {
    // A scene that does not run has no camera
    const camera = sys.isVisible() && sys.cameras?.main
    // A fight zooms in on a blow, and every text at each step of that is too much to write
    if (!camera || camera.zoomEffect.isRunning) continue
    writeAtScale(sys.displayList.list, (canvas.width / scale.width) * camera.zoom)
  }
}

/**
 * Draws a whole game with its letters whole, as its `preBoot` callback. Phaser asks the graphics
 * card for `mediump` positions, and some cards, such as AMD ones on Linux, then count in 16 bits.
 * That can miss by over half a pixel, which drops or doubles columns of small letters even where the
 * text itself sits on whole pixels.
 */
export function drawWholeLetters(game: Phaser.Game): void {
  const { GameObjectFactory } = Phaser.GameObjects
  GameObjectFactory.remove('text')
  GameObjectFactory.register(
    'text',
    function (
      this: Phaser.GameObjects.GameObjectFactory & { scene: Phaser.Scene },
      ...[x, y, text, style]: Parameters<Phaser.GameObjects.GameObjectFactory['text']>
    ) {
      return this.existing(new RoomyText(this.scene, x, y, text, style ?? {}))
    },
  )
  // The renderer exists from BOOT on, and builds its pipelines from these classes only once the
  // default textures have loaded.
  game.events.once(Phaser.Core.Events.BOOT, () => {
    const { renderer } = game
    // Without WebGL, Phaser draws a text as many times too large as it is written larger
    if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return
    renderer.on(Phaser.Renderer.Events.PRE_RENDER, () => writeTextsAtShownSize(game))
    drawAtScreenSize(game, renderer)
    renderer.pipelines.classes.set(MULTI_PIPELINE, withWholeLetters(MultiPipeline))
    // Phaser draws with this one on phones and tablets
    renderer.pipelines.classes.set(MOBILE_PIPELINE, withWholeLetters(MobilePipeline))
  })
}
