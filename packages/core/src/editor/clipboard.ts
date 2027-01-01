/**
 * Copy / cut / paste and file drop. Inkspace shapes travel as JSON in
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
  inkspace: 1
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
    return { inkspace: 1, shapes: out }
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
      const props = s.type === 'arrow' ? { ...s.props, start: mapT(s.props.start), end: mapT(s.props.end), points: (s.props.points ?? []).map((p: Vec) => ({ x: p.x + dx, y: p.y + dy })) } : s.props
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

  pastePoint(): Vec {
    const ed = this.editor
    const state = ed.awareness.getLocalState() as { cursor?: Vec | null } | null
    const vp = ed.getViewportPageBounds()
    const cursor = state?.cursor
    if (cursor && cursor.x >= vp.x && cursor.x <= vp.x + vp.w && cursor.y >= vp.y && cursor.y <= vp.y + vp.h) return cursor
    return boxCenter(vp)
  }

  /** Paste or drop arbitrary data at a page point. */
  async pasteData(dt: DataTransfer, at: Vec) {
    if (dt.files.length) {
      await this.insertFiles([...dt.files], at)
      return
    }
    const text = dt.getData('text/plain')
    if (!text) return
    const ed = this.editor
    ed.mark()
    const ids = this.insertText(text, at)
    if (ids.length) ed.select(ids)
    ed.mark()
  }

  /**
   * Insert files at a page point: images become image shapes; Markdown, Mermaid,
   * inkspace JSON, CSV and other text files go through the same rules as pasted
   * text. Several files are fanned out so they don't land on top of each other.
   * Returns the new top-level shape ids and the names of files that were skipped.
   */
  async insertFiles(files: File[], at: Vec): Promise<{ created: string[]; skipped: string[] }> {
    const ed = this.editor
    const created: string[] = []
    const skipped: string[] = []
    ed.mark()
    let x = at.x
    for (const f of files) {
      const point = { x, y: at.y }
      let ids: string[] = []
      if (f.type.startsWith('image/') || IMAGE_EXT.test(f.name)) {
        const id = await this.insertImage(f, point)
        if (id) ids = [id]
      } else if (isTextFile(f)) {
        let text = await f.text()
        if (/\.(csv|tsv)$/i.test(f.name) || f.type === 'text/csv' || f.type === 'text/tab-separated-values') text = csvToMarkdown(text, /\.tsv$/i.test(f.name) ? '\t' : ',')
        ids = this.insertText(text, point, f.name)
      }
      if (!ids.length) {
        skipped.push(f.name)
        continue
      }
      created.push(...ids)
      const box = unionBoxes(ids.map((id) => ed.getShapeBounds(id)!).filter(Boolean))
      if (box) x = box.x + box.w + 60
    }
    if (created.length) ed.select(created)
    ed.mark()
    return { created, skipped }
  }

  /** Insert text by what it looks like (inkspace JSON, Mermaid, a URL, Markdown or plain text). Returns new top-level ids. */
  insertText(text: string, at: Vec, fileName?: string): string[] {
    const ed = this.editor
    const trimmed = text.trim()
    if (!trimmed) return []
    try {
      const json = JSON.parse(trimmed)
      // A full document snapshot (inkspace JSON export) is inserted as shapes; it never replaces the document.
      const data = json && Array.isArray(json.shapes) ? (json.inkspace === 1 ? json : !('inkspace' in json) ? { inkspace: 1, shapes: json.shapes } : null) : null
      if (data) return this.insert(data, { at }).roots
      if (fileName) {
        // Other JSON files: show them as a code block.
        const md = `**${fileName}**\n\n\`\`\`json\n${JSON.stringify(json, null, 2)}\n\`\`\``
        return [ed.createShape({ type: 'doc', x: at.x, y: at.y, h: Math.min(900, 120 + md.split('\n').length * 22), text: md }).id]
      }
    } catch {
      // Not JSON.
    }
    if (isMermaid(trimmed)) {
      const res = ed.agent.importMermaid(trimmed, at)
      return res.created.filter((id) => !ed.getShape(id)?.parentId)
    }
    if (/^https?:\/\/\S+$/.test(trimmed)) {
      if (IMAGE_EXT.test(trimmed)) return [ed.createShape({ type: 'image', x: at.x - 160, y: at.y - 120, props: { src: trimmed, alt: '' } }).id]
      return [ed.createShape({ type: 'text', x: at.x, y: at.y, w: Math.min(480, trimmed.length * 10), h: 28, text: `[${trimmed.replace(/^https?:\/\//, '')}](${trimmed})`, props: { autoSize: true } }).id]
    }
    const looksLikeMarkdown = !!fileName || /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|\|)/m.test(trimmed) || trimmed.split('\n').length > 3
    if (looksLikeMarkdown) {
      const lines = trimmed.split('\n').length
      // Files land with their top-left at the point; pastes are centred on it.
      const pos = fileName ? { x: at.x, y: at.y } : { x: at.x - 190, y: at.y - 40 }
      return [ed.createShape({ type: 'doc', ...pos, h: Math.min(900, 80 + lines * 26), text: trimmed }).id]
    }
    const longest = Math.max(...trimmed.split('\n').map((l) => l.length))
    return [ed.createShape({ type: 'text', x: at.x, y: at.y, w: Math.min(520, longest * 10 + 8), h: trimmed.split('\n').length * 28, text: trimmed, props: { autoSize: longest < 60 } }).id]
  }

  private async insertImage(file: File, at: Vec): Promise<string | null> {
    const ed = this.editor
    let src: string
    if (ed.options.uploadFile) {
      try {
        src = await ed.options.uploadFile(file)
      } catch (err) {
        console.warn('[inkspace] upload failed', err)
        return null
      }
    } else {
      if (file.size > MAX_IMAGE_BYTES) {
        console.warn('[inkspace] image too large to embed; provide options.uploadFile')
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

const TEXT_FILE_EXT = /\.(md|markdown|mdx|mmd|mermaid|txt|text|json|csv|tsv|log|ya?ml)$/i

/** Files the canvas can insert as text. */
export function isTextFile(f: File) {
  return TEXT_FILE_EXT.test(f.name) || f.type.startsWith('text/') || f.type === 'application/json'
}

/** A CSV/TSV file as a Markdown table (first row as the header). */
export function csvToMarkdown(text: string, sep = ','): string {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && !cell) quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  const body = rows.filter((r) => r.some((c) => c.trim())).slice(0, 500)
  if (!body.length) return ''
  const width = Math.max(...body.map((r) => r.length))
  const fmt = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => (r[i] ?? '').trim().replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`
  return [fmt(body[0]!), `|${' --- |'.repeat(width)}`, ...body.slice(1).map(fmt)].join('\n')
}
