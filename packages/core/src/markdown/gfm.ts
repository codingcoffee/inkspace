/**
 * GitHub Flavored Markdown: a CommonMark 0.29 parser with the GFM extensions
 * (tables, task lists, strikethrough, extended autolinks) plus the GitHub
 * additions people expect (footnotes, alerts). One napkin extension:
 * `==highlight==`.
 *
 * Parsing follows the reference algorithm: lines are fed through the open
 * block containers (continuation, then new block starts, then lazy
 * paragraph continuation), and inline content is parsed afterwards with the
 * delimiter-stack algorithm for emphasis and links.
 *
 * Raw HTML is passed to a `sanitize` callback, so callers decide what HTML
 * survives (napkin uses an allowlist, like GitHub).
 */
import { decodeEntity } from './entities'

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------

type BlockType =
  | 'document' | 'block_quote' | 'list' | 'item' | 'paragraph' | 'heading' | 'thematic_break'
  | 'code_block' | 'html_block' | 'table' | 'footnote_def'
type InlineType =
  | 'text' | 'softbreak' | 'linebreak' | 'code' | 'emph' | 'strong' | 'del' | 'mark'
  | 'link' | 'image' | 'html_inline' | 'footnote_ref'
export type NodeType = BlockType | InlineType | 'cell'

interface ListData {
  type: 'bullet' | 'ordered'
  tight: boolean
  bulletChar: string
  start: number
  delimiter: string
  padding: number
  markerOffset: number
}

export class MdNode {
  parent: MdNode | null = null
  firstChild: MdNode | null = null
  lastChild: MdNode | null = null
  prev: MdNode | null = null
  next: MdNode | null = null
  open = true
  /** 0-based source lines (blocks only). */
  startLine = 0
  endLine = 0
  content = ''
  literal = ''
  level = 0
  info = ''
  fenced = false
  fenceChar = ''
  fenceLength = 0
  fenceOffset = 0
  htmlType = 0
  list: ListData | null = null
  lastLineBlank = false
  lastLineChecked = false
  destination = ''
  title = ''
  /** Task list item: null when not a task. */
  task: boolean | null = null
  /** Footnote label (definitions and references). */
  label = ''
  /** Alert kind for a block quote (`> [!NOTE]`). */
  alert = ''
  aligns: string[] = []
  /** Table rows (header first), as cell nodes. */
  rows: MdNode[][] = []

  constructor(public type: NodeType, line = 0) {
    this.startLine = line
    this.endLine = line
  }

  appendChild(c: MdNode) {
    c.unlink()
    c.parent = this
    if (this.lastChild) {
      this.lastChild.next = c
      c.prev = this.lastChild
      this.lastChild = c
    } else this.firstChild = this.lastChild = c
  }

  unlink() {
    if (this.prev) this.prev.next = this.next
    else if (this.parent) this.parent.firstChild = this.next
    if (this.next) this.next.prev = this.prev
    else if (this.parent) this.parent.lastChild = this.prev
    this.parent = this.next = this.prev = null
  }

  insertAfter(s: MdNode) {
    s.unlink()
    s.next = this.next
    if (s.next) s.next.prev = s
    s.prev = this
    this.next = s
    s.parent = this.parent
    if (!s.next && s.parent) s.parent.lastChild = s
  }

  insertBefore(s: MdNode) {
    s.unlink()
    s.prev = this.prev
    if (s.prev) s.prev.next = s
    s.next = this
    this.prev = s
    s.parent = this.parent
    if (!s.prev && s.parent) s.parent.firstChild = s
  }
}

const text = (s: string) => {
  const n = new MdNode('text')
  n.literal = s
  return n
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const ESCAPABLE = '[!"#$%&\'()*+,./:;<=>?@[\\\\\\]^_`{|}~-]'
const reEscapable = new RegExp('^' + ESCAPABLE)
const ENTITY = '&(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});'
const reEntityOrEscapedChar = new RegExp('\\\\' + ESCAPABLE + '|' + ENTITY, 'gi')
const reEntityHere = new RegExp('^' + ENTITY, 'i')

export function unescapeString(s: string): string {
  if (!/[\\&]/.test(s)) return s
  return s.replace(reEntityOrEscapedChar, (m) => (m.charCodeAt(0) === 92 ? m[1]! : decodeEntity(m)))
}

export function normalizeReference(s: string): string {
  return s.slice(1, s.length - 1).trim().replace(/[ \t\r\n]+/g, ' ').toLowerCase().toUpperCase()
}

const URI_SAFE = /[A-Za-z0-9;/?:@&=+$,\-_.!~*'()#]/
/** Percent-encode a URL the way CommonMark renderers do (existing %XX escapes are kept). */
export function normalizeUri(uri: string): string {
  let out = ''
  for (let i = 0; i < uri.length; i++) {
    const c = uri[i]!
    if (c === '%' && /^[0-9a-f]{2}/i.test(uri.slice(i + 1, i + 3))) {
      out += uri.slice(i, i + 3)
      i += 2
    } else if (URI_SAFE.test(c)) out += c
    else {
      const code = uri.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < uri.length) {
        const pair = uri.slice(i, i + 2)
        out += encodeURIComponent(pair)
        i++
      } else if (code >= 0xd800 && code <= 0xdfff) out += '%EF%BF%BD'
      else out += encodeURIComponent(c)
    }
  }
  return out
}

/** Escape text for HTML output (CommonMark style: & < > "). */
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'))

const isSpaceOrTab = (c: string | undefined) => c === ' ' || c === '\t'
const isBlank = (s: string) => !/[^ \t\f\v\r\n]/.test(s)

// ---------------------------------------------------------------------------
// Tables (shared with the live editor, so both split rows the same way)
// ---------------------------------------------------------------------------

/** Cells of a table row: outer pipes are optional, `\|` is an escaped pipe. */
export function splitTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (c === '\\' && s[i + 1] === '|') {
      cur += '\\|'
      i++
    } else if (c === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += c
  }
  cells.push(cur.trim())
  return cells
}

/** Column alignments of a delimiter row (`| :-- | :-: | --: |`), or null if it isn't one. */
export function parseDelimiterRow(line: string): string[] | null {
  if (!/^[ \t|:-]+$/.test(line) || !line.includes('-')) return null
  const cells = splitTableRow(line)
  const aligns: string[] = []
  for (const c of cells) {
    if (!/^:?-+:?$/.test(c)) return null
    aligns.push(c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '')
  }
  return aligns
}

/**
 * Whether `header` followed by `delimiter` starts a table: the delimiter row
 * is valid, the cell counts match, and there is a pipe somewhere.
 */
export function isTableStart(header: string, delimiter: string): string[] | null {
  const aligns = parseDelimiterRow(delimiter.trim())
  if (!aligns) return null
  if (!header.includes('|') && !delimiter.includes('|')) return null
  return splitTableRow(header).length === aligns.length ? aligns : null
}

// ---------------------------------------------------------------------------
// Block parsing
// ---------------------------------------------------------------------------

