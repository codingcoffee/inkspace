#!/usr/bin/env bun
/**
 * napkin MCP server.
 *
 *   napkin-mcp                 stdio transport (for Claude Desktop, Claude Code, ...)
 *   napkin-mcp --http [port]   Streamable HTTP on 127.0.0.1 (default port 8788), path /mcp
 *
 * Environment:
 *   NAPKIN_URL        napkin server base URL (default http://127.0.0.1:8787)
 *   NAPKIN_TOKEN      optional bearer token sent to the napkin server
 *   NAPKIN_AGENT      name shown on edits and as the agent's cursor (default "MCP agent")
 *   NAPKIN_READONLY   "1" to expose only read tools
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { NapkinClient } from './client'
import { createMcpServer, handleMcpRequest } from './index'

const token = process.env.NAPKIN_TOKEN
const client = new NapkinClient({
  baseUrl: process.env.NAPKIN_URL || 'http://127.0.0.1:8787',
  headers: token ? { authorization: `Bearer ${token}` } : undefined,
  agent: process.env.NAPKIN_AGENT || 'MCP agent',
})
const options = { readOnly: process.env.NAPKIN_READONLY === '1' }

const httpIdx = process.argv.indexOf('--http')
if (httpIdx >= 0) {
  const port = Number(process.argv[httpIdx + 1]) || 8788
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname !== '/mcp') return new Response('not found', { status: 404 })
      return handleMcpRequest(req, client, options)
    },
  })
  console.error(`[napkin-mcp] streamable HTTP on http://${server.hostname}:${server.port}/mcp`)
} else {
  const server = createMcpServer(client, options)
  await server.connect(new StdioServerTransport())
  // stdout carries the protocol; log to stderr only.
  console.error('[napkin-mcp] ready on stdio')
}
