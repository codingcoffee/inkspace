/** A small typed client for @inkspace/server's REST API (what the MCP tools call). */

export interface InkspaceClientOptions {
  /** Base URL of the inkspace server, e.g. http://127.0.0.1:8787. */
  baseUrl: string
  /** Sent with every request (e.g. Authorization). */
  headers?: Record<string, string>
  /** Agent name recorded on edits and shown as a cursor. */
  agent?: string
  /** Custom fetch, e.g. an in-process server's fetch. */
  fetch?: (req: Request) => Promise<Response> | Response
  /** REST prefix; default '/api'. */
  apiPrefix?: string
}

export class InkspaceApiError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message)
  }
}

export class InkspaceClient {
  private base: string
  private doFetch: (req: Request) => Promise<Response> | Response

  constructor(private options: InkspaceClientOptions) {
    this.base = options.baseUrl.replace(/\/+$/, '') + (options.apiPrefix ?? '/api')
    this.doFetch = options.fetch ?? ((req) => fetch(req))
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { ...this.options.headers, accept: 'application/json' }
    if (this.options.agent) headers['x-inkspace-agent'] = this.options.agent
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await this.doFetch(new Request(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }))
    const type = res.headers.get('content-type') ?? ''
    const data: unknown = type.includes('application/json') ? await res.json() : await res.text()
    if (!res.ok) {
      const msg = typeof data === 'object' && data && 'error' in data ? String((data as { error: unknown }).error) : `HTTP ${res.status}`
      throw new InkspaceApiError(res.status, msg, data)
    }
    return data as T
  }

  private doc(id: string) {
    return `/docs/${encodeURIComponent(id)}`
  }

  listDocuments() {
    return this.call<{ documents: { id: string; name: string; updatedAt: string }[] }>('GET', '/docs')
  }
  createDocument(name: string, id?: string) {
    return this.call<{ id: string; name: string }>('POST', '/docs', { name, id })
  }
  getDocument(docId: string) {
    return this.call<{ id: string; name: string; pages: { id: string; name: string }[]; shapeCount: number }>('GET', this.doc(docId))
  }
  context(docId: string, opts: { format?: 'text' | 'json' | 'markdown' | 'mermaid'; page?: string; ids?: string[] } = {}) {
    const q = new URLSearchParams({ format: opts.format ?? 'text' })
    if (opts.page) q.set('page', opts.page)
    if (opts.ids?.length) q.set('ids', opts.ids.join(','))
    return this.call<unknown>('GET', `${this.doc(docId)}/context?${q}`)
  }
  queryShapes(docId: string, opts: { type?: string; text?: string; page?: string; parent?: string; limit?: number } = {}) {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && v !== '') q.set(k, String(v))
    return this.call<{ shapes: unknown[] }>('GET', `${this.doc(docId)}/shapes?${q}`)
  }
  applyOps(docId: string, ops: unknown[], page?: string) {
    return this.call<{ ok: boolean; ids: Record<string, string>; created: string[]; updated: string[]; deleted: string[] }>('POST', `${this.doc(docId)}/ops`, { ops, page, agent: this.options.agent })
  }
  importMermaid(docId: string, source: string, opts: { page?: string; x?: number; y?: number } = {}) {
    return this.call<{ ok: boolean; ids: Record<string, string>; created: string[] }>('POST', `${this.doc(docId)}/mermaid`, { source, ...opts, agent: this.options.agent })
  }
  layout(docId: string, opts: { ids?: string[]; algorithm?: string; direction?: string; page?: string } = {}) {
    return this.call<{ moved: number }>('POST', `${this.doc(docId)}/layout`, { ...opts, agent: this.options.agent })
  }
  listComments(docId: string, status?: 'open' | 'resolved') {
    return this.call<{ threads: unknown[] }>('GET', `${this.doc(docId)}/comments${status ? `?status=${status}` : ''}`)
  }
  addComment(docId: string, anchor: unknown, body: string) {
    return this.call<{ id: string }>('POST', `${this.doc(docId)}/comments`, { anchor, body, agent: this.options.agent })
  }
  reply(docId: string, threadId: string, body: string) {
    return this.call<unknown>('POST', `${this.doc(docId)}/comments/${encodeURIComponent(threadId)}`, { body, agent: this.options.agent })
  }
  resolve(docId: string, threadId: string, resolved = true) {
    return this.call<unknown>('PATCH', `${this.doc(docId)}/comments/${encodeURIComponent(threadId)}`, { resolved })
  }
  schema() {
    return this.call<unknown>('GET', '/schema')
  }
}
