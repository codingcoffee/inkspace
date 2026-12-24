import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { InkspaceStore } from '@inkspace/core/model'
import { InkspaceProvider } from '@inkspace/core/sync'
import { createInkspaceServer, PostgresStorage, SqliteStorage, type InkspaceServer, type InkspaceServerOptions, type StorageAdapter } from '../src'

const dir = mkdtempSync(join(tmpdir(), 'inkspace-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

async function start(opts: Partial<InkspaceServerOptions> & { storage: StorageAdapter }) {
  const inkspace = await createInkspaceServer({ room: { persistDelay: 10, projectionDelay: 10 }, idleTimeout: 50, ...opts })
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: inkspace.fetch, websocket: inkspace.websocket })
  const base = `http://127.0.0.1:${http.port}`
  return {
    inkspace,
    base,
    wsUrl: `ws://127.0.0.1:${http.port}/sync`,
    async stop() {
      await http.stop(true)
      await inkspace.close()
    },
  }
}

function client(wsUrl: string, docId: string, params?: Record<string, string>) {
  const doc = new Y.Doc()
  const provider = new InkspaceProvider({ url: wsUrl, docId, doc, params })
  return { doc, store: new InkspaceStore(doc), provider }
}

async function until(fn: () => boolean | Promise<boolean>, timeout = 3000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return
    await Bun.sleep(10)
  }
  throw new Error('condition not met in time')
}

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

describe('sqlite storage', () => {
  test('documents, updates, compaction and projection', async () => {
    const s = new SqliteStorage(':memory:')
    await s.init()
    await s.init() // idempotent migrations
    await s.createDocument('a', 'Alpha')
    expect((await s.listDocuments()).map((d) => d.name)).toEqual(['Alpha'])
    expect(await s.appendUpdates('a', [new Uint8Array([1, 2]), new Uint8Array([3])])).toBe(2)
    await s.compact('a', new Uint8Array([9]))
    const st = await s.loadState('a')
    expect([...st.snapshot!]).toEqual([9])
    expect(st.updates).toHaveLength(0)
    const row = { id: 's1', pageId: 'p', parentId: null, type: 'rect', index: 'a0', x: 1, y: 2, w: 3, h: 4, rotation: 0, locked: false, text: 'Hello 100%_done', props: { color: 'red' }, meta: {} }
    await s.writeProjection('a', { upsertShapes: [row], removeShapes: [] })
    expect(await s.queryShapes('a', { text: '100%_' })).toHaveLength(1)
    expect(await s.queryShapes('a', { text: '100%x' })).toHaveLength(0) // % and _ are literal
    expect((await s.queryShapes('a', { type: 'rect' }))[0]!.props).toEqual({ color: 'red' })
    await s.writeProjection('a', { upsertShapes: [], removeShapes: ['s1'] })
    expect(await s.queryShapes('a', {})).toHaveLength(0)
    await s.deleteDocument('a')
    expect(await s.getDocument('a')).toBeNull()
    await s.close()
  })
})

