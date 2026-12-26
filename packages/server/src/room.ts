/**
 * A Room is one live document on the server: the authoritative Y.Doc, its
 * connections and presence, persistence (batched update log + compaction) and
 * the readable projection tables.
 */
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { InkspaceStore, shapeBounds, unionBoxes, type AnyShape, type CommentThread, type StoreChange } from '@inkspace/core/model'
import { decodeMessage, encodeAuthDenied, encodeAwareness, encodeSaved, encodeSession, encodeSyncStep1, encodeUpdate, handleSync, syncProtocol, type SessionInfo } from '@inkspace/core/sync'
import { checkUpdate } from './comment-guard'
import type { CommentRow, ShapeRow, StorageAdapter } from './storage/types'

/** Anything that can receive binary frames (Bun's ServerWebSocket fits). */
export interface Connection {
  send(data: Uint8Array): unknown
  close(code?: number, reason?: string): void
}

export interface ConnectionInfo {
  readOnly: boolean
  /** May add comments even when read-only. Default: `!readOnly`. */
  canComment?: boolean
  user?: SessionInfo['user']
}

interface ConnectionState extends ConnectionInfo {
  canComment: boolean
  /** Presence client ids this connection set. */
  clients: Set<number>
  /** Update frames received from it, and acknowledged with MSG_SAVED. */
  received: number
  acked: number
}

export interface RoomOptions {
  /** Merge and persist updates at most this often (ms). Default 150. */
  persistDelay?: number
  /** Rewrite projection rows at most this often (ms). Default 500. */
  projectionDelay?: number
  /** Compact the update log into a snapshot after this many stored updates. Default 200. */
  compactEvery?: number
  /** Called when a persistence error happens (the room keeps working in memory). */
  onError?: (err: unknown) => void
  /** Called when an update is refused, e.g. a comment posted under someone else's name. */
  onReject?: (info: { docId: string; user?: SessionInfo['user']; reason: string }) => void
}

const LOAD_ORIGIN = Symbol('inkspace-load')
const AGENT_PRESENCE_MS = 6000

export class Room {
  readonly doc = new Y.Doc({ gc: true })
  readonly store: InkspaceStore
  readonly awareness: Awareness
  readonly conns = new Map<Connection, ConnectionState>()
  private pending: Uint8Array[] = []
  private persistFailures = 0
  private projectionFailures = 0
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private projectionTimer: ReturnType<typeof setTimeout> | null = null
  private dirtyShapes = new Set<string>()
  private removedShapes = new Set<string>()
  private dirtyPages = false
  private dirtyComments = false
  /** Serializes storage writes so compaction never races an append. */
  private queue: Promise<unknown> = Promise.resolve()
  private agents = new Map<string, { awareness: Awareness; timer: ReturnType<typeof setTimeout> }>()
  private destroyed = false
  private opts: Required<Omit<RoomOptions, 'onError' | 'onReject'>> & Pick<RoomOptions, 'onError' | 'onReject'>

  private constructor(readonly docId: string, readonly storage: StorageAdapter, options: RoomOptions) {
    this.opts = { persistDelay: 150, projectionDelay: 500, compactEvery: 200, ...options }
    this.store = new InkspaceStore(this.doc)
    this.awareness = new Awareness(this.doc)
    // The server itself has no presence.
    this.awareness.setLocalState(null)
  }

  static async load(docId: string, storage: StorageAdapter, options: RoomOptions = {}): Promise<Room> {
    const room = new Room(docId, storage, options)
    const state = await storage.loadState(docId)
    Y.transact(room.doc, () => {
      if (state.snapshot) Y.applyUpdate(room.doc, state.snapshot, LOAD_ORIGIN)
      for (const u of state.updates) Y.applyUpdate(room.doc, u, LOAD_ORIGIN)
    }, LOAD_ORIGIN)
    room.listen()
    room.store.ensureDefaultPage('server')
    // Rebuild projections from the authoritative state (cheap, and self-healing after crashes).
    await storage.replaceProjection(docId, room.allShapeRows(), room.pageRows(), room.commentRows())
    return room
  }

