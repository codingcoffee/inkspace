/**
 * The bar floating over a doc card while it's being edited: formatting buttons
 * (rich mode only) and the Rich / Markdown switch. It lives in screen space, so
 * it stays readable at any zoom and in reach when the doc's top is scrolled away.
 */
import type { Format } from '../markdown/format'
import { effect } from '../signals'
import type { Editor } from './Editor'
import { platformKeys } from './shortcuts'

const svg = (body: string) =>
  `<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

/** [format, name, face, shortcut], in groups. */
const BUTTONS: [Format, string, string, string?][][] = [
  [
    ['h1', 'Heading 1', 'H1'],
    ['h2', 'Heading 2', 'H2'],
    ['h3', 'Heading 3', 'H3'],
    ['h4', 'Heading 4', 'H4'],
    ['h5', 'Heading 5', 'H5'],
  ],
  [
    ['bold', 'Bold', '<b>B</b>', '⌘B'],
    ['italic', 'Italic', '<i>I</i>', '⌘I'],
    ['strike', 'Strikethrough', '<s>S</s>', '⇧⌘X'],
    ['mark', 'Highlight', '<mark>A</mark>', '⇧⌘H'],
    ['code', 'Inline code', svg('<path d="M7 6l-4 4 4 4M13 6l4 4-4 4"/>'), '⌘E'],
    ['link', 'Link', svg('<path d="M8.5 11.5a3 3 0 0 0 4.25 0l2.5-2.5A3 3 0 0 0 11 4.75l-1 1"/><path d="M11.5 8.5a3 3 0 0 0-4.25 0L4.75 11A3 3 0 0 0 9 15.25l1-1"/>'), '⌘K'],
  ],
  [
    ['ul', 'Bulleted list', svg('<path d="M8 5.5h8.5M8 10h8.5M8 14.5h8.5"/><path d="M4 5.5h.01M4 10h.01M4 14.5h.01" stroke-width="2.5"/>')],
    ['ol', 'Numbered list', svg('<path d="M9 5.5h7.5M9 10h7.5M9 14.5h7.5"/><path d="M3.5 4.5l1.25-.75V8M3.4 12.6c.3-1 2.1-.9 2 .3-.1.9-1.4 1.4-2 2.6h2.2" stroke-width="1.25"/>')],
    ['task', 'Task list', svg('<rect x="3.5" y="3.5" width="13" height="13" rx="2.5"/><path d="M6.75 10.25l2.25 2.25 4.25-4.75"/>')],
    ['quote', 'Quote', svg('<path d="M4 4.5v11M8 6h8.5M8 10h8.5M8 14h5"/>')],
    ['codeblock', 'Code block', svg('<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2"/><path d="M8 7.75L5.75 10 8 12.25M12 7.75L14.25 10 12 12.25"/>')],
    ['table', 'Table', svg('<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2"/><path d="M2.75 8h14.5M2.75 12.1h14.5M10 8v8.25"/>')],
  ],
]

const GAP = 8
/** Keep clear of the menus along the top edge, and the toolbar along the bottom. */
const TOP = 60
const BOTTOM = 68

export interface DocBarOptions {
  rich: boolean
  onMode: (rich: boolean) => void
  onFormat: (format: Format) => void
}

export class DocBar {
  readonly el: HTMLDivElement
  private buttons = new Map<Format, HTMLButtonElement>()
  private off: () => void
  private panel: HTMLElement | null
  private resizes: ResizeObserver

  constructor(private editor: Editor, private id: string, opts: DocBarOptions) {
    const el = (this.el = document.createElement('div'))
    el.className = 'inkspace-doc-bar'
    el.setAttribute('role', 'toolbar')
    el.setAttribute('aria-label', 'Document editing')
    const button = (parent: HTMLElement, face: string, label: string, tip: string, run: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.innerHTML = face
      b.setAttribute('aria-label', label)
      b.dataset.tip = tip
      b.addEventListener('click', run)
      parent.append(b)
      return b
    }
    const group = (label: string) => {
      const g = document.createElement('div')
      g.className = 'inkspace-doc-group'
      g.setAttribute('role', 'group')
      g.setAttribute('aria-label', label)
      el.append(g)
      return g
    }
    if (opts.rich) {
      BUTTONS.forEach((list, i) => {
        const g = group(['Headings', 'Text', 'Blocks'][i]!)
        for (const [format, name, face, keys] of list) {
          const b = button(g, face, name, keys ? `${name} · ${platformKeys(keys)}` : name, () => opts.onFormat(format))
          b.dataset.format = format
          b.setAttribute('aria-pressed', 'false')
          this.buttons.set(format, b)
        }
      })
    }
    const modes = group('Editing mode')
    modes.classList.add('inkspace-doc-mode')
    for (const rich of [true, false]) {
      const name = rich ? 'Rich' : 'Markdown'
      const b = button(modes, name, name, `${rich ? 'Edit the formatted doc' : 'Edit the markdown source'} · ${platformKeys('⌘/')} switches`, () => opts.onMode(rich))
      b.classList.toggle('is-on', rich === opts.rich)
      b.setAttribute('aria-pressed', String(rich === opts.rich))
    }
    // Pressing a button keeps the caret and selection in the text, and never reaches the canvas.
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      e.preventDefault()
    })
    el.addEventListener('mousedown', (e) => e.preventDefault())
    el.addEventListener('dblclick', (e) => e.stopPropagation())
    el.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') editor.stopEditing()
    })
    editor.root.append(el)
    this.panel = editor.root.querySelector('.inkspace-style-panel')
    this.off = effect(() => {
      editor.camera.get()
      editor.viewportSize.get()
      editor.insets.get()
      editor.docVersion.get()
      this.place()
    })
    // The panel opens, closes and changes size with the selection, and slides when a side panel opens.
    this.resizes = new ResizeObserver(() => this.place())
    this.resizes.observe(el)
    if (this.panel) this.resizes.observe(this.panel)
    editor.root.addEventListener('transitionend', this.onSlide)
  }

  private onSlide = (e: TransitionEvent) => {
    if (e.propertyName === 'right') this.place()
  }

  /** Light up the formats at the caret. */
  setActive(formats: Set<Format>) {
    for (const [f, b] of this.buttons) {
      const on = formats.has(f)
      // A table can't go inside a table; it has its own row and column tools.
      if (f === 'table') b.disabled = on
      b.classList.toggle('is-on', on)
      b.setAttribute('aria-pressed', String(on))
    }
  }

  /**
   * Above the doc; below it if there's no room; else pinned to the top of the
   * view. Never over the style panel: the bar slides left of it, or drops below.
   */
  private place() {
    const box = this.editor.getShapeBounds(this.id)
    if (!box) return
    const { w, h } = this.editor.viewportSize.peek()
    const insets = this.editor.insets.peek()
    const a = this.editor.pageToScreen(box)
    const b = this.editor.pageToScreen({ x: box.x + box.w, y: box.y + box.h })
    const bw = this.el.offsetWidth
    const bh = this.el.offsetHeight
    const top = insets.top + TOP
    const left = insets.left + GAP
    // Right edges line up, so the mode switch stays put when the buttons come and go.
    const x = Math.max(left, Math.min(b.x, w - insets.right - GAP) - bw)
    const panel = this.panelBox()
    /** Where the bar goes at height `y` without touching the panel, or null if it can't. */
    const clear = (y: number): [number, number] | null => {
      if (!panel || y >= panel.y + panel.h + GAP || y + bh + GAP <= panel.y || x >= panel.x + panel.w + GAP || x + bw + GAP <= panel.x) return [x, y]
      const beside = panel.x - GAP - bw
      return beside >= left ? [beside, y] : null
    }
    const above = a.y - GAP - bh
    const below = b.y + GAP
    const at =
      (above >= top && clear(above)) ||
      (below >= top && below + bh <= h - insets.bottom - BOTTOM && clear(below)) ||
      clear(top) ||
      [x, panel!.y + panel!.h + GAP]
    this.el.style.transform = `translate(${Math.round(at[0])}px, ${Math.round(at[1])}px)`
    this.el.classList.toggle('is-away', b.x < 0 || a.x > w || b.y < 0 || a.y > h)
  }

  /** The style panel's box in the view, from layout (its opening animation scales it). */
  private panelBox() {
    const el = this.panel
    if (!el?.offsetWidth) return null
    let x = 0
    let y = 0
    for (let n: HTMLElement | null = el; n && n !== this.editor.root; n = n.offsetParent as HTMLElement | null) {
      x += n.offsetLeft
      y += n.offsetTop
    }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight }
  }

  destroy() {
    this.off()
    this.resizes.disconnect()
    this.editor.root.removeEventListener('transitionend', this.onSlide)
    this.el.remove()
  }
}