describe('sync server', () => {
  let srv: Awaited<ReturnType<typeof start>>
  beforeAll(async () => {
    srv = await start({ storage: new SqliteStorage(join(dir, 'sync.db')) })
  })
  afterAll(() => srv.stop())

  test('two clients converge, including concurrent text edits', async () => {
    const a = client(srv.wsUrl, 'conv')
    const b = client(srv.wsUrl, 'conv')
    await Promise.all([a.provider.whenSynced(), b.provider.whenSynced()])
    const s = a.store.createShape({ type: 'rect', x: 10, y: 20, text: 'hello' })
    await until(() => !!b.store.getShape(s.id))
    // Concurrent edits to different props and to the same text.
    a.store.updateShape(s.id, { x: 100 })
    b.store.updateShape(s.id, { props: { color: 'blue' } })
    a.store.setText(s.id, 'hello world')
    b.store.setText(s.id, 'hey hello')
    await until(() => {
      const sa = a.store.getShape(s.id)!
      const sb = b.store.getShape(s.id)!
      return JSON.stringify(sa) === JSON.stringify(sb) && sa.x === 100 && sa.props.color === 'blue'
    })
    expect(a.store.getShape(s.id)!.text).toBe(b.store.getShape(s.id)!.text)
    expect(a.store.getShape(s.id)!.text).toContain('world')
    a.provider.destroy()
    b.provider.destroy()
  })

  test('awareness propagates and is removed on disconnect', async () => {
    const a = client(srv.wsUrl, 'aw')
    const b = client(srv.wsUrl, 'aw')
    await Promise.all([a.provider.whenSynced(), b.provider.whenSynced()])
    a.provider.awareness.setLocalStateField('user', { name: 'Ada' })
    await until(() => [...b.provider.awareness.getStates().values()].some((s) => (s as { user?: { name: string } }).user?.name === 'Ada'))
    a.provider.destroy()
    await until(() => ![...b.provider.awareness.getStates().values()].some((s) => (s as { user?: { name: string } }).user?.name === 'Ada'))
    b.provider.destroy()
  })

  test('REST ops reach live clients and the projection', async () => {
    const a = client(srv.wsUrl, 'rest')
    await a.provider.whenSynced()
    const res = await post(srv.base, '/api/docs/rest/ops', {
      agent: 'tester',
      ops: [
        { op: 'create', shape: { id: '$api', type: 'rect', text: 'API' } },
        { op: 'create', shape: { id: '$db', type: 'cylinder', text: 'Database' } },
        { op: 'connect', from: '$api', to: '$db', label: 'SQL' },
        { op: 'layout', algorithm: 'layered' },
      ],
    })
    expect(res.status).toBe(200)
    const result = (await res.json()) as { ok: boolean; ids: Record<string, string> }
    expect(result.ok).toBe(true)
    await until(() => !!a.store.getShape(result.ids.$db!))
    expect(a.store.getShape(result.ids.$db!)!.meta).toMatchObject({ source: { agent: 'tester' } })
    // Agent presence shows up as a labelled peer.
    await until(() => [...a.provider.awareness.getStates().values()].some((s) => (s as { user?: { isAgent?: boolean } }).user?.isAgent))
    const shapes = (await (await fetch(`${srv.base}/api/docs/rest/shapes?type=cylinder`)).json()) as { shapes: { text: string }[] }
    expect(shapes.shapes.map((s) => s.text)).toEqual(['Database'])
    const ctx = await (await fetch(`${srv.base}/api/docs/rest/context`)).text()
    expect(ctx).toContain('Database')
    const mermaid = await (await fetch(`${srv.base}/api/docs/rest/context?format=mermaid`)).text()
    expect(mermaid).toContain('-->|"SQL"|')
    a.provider.destroy()
  })

  test('invalid ops are rejected atomically with useful errors', async () => {
    const res = await post(srv.base, '/api/docs/rest2/ops', { ops: [{ op: 'create', shape: { type: 'rect' } }, { op: 'update', id: 'shape:nope', props: {} }] })
    expect(res.status).toBe(422)
    const body = (await res.json()) as { errors: { op: number }[] }
    expect(body.errors[0]!.op).toBe(1)
    const ctx = (await (await fetch(`${srv.base}/api/docs/rest2`)).json()) as { shapeCount: number }
    expect(ctx.shapeCount).toBe(0)
  })

  test('comments over REST', async () => {
    const r = await post(srv.base, '/api/docs/cm/comments', { anchor: { kind: 'point', pageId: 'page:main', x: 1, y: 2 }, body: 'Looks good' })
    expect(r.status).toBe(201)
    const t = (await r.json()) as { id: string }
    expect((await post(srv.base, `/api/docs/cm/comments/${t.id}`, { body: 'Thanks!' })).status).toBe(201)
    const list = (await (await fetch(`${srv.base}/api/docs/cm/comments`)).json()) as { threads: { messages: unknown[] }[] }
    expect(list.threads[0]!.messages).toHaveLength(2)
    expect((await post(srv.base, '/api/docs/cm/comments', { anchor: { kind: 'nope' }, body: 'x' })).status).toBe(400)
  })

  test('rejects bad ids, foreign origins and oversized bodies', async () => {
    expect((await fetch(`${srv.base}/api/docs/..%2Fetc`)).status).toBe(400)
    expect((await fetch(`${srv.base}/sync/conv`, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    const big = await post(srv.base, '/api/docs/big/ops', { ops: [], pad: 'x'.repeat(5 * 1024 * 1024) })
    expect(big.status).toBe(413)
    expect((await fetch(`${srv.base}/api/docs`, { method: 'PUT' })).status).toBe(405)
  })
})

describe('persistence', () => {
  test('state survives a restart and the log compacts', async () => {
    const file = join(dir, 'persist.db')
    let srv = await start({ storage: new SqliteStorage(file), room: { persistDelay: 5, projectionDelay: 5, compactEvery: 5 } })
    const a = client(srv.wsUrl, 'p1')
    await a.provider.whenSynced()
    const ids: string[] = []
    for (let i = 0; i < 12; i++) {
      ids.push(a.store.createShape({ type: 'rect', x: i * 10, y: 0, text: `n${i}` }).id)
      await Bun.sleep(15)
    }
    a.provider.destroy()
    await srv.stop()
    const raw = new SqliteStorage(file)
    const state = await raw.loadState('p1')
    expect(state.snapshot).not.toBeNull()
    expect(state.updates.length).toBeLessThan(5)
    await raw.close()
    srv = await start({ storage: new SqliteStorage(file) })
    const b = client(srv.wsUrl, 'p1')
    await b.provider.whenSynced()
    expect(ids.every((id) => !!b.store.getShape(id))).toBe(true)
    b.provider.destroy()
    await srv.stop()
  })
})

describe('authorization', () => {
  test('read-only connections cannot change the document', async () => {
    const srv = await start({
      storage: new SqliteStorage(':memory:'),
      authorize: (req) => {
        const token = new URL(req.url).searchParams.get('token') ?? req.headers.get('authorization')
        if (token === 'writer' || token === 'Bearer writer') return { user: { id: 'w', name: 'Writer' }, canRead: true, canWrite: true }
        if (token === 'reader' || token === 'Bearer reader') return { user: { id: 'r', name: 'Reader' }, canRead: true, canWrite: false }
        return null
      },
    })
    const w = client(srv.wsUrl, 'ro', { token: 'writer' })
    const r = client(srv.wsUrl, 'ro', { token: 'reader' })
    await Promise.all([w.provider.whenSynced(), r.provider.whenSynced()])
    expect(r.provider.session.peek()?.readOnly).toBe(true)
    const s = w.store.createShape({ type: 'rect', x: 0, y: 0 })
    await until(() => !!r.store.getShape(s.id))
    r.store.createShape({ type: 'ellipse', x: 0, y: 0 })
    await Bun.sleep(100)
    expect(w.store.allShapes().map((x) => x.type)).toEqual(['rect'])
    expect((await fetch(`${srv.base}/api/docs`)).status).toBe(401)
    expect((await post(srv.base, '/api/docs/ro/ops', { ops: [] }, { authorization: 'Bearer reader' })).status).toBe(403)
    w.provider.destroy()
    r.provider.destroy()
    await srv.stop()
  })
})

describe('refused and deleted documents', () => {
  test('a client without access is told why and stops reconnecting', async () => {
    const srv = await start({ storage: new SqliteStorage(':memory:'), authorize: () => null })
    const c = client(srv.wsUrl, 'secret')
    const reasons: string[] = []
    c.provider.on('auth-denied', (r) => reasons.push(r))
    await until(() => reasons.length > 0)
    expect(reasons[0]).toBe('unauthorized')
    await Bun.sleep(700)
    expect(reasons.length).toBe(1)
    expect(c.provider.status.peek()).not.toBe('connected')
    c.provider.destroy()
    await srv.stop()
  })

  test('deleting a document disconnects editors without resurrecting it', async () => {
    const srv = await start({ storage: new SqliteStorage(':memory:') })
    const c = client(srv.wsUrl, 'doomed')
    await c.provider.whenSynced()
    c.store.createShape({ type: 'rect', x: 0, y: 0 })
    await Bun.sleep(50)
    const reasons: string[] = []
    c.provider.on('auth-denied', (r) => reasons.push(r))
    expect((await fetch(`${srv.base}/api/docs/doomed`, { method: 'DELETE' })).status).toBe(204)
    await until(() => reasons.length > 0)
    expect(reasons[0]).toBe('document deleted')
    await Bun.sleep(700)
    expect((await fetch(`${srv.base}/api/docs/doomed`)).status).toBe(404)
    c.provider.destroy()
    await srv.stop()
  })

  test('a failed write is retried instead of lost', async () => {
    const storage = new SqliteStorage(':memory:')
    const append = storage.appendUpdates.bind(storage)
    let failures = 1
    storage.appendUpdates = async (...args) => {
      if (failures-- > 0) throw new Error('database unavailable')
      return append(...args)
    }
    const srv = await start({ storage, room: { persistDelay: 10, projectionDelay: 10, onError: () => {} } })
    const c = client(srv.wsUrl, 'flaky')
    await c.provider.whenSynced()
    const shape = c.store.createShape({ type: 'rect', x: 0, y: 0 })
    await Bun.sleep(300)
    c.provider.destroy()
    await srv.inkspace.unloadRoom('flaky')
    const state = await storage.loadState('flaky')
    const doc = new Y.Doc()
    for (const u of [state.snapshot, ...state.updates].filter(Boolean)) Y.applyUpdate(doc, u!)
    expect(new InkspaceStore(doc).getShape(shape.id)).toBeTruthy()
    await srv.stop()
  })
})

describe('presence integrity', () => {
  test('a connection cannot remove or rename someone else\'s presence', async () => {
    const srv = await start({
      storage: new SqliteStorage(':memory:'),
      authorize: (req) => {
        const who = new URL(req.url).searchParams.get('who')
        return who ? { user: { id: who, name: who.toUpperCase() }, canRead: true, canWrite: who === 'ada' } : null
      },
    })
    const ada = client(srv.wsUrl, 'p', { who: 'ada' })
    const eve = client(srv.wsUrl, 'p', { who: 'eve' })
    const { Awareness, encodeAwarenessUpdate } = await import('y-protocols/awareness')
    await Promise.all([ada.provider.whenSynced(), eve.provider.whenSynced()])
    ada.provider.awareness.setLocalState({ user: { name: 'claims to be someone else' } })
    const adaId = ada.doc.clientID
    await until(() => !!eve.provider.awareness.getStates().get(adaId))
    // The server pins the signed-in name.
    expect((eve.provider.awareness.getStates().get(adaId) as any).user.name).toBe('ADA')
    // Eve forges an update that clears Ada's presence.
    const forged = new Awareness(new Y.Doc())
    forged.clientID = adaId
    ;(forged as any).meta.set(adaId, { clock: 999, lastUpdated: Date.now() })
    ;(forged as any).states.delete(adaId)
    const update = encodeAwarenessUpdate(forged, [adaId])
    ;(eve.provider as any).send(rawAwareness(update))
    await Bun.sleep(150)
    expect(eve.provider.awareness.getStates().has(adaId)).toBe(true)
    ada.provider.destroy()
    eve.provider.destroy()
    await srv.stop()
  })
})

function rawAwareness(update: Uint8Array) {
  // MSG_AWARENESS (1) followed by the update as a var-length byte array.
  const out = [1]
  let n = update.length
  while (n > 127) {
    out.push((n & 127) | 128)
    n >>>= 7
  }
  out.push(n)
  return new Uint8Array([...out, ...update])
}

const pgUrl = process.env.INKSPACE_TEST_PG_URL
describe.skipIf(!pgUrl)('postgres storage', () => {
  test('round trip', async () => {
    const s = new PostgresStorage(pgUrl!)
    await s.init()
    await s.init()
    const id = `t${Date.now()}`
    await s.createDocument(id, 'PG')
    expect(await s.appendUpdates(id, [new Uint8Array([1, 2, 3])])).toBe(1)
    const st = await s.loadState(id)
    expect([...st.updates[0]!]).toEqual([1, 2, 3])
    await s.compact(id, new Uint8Array([7]))
    expect([...(await s.loadState(id)).snapshot!]).toEqual([7])
    const row = { id: 's1', pageId: 'p', parentId: null, type: 'rect', index: 'a0', x: 1, y: 2, w: 3, h: 4, rotation: 0, locked: false, text: 'Hello', props: { color: 'red' }, meta: { a: 1 } }
    await s.replaceProjection(id, [row], [{ id: 'p', name: 'Page', index: 'a0' }], [])
    await s.writeProjection(id, { upsertShapes: [{ ...row, x: 50 }], removeShapes: [] })
    const shapes = await s.queryShapes(id, { text: 'hell' })
    expect(shapes[0]).toMatchObject({ x: 50, props: { color: 'red' }, meta: { a: 1 } })
    await s.writeProjection(id, { upsertShapes: [], removeShapes: ['s1'], comments: [{ id: 'c', pageId: 'p', shapeId: null, anchor: { kind: 'point' }, resolved: false, messages: [{ body: 'hi' }], createdAt: 1, updatedAt: 2 }] })
    expect(await s.queryShapes(id, {})).toHaveLength(0)
    expect((await s.listComments(id))[0]!.messages).toEqual([{ body: 'hi' }])
    await s.deleteDocument(id)
    await s.close()
  })
  test('server on postgres', async () => {
    const srv = await start({ storage: new PostgresStorage(pgUrl!) })
    const a = client(srv.wsUrl, `pg${Date.now()}`)
    await a.provider.whenSynced()
    const s = a.store.createShape({ type: 'rect', x: 0, y: 0, text: 'pg' })
    await Bun.sleep(100)
    const shapes = (await (await fetch(`${srv.base}/api/docs/${a.provider.docId}/shapes`)).json()) as { shapes: { id: string }[] }
    expect(shapes.shapes.map((x) => x.id)).toContain(s.id)
    a.provider.destroy()
    await srv.stop()
  })
})
