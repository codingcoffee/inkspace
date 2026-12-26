// An inkspace sync server for Bun or Node 22+, using only built-in modules.
//
//   bun examples/sync-server/node/server.mjs
//   node examples/sync-server/node/server.mjs
//
// Serves ws://localhost:8790/sync/<docId> and stores each board as DATA_DIR/<docId>.log.
// The protocol is described in docs/sync-protocol.md, and the rules this file follows in
// examples/sync-server/README.md ("Behaviour, precisely").

import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdir, open, readFile, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const PORT = Number(process.env.PORT || 8790)
const DATA_DIR = resolve(process.env.DATA_DIR || './data')
const WRITE_TOKEN = process.env.WRITE_TOKEN || ''
const READ_TOKEN = process.env.READ_TOKEN || ''

// Access ---------------------------------------------------------------------------

/**
 * Decides what a connection may do with a board: 'write', 'read', or null to refuse.
 * Replace this with your app's session check (look the token up, check the user's role
 * on this board). With neither token set, everyone may write: fine on your own machine.
 *
 * @param {string} docId
 * @param {string} token the `?token=` query parameter, or '' when absent
 * @returns {Promise<'write' | 'read' | null>}
 */
async function authorize(docId, token) {
  if (!WRITE_TOKEN && !READ_TOKEN) return 'write'
  if (WRITE_TOKEN && sameSecret(token, WRITE_TOKEN)) return 'write'
  if (READ_TOKEN && sameSecret(token, READ_TOKEN)) return 'read'
  return null
}

/** Compares secrets in constant time, so response timing doesn't leak them. */
function sameSecret(/** @type {string} */ a, /** @type {string} */ b) {
  const digest = (/** @type {string} */ s) => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(a), digest(b))
}

// Storage --------------------------------------------------------------------------
// A board is a list of Yjs updates, each stored as [4-byte big-endian length][update].
// The server never decodes them: Yjs applies updates in any order and ignores duplicates.

const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/ // keeps ids from reaching files outside DATA_DIR

const logPath = (/** @type {string} */ docId) => join(DATA_DIR, `${docId}.log`)

/**
 * Reads every stored update of a board. A record cut short by a crash mid-append is
 * dropped from the file, so later appends stay readable.
 * @param {string} docId
 * @returns {Promise<Buffer[]>}
 */
async function readLog(docId) {
  let buf
  try {
    buf = await readFile(logPath(docId))
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return []
    throw err
  }
  const records = []
  let pos = 0
  while (pos + 4 <= buf.length) {
    const end = pos + 4 + buf.readUInt32BE(pos)
    if (end > buf.length) break
    records.push(buf.subarray(pos + 4, end))
    pos = end
  }
  if (pos < buf.length) {
    const fh = await open(logPath(docId), 'r+')
    await fh.truncate(pos)
    await fh.sync()
    await fh.close()
  }
  return records
}

/** @param {Buffer} update */
function record(update) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(update.length)
  return Buffer.concat([len, update])
}

/**
 * Appends one update and waits until it is on disk, so a `saved` ack can be trusted.
 * @param {string} docId
 * @param {Buffer} update
 */
async function appendLog(docId, update) {
  const fh = await open(logPath(docId), 'a')
  try {
    await fh.write(record(update))
    await fh.sync()
  } finally {
    await fh.close()
  }
}

/**
 * Replaces the first `count` records with one snapshot. Written to a temporary file and
 * renamed over the log, so a crash leaves either the old log or the new one.
 * @param {string} docId
 * @param {number} count
 * @param {Buffer} snapshot
 */
async function compactLog(docId, count, snapshot) {
  const kept = (await readLog(docId)).slice(count)
  const tmp = `${logPath(docId)}.tmp`
  const fh = await open(tmp, 'w')
  try {
    await fh.write(Buffer.concat([snapshot, ...kept].map(record)))
    await fh.sync()
  } finally {
    await fh.close()
  }
  await rename(tmp, logPath(docId))
  return kept.length + 1
}

// Protocol encoding (lib0) ---------------------------------------------------------

const MSG_SYNC = 0
const MSG_AWARENESS = 1
const MSG_AUTH = 2
const MSG_QUERY_AWARENESS = 3
const MSG_SESSION = 4
const MSG_SAVED = 5
const SYNC_STEP1 = 0
const SYNC_STEP2 = 1
const SYNC_UPDATE = 2

const EMPTY_STEP2 = Buffer.from([0, 1, 2, 0, 0]) // step 2 carrying an empty Yjs update
const EMPTY_STEP1 = Buffer.from([0, 0, 1, 0]) // step 1 with an empty state vector: "send me everything"

