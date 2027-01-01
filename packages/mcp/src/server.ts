/**
 * The inkspace MCP server: tools for reading and editing canvases through a
 * inkspace server's REST API. Every edit goes through the CRDT, so people with
 * the document open see agent changes live (with the agent's cursor).
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { agentOpsSchema, anchorSchema } from '@inkspace/core/model'
import { InkspaceApiError, type InkspaceClient } from './client'

const docId = { type: 'string', description: 'Document id (see list_documents).' }
const page = { type: 'string', description: 'Page id or name. Defaults to the first page.' }

interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  readOnly: boolean
  run: (client: InkspaceClient, args: Record<string, unknown>) => Promise<unknown>
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)

export const INKSPACE_MCP_TOOLS: ToolDef[] = [
  {
    name: 'list_documents',
    title: 'List documents',
    description: 'List inkspace documents (canvases) with ids, names and last-updated times.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
    run: (c) => c.listDocuments(),
  },
  {
    name: 'create_document',
    title: 'Create document',
    description: 'Create a new, empty inkspace document.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, id: { type: 'string', description: 'Optional id (letters, digits, - and _).' } }, required: ['name'] },
    readOnly: false,
    run: (c, a) => c.createDocument(String(a.name), str(a.id)),
  },
  {
    name: 'read_canvas',
    title: 'Read canvas',
    description:
      'Read a document page as compact text for reasoning: every shape with id, type, position, size, label, connections, doc text and open comments. ' +
      'Use format "json" for structured records, "markdown" for the readable content (docs, stickies, labels), "mermaid" for the diagram structure.',
    inputSchema: {
      type: 'object',
      properties: { docId, page, format: { type: 'string', enum: ['text', 'json', 'markdown', 'mermaid'] }, ids: { type: 'array', items: { type: 'string' }, description: 'Only these shapes, with their full text (scopes cut long doc text short).' } },
      required: ['docId'],
    },
    readOnly: true,
    run: (c, a) => c.context(String(a.docId), { format: str(a.format) as 'text', page: str(a.page), ids: strs(a.ids) }),
  },
  {
    name: 'query_shapes',
    title: 'Query shapes',
    description: 'Find shapes by type and/or text (case-insensitive substring of their markdown). Returns plain records.',
    inputSchema: {
      type: 'object',
      properties: { docId, page, type: { type: 'string', description: 'e.g. doc, sticky, rect, node, arrow, frame' }, text: { type: 'string' }, parent: { type: 'string', description: 'Only children of this frame or group.' }, limit: { type: 'number' } },
      required: ['docId'],
    },
    readOnly: true,
    run: (c, a) => c.queryShapes(String(a.docId), { page: str(a.page), type: str(a.type), text: str(a.text), parent: str(a.parent), limit: typeof a.limit === 'number' ? a.limit : undefined }),
  },
  {
    name: 'apply_ops',
    title: 'Edit canvas',
    description:
      'Apply a batch of edit operations atomically (all or nothing): create, update, delete, connect, setText, appendText, mark, highlight, move, group, ungroup, reorder, layout, comment, reply, resolve, createPage. ' +
      'New shapes can use temporary ids like "$api" that later ops in the same batch reference; the result maps them to real ids. ' +
      'Omit x/y on new shapes and finish with a layout op rather than computing coordinates. Text is markdown. ' +
      'Read the canvas first when editing existing content. Validation errors are returned with paths so you can fix and retry.',
    inputSchema: { type: 'object', properties: { docId, page, ops: agentOpsSchema() }, required: ['docId', 'ops'] },
    readOnly: false,
    run: (c, a) => c.applyOps(String(a.docId), Array.isArray(a.ops) ? a.ops : [], str(a.page)),
  },
  {
    name: 'import_mermaid',
    title: 'Draw from Mermaid',
    description:
      'Draw a Mermaid flowchart (flowchart/graph TD|LR; node shapes [], (), {}, [()], (()); subgraphs; labelled edges) as editable, auto-laid-out shapes. ' +
      'The quickest way to create architecture, flow and dependency diagrams.',
    inputSchema: { type: 'object', properties: { docId, page, source: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }, required: ['docId', 'source'] },
    readOnly: false,
    run: (c, a) => c.importMermaid(String(a.docId), String(a.source), { page: str(a.page), x: typeof a.x === 'number' ? a.x : undefined, y: typeof a.y === 'number' ? a.y : undefined }),
  },
  {
    name: 'layout',
    title: 'Auto-layout',
    description: 'Re-arrange shapes and their connections: layered (flows, architectures), tree, mindmap or grid. Defaults to everything on the page.',
    inputSchema: {
      type: 'object',
      properties: { docId, page, ids: { type: 'array', items: { type: 'string' } }, algorithm: { type: 'string', enum: ['layered', 'tree', 'mindmap', 'grid'] }, direction: { type: 'string', enum: ['TB', 'BT', 'LR', 'RL'] } },
      required: ['docId'],
    },
    readOnly: false,
    run: (c, a) => c.layout(String(a.docId), { page: str(a.page), ids: strs(a.ids), algorithm: str(a.algorithm), direction: str(a.direction) }),
  },
  {
    name: 'export_markdown',
    title: 'Export as Markdown',
    description: 'Export the readable content of a page (frames as sections, docs, stickies, labels, connections) as markdown.',
    inputSchema: { type: 'object', properties: { docId, page }, required: ['docId'] },
    readOnly: true,
    run: (c, a) => c.context(String(a.docId), { format: 'markdown', page: str(a.page) }),
  },
  {
    name: 'list_comments',
    title: 'List comments',
    description: 'List comment threads (with anchors and messages). Filter by status.',
    inputSchema: { type: 'object', properties: { docId, status: { type: 'string', enum: ['open', 'resolved'] } }, required: ['docId'] },
    readOnly: true,
    run: (c, a) => c.listComments(String(a.docId), str(a.status) as 'open'),
  },
  {
    name: 'add_comment',
    title: 'Comment',
    description: 'Start a comment thread anchored to a shape ({kind:"shape", shapeId, dx, dy}), a point ({kind:"point", pageId, x, y}) or a region ({kind:"region", pageId, x, y, w, h}). Body is markdown.',
    inputSchema: { type: 'object', properties: { docId, anchor: anchorSchema, body: { type: 'string' } }, required: ['docId', 'anchor', 'body'] },
    readOnly: false,
    run: (c, a) => c.addComment(String(a.docId), a.anchor, String(a.body)),
  },
  {
    name: 'reply_comment',
    title: 'Reply to comment',
    description: 'Reply to a comment thread, optionally resolving it.',
    inputSchema: { type: 'object', properties: { docId, threadId: { type: 'string' }, body: { type: 'string' }, resolve: { type: 'boolean' } }, required: ['docId', 'threadId', 'body'] },
    readOnly: false,
    run: async (c, a) => {
      const msg = await c.reply(String(a.docId), String(a.threadId), String(a.body))
      if (a.resolve === true) await c.resolve(String(a.docId), String(a.threadId), true)
      return msg
    },
  },
]

export interface McpServerOptions {
  name?: string
  version?: string
  /** Hide tools that change documents. */
  readOnly?: boolean
}

