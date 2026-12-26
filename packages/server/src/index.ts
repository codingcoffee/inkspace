/**
 * @inkspace/server: real-time sync over WebSocket, a REST API for agents and
 * integrations, and SQLite/Postgres storage with readable projection tables.
 *
 *   import { createInkspaceServer, SqliteStorage } from '@inkspace/server'
 *   const inkspace = await createInkspaceServer({ storage: new SqliteStorage('data/inkspace.db') })
 *   Bun.serve({ port: 8787, fetch: inkspace.fetch, websocket: inkspace.websocket })
 */
import type { Server, ServerWebSocket, WebSocketHandler } from 'bun'
import { corsHeaders, errorResponse, HttpError, isHostAllowed, isOriginAllowed, json, type CorsOptions } from './http'
import { encodeAuthDenied } from '@inkspace/core/sync'
import { handleRest } from './rest'
import { Room, type RoomOptions } from './room'
import { PostgresStorage } from './storage/postgres'
import { SqliteStorage } from './storage/sqlite'
import { DOC_ID_RE, type StorageAdapter } from './storage/types'

export interface AuthUser {
  id: string
  name: string
  color?: string
}

export interface AuthResult {
  user: AuthUser
  canRead: boolean
  canWrite: boolean
  /**
   * May add comments. Default: `canWrite`. Set it with `canWrite: false` for a
   * "can view and comment" role. Comments are always posted as `user`.
   */
  canComment?: boolean
}

export interface InkspaceServerOptions {
  storage: StorageAdapter
  /**
   * Decide who may read or write a document (docId is null for collection
   * routes such as listing documents). Return null to reject with 401.
   * Without this hook every request is allowed: fine for local development,
   * never for production.
   */
  authorize?: (req: Request, docId: string | null) => AuthResult | null | Promise<AuthResult | null>
  /** Cross-origin access for REST and WebSocket. Same-origin and non-browser clients are always allowed. */
  cors?: CorsOptions
  /**
   * Host names this server answers to (port ignored; '.example.com' matches subdomains).
   * Set it whenever the server has no `authorize` hook, so a web page can't reach it
   * by DNS rebinding. Default: any host.
   */
  allowedHosts?: string[] | '*'
  /** Create documents on first connection or REST write. Default true. */
  autoCreate?: boolean
  /** Max WebSocket frame size in bytes. Default 8 MiB. */
  maxMessageBytes?: number
  /** Max JSON body size in bytes. Default 4 MiB. */
  maxBodyBytes?: number
  /** Unload a room this long after its last connection leaves (ms). Default 30s. */
  idleTimeout?: number
  /** URL prefix for REST routes. Default '/api'. */
  apiPrefix?: string
  /** URL prefix for WebSocket sync. Default '/sync'. */
  syncPrefix?: string
  room?: RoomOptions
  /** Extra routes checked before the built-in ones (e.g. the AI proxy). Return null to fall through. */
  routes?: ((req: Request, ctx: RouteContext) => Promise<Response | null> | Response | null)[]
}

export interface RouteContext {
  server: InkspaceServer
  auth: (docId: string | null, need: 'read' | 'comment' | 'write') => Promise<AuthResult>
}

interface SocketData {
  docId: string
  auth: AuthResult
  /** Set when the connection is refused: told why, then closed with a permanent 44xx code. */
  denied?: { code: number; reason: string }
  room?: Room
  /** Messages received before the room finished loading. */
  backlog: Uint8Array[]
}

const DEV_USER: AuthResult = { user: { id: 'anonymous', name: 'Anonymous' }, canRead: true, canWrite: true }
const NO_ACCESS: AuthResult = { user: { id: 'anonymous', name: 'Anonymous' }, canRead: false, canWrite: false }

const isWebSocketUpgrade = (req: Request) => req.headers.get('upgrade')?.toLowerCase() === 'websocket'

export class InkspaceServer {
  readonly storage: StorageAdapter
  readonly options: InkspaceServerOptions
  private rooms = new Map<string, Promise<Room>>()
  private idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly websocket: WebSocketHandler<SocketData>

  constructor(options: InkspaceServerOptions) {
    this.options = options
    this.storage = options.storage
    this.websocket = {
      maxPayloadLength: options.maxMessageBytes ?? 8 * 1024 * 1024,
      idleTimeout: 120,
      sendPings: true,
      open: (ws) => void this.onOpen(ws),
      message: (ws, message) => this.onMessage(ws, message),
      close: (ws) => this.onClose(ws),
    }
  }

