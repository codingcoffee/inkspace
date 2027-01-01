/**
 * Live-preview markdown editor: you edit the rendered document, and the text
 * underneath stays plain markdown.
 *
 * The editable surface holds one element per source line whose text is
 * exactly that line of markdown. Markers (`**`, `#`, `- `, `[`…`](url)`) are
 * real text in the DOM, styled away on every line except the one with the
 * caret, where they show dimmed so they can be edited. Tables and images show
 * rendered until the caret enters them. Because the DOM text equals the
 * source, a DOM position maps to a markdown offset by counting characters.
 *
 * All edits go through the model: beforeinput is cancelled and turned into a
 * replacement of the markdown, which is written to the Y.Text and re-rendered
 * line by line. IME composition is the exception: the browser edits the DOM
 * and the result is read back when it ends.
 */
import * as Y from 'yjs'
import { highlightCode, splitHighlighted } from './code'
import { simpleDiff } from '../utils/misc'
import { activeFormats, applyFormat, type Format, type SourceDoc, type TextEdit } from './format'
import { transformIndex, type MarkdownEditorOptions, type RemoteCaret } from './editor'
import { htmlBlockEnds, htmlBlockStart, isTableStart } from './gfm'
import { escapeHtml, renderMarkdown, safeUrl } from './render'

export type LiveEditorOptions = MarkdownEditorOptions

type Kind = 'p' | 'blank' | 'h' | 'setext' | 'ul' | 'ol' | 'task' | 'quote' | 'hr' | 'fence' | 'code' | 'icode' | 'table' | 'html' | 'ref' | 'fndef'

export interface LineInfo {
  kind: Kind
  /** First and last line of the block this line belongs to (paragraphs, tables, code, HTML). */
  block: number
  blockEnd: number
  level?: number
  indent?: number
  done?: boolean
  first?: boolean
  last?: boolean
  /** Alert kind for quote lines under `> [!NOTE]` and friends. */
  alert?: string
  /** A line that ends with a hard break (two spaces or a backslash). */
  hard?: boolean
}

const RE_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const RE_FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const RE_H = /^( {0,3}#{1,6}(?:[ \t]+|$))(.*)$/
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/
const RE_HR = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/
const RE_QUOTE = /^( {0,3}>[ \t]?)(.*)$/
const RE_LI = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?(.*)$/
const RE_REF = /^ {0,3}\[(?!\^)(?:[^\]\\]|\\.)+\]:[ \t]*\S/
const RE_FNDEF = /^( {0,3}\[\^[^\]\s]+\]:[ \t]?)(.*)$/
const RE_ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*$/i

const indentOf = (l: string) => {
  let c = 0
  for (const ch of l) {
    if (ch === ' ') c++
    else if (ch === '\t') c += 4 - (c % 4)
    else break
  }
  return c
}

/** A list item line, by the parser's rules (ordered lists interrupt a paragraph only from 1). */
function listItem(line: string, afterParagraph: boolean): RegExpExecArray | null {
  if (indentOf(line) >= 4 && afterParagraph) return null
  const m = RE_LI.exec(line)
  if (!m) return null
  if (afterParagraph && (!m[5]!.trim() && !m[4] || (/\d/.test(m[2]!) && parseInt(m[2]!, 10) !== 1))) return null
  return m
}

/**
 * Classify every line by GFM's block rules, grouping paragraphs, tables,
 * code and HTML into blocks. Only an approximation of the parser where
 * containers nest (lists in quotes and so on), which is fine for display.
 */
export function analyzeLines(lines: string[]): LineInfo[] {
  const out: LineInfo[] = []
  const n = lines.length
  let inList = false
  let alert = ''
  const one = (i: number, info: Omit<LineInfo, 'block' | 'blockEnd'>) => (out[i] = { ...info, block: i, blockEnd: i })
  const span = (from: number, to: number, make: (k: number) => Omit<LineInfo, 'block' | 'blockEnd'>) => {
    for (let k = from; k <= to; k++) out[k] = { ...make(k), block: from, blockEnd: to }
  }
  let i = 0
  while (i < n) {
    const line = lines[i]!
    const prev = out[i - 1]
    const afterPara = prev?.kind === 'p'
    const ind = indentOf(line)
    if (!line.trim()) {
      one(i, { kind: 'blank' })
      alert = ''
      i++
      continue
    }
    if (inList && ind < 2 && prev?.kind === 'blank' && !RE_LI.test(line)) inList = false
    // Indented code: four spaces, not continuing a paragraph or a list item.
    if (ind >= 4 && !afterPara && !inList && prev?.kind !== 'ul' && prev?.kind !== 'ol' && prev?.kind !== 'task') {
      let end = i
      for (let j = i + 1; j < n && (!lines[j]!.trim() || indentOf(lines[j]!) >= 4); j++) if (lines[j]!.trim()) end = j
      span(i, end, (k) => ({ kind: lines[k]!.trim() ? 'icode' : 'blank', first: k === i, last: k === end }))
      i = end + 1
      continue
    }
    if (ind < 4) {
      const fence = RE_FENCE.exec(line)
      if (fence && !(fence[2]![0] === '`' && fence[3]!.includes('`'))) {
        let j = i + 1
        for (; j < n; j++) {
          const c = RE_FENCE_CLOSE.exec(lines[j]!)
          if (c && c[1]![0] === fence[2]![0] && c[1]!.length >= fence[2]!.length) break
        }
        const end = Math.min(j, n - 1)
        span(i, end, (k) => ({ kind: k === i || (k === j && j < n) ? 'fence' : 'code', first: k === i + 1, last: k === end - 1 || (k === end && j >= n) }))
        i = end + 1
        continue
      }
      // Setext heading: the paragraph above becomes a heading.
      if (afterPara && RE_SETEXT.test(line)) {
        const start = prev!.block
        const level = line.trim()[0] === '=' ? 1 : 2
        span(start, i, (k) => (k === i ? { kind: 'setext' } : { kind: 'h', level }))
        i++
        continue
      }
      const html = htmlBlockStart(line, afterPara)
      if (html) {
        let end = i
        if (html <= 5) while (end < n - 1 && !htmlBlockEnds(html, lines[end]!)) end++
        else while (end < n - 1 && lines[end + 1]!.trim()) end++
        span(i, end, () => ({ kind: 'html' }))
        i = end + 1
        continue
      }
      if (RE_HR.test(line)) {
        one(i, { kind: 'hr' })
        i++
        continue
      }
      const h = RE_H.exec(line)
      if (h) {
        one(i, { kind: 'h', level: h[1]!.trim().length })
        i++
        continue
      }
      const q = RE_QUOTE.exec(line)
      if (q) {
        if (prev?.kind !== 'quote') alert = RE_ALERT.exec(q[2]!.trim())?.[1]!.toLowerCase() ?? ''
        one(i, { kind: 'quote', alert: alert || undefined })
        i++
        continue
      }
      const li = listItem(line, afterPara)
      if (li) {
        inList = true
        const indent = Math.floor(li[1]!.replace(/\t/g, '    ').length / 2)
        if (li[4]) one(i, { kind: 'task', indent, done: /x/i.test(li[4]) })
        else one(i, { kind: /\d/.test(li[2]!) ? 'ol' : 'ul', indent })
        i++
        continue
      }
      if (!afterPara && RE_FNDEF.test(line)) {
        one(i, { kind: 'fndef' })
        i++
        continue
      }
      if (!afterPara && RE_REF.test(line)) {
        one(i, { kind: 'ref' })
        i++
        continue
      }
      // Table: a delimiter row under this line, unless that row is something else first.
      const next = lines[i + 1]
      if (next !== undefined && !RE_SETEXT.test(next) && !RE_HR.test(next) && !RE_LI.test(next) && isTableStart(line, next)) {
        let j = i + 2
        while (j < n && lines[j]!.trim() && !startsBlock(lines[j]!)) j++
        span(i, j - 1, () => ({ kind: 'table' }))
        i = j
        continue
      }
    }
    // Paragraph text (continuing the paragraph above, if any).
    const start = afterPara ? prev!.block : i
    out[i] = { kind: 'p', block: start, blockEnd: i, hard: / {2,}$|\\$/.test(line) }
    for (let k = start; k < i; k++) out[k]!.blockEnd = i
    i++
  }
  return out
}

