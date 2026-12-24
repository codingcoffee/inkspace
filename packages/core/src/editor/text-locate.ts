/**
 * Find where a passage of a shape's text is drawn on the page, one box per
 * rendered line. Agents quote the words (markdown or plain text) and the pen
 * lands exactly on them, however the text wraps, instead of guessing
 * coordinates inside a doc.
 */
import type { Box } from '../geometry/box'
import type { Editor } from './Editor'

/** Turn a markdown quote into the text people see. */
export function plainQuote(quote: string): string {
  return quote
    .split('\n')
    .map((l) => l.replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|>[ \t]?)*/, ''))
    .join('\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?mark>/gi, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}

const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, div'

/** The visible text of an element, whitespace collapsed, with a map from each character back to its text node. */
function flatten(root: Element) {
  let text = ''
  const map: [Text, number][] = []
  let space = true
  let prev: { node: Text; block: Element | null } | null = null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text
    if (node.parentElement?.closest('textarea, .inkspace-md-editor, svg')) continue
    const block = node.parentElement?.closest(BLOCK) ?? null
    // Separate blocks (paragraphs, list items, cells) with a space so quotes can span them.
    if (prev && block !== prev.block && !space) {
      text += ' '
      map.push([prev.node, Math.max(0, prev.node.data.length - 1)])
      space = true
    }
    const v = node.data
    for (let i = 0; i < v.length; i++) {
      if (/\s/.test(v[i]!)) {
        if (space) continue
        space = true
        text += ' '
      } else {
        space = false
        text += v[i]
      }
      map.push([node, i])
    }
    prev = { node, block }
  }
  return { text, map }
}

/** Where `needle` is in `hay`: exact, then ignoring case. */
function find(hay: string, needle: string): [number, number] | null {
  let i = hay.indexOf(needle)
  if (i < 0) i = hay.toLowerCase().indexOf(needle.toLowerCase())
  return i < 0 ? null : [i, i + needle.length]
}

/** Page-space boxes, one per line, covering `quote` in shape `id`; null when it isn't there. */
export function locateText(editor: Editor, id: string, quote: string): Box[] | null {
  const needle = plainQuote(quote)
  if (!needle) return null
  return editor.renderer.measure(id, (el) => {
    const { text, map } = flatten(el)
    const found = find(text, needle)
    if (!found) return null
    const [start, end] = found
    const a = map[start]
    const b = map[end - 1]
    if (!a || !b) return null
    const range = document.createRange()
    range.setStart(a[0], a[1])
    range.setEnd(b[0], b[1] + 1)
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5)
    // Merge the fragments of each visual line.
    const lines: DOMRect[] = []
    for (const r of rects.sort((p, q) => p.top - q.top || p.left - q.left)) {
      const last = lines[lines.length - 1]
      const mid = r.top + r.height / 2
      if (last && mid > last.top && mid < last.bottom) {
        const left = Math.min(last.left, r.left)
        const right = Math.max(last.right, r.right)
        const top = Math.min(last.top, r.top)
        const bottom = Math.max(last.bottom, r.bottom)
        lines[lines.length - 1] = new DOMRect(left, top, right - left, bottom - top)
      } else lines.push(r)
    }
    const toPage = (x: number, y: number) => editor.screenToPage(editor.clientToScreen(x, y))
    return lines.map((r) => {
      const p = toPage(r.left, r.top)
      const q = toPage(r.right, r.bottom)
      return { x: p.x, y: p.y, w: q.x - p.x, h: q.y - p.y }
    })
  })
}
