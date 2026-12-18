/**
 * Screen-space overlay: selection, handles, hover, brush, snap guides,
 * binding targets, eraser marks, laser and remote presence. Rendered as one
 * SVG string per frame (cheap: a handful of elements) plus HTML cursor labels.
 */
import { boxCenter } from '../geometry/box'
import { rotate, type Vec } from '../geometry/vec'
import { escapeHtml } from '../markdown/render'
import { smoothOpenPath } from '../shapes/paths'
import type { Editor } from './Editor'
import { getHandles, getSelectionFrame } from './handles'

const f = (n: number) => Math.round(n * 10) / 10
const poly = (pts: Vec[]) => (pts.length ? `M${pts.map((p) => `${f(p.x)},${f(p.y)}`).join('L')}Z` : '')

export class Overlay {
  readonly svg: SVGSVGElement
  readonly cursors: HTMLDivElement

  constructor(private editor: Editor) {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.setAttribute('class', 'napkin-overlay')
    this.cursors = document.createElement('div')
    this.cursors.className = 'napkin-cursors'
    editor.canvas.append(this.svg, this.cursors)
  }

  render() {
    const ed = this.editor
    const parts: string[] = []
    const selected = ed.selectedIds.peek()
    const gesture = ed.gesture.peek()
    const editing = ed.editingId.peek()
    const pageId = ed.pageId.peek()

    // Remote selections.
    for (const [, peer] of ed.peers.peek()) {
      if (peer.pageId !== pageId || !peer.selection?.length) continue
      for (const id of peer.selection) {
        const pts = ed.screenOutline(id)
        if (pts.length) parts.push(`<path d="${poly(pts)}" class="napkin-remote-selection" style="--peer:${escapeHtml(peer.user.color)}"/>`)
      }
      if (peer.editing?.shapeId) {
        const pts = ed.screenOutline(peer.editing.shapeId)
        if (pts.length) parts.push(`<path d="${poly(pts)}" class="napkin-remote-editing" style="--peer:${escapeHtml(peer.user.color)}"/>`)
      }
    }

    // Hover.
    const hovered = ed.hoveredId.peek()
    if (hovered && !selected.includes(hovered) && !gesture && hovered !== editing) {
      const pts = ed.screenOutline(hovered)
      if (pts.length) parts.push(`<path d="${poly(pts)}" class="napkin-hover"/>`)
    }

    // Erasing.
    for (const id of ed.erasingIds.peek()) {
      const pts = ed.screenOutline(id)
      if (pts.length) parts.push(`<path d="${poly(pts)}" class="napkin-erasing"/>`)
    }

    // Binding target.
    const bind = ed.bindingTargetId.peek()
    if (bind) {
      const pts = ed.screenOutline(bind)
      if (pts.length) parts.push(`<path d="${poly(pts)}" class="napkin-binding"/>`)
    }

    // Selection.
    if (selected.length) {
      if (selected.length > 1 || gesture === 'translating') {
        for (const id of selected) {
          const s = ed.getShape(id)
          if (!s || s.type === 'arrow') continue
          parts.push(`<path d="${poly(ed.screenOutline(id))}" class="napkin-selection-shape"/>`)
        }
      }
      const frame = getSelectionFrame(ed)
      const single = selected.length === 1 ? ed.getShape(selected[0]!) : null
      if (frame && single?.type !== 'arrow') {
        const { box, rotation } = frame
        const c = boxCenter(box)
        const corners = [
          { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
        ].map((p) => ed.pageToScreen(rotate(p, rotation, c)))
        parts.push(`<path d="${poly(corners)}" class="napkin-selection${editing ? ' is-editing' : ''}${single?.locked ? ' is-locked' : ''}"/>`)
      }
      if (!gesture || gesture === 'idle') {
        for (const h of getHandles(ed)) {
          if (h.id === 'rotate') parts.push(`<circle cx="${f(h.x)}" cy="${f(h.y)}" r="5" class="napkin-handle napkin-handle-rotate"/>`)
          else if (h.id.startsWith('arrow')) parts.push(`<circle cx="${f(h.x)}" cy="${f(h.y)}" r="${h.id === 'arrow-mid' ? 4.5 : 5.5}" class="napkin-handle napkin-handle-${h.id}"/>`)
          else if (h.id.includes('_')) parts.push(`<rect x="${f(h.x - 4.5)}" y="${f(h.y - 4.5)}" width="9" height="9" rx="2" class="napkin-handle"/>`)
        }
      }
    }

    // Brush.
    const brush = ed.brush.peek()
    if (brush) {
      const a = ed.pageToScreen(brush)
      const b = ed.pageToScreen({ x: brush.x + brush.w, y: brush.y + brush.h })
      parts.push(`<rect x="${f(Math.min(a.x, b.x))}" y="${f(Math.min(a.y, b.y))}" width="${f(Math.abs(b.x - a.x))}" height="${f(Math.abs(b.y - a.y))}" class="napkin-brush"/>`)
    }

    // Snap lines.
    for (const l of ed.snapLines.peek()) {
      if (l.x !== undefined) {
        const a = ed.pageToScreen({ x: l.x, y: l.from })
        const b = ed.pageToScreen({ x: l.x, y: l.to })
        parts.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" class="napkin-snap"/>`)
      } else if (l.y !== undefined) {
        const a = ed.pageToScreen({ x: l.from, y: l.y })
        const b = ed.pageToScreen({ x: l.to, y: l.y })
        parts.push(`<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" class="napkin-snap"/>`)
      }
    }

    // Lasers (ours and peers').
    const laser = ed.laser.peek()
    if (laser.length > 1) parts.push(`<path d="${smoothOpenPath(laser.map((p) => ed.pageToScreen(p)))}" class="napkin-laser"/>`)
    for (const [, peer] of ed.peers.peek()) {
      if (peer.pageId !== pageId || !peer.laser || peer.laser.length < 2) continue
      parts.push(`<path d="${smoothOpenPath(peer.laser.map((p) => ed.pageToScreen(p)))}" class="napkin-laser" style="--peer:${escapeHtml(peer.user.color)}"/>`)
    }

    this.svg.innerHTML = parts.join('')
    this.renderCursors()
  }

  private cursorEls = new Map<number, HTMLDivElement>()

  private renderCursors() {
    const ed = this.editor
    const pageId = ed.pageId.peek()
    const seen = new Set<number>()
    for (const [clientId, peer] of ed.peers.peek()) {
      if (!peer.cursor || peer.pageId !== pageId) continue
      seen.add(clientId)
      let el = this.cursorEls.get(clientId)
      if (!el) {
        el = document.createElement('div')
        el.className = 'napkin-cursor'
        el.innerHTML = `<svg width="18" height="20" viewBox="0 0 18 20"><path d="M2 1.5l13.5 8.2-6.1 1.3-3.2 5.6z" /></svg><span></span>`
        this.cursors.append(el)
        this.cursorEls.set(clientId, el)
      }
      const p = ed.pageToScreen(peer.cursor)
      el.style.transform = `translate(${p.x}px, ${p.y}px)`
      el.style.setProperty('--peer', peer.user.color)
      el.classList.toggle('is-agent', !!peer.user.isAgent)
      const label = el.lastElementChild as HTMLSpanElement
      const name = peer.user.isAgent ? `✦ ${peer.user.name}` : peer.user.name
      if (label.textContent !== name) label.textContent = name
    }
    for (const [id, el] of this.cursorEls) {
      if (!seen.has(id)) {
        el.remove()
        this.cursorEls.delete(id)
      }
    }
  }
}
