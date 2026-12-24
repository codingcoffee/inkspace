/**
 * @inkspace/mcp: a Model Context Protocol server for inkspace.
 *
 * - stdio (for desktop agents): `inkspace-mcp` with INKSPACE_URL pointing at an inkspace server.
 * - Streamable HTTP: mount `createMcpRoute()` into @inkspace/server (serves /mcp),
 *   or call `handleMcpRequest()` from any fetch-style handler.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { InkspaceClient, type InkspaceClientOptions } from './client'
import { createMcpServer, type McpServerOptions } from './server'

export { InkspaceClient, InkspaceApiError, type InkspaceClientOptions } from './client'
export { createMcpServer, INKSPACE_MCP_TOOLS, type McpServerOptions } from './server'

/** Serve one stateless Streamable HTTP request with a fresh server and transport. */
export async function handleMcpRequest(req: Request, client: InkspaceClient, options: McpServerOptions = {}): Promise<Response> {
  const server = createMcpServer(client, options)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(req)
  } finally {
    // The JSON response is complete; release the per-request server.
    void server.close()
  }
}

/** Forwarded from the MCP request to the REST calls, so the host's authorize() sees the same caller. */
const FORWARDED_HEADERS = ['authorization', 'cookie']

interface InProcessServer {
  handle(req: Request): Promise<Response>
}

export interface McpRouteOptions extends McpServerOptions {
  /** URL path; default '/mcp'. */
  path?: string
  /** Agent name shown on edits; default 'MCP agent' (or the x-inkspace-agent header). */
  agent?: string
}

/** A route for @inkspace/server's `routes` option: serves MCP over Streamable HTTP in-process. */
export function createMcpRoute(options: McpRouteOptions = {}) {
  const path = options.path ?? '/mcp'
  return async (req: Request, ctx: { server: InProcessServer }): Promise<Response | null> => {
    const url = new URL(req.url)
    if (url.pathname !== path) return null
    const headers: Record<string, string> = {}
    for (const h of FORWARDED_HEADERS) {
      const v = req.headers.get(h)
      if (v) headers[h] = v
    }
    const client = new InkspaceClient({
      baseUrl: url.origin,
      headers,
      agent: req.headers.get('x-inkspace-agent')?.slice(0, 60) || options.agent || 'MCP agent',
      fetch: (r) => ctx.server.handle(r),
    })
    return handleMcpRequest(req, client, options)
  }
}

export type { InkspaceClientOptions as ClientOptions }
