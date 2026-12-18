/**
 * A compact, safe markdown → HTML renderer (CommonMark/GFM subset).
 *
 * Blocks: ATX headings, paragraphs (single newlines become <br>), fenced code,
 * blockquotes, nested bullet/ordered/task lists, tables, horizontal rules.
 * Inline: code, strong, em, strike, highlight, links, autolinks, images, escapes.
 *
 * All text is HTML-escaped and URLs are allow-listed, so the output is safe to
 * assign to innerHTML. Task checkboxes carry `data-line` (0-based source line)
 * so the UI can toggle the source.
 */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!)

/** Allow http(s), mailto, relative URLs and inline raster images; everything else becomes '#'. */
export function safeUrl(url: string, kind: 'link' | 'image' = 'link'): string {
  // Browsers drop tabs/newlines anywhere and control characters or spaces at the ends
  // before parsing a URL ("java\tscript:" runs as "javascript:"), so judge the URL
  // exactly as the browser will see it.
  const u = url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
  if (/[\u0000-\u001f\u007f]/.test(u)) return '#'
  if (/^(https?:|mailto:)/i.test(u)) return u
  if (kind === 'image' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(u)) return u
  if (/^(\/|\.\/|\.\.\/|#)/.test(u) && !u.startsWith('//')) return u
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && !u.startsWith('//')) return u
  return '#'
}

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/

function findClose(src: string, marker: string, from: number): number {
  let i = from
  while (i < src.length) {
    const j = src.indexOf(marker, i)
    if (j < 0) return -1
    if (src[j - 1] !== '\\' && j > from) return j
    i = j + 1
  }
  return -1
}

export function renderInline(src: string): string {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]!
    if (c === '\\' && i + 1 < n && PUNCT.test(src[i + 1]!)) {
      out += escapeHtml(src[i + 1]!)
      i += 2
      continue
    }
    if (c === '`') {
      let run = 1
      while (src[i + run] === '`') run++
      const fence = '`'.repeat(run)
      const end = src.indexOf(fence, i + run)
      if (end > 0) {
        out += `<code>${escapeHtml(src.slice(i + run, end).replace(/^ (.*) $/, '$1'))}</code>`
        i = end + run
        continue
      }
    }
    if (c === '!' && src[i + 1] === '[') {
      const link = parseLink(src, i + 1)
      if (link) {
        out += `<img src="${escapeHtml(safeUrl(link.url, 'image'))}" alt="${escapeHtml(link.text)}" loading="lazy" draggable="false">`
        i = link.end
        continue
      }
    }
    if (c === '[') {
      const link = parseLink(src, i)
      if (link) {
        out += `<a href="${escapeHtml(safeUrl(link.url))}" target="_blank" rel="noopener noreferrer nofollow">${renderInline(link.text)}</a>`
        i = link.end
        continue
      }
    }
    if (c === '<') {
      const m = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/.exec(src.slice(i))
      if (m) {
        out += `<a href="${escapeHtml(safeUrl(m[1]!))}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(m[1]!)}</a>`
        i += m[0].length
        continue
      }
    }
    if (c === 'h' && (i === 0 || /[\s(]/.test(src[i - 1]!))) {
      const m = /^https?:\/\/[^\s<]*[^\s<.,:;"')\]!?]/.exec(src.slice(i))
      if (m) {
        out += `<a href="${escapeHtml(m[0])}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(m[0])}</a>`
        i += m[0].length
        continue
      }
    }
    const pair = (marker: string, open: string, close: string): boolean => {
      if (!src.startsWith(marker, i)) return false
      const inner = i + marker.length
      if (inner >= n || /\s/.test(src[inner]!)) return false
      const end = findClose(src, marker, inner)
      if (end < 0 || /\s/.test(src[end - 1]!)) return false
      // `_` emphasis must not be intra-word (snake_case stays as-is).
      if (marker[0] === '_' && ((i > 0 && /\w/.test(src[i - 1]!)) || /\w/.test(src[end + marker.length] ?? ''))) return false
      out += open + renderInline(src.slice(inner, end)) + close
      i = end + marker.length
      return true
    }
    if (c === '*' || c === '_') {
      if (pair(c + c + c, '<strong><em>', '</em></strong>')) continue
      if (pair(c + c, '<strong>', '</strong>') || pair(c, '<em>', '</em>')) continue
    }
    if (c === '~' && pair('~~', '<del>', '</del>')) continue
    if (c === '=' && pair('==', '<mark>', '</mark>')) continue
    out += escapeHtml(c)
    i++
  }
  return out
}

function parseLink(src: string, start: number): { text: string; url: string; end: number } | null {
  let depth = 0
  let i = start
  for (; i < src.length; i++) {
    const ch = src[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '[') depth++
    else if (ch === ']' && --depth === 0) break
  }
  if (i >= src.length || src[i + 1] !== '(') return null
  const close = src.indexOf(')', i + 2)
  if (close < 0) return null
  const target = src.slice(i + 2, close).trim()
  const url = target.replace(/\s+"[^"]*"$/, '').replace(/^<(.*)>$/, '$1')
  return { text: src.slice(start + 1, i), url, end: close + 1 }
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

interface ListItem {
  line: number
  indent: number
  ordered: boolean
  start: number
  task: null | boolean
  text: string[]
}

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?(.*)$/
const FENCE_RE = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/
const HR_RE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

export interface RenderOptions {
  /** Render checkboxes as interactive (no `disabled`). */
  interactiveTasks?: boolean
}

export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  return renderBlocks(lines, 0, lines.length, opts)
}

function renderBlocks(lines: string[], from: number, to: number, opts: RenderOptions, lineOffset = 0): string {
  let html = ''
  let i = from
  let para: string[] = []
  const flush = () => {
    if (para.length) {
      html += `<p>${para.map((l) => renderInline(l.replace(/\s+$/, ''))).join('<br>')}</p>`
      para = []
    }
  }
  while (i < to) {
    const line = lines[i]!
    if (!line.trim()) {
      flush()
      i++
      continue
    }
    const fence = FENCE_RE.exec(line)
    if (fence) {
      flush()
      const marker = fence[1]!
      const lang = fence[2] ?? ''
      let j = i + 1
      const body: string[] = []
      while (j < to && !lines[j]!.trim().startsWith(marker)) body.push(lines[j++]!)
      html += `<pre${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(body.join('\n'))}</code></pre>`
      i = j + 1
      continue
    }
    const heading = HEADING_RE.exec(line)
    if (heading) {
      flush()
      const level = heading[1]!.length
      html += `<h${level}>${renderInline(heading[2]!)}</h${level}>`
      i++
      continue
    }
    if (HR_RE.test(line) && !para.length) {
      flush()
      html += '<hr>'
      i++
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      flush()
      const body: string[] = []
      let j = i
      while (j < to && /^\s{0,3}>/.test(lines[j]!)) body.push(lines[j++]!.replace(/^\s{0,3}>\s?/, ''))
      html += `<blockquote>${renderBlocks(body, 0, body.length, opts, lineOffset + i)}</blockquote>`
      i = j
      continue
    }
    if (line.includes('|') && i + 1 < to && TABLE_SEP_RE.test(lines[i + 1]!)) {
      flush()
      const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim())
      const aligns = cells(lines[i + 1]!).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
      const head = cells(line)
      let t = '<table><thead><tr>'
      head.forEach((c, k) => (t += `<th${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${renderInline(c)}</th>`))
      t += '</tr></thead><tbody>'
      let j = i + 2
      while (j < to && lines[j]!.includes('|') && lines[j]!.trim()) {
        t += '<tr>'
        cells(lines[j]!).forEach((c, k) => (t += `<td${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${renderInline(c)}</td>`))
        t += '</tr>'
        j++
      }
      html += t + '</tbody></table>'
      i = j
      continue
    }
    if (LIST_RE.test(line)) {
      flush()
      const { html: listHtml, next } = renderList(lines, i, to, opts, lineOffset)
      html += listHtml
      i = next
      continue
    }
    para.push(line)
    i++
  }
  flush()
  return html
}

