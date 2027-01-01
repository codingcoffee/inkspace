/**
 * Formatting commands for the live editor: toggle inline marks (bold, code…)
 * and block types (headings, lists…) over a selection of markdown.
 *
 * Pure functions from (document, selection) to text edits. What counts as
 * formatted comes from the live editor's own line and inline parsing, so the
 * commands always agree with what is on screen.
 */
import { analyzeLines, liveInline, rowCells, type LineInfo } from './live-editor'

export const INLINE_FORMATS = ['bold', 'italic', 'strike', 'mark', 'code'] as const
export const BLOCK_FORMATS = ['h1', 'h2', 'h3', 'h4', 'h5', 'ul', 'ol', 'task', 'quote', 'codeblock', 'table'] as const
export type InlineFormat = (typeof INLINE_FORMATS)[number]
export type BlockFormat = (typeof BLOCK_FORMATS)[number]
export type Format = InlineFormat | BlockFormat | 'link'

export interface TextEdit {
  from: number
  to: number
  insert: string
}

/** Edits (in order, not overlapping) and the selection afterwards, as offsets in the new text. */
export interface FormatChange {
  edits: TextEdit[]
  start: number
  end: number
}

/** Markdown split into classified lines, with the offset each line starts at. */
export interface SourceDoc {
  text: string
  lines: string[]
  infos: LineInfo[]
  starts: number[]
}

export function sourceDoc(text: string): SourceDoc {
  const lines = text.split('\n')
  const starts: number[] = []
  let at = 0
  for (const l of lines) {
    starts.push(at)
    at += l.length + 1
  }
  return { text, lines, infos: analyzeLines(lines), starts }
}

const isInline = (f: Format): f is InlineFormat => (INLINE_FORMATS as readonly string[]).includes(f)

/** What a command does to the selection [s, t), or null where it doesn't apply (bold inside code, say). */
export function applyFormat(doc: SourceDoc, s: number, t: number, format: Format): FormatChange | null {
  if (format === 'link') return toggleLink(doc, s, t)
  return isInline(format) ? toggleInline(doc, s, t, format) : toggleBlock(doc, s, t, format)
}

