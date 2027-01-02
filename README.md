<p align="center">
  <img src="docs/assets/logo.svg" width="80" alt="inkspace" />
</p>

<h1 align="center">inkspace</h1>

<p align="center">
  ✏️🧠🤝 An infinite canvas SDK you embed in your own app. People sketch, draw
  architecture diagrams and write markdown docs together, and AI agents edit the
  same board through plain JSON operations.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-brightgreen" alt="MIT license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/Bun-1.4%2B-000000?logo=bun&logoColor=white" alt="Bun 1.4+" /></a>
  <a href="#use-it"><img src="https://img.shields.io/badge/React-%E2%9C%93-61DAFB?logo=react&logoColor=black" alt="React" /></a>
  <a href="#use-it"><img src="https://img.shields.io/badge/Vue-%E2%9C%93-4FC08D?logo=vuedotjs&logoColor=white" alt="Vue" /></a>
  <a href="#use-it"><img src="https://img.shields.io/badge/Svelte-%E2%9C%93-FF3E00?logo=svelte&logoColor=white" alt="Svelte" /></a>
  <a href="#use-it"><img src="https://img.shields.io/badge/Web_Component-%E2%9C%93-29ABE2?logo=webcomponentsdotorg&logoColor=white" alt="Web component" /></a>
  <a href="docs/data-model.md"><img src="https://img.shields.io/badge/multiplayer-Yjs_CRDT-orange" alt="Yjs CRDT" /></a>
  <a href="#run-the-server"><img src="https://img.shields.io/badge/storage-SQLite_%7C_Postgres-4169E1?logo=postgresql&logoColor=white" alt="SQLite or Postgres" /></a>
  <a href="docs/agents.md"><img src="https://img.shields.io/badge/AI-MCP_%C2%B7_REST_%C2%B7_panel-8A2BE2" alt="MCP, REST and AI panel" /></a>
</p>

<p align="center">
  <b><a href="#quickstart">Quickstart</a></b> &middot;
  <a href="#features">Features</a> &middot;
  <a href="#screenshots">Screenshots</a> &middot;
  <a href="#use-it">Use it</a> &middot;
  <a href="#ai-and-agents">AI and agents</a> &middot;
  <a href="docs/sdk.md">SDK guide</a> &middot;
  <a href="docs/agents.md">Agent guide</a> &middot;
  <a href="docs/data-model.md">Data model</a>
</p>

<img width="100%" alt="An inkspace board with an architecture diagram, sticky notes, a checklist doc card and a comment" src="docs/assets/screenshot.png" />

---

## Why inkspace

- **It's an SDK, not an app.** Mount it in any page and keep your own auth, storage and UI around it.
- **Built for people and agents together.** Everything on the board is plain JSON and markdown, so an AI can read and change it as easily as a person can.
- **Your data stays queryable.** Boards live in SQLite or Postgres, and every shape and comment is also kept as a readable row.

## Features

- **Fluid canvas:** shapes, bound arrows, freehand, stickies, frames, infrastructure icons, a hand-drawn sketch style, snapping, and the usual shortcuts (V, R, A, T, ⌘Z…).
- **Any framework:** a plain-DOM core with thin wrappers for React, Vue and Svelte, plus a `<inkspace-canvas>` web component and a `<script>` bundle.
- **Live multiplayer:** a Yjs CRDT with shared cursors, selections and text carets. It works offline and catches up later, and each person's undo covers only their own edits.
- **Markdown-first docs:** doc cards, stickies and labels are stored as GitHub Flavored Markdown: tables, task lists, footnotes, alerts and safe inline HTML render the way GitHub renders them. Docs are edited as rich text: markers like `**` and `#` show only on the line you're typing in, and tables edit as a grid (Tab between cells, add or delete rows and columns, or the whole table). A floating bar has buttons for headings, bold, italic, highlight, links, lists, quotes, code blocks and tables. A Rich / Markdown switch on the bar, or <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>/</kbd>, swaps to raw markdown.
- **Syntax highlighting:** fenced code blocks are coloured for about 50 languages. The highlighter and each language load only when a board first shows code in that language.
- **Comments:** pinned to a point, a shape or a region, with replies and resolve.
- **Import and export:** PNG, SVG, Markdown, Mermaid and inkspace JSON, from the canvas button or `⇧⌘E`. Import (`⌘O`) or drop images, Markdown, Mermaid, CSV and JSON files.
- **AI panel:** pick a model and thinking level, attach images, PDFs and text files, watch the model think and type docs straight onto the board, and undo a whole run in one step.
- **Agent APIs:** an MCP server, a REST ops API, Mermaid import/export and auto-layout. Agents never need to choose coordinates.
- **Themes:** light, dark, paper, midnight or your own, remembered per user.

