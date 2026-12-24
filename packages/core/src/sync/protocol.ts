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

export interface SessionInfo {
  docId: string
  readOnly: boolean
  user?: { id: string; name: string; color?: string }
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
