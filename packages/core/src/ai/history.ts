/**
 * Saved AI conversations. The default store keeps them in this browser
 * (IndexedDB), per board: conversations can hold uploaded files, so they are
 * private to the person who had them rather than synced to the board.
 * Hosts can pass their own ConversationStore (e.g. backed by their API).
 */
import type { AIMessage } from './adapter'
import type { AttachmentKind } from './attachments'

/** What the panel shows, kept apart from the raw model messages (which carry canvas context). */
export type TranscriptEntry =
  | { role: 'user'; text: string; files?: { name: string; kind: AttachmentKind; thumb?: string }[] }
  | {
      role: 'ai'
      text: string
      /** Thoughts (with their text) and tool calls (with what they did, line by line). */
      steps: { label: string; ok: boolean; lines?: string[]; thought?: string }[]
      error?: string
      changed?: number
      /** Seconds from sending to the finished reply. */
      worked?: number
    }

export interface ConversationSummary {
  id: string
  /** Board the conversation belongs to. */
  docId: string
  title: string
  createdAt: number
  updatedAt: number
}

export interface Conversation extends ConversationSummary {
  messages: AIMessage[]
  transcript: TranscriptEntry[]
}

export interface ConversationStore {
  /** Conversations of a board, most recently updated first. */
  list(docId: string): Promise<ConversationSummary[]>
  get(id: string): Promise<Conversation | null>
  put(conversation: Conversation): Promise<void>
  delete(id: string): Promise<void>
}

const summary = (c: ConversationSummary): ConversationSummary => ({ id: c.id, docId: c.docId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt })
const newest = (a: ConversationSummary, b: ConversationSummary) => b.updatedAt - a.updatedAt

export function memoryConversationStore(): ConversationStore {
  const all = new Map<string, Conversation>()
  return {
    async list(docId) {
      return [...all.values()].filter((c) => c.docId === docId).map(summary).sort(newest)
    },
    async get(id) {
      return structuredClone(all.get(id) ?? null)
    },
    async put(c) {
      all.set(c.id, structuredClone(c))
    },
    async delete(id) {
      all.delete(id)
    },
  }
}

/** Summaries and full conversations live in separate object stores, so listing stays cheap. */
export function indexedDBConversationStore(dbName = 'inkspace-ai'): ConversationStore {
  let dbp: Promise<IDBDatabase> | null = null
  const db = () =>
    (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1)
      req.onupgradeneeded = () => {
        const d = req.result
        d.createObjectStore('summaries', { keyPath: 'id' }).createIndex('docId', 'docId')
        d.createObjectStore('conversations', { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => {
        dbp = null
        reject(req.error)
      }
    }))
  const done = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  const result = <T>(req: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  return {
    async list(docId) {
      const tx = (await db()).transaction('summaries')
      const rows = await result(tx.objectStore('summaries').index('docId').getAll(docId))
      return (rows as ConversationSummary[]).sort(newest)
    },
    async get(id) {
      const tx = (await db()).transaction('conversations')
      return ((await result(tx.objectStore('conversations').get(id))) as Conversation | undefined) ?? null
    },
    async put(c) {
      const tx = (await db()).transaction(['summaries', 'conversations'], 'readwrite')
      tx.objectStore('summaries').put(summary(c))
      tx.objectStore('conversations').put(c)
      await done(tx)
    },
    async delete(id) {
      const tx = (await db()).transaction(['summaries', 'conversations'], 'readwrite')
      tx.objectStore('summaries').delete(id)
      tx.objectStore('conversations').delete(id)
      await done(tx)
    },
  }
}

/** IndexedDB when the browser allows it, otherwise in memory (lost on reload). */
export function defaultConversationStore(): ConversationStore {
  const idb = typeof indexedDB !== 'undefined' ? indexedDBConversationStore() : null
  if (!idb) return memoryConversationStore()
  // Private modes can refuse IndexedDB at open time; fall back then.
  const mem = memoryConversationStore()
  let failed = false
  const guard =
    <A extends unknown[], R>(fn: (s: ConversationStore) => (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      if (!failed) {
        try {
          return await fn(idb)(...a)
        } catch (err) {
          failed = true
          console.warn('[inkspace] AI history: IndexedDB unavailable, keeping conversations in memory', err)
        }
      }
      return fn(mem)(...a)
    }
  return {
    list: guard((s) => s.list),
    get: guard((s) => s.get),
    put: guard((s) => s.put),
    delete: guard((s) => s.delete),
  }
}

/** A short title from the first prompt. */
export function conversationTitle(prompt: string, files: { name: string }[] = []): string {
  const line = prompt
    .replace(/```[^\n]*\n?/g, ' ') // fence markers
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images keep their text
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, '') // block markers
    .replace(/(\*\*|~~|\*|`)(?=\S)([^]*?\S)\1/g, '$2') // emphasis and code
    .replace(/(^|[^\w])(__?)(?=\S)([^]*?\S)\2(?![\w])/g, '$1$3') // _emphasis_, but not snake_case
    .replace(/\s+/g, ' ')
    .trim()
  if (line) return line.length > 64 ? `${line.slice(0, 63).trimEnd()}…` : line
  return files.length ? files.map((f) => f.name).join(', ').slice(0, 64) : 'New conversation'
}