const CODE_INDENT = 4
const reMaybeSpecial = /^[#`~*+_=<>0-9\-|:[]/
const reNonSpace = /[^ \t\f\v\r\n]/
const reBulletListMarker = /^[*+-]/
const reOrderedListMarker = /^(\d{1,9})([.)])/
const reATXHeadingMarker = /^#{1,6}(?:[ \t]+|$)/
const reCodeFence = /^`{3,}(?!.*`)|^~{3,}/
const reClosingCodeFence = /^(?:`{3,}|~{3,})(?=[ \t]*$)/
const reSetextHeadingLine = /^(?:=+|-+)[ \t]*$/
const reThematicBreak = /^(?:\*[ \t]*){3,}$|^(?:_[ \t]*){3,}$|^(?:-[ \t]*){3,}$/
const reFootnoteDef = /^\[\^([^\]\s]+)\]:[ \t]*/

const TAGNAME = '[A-Za-z][A-Za-z0-9-]*'
const ATTRIBUTENAME = '[a-zA-Z_:][a-zA-Z0-9:._-]*'
const UNQUOTEDVALUE = '[^"\'=<>`\\x00-\\x20]+'
const ATTRIBUTEVALUE = `(?:${UNQUOTEDVALUE}|'[^']*'|"[^"]*")`
const ATTRIBUTEVALUESPEC = `(?:\\s*=\\s*${ATTRIBUTEVALUE})`
const ATTRIBUTE = `(?:\\s+${ATTRIBUTENAME}${ATTRIBUTEVALUESPEC}?)`
export const OPENTAG = `<${TAGNAME}${ATTRIBUTE}*\\s*/?>`
export const CLOSETAG = `</${TAGNAME}\\s*[>]`
const HTMLCOMMENT = '<!-->|<!--->|<!--[\\s\\S]*?-->'
const PROCESSINGINSTRUCTION = '[<][?][\\s\\S]*?[?][>]'
const DECLARATION = '<![A-Z]+\\s+[^>]*>'
const CDATA = '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>'
const HTMLTAG = `(?:${OPENTAG}|${CLOSETAG}|${HTMLCOMMENT}|${PROCESSINGINSTRUCTION}|${DECLARATION}|${CDATA})`
const reHtmlTag = new RegExp('^' + HTMLTAG, 'i')

const reHtmlBlockOpen = [
  /./,
  /^<(?:script|pre|style)(?:\s|>|$)/i,
  /^<!--/,
  /^<[?]/,
  /^<![A-Z]/,
  /^<!\[CDATA\[/,
  /^<[/]?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[123456]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|[/]?[>]|$)/i,
  new RegExp(`^(?:${OPENTAG}|${CLOSETAG})\\s*$`, 'i'),
]
const reHtmlBlockClose = [/./, /<\/(?:script|pre|style)>/i, /-->/, /\?>/, />/, /\]\]>/]

const canContain = (parent: NodeType, child: NodeType) => {
  if (parent === 'document' || parent === 'block_quote' || parent === 'item' || parent === 'footnote_def') return child !== 'item'
  if (parent === 'list') return child === 'item'
  return false
}
const acceptsLines = (t: NodeType) => t === 'paragraph' || t === 'code_block' || t === 'html_block' || t === 'table'

function endsWithBlankLine(block: MdNode | null): boolean {
  while (block) {
    if (block.lastLineBlank) return true
    const t = block.type
    if (!block.lastLineChecked && (t === 'list' || t === 'item')) {
      block.lastLineChecked = true
      block = block.lastChild
    } else {
      block.lastLineChecked = true
      break
    }
  }
  return false
}

export interface Reference {
  destination: string
  title: string
}

class BlockParser {
  doc = new MdNode('document', 0)
  tip: MdNode = this.doc
  oldtip: MdNode = this.doc
  currentLine = ''
  lineNumber = -1
  offset = 0
  column = 0
  nextNonspace = 0
  nextNonspaceColumn = 0
  indent = 0
  indented = false
  blank = false
  partiallyConsumedTab = false
  allClosed = true
  lastMatchedContainer: MdNode = this.doc
  refmap = new Map<string, Reference>()
  footnotes = new Map<string, MdNode>()
  inline = new InlineParser(this.refmap, this.footnotes)

  parse(input: string): MdNode {
    const lines = input.split(/\r\n|\n|\r/)
    if (input.endsWith('\n') || input.endsWith('\r')) lines.pop()
    for (const line of lines) this.incorporateLine(line)
    while (this.tip !== this.doc) this.finalize(this.tip, lines.length - 1)
    this.finalize(this.doc, lines.length - 1)
    return this.doc
  }

  // --- position helpers -----------------------------------------------------

  findNextNonspace() {
    const ln = this.currentLine
    let i = this.offset
    let cols = this.column
    let c = ''
    while ((c = ln.charAt(i)) !== '') {
      if (c === ' ') {
        i++
        cols++
      } else if (c === '\t') {
        i++
        cols += 4 - (cols % 4)
      } else break
    }
    this.blank = c === '' || c === '\n' || c === '\r'
    this.nextNonspace = i
    this.nextNonspaceColumn = cols
    this.indent = this.nextNonspaceColumn - this.column
    this.indented = this.indent >= CODE_INDENT
  }

  advanceNextNonspace() {
    this.offset = this.nextNonspace
    this.column = this.nextNonspaceColumn
    this.partiallyConsumedTab = false
  }

  advanceOffset(count: number, columns: boolean) {
    const ln = this.currentLine
    let c: string | undefined
    while (count > 0 && (c = ln[this.offset])) {
      if (c === '\t') {
        const charsToTab = 4 - (this.column % 4)
        if (columns) {
          this.partiallyConsumedTab = charsToTab > count
          const charsToAdvance = charsToTab > count ? count : charsToTab
          this.column += charsToAdvance
          this.offset += this.partiallyConsumedTab ? 0 : 1
          count -= charsToAdvance
        } else {
          this.partiallyConsumedTab = false
          this.column += charsToTab
          this.offset += 1
          count -= 1
        }
      } else {
        this.partiallyConsumedTab = false
        this.offset += 1
        this.column += 1
        count -= 1
      }
    }
  }

  addLine() {
    if (this.partiallyConsumedTab) {
      this.offset += 1
      this.tip.content += ' '.repeat(4 - (this.column % 4))
    }
    this.tip.content += this.currentLine.slice(this.offset) + '\n'
  }

  addChild(type: NodeType): MdNode {
    while (!canContain(this.tip.type, type)) this.finalize(this.tip, this.lineNumber - 1)
    const node = new MdNode(type, this.lineNumber)
    this.tip.appendChild(node)
    this.tip = node
    return node
  }

  closeUnmatchedBlocks() {
    if (this.allClosed) return
    while (this.oldtip !== this.lastMatchedContainer) {
      const parent = this.oldtip.parent!
      this.finalize(this.oldtip, this.lineNumber - 1)
      this.oldtip = parent
    }
    this.allClosed = true
  }

  // --- block continuation -----------------------------------------------------

  /** 0 = matched, 1 = not matched, 2 = matched and the line is done. */
  continueBlock(c: MdNode): 0 | 1 | 2 {
    const ln = this.currentLine
    switch (c.type) {
      case 'document':
      case 'list':
        return 0
      case 'block_quote':
        if (!this.indented && ln[this.nextNonspace] === '>') {
          this.advanceNextNonspace()
          this.advanceOffset(1, false)
          if (isSpaceOrTab(ln[this.offset])) this.advanceOffset(1, true)
          return 0
        }
        return 1
      case 'item':
        if (this.blank) {
          if (!c.firstChild) return 1
          this.advanceNextNonspace()
        } else if (this.indent >= c.list!.markerOffset + c.list!.padding) {
          this.advanceOffset(c.list!.markerOffset + c.list!.padding, true)
        } else return 1
        return 0
      case 'footnote_def':
        if (this.blank) this.advanceNextNonspace()
        else if (this.indent >= 4) this.advanceOffset(4, true)
        else return 1
        return 0
      case 'heading':
      case 'thematic_break':
        return 1
      case 'code_block': {
        if (c.fenced) {
          const m = this.indent <= 3 && ln[this.nextNonspace] === c.fenceChar ? reClosingCodeFence.exec(ln.slice(this.nextNonspace)) : null
          if (m && m[0].length >= c.fenceLength) {
            this.finalize(c, this.lineNumber)
            return 2
          }
          let i = c.fenceOffset
          while (i > 0 && isSpaceOrTab(ln[this.offset])) {
            this.advanceOffset(1, true)
            i--
          }
        } else if (this.indent >= CODE_INDENT) this.advanceOffset(CODE_INDENT, true)
        else if (this.blank) this.advanceNextNonspace()
        else return 1
        return 0
      }
      case 'html_block':
        return this.blank && (c.htmlType === 6 || c.htmlType === 7) ? 1 : 0
      case 'paragraph':
      case 'table':
        return this.blank ? 1 : 0
      default:
        return 1
    }
  }