  /** The fetch handler for Bun.serve (handles upgrades too). */
  fetch = async (req: Request, server: Server<SocketData>): Promise<Response | undefined> => {
    const cors = corsHeaders(req, this.options.cors)
    try {
      if (!isHostAllowed(req, this.options.allowedHosts)) throw new HttpError(403, 'host not allowed')
      const url = new URL(req.url)
      const syncPrefix = this.options.syncPrefix ?? '/sync'
      if (url.pathname.startsWith(`${syncPrefix}/`)) {
        const docId = decodeURIComponent(url.pathname.slice(syncPrefix.length + 1))
        if (!DOC_ID_RE.test(docId)) throw new HttpError(400, 'invalid document id')
        if (!isOriginAllowed(req, this.options.cors)) throw new HttpError(403, 'origin not allowed')
        let auth: AuthResult
        try {
          auth = await this.authorize(req, docId, 'read')
          if (this.options.autoCreate !== false && auth.canWrite) await this.ensureDocument(docId)
          else if (!(await this.storage.getDocument(docId))) throw new HttpError(404, 'document not found')
        } catch (err) {
          // Browsers can't read the status of a refused handshake (they only see close 1006 and
          // retry forever), so accept the socket just to say why, then close it for good.
          if (err instanceof HttpError && [401, 403, 404].includes(err.status) && isWebSocketUpgrade(req)) {
            const denied = { code: 4000 + err.status, reason: err.message }
            if (server.upgrade(req, { data: { docId, auth: NO_ACCESS, backlog: [], denied } })) return undefined
          }
          throw err
        }
        if (server.upgrade(req, { data: { docId, auth, backlog: [] } })) return undefined
        throw new HttpError(426, 'expected a WebSocket upgrade')
      }
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
      if (!isOriginAllowed(req, this.options.cors)) throw new HttpError(403, 'origin not allowed')
      const ctx: RouteContext = { server: this, auth: (docId, need) => this.authorize(req, docId, need) }
      for (const route of this.options.routes ?? []) {
        const res = await route(req, ctx)
        if (res) return withHeaders(res, cors)
      }
      const apiPrefix = this.options.apiPrefix ?? '/api'
      if (url.pathname === apiPrefix || url.pathname.startsWith(`${apiPrefix}/`)) {
        const res = await handleRest(req, url.pathname.slice(apiPrefix.length) || '/', ctx)
        return withHeaders(res, cors)
      }
      return withHeaders(json({ error: 'not found' }, 404), cors)
    } catch (err) {
      return withHeaders(errorResponse(err), cors)
    }
  }

  /** Handle an HTTP request in-process (no WebSocket upgrades), e.g. from an embedded MCP server. */
  async handle(req: Request): Promise<Response> {
    const noUpgrade = { upgrade: () => false } as unknown as Server<SocketData>
    return (await this.fetch(req, noUpgrade)) ?? json({ error: 'not found' }, 404)
  }

  private async authorize(req: Request, docId: string | null, need: 'read' | 'comment' | 'write'): Promise<AuthResult> {
    const result = this.options.authorize ? await this.options.authorize(req, docId) : DEV_USER
    if (!result) throw new HttpError(401, 'unauthorized')
    if (need === 'read' && !result.canRead) throw new HttpError(403, 'forbidden')
    if (need === 'write' && !result.canWrite) throw new HttpError(403, 'read-only access')
    if (need === 'comment' && !(result.canComment ?? result.canWrite)) throw new HttpError(403, 'you can view this board but not comment on it')
    return result
  }

  async ensureDocument(docId: string, name = 'Untitled') {
    const doc = await this.storage.getDocument(docId)
    return doc ?? this.storage.createDocument(docId, name)
  }

  /** Get (loading if needed) the live room for a document. */
  getRoom(docId: string): Promise<Room> {
    let p = this.rooms.get(docId)
    if (!p) {
      p = Room.load(docId, this.storage, {
        onError: (err) => console.error(`[inkspace] storage error in ${docId}`, err),
        onReject: ({ user, reason }) => console.warn(`[inkspace] refused an update to ${docId} from ${user?.id ?? 'anonymous'}: ${reason}`),
        ...this.options.room,
      })
      this.rooms.set(docId, p)
      p.catch(() => this.rooms.delete(docId))
    }
    this.cancelIdle(docId)
    void p.then((room) => {
      if (room.connectionCount === 0) this.scheduleIdle(docId)
    }).catch(() => {})
    return p
  }

