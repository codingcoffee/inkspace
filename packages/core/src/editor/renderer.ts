/**
 * DOM renderer: one positioned element per shape, patched only when its
 * record changes. The camera is a single CSS transform on the world layer;
 * off-screen shapes are hidden (culled) without being destroyed.
 */
import { boxesOverlap, expandBox } from '../geometry/box'
import type { AnyShape } from '../model/schema'
import type { RenderContext } from '../shapes/types'
import type { Editor } from './Editor'

/** Below this zoom the canvas drops shadows and other paint-heavy details. */
const FAR_ZOOM = 0.3
/**
 * Below this zoom text is too small to read (15px body text is ~1.5px), so it
 * is swapped for placeholder lines. Above it, text stays visible: a doc that
 * goes blank while you can still make out its layout looks broken.
 */
const TINY_ZOOM = 0.1

interface Entry {
  el: HTMLDivElement
  shape: AnyShape | null
  type: string
  visible: boolean
  selected: boolean
  editing: boolean
  zoomBucket: number
}

export class Renderer {
  private entries = new Map<string, Entry>()
  private order: string[] = []
  private lastZoom = 0
  private far = false
  private tiny = false
  private pageId: string | null = null
  private grid: HTMLDivElement

  constructor(private editor: Editor) {
    this.grid = document.createElement('div')
    this.grid.className = 'inkspace-grid'
    editor.canvas.prepend(this.grid)
  }

  getElement(id: string): HTMLDivElement | null {
    return this.entries.get(id)?.el ?? null
  }

  destroy() {
    for (const [, e] of this.entries) this.unmount(e)
    this.entries.clear()
    this.grid.remove()
    this.editor.root.classList.remove('is-far', 'is-tiny')
  }

  /** Render everything (dirty === null) or just the given shape ids. */
  render(dirty: Set<string> | null) {
    const ed = this.editor
    const cam = ed.camera.peek()
    const pageId = ed.pageId.peek()
    ed.world.style.transform = `scale(${cam.z}) translate(${cam.x}px, ${cam.y}px)`
    // Level of detail: far out, shadows cost paint time on every frame; tiny, text is unreadable.
    const far = cam.z < FAR_ZOOM
    if (far !== this.far) {
      this.far = far
      ed.root.classList.toggle('is-far', far)
    }
    const tiny = cam.z < TINY_ZOOM
    if (tiny !== this.tiny) {
      this.tiny = tiny
      ed.root.classList.toggle('is-tiny', tiny)
    }
    this.renderGrid()

    if (pageId !== this.pageId) {
      // Switching pages: drop all elements.
      for (const [, e] of this.entries) this.unmount(e)
      this.entries.clear()
      this.order = []
      this.pageId = pageId
      dirty = null
    }

    const shapes = ed.getPageShapes(pageId)
    const ids = shapes.map((s) => s.id)
    const zoomChanged = cam.z !== this.lastZoom
    this.lastZoom = cam.z

    // Remove shapes no longer on this page.
    const present = new Set(ids)
    for (const [id, e] of this.entries) {
      if (!present.has(id)) {
        this.unmount(e)
        this.entries.delete(id)
      }
    }

    const viewport = expandBox(ed.getViewportPageBounds(), 200 / cam.z)
    const selected = new Set(ed.selectedIds.peek())
    const editing = ed.editingId.peek()
    const zoomBucket = Math.round(Math.log2(cam.z) * 4)

    for (const s of shapes) {
      let e = this.entries.get(s.id)
      if (e && e.type !== s.type) {
        this.unmount(e)
        this.entries.delete(s.id)
        e = undefined
      }
      if (!e) {
        e = this.mount(s)
        this.entries.set(s.id, e)
      }
      const box = ed.getShapeBounds(s.id)
      const visible = !!box && (s.type === 'group' || boxesOverlap(box, viewport) || s.id === editing)
      if (visible !== e.visible) {
        e.visible = visible
        e.el.style.display = visible ? '' : 'none'
      }
      if (!visible) {
        // Patch lazily once it scrolls into view.
        if (dirty === null || dirty.has(s.id)) e.shape = null
        continue
      }
      const isSel = selected.has(s.id)
      const isEd = editing === s.id
      // Frames scale their titles with zoom; everything else only re-renders on change.
      const needsZoom = zoomChanged && s.type === 'frame' && zoomBucket !== e.zoomBucket
      if (e.shape !== s || e.selected !== isSel || e.editing !== isEd || needsZoom || dirty === null || dirty.has(s.id)) {
        this.patch(e, s, isSel, isEd, cam.z)
        e.zoomBucket = zoomBucket
      }
    }

    // Keep DOM order in sync with z-order.
    if (!sameOrder(ids, this.order)) {
      const world = ed.world
      let prev: Element | null = null
      for (const id of ids) {
        const el = this.entries.get(id)!.el
        const expected: Element | null = prev ? prev.nextElementSibling : world.firstElementChild
        if (expected !== el) world.insertBefore(el, expected)
        prev = el
      }
      this.order = ids
    }
  }