/** The formats the whole selection (or the caret) already has. */
export function activeFormats(doc: SourceDoc, s: number, t: number): Set<Format> {
  const out = new Set<Format>()
  const segs = segments(doc, s, t)
  for (const f of INLINE_FORMATS) {
    if (s === t ? emptyPair(doc, s, f) || segs.some((g) => spanAt(g, s, f)) : segs.length && segs.every((g) => covering(g, f))) out.add(f)
  }
  if (segs.length === 1 && segs[0]!.spans.some((x) => x.link && x.from <= segs[0]!.a && segs[0]!.b <= x.to && (s !== t || (x.from < s && s < x.to)))) out.add('link')
  const block = blockAt(doc, s, t)
  if (block) out.add(block)
  return out
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

const MARKERS: Record<InlineFormat, [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  strike: ['~~', '~~'],
  mark: ['<mark>', '</mark>'],
  code: ['`', '`'],
}

const TAG_FORMATS: Record<string, InlineFormat> = { strong: 'bold', b: 'bold', em: 'italic', i: 'italic', del: 'strike', s: 'strike', strike: 'strike', mark: 'mark', code: 'code' }

/** Formatted text: [from, to) with its markers, [innerFrom, innerTo) without. */
export interface InlineSpan {
  format?: InlineFormat
  link?: boolean
  /** Text a marker can't go inside of: code, images, bare URLs, raw HTML tags. */
  atomic?: boolean
  from: number
  to: number
  innerFrom: number
  innerTo: number
}

/**
 * The formatted spans of inline markdown. Read off `liveInline`'s output, whose
 * text is exactly `src`, so there is one inline parser to keep right.
 */
export function inlineSpans(src: string): InlineSpan[] {
  const out: InlineSpan[] = []
  const open: { tag: string; cls: string; at: number; span?: InlineSpan }[] = []
  let at = 0
  /** The marker that ended just before the current token, and the HTML-tag or link span awaiting its closing one. */
  let before: { from: number; text: string } | null = null
  let awaiting: InlineSpan | null = null
  for (const m of liveInline(src).matchAll(/<(\/?)([a-z]+)([^>]*)>|&[#\w]+;|[^<&]+/g)) {
    const [token, slash, tag, attrs] = m
    if (!tag) {
      at += token.startsWith('&') ? 1 : token.length
      before = null
      continue
    }
    if (tag === 'img' || tag === 'br') continue
    if (!slash) {
      const cls = /class="([^"]*)"/.exec(attrs!)?.[1] ?? ''
      const entry: (typeof open)[number] = { tag, cls, at }
      if (tag !== 'span') {
        // `<b>` keeps its tags outside the element, as markers; `**` sits inside it.
        const html = before?.text.toLowerCase() === `<${tag}>`
        entry.span = { format: TAG_FORMATS[tag], atomic: tag === 'code', from: html ? before!.from : at, to: at, innerFrom: at, innerTo: html ? -1 : at }
      } else if (cls === 'md-link') {
        const label = before?.text === '['
        entry.span = { link: label, atomic: !label, from: before && (label || before.text === '<') ? before.from : at, to: at, innerFrom: at, innerTo: at }
      } else if (cls === 'md-src' || cls === 'md-html') entry.span = { atomic: true, from: at, to: at, innerFrom: at, innerTo: at }
      if (entry.span) out.push(entry.span)
      open.push(entry)
      if (!cls.startsWith('md-mark')) {
        before = null
        awaiting = null
      }
      continue
    }
    const entry = open.pop()!
    if (entry.cls.startsWith('md-mark')) {
      const parent = open[open.length - 1]
      if (awaiting) awaiting.to = at
      else if (parent?.span && parent.tag !== 'span' && parent.span.innerTo >= 0) {
        // The element's own opening and closing markers.
        if (entry.at === parent.at) parent.span.innerFrom = at
        else parent.span.innerTo = entry.at
      }
      awaiting = null
      before = { from: entry.at, text: src.slice(entry.at, at) }
      continue
    }
    before = null
    awaiting = null
    const span = entry.span
    if (!span) continue
    span.to = at
    if (span.innerTo < 0 || entry.cls === 'md-link') {
      span.innerTo = at
      if (span.from < span.innerFrom) awaiting = span
    }
  }
  return out
}

/** A stretch of the selection within one line or table cell: [from, to) is that text, [a, b) the selected part. */
interface Segment {
  from: number
  to: number
  a: number
  b: number
  spans: InlineSpan[]
}

const NO_INLINE = new Set(['code', 'icode', 'fence', 'html', 'ref', 'setext', 'hr'])
const RE_PREFIX = /^(?: {0,3}#{1,6}(?:[ \t]+|$)| {0,3}>[ \t]?| {0,3}\[\^[^\]\s]+\]:[ \t]?|\s*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\](?:[ \t]+|$))?)/

/** The pieces of [s, t] that can take inline formatting; markers never span lines, list bullets or cells. */
function segments(doc: SourceDoc, s: number, t: number): Segment[] {
  const out: Segment[] = []
  for (let i = lineAt(doc, s); i < doc.lines.length && doc.starts[i]! <= t; i++) {
    const info = doc.infos[i]!
    const line = doc.lines[i]!
    const at = doc.starts[i]!
    if (NO_INLINE.has(info.kind)) continue
    let parts: [number, number][]
    if (info.kind === 'table') parts = i === info.block + 1 ? [] : rowCells(line).map((c) => [c.from, c.to])
    else {
      const prefix = /^(h|ul|ol|task|quote|fndef)$/.test(info.kind) ? RE_PREFIX.exec(line)?.[0].length ?? 0 : 0
      parts = [[prefix, line.length]]
    }
    for (const [pf, pt] of parts) {
      const from = at + pf
      const to = at + pt
      let a = Math.max(from, s)
      let b = Math.min(to, t)
      if (s === t ? a !== b : a >= b) continue
      while (a < b && /\s/.test(doc.text[a]!)) a++
      while (b > a && /\s/.test(doc.text[b - 1]!)) b--
      if (s !== t && a === b) continue
      const spans = inlineSpans(doc.text.slice(from, to)).map((x) => ({ ...x, from: x.from + from, to: x.to + from, innerFrom: x.innerFrom + from, innerTo: x.innerTo + from }))
      out.push({ from, to, a, b, spans })
    }
  }
  return out
}

/** The span of a format holding all of a segment's selection. */
const covering = (g: Segment, f: InlineFormat) => g.spans.find((x) => x.format === f && x.from <= g.a && g.b <= x.to)
/** The innermost span of a format around a caret. */
const spanAt = (g: Segment, pos: number, f: InlineFormat) => g.spans.findLast((x) => x.format === f && x.from < pos && pos < x.to)

/** Whether the caret sits between markers with nothing typed in them yet (`**|**`). */
function emptyPair(doc: SourceDoc, pos: number, f: InlineFormat): boolean {
  const { text, infos, starts, lines } = doc
  const i = lineAt(doc, pos)
  if (/^(code|icode|html)$/.test(infos[i]!.kind)) return false
  const [open, close] = MARKERS[f]
  const line = lines[i]!
  const col = pos - starts[i]!
  if (f === 'mark') return line.slice(0, col).endsWith(open) && line.startsWith(close, col)
  const c = open[0]!
  let l = 0
  while (line[col - 1 - l] === c) l++
  let r = 0
  while (line[col + r] === c) r++
  if (!l || l !== r || text[pos] !== c) return false
  // Runs of `*` stack: 1 is italic, 2 bold, 3 both.
  return f === 'italic' ? l === 1 || l === 3 : f === 'bold' ? l === 2 || l === 3 : l === open.length
}

function toggleInline(doc: SourceDoc, s: number, t: number, f: InlineFormat): FormatChange | null {
  const [open, close] = MARKERS[f]
  if (s === t && emptyPair(doc, s, f)) return finish([{ from: s - open.length, to: s, insert: '' }, { from: s, to: s + close.length, insert: '' }], s, t)
  const segs = segments(doc, s, t)
  if (s === t) {
    const g = segs[0]
    if (!g) {
      // Nested empty markers (`****`) read as a rule until something is typed in them.
      if (!INLINE_FORMATS.some((x) => emptyPair(doc, s, x))) return null
      return finish([{ from: s, to: s, insert: open + close }], s, t, open.length)
    }
    const span = spanAt(g, s, f)
    if (span) return finish(strip(span), s, t)
    if (g.spans.some((x) => x.atomic && x.from < s && s < x.to)) return null
    // In the middle of a word: format the word.
    const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}\p{M}_]/u.test(c)
    if (!isWord(doc.text[s - 1]) || !isWord(doc.text[s]) || s === g.from || s === g.to) return finish([{ from: s, to: s, insert: open + close }], s, t, open.length)
    while (g.a > g.from && isWord(doc.text[g.a - 1])) g.a--
    while (g.b < g.to && isWord(doc.text[g.b])) g.b++
  }
  if (!segs.length) return null
  const edits: TextEdit[] = []
  if (s !== t && segs.every((g) => covering(g, f))) {
    for (const g of segs) edits.push(...unwrap(doc, g, covering(g, f)!, f))
    return finish(edits, s, t)
  }
  for (const g of segs) if (!covering(g, f)) edits.push(...wrap(doc, g, f))
  return edits.length ? finish(edits, s, t) : null
}