/** Whether a line starts a block that ends a table. */
function startsBlock(line: string): boolean {
  return indentOf(line) < 4 && (RE_QUOTE.test(line) || RE_H.test(line) || RE_FENCE.test(line) || RE_HR.test(line) || RE_LI.test(line) || htmlBlockStart(line, false) > 0)
}

/** One cell of a table row: its content [from, to) and its segment [start, end) between pipes, as line offsets. */
export interface RowCell {
  from: number
  to: number
  start: number
  end: number
  /** Whether a real pipe closes the cell (only the last cell can lack one). */
  closed: boolean
}

/** Split a table row into cells, by the renderer's rules (unescaped pipes; outer pipes optional). */
export function rowCells(line: string): RowCell[] {
  const pipes: number[] = []
  for (let i = 0; i < line.length; i++) if (line[i] === '|' && line[i - 1] !== '\\') pipes.push(i)
  const first = line.length - line.trimStart().length
  const last = line.trimEnd().length - 1
  const lead = pipes[0] === first
  const trail = pipes.length > (lead ? 1 : 0) && pipes[pipes.length - 1] === last
  const cuts = [lead ? pipes[0]! : -1, ...pipes.slice(lead ? 1 : 0, trail ? pipes.length - 1 : pipes.length), trail ? pipes[pipes.length - 1]! : line.length]
  const out: RowCell[] = []
  for (let k = 0; k + 1 < cuts.length; k++) {
    const start = cuts[k]! + 1
    const end = cuts[k + 1]!
    let from = start
    let to = end
    while (from < end && /\s/.test(line[from]!)) from++
    while (to > from && /\s/.test(line[to - 1]!)) to--
    if (from === to) from = to = Math.min(start + 1, end)
    out.push({ from, to, start, end, closed: k + 2 < cuts.length || trail })
  }
  return out
}

/** Text typed into a cell can't hold newlines or bare pipes. */
export const cellSafe = (s: string) => s.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|')

const alignOf = (c: string) => {
  const t = c.trim()
  return t.startsWith(':') && t.endsWith(':') ? 'center' : t.endsWith(':') ? 'right' : t.startsWith(':') ? 'left' : ''
}

/**
 * A table as an editable grid. Each cell's text is exactly its markdown
 * source, and `data-from`/`data-to` give that source's offsets in the doc.
 */
export function renderTable(lines: string[], first: number, last: number, starts: number[]): string {
  const sep = lines[first + 1]!
  const aligns = rowCells(sep).map((c) => alignOf(sep.slice(c.start, c.end)))
  const cols = rowCells(lines[first]!).length
  const row = (li: number, tag: 'th' | 'td') => {
    const line = lines[li]!
    const cells = rowCells(line)
    let html = '<tr>'
    for (let k = 0; k < cols; k++) {
      const c = cells[k]
      const style = aligns[k] ? ` style="text-align:${aligns[k]}"` : ''
      if (!c) {
        html += `<${tag} class="md-cell-missing" contenteditable="false" data-row="${li}" data-col="${k}"${style}></${tag}>`
        continue
      }
      const at = starts[li]!
      html += `<${tag} data-from="${at + c.from}" data-to="${at + c.to}"${style}>${liveInline(line.slice(c.from, c.to)) || '<br>'}</${tag}>`
    }
    return html + '</tr>'
  }
  const tools =
    '<div class="md-table-tools" contenteditable="false" data-deco>' +
    '<button type="button" data-op="add-row" data-tip="Add a row below">+ Row</button>' +
    '<button type="button" data-op="add-col" data-tip="Add a column to the right">+ Column</button>' +
    '<button type="button" data-op="del-row" data-tip="Delete this row">− Row</button>' +
    '<button type="button" data-op="del-col" data-tip="Delete this column">− Column</button>' +
    '<button type="button" data-op="del-table" data-tip="Delete the whole table">Delete</button>' +
    '</div>'
  let html = `${tools}<table><thead>${row(first, 'th')}</thead><tbody>`
  for (let li = first + 2; li <= last; li++) html += row(li, 'td')
  return html + '</tbody></table>'
}

const mark = (s: string, extra = '') => `<span class="md-mark${extra}">${escapeHtml(s)}</span>`

/**
 * Where the delimiter `m` opened just before `inner` closes, or -1. Skips code,
 * escapes and the other emphasis nested inside (`*a **b** c*`, `***both***`).
 */
function closing(src: string, inner: number, m: string): number {
  const c = m[0]!
  const isWord = (ch: string | undefined) => !!ch && /\w/.test(ch)
  let nested = false
  for (let j = inner; j < src.length; ) {
    if (src[j] === '\\') {
      j += 2
      continue
    }
    const run = /^(`+|\*+|_+|~+)/.exec(src.slice(j, j + 64))?.[0].length ?? 0
    if (!run) {
      j++
      continue
    }
    const after = j + run
    if (src[j] === '`') {
      const end = src.indexOf('`'.repeat(run), after)
      j = end < 0 ? after : end + run
      continue
    }
    if (src[j] !== c || (c === '_' && isWord(src[j - 1]) && isWord(src[after]))) {
      j = after
      continue
    }
    const canOpen = after < src.length && !/\s/.test(src[after]!)
    const canClose = j > inner && !/\s/.test(src[j - 1]!)
    if (run === 3 && nested && canClose) return m.length === 1 ? j + 2 : j + 1
    if (run === m.length || (run > 2 && m.length === 2)) {
      if (canClose) return j
    } else if (run === 3 - m.length) {
      if (nested ? canClose : canOpen) nested = !nested
    }
    j = after
  }
  return -1
}

