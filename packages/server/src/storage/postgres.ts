/**
 * Postgres storage via Bun's built-in SQL client. Queries use tagged
 * templates, so every value is sent as a bound parameter.
 */
import { SQL } from 'bun'
import { escapeLike } from './sqlite'
import type { CommentRow, DocumentInfo, PageRow, ProjectionDelta, ShapeQuery, ShapeRow, StorageAdapter, StoredState } from './types'

const MIGRATIONS = [
  /* sql */ `
  CREATE TABLE IF NOT EXISTS inkspace_documents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inkspace_updates (
    seq BIGSERIAL PRIMARY KEY,
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    data BYTEA NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS inkspace_updates_doc ON inkspace_updates(doc_id, seq);
  CREATE TABLE IF NOT EXISTS inkspace_snapshots (
    doc_id TEXT PRIMARY KEY REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    state BYTEA NOT NULL,
    updated_at BIGINT NOT NULL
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
    x DOUBLE PRECISION NOT NULL, y DOUBLE PRECISION NOT NULL, w DOUBLE PRECISION NOT NULL, h DOUBLE PRECISION NOT NULL,
    rotation DOUBLE PRECISION NOT NULL DEFAULT 0,
    locked BOOLEAN NOT NULL DEFAULT FALSE,
    text TEXT NOT NULL DEFAULT '',
    props JSONB NOT NULL DEFAULT '{}',
    meta JSONB NOT NULL DEFAULT '{}',
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (doc_id, id)
  );
  CREATE INDEX IF NOT EXISTS inkspace_shapes_page ON inkspace_shapes(doc_id, page_id);
  CREATE INDEX IF NOT EXISTS inkspace_shapes_type ON inkspace_shapes(doc_id, type);
  CREATE TABLE IF NOT EXISTS inkspace_comments (
    doc_id TEXT NOT NULL REFERENCES inkspace_documents(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    page_id TEXT,
    shape_id TEXT,
    anchor JSONB NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    messages JSONB NOT NULL DEFAULT '[]',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (doc_id, id)
  );
  `,
]

type Row = Record<string, unknown>
const CHUNK = 500

export class PostgresStorage implements StorageAdapter {
  readonly kind = 'postgres' as const
  readonly sql: SQL

  /** @param url a postgres:// connection string (keep credentials in the environment, not in code). */
  constructor(url: string, options: { max?: number } = {}) {
    this.sql = new SQL({ url, max: options.max ?? 10 })
  }

