/**
 * Presentation mode: frames on the current page become slides, in reading
 * order (rows top to bottom, then left to right).
 */
import type { Editor } from '../editor/Editor'
import type { AnyShape, FrameProps, ShapeRecord } from '../model/schema'

type FrameShape = ShapeRecord<'frame', FrameProps>
import { h } from './dom'
import { ICONS } from './icons'
import type { InkspaceUI } from './index'

export function slideOrder(editor: Editor): FrameShape[] {
  const frames = editor.getPageShapes().filter((s: AnyShape): s is FrameShape => s.type === 'frame' && !s.parentId)
  const sorted = [...frames].sort((a, b) => a.y - b.y)
  const rows: FrameShape[][] = []
  for (const f of sorted) {
    const row = rows[rows.length - 1]
    // Same row when the frame starts above the middle of the row's first frame.
    if (row && f.y < row[0]!.y + row[0]!.h / 2) row.push(f)
    else rows.push([f])
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x))
}

export class Presenter {
  private index = 0
  private slides: FrameShape[] = []
  private bar: HTMLElement | null = null
  private label!: HTMLElement
  private cleanup: (() => void)[] = []

  constructor(private editor: Editor, private ui: InkspaceUI) {}

  get active() {
    return !!this.bar
  }

  start(fromId?: string) {
    if (this.active) return
    const ed = this.editor
    this.slides = slideOrder(ed)
    if (!this.slides.length) {
      this.ui.toast('Add frames (F) to present: each frame becomes a slide.')
      return
    }
    const sel = fromId ?? ed.selectedIds.peek()[0]
    this.index = Math.max(0, this.slides.findIndex((s) => s.id === sel))
    this.ui.closePanel()
    const prevReadOnly = ed.readOnly.peek()
    const prevCamera = ed.camera.peek()
    ed.stopEditing()
    ed.select([])
    ed.readOnly.set(true)
    ed.root.classList.add('is-presenting')
    this.label = h('span', { class: 'inkspace-present-label' })
    this.bar = h('div', { class: 'inkspace-present-bar inkspace-panel', role: 'toolbar', 'aria-label': 'Presentation' },
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Previous slide', html: ICONS.chevronLeft, on: { click: () => this.go(-1) } }),
      this.label,
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Next slide', html: ICONS.chevronRight, on: { click: () => this.go(1) } }),
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Exit presentation', 'data-tip': 'Exit (Esc)', html: ICONS.close, on: { click: () => this.stop() } }),
    )
    this.ui.el.append(this.bar)

    const onKey = (e: KeyboardEvent) => {
      const k = e.key
      let handled = true
      if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'Enter') this.go(e.shiftKey && k === ' ' ? -1 : 1)
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace') this.go(-1)
      else if (k === 'Home') this.show(0)
      else if (k === 'End') this.show(this.slides.length - 1)
      else if (k === 'Escape') this.stop()
      else handled = false
      if (handled) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    const onResize = () => this.show(this.index, false)
    const ro = new ResizeObserver(onResize)
    ro.observe(ed.root)
    const onFs = () => {
      if (!document.fullscreenElement && this.active) this.stop()
    }
    // Slides vanish when deleted by a collaborator; keep the index in range.
    const offChange = ed.store.on('change', () => {
      const next = slideOrder(ed)
      if (!next.length) return this.stop()
      const cur = this.slides[this.index]?.id
      this.slides = next
      this.index = Math.max(0, Math.min(next.length - 1, next.findIndex((s) => s.id === cur)))
      this.updateLabel()
    })
    this.cleanup = [
      () => window.removeEventListener('keydown', onKey, true),
      () => ro.disconnect(),
      () => document.removeEventListener('fullscreenchange', onFs),
      offChange,
      () => {
        ed.readOnly.set(prevReadOnly)
        ed.root.classList.remove('is-presenting')
        ed.animateCamera(prevCamera)
      },
    ]
    if (ed.container.requestFullscreen && document.fullscreenEnabled) {
      ed.container.requestFullscreen().then(() => document.addEventListener('fullscreenchange', onFs), () => {})
    }
    ed.root.focus({ preventScroll: true })
    this.show(this.index)
  }

  go(delta: number) {
    this.show(Math.max(0, Math.min(this.slides.length - 1, this.index + delta)))
  }

  show(i: number, animate = true) {
    const f = this.slides[i]
    if (!f) return
    this.index = i
    this.editor.zoomToBox({ x: f.x, y: f.y, w: f.w, h: f.h }, { animate, padding: 24, maxZoom: 8 })
    this.updateLabel()
  }

  private updateLabel() {
    const f = this.slides[this.index]
    if (!f || !this.label) return
    this.label.textContent = `${this.index + 1} / ${this.slides.length}${f.props.name ? ` · ${f.props.name}` : ''}`
  }

  stop() {
    if (!this.bar) return
    this.bar.remove()
    this.bar = null
    for (const fn of this.cleanup.splice(0)) fn()
    if (document.fullscreenElement === this.editor.container) void document.exitFullscreen().catch(() => {})
  }

  destroy() {
    this.stop()
  }
}