/** Unsigned LEB128. Uses arithmetic, not bit operators, so ids above 2^31 survive. */
function varUint(/** @type {number} */ n) {
  const out = []
  while (n > 0x7f) {
    out.push((n % 0x80) | 0x80)
    n = Math.floor(n / 0x80)
  }
  out.push(n)
  return Buffer.from(out)
}

const bytes = (/** @type {Buffer} */ b) => Buffer.concat([varUint(b.length), b])
const string = (/** @type {string} */ s) => bytes(Buffer.from(s, 'utf8'))

class Reader {
  /** @param {Buffer} buf */
  constructor(buf) {
    this.buf = buf
    this.pos = 0
  }
  varUint() {
    let n = 0
    let scale = 1
    for (;;) {
      if (this.pos >= this.buf.length) throw new Error('truncated message')
      const b = this.buf[this.pos++]
      n += (b & 0x7f) * scale
      if (b < 0x80) return n
      scale *= 0x80
      if (scale > 2 ** 56) throw new Error('varuint too long')
    }
  }
  bytes() {
    const len = this.varUint()
    if (this.pos + len > this.buf.length) throw new Error('truncated message')
    return this.buf.subarray(this.pos, (this.pos += len))
  }
  string() {
    return this.bytes().toString('utf8')
  }
}

// Boards and connections -----------------------------------------------------------

/**
 * @typedef {object} Conn
 * @property {import('node:stream').Duplex} socket
 * @property {Board} board
 * @property {boolean} canWrite
 * @property {boolean} answeredStep1 whether this connection was sent the board yet
 * @property {number | null} mark log length when the server sent its step 1; cleared by the reply
 * @property {number} markCompactions the board's compaction count when the mark was taken
 * @property {number} received step 2 and update frames received, for `saved`
 * @property {Map<number, number>} clocks latest awareness clock per client id seen here
 *
 * @typedef {object} Board
 * @property {string} docId
 * @property {Set<Conn>} conns
 * @property {Promise<void>} queue each board handles one message at a time, in order
 * @property {number} compactions how many times the log was compacted, to spot stale marks
 */

/** @type {Map<string, Board>} */
const boards = new Map()

/** @param {string} docId */
function getBoard(docId) {
  let board = boards.get(docId)
  if (!board) boards.set(docId, (board = { docId, conns: new Set(), queue: Promise.resolve(), compactions: 0 }))
  return board
}

/**
 * Runs `task` after everything already queued for the board.
 * @param {Board} board
 * @param {() => Promise<void> | void} task
 */
function enqueue(board, task) {
  board.queue = board.queue.then(task).catch((err) => console.error(`[${board.docId}]`, err))
}

/** @param {Conn} from @param {Buffer} msg */
function broadcast(from, msg) {
  for (const c of from.board.conns) if (c !== from) sendMessage(c.socket, msg)
}

/**
 * A connection was upgraded: check access, then join the board.
 * @param {import('node:stream').Duplex} socket
 * @param {string} docId
 * @param {string} token
 * @param {Buffer} head bytes that arrived with the handshake
 */
async function onConnect(socket, docId, token, head) {
  const access = await authorize(docId, token)
  if (!access) {
    sendMessage(socket, Buffer.concat([varUint(MSG_AUTH), varUint(0), string('access denied')]))
    closeSocket(socket, 4403)
    return
  }
  const board = getBoard(docId)
  /** @type {Conn} */
  const conn = { socket, board, canWrite: access === 'write', answeredStep1: false, mark: null, markCompactions: 0, received: 0, clocks: new Map() }
  board.conns.add(conn)
  const readOnly = !conn.canWrite
  const session = JSON.stringify({ docId, readOnly, canComment: !readOnly })
  sendMessage(socket, Buffer.concat([varUint(MSG_SESSION), string(session)]))

  readFrames(socket, head, (msg) => enqueue(board, () => onMessage(conn, msg)))
  socket.on('close', () => enqueue(board, () => onClose(conn)))
}

/** @param {Conn} conn @param {Buffer} msg */
async function onMessage(conn, msg) {
  const r = new Reader(msg)
  const type = r.varUint()
  if (type === MSG_SYNC) {
    const syncType = r.varUint()
    const payload = r.bytes()
    if (syncType === SYNC_STEP1) await onStep1(conn)
    else if (syncType === SYNC_STEP2 || syncType === SYNC_UPDATE) await onUpdate(conn, syncType, payload)
  } else if (type === MSG_AWARENESS) {
    rememberClocks(conn, r.bytes())
    broadcast(conn, msg)
  } else if (type === MSG_QUERY_AWARENESS) {
    broadcast(conn, msg) // the others answer with their presence, relayed back as awareness
  }
  // Unknown types are ignored, so newer clients keep working.
}