## Screenshots

<table>
  <tr>
    <th width="33%">Light</th>
    <th width="33%">Dark</th>
    <th width="33%">AI panel</th>
  </tr>
  <tr>
    <td><a href="docs/assets/screenshot.png"><img width="100%" alt="The board in the light theme" src="docs/assets/screenshot.png" /></a></td>
    <td><a href="docs/assets/screenshot-dark.png"><img width="100%" alt="The board in the dark theme" src="docs/assets/screenshot-dark.png" /></a></td>
    <td><a href="docs/assets/screenshot-ai.png"><img width="100%" alt="The AI panel after writing a runbook doc onto the board" src="docs/assets/screenshot-ai.png" /></a></td>
  </tr>
</table>

## Tech stack

| Layer | Technology |
| --- | --- |
| Canvas | Plain DOM + SVG, our own signals, geometry and layout |
| Text | Our own markdown parser, renderer and editor (no ProseMirror) |
| Multiplayer | [Yjs](https://yjs.dev) CRDT over WebSockets, with awareness for cursors |
| Frameworks | [React](https://react.dev), [Vue](https://vuejs.org), [Svelte 5](https://svelte.dev), custom elements |
| Server | [Bun](https://bun.sh): `Bun.serve`, `bun:sqlite`, `Bun.sql` for Postgres |
| AI | Claude, or any OpenAI-compatible API with tool calling; [MCP](https://modelcontextprotocol.io) |
| Dev | [Vite](https://vite.dev) site and playground, `bun test`, TypeScript strict |

## Quickstart

### Prerequisites

- Docker or Podman with Compose, **or** [Bun](https://bun.sh) 1.4+

### With containers

```sh
cp .env.example .env    # optional: configure an AI provider for the AI panel
docker compose up
```

<http://localhost:8000> opens the whole site: the landing page at `/`, the docs at `/docs/`
and the playground at `/playground/`, where the same board opens in React, Vue, Svelte,
plain HTML and the web component. Open two of them side by side to watch live sync.

Everything reloads live as you edit anything under `packages/`, `website/` or `docs/`. Boards
are stored in SQLite in `data/sqlite/` (Postgres: `data/postgres/`). To use Postgres instead, set the `INKSPACE_DB_URL`
line from `.env.example`, then:

```sh
docker compose --profile postgres up
```

### With Bun

```sh
bun install
bun run dev         # site and playground on :8000, inkspace server on :8787
bun test
bun run typecheck
```

## Packages

| Package | What it is |
| --- | --- |
| `@inkspace/core` | Editor, shapes, UI, markdown editor, sync client, ops API, layout, AI panel |
| `@inkspace/react` | `<Inkspace>`, `useEditor`, `useValue`, `defineReactShape` |
| `@inkspace/vue` | `<Inkspace>`, `useEditor`, `useValue`, `defineVueShape` |
| `@inkspace/svelte` | `<Inkspace>`, `getEditor`, `fromSignal`, `defineSvelteShape` |
| `@inkspace/element` | `<inkspace-canvas>` web component and `inkspace.iife.js` |
| `@inkspace/server` | Bun server: WebSocket sync, REST, SQLite/Postgres storage, AI proxy |
| `@inkspace/mcp` | MCP server (stdio or HTTP) for Claude and other agents |
| [`github.com/codingcoffee/inkspace/go`](go) | Sync server for Go backends: mounts in your router, your auth, your database |

Install with `npm install @inkspace/core yjs y-protocols` (or Bun, pnpm, yarn). Yjs is a
peer dependency, so an app that already uses it shares one copy.

## Use it

Plain JavaScript:

```ts
import { createInkspace } from '@inkspace/core'

const inkspace = createInkspace(document.getElementById('board')!, {
  user: { name: 'Ada' },
  sync: { url: '/sync', docId: 'roadmap' }, // leave out for a local-only board
})

inkspace.editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **world**' })
```

React:

```tsx
import { Inkspace, useEditor, useValue } from '@inkspace/react'

function SelectionCount() {
  const editor = useEditor()
  const ids = useValue(editor.selectedIds)
  return <span>{ids.length} selected</span>
}

export const Board = () => (
  <Inkspace sync={{ url: '/sync', docId: 'roadmap' }}>
    <SelectionCount />
  </Inkspace>
)
```

Vue:

```vue
<script setup lang="ts">
import { Inkspace } from '@inkspace/vue'
const options = { sync: { url: '/sync', docId: 'roadmap' } }
</script>

<template>
  <Inkspace :options="options" @mount="(n) => console.log(n.editor)" />
</template>
```

Svelte 5:

```svelte
<script lang="ts">
  import { Inkspace } from '@inkspace/svelte'
</script>

<Inkspace options={{ sync: { url: '/sync', docId: 'roadmap' } }} />
```

HTML, no build step:

```html
<script src="inkspace.iife.js"></script>
<inkspace-canvas server="/sync" doc="roadmap" user-name="Ada" theme="system"></inkspace-canvas>
```

Options you will likely want:

- `theme`: `'light' | 'dark' | 'paper' | 'midnight' | 'system'`, or your own theme object.
- `rememberTheme`: the theme a user picks in the menu is saved in localStorage (key `'inkspace:theme'`) and wins over `theme` on the next visit. Pass another key, or `false` to turn it off.
- `rememberView`: a synced board reopens where each person left it (page, position and zoom, saved in localStorage). Pass your own key to use it without `sync`, or `false` to turn it off.
- `readOnly`
- `ui`: `false` for a bare canvas, or an object that turns off parts such as `toolbar`,
  `menu`, `minimap`, `comments`, `importExport` or `ai`.
- `tools`: the tools people can use, e.g. `['draw', 'sticky', 'arrow']`.
- `pages: false`: single-page boards, with no page switcher.
- `shapes`: your own shape types, written as plain DOM or as React/Vue/Svelte components.
- `linkIcons`: hovering a link shows its address with the site's icon, from [iconaut](https://www.iconaut.xyz), which is sent the link's domain. Pass the base URL of your own iconaut server, a function to get icons elsewhere, or `false` for no icon.
- `uploadFile(file) → url`: by default pasted images are embedded as data URLs.

The [SDK guide](docs/sdk.md) covers every option, plus the Editor API, events, comments as
your app's users, custom shapes, your own AI adapter or chat, and configuring the server in
code.

You don't need the Bun server. On a Go backend, the [Go package](go) adds live sync to
your existing HTTP server, with your login and your database. For anything else,
[Without the Bun server](docs/sync-protocol.md) covers saving boards to your own backend,
the WebSocket wire protocol, and dependency-free example sync servers in Python, Rust and
Node ([`examples/sync-server/`](examples/sync-server)).

## Run the server

```ts
import { createInkspaceServer, storageFromUrl } from '@inkspace/server'

const inkspace = await createInkspaceServer({
  storage: storageFromUrl(process.env.INKSPACE_DB_URL), // SQLite path or postgres://…
  authorize: async (req, docId) => {
    const user = await yourSession(req)
    return user ? { user, canRead: true, canWrite: true } : null
  },
})

Bun.serve({ port: 8787, fetch: inkspace.fetch, websocket: inkspace.websocket })
```

> Without `authorize`, anyone who can reach the server can read and write every
> document. That's what the dev setup uses. Always provide your own before deploying.

Or use the CLI, which is configured with these environment variables:

| Variable | Default | |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | |
| `INKSPACE_DB_URL` | `data/inkspace.db` | SQLite file path or `postgres://…` |
| `INKSPACE_CORS_ORIGINS` | none | comma-separated origins allowed cross-origin |
| `INKSPACE_STATIC_DIR` | none | serve a built front-end too |
| `INKSPACE_ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` | host names the server answers to; list your domain when serving it publicly |
| `INKSPACE_AI_PROVIDER` | `openai` if `OPENAI_BASE_URL`/`OPENAI_API_KEY` is set, else `anthropic` | AI panel provider: `openai` means any OpenAI-compatible API |
| `INKSPACE_AI_MODEL` | `claude-opus-5-5` for `anthropic`; required for `openai` | |
| `OPENAI_BASE_URL` / `OPENAI_API_KEY` | `https://api.openai.com/v1` / none | for `openai`, e.g. OpenRouter, Groq, vLLM, Ollama |
| `ANTHROPIC_API_KEY` | none | for `anthropic` |
| `INKSPACE_AI_MAX_TOKENS` | provider default | output cap per model turn |
| `INKSPACE_AI_MODELS` | the provider's model list | models people can pick in the AI panel (comma separated) |
| `INKSPACE_AI_REASONING_EFFORT` | on | `off` if an OpenAI-compatible API rejects `reasoning_effort` |

```sh
bun packages/server/src/cli.ts
```

The `Containerfile` builds a production image (non-root, about 250 MB) that serves
the site and playground, sync, REST and MCP on port 8000:

```sh
docker build -t inkspace -f Containerfile .
docker run -p 127.0.0.1:8000:8000 -v inkspace-data:/data inkspace
```

The CLI server has no access control of its own. That's why it only answers requests
addressed to `localhost` by default, which also blocks DNS-rebinding attacks from web
pages. To serve it under a domain, put it behind your own auth and set
`INKSPACE_ALLOWED_HOSTS=inkspace.example.com`.

## AI and agents

- **The AI panel** opens with `⌘J` or from **Ask AI** in the context menu. The model reads
  your selection or the visible area, then draws, writes and lays out real shapes. A
  whole run undoes in one step. You can attach images, PDFs and text files, pick the model
  and thinking level under the message box, and reopen earlier conversations from the
  switcher at the top of the panel. The model's thinking streams live, and long text is
  typed straight into a doc card.

  It works with any OpenAI-compatible API whose model supports tool calling. Set
  `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `INKSPACE_AI_MODEL` in `.env`.

  For Claude instead, run `ant auth login`, or set `ANTHROPIC_API_KEY`.
  With `ant auth login`, also set `INKSPACE_AI_ENABLED=1` so the server turns the panel on.
  In Docker, put `ANTHROPIC_API_KEY` in `.env`.

  If you use Claude Code and it warns that its own `/login` is expiring or has ended, run
  `/login` there first. Otherwise Claude Code may switch to the `ant auth login`
  credential without asking, which sends the conversation so far to that Console
  organization and bills it there.
- **MCP:** `claude mcp add --transport http inkspace http://localhost:8000/mcp`
- **REST:** `POST /api/docs/:id/ops` takes a batch of JSON ops.

See [docs/agents.md](docs/agents.md) for the op reference, MCP setup and access
control, and [docs/data-model.md](docs/data-model.md) for how boards are stored.

## Project structure

```
inkspace/
├── packages/
│   ├── core/        # editor, shapes, UI, markdown, sync client, ops, layout, AI panel
│   ├── react/       # React wrapper and hooks
│   ├── vue/         # Vue wrapper and composables
│   ├── svelte/      # Svelte 5 wrapper
│   ├── element/     # <inkspace-canvas> and the IIFE bundle
│   ├── server/      # Bun sync/REST/storage server and AI proxy
│   └── mcp/         # MCP server for agents
├── go/              # the Go sync server package (github.com/codingcoffee/inkspace/go)
├── website/         # landing page, docs and the multi-framework playground (/playground/)
├── docs/            # SDK, data model, agent and sync-protocol guides
├── examples/        # sync servers in Go, Python, Rust and Node, with a conformance test
├── scripts/         # dev, build, release and a headless browser driver for UI checks
├── compose.yml      # dev setup (docker compose up)
├── justfile         # release tasks
└── Containerfile    # production image
```

## Releasing

Releases run in a container, so the host needs only [just](https://just.systems), git and
docker (or podman; set `CONTAINER_ENGINE=podman`). From a clean `main` that matches GitHub:

```sh
export NPM_TOKEN=…      # npm granular access token: read and write for @inkspace
export GITHUB_TOKEN=…   # GitHub token with write access to this repository
just release patch      # or minor, or major
```

That runs the tests, bumps all seven packages to the next version, builds them and checks
the packed tarballs in a fresh app, then commits `chore(release): vX.Y.Z`, pushes it with the tag
`vX.Y.Z`, publishes to npm and creates a GitHub release listing the commits since the
previous one. Nothing leaves the container until every check has passed.

- `just release-dry-run minor` does everything up to the push and prints the release notes.
- If a release fails after its push (say npm was down), run it again: it finishes that
  release first, and the run after that cuts the next version.

The same release runs from GitHub Actions: **Actions → Release → Run workflow**. It runs
on your own runner, labelled `inkspace-release`, with git, bash and docker or podman. The
npm token lives in `$RUNNER_SECRETS_DIR/npm-token` on the runner (set `RUNNER_SECRETS_DIR`
in the runner's `.env` file); the workflow reads it, masks it in the logs and hands it
only to the release step. The npm token never goes to GitHub; GitHub's own short-lived
token pushes the commit and tag and creates the release.

## Landing page

The site at [inkspace.fun](https://inkspace.fun) lives in `website/`, playground included;
`bun run dev` or `docker compose up` serves it with live reload on :8000. For production it's a static build served by
nginx running as a non-root user (the `website` target in the `Containerfile`). The build gzips the assets
ahead of time and sets cache headers and a strict Content-Security-Policy:

```sh
docker build -f Containerfile --target website -t inkspace-website .
docker run -p 127.0.0.1:8080:8080 --read-only --tmpfs /tmp inkspace-website
```

The public site has no inkspace server behind it, so there the playground runs in the
browser alone: no live sync or saved boards, and the AI panel uses a mock model. It finds
out by asking for `/api/health`, so the same build syncs live when the inkspace server
serves it (`bun run dev`, or the `runtime` image).

The docs on the site are not a second copy: `website/site-plugin.ts` renders `docs/*.md` into
`/docs/`, `/docs/data-model/` and `/docs/agents/` at build time, serves the raw markdown at
`/docs/<name>.md`, and writes `/llms.txt` and `/llms-full.txt` for AI tools. Edit the
markdown in `docs/` and the site follows. To add a page, add it to `DOCS` in that file and
give it a shell `website/docs/<name>/index.html`.

The framework pages (`/react/`, `/vue/`, `/svelte/`, `/web-component/`, `/javascript/`) and the
comparison with Excalidraw and tldraw are markdown in `website/pages/`, listed in `PAGES` in the
same file, each with a shell `website/<slug>/index.html`. The sitemap, the
Frameworks menu and the site map in the footer are built from both lists.
Claims about other products go out of date: recheck the sources linked on that page when you edit it.

Every release also releases the site. After the packages are published, the **Release**
workflow builds and checks that image from the release commit and pushes it to
`ghcr.io/codingcoffee/inkspace-website`, tagged with the version, `:latest` and `:sha-<commit>`.

To update the site between releases, run **Actions → Website → Run workflow**. It builds the
image from the tip of `main` and pushes it under the version already released, replacing that
image; npm, git tags and GitHub releases are untouched. The playground is built from `main`
too, so it can show package changes that aren't on npm yet.

Terminate TLS in front of the container, and redirect `www.inkspace.fun` to
`inkspace.fun` there. The share image and icons in `website/public` are generated by
`bun scripts/website-images.ts`.

## License

[MIT](LICENSE)
