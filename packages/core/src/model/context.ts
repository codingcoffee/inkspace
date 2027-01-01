/**
 * Compact, model-friendly views of a document: a readable outline for LLM
 * context windows, a trimmed JSON form (defaults stripped), and a markdown
 * export of all text content in reading order.
 */
import { boxesOverlap, type Box } from '../geometry/box'
import { shapeBounds } from '../geometry/shape-geometry'
import { DEFAULT_PROPS, isBuiltinType, type AnyShape, type CommentThread, type Terminal } from './schema'
import type { InkspaceStore } from './store'

export interface ContextOptions {
  pageId?: string
  /** Only include these shapes (plus arrows between them). */
  ids?: string[]
  /** Only include shapes intersecting this page-space box. */
  region?: Box
  /** Include markdown of doc cards in full (default true). */
  fullDocs?: boolean
  /** Include comment threads (default true). */
  comments?: boolean
  /** Where the threads come from, when not the store (e.g. an editor's CommentsAdapter). */
  threads?: { getThreads(): CommentThread[] }
  /** Truncate long text to this many characters (default 2000). */
  maxText?: number
}

const r = Math.round

/** Props that differ from the type's defaults. */
export function nonDefaultProps(s: AnyShape): Record<string, unknown> {
  if (!isBuiltinType(s.type)) return s.props
  const defaults = DEFAULT_PROPS[s.type]() as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s.props)) {
    if (k === 'start' || k === 'end' || k === 'points') continue
    if (JSON.stringify(defaults[k]) !== JSON.stringify(v)) out[k] = v
  }
  return out
}

