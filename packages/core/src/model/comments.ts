/**
 * Where comments live. By default they are part of the board's Y.Doc (synced and
 * stored with it). Pass a `CommentsAdapter` instead to keep them in your own
 * backend: the editor then reads and writes comments through it, and the board
 * document holds none.
 */
import { Emitter } from '../utils/emitter'
import { messageId, threadId } from '../utils/id'
import type { CommentAnchor, CommentMessage, CommentThread } from './schema'
import type { InkspaceStore, StoreChange } from './store'

export type NewCommentMessage = Omit<CommentMessage, 'id' | 'createdAt' | 'editedAt'>

/** What changed in a thread; passed to `CommentsAdapter.update` with the thread as it now is. */
export type CommentChange =
  | { kind: 'reply'; message: CommentMessage }
  | { kind: 'edit'; messageId: string; body: string; editedAt: number }
  | { kind: 'delete-message'; messageId: string }
  | { kind: 'resolve'; resolved: boolean }
  | { kind: 'move'; anchor: CommentAnchor }

/**
 * Your comment backend. Methods may be sync or async. Writes are shown at once
 * (optimistically); if one throws or rejects, the editor reloads the list and
 * reports the error. A returned thread replaces the editor's copy, e.g. with
 * ids or timestamps your server assigned.
 */
export interface CommentsAdapter {
  /** Every thread on the board. */
  list(): CommentThread[] | Promise<CommentThread[]>
  /** A new thread with its first message. */
  create(thread: CommentThread): void | CommentThread | Promise<void | CommentThread>
  /** A changed thread: `thread` is the result, `change` says what happened, for servers that apply changes one by one. */
  update(thread: CommentThread, change: CommentChange): void | CommentThread | Promise<void | CommentThread>
  delete(threadId: string): void | Promise<void>
  /**
   * Optional: whether to show a delete button. Called with a message for its own
   * button, and without one for the button that deletes the whole thread. Return
   * false where your backend would refuse, to hide the button. It can only hide
   * buttons the editor would show: people still delete only what their role allows.
   */
  canDelete?(thread: CommentThread, message?: CommentMessage): boolean
  /**
   * Optional live updates: call `onThreads` with the full list whenever comments
   * change elsewhere (your own WebSocket, polling, …). Return an unsubscribe function.
   */
  subscribe?(onThreads: (threads: CommentThread[]) => void): () => void
}

export interface CommentSourceEvents extends Record<string, unknown> {
  /** Thread ids that changed (added, updated or removed). */
  change: Set<string>
  /** A write to a `CommentsAdapter` failed. */
  error: unknown
}

/** The comment API the editor and UI use, whichever backend holds the comments. */
export interface CommentSource {
  getThreads(): CommentThread[]
  getThread(id: string): CommentThread | undefined
  createThread(anchor: CommentAnchor, message: NewCommentMessage): CommentThread
  addReply(threadId: string, message: NewCommentMessage): CommentMessage | undefined
  editMessage(threadId: string, messageId: string, body: string): void
  deleteMessage(threadId: string, messageId: string): void
  setThreadResolved(threadId: string, resolved: boolean): void
  moveThread(threadId: string, anchor: CommentAnchor): void
  deleteThread(threadId: string): void
  /** Whether the backend allows deleting this message, or with no message the whole thread (on top of the editor's own rules). */
  canDelete(thread: CommentThread, message?: CommentMessage): boolean
  on<K extends keyof CommentSourceEvents>(event: K, fn: (value: CommentSourceEvents[K]) => void): () => void
  destroy(): void
}

/** Comments stored in the board's Y.Doc. */
export class DocComments extends Emitter<CommentSourceEvents> implements CommentSource {
  private off: () => void

  constructor(private store: InkspaceStore, private origin?: unknown) {
    super()
    this.off = store.on('change', (c: StoreChange) => {
      if (c.comments.size) this.emit('change', c.comments)
    })
  }

  getThreads() { return this.store.getThreads() }
  getThread(id: string) { return this.store.getThread(id) }
  createThread(anchor: CommentAnchor, message: NewCommentMessage) { return this.store.createThread(anchor, message, this.origin) }
  addReply(id: string, message: NewCommentMessage) { return this.store.addReply(id, message, this.origin) }
  editMessage(id: string, msgId: string, body: string) { this.store.editMessage(id, msgId, body, this.origin) }
  deleteMessage(id: string, msgId: string) { this.store.deleteMessage(id, msgId, this.origin) }
  setThreadResolved(id: string, resolved: boolean) { this.store.setThreadResolved(id, resolved, this.origin) }
  moveThread(id: string, anchor: CommentAnchor) { this.store.moveThread(id, anchor, this.origin) }
  deleteThread(id: string) { this.store.deleteThread(id, this.origin) }
  canDelete() { return true }

  destroy() {
    this.off()
    this.clear()
  }
}

/**
 * Comments kept by a `CommentsAdapter`. Holds a local copy so reads stay
 * synchronous; writes update it at once and then call the adapter.
 */
export class AdapterComments extends Emitter<CommentSourceEvents> implements CommentSource {
  private threads = new Map<string, CommentThread>()
  /** Last known position of shapes that have comments, to re-anchor them when the shape is deleted. */
  private anchors = new Map<string, { pageId: string; x: number; y: number } | null>()
  private offs: (() => void)[] = []
  private destroyed = false
  /** Bumped by every local write, so a slow list() can't overwrite newer local state. */
  private version = 0

  constructor(private adapter: CommentsAdapter, private store?: InkspaceStore) {
    super()
    if (adapter.subscribe) this.offs.push(adapter.subscribe((threads) => this.replaceAll(threads)))
    if (store) this.offs.push(store.on('change', (c) => this.onStore(c)))
    void this.reload()
  }

