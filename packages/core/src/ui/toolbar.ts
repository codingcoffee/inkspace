/** Bottom-center tool palette. Tools are data so hosts can add their own. */
import type { Editor } from '../editor/Editor'
import { formatKeys } from '../editor/shortcuts'
import { GEO_TYPES } from '../model/schema'
import { h, popover, Scope } from './dom'
import { ICONS, type IconName } from './icons'

export interface ToolbarItem {
  id: string
  label: string
  icon: string
  /** Shortcut shown in the tooltip. */
  kbd?: string
  /** Tool to activate, or an action to run. */
  tool?: string
  onSelect?: (editor: Editor, button: HTMLElement) => void
  /** Group under the "shapes" menu instead of the main bar. */
  inShapeMenu?: boolean
}

const icon = (n: IconName) => ICONS[n]

export const DEFAULT_TOOLBAR: ToolbarItem[] = [
  { id: 'select', label: 'Select', icon: icon('select'), kbd: 'V', tool: 'select' },
  { id: 'hand', label: 'Hand', icon: icon('hand'), kbd: 'H', tool: 'hand' },
  { id: 'draw', label: 'Draw', icon: icon('draw'), kbd: 'P', tool: 'draw' },
  { id: 'highlighter', label: 'Highlighter', icon: icon('highlighter'), kbd: '⇧P', tool: 'highlighter' },
  { id: 'eraser', label: 'Eraser', icon: icon('eraser'), kbd: 'E', tool: 'eraser' },
  { id: 'arrow', label: 'Arrow', icon: icon('arrow'), kbd: 'A', tool: 'arrow' },
  { id: 'text', label: 'Text', icon: icon('text'), kbd: 'T', tool: 'text' },
  { id: 'sticky', label: 'Sticky note', icon: icon('sticky'), kbd: 'N', tool: 'sticky' },
  { id: 'doc', label: 'Doc card', icon: icon('doc'), kbd: 'M', tool: 'doc' },
  ...GEO_TYPES.map((t, i): ToolbarItem => ({
    id: t,
    label: t[0]!.toUpperCase() + t.slice(1),
    icon: icon(t),
    kbd: ['R', 'O', 'D', '', '', ''][i] || undefined,
    tool: t,
    inShapeMenu: true,
  })),
  { id: 'node', label: 'Infra node', icon: icon('node'), kbd: 'I', tool: 'node' },
  { id: 'frame', label: 'Frame', icon: icon('frame'), kbd: 'F', tool: 'frame' },
  { id: 'line', label: 'Line', icon: icon('line'), kbd: 'L', tool: 'line', inShapeMenu: true },
  { id: 'laser', label: 'Laser pointer', icon: icon('laser'), kbd: 'K', tool: 'laser' },
  { id: 'comment', label: 'Comment', icon: icon('comment'), kbd: 'C', tool: 'comment' },
]

/** Tools a read-only user who may comment still gets. */
const READ_ONLY_TOOLS = new Set(['select', 'hand', 'laser', 'comment'])

export class Toolbar {
  readonly el: HTMLElement
  private scope = new Scope()
  private bar: HTMLElement
  private shapeBtn: HTMLButtonElement
  private lastShape = 'rect'

  constructor(private editor: Editor, private root: HTMLElement, private items: ToolbarItem[] = DEFAULT_TOOLBAR) {
    this.bar = h('div', { class: 'inkspace-toolbar-tools', role: 'toolbar', 'aria-label': 'Tools' })
    this.shapeBtn = h('button', { class: 'inkspace-btn inkspace-tool inkspace-tool-shapes', type: 'button', 'aria-haspopup': 'menu' })
    this.el = h('div', { class: 'inkspace-toolbar inkspace-panel' }, this.bar)
    this.render()
    this.scope.effect(() => {
      const tool = editor.tool.get()
      const locked = editor.toolLocked.get()
      for (const b of this.bar.querySelectorAll<HTMLElement>('[data-tool]')) b.classList.toggle('is-active', b.dataset.tool === tool)
      const inMenu = this.items.find((i) => i.inShapeMenu && i.tool === tool)
      if (inMenu) this.setShapeButton(inMenu)
      this.shapeBtn.classList.toggle('is-active', !!inMenu)
      this.el.classList.toggle('is-locked', locked)
    })
    // Buttons for turned-off tools disappear (EditorOptions.tools / setEnabledTools). A
    // read-only user who may comment keeps a short toolbar: select, hand, laser, comment.
    let first = true
    this.scope.effect(() => {
      editor.enabledTools.get()
      const ro = editor.readOnly.get()
      const comment = editor.canComment.get()
      this.el.hidden = ro && !(comment && editor.isToolEnabled('comment'))
      if (!first) this.render()
      first = false
    })
  }

