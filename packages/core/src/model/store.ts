/**
 * InkspaceStore wraps a Y.Doc and exposes the document as plain, immutable
 * JSON records (cached and replaced on change). It is DOM-free so it runs in
 * browsers, on the sync server and inside agent tooling alike.
 *
 * Y.Doc layout:
 *   shapes   Y.Map<id, Y.Map>     keys: id,type,pageId,parentId,index,x,y,w,h,rotation,locked,
 *                                 props (Y.Map), text (Y.Text, markdown), meta (plain object)
 *   pages    Y.Map<id, PageRecord>
 *   comments Y.Map<id, Y.Map>     keys: id, anchor, resolved, createdAt, messages (Y.Array)
 *   meta     Y.Map<string, any>
 */
import * as Y from 'yjs'
import { Emitter } from '../utils/emitter'
import { compareIndex, indexBetween } from '../utils/fractional'
import { messageId, pageId, shapeId, threadId } from '../utils/id'
import { simpleDiff } from '../utils/misc'
import {
  DEFAULT_PROPS,
  DEFAULT_SIZE,
  SCHEMA_VERSION,
  isBuiltinType,
  type AnyShape,
  type CommentAnchor,
  type CommentMessage,
  type CommentThread,
  type DocumentSnapshot,
  type PageRecord,
  type Terminal,
} from './schema'

export const DEFAULT_PAGE_ID = 'page:main'
/**
 * The Yjs client id that writes the default page. Every peer builds the same bytes
 * from this id, so the page is one shared edit rather than a separate edit by each
 * browser: a server that never stores it still serves documents that merge cleanly.
 */
export const DEFAULT_PAGE_CLIENT_ID = 1

let defaultPageUpdate: Uint8Array | null = null
/** The Yjs update that adds the default page, identical on every peer. */
export function getDefaultPageUpdate(): Uint8Array {
  if (!defaultPageUpdate) {
    const doc = new Y.Doc()
    doc.clientID = DEFAULT_PAGE_CLIENT_ID
    doc.getMap<PageRecord>('pages').set(DEFAULT_PAGE_ID, { id: DEFAULT_PAGE_ID, name: 'Page 1', index: 'a0' })
    defaultPageUpdate = Y.encodeStateAsUpdate(doc)
    doc.destroy()
  }
  return defaultPageUpdate
}

export interface StoreChange {
  added: Set<string>
  updated: Set<string>
  removed: Set<string>
  pages: boolean
  comments: Set<string>
  /** The transaction origin (e.g. an editor, an agent name, a provider). */
  origin: unknown
  /** True when the change was made on this peer rather than received. */
  local: boolean
}

export interface StoreEvents extends Record<string, unknown> {
  change: StoreChange
}

export type ShapeInput = Partial<Omit<AnyShape, 'props'>> & { type: string; props?: Record<string, unknown> }
export type ShapePatch = Partial<Omit<AnyShape, 'id' | 'type' | 'props'>> & { props?: Record<string, unknown> }

const SHAPE_SCALAR_KEYS = ['id', 'type', 'pageId', 'parentId', 'index', 'x', 'y', 'w', 'h', 'rotation', 'locked'] as const

export class InkspaceStore extends Emitter<StoreEvents> {
  readonly ydoc: Y.Doc
  readonly shapesMap: Y.Map<Y.Map<any>>
  readonly pagesMap: Y.Map<PageRecord>
  readonly commentsMap: Y.Map<Y.Map<any>>
  readonly metaMap: Y.Map<unknown>

  private shapeCache = new Map<string, AnyShape>()
  private committed = new Set<string>()
  private pageOrderCache = new Map<string, AnyShape[]>()
  private childrenCache: Map<string, string[]> | null = null
  private commentCache = new Map<string, CommentThread>()
  private pagesCache: PageRecord[] | null = null
  private bindingsCache: Map<string, Set<string>> | null = null

