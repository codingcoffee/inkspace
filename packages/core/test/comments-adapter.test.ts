import { describe, expect, test } from 'bun:test'
import { AdapterComments, applyOps, InkspaceStore, type CommentChange, type CommentsAdapter, type CommentThread } from '../src/model'

const point = { kind: 'point' as const, pageId: 'page:main', x: 1, y: 2 }
const ada = { authorId: 'ada', authorName: 'Ada' }
const tick = () => new Promise((r) => setTimeout(r, 0))

/** An in-memory backend that records every call. */
function backend(initial: CommentThread[] = []) {
  const db = new Map(initial.map((t) => [t.id, t]))
  const calls: string[] = []
  const changes: CommentChange[] = []
  let push: ((threads: CommentThread[]) => void) | null = null
  const adapter: CommentsAdapter = {
    list: async () => [...db.values()],
    create: async (t) => void (calls.push(`create ${t.id}`), db.set(t.id, t)),
    update: async (t, change) => void (calls.push(`update ${change.kind}`), changes.push(change), db.set(t.id, t)),
    delete: async (id) => void (calls.push(`delete ${id}`), db.delete(id)),
    subscribe: (fn) => ((push = fn), () => (push = null)),
  }
  return { db, calls, changes, adapter, push: (threads: CommentThread[]) => push?.(threads) }
}