  async init() {
    const sql = this.sql
    await sql`CREATE TABLE IF NOT EXISTS inkspace_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)`
    // Serialize migrations across server instances.
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(727274)`
      const done = new Set((await tx`SELECT version FROM inkspace_migrations`).map((r: Row) => Number(r.version)))
      for (let i = 0; i < MIGRATIONS.length; i++) {
        if (done.has(i + 1)) continue
        await tx.unsafe(MIGRATIONS[i]!)
        await tx`INSERT INTO inkspace_migrations (version, applied_at) VALUES (${i + 1}, ${Date.now()})`
      }
    })
  }

  async close() {
    await this.sql.close()
  }

  async listDocuments(): Promise<DocumentInfo[]> {
    return (await this.sql`SELECT id, name, created_at, updated_at FROM inkspace_documents ORDER BY updated_at DESC`).map(toDoc)
  }

  async getDocument(id: string) {
    const [row] = await this.sql`SELECT id, name, created_at, updated_at FROM inkspace_documents WHERE id = ${id}`
    return row ? toDoc(row) : null
  }

  async createDocument(id: string, name: string) {
    const now = Date.now()
    await this.sql`INSERT INTO inkspace_documents (id, name, created_at, updated_at) VALUES (${id}, ${name}, ${now}, ${now}) ON CONFLICT (id) DO NOTHING`
    return (await this.getDocument(id))!
  }

  async renameDocument(id: string, name: string) {
    await this.sql`UPDATE inkspace_documents SET name = ${name}, updated_at = ${Date.now()} WHERE id = ${id}`
  }

  async deleteDocument(id: string) {
    await this.sql`DELETE FROM inkspace_documents WHERE id = ${id}`
  }

  async loadState(id: string): Promise<StoredState> {
    const [snap] = await this.sql`SELECT state FROM inkspace_snapshots WHERE doc_id = ${id}`
    const updates = await this.sql`SELECT data FROM inkspace_updates WHERE doc_id = ${id} ORDER BY seq`
    return { snapshot: snap ? toBytes(snap.state) : null, updates: updates.map((r: Row) => toBytes(r.data)) }
  }

  async appendUpdates(id: string, updates: Uint8Array[]) {
    const now = Date.now()
    return this.sql.begin(async (tx) => {
      for (const u of updates) await tx`INSERT INTO inkspace_updates (doc_id, data, created_at) VALUES (${id}, ${u}, ${now})`
      await tx`UPDATE inkspace_documents SET updated_at = ${now} WHERE id = ${id}`
      const [row] = await tx`SELECT COUNT(*)::int AS n FROM inkspace_updates WHERE doc_id = ${id}`
      return Number(row.n)
    })
  }

  async compact(id: string, snapshot: Uint8Array) {
    const now = Date.now()
    await this.sql.begin(async (tx) => {
      await tx`INSERT INTO inkspace_snapshots (doc_id, state, updated_at) VALUES (${id}, ${snapshot}, ${now})
        ON CONFLICT (doc_id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`
      await tx`DELETE FROM inkspace_updates WHERE doc_id = ${id}`
    })
  }

  async writeProjection(id: string, delta: ProjectionDelta) {
    const now = Date.now()
    await this.sql.begin(async (tx) => {
      await upsertShapes(tx, id, delta.upsertShapes, now)
      if (delta.removeShapes.length) await tx`DELETE FROM inkspace_shapes WHERE doc_id = ${id} AND id IN ${tx(delta.removeShapes)}`
      if (delta.pages) await replacePages(tx, id, delta.pages)
      if (delta.comments) await replaceComments(tx, id, delta.comments)
    })
  }

  async replaceProjection(id: string, shapes: ShapeRow[], pages: PageRow[], comments: CommentRow[]) {
    const now = Date.now()
    await this.sql.begin(async (tx) => {
      await tx`DELETE FROM inkspace_shapes WHERE doc_id = ${id}`
      await upsertShapes(tx, id, shapes, now)
      await replacePages(tx, id, pages)
      await replaceComments(tx, id, comments)
    })
  }

  async queryShapes(id: string, q: ShapeQuery): Promise<ShapeRow[]> {
    const sql = this.sql
    const limit = Math.min(Math.max(1, q.limit ?? 500), 5000)
    const rows = await sql`
      SELECT * FROM inkspace_shapes WHERE doc_id = ${id}
      ${q.pageId ? sql`AND page_id = ${q.pageId}` : sql``}
      ${q.type ? sql`AND type = ${q.type}` : sql``}
      ${q.parentId ? sql`AND parent_id = ${q.parentId}` : sql``}
      ${q.text ? sql`AND lower(text) LIKE ${`%${escapeLike(q.text.toLowerCase())}%`} ESCAPE '\\'` : sql``}
      ORDER BY page_id, idx LIMIT ${limit}`
    return rows.map(toShapeRow)
  }

  async listComments(id: string): Promise<CommentRow[]> {
    const rows = await this.sql`SELECT * FROM inkspace_comments WHERE doc_id = ${id} ORDER BY created_at`
    return rows.map((r: Row) => ({
      id: String(r.id),
      pageId: (r.page_id as string | null) ?? null,
      shapeId: (r.shape_id as string | null) ?? null,
      anchor: parseJson(r.anchor),
      resolved: !!r.resolved,
      messages: parseJson(r.messages),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }))
  }
}

async function upsertShapes(tx: SQL, id: string, shapes: ShapeRow[], now: number) {
  for (let i = 0; i < shapes.length; i += CHUNK) {
    const rows = shapes.slice(i, i + CHUNK).map((s) => ({
      doc_id: id, id: s.id, page_id: s.pageId, parent_id: s.parentId, type: s.type, idx: s.index,
      x: s.x, y: s.y, w: s.w, h: s.h, rotation: s.rotation, locked: s.locked, text: s.text,
      props: JSON.stringify(s.props), meta: JSON.stringify(s.meta), updated_at: now,
    }))
    await tx`
      INSERT INTO inkspace_shapes ${tx(rows)}
      ON CONFLICT (doc_id, id) DO UPDATE SET
        page_id = EXCLUDED.page_id, parent_id = EXCLUDED.parent_id, type = EXCLUDED.type, idx = EXCLUDED.idx,
        x = EXCLUDED.x, y = EXCLUDED.y, w = EXCLUDED.w, h = EXCLUDED.h, rotation = EXCLUDED.rotation, locked = EXCLUDED.locked,
        text = EXCLUDED.text, props = EXCLUDED.props, meta = EXCLUDED.meta, updated_at = EXCLUDED.updated_at`
  }
}

async function replacePages(tx: SQL, id: string, pages: PageRow[]) {
  await tx`DELETE FROM inkspace_pages WHERE doc_id = ${id}`
  if (pages.length) await tx`INSERT INTO inkspace_pages ${tx(pages.map((p) => ({ doc_id: id, id: p.id, name: p.name, idx: p.index })))}`
}

async function replaceComments(tx: SQL, id: string, comments: CommentRow[]) {
  await tx`DELETE FROM inkspace_comments WHERE doc_id = ${id}`
  for (let i = 0; i < comments.length; i += CHUNK) {
    const rows = comments.slice(i, i + CHUNK).map((c) => ({
      doc_id: id, id: c.id, page_id: c.pageId, shape_id: c.shapeId, anchor: JSON.stringify(c.anchor), resolved: c.resolved,
      messages: JSON.stringify(c.messages), created_at: c.createdAt, updated_at: c.updatedAt,
    }))
    await tx`INSERT INTO inkspace_comments ${tx(rows)}`
  }
}

function parseJson(v: unknown) {
  return typeof v === 'string' ? JSON.parse(v) : v
}

function toBytes(v: unknown): Uint8Array {
  return v instanceof Uint8Array ? new Uint8Array(v) : new Uint8Array(v as ArrayBuffer)
}

function toDoc(r: Row): DocumentInfo {
  return { id: String(r.id), name: String(r.name), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) }
}

function toShapeRow(r: Row): ShapeRow {
  return {
    id: String(r.id), pageId: String(r.page_id), parentId: (r.parent_id as string | null) ?? null, type: String(r.type), index: String(r.idx),
    x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h), rotation: Number(r.rotation), locked: !!r.locked,
    text: String(r.text ?? ''), props: parseJson(r.props), meta: parseJson(r.meta),
  }
}
