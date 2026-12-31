/**
 * Highlight passages of a shape's markdown by quoting them: each quote is
 * found in the text and wrapped in `<mark>…</mark>`, which GitHub renders too.
 * Produces small insert/delete edits instead of a rewrite, so concurrent edits
 * by other people merge cleanly and nobody has to resend the whole document.
 */

export interface TextEdit {
  index: number
  remove: number
  insert: string
}

/** Most passages one call highlights; past this it changes nothing and reports `tooMany`. */
export const MAX_HIGHLIGHTS = 1000

export interface HighlightOptions {
  /** Remove highlights overlapping the quotes instead (no quotes = every highlight). */
  remove?: boolean
  /** Every occurrence of each quote. Without it, a quote that appears more than once must say which. */
  all?: boolean
}

/** Block markers at the start of a line that must stay outside the marks. */
const LINE_PREFIX = /^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|>[ \t]?|\|[ \t]*)*/
const OPEN = '<mark>'
const CLOSE = '</mark>'
const OPEN_RE = /<mark>/gi
const CLOSE_RE = /<\/mark>/gi

/**
 * A passage to highlight: its exact text, or the text plus which occurrence to use
 * when it appears more than once: the nth (counting from 1), or the one inside a
 * longer, unique passage of the text (`context`).
 */
export type Quote = string | { quote: string; occurrence?: number; context?: string }

/** A quote that was found but can't be used as given, e.g. because it appears several times. */
export interface QuoteProblem {
  quote: string
  message: string
}

/** Occurrences collected per quote: enough to report "more than MAX_HIGHLIGHTS". */
const MAX_FOUND = MAX_HIGHLIGHTS + 1

/** Where `quote` occurs, at most MAX_FOUND times: exact matches, else ignoring differences in whitespace. */
function occurrences(text: string, quote: string): [number, number][] {
  const q = quote.trim()
  if (!q) return []
  const out: [number, number][] = []
  for (let i = text.indexOf(q); i >= 0 && out.length < MAX_FOUND; i = text.indexOf(q, i + q.length)) out.push([i, i + q.length])
  if (out.length) return out
  // Ignoring whitespace differences: search a copy with each run of whitespace made
  // one space, then map back. (A regex of the words joined by \s+ took quadratic time.)
  const words = q.split(/\s+/).join(' ')
  const { flat, at } = collapseSpace(text)
  for (let j = flat.indexOf(words); j >= 0 && out.length < MAX_FOUND; j = flat.indexOf(words, j + words.length)) {
    out.push([at[j]!, at[j + words.length - 1]! + 1])
  }
  return out
}

const short = (q: string) => JSON.stringify(q.length > 60 ? q.slice(0, 60) + '…' : q)
const times = (n: number) => (n >= MAX_FOUND ? `more than ${MAX_HIGHLIGHTS} times` : `${n} times`)

/** The ranges one quote stands for, or why it can't be used. */
function resolveQuote(
  text: string,
  spec: Quote,
  options: HighlightOptions,
  existing: [number, number][],
): { ranges: [number, number][]; missing?: boolean; problem?: string } {
  const q = typeof spec === 'string' ? spec : spec.quote
  const { occurrence, context } = typeof spec === 'string' ? ({} as { occurrence?: number; context?: string }) : spec
  let base = 0
  let hay = text
  if (context !== undefined) {
    const where = occurrences(text, context)
    if (!where.length) return { ranges: [], problem: `its context ${short(context)} is not in the text (quote it exactly as it appears)` }
    if (where.length > 1) return { ranges: [], problem: `its context ${short(context)} appears ${times(where.length)}; give a longer context` }
    base = where[0]![0]
    hay = text.slice(where[0]![0], where[0]![1])
  }
  const found = occurrences(hay, q).map(([a, b]): [number, number] => [a + base, b + base])
  if (!found.length) return context !== undefined ? { ranges: [], problem: `not found inside its context ${short(context)}` } : { ranges: [], missing: true }
  if (options.all) return { ranges: found }
  if (occurrence !== undefined) {
    if (occurrence > found.length) return { ranges: [], problem: `occurrence ${occurrence} asked for, but it appears ${found.length === 1 ? 'once' : times(found.length)}${context !== undefined ? ' in its context' : ''}` }
    return { ranges: [found[occurrence - 1]!] }
  }
  // Removing: only the occurrences that are highlighted matter.
  const candidates = options.remove ? found.filter(([x, y]) => existing.some(([a, b]) => x < b && y > a)) : found
  if (candidates.length > 1) {
    const n = candidates.length
    const which = options.remove ? `is highlighted in ${n} places` : `appears ${times(n)}`
    return {
      ranges: [],
      problem: `${which}; say which one with {"quote": ${short(q)}, "occurrence": 1 to ${Math.min(n, MAX_FOUND - 1)}} ` +
        `(counting from the start${context !== undefined ? ' of its context' : ' of the text'}) or {"quote": ${short(q)}, "context": "a longer passage around it"}, or set "all": true for every one`,
    }
  }
  return { ranges: candidates.length ? candidates : found }
}