  private listen() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === LOAD_ORIGIN) return
      this.pending.push(update)
      this.schedulePersist()
      const frame = encodeUpdate(update)
      for (const conn of this.conns.keys()) if (conn !== origin) safeSend(conn, frame)
    })
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const info = this.conns.get(origin as Connection)
      if (info) {
        for (const id of [...added, ...updated]) info.clients.add(id)
        for (const id of removed) info.clients.delete(id)
      }
      const changed = [...added, ...updated, ...removed]
      if (!changed.length) return
      const frame = encodeAwareness(this.awareness, changed)
      for (const conn of this.conns.keys()) safeSend(conn, frame)
    })
    this.store.on('change', (c: StoreChange) => {
      for (const id of [...c.added, ...c.updated]) {
        this.dirtyShapes.add(id)
        this.removedShapes.delete(id)
      }
      for (const id of c.removed) {
        this.dirtyShapes.delete(id)
        this.removedShapes.add(id)
      }
      if (c.pages) this.dirtyPages = true
      if (c.comments.size) this.dirtyComments = true
      this.scheduleProjection()
    })
  }

  // Connections ---------------------------------------------------------------

  addConnection(conn: Connection, info: ConnectionInfo) {
    const canComment = info.canComment ?? !info.readOnly
    this.conns.set(conn, { ...info, canComment, clients: new Set(), received: 0, acked: 0 })
    safeSend(conn, encodeSession({ docId: this.docId, readOnly: info.readOnly, canComment, user: info.user }))
    safeSend(conn, encodeSyncStep1(this.doc))
    const states = [...this.awareness.getStates().keys()]
    if (states.length) safeSend(conn, encodeAwareness(this.awareness, states))
  }

  removeConnection(conn: Connection) {
    const info = this.conns.get(conn)
    if (!info) return
    this.conns.delete(conn)
    if (info.clients.size) {
      removeAwarenessStates(this.awareness, [...info.clients], null)
      // Forget their clocks, so a client that reconnects with its old presence is seen again.
      for (const id of info.clients) this.awareness.meta.delete(id)
    }
  }

  handleMessage(conn: Connection, data: Uint8Array) {
    const info = this.conns.get(conn)
    if (!info) return
    const msg = decodeMessage(data)
    switch (msg.type) {
      case 'sync': {
        if (decoding.peekVarUint(msg.decoder) === syncProtocol.messageYjsSyncStep1) {
          const reply = handleSync(msg.decoder, this.doc, conn, true)
          if (reply) safeSend(conn, reply)
        } else {
          decoding.readVarUint(msg.decoder)
          this.receiveUpdate(conn, info, decoding.readVarUint8Array(msg.decoder))
        }
        break
      }
      case 'awareness': {
        const update = this.ownAwareness(conn, info, msg.update)
        if (update) applyAwarenessUpdate(this.awareness, update, conn)
        break
      }
      case 'query-awareness': {
        const states = [...this.awareness.getStates().keys()]
        if (states.length) safeSend(conn, encodeAwareness(this.awareness, states))
        break
      }
      default:
        break
    }
  }

  /**
   * Apply a client's update if the connection may make it, then schedule the
   * MSG_SAVED acknowledgement. Refused updates are acknowledged too: the client
   * shouldn't keep waiting for something that will never be stored.
   */
  private receiveUpdate(conn: Connection, info: ConnectionState, update: Uint8Array) {
    info.received++
    if (!info.readOnly || info.canComment) {
      let reason: string | null
      try {
        reason = checkUpdate(this.doc, update, { canWrite: !info.readOnly, canComment: info.canComment, user: info.user })
        if (!reason) Y.applyUpdate(this.doc, update, conn)
      } catch {
        reason = 'malformed update'
      }
      if (reason) this.opts.onReject?.({ docId: this.docId, user: info.user, reason })
    }
    this.schedulePersist()
  }

  /** Tell each connection how many of its update frames are now stored (after the storage queue drains). */
  private ackSaved() {
    const due: [Connection, number][] = []
    for (const [conn, info] of this.conns) if (info.received > info.acked) due.push([conn, info.received])
    return due
  }

  private sendAcks(due: [Connection, number][]) {
    for (const [conn, count] of due) {
      const info = this.conns.get(conn)
      if (!info || count <= info.acked) continue
      info.acked = count
      safeSend(conn, encodeSaved(count))
    }
  }

  /**
   * Keep only the presence entries this connection may set: its own client ids (an id
   * is bound to the first connection that uses it), never another person's or an
   * agent's. A signed-in user's name is the one the server knows, not a claimed one.
   */
  private ownAwareness(conn: Connection, info: ConnectionState, update: Uint8Array): Uint8Array | null {
    const dec = decoding.createDecoder(update)
    const enc = encoding.createEncoder()
    const entries: [number, number, string][] = []
    const len = decoding.readVarUint(dec)
    for (let i = 0; i < len; i++) {
      const clientId = decoding.readVarUint(dec)
      const clock = decoding.readVarUint(dec)
      let state = decoding.readVarString(dec)
      if (!info.clients.has(clientId)) {
        const owned = [...this.conns].some(([c, other]) => c !== conn && other.clients.has(clientId))
        const agent = [...this.agents.values()].some((a) => a.awareness.clientID === clientId)
        if (owned || agent || clientId === this.awareness.clientID) continue
      }
      const user = info.user
      if (user && user.id !== 'anonymous' && state !== 'null') {
        try {
          const parsed = JSON.parse(state)
          if (parsed && typeof parsed === 'object') {
            parsed.user = { ...(parsed.user ?? {}), id: user.id, name: user.name }
            state = JSON.stringify(parsed)
          }
        } catch {
          continue
        }
      }
      entries.push([clientId, clock, state])
    }
    if (!entries.length) return null
    encoding.writeVarUint(enc, entries.length)
    for (const [clientId, clock, state] of entries) {
      encoding.writeVarUint(enc, clientId)
      encoding.writeVarUint(enc, clock)
      encoding.writeVarString(enc, state)
    }
    return encoding.toUint8Array(enc)
  }

  get connectionCount() {
    return this.conns.size
  }

  // Agent presence --------------------------------------------------------------

  /** Show an agent as a labelled cursor next to the shapes it just touched. */
  agentPresence(agent: { name: string; color?: string }, ids: string[]) {
    const shapes = ids.map((id) => this.store.getShape(id)).filter((s): s is AnyShape => !!s)
    if (!shapes.length) return
    let entry = this.agents.get(agent.name)
    if (!entry) {
      const awareness = new Awareness(new Y.Doc())
      entry = { awareness, timer: setTimeout(() => {}, 0) }
      this.agents.set(agent.name, entry)
    }
    clearTimeout(entry.timer)
    const box = unionBoxes(shapes.map((s) => shapeBounds(s, this.store)))
    const pageId = shapes[0]!.pageId
    const a = entry.awareness
    a.setLocalState({
      user: { id: `agent:${agent.name}`, name: agent.name, color: agent.color ?? '#7b4fe0', isAgent: true },
      pageId,
      cursor: box ? { x: box.x + box.w, y: box.y + box.h } : null,
      selection: ids,
    })
    applyAwarenessUpdate(this.awareness, encodeAwarenessUpdate(a, [a.clientID]), 'agent')
    entry.timer = setTimeout(() => this.clearAgent(agent.name), AGENT_PRESENCE_MS)
  }

  private clearAgent(name: string) {
    const entry = this.agents.get(name)
    if (!entry) return
    clearTimeout(entry.timer)
    this.agents.delete(name)
    const a = entry.awareness
    a.setLocalState(null)
    applyAwarenessUpdate(this.awareness, encodeAwarenessUpdate(a, [a.clientID]), 'agent')
    a.destroy()
  }

  // Persistence -------------------------------------------------------------------

  /** After a failed write, wait longer before the next try (up to 30 s). */
  private backoff(base: number, failures: number) {
    return failures ? Math.min(30_000, base * 2 ** failures) : base
  }

  private schedulePersist() {
    if (this.persistTimer || this.destroyed) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      void this.flushUpdates()
    }, this.backoff(this.opts.persistDelay, this.persistFailures))
  }

  private scheduleProjection() {
    if (this.projectionTimer || this.destroyed) return
    this.projectionTimer = setTimeout(() => {
      this.projectionTimer = null
      void this.flushProjection()
    }, this.backoff(this.opts.projectionDelay, this.projectionFailures))
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T | undefined> {
    const next = this.queue.then(fn).catch((err) => {
      this.opts.onError?.(err)
      return undefined
    })
    this.queue = next
    return next
  }

  /** Persist pending updates now. */
  flushUpdates() {
    // Every frame received so far is in `pending` (or was a no-op), so it is stored
    // once this batch is: acknowledge them after the write.
    const due = this.ackSaved()
    if (!this.pending.length) {
      if (due.length) return this.enqueue(async () => this.sendAcks(due))
      return this.queue
    }
    const updates = this.pending
    this.pending = []
    const merged = updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates)
    return this.enqueue(async () => {
      let count: number
      try {
        count = await this.storage.appendUpdates(this.docId, [merged])
        this.persistFailures = 0
      } catch (err) {
        // Keep the edits and try again later; dropping them would lose them for good.
        this.pending.unshift(merged)
        this.persistFailures++
        this.schedulePersist()
        throw err
      }
      this.sendAcks(due)
      if (count >= this.opts.compactEvery) await this.storage.compact(this.docId, Y.encodeStateAsUpdate(this.doc))
    })
  }

  /** Write changed projection rows now. */
  flushProjection() {
    if (!this.dirtyShapes.size && !this.removedShapes.size && !this.dirtyPages && !this.dirtyComments) return this.queue
    const upsertShapes = [...this.dirtyShapes].map((id) => this.store.getShape(id)).filter((s): s is AnyShape => !!s).map((s) => this.shapeRow(s))
    const removeShapes = [...this.removedShapes]
    const pages = this.dirtyPages ? this.pageRows() : undefined
    const comments = this.dirtyComments ? this.commentRows() : undefined
    this.dirtyShapes.clear()
    this.removedShapes.clear()
    this.dirtyPages = this.dirtyComments = false
    return this.enqueue(async () => {
      try {
        await this.storage.writeProjection(this.docId, { upsertShapes, removeShapes, pages, comments })
        this.projectionFailures = 0
      } catch (err) {
        for (const row of upsertShapes) if (!this.removedShapes.has(row.id)) this.dirtyShapes.add(row.id)
        for (const id of removeShapes) if (!this.dirtyShapes.has(id)) this.removedShapes.add(id)
        if (pages) this.dirtyPages = true
        if (comments) this.dirtyComments = true
        this.projectionFailures++
        this.scheduleProjection()
        throw err
      }
    })
  }

  /** Flush everything and compact (used before unloading). */
  async flush() {
    if (this.persistTimer) clearTimeout(this.persistTimer)
    if (this.projectionTimer) clearTimeout(this.projectionTimer)
    this.persistTimer = this.projectionTimer = null
    this.flushUpdates()
    this.flushProjection()
    await this.queue
  }

  /**
   * Close the room. With `persist: false` (the document was deleted) nothing more is
   * written: pending edits and timers are dropped, and clients are told the reason.
   */
  async destroy({ persist = true, code = 1001, reason = 'room closed' } = {}) {
    if (this.destroyed) return
    if (persist) await this.flush()
    else {
      if (this.persistTimer) clearTimeout(this.persistTimer)
      if (this.projectionTimer) clearTimeout(this.projectionTimer)
      this.persistTimer = this.projectionTimer = null
      this.pending = []
      this.dirtyShapes.clear()
      this.removedShapes.clear()
      this.dirtyPages = this.dirtyComments = false
    }
    this.destroyed = true
    if (this.persistTimer) clearTimeout(this.persistTimer)
    if (this.projectionTimer) clearTimeout(this.projectionTimer)
    for (const name of [...this.agents.keys()]) this.clearAgent(name)
    for (const conn of this.conns.keys()) {
      if (code >= 4000) conn.send(encodeAuthDenied(reason))
      conn.close(code, reason)
    }
    this.conns.clear()
    this.awareness.destroy()
    this.store.destroy()
    this.doc.destroy()
  }

  // Projection rows ---------------------------------------------------------------

  private shapeRow(s: AnyShape): ShapeRow {
    return {
      id: s.id, pageId: s.pageId, parentId: s.parentId ?? null, type: s.type, index: s.index,
      x: s.x, y: s.y, w: s.w, h: s.h, rotation: s.rotation, locked: !!s.locked,
      text: s.text ?? '', props: s.props as Record<string, unknown>, meta: (s.meta ?? {}) as Record<string, unknown>,
    }
  }

  private allShapeRows() {
    return this.store.allShapes().map((s) => this.shapeRow(s))
  }

  private pageRows() {
    return this.store.getPages().map((p) => ({ id: p.id, name: p.name, index: p.index }))
  }

  private commentRows(): CommentRow[] {
    return this.store.getThreads().map((t: CommentThread) => {
      const shape = t.anchor.kind === 'shape' ? this.store.getShape(t.anchor.shapeId) : null
      const last = t.messages.reduce((m, msg) => Math.max(m, msg.editedAt ?? msg.createdAt), t.createdAt)
      return {
        id: t.id,
        pageId: t.anchor.kind === 'shape' ? (shape?.pageId ?? null) : t.anchor.pageId,
        shapeId: t.anchor.kind === 'shape' ? t.anchor.shapeId : null,
        anchor: t.anchor as unknown as Record<string, unknown>,
        resolved: t.resolved,
        messages: t.messages as unknown as Record<string, unknown>[],
        createdAt: t.createdAt,
        updatedAt: last,
      }
    })
  }
}

function safeSend(conn: Connection, data: Uint8Array) {
  try {
    conn.send(data)
  } catch {
    // The socket is closing; its close handler removes it.
  }
}
