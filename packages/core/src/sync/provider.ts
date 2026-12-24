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
import { decodeMessage, encodeAwareness, encodeQueryAwareness, encodeSyncStep1, encodeUpdate, handleSync, syncProtocol, type SessionInfo } from './protocol'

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
      this.send(encodeSyncStep1(this.doc))
      if (this.awareness.getLocalState() === null && this.savedLocalState) this.awareness.setLocalState(this.savedLocalState)
      this.savedLocalState = null
      if (this.awareness.getLocalState() !== null) this.send(encodeAwareness(this.awareness, [this.doc.clientID]))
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
      // Remote peers are unknown while disconnected.
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID)
      removeAwarenessStates(this.awareness, others, this)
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
        if (reply) this.send(reply)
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
    if (origin !== this) this.send(encodeUpdate(update))
  }

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return
    const changed = [...added, ...updated, ...removed]
    if (changed.length) this.send(encodeAwareness(this.awareness, changed))
  }

  private onUnload = () => {
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'unload')
  }

  private send(data: Uint8Array) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(data as Uint8Array<ArrayBuffer>)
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