const strip = (x: InlineSpan): TextEdit[] => [
  { from: x.from, to: x.innerFrom, insert: '' },
  { from: x.innerTo, to: x.to, insert: '' },
]

/** Wrap a segment, widened so markers never cross another span or split code or a URL. */
function wrap(doc: SourceDoc, g: Segment, f: InlineFormat): TextEdit[] {
  let { a, b } = g
  for (let moved = true; moved; ) {
    moved = false
    for (const x of g.spans) {
      if (x.to <= a || x.from >= b) continue // apart
      if (x.from >= a && x.to <= b) continue // inside the selection
      if (!x.atomic && x.innerFrom <= a && b <= x.innerTo) continue // around it
      const na = Math.min(a, x.from)
      const nb = Math.max(b, x.to)
      if (na !== a || nb !== b) [a, b, moved] = [na, nb, true]
    }
  }
  // Pieces that already have the format join the new span.
  const edits = g.spans.filter((x) => x.format === f && x.from >= a && x.to <= b).flatMap(strip)
  let [open, close] = MARKERS[f]
  if (f === 'code') {
    const body = doc.text.slice(a, b)
    if (!edits.length && body.includes('`')) {
      // Backticks inside need a longer fence around them.
      const fence = '`'.repeat(Math.max(...[...body.matchAll(/`+/g)].map((m) => m[0].length)) + 1)
      open = body.startsWith('`') ? fence + ' ' : fence
      close = body.endsWith('`') ? ' ' + fence : fence
    }
  }
  return [{ from: a, to: a, insert: open }, ...edits, { from: b, to: b, insert: close }]
}

/** Take a format off the selected part of a span; the rest of the span keeps it. */
function unwrap(doc: SourceDoc, g: Segment, x: InlineSpan, f: InlineFormat): TextEdit[] {
  let a = Math.max(x.innerFrom, g.a)
  let b = Math.min(x.innerTo, g.b)
  const crosses = (p: number) => p > x.innerFrom && p < x.innerTo && g.spans.some((y) => y !== x && y.from >= x.innerFrom && y.to <= x.innerTo && y.from < p && p < y.to)
  const edits = strip(x)
  if (a >= b || crosses(a) || crosses(b)) return edits
  const open = doc.text.slice(x.from, x.innerFrom)
  const close = doc.text.slice(x.innerTo, x.to)
  if (f !== 'code') {
    while (a > x.innerFrom && /\s/.test(doc.text[a - 1]!)) a--
    while (b < x.innerTo && /\s/.test(doc.text[b]!)) b++
  }
  if (a > x.innerFrom) edits[0] = { from: a, to: a, insert: close }
  if (b < x.innerTo) edits[1] = { from: b, to: b, insert: open }
  return edits
}

/** Link the selection (the address is selected, to type over), or unlink. */
function toggleLink(doc: SourceDoc, s: number, t: number): FormatChange | null {
  const segs = segments(doc, s, t)
  const g = segs[0]
  if (!g || segs.length > 1) return null
  const link = g.spans.find((x) => x.link && x.from <= g.a && g.b <= x.to && (s !== t || (x.from < s && s < x.to)))
  if (link) return finish(strip(link), s, t)
  if (g.spans.some((x) => x.link && x.from < g.b && x.to > g.a)) return null
  if (s === t && g.spans.some((x) => x.atomic && x.from < s && s < x.to)) return null
  if (s === t) {
    const at = s + '[link]('.length
    return { edits: [{ from: s, to: s, insert: '[link](https://)' }], start: at, end: at + 'https://'.length }
  }
  let { a, b } = g
  for (const x of g.spans) {
    // Don't cut through formatting or code.
    if (x.to > a && x.from < b && !(x.from >= a && x.to <= b) && (x.atomic || !(x.innerFrom <= a && b <= x.innerTo))) [a, b] = [Math.min(a, x.from), Math.max(b, x.to)]
  }
  const at = b + '[]('.length
  return { edits: [{ from: a, to: a, insert: '[' }, { from: b, to: b, insert: '](https://)' }], start: at, end: at + 'https://'.length }
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

function lineAt({ starts }: Pick<SourceDoc, 'starts'>, pos: number): number {
  let i = starts.length - 1
  while (i > 0 && starts[i]! > pos) i--
  return i
}

/** First and last line of a selection; a selection ending at the start of a line leaves that line out. */
function lineRange(doc: SourceDoc, s: number, t: number): [number, number] {
  const first = lineAt(doc, s)
  let last = lineAt(doc, t)
  if (last > first && doc.starts[last] === t) last--
  return [first, last]
}

const isCode = (i: LineInfo) => i.kind === 'code' || i.kind === 'fence'
/** Lines whose type the block commands can change. */
const canRetype = (i: LineInfo) => /^(p|h|ul|ol|task|quote)$/.test(i.kind)
const formatOf = (i: LineInfo): string => (i.kind === 'h' ? `h${i.level}` : isCode(i) ? 'codeblock' : i.kind)

/** The block format shared by every line of the selection. */
function blockAt(doc: SourceDoc, s: number, t: number): BlockFormat | null {
  const [first, last] = lineRange(doc, s, t)
  const infos = doc.infos.slice(first, last + 1)
  if (isCode(infos[0]!)) return infos.every((i) => isCode(i) && i.block === infos[0]!.block) ? 'codeblock' : null
  const kinds = new Set(infos.filter((i) => i.kind !== 'blank' && i.kind !== 'setext').map(formatOf))
  const [only] = kinds
  return kinds.size === 1 && (BLOCK_FORMATS as readonly string[]).includes(only!) ? (only as BlockFormat) : null
}

function toggleBlock(doc: SourceDoc, s: number, t: number, f: BlockFormat): FormatChange | null {
  if (f === 'codeblock') return toggleCodeBlock(doc, s, t)
  if (f === 'table') return insertTable(doc, s, t)
  const { lines, infos, starts } = doc
  let [first, last] = lineRange(doc, s, t)
  const on = blockAt(doc, s, t) === f
  // An underlined heading changes as a whole, and loses its underline.
  const setextEnd = (i: number) => (infos[infos[i]!.blockEnd]!.kind === 'setext' ? infos[i]!.blockEnd : -1)
  if (setextEnd(first) >= 0) first = infos[first]!.block
  if (setextEnd(last) >= 0) last = infos[last]!.blockEnd
  const blank = first === last && infos[first]!.kind === 'blank'
  if (!blank && !infos.slice(first, last + 1).some(canRetype)) return null

  const out = new Map<number, string>()
  const edits: TextEdit[] = []
  const numbers = new Map<string, number>()
  if (f === 'ol' && !on) {
    // Carry on from a numbered list right above.
    const m = first > 0 && infos[first - 1]!.kind === 'ol' ? /^(\s*)(\d+)/.exec(lines[first - 1]!) : null
    if (m) numbers.set(m[1]!, parseInt(m[2]!, 10))
  }
  for (let i = first; i <= last; i++) {
    const line = lines[i]!
    const info = infos[i]!
    if (info.kind === 'setext') {
      edits.push({ from: starts[i]! - 1, to: starts[i]! + line.length, insert: '' })
      continue
    }
    if (info.kind === 'blank' && !blank) {
      // Keep several quoted paragraphs in one quote.
      if (f === 'quote' && !on && i > first && i < last && infos.slice(i, last + 1).some(canRetype)) {
        edits.push({ from: starts[i]!, to: starts[i]!, insert: '>' })
        out.set(i, '>')
      }
      continue
    }
    if (!blank && !canRetype(info)) continue
    const [indent, rest, cut] = splitPrefix(line, f === 'quote')
    const keep = f === 'ul' || f === 'ol' || f === 'task' ? indent : ''
    let prefix = ''
    if (!on) {
      if (f === 'ol') {
        const n = (numbers.get(indent) ?? 0) + 1
        for (const k of numbers.keys()) if (k.length > indent.length) numbers.delete(k)
        numbers.set(indent, n)
        prefix = `${keep}${n}. `
      } else if (f === 'ul') prefix = `${keep}- `
      else if (f === 'task') prefix = `${keep}- [ ] `
      else if (f === 'quote') prefix = '> '
      else prefix = '#'.repeat(Number(f[1])) + ' '
    }
    if (line.slice(0, cut) !== prefix) edits.push({ from: starts[i]!, to: starts[i]! + cut, insert: prefix })
    out.set(i, prefix + rest)
  }
  if (!out.size) return null

  // Lines that used to be blocks of their own must not run together as one paragraph.
  for (let i = Math.max(1, first); i <= last + 1 && i < lines.length; i++) {
    if (infos[i]!.kind === 'setext') continue
    let p = i - 1
    while (p > 0 && infos[p]!.kind === 'setext' && p >= first) p--
    if (!out.has(i) && !out.has(p)) continue
    const wasOnePara = infos[i]!.kind === 'p' && infos[p]!.kind === 'p' && infos[i]!.block === infos[p]!.block
    const above = shapeOf(out.get(p) ?? lines[p]!, infos[p]!, out.has(p))
    const below = shapeOf(out.get(i) ?? lines[i]!, infos[i]!, out.has(i))
    if (joins(above, below) && !(wasOnePara && above === 'text' && below === 'text')) edits.unshift({ from: starts[i]!, to: starts[i]!, insert: '\n' })
  }
  return finish(edits, s, t)
}

/** Split a line's block markers from its text: [indent, text, length of the markers]. */
function splitPrefix(line: string, quoteOnly: boolean): [string, string, number] {
  const indent = /^\s*/.exec(line)![0]
  let cut = 0
  if (quoteOnly) {
    cut = /^ {0,3}>[ \t]?/.exec(line)?.[0].length ?? 0
    return ['', line.slice(cut), cut]
  }
  for (let m = RE_PREFIX.exec(line); m && m[0]; m = RE_PREFIX.exec(line.slice(cut))) {
    if (m[0].includes('[^')) break
    cut += m[0].length
  }
  if (!cut) cut = indent.length
  return [indent, line.slice(cut), cut]
}

type Shape = 'blank' | 'text' | 'open' | 'rule' | 'empty-item' | 'other'
/** How a line behaves next to its neighbours: 'open' blocks (lists, quotes) swallow plain text below them. */
function shapeOf(line: string, info: LineInfo, changed: boolean): Shape {
  if (!line.trim()) return 'blank'
  const kind = changed ? analyzeLines([line])[0]!.kind : info.kind
  if (kind === 'p') return 'text'
  if (kind === 'hr') return /^ {0,3}-+[ \t]*$/.test(line) ? 'rule' : 'other'
  if (kind === 'ul' || kind === 'ol' || kind === 'task') return RE_PREFIX.exec(line)![0].trimEnd().length >= line.trimEnd().length ? 'empty-item' : 'open'
  return kind === 'quote' || kind === 'table' ? 'open' : 'other'
}

const joins = (above: Shape, below: Shape) =>
  ((above === 'text' || above === 'open' || above === 'empty-item') && below === 'text') || (above === 'text' && (below === 'rule' || below === 'empty-item'))

function toggleCodeBlock(doc: SourceDoc, s: number, t: number): FormatChange | null {
  const { lines, infos, starts } = doc
  let [first, last] = lineRange(doc, s, t)
  const end = (i: number) => starts[i]! + lines[i]!.length
  if (blockAt(doc, s, t) === 'codeblock') {
    const { block, blockEnd } = infos[first]!
    const closed = blockEnd > block && infos[blockEnd]!.kind === 'fence'
    const edits: TextEdit[] = []
    if (closed && blockEnd === block + 1) edits.push({ from: starts[block]!, to: end(blockEnd), insert: '' })
    else {
      edits.push({ from: starts[block]!, to: Math.min(end(block) + 1, doc.text.length), insert: '' })
      if (closed) edits.push({ from: starts[blockEnd]! - 1, to: end(blockEnd), insert: '' })
      // The code becomes plain text: keep it apart from the text around it.
      const near = (i: number) => (i >= 0 && i < lines.length ? shapeOf(lines[i]!, infos[i]!, false) : 'blank')
      if (joins(near(block - 1), 'text')) edits.unshift({ from: starts[block]!, to: starts[block]!, insert: '\n' })
      if (near(blockEnd + 1) === 'text') edits.push({ from: end(blockEnd), to: end(blockEnd), insert: '\n' })
    }
    return finish(edits, s, t)
  }
  if (first === last && infos[first]!.kind === 'table') return null
  // Take in whole tables, HTML and code rather than cutting them in two.
  const whole = (i: LineInfo) => i.kind === 'table' || i.kind === 'html' || isCode(i)
  if (whole(infos[first]!)) first = infos[first]!.block
  if (whole(infos[last]!)) last = infos[last]!.blockEnd
  const longest = Math.max(2, ...lines.slice(first, last + 1).map((l) => /^\s*(`{3,})/.exec(l)?.[1]!.length ?? 0))
  const fence = '`'.repeat(longest + 1)
  const into = end(last) === starts[first]! ? fence.length + 1 : undefined
  return finish([{ from: starts[first]!, to: starts[first]!, insert: fence + '\n' }, { from: end(last), to: end(last), insert: '\n' + fence }], s, t, into)
}

const TABLE_COLUMNS = 3
const TABLE_ROWS = 2

/** An empty table on the caret's line if it's blank, else below its block, with the caret in the first cell. */
function insertTable({ text, lines, infos, starts }: SourceDoc, s: number, t: number): FormatChange | null {
  const [, last] = lineRange({ text, lines, infos, starts }, s, t)
  const info = infos[last]!
  if (info.kind === 'table') return null // no tables in tables
  const blank = info.kind === 'blank'
  const end = blank ? last : info.blockEnd
  const to = starts[end]! + lines[end]!.length
  const from = blank ? starts[end]! : to
  const row = '|' + '  |'.repeat(TABLE_COLUMNS)
  const table = [row, '|' + ' --- |'.repeat(TABLE_COLUMNS), ...Array<string>(TABLE_ROWS).fill(row)].join('\n')
  // Blank lines around it, so it doesn't run into the text next to it.
  const before = blank ? (lines[end - 1]?.trim() ? '\n' : '') : '\n\n'
  const after = lines[end + 1]?.trim() ? '\n' : ''
  const caret = from + before.length + 2
  return { edits: [{ from, to, insert: before + table + after }], start: caret, end: caret }
}

// ---------------------------------------------------------------------------

/**
 * Sort the edits, merge those that touch, and carry the selection through
 * them. A selection keeps hold of the same text, leaving new markers outside;
 * a caret moves `into` characters into text inserted at it, or past a prefix.
 */
function finish(raw: TextEdit[], s: number, t: number, into?: number): FormatChange {
  const edits: TextEdit[] = []
  // At one position, insertions come before the deletion that starts there.
  for (const e of raw.filter((e) => e.to > e.from || e.insert).sort((x, y) => x.from - y.from || x.to - y.to)) {
    const prev = edits[edits.length - 1]
    if (prev && prev.to === prev.from && prev.from === e.from) edits[edits.length - 1] = { from: e.from, to: e.to, insert: prev.insert + e.insert }
    else edits.push(e)
  }
  const map = (pos: number, after: boolean) => {
    let shift = 0
    for (const e of edits) {
      if (e.from > pos || (e.from === pos && !after)) break
      if (e.to <= pos) shift += e.insert.length - (e.to - e.from)
      else shift += e.insert.length - (pos - e.from)
    }
    return pos + shift
  }
  if (into !== undefined) return { edits, start: s + into, end: s + into }
  if (s !== t) return { edits, start: map(s, true), end: Math.max(map(s, true), map(t, false)) }
  // A caret at the end of a wrapped line stays in front of what was added after it.
  const appended = edits.find((e) => e.from === s && e.to === s && e.insert.startsWith('\n') && /^\n`{3,}$/.test(e.insert))
  const at = map(s, !appended)
  return { edits, start: at, end: at }
}