  private render() {
    this.bar.replaceChildren()
    const ro = this.editor.readOnly.peek()
    const items = this.items.filter((i) => (!i.tool || this.editor.isToolEnabled(i.tool)) && (!ro || READ_ONLY_TOOLS.has(i.tool ?? '')))
    const main = items.filter((i) => !i.inShapeMenu)
    const menu = items.filter((i) => i.inShapeMenu)
    const shapesAt = main.findIndex((i) => i.id === 'node')
    main.forEach((item, i) => {
      if (i === shapesAt && menu.length) this.bar.append(this.shapeBtn)
      this.bar.append(this.button(item))
    })
    if (shapesAt < 0 && menu.length) this.bar.append(this.shapeBtn)
    const first = menu.find((m) => m.id === this.lastShape) ?? menu[0]
    if (first) this.setShapeButton(first)
    this.shapeBtn.onclick = () => this.openShapeMenu()
    const lock = h('button', { class: 'inkspace-btn inkspace-tool inkspace-tool-lock', type: 'button', 'aria-label': 'Keep tool active', 'data-tip': `Keep tool active · ${formatKeys(["Q"])}`, html: ICONS.lockTool })
    lock.onclick = () => this.editor.toolLocked.update((v) => !v)
    this.scope.effect(() => {
      lock.classList.toggle('is-active', this.editor.toolLocked.get())
    })
    this.bar.append(h('span', { class: 'inkspace-sep' }), lock)
  }

  private setShapeButton(item: ToolbarItem) {
    this.lastShape = item.id
    this.shapeBtn.innerHTML = item.icon + `<span class="inkspace-tool-caret">${ICONS.chevronDown}</span>`
    this.shapeBtn.dataset.tip = 'Shapes'
    this.shapeBtn.setAttribute('aria-label', `Shapes (${item.label})`)
    this.shapeBtn.dataset.lastTool = item.tool ?? ''
  }

  private openShapeMenu() {
    const tool = this.shapeBtn.dataset.lastTool
    // First click activates the last used shape; clicking again while active opens the menu.
    if (tool && this.editor.tool.peek() !== tool) {
      this.editor.setTool(tool)
      return
    }
    const grid = h('div', { class: 'inkspace-shape-grid', role: 'menu' }, this.items.filter((i) => i.inShapeMenu).map((i) => this.button(i, true)))
    popover(this.root, this.shapeBtn, grid, 'top')
  }

  private button(item: ToolbarItem, inMenu = false) {
    const tip = item.kbd ? `${item.label} · ${item.kbd}` : item.label
    const b = h('button', { class: 'inkspace-btn inkspace-tool', type: 'button', 'aria-label': item.label, 'data-tip': tip, html: item.icon, role: inMenu ? 'menuitem' : undefined })
    if (item.tool) b.dataset.tool = item.tool
    b.onclick = () => {
      if (item.onSelect) item.onSelect(this.editor, b)
      else if (item.tool) this.editor.setTool(item.tool)
      if (inMenu) {
        this.root.querySelector('.inkspace-popover')?.remove()
        this.editor.root.focus()
      }
    }
    if (this.editor.tool.peek() === item.tool) b.classList.add('is-active')
    return b
  }

  setItems(items: ToolbarItem[]) {
    this.items = items
    this.render()
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
