/**
 * Markdown-first text editor bound to a Y.Text.
 *
 * A transparent <textarea> (native caret, selection, IME, spellcheck,
 * accessibility) sits on top of a highlighted mirror of the same text.
 * Local edits are diffed into the Y.Text; remote edits update the textarea
 * while preserving the local selection through Yjs relative positions.
 */
import * as Y from 'yjs'
import { simpleDiff } from '../utils/misc'
import { highlightMarkdown } from './highlight'

export interface RemoteCaret {
  clientId: number
  name: string
  color: string
  /** Absolute indices into the text. */
  anchor: number
  head: number
}

export interface MarkdownEditorOptions {
  ytext: Y.Text
  /** Transaction origin for local edits (tracked by the undo manager). */
  origin: unknown
  className?: string
  placeholder?: string
  /** Select all text on focus (e.g. editing a fresh label). */
  selectAll?: boolean
  /** Place the caret at this index on focus (default: end). */
  caret?: number
  onExit?: () => void
  onUndo?: () => void
  onRedo?: () => void
  /** Called with the content height (CSS px, unscaled) after each change. */
  onResize?: (height: number) => void
  /** Called with the local selection (indices) whenever it changes. */
  onSelection?: (anchor: Y.RelativePosition, head: Y.RelativePosition) => void
  /** Switch between the plain and the live-preview editor (Mod+/), keeping the caret at this offset. */
  onToggleSource?: (caret: number) => void
}

export class MarkdownEditor {
  readonly el: HTMLDivElement
  readonly textarea: HTMLTextAreaElement
  private highlight: HTMLDivElement
  private caretLayer: HTMLDivElement
  private mirror: HTMLDivElement
  private composing = false
  private pendingRemote = false
  /** Text when an IME composition began, and the remote changes that arrived during it. */
  private compositionBase = ''
  private remoteDuringComposition: RemoteDelta[] = []
  private relSel: [Y.RelativePosition, Y.RelativePosition] | null = null
  private remoteCarets: RemoteCaret[] = []
  private disposed = false

  constructor(
    host: HTMLElement,
    private opts: MarkdownEditorOptions,
  ) {
    const el = (this.el = document.createElement('div'))
    el.className = `inkspace-md-editor ${opts.className ?? ''}`
    this.highlight = document.createElement('div')
    this.highlight.className = 'inkspace-md-surface inkspace-md-highlight'
    this.highlight.setAttribute('aria-hidden', 'true')
    this.caretLayer = document.createElement('div')
    this.caretLayer.className = 'inkspace-md-carets'
    this.mirror = document.createElement('div')
    this.mirror.className = 'inkspace-md-surface inkspace-md-mirror'
    this.mirror.setAttribute('aria-hidden', 'true')
    const ta = (this.textarea = document.createElement('textarea'))
    ta.className = 'inkspace-md-surface inkspace-md-input'
    ta.spellcheck = true
    ta.placeholder = opts.placeholder ?? ''
    ta.setAttribute('aria-label', opts.placeholder || 'Markdown text')
    ta.value = opts.ytext.toString()
    el.append(this.highlight, this.caretLayer, this.mirror, ta)
    host.append(el)

    ta.addEventListener('input', this.onInput)
    ta.addEventListener('keydown', this.onKeyDown)
    ta.addEventListener('compositionstart', this.onCompositionStart)
    ta.addEventListener('compositionend', this.onCompositionEnd)
    ta.addEventListener('select', this.captureSelection)
    ta.addEventListener('keyup', this.captureSelection)
    ta.addEventListener('pointerup', this.captureSelection)
    // Pointer and wheel events inside the editor belong to the text, not the canvas.
    ta.addEventListener('pointerdown', stop)
    ta.addEventListener('wheel', stopIfScrollable, { passive: true })
    opts.ytext.observe(this.onRemote)

    this.render()
  }

  focus() {
    const ta = this.textarea
    ta.focus({ preventScroll: true })
    if (this.opts.selectAll) ta.select()
    else {
      const at = this.opts.caret ?? ta.value.length
      ta.setSelectionRange(at, at)
    }
    this.captureSelection()
  }

  destroy() {
    if (this.disposed) return
    this.disposed = true
    this.opts.ytext.unobserve(this.onRemote)
    this.el.remove()
  }

  setRemoteCarets(carets: RemoteCaret[]) {
    this.remoteCarets = carets
    this.renderCarets()
  }

  get value() {
    return this.textarea.value
  }

  /** Offset of the caret (or selection start). */
  get caret() {
    return this.textarea.selectionStart
  }

  // -------------------------------------------------------------------------

  private onInput = () => {
    if (this.composing) {
      this.render()
      return
    }
    this.commit()
  }