export function createMcpServer(client: InkspaceClient, options: McpServerOptions = {}): Server {
  const tools = INKSPACE_MCP_TOOLS.filter((t) => !options.readOnly || t.readOnly)
  const server = new Server(
    { name: options.name ?? 'inkspace', version: options.version ?? '0.1.0' },
    {
      capabilities: { tools: {} },
      instructions:
        'inkspace is a collaborative infinite canvas. Use list_documents to find a canvas, read_canvas to see it (shape ids, positions, text), ' +
        'then edit with apply_ops or import_mermaid. People editing the same document see your changes live.',
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: t.name === 'apply_ops', openWorldHint: false },
    })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const tool = tools.find((t) => t.name === req.params.name)
    if (!tool) return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${req.params.name}` }] }
    try {
      const out = await tool.run(client, (req.params.arguments ?? {}) as Record<string, unknown>)
      return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 1) }] }
    } catch (err) {
      const text = err instanceof InkspaceApiError
        ? `${err.message}${err.details && typeof err.details === 'object' && 'errors' in err.details ? `\n${JSON.stringify((err.details as { errors: unknown }).errors, null, 1)}` : ''}`
        : err instanceof Error ? err.message : String(err)
      return { isError: true, content: [{ type: 'text', text }] }
    }
  })
  return server
}
