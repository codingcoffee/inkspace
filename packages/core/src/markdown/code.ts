/**
 * Syntax highlighting for fenced code blocks. Nothing is loaded up front: the
 * highlighter and each language's grammar are fetched when a block first needs
 * them, and the code shows plain until they arrive.
 */
import type { HLJSApi } from 'highlight.js'
import type { CodePalette } from '../shapes/styles'
import { LANGUAGES, loadHighlighter } from './code-languages'

/** Other names people write after ``` for the grammars in LANGUAGES. */
const ALIASES: Record<string, string> = {
  sh: 'bash', zsh: 'bash', console: 'shell', shellsession: 'shell', 'shell-session': 'shell', ps1: 'powershell', pwsh: 'powershell', ps: 'powershell',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  json5: 'json', jsonc: 'json', jsonl: 'json', html: 'xml', xhtml: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml', plist: 'xml', rss: 'xml',
  py: 'python', py3: 'python', python3: 'python', rb: 'ruby', rs: 'rust', golang: 'go', kt: 'kotlin', kts: 'kotlin', jl: 'julia',
  h: 'c', 'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', 'c#': 'csharp', cs: 'csharp', 'f#': 'fsharp', fs: 'fsharp', objc: 'objectivec', 'objective-c': 'objectivec',
  yml: 'yaml', toml: 'ini', conf: 'ini', env: 'properties', dotenv: 'properties', md: 'markdown', mdx: 'markdown', docker: 'dockerfile', containerfile: 'dockerfile',
  make: 'makefile', mk: 'makefile', patch: 'diff', gql: 'graphql', proto: 'protobuf', tex: 'latex', postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql',
  hs: 'haskell', ex: 'elixir', exs: 'elixir', erl: 'erlang', clj: 'clojure', ml: 'ocaml', pl: 'perl', viml: 'vim', asm: 'x86asm', wat: 'wasm', nginxconf: 'nginx',
}

/** Longer code stays plain, so a pasted log can't freeze the page. */
const MAX_CHARS = 50_000
const CACHE_SIZE = 200
const RETRY_MS = 30_000

let hljs: HLJSApi | null = null
const ready = new Set<string>()
const loading = new Map<string, Promise<void>>()
const failed = new Map<string, number>()
const cache = new Map<string, string>()

/** The grammars a block needs, its own first; null when the language isn't known. */
export function grammarsFor(info: string, code: string): string[] | null {
  const lang = /^[\w+#-]+/.exec(info.trim())?.[0].toLowerCase()
  if (!lang) return null
  const main = Object.hasOwn(ALIASES, lang) ? ALIASES[lang]! : lang
  if (!Object.hasOwn(LANGUAGES, main)) return null
  const out = [main]
  // Languages written inside this one.
  if (lang === 'jsx' || lang === 'tsx') out.push('xml')
  if (main === 'shell' || main === 'dockerfile') out.push('bash')
  if (main === 'xml' && /<script/i.test(code)) out.push('javascript')
  if (main === 'xml' && /<style/i.test(code)) out.push('css')
  return out
}

function load(name: string): Promise<void> {
  let p = loading.get(name)
  if (!p) {
    p = (async () => {
      try {
        const [core, grammar] = await Promise.all([loadHighlighter!(), LANGUAGES[name]!()])
        hljs = core.default
        hljs.registerLanguage(name, grammar.default)
        ready.add(name)
      } catch (err) {
        // Offline, say. The code stays plain, and a later render tries again.
        failed.set(name, Date.now())
        console.warn(`[inkspace] couldn't load syntax highlighting for ${name}`, err)
      } finally {
        loading.delete(name)
      }
    })()
    loading.set(name, p)
  }
  return p
}

/**
 * Highlight code as safe HTML whose text is exactly `code`. `info` is what follows
 * the opening fence. Returns null if the code should show plain: an unknown language,
 * or a grammar that isn't loaded yet, in which case `onLoad` runs once it is.
 */
export function highlightCode(code: string, info: string, onLoad?: () => void): string | null {
  if (!loadHighlighter || !code.trim() || code.length > MAX_CHARS) return null
  const names = grammarsFor(info, code)
  if (!names) return null
  const missing = names.filter((n) => !ready.has(n))
  if (missing.length) {
    if (missing.some((n) => Date.now() - (failed.get(n) ?? -Infinity) < RETRY_MS)) return null
    void Promise.all(missing.map(load)).then(() => {
      if (names.every((n) => ready.has(n))) onLoad?.()
    })
    return null
  }
  const key = `${names.join()}\0${code}`
  let html = cache.get(key)
  if (html === undefined) {
    html = hljs!.highlight(code, { language: names[0]!, ignoreIllegals: true }).value
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!)
    cache.set(key, html)
  }
  return html
}

/** Resolves once the grammars being fetched have arrived (or failed, or taken too long). */
export async function codeReady(timeout = 5000): Promise<void> {
  if (!loading.size) return
  await Promise.race([Promise.all(loading.values()), new Promise((r) => setTimeout(r, timeout))])
}

/** Highlight the code blocks in rendered markdown, now or when their grammars load. */
export function highlightBlocks(root: Element) {
  for (const el of root.querySelectorAll('pre > code[class*="language-"]')) {
    const info = /(?:^|\s)language-(\S+)/.exec(el.className)?.[1]
    if (!info) continue
    const code = el.textContent ?? ''
    const apply = () => {
      if (el.textContent !== code) return
      const html = highlightCode(code, info, apply)
      if (html !== null) el.innerHTML = html
    }
    apply()
  }
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
const unescape = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]!)

/** The same for renderMarkdown's output as a string, with the grammars loaded so far (exports). */
export function highlightHtml(html: string): string {
  return html.replace(/(<pre><code class="language-([^"]*)">)([^<]*)(?=<\/code>)/g, (all, open: string, info: string, code: string) => {
    const out = highlightCode(unescape(code), unescape(info))
    return out === null ? all : open + out
  })
}

/** Split highlighted HTML at its newlines, closing and reopening the spans that cross them. */
export function splitHighlighted(html: string): string[] {
  const lines: string[] = []
  const open: string[] = []
  let line = ''
  for (const part of html.split(/(<[^>]*>|\n)/)) {
    if (part === '\n') {
      lines.push(line + '</span>'.repeat(open.length))
      line = open.join('')
      continue
    }
    if (part.startsWith('</')) open.pop()
    else if (part.startsWith('<')) open.push(part)
    line += part
  }
  lines.push(line)
  return lines
}

const TOKENS: [keyof CodePalette, string][] = [
  ['comment', 'comment quote meta'],
  ['keyword', 'keyword selector-tag name operator deletion section'],
  ['string', 'string regexp symbol bullet link'],
  ['number', 'number literal char.escape_ variable.constant_'],
  ['title', 'title attr attribute addition selector-id selector-class selector-attr selector-pseudo'],
  ['type', 'type built_in property doctag'],
  ['param', 'params variable.language_ template-variable'],
  ['text', 'subst variable'],
]

/** Token colours: the theme's CSS variables, or a palette's own values for files that stand alone. */
export function codeCss(scope: string, color = (c: keyof CodePalette) => `var(--inkspace-hl-${c})`): string {
  return TOKENS.map(([c, names]) => `${names.split(' ').map((n) => `${scope} .hljs-${n}`).join(',')}{color:${color(c)}}`).join('\n')
}
