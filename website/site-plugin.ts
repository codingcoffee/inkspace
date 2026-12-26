/**
 * Builds the parts of the site that come from the repository's markdown:
 *
 * - /docs/, /docs/data-model/, /docs/agents/: docs/*.md rendered to HTML at build time,
 *   so the site's docs are always the ones in the repository.
 * - /docs/sdk.md, /docs/data-model.md, /docs/agents.md: the same files as plain markdown.
 * - /llms.txt (an index for AI tools, see llmstxt.org) and /llms-full.txt (every doc in one file).
 * - The shared footer, put wherever a page has <!--colophon-->.
 *
 * Doc pages are thin shells (docs/index.html and friends) whose <!--doc--> marker is
 * replaced here; the dev server serves everything the same way and reloads on edits.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'

// The core markdown renderer, loaded when first needed rather than bundled into the
// Vite config: its sources use extensionless imports, which Bun resolves at runtime.
type Markdown = typeof import('../packages/core/src/markdown/gfm') &
  typeof import('../packages/core/src/markdown/sanitize') &
  typeof import('../packages/core/src/markdown/render')
let markdown: Promise<Markdown> | undefined
const loadMarkdown = (): Promise<Markdown> =>
  (markdown ??= (async () => {
    const dir = new URL('../packages/core/src/markdown/', import.meta.url)
    const load = (name: string) => import(pathToFileURL(new URL(`${name}.ts`, dir).pathname).href)
    const [gfm, sanitize, render] = await Promise.all([load('gfm'), load('sanitize'), load('render')])
    return { ...gfm, ...sanitize, ...render } as Markdown
  })())

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!)

const SITE = 'https://inkspace.fun'
const REPO = 'https://github.com/codingcoffee/inkspace'

interface Doc {
  /** docs/<file>.md in the repository, unless `source` says otherwise; also served as /docs/<file>.md. */
  file: string
  /** The markdown file's path in the repository, when it isn't docs/<file>.md. */
  source?: string
  /** Where the rendered page is served. */
  path: string
  title: string
  summary: string
}

export const DOCS: Doc[] = [
  {
    file: 'sdk',
    path: '/docs/',
    title: 'Using the SDK',
    summary: 'Mount a board in React, Vue, Svelte or plain HTML, every option, driving the canvas from code, events, custom shapes, comments, AI and the server.',
  },
  {
    file: 'data-model',
    path: '/docs/data-model/',
    title: 'Data model',
    summary: 'The JSON records a document is made of (pages, shapes, bindings, comments), how they sync through Yjs, and the SQL tables you can query.',
  },
  {
    file: 'agents',
    path: '/docs/agents/',
    title: 'Agents',
    summary: 'How AI agents read and edit boards: the operations, MCP, REST, the AI panel and applyOps in the browser.',
  },
  {
    file: 'sync-protocol',
    path: '/docs/sync-protocol/',
    title: 'Your own server',
    summary: 'Store and sync boards without the Bun server: saving Yjs updates yourself, the Go package, the WebSocket wire protocol, and example servers in Go, Python, Rust and Node.',
  },
  {
    file: 'go',
    source: 'go/README.md',
    path: '/docs/go/',
    title: 'Go backends',
    summary: 'The Go package: live sync inside your Go HTTP server, with your own login, permissions and database (Postgres, SQLite, MySQL).',
  },
]

const docsDir = (root: string) => resolve(root, '../docs')
/** The doc's markdown file, relative to the repository root. */
const sourceOf = (d: Doc) => d.source ?? `docs/${d.file}.md`
const readDoc = (root: string, d: Doc) => readFileSync(resolve(root, '..', sourceOf(d)), 'utf8')

/** Links between docs go to their pages; other repository paths go to GitHub. */
function docUrl(md: Markdown, u: string, kind: 'link' | 'image', from: Doc): string {
  if (!/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(u)) {
    const dir = sourceOf(from).replace(/[^/]*$/, '')
    const resolved = new URL(u, `${REPO}/blob/main/${dir}`)
    const path = resolved.pathname.replace(/^\/codingcoffee\/inkspace\/blob\/main\//, '')
    const doc = kind === 'link' && DOCS.find((d) => sourceOf(d) === path)
    if (doc) return doc.path + resolved.hash
    return kind === 'image' ? `${REPO}/raw/main/${path}` : `${REPO}/blob/main/${path}${resolved.hash}`
  }
  return md.safeUrl(u, kind)
}

async function renderDoc(md: string, doc: Doc): Promise<{ html: string; lead: string }> {
  const m = await loadMarkdown()
  const url = (u: string, kind: 'link' | 'image') => docUrl(m, u, kind, doc)
  const html = m.renderHtml(m.parseMarkdown(md), {
    sanitize: (h) => m.sanitizeHtml(h, { url, linkAttrs: '' }),
    url,
    linkAttrs: '',
    imageAttrs: ' loading="lazy"',
    anchors: true,
  })
    // Headings get real ids, so /docs/#options works without script.
    .replace(/<(h[1-6])([^>]*) data-anchor="([^"]+)"/g, '<$1$2 id="$3"')
    .replace(/ data-anchor="([^"]+)"/g, ' id="$1"')
  const lead = (md.split('\n\n').find((p) => p && !p.startsWith('#')) ?? '').replace(/\s+/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*_]/g, '')
  return { html, lead }
}

