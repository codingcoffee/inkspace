/**
 * The inkspace model for the Go engine (go/engine): reads boards and applies agent
 * operations and Mermaid diagrams to them, in a JavaScript runtime embedded in Go.
 * Built into ../inkspace.js by scripts/build-go-engine.ts; don't edit that file.
 *
 * Every call starts from the board's Yjs updates and builds a fresh document, so
 * nothing carries over between calls or boards. Edits come back as one Yjs update.
 */
import * as Y from 'yjs'
import { shapeBounds } from '../../../packages/core/src/geometry/shape-geometry'
import { unionBoxes } from '../../../packages/core/src/geometry/box'
import {
  applyOps, exportMarkdown, exportMermaid, importMermaid, InkspaceStore, isMermaid, toAgentContext, toAgentJSON,
  type CommentThread, type ContextOptions, type Op, type OpResult,
} from '../../../packages/core/src/model'

interface User { id: string; name: string }

interface ReadOptions {
  format?: 'text' | 'json' | 'markdown' | 'mermaid'
  page?: string
  ids?: string[]
  /** Threads to include instead of the board's own, e.g. from the app's comment backend. */
  threads?: CommentThread[]
  /** Leave comments out. */
  noComments?: boolean
}

interface EditOptions {
  agent?: string
  user?: User
  page?: string
  allowComments?: boolean
  denyOps?: string[]
  x?: number
  y?: number
}

interface EditOutput {
  /** The Yjs update, or null when nothing changed. */
  update: ArrayBuffer | null
  /** OpResult as JSON. */
  result: string
  /** Where the agent's cursor goes, as presence JSON, or "" for none. */
  presence: string
}

const COMMENT_OPS = new Set(['comment', 'reply', 'resolve'])
const MAX_OPS = 2000

function load(updates: ArrayBuffer[]) {
  const doc = new Y.Doc()
  for (const u of updates) Y.applyUpdate(doc, new Uint8Array(u))
  return { doc, store: new InkspaceStore(doc) }
}

function pageFor(store: InkspaceStore, page?: string): string | undefined {
  const pages = store.getPages()
  if (!page) return pages[0]?.id
  const match = pages.find((p) => p.id === page || p.name === page)
  if (!match) throw new Error(`page not found: ${page}`)
  return match.id
}

function read(updates: ArrayBuffer[], optionsJSON: string): string {
  const o = JSON.parse(optionsJSON || '{}') as ReadOptions
  const { store } = load(updates)
  const pageId = pageFor(store, o.page)
  const opts: ContextOptions = {
    pageId,
    ids: o.ids?.length ? o.ids : undefined,
    // Shapes asked for by id come back with their full text.
    ...(o.ids?.length ? { maxText: 200_000 } : {}),
    ...(o.threads ? { threads: { getThreads: () => o.threads! } } : {}),
    ...(o.noComments ? { comments: false } : {}),
  }
  switch (o.format ?? 'text') {
    case 'json':
      return JSON.stringify(toAgentJSON(store, opts))
    case 'markdown':
      return pageId ? exportMarkdown(store, pageId) : ''
    case 'mermaid':
      return pageId ? exportMermaid(store, pageId) : ''
    case 'text':
      return toAgentContext(store, opts)
    default:
      throw new Error('format must be text, json, markdown or mermaid')
  }
}

/** Runs fn on the board and collects what it changed as one update. */
function edit(updates: ArrayBuffer[], o: EditOptions, fn: (store: InkspaceStore, origin: string, pageId: string) => { result: OpResult; touched: string[] }): EditOutput {
  const { doc, store } = load(updates)
  const agent = (o.agent || 'assistant').slice(0, 64)
  const origin = `agent:${agent}`
  const changes: Uint8Array[] = []
  doc.on('update', (u: Uint8Array) => changes.push(u))
  store.ensureDefaultPage(origin)
  const { result, touched } = fn(store, origin, pageFor(store, o.page)!)
  const update = changes.length ? Y.mergeUpdates(changes) : null
  return {
    update: update ? (update.buffer.slice(update.byteOffset, update.byteOffset + update.byteLength) as ArrayBuffer) : null,
    result: JSON.stringify(result),
    presence: presenceFor(store, agent, touched),
  }
}

/** A cursor for the agent at the corner of what it just touched, like the Bun server shows. */
function presenceFor(store: InkspaceStore, agent: string, ids: string[]): string {
  ids = [...new Set(ids)] // layout reports shapes the batch also created
  const shapes = ids.map((id) => store.getShape(id)).filter((s) => !!s)
  if (!shapes.length) return ''
  const box = unionBoxes(shapes.map((s) => shapeBounds(s, store)))
  return JSON.stringify({
    user: { id: `agent:${agent}`, name: agent, color: '#7b4fe0', isAgent: true },
    pageId: shapes[0]!.pageId,
    cursor: box ? { x: box.x + box.w, y: box.y + box.h } : null,
    selection: ids,
  })
}

const failed = (message: string, op = 0): OpResult => ({ ok: false, ids: {}, created: [], updated: [], deleted: [], threads: [], errors: [{ op, path: '', message }] })

function apply(updates: ArrayBuffer[], opsJSON: string, optionsJSON: string): EditOutput {
  const o = JSON.parse(optionsJSON || '{}') as EditOptions
  const ops = JSON.parse(opsJSON) as Op[]
  if (!Array.isArray(ops)) return { update: null, result: JSON.stringify(failed('ops must be an array')), presence: '' }
  if (ops.length > MAX_OPS) return { update: null, result: JSON.stringify(failed(`too many ops in one batch (max ${MAX_OPS})`)), presence: '' }
  if (!o.allowComments) {
    const i = ops.findIndex((op) => op && COMMENT_OPS.has((op as { op?: string }).op ?? ''))
    if (i >= 0) return { update: null, result: JSON.stringify(failed('comment ops are not allowed: comments are handled by the app', i)), presence: '' }
  }
  return edit(updates, o, (store, origin, pageId) => {
    const agent = origin.slice('agent:'.length)
    const user = o.user
    const result = applyOps(store, ops, {
      origin,
      pageId,
      author: user ? { id: user.id, name: agent === user.name ? agent : `${agent} (via ${user.name})`.slice(0, 120) } : { id: origin, name: agent },
      meta: { source: { agent } },
      deny: o.denyOps,
    })
    return { result, touched: result.ok ? [...result.created, ...result.updated] : [] }
  })
}

function mermaid(updates: ArrayBuffer[], source: string, optionsJSON: string): EditOutput {
  const o = JSON.parse(optionsJSON || '{}') as EditOptions
  // The parser is lenient (any text becomes boxes); a model is better off told.
  if (!isMermaid(source)) throw new Error('not a Mermaid flowchart: start it with "flowchart" or "graph" and a direction, e.g. "flowchart LR"')
  // A diagram is shapes and arrows: refuse it when the app turned those ops off.
  const off = ['create', 'connect'].find((op) => o.denyOps?.includes(op))
  if (off) throw new Error(`importing Mermaid adds shapes and arrows, and the ${off} op is turned off on this board`)
  return edit(updates, o, (store, origin, pageId) => {
    const agent = origin.slice('agent:'.length)
    const res = importMermaid(store, source, { origin, pageId, x: o.x, y: o.y, meta: { source: { agent } } })
    const result: OpResult = { ok: true, ids: res.ids, created: res.created, updated: [], deleted: [], threads: [], errors: [] }
    return { result, touched: res.created }
  })
}

;(globalThis as Record<string, unknown>).inkspaceEngine = { read, apply, mermaid }