  /** Fetch the list from the adapter again. */
  async reload() {
    const v = this.version
    try {
      const threads = await this.adapter.list()
      if (v === this.version) this.replaceAll(threads)
    } catch (err) {
      this.emit('error', err)
    }
  }

  getThreads() {
    return [...this.threads.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  getThread(id: string) {
    return this.threads.get(id)
  }

  createThread(anchor: CommentAnchor, message: NewCommentMessage): CommentThread {
    const now = Date.now()
    const thread: CommentThread = { id: threadId(), anchor, resolved: false, createdAt: now, messages: [{ id: messageId(), createdAt: now, editedAt: null, ...message }] }
    this.put(thread)
    this.write(thread.id, () => this.adapter.create(thread))
    return thread
  }

  addReply(id: string, message: NewCommentMessage): CommentMessage | undefined {
    const t = this.threads.get(id)
    if (!t) return
    const msg: CommentMessage = { id: messageId(), createdAt: Date.now(), editedAt: null, ...message }
    this.change(t, { ...t, messages: [...t.messages, msg] }, { kind: 'reply', message: msg })
    return msg
  }

  editMessage(id: string, msgId: string, body: string) {
    const t = this.threads.get(id)
    if (!t?.messages.some((m) => m.id === msgId)) return
    const editedAt = Date.now()
    this.change(t, { ...t, messages: t.messages.map((m) => (m.id === msgId ? { ...m, body, editedAt } : m)) }, { kind: 'edit', messageId: msgId, body, editedAt })
  }

  deleteMessage(id: string, msgId: string) {
    const t = this.threads.get(id)
    if (!t?.messages.some((m) => m.id === msgId)) return
    // Deleting the last message deletes the thread, as with comments in the document.
    if (t.messages.length === 1) return this.deleteThread(id)
    this.change(t, { ...t, messages: t.messages.filter((m) => m.id !== msgId) }, { kind: 'delete-message', messageId: msgId })
  }

  setThreadResolved(id: string, resolved: boolean) {
    const t = this.threads.get(id)
    if (t && t.resolved !== resolved) this.change(t, { ...t, resolved }, { kind: 'resolve', resolved })
  }

  moveThread(id: string, anchor: CommentAnchor) {
    const t = this.threads.get(id)
    if (t) this.change(t, { ...t, anchor }, { kind: 'move', anchor })
  }

  deleteThread(id: string) {
    if (!this.threads.has(id)) return
    this.threads.delete(id)
    this.version++
    this.emit('change', new Set([id]))
    this.write(id, () => this.adapter.delete(id))
  }

  canDelete(thread: CommentThread, message?: CommentMessage) {
    try {
      return this.adapter.canDelete?.(thread, message) ?? true
    } catch (err) {
      this.emit('error', err)
      return false
    }
  }

  destroy() {
    this.destroyed = true
    for (const off of this.offs) off()
    this.clear()
  }

  private change(_prev: CommentThread, next: CommentThread, change: CommentChange) {
    this.put(next)
    this.write(next.id, () => this.adapter.update(next, change))
  }

  private put(thread: CommentThread) {
    this.threads.set(thread.id, thread)
    this.version++
    this.trackAnchor(thread)
    this.emit('change', new Set([thread.id]))
  }

  private write(id: string, fn: () => void | CommentThread | Promise<void | CommentThread>) {
    let result: ReturnType<typeof fn>
    try {
      result = fn()
    } catch (err) {
      return this.failed(err)
    }
    Promise.resolve(result).then((saved) => {
      if (this.destroyed || !saved || !this.threads.has(id)) return
      // The server's copy wins (its ids, timestamps or moderation).
      if (saved.id !== id) this.threads.delete(id)
      this.threads.set(saved.id, saved)
      this.trackAnchor(saved)
      this.emit('change', new Set([id, saved.id]))
    }, (err) => this.failed(err))
  }

  private failed(err: unknown) {
    if (this.destroyed) return
    this.emit('error', err)
    // The optimistic copy may now be wrong: show what the backend really has.
    void this.reload()
  }

  private replaceAll(threads: CommentThread[]) {
    if (this.destroyed) return
    const changed = new Set<string>([...this.threads.keys(), ...threads.map((t) => t.id)])
    this.threads = new Map(threads.map((t) => [t.id, t]))
    for (const t of threads) this.trackAnchor(t)
    this.emit('change', changed)
  }

  private trackAnchor(t: CommentThread) {
    if (t.anchor.kind !== 'shape' || !this.store) return
    const s = this.store.getShape(t.anchor.shapeId)
    this.anchors.set(t.anchor.shapeId, s ? { pageId: s.pageId, x: s.x, y: s.y } : (this.anchors.get(t.anchor.shapeId) ?? null))
  }

  /**
   * Keep anchors usable when shapes change: remember where commented shapes are,
   * and when this peer deletes one, turn its threads into point comments where the
   * shape was (the document does the same for its own comments).
   */
  private onStore(c: StoreChange) {
    for (const id of [...c.added, ...c.updated]) {
      if (!this.anchors.has(id)) continue
      const s = this.store!.getShape(id)
      if (s) this.anchors.set(id, { pageId: s.pageId, x: s.x, y: s.y })
    }
    for (const id of c.removed) {
      const last = this.anchors.get(id)
      this.anchors.delete(id)
      if (!last || !c.local) continue
      for (const t of this.getThreads()) {
        if (t.anchor.kind === 'shape' && t.anchor.shapeId === id) {
          this.moveThread(t.id, { kind: 'point', pageId: last.pageId, x: last.x + t.anchor.dx, y: last.y + t.anchor.dy })
        }
      }
    }
  }
}
