/**
 * Builds the parts of the site that come from the repository's markdown:
 *
 * - /docs/, /docs/data-model/, /docs/agents/: docs/*.md rendered to HTML at build time,
 *   so the site's docs are always the ones in the repository.
 * - /docs/sdk.md, /docs/data-model.md, /docs/agents.md: the same files as plain markdown.
 * - /llms.txt (an index for AI tools, see llmstxt.org) and /llms-full.txt (every doc in one file).
 * - /react/, /vue/, … and the comparison page: website/pages/*.md, listed in PAGES.
 * - /sitemap.xml, from the same lists.
 * - The header and the footer's site map, put wherever a page has <!--header--> and
 *   <!--footer-->. Both are built from DOCS and PAGES, so new pages show up in them.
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
    title: 'AI agents',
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

interface Page {
  /** website/pages/<slug>.md, served at /<slug>/. */
  slug: string
  /** Short name for navigation. */
  name: string
  title: string
  description: string
  /** The framework pages: what to install, the playground demo, and a few words for the menu. */
  demo?: { install: string; playground: string; hint: string }
}

/** Landing pages for people searching for a canvas for their framework, or comparing SDKs. */
export const PAGES: Page[] = [
  {
    slug: 'react',
    name: 'React',
    title: 'React infinite canvas and whiteboard SDK · inkspace',
    description: 'Add an infinite canvas to your React or Next.js app: one component, hooks for canvas state, React components as shapes, and live multiplayer. MIT licensed.',
    demo: { install: 'npm install @inkspace/react', playground: '/playground/react/', hint: 'and Next.js' },
  },
  {
    slug: 'vue',
    name: 'Vue',
    title: 'Vue infinite canvas and whiteboard component · inkspace',
    description: 'A native Vue 3 whiteboard component for Vue and Nuxt apps: composables for canvas state, Vue components as shapes, and live multiplayer. MIT licensed.',
    demo: { install: 'npm install @inkspace/vue', playground: '/playground/vue/', hint: 'and Nuxt' },
  },
  {
    slug: 'svelte',
    name: 'Svelte',
    title: 'Svelte infinite canvas and whiteboard component · inkspace',
    description: 'An infinite canvas for Svelte 5 and SvelteKit: canvas state that works with runes, Svelte components as shapes, and live multiplayer. MIT licensed.',
    demo: { install: 'npm install @inkspace/svelte', playground: '/playground/svelte/', hint: 'and SvelteKit' },
  },
  {
    slug: 'web-component',
    name: 'Web component',
    title: 'Whiteboard web component for any framework · inkspace',
    description: 'Embed an infinite canvas with one HTML tag and no build step. Works in plain HTML, Angular, Solid, Rails, Django and anything else that renders HTML.',
    demo: { install: 'npm install @inkspace/element', playground: '/playground/element/', hint: 'any page' },
  },
  {
    slug: 'javascript',
    name: 'JavaScript',
    title: 'JavaScript whiteboard and infinite canvas library · inkspace',
    description: 'A framework-free JavaScript and TypeScript whiteboard library: mount a board in one call, draw from code, export SVG or PNG, and sync it live. MIT licensed.',
    demo: { install: 'npm install @inkspace/core', playground: '/playground/html/', hint: 'no framework' },
  },
  {
    slug: 'excalidraw-tldraw-alternative',
    name: 'Excalidraw and tldraw',
    title: 'Open-source Excalidraw and tldraw alternative · inkspace',
    description: 'Compare inkspace, Excalidraw and the tldraw SDK for embedding a whiteboard: licensing, frameworks, multiplayer, comments, storage and AI agents.',
  },
]

const pagesDir = (root: string) => resolve(root, 'pages')
const readPage = (root: string, p: Page) => readFileSync(resolve(pagesDir(root), `${p.slug}.md`), 'utf8')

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

