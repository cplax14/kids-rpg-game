import {
  DEFAULT_REMOVAL,
  removeBackground,
  type KeepMask,
  type Point,
  type Raster,
  type Rect,
  type RemovalSettings,
} from '../image/background'
import { DEFAULT_COLORS, makeSprites } from '../image/pixelArt'
import { h } from './dom'
import { paintRaster, rasterToUrl, type SpriteUrls } from './pictures'

/**
 * The drawing workbench: shows the original with cleared areas hidden, and
 * remakes both sprites after every change. A reopened drawing starts from the
 * default clean-up, so it reports null, "keep the picture as it was", until
 * something is changed.
 */

type Tool = 'patch' | 'eraser' | 'crop'

interface EditorSettings extends RemovalSettings {
  readonly flip: boolean
}

const TOOL_HELP: Readonly<Record<Tool, string>> = {
  patch: 'Click a bit of background that got trapped, like between the legs.',
  eraser: 'Rub out anything that should not be there.',
  crop: 'Drag a box around the monster. Everything outside it goes.',
}

export function createDrawingEditor(
  raster: Raster,
  isReopened: boolean,
  onSprites: (sprites: SpriteUrls | null) => void,
  onClose: () => void,
): HTMLElement {
  let settings: EditorSettings = { ...DEFAULT_REMOVAL, flip: false }
  const untouched = isReopened ? settings : null
  let history: EditorSettings[] = []
  let tool: Tool = 'patch'
  let brush = Math.round(Math.max(raster.width, raster.height) / 40)
  let mask: KeepMask = new Uint8Array(0)
  let drag: { start: Point; last: Point } | null = null
  let scheduled = 0

  const canvas = h('canvas', { className: 'workbench', tabIndex: 0 })
  const help = h('p', { className: 'hint' }, TOOL_HELP[tool])
  const empty = h(
    'p',
    { className: 'problem', hidden: true },
    'Nothing is left! Lower the slider or press Undo.',
  )

  function refresh(): void {
    mask = removeBackground(raster, settings)
    paintWorkbench()
    const sprites = makeSprites(raster, mask, { colors: DEFAULT_COLORS, flip: settings.flip })
    empty.hidden = sprites !== null
    if (settings === untouched) {
      onSprites(null)
    } else if (sprites) {
      onSprites({ battle: rasterToUrl(sprites.battle), icon: rasterToUrl(sprites.icon) })
    }
    undo.disabled = history.length === 0
  }

  function schedule(): void {
    window.cancelAnimationFrame(scheduled)
    scheduled = window.requestAnimationFrame(() => {
      // Closed meanwhile: the workspace may already hold another monster.
      if (canvas.isConnected) refresh()
    })
  }

  function paintWorkbench(): void {
    const data = new Uint8ClampedArray(raster.data)
    for (let i = 0; i < mask.length; i++) if (!mask[i]) data[i * 4 + 3] = 0
    paintRaster(canvas, { ...raster, data })
  }

  function change(next: Partial<EditorSettings>, remember = true): void {
    if (remember) history = [...history, settings].slice(-50)
    settings = { ...settings, ...next }
    schedule()
  }

  function position(event: PointerEvent): Point {
    const box = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - box.left) / box.width) * raster.width,
      y: ((event.clientY - box.top) / box.height) * raster.height,
    }
  }

  function cropBox(a: Point, b: Point): Rect {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    }
  }

  /** Show the stroke straight away; the sprites are remade when the button lifts. */
  function rub(from: Point, to: Point): void {
    const ctx = canvas.getContext('2d')
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (brush / 2)))
    const dabs = Array.from({ length: steps }, (_, i) => ({
      x: from.x + ((to.x - from.x) * (i + 1)) / steps,
      y: from.y + ((to.y - from.y) * (i + 1)) / steps,
      radius: brush,
    }))
    settings = { ...settings, eraser: [...settings.eraser, ...dabs] }
    if (!ctx) return
    ctx.globalCompositeOperation = 'destination-out'
    for (const dab of dabs) {
      ctx.beginPath()
      ctx.arc(dab.x, dab.y, dab.radius, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  canvas.addEventListener('pointerdown', (event) => {
    const point = position(event)
    if (tool === 'patch') {
      change({ patches: [...settings.patches, point] })
      return
    }
    canvas.setPointerCapture(event.pointerId)
    drag = { start: point, last: point }
    if (tool === 'eraser') {
      history = [...history, settings].slice(-50)
      rub(point, point)
    }
  })
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) return
    const point = position(event)
    if (tool === 'eraser') {
      rub(drag.last, point)
    } else {
      paintWorkbench()
      const ctx = canvas.getContext('2d')
      const box = cropBox(drag.start, point)
      if (ctx) {
        ctx.strokeStyle = '#e8452c'
        ctx.lineWidth = raster.width / 200
        ctx.strokeRect(box.x, box.y, box.width, box.height)
      }
    }
    drag = { ...drag, last: point }
  })
  const endDrag = () => {
    if (!drag) return
    const box = cropBox(drag.start, drag.last)
    drag = null
    // A click without a drag is not a crop.
    if (tool === 'crop' && box.width > 8 && box.height > 8) change({ crop: box })
    else schedule()
  }
  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)

  const toolButton = (name: Tool, label: string) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(tool === name),
        onclick: (event: Event) => {
          tool = name
          help.textContent = TOOL_HELP[name]
          brushRow.hidden = name !== 'eraser'
          const buttons = (event.currentTarget as HTMLElement).parentElement?.children ?? []
          for (const b of buttons) b.setAttribute('aria-pressed', String(b === event.currentTarget))
        },
      },
      label,
    )

  const tolerance = h('input', {
    type: 'range',
    min: '0',
    max: '100',
    value: String(settings.tolerance),
    id: 'tolerance',
    onpointerdown: () => (history = [...history, settings].slice(-50)),
    oninput: () => change({ tolerance: Number(tolerance.value) }, false),
  })
  const specks = h('input', {
    type: 'checkbox',
    checked: settings.removeSpecks,
    onchange: () => change({ removeSpecks: specks.checked }),
  })
  const flip = h('input', {
    type: 'checkbox',
    onchange: () => change({ flip: flip.checked }),
  })
  const brushRow = h(
    'label',
    { className: 'slider', hidden: true },
    h('span', {}, 'Eraser size'),
    h('input', {
      type: 'range',
      min: '2',
      max: String(Math.round(Math.max(raster.width, raster.height) / 10)),
      value: String(brush),
      oninput: (event: Event) => (brush = Number((event.target as HTMLInputElement).value)),
    }),
  )
  const syncControls = () => {
    tolerance.value = String(settings.tolerance)
    specks.checked = settings.removeSpecks
    flip.checked = settings.flip
  }
  const undo = h(
    'button',
    {
      type: 'button',
      onclick: () => {
        const previous = history.at(-1)
        if (!previous) return
        settings = previous
        history = history.slice(0, -1)
        syncControls()
        schedule()
      },
    },
    'Undo',
  )
  const startOver = h(
    'button',
    {
      type: 'button',
      onclick: () => {
        change({ ...DEFAULT_REMOVAL, flip: false })
        syncControls()
      },
    },
    'Start over',
  )

  refresh()

  return h(
    'div',
    { className: 'editor' },
    h('div', { className: 'workbench-frame' }, canvas),
    h(
      'div',
      { className: 'editor-tools' },
      h(
        'label',
        { className: 'slider' },
        h('span', {}, 'How much background to remove'),
        tolerance,
      ),
      h(
        'div',
        { className: 'segmented', role: 'group', 'aria-label': 'Drawing tools' },
        toolButton('patch', 'Clear a patch'),
        toolButton('eraser', 'Eraser'),
        toolButton('crop', 'Crop'),
      ),
      help,
      brushRow,
      h('label', { className: 'check' }, specks, 'Tidy up tiny specks'),
      h('label', { className: 'check' }, flip, 'Flip it to look right, like the game monsters'),
      empty,
      isReopened &&
        h(
          'p',
          { className: 'hint' },
          'Your picture stays as it is until you change something here. ' +
            'Changes start again from the whole drawing.',
        ),
      h(
        'div',
        { className: 'row' },
        undo,
        startOver,
        h(
          'button',
          { type: 'button', className: 'main', onclick: onClose },
          'Done with the drawing',
        ),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              onSprites(null)
              onClose()
            },
          },
          'Cancel',
        ),
      ),
    ),
  )
}
