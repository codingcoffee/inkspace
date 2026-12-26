/**
 * Wire protocol shared by the inkspace WebSocket provider and server.
 * Compatible with the y-websocket framing: a varuint message type followed by
 * a y-protocols payload. Inkspace adds a JSON session message.
 */
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as syncProtocol from 'y-protocols/sync'
import type * as Y from 'yjs'

export const MSG_SYNC = 0
export const MSG_AWARENESS = 1
export const MSG_AUTH = 2
export const MSG_QUERY_AWARENESS = 3
/** Server → client JSON: session info (permissions, server-assigned user). */
export const MSG_SESSION = 4
/**
 * Server → client: a varuint count of the document-update frames (sync step 2 and
 * sync update messages) received from this client on this connection that the server
 * has finished with: stored durably, or refused for lack of permission. Cumulative.
 */
export const MSG_SAVED = 5

export interface SessionInfo {
  docId: string
  /** The connection can't change the board. */
  readOnly: boolean
  /** The connection may add comments, even when read-only. Defaults to `!readOnly` when absent. */
  canComment?: boolean
  user?: { id: string; name: string; color?: string }
}

/** Whether a session may comment (servers that predate `canComment` imply it from `readOnly`). */
export function sessionCanComment(info: SessionInfo): boolean {
  return info.canComment ?? !info.readOnly
}

export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_SYNC)
  syncProtocol.writeSyncStep1(enc, doc)
  return encoding.toUint8Array(enc)
}

export function encodeUpdate(update: Uint8Array): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_SYNC)
  syncProtocol.writeUpdate(enc, update)
  return encoding.toUint8Array(enc)
}

export function encodeAwareness(awareness: awarenessProtocol.Awareness, clients: number[]): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_AWARENESS)
  encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, clients))
  return encoding.toUint8Array(enc)
}

export function encodeQueryAwareness(): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_QUERY_AWARENESS)
  return encoding.toUint8Array(enc)
}

export function encodeSession(info: SessionInfo): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_SESSION)
  encoding.writeVarString(enc, JSON.stringify(info))
  return encoding.toUint8Array(enc)
}

export function encodeSaved(count: number): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_SAVED)
  encoding.writeVarUint(enc, count)
  return encoding.toUint8Array(enc)
}

/** True for a sync message that carries document content (step 2 or update), as opposed to step 1. */
export function isUpdateFrame(data: Uint8Array): boolean {
  const dec = decoding.createDecoder(data)
  if (decoding.readVarUint(dec) !== MSG_SYNC) return false
  return decoding.readVarUint(dec) !== syncProtocol.messageYjsSyncStep1
}

/** True for a step 2 or update message whose update is empty (Yjs encodes "nothing" as two zero bytes). */
export function isEmptyUpdateFrame(data: Uint8Array): boolean {
  const dec = decoding.createDecoder(data)
  if (decoding.readVarUint(dec) !== MSG_SYNC) return false
  if (decoding.readVarUint(dec) === syncProtocol.messageYjsSyncStep1) return false
  const update = decoding.readVarUint8Array(dec)
  return update.length === 2 && update[0] === 0 && update[1] === 0
}

export function encodeAuthDenied(reason: string): Uint8Array {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_AUTH)
  encoding.writeVarUint(enc, 0)
  encoding.writeVarString(enc, reason)
  return encoding.toUint8Array(enc)
}

export type Decoded =
  | { type: 'sync'; decoder: decoding.Decoder }
  | { type: 'awareness'; update: Uint8Array }
  | { type: 'query-awareness' }
  | { type: 'session'; info: SessionInfo }
  | { type: 'saved'; count: number }
  | { type: 'auth-denied'; reason: string }
  | { type: 'unknown' }

export function decodeMessage(data: Uint8Array): Decoded {
  const decoder = decoding.createDecoder(data)
  const type = decoding.readVarUint(decoder)
  switch (type) {
    case MSG_SYNC:
      return { type: 'sync', decoder }
    case MSG_AWARENESS:
      return { type: 'awareness', update: decoding.readVarUint8Array(decoder) }
    case MSG_QUERY_AWARENESS:
      return { type: 'query-awareness' }
    case MSG_SESSION:
      return { type: 'session', info: JSON.parse(decoding.readVarString(decoder)) as SessionInfo }
    case MSG_SAVED:
      return { type: 'saved', count: decoding.readVarUint(decoder) }
    case MSG_AUTH:
      decoding.readVarUint(decoder)
      return { type: 'auth-denied', reason: decoding.readVarString(decoder) }
    default:
      return { type: 'unknown' }
  }
}

/**
 * Handle a sync payload. Returns the reply to send (or null).
 * With `readOnly`, updates from the peer are ignored but step 1 is still answered,
 * so read-only peers receive the document without being able to change it.
 */
export function handleSync(decoder: decoding.Decoder, doc: Y.Doc, origin: unknown, readOnly = false): Uint8Array | null {
  const enc = encoding.createEncoder()
  encoding.writeVarUint(enc, MSG_SYNC)
  const subtype = decoding.peekVarUint(decoder)
  if (readOnly && subtype !== syncProtocol.messageYjsSyncStep1) return null
  syncProtocol.readSyncMessage(decoder, enc, doc, origin)
  return encoding.length(enc) > 1 ? encoding.toUint8Array(enc) : null
}

export { syncProtocol, awarenessProtocol }
