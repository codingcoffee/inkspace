/** SQLite storage via bun:sqlite. All statements are parameterized. */
import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { CommentRow, DocumentInfo, PageRow, ProjectionDelta, ShapeQuery, ShapeRow, StorageAdapter, StoredState } from './types'

const MIGRATIONS = [
  /* sql */ `
  CREATE TABLE IF NOT EXISTS inkspace_documents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inkspace_updates (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    data BLOB NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS inkspace_updates_doc ON inkspace_updates(doc_id, seq);
  CREATE TABLE IF NOT EXISTS inkspace_snapshots (
    doc_id TEXT PRIMARY KEY REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    state BLOB NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inkspace_pages (
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    idx TEXT NOT NULL,
    PRIMARY KEY (doc_id, id)
  );
  CREATE TABLE IF NOT EXISTS inkspace_shapes (
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    parent_id TEXT,
    type TEXT NOT NULL,
    idx TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    rotation REAL NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL DEFAULT '',
    props TEXT NOT NULL DEFAULT '{}',
    meta TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (doc_id, id)
  );
  CREATE INDEX IF NOT EXISTS inkspace_shapes_page ON inkspace_shapes(doc_id, page_id);
  CREATE INDEX IF NOT EXISTS inkspace_shapes_type ON inkspace_shapes(doc_id, type);
  CREATE TABLE IF NOT EXISTS inkspace_comments (
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    page_id TEXT,
    shape_id TEXT,
    anchor TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    messages TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (doc_id, id)
  );
  `,
]

type Row = Record<string, unknown>

export class SqliteStorage implements StorageAdapter {
  readonly kind = 'sqlite' as const
  readonly db: Database

