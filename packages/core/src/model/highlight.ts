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

export interface HighlightOptions {
  /** Remove highlights overlapping the quotes instead (no quotes = every highlight). */
  remove?: boolean
  /** Every occurrence of each quote, not only the first. */
  all?: boolean
}

/** Block markers at the start of a line that must stay outside the marks. */
const LINE_PREFIX = /^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|>[ \t]?|\|[ \t]*)*/
const OPEN = '<mark>'
const CLOSE = '</mark>'
const MARK = /<mark>([^\n]*?)<\/mark>/gi

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Where `quote` occurs: exact first, then ignoring differences in whitespace. */
function findQuote(text: string, quote: string, all: boolean): [number, number][] {
  const q = quote.trim()
  if (!q) return []
  const out: [number, number][] = []
  let i = text.indexOf(q)
  while (i >= 0) {
    out.push([i, i + q.length])
    if (!all) return out
    i = text.indexOf(q, i + q.length)
  }
  if (out.length) return out
  const re = new RegExp(q.split(/\s+/).map(escape).join('\\s+'), 'g')
  for (const m of text.matchAll(re)) {
    out.push([m.index!, m.index! + m[0].length])
    if (!all) break
  }
  return out
}

/** Split a range into one range per line, trimmed of whitespace and block markers. */
function lineRanges(text: string, [from, to]: [number, number]): [number, number][] {
  const out: [number, number][] = []
  let start = from
  while (start < to) {
    const nl = text.indexOf('\n', start)
    const end = nl < 0 || nl > to ? to : nl
    let a = start
    let b = end
    const lineStart = text.lastIndexOf('\n', a - 1) + 1
    // Skip block markers only when the quote starts at (or inside) the line's prefix.
    const prefix = LINE_PREFIX.exec(text.slice(lineStart, end))![0].length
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
  return [...text.matchAll(MARK)].map((m) => [m.index!, m.index! + m[0].length] as [number, number])
}

export function highlightEdits(text: string, quotes: string[], options: HighlightOptions = {}): { edits: TextEdit[]; missing: string[] } {
  const missing: string[] = []
  const ranges: [number, number][] = []
  for (const q of quotes) {
    const found = findQuote(text, q, !!options.all)
    if (!found.length) missing.push(q)
    ranges.push(...found)
  }
  const existing = marks(text)
  const edits: TextEdit[] = []

  if (options.remove) {
    const hit = quotes.length ? existing.filter(([a, b]) => ranges.some(([x, y]) => x < b && y > a)) : existing
    for (const [a, b] of hit) edits.push({ index: b - CLOSE.length, remove: CLOSE.length, insert: '' }, { index: a, remove: OPEN.length, insert: '' })
  } else {
    // Per line; a range touching an existing highlight grows to cover it (one mark, no nesting).
    const pieces = ranges.flatMap((r) => lineRanges(text, r)).filter(([a, b]) => !existing.some(([x, y]) => x + OPEN.length <= a && b <= y - CLOSE.length))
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
  return { edits, missing }
}

/** Apply edits (already sorted back to front) to a string. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  let out = text
  for (const e of edits) out = out.slice(0, e.index) + e.insert + out.slice(e.index + e.remove)
  return out
}