/** Whether a UTF-16 code unit is whitespace, as `\s` matches it. */
function isSpace(c: number): boolean {
  if (c <= 32) return c === 32 || (c >= 9 && c <= 13)
  if (c < 0xa0) return false
  return c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff
}

/** `text` with each run of whitespace replaced by one space, and where each character came from. */
function collapseSpace(text: string): { flat: string; at: Uint32Array } {
  const at = new Uint32Array(text.length)
  const parts: string[] = []
  let n = 0
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && !isSpace(text.charCodeAt(i))) continue
    for (let k = start; k < i; k++) at[n++] = k
    parts.push(text.slice(start, i))
    if (i === text.length) break
    at[n++] = i
    parts.push(' ')
    while (i + 1 < text.length && isSpace(text.charCodeAt(i + 1))) i++
    start = i + 1
  }
  return { flat: parts.join(''), at }
}

/** Where each line starts, and (lazily) the length of its block-marker prefix. */
interface Lines {
  starts: number[]
  prefixes: Map<number, number>
}

function lines(text: string): Lines {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return { starts, prefixes: new Map() }
}

/** The start of the line containing `i`. */
function lineStartOf({ starts }: Lines, i: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid]! <= i) lo = mid
    else hi = mid - 1
  }
  return starts[lo]!
}

/** Split a range into one range per line, trimmed of whitespace and block markers. */
function lineRanges(text: string, ls: Lines, [from, to]: [number, number]): [number, number][] {
  const out: [number, number][] = []
  let start = from
  while (start < to) {
    const nl = text.indexOf('\n', start)
    const end = nl < 0 || nl > to ? to : nl
    let a = start
    let b = end
    const lineStart = lineStartOf(ls, a)
    // Skip block markers only when the quote starts at (or inside) the line's prefix.
    // Computed once per line: many quotes on one long line would otherwise each copy it.
    let prefix = ls.prefixes.get(lineStart)
    if (prefix === undefined) {
      const nl2 = text.indexOf('\n', lineStart)
      prefix = LINE_PREFIX.exec(text.slice(lineStart, nl2 < 0 ? text.length : nl2))![0].length
      ls.prefixes.set(lineStart, prefix)
    }
    // A range ending inside the prefix sees only that much of the line, as it always has.
    if (end - lineStart < prefix) prefix = LINE_PREFIX.exec(text.slice(lineStart, end))![0].length
    if (a < lineStart + prefix) a = lineStart + prefix
    while (a < b && /\s/.test(text[a]!)) a++
    while (b > a && /\s/.test(text[b - 1]!)) b--
    if (b > a) out.push([a, b])
    start = end + 1
  }
  return out
}