/**
 * Without running Yjs the server can't compute a diff, so it sends everything it has.
 * Then it asks a writer for its whole document, which lets it compact the log.
 * @param {Conn} conn
 */
async function onStep1(conn) {
  if (!conn.answeredStep1) {
    conn.answeredStep1 = true
    const updates = await readLog(conn.board.docId)
    for (const u of updates) sendMessage(conn.socket, Buffer.concat([varUint(MSG_SYNC), varUint(SYNC_UPDATE), bytes(u)]))
    sendMessage(conn.socket, EMPTY_STEP2)
    if (conn.canWrite) {
      sendMessage(conn.socket, EMPTY_STEP1)
      conn.mark = updates.length
      conn.markCompactions = conn.board.compactions
    }
  } else {
    sendMessage(conn.socket, EMPTY_STEP2) // the 30-second heartbeat
  }
}

/**
 * @param {Conn} conn
 * @param {number} syncType
 * @param {Buffer} update
 */
async function onUpdate(conn, syncType, update) {
  if (conn.canWrite) {
    const { board } = conn
    const mark = syncType === SYNC_STEP2 ? conn.mark : null
    if (syncType === SYNC_STEP2) conn.mark = null // only the first step 2 answers our step 1
    // If another writer compacted the log since our mark, the mark no longer points at
    // the records this snapshot covers, so store it as a plain update instead.
    if (mark !== null && mark > 0 && conn.markCompactions === board.compactions) {
      // The reply to our "send me everything": the client's whole document, which holds
      // every record we sent before asking. Swap those records for this one snapshot.
      await compactLog(board.docId, mark, update)
      board.compactions++
    } else {
      await appendLog(board.docId, update)
    }
    broadcast(conn, Buffer.concat([varUint(MSG_SYNC), varUint(SYNC_UPDATE), bytes(update)]))
  }
  // Readers' edits are dropped, but still acknowledged, so their saved signal settles.
  conn.received++
  sendMessage(conn.socket, Buffer.concat([varUint(MSG_SAVED), varUint(conn.received)]))
}

/**
 * Remembers the latest clock of each client id announced on this connection, so the
 * others can be told when it leaves.
 * @param {Conn} conn
 * @param {Buffer} update
 */
function rememberClocks(conn, update) {
  const r = new Reader(update)
  for (let n = r.varUint(); n > 0; n--) {
    const clientId = r.varUint()
    const clock = r.varUint()
    r.string() // the JSON state; the server doesn't need it
    if (clock >= (conn.clocks.get(clientId) ?? 0)) conn.clocks.set(clientId, clock)
  }
}

/** Tells the others this connection's clients left, so their cursors vanish at once. */
function onClose(/** @type {Conn} */ conn) {
  const { board } = conn
  board.conns.delete(conn)
  if (conn.clocks.size) {
    const entries = [varUint(conn.clocks.size)]
    for (const [clientId, clock] of conn.clocks) entries.push(varUint(clientId), varUint(clock + 1), string('null'))
    broadcast(conn, Buffer.concat([varUint(MSG_AWARENESS), bytes(Buffer.concat(entries))]))
  }
  if (!board.conns.size && boards.get(board.docId) === board) boards.delete(board.docId)
}

// HTTP and the WebSocket handshake (RFC 6455) --------------------------------------

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_MESSAGE = 16 * 1024 * 1024

const server = createServer((req, res) => {
  const isSync = new URL(req.url ?? '/', 'http://x').pathname.startsWith('/sync/')
  res.writeHead(isSync ? 426 : 404, { 'content-type': 'text/plain' })
  res.end(isSync ? 'expected a WebSocket upgrade\n' : 'not found\n')
})

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy())
  const url = new URL(req.url ?? '/', 'http://x')
  const match = /^\/sync\/([^/]+)$/.exec(url.pathname)
  if (!match) return refuseUpgrade(socket, 404, 'Not Found')
  let docId = ''
  try {
    docId = decodeURIComponent(match[1])
  } catch {}
  const key = req.headers['sec-websocket-key']
  if (!DOC_ID.test(docId) || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') {
    return refuseUpgrade(socket, 400, 'Bad Request')
  }
  const accept = createHash('sha1').update(key + WS_GUID).digest('base64') // mandated by the handshake, not used for security
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  onConnect(socket, docId, url.searchParams.get('token') ?? '', head).catch((err) => {
    console.error(err)
    socket.destroy()
  })
})

