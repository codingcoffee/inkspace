/** Small HTTP helpers: JSON responses, errors, bounded body parsing, CORS. */

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message)
  }
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })
}

export function text(body: string, contentType = 'text/plain; charset=utf-8', status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } })
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ error: err.message, ...(err.details ? { details: err.details } : {}) }, err.status)
  // Never leak internals (stack traces, SQL) to clients.
  console.error('[inkspace] unhandled error', err)
  return json({ error: 'internal error' }, 500)
}

export async function readJson<T = unknown>(req: Request, maxBytes: number): Promise<T> {
  const type = req.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw new HttpError(415, 'expected application/json')
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > maxBytes) throw new HttpError(413, `body exceeds ${maxBytes} bytes`)
  const reader = req.body?.getReader()
  if (!reader) throw new HttpError(400, 'missing body')
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new HttpError(413, `body exceeds ${maxBytes} bytes`)
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) as T
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

export interface CorsOptions {
  /** Allowed origins for cross-origin REST calls and WebSocket connections. '*' allows any (not recommended with credentials). */
  origins: string[] | '*'
}

/**
 * Host names a request may be addressed to (the Host header, port ignored). Guards
 * against DNS rebinding, where a hostile page re-points its own domain at a local
 * server: the browser then treats that server as same-origin with the attacker.
 */
export function isHostAllowed(req: Request, allowedHosts: string[] | '*' | undefined): boolean {
  if (!allowedHosts || allowedHosts === '*') return true
  const host = req.headers.get('host')
  if (!host) return true
  let name: string
  try {
    name = new URL(`http://${host}`).hostname.toLowerCase()
  } catch {
    return false
  }
  return allowedHosts.some((h) => h.toLowerCase() === name || (h.startsWith('.') && name.endsWith(h.toLowerCase())))
}

/** The loopback names, for servers that should only answer on this machine. */
export const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export function isOriginAllowed(req: Request, cors: CorsOptions | undefined): boolean {
  const origin = req.headers.get('origin')
  // Non-browser clients (agents, curl, MCP) send no Origin.
  if (!origin) return true
  try {
    const url = new URL(req.url)
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host
    if (new URL(origin).host === host) return true
  } catch {
    return false
  }
  if (!cors) return false
  return cors.origins === '*' || cors.origins.includes(origin)
}

export function corsHeaders(req: Request, cors: CorsOptions | undefined): Record<string, string> {
  const origin = req.headers.get('origin')
  if (!origin || !cors || !isOriginAllowed(req, cors)) return {}
  return {
    'access-control-allow-origin': cors.origins === '*' ? '*' : origin,
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization, x-inkspace-agent',
    'access-control-max-age': '600',
    vary: 'Origin',
  }
}
