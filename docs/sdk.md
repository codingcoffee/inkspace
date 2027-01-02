# Using the SDK

This guide covers embedding inkspace in your own app: what you can turn on and off, how to
drive the canvas from code, comments as your app's users, plugging in your own AI, and
running the server with your settings in code. For the record format see
[data-model.md](data-model.md). For agents, REST and MCP see [agents.md](agents.md). To
store and sync boards without the Bun server, see [sync-protocol.md](sync-protocol.md).

Every option is also documented in the TypeScript types, so your editor's autocomplete
shows the same notes.

- [Install](#install)
- [Mount a board](#mount-a-board)
- [Options](#options)
- [The built-in UI](#the-built-in-ui)
- [Tools](#tools)
- [Pages](#pages)
- [Import and export](#import-and-export)
- [Comments as your users](#comments-as-your-users)
- [Driving the canvas from code](#driving-the-canvas-from-code)
- [Events and reactive state](#events-and-reactive-state)
- [Connection and saving](#connection-and-saving)
- [Extending the UI](#extending-the-ui)
- [Custom shapes](#custom-shapes)
- [AI: the built-in panel or your own](#ai-the-built-in-panel-or-your-own)
- [The server, configured in code](#the-server-configured-in-code)
- [Frameworks](#frameworks)

## Install

```sh
bun add @inkspace/core yjs y-protocols   # or npm, pnpm, yarn
```

`yjs` and `y-protocols` are peer dependencies, so an app that already uses Yjs shares
one copy with inkspace. Two copies of Yjs in one page break collaboration. npm, pnpm
and Bun install peers automatically; listing them yourself pins the versions.

## Mount a board

```ts
import { createInkspace } from '@inkspace/core'

const inkspace = createInkspace(document.getElementById('board')!, {
  user: { id: currentUser.id, name: currentUser.name },
  sync: { url: 'wss://example.com/sync', docId: 'roadmap' }, // leave out for a local-only board
})

inkspace.editor // the Editor: everything you can do in code
inkspace.ui // the built-in UI (null with ui: false)
inkspace.provider // the live connection (null without sync)
inkspace.destroy() // unmount and disconnect
```

The container needs a size; inkspace fills it.

## Options

`createInkspace(container, options)` takes:

| Option | Default | |
| --- | --- | --- |
| `user` | random name and color | `{ id, name, color }` of the person using the board: shown on their cursor and as the author of their comments. |
| `sync` | none | `{ url, docId, params? }` to collaborate live through an inkspace server (`@inkspace/server`, or your own: see [sync-protocol.md](sync-protocol.md)). `params` adds query parameters to the connection, such as an auth token. |
| `ui` | `true` | `false` mounts a bare canvas; an object configures the parts ([below](#the-built-in-ui)). |
| `tools` | every tool | The tools people can use ([Tools](#tools)). |
| `pages` | `true` | `false` for single-page boards ([Pages](#pages)). |
| `readOnly` | `false` | View only. Can change later: `editor.readOnly.set(true)`. |
| `canComment` | `!readOnly` | May add comments. `readOnly: true, canComment: true` is a "can view and comment" user ([Comments](#comments-as-your-users)). |
| `comments` | in the board | A `CommentsAdapter` to keep comments in your own backend ([Comments](#comments-as-your-users)). |
| `theme` | `'light'` | `'light'`, `'dark'`, `'paper'`, `'midnight'`, `'system'` (follows the OS) or your own theme object. |
| `rememberTheme` | `'inkspace:theme'` | localStorage key for the theme people pick in the menu; `false` turns it off. |
| `rememberView` | `'inkspace:view:<docId>'` with `sync`, else off | localStorage key for where this person left the board (page, position, zoom), which reopens there. The first visit fits the content. Without `sync`, pass a key per board and mount once the document has loaded. `false` turns it off. |
| `shapes` | none | Extra or replacement shape types ([Custom shapes](#custom-shapes)). |
| `uploadFile` | embed as data URLs | `(file) => Promise<url>`: upload pasted and dropped files to your storage. |
| `linkIcons` | `true` (`https://www.iconaut.xyz`) | The site's icon on the card that shows a link's address ([Link cards](#link-cards)). The base URL of your own iconaut server, a function to get icons elsewhere, or `false` for no icon. |
| `camera` | the remembered view, else origin at 100% | Initial `{ x, y, z }`. Wins over `rememberView`. |
| `wheel` | `'pan'` | What the mouse wheel does without modifiers: `'pan'` or `'zoom'`. |
| `showGrid`, `gridSize` | `true`, `24` | The dotted grid. |
| `injectStyles` | `true` | Add inkspace's CSS to the page (or shadow root). Turn off if you ship the CSS yourself: `INKSPACE_CSS`, `INKSPACE_UI_CSS` and `INKSPACE_FONT_CSS` (the built-in fonts, which must go in the document, not a shadow root). |
| `store`, `doc`, `awareness` | new | Bring your own `InkspaceStore`, `Y.Doc` or Yjs awareness, e.g. to use another Yjs provider. |

### Link cards

Hovering a link on the board shows a card with the site's icon, the address (click it to open) and a
copy button. The icon comes from [iconaut](https://www.iconaut.xyz), a free, open-source icon service:
when a card opens, that person's browser asks it for the icon, which tells it the link's domain
(`github.com`), never the rest of the address or the text. Domains that can't be public, such as
`localhost`, IP addresses and `.internal` or `.local` names, are never sent.

If your boards link to sites whose names are themselves private, run your own
iconaut and point to it, or turn icons off:

```ts
createInkspace(el, { linkIcons: 'https://icons.example.com' }) // your iconaut's base URL
createInkspace(el, { linkIcons: false }) // no icons

// Another service, or a choice per domain
createInkspace(el, {
  linkIcons: (domain, { dark }) =>
    domain.endsWith('.corp.example.com') ? null // no icon
    : `https://favicons.example.com/${domain}?theme=${dark ? 'dark' : 'light'}`,
})
```

With a Content-Security-Policy, allow `https://www.iconaut.xyz` (or your own server) in `img-src`.
An icon appears once it has loaded. If the service is down, the card shows the address alone.

## The built-in UI

Each part can be turned off with `false`:

```ts
createInkspace(el, {
  ui: {
    toolbar: true, // the bottom tool bar, or your own list of buttons (see Tools)
    stylePanel: true, // colors, fill, stroke, font… for the selection
    menu: true, // top-left menu, page switcher, undo/redo
    zoom: true, // zoom buttons (and the minimap toggle)
    minimap: false, // show the minimap initially
    presence: true, // avatars of people on the board
    contextMenu: true, // right-click menu
    importExport: true, // see Import and export
    comments: true, // pins, threads, sidebar; or { onComment } (see Comments)
    ai: undefined, // the AI panel: { adapter, … } to turn it on (see AI)
    menuItems: () => [], // extra main-menu entries
    themeMenu: true, // the Theme submenu; turn it off when your app has its own theme switch
  },
})
```

With `themeMenu: false`, inkspace also stops restoring the theme people picked before
(`rememberTheme` defaults to off), so your app's theme applies. Set the theme yourself
with `editor.setTheme('dark')`.

Shapes with text have four font styles. Three are built into `@inkspace/core` (all SIL
Open Font License), so boards look the same on every machine; "hand" is the default, doc
cards included:

| Style | Typeface |
| --- | --- |
| `hand` | Virgil |
| `sans` (also the UI) | Space Grotesk |
| `mono` | Iosevka |
| `serif` | the machine's own: Iowan Old Style, Charter, Georgia… |

They cover Latin text; other scripts use the machine's fonts. Use another typeface by
setting a CSS variable such as `--inkspace-font-hand`, or `fonts.hand` in a theme object.

With `ui: false` you get only the canvas, and build any UI you like on the
[Editor API](#driving-the-canvas-from-code).

## Tools

Choose the tools people can use:

```ts
createInkspace(el, { tools: ['draw', 'highlighter', 'eraser', 'sticky', 'arrow', 'text'] })
```

Select and hand are always available. A tool that's turned off disappears from the
toolbar, the shapes menu and the shortcuts list. Its key does nothing and
`editor.setTool()` ignores it. With `text` off, double-clicking the canvas no longer
starts a text box. Shapes can still be created in code, by paste and by agents.

Built-in tools: `select`, `hand`, `draw`, `highlighter`, `eraser`, `arrow`, `line`, `text`,
`sticky`, `doc`, `rect`, `ellipse`, `diamond`, `triangle`, `hexagon`, `cylinder`, `node`,
`frame`, `laser`, `comment`.

Change them later with `editor.setEnabledTools(['draw', 'sticky'])`, or `null` for all.
Check one with `editor.isToolEnabled('draw')`.

You can also pass your own toolbar. Without `tools`, the built-in tools you leave off the
list are turned off too:

```ts
import { createInkspace, DEFAULT_TOOLBAR } from '@inkspace/core'

createInkspace(el, {
  ui: {
    toolbar: [
      ...DEFAULT_TOOLBAR.filter((b) => ['select', 'draw', 'sticky'].includes(b.id)),
      { id: 'stamp', label: 'Approve', icon: '<svg …/>', onSelect: (editor) => stampSelection(editor) },
    ],
  },
})
```

A button has `id`, `label`, `icon` (SVG markup), an optional `kbd` hint, and either
`tool` (a tool to activate) or `onSelect(editor, button)`. `inShapeMenu: true` puts it in
the shapes menu instead of the bar.

Turning comments off (`ui.comments: false`) also turns off the comment tool.

## Pages

```ts
createInkspace(el, { pages: false })
```

A single-page board has no page switcher. `editor.createPage()` returns `null`, and an
agent's `createPage` op is rejected with an error the model can read. A document that
already has several pages opens on its first page.

With pages on, use `editor.createPage(name)`, `editor.setPage(id)`, `editor.pageId` and
`editor.store.getPages()`.

## Import and export

```ts
createInkspace(el, { ui: { importExport: false } })
```

This removes the import / export button, its shortcuts (⌘O, ⇧⌘E), the Export and Import
menu entries, and "Export selection" in the context menu. Pasting and dropping images,
text and files onto the canvas still work. They're part of editing, not import.

Exports are available in code either way:

```ts
const svg = await editor.exportSvg({ ids, padding: 16 })
const png = await editor.exportPng({ ids, scale: 2 })
const md = editor.agent.markdown() // the page as markdown
const json = editor.agent.json() // shapes, connections and comments as JSON
```

## Comments as your users

Comments are written as the board's `user`, so pass your app's signed-in user:

```ts
const inkspace = createInkspace(el, {
  user: { id: me.id, name: me.displayName },
  ui: {
    comments: {
      // After this person posts a thread or reply: notify people, sync to your app…
      onComment: ({ kind, thread, message, mentions }) => notify(mentions, thread.id, message.body),
    },
  },
})
```

`mentions` lists the `@names` in the message.

From code:

```ts
const thread = editor.addComment({ kind: 'shape', shapeId, dx: 0, dy: 0 }, 'Can we cache this?')
editor.replyToComment(thread.id, 'Yes, see the Redis box.')
```

An anchor is one of:
- `{ kind: 'point', pageId, x, y }`
- `{ kind: 'shape', shapeId, dx, dy }`, which follows the shape when it moves
- `{ kind: 'region', pageId, x, y, w, h }`

To comment as someone else, such as a bot or an integration, use an op with an author:

```ts
editor.agent.apply([{ op: 'comment', anchor, body: 'Build failed on main' }], { author: { id: 'ci', name: 'CI' } })
```

### Who can comment

`readOnly` and `canComment` are separate. A "can view and comment" user sees the board,
gets a toolbar with only select, hand, laser and comment, and can post, reply, resolve
and move threads:

```ts
createInkspace(el, { readOnly: true, canComment: true, user, sync })
```

With `@inkspace/server`, the server decides: return `canComment: true` with
`canWrite: false` from `authorize`, and every client gets the role in its session (the
banner reads "View and comment"). The server enforces it:

- Everyone posts as themselves. A comment message must carry the signed-in user's id
  and name, or the server refuses the edit. Nobody can post as someone else or edit
  someone else's message.
- People who can only comment can change nothing but comments, and can delete only their
  own messages (and threads where every message is theirs).
- Editors can also resolve, move and delete anyone's thread or message.

When you sign people in, the editor takes their id and name from the server's session,
so comments and cursors match what the server checks.

### Keeping comments in your own backend

By default, comments are part of the board document and sync with it. To keep them in
your app's database instead, for permissions, notifications, search or retention,
pass a `CommentsAdapter`:

```ts
import type { CommentsAdapter } from '@inkspace/core'

const comments: CommentsAdapter = {
  list: () => api.get(`/boards/${id}/comments`),
  create: (thread) => api.post(`/boards/${id}/comments`, thread),
  update: (thread, change) => api.patch(`/boards/${id}/comments/${thread.id}`, change),
  delete: (threadId) => api.delete(`/boards/${id}/comments/${threadId}`),
  // Optional: push changes made elsewhere (your WebSocket, polling…).
  subscribe: (onThreads) => api.watch(`/boards/${id}/comments`, onThreads),
}

createInkspace(el, { comments, user, sync })
```

- `update` receives the whole thread as it now is, plus `change`, which says what
  happened: `{ kind: 'reply', message }`, `{ kind: 'edit', messageId, body, editedAt }`,
  `{ kind: 'delete-message', messageId }`, `{ kind: 'resolve', resolved }` or
  `{ kind: 'move', anchor }`. Apply the change on your server if several people may edit
  a thread at once.
- Writes show at once. If one throws or rejects, the UI shows the error and reloads the
  list. Return a thread from `create` or `update` to replace the local copy, for
  example with ids your server assigned.
- Methods may be synchronous or return promises.
- When someone deletes a shape that has comments, its threads become point comments
  where the shape was, through `update` with `{ kind: 'move' }`.
- The pins, sidebar, `editor.addComment()`, agent `comment` ops and the AI's view of the
  board all use the adapter. Read threads with `editor.comments.getThreads()`.
- Optional `canDelete(thread, message?)` hides delete buttons your backend would refuse.
  It gets the message for a message's button, and no message for the button that
  deletes the whole thread. It can only hide buttons: people never get more than their
  role allows (editors may delete anything, commenters only their own).

Your backend decides who may do what. The board's server never sees these comments.

## Driving the canvas from code

Shapes:

```ts
const s = editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **world**' })
editor.updateShape(s.id, { props: { color: 'blue' } })
editor.deleteShapes([s.id])
editor.getPageShapes() // shapes on the current page
editor.getShape(id)
```

Batches of operations: the same format agents use, validated, applied all or nothing.
Temporary ids such as `$api` can be referred to within the batch:

```ts
const res = editor.agent.apply([
  { op: 'create', shape: { id: '$api', type: 'rect', text: 'API' } },
  { op: 'create', shape: { id: '$db', type: 'node', props: { icon: 'db' }, text: 'Postgres' } },
  { op: 'connect', from: '$api', to: '$db', label: 'reads' },
  { op: 'layout', ids: ['$api', '$db'], algorithm: 'layered', direction: 'LR' },
])
res.errors // [] when it worked
res.ids.$api // the real id
```

[agents.md](agents.md#operations) lists every op.

More:
- **Selection:** `select(ids)`, `selectAll()`, `selectedIds`
- **Camera:** `zoomToFit()`, `zoomToSelection()`, `centerOn(point)`, `setCamera({ x, y, z })`
- **History:** `undo()`, `redo()`, and `beginUndoGroup()`, which returns a function that ends the group
- **Diagrams:** `agent.importMermaid(source)` and `agent.layout(ids, { algorithm })`
- **Styles:** `setStyle(prop, value)` for the selection
- **Arranging:** `group()`, `ungroup()`, `align(how)`, `distribute(axis)`, `bringToFront()`
- **Text:** `startEditing(id)`

## Events and reactive state

```ts
const off = editor.on('selection-change', (ids) => console.log(ids))
off()
```

| Event | Payload |
| --- | --- |
| `change` | What changed in the document (local and remote) |
| `selection-change` | Selected ids |
| `tool-change` | Tool id |
| `page-change` | Page id |
| `edit-start` / `edit-end` | Id of the shape whose text is being edited |
| `context-menu` | `{ point, screen, ids }` |
| `comment-request` | `{ anchor, screen }`: someone started a comment (handle it yourself with `ui.comments: false`) |
| `dispose` | |

State is exposed as signals you can read and watch:
- `editor.selectedIds`
- `editor.tool`
- `editor.camera`
- `editor.pageId`
- `editor.readOnly`
- `editor.canComment`
- `editor.editingId`
- `editor.themeName`

```ts
import { effect } from '@inkspace/core'

editor.selectedIds.get() // current value
const stop = effect(() => updateToolbar(editor.tool.get())) // re-runs on change
```

React, Vue and Svelte wrap these (`useValue`, `fromSignal`).

## Connection and saving

With `sync`, `inkspace.provider` is the live connection:

| Signal | |
| --- | --- |
| `provider.status` | `'connecting'`, `'connected'` or `'disconnected'`. |
| `provider.synced` | True once the board has loaded from the server. |
| `provider.saved` | True when the server has confirmed that every edit made here is stored. It turns false on each local edit, and stays false while offline. |
| `provider.session` | What the server said about this connection: `{ readOnly, canComment, user }`. |

```ts
const { provider } = createInkspace(el, { sync: { url, docId } })
provider!.saved.subscribe((saved) => (badge.textContent = saved ? 'Saved' : 'Saving…'))
window.addEventListener('beforeunload', (e) => {
  if (!provider!.saved.peek()) e.preventDefault() // unsaved edits
})
await provider!.whenSynced()
await provider!.whenSaved()
```

The same events are available with `provider.on('saved' | 'synced' | 'status' | 'session'
| 'auth-denied', fn)`. `saved` needs a server that confirms writes: `@inkspace/server`
does, and so do the [example servers](sync-protocol.md#example-servers).

## Extending the UI

```ts
const ui = inkspace.ui!
ui.addAction({ id: 'share', label: 'Share', icon: shareSvg, onClick: () => openShareDialog() }) // top-right button
ui.extendContextMenu((editor, ids) => (ids.length ? [{ label: 'Send to Jira', run: () => sendToJira(ids) }] : []))
ui.toast('Saved')
ui.openPanel({ id: 'details', title: 'Details', el: myElement }) // right side panel
```

Keyboard shortcuts: push a `Shortcut` onto `editor.shortcuts`. Its `match(e)` and
`run(editor)` fire only while the canvas has focus.

## Custom shapes

A shape type is a `ShapeUtil`: how to draw it, plus optional geometry rules.

```ts
import { createInkspace, defineShape } from '@inkspace/core'

const ticket = defineShape({
  type: 'ticket',
  mount(el, shape) {
    el.innerHTML = '<div class="ticket"><b></b><span></span></div>'
  },
  update(el, shape) {
    el.querySelector('b')!.textContent = String(shape.props.key ?? '')
    el.querySelector('span')!.textContent = String(shape.props.title ?? '')
  },
})

const inkspace = createInkspace(el, { shapes: [ticket] })
inkspace.editor.createShape({ type: 'ticket', x: 0, y: 0, w: 220, h: 90, props: { key: 'NAP-42', title: 'Offline mode' } })
```

Optional parts:
- `canBind`: whether arrows attach to it
- `canResize`, `canRotate`, `lockAspect`, `onResize`
- `getOutline`: the outline used for hit-testing
- `canEditText` and `getTextHost`: markdown text editing inside the shape

Framework components work too: `defineReactShape({ type, component })` passes the
component `{ shape, editor, selected, zoom }`. Vue has `defineVueShape` and Svelte has
`defineSvelteShape`.

## AI: the built-in panel or your own

**Turn the panel on** by giving it an adapter. Leave `ui.ai` out and there's no panel:

```ts
import { createInkspace, httpAdapter } from '@inkspace/core'

createInkspace(el, {
  ui: {
    ai: {
      adapter: httpAdapter({ url: '/api/ai', headers: { authorization: `Bearer ${token}` } }),
      docId: 'roadmap', // checked by the server's authorize hook
      name: 'Copilot', // shown as the assistant's name and on its shapes
      suggestions: ['Draw our deploy pipeline'],
      attachments: true, // files and images in prompts
      pickers: true, // model and thinking-level pickers, when the server offers a choice
      history: undefined, // a ConversationStore for your backend; default IndexedDB; false keeps none
    },
  },
})
```

**Talk to your own backend** with an `AIAdapter`. It streams one model turn, and inkspace
runs the tool calls in the browser:

```ts
const adapter: AIAdapter = {
  async status() {
    return { enabled: true, model: 'my-model' }
  },
  async *stream({ messages, signal }) {
    // Send messages (inkspace's block format) plus AI_TOOLS and AI_SYSTEM_PROMPT to your model, then yield:
    //   { type: 'text', text }        reply text as it arrives
    //   { type: 'thinking', text }    reasoning (optional, display only)
    //   { type: 'tool', id, name }    a tool call has started
    //   { type: 'tool-input', id, json }   its JSON input so far (optional, for live progress)
    //   { type: 'message', message, stopReason }   the complete assistant turn, last
  },
}
```

**Use your app's own AI chat instead of the panel.** Give your model the canvas and the
tools, then apply what it returns:

```ts
import { AI_TOOLS, AI_SYSTEM_PROMPT } from '@inkspace/core'

const context = editor.agent.context({ region: editor.getViewportPageBounds() }) // what's on screen, as compact text
// or { ids: editor.selectedIds.get() } for the selection, or no options for the whole page
// … call your model with AI_SYSTEM_PROMPT, AI_TOOLS and `context` …
const result = editor.agent.apply(opsFromModel) // edits appear live for everyone
```

Edits from `editor.agent.apply` appear live for everyone. Wrap a run in
`const end = editor.beginUndoGroup(); …; end()` to undo it in one step. `AIAgent` is the
loop the panel uses, if you'd rather reuse it with your own UI:

```ts
import { AIAgent } from '@inkspace/core'

const agent = new AIAgent(editor, adapter, { name: 'Copilot', docId: 'roadmap' })
await agent.run('Turn this into a sequence diagram', (event) => render(event), abortSignal)
```

Agents outside the browser use REST or MCP ([agents.md](agents.md)).

## The server, configured in code

> **On a Go backend?** Use the [Go package](../go/README.md) instead of the Bun server.
> It mounts in your existing HTTP server, with your own login and database.

The `inkspace-server` CLI reads environment variables. When you embed the server, pass
everything in code instead:

```ts
import { createInkspaceServer, createAIRoute, anthropicProvider, openAICompatibleProvider, storageFromUrl } from '@inkspace/server'
import { createMcpRoute } from '@inkspace/mcp'

import Anthropic from '@anthropic-ai/sdk'

const ai = useClaude
  ? anthropicProvider({ client: new Anthropic({ apiKey: secrets.anthropic }), model: 'claude-opus-5-5', effort: 'medium' })
  : openAICompatibleProvider({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: secrets.openrouter, model: 'provider/model-name' })

const inkspace = await createInkspaceServer({
  storage: storageFromUrl(config.databaseUrl), // SQLite path or postgres://…
  authorize: async (req, docId) => {
    const user = await sessionUser(req)
    if (!user) return null
    const role = await roleOn(user, docId) // 'edit' | 'comment' | 'view'
    return { user: { id: user.id, name: user.name }, canRead: true, canWrite: role === 'edit', canComment: role !== 'view' }
  },
  allowedHosts: ['inkspace.example.com'],
  cors: { origins: ['https://app.example.com'] },
  routes: [
    createAIRoute({
      provider: ai,
      models: ['claude-opus-5-5', 'claude-sonnet-5-5'], // what people may pick in the panel
      instructions: 'Use our brand colors: blue for services, green for data.',
    }),
    createMcpRoute(), // optional: agents over MCP
  ],
})

Bun.serve({ port: 8787, fetch: inkspace.fetch, websocket: inkspace.websocket })
```

- `openAICompatibleProvider` works with any OpenAI-compatible API, such as OpenAI,
  OpenRouter, Groq, vLLM, Ollama or LiteLLM. Its options are `baseUrl`, `apiKey`, `model`,
  `maxTokens`, `headers` and `reasoningEffort`.
- `anthropicProvider` options are `client` (your own `Anthropic` client), `model`, `effort`
  and `maxTokens`. Without a client, it uses the Anthropic SDK's usual credentials.
- **Your own provider:** implement `AIProvider`, whose `streamTurn` sends the events
  listed above.
- **The API key stays on the server.** Requests to `/api/ai` pass through `authorize`,
  and only people who can write to the document can use it.

> Without `authorize`, anyone who can reach the server can read and write every document.
> Always set it before deploying.

## Frameworks

Every framework adapter takes the same options as `createInkspace`.

| | |
| --- | --- |
| React | `<Inkspace {...options} onMount={(n) => …}>`, `useEditor()`, `useValue(signal)`, `defineReactShape` |
| Vue | `<Inkspace :options="options" @mount="…">`, `useEditor()`, `useValue(signal)`, `defineVueShape` |
| Svelte 5 | `<Inkspace {options} onmount={…}>`, `getEditor()`, `fromSignal(signal)`, `defineSvelteShape` |
| Web component | `<inkspace-canvas server doc user-name theme>`, plus an `options` property for the rest |

```tsx
<Inkspace user={{ id: me.id, name: me.name }} tools={['draw', 'sticky']} pages={false} ui={{ importExport: false }} />
```