/** @param {import('node:stream').Duplex} socket @param {number} status @param {string} text */
function refuseUpgrade(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
}

// WebSocket framing ----------------------------------------------------------------

const OP_CONTINUATION = 0x0
const OP_TEXT = 0x1
const OP_BINARY = 0x2
const OP_CLOSE = 0x8
const OP_PING = 0x9
const OP_PONG = 0xa

/**
 * Builds one unmasked frame (servers never mask).
 * @param {number} opcode
 * @param {Buffer} payload
 */
function frame(opcode, payload) {
  let header
  if (payload.length < 126) {
    header = Buffer.from([0x80 | opcode, payload.length])
  } else if (payload.length < 0x10000) {
    header = Buffer.alloc(4)
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(payload.length), 2)
  }
  header[0] = 0x80 | opcode
  return Buffer.concat([header, payload])
}

/** @param {import('node:stream').Duplex} socket @param {Buffer} msg */
function sendMessage(socket, msg) {
  if (socket.writable) socket.write(frame(OP_BINARY, msg))
}

/** Sends a close frame with `code` and ends the connection. */
function closeSocket(/** @type {import('node:stream').Duplex} */ socket, /** @type {number} */ code) {
  if (!socket.writable) return
  const payload = Buffer.alloc(2)
  payload.writeUInt16BE(code)
  socket.end(frame(OP_CLOSE, payload))
}

/**
 * Parses the client's frames and calls `onMessage` with each complete binary message,
 * reassembling fragmented ones. Pings get pongs, and a close gets a close back.
 * @param {import('node:stream').Duplex} socket
 * @param {Buffer} head
 * @param {(msg: Buffer) => void} onMessage
 */
function readFrames(socket, head, onMessage) {
  let buf = Buffer.alloc(0)
  /** @type {Buffer[]} */
  let fragments = []
  let fragmentsSize = 0
  let fragmentOp = 0

  const onData = (/** @type {Buffer} */ chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    while (buf.length >= 2) {
      const fin = (buf[0] & 0x80) !== 0
      const opcode = buf[0] & 0x0f
      const masked = (buf[1] & 0x80) !== 0
      let len = buf[1] & 0x7f
      let pos = 2
      if (len === 126) {
        if (buf.length < 4) return
        len = buf.readUInt16BE(2)
        pos = 4
      } else if (len === 127) {
        if (buf.length < 10) return
        const big = buf.readBigUInt64BE(2)
        len = big > BigInt(MAX_MESSAGE) ? Infinity : Number(big)
        pos = 10
      }
      if (!masked) return fail(1002) // clients must mask every frame
      if (len + fragmentsSize > MAX_MESSAGE) return fail(1009)
      if (buf.length < pos + 4 + len) return // wait for the rest of the frame
      const mask = buf.subarray(pos, pos + 4)
      const payload = Buffer.from(buf.subarray(pos + 4, pos + 4 + len))
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      buf = buf.subarray(pos + 4 + len)

      if (opcode === OP_PING) socket.write(frame(OP_PONG, payload))
      else if (opcode === OP_PONG) continue
      else if (opcode === OP_CLOSE) {
        socket.off('data', onData)
        if (socket.writable) socket.end(frame(OP_CLOSE, payload.subarray(0, 2)))
        return
      } else if (opcode === OP_TEXT || opcode === OP_BINARY || opcode === OP_CONTINUATION) {
        if (opcode !== OP_CONTINUATION) fragmentOp = opcode
        fragments.push(payload)
        fragmentsSize += payload.length
        if (!fin) continue
        const msg = Buffer.concat(fragments)
        fragments = []
        fragmentsSize = 0
        if (fragmentOp === OP_BINARY) onMessage(msg) // the protocol is binary only
      } else return fail(1002)
    }
  }
  const fail = (/** @type {number} */ code) => {
    socket.off('data', onData)
    closeSocket(socket, code)
  }
  socket.on('data', onData)
  if (head.length) onData(head)
}

// Start and stop ---------------------------------------------------------------------

await mkdir(DATA_DIR, { recursive: true })
server.listen(PORT, () => console.log(`inkspace sync server on ws://localhost:${PORT}/sync/<docId>, data in ${DATA_DIR}`))

async function shutdown() {
  server.close()
  const pending = [...boards.values()].map((b) => b.queue) // let stored writes finish
  for (const b of boards.values()) for (const c of b.conns) closeSocket(c.socket, 1001)
  await Promise.all(pending)
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