  constructor(ydoc: Y.Doc = new Y.Doc()) {
    super()
    this.ydoc = ydoc
    this.shapesMap = ydoc.getMap('shapes')
    this.pagesMap = ydoc.getMap('pages')
    this.commentsMap = ydoc.getMap('comments')
    this.metaMap = ydoc.getMap('meta')

    for (const [id, y] of this.shapesMap) {
      this.shapeCache.set(id, readShape(y))
      this.committed.add(id)
    }
    for (const [id, y] of this.commentsMap) this.commentCache.set(id, readThread(y))

    this.shapesMap.observeDeep(this.onShapes)
    this.commentsMap.observeDeep(this.onComments)
    this.pagesMap.observe(this.onPages)
    ydoc.on('afterTransaction', this.flush)
  }

  destroy() {
    this.shapesMap.unobserveDeep(this.onShapes)
    this.commentsMap.unobserveDeep(this.onComments)
    this.pagesMap.unobserve(this.onPages)
    this.ydoc.off('afterTransaction', this.flush)
    this.clear()
  }

  // -------------------------------------------------------------------------
  // Change tracking
  // -------------------------------------------------------------------------

  private pendingChange: StoreChange | null = null

  private change(tr: Y.Transaction): StoreChange {
    // Several observers fire for one transaction; merge them into one event.
    if (!this.pendingChange) {
      this.pendingChange = { added: new Set(), updated: new Set(), removed: new Set(), pages: false, comments: new Set(), origin: tr.origin, local: tr.local }
    }
    return this.pendingChange
  }

  /** Emits the merged change once Yjs has called every observer of a transaction. */
  private flush = () => {
    const c = this.pendingChange
    if (!c) return
    this.pendingChange = null
    this.emit('change', c)
  }

  private onShapes = (events: Y.YEvent<any>[], tr: Y.Transaction) => {
    const c = this.change(tr)
    const touched = new Set<string>()
    for (const ev of events) {
      if (ev.target === this.shapesMap) {
        for (const key of (ev as Y.YMapEvent<unknown>).keysChanged) touched.add(key)
      } else {
        const id = ev.path[0]
        if (typeof id === 'string') touched.add(id)
      }
    }
    for (const id of touched) {
      // `committed` holds ids that existed at the end of the previous transaction,
      // so add/update/remove is classified correctly even though local writes
      // update the cache eagerly mid-transaction.
      const exists = this.shapesMap.has(id)
      const was = this.committed.has(id)
      this.refresh(id)
      if (exists && !was) {
        c.added.add(id)
        this.committed.add(id)
      } else if (!exists && was) {
        c.removed.add(id)
        this.committed.delete(id)
      } else if (exists) c.updated.add(id)
    }
  }

  /** Re-read one shape from the Y.Doc into the cache and drop derived caches. */
  private refresh(id: string) {
    const y = this.shapesMap.get(id)
    if (y) this.shapeCache.set(id, readShape(y))
    else this.shapeCache.delete(id)
    this.pageOrderCache.clear()
    this.childrenCache = null
    this.bindingsCache = null
  }

  private onComments = (events: Y.YEvent<any>[], tr: Y.Transaction) => {
    const c = this.change(tr)
    const touched = new Set<string>()
    for (const ev of events) {
      if (ev.target === this.commentsMap) for (const key of (ev as Y.YMapEvent<unknown>).keysChanged) touched.add(key)
      else if (typeof ev.path[0] === 'string') touched.add(ev.path[0])
    }
    for (const id of touched) {
      const y = this.commentsMap.get(id)
      if (y) this.commentCache.set(id, readThread(y))
      else this.commentCache.delete(id)
      c.comments.add(id)
    }
  }

