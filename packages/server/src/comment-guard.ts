/**
 * Checks an incoming Yjs update against what the connection may do, before the
 * room applies it:
 *
 * - Everyone who posts a comment posts as themselves: every comment message the
 *   update adds must carry the connection's own user id and name. Editing a
 *   message re-inserts it, so this also stops people editing other people's
 *   messages.
 * - A connection that may only comment (read-only, but allowed to comment) can
 *   change nothing outside the `comments` map, and can delete only its own
 *   messages (so only threads where every message is its own).
 *
 * Editors may still resolve, move or delete anyone's thread or message.
 * Anonymous connections (no signed-in user) have no identity to check, so only
 * the comment-only rule applies to them.
 */
import * as Y from 'yjs'

export interface GuardAccess {
  canWrite: boolean
  canComment: boolean
  user?: { id: string; name: string }
}

const COMMENTS_ROOT = 'comments'
const MAX_DEPTH = 256

interface Place {
  /** Name of the root type (e.g. 'shapes', 'comments'). */
  root: string
  /** Key of the struct's own parent map entry, or null for an array element. */
  sub: string | null
}

/** Why the update is refused, or null when the connection may apply it. */
export function checkUpdate(doc: Y.Doc, update: Uint8Array, access: GuardAccess): string | null {
  const signedIn = !!access.user && access.user.id !== 'anonymous'
  if (access.canWrite && !signedIn) return null
  const { structs, ds } = Y.decodeUpdate(update)
  const incoming = new Map<number, Y.Item[]>()
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue
    let list = incoming.get(s.id.client)
    if (!list) incoming.set(s.id.client, (list = []))
    list.push(s)
  }
  const roots = new Map<unknown, string>()
  for (const [name, type] of doc.share) roots.set(type, name)

  /** The struct holding `id`: from this update, else from the document. 'missing' if neither has it. */
  const find = (id: Y.ID): Y.Item | Y.GC | 'missing' => {
    for (const s of incoming.get(id.client) ?? []) if (id.clock >= s.id.clock && id.clock < s.id.clock + s.length) return s
    if (id.clock >= Y.getState(doc.store, id.client)) return 'missing'
    try {
      return Y.getItem(doc.store, id) as Y.Item | Y.GC
    } catch {
      return 'missing'
    }
  }

  /** Where a struct sits. 'gone' for content inside an already-deleted subtree (invisible, harmless). */
  const place = (item: Y.Item, depth = 0): Place | 'gone' | 'missing' => {
    if (depth > MAX_DEPTH) return 'missing'
    const parent = item.parent as unknown
    if (parent instanceof Y.AbstractType) {
      let top: Y.Item = item
      for (let t = parent as Y.AbstractType<unknown>; t._item; t = t._item.parent as Y.AbstractType<unknown>) {
        top = t._item
        if (!(t._item.parent instanceof Y.AbstractType)) return 'gone'
      }
      const root = roots.get(top.parent)
      return root ? { root, sub: item.parentSub } : 'missing'
    }
    if (typeof parent === 'string') return { root: parent, sub: item.parentSub }
    if (parent instanceof Y.ID) {
      const container = find(parent)
      if (container === 'missing') return 'missing'
      if (!(container instanceof Y.Item)) return 'gone'
      const p = place(container, depth + 1)
      return typeof p === 'string' ? p : { root: p.root, sub: item.parentSub }
    }
    // No parent info: the item sits next to its origin, under the same parent and key.
    const neighbourId = item.origin ?? item.rightOrigin
    if (!neighbourId) return 'missing'
    const neighbour = find(neighbourId)
    if (neighbour === 'missing') return 'missing'
    if (!(neighbour instanceof Y.Item)) return 'gone'
    return place(neighbour, depth + 1)
  }

  const isOwnMessage = (v: unknown) =>
    !!v && typeof v === 'object' && (v as { authorId?: unknown }).authorId === access.user?.id && (v as { authorName?: unknown }).authorName === access.user?.name

  for (const s of incoming.values()) for (const item of s) {
    const at = place(item)
    if (at === 'gone') continue
    // An item whose parent the server doesn't know could later attach anywhere unchecked.
    if (at === 'missing') return 'the update depends on content the server does not have'
    if (at.root !== COMMENTS_ROOT) {
      if (!access.canWrite) return 'read-only connections may only change comments'
      continue
    }
    // The only arrays under `comments` are the threads' message lists.
    if (signedIn && at.sub === null && item.content instanceof Y.ContentAny) {
      for (const v of item.content.arr) if (!isOwnMessage(v)) return 'comments must be posted as the signed-in user'
    }
  }

  if (access.canWrite) return null
  // Comment-only: deletions must stay inside `comments`, and touch only the user's own messages.
  for (const [client, ranges] of ds.clients) {
    for (const { clock, len } of ranges) {
      for (let c = clock; c < clock + len;) {
        const s = find(Y.createID(client, c))
        if (s === 'missing') return 'the update deletes content the server does not have'
        c = s.id.clock + s.length
        if (!(s instanceof Y.Item) || s.deleted) continue
        const at = place(s)
        if (at === 'gone') continue
        if (at === 'missing' || at.root !== COMMENTS_ROOT) return 'read-only connections may only change comments'
        if (at.sub === null && s.content instanceof Y.ContentAny && !(signedIn && s.content.arr.every(isOwnMessage)))
          return 'only editors can delete other people\'s comments'
      }
    }
  }
  return null
}
