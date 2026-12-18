/**
 * Copy / cut / paste and file drop. Napkin shapes travel as JSON in
 * text/plain; external content is turned into the most useful shape:
 * Mermaid → diagram, markdown → doc card, image → image shape, text → text.
 */
import { boxCenter, unionBoxes } from '../geometry/box'
import { routeArrow } from '../geometry/shape-geometry'
import type { Vec } from '../geometry/vec'
import { isMermaid } from '../model/mermaid'
import type { AnyShape, Terminal } from '../model/schema'
import type { ShapeInput } from '../model/store'
import { indexBetween } from '../utils/fractional'
import { shapeId } from '../utils/id'
import type { Editor } from './Editor'

export interface ClipboardData {
  napkin: 1
  shapes: AnyShape[]
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i

export class Clipboard {
  private disposers: (() => void)[] = []

  constructor(private editor: Editor) {
    const doc = editor.root.ownerDocument
    const on = (type: string, fn: (e: ClipboardEvent) => void) => {
      const h = fn as EventListener
      doc.addEventListener(type, h)
      this.disposers.push(() => doc.removeEventListener(type, h))
    }
    on('copy', (e) => this.isActive() && this.onCopy(e, false))
    on('cut', (e) => this.isActive() && this.onCopy(e, true))
    on('paste', (e) => this.isActive() && this.onPaste(e))
  }

  destroy() {
    for (const d of this.disposers) d()
  }

  /** Clipboard events are document-wide: only react when our canvas has focus. */
  private isActive() {
    const root = this.editor.root
    const active = (root.getRootNode() as Document | ShadowRoot).activeElement
    return active === root && !this.editor.editingId.peek()
  }

  serialize(ids: string[]): ClipboardData {
    const ed = this.editor
    const all = new Set<string>()
    for (const id of ids) {
      all.add(id)
      for (const d of ed.store.getDescendants(id)) all.add(d)
    }
    const shapes = ed.getPageShapes().filter((s) => all.has(s.id))
    // Arrows keep bindings only to shapes that are copied with them.
    const out = shapes.map((s) => {
      if (s.type !== 'arrow') return s
      const route = routeArrow(s, ed.store)
      const keep = (t: Terminal, p: Vec): Terminal => ('shapeId' in t && !all.has(t.shapeId) ? { x: p.x, y: p.y } : t)
      return { ...s, props: { ...s.props, start: keep(s.props.start, route.start), end: keep(s.props.end, route.end) } }
    })
    return { napkin: 1, shapes: out }
  }

