/** Top-left cluster: main menu, page switcher, undo/redo. */
import type { Editor } from '../editor/Editor'
import { THEMES } from '../shapes/styles'
import { platformKeys } from '../editor/shortcuts'
import { closePopover, h, popover, Scope } from './dom'
import { confirmDialog, promptDialog } from './dialog'
import { exportItems, importItems } from './io'
import { ICONS } from './icons'

export interface MenuItem {
  label: string
  icon?: string
  kbd?: string
  checked?: boolean
  disabled?: boolean
  danger?: boolean
  run?: () => void
  submenu?: () => MenuEntry[]
}
export type MenuEntry = MenuItem | 'separator'

/** Render a menu list (used by the main menu and the context menu). */
export function menuList(items: MenuEntry[], onDone: () => void): HTMLElement {
  const list = h('div', { class: 'inkspace-menu', role: 'menu' })
  for (const item of items) {
    if (item === 'separator') {
      list.append(h('div', { class: 'inkspace-menu-sep', role: 'separator' }))
      continue
    }
    const btn = h('button', {
      class: `inkspace-menu-item${item.danger ? ' is-danger' : ''}${item.submenu ? ' has-submenu' : ''}`,
      type: 'button',
      role: item.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
      'aria-checked': item.checked === undefined ? undefined : String(item.checked),
      disabled: item.disabled,
      html: `<span class="inkspace-menu-icon">${item.checked ? ICONS.check : item.icon ?? ''}</span><span class="inkspace-menu-label"></span>${item.kbd ? `<kbd></kbd>` : ''}${item.submenu ? `<span class="inkspace-menu-chevron">${ICONS.chevronRight}</span>` : ''}`,
    })
    btn.querySelector('.inkspace-menu-label')!.textContent = item.label
    if (item.kbd) btn.querySelector('kbd')!.textContent = platformKeys(item.kbd)
    if (item.submenu) {
      const sub = item.submenu
      let open: HTMLElement | null = null
      const show = () => {
        if (open) return
        list.querySelectorAll('.inkspace-submenu').forEach((s) => s.remove())
        open = menuList(sub(), onDone)
        open.classList.add('inkspace-submenu', 'inkspace-panel')
        btn.append(open)
      }
      btn.addEventListener('pointerenter', show)
      btn.addEventListener('click', (e) => {
        if (e.target === btn || btn.contains(e.target as Node) && !open?.contains(e.target as Node)) show()
      })
      btn.addEventListener('pointerleave', (e) => {
        if (open && !open.contains(e.relatedTarget as Node)) {
          open.remove()
          open = null
        }
      })
    } else {
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        onDone()
        item.run?.()
      })
    }
    list.append(btn)
  }
  list.addEventListener('keydown', (e) => {
    const items = [...list.querySelectorAll<HTMLButtonElement>(':scope > .inkspace-menu-item:not(:disabled)')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus()
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus()
    else return
    e.preventDefault()
  })
  return list
}

export interface MainMenuHooks {
  extraItems?: () => MenuEntry[]
  onHelp: () => void
  /** Omit to leave the Theme submenu out. */
  onTheme?: (name: string) => void
  getTheme: () => string
  /** Short feedback for menu actions (exports, imports). */
  notify?: (message: string, kind?: 'error' | 'success') => void
  /** Offer Export and Import (UIOptions.importExport). Default true. */
  importExport?: boolean
}

export class MainMenu {
  readonly el: HTMLElement
  private scope = new Scope()

  constructor(private editor: Editor, private root: HTMLElement, private hooks: MainMenuHooks) {
    const ed = editor
    const menuBtn = h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Menu', 'data-tip': 'Menu', html: ICONS.menu })
    menuBtn.onclick = () => this.openMenu(menuBtn)
    const pageBtn = h('button', { class: 'inkspace-btn inkspace-page-btn', type: 'button', 'aria-label': 'Pages', 'aria-haspopup': 'menu' })
    pageBtn.onclick = () => this.openPages(pageBtn)
    const undo = h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Undo', 'data-tip': 'Undo · ⌘Z', html: ICONS.undo, on: { click: () => ed.undo() } })
    const redo = h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Redo', 'data-tip': 'Redo · ⇧⌘Z', html: ICONS.redo, on: { click: () => ed.redo() } })
    // Single-page boards (EditorOptions.pages = false) have no page switcher.
    this.el = h('div', { class: 'inkspace-menu-bar inkspace-panel' }, menuBtn, ed.pagesEnabled ? pageBtn : null, h('span', { class: 'inkspace-sep' }), undo, redo)
    this.scope.effect(() => {
      undo.disabled = !ed.canUndo.get()
      redo.disabled = !ed.canRedo.get()
      const ro = ed.readOnly.get()
      undo.hidden = redo.hidden = ro
    })
    this.scope.effect(() => {
      ed.docVersion.get()
      const page = ed.store.getPage(ed.pageId.get())
      pageBtn.innerHTML = `<span class="inkspace-page-name"></span>${ICONS.chevronDown}`
      pageBtn.querySelector('.inkspace-page-name')!.textContent = page?.name ?? 'Page'
    })
  }

