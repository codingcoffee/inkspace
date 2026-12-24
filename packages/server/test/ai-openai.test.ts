import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAIRoute, createInkspaceServer, openAICompatibleProvider, providerFromEnv, SqliteStorage } from '../src'

// A stand-in for an OpenAI-compatible /chat/completions endpoint that streams text and a tool call in pieces.
let upstreamReq: { auth: string | null; path: string; body: any } | null = null
const upstream = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    if (new URL(req.url).pathname === '/v1/models') return Response.json({ data: [{ id: 'other-model' }, { id: 'test-model' }] })
    upstreamReq = { auth: req.headers.get('authorization'), path: new URL(req.url).pathname, body: await req.json() }
    const chunks = [
      { model: 'test-model-1', choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: 'A flow ' } }] },
      { choices: [{ index: 0, delta: { reasoning_content: 'from a to b.' } }] },
      { choices: [{ index: 0, delta: { content: 'Drawing ' } }] },
      { choices: [{ index: 0, delta: { content: 'it.' } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_abc', type: 'function', function: { name: 'import_mermaid', arguments: '' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"source":"flowchart LR' } }] } }] },
      { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '\\n a-->b"}' } }] } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    ]
    const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  },
})

let base = ''
let http: ReturnType<typeof Bun.serve>
beforeAll(async () => {
  const provider = openAICompatibleProvider({ baseUrl: `http://127.0.0.1:${upstream.port}/v1/`, apiKey: 'test-key-not-real', model: 'test-model' })
  const inkspace = await createInkspaceServer({ storage: new SqliteStorage(), routes: [createAIRoute({ provider })] })
  http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: inkspace.fetch, websocket: inkspace.websocket })
  base = `http://127.0.0.1:${http.port}`
})
afterAll(() => {
  http.stop(true)
  upstream.stop(true)
})

const post = (messages: unknown, extra: Record<string, unknown> = {}) =>
  fetch(`${base}/api/ai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages, docId: 'welcome', ...extra }) })

async function readEvents(res: Response) {
  const text = await res.text()
  return text.split('\n\n').filter(Boolean).map((f) => JSON.parse(f.replace(/^data: /, '')))
}

describe('OpenAI-compatible provider', () => {
  test('streams text and tool calls back in inkspace block format', async () => {
    const events = await readEvents(await post([{ role: 'user', content: 'draw a to b' }]))
    expect(events.filter((e) => e.type === 'text').map((e) => e.text).join('')).toBe('Drawing it.')
    // Reasoning streams as progress but never becomes part of the message.
    expect(events.filter((e) => e.type === 'thinking').map((e) => e.text).join('')).toBe('A flow from a to b.')
    expect(events).toContainEqual({ type: 'tool', id: 'call_abc', name: 'import_mermaid' })
    const final = events.at(-1)
    expect(final).toMatchObject({ type: 'message', stopReason: 'tool_use', model: 'test-model-1' })
    expect(final.message.content).toEqual([
      { type: 'text', text: 'Drawing it.' },
      { type: 'tool_use', id: 'call_abc', name: 'import_mermaid', input: { source: 'flowchart LR\n a-->b' } },
    ])
    // Request: bearer key, chat completions path, system prompt first, tools as functions.
    expect(upstreamReq!.auth).toBe('Bearer test-key-not-real')
    expect(upstreamReq!.path).toBe('/v1/chat/completions')
    expect(upstreamReq!.body).toMatchObject({ model: 'test-model', stream: true, tool_choice: 'auto' })
    expect(upstreamReq!.body.messages[0].role).toBe('system')
    expect(upstreamReq!.body.tools.map((t: any) => t.function.name)).toContain('apply_ops')
    expect(upstreamReq!.body.tools[0].function.parameters.type).toBe('object')
  })

  test('translates tool calls and results in the conversation', async () => {
    await readEvents(
      await post([
        { role: 'user', content: 'draw a to b' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'On it.' }, { type: 'tool_use', id: 'call_1', name: 'apply_ops', input: { ops: [] } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'bad op', is_error: true }, { type: 'text', text: 'also add c' }] },
      ]),
    )
    expect(upstreamReq!.body.messages.slice(1)).toEqual([
      { role: 'user', content: 'draw a to b' },
      { role: 'assistant', content: 'On it.', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'apply_ops', arguments: '{"ops":[]}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'Error: bad op' },
      { role: 'user', content: 'also add c' },
    ])
  })

  test('sends attached images and PDFs as image_url and file parts', async () => {
    await readEvents(
      await post([
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
            { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } },
            { type: 'text', text: '<file name="notes.md">\n# Notes\n</file>' },
            { type: 'text', text: 'draw this' },
          ],
        },
      ]),
    )
    expect(upstreamReq!.body.messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'file', file: { filename: 'spec.pdf', file_data: 'data:application/pdf;base64,JVBERi0=' } },
        { type: 'text', text: '<file name="notes.md">\n# Notes\n</file>' },
        { type: 'text', text: 'draw this' },
      ],
    })
  })

  test('status reports the provider, model, pickable models and thinking levels', async () => {
    expect(await (await fetch(`${base}/api/ai/status`)).json()).toEqual({
      enabled: true, provider: 'openai-compatible', model: 'test-model',
      models: ['test-model', 'other-model'], efforts: ['low', 'medium', 'high'], effort: null,
    })
  })

  test('a picked model and thinking level are sent upstream', async () => {
    const res = await post([{ role: 'user', content: 'hi' }], { model: 'other-model', effort: 'high' })
    expect(res.status).toBe(200)
    await res.text()
    expect(upstreamReq!.body).toMatchObject({ model: 'other-model', reasoning_effort: 'high' })
    await (await post([{ role: 'user', content: 'hi' }])).text()
    expect(upstreamReq!.body.model).toBe('test-model')
    expect('reasoning_effort' in upstreamReq!.body).toBe(false)
  })

  test('models and levels the server does not offer are rejected', async () => {
    expect((await post([{ role: 'user', content: 'hi' }], { model: 'expensive-model' })).status).toBe(400)
    expect((await post([{ role: 'user', content: 'hi' }], { effort: 'ultra' })).status).toBe(400)
  })
})

describe('providerFromEnv', () => {
  test('picks the OpenAI-compatible provider when OPENAI_BASE_URL is set', () => {
    const p = providerFromEnv({ OPENAI_BASE_URL: 'https://llm.example.com/v1', INKSPACE_AI_MODEL: 'my-model' })
    expect([p.name, p.model, p.configured()]).toEqual(['openai-compatible', 'my-model', true])
  })
  test('the OpenAI-compatible provider needs a model', () => {
    expect(providerFromEnv({ INKSPACE_AI_PROVIDER: 'openai' }).configured()).toBe(false)
  })
  test('defaults to Claude, off without credentials', () => {
    const p = providerFromEnv({})
    expect([p.name, p.model]).toEqual(['anthropic', 'claude-opus-5-5'])
  })
  test('rejects unknown providers', () => {
    expect(() => providerFromEnv({ INKSPACE_AI_PROVIDER: 'nope' })).toThrow()
  })
})
