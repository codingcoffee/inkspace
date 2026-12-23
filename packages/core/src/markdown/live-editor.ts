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
import { simpleDiff } from '../utils/misc'
import { transformIndex, type MarkdownEditorOptions, type RemoteCaret } from './editor'
import { escapeHtml, renderMarkdown, safeUrl } from './render'

export type LiveEditorOptions = MarkdownEditorOptions

type Kind = 'p' | 'blank' | 'h' | 'ul' | 'ol' | 'task' | 'quote' | 'hr' | 'fence' | 'code' | 'table'

interface LineInfo {
  kind: Kind
  /** Index of the first line of the block this line belongs to (tables, fenced code). */
  block: number
  blockEnd: number
  level?: number
  indent?: number
  done?: boolean
  first?: boolean
  last?: boolean
}

const RE_FENCE = /^(\s*)(```+|~~~+)(.*)$/
const RE_H = /^(\s{0,3}#{1,6}[ \t]+)(.*)$/
const RE_HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const RE_QUOTE = /^(\s{0,3}>[ \t]?)(.*)$/
const RE_LI = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/
const RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

/** Classify every line, grouping fenced code and tables into blocks. */
export function analyzeLines(lines: string[]): LineInfo[] {
  const out: LineInfo[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = RE_FENCE.exec(line)
    if (fence) {
      let j = i + 1
      while (j < lines.length && !(RE_FENCE.exec(lines[j]!)?.[2]!.startsWith(fence[2]!))) j++
      const end = Math.min(j, lines.length - 1)
      for (let k = i; k <= end; k++) {
        const isFence = k === i || (k === j && j < lines.length)
        out.push({ kind: isFence ? 'fence' : 'code', block: i, blockEnd: end, first: k === i + 1, last: k === end - 1 || (k === end && j >= lines.length) })
      }
      i = end
      continue
    }
    // Same rules as the renderer, so the rendered table and its source line up.
    if (line.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1]!)) {
      let j = i + 2
      while (j < lines.length && lines[j]!.includes('|') && lines[j]!.trim()) j++
      for (let k = i; k < j; k++) out.push({ kind: 'table', block: i, blockEnd: j - 1 })
      i = j - 1
      continue
    }
    const one = (info: Omit<LineInfo, 'block' | 'blockEnd'>) => out.push({ ...info, block: i, blockEnd: i })
    if (!line.trim()) one({ kind: 'blank' })
    else if (RE_H.test(line)) one({ kind: 'h', level: RE_H.exec(line)![1]!.trim().length })
    else if (RE_HR.test(line)) one({ kind: 'hr' })
    else if (RE_QUOTE.test(line)) one({ kind: 'quote' })
    else {
      const li = RE_LI.exec(line)
      if (li) {
        const indent = Math.floor(li[1]!.replace(/\t/g, '  ').length / 2)
        if (li[4]) one({ kind: 'task', indent, done: /x/i.test(li[4]) })
        else one({ kind: /\d/.test(li[2]!) ? 'ol' : 'ul', indent })
      } else one({ kind: 'p' })
    }
  }
  return out
}

const mark = (s: string, extra = '') => `<span class="md-mark${extra}">${escapeHtml(s)}</span>`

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
      const link = /^\[([^\]]*)\]\(([^)]*)\)/.exec(src.slice(i))
      if (link) {
        out += mark('[') + `<span class="md-link">${liveInline(link[1]!)}</span>` + mark(`](${link[2]})`, ' md-url')
        i += link[0].length
        continue
      }
    }
    if (c === 'h' && (i === 0 || /[\s(]/.test(src[i - 1]!))) {
      const url = /^https?:\/\/[^\s<]+[^\s<.,;:!?)]/.exec(src.slice(i))
      if (url) {
        out += `<span class="md-link">${escapeHtml(url[0])}</span>`
        i += url[0].length
        continue
      }
    }
    let matched = false
    for (const [m, tag] of [['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['==', 'mark'], ['*', 'em'], ['_', 'em']] as const) {
      if (!src.startsWith(m, i)) continue
      const inner = i + m.length
      if (inner >= n || /\s/.test(src[inner]!)) continue
      const end = src.indexOf(m, inner + 1)
      if (end < 0 || /\s/.test(src[end - 1]!)) continue
      if (m.length === 1 && src[end + 1] === m) continue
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
      const m = RE_H.exec(line)!
      return mark(m[1]!) + (liveInline(m[2]!) || '<br>')
    }
    case 'quote': {
      const m = RE_QUOTE.exec(line)!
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
      return escapeHtml(line) || '<br>'
    case 'code':
      return escapeHtml(line) || '<br>'
    case 'table':
      return line.split('|').map((cell) => liveInline(cell)).join(mark('|')) || '<br>'
    default:
      return liveInline(line) || '<br>'
  }
}

function lineClass(info: LineInfo): string {
  const c = ['md-line', `ml-${info.kind}`]
  if (info.kind === 'h') c.push(`ml-h${info.level}`)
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
    el.className = `napkin-md-editor napkin-md-live ${opts.className ?? ''}`
    const content = (this.content = document.createElement('div'))
    content.className = 'napkin-live napkin-prose'
    content.contentEditable = 'true'
    content.spellcheck = true
    content.setAttribute('role', 'textbox')
    content.setAttribute('aria-multiline', 'true')
    content.setAttribute('aria-label', 'Document')
    content.dataset.placeholder = (opts.placeholder ?? '').split('\n').pop() ?? ''
    this.caretLayer = document.createElement('div')
    this.caretLayer.className = 'napkin-md-carets'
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
    const sigs = lines.map((l, i) => {
      const f = infos[i]!
      return `${lineClass(f)}|${f.indent ?? ''}|${l}`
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
      el.className = lineClass(infos[i]!)
      if (infos[i]!.indent !== undefined) el.style.setProperty('--indent', String(infos[i]!.indent))
      el.innerHTML = renderLine(lines[i]!, infos[i]!)
      if (infos[i]!.kind === 'code' || infos[i]!.kind === 'fence' || infos[i]!.kind === 'table') el.spellcheck = false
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

  /** Rendered tables, shown in place of their source lines while the caret is elsewhere. */
  private renderWidgets() {
    const keep = new Map<string, HTMLElement>()
    for (let i = 0; i < this.infos.length; i++) {
      const f = this.infos[i]!
      if (f.kind !== 'table' || f.block !== i) continue
      const src = this.lines.slice(i, f.blockEnd + 1).join('\n')
      const key = `${i}\u0000${src}`
      let w = this.widgets.get(key)
      if (!w) {
        w = document.createElement('div')
        w.className = 'md-widget md-table-widget'
        w.contentEditable = 'false'
        w.dataset.deco = ''
        w.innerHTML = renderMarkdown(src)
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
    if (range[0] === this.active[0] && range[1] === this.active[1]) return
    const [a0, a1] = this.active
    for (let i = Math.max(0, a0); i <= a1 && i < this.lineEls.length; i++) this.lineEls[i]!.classList.remove('is-active')
    for (let i = Math.max(0, range[0]); i <= range[1] && i < this.lineEls.length; i++) this.lineEls[i]!.classList.add('is-active')
    for (const w of this.widgets.values()) {
      const line = Number(w.dataset.line)
      w.classList.toggle('is-hidden', line >= range[0] && line <= range[1])
    }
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
      caret.className = 'napkin-md-remote-caret'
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
    if (el.classList?.contains('md-widget')) return this.starts[Number(el.dataset.line)] ?? 0
    const line = this.lineEls.indexOf(el)
    if (line < 0) return null
    // Characters before (node, offset) within the line.
    let col = 0
    if (node.nodeType === Node.TEXT_NODE && !node.parentElement?.closest('[data-deco]')) {
      col = offset
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let t = walker.nextNode(); t && t !== node; t = walker.nextNode()) if (!t.parentElement?.closest('[data-deco]')) col += (t as Text).data.length
    } else {
      const target = node.nodeType === Node.TEXT_NODE ? node : node.childNodes[offset] ?? null
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (target && (target === t || (target.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) || target.contains(t))) break
        if (!t.parentElement?.closest('[data-deco]')) col += (t as Text).data.length
      }
    }
    return this.starts[line]! + Math.min(col, this.lines[line]!.length)
  }

  /** The DOM position of a markdown offset. */
  private domAt(pos: number): [Node, number] | null {
    const line = this.lineAt(pos)
    const el = this.lineEls[line]
    if (!el) return null
    let col = pos - this.starts[line]!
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
    if (range[0] === this.active[0] && range[1] === this.active[1]) return
    for (let i = Math.max(0, this.active[0]); i <= this.active[1] && i < this.lineEls.length; i++) this.lineEls[i]!.classList.remove('is-active')
    for (let i = range[0]; i <= range[1]; i++) this.lineEls[i]?.classList.add('is-active')
    for (const w of this.widgets.values()) {
      const line = Number(w.dataset.line)
      w.classList.toggle('is-hidden', line >= range[0] && line <= range[1])
    }
    this.active = range
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  /** Replace [from, to) of the markdown and put the caret (or selection) at the given offsets. */
  private replace(from: number, to: number, insert: string, selStart = from + insert.length, selEnd = selStart) {
    const prev = this.text
    const next = prev.slice(0, from) + insert + prev.slice(to)
    if (next !== prev) {
      const { ytext, origin } = this.opts
      ytext.doc!.transact(() => {
        if (to > from) ytext.delete(from, to - from)
        if (insert) ytext.insert(from, insert)
      }, origin)
      this.text = next
      this.render()
    }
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
        return this.wrap('**')
      case 'formatItalic':
        return this.wrap('*')
      case 'formatStrikeThrough':
        return this.wrap('~~')
      default:
        if (e.inputType.startsWith('delete')) {
          const r = fromTarget()
          if (r && r[1] > r[0]) return this.replace(r[0], r[1], '')
          if (s !== t) return this.replace(s, t, '')
        }
    }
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
      if (k === 'b') return (e.preventDefault(), this.wrap('**'))
      if (k === 'i') return (e.preventDefault(), this.wrap('*'))
      if (k === 'e') return (e.preventDefault(), this.wrap('`'))
      if (k === 'k') return (e.preventDefault(), this.link())
    }
    if (mod && e.shiftKey && k === 'x') return (e.preventDefault(), this.wrap('~~'))
    if (mod && e.shiftKey && k === 'h') return (e.preventDefault(), this.wrap('=='))
    if (e.key === 'Enter') {
      e.preventDefault()
      return this.newline(e.shiftKey)
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      return this.indent(e.shiftKey)
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !mod && !e.altKey) this.stepIntoWidget(e)
  }

  /** Arrowing onto a rendered table moves into its source instead of skipping over it. */
  private stepIntoWidget(e: KeyboardEvent) {
    const [s, t] = this.ordered()
    if (s !== t) return
    const line = this.lineAt(s)
    const f = this.infos[line]!
    const target = e.key === 'ArrowDown' ? f.blockEnd + 1 : f.block - 1
    const g = this.infos[target]
    if (!g || g.kind !== 'table') return
    // Only when the table is not already revealed.
    if (target >= this.active[0] && target <= this.active[1]) return
    e.preventDefault()
    const dest = e.key === 'ArrowDown' ? g.block : g.blockEnd
    this.setSelection(this.starts[dest]!)
    this.captureSelection()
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

  private wrap(marker: string) {
    const [s, t] = this.ordered()
    const v = this.text
    const m = marker.length
    if (v.slice(s - m, s) === marker && v.slice(t, t + m) === marker) return this.replace(s - m, t + m, v.slice(s, t), s - m, t - m)
    this.replace(s, t, marker + v.slice(s, t) + marker, s + m, t + m)
  }

  private link() {
    const [s, t] = this.ordered()
    const label = this.text.slice(s, t) || 'link'
    const urlStart = s + label.length + 3
    this.replace(s, t, `[${label}](https://)`, urlStart, urlStart + 'https://'.length)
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
    const widget = target.closest('.md-widget') as HTMLElement | null
    if (widget) {
      // Clicking a rendered table puts the caret in that cell's source.
      e.preventDefault()
      this.content.focus({ preventScroll: true })
      const first = Number(widget.dataset.line)
      const cell = target.closest('td, th') as HTMLTableCellElement | null
      const row = cell?.parentElement as HTMLTableRowElement | null
      let line = first
      let col = 0
      if (cell && row) {
        const r = row.closest('thead') ? 0 : (row.sectionRowIndex ?? 0) + 2
        line = Math.min(first + r, this.infos[first]!.blockEnd)
        const src = this.lines[line]!
        let pipes = 0
        const want = cell.cellIndex + (src.trimStart().startsWith('|') ? 1 : 0)
        for (; col < src.length && pipes < want; col++) if (src[col] === '|') pipes++
        while (src[col] === ' ') col++
      }
      this.setSelection(this.starts[line]! + col)
      this.captureSelection()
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
    this.remoteDuringComposition = []
  }

  private onCompositionEnd = () => {
    this.composing = false
    const sel = document.getSelection()
    const caretNode = sel?.focusNode ?? null
    // Read every line back; the browser may have touched more than one.
    const lineEls = [...this.content.children].filter((c) => c.classList.contains('md-line'))
    const domText = lineEls.map(lineText).join('\n')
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