  constructor(path = ':memory:') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new Database(path, { create: true, strict: true })
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;')
  }

  async init() {
    this.db.exec('CREATE TABLE IF NOT EXISTS inkspace_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)')
    const done = new Set((this.db.query('SELECT version FROM inkspace_migrations').all() as Row[]).map((r) => Number(r.version)))
    MIGRATIONS.forEach((sql, i) => {
      if (done.has(i + 1)) return
      this.db.transaction(() => {
        this.db.exec(sql)
        this.db.query('INSERT INTO inkspace_migrations (version, applied_at) VALUES (?, ?)').run(i + 1, Date.now())
      })()
    })
  }

  async close() {
    this.db.close()
  }

  async listDocuments(): Promise<DocumentInfo[]> {
    return (this.db.query('SELECT id, name, created_at, updated_at FROM inkspace_documents ORDER BY updated_at DESC').all() as Row[]).map(toDoc)
  }

  async getDocument(id: string) {
    const row = this.db.query('SELECT id, name, created_at, updated_at FROM inkspace_documents WHERE id = ?').get(id) as Row | null
    return row ? toDoc(row) : null
  }

  async createDocument(id: string, name: string) {
    const now = Date.now()
    this.db.query('INSERT INTO inkspace_documents (id, name, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').run(id, name, now, now)
    return (await this.getDocument(id))!
  }

  async renameDocument(id: string, name: string) {
    this.db.query('UPDATE inkspace_documents SET name = ?, updated_at = ? WHERE id = ?').run(name, Date.now(), id)
  }

  async deleteDocument(id: string) {
    this.db.query('DELETE FROM inkspace_documents WHERE id = ?').run(id)
  }

  async loadState(id: string): Promise<StoredState> {
    const snap = this.db.query('SELECT state FROM inkspace_snapshots WHERE doc_id = ?').get(id) as Row | null
    const updates = (this.db.query('SELECT data FROM inkspace_updates WHERE doc_id = ? ORDER BY seq').all(id) as Row[]).map((r) => toBytes(r.data))
    return { snapshot: snap ? toBytes(snap.state) : null, updates }
  }

  async appendUpdates(id: string, updates: Uint8Array[]) {
    const now = Date.now()
    const insert = this.db.query('INSERT INTO inkspace_updates (doc_id, data, created_at) VALUES (?, ?, ?)')
    this.db.transaction(() => {
      for (const u of updates) insert.run(id, u, now)
      this.db.query('UPDATE inkspace_documents SET updated_at = ? WHERE id = ?').run(now, id)
    })()
    const row = this.db.query('SELECT COUNT(*) AS n FROM inkspace_updates WHERE doc_id = ?').get(id) as Row
    return Number(row.n)
  }

  async compact(id: string, snapshot: Uint8Array) {
    const now = Date.now()
    this.db.transaction(() => {
      this.db.query('INSERT INTO inkspace_snapshots (doc_id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT (doc_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at').run(id, snapshot, now)
      this.db.query('DELETE FROM inkspace_updates WHERE doc_id = ?').run(id)
    })()
  }

  async writeProjection(id: string, delta: ProjectionDelta) {
    const now = Date.now()
    this.db.transaction(() => {
      this.upsertShapes(id, delta.upsertShapes, now)
      const del = this.db.query('DELETE FROM inkspace_shapes WHERE doc_id = ? AND id = ?')
      for (const sid of delta.removeShapes) del.run(id, sid)
      if (delta.pages) this.replacePages(id, delta.pages)
      if (delta.comments) this.replaceComments(id, delta.comments)
    })()
  }

  async replaceProjection(id: string, shapes: ShapeRow[], pages: PageRow[], comments: CommentRow[]) {
    const now = Date.now()
    this.db.transaction(() => {
      this.db.query('DELETE FROM inkspace_shapes WHERE doc_id = ?').run(id)
      this.upsertShapes(id, shapes, now)
      this.replacePages(id, pages)
      this.replaceComments(id, comments)
    })()
  }

  private upsertShapes(id: string, rows: ShapeRow[], now: number) {
    const q = this.db.query(`
      INSERT INTO inkspace_shapes (doc_id, id, page_id, parent_id, type, idx, x, y, w, h, rotation, locked, text, props, meta, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (doc_id, id) DO UPDATE SET
        page_id = excluded.page_id, parent_id = excluded.parent_id, type = excluded.type, idx = excluded.idx,
        x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, rotation = excluded.rotation, locked = excluded.locked,
        text = excluded.text, props = excluded.props, meta = excluded.meta, updated_at = excluded.updated_at`)
    for (const s of rows) {
      q.run(id, s.id, s.pageId, s.parentId, s.type, s.index, s.x, s.y, s.w, s.h, s.rotation, s.locked ? 1 : 0, s.text, JSON.stringify(s.props), JSON.stringify(s.meta), now)
    }
  }

  private replacePages(id: string, pages: PageRow[]) {
    this.db.query('DELETE FROM inkspace_pages WHERE doc_id = ?').run(id)
    const q = this.db.query('INSERT INTO inkspace_pages (doc_id, id, name, idx) VALUES (?, ?, ?, ?)')
    for (const p of pages) q.run(id, p.id, p.name, p.index)
  }

  private replaceComments(id: string, comments: CommentRow[]) {
    this.db.query('DELETE FROM inkspace_comments WHERE doc_id = ?').run(id)
    const q = this.db.query('INSERT INTO inkspace_comments (doc_id, id, page_id, shape_id, anchor, resolved, messages, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (const c of comments) q.run(id, c.id, c.pageId, c.shapeId, JSON.stringify(c.anchor), c.resolved ? 1 : 0, JSON.stringify(c.messages), c.createdAt, c.updatedAt)
  }

  async queryShapes(id: string, q: ShapeQuery): Promise<ShapeRow[]> {
    const where = ['doc_id = ?']
    const params: (string | number)[] = [id]
    if (q.pageId) {
      where.push('page_id = ?')
      params.push(q.pageId)
    }
    if (q.type) {
      where.push('type = ?')
      params.push(q.type)
    }
    if (q.parentId) {
      where.push('parent_id = ?')
      params.push(q.parentId)
    }
    if (q.text) {
      where.push("lower(text) LIKE ? ESCAPE '\\'")
      params.push(`%${escapeLike(q.text.toLowerCase())}%`)
    }
    params.push(Math.min(Math.max(1, q.limit ?? 500), 5000))
    const rows = this.db.query(`SELECT * FROM inkspace_shapes WHERE ${where.join(' AND ')} ORDER BY page_id, idx LIMIT ?`).all(...params) as Row[]
    return rows.map(toShape)
  }

  async listComments(id: string): Promise<CommentRow[]> {
    return (this.db.query('SELECT * FROM inkspace_comments WHERE doc_id = ? ORDER BY created_at').all(id) as Row[]).map((r) => ({
      id: String(r.id),
      pageId: (r.page_id as string | null) ?? null,
      shapeId: (r.shape_id as string | null) ?? null,
      anchor: JSON.parse(String(r.anchor)),
      resolved: !!r.resolved,
      messages: JSON.parse(String(r.messages)),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }))
  }
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`)

function toBytes(v: unknown): Uint8Array {
  return v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer)
}

function toDoc(r: Row): DocumentInfo {
  return { id: String(r.id), name: String(r.name), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) }
}

export function toShape(r: Row): ShapeRow {
  const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : (v as Record<string, unknown>))
  return {
    id: String(r.id), pageId: String(r.page_id), parentId: (r.parent_id as string | null) ?? null, type: String(r.type), index: String(r.idx),
    x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h), rotation: Number(r.rotation), locked: !!r.locked,
    text: String(r.text ?? ''), props: json(r.props), meta: json(r.meta),
  }
}