  private commit() {
    const { ytext, origin } = this.opts
    const prev = ytext.toString()
    const next = this.textarea.value
    if (prev !== next) {
      const { index, remove, insert } = simpleDiff(prev, next)
      ytext.doc!.transact(() => {
        if (remove) ytext.delete(index, remove)
        if (insert) ytext.insert(index, insert)
      }, origin)
    }
    this.captureSelection()
    this.render()
  }

  private onCompositionStart = () => {
    this.composing = true
    this.compositionBase = this.textarea.value
    this.remoteDuringComposition = []
  }

  private onCompositionEnd = () => {
    this.composing = false
    const deltas = this.remoteDuringComposition
    this.remoteDuringComposition = []
    if (!this.pendingRemote) {
      this.commit()
      return
    }
    // Others edited while we composed: the textarea lacks their text, so diffing it
    // against the Y.Text would delete it. Rebase our edit through their changes instead.
    const { ytext, origin } = this.opts
    const { index, remove, insert } = simpleDiff(this.compositionBase, this.textarea.value)
    if (remove || insert) {
      const start = deltas.reduce((pos, d) => transformIndex(pos, d, false), index)
      const end = Math.max(start, deltas.reduce((pos, d) => transformIndex(pos, d, true), index + remove))
      ytext.doc!.transact(() => {
        if (end > start) ytext.delete(start, end - start)
        if (insert) ytext.insert(start, insert)
      }, origin)
    }
    this.applyRemote()
    this.captureSelection()
  }

