/**
 * Source-preserving markdown highlighting for the editing surface.
 *
 * The output's text content is exactly the source, so it can sit under a
 * transparent <textarea> and line up character for character. Markers stay
 * visible but dimmed; styling avoids anything that changes glyph advance
 * widths (no real bold/size changes, see the CSS).
 */
import { escapeHtml } from './render'

const span = (cls: string, html: string) => `<span class="${cls}">${html}</span>`
const mark = (s: string) => span('md-mark', escapeHtml(s))

export function highlightInline(src: string): string {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]!
    if (c === '\\' && i + 1 < n) {
      out += mark(c) + escapeHtml(src[i + 1]!)
      i += 2
      continue
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i) {
        out += span('md-code', mark('`') + escapeHtml(src.slice(i + 1, end)) + mark('`'))
        i = end + 1
        continue
      }
    }
    const link = c === '[' || (c === '!' && src[i + 1] === '[') ? /^(!?\[)([^\]]*)(\]\()([^)]*)(\))/.exec(src.slice(i)) : null
    if (link) {
      out += mark(link[1]!) + span('md-link', highlightInline(link[2]!)) + mark(link[3]!) + span('md-url', escapeHtml(link[4]!)) + mark(link[5]!)
      i += link[0].length
      continue
    }
    if (c === 'h') {
      const url = /^https?:\/\/[^\s<]+/.exec(src.slice(i))
      if (url && (i === 0 || /\s|\(/.test(src[i - 1]!))) {
        out += span('md-url', escapeHtml(url[0]))
        i += url[0].length
        continue
      }
    }
    if (c === '<' && /^<mark>/i.test(src.slice(i, i + 6))) {
      const end = src.toLowerCase().indexOf('</mark>', i + 6)
      if (end > 0) {
        out += span('md-hl', mark(src.slice(i, i + 6)) + highlightInline(src.slice(i + 6, end)) + mark(src.slice(end, end + 7)))
        i = end + 7
        continue
      }
    }
    let matched = false
    for (const [marker, cls] of [
      ['**', 'md-strong'], ['__', 'md-strong'], ['~~', 'md-del'], ['*', 'md-em'], ['_', 'md-em'],
    ] as const) {
      if (!src.startsWith(marker, i)) continue
      const inner = i + marker.length
      if (inner >= n || src[inner] === ' ') continue
      const end = src.indexOf(marker, inner + 1)
      if (end < 0 || src[end - 1] === ' ') continue
      if (marker === '_' && ((i > 0 && /\w/.test(src[i - 1]!)) || /\w/.test(src[end + 1] ?? ''))) continue
      out += span(cls, mark(marker) + highlightInline(src.slice(inner, end)) + mark(marker))
      i = end + marker.length
      matched = true
      break
    }
    if (matched) continue
    out += escapeHtml(c)
    i++
  }
  return out
}

export function highlightMarkdown(src: string): string {
  const lines = src.split('\n')
  let fence: string | null = null
  const out: string[] = []
  for (const line of lines) {
    const fenceMatch = /^(\s*)(```+|~~~+)(.*)$/.exec(line)
    if (fence !== null) {
      if (fenceMatch && fenceMatch[2]!.startsWith(fence)) {
        out.push(span('md-mark md-fence', escapeHtml(line)))
        fence = null
      } else out.push(span('md-code-block', escapeHtml(line)))
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[2]!
      out.push(span('md-mark md-fence', escapeHtml(line)))
      continue
    }
    const h = /^(\s{0,3}#{1,6}\s+)(.*)$/.exec(line)
    if (h) {
      const level = h[1]!.trim().length
      out.push(span(`md-h md-h${level}`, mark(h[1]!) + highlightInline(h[2]!)))
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(mark(line))
      continue
    }
    const q = /^(\s{0,3}>\s?)(.*)$/.exec(line)
    if (q) {
      out.push(span('md-quote', mark(q[1]!) + highlightInline(q[2]!)))
      continue
    }
    const li = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(line)
    if (li) {
      const done = li[4] && /x/i.test(li[4])
      const task = li[4] ? span(done ? 'md-task md-done' : 'md-task', escapeHtml(li[4])) : ''
      const body = highlightInline(li[5]!)
      out.push(escapeHtml(li[1]!) + mark(li[2]! + li[3]!) + task + (done ? span('md-done-text', body) : body))
      continue
    }
    if (line.includes('|') && /^\s*\|/.test(line)) {
      out.push(line.split('|').map((cell) => highlightInline(cell)).join(mark('|')))
      continue
    }
    out.push(highlightInline(line))
  }
  return out.join('\n')
}