function renderList(lines: string[], from: number, to: number, opts: RenderOptions, lineOffset: number): { html: string; next: number } {
  const items: ListItem[] = []
  let i = from
  const baseIndent = LIST_RE.exec(lines[from]!)![1]!.length
  while (i < to) {
    const line = lines[i]!
    const m = LIST_RE.exec(line)
    if (m && m[1]!.length <= baseIndent + 1 && m[1]!.length >= baseIndent - 1) {
      const marker = m[2]!
      items.push({
        line: i,
        indent: m[1]!.length,
        ordered: /\d/.test(marker),
        start: parseInt(marker, 10) || 1,
        task: m[3] ? /x/i.test(m[3]) : null,
        text: [m[4]!],
      })
      i++
      continue
    }
    // Continuation: indented deeper than the marker (nested lists or wrapped text).
    if (line.trim() && /^\s+/.test(line) && (line.match(/^\s*/)![0].length > baseIndent) && items.length) {
      items.at(-1)!.text.push(line)
      i++
      continue
    }
    break
  }
  const ordered = items[0]!.ordered
  const tag = ordered ? 'ol' : 'ul'
  const hasTasks = items.some((it) => it.task !== null)
  let html = `<${tag}${ordered && items[0]!.start !== 1 ? ` start="${items[0]!.start}"` : ''}${hasTasks ? ' class="task-list"' : ''}>`
  for (const it of items) {
    const [first, ...rest] = it.text
    const nested = rest.length ? dedent(rest) : []
    const box =
      it.task === null
        ? ''
        : `<input type="checkbox" data-line="${it.line + lineOffset}"${it.task ? ' checked' : ''}${opts.interactiveTasks ? '' : ' disabled'}> `
    const inner = nested.length ? renderBlocks(nested, 0, nested.length, opts, it.line + 1 + lineOffset) : ''
    html += `<li${it.task !== null ? ` class="task${it.task ? ' done' : ''}"` : ''}>${box}${renderInline(first!)}${inner}</li>`
  }
  return { html: html + `</${tag}>`, next: i }
}

function dedent(lines: string[]): string[] {
  const min = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length))
  return lines.map((l) => l.slice(min))
}

/** Toggle the task checkbox on a given source line. */
export function toggleTask(src: string, line: number): string {
  const lines = src.split('\n')
  const l = lines[line]
  if (l === undefined) return src
  // Tasks may sit inside blockquotes (`> - [ ] …`, nested `> > …`).
  lines[line] = l.replace(/^((?:\s{0,3}>\s?)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/, (_m, pre: string, mark: string) => `${pre}[${mark === ' ' ? 'x' : ' '}]`)
  return lines.join('\n')
}

/** Plain text (markers stripped), for SVG export and search. */
export function markdownToPlain(src: string): string {
  return src
    .replace(/^```.*$/gm, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/gm, (_m, s: string, x: string) => `${s}${x === ' ' ? '☐' : '☑'} `)
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])([*_])(?!\s)(.+?)(?<!\s)\1(?![\w*])/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
}