describe('CommentsAdapter', () => {
  test('loads the list, then writes optimistically through the adapter', async () => {
    const existing: CommentThread = { id: 'thread:old', anchor: point, resolved: false, createdAt: 1, messages: [{ id: 'msg:1', createdAt: 1, editedAt: null, body: 'hi', ...ada }] }
    const b = backend([existing])
    const comments = new AdapterComments(b.adapter)
    await tick()
    expect(comments.getThreads().map((t) => t.id)).toEqual(['thread:old'])

    const changed: string[][] = []
    comments.on('change', (ids) => changed.push([...ids]))
    const t = comments.createThread(point, { ...ada, body: 'new' })
    expect(comments.getThread(t.id)?.messages[0]!.body).toBe('new') // shown before the backend answers
    const reply = comments.addReply(t.id, { authorId: 'bob', authorName: 'Bob', body: 'reply' })!
    comments.editMessage(t.id, reply.id, 'edited')
    comments.setThreadResolved(t.id, true)
    comments.moveThread(t.id, { ...point, x: 9 })
    comments.deleteMessage(t.id, reply.id)
    comments.deleteMessage('thread:old', 'msg:1') // the last message: deletes the thread
    await tick()
    expect(b.calls).toEqual([`create ${t.id}`, 'update reply', 'update edit', 'update resolve', 'update move', 'update delete-message', 'delete thread:old'])
    expect(b.changes[1]).toMatchObject({ kind: 'edit', messageId: reply.id, body: 'edited' })
    expect(b.db.get(t.id)).toMatchObject({ resolved: true, anchor: { x: 9 }, messages: [{ body: 'new' }] })
    expect(comments.getThread('thread:old')).toBeUndefined()
    expect(changed.length).toBeGreaterThanOrEqual(7)
    comments.destroy()
  })

  test('a failed write reports an error and reloads what the backend has', async () => {
    const b = backend()
    b.adapter.create = async () => {
      throw new Error('quota exceeded')
    }
    const comments = new AdapterComments(b.adapter)
    const errors: unknown[] = []
    comments.on('error', (e) => errors.push(e))
    await tick()
    comments.createThread(point, { ...ada, body: 'will fail' })
    expect(comments.getThreads()).toHaveLength(1)
    await tick()
    await tick()
    expect((errors[0] as Error).message).toBe('quota exceeded')
    expect(comments.getThreads()).toHaveLength(0)
    comments.destroy()
  })

  test('the server\'s copy replaces the optimistic one', async () => {
    const b = backend()
    b.adapter.create = async (t) => ({ ...t, id: 'thread:server-id' })
    const comments = new AdapterComments(b.adapter)
    await tick()
    const t = comments.createThread(point, { ...ada, body: 'x' })
    await tick()
    expect(comments.getThread(t.id)).toBeUndefined()
    expect(comments.getThread('thread:server-id')).toBeDefined()
    comments.destroy()
  })

  test('pushed lists replace the local copy', async () => {
    const b = backend()
    const comments = new AdapterComments(b.adapter)
    await tick()
    b.push([{ id: 'thread:pushed', anchor: point, resolved: false, createdAt: 5, messages: [] }])
    expect(comments.getThreads().map((t) => t.id)).toEqual(['thread:pushed'])
    comments.destroy()
  })

  test('deleting a commented shape here turns its threads into point comments', async () => {
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const shape = store.createShape({ type: 'rect', x: 100, y: 50 })
    const b = backend()
    const comments = new AdapterComments(b.adapter, store)
    await tick()
    const t = comments.createThread({ kind: 'shape', shapeId: shape.id, dx: 5, dy: 6 }, { ...ada, body: 'on the shape' })
    store.updateShape(shape.id, { x: 200 })
    store.deleteShapes([shape.id], 'me')
    expect(comments.getThread(t.id)!.anchor).toEqual({ kind: 'point', pageId: 'page:main', x: 205, y: 56 })
    await tick()
    expect(b.changes.at(-1)).toMatchObject({ kind: 'move' })
    comments.destroy()
  })

  test('canDelete narrows which delete buttons show', async () => {
    const t: CommentThread = { id: 'thread:t', anchor: point, resolved: false, createdAt: 1, messages: [
      { id: 'msg:a', createdAt: 1, editedAt: null, body: 'mine', ...ada },
      { id: 'msg:b', createdAt: 2, editedAt: null, body: 'theirs', authorId: 'bob', authorName: 'Bob' },
    ] }
    const b = backend([t])
    const asked: string[] = []
    b.adapter.canDelete = (thread, message) => (asked.push(message?.id ?? thread.id), message?.authorId === 'ada')
    const comments = new AdapterComments(b.adapter)
    expect(comments.canDelete(t, t.messages[0])).toBe(true)
    expect(comments.canDelete(t, t.messages[1])).toBe(false)
    expect(comments.canDelete(t)).toBe(false)
    expect(asked).toEqual(['msg:a', 'msg:b', 'thread:t'])

    // Without the hook everything the editor allows stays allowed; a throwing hook hides the button.
    const plain = new AdapterComments(backend().adapter)
    expect(plain.canDelete(t)).toBe(true)
    const errors: unknown[] = []
    const broken = new AdapterComments({ ...backend().adapter, canDelete: () => { throw new Error('nope') } })
    broken.on('error', (e) => errors.push(e))
    expect(broken.canDelete(t)).toBe(false)
    expect(errors).toHaveLength(1)
    for (const c of [comments, plain, broken]) c.destroy()
  })

  test('agent comment ops can target the adapter', async () => {
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const b = backend()
    const comments = new AdapterComments(b.adapter, store)
    await tick()
    const res = applyOps(store, [{ op: 'comment', anchor: point, body: 'from an agent' }], { comments, author: { id: 'agent:x', name: 'X' } })
    expect(res.ok).toBe(true)
    expect(store.getThreads()).toHaveLength(0) // not in the document
    expect(comments.getThreads()[0]!.messages[0]!.body).toBe('from an agent')
    comments.destroy()
  })
})

describe('pages', () => {
  test('createPage works without crypto.randomUUID (plain-HTTP origins)', () => {
    const original = crypto.randomUUID
    ;(crypto as { randomUUID?: unknown }).randomUUID = undefined
    try {
      const store = new InkspaceStore()
      const page = store.createPage('Second')
      expect(page.id).toMatch(/^page:[0-9a-z]{12}$/)
    } finally {
      ;(crypto as { randomUUID?: unknown }).randomUUID = original
    }
  })
})
