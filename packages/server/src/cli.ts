#!/usr/bin/env bun
/**
 * inkspace-server: run the sync + REST server.
 *
 * Environment:
 *   PORT                  listen port (default 8787)
 *   HOST                  listen address (default 127.0.0.1; set 0.0.0.0 inside containers)
 *   INKSPACE_DB_URL         postgres://… or a SQLite file path (default data/inkspace.db)
 *   INKSPACE_CORS_ORIGINS   comma-separated origins allowed cross-origin ("*" for any)
 *   INKSPACE_STATIC_DIR     serve a built front-end from this directory
 *   INKSPACE_ALLOWED_HOSTS  comma-separated host names to answer to (default: localhost,
 *                         127.0.0.1, [::1]). This CLI has no access control, so it only
 *                         answers loopback names unless you list your own ("*" for any).
 *   INKSPACE_AI_PROVIDER    'anthropic' or 'openai' (any OpenAI-compatible API); see providerFromEnv in ai.ts
 *   INKSPACE_AI_MODEL       model for the AI panel (required for 'openai'; default claude-opus-5-5)
 *   OPENAI_BASE_URL       OpenAI-compatible API base, e.g. https://openrouter.ai/api/v1
 *   OPENAI_API_KEY        key for that API
 *   ANTHROPIC_API_KEY     key for Claude (keys stay on the server, never sent to browsers)
 */
import { join, normalize, resolve, sep } from 'node:path'
import { createMcpRoute } from '@inkspace/mcp'
import { createAIRoute, providerFromEnv, createInkspaceServer, LOCAL_HOSTS, storageFromUrl } from './index'

const port = Number(process.env.PORT ?? 8787)
const hostname = process.env.HOST ?? '127.0.0.1'
const storage = storageFromUrl(process.env.INKSPACE_DB_URL)
const ai = providerFromEnv()
const corsEnv = process.env.INKSPACE_CORS_ORIGINS?.trim()
const hostsEnv = process.env.INKSPACE_ALLOWED_HOSTS?.trim()
const allowedHosts = !hostsEnv ? LOCAL_HOSTS : hostsEnv === '*' ? '*' : hostsEnv.split(',').map((h) => h.trim()).filter(Boolean)
const staticDir = process.env.INKSPACE_STATIC_DIR ? resolve(process.env.INKSPACE_STATIC_DIR) : null

const inkspace = await createInkspaceServer({
  storage,
  allowedHosts,
  cors: corsEnv ? { origins: corsEnv === '*' ? '*' : corsEnv.split(',').map((s) => s.trim()) } : undefined,
  routes: [createAIRoute({ provider: ai }), createMcpRoute(), ...(staticDir ? [serveStatic(staticDir)] : [])],
})

// idleTimeout is in seconds (Bun's default is 10, max 255); long AI turns also send heartbeats.
const server = Bun.serve({ port, hostname, idleTimeout: 120, fetch: inkspace.fetch, websocket: inkspace.websocket })
console.log(`[inkspace] server on http://${server.hostname}:${server.port} (storage: ${storage.kind}, ai: ${ai.configured() ? `${ai.name} ${ai.model}` : 'off (see INKSPACE_AI_PROVIDER in .env.example)'})`)

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  console.log('[inkspace] shutting down…')
  await server.stop()
  await inkspace.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

/** Static files with SPA-style fallback to index.html; never escapes the root. */
function serveStatic(root: string) {
  return async (req: Request) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return null
    const url = new URL(req.url)
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/sync/')) return null
    let rel: string
    try {
      rel = decodeURIComponent(url.pathname)
    } catch {
      return null
    }
    const candidates = [rel, join(rel, 'index.html')]
    for (const c of candidates) {
      const path = normalize(join(root, c))
      if (path !== root && !path.startsWith(root + sep)) return null
      const file = Bun.file(path)
      if ((await file.exists()) && !(await isDir(path))) return new Response(file)
    }
    return null
  }
}

async function isDir(path: string) {
  try {
    const { stat } = await import('node:fs/promises')
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
