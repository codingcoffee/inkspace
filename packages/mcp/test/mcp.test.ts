import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createInkspaceServer, SqliteStorage, type InkspaceServer } from '@inkspace/server'
import { createMcpRoute } from '../src'

let inkspace: InkspaceServer
let http: ReturnType<typeof Bun.serve>
let client: Client

beforeAll(async () => {
  inkspace = await createInkspaceServer({ storage: new SqliteStorage(), routes: [createMcpRoute()], room: { persistDelay: 10, projectionDelay: 10 } })
  http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: inkspace.fetch, websocket: inkspace.websocket })
  client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http.port}/mcp`), { requestInit: { headers: { 'x-inkspace-agent': 'Tester' } } }))
})
afterAll(async () => {
  await client.close()
  await inkspace.close()
  http.stop(true)
})

const text = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { type: string; text: string }[])[0]!.text

describe('inkspace MCP', () => {
  test('lists tools with schemas and annotations', async () => {
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['list_documents', 'read_canvas', 'query_shapes', 'apply_ops', 'import_mermaid', 'layout', 'export_markdown', 'list_comments', 'add_comment']))
    expect(tools.find((t) => t.name === 'read_canvas')!.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === 'apply_ops')!.inputSchema.required).toEqual(['docId', 'ops'])
  })

  test('create, draw, edit, query, read and comment', async () => {
    const created = JSON.parse(text(await client.callTool({ name: 'create_document', arguments: { name: 'Infra', id: 'infra' } })))
    expect(created.id).toBe('infra')

    const drawn = await client.callTool({ name: 'import_mermaid', arguments: { docId: 'infra', source: 'flowchart LR\n web[Web] --> api(API)\n api --> db[(Postgres)]' } })
    expect(drawn.isError).toBeFalsy()

    const ops = await client.callTool({
      name: 'apply_ops',
      arguments: { docId: 'infra', ops: [{ op: 'create', shape: { id: '$n', type: 'sticky', text: 'Add a **cache**' } }] },
    })
    const res = JSON.parse(text(ops))
    expect(res.ok).toBe(true)
    const stickyId = res.ids.$n

    const found = JSON.parse(text(await client.callTool({ name: 'query_shapes', arguments: { docId: 'infra', text: 'postgres' } })))
    expect(found.shapes).toHaveLength(1)

    const canvas = text(await client.callTool({ name: 'read_canvas', arguments: { docId: 'infra' } }))
    expect(canvas).toContain('Postgres')
    expect(canvas).toContain('Add a **cache**')

    const md = text(await client.callTool({ name: 'export_markdown', arguments: { docId: 'infra' } }))
    expect(md).toContain('cache')

    const thread = JSON.parse(text(await client.callTool({ name: 'add_comment', arguments: { docId: 'infra', anchor: { kind: 'shape', shapeId: stickyId, dx: 0, dy: 0 }, body: 'Redis?' } })))
    expect(thread.messages[0].authorName).toBe('Tester')
    const replied = await client.callTool({ name: 'reply_comment', arguments: { docId: 'infra', threadId: thread.id, body: 'Yes', resolve: true } })
    expect(replied.isError).toBeFalsy()
    const open = JSON.parse(text(await client.callTool({ name: 'list_comments', arguments: { docId: 'infra', status: 'open' } })))
    expect(open.threads).toHaveLength(0)
  })

  test('invalid ops come back as a tool error with details, and change nothing', async () => {
    const before = JSON.parse(text(await client.callTool({ name: 'query_shapes', arguments: { docId: 'infra' } }))).shapes.length
    const bad = await client.callTool({
      name: 'apply_ops',
      arguments: { docId: 'infra', ops: [{ op: 'create', shape: { id: '$a', type: 'rect' } }, { op: 'connect', from: '$a', to: 'shape:nope' }] },
    })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toContain('shape:nope')
    const after = JSON.parse(text(await client.callTool({ name: 'query_shapes', arguments: { docId: 'infra' } }))).shapes.length
    expect(after).toBe(before)
  })

  test('unknown documents are reported, not thrown', async () => {
    const r = await client.callTool({ name: 'read_canvas', arguments: { docId: 'missing-doc' } })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain('not found')
  })
})
