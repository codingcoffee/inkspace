/**
 * REST API. Every write goes through the live Room (and so the CRDT): connected
 * editors see agent changes instantly, and storage stays authoritative.
 *
 *   GET    /docs                         list documents
 *   POST   /docs                         create { id?, name? }
 *   GET    /docs/:id                     document info, pages and (with ?snapshot=1) full JSON
 *   PATCH  /docs/:id                     rename { name }
 *   DELETE /docs/:id                     delete
 *   GET    /docs/:id/context             agent context (?format=text|json|markdown|mermaid&page=&ids=a,b)
 *   GET    /docs/:id/shapes              query projection (?type=&page=&text=&parent=&limit=)
 *   POST   /docs/:id/ops                 apply ops { ops, page?, agent? }
 *   POST   /docs/:id/mermaid             import { source, page?, x?, y? }
 *   POST   /docs/:id/layout              auto-layout { ids?, page?, algorithm?, direction? }
 *   GET    /docs/:id/comments            list threads (?status=open|resolved)
 *   POST   /docs/:id/comments            new thread { anchor, body }
 *   POST   /docs/:id/comments/:tid       reply { body }
 *   PATCH  /docs/:id/comments/:tid       { resolved }
 *   GET    /schema                       JSON Schemas for ops and shapes
 *   GET    /health
 */
import {
  agentOpsSchema, applyOps, exportMarkdown, exportMermaid, importMermaid, layoutShapes, opsGuide, shapeSchema, toAgentContext, toAgentJSON,
  SHAPE_TYPE_DESCRIPTIONS, validate, anchorSchema, uid, type BuiltinShapeType, type CommentAnchor, type ContextOptions, type Op,
} from '@inkspace/core/model'
import type { AuthUser, RouteContext } from './index'
import { HttpError, json, readJson, text } from './http'
import { DOC_ID_RE } from './storage/types'

type Params = Record<string, string>

interface Route {
  method: string
  pattern: RegExp
  keys: string[]
  handler: (req: Request, params: Params, ctx: RouteContext, url: URL) => Promise<Response>
}