  // --- block starts -------------------------------------------------------------

  /** 0 = no match, 1 = matched a container, 2 = matched a leaf. */
  tryStarts(container: MdNode): 0 | 1 | 2 {
    const ln = this.currentLine
    const rest = ln.slice(this.nextNonspace)
    const c0 = ln[this.nextNonspace]
    // Block quote
    if (!this.indented && c0 === '>') {
      this.advanceNextNonspace()
      this.advanceOffset(1, false)
      if (isSpaceOrTab(ln[this.offset])) this.advanceOffset(1, true)
      this.closeUnmatchedBlocks()
      this.addChild('block_quote')
      return 1
    }
    // ATX heading
    let m: RegExpExecArray | null
    if (!this.indented && (m = reATXHeadingMarker.exec(rest))) {
      this.advanceNextNonspace()
      this.advanceOffset(m[0].length, false)
      this.closeUnmatchedBlocks()
      const h = this.addChild('heading')
      h.level = m[0].trim().length
      h.content = ln.slice(this.offset).replace(/^[ \t]*#+[ \t]*$/, '').replace(/[ \t]+#+[ \t]*$/, '')
      this.advanceOffset(ln.length - this.offset, false)
      return 2
    }
    // Fenced code
    if (!this.indented && (m = reCodeFence.exec(rest))) {
      const fenceLength = m[0].length
      this.closeUnmatchedBlocks()
      const code = this.addChild('code_block')
      code.fenced = true
      code.fenceLength = fenceLength
      code.fenceChar = m[0][0]!
      code.fenceOffset = this.indent
      this.advanceNextNonspace()
      this.advanceOffset(fenceLength, false)
      return 2
    }
    // HTML block
    if (!this.indented && c0 === '<') {
      for (let t = 1; t <= 7; t++) {
        if (reHtmlBlockOpen[t]!.test(rest) && (t < 7 || (container.type !== 'paragraph' && !(!this.allClosed && !this.blank && this.tip.type === 'paragraph')))) {
          this.closeUnmatchedBlocks()
          const b = this.addChild('html_block')
          b.htmlType = t
          return 2
        }
      }
    }
    // Footnote definition (GitHub)
    if (!this.indented && c0 === '[' && (m = reFootnoteDef.exec(rest))) {
      this.closeUnmatchedBlocks()
      const def = this.addChild('footnote_def')
      def.label = m[1]!
      this.advanceNextNonspace()
      this.advanceOffset(m[0].length, false)
      return 1
    }
    // Setext heading
    if (!this.indented && container.type === 'paragraph' && (m = reSetextHeadingLine.exec(rest))) {
      this.closeUnmatchedBlocks()
      let pos: number
      while (container.content[0] === '[' && (pos = this.inline.parseReference(container.content))) container.content = container.content.slice(pos)
      if (container.content.length > 0) {
        const h = new MdNode('heading', container.startLine)
        h.level = m[0][0] === '=' ? 1 : 2
        h.content = container.content
        container.insertAfter(h)
        container.unlink()
        this.tip = h
        this.advanceOffset(ln.length - this.offset, false)
        return 2
      }
    }
    // Thematic break
    if (!this.indented && reThematicBreak.test(rest)) {
      this.closeUnmatchedBlocks()
      this.addChild('thematic_break')
      this.advanceOffset(ln.length - this.offset, false)
      return 2
    }
    // List item
    if (!this.indented || container.type === 'list') {
      const data = this.parseListMarker(container)
      if (data) {
        this.closeUnmatchedBlocks()
        const t = this.tip
        if (t.type !== 'list' || !(t.list!.type === data.type && t.list!.delimiter === data.delimiter && t.list!.bulletChar === data.bulletChar)) {
          this.addChild('list').list = data
        }
        this.addChild('item').list = data
        return 1
      }
    }
    // Indented code
    if (this.indented && this.tip.type !== 'paragraph' && !this.blank) {
      this.advanceOffset(CODE_INDENT, true)
      this.closeUnmatchedBlocks()
      this.addChild('code_block')
      return 2
    }
    // Table (GFM): a delimiter row under a paragraph line with as many cells.
    if (!this.indented && container.type === 'paragraph') {
      const lines = container.content.replace(/\n$/, '').split('\n')
      const header = lines[lines.length - 1]!
      const aligns = isTableStart(header, rest)
      if (aligns) {
        this.closeUnmatchedBlocks()
        const parent = container.parent!
        const headerLine = container.startLine + lines.length - 1
        if (lines.length > 1) {
          container.content = lines.slice(0, -1).join('\n') + '\n'
          this.finalize(container, headerLine - 1)
        } else {
          container.unlink()
          this.tip = parent
        }
        const table = this.addChild('table')
        table.startLine = headerLine
        table.aligns = aligns
        table.content = header + '\n'
        this.advanceOffset(ln.length - this.offset, false)
        return 2
      }
    }
    return 0
  }

  parseListMarker(container: MdNode): ListData | null {
    const ln = this.currentLine
    const rest = ln.slice(this.nextNonspace)
    if (this.indent >= 4) return null
    const data: ListData = { type: 'bullet', tight: true, bulletChar: '', start: 0, delimiter: '', padding: 0, markerOffset: this.indent }
    let m: RegExpExecArray | null
    if ((m = reBulletListMarker.exec(rest))) {
      data.bulletChar = m[0][0]!
    } else if ((m = reOrderedListMarker.exec(rest)) && (container.type !== 'paragraph' || m[1] === '1')) {
      data.type = 'ordered'
      data.start = parseInt(m[1]!, 10)
      data.delimiter = m[2]!
    } else return null
    const next = ln[this.nextNonspace + m[0].length]
    if (!(next === undefined || next === '\t' || next === ' ')) return null
    if (container.type === 'paragraph' && !reNonSpace.test(ln.slice(this.nextNonspace + m[0].length))) return null
    this.advanceNextNonspace()
    this.advanceOffset(m[0].length, true)
    const spacesStartCol = this.column
    const spacesStartOffset = this.offset
    do {
      this.advanceOffset(1, true)
    } while (this.column - spacesStartCol < 5 && isSpaceOrTab(ln[this.offset]))
    const blankItem = ln[this.offset] === undefined
    const spacesAfterMarker = this.column - spacesStartCol
    if (spacesAfterMarker >= 5 || spacesAfterMarker < 1 || blankItem) {
      data.padding = m[0].length + 1
      this.column = spacesStartCol
      this.offset = spacesStartOffset
      if (isSpaceOrTab(ln[this.offset])) this.advanceOffset(1, true)
    } else data.padding = m[0].length + spacesAfterMarker
    return data
  }

  // --- the line loop ----------------------------------------------------------------

  incorporateLine(input: string) {
    let container = this.doc
    this.oldtip = this.tip
    this.offset = 0
    this.column = 0
    this.blank = false
    this.partiallyConsumedTab = false
    this.lineNumber += 1
    const ln = input.includes('\0') ? input.replace(/\0/g, '\uFFFD') : input
    this.currentLine = ln

    while (container.lastChild && container.lastChild.open) {
      container = container.lastChild
      this.findNextNonspace()
      const r = this.continueBlock(container)
      if (r === 2) return
      if (r === 1) {
        container = container.parent!
        break
      }
    }
    this.allClosed = container === this.oldtip
    this.lastMatchedContainer = container

    // Tables keep looking for block starts, which end them.
    let matchedLeaf = container.type !== 'paragraph' && container.type !== 'table' && acceptsLines(container.type)
    while (!matchedLeaf) {
      this.findNextNonspace()
      if (!this.indented && !reMaybeSpecial.test(ln.slice(this.nextNonspace))) {
        this.advanceNextNonspace()
        break
      }
      const r = this.tryStarts(container)
      if (r === 0) {
        this.advanceNextNonspace()
        break
      }
      container = this.tip
      if (r === 2) matchedLeaf = true
    }

    if (!this.allClosed && !this.blank && this.tip.type === 'paragraph') {
      this.addLine() // lazy paragraph continuation
    } else {
      this.closeUnmatchedBlocks()
      if (this.blank && container.lastChild) container.lastChild.lastLineBlank = true
      const t = container.type
      const lastLineBlank =
        this.blank &&
        !(t === 'block_quote' || (t === 'code_block' && container.fenced) || (t === 'item' && !container.firstChild && container.startLine === this.lineNumber))
      for (let cont: MdNode | null = container; cont; cont = cont.parent) cont.lastLineBlank = lastLineBlank
      if (acceptsLines(t)) {
        this.addLine()
        if (t === 'html_block' && container.htmlType >= 1 && container.htmlType <= 5 && reHtmlBlockClose[container.htmlType]!.test(ln.slice(this.offset))) {
          this.finalize(container, this.lineNumber)
        }
      } else if (this.offset < ln.length && !this.blank) {
        this.addChild('paragraph')
        this.advanceNextNonspace()
        this.addLine()
      }
    }
  }

  finalize(block: MdNode, lineNumber: number) {
    const above = block.parent
    block.open = false
    block.endLine = Math.max(block.startLine, lineNumber)
    switch (block.type) {
      case 'paragraph': {
        let pos: number
        let refs = false
        while (block.content[0] === '[' && (pos = this.inline.parseReference(block.content))) {
          block.content = block.content.slice(pos)
          refs = true
        }
        if (refs && isBlank(block.content)) block.unlink()
        break
      }
      case 'code_block':
        if (block.fenced) {
          const nl = block.content.indexOf('\n')
          block.info = unescapeString(block.content.slice(0, nl).trim())
          block.literal = block.content.slice(nl + 1)
        } else {
          const lines = block.content.split('\n')
          while (lines.length && /^[ \t]*$/.test(lines[lines.length - 1]!)) lines.pop()
          block.literal = lines.join('\n') + '\n'
        }
        block.content = ''
        break
      case 'html_block':
        block.literal = block.content.replace(/\n$/, '')
        block.content = ''
        break
      case 'list': {
        const data = block.list!
        for (let item = block.firstChild; item; item = item.next) {
          if (endsWithBlankLine(item) && item.next) {
            data.tight = false
            break
          }
          let sub = item.firstChild
          let loose = false
          while (sub) {
            if (endsWithBlankLine(sub) && (item.next || sub.next)) {
              loose = true
              break
            }
            sub = sub.next
          }
          if (loose) {
            data.tight = false
            break
          }
        }
        break
      }
      case 'table': {
        const lines = block.content.split('\n').filter((l) => l.trim() !== '')
        const cols = block.aligns.length
        block.rows = lines.map((l) => {
          const cells = splitTableRow(l)
          const row: MdNode[] = []
          for (let k = 0; k < cols; k++) {
            const cell = new MdNode('cell', block.startLine)
            // An escaped pipe is a literal pipe inside a cell (even in code spans).
            cell.content = (cells[k] ?? '').replace(/\\\|/g, '|')
            row.push(cell)
          }
          return row
        })
        block.content = ''
        break
      }
      case 'footnote_def': {
        const key = block.label.toUpperCase()
        if (!this.footnotes.has(key)) this.footnotes.set(key, block)
        break
      }
    }
    this.tip = above!
  }
}

// ---------------------------------------------------------------------------
// Inline parsing
// ---------------------------------------------------------------------------

interface Delimiter {
  cc: string
  numdelims: number
  origdelims: number
  node: MdNode
  previous: Delimiter | null
  next: Delimiter | null
  canOpen: boolean
  canClose: boolean
}

interface Bracket {
  node: MdNode
  previous: Bracket | null
  previousDelimiter: Delimiter | null
  index: number
  image: boolean
  active: boolean
  bracketAfter: boolean
}

const rePunctuation = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\p{P}]/u
const reUnicodeWhitespace = /^\s/
const reMain = /^[^\n`[\]\\!<&*_~=]+/
const reLinkLabel = /^\[(?:[^\\[\]]|\\.){0,1000}\]/s
const reLinkDestinationBraces = /^(?:<(?:[^<>\n\\\x00]|\\.)*>)/
const reLinkTitle = /^(?:"(?:\\.|[^\\"\x00])*"|'(?:\\.|[^\\'\x00])*'|\((?:\\.|[^\\()\x00])*\))/s
const reSpnl = /^[ \t]*(?:\n[ \t]*)?/
const reSpaceAtEndOfLine = /^[ \t]*(?:\n|$)/
const reEmailAutolink = /^<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/
const reAutolink = /^<[A-Za-z][A-Za-z0-9.+-]{1,31}:[^<>\x00-\x20]*>/

class InlineParser {
  subject = ''
  pos = 0
  delimiters: Delimiter | null = null
  brackets: Bracket | null = null

  constructor(
    private refmap: Map<string, Reference>,
    private footnotes: Map<string, MdNode>,
  ) {}

  private peek(): string | undefined {
    return this.subject[this.pos]
  }

  private match(re: RegExp): string | null {
    const m = re.exec(this.subject.slice(this.pos))
    if (!m) return null
    this.pos += m.index + m[0].length
    return m[0]
  }

  private spnl() {
    this.match(reSpnl)
    return true
  }

  /** Parse the inline content of a block, appending children to it. */
  parse(block: MdNode) {
    this.subject = block.content.trim()
    this.pos = 0
    this.delimiters = null
    this.brackets = null
    while (this.parseInline(block));
    block.content = ''
    this.processEmphasis(null)
  }

  private parseInline(block: MdNode): boolean {
    const c = this.peek()
    if (c === undefined) return false
    let res = false
    switch (c) {
      case '\n':
        res = this.parseNewline(block)
        break
      case '\\':
        res = this.parseBackslash(block)
        break
      case '`':
        res = this.parseBackticks(block)
        break
      case '*':
      case '_':
      case '~':
      case '=':
        res = this.handleDelim(c, block)
        break
      case '[':
        res = this.parseOpenBracket(block)
        break
      case '!':
        res = this.parseBang(block)
        break
      case ']':
        res = this.parseCloseBracket(block)
        break
      case '<':
        res = this.parseAutolink(block) || this.parseHtmlTag(block)
        break
      case '&':
        res = this.parseEntity(block)
        break
      default:
        res = this.parseString(block)
    }
    if (!res) {
      this.pos += 1
      block.appendChild(text(c))
    }
    return true
  }

  private parseNewline(block: MdNode) {
    this.pos += 1
    const last = block.lastChild
    if (last && last.type === 'text' && last.literal.endsWith(' ')) {
      const hard = last.literal.endsWith('  ')
      last.literal = last.literal.replace(/ +$/, '')
      block.appendChild(new MdNode(hard ? 'linebreak' : 'softbreak'))
    } else block.appendChild(new MdNode('softbreak'))
    this.match(/^ */)
    return true
  }

  private parseBackslash(block: MdNode) {
    this.pos += 1
    const c = this.peek()
    if (c === '\n') {
      this.pos += 1
      block.appendChild(new MdNode('linebreak'))
    } else if (c !== undefined && reEscapable.test(c)) {
      block.appendChild(text(c))
      this.pos += 1
    } else block.appendChild(text('\\'))
    return true
  }

  private parseBackticks(block: MdNode) {
    const ticks = this.match(/^`+/)
    if (!ticks) return false
    const after = this.pos
    let m: string | null
    while ((m = this.match(/`+/)) !== null) {
      if (m === ticks) {
        const node = new MdNode('code')
        let contents = this.subject.slice(after, this.pos - ticks.length).replace(/\n/g, ' ')
        if (contents.length > 0 && /[^ ]/.test(contents) && contents[0] === ' ' && contents[contents.length - 1] === ' ') contents = contents.slice(1, -1)
        node.literal = contents
        block.appendChild(node)
        return true
      }
    }
    this.pos = after
    block.appendChild(text(ticks))
    return true
  }

  private scanDelims(cc: string) {
    let n = 0
    const start = this.pos
    while (this.subject[this.pos] === cc) {
      n++
      this.pos++
    }
    if (n === 0) return null
    const before = start === 0 ? '\n' : this.subject[start - 1]!
    const after = this.subject[this.pos] ?? '\n'
    const afterWs = reUnicodeWhitespace.test(after)
    const afterPunct = rePunctuation.test(after)
    const beforeWs = reUnicodeWhitespace.test(before)
    const beforePunct = rePunctuation.test(before)
    const left = !afterWs && (!afterPunct || beforeWs || beforePunct)
    const right = !beforeWs && (!beforePunct || afterWs || afterPunct)
    let canOpen: boolean
    let canClose: boolean
    if (cc === '_') {
      canOpen = left && (!right || beforePunct)
      canClose = right && (!left || afterPunct)
    } else {
      canOpen = left
      canClose = right
    }
    this.pos = start
    return { n, canOpen, canClose }
  }

  private handleDelim(cc: string, block: MdNode) {
    const res = this.scanDelims(cc)
    if (!res) return false
    const start = this.pos
    this.pos += res.n
    const node = text(this.subject.slice(start, this.pos))
    block.appendChild(node)
    // `~` strikes with one or two; `==` highlights with exactly two.
    const usable = cc === '~' ? res.n <= 2 : cc === '=' ? res.n === 2 : true
    if (usable && (res.canOpen || res.canClose)) {
      this.delimiters = { cc, numdelims: res.n, origdelims: res.n, node, previous: this.delimiters, next: null, canOpen: res.canOpen, canClose: res.canClose }
      if (this.delimiters.previous) this.delimiters.previous.next = this.delimiters
    }
    return true
  }

  private removeDelimiter(d: Delimiter) {
    if (d.previous) d.previous.next = d.next
    if (d.next === null) this.delimiters = d.previous
    else d.next.previous = d.previous
  }

  private processEmphasis(stackBottom: Delimiter | null) {
    const openersBottom = new Map<string, Delimiter | null>()
    let closer = this.delimiters
    while (closer !== null && closer.previous !== stackBottom) closer = closer.previous
    while (closer !== null) {
      if (!closer.canClose) {
        closer = closer.next
        continue
      }
      const cc = closer.cc
      const key = cc === '*' || cc === '_' ? `${cc}${closer.canOpen ? 1 : 0}${closer.origdelims % 3}` : cc
      const bottom = openersBottom.has(key) ? openersBottom.get(key)! : stackBottom
      let opener = closer.previous
      let found = false
      while (opener !== null && opener !== stackBottom && opener !== bottom) {
        if (opener.cc === cc && opener.canOpen) {
          if (cc === '*' || cc === '_') {
            const odd = (closer.canOpen || opener.canClose) && closer.origdelims % 3 !== 0 && (opener.origdelims + closer.origdelims) % 3 === 0
            if (!odd) {
              found = true
              break
            }
          } else if (opener.numdelims === closer.numdelims) {
            found = true
            break
          }
        }
        opener = opener.previous
      }
      const oldCloser = closer
      if (found && opener) {
        const use = cc === '*' || cc === '_' ? (closer.numdelims >= 2 && opener.numdelims >= 2 ? 2 : 1) : closer.numdelims
        const oi = opener.node
        const ci = closer.node
        opener.numdelims -= use
        closer.numdelims -= use
        oi.literal = oi.literal.slice(0, oi.literal.length - use)
        ci.literal = ci.literal.slice(0, ci.literal.length - use)
        const wrap = new MdNode(cc === '~' ? 'del' : cc === '=' ? 'mark' : use === 1 ? 'emph' : 'strong')
        let tmp = oi.next
        while (tmp && tmp !== ci) {
          const next = tmp.next
          wrap.appendChild(tmp)
          tmp = next
        }
        oi.insertAfter(wrap)
        if (opener.next !== closer) {
          opener.next = closer
          closer.previous = opener
        }
        if (opener.numdelims === 0) {
          oi.unlink()
          this.removeDelimiter(opener)
        }
        if (closer.numdelims === 0) {
          ci.unlink()
          const nextCloser = closer.next
          this.removeDelimiter(closer)
          closer = nextCloser
        }
      } else {
        closer = closer.next
        openersBottom.set(key, oldCloser.previous)
        if (!oldCloser.canOpen) this.removeDelimiter(oldCloser)
      }
    }
    while (this.delimiters !== null && this.delimiters !== stackBottom) this.removeDelimiter(this.delimiters)
  }

  private addBracket(node: MdNode, index: number, image: boolean) {
    if (this.brackets) this.brackets.bracketAfter = true
    this.brackets = { node, previous: this.brackets, previousDelimiter: this.delimiters, index, image, active: true, bracketAfter: false }
  }

  private parseOpenBracket(block: MdNode) {
    const start = this.pos
    this.pos += 1
    const node = text('[')
    block.appendChild(node)
    this.addBracket(node, start, false)
    return true
  }

  private parseBang(block: MdNode) {
    const start = this.pos
    this.pos += 1
    if (this.peek() === '[') {
      this.pos += 1
      const node = text('![')
      block.appendChild(node)
      this.addBracket(node, start + 1, true)
    } else block.appendChild(text('!'))
    return true
  }

  private parseLinkLabel(): number {
    const m = this.match(reLinkLabel)
    return m === null || m.length > 1001 ? 0 : m.length
  }

  private parseLinkDestination(): string | null {
    const res = this.match(reLinkDestinationBraces)
    if (res !== null) return normalizeUri(unescapeString(res.slice(1, -1)))
    if (this.peek() === '<') return null
    const save = this.pos
    let parens = 0
    let c: string | undefined
    while ((c = this.peek()) !== undefined) {
      if (c === '\\' && reEscapable.test(this.subject[this.pos + 1] ?? '')) {
        this.pos += 2
      } else if (c === '(') {
        this.pos += 1
        parens += 1
        if (parens > 32) return null // cmark's nesting limit; keeps unclosed `(` runs linear
      } else if (c === ')') {
        if (parens < 1) break
        this.pos += 1
        parens -= 1
      } else if (c.charCodeAt(0) <= 0x20) break
      else this.pos += 1
    }
    if (this.pos === save && c !== ')') return null
    if (parens !== 0) return null
    return normalizeUri(unescapeString(this.subject.slice(save, this.pos)))
  }

  private parseLinkTitle(): string | null {
    const t = this.match(reLinkTitle)
    return t === null ? null : unescapeString(t.slice(1, -1))
  }

  private parseCloseBracket(block: MdNode) {
    this.pos += 1
    const start = this.pos
    const opener = this.brackets
    if (!opener) {
      block.appendChild(text(']'))
      return true
    }
    if (!opener.active) {
      block.appendChild(text(']'))
      this.brackets = opener.previous
      return true
    }
    const isImage = opener.image
    const save = this.pos
    let matched = false
    let dest = ''
    let title = ''

    // Footnote reference (GitHub): [^label] naming a definition.
    if (!isImage) {
      const inner = this.subject.slice(opener.index + 1, start - 1)
      const fn = /^\^([^\]\s]+)$/.exec(inner)
      if (fn && this.footnotes.has(fn[1]!.toUpperCase())) {
        const ref = new MdNode('footnote_ref')
        ref.label = fn[1]!.toUpperCase()
        let tmp = opener.node.next
        while (tmp) {
          const next = tmp.next
          tmp.unlink()
          tmp = next
        }
        block.appendChild(ref)
        this.processEmphasis(opener.previousDelimiter)
        this.brackets = opener.previous
        opener.node.unlink()
        return true
      }
    }

    if (this.peek() === '(') {
      this.pos++
      let d: string | null = null
      if (this.spnl() && (d = this.parseLinkDestination()) !== null && this.spnl()) {
        let t: string | null = null
        if (/[ \t\n]/.test(this.subject[this.pos - 1] ?? '')) t = this.parseLinkTitle()
        this.spnl()
        if (this.peek() === ')') {
          this.pos += 1
          matched = true
          dest = d
          title = t ?? ''
        }
      }
      if (!matched) this.pos = save
    }
    if (!matched) {
      const beforeLabel = this.pos
      const n = this.parseLinkLabel()
      let reflabel = ''
      if (n > 2) reflabel = this.subject.slice(beforeLabel, beforeLabel + n)
      else if (!opener.bracketAfter) reflabel = this.subject.slice(opener.index, start)
      if (n === 0) this.pos = save
      if (reflabel) {
        const link = this.refmap.get(normalizeReference(reflabel))
        if (link) {
          dest = link.destination
          title = link.title
          matched = true
        }
      }
    }
    if (matched) {
      const node = new MdNode(isImage ? 'image' : 'link')
      node.destination = dest
      node.title = title
      let tmp = opener.node.next
      while (tmp) {
        const next = tmp.next
        node.appendChild(tmp)
        tmp = next
      }
      block.appendChild(node)
      this.processEmphasis(opener.previousDelimiter)
      this.brackets = opener.previous
      opener.node.unlink()
      if (!isImage) {
        for (let o = this.brackets; o; o = o.previous) if (!o.image) o.active = false
      }
      return true
    }
    this.brackets = opener.previous
    this.pos = start
    block.appendChild(text(']'))
    return true
  }

  private parseAutolink(block: MdNode) {
    let m: string | null
    if ((m = this.match(reEmailAutolink))) {
      const dest = m.slice(1, -1)
      const node = new MdNode('link')
      node.destination = normalizeUri('mailto:' + dest)
      node.appendChild(text(dest))
      block.appendChild(node)
      return true
    }
    if ((m = this.match(reAutolink))) {
      const dest = m.slice(1, -1)
      const node = new MdNode('link')
      node.destination = normalizeUri(dest)
      node.appendChild(text(dest))
      block.appendChild(node)
      return true
    }
    return false
  }

  private parseHtmlTag(block: MdNode) {
    const m = this.match(reHtmlTag)
    if (m === null) return false
    const node = new MdNode('html_inline')
    node.literal = m
    block.appendChild(node)
    return true
  }

  private parseEntity(block: MdNode) {
    const m = this.match(reEntityHere)
    if (!m) return false
    block.appendChild(text(decodeEntity(m)))
    return true
  }

  private parseString(block: MdNode) {
    const m = this.match(reMain)
    if (m === null) return false
    block.appendChild(text(m))
    return true
  }

  /** Parse link reference definitions at the start of `s`; returns the characters consumed. */
  parseReference(s: string): number {
    this.subject = s
    this.pos = 0
    const start = this.pos
    const n = this.parseLinkLabel()
    if (n === 0) return 0
    const rawlabel = this.subject.slice(0, n)
    if (this.peek() !== ':') {
      this.pos = start
      return 0
    }
    this.pos++
    this.spnl()
    const dest = this.parseLinkDestination()
    if (dest === null) {
      this.pos = start
      return 0
    }
    const beforeTitle = this.pos
    this.spnl()
    let title: string | null = null
    if (this.pos !== beforeTitle) title = this.parseLinkTitle()
    if (title === null) {
      title = ''
      this.pos = beforeTitle
    }
    let atLineEnd = true
    if (this.match(reSpaceAtEndOfLine) === null) {
      if (title === '') atLineEnd = false
      else {
        title = ''
        this.pos = beforeTitle
        atLineEnd = this.match(reSpaceAtEndOfLine) !== null
      }
    }
    if (!atLineEnd) {
      this.pos = start
      return 0
    }
    const label = normalizeReference(rawlabel)
    if (label === '') {
      this.pos = start
      return 0
    }
    if (!this.refmap.has(label)) this.refmap.set(label, { destination: dest, title })
    return this.pos - start
  }
}