  private onRemote = (_e: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin === this.opts.origin && tr.local) {
      // Our own edit (or an undo/redo of it, which uses the undo manager as origin).
      if (this.textarea.value === this.opts.ytext.toString()) return
    }
    if (this.composing) {
      this.pendingRemote = true
      this.remoteDuringComposition.push(_e.delta as RemoteDelta)
      return
    }
    this.applyRemote()
  }

  private applyRemote() {
    this.pendingRemote = false
    const { ytext } = this.opts
    const ta = this.textarea
    const text = ytext.toString()
    if (ta.value === text) return
    let start = ta.selectionStart
    let end = ta.selectionEnd
    if (this.relSel && ytext.doc) {
      const a = Y.createAbsolutePositionFromRelativePosition(this.relSel[0], ytext.doc)
      const b = Y.createAbsolutePositionFromRelativePosition(this.relSel[1], ytext.doc)
      if (a && b) {
        start = a.index
        end = b.index
      }
    }
    const focused = document.activeElement === ta
    ta.value = text
    if (focused) ta.setSelectionRange(Math.min(start, end), Math.max(start, end))
    this.render()
  }

  private captureSelection = () => {
    const { ytext } = this.opts
    const ta = this.textarea
    const anchor = Y.createRelativePositionFromTypeIndex(ytext, ta.selectionStart)
    const head = Y.createRelativePositionFromTypeIndex(ytext, ta.selectionEnd)
    this.relSel = [anchor, head]
    this.opts.onSelection?.(anchor, head)
  }

  private render() {
    this.highlight.innerHTML = highlightMarkdown(this.textarea.value) + '\u200b'
    this.renderCarets()
    this.opts.onResize?.(this.highlight.offsetHeight)
  }

  private renderCarets() {
    this.caretLayer.textContent = ''
    if (!this.remoteCarets.length) return
    const text = this.textarea.value
    for (const c of this.remoteCarets) {
      const pos = Math.min(c.head, text.length)
      this.mirror.textContent = text.slice(0, pos)
      const marker = document.createElement('span')
      marker.textContent = '\u200b'
      this.mirror.append(marker)
      const caret = document.createElement('div')
      caret.className = 'inkspace-md-remote-caret'
      caret.style.setProperty('--caret-color', c.color)
      caret.style.transform = `translate(${marker.offsetLeft}px, ${marker.offsetTop}px)`
      caret.style.height = `${marker.offsetHeight || 20}px`
      caret.dataset.name = c.name
      this.caretLayer.append(caret)
    }
    this.mirror.textContent = ''
  }

  // -------------------------------------------------------------------------
  // Keyboard helpers: list continuation, indentation, inline formatting.
  // -------------------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (this.composing || e.isComposing) return
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') {
      e.preventDefault()
      this.opts.onExit?.()
      return
    }
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) this.opts.onRedo?.()
      else this.opts.onUndo?.()
      return
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      this.opts.onRedo?.()
      return
    }
    if (mod && e.key === 'Enter') {
      e.preventDefault()
      this.opts.onExit?.()
      return
    }
    if (mod && (e.key === '/' || e.code === 'Slash') && this.opts.onToggleSource) {
      e.preventDefault()
      this.opts.onToggleSource(this.textarea.selectionStart)
      return
    }
    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase()
      if (k === 'b') return this.wrap(e, '**')
      if (k === 'i') return this.wrap(e, '*')
      if (k === 'e') return this.wrap(e, '`')
      if (k === 'k') return this.link(e)
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'x') return this.wrap(e, '~~')
    if (e.key === 'Enter' && !e.shiftKey) return this.continueList(e)
    if (e.key === 'Tab') return this.indent(e, e.shiftKey)
  }

  /** Replace [start, end) and keep a selection; goes through the input pipeline. */
  private replace(start: number, end: number, text: string, selStart: number, selEnd = selStart) {
    const ta = this.textarea
    ta.setRangeText(text, start, end)
    ta.setSelectionRange(selStart, selEnd)
    this.commit()
  }

  private wrap(e: KeyboardEvent, marker: string) {
    e.preventDefault()
    const ta = this.textarea
    const { selectionStart: s, selectionEnd: t, value } = ta
    const m = marker.length
    if (value.slice(s - m, s) === marker && value.slice(t, t + m) === marker) {
      // Toggle off.
      ta.setSelectionRange(s - m, t + m)
      this.replace(s - m, t + m, value.slice(s, t), s - m, t - m)
      return
    }
    this.replace(s, t, marker + value.slice(s, t) + marker, s + m, t + m)
  }

  private link(e: KeyboardEvent) {
    e.preventDefault()
    const { selectionStart: s, selectionEnd: t, value } = this.textarea
    const label = value.slice(s, t) || 'link'
    const text = `[${label}](https://)`
    const urlStart = s + label.length + 3
    this.replace(s, t, text, urlStart, urlStart + 'https://'.length)
  }

  private continueList(e: KeyboardEvent) {
    const ta = this.textarea
    const { selectionStart: s, selectionEnd: t, value } = ta
    if (s !== t) return
    const lineStart = value.lastIndexOf('\n', s - 1) + 1
    const line = value.slice(lineStart, s)
    const m = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?/.exec(line)
    const q = /^(\s*>\s?)/.exec(line)
    if (!m && !q) return
    e.preventDefault()
    if (m) {
      const rest = line.slice(m[0].length)
      if (!rest.trim()) {
        // Empty item: end the list.
        this.replace(lineStart, s, '', lineStart)
        return
      }
      const bullet = m[3] ? `${parseInt(m[3], 10) + 1}${m[4]}` : m[2]
      const prefix = `\n${m[1]}${bullet}${m[5]}${m[6] ? '[ ] ' : ''}`
      this.replace(s, s, prefix, s + prefix.length)
    } else if (q) {
      if (!line.slice(q[0].length).trim()) {
        this.replace(lineStart, s, '', lineStart)
        return
      }
      this.replace(s, s, `\n${q[1]}`, s + 1 + q[1]!.length)
    }
  }

  private indent(e: KeyboardEvent, outdent: boolean) {
    e.preventDefault()
    const ta = this.textarea
    const { selectionStart: s, selectionEnd: t, value } = ta
    const start = value.lastIndexOf('\n', s - 1) + 1
    const endIdx = value.indexOf('\n', t)
    const end = endIdx < 0 ? value.length : endIdx
    const lines = value.slice(start, end).split('\n')
    let delta0 = 0
    let total = 0
    const next = lines.map((l, i) => {
      if (outdent) {
        const cut = l.startsWith('  ') ? 2 : l.startsWith(' ') || l.startsWith('\t') ? 1 : 0
        if (i === 0) delta0 = -cut
        total -= cut
        return l.slice(cut)
      }
      if (i === 0) delta0 = 2
      total += 2
      return '  ' + l
    })
    this.replace(start, end, next.join('\n'), Math.max(start, s + delta0), t + total)
  }
}

const stop = (e: Event) => e.stopPropagation()
function stopIfScrollable(e: WheelEvent) {
  const el = e.currentTarget as HTMLElement
  if (el.scrollHeight > el.clientHeight && !e.ctrlKey) e.stopPropagation()
}

type RemoteDelta = { insert?: string | object; delete?: number; retain?: number }[]

/**
 * Where a position in the old text ends up after a change. Text inserted exactly at
 * the position goes before it, except for the end of a range being replaced (`isEnd`),
 * which must not swallow it.
 */
export function transformIndex(pos: number, delta: RemoteDelta, isEnd: boolean): number {
  let cursor = 0 // position in the old text
  let shift = 0
  for (const op of delta) {
    if (cursor > pos) break
    if (op.retain) cursor += op.retain
    else if (op.insert !== undefined) {
      const len = typeof op.insert === 'string' ? op.insert.length : 1
      if (cursor < pos || (cursor === pos && !isEnd)) shift += len
    } else if (op.delete) {
      if (cursor < pos) shift -= Math.min(op.delete, pos - cursor)
      cursor += op.delete
    }
  }
  return pos + shift
}