  /** Insert clipboard shapes with fresh ids, offset or centred on a point. */
  insert(data: ClipboardData, opts: { offset?: Vec; at?: Vec } = {}): { roots: string[]; all: string[] } {
    const ed = this.editor
    const pageId = ed.pageId.peek()
    const idMap = new Map<string, string>()
    for (const s of data.shapes) idMap.set(s.id, shapeId())
    const bounds = unionBoxes(data.shapes.filter((s) => s.type !== 'arrow').map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h })))
    let dx = opts.offset?.x ?? 0
    let dy = opts.offset?.y ?? 0
    if (opts.at && bounds) {
      const c = boxCenter(bounds)
      dx = opts.at.x - c.x
      dy = opts.at.y - c.y
    }
    let top: string | null = null
    for (const s of ed.getPageShapes(pageId)) if (!s.parentId && (top === null || s.index > top)) top = s.index
    const inputs: ShapeInput[] = data.shapes.map((s) => {
      const parentId = s.parentId && idMap.has(s.parentId) ? idMap.get(s.parentId)! : null
      const mapT = (t: Terminal): Terminal => ('shapeId' in t ? { ...t, shapeId: idMap.get(t.shapeId) ?? t.shapeId } : { x: t.x + dx, y: t.y + dy })
      const props = s.type === 'arrow' ? { ...s.props, start: mapT(s.props.start), end: mapT(s.props.end) } : s.props
      let index = s.index
      if (!parentId) index = top = indexBetween(top, null)
      return { ...s, id: idMap.get(s.id)!, pageId, parentId, index, x: s.x + dx, y: s.y + dy, props }
    })
    ed.createShapes(inputs)
    const roots = inputs.filter((i) => !i.parentId).map((i) => i.id!)
    return { roots, all: inputs.map((i) => i.id!) }
  }

  private onCopy(e: ClipboardEvent, cut: boolean) {
    const ed = this.editor
    const ids = ed.selectedIds.peek()
    if (!ids.length || !e.clipboardData) return
    e.preventDefault()
    const data = this.serialize(ids)
    e.clipboardData.setData('text/plain', JSON.stringify(data))
    if (cut) ed.deleteShapes(ids)
  }

  private onPaste(e: ClipboardEvent) {
    if (!e.clipboardData || this.editor.readOnly.peek()) return
    e.preventDefault()
    void this.pasteData(e.clipboardData, this.pastePoint())
  }

  private pastePoint(): Vec {
    const ed = this.editor
    const state = ed.awareness.getLocalState() as { cursor?: Vec | null } | null
    const vp = ed.getViewportPageBounds()
    const cursor = state?.cursor
    if (cursor && cursor.x >= vp.x && cursor.x <= vp.x + vp.w && cursor.y >= vp.y && cursor.y <= vp.y + vp.h) return cursor
    return boxCenter(vp)
  }

  /** Paste or drop arbitrary data at a page point. */
  async pasteData(dt: DataTransfer, at: Vec) {
    const ed = this.editor
    const files = [...dt.files].filter((f) => f.type.startsWith('image/'))
    if (files.length) {
      const created: string[] = []
      let offset = 0
      for (const f of files) {
        const id = await this.insertImage(f, { x: at.x + offset, y: at.y + offset })
        if (id) created.push(id)
        offset += 24
      }
      if (created.length) ed.select(created)
      return
    }
    const text = dt.getData('text/plain')
    if (!text) return
    const trimmed = text.trim()
    ed.mark()
    try {
      const json = JSON.parse(trimmed)
      if (json && json.napkin === 1 && Array.isArray(json.shapes)) {
        const { roots } = this.insert(json, { at })
        ed.select(roots)
        ed.mark()
        return
      }
    } catch {
      // Not napkin JSON.
    }
    if (isMermaid(trimmed)) {
      const res = ed.agent.importMermaid(trimmed, at)
      ed.select(res.created.filter((id) => !ed.getShape(id)?.parentId))
      return
    }
    if (/^https?:\/\/\S+$/.test(trimmed)) {
      if (IMAGE_EXT.test(trimmed)) {
        const s = ed.createShape({ type: 'image', x: at.x - 160, y: at.y - 120, props: { src: trimmed, alt: '' } })
        ed.select([s.id])
      } else {
        const s = ed.createShape({ type: 'text', x: at.x, y: at.y, w: Math.min(480, trimmed.length * 10), h: 28, text: `[${trimmed.replace(/^https?:\/\//, '')}](${trimmed})`, props: { autoSize: true } })
        ed.select([s.id])
      }
      ed.mark()
      return
    }
    const looksLikeMarkdown = /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|\|)/m.test(trimmed) || trimmed.split('\n').length > 3
    if (looksLikeMarkdown) {
      const lines = trimmed.split('\n').length
      const s = ed.createShape({ type: 'doc', x: at.x - 190, y: at.y - 40, h: Math.min(900, 80 + lines * 26), text: trimmed })
      ed.select([s.id])
    } else {
      const longest = Math.max(...trimmed.split('\n').map((l) => l.length))
      const s = ed.createShape({ type: 'text', x: at.x, y: at.y, w: Math.min(520, longest * 10 + 8), h: trimmed.split('\n').length * 28, text: trimmed, props: { autoSize: longest < 60 } })
      ed.select([s.id])
    }
    ed.mark()
  }

  private async insertImage(file: File, at: Vec): Promise<string | null> {
    const ed = this.editor
    let src: string
    if (ed.options.uploadFile) {
      try {
        src = await ed.options.uploadFile(file)
      } catch (err) {
        console.warn('[napkin] upload failed', err)
        return null
      }
    } else {
      if (file.size > MAX_IMAGE_BYTES) {
        console.warn('[napkin] image too large to embed; provide options.uploadFile')
        return null
      }
      src = await readAsDataUrl(file)
    }
    const { w, h } = await imageSize(src)
    const scale = Math.min(1, 640 / Math.max(w, h))
    const s = ed.createShape({ type: 'image', x: at.x - (w * scale) / 2, y: at.y - (h * scale) / 2, w: w * scale, h: h * scale, props: { src, alt: file.name } })
    return s.id
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

function imageSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth || 320, h: img.naturalHeight || 240 })
    img.onerror = () => resolve({ w: 320, h: 240 })
    img.src = src
  })
}