// ---------------------------------------------------------------------------
// GFM post-processing: task lists, alerts, extended autolinks
// ---------------------------------------------------------------------------

const ALERTS = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']

function walkBlocks(node: MdNode, fn: (n: MdNode) => void) {
  fn(node)
  for (let c = node.firstChild; c; c = c.next) walkBlocks(c, fn)
}

function markTasksAndAlerts(doc: MdNode) {
  walkBlocks(doc, (n) => {
    if (n.type === 'item') {
      const p = n.firstChild
      if (p && p.type === 'paragraph') {
        const m = /^\[([ xX])\](?:[ \t]+|\n|$)/.exec(p.content)
        if (m) {
          n.task = m[1] !== ' '
          p.content = p.content.slice(m[0].length)
        }
      }
    }
    if (n.type === 'block_quote') {
      const p = n.firstChild
      if (p && p.type === 'paragraph') {
        const m = /^\[!(\w+)\][ \t]*(?:\n|$)/.exec(p.content)
        if (m && ALERTS.includes(m[1]!.toUpperCase())) {
          n.alert = m[1]!.toLowerCase()
          p.content = p.content.slice(m[0].length)
          if (isBlank(p.content)) p.unlink()
        }
      }
    }
  })
}

const reWwwOrUrl = /(?:www\.|https?:\/\/|ftp:\/\/)/g
const reDomain = /^[\w-]+(?:\.[\w-]+)*/
const reEmailDomain = /[\w-]+(?:\.[\w-]+)+/y
const isEmailLocal = (c: string) => /[\w.+-]/.test(c)

