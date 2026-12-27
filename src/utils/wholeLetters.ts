import Phaser from 'phaser'

const { MultiPipeline, MobilePipeline, MULTI_PIPELINE, MOBILE_PIPELINE } =
  Phaser.Renderer.WebGL.Pipelines

function placeInFullPrecision({ config }: Phaser.Renderer.WebGL.WebGLPipeline): void {
  config.vertShader = config.vertShader?.replace('mediump', 'highp')
}

class PreciseMultiPipeline extends MultiPipeline {
  boot(): void {
    placeInFullPrecision(this)
    super.boot()
  }
}

/** Phaser draws with this one on phones and tablets. */
class PreciseMobilePipeline extends MobilePipeline {
  boot(): void {
    placeInFullPrecision(this)
    super.boot()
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
