import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { getDefaultPageUpdate, InkspaceStore } from '@inkspace/core/model'
import { InkspaceProvider } from '@inkspace/core/sync'
import { createInkspaceServer, SqliteStorage, type AuthResult } from '../src'

/** ?who=<id>: ada and bob write, cleo may view and comment, dan may only view. */
const PEOPLE: Record<string, AuthResult> = {
  ada: { user: { id: 'ada', name: 'Ada' }, canRead: true, canWrite: true },
  bob: { user: { id: 'bob', name: 'Bob' }, canRead: true, canWrite: true },
  cleo: { user: { id: 'cleo', name: 'Cleo' }, canRead: true, canWrite: false, canComment: true },
  dan: { user: { id: 'dan', name: 'Dan' }, canRead: true, canWrite: false },
}

async function start() {
  const rejected: string[] = []
  const inkspace = await createInkspaceServer({
    storage: new SqliteStorage(':memory:'),
    room: { persistDelay: 10, projectionDelay: 10, onReject: ({ reason }) => rejected.push(reason) },
    idleTimeout: 50,
    authorize: (req) => {
      const u = new URL(req.url)
      const who = u.searchParams.get('who') ?? req.headers.get('x-who')
      return (who && PEOPLE[who]) || null
    },
  })
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: inkspace.fetch, websocket: inkspace.websocket })
  const providers: InkspaceProvider[] = []
  return {
    rejected,
    base: `http://127.0.0.1:${http.port}`,
    async join(docId: string, who: string) {
      const doc = new Y.Doc()
      const provider = new InkspaceProvider({ url: `ws://127.0.0.1:${http.port}/sync`, docId, doc, params: { who } })
      providers.push(provider)
      const store = new InkspaceStore(doc)
      await provider.whenSynced()
      const me = PEOPLE[who]!.user
      return { doc, store, provider, me: { authorId: me.id, authorName: me.name } }
    },
    async stop() {
      for (const p of providers) p.destroy()
      await http.stop(true)
      await inkspace.close()
    },
  }
}

async function until(fn: () => boolean, timeout = 3000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (fn()) return
    await Bun.sleep(10)
  }
  throw new Error('condition not met in time')
}

const point = { kind: 'point' as const, pageId: 'page:main', x: 0, y: 0 }

describe('comment authors', () => {
  test('a writer cannot post or edit as someone else', async () => {
    const srv = await start()
    const ada = await srv.join('authors', 'ada')
    const bob = await srv.join('authors', 'bob')
    const own = ada.store.createThread(point, { ...ada.me, body: 'mine' })
    await until(() => !!bob.store.getThread(own.id))

    // Ada claims to be Bob: refused, so Bob never sees it.
    const forged = await srv.join('authors', 'ada')
    const fake = forged.store.createThread(point, { authorId: 'bob', authorName: 'Bob', body: 'not really bob' })
    await until(() => srv.rejected.length === 1)
    await Bun.sleep(100)
    expect(bob.store.getThread(fake.id)).toBeUndefined()
    expect(srv.rejected[0]).toContain('signed-in user')

    // A real id with someone else's name is refused too.
    const renamed = await srv.join('authors', 'ada')
    renamed.store.createThread(point, { authorId: 'ada', authorName: 'Bob', body: 'name forged' })
    await until(() => srv.rejected.length === 2)

    // Bob replies; Ada can't edit Bob's message (an edit re-inserts it under Bob's name)…
    const reply = bob.store.addReply(own.id, { ...bob.me, body: 'from bob' })!
    await until(() => ada.store.getThread(own.id)?.messages.length === 2)
    const editor = await srv.join('authors', 'ada')
    editor.store.editMessage(own.id, reply.id, 'edited by ada')
    await until(() => srv.rejected.length === 3)
    await Bun.sleep(100)
    expect(bob.store.getThread(own.id)!.messages[1]!.body).toBe('from bob')

    // …but as an editor she may resolve it, and delete the whole thread (moderation).
    ada.store.setThreadResolved(own.id, true)
    await until(() => bob.store.getThread(own.id)?.resolved === true)
    ada.store.deleteThread(own.id)
    await until(() => !bob.store.getThread(own.id))
    expect(srv.rejected).toHaveLength(3)
    await srv.stop()
  })
})

