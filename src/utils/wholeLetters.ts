import Phaser from 'phaser'

const { MultiPipeline, MobilePipeline, MULTI_PIPELINE, MOBILE_PIPELINE } =
  Phaser.Renderer.WebGL.Pipelines

type Quad = Parameters<Phaser.Renderer.WebGL.Pipelines.MultiPipeline['batchQuad']>

function placeInFullPrecision({ config }: Phaser.Renderer.WebGL.WebGLPipeline): void {
  config.vertShader = config.vertShader?.replace('mediump', 'highp')
}

/**
 * Phaser keeps to whole pixels only while the camera's zoom is a whole number. Between pixels, a
 * graphics card drops and doubles columns of the letters. A text written at a zoom of 1.5 can also
 * ask for half a pixel more than its canvas holds, so it takes its size from the canvas.
 */
function placeOnWholePixels(quad: Quad): Quad {
  const [object, left, top, lowerLeft, bottom, , , right, upperRight] = quad
  const letters = quad[18]
  if (!(object instanceof Phaser.GameObjects.Text) || !letters) return quad
  const isUpright = lowerLeft === left && upperRight === top
  const isWrittenAtThisSize =
    Math.abs(right - left - letters.width) < 1 && Math.abs(bottom - top - letters.height) < 1
  if (!isUpright || !isWrittenAtThisSize) return quad

  // A half goes down, as graphics cards take it for the pictures around the text
  const x = Math.ceil(left - 0.5)
  const y = Math.ceil(top - 0.5)
  const endX = x + letters.width
  const endY = y + letters.height
  const placed: Quad = [...quad]
  placed.splice(1, 8, x, y, x, endY, endX, endY, endX, y)
  return placed
}

class PreciseMultiPipeline extends MultiPipeline {
  boot(): void {
    placeInFullPrecision(this)
    super.boot()
  }

  batchQuad(...quad: Quad): boolean {
    return super.batchQuad(...placeOnWholePixels(quad))
  }
}

/** Phaser draws with this one on phones and tablets. */
class PreciseMobilePipeline extends MobilePipeline {
  boot(): void {
    placeInFullPrecision(this)
    super.boot()
  }

  batchQuad(...quad: Quad): boolean {
    return super.batchQuad(...placeOnWholePixels(quad))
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
    renderer.pipelines.classes.set(MULTI_PIPELINE, PreciseMultiPipeline)
    renderer.pipelines.classes.set(MOBILE_PIPELINE, PreciseMobilePipeline)
  })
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
 * Has the browser write each text of a zoomed scene at the size it has on the screen, also while it
 * grows or shrinks. Phaser would write it at its own size and stretch the letters, some strokes to
 * two pixels and others to one.
 */
export function writeTextsAtShownSize({ cameras, children, events }: Phaser.Scene): void {
  const write = (): void => writeAtScale(children.list, cameras.main.zoom)
  events.on(Phaser.Scenes.Events.PRE_RENDER, write)
  events.once(Phaser.Scenes.Events.SHUTDOWN, () =>
    events.off(Phaser.Scenes.Events.PRE_RENDER, write),
  )
}