/** Highlight spans already in the text: [markStart, markEnd) including the tags. */
function marks(text: string): [number, number][] {
  // Each <mark> pairs with the next </mark> on its line. Scanned with plain searches:
  // the lazy regex this replaces took quadratic time on a line of unclosed <mark>s.
  const out: [number, number][] = []
  let close = -1 // the next </mark> at or after the search position, or text.length if none
  let lineEnd = -1 // the end of the current line
  OPEN_RE.lastIndex = 0
  for (let m = OPEN_RE.exec(text); m; m = OPEN_RE.exec(text)) {
    const from = m.index + OPEN.length
    if (close < from) {
      CLOSE_RE.lastIndex = from
      close = CLOSE_RE.exec(text)?.index ?? text.length
    }
    if (lineEnd < from) {
      const nl = text.indexOf('\n', from)
      lineEnd = nl < 0 ? text.length : nl
    }
    if (close < lineEnd) {
      out.push([m.index, close + CLOSE.length])
      OPEN_RE.lastIndex = close + CLOSE.length
    } else {
      OPEN_RE.lastIndex = lineEnd // no </mark> on this line, so no later <mark> on it closes either
    }
  }
  return out
}

export function highlightEdits(
  text: string,
  quotes: Quote[],
  options: HighlightOptions = {},
): { edits: TextEdit[]; missing: string[]; problems: QuoteProblem[]; tooMany?: number } {
  const missing: string[] = []
  const problems: QuoteProblem[] = []
  const ranges: [number, number][] = []
  const existing = marks(text)
  for (const spec of quotes) {
    const r = resolveQuote(text, spec, options, existing)
    const q = typeof spec === 'string' ? spec : spec.quote
    if (r.missing) missing.push(q)
    if (r.problem) problems.push({ quote: q, message: r.problem })
    ranges.push(...r.ranges)
  }
  if (problems.length) return { edits: [], missing, problems }
  // Thousands of marks are never what someone meant, and each is a separate text edit.
  if (!options.remove && ranges.length > MAX_HIGHLIGHTS) return { edits: [], missing, problems, tooMany: ranges.length }
  const edits: TextEdit[] = []

  if (options.remove) {
    const hit = quotes.length ? existing.filter(([a, b]) => ranges.some(([x, y]) => x < b && y > a)) : existing
    for (const [a, b] of hit) edits.push({ index: b - CLOSE.length, remove: CLOSE.length, insert: '' }, { index: a, remove: OPEN.length, insert: '' })
  } else {
    // Per line; a range touching an existing highlight grows to cover it (one mark, no nesting).
    const ls = lines(text)
    const pieces = ranges.flatMap((r) => lineRanges(text, ls, r)).filter(([a, b]) => !existing.some(([x, y]) => x + OPEN.length <= a && b <= y - CLOSE.length))
    const grown = pieces.map(([a, b]): [number, number] => {
      for (const [x, y] of existing) if (x < b && y > a) (a = Math.min(a, x), b = Math.max(b, y))
      return [a, b]
    }).sort((p, q) => p[0] - q[0])
    const merged: [number, number][] = []
    for (const p of grown) {
      const last = merged[merged.length - 1]
      if (last && p[0] <= last[1] && text.slice(last[1], p[0]).indexOf('\n') < 0) last[1] = Math.max(last[1], p[1])
      else merged.push([...p])
    }
    for (const [a, b] of merged) {
      const inside = existing.filter(([x, y]) => x >= a && y <= b)
      for (const [x, y] of inside) {
        if (y !== b) edits.push({ index: y - CLOSE.length, remove: CLOSE.length, insert: '' })
        if (x !== a) edits.push({ index: x, remove: OPEN.length, insert: '' })
      }
      if (!inside.some(([, y]) => y === b)) edits.push({ index: b, remove: 0, insert: CLOSE })
      if (!inside.some(([x]) => x === a)) edits.push({ index: a, remove: 0, insert: OPEN })
    }
  }
  // Apply back to front so earlier indexes stay valid.
  edits.sort((p, q) => q.index - p.index)
  return { edits, missing, problems }
}

/** Apply edits (already sorted back to front) to a string. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  let out = text
  for (const e of edits) out = out.slice(0, e.index) + e.insert + out.slice(e.index + e.remove)
  return out
}