/** Markdown to HTML; `doc` is where relative links start from. */
async function renderMarkdown(md: string, doc?: Doc): Promise<string> {
  const m = await loadMarkdown()
  const url = (u: string, kind: 'link' | 'image') => (doc ? docUrl(m, u, kind, doc) : m.safeUrl(u, kind))
  return m.renderHtml(m.parseMarkdown(md), {
    sanitize: (h) => m.sanitizeHtml(h, { url, linkAttrs: '' }),
    url,
    linkAttrs: '',
    imageAttrs: ' loading="lazy"',
    anchors: true,
  })
    // Headings get real ids, so /docs/#options works without script.
    .replace(/<(h[1-6])([^>]*) data-anchor="([^"]+)"/g, '<$1$2 id="$3"')
    .replace(/ data-anchor="([^"]+)"/g, ' id="$1"')
}

async function renderDoc(md: string, doc: Doc): Promise<{ html: string; lead: string }> {
  const html = await renderMarkdown(md, doc)
  const lead = (md.split('\n\n').find((p) => p && !p.startsWith('#')) ?? '').replace(/\s+/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*_]/g, '')
  return { html, lead }
}

const LOGO = `<a class="logo" href="/" aria-label="inkspace home">
        <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="26" height="26" rx="3"/><g class="nib" transform="rotate(45 16 16) translate(16 16.5) scale(.72) translate(-16 -16)"><path d="M16 29.5 9.6 17c-.6-3.4.8-6.3 3-7.4V4h6.8v5.6c2.2 1.1 3.6 4 3 7.4z"/><path class="cut" d="M16 29V17.2"/><circle class="cut" cx="16" cy="15.3" r="1.8"/><path class="cut" d="M12.6 9.6h6.8"/></g></svg>
        inkspace
      </a>`

const GITHUB_ICON = '<svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>'

const FRAMEWORKS = PAGES.filter((p) => p.demo)
const COMPARISONS = PAGES.filter((p) => !p.demo)

/** A link, marked as the current page when it is. */
const link = (href: string, label: string, path: string) =>
  `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`

/** The navbar: the same few links everywhere. Everything else is in the footer's map. */
function header(path: string): string {
  const frameworks = FRAMEWORKS.map((p) => `<li>${link(`/${p.slug}/`, `${escapeHtml(p.name)} <small>${escapeHtml(p.demo!.hint)}</small>`, path)}</li>`).join('')
  const inFrameworks = FRAMEWORKS.some((p) => path === `/${p.slug}/`)
  // Every docs page belongs to Docs.
  const section = path.startsWith('/docs/') ? '/docs/' : path
  const main = [
    link('/docs/', 'Docs', section),
    link('/playground/', 'Playground', section),
    link(`/${COMPARISONS[0]!.slug}/`, 'Compare', section),
  ]
  return `<header class="top">
      ${LOGO}
      <nav class="nav-wide" aria-label="Main">
        <details class="nav-drop">
          <summary${inFrameworks ? ' class="is-current"' : ''}>Frameworks</summary>
          <ul class="nav-panel">${frameworks}</ul>
        </details>
        ${main.join('\n        ')}
        <a class="nav-icon" href="${REPO}" aria-label="inkspace on GitHub" title="GitHub">${GITHUB_ICON}</a>
      </nav>
      <nav class="nav-small" aria-label="Main">
        <a class="nav-icon" href="${REPO}" aria-label="inkspace on GitHub">${GITHUB_ICON}</a>
        <details class="nav-drop">
          <summary>Menu</summary>
          <div class="nav-panel">
            <ul>${main.map((l) => `<li>${l}</li>`).join('')}</ul>
            <p>Frameworks</p>
            <ul>${frameworks}</ul>
          </div>
        </details>
      </nav>
    </header>`
}

/** The footer: a map of the whole site. */
function footer(path: string): string {
  const groups: [string, [string, string][]][] = [
    ['Start here', [['/', 'Home'], ['/playground/', 'Playground']]],
    ['Frameworks', FRAMEWORKS.map((p) => [`/${p.slug}/`, p.name])],
    ['Docs', DOCS.map((d) => [d.path, d.title])],
    ['Compare with', COMPARISONS.map((p) => [`/${p.slug}/`, p.name])],
    ['Project', [[REPO, 'GitHub'], ['https://www.npmjs.com/org/inkspace', 'npm packages'], [`${REPO}/releases`, 'Releases'], [`${REPO}/issues`, 'Report an issue']]],
  ]
  const map = groups.map(([name, links]) => `<div>
          <h2>${name}</h2>
          <ul>${links.map(([href, label]) => `<li>${link(href, escapeHtml(label), path)}</li>`).join('')}</ul>
        </div>`).join('\n        ')
  return `<footer class="site-foot">
      <nav class="site-map" aria-label="Site map">
        ${map}
      </nav>
      <div class="colophon">
        <span>Inkspace © 2026</span>
        <span>Crafted by <a href="https://www.codingcoffee.dev" target="_blank" rel="noopener">Ameya Shenoy</a></span>
      </div>
    </footer>`
}

