import Phaser from 'phaser'

const PIPELINE = 'WholeLetters'

/**
 * Draws a text with its letters whole. Phaser asks the graphics card for `mediump` positions, and
 * some cards, such as AMD ones on Linux, then count in 16 bits. That can miss by over half a pixel,
 * which drops or doubles columns of small letters even where the text itself sits on whole pixels.
 */
export function drawWholeLetters(text: Phaser.GameObjects.Text): void {
  const { game, renderer } = text.scene.sys
  if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return

  const { pipelines } = renderer
  if (!pipelines.has(PIPELINE)) {
    const vertShader = pipelines.MULTI_PIPELINE.shaders[0].vertSrc.replace('mediump', 'highp')
    pipelines.add(
      PIPELINE,
      new Phaser.Renderer.WebGL.Pipelines.MultiPipeline({ game, name: PIPELINE, vertShader }),
    )
  }
  text.setPipeline(PIPELINE)
}
