/** Bottom-right zoom controls and a minimap. */
import type { Editor } from '../editor/Editor'
import { unionBoxes, type Box } from '../geometry/box'
import { h, Scope } from './dom'
import { ICONS } from './icons'

export class ZoomControls {
  readonly el: HTMLElement
  private scope = new Scope()

  constructor(editor: Editor, onToggleMinimap: () => void) {
    const pct = h('button', { class: 'inkspace-btn inkspace-zoom-pct', type: 'button', 'aria-label': 'Reset zoom', 'data-tip': 'Reset to 100% · ⇧0', on: { click: () => editor.resetZoom() } })
    this.el = h('div', { class: 'inkspace-zoom inkspace-panel' },
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Toggle minimap', 'data-tip': 'Minimap', html: ICONS.map, on: { click: onToggleMinimap } }),
      h('span', { class: 'inkspace-sep' }),
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Zoom out', 'data-tip': 'Zoom out · ⌘−', html: ICONS.minus, on: { click: () => editor.zoomOut() } }),
      pct,
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Zoom in', 'data-tip': 'Zoom in · ⌘+', html: ICONS.plus, on: { click: () => editor.zoomIn() } }),
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Zoom to fit', 'data-tip': 'Zoom to fit · ⇧1', html: ICONS.fit, on: { click: () => editor.zoomToFit() } }),
    )
    this.scope.effect(() => {
      pct.textContent = `${Math.round(editor.camera.get().z * 100)}%`
    })
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}

const W = 200
const H = 128

export class Minimap {
  readonly el: HTMLElement
  private canvas: HTMLCanvasElement
  private scope = new Scope()
  private raf = 0
  /** Page box shown in the minimap, and its scale. */
  private view: { box: Box; scale: number } | null = null

  constructor(private editor: Editor) {
    this.canvas = h('canvas', { width: W * devicePixelRatio, height: H * devicePixelRatio, style: `width:${W}px;height:${H}px`, 'aria-hidden': 'true' })
    this.el = h('div', { class: 'inkspace-minimap inkspace-panel', role: 'img', 'aria-label': 'Minimap' }, this.canvas)
    this.scope.effect(() => {
      editor.docVersion.get()
      editor.camera.get()
      editor.viewportSize.get()
      editor.pageId.get()
      editor.selectedIds.get()
      editor.theme.get()
      this.schedule()
    })
    let dragging = false
    const move = (e: PointerEvent) => {
      if (!this.view) return
      const r = this.canvas.getBoundingClientRect()
      const p = { x: this.view.box.x + (e.clientX - r.left) / this.view.scale, y: this.view.box.y + (e.clientY - r.top) / this.view.scale }
      editor.centerOn(p, !dragging)
    }
    this.canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      this.canvas.setPointerCapture(e.pointerId)
      move(e)
      dragging = true
    })
    this.canvas.addEventListener('pointermove', (e) => dragging && move(e))
    const end = () => (dragging = false)
    this.canvas.addEventListener('pointerup', end)
    this.canvas.addEventListener('pointercancel', end)
    this.scope.add(() => cancelAnimationFrame(this.raf))
  }

  private schedule() {
    if (this.raf || this.el.hidden) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.draw()
    })
  }

  show(visible: boolean) {
    this.el.hidden = !visible
    if (visible) this.schedule()
  }

  private draw() {
    const ed = this.editor
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    const dpr = devicePixelRatio
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const vp = ed.getViewportPageBounds()
    const shapes = ed.getPageShapes().filter((s) => !s.parentId || ed.getShape(s.parentId)?.type !== 'group')
    const boxes = shapes.map((s) => ed.getShapeBounds(s.id)).filter((b): b is Box => !!b)
    const content = (boxes.length && unionBoxes(boxes)) || vp
    let box: Box = unionBoxes([content, vp])!
    const pad = Math.max(box.w, box.h) * 0.06
    box = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }
    const scale = Math.min(W / box.w, H / box.h)
    // Center the content within the minimap.
    box = { x: box.x - (W / scale - box.w) / 2, y: box.y - (H / scale - box.h) / 2, w: W / scale, h: H / scale }
    this.view = { box, scale }
    const css = getComputedStyle(ed.root)
    const selected = new Set(ed.selectedIds.peek())
    const muted = css.getPropertyValue('--inkspace-muted').trim() || '#888'
    const accent = css.getPropertyValue('--inkspace-accent').trim() || '#4f7cff'
    shapes.forEach((s, i) => {
      const b = boxes[i]
      if (!b) return
      const x = (b.x - box.x) * scale
      const y = (b.y - box.y) * scale
      const w = Math.max(1.5, b.w * scale)
      const hh = Math.max(1.5, b.h * scale)
      const color = (s.props as { color?: string }).color
      ctx.globalAlpha = s.type === 'frame' ? 0.18 : 0.55
      ctx.fillStyle = selected.has(s.id) ? accent : color ? css.getPropertyValue(`--inkspace-${color}`).trim() || muted : muted
      if (s.type === 'arrow' || s.type === 'draw') ctx.globalAlpha = 0.35
      ctx.fillRect(x, y, w, hh)
    })
    const vx = (vp.x - box.x) * scale
    const vy = (vp.y - box.y) * scale
    ctx.globalAlpha = 0.08
    ctx.fillStyle = accent
    ctx.fillRect(vx, vy, vp.w * scale, vp.h * scale)
    ctx.globalAlpha = 1
    ctx.strokeStyle = accent
    ctx.lineWidth = 1.5
    ctx.strokeRect(vx + 0.75, vy + 0.75, vp.w * scale - 1.5, vp.h * scale - 1.5)
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
