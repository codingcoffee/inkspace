import Anthropic from '@anthropic-ai/sdk'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAIRoute, createInkspaceServer, SqliteStorage } from '../src'

// A stand-in for the Messages API that streams one tool call.
let upstreamBody: Record<string, unknown> | null = null
const upstream = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    if (new URL(req.url).pathname === '/v1/models') {
      return Response.json({ data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: null, last_id: null })
    }
    upstreamBody = (await req.json()) as Record<string, unknown>
    const events: [string, unknown][] = [
      ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Drawing it.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'import_mermaid', input: {} } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"source":"flowchart LR\\n a-->b"}' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } }],
      ['message_stop', { type: 'message_stop' }],
    ]
    const body = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('')
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  },
})

let base = ''
let http: ReturnType<typeof Bun.serve>
beforeAll(async () => {
  const client = new Anthropic({ apiKey: 'test-key-not-real', baseURL: `http://127.0.0.1:${upstream.port}`, maxRetries: 0 })
  const inkspace = await createInkspaceServer({ storage: new SqliteStorage(), routes: [createAIRoute({ client })] })
  http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: inkspace.fetch, websocket: inkspace.websocket })
  base = `http://127.0.0.1:${http.port}`
})
afterAll(() => {
  http.stop(true)
  upstream.stop(true)
})

async function readEvents(res: Response) {
  const text = await res.text()
  return text.split('\n\n').filter(Boolean).map((f) => JSON.parse(f.replace(/^data: /, '')))
}

describe('/api/ai', () => {
  test('streams text, tool starts and the final message; adds tools and system server-side', async () => {
    const res = await fetch(`${base}/api/ai`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'draw a to b' }], docId: 'welcome' }),
    })
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const events = await readEvents(res)
    expect(events[0]).toEqual({ type: 'text', text: 'Drawing it.' })
    expect(events).toContainEqual({ type: 'tool', id: 'toolu_1', name: 'import_mermaid' })
    const final = events.at(-1)
    expect(final.type).toBe('message')
    expect(final.stopReason).toBe('tool_use')
    expect(final.message.content[1]).toMatchObject({ type: 'tool_use', name: 'import_mermaid', input: { source: 'flowchart LR\n a-->b' } })

    expect(upstreamBody!.model).toBe('claude-opus-5-5')
    expect(upstreamBody!.fallbacks).toBe('default')
    expect(String(upstreamBody!.system)).toContain('inkspace')
    expect((upstreamBody!.tools as { name: string; eager_input_streaming: boolean }[]).map((t) => t.name)).toEqual(['apply_ops', 'read_canvas', 'write_doc', 'import_mermaid'])
  })

  test('rejects malformed conversations and wrong methods', async () => {
    const post = (body: unknown) => fetch(`${base}/api/ai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect((await post({ messages: [] })).status).toBe(400)
    expect((await post({ messages: [{ role: 'system', content: 'x' }] })).status).toBe(400)
    expect((await post({ messages: [{ role: 'assistant', content: 'x' }] })).status).toBe(400)
    expect((await fetch(`${base}/api/ai`)).status).toBe(405)
    const status = await (await fetch(`${base}/api/ai/status`)).json()
    expect(status.enabled).toBe(true)
    expect(status.models).toEqual(['claude-opus-5-5'])
    expect(status.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(status.effort).toBe('medium')
  })
})