const routes: Route[] = []
function route(method: string, path: string, handler: Route['handler']) {
  const keys: string[] = []
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_m, k: string) => (keys.push(k), '([^/]+)'))}/?$`)
  routes.push({ method, pattern, keys, handler })
}

export async function handleRest(req: Request, path: string, ctx: RouteContext): Promise<Response> {
  const url = new URL(req.url)
  let allowed: string[] = []
  for (const r of routes) {
    const m = r.pattern.exec(path)
    if (!m) continue
    if (r.method !== req.method) {
      allowed.push(r.method)
      continue
    }
    const params: Params = {}
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)))
    if (params.id !== undefined && !DOC_ID_RE.test(params.id)) throw new HttpError(400, 'invalid document id')
    return r.handler(req, params, ctx, url)
  }
  if (allowed.length) return json({ error: 'method not allowed' }, 405, { allow: allowed.join(', ') })
  throw new HttpError(404, 'not found')
}

const maxBody = (ctx: RouteContext) => ctx.server.options.maxBodyBytes ?? 4 * 1024 * 1024

async function existingDoc(ctx: RouteContext, id: string) {
  const doc = await ctx.server.storage.getDocument(id)
  if (!doc) throw new HttpError(404, 'document not found')
  return doc
}

/** Writes may create the document (autoCreate), reads require it to exist. */
async function writableRoom(ctx: RouteContext, id: string) {
  if (ctx.server.options.autoCreate !== false) await ctx.server.ensureDocument(id)
  else await existingDoc(ctx, id)
  return ctx.server.getRoom(id)
}

/** Commenters reach existing boards only; creating one takes write access. */
async function commentRoom(ctx: RouteContext, id: string, auth: { canWrite: boolean }) {
  if (auth.canWrite) return writableRoom(ctx, id)
  await existingDoc(ctx, id)
  return ctx.server.getRoom(id)
}

function pageFor(room: Awaited<ReturnType<RouteContext['server']['getRoom']>>, page: unknown): string {
  const pages = room.store.getPages()
  if (page === undefined || page === null || page === '') return pages[0]!.id
  if (typeof page !== 'string') throw new HttpError(400, 'page must be a string')
  const match = pages.find((p) => p.id === page || p.name === page)
  if (!match) throw new HttpError(404, `page not found: ${page}`)
  return match.id
}

function agentName(req: Request, body: { agent?: unknown }, fallback: string) {
  const raw = typeof body.agent === 'string' ? body.agent : req.headers.get('x-inkspace-agent') ?? fallback
  return raw.slice(0, 64)
}

/**
 * The name shown as a comment's author. An agent label is the caller's own claim, so it
 * never replaces the signed-in user's name: "Claude (via Ada)". Anonymous dev setups
 * have no identity to protect and show the label alone.
 */
function authorName(agent: string, user: AuthUser) {
  if (agent === user.name || user.id === 'anonymous') return agent
  return `${agent} (via ${user.name})`.slice(0, 120)
}

route('GET', '/health', async (_req, _p, ctx) => json({ ok: true, storage: ctx.server.storage.kind, rooms: ctx.server.loadedRooms.length }))

route('GET', '/schema', async (_req, _p, ctx) => {
  await ctx.auth(null, 'read')
  const types = Object.keys(SHAPE_TYPE_DESCRIPTIONS) as BuiltinShapeType[]
  return json({
    // The server has no live editor, so mark can't target quoted words here.
    ops: agentOpsSchema(),
    guide: opsGuide(),
    shapes: Object.fromEntries(types.map((t) => [t, { description: SHAPE_TYPE_DESCRIPTIONS[t], schema: shapeSchema(t) }])),
    commentAnchor: anchorSchema,
  })
})

route('GET', '/docs', async (_req, _p, ctx) => {
  await ctx.auth(null, 'read')
  return json({ documents: await ctx.server.storage.listDocuments() })
})

route('POST', '/docs', async (req, _p, ctx) => {
  await ctx.auth(null, 'write')
  const body = await readJson<{ id?: unknown; name?: unknown }>(req, maxBody(ctx))
  const id = typeof body.id === 'string' ? body.id : uid()
  if (!DOC_ID_RE.test(id)) throw new HttpError(400, 'invalid document id (letters, digits, - and _; max 64)')
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 200) : 'Untitled'
  if (await ctx.server.storage.getDocument(id)) throw new HttpError(409, 'document already exists')
  return json(await ctx.server.storage.createDocument(id, name), 201)
})

route('GET', '/docs/:id', async (_req, { id }, ctx, url) => {
  await ctx.auth(id!, 'read')
  const doc = await existingDoc(ctx, id!)
  const room = await ctx.server.getRoom(id!)
  const out: Record<string, unknown> = { ...doc, pages: room.store.getPages(), shapeCount: room.store.allShapes().length, connections: room.connectionCount }
  if (url.searchParams.get('snapshot') === '1') out.snapshot = room.store.toJSON()
  return json(out)
})

route('PATCH', '/docs/:id', async (req, { id }, ctx) => {
  await ctx.auth(id!, 'write')
  await existingDoc(ctx, id!)
  const body = await readJson<{ name?: unknown }>(req, maxBody(ctx))
  if (typeof body.name !== 'string' || !body.name.trim()) throw new HttpError(400, 'name is required')
  await ctx.server.storage.renameDocument(id!, body.name.trim().slice(0, 200))
  return json(await ctx.server.storage.getDocument(id!))
})

route('DELETE', '/docs/:id', async (_req, { id }, ctx) => {
  await ctx.auth(id!, 'write')
  await existingDoc(ctx, id!)
  await ctx.server.unloadRoom(id!, { persist: false })
  await ctx.server.storage.deleteDocument(id!)
  return new Response(null, { status: 204 })
})

route('GET', '/docs/:id/context', async (_req, { id }, ctx, url) => {
  await ctx.auth(id!, 'read')
  await existingDoc(ctx, id!)
  const room = await ctx.server.getRoom(id!)
  const pageId = pageFor(room, url.searchParams.get('page'))
  const ids = url.searchParams.get('ids')?.split(',').filter(Boolean)
  // Shapes asked for by id come back with their full text.
  const opts: ContextOptions = { pageId, ids, ...(ids?.length ? { maxText: 200_000 } : {}) }
  switch (url.searchParams.get('format') ?? 'text') {
    case 'json':
      return json(toAgentJSON(room.store, opts))
    case 'markdown':
      return text(exportMarkdown(room.store, pageId), 'text/markdown; charset=utf-8')
    case 'mermaid':
      return text(exportMermaid(room.store, pageId))
    case 'text':
      return text(toAgentContext(room.store, opts))
    default:
      throw new HttpError(400, 'format must be text, json, markdown or mermaid')
  }
})

route('GET', '/docs/:id/shapes', async (_req, { id }, ctx, url) => {
  await ctx.auth(id!, 'read')
  await existingDoc(ctx, id!)
  // Make sure recent edits are visible in the projection.
  const room = await ctx.server.getRoom(id!)
  await room.flushProjection()
  const q = url.searchParams
  const shapes = await ctx.server.storage.queryShapes(id!, {
    pageId: q.get('page') ? pageFor(room, q.get('page')) : undefined,
    type: q.get('type') ?? undefined,
    text: q.get('text') ?? undefined,
    parentId: q.get('parent') ?? undefined,
    limit: q.get('limit') ? Number(q.get('limit')) : undefined,
  })
  return json({ shapes })
})

route('POST', '/docs/:id/ops', async (req, { id }, ctx) => {
  const auth = await ctx.auth(id!, 'write')
  const body = await readJson<{ ops?: unknown; page?: unknown; agent?: unknown }>(req, maxBody(ctx))
  if (!Array.isArray(body.ops)) throw new HttpError(400, 'ops must be an array')
  if (body.ops.length > 2000) throw new HttpError(413, 'too many ops in one batch (max 2000)')
  const room = await writableRoom(ctx, id!)
  const agent = agentName(req, body, auth.user.name)
  const result = applyOps(room.store, body.ops as Op[], {
    origin: `agent:${agent}`,
    pageId: pageFor(room, body.page),
    author: { id: auth.user.id, name: authorName(agent, auth.user) },
    meta: { source: { agent } },
  })
  if (result.ok) room.agentPresence({ name: agent }, [...result.created, ...result.updated])
  return json(result, result.ok ? 200 : 422)
})

route('POST', '/docs/:id/mermaid', async (req, { id }, ctx) => {
  const auth = await ctx.auth(id!, 'write')
  const body = await readJson<{ source?: unknown; page?: unknown; x?: unknown; y?: unknown; agent?: unknown }>(req, maxBody(ctx))
  if (typeof body.source !== 'string' || !body.source.trim()) throw new HttpError(400, 'source is required')
  const room = await writableRoom(ctx, id!)
  const agent = agentName(req, body, auth.user.name)
  try {
    const res = importMermaid(room.store, body.source, {
      origin: `agent:${agent}`,
      pageId: pageFor(room, body.page),
      x: typeof body.x === 'number' ? body.x : undefined,
      y: typeof body.y === 'number' ? body.y : undefined,
      meta: { source: { agent } },
    })
    room.agentPresence({ name: agent }, res.created)
    return json(res)
  } catch (err) {
    throw new HttpError(422, err instanceof Error ? err.message : 'could not parse mermaid')
  }
})

route('POST', '/docs/:id/layout', async (req, { id }, ctx) => {
  await ctx.auth(id!, 'write')
  const body = await readJson<{ ids?: unknown; page?: unknown; algorithm?: unknown; direction?: unknown }>(req, maxBody(ctx))
  const room = await writableRoom(ctx, id!)
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : undefined
  const algorithms = ['layered', 'tree', 'mindmap', 'grid']
  const directions = ['TB', 'LR', 'BT', 'RL']
  if (body.algorithm !== undefined && !algorithms.includes(body.algorithm as string)) throw new HttpError(400, `algorithm must be one of ${algorithms.join(', ')}`)
  if (body.direction !== undefined && !directions.includes(body.direction as string)) throw new HttpError(400, `direction must be one of ${directions.join(', ')}`)
  const moved = layoutShapes(room.store, {
    pageId: pageFor(room, body.page), ids,
    algorithm: body.algorithm as 'layered' | undefined, direction: body.direction as 'TB' | undefined,
  }, 'agent:layout')
  return json({ moved })
})

route('GET', '/docs/:id/comments', async (_req, { id }, ctx, url) => {
  await ctx.auth(id!, 'read')
  await existingDoc(ctx, id!)
  const room = await ctx.server.getRoom(id!)
  const status = url.searchParams.get('status')
  const threads = room.store.getThreads().filter((t) => (status === 'open' ? !t.resolved : status === 'resolved' ? t.resolved : true))
  return json({ threads })
})

route('POST', '/docs/:id/comments', async (req, { id }, ctx) => {
  const auth = await ctx.auth(id!, 'comment')
  const body = await readJson<{ anchor?: unknown; body?: unknown; agent?: unknown }>(req, maxBody(ctx))
  const errors = validate(body.anchor, anchorSchema)
  if (errors.length) throw new HttpError(400, 'invalid anchor', errors)
  if (typeof body.body !== 'string' || !body.body.trim()) throw new HttpError(400, 'body is required')
  const room = await commentRoom(ctx, id!, auth)
  const anchor = body.anchor as CommentAnchor
  if (anchor.kind === 'shape' && !room.store.getShape(anchor.shapeId)) throw new HttpError(404, 'shape not found')
  const name = agentName(req, body, auth.user.name)
  const thread = room.store.createThread(anchor, { authorId: auth.user.id, authorName: authorName(name, auth.user), body: body.body.slice(0, 20_000) }, `agent:${name}`)
  return json(thread, 201)
})

route('POST', '/docs/:id/comments/:tid', async (req, { id, tid }, ctx) => {
  const auth = await ctx.auth(id!, 'comment')
  const body = await readJson<{ body?: unknown; agent?: unknown }>(req, maxBody(ctx))
  if (typeof body.body !== 'string' || !body.body.trim()) throw new HttpError(400, 'body is required')
  const room = await commentRoom(ctx, id!, auth)
  if (!room.store.getThread(tid!)) throw new HttpError(404, 'thread not found')
  const name = agentName(req, body, auth.user.name)
  const msg = room.store.addReply(tid!, { authorId: auth.user.id, authorName: authorName(name, auth.user), body: body.body.slice(0, 20_000) }, `agent:${name}`)
  return json(msg, 201)
})

route('PATCH', '/docs/:id/comments/:tid', async (req, { id, tid }, ctx) => {
  const auth = await ctx.auth(id!, 'comment')
  const body = await readJson<{ resolved?: unknown }>(req, maxBody(ctx))
  if (typeof body.resolved !== 'boolean') throw new HttpError(400, 'resolved must be a boolean')
  const room = await commentRoom(ctx, id!, auth)
  if (!room.store.getThread(tid!)) throw new HttpError(404, 'thread not found')
  room.store.setThreadResolved(tid!, body.resolved, 'rest')
  return json(room.store.getThread(tid!))
})
