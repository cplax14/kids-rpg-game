import Phaser from 'phaser'

const { MultiPipeline, MobilePipeline, MULTI_PIPELINE, MOBILE_PIPELINE } =
  Phaser.Renderer.WebGL.Pipelines

/** Makes a drawing program of Phaser's draw letters whole. */
const withWholeLetters = (Pipeline: typeof MultiPipeline): typeof MultiPipeline =>
  class extends Pipeline {
    boot(): void {
      this.config.vertShader = this.config.vertShader?.replace('mediump', 'highp')
      super.boot()
    }

    /**
     * Phaser keeps to whole pixels only while the camera's zoom is a whole number. Between pixels, a
     * graphics card drops and doubles columns of the letters. A text written at a zoom of 1.5 can
     * also ask for half a pixel more than its canvas holds, so it takes its size from the canvas.
     * A map draws over a thousand other quads a frame through here, so those go straight on.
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
      if (object instanceof Phaser.GameObjects.Text && texture) {
        const isUpright = x1 === x0 && y3 === y0
        const isWrittenAtThisSize =
          Math.abs(x3 - x0 - texture.width) < 1 && Math.abs(y1 - y0 - texture.height) < 1
        if (isUpright && isWrittenAtThisSize) {
          // A half goes down, as graphics cards take it for the pictures around the text
          x0 = x1 = Math.ceil(x0 - 0.5)
          y0 = y3 = Math.ceil(y0 - 0.5)
          x3 = x2 = x0 + texture.width
          y1 = y2 = y0 + texture.height
        }
      }
      // prettier-ignore
      return super.batchQuad(
        object, x0, y0, x1, y1, x2, y2, x3, y3,
        u0, v0, u1, v1, tintTL, tintTR, tintBL, tintBR, tintEffect, texture, unit,
      )
    }
  }

/**
 * Draws a whole game with its letters whole, as its `preBoot` callback. Phaser asks the graphics
 * card for `mediump` positions, and some cards, such as AMD ones on Linux, then count in 16 bits.
 * That can miss by over half a pixel, which drops or doubles columns of small letters even where the
 * text itself sits on whole pixels.
 */
export function drawWholeLetters(game: Phaser.Game): void {
  // The renderer exists from BOOT on, and builds its pipelines from these classes only once the
  // default textures have loaded.
  game.events.once(Phaser.Core.Events.BOOT, () => {
    const { renderer } = game
    if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return
    renderer.pipelines.classes.set(MULTI_PIPELINE, withWholeLetters(MultiPipeline))
    // Phaser draws with this one on phones and tablets
    renderer.pipelines.classes.set(MOBILE_PIPELINE, withWholeLetters(MobilePipeline))
  })
}

/**
 * Phaser makes room for the letters by their reach at the text's own size. Written larger, a g can
 * reach a row further down than that, and the canvas would cut the row off.
 */
function writeText(text: Phaser.GameObjects.Text, scale: number): void {
  const { context, style } = text
  const size = parseFloat(String(style.fontSize)) * scale
  context.font = `${style.fontStyle} ${size}px ${style.fontFamily}`
  const { actualBoundingBoxDescent } = context.measureText(style.testString + text.text)
  const { ascent } = style.getTextMetrics()
  // The canvas drops a part of a row, so the letters get a whole one to spare
  const descent = (actualBoundingBoxDescent + 1) / scale
  text.setStyle({ metrics: { ascent, descent, fontSize: ascent + descent }, resolution: scale })
}

function writeAtScale(objects: Phaser.GameObjects.GameObject[], scale: number): void {
  for (const object of objects) {
    if (object instanceof Phaser.GameObjects.Container) {
      if (object.visible) writeAtScale(object.list, scale * object.scaleX)
    } else if (object instanceof Phaser.GameObjects.Text && object.visible) {
      const shownScale = scale * object.scaleX
      // Phaser divides by the resolution, so it can never be zero
      if (shownScale > 0 && object.style.resolution !== shownScale) writeText(object, shownScale)
    }
  }
}

/**
 * Has the browser write each text of a scene at the size it has on the screen, also while it grows
 * or shrinks. Phaser would write it at its own size and stretch the letters, some strokes to two
 * pixels and others to one.
 */
export function writeTextsAtShownSize({ cameras, children, events }: Phaser.Scene): void {
  const write = (): void => writeAtScale(children.list, cameras.main.zoom)
  events.on(Phaser.Scenes.Events.PRE_RENDER, write)
  events.once(Phaser.Scenes.Events.SHUTDOWN, () =>
    events.off(Phaser.Scenes.Events.PRE_RENDER, write),
  )
}