function selectShapes(store: InkspaceStore, opts: ContextOptions): { pageId: string; shapes: AnyShape[] } {
  const pageId = opts.pageId ?? store.getPages()[0]?.id ?? ''
  let shapes = store.getPageShapes(pageId)
  if (opts.ids) {
    const set = new Set(opts.ids)
    for (const id of opts.ids) for (const d of store.getDescendants(id)) set.add(d)
    shapes = shapes.filter((s) => {
      if (set.has(s.id)) return true
      if (s.type !== 'arrow') return false
      const a = s.props.start as Terminal
      const b = s.props.end as Terminal
      return 'shapeId' in a && 'shapeId' in b && set.has(a.shapeId) && set.has(b.shapeId)
    })
  }
  if (opts.region) shapes = shapes.filter((s) => boxesOverlap(shapeBounds(s, store), opts.region!))
  return { pageId, shapes }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… [${text.length - max} more chars]` : text)
const oneLine = (text: string, max = 120) => clip(text.replace(/\s+/g, ' ').trim(), max)

/** A readable outline of a page for an LLM prompt. */
export function toAgentContext(store: InkspaceStore, opts: ContextOptions = {}): string {
  const { pageId, shapes } = selectShapes(store, opts)
  const page = store.getPage(pageId)
  const maxText = opts.maxText ?? 2000
  const out: string[] = []
  const arrows = shapes.filter((s) => s.type === 'arrow')
  const nodes = shapes.filter((s) => s.type !== 'arrow')
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  out.push(`# Page "${page?.name ?? pageId}" (${pageId}): ${plural(nodes.length, 'shape')}, ${plural(arrows.length, 'connection')}`)
  out.push('Coordinates are page units; x grows right, y grows down.')
  out.push('')
  out.push('## Shapes')
  const label = (s: AnyShape) => {
    if (s.type === 'frame') return s.props.name
    if (s.type === 'doc') return (s.text.split('\n').find((l) => l.trim()) ?? '').replace(/^#+\s*/, '')
    return s.text
  }
  for (const s of nodes) {
    const b = shapeBounds(s, store)
    const props = nonDefaultProps(s)
    const propText = Object.entries(props).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ')
    const parts = [`- ${s.id} ${s.type}`]
    const l = label(s)
    if (l) parts.push(JSON.stringify(oneLine(l)))
    parts.push(`at (${r(b.x)},${r(b.y)}) size ${r(b.w)}x${r(b.h)}`)
    if (s.rotation) parts.push(`rot=${s.rotation.toFixed(2)}`)
    if (propText) parts.push(`[${propText}]`)
    if (s.parentId) parts.push(`in ${s.parentId}`)
    if (s.locked) parts.push('locked')
    out.push(parts.join(' '))
  }
  if (arrows.length) {
    out.push('')
    out.push('## Connections')
    const name = (t: Terminal) => ('shapeId' in t ? t.shapeId : `(${r(t.x)},${r(t.y)})`)
    for (const a of arrows) {
      const head = a.props.endHead === 'none' ? (a.props.startHead === 'none' ? '—' : '←') : a.props.startHead === 'none' ? '→' : '↔'
      out.push(`- ${a.id}: ${name(a.props.start)} ${head} ${name(a.props.end)}${a.text ? ` ${JSON.stringify(oneLine(a.text))}` : ''}`)
    }
  }
  const docs = nodes.filter((s) => (s.type === 'doc' || s.type === 'sticky' || s.type === 'text') && s.text.includes('\n'))
  if (docs.length && opts.fullDocs !== false) {
    out.push('')
    out.push('## Text content')
    for (const d of docs) {
      out.push(`### ${d.id} (${d.type})`)
      out.push(d.text.length > maxText ? `${d.text.slice(0, maxText)}… [${d.text.length - maxText} more chars; read_canvas with ids ["${d.id}"] returns the full text]` : d.text)
      out.push('')
    }
  }
  if (opts.comments !== false) {
    const ids = new Set(shapes.map((s) => s.id))
    const threads = (opts.threads ?? store).getThreads().filter((t) => (t.anchor.kind === 'shape' ? ids.has(t.anchor.shapeId) : t.anchor.pageId === pageId))
    if (threads.length) {
      out.push('')
      out.push('## Comments')
      for (const t of threads) out.push(describeThread(t))
    }
  }
  return out.join('\n')
}

function describeThread(t: CommentThread): string {
  const where =
    t.anchor.kind === 'shape' ? `on ${t.anchor.shapeId}` : t.anchor.kind === 'point' ? `at (${r(t.anchor.x)},${r(t.anchor.y)})` : `on region (${r(t.anchor.x)},${r(t.anchor.y)} ${r(t.anchor.w)}x${r(t.anchor.h)})`
  const msgs = t.messages.map((m) => `    - ${m.authorName}: ${oneLine(m.body, 400)}`).join('\n')
  return `- ${t.id} ${where} [${t.resolved ? 'resolved' : 'open'}]\n${msgs}`
}

/** Trimmed JSON records (defaults stripped) for agents that prefer structured input. */
export function toAgentJSON(store: InkspaceStore, opts: ContextOptions = {}) {
  const { pageId, shapes } = selectShapes(store, opts)
  return {
    page: store.getPage(pageId),
    shapes: shapes.map((s) => {
      const o: Record<string, unknown> = { id: s.id, type: s.type }
      if (s.type === 'arrow') {
        o.start = s.props.start
        o.end = s.props.end
        if (s.props.points?.length) o.points = s.props.points
      } else {
        Object.assign(o, { x: r(s.x), y: r(s.y), w: r(s.w), h: r(s.h) })
      }
      if (s.rotation) o.rotation = s.rotation
      if (s.parentId) o.parentId = s.parentId
      if (s.text) o.text = clip(s.text, opts.maxText ?? 2000)
      const props = nonDefaultProps(s)
      if (Object.keys(props).length) o.props = props
      if (Object.keys(s.meta).length) o.meta = s.meta
      return o
    }),
    comments: opts.comments === false ? [] : (opts.threads ?? store).getThreads(),
  }
}

/** All text on a page as one markdown document, frames as sections, in reading order. */
export function exportMarkdown(store: InkspaceStore, pageId?: string): string {
  const pid = pageId ?? store.getPages()[0]?.id ?? ''
  const page = store.getPage(pid)
  const shapes = store.getPageShapes(pid)
  const readingOrder = (list: AnyShape[]) =>
    [...list].sort((a, b) => {
      const ba = shapeBounds(a, store)
      const bb = shapeBounds(b, store)
      // Same row band → left to right, else top to bottom.
      return Math.abs(ba.y - bb.y) < 40 ? ba.x - bb.x : ba.y - bb.y
    })
  const textOf = (s: AnyShape) => (['doc', 'sticky', 'text', 'rect', 'ellipse', 'diamond', 'hexagon', 'triangle', 'cylinder', 'node'].includes(s.type) ? s.text.trim() : '')
  const sections: string[] = [`# ${page?.name ?? 'Untitled'}`]
  const top = readingOrder(shapes.filter((s) => !s.parentId && s.type !== 'arrow'))
  const emit = (s: AnyShape, depth: number) => {
    if (s.type === 'frame' || s.type === 'group') {
      if (s.type === 'frame') sections.push(`${'#'.repeat(Math.min(6, depth + 2))} ${s.props.name}`)
      const kids = readingOrder(store.getChildren(s.id).map((id) => store.getShape(id)!).filter((k) => k.type !== 'arrow'))
      for (const k of kids) emit(k, depth + 1)
      return
    }
    const t = textOf(s)
    if (t) sections.push(t)
  }
  for (const s of top) emit(s, 0)
  return sections.join('\n\n') + '\n'
}
