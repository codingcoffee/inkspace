/**
 * WebSocket provider: keeps a Y.Doc and its Awareness in sync with an inkspace
 * server. Reconnects with jittered backoff; edits made while offline stay in
 * the document and are exchanged on reconnect.
 */
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { atom, type Atom } from '../signals'
import { Emitter } from '../utils/emitter'
import * as decoding from 'lib0/decoding'
import { decodeMessage, encodeAwareness, encodeQueryAwareness, encodeSyncStep1, encodeUpdate, handleSync, isEmptyUpdateFrame, isUpdateFrame, syncProtocol, type SessionInfo } from './protocol'

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

export interface ProviderOptions {
  /** Base WebSocket URL, e.g. wss://example.com/sync. The doc id is appended as a path segment. */
  url: string
  docId: string
  doc?: Y.Doc
  awareness?: Awareness
  /** Extra query params (e.g. an auth token). */
  params?: Record<string, string>
  /** Connect immediately. Default true. */
  connect?: boolean
  /** WebSocket implementation (for non-browser runtimes). */
  WebSocket?: typeof WebSocket
  /** Max reconnect delay in ms. Default 10000. */
  maxBackoff?: number
}

export interface ProviderEvents extends Record<string, unknown> {
  status: ConnectionStatus
  synced: boolean
  /** True once the server has stored every local edit; false while some are unconfirmed. */
  saved: boolean
  session: SessionInfo
  'auth-denied': string
}

export class InkspaceProvider extends Emitter<ProviderEvents> {
  readonly doc: Y.Doc
  readonly awareness: Awareness
  readonly docId: string
  readonly status: Atom<ConnectionStatus> = atom<ConnectionStatus>('disconnected')
  readonly synced: Atom<boolean> = atom(false)
  readonly session: Atom<SessionInfo | null> = atom<SessionInfo | null>(null)
  /**
   * True when the server has confirmed that every edit made here is stored. It turns
   * false on a local edit and true again once the server acknowledges it (a MSG_SAVED
   * frame), so it stays false while offline. Needs a server that sends MSG_SAVED.
   */
  readonly saved: Atom<boolean> = atom(true)
  /** Update frames sent, and acknowledged by the server, on the current socket. */
  private sentFrames = 0
  private ackedFrames = 0
  /** The last sent frame that carried content (empty step 2 replies don't need confirming). */
  private needAck = 0
  /** A local edit wasn't sent (no open socket); the next sync step 2 we send carries it. */
  private unsent = false
  private ws: WebSocket | null = null
  private shouldConnect = false
  private attempts = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private resyncTimer: ReturnType<typeof setInterval> | null = null
  private ownsDoc: boolean
  private WS: typeof WebSocket
  private destroyed = false
  private savedLocalState: Record<string, unknown> | null = null

