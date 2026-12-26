/**
 * The built-in vanilla UI: toolbar, style panel, menus, zoom, minimap,
 * presence and dialogs. Every part can be turned off, and hosts can add
 * toolbar items, menu entries, top-right actions and side panels.
 */
import { Tooltips } from './tooltip'
import type { Editor } from '../editor/Editor'
import { atom, effect } from '../signals'
import type { InkspaceProvider } from '../sync/provider'
import { sessionCanComment } from '../sync/protocol'
import { AIPanel, type AIPanelOptions } from './ai-panel'
import { ImportExport } from './io'
import { Presenter } from './present'
import { canMapIt, mapIt } from './transforms'
import { CommentsUI, type CommentsOptions } from './comments'
import { ContextMenu, type ContextMenuExtender } from './context-menu'
import { h, iconButton } from './dom'
import { openDialog, openHelp } from './help'
import { ICONS } from './icons'
import { MainMenu, type MenuEntry } from './menu'
import { Minimap, ZoomControls } from './navigation'
import { PresenceBar } from './presence'
import { StylePanel } from './style-panel'
import { Toasts } from './toast'
import { DEFAULT_TOOLBAR, Toolbar, type ToolbarItem } from './toolbar'
import { injectUIStyles } from './styles.css'

export interface UIOptions {
  /**
   * The bottom toolbar, or your own list of buttons. A list also turns off the
   * built-in tools it leaves out (their shortcuts too), unless EditorOptions.tools
   * says otherwise.
   */
  toolbar?: boolean | ToolbarItem[]
  stylePanel?: boolean
  menu?: boolean
  zoom?: boolean
  /** Show the minimap initially. Default false (toggle from the zoom bar). */
  minimap?: boolean
  presence?: boolean
  contextMenu?: boolean
  /** Extra entries for the main menu. */
  menuItems?: () => MenuEntry[]
  /** The Theme submenu in the main menu. Turn it off when your app has its own theme switch. Default true. */
  themeMenu?: boolean
  /** Import and export: the canvas button, ⌘O / ⇧⌘E, and the menu entries. Default true. */
  importExport?: boolean
  /** Comment pins, threads and sidebar. Default true. */
  comments?: boolean | CommentsOptions
  /** The AI panel (needs an adapter, e.g. httpAdapter() against @inkspace/server). */
  ai?: AIPanelOptions
}

export interface SidePanel {
  id: string
  title: string
  el: HTMLElement
  onClose?: () => void
}

export class InkspaceUI {
  readonly el: HTMLElement
  readonly toolbar: Toolbar | null = null
  readonly toasts = new Toasts()
  /** The import / export button, when enabled. */
  io: ImportExport | null = null
  readonly comments: CommentsUI | null = null
  readonly ai: AIPanel | null = null
  readonly presenter: Presenter
  private parts: { destroy(): void }[] = []
  private actionsEl: HTMLElement
  private sideEl: HTMLElement
  private contextMenu: ContextMenu | null = null
  private minimap: Minimap | null = null
  private panel: SidePanel | null = null
  private offs: (() => void)[] = []
  private statusEl: HTMLElement
  private sideOpen = atom(false)