const LOGO = `<a class="logo" href="/" aria-label="inkspace home">
        <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="3"/><g class="nib" transform="rotate(45 16 16) translate(16 16.5) scale(.72) translate(-16 -16)"><path d="M16 29.5 9.6 17c-.6-3.4.8-6.3 3-7.4V4h6.8v5.6c2.2 1.1 3.6 4 3 7.4z"/><path class="cut" d="M16 29V17.2"/><circle class="cut" cx="16" cy="15.3" r="1.8"/><path class="cut" d="M12.6 9.6h6.8"/></g></svg>
        inkspace
      </a>`

export const COLOPHON = `<footer class="colophon">
      <span>Inkspace © 2026</span>
      <span>Crafted by <a href="https://www.codingcoffee.dev" target="_blank" rel="noopener">Ameya Shenoy</a></span>
    </footer>`

async function docPage(root: string, doc: Doc): Promise<string> {
  const md = readDoc(root, doc)
  const { html, lead } = await renderDoc(md, doc)
  const url = SITE + doc.path
  const title = `${doc.title} · inkspace docs`
  const description = escapeHtml(lead.length > 160 ? lead.slice(0, 157).replace(/\s+\S*$/, '') + '…' : lead)
  const nav = DOCS.map((d) => `<li><a href="${d.path}"${d === doc ? ' aria-current="page"' : ''}>${escapeHtml(d.title)}</a></li>`).join('\n          ')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <link rel="alternate" type="text/markdown" href="/docs/${doc.file}.md" />
    <meta name="theme-color" content="#2340b0" />
    <meta name="color-scheme" content="light" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="inkspace" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${SITE}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <header class="top">
      ${LOGO}
      <nav aria-label="Site">
        <a href="/">Home</a>
        <a href="/docs/" aria-current="${doc.file === 'sdk' ? 'page' : 'false'}">Docs</a>
        <a href="/playground/">Playground</a>
        <a href="${REPO}">GitHub</a>
      </nav>
    </header>
    <div class="docs">
      <nav class="docs-nav" aria-label="Docs">
        <ul>
          ${nav}
        </ul>
        <p><a href="${REPO}/edit/main/${sourceOf(doc)}">Edit this page</a></p>
      </nav>
      <main id="main" class="doc">
${html}
      </main>
    </div>
    ${COLOPHON}
    <script type="module" src="/src/docs.ts"></script>
  </body>
</html>
`
}

function llmsTxt(root: string): string {
  const links = DOCS.map((d) => `- [${d.title}](${SITE}/docs/${d.file}.md): ${d.summary}`).join('\n')
  return `# inkspace

> inkspace is the de facto open-source (MIT) infinite canvas SDK for the AI-native era. Embed it in React, Vue, Svelte, plain HTML or as a web component. People sketch, draw architecture diagrams and write markdown docs together with live multiplayer (Yjs CRDT), and AI agents edit the same board with plain JSON operations over MCP, REST or in the browser. Boards are stored in SQLite or Postgres.

Install the core package with \`bun add @inkspace/core yjs y-protocols\` (or npm, pnpm, yarn; Yjs is a peer dependency). The packages are @inkspace/core, @inkspace/react, @inkspace/vue, @inkspace/svelte, @inkspace/element, @inkspace/server and @inkspace/mcp. Go backends sync boards with the Go package \`github.com/codingcoffee/inkspace/go\` (\`go get github.com/codingcoffee/inkspace/go\`).

## Docs

${links}

## Optional

- [All docs in one file](${SITE}/llms-full.txt)
- [Source code](${REPO})
- [Packages on npm](https://www.npmjs.com/org/inkspace)
`
}

const llmsFull = (root: string) => DOCS.map((d) => readDoc(root, d).trimEnd()).join('\n\n---\n\n') + '\n'

/** The files the build emits besides Vite's own, keyed by URL path. */
function extraFiles(root: string): Record<string, () => string> {
  const files: Record<string, () => string> = {
    '/llms.txt': () => llmsTxt(root),
    '/llms-full.txt': () => llmsFull(root),
  }
  for (const d of DOCS) files[`/docs/${d.file}.md`] = () => readDoc(root, d)
  return files
}

export function sitePlugin(root: string): Plugin {
  const docFor = (file: string) => DOCS.find((d) => resolve(root, `.${d.path}index.html`) === file)
  return {
    name: 'inkspace-site',
    transformIndexHtml: {
      order: 'pre',
      async handler(html, ctx) {
        const doc = docFor(ctx.filename)
        if (doc) html = await docPage(root, doc)
        return html.replace('<!--colophon-->', COLOPHON)
      },
    },
    configureServer(server) {
      const sources = DOCS.map((d) => resolve(root, '..', sourceOf(d)))
      server.watcher.add([docsDir(root), ...sources])
      server.watcher.on('change', (f) => {
        if (f.startsWith(docsDir(root)) || sources.includes(f)) server.ws.send({ type: 'full-reload' })
      })
      const files = extraFiles(root)
      server.middlewares.use((req, res, next) => {
        const make = files[(req.url ?? '').split('?')[0]!]
        if (!make) return next()
        res.setHeader('Content-Type', `${req.url!.endsWith('.md') ? 'text/markdown' : 'text/plain'}; charset=utf-8`)
        res.end(make())
      })
    },
    generateBundle() {
      for (const [path, make] of Object.entries(extraFiles(root))) {
        this.emitFile({ type: 'asset', fileName: path.slice(1), source: make() })
      }
    },
  }
}
