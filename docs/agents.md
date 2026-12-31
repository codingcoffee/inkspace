# Agents

Agents edit inkspace boards the same way people do: through the CRDT. Their changes show
up live for everyone, with the agent's name on the change and its own cursor.

There are four ways in, all of which use the same operations:

| Way in | When to use it |
| --- | --- |
| [MCP](#mcp) | Claude Code, Claude Desktop or any MCP client should read and edit boards |
| [REST](#rest) | Your own backend jobs, scripts, CI |
| [AI panel](#ai-panel) | People on the board ask an AI model from inside the canvas |
| [`applyOps` in the browser](#in-the-browser) | Your front-end code edits the board |

## Operations

An edit is a batch of small JSON operations. A batch is applied **atomically**: if any
operation is invalid, nothing is applied and the errors say which one failed.

```json
{
  "ops": [
    { "op": "create", "shape": { "id": "$api", "type": "node", "text": "API", "props": { "icon": "api" } } },
    { "op": "create", "shape": { "id": "$db", "type": "node", "text": "Postgres", "props": { "icon": "database", "color": "green" } } },
    { "op": "connect", "from": "$api", "to": "$db", "label": "SQL" },
    { "op": "layout", "ids": ["$api", "$db"], "algorithm": "layered", "direction": "LR" },
    { "op": "comment", "anchor": { "kind": "shape", "shapeId": "$db", "dx": 0, "dy": 0 }, "body": "Needs a read replica?" }
  ]
}
```

- **Temporary ids.** An id starting with `$` is created for the batch, and later ops can
  refer to it. The result maps each one to its real id:
  `"ids": { "$api": "shape:prp7v7zr680i", … }`.
- **No coordinates needed.** Leave out `x`/`y` and add a `layout` op; inkspace places the
  shapes. Shape sizes default per type.
- **Text is markdown** for every shape (`text`, `setText`).

| op | Fields | Does |
| --- | --- | --- |
| `create` | `shape: { type, id?, x?, y?, w?, h?, text?, props?, parentId?, meta? }` | Add a shape |
| `update` | `id`, any of `x y w h rotation locked text props parentId meta` | Change a shape (`props` merge) |
| `delete` | `ids` | Remove shapes (and their children) |
| `connect` | `from`, `to`, `label?`, `id?`, `props?` | Add an arrow bound to two shapes |
| `setText` | `id`, `text` | Replace a shape's markdown |
| `appendText` | `id`, `text` | Add markdown to the end of a shape's text, so a long document can be written in parts (up to 200,000 characters in all) |
| `highlight` | `id`, `quotes?`, `remove?`, `all?` | Highlight quoted passages of a shape's text (wraps them in `<mark>…</mark>`) in place, at most 1,000 at once; `remove` clears them. A quote that appears more than once must say which (below) |
| `mark` | `ids`, `shape` + `quote`, or `box`; `style?: highlight \| underline \| strike \| circle`, `color?`, `size?`, `id?` | Draw a highlighter-pen stroke over shapes, quoted words (one stroke per rendered line; needs a live editor, so not over REST/MCP) or an area. A box that cuts into a doc, sticky or text is refused |
| `move` | `ids`, `dx`/`dy` or `x`/`y` | Move shapes by an offset or to a position |
| `group` / `ungroup` | `ids` / `id` | Group or ungroup shapes |
| `reorder` | `ids`, `to: front \| back` | Change z-order |
| `layout` | `ids?`, `algorithm: layered \| tree \| mindmap \| grid`, `direction: TB \| BT \| LR \| RL`, `nodeGap?`, `rankGap?`, `x?`, `y?` | Arrange shapes and the arrows between them |
| `comment` | `anchor`, `body` | Start a comment thread on a point, shape or region |
| `reply` | `threadId`, `body` | Reply to a thread |
| `resolve` | `threadId`, `resolved?` | Resolve or reopen a thread |
| `createPage` | `name`, `id?` | Add a page |

A highlight quote is a string, or an object that says which occurrence it means when the
text appears more than once (a plain string that matches several places is an error):

```json
{ "op": "highlight", "id": "shape:…", "quotes": [
  "a passage that appears once",
  { "quote": "TODO", "occurrence": 2 },
  { "quote": "TODO", "context": "TODO: add a cache" }
] }
```

`occurrence` counts from 1, from the start of the text (or of `context`). `context` is a
longer passage that contains the quote and appears only once. `all: true` highlights
every occurrence.

The full JSON Schema is served at `GET /api/schema`, with `guide`: the operations explained
for an AI model's system prompt (`opsGuide()` and `agentOpsSchema()` in
`@inkspace/core/model` build both, leaving out ops you refuse). `applyOps(store, ops,
{ deny: ['createPage'] })` refuses ops with an error naming them. See
[data-model.md](data-model.md) for shape types and props.

## Reading a board

Agents read a board as compact text by default. It costs far fewer tokens than the raw
records:

```text
# Page "Page 1" (page:main): 3 shapes, 1 connection
Coordinates are page units; x grows right, y grows down.

## Shapes
- shape:prp7v7zr680i node "API" at (0,0) size 120x120 [icon=api]
- shape:zs6t4mlwikc3 node "Postgres" at (200,0) size 120x120 [icon=database color=green]
- shape:kfwwnytkj22m doc "Notes" at (400,0) size 380x300

## Connections
- shape:5eeiapn2dgzx: shape:prp7v7zr680i → shape:zs6t4mlwikc3 "SQL"

## Text content
### shape:kfwwnytkj22m (doc)
# Notes
- [ ] add a cache

## Comments
- thread:zwryz2edj5sn on shape:zs6t4mlwikc3 [open]
    - Anonymous: Needs a read replica?
```

You can also ask for `json` (records without default props), `markdown` (the board's
text as one document) or `mermaid` (the diagram as a flowchart). Mermaid works in
the other direction too: `import_mermaid` turns a flowchart into editable shapes and
lays it out.

## MCP

`@inkspace/mcp` exposes these tools:

| Tool | Read-only |
| --- | --- |
| `list_documents`, `read_canvas`, `query_shapes`, `export_markdown`, `list_comments` | yes |
| `create_document`, `apply_ops`, `import_mermaid`, `layout`, `add_comment`, `reply_comment` | no |

### Over HTTP, from a running server

`inkspace-server` serves MCP at `/mcp` (Streamable HTTP). With the dev setup running:

```sh
claude mcp add --transport http inkspace http://localhost:8000/mcp
```

The MCP endpoint sends your request's `Authorization` and cookie headers on to inkspace's
own authorization, so it has exactly the access the caller has.

### Over stdio

```sh
claude mcp add inkspace \
  --env INKSPACE_URL=http://127.0.0.1:8787 \
  --env INKSPACE_AGENT=Claude \
  -- bun /path/to/inkspace/packages/mcp/src/cli.ts
```

Or in a client's JSON config:

```json
{
  "mcpServers": {
    "inkspace": {
      "command": "bun",
      "args": ["/path/to/inkspace/packages/mcp/src/cli.ts"],
      "env": { "INKSPACE_URL": "http://127.0.0.1:8787", "INKSPACE_AGENT": "Claude" }
    }
  }
}
```

| Variable | Meaning |
| --- | --- |
| `INKSPACE_URL` | inkspace server base URL (default `http://127.0.0.1:8787`) |
| `INKSPACE_TOKEN` | bearer token sent to the server, if your `authorize` hook needs one |
| `INKSPACE_AGENT` | name shown on the agent's edits and cursor (default `MCP agent`) |
| `INKSPACE_READONLY` | `1` exposes only the read-only tools |

`bun packages/mcp/src/cli.ts --http 8788` runs a standalone HTTP MCP server on
`127.0.0.1` instead.

## REST

All routes are under `/api` and accept or return JSON.

| Method & path | Does |
| --- | --- |
| `GET /health` | Server status |
| `GET /schema` | JSON Schema for ops and records |
| `GET /docs` · `POST /docs` | List documents, create one (`{ id?, name? }`) |
| `GET /docs/:id` · `PATCH` · `DELETE` | Read (`?snapshot=1` for all records), rename, delete |
| `GET /docs/:id/context` | Read a page: `?format=text\|json\|markdown\|mermaid&page=&ids=` |
| `GET /docs/:id/shapes` | Query shapes: `?type=&text=&page=&limit=` |
| `POST /docs/:id/ops` | Apply a batch: `{ ops, page? }`; 422 with `errors` if any op is invalid |
| `POST /docs/:id/mermaid` | Import a flowchart: `{ source, page?, x?, y? }` |
| `POST /docs/:id/layout` | Lay out shapes: `{ ids?, algorithm?, direction?, page? }` |
| `GET /docs/:id/comments` · `POST` | List threads (`?status=open\|resolved`), start one (`{ anchor, body }`) |
| `POST /docs/:id/comments/:tid` · `PATCH` | Reply (`{ body }`), resolve or reopen (`{ resolved }`) |

Set `x-inkspace-agent: <name>` to label the edits. The label is the caller's own claim, so on a server with sign-in it never replaces the user's name: a comment shows as `deploy-bot (via Ada)`.

```sh
curl -s localhost:8000/api/docs/roadmap/ops \
  -H 'content-type: application/json' -H 'x-inkspace-agent: deploy-bot' \
  -d '{"ops":[{"op":"create","shape":{"type":"sticky","text":"Deployed **v1.4**"}}]}'
```

## AI panel

The built-in panel (`Mod+J`, or **Ask AI** in the context menu) runs an agent loop
in the browser. Each model turn goes through your server, which holds the API key. The
agent reads the selection, or what's on screen, before it acts. Its shapes appear as they
are made, and the whole run is a single undo step.

People see the work as it happens:

- **Thinking** streams into a collapsible block while the model reasons, when the provider
  streams it. Claude sends thinking summaries. OpenAI-compatible reasoning models send
  `reasoning_content` or `reasoning`.
- **Long text** goes through the `write_doc` tool. It opens a doc card, and the model's next
  message is typed into the card as it streams. Many providers only send a tool call's
  arguments once the call is complete, so long text inside `apply_ops` would appear all at
  once.
- **Big diagrams** are built in several smaller `apply_ops` batches.

Pick the provider **in code** when you embed the server (see below and
[sdk.md](sdk.md#the-server-configured-in-code)), or with **environment variables** when you
run the bundled `inkspace-server` CLI. Either way, the server then enables `POST /api/ai`.
With the CLI:

- **Any OpenAI-compatible API**, such as OpenAI, OpenRouter, Groq, Together, vLLM, Ollama or LiteLLM.
  The model has to support tool (function) calling:
  ```sh
  OPENAI_BASE_URL=https://openrouter.ai/api/v1
  OPENAI_API_KEY=...
  INKSPACE_AI_MODEL=provider/model-name
  ```
- **Claude:** `ANTHROPIC_API_KEY`, and optionally `INKSPACE_AI_MODEL` (default `claude-opus-5-5`).

Below the message box are a **model picker**, which you can search, and a **thinking level**
picker. The choices are remembered in the browser. The server decides what can be picked:
- **Models:** the provider's model list, or `INKSPACE_AI_MODELS` (comma separated) to restrict it.
  Requests for any other model are rejected.
- **Thinking levels:** Claude offers `low` to `max`. OpenAI-compatible APIs offer
  `low`/`medium`/`high`, sent as `reasoning_effort`. Set `INKSPACE_AI_REASONING_EFFORT=off` if
  yours rejects that parameter.

`INKSPACE_AI_PROVIDER=openai|anthropic` makes the choice explicit. If you build your
own server, add the route yourself and pass the provider in code. Environment variables are
then not read:

```ts
import { createAIRoute, createInkspaceServer, openAICompatibleProvider, storageFromUrl } from '@inkspace/server'

const inkspace = await createInkspaceServer({
  storage: storageFromUrl(process.env.INKSPACE_DB_URL),
  authorize, // your own: who can read and write which document
  routes: [
    createAIRoute({
      provider: openAICompatibleProvider({ baseUrl, apiKey, model }), // or anthropicProvider({ client, model, effort })
      models: ['model-a', 'model-b'], // what people may pick (optional)
    }),
  ],
  // createAIRoute() with no provider reads the environment variables above.
})
```

**Attachments.** People can attach images, PDFs and text or code files with the paperclip,
by dropping them on the panel, or by pasting (for example, a screenshot):

- Images are scaled down in the browser to a 1568 px long side.
- Text files are inlined.
- For OpenAI-compatible providers, images become `image_url` parts and PDFs become `file`
  parts. The model has to support them: text-only models still get text files.
- `ui: { ai: { attachments: false } }` turns attachments off.

**Conversation history.** Every conversation is saved per board and can be reopened from the
switcher at the top of the panel. It has search, groups by date, full keyboard control and
delete. By default conversations live in the browser's IndexedDB: they can hold uploaded
files, so they stay with the person rather than syncing to everyone on the board. Pass
`ui: { ai: { history: myStore } }` (a `ConversationStore`) to keep them elsewhere, or
`history: false` to keep none.

A provider is a small object with `streamTurn()`. See `AIProvider` in
`packages/server/src/ai.ts` to plug in anything else.

In the browser:

```ts
import { createInkspace, httpAdapter } from '@inkspace/core'

createInkspace(el, { sync, ui: { ai: { adapter: httpAdapter() } } })
```

`mockAdapter()` gives the panel a scripted, offline model for demos and tests. Your own
model provider can plug in through the `AIAdapter` interface (`stream(request)` yielding
`text`, `tool` and `message` events).

The proxy only accepts requests from users who may write to the document. It also
enables server-side refusal fallbacks (`fallbacks: "default"`), so a request a model
declines can be retried on a fallback model instead of failing.

## In the browser

```ts
import { applyOps } from '@inkspace/core'

const result = applyOps(inkspace.editor.store, ops, { origin: inkspace.editor.origin })
```

Using the editor's origin puts the change in the user's undo history. Pass
`origin: 'agent:<name>'` to keep it out.

## Access control

`createInkspaceServer({ authorize })` decides who can read and write each document for
sync, REST, MCP and AI alike:

```ts
authorize: async (req, docId) => {
  const user = await sessionUser(req) // your own auth
  if (!user) return null              // 401
  return { user: { id: user.id, name: user.name }, canRead: true, canWrite: user.canEdit, canComment: true }
}
```

`canComment` (default: `canWrite`) lets someone who can't edit still start, reply to and
resolve comments, over sync and through the REST comment routes. Comments are always
posted as `user`: the server refuses comment edits that claim another author.

**Without `authorize`, everyone can read and write everything.** That is fine for the
local dev setup and nowhere else.