  private openMenu(anchor: HTMLElement) {
    const ed = this.editor
    const ro = ed.readOnly.peek()
    const notify = this.hooks.notify ?? (() => {})
    const items: MenuEntry[] = [
      ...(this.hooks.importExport === false ? [] : [
        { label: 'Export', icon: ICONS.download, submenu: () => exportItems(ed, notify) },
        { label: 'Import', icon: ICONS.upload, disabled: ro, submenu: () => importItems(ed, notify) },
      ]),
      { label: 'Embed URL…', icon: ICONS.embed, disabled: ro, run: () => this.embedUrl() },
      'separator',
      { label: 'Zoom to fit', icon: ICONS.fit, kbd: '⇧1', run: () => ed.zoomToFit() },
      { label: 'Show grid', checked: ed.showGrid.peek(), kbd: "⌘'", run: () => ed.showGrid.update((v) => !v) },
      ...(!this.hooks.onTheme ? [] : [{
        label: 'Theme', icon: ICONS.sun, submenu: () =>
          ['system', ...Object.keys(THEMES)].map((t) => ({ label: t[0]!.toUpperCase() + t.slice(1), checked: this.hooks.getTheme() === t, run: () => this.hooks.onTheme?.(t) })),
      }]),
      ...(this.hooks.extraItems?.() ?? []),
      'separator',
      { label: 'Keyboard shortcuts', icon: ICONS.keyboard, kbd: '?', run: () => this.hooks.onHelp() },
    ]
    popover(this.root, anchor, menuList(items, closePopover), 'bottom')
  }

  private async embedUrl() {
    const ed = this.editor
    const url = await promptDialog(ed.root, {
      title: 'Embed URL', label: 'URL', placeholder: 'https://…', action: 'Embed',
      validate: (v) => (/^https:\/\//i.test(v) ? null : 'Only https:// URLs can be embedded.'),
    })
    if (!url) return
    const at = ed.clipboard.pastePoint()
    ed.mark()
    const s = ed.createShape({ type: 'embed', x: at.x - 240, y: at.y - 160, props: { url } })
    ed.select([s.id])
    ed.mark()
  }

  private openPages(anchor: HTMLElement) {
    const ed = this.editor
    const ro = ed.readOnly.peek()
    const pages = ed.store.getPages()
    const current = ed.pageId.peek()
    const list = h('div', { class: 'inkspace-pages' },
      pages.map((p) => {
        const name = h('span', { class: 'inkspace-page-label' }, p.name)
        const row = h('div', { class: `inkspace-page-row${p.id === current ? ' is-active' : ''}`, role: 'menuitemradio', tabindex: 0, 'aria-checked': String(p.id === current) },
          h('span', { class: 'inkspace-menu-icon', html: p.id === current ? ICONS.check : '' }), name)
        row.onclick = () => {
          ed.setPage(p.id)
          closePopover()
          ed.zoomToFit(false)
        }
        if (!ro) {
          const rename = async (e: Event) => {
            e.stopPropagation()
            const next = await promptDialog(ed.root, { title: 'Rename page', label: 'Page name', value: p.name, action: 'Rename' })
            if (next && ed.store.getPage(p.id)) ed.store.updatePage(p.id, { name: next }, ed.origin)
            closePopover()
            ed.root.focus()
          }
          row.ondblclick = rename
          row.append(h('button', { class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': `Rename ${p.name}`, 'data-tip': 'Rename', html: ICONS.draw, on: { click: rename } }))
          if (pages.length > 1)
            row.append(h('button', {
                  class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': `Delete ${p.name}`, 'data-tip': 'Delete page', html: ICONS.trash,
                  on: {
                    click: async (e) => {
                      e.stopPropagation()
                      const ok = await confirmDialog(ed.root, { title: 'Delete page?', message: `“${p.name}” and everything on it will be deleted for everyone.`, action: 'Delete', danger: true })
                      if (!ok) return
                      // Peers may have changed the pages while the dialog was open.
                      const next = ed.store.getPages().find((q) => q.id !== p.id)
                      if (next) {
                        if (ed.pageId.peek() === p.id) ed.setPage(next.id)
                        ed.store.deletePage(p.id, ed.origin)
                      }
                      closePopover()
                      ed.root.focus()
                    },
                  },
            }))
        }
        return row
      }),
      ro ? null : h('button', { class: 'inkspace-menu-item', type: 'button', html: `<span class="inkspace-menu-icon">${ICONS.plus}</span><span>New page</span>`, on: { click: () => { ed.createPage(); closePopover() } } }),
    )
    popover(this.root, anchor, list, 'bottom')
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