  constructor(readonly editor: Editor, options: UIOptions = {}) {
    const o: UIOptions = { toolbar: true, stylePanel: true, menu: true, zoom: true, presence: true, contextMenu: true, minimap: false, ...options }
    if (editor.options.injectStyles !== false) injectUIStyles(editor.root)
    // Tools follow the UI: a custom toolbar list, and comments being off, turn tools off.
    if (!editor.options.tools && Array.isArray(o.toolbar)) {
      editor.setEnabledTools(o.toolbar.map((i) => i.tool).filter((t): t is string => !!t))
    }
    if (o.comments === false && editor.isToolEnabled('comment')) {
      const all = editor.enabledTools.peek() ?? Object.keys(editor.tools)
      editor.setEnabledTools([...all].filter((t) => t !== 'comment'))
    }
    const root = editor.root
    this.el = h('div', { class: 'inkspace-ui' })
    const topLeft = h('div', { class: 'inkspace-region inkspace-top-left' })
    const topRight = h('div', { class: 'inkspace-region inkspace-top-right' })
    this.actionsEl = h('div', { class: 'inkspace-actions-bar' })
    const bottom = h('div', { class: 'inkspace-region inkspace-bottom' })
    const bottomLeft = h('div', { class: 'inkspace-region inkspace-bottom-left' })
    const bottomRight = h('div', { class: 'inkspace-region inkspace-bottom-right' })
    this.sideEl = h('aside', { class: 'inkspace-side inkspace-panel', hidden: true })
    const rightCol = h('div', { class: 'inkspace-region inkspace-right' })
    this.el.append(topLeft, topRight, rightCol, bottom, bottomLeft, bottomRight, this.sideEl, this.toasts.el)
    // UI chrome never starts canvas gestures.
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target !== this.el) e.stopPropagation()
    })
    this.el.addEventListener('wheel', (e) => {
      if ((e.target as HTMLElement).closest('.inkspace-side, .inkspace-popover, .inkspace-dialog')) e.stopPropagation()
    }, { passive: true })
    root.append(this.el)
    // On the root, not the UI layer: popovers (e.g. the shape picker) mount there and must get tips too.
    this.parts.push(new Tooltips(root))

    if (o.menu) {
      const menu = new MainMenu(editor, root, {
        onHelp: () => this.openHelp(),
        onTheme: o.themeMenu === false ? undefined : (t) => editor.setTheme(t),
        getTheme: () => editor.themeName.peek(),
        notify: (message, kind) => this.toast(message, kind === 'error' ? { kind: 'error' } : {}),
        extraItems: o.menuItems,
        importExport: o.importExport !== false,
      })
      topLeft.append(menu.el)
      this.parts.push(menu)
    }
    if (o.presence) {
      const presence = new PresenceBar(editor)
      topRight.append(presence.el)
      this.parts.push(presence)
    }
    this.statusEl = h('div', { class: 'inkspace-status', role: 'status', 'aria-live': 'polite', hidden: true })
    topRight.prepend(this.statusEl)
    topRight.append(this.actionsEl)
    if (o.stylePanel) {
      const panel = new StylePanel(editor)
      rightCol.append(panel.el)
      this.parts.push(panel)
    }
    if (o.toolbar) {
      const tb = new Toolbar(editor, root, Array.isArray(o.toolbar) ? o.toolbar : DEFAULT_TOOLBAR)
      ;(this as { toolbar: Toolbar | null }).toolbar = tb
      bottom.append(tb.el)
      this.parts.push(tb)
    }
    if (o.zoom) {
      const zoom = new ZoomControls(editor, () => this.minimap?.show(this.minimap.el.hidden === true))
      bottomRight.append(zoom.el)
      this.parts.push(zoom)
      this.minimap = new Minimap(editor)
      this.minimap.show(!!o.minimap)
      bottomLeft.append(this.minimap.el)
      this.parts.push(this.minimap)
    }
    if (o.contextMenu) {
      this.contextMenu = new ContextMenu(editor, root, { importExport: o.importExport !== false })
      this.parts.push(this.contextMenu)
    }
    // Compact layout when the free canvas width can't fit toolbar and zoom side by side.
    this.offs.push(effect(() => {
      const { w } = editor.viewportSize.get()
      this.sideOpen.get()
      const avail = w - (this.panel && w > 720 ? 368 : 0)
      // The side panel overlays the canvas on wide screens; keep camera fits clear of it.
      const panelW = this.sideOpen.get() && w > 720 ? 368 + 12 : 0
      editor.insets.set({ ...editor.insets.peek(), right: panelW })
      editor.root.classList.toggle('inkspace-compact', avail < 900)
      editor.root.classList.toggle('inkspace-narrow', avail < 560)
    }))
    if (o.comments !== false) {
      const comments = new CommentsUI(editor, this, o.comments === true || o.comments === undefined ? {} : o.comments)
      ;(this as { comments: CommentsUI | null }).comments = comments
      this.parts.push(comments)
    }
    if (o.ai) {
      const ai = new AIPanel(editor, this, o.ai)
      ;(this as { ai: AIPanel | null }).ai = ai
      this.parts.push(ai)
    }
    this.presenter = new Presenter(editor, this)
    this.parts.push(this.presenter)
    this.addAction({ id: 'present', label: 'Present', icon: ICONS.present, order: 30, onClick: () => this.presenter.start() })
    if (o.importExport !== false) {
      this.io = new ImportExport(editor, this)
      this.parts.push(this.io)
    }
    this.extendContextMenu((ed, ids) => {
      const items: MenuEntry[] = []
      const ro = ed.readOnly.peek()
      if (ids.length && canMapIt(ed, ids)) items.push({ label: 'Map it', icon: ICONS.map, disabled: ro, run: () => mapIt(ed, ids) })
      if (ids.length === 1 && ed.getShape(ids[0]!)?.type === 'frame') items.push({ label: 'Present from here', icon: ICONS.present, run: () => this.presenter.start(ids[0]) })
      const ai = this.ai
      if (ai && ids.length && !ro) {
        items.push({
          label: 'Ask AI',
          icon: ICONS.sparkles,
          submenu: () => [
            { label: 'Summarize into a doc', run: () => ai.ask('Summarize the selected shapes into a concise doc card placed beside them.') },
            { label: 'Turn into a diagram', run: () => ai.ask('Turn the selected content into a clear diagram beside it.') },
            { label: 'Explain this', run: () => ai.ask('Explain what the selected shapes show, briefly, and point out anything missing or inconsistent.') },
            { label: 'Ask about selection…', run: () => ai.toggle(true) },
          ],
        })
      }
      return items
    })
    editor.shortcuts.push({
      id: 'ui.help', label: 'Keyboard shortcuts', group: 'View', keys: ['?'],
      match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey,
      run: () => {
        this.openHelp()
      },
    })
    this.offs.push(() => {
      const i = editor.shortcuts.findIndex((s) => s.id === 'ui.help')
      if (i >= 0) editor.shortcuts.splice(i, 1)
    })
  }

  /** Show connection state (offline / reconnecting / view only) for a sync provider. */
  setConnection(provider: InkspaceProvider) {
    let timer: ReturnType<typeof setTimeout> | null = null
    const render = () => {
      const status = provider.status.peek()
      const session = provider.session.peek()
      const readOnly = session?.readOnly
      const offline = status !== 'connected'
      this.statusEl.className = `inkspace-status inkspace-panel${offline ? ' is-offline' : ''}`
      this.statusEl.textContent = offline ? (status === 'connecting' ? 'Reconnecting…' : 'Offline · changes saved locally') : readOnly ? (session && sessionCanComment(session) ? 'View and comment' : 'View only') : ''
      this.statusEl.hidden = !offline && !readOnly
    }
    const update = () => {
      // Don't flash a banner for brief reconnects.
      if (timer) clearTimeout(timer)
      if (provider.status.peek() === 'connected') render()
      else timer = setTimeout(render, 1500)
    }
    this.offs.push(provider.status.subscribe(update), provider.session.subscribe(update), () => timer && clearTimeout(timer))
    update()
  }

  openHelp() {
    return openHelp(this.editor, this.editor.root)
  }

  openDialog(title: string, body: HTMLElement, opts?: { className?: string; onClose?: () => void }) {
    return openDialog(this.editor.root, title, body, opts)
  }

  toast(message: string, opts?: Parameters<Toasts['show']>[1]) {
    return this.toasts.show(message, opts)
  }

  /** Add a button to the top-right action bar. Returns a remover. */
  addAction(opts: { id: string; label: string; icon: string; onClick: (btn: HTMLButtonElement) => void; order?: number }) {
    const btn = iconButton(opts.icon, opts.label, () => opts.onClick(btn), { 'data-action': opts.id, style: `order:${opts.order ?? 0}` })
    this.actionsEl.append(btn)
    return () => btn.remove()
  }

  /** Toggle the `is-active` state of an action button. */
  setActionActive(id: string, active: boolean) {
    this.actionsEl.querySelector(`[data-action="${CSS.escape(id)}"]`)?.classList.toggle('is-active', active)
  }

  /** Show a panel in the right-hand side sheet (replacing any open one). */
  openPanel(panel: SidePanel) {
    if (this.panel?.id === panel.id) return
    this.closePanel()
    this.panel = panel
    const close = h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': `Close ${panel.title}`, html: ICONS.close, on: { click: () => this.closePanel() } })
    this.sideEl.replaceChildren(h('header', { class: 'inkspace-side-head' }, h('h2', null, panel.title), close), panel.el)
    this.sideEl.hidden = false
    this.sideEl.dataset.panel = panel.id
    this.editor.root.classList.add('has-side-panel')
    this.sideOpen.set(true)
    this.setActionActive(panel.id, true)
  }

  closePanel() {
    const p = this.panel
    if (!p) return
    this.panel = null
    this.sideEl.hidden = true
    this.sideEl.replaceChildren()
    this.editor.root.classList.remove('has-side-panel')
    this.sideOpen.set(false)
    this.setActionActive(p.id, false)
    p.onClose?.()
  }

  togglePanel(panel: SidePanel) {
    if (this.panel?.id === panel.id) this.closePanel()
    else this.openPanel(panel)
  }

  get activePanel() {
    return this.panel?.id ?? null
  }

  /** Add entries to the right-click menu. */
  extendContextMenu(fn: ContextMenuExtender) {
    this.contextMenu?.extenders.push(fn)
  }

  destroy() {
    this.closePanel()
    for (const off of this.offs) off()
    for (const p of this.parts) p.destroy()
    this.el.remove()
  }
}

export function mountUI(editor: Editor, options?: UIOptions) {
  return new InkspaceUI(editor, options)
}

export { DEFAULT_TOOLBAR, type ToolbarItem, type MenuEntry, ICONS }