/** Trim an extended autolink per GFM: trailing punctuation, unbalanced `)`, entity-like `&x;`. */
function trimAutolink(link: string): string {
  for (;;) {
    const last = link[link.length - 1]
    if (last && '?!.,:*_~'.includes(last)) link = link.slice(0, -1)
    else if (last === ')') {
      const open = (link.match(/\(/g) ?? []).length
      const close = (link.match(/\)/g) ?? []).length
      if (close > open) link = link.slice(0, -1)
      else break
    } else if (last === ';') {
      const m = /&[a-zA-Z0-9]+;$/.exec(link)
      if (m) link = link.slice(0, m.index)
      else break
    } else break
  }
  return link
}

function validDomain(domain: string): boolean {
  const parts = domain.split('.')
  if (parts.length < 2 && !domain.includes('.')) return false
  return !parts.slice(-2).some((p) => p.includes('_')) && parts.every((p) => p.length > 0)
}

/** Find extended autolinks in a text string; returns [start, end, href] ranges. */
function findAutolinks(s: string, boundaryAtStart: boolean): [number, number, string][] {
  const out: [number, number, string][] = []
  reWwwOrUrl.lastIndex = 0
  let m: RegExpExecArray | null
  let from = 0
  while ((m = reWwwOrUrl.exec(s))) {
    const i = m.index
    const prev = i === 0 ? (boundaryAtStart ? ' ' : 'x') : s[i - 1]!
    if (i < from || !/[\s*_~(]/.test(prev)) continue
    const isWww = m[0] === 'www.'
    const rest = s.slice(i + m[0].length)
    const dm = reDomain.exec(rest)
    if (!dm || !validDomain(isWww ? 'www.' + dm[0] : dm[0])) continue
    let end = i + m[0].length
    while (end < s.length && !/[\s<]/.test(s[end]!)) end++
    const link = trimAutolink(s.slice(i, end))
    if (link.length <= m[0].length) continue
    out.push([i, i + link.length, isWww ? 'http://' + link : link])
    from = i + link.length
    reWwwOrUrl.lastIndex = from
  }
  // Emails: anywhere in text. URL links found above are sorted, so overlap checks walk forward.
  const urls = out.slice()
  let u = 0
  let at = s.indexOf('@')
  let lastEnd = 0
  while (at >= 0) {
    let start = at
    while (start > lastEnd && isEmailLocal(s[start - 1]!)) start--
    reEmailDomain.lastIndex = at + 1
    const domain = start < at ? reEmailDomain.exec(s) : null
    if (domain) {
      let d = domain[0]
      while (d.endsWith('.')) d = d.slice(0, -1)
      const end = at + 1 + d.length
      const last = d[d.length - 1]
      while (u < urls.length && urls[u]![1] <= start) u++
      const overlaps = u < urls.length && urls[u]![0] < end
      if (d.includes('.') && last !== '-' && last !== '_' && !overlaps && s[end] !== '-' && s[end] !== '_') {
        out.push([start, end, 'mailto:' + s.slice(start, end)])
        lastEnd = end
      }
    }
    at = s.indexOf('@', at + 1)
  }
  return out.sort((a, b) => a[0] - b[0])
}

/** Merge adjacent text nodes, then turn extended autolinks into links (never inside links). */
function linkify(parent: MdNode) {
  for (let c = parent.firstChild; c; c = c.next) {
    if (c.type === 'text') {
      while (c.next && c.next.type === 'text') {
        c.literal += c.next.literal
        c.next.unlink()
      }
      const prev = c.prev
      const boundary = !prev || prev.type !== 'text'
      const links = findAutolinks(c.literal, boundary)
      if (!links.length) continue
      let pos = 0
      const s = c.literal
      let anchor: MdNode = c
      c.literal = s.slice(0, links[0]![0])
      for (const [a, b, href] of links) {
        if (a > pos && anchor !== c) {
          const t = text(s.slice(pos, a))
          anchor.insertAfter(t)
          anchor = t
        }
        const link = new MdNode('link')
        link.destination = normalizeUri(href)
        link.appendChild(text(s.slice(a, b)))
        anchor.insertAfter(link)
        anchor = link
        pos = b
      }
      if (pos < s.length) {
        const t = text(s.slice(pos))
        anchor.insertAfter(t)
        anchor = t
      }
      c = anchor
    } else if (c.type !== 'link' && c.type !== 'image' && c.type !== 'code') linkify(c)
  }
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export interface ParsedMarkdown {
  doc: MdNode
  footnotes: Map<string, MdNode>
}

/** Parse markdown into a document tree with inline content resolved. */
export function parseMarkdown(src: string): ParsedMarkdown {
  const parser = new BlockParser()
  const doc = parser.parse(src)
  markTasksAndAlerts(doc)
  const inline = parser.inline
  walkBlocks(doc, (n) => {
    if (n.type === 'paragraph' || n.type === 'heading') {
      inline.parse(n)
      linkify(n)
    } else if (n.type === 'table') {
      for (const row of n.rows)
        for (const cell of row) {
          inline.parse(cell)
          linkify(cell)
        }
    }
  })
  return { doc, footnotes: parser.footnotes }
}

/** Parse inline markdown only (no blocks). */
export function parseInlineOnly(src: string): MdNode {
  const parser = new BlockParser()
  const p = new MdNode('paragraph')
  p.content = src
  parser.inline.parse(p)
  linkify(p)
  return p
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

export interface HtmlOptions {
  /** Called on raw HTML (blocks and inline tags); return what to emit. */
  sanitize: (html: string) => string
  /** Rewrite a link or image URL (return '#' to neutralize it). */
  url?: (url: string, kind: 'link' | 'image') => string
  /** Extra attributes for links and images (e.g. target, loading). */
  linkAttrs?: string
  imageAttrs?: string
  /** Task checkboxes: interactive, and tagged with their source line. */
  interactiveTasks?: boolean
  taskLines?: boolean
  /** Add `data-anchor` slugs to headings, for in-doc `#links`. */
  anchors?: boolean
  /** Render soft line breaks as <br>, like GitHub comments (files join lines). */
  breaks?: boolean
}

/** GitHub's heading slug: lowercase, drop punctuation, spaces to hyphens. */
export function slugify(s: string): string {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
}

class HtmlRenderer {
  buf = ''
  private footnoteOrder: string[] = []
  private slugs = new Map<string, number>()

  constructor(
    private opts: HtmlOptions,
    private footnotes: Map<string, MdNode>,
  ) {}

  private cr() {
    if (this.buf.length && this.buf[this.buf.length - 1] !== '\n') this.buf += '\n'
  }

  private url(u: string, kind: 'link' | 'image') {
    return esc(this.opts.url ? this.opts.url(u, kind) : u)
  }

  render(doc: MdNode): string {
    this.block(doc)
    if (this.footnoteOrder.length) {
      this.cr()
      this.buf += '<section class="footnotes" data-footnotes>\n<ol>\n'
      this.footnoteOrder.forEach((label, i) => {
        const def = this.footnotes.get(label)!
        const n = i + 1
        this.buf += `<li data-anchor="fn-${n}">\n`
        const back = `<a href="#fnref-${n}" class="footnote-backref" aria-label="Back to reference ${n}">↩</a>`
        const before = this.buf.length
        this.children(def)
        // Put the back link inside the last paragraph, like GitHub.
        if (this.buf.endsWith('</p>\n')) this.buf = this.buf.slice(0, -5) + ' ' + back + '</p>\n'
        else if (this.buf.length === before) this.buf += back + '\n'
        else {
          this.cr()
          this.buf += back + '\n'
        }
        this.buf += '</li>\n'
      })
      this.buf += '</ol>\n</section>\n'
    }
    return this.buf
  }

  private children(n: MdNode) {
    for (let c = n.firstChild; c; c = c.next) this.block(c)
  }

  private block(n: MdNode) {
    switch (n.type) {
      case 'document':
        this.children(n)
        return
      case 'paragraph': {
        const gp = n.parent?.parent
        const tight = gp?.type === 'list' && gp.list!.tight
        const task = n.parent?.type === 'item' && n.parent.firstChild === n ? this.checkbox(n.parent) : ''
        if (tight) {
          this.buf += task
          this.inlines(n)
        } else {
          this.cr()
          this.buf += '<p>' + task
          this.inlines(n)
          this.buf += '</p>'
          this.cr()
        }
        return
      }
      case 'heading': {
        this.cr()
        let attrs = ''
        if (this.opts.anchors) {
          const base = slugify(plainText(n))
          const k = this.slugs.get(base) ?? 0
          this.slugs.set(base, k + 1)
          attrs = ` data-anchor="${esc(k ? `${base}-${k}` : base)}"`
        }
        this.buf += `<h${n.level}${attrs}>`
        this.inlines(n)
        this.buf += `</h${n.level}>`
        this.cr()
        return
      }
      case 'code_block': {
        const lang = n.info.split(/\s+/)[0] ?? ''
        this.cr()
        this.buf += `<pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(n.literal)}</code></pre>`
        this.cr()
        return
      }
      case 'html_block':
        this.cr()
        this.buf += this.opts.sanitize(n.literal)
        this.cr()
        return
      case 'thematic_break':
        this.cr()
        this.buf += '<hr />'
        this.cr()
        return
      case 'block_quote':
        this.cr()
        if (n.alert) {
          const title = n.alert[0]!.toUpperCase() + n.alert.slice(1)
          this.buf += `<div class="markdown-alert markdown-alert-${n.alert}">\n<p class="markdown-alert-title">${title}</p>\n`
          this.children(n)
          this.cr()
          this.buf += '</div>'
        } else {
          this.buf += '<blockquote>\n'
          this.children(n)
          this.cr()
          this.buf += '</blockquote>'
        }
        this.cr()
        return
      case 'list': {
        const l = n.list!
        const tag = l.type === 'bullet' ? 'ul' : 'ol'
        const start = l.type === 'ordered' && l.start !== 1 ? ` start="${l.start}"` : ''
        let tasks = false
        for (let c = n.firstChild; c; c = c.next) if (c.task !== null) tasks = true
        this.cr()
        this.buf += `<${tag}${start}${tasks ? ' class="contains-task-list"' : ''}>\n`
        this.children(n)
        this.cr()
        this.buf += `</${tag}>`
        this.cr()
        return
      }
      case 'item':
        this.cr()
        this.buf += n.task !== null ? `<li class="task-list-item${n.task ? ' is-done' : ''}">` : '<li>'
        if (n.task !== null && n.firstChild?.type !== 'paragraph') this.buf += this.checkbox(n)
        this.children(n)
        this.buf += '</li>'
        this.cr()
        return
      case 'table': {
        this.cr()
        this.buf += '<table>\n<thead>\n'
        const row = (cells: MdNode[], tag: 'th' | 'td') => {
          this.buf += '<tr>\n'
          cells.forEach((cell, k) => {
            const a = n.aligns[k]
            this.buf += `<${tag}${a ? ` align="${a}"` : ''}>`
            this.inlines(cell)
            this.buf += `</${tag}>\n`
          })
          this.buf += '</tr>\n'
        }
        row(n.rows[0]!, 'th')
        this.buf += '</thead>\n'
        if (n.rows.length > 1) {
          this.buf += '<tbody>\n'
          for (const r of n.rows.slice(1)) row(r, 'td')
          this.buf += '</tbody>\n'
        }
        this.buf += '</table>'
        this.cr()
        return
      }
      case 'footnote_def':
        return // rendered at the end, if referenced
      default:
        this.inline(n)
    }
  }

  private checkbox(item: MdNode): string {
    if (item.task === null) return ''
    const line = this.opts.taskLines ? ` data-line="${item.startLine}"` : ''
    return `<input type="checkbox"${item.task ? ' checked=""' : ''}${this.opts.interactiveTasks ? '' : ' disabled=""'}${line} /> `
  }

  private inlines(n: MdNode) {
    for (let c = n.firstChild; c; c = c.next) this.inline(c)
  }

  inline(n: MdNode) {
    switch (n.type) {
      case 'text':
        this.buf += esc(n.literal)
        return
      case 'softbreak':
        this.buf += this.opts.breaks ? '<br />\n' : '\n'
        return
      case 'linebreak':
        this.buf += '<br />\n'
        return
      case 'code':
        this.buf += `<code>${esc(n.literal)}</code>`
        return
      case 'emph':
      case 'strong':
      case 'del':
      case 'mark': {
        // Like cmark-gfm, strong directly inside strong adds nothing.
        if (n.type === 'strong' && n.parent?.type === 'strong') return this.inlines(n)
        const tag = n.type === 'emph' ? 'em' : n.type
        this.buf += `<${tag}>`
        this.inlines(n)
        this.buf += `</${tag}>`
        return
      }
      case 'link': {
        const local = n.destination.startsWith('#')
        this.buf += `<a href="${this.url(n.destination, 'link')}"${n.title ? ` title="${esc(n.title)}"` : ''}${local ? '' : this.opts.linkAttrs ?? ''}>`
        this.inlines(n)
        this.buf += '</a>'
        return
      }
      case 'image':
        this.buf += `<img src="${this.url(n.destination, 'image')}" alt="${esc(plainText(n))}"${n.title ? ` title="${esc(n.title)}"` : ''}${this.opts.imageAttrs ?? ''} />`
        return
      case 'html_inline':
        this.buf += this.opts.sanitize(n.literal)
        return
      case 'footnote_ref': {
        let i = this.footnoteOrder.indexOf(n.label)
        if (i < 0) i = this.footnoteOrder.push(n.label) - 1
        const k = i + 1
        this.buf += `<sup class="footnote-ref"><a href="#fn-${k}" data-anchor="fnref-${k}">${k}</a></sup>`
        return
      }
    }
  }
}

/** Plain text of inline content (image alt text, heading slugs). */
export function plainText(n: MdNode): string {
  let s = ''
  for (let c = n.firstChild; c; c = c.next) {
    if (c.type === 'text' || c.type === 'code') s += c.literal
    else if (c.type === 'softbreak' || c.type === 'linebreak') s += '\n'
    else if (c.type !== 'html_inline') s += plainText(c)
  }
  return s
}

export function renderHtml(parsed: ParsedMarkdown, opts: HtmlOptions): string {
  return new HtmlRenderer(opts, parsed.footnotes).render(parsed.doc)
}

export function renderInlineHtml(node: MdNode, opts: HtmlOptions): string {
  const r = new HtmlRenderer(opts, new Map())
  for (let c = node.firstChild; c; c = c.next) r.inline(c)
  return r.buf
}

/** The HTML block type (1-7) a line would start, as the parser sees it; 0 if none. */
export function htmlBlockStart(line: string, afterParagraph: boolean): number {
  if (/^ {4}|^\t/.test(line)) return 0
  const s = line.replace(/^ {0,3}/, '')
  if (s[0] !== '<') return 0
  for (let t = 1; t <= 7; t++) if (reHtmlBlockOpen[t]!.test(s) && (t < 7 || !afterParagraph)) return t
  return 0
}

/** Whether a line ends an HTML block of this type (types 6 and 7 end at a blank line instead). */
export const htmlBlockEnds = (type: number, line: string) => type >= 1 && type <= 5 && reHtmlBlockClose[type]!.test(line)