  constructor(private options: ProviderOptions) {
    super()
    this.docId = options.docId
    this.ownsDoc = !options.doc
    this.doc = options.doc ?? new Y.Doc()
    this.awareness = options.awareness ?? new Awareness(this.doc)
    this.WS = options.WebSocket ?? globalThis.WebSocket
    this.doc.on('update', this.onDocUpdate)
    this.awareness.on('update', this.onAwarenessUpdate)
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onUnload)
    if (options.connect !== false) this.connect()
  }

  get url() {
    const base = resolveSocketUrl(this.options.url).replace(/\/+$/, '')
    const qs = new URLSearchParams(this.options.params ?? {}).toString()
    return `${base}/${encodeURIComponent(this.docId)}${qs ? `?${qs}` : ''}`
  }

  connect() {
    if (this.destroyed) return
    this.shouldConnect = true
    if (this.ws) return
    this.open()
  }

  disconnect() {
    this.shouldConnect = false
    this.clearTimers()
    if (this.ws) {
      // Tell peers we left before closing; restore our state on reconnect.
      this.savedLocalState = this.awareness.getLocalState()
      removeAwarenessStates(this.awareness, [this.doc.clientID], 'disconnect')
      const ws = this.ws
      this.ws = null
      ws.close()
    }
    this.setDisconnected()
  }

  /** Resolve once the server has stored every local edit made so far. */
  whenSaved(): Promise<void> {
    if (this.saved.peek()) return Promise.resolve()
    return new Promise((resolve) => {
      const off = this.saved.subscribe((v) => {
        if (v) {
          off()
          resolve()
        }
      })
    })
  }

  private updateSaved() {
    const saved = !this.unsent && this.ackedFrames >= this.needAck
    if (saved === this.saved.peek()) return
    this.saved.set(saved)
    this.emit('saved', saved)
  }

  /** Resolve once the document has synced with the server. */
  whenSynced(): Promise<void> {
    if (this.synced.peek()) return Promise.resolve()
    return new Promise((resolve) => {
      const off = this.synced.subscribe((v) => {
        if (v) {
          off()
          resolve()
        }
      })
    })
  }

  private open() {
    this.status.set('connecting')
    this.emit('status', 'connecting')
    let ws: WebSocket
    try {
      ws = new this.WS(this.url)
    } catch {
      this.scheduleReconnect()
      return
    }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.attempts = 0
      this.status.set('connected')
      this.emit('status', 'connected')
      this.sentFrames = this.ackedFrames = this.needAck = 0
      this.send(encodeSyncStep1(this.doc))
      // Re-set our presence even when unchanged: the new clock makes peers and the
      // server accept it, though they may still hold our old clock from before the drop.
      const local = this.awareness.getLocalState() ?? this.savedLocalState
      this.savedLocalState = null
      if (local !== null) this.awareness.setLocalState(local)
      this.send(encodeQueryAwareness())
      // Periodic step 1 heals any update lost in transit.
      this.resyncTimer = setInterval(() => this.send(encodeSyncStep1(this.doc)), 30_000)
    }
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      this.onMessage(new Uint8Array(ev.data as ArrayBuffer))
    }
    ws.onclose = (ev) => {
      if (this.ws !== ws) return
      // 4401/4403/4404: no access or the document was deleted. Reconnecting would
      // either fail forever or re-upload the local copy and resurrect a deleted document.
      if (ev.code >= 4400 && ev.code < 4500) {
        if (this.shouldConnect) this.emit('auth-denied', ev.reason || 'access denied')
        this.shouldConnect = false
      }
      this.ws = null
      this.clearTimers()
      // Remote peers are unknown while disconnected. Forget their clocks too: after we
      // reconnect, the server replays their unchanged state with the same clock, which
      // y-protocols would otherwise ignore until they next moved.
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID)
      removeAwarenessStates(this.awareness, others, this)
      for (const id of others) this.awareness.meta.delete(id)
      // Frames the server never acknowledged may be lost; the step 2 we send after
      // reconnecting carries whatever it is missing.
      if (this.ackedFrames < this.needAck) this.unsent = true
      this.sentFrames = this.ackedFrames = this.needAck = 0
      this.setDisconnected()
      if (this.shouldConnect) this.scheduleReconnect()
    }
    ws.onerror = () => {
      // onclose follows and handles reconnection.
    }
  }

  private onMessage(data: Uint8Array) {
    const msg = decodeMessage(data)
    switch (msg.type) {
      case 'sync': {
        const isStep2 = decoding.peekVarUint(msg.decoder) === syncProtocol.messageYjsSyncStep2
        const reply = handleSync(msg.decoder, this.doc, this)
        if (reply) {
          // Our step 2 answers the server's step 1 with everything it lacks, offline edits included.
          const carries = isUpdateFrame(reply)
          if (this.send(reply) && carries) {
            this.sentFrames++
            if (!isEmptyUpdateFrame(reply)) this.needAck = this.sentFrames
            this.unsent = false
            this.updateSaved()
          }
        }
        // The server answers our step 1 with step 2; after that we're in sync.
        if (isStep2 && !this.synced.peek()) {
          this.synced.set(true)
          this.emit('synced', true)
        }
        break
      }
      case 'awareness':
        applyAwarenessUpdate(this.awareness, msg.update, this)
        break
      case 'query-awareness':
        this.send(encodeAwareness(this.awareness, [...this.awareness.getStates().keys()]))
        break
      case 'saved':
        this.ackedFrames = Math.max(this.ackedFrames, msg.count)
        this.updateSaved()
        break
      case 'session':
        this.session.set(msg.info)
        this.emit('session', msg.info)
        break
      case 'auth-denied':
        // The server closes the socket right after; stop before onclose can reconnect.
        if (this.shouldConnect) this.emit('auth-denied', msg.reason)
        this.shouldConnect = false
        this.ws?.close()
        break
    }
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return
    if (this.send(encodeUpdate(update))) this.needAck = ++this.sentFrames
    else this.unsent = true
    this.updateSaved()
  }

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return
    const changed = [...added, ...updated, ...removed]
    if (changed.length) this.send(encodeAwareness(this.awareness, changed))
  }

  private onUnload = () => {
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'unload')
  }

  private send(data: Uint8Array): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false
    this.ws.send(data as Uint8Array<ArrayBuffer>)
    return true
  }

  private scheduleReconnect() {
    if (this.retryTimer || this.destroyed) return
    const max = this.options.maxBackoff ?? 10_000
    const delay = Math.min(max, 250 * 2 ** this.attempts) * (0.75 + Math.random() * 0.5)
    this.attempts++
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.shouldConnect && !this.ws) this.open()
    }, delay)
  }

  private setDisconnected() {
    if (this.synced.peek()) {
      this.synced.set(false)
      this.emit('synced', false)
    }
    if (this.status.peek() !== 'disconnected') {
      this.status.set('disconnected')
      this.emit('status', 'disconnected')
    }
  }

  private clearTimers() {
    if (this.resyncTimer) clearInterval(this.resyncTimer)
    this.resyncTimer = null
  }

  destroy() {
    if (this.destroyed) return
    this.disconnect()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.destroyed = true
    this.doc.off('update', this.onDocUpdate)
    this.awareness.off('update', this.onAwarenessUpdate)
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onUnload)
    if (this.ownsDoc) {
      this.awareness.destroy()
      this.doc.destroy()
    }
    this.clear()
  }
}

/** Accept `wss://…`, `https://…` or a path like `/sync` (resolved against the page). */
export function resolveSocketUrl(url: string): string {
  if (/^wss?:\/\//i.test(url)) return url
  const base = typeof location !== 'undefined' ? location.href : undefined
  if (!base && !/^https?:\/\//i.test(url)) return url
  const u = new URL(url, base)
  if (u.protocol === 'http:') u.protocol = 'ws:'
  else if (u.protocol === 'https:') u.protocol = 'wss:'
  return u.toString()
}