  private onPages = (_ev: Y.YMapEvent<PageRecord>, tr: Y.Transaction) => {
    this.pagesCache = null
    this.change(tr).pages = true
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  transact<T>(fn: () => T, origin?: unknown): T {
    let result!: T
    this.ydoc.transact(() => {
      result = fn()
    }, origin)
    return result
  }

  getShape<T extends AnyShape = AnyShape>(id: string): T | undefined {
    return this.shapeCache.get(id) as T | undefined
  }

  hasShape(id: string) {
    return this.shapeCache.has(id)
  }

  allShapes(): AnyShape[] {
    return [...this.shapeCache.values()]
  }

  /** Shapes on a page sorted by z-order (parents before their children). */
  getPageShapes(pageId: string): AnyShape[] {
    let list = this.pageOrderCache.get(pageId)
    if (list) return list
    const byParent = new Map<string | null, AnyShape[]>()
    for (const s of this.shapeCache.values()) {
      if (s.pageId !== pageId) continue
      const parent = s.parentId && this.shapeCache.has(s.parentId) ? s.parentId : null
      let arr = byParent.get(parent)
      if (!arr) byParent.set(parent, (arr = []))
      arr.push(s)
    }
    list = []
    const visit = (parent: string | null) => {
      const kids = byParent.get(parent)
      if (!kids) return
      kids.sort((a, b) => compareIndex(a.index, b.index) || (a.id < b.id ? -1 : 1))
      for (const k of kids) {
        list!.push(k)
        visit(k.id)
      }
    }
    visit(null)
    this.pageOrderCache.set(pageId, list)
    return list
  }

  getChildren(id: string): string[] {
    if (!this.childrenCache) {
      this.childrenCache = new Map()
      for (const s of this.shapeCache.values()) {
        if (!s.parentId) continue
        let arr = this.childrenCache.get(s.parentId)
        if (!arr) this.childrenCache.set(s.parentId, (arr = []))
        arr.push(s.id)
      }
      for (const arr of this.childrenCache.values())
        arr.sort((a, b) => compareIndex(this.shapeCache.get(a)!.index, this.shapeCache.get(b)!.index))
    }
    return this.childrenCache.get(id) ?? []
  }

  getDescendants(id: string): string[] {
    // Iterative with a visited set: a corrupt parent cycle must never hang or overflow.
    const out: string[] = []
    const seen = new Set([id])
    const stack = [id]
    while (stack.length) {
      for (const c of this.getChildren(stack.pop()!)) {
        if (seen.has(c)) continue
        seen.add(c)
        out.push(c)
        stack.push(c)
      }
    }
    return out
  }

  /** Arrow ids bound to the given shape. */
  getBoundArrows(id: string): string[] {
    if (!this.bindingsCache) {
      this.bindingsCache = new Map()
      for (const s of this.shapeCache.values()) {
        if (s.type !== 'arrow') continue
        for (const t of [s.props.start, s.props.end] as Terminal[]) {
          if (t && 'shapeId' in t) {
            let set = this.bindingsCache.get(t.shapeId)
            if (!set) this.bindingsCache.set(t.shapeId, (set = new Set()))
            set.add(s.id)
          }
        }
      }
    }
    return [...(this.bindingsCache.get(id) ?? [])]
  }

  getPages(): PageRecord[] {
    if (!this.pagesCache) this.pagesCache = [...this.pagesMap.values()].sort((a, b) => compareIndex(a.index, b.index))
    return this.pagesCache
  }

  getPage(id: string) {
    return this.pagesMap.get(id)
  }

  getYText(id: string): Y.Text | undefined {
    return this.shapesMap.get(id)?.get('text')
  }

  getThreads(): CommentThread[] {
    return [...this.commentCache.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  getThread(id: string) {
    return this.commentCache.get(id)
  }

  getMeta(key: string) {
    return this.metaMap.get(key)
  }

  /** A z-index key above every existing sibling. */
  topIndex(pageId: string, parentId: string | null = null): string {
    let max: string | null = null
    for (const s of this.shapeCache.values())
      if (s.pageId === pageId && (s.parentId ?? null) === parentId && (max === null || s.index > max)) max = s.index
    return indexBetween(max, null)
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  ensureDefaultPage(origin?: unknown): string {
    const pages = this.getPages()
    if (pages.length) return pages[0]!.id
    // Written as client DEFAULT_PAGE_CLIENT_ID, so every peer makes the same edit
    // (byte for byte, see getDefaultPageUpdate) and peers that each create the first
    // page converge on one page and one edit. Not Y.applyUpdate: inside a caller's
    // transaction it would mark the caller's own edits as remote.
    if (Y.getState(this.ydoc.store, DEFAULT_PAGE_CLIENT_ID) === 0) {
      this.transact(() => {
        const own = this.ydoc.clientID
        this.ydoc.clientID = DEFAULT_PAGE_CLIENT_ID
        try {
          this.pagesMap.set(DEFAULT_PAGE_ID, { id: DEFAULT_PAGE_ID, name: 'Page 1', index: 'a0' })
        } finally {
          this.ydoc.clientID = own
        }
      }, origin)
      this.pagesCache = null
      return DEFAULT_PAGE_ID
    }
    // The shared page was added once and later deleted; it can't come back, so add a fresh one.
    return this.createPage('Page 1', undefined, origin).id
  }

  createPage(name: string, id = pageId(), origin?: unknown): PageRecord {
    const pages = this.getPages()
    const page = { id, name, index: indexBetween(pages.at(-1)?.index ?? null, null) }
    this.transact(() => this.pagesMap.set(id, page), origin)
    return page
  }

  updatePage(id: string, patch: Partial<Omit<PageRecord, 'id'>>, origin?: unknown) {
    const page = this.pagesMap.get(id)
    if (page) this.transact(() => this.pagesMap.set(id, { ...page, ...patch }), origin)
  }

  deletePage(id: string, origin?: unknown) {
    this.transact(() => {
      const ids = this.allShapes().filter((s) => s.pageId === id).map((s) => s.id)
      this.deleteShapes(ids)
      for (const t of this.getThreads()) if (t.anchor.kind !== 'shape' && t.anchor.pageId === id) this.commentsMap.delete(t.id)
      this.pagesMap.delete(id)
    }, origin)
  }

  /** Fill in defaults for a partial shape. Does not write. */
  normalizeShape(input: ShapeInput): AnyShape {
    const type = input.type
    const size = DEFAULT_SIZE[type] ?? { w: 100, h: 100 }
    const defaults = isBuiltinType(type) ? (DEFAULT_PROPS[type]() as Record<string, unknown>) : {}
    const pageId = input.pageId ?? this.getPages()[0]?.id ?? DEFAULT_PAGE_ID
    return {
      id: input.id ?? shapeId(),
      type,
      pageId,
      parentId: input.parentId ?? null,
      index: input.index ?? this.topIndex(pageId, input.parentId ?? null),
      x: input.x ?? 0,
      y: input.y ?? 0,
      w: input.w ?? size.w,
      h: input.h ?? size.h,
      rotation: input.rotation ?? 0,
      locked: input.locked ?? false,
      props: { ...defaults, ...(input.props ?? {}) },
      text: input.text ?? '',
      meta: input.meta ?? {},
    }
  }

  createShape(input: ShapeInput, origin?: unknown): AnyShape {
    return this.createShapes([input], origin)[0]!
  }

  createShapes(inputs: ShapeInput[], origin?: unknown): AnyShape[] {
    const shapes = inputs.map((i) => this.normalizeShape(i))
    this.transact(() => {
      for (const s of shapes) {
        const y = new Y.Map<any>()
        for (const k of SHAPE_SCALAR_KEYS) y.set(k, s[k])
        const props = new Y.Map<any>()
        for (const [k, v] of Object.entries(s.props)) props.set(k, owned(v))
        y.set('props', props)
        y.set('text', new Y.Text(s.text))
        y.set('meta', owned(s.meta))
        this.shapesMap.set(s.id, y)
        this.refresh(s.id)
      }
    }, origin)
    return shapes
  }

  updateShape(id: string, patch: ShapePatch, origin?: unknown) {
    this.updateShapes([[id, patch]], origin)
  }

  updateShapes(patches: Iterable<[string, ShapePatch]>, origin?: unknown) {
    this.transact(() => {
      for (const [id, patch] of patches) {
        const y = this.shapesMap.get(id)
        if (!y) continue
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined || k === 'id' || k === 'type') continue
          if (k === 'props') {
            const props = y.get('props') as Y.Map<any>
            for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
              if (pv === undefined) props.delete(pk)
              else if (!shallowSame(props.get(pk), pv)) props.set(pk, owned(pv))
            }
          } else if (k === 'text') {
            writeText(y.get('text'), v as string)
          } else if (y.get(k) !== v) {
            y.set(k, owned(v))
          }
        }
        this.refresh(id)
      }
    }, origin)
  }

  setText(id: string, text: string, origin?: unknown) {
    const t = this.getYText(id)
    if (t) this.transact(() => {
      writeText(t, text)
      this.refresh(id)
    }, origin)
  }

  /** Apply small edits to a shape's text (sorted back to front), so concurrent edits merge. */
  editText(id: string, edits: { index: number; remove: number; insert: string }[], origin?: unknown) {
    const t = this.getYText(id)
    if (t && edits.length) this.transact(() => {
      for (const e of edits) {
        if (e.remove) t.delete(e.index, e.remove)
        if (e.insert) t.insert(e.index, e.insert)
      }
      this.refresh(id)
    }, origin)
  }

  /** Delete shapes, their descendants, and unbind arrows attached to them. */
  deleteShapes(ids: Iterable<string>, origin?: unknown) {
    this.transact(() => {
      const all = new Set<string>()
      for (const id of ids) {
        if (!this.shapeCache.has(id)) continue
        all.add(id)
        for (const d of this.getDescendants(id)) all.add(d)
      }
      for (const id of all) {
        for (const arrowId of this.getBoundArrows(id)) {
          if (all.has(arrowId)) continue
          const arrow = this.shapeCache.get(arrowId)!
          const target = this.shapeCache.get(id)!
          const free = (t: Terminal): Terminal =>
            'shapeId' in t && t.shapeId === id
              ? { x: target.x + target.w * (t.anchor?.x ?? 0.5), y: target.y + target.h * (t.anchor?.y ?? 0.5) }
              : t
          this.updateShape(arrowId, { props: { start: free(arrow.props.start), end: free(arrow.props.end) } })
        }
        // Comments anchored to the shape become point comments at its last position.
        for (const t of this.getThreads()) {
          if (t.anchor.kind === 'shape' && t.anchor.shapeId === id) {
            const s = this.shapeCache.get(id)!
            this.commentsMap.get(t.id)?.set('anchor', { kind: 'point', pageId: s.pageId, x: s.x + t.anchor.dx, y: s.y + t.anchor.dy })
          }
        }
      }
      for (const id of all) {
        this.shapesMap.delete(id)
        this.refresh(id)
      }
    }, origin)
  }

  setMeta(key: string, value: unknown, origin?: unknown) {
    this.transact(() => this.metaMap.set(key, value), origin)
  }

  // -------------------------------------------------------------------------
  // Comments
  // -------------------------------------------------------------------------

  createThread(anchor: CommentAnchor, message: Omit<CommentMessage, 'id' | 'createdAt' | 'editedAt'>, origin?: unknown): CommentThread {
    const id = threadId()
    const now = Date.now()
    this.transact(() => {
      const y = new Y.Map<any>()
      y.set('id', id)
      y.set('anchor', anchor)
      y.set('resolved', false)
      y.set('createdAt', now)
      const msgs = new Y.Array<CommentMessage>()
      msgs.push([{ id: messageId(), createdAt: now, editedAt: null, ...message }])
      y.set('messages', msgs)
      this.commentsMap.set(id, y)
    }, origin)
    return readThread(this.commentsMap.get(id)!)
  }

  addReply(threadId: string, message: Omit<CommentMessage, 'id' | 'createdAt' | 'editedAt'>, origin?: unknown): CommentMessage | undefined {
    const y = this.commentsMap.get(threadId)
    if (!y) return
    const msg: CommentMessage = { id: messageId(), createdAt: Date.now(), editedAt: null, ...message }
    this.transact(() => (y.get('messages') as Y.Array<CommentMessage>).push([msg]), origin)
    return msg
  }

  editMessage(threadId: string, msgId: string, body: string, origin?: unknown) {
    const arr = this.commentsMap.get(threadId)?.get('messages') as Y.Array<CommentMessage> | undefined
    if (!arr) return
    const i = arr.toArray().findIndex((m) => m.id === msgId)
    if (i < 0) return
    const msg = arr.get(i)
    this.transact(() => {
      arr.delete(i, 1)
      arr.insert(i, [{ ...msg, body, editedAt: Date.now() }])
    }, origin)
  }

  deleteMessage(threadId: string, msgId: string, origin?: unknown) {
    const y = this.commentsMap.get(threadId)
    const arr = y?.get('messages') as Y.Array<CommentMessage> | undefined
    if (!arr) return
    const i = arr.toArray().findIndex((m) => m.id === msgId)
    if (i < 0) return
    this.transact(() => {
      if (arr.length === 1) this.commentsMap.delete(threadId)
      else arr.delete(i, 1)
    }, origin)
  }

  setThreadResolved(threadId: string, resolved: boolean, origin?: unknown) {
    const y = this.commentsMap.get(threadId)
    if (y) this.transact(() => y.set('resolved', resolved), origin)
  }

  moveThread(threadId: string, anchor: CommentAnchor, origin?: unknown) {
    const y = this.commentsMap.get(threadId)
    if (y) this.transact(() => y.set('anchor', anchor), origin)
  }

  deleteThread(threadId: string, origin?: unknown) {
    this.transact(() => this.commentsMap.delete(threadId), origin)
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  toJSON(): DocumentSnapshot {
    return {
      schemaVersion: SCHEMA_VERSION,
      pages: this.getPages(),
      shapes: this.getPages().flatMap((p) => this.getPageShapes(p.id)),
      comments: this.getThreads(),
      meta: this.metaMap.toJSON(),
    }
  }

  /** Replace the whole document content with a snapshot. */
  loadSnapshot(snapshot: DocumentSnapshot, origin?: unknown) {
    this.transact(() => {
      this.shapesMap.clear()
      this.pagesMap.clear()
      this.commentsMap.clear()
      for (const p of snapshot.pages) this.pagesMap.set(p.id, p)
      this.createShapes(snapshot.shapes)
      for (const t of snapshot.comments) {
        const y = new Y.Map<any>()
        y.set('id', t.id)
        y.set('anchor', t.anchor)
        y.set('resolved', t.resolved)
        y.set('createdAt', t.createdAt)
        const msgs = new Y.Array<CommentMessage>()
        msgs.push(t.messages)
        y.set('messages', msgs)
        this.commentsMap.set(t.id, y)
      }
      for (const [k, v] of Object.entries(snapshot.meta ?? {})) this.metaMap.set(k, v)
    }, origin)
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readShape(y: Y.Map<any>): AnyShape {
  const props = y.get('props')
  const text = y.get('text')
  return {
    id: y.get('id'),
    type: y.get('type'),
    pageId: y.get('pageId'),
    parentId: y.get('parentId') ?? null,
    index: y.get('index'),
    x: y.get('x') ?? 0,
    y: y.get('y') ?? 0,
    w: y.get('w') ?? 0,
    h: y.get('h') ?? 0,
    rotation: y.get('rotation') ?? 0,
    locked: y.get('locked') ?? false,
    props: props instanceof Y.Map ? props.toJSON() : { ...(props ?? {}) },
    text: text instanceof Y.Text ? text.toString() : String(text ?? ''),
    meta: y.get('meta') ?? {},
  }
}

function readThread(y: Y.Map<any>): CommentThread {
  const msgs = y.get('messages')
  return {
    id: y.get('id'),
    anchor: y.get('anchor'),
    resolved: !!y.get('resolved'),
    createdAt: y.get('createdAt') ?? 0,
    messages: msgs instanceof Y.Array ? msgs.toArray() : [],
  }
}

/** Apply the minimal edit turning the Y.Text's content into `next`. */
export function writeText(t: Y.Text, next: string) {
  const prev = t.toString()
  if (prev === next) return
  const { index, remove, insert } = simpleDiff(prev, next)
  if (remove) t.delete(index, remove)
  if (insert) t.insert(index, insert)
}

/**
 * A copy of an array or object before it goes into a Y.Map. Yjs keeps the caller's
 * value locally, so a caller that later changes it in place would change the stored
 * value too, and the next update would compare equal and never reach other clients.
 */
function owned<T>(v: T): T {
  if (v === null || typeof v !== 'object' || v instanceof Y.AbstractType || v instanceof Uint8Array) return v
  // Not structuredClone: the Go engine's runtime (goja) doesn't have it.
  if (Array.isArray(v)) return v.map(owned) as T
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) out[k] = owned(x)
  return out as T
}

function shallowSame(a: unknown, b: unknown) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  return JSON.stringify(a) === JSON.stringify(b)
}