  /** Close and forget a room (e.g. after the document is deleted). */
  async unloadRoom(docId: string, { persist = true } = {}) {
    const p = this.rooms.get(docId)
    if (!p) return
    this.rooms.delete(docId)
    this.cancelIdle(docId)
    const room = await p
    await (persist ? room.destroy() : room.destroy({ persist: false, code: 4404, reason: 'document deleted' }))
  }

  get loadedRooms() {
    return [...this.rooms.keys()]
  }

  private scheduleIdle(docId: string) {
    this.cancelIdle(docId)
    this.idleTimers.set(docId, setTimeout(() => {
      this.idleTimers.delete(docId)
      void this.rooms.get(docId)?.then((room) => {
        if (room.connectionCount === 0) void this.unloadRoom(docId)
      })
    }, this.options.idleTimeout ?? 30_000))
  }

  private cancelIdle(docId: string) {
    const t = this.idleTimers.get(docId)
    if (t) clearTimeout(t)
    this.idleTimers.delete(docId)
  }

  private async onOpen(ws: ServerWebSocket<SocketData>) {
    const { docId, auth, denied } = ws.data
    if (denied) {
      ws.send(encodeAuthDenied(denied.reason))
      ws.close(denied.code, denied.reason)
      return
    }
    try {
      const room = await this.getRoom(docId)
      if (ws.readyState !== 1) return
      this.cancelIdle(docId)
      ws.data.room = room
      room.addConnection(ws, { readOnly: !auth.canWrite, canComment: auth.canComment ?? auth.canWrite, user: auth.user })
      for (const m of ws.data.backlog.splice(0)) room.handleMessage(ws, m)
    } catch (err) {
      console.error(`[inkspace] failed to open room ${docId}`, err)
      ws.close(1011, 'failed to load document')
    }
  }

  private onMessage(ws: ServerWebSocket<SocketData>, message: string | Buffer) {
    if (typeof message === 'string') return
    const data = new Uint8Array(message.buffer, message.byteOffset, message.byteLength)
    const room = ws.data.room
    if (ws.data.denied) return
    if (!room) {
      if (ws.data.backlog.length < 256) ws.data.backlog.push(data.slice())
      return
    }
    try {
      room.handleMessage(ws, data)
    } catch (err) {
      // A malformed frame closes only this connection.
      console.warn(`[inkspace] bad message on ${ws.data.docId}`, err)
      ws.close(1003, 'malformed message')
    }
  }

  private onClose(ws: ServerWebSocket<SocketData>) {
    const room = ws.data.room
    if (!room) return
    room.removeConnection(ws)
    if (room.connectionCount === 0) this.scheduleIdle(ws.data.docId)
  }

  /** Flush and close every room, then the storage. */
  async close() {
    for (const t of this.idleTimers.values()) clearTimeout(t)
    this.idleTimers.clear()
    await Promise.all([...this.rooms.keys()].map((id) => this.unloadRoom(id)))
    await this.storage.close()
  }
}

function withHeaders(res: Response, headers: Record<string, string>) {
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v)
  return res
}

export async function createInkspaceServer(options: InkspaceServerOptions): Promise<InkspaceServer> {
  await options.storage.init()
  return new InkspaceServer(options)
}

/** Pick a storage adapter from a URL: postgres://… or a SQLite file path (default). */
export function storageFromUrl(url: string | undefined): StorageAdapter {
  if (url && /^postgres(ql)?:\/\//.test(url)) return new PostgresStorage(url)
  return new SqliteStorage(url?.replace(/^sqlite:\/\//, '') || 'data/inkspace.db')
}

export { Room, PostgresStorage, SqliteStorage, HttpError }
export { isHostAllowed, LOCAL_HOSTS } from './http'
export type { RoomOptions, Connection } from './room'
export type * from './storage/types'
export { DOC_ID_RE } from './storage/types'
export { createAIRoute, aiConfigured, anthropicProvider, providerFromEnv, type AIProvider, type AITurn, type AIRouteOptions, type AIStreamEvent, type AnthropicProviderOptions } from './ai'
export { openAICompatibleProvider, type OpenAICompatibleOptions } from './ai-openai'