  /**
   * Run `fn` against a shape's up-to-date element, even when it is culled
   * off-screen (it is laid out invisibly for the measurement).
   */
  measure<T>(id: string, fn: (el: HTMLElement) => T): T | null {
    const e = this.entries.get(id)
    if (!e || !this.editor.getShape(id)) return null
    if (!e.visible || !e.shape) this.update(id, !e.shape)
    if (e.visible) return fn(e.el)
    e.el.style.visibility = 'hidden'
    e.el.style.display = ''
    try {
      return fn(e.el)
    } finally {
      e.el.style.display = 'none'
      e.el.style.visibility = ''
    }
  }

  /** Force a re-render of one shape now (e.g. entering or leaving edit mode). */
  update(id: string, force = false) {
    const e = this.entries.get(id)
    const s = this.editor.getShape(id)
    if (!e || !s) return
    if (force) e.shape = null
    this.patch(e, s, this.editor.selectedIds.peek().includes(id), this.editor.editingId.peek() === id, this.editor.camera.peek().z)
  }

  private mount(s: AnyShape): Entry {
    const el = document.createElement('div')
    el.className = 'inkspace-shape'
    el.dataset.shapeId = s.id
    el.dataset.type = s.type
    const util = this.editor.getUtil(s.type)
    util.mount(el, s, this.ctx(false, false))
    return { el, shape: null, type: s.type, visible: true, selected: false, editing: false, zoomBucket: NaN }
  }

  private unmount(e: Entry) {
    this.editor.getUtil(e.type).unmount?.(e.el)
    e.el.remove()
  }

  private ctx(selected: boolean, editing: boolean): RenderContext {
    return { editor: this.editor, zoom: this.editor.camera.peek().z, selected, editing }
  }

  private patch(e: Entry, s: AnyShape, selected: boolean, editing: boolean, zoom: number) {
    const ed = this.editor
    const util = ed.getUtil(s.type)
    const box = util.getBox ? util.getBox(s, ed) : s
    const st = e.el.style
    const w = Math.max(0, box.w)
    const h = Math.max(0, box.h)
    st.width = `${w}px`
    st.height = `${h}px`
    st.transform = s.rotation && s.type !== 'arrow' ? `translate(${box.x}px, ${box.y}px) rotate(${s.rotation}rad)` : `translate(${box.x}px, ${box.y}px)`
    st.transformOrigin = `${w / 2}px ${h / 2}px`
    e.el.classList.toggle('is-selected', selected)
    e.el.classList.toggle('is-editing', editing)
    e.el.classList.toggle('is-locked', s.locked)
    util.update(e.el, s, e.shape, { editor: ed, zoom, selected, editing })
    e.shape = s
    e.selected = selected
    e.editing = editing
  }

  private gridState = ''

  private renderGrid() {
    const ed = this.editor
    const show = ed.showGrid.peek()
    const cam = ed.camera.peek()
    const size = ed.options.gridSize ?? 24
    // Coarser grid when zoomed out so dots never get dense.
    let step = size * cam.z
    while (step < 14) step *= 4
    const key = `${show}|${step}|${cam.x}|${cam.y}|${cam.z}`
    if (key === this.gridState) return
    this.gridState = key
    const g = this.grid.style
    g.display = show ? '' : 'none'
    if (!show) return
    g.backgroundSize = `${step}px ${step}px`
    g.backgroundPosition = `${(cam.x * cam.z) % step}px ${(cam.y * cam.z) % step}px`
    g.opacity = String(Math.min(1, Math.max(0.35, (step - 10) / 24)))
  }
}

function sameOrder(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
