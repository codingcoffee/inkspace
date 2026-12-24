/**
 * Storage for inkspace documents.
 *
 * The CRDT (Yjs) state is the source of truth: an append-only update log that
 * is periodically compacted into a snapshot. Next to it, readable projection
 * tables (pages, shapes, comments) mirror the document as plain rows so that
 * agents, reporting and SQL users can query canvases without speaking Yjs.
 * All writes go through the CRDT (WebSocket, REST or MCP), never the projection.
 */

export interface DocumentInfo {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface StoredState {
  /** Compacted state (Y.encodeStateAsUpdate), if any. */
  snapshot: Uint8Array | null
  /** Updates appended after the snapshot, in order. */
  updates: Uint8Array[]
}

export interface ShapeRow {
  id: string
  pageId: string
  parentId: string | null
  type: string
  index: string
  x: number
  y: number
  w: number
  h: number
  rotation: number
  locked: boolean
  /** Markdown text content ('' if none). */
  text: string
  props: Record<string, unknown>
  meta: Record<string, unknown>
}

export interface PageRow {
  id: string
  name: string
  index: string
}

export interface CommentRow {
  id: string
  /** Page the thread is on (null if its shape was deleted with no fallback). */
  pageId: string | null
  /** Shape the thread is attached to, if any. */
  shapeId: string | null
  anchor: Record<string, unknown>
  resolved: boolean
  messages: Record<string, unknown>[]
  createdAt: number
  updatedAt: number
}

export interface ProjectionDelta {
  upsertShapes: ShapeRow[]
  removeShapes: string[]
  /** Pages and comments are small: replaced wholesale when they change. */
  pages?: PageRow[]
  comments?: CommentRow[]
}

export interface ShapeQuery {
  pageId?: string
  type?: string
  /** Case-insensitive substring match on text. */
  text?: string
  parentId?: string
  limit?: number
}

export interface StorageAdapter {
  readonly kind: 'sqlite' | 'postgres' | 'memory'
  /** Create tables (idempotent). */
  init(): Promise<void>
  close(): Promise<void>

  listDocuments(): Promise<DocumentInfo[]>
  getDocument(id: string): Promise<DocumentInfo | null>
  createDocument(id: string, name: string): Promise<DocumentInfo>
  renameDocument(id: string, name: string): Promise<void>
  /** Delete a document and everything stored for it. */
  deleteDocument(id: string): Promise<void>

  loadState(id: string): Promise<StoredState>
  /** Append updates (already merged by the caller) and bump updated_at. Returns the number of stored updates. */
  appendUpdates(id: string, updates: Uint8Array[]): Promise<number>
  /** Atomically replace the update log with a snapshot. */
  compact(id: string, snapshot: Uint8Array): Promise<void>

  writeProjection(id: string, delta: ProjectionDelta): Promise<void>
  /** Rebuild all projection rows for a document (used after load). */
  replaceProjection(id: string, shapes: ShapeRow[], pages: PageRow[], comments: CommentRow[]): Promise<void>
  queryShapes(id: string, q: ShapeQuery): Promise<ShapeRow[]>
  listComments(id: string): Promise<CommentRow[]>
}

/** Document ids appear in URLs and SQL params: keep them boring. */
export const DOC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