async function docPage(root: string, doc: Doc): Promise<string> {
  const md = readDoc(root, doc)
  const { html, lead } = await renderDoc(md, doc)
  const url = SITE + doc.path
  const title = `${doc.title} · inkspace docs`
  const description = escapeHtml(lead.length > 160 ? lead.slice(0, 157).replace(/\s+\S*$/, '') + '…' : lead)
  const nav = DOCS.map((d) => `<li><a href="${d.path}"${d === doc ? ' aria-current="page"' : ''}>${escapeHtml(d.title)}</a></li>`).join('\n          ')
  return shell({
    title,
    description,
    url,
    type: 'article',
    head: `<link rel="alternate" type="text/markdown" href="/docs/${doc.file}.md" />`,
    script: '/src/docs.ts',
    body: `<div class="docs">
      <nav class="docs-nav" aria-label="Docs">
        <h2>Docs</h2>
        <ul>
          ${nav}
        </ul>
        <p><a href="${REPO}/edit/main/${sourceOf(doc)}">Edit this page</a></p>
      </nav>
      <main id="main" class="doc">
${html}
      </main>
    </div>`,
  })
}

interface Shell {
  title: string
  /** Already escaped. */
  description: string
  url: string
  type: 'article' | 'website'
  /** Extra tags for <head>. */
  head: string
  body: string
  script: string
}

/** The document around every generated page: metadata, header and footer. */
function shell(p: Shell): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(p.title)}</title>
    <meta name="description" content="${p.description}" />
    <link rel="canonical" href="${p.url}" />
    ${p.head}
    <meta name="theme-color" content="#2340b0" />
    <meta name="color-scheme" content="light" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta property="og:type" content="${p.type}" />
    <meta property="og:site_name" content="inkspace" />
    <meta property="og:url" content="${p.url}" />
    <meta property="og:title" content="${escapeHtml(p.title)}" />
    <meta property="og:description" content="${p.description}" />
    <meta property="og:image" content="${SITE}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <!--header-->
    ${p.body}
    <!--footer-->
    <script type="module" src="${p.script}"></script>
  </body>
</html>
`
}

/** A page from website/pages: its h1 and first paragraph become the hero, the rest the body. */
async function landingPage(root: string, page: Page): Promise<string> {
  const match = /^# (.+)\n\n(.+)\n\n([\s\S]+)$/.exec(readPage(root, page))
  if (!match) throw new Error(`pages/${page.slug}.md must start with a # heading and a one-line paragraph`)
  const [, heading, lede, rest] = match as unknown as [string, string, string, string]
  const url = `${SITE}/${page.slug}/`
  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'inkspace', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: page.name, item: url },
    ],
  }
  const list = (pages: Page[]) => `<ul>
          ${pages.map((p) => `<li>${link(`/${p.slug}/`, escapeHtml(p.name), `/${page.slug}/`)}</li>`).join('\n          ')}
          </ul>`
  const { demo } = page
  return shell({
    title: page.title,
    description: escapeHtml(page.description),
    url,
    type: 'website',
    head: `<script type="application/ld+json">${JSON.stringify(breadcrumbs)}</script>`,
    script: '/src/page.ts',
    body: `<main id="main">
      <section class="hero${demo ? '' : ' hero-plain'}">
        <div class="hero-text">
          <h1>${escapeHtml(heading)}</h1>
          <div class="hero-side">
            <p class="lede">${escapeHtml(lede)}</p>
            <div class="actions">
              ${demo
                ? `<button class="install" type="button" data-copy="${demo.install}">
                <code>${demo.install}</code><span class="copy-state" aria-live="polite">Copy</span>
              </button>
              <a class="ghost" href="${demo.playground}">Open the ${escapeHtml(page.name)} demo</a>`
                : '<a class="ghost" href="/playground/">Open the playground</a>'}
            </div>
          </div>
        </div>${demo ? `
        <figure class="inkspace inkspace-hero">
          <div class="board" id="hero-board" aria-label="A live inkspace canvas you can edit"></div>
          <figcaption class="wake">Click to draw, drag and zoom. Nothing you do here leaves your browser.</figcaption>
        </figure>` : ''}
      </section>
      <div class="docs">
        <nav class="docs-nav" aria-label="Guides">
          <h2>Frameworks</h2>
          ${list(FRAMEWORKS)}
          <h2>Compare with</h2>
          ${list(COMPARISONS)}
        </nav>
        <article class="doc">
${await renderMarkdown(rest)}
        </article>
      </div>
    </main>`,
  })
}