/** Inline markdown as editable HTML whose text content is exactly `src`. */
export function liveInline(src: string): string {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]!
    if (c === '\\' && i + 1 < n && /[\\`*_{}[\]()#+\-.!|~=<>]/.test(src[i + 1]!)) {
      out += mark(c) + escapeHtml(src[i + 1]!)
      i += 2
      continue
    }
    if (c === '`') {
      let run = 1
      while (src[i + run] === '`') run++
      const fence = '`'.repeat(run)
      const end = src.indexOf(fence, i + run)
      if (end > i) {
        out += `<code spellcheck="false">${mark(fence)}${escapeHtml(src.slice(i + run, end))}${mark(fence)}</code>`
        i = end + run
        continue
      }
    }
    if (c === '!' && src[i + 1] === '[') {
      const img = /^!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(src.slice(i))
      if (img) {
        const url = safeUrl(img[2]!, 'image')
        out += `<span class="md-src">${escapeHtml(img[0])}</span>`
        if (url && url !== '#') out += `<img data-deco contenteditable="false" class="md-img" alt="${escapeHtml(img[1]!)}" src="${escapeHtml(url)}">`
        i += img[0].length
        continue
      }
    }
    if (c === '[') {
      const rest = src.slice(i)
      const link = /^\[((?:[^\]\\]|\\.)*)\]\(((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?)\)/.exec(rest)
      if (link) {
        out += mark('[') + `<span class="md-link">${liveInline(link[1]!)}</span>` + mark(`](${link[2]})`, ' md-url')
        i += link[0].length
        continue
      }
      const fn = /^\[\^([^\]\s]+)\]/.exec(rest)
      if (fn) {
        out += mark('[^') + `<sup class="md-fnref">${escapeHtml(fn[1]!)}</sup>` + mark(']')
        i += fn[0].length
        continue
      }
      const ref = /^\[((?:[^\]\\]|\\.)+)\]\[([^\]]*)\]/.exec(rest)
      if (ref) {
        out += mark('[') + `<span class="md-link">${liveInline(ref[1]!)}</span>` + mark(`][${ref[2]}]`, ' md-url')
        i += ref[0].length
        continue
      }
    }
    if (c === '<') {
      const rest = src.slice(i)
      const auto = /^<([A-Za-z][A-Za-z0-9.+-]{1,31}:[^<>\x00-\x20]*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/.exec(rest)
      if (auto) {
        out += mark('<') + `<span class="md-link">${escapeHtml(auto[1]!)}</span>` + mark('>')
        i += auto[0].length
        continue
      }
      // Simple inline HTML renders as itself; the tags show while editing that line.
      const tag = /^<(b|i|em|strong|del|s|strike|sub|sup|kbd|mark|u|ins|small|q|var|samp|code)>/i.exec(rest)
      const close = tag ? rest.toLowerCase().indexOf(`</${tag[1]!.toLowerCase()}>`, tag[0].length) : -1
      if (tag && close > 0) {
        const t = tag[1]!.toLowerCase()
        const inner = rest.slice(tag[0].length, close)
        out += mark(tag[0]) + `<${t}>${t === 'code' ? escapeHtml(inner) : liveInline(inner)}</${t}>` + mark(rest.slice(close, close + t.length + 3))
        i += close + t.length + 3
        continue
      }
      const any = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|^<!--[\s\S]*?-->/.exec(rest)
      if (any) {
        out += `<span class="md-html">${escapeHtml(any[0])}</span>`
        i += any[0].length
        continue
      }
    }
    const boundary = i === 0 || /[\s(*_~]/.test(src[i - 1]!)
    if ((c === 'h' || c === 'w' || c === 'f') && boundary) {
      const url = /^(?:https?:\/\/|ftp:\/\/|www\.)[\w-]+(?:\.[\w-]+)*[^\s<]*/.exec(src.slice(i))
      if (url) {
        const link = url[0].replace(/[?!.,:*_~]+$/, '')
        out += `<span class="md-link">${escapeHtml(link)}</span>`
        i += link.length
        continue
      }
    }
    if (/[\w.+-]/.test(c) && (i === 0 || !/[\w.+-]/.test(src[i - 1]!))) {
      const email = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(src.slice(i))
      if (email && !/[-_]$/.test(email[0])) {
        out += `<span class="md-link">${escapeHtml(email[0])}</span>`
        i += email[0].length
        continue
      }
    }
    let matched = false
    for (const [m, tag] of [['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['*', 'em'], ['_', 'em'], ['~', 'del']] as const) {
      if (!src.startsWith(m, i)) continue
      const inner = i + m.length
      if (inner >= n || /\s/.test(src[inner]!)) continue
      const end = closing(src, inner, m)
      if (end < 0) continue
      if (m[0] === '_' && ((i > 0 && /\w/.test(src[i - 1]!)) || /\w/.test(src[end + m.length] ?? ''))) continue
      out += `<${tag}>${mark(m)}${liveInline(src.slice(inner, end))}${mark(m)}</${tag}>`
      i = end + m.length
      matched = true
      break
    }
    if (matched) continue
    out += escapeHtml(c)
    i++
  }
  return out
}

/** One source line as editable HTML (text content === line). */
function renderLine(line: string, info: LineInfo): string {
  switch (info.kind) {
    case 'blank':
      return line ? escapeHtml(line) : '<br>'
    case 'h': {
      const m = RE_H.exec(line)
      if (!m) return liveInline(line) || '<br>' // setext heading text
      return mark(m[1]!) + (liveInline(m[2]!.replace(/[ \t]+#+[ \t]*$/, '')) || '<br>') + mark(/[ \t]+#+[ \t]*$/.exec(m[2]!)?.[0] ?? '')
    }
    case 'fndef': {
      const m = RE_FNDEF.exec(line)!
      return `<span class="md-fn-label">${escapeHtml(m[1]!)}</span>` + (liveInline(m[2]!) || '<br>')
    }
    case 'quote': {
      const m = RE_QUOTE.exec(line)!
      const alert = RE_ALERT.exec(m[2]!.trim())
      if (alert && info.alert) {
        // `> [!NOTE]` shows as the alert's title until the caret is on it.
        const title = alert[1]![0]!.toUpperCase() + alert[1]!.slice(1).toLowerCase()
        return mark(m[1]!) + mark(m[2]!) + `<span data-deco contenteditable="false" class="md-alert-title">${title}</span>`
      }
      return mark(m[1]!) + (liveInline(m[2]!) || '<br>')
    }
    case 'ul':
    case 'ol':
    case 'task': {
      const m = RE_LI.exec(line)!
      const gutter = m[1]! + m[2]! + m[3]! + (m[4] ?? '')
      const check = info.kind === 'task' ? `<span data-deco contenteditable="false" class="md-check${info.done ? ' is-done' : ''}"></span>` : ''
      return `<span class="md-gutter">${escapeHtml(gutter)}</span>${check}<span class="md-li-body">${liveInline(m[5]!) || '<br>'}</span>`
    }
    case 'hr':
    case 'fence':
    case 'setext':
    case 'code':
    case 'icode':
    case 'html':
    case 'ref':
      return escapeHtml(line) || '<br>'
    case 'table':
      return line.split('|').map((cell) => liveInline(cell)).join(mark('|')) || '<br>'
    default:
      return liveInline(line) || '<br>'
  }
}

function lineClass(info: LineInfo, i: number): string {
  const c = ['md-line', `ml-${info.kind}`]
  if (info.kind === 'h') c.push(`ml-h${info.level}`)
  if (info.alert) c.push('ml-alert', `ml-alert-${info.alert}`)
  // Lines of one paragraph show joined (as rendered) until the caret enters it.
  if (info.kind === 'p' && info.block !== info.blockEnd) c.push(i === info.blockEnd ? 'ml-para ml-plast' : info.hard ? 'ml-para ml-hard' : 'ml-para')
  if (info.done) c.push('ml-done')
  if (info.first) c.push('ml-code-first')
  if (info.last) c.push('ml-code-last')
  return c.join(' ')
}

/** Text of a line element: its text nodes, minus decorations. */
function lineText(el: Element): string {
  let s = ''
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest('[data-deco]')) s += (n as Text).data
  return s.replace(/\u200b/g, '')
}

/** Characters of `root`'s text (minus decorations) before the DOM position (node, offset). */
function colIn(root: Element, node: Node, offset: number): number {
  let col = 0
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  if (node.nodeType === Node.TEXT_NODE && !node.parentElement?.closest('[data-deco]')) {
    col = offset
    for (let t = walker.nextNode(); t && t !== node; t = walker.nextNode()) if (!t.parentElement?.closest('[data-deco]')) col += (t as Text).data.length
    return col
  }
  const target = node.nodeType === Node.TEXT_NODE ? node : node.childNodes[offset] ?? null
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (target && (target === t || (target.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) || target.contains(t))) break
    if (!t.parentElement?.closest('[data-deco]')) col += (t as Text).data.length
  }
  return col
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export class LiveMarkdownEditor {
  readonly el: HTMLDivElement
  private content: HTMLDivElement
  private caretLayer: HTMLDivElement
  private text: string
  private lines: string[] = []
  private infos: LineInfo[] = []
  private lineEls: HTMLElement[] = []
  private sigs: string[] = []
  private starts: number[] = []
  private widgets = new Map<string, HTMLElement>()
  private active: [number, number] = [-1, -1]
  private composing = false
  private compositionBase = ''
  private compositionCell: [number, number, HTMLElement | null] | null = null
  private remoteDuringComposition: RemoteDeltaList[] = []
  private relSel: [Y.RelativePosition, Y.RelativePosition] | null = null
  private remoteCarets: RemoteCaret[] = []
  private disposed = false
  private offs: (() => void)[] = []

  constructor(
    host: HTMLElement,
    private opts: LiveEditorOptions,
  ) {
    const el = (this.el = document.createElement('div'))
    el.className = `inkspace-md-editor inkspace-md-live ${opts.className ?? ''}`
    const content = (this.content = document.createElement('div'))
    content.className = 'inkspace-live inkspace-prose'
    content.contentEditable = 'true'
    content.spellcheck = true
    content.setAttribute('role', 'textbox')
    content.setAttribute('aria-multiline', 'true')
    content.setAttribute('aria-label', 'Document')
    content.dataset.placeholder = (opts.placeholder ?? '').split('\n').pop() ?? ''
    this.caretLayer = document.createElement('div')
    this.caretLayer.className = 'inkspace-md-carets'
    el.append(content, this.caretLayer)
    host.append(el)
    this.text = opts.ytext.toString()

    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K | string, fn: (e: any) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, fn, o)
      this.offs.push(() => t.removeEventListener(type, fn, o))
    }
    on(content, 'beforeinput', this.onBeforeInput)
    on(content, 'keydown', this.onKeyDown)
    on(content, 'compositionstart', this.onCompositionStart)
    on(content, 'compositionend', this.onCompositionEnd)
    on(content, 'copy', (e: ClipboardEvent) => this.onCopy(e, false))
    on(content, 'cut', (e: ClipboardEvent) => this.onCopy(e, true))
    on(content, 'paste', this.onPaste)
    on(content, 'drop', (e: DragEvent) => e.preventDefault())
    on(content, 'pointerdown', this.onPointerDown)
    on(content, 'wheel', (e: WheelEvent) => {
      const s = host
      if (s.scrollHeight > s.clientHeight && !e.ctrlKey) e.stopPropagation()
    }, { passive: true })
    on(document, 'selectionchange', this.onSelectionChange)
    opts.ytext.observe(this.onRemote)
    this.render()
  }

  get value() {
    return this.text
  }

  /** Markdown offset of the caret (or selection start). */
  get caret() {
    return this.ordered()[0]
  }

  focus() {
    this.content.focus({ preventScroll: true })
    if (this.opts.selectAll) this.setSelection(0, this.text.length)
    else {
      const at = Math.min(this.opts.caret ?? this.text.length, this.text.length)
      this.setSelection(at, at)
    }
    this.onSelectionChange()
  }

  destroy() {
    if (this.disposed) return
    this.disposed = true
    this.opts.ytext.unobserve(this.onRemote)
    for (const off of this.offs) off()
    this.el.remove()
  }

  setRemoteCarets(carets: RemoteCaret[]) {
    this.remoteCarets = carets
    this.renderCarets()
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private render() {
    const lines = this.text.split('\n')
    const infos = analyzeLines(lines)
    const code = this.highlight(lines, infos)
    const sigs = lines.map((l, i) => {
      const f = infos[i]!
      return `${lineClass(f, i)}|${f.indent ?? ''}|${l}|${code[i] ?? ''}`
    })
    // Patch only the lines that changed (common prefix and suffix stay).
    const old = this.sigs
    let p = 0
    while (p < old.length && p < sigs.length && old[p] === sigs[p]) p++
    let s = 0
    while (s < old.length - p && s < sigs.length - p && old[old.length - 1 - s] === sigs[sigs.length - 1 - s]) s++
    const removed = this.lineEls.splice(p, old.length - p - s)
    const anchor = this.lineEls[p] ?? null
    const fresh: HTMLElement[] = []
    for (let i = p; i < sigs.length - s; i++) {
      const el = document.createElement('div')
      el.className = lineClass(infos[i]!, i)
      if (infos[i]!.indent !== undefined) el.style.setProperty('--indent', String(infos[i]!.indent))
      el.innerHTML = code[i] || renderLine(lines[i]!, infos[i]!)
      if (/^(code|icode|fence|table|html|ref)$/.test(infos[i]!.kind)) el.spellcheck = false
      fresh.push(el)
    }
    for (const r of removed) r.remove()
    for (const f of fresh) this.content.insertBefore(f, anchor)
    this.lineEls.splice(p, 0, ...fresh)
    this.lines = lines
    this.infos = infos
    this.sigs = sigs
    this.starts = []
    let at = 0
    for (const l of lines) {
      this.starts.push(at)
      at += l.length + 1
    }
    this.renderWidgets()
    this.el.classList.toggle('is-empty', this.text === '')
    for (const el of this.content.querySelectorAll('.is-active')) el.classList.remove('is-active')
    this.active = [-1, -1]
    this.updateActive()
    this.opts.onResize?.(this.content.offsetHeight)
  }

  /** Highlighted HTML for the lines of fenced code whose language is known and loaded. */
  private highlight(lines: string[], infos: LineInfo[]): (string | undefined)[] {
    const out: (string | undefined)[] = []
    for (let i = 0; i < infos.length; i++) {
      const f = infos[i]!
      if (f.kind !== 'fence' || f.block !== i) continue
      let end = i + 1
      while (end <= f.blockEnd && infos[end]!.kind === 'code') end++
      const html = highlightCode(lines.slice(i + 1, end).join('\n'), RE_FENCE.exec(lines[i]!)?.[3] ?? '', this.onHighlighter)
      if (html !== null) splitHighlighted(html).forEach((l, k) => (out[i + 1 + k] = l))
      i = f.blockEnd
    }
    return out
  }

  /** A grammar arrived: redraw the code, keeping the caret. An IME composition redraws when it ends. */
  private onHighlighter = () => {
    if (this.disposed || this.composing) return
    const sel = document.activeElement === this.content ? this.readSelection() : null
    this.render()
    if (sel) this.setSelection(sel[0], sel[1])
  }

  /** Tables edit as grids; their source lines stay in the DOM, hidden. */
  private renderWidgets() {
    const keep = new Map<string, HTMLElement>()
    for (let i = 0; i < this.infos.length; i++) {
      const f = this.infos[i]!
      if (f.kind !== 'table' || f.block !== i) continue
      const src = this.lines.slice(i, f.blockEnd + 1).join('\n')
      // Cells carry doc offsets, so a table rebuilds when text before it moves.
      const key = `${this.starts[i]}\u0000${src}`
      let w = this.widgets.get(key)
      if (!w) {
        w = document.createElement('div')
        w.className = 'md-widget md-table-widget'
        w.innerHTML = renderTable(this.lines, i, f.blockEnd, this.starts)
      }
      w.dataset.line = String(i)
      const first = this.lineEls[i]!
      if (w.nextSibling !== first) this.content.insertBefore(w, first)
      keep.set(key, w)
    }
    for (const [k, w] of this.widgets) if (!keep.has(k)) w.remove()
    this.widgets = keep
  }

  /** Reveal markdown on the block holding the caret; everything else stays rendered. */
  private updateActive() {
    const sel = this.readSelection()
    let range: [number, number] = [-1, -1]
    if (sel && document.activeElement === this.content) {
      const line = this.lineAt(sel[1])
      const f = this.infos[line]
      if (f) range = [f.block, f.blockEnd]
    }
    this.markCell(sel && document.activeElement === this.content ? sel[1] : -1)
    if (range[0] === this.active[0] && range[1] === this.active[1]) return
    const [a0, a1] = this.active
    for (let i = Math.max(0, a0); i <= a1 && i < this.lineEls.length; i++) this.lineEls[i]!.classList.remove('is-active')
    for (let i = Math.max(0, range[0]); i <= range[1] && i < this.lineEls.length; i++) this.lineEls[i]!.classList.add('is-active')
    this.active = range
    this.opts.onResize?.(this.content.offsetHeight)
    this.renderCarets()
  }

  private renderCarets() {
    this.caretLayer.textContent = ''
    if (!this.remoteCarets.length) return
    const box = this.el.getBoundingClientRect()
    const scale = box.width / (this.el.offsetWidth || 1) || 1
    for (const c of this.remoteCarets) {
      const pos = this.domAt(Math.min(c.head, this.text.length))
      if (!pos) continue
      const r = document.createRange()
      r.setStart(pos[0], pos[1])
      r.collapse(true)
      const rect = r.getClientRects()[0] ?? (pos[0] instanceof Element ? pos[0].getBoundingClientRect() : pos[0].parentElement?.getBoundingClientRect())
      if (!rect) continue
      const caret = document.createElement('div')
      caret.className = 'inkspace-md-remote-caret'
      caret.style.setProperty('--caret-color', c.color)
      caret.style.transform = `translate(${(rect.left - box.left) / scale}px, ${(rect.top - box.top) / scale}px)`
      caret.style.height = `${(rect.height || 20) / scale}px`
      caret.dataset.name = c.name
      this.caretLayer.append(caret)
    }
  }

  // -------------------------------------------------------------------------
  // Positions: markdown offsets <-> DOM
  // -------------------------------------------------------------------------

  private lineAt(pos: number): number {
    let lo = 0
    let hi = this.starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.starts[mid]! <= pos) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** The markdown offset of a DOM position inside the editor. */
  private offsetOf(node: Node, offset: number): number | null {
    let n: Node | null = node
    while (n && n.parentNode !== this.content) n = n.parentNode
    if (!n) {
      if (node === this.content) {
        // Between children: count the lines before.
        const child = this.content.childNodes[offset]
        if (!child) return this.text.length
        return this.offsetOf(child, 0)
      }
      return null
    }
    const el = n as HTMLElement
    if (el.classList?.contains('md-widget')) {
      // Inside a table grid: offsets count within the cell's source.
      const start = Number(el.dataset.line)
      const from = (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element))?.closest<HTMLElement>('[data-from]')
      if (from && el.contains(from)) return Math.min(Number(from.dataset.from) + colIn(from, node, offset), Number(from.dataset.to))
      const child = node.nodeType === Node.ELEMENT_NODE ? (node as Element).childNodes[offset] : null
      const next = child instanceof Element ? (child.matches('[data-from]') ? child : child.querySelector('[data-from]')) : null
      if (next instanceof HTMLElement) return Number(next.dataset.from)
      const cells = el.querySelectorAll<HTMLElement>('[data-from]')
      const lastCell = cells[cells.length - 1]
      return lastCell ? Number(lastCell.dataset.to) : this.starts[start] ?? 0
    }
    const line = this.lineEls.indexOf(el)
    if (line < 0) return null
    return this.starts[line]! + Math.min(colIn(el, node, offset), this.lines[line]!.length)
  }

  /** The DOM position of a markdown offset. */
  private domAt(pos: number): [Node, number] | null {
    const line = this.lineAt(pos)
    let el: HTMLElement | undefined = this.lineEls[line]
    let col = pos - this.starts[line]!
    if (this.infos[line]?.kind === 'table') {
      const cell = this.cellEl(pos)
      if (cell) {
        el = cell
        col = Math.max(0, Math.min(pos, Number(cell.dataset.to)) - Number(cell.dataset.from))
      }
    }
    if (!el) return null
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let last: Text | null = null
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (t.parentElement?.closest('[data-deco]')) continue
      const len = (t as Text).data.length
      // At a boundary, prefer the start of the next node unless this is the end of the line.
      if (col < len) return [t, col]
      last = t as Text
      col -= len
    }
    if (last) return [last, last.data.length]
    return [el, 0]
  }

  private readSelection(): [number, number] | null {
    const sel = document.getSelection()
    if (!sel || !sel.rangeCount || !this.content.contains(sel.anchorNode)) return null
    const a = this.offsetOf(sel.anchorNode!, sel.anchorOffset)
    const b = this.offsetOf(sel.focusNode!, sel.focusOffset)
    if (a === null || b === null) return null
    return [a, b]
  }

  private ordered(): [number, number] {
    const s = this.readSelection() ?? [this.text.length, this.text.length]
    return [Math.min(s[0], s[1]), Math.max(s[0], s[1])]
  }

  private setSelection(anchor: number, head = anchor) {
    // Reveal the target line first, so markers the caret lands in are visible.
    this.updateActiveFor(head)
    const a = this.domAt(anchor)
    const b = this.domAt(head)
    const sel = document.getSelection()
    if (!a || !b || !sel) return
    sel.setBaseAndExtent(a[0], a[1], b[0], b[1])
  }

  private updateActiveFor(pos: number) {
    const f = this.infos[this.lineAt(pos)]
    if (!f) return
    const range: [number, number] = [f.block, f.blockEnd]
    this.markCell(pos)
    if (range[0] === this.active[0] && range[1] === this.active[1]) return
    for (let i = Math.max(0, this.active[0]); i <= this.active[1] && i < this.lineEls.length; i++) this.lineEls[i]!.classList.remove('is-active')
    for (let i = range[0]; i <= range[1]; i++) this.lineEls[i]?.classList.add('is-active')
    this.active = range
  }

  /** Show the markers of the table cell holding `pos`, and the tools of its table. */
  private markCell(pos: number) {
    const cell = pos >= 0 ? this.cellEl(pos, false) : null
    for (const el of this.content.querySelectorAll('.md-table-widget .is-active, .md-table-widget.is-current')) {
      if (el !== cell && !(cell && el.contains(cell))) el.classList.remove('is-active', 'is-current')
    }
    if (!cell) return
    cell.classList.add('is-active')
    cell.closest('.md-table-widget')?.classList.add('is-current')
  }

  // -------------------------------------------------------------------------
  // Tables
  // -------------------------------------------------------------------------

  private widgetFor(line: number): HTMLElement | null {
    const f = this.infos[line]
    if (!f || f.kind !== 'table') return null
    for (const w of this.widgets.values()) if (Number(w.dataset.line) === f.block) return w
    return null
  }

  /** The grid cell showing `pos`: the one containing it or, with `nearest`, the closest. */
  private cellEl(pos: number, nearest = true): HTMLElement | null {
    const w = this.widgetFor(this.lineAt(pos))
    if (!w) return null
    let best: HTMLElement | null = null
    let bestD = Infinity
    for (const c of w.querySelectorAll<HTMLElement>('[data-from]')) {
      const from = Number(c.dataset.from)
      const to = Number(c.dataset.to)
      const d = pos < from ? from - pos : pos > to ? pos - to : 0
      if (d < bestD) [best, bestD] = [c, d]
      if (d === 0) break
    }
    return bestD === 0 || nearest ? best : null
  }

  private inTable(pos: number) {
    return this.infos[this.lineAt(pos)]?.kind === 'table'
  }

  /** The cell (row line, column, doc offsets) holding `pos`, from the model. */
  private cellAt(pos: number): { line: number; col: number; from: number; to: number } | null {
    const line = this.lineAt(pos)
    const f = this.infos[line]
    if (!f || f.kind !== 'table' || line === f.block + 1) return null
    const at = this.starts[line]!
    const cells = rowCells(this.lines[line]!)
    const col = cells.findIndex((c) => pos - at >= c.from && pos - at <= c.to)
    if (col < 0) return null
    return { line, col, from: at + cells[col]!.from, to: at + cells[col]!.to }
  }

  /** Header and body rows of the table holding `line` (the separator is skipped). */
  private tableRows(line: number): number[] {
    const f = this.infos[line]!
    const rows = [f.block]
    for (let i = f.block + 2; i <= f.blockEnd; i++) rows.push(i)
    return rows
  }

  /** Put the caret at the end of a cell, adding cells to a short row first. */
  private focusCell(line: number, col: number) {
    let cells = rowCells(this.lines[line]!)
    if (col >= cells.length) {
      const end = this.starts[line]! + this.lines[line]!.length
      const pad = (cells[cells.length - 1]?.closed ? '' : ' |') + '  |'.repeat(col + 1 - cells.length)
      this.applyEdits([{ from: end, to: end, insert: pad }])
      cells = rowCells(this.lines[line]!)
    }
    const c = cells[Math.min(col, cells.length - 1)]!
    this.setSelection(this.starts[line]! + c.to)
    this.captureSelection()
    this.scrollCaretIntoView()
  }

  private addRow(after: number, focusCol = 0) {
    const f = this.infos[after]!
    const at = after === f.block ? after + 1 : after // never between the header and the separator
    const cols = rowCells(this.lines[f.block]!).length
    const end = this.starts[at]! + this.lines[at]!.length
    this.applyEdits([{ from: end, to: end, insert: '\n|' + '  |'.repeat(cols) }])
    this.focusCell(at + 1, focusCol)
  }

  /** The table tools: add or delete the caret's row or column, or the table. Deleting the last one deletes the table. */
  private tableOp(op: string) {
    const [s] = this.ordered()
    const cell = this.cellAt(s)
    if (!cell) return
    const block = this.infos[cell.line]!.block
    const rows = this.tableRows(cell.line)
    const cols = rowCells(this.lines[block]!).length
    if (op === 'del-table' || (op === 'del-row' && rows.length === 1) || (op === 'del-col' && cols <= 1)) {
      // Leaves an empty line to type on.
      const last = this.infos[cell.line]!.blockEnd
      return this.replace(this.starts[block]!, this.starts[last]! + this.lines[last]!.length, '')
    }
    if (op === 'add-row') return this.addRow(cell.line, cell.col)
    if (op === 'del-row') {
      if (cell.line === block) return // the header row stays while there are rows under it
      const from = this.starts[cell.line]! - 1
      this.applyEdits([{ from, to: from + 1 + this.lines[cell.line]!.length, insert: '' }])
      const r = rows.indexOf(cell.line)
      const dest = r + 1 < rows.length ? cell.line : rows[r - 1]!
      return this.focusCell(dest, cell.col)
    }
    if (op === 'add-col' || op === 'del-col') {
      const edits: TextEdit[] = []
      for (const li of [block, block + 1, ...rows.slice(1)]) {
        const line = this.lines[li]!
        const c = rowCells(line)[cell.col]
        const at = this.starts[li]!
        if (!c) continue
        if (op === 'add-col') {
          const fill = li === block + 1 ? ' --- ' : '  '
          if (c.closed) edits.push({ from: at + c.end, to: at + c.end, insert: '|' + fill })
          else edits.push({ from: at + line.length, to: at + line.length, insert: ' |' + fill + '|' })
        } else if (c.closed) edits.push({ from: at + c.start, to: at + c.end + 1, insert: '' })
        else edits.push({ from: at + c.start - 1, to: at + line.length, insert: '' })
      }
      this.applyEdits(edits)
      return this.focusCell(cell.line, op === 'add-col' ? cell.col + 1 : Math.max(0, cell.col - 1))
    }
  }

  /** Move between cells: Tab / Shift+Tab, and Enter to the cell below (adding a row at the end). */
  private stepCell(dir: 'next' | 'prev' | 'down') {
    const [s] = this.ordered()
    const cell = this.cellAt(s)
    if (!cell) return
    const rows = this.tableRows(cell.line)
    const r = rows.indexOf(cell.line)
    const cols = rowCells(this.lines[rows[0]!]!).length
    if (dir === 'down') return r + 1 < rows.length ? this.focusCell(rows[r + 1]!, cell.col) : this.addRow(cell.line, cell.col)
    if (dir === 'next') {
      if (cell.col + 1 < cols) return this.focusCell(cell.line, cell.col + 1)
      return r + 1 < rows.length ? this.focusCell(rows[r + 1]!, 0) : this.addRow(cell.line, 0)
    }
    if (cell.col > 0) return this.focusCell(cell.line, cell.col - 1)
    if (r > 0) this.focusCell(rows[r - 1]!, cols - 1)
  }

  /**
   * Typing or deleting inside a table stays inside cells: newlines become
   * spaces, pipes are escaped, and a selection across cells clears each part.
   * Returns false for input it leaves to the normal path (undo, formatting).
   */
  private tableInput(type: string, s: number, t: number, data: string, target: [number, number] | null): boolean {
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      this.stepCell('down')
      return true
    }
    const isInsert = type === 'insertText' || type === 'insertReplacementText' || type === 'insertFromPaste' || type === 'insertFromDrop'
    if (!isInsert && !type.startsWith('delete')) return false
    const a = this.cellAt(s)
    const b = this.cellAt(t)
    const insert = isInsert ? cellSafe(data) : ''
    if (s !== t && !(a && b && a.line === b.line && a.col === b.col)) {
      this.clearCells(s, t, insert)
      return true
    }
    if (!a) return true
    if (s !== t || isInsert) {
      const r = type === 'insertReplacementText' && target ? target : [s, t]
      this.replace(Math.max(a.from, r[0]), Math.min(a.to, r[1]), insert)
      return true
    }
    // A collapsed delete never goes past the cell's edges.
    const back = type.includes('Backward')
    const one: [number, number] = back
      ? [s - (/[\uDC00-\uDFFF]/.test(this.text[s - 1] ?? '') ? 2 : 1), s]
      : [s, s + (/[\uD800-\uDBFF]/.test(this.text[s] ?? '') ? 2 : 1)]
    const [from, to] = target && target[1] > target[0] ? target : one
    const f = Math.max(a.from, from)
    const e = Math.min(a.to, to)
    if (e > f) this.replace(f, e, '')
    return true
  }

  /** Delete the selected part of every cell in [s, t) and type `insert` into the first. */
  private clearCells(s: number, t: number, insert: string) {
    const edits: TextEdit[] = []
    for (let li = this.lineAt(s); li <= this.lineAt(t); li++) {
      const f = this.infos[li]
      if (!f || f.kind !== 'table' || li === f.block + 1) continue
      for (const c of rowCells(this.lines[li]!)) {
        const from = Math.max(s, this.starts[li]! + c.from)
        const to = Math.min(t, this.starts[li]! + c.to)
        if (to > from || (to === from && !edits.length && from === s)) edits.push({ from, to, insert: '' })
      }
    }
    if (!edits.length) return
    edits.sort((x, y) => x.from - y.from)
    edits[0]!.insert = insert
    const caret = edits[0]!.from + insert.length
    this.applyEdits(edits)
    this.setSelection(caret)
    this.captureSelection()
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  /** Apply several non-overlapping edits as one change (one undo step). */
  private applyEdits(edits: TextEdit[]) {
    const sorted = [...edits].sort((x, y) => y.from - x.from)
    let next = this.text
    for (const e of sorted) next = next.slice(0, e.from) + e.insert + next.slice(e.to)
    if (next === this.text) return
    const { ytext, origin } = this.opts
    ytext.doc!.transact(() => {
      for (const e of sorted) {
        if (e.to > e.from) ytext.delete(e.from, e.to - e.from)
        if (e.insert) ytext.insert(e.from, e.insert)
      }
    }, origin)
    this.text = next
    this.render()
  }

  /** Replace [from, to) of the markdown and put the caret (or selection) at the given offsets. */
  private replace(from: number, to: number, insert: string, selStart = from + insert.length, selEnd = selStart) {
    this.applyEdits([{ from, to, insert }])
    this.setSelection(selStart, selEnd)
    this.captureSelection()
    this.scrollCaretIntoView()
  }

  private onBeforeInput = (e: InputEvent) => {
    if (this.composing || e.inputType === 'insertCompositionText') return
    e.preventDefault()
    const [s, t] = this.ordered()
    const targets = e.getTargetRanges?.() ?? []
    const fromTarget = (): [number, number] | null => {
      const r = targets[0]
      if (!r) return null
      const a = this.offsetOf(r.startContainer, r.startOffset)
      const b = this.offsetOf(r.endContainer, r.endOffset)
      return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)]
    }
    const data = e.data ?? e.dataTransfer?.getData('text/plain') ?? ''
    if ((this.inTable(s) || this.inTable(t)) && this.tableInput(e.inputType, s, t, data, fromTarget())) return
    if (s === t && this.besideTable(s, e.inputType)) return
    switch (e.inputType) {
      case 'insertText':
      case 'insertReplacementText': {
        const r = e.inputType === 'insertReplacementText' ? fromTarget() ?? [s, t] : [s, t]
        this.replace(r[0], r[1], data)
        return
      }
      case 'insertParagraph':
      case 'insertLineBreak':
        this.newline(e.inputType === 'insertLineBreak')
        return
      case 'insertFromPaste':
      case 'insertFromDrop':
        this.replace(s, t, data.replace(/\r\n?/g, '\n'))
        return
      case 'deleteContentBackward':
      case 'deleteContentForward': {
        if (s !== t) return this.replace(s, t, '')
        const back = e.inputType === 'deleteContentBackward'
        if (back && s === 0) return
        if (!back && s === this.text.length) return
        // One character (a whole surrogate pair or a joined line).
        if (back) {
          const cut = s >= 2 && /[\uDC00-\uDFFF]/.test(this.text[s - 1]!) ? 2 : 1
          return this.replace(s - cut, s, '')
        }
        const cut = /[\uD800-\uDBFF]/.test(this.text[s]!) ? 2 : 1
        return this.replace(s, s + cut, '')
      }
      case 'historyUndo':
        return this.opts.onUndo?.()
      case 'historyRedo':
        return this.opts.onRedo?.()
      case 'formatBold':
        return this.format('bold')
      case 'formatItalic':
        return this.format('italic')
      case 'formatStrikeThrough':
        return this.format('strike')
      default:
        if (e.inputType.startsWith('delete')) {
          const r = fromTarget()
          if (r && r[1] > r[0]) return this.replace(r[0], r[1], '')
          if (s !== t) return this.replace(s, t, '')
        }
    }
  }

  /**
   * Backspace at the start of the line below a table, or Delete at the end of
   * the line above one, would merge text into a row: step into the table
   * instead (an empty line is just removed).
   */
  private besideTable(s: number, type: string): boolean {
    const line = this.lineAt(s)
    const empty = this.lines[line] === ''
    if (type === 'deleteContentBackward' && s === this.starts[line] && line > 0 && this.infos[line - 1]!.kind === 'table') {
      if (empty) this.replace(s - 1, s, '')
      else this.focusCell(line - 1, rowCells(this.lines[line - 1]!).length - 1)
      return true
    }
    const end = this.starts[line]! + this.lines[line]!.length
    if (type === 'deleteContentForward' && s === end && this.infos[line + 1]?.kind === 'table') {
      if (empty && line > 0) this.replace(s - 1, s, '')
      return true
    }
    return false
  }

  private onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (this.composing || e.isComposing) return
    const mod = isMac() ? e.metaKey : e.ctrlKey
    const k = e.key.toLowerCase()
    if (e.key === 'Escape' || (mod && e.key === 'Enter')) {
      e.preventDefault()
      return this.opts.onExit?.()
    }
    if (mod && k === 'z') {
      e.preventDefault()
      return e.shiftKey ? this.opts.onRedo?.() : this.opts.onUndo?.()
    }
    if (mod && k === 'y') {
      e.preventDefault()
      return this.opts.onRedo?.()
    }
    if (mod && (k === '/' || e.code === 'Slash') && this.opts.onToggleSource) {
      e.preventDefault()
      return this.opts.onToggleSource(this.ordered()[0])
    }
    if (mod && !e.shiftKey && !e.altKey) {
      if (k === 'b') return (e.preventDefault(), this.format('bold'))
      if (k === 'i') return (e.preventDefault(), this.format('italic'))
      if (k === 'e') return (e.preventDefault(), this.format('code'))
      if (k === 'k') return (e.preventDefault(), this.format('link'))
    }
    if (mod && e.shiftKey && k === 'x') return (e.preventDefault(), this.format('strike'))
    if (mod && e.shiftKey && k === 'h') return (e.preventDefault(), this.format('mark'))
    const inTable = this.inTable(this.ordered()[0])
    if (e.key === 'Enter') {
      e.preventDefault()
      return inTable ? this.stepCell('down') : this.newline(e.shiftKey)
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      return inTable ? this.stepCell(e.shiftKey ? 'prev' : 'next') : this.indent(e.shiftKey)
    }
    if (inTable && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !mod && !e.altKey) this.leaveTable(e)
  }

  /**
   * Arrowing out of a table that starts or ends the doc adds a line to land
   * on, so there is always somewhere to type above and below a table.
   */
  private leaveTable(e: KeyboardEvent) {
    const cell = this.cellAt(this.ordered()[0])
    if (!cell) return
    const f = this.infos[cell.line]!
    if (e.key === 'ArrowDown' && cell.line === f.blockEnd && f.blockEnd === this.lines.length - 1) {
      e.preventDefault()
      this.replace(this.text.length, this.text.length, '\n')
    } else if (e.key === 'ArrowUp' && cell.line === f.block && f.block === 0) {
      e.preventDefault()
      this.replace(0, 0, '\n', 0)
    }
  }

  private newline(soft: boolean) {
    const [s, t] = this.ordered()
    const lineStart = this.text.lastIndexOf('\n', s - 1) + 1
    const line = this.text.slice(lineStart, s)
    if (!soft && s === t) {
      const m = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/.exec(line)
      const q = /^(\s*>\s?)/.exec(line)
      if (m) {
        if (!line.slice(m[0].length).trim()) return this.replace(lineStart, s, '') // empty item ends the list
        const bullet = m[3] ? `${parseInt(m[3], 10) + 1}${m[4]}` : m[2]
        return this.replace(s, t, `\n${m[1]}${bullet}${m[5]}${m[6] ? '[ ] ' : ''}`)
      }
      if (q) {
        if (!line.slice(q[0].length).trim()) return this.replace(lineStart, s, '')
        return this.replace(s, t, `\n${q[1]}`)
      }
    }
    this.replace(s, t, '\n')
  }

  private get doc(): SourceDoc {
    return { text: this.text, lines: this.lines, infos: this.infos, starts: this.starts }
  }

  /** Toggle a format on the selection: an inline mark, a block type or a link. Returns false where it can't apply. */
  format(format: Format): boolean {
    if (this.composing) return false
    const change = applyFormat(this.doc, ...this.ordered(), format)
    if (document.activeElement !== this.content) this.content.focus({ preventScroll: true })
    if (!change) return false
    this.applyEdits(change.edits)
    this.setSelection(change.start, change.end)
    this.captureSelection()
    this.scrollCaretIntoView()
    return true
  }

  /** The formats at the caret, or shared by the whole selection. */
  activeFormats(): Set<Format> {
    return activeFormats(this.doc, ...this.ordered())
  }

  private indent(outdent: boolean) {
    const [s, t] = this.ordered()
    const v = this.text
    const start = v.lastIndexOf('\n', s - 1) + 1
    const endIdx = v.indexOf('\n', t)
    const end = endIdx < 0 ? v.length : endIdx
    let first = 0
    let total = 0
    const next = v.slice(start, end).split('\n').map((l, i) => {
      if (outdent) {
        const cut = l.startsWith('  ') ? 2 : /^[ \t]/.test(l) ? 1 : 0
        if (i === 0) first = -cut
        total -= cut
        return l.slice(cut)
      }
      if (i === 0) first = 2
      total += 2
      return '  ' + l
    })
    this.replace(start, end, next.join('\n'), Math.max(start, s + first), t + total)
  }

  private onCopy(e: ClipboardEvent, cut: boolean) {
    const [s, t] = this.ordered()
    if (s === t) return
    e.preventDefault()
    const md = this.text.slice(s, t)
    e.clipboardData?.setData('text/plain', md)
    e.clipboardData?.setData('text/html', renderMarkdown(md))
    if (cut) this.replace(s, t, '')
  }

  private onPaste = (e: ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!text) return
    const [s, t] = this.ordered()
    this.replace(s, t, text.replace(/\r\n?/g, '\n'))
  }

  private onPointerDown = (e: PointerEvent) => {
    e.stopPropagation()
    const target = e.target as HTMLElement
    const check = target.closest('.md-check')
    if (check) {
      e.preventDefault()
      const line = this.lineEls.indexOf(check.closest('.md-line') as HTMLElement)
      const src = this.lines[line]
      if (line < 0 || src === undefined) return
      const m = /\[([ xX])\]/.exec(src)
      if (!m) return
      const at = this.starts[line]! + m.index + 1
      const [s, t] = this.ordered()
      this.replace(at, at + 1, m[1] === ' ' ? 'x' : ' ', s, t)
      return
    }
    const op = target.closest<HTMLElement>('[data-op]')
    if (op) {
      // Table tools act on the caret's cell; keep focus and selection.
      e.preventDefault()
      this.tableOp(op.dataset.op!)
      return
    }
    const missing = target.closest<HTMLElement>('.md-cell-missing')
    if (missing) {
      // A short row: add the cells it lacks, then type in the clicked one.
      e.preventDefault()
      this.content.focus({ preventScroll: true })
      this.focusCell(Number(missing.dataset.row), Number(missing.dataset.col))
    }
  }

  private onSelectionChange = () => {
    if (this.disposed || this.composing) return
    const sel = document.getSelection()
    if (!sel || !this.content.contains(sel.anchorNode)) return
    this.updateActive()
    this.captureSelection()
  }

  private captureSelection() {
    const sel = this.readSelection()
    if (!sel) return
    const { ytext } = this.opts
    const anchor = Y.createRelativePositionFromTypeIndex(ytext, sel[0])
    const head = Y.createRelativePositionFromTypeIndex(ytext, sel[1])
    this.relSel = [anchor, head]
    this.opts.onSelection?.(anchor, head)
  }

  private scrollCaretIntoView() {
    const sel = document.getSelection()
    if (!sel?.rangeCount) return
    const rect = sel.getRangeAt(0).getClientRects()[0]
    const host = this.el.parentElement
    if (!rect || !host || host.scrollHeight <= host.clientHeight) return
    const box = host.getBoundingClientRect()
    const scale = box.height / (host.offsetHeight || 1) || 1
    if (rect.bottom > box.bottom - 8) host.scrollTop += (rect.bottom - box.bottom + 24) / scale
    else if (rect.top < box.top + 8) host.scrollTop -= (box.top - rect.top + 24) / scale
  }

  // -------------------------------------------------------------------------
  // IME composition: the browser edits the DOM; read it back when done.
  // -------------------------------------------------------------------------

  private onCompositionStart = () => {
    this.composing = true
    this.compositionBase = this.text
    const sel = this.readSelection()
    const cell = sel ? this.cellAt(sel[1]) : null
    this.compositionCell = cell ? [cell.from, cell.to, this.cellEl(cell.from)] : null
    this.remoteDuringComposition = []
  }

  private onCompositionEnd = () => {
    this.composing = false
    const sel = document.getSelection()
    const caretNode = sel?.focusNode ?? null
    // Read every line back; the browser may have touched more than one.
    const lineEls = [...this.content.children].filter((c) => c.classList.contains('md-line'))
    let domText = lineEls.map(lineText).join('\n')
    let caret: number | null = null
    if (caretNode) {
      let n: Node | null = caretNode
      while (n && n.parentNode !== this.content) n = n.parentNode
      const li = n ? lineEls.indexOf(n as Element) : -1
      if (li >= 0) {
        let col = 0
        const walker = document.createTreeWalker(lineEls[li]!, NodeFilter.SHOW_TEXT)
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          if (t.parentElement?.closest('[data-deco]')) continue
          if (t === caretNode) {
            col += sel!.focusOffset
            break
          }
          col += (t as Text).data.length
        }
        caret = lineEls.slice(0, li).reduce((sum, el) => sum + lineText(el).length + 1, 0) + col
      }
    }
    const inCell = this.compositionCell
    this.compositionCell = null
    if (inCell?.[2]?.isConnected) {
      // Composed inside a table cell: only that cell's text changed.
      const [from, to, cellNode] = inCell
      const typed = cellSafe(lineText(cellNode))
      domText = this.compositionBase.slice(0, from) + typed + this.compositionBase.slice(to)
      caret = caretNode && cellNode.contains(caretNode) ? from + colIn(cellNode, caretNode, sel!.focusOffset) : from + typed.length
    }
    const { index, remove, insert } = simpleDiff(this.compositionBase, domText)
    // Rebuild the DOM from the model either way, so stray browser markup never lingers.
    this.sigs = []
    this.lineEls = []
    this.content.textContent = ''
    this.widgets.clear()
    if (remove || insert) {
      const deltas = this.remoteDuringComposition
      const start = deltas.reduce((pos, d) => transformIndex(pos, d, false), index)
      const end = Math.max(start, deltas.reduce((pos, d) => transformIndex(pos, d, true), index + remove))
      const { ytext, origin } = this.opts
      ytext.doc!.transact(() => {
        if (end > start) ytext.delete(start, end - start)
        if (insert) ytext.insert(start, insert)
      }, origin)
      if (caret !== null) caret = deltas.length ? start + insert.length : caret
    }
    this.remoteDuringComposition = []
    this.text = this.opts.ytext.toString()
    this.render()
    const at = Math.min(caret ?? this.text.length, this.text.length)
    this.setSelection(at)
    this.captureSelection()
  }

  // -------------------------------------------------------------------------
  // Remote changes (other people, undo/redo)
  // -------------------------------------------------------------------------

  private onRemote = (e: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin === this.opts.origin && tr.local && this.text === this.opts.ytext.toString()) return
    if (this.composing) {
      this.remoteDuringComposition.push(e.delta as RemoteDeltaList)
      return
    }
    const { ytext } = this.opts
    let sel = this.readSelection()
    if (this.relSel && ytext.doc) {
      const a = Y.createAbsolutePositionFromRelativePosition(this.relSel[0], ytext.doc)
      const b = Y.createAbsolutePositionFromRelativePosition(this.relSel[1], ytext.doc)
      if (a && b) sel = [a.index, b.index]
    }
    const focused = document.activeElement === this.content
    this.text = ytext.toString()
    this.render()
    if (focused && sel) this.setSelection(Math.min(sel[0], this.text.length), Math.min(sel[1], this.text.length))
    this.opts.onResize?.(this.content.offsetHeight)
  }
}

type RemoteDeltaList = { insert?: string | object; delete?: number; retain?: number }[]