describe('view and comment', () => {
  test('the session says so', async () => {
    const srv = await start()
    const ada = await srv.join('roles', 'ada') // only writers create boards
    const cleo = await srv.join('roles', 'cleo')
    const dan = await srv.join('roles', 'dan')
    expect(cleo.provider.session.peek()).toMatchObject({ readOnly: true, canComment: true })
    expect(dan.provider.session.peek()).toMatchObject({ readOnly: true, canComment: false })
    expect(ada.provider.session.peek()).toMatchObject({ readOnly: false, canComment: true })
    await srv.stop()
  })

  test('commenters can comment and resolve, but not edit the board', async () => {
    const srv = await start()
    const ada = await srv.join('vc', 'ada')
    const cleo = await srv.join('vc', 'cleo')
    const shape = ada.store.createShape({ type: 'rect', pageId: 'page:main' })
    const adas = ada.store.createThread({ kind: 'shape', shapeId: shape.id, dx: 0, dy: 0 }, { ...ada.me, body: 'review this' })
    await until(() => !!cleo.store.getThread(adas.id))

    const mine = cleo.store.createThread(point, { ...cleo.me, body: 'looks good' })
    await until(() => !!ada.store.getThread(mine.id))
    cleo.store.addReply(adas.id, { ...cleo.me, body: 'done' })
    await until(() => ada.store.getThread(adas.id)?.messages.length === 2)
    cleo.store.setThreadResolved(adas.id, true)
    await until(() => ada.store.getThread(adas.id)?.resolved === true)
    cleo.store.moveThread(mine.id, { ...point, x: 50 })
    await until(() => (ada.store.getThread(mine.id)?.anchor as { x: number }).x === 50)
    cleo.store.deleteThread(mine.id) // every message in it is hers
    await until(() => !ada.store.getThread(mine.id))
    expect(srv.rejected).toHaveLength(0)

    // Changing the board is refused.
    const drawer = await srv.join('vc', 'cleo')
    const sneaky = drawer.store.createShape({ type: 'ellipse', pageId: 'page:main' })
    await until(() => srv.rejected.length === 1)
    expect(srv.rejected[0]).toContain('only change comments')
    await Bun.sleep(100)
    expect(ada.store.getShape(sneaky.id)).toBeUndefined()

    // Deleting a thread that holds someone else's message is refused (editors only).
    const deleter = await srv.join('vc', 'cleo')
    deleter.store.deleteThread(adas.id)
    await until(() => srv.rejected.length === 2)
    await Bun.sleep(100)
    expect(ada.store.getThread(adas.id)).toBeDefined()

    // So is deleting Ada's message on its own.
    const deleter2 = await srv.join('vc', 'cleo')
    deleter2.store.deleteMessage(adas.id, adas.messages[0]!.id)
    await until(() => srv.rejected.length === 3)
    expect(ada.store.getThread(adas.id)!.messages).toHaveLength(2)
    await srv.stop()
  })

  test('viewers who may not comment change nothing', async () => {
    const srv = await start()
    const ada = await srv.join('v', 'ada')
    const dan = await srv.join('v', 'dan')
    const t = dan.store.createThread(point, { ...dan.me, body: 'hi' })
    await until(() => dan.provider.saved.peek())
    await Bun.sleep(100)
    expect(ada.store.getThread(t.id)).toBeUndefined()
    await srv.stop()
  })

  test('REST comments follow the same permission', async () => {
    const srv = await start()
    await srv.join('rest', 'ada') // creates the document
    const body = JSON.stringify({ anchor: point, body: 'via REST' })
    const as = (who: string) => fetch(`${srv.base}/api/docs/rest/comments`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-who': who }, body })
    expect((await as('cleo')).status).toBe(201)
    expect((await as('dan')).status).toBe(403)
    const ops = await fetch(`${srv.base}/api/docs/rest/ops`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-who': 'cleo' }, body: JSON.stringify({ ops: [] }) })
    expect(ops.status).toBe(403)
    await srv.stop()
  })
})

describe('saved', () => {
  test('the server acknowledges stored edits', async () => {
    const srv = await start()
    const ada = await srv.join('saved', 'ada')
    expect(ada.provider.saved.peek()).toBe(true)
    const events: boolean[] = []
    ada.provider.on('saved', (v) => events.push(v))
    ada.store.createShape({ type: 'rect', pageId: 'page:main' })
    expect(ada.provider.saved.peek()).toBe(false)
    await ada.provider.whenSaved()
    expect(events).toEqual([false, true])
    // Edits made offline are unsaved until they reach the server.
    ada.provider.disconnect()
    ada.store.createShape({ type: 'ellipse', pageId: 'page:main' })
    expect(ada.provider.saved.peek()).toBe(false)
    ada.provider.connect()
    await ada.provider.whenSaved()
    const late = await srv.join('saved', 'bob')
    expect(late.store.allShapes()).toHaveLength(2)
    await srv.stop()
  })
})

describe('presence after a dropped connection', () => {
  test('cursors come back without anyone moving', async () => {
    const srv = await start()
    const ada = await srv.join('cursor', 'ada')
    const bob = await srv.join('cursor', 'bob')
    ada.provider.awareness.setLocalState({ user: { id: 'ada', name: 'Ada' }, cursor: { x: 1, y: 1 } })
    const adaId = ada.doc.clientID
    await until(() => bob.provider.awareness.getStates().has(adaId))

    // Bob's connection drops (not a clean disconnect): he forgets Ada, then must see her again.
    ;(bob.provider as unknown as { ws: WebSocket }).ws.close()
    await until(() => !bob.provider.awareness.getStates().has(adaId))
    await until(() => bob.provider.awareness.getStates().has(adaId))

    // Ada's connection drops: the server removes her, and must accept her unchanged state again.
    ;(ada.provider as unknown as { ws: WebSocket }).ws.close()
    await until(() => !bob.provider.awareness.getStates().has(adaId))
    await until(() => bob.provider.awareness.getStates().has(adaId))
    await srv.stop()
  })
})

describe('the default page', () => {
  test('every peer creates the same page, as one edit', () => {
    const a = new InkspaceStore()
    const b = new InkspaceStore()
    a.ensureDefaultPage()
    b.ensureDefaultPage()
    const fromA = Y.encodeStateAsUpdate(a.ydoc)
    expect([...fromA]).toEqual([...getDefaultPageUpdate()])
    Y.applyUpdate(b.ydoc, fromA)
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc))
    expect(a.getPages()).toHaveLength(1)
    expect(b.getPages()).toHaveLength(1)
    expect(Y.encodeStateVector(a.ydoc)).toEqual(Y.encodeStateVector(b.ydoc))
  })

  test('a server that never stored it still merges later edits', () => {
    // Browser 1 makes the page and a shape on it; the server keeps only the shape.
    const one = new InkspaceStore()
    one.ensureDefaultPage()
    const before = Y.encodeStateVector(one.ydoc)
    const shape = one.createShape({ type: 'rect', pageId: 'page:main' })
    const shapeOnly = Y.encodeStateAsUpdate(one.ydoc, before)
    // Browser 2 makes its own default page, then loads what the server kept.
    const two = new InkspaceStore()
    two.ensureDefaultPage()
    Y.applyUpdate(two.ydoc, shapeOnly)
    expect(two.getShape(shape.id)).toBeDefined()
    expect(two.ydoc.store.pendingStructs).toBeNull()
  })

  test('a deleted default page is replaced by a fresh one', () => {
    const s = new InkspaceStore()
    s.ensureDefaultPage()
    s.deletePage('page:main')
    const id = s.ensureDefaultPage()
    expect(id).not.toBe('page:main')
    expect(s.getPages().map((p) => p.id)).toEqual([id])
  })
})