function sitemap(): string {
  const paths = ['/', ...PAGES.map((p) => `/${p.slug}/`), ...DOCS.map((d) => d.path), '/playground/']
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((p) => `  <url>\n    <loc>${SITE}${p}</loc>\n  </url>`).join('\n')}
</urlset>
`
}

function llmsTxt(root: string): string {
  const links = DOCS.map((d) => `- [${d.title}](${SITE}/docs/${d.file}.md): ${d.summary}`).join('\n')
  return `# inkspace

> inkspace is the de facto open-source (MIT) infinite canvas SDK for the AI-native era. Embed it in React, Vue, Svelte, plain HTML or as a web component. People sketch, draw architecture diagrams and write markdown docs together with live multiplayer (Yjs CRDT), and AI agents edit the same board with plain JSON operations over MCP, REST or in the browser. Boards are stored in SQLite or Postgres.

Install the core package with \`bun add @inkspace/core yjs y-protocols\` (or npm, pnpm, yarn; Yjs is a peer dependency). The packages are @inkspace/core, @inkspace/react, @inkspace/vue, @inkspace/svelte, @inkspace/element, @inkspace/server and @inkspace/mcp. Go backends sync boards with the Go package \`github.com/codingcoffee/inkspace/go\` (\`go get github.com/codingcoffee/inkspace/go\`).

## Docs

${links}

## Guides

${PAGES.map((p) => `- [${p.name}](${SITE}/${p.slug}/): ${p.description}`).join('\n')}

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
    '/sitemap.xml': sitemap,
  }
  for (const d of DOCS) files[`/docs/${d.file}.md`] = () => readDoc(root, d)
  return files
}

export function sitePlugin(root: string): Plugin {
  const docFor = (file: string) => DOCS.find((d) => resolve(root, `.${d.path}index.html`) === file)
  const pageFor = (file: string) => PAGES.find((p) => resolve(root, p.slug, 'index.html') === file)
  return {
    name: 'inkspace-site',
    transformIndexHtml: {
      order: 'pre',
      async handler(html, ctx) {
        const doc = docFor(ctx.filename)
        const page = pageFor(ctx.filename)
        if (doc) html = await docPage(root, doc)
        else if (page) html = await landingPage(root, page)
        const path = ctx.path.replace(/index\.html$/, '')
        return html.replace('<!--header-->', () => header(path)).replace('<!--footer-->', () => footer(path))
      },
    },
    configureServer(server) {
      const sources = DOCS.map((d) => resolve(root, '..', sourceOf(d)))
      server.watcher.add([docsDir(root), pagesDir(root), ...sources])
      server.watcher.on('change', (f) => {
        if (f.startsWith(docsDir(root)) || f.startsWith(pagesDir(root)) || sources.includes(f)) server.ws.send({ type: 'full-reload' })
      })
      const files = extraFiles(root)
      server.middlewares.use((req, res, next) => {
        const make = files[(req.url ?? '').split('?')[0]!]
        if (!make) return next()
        res.setHeader('Content-Type', `${req.url!.includes('.md') ? 'text/markdown' : req.url!.includes('.xml') ? 'application/xml' : 'text/plain'}; charset=utf-8`)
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
