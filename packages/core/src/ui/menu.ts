/** Top-left cluster: main menu, page switcher, undo/redo. */
import type { Editor } from '../editor/Editor'
import { exportMermaid } from '../model/mermaid'
import { THEMES } from '../shapes/styles'
import { platformKeys } from '../editor/shortcuts'
import { closePopover, download, h, pickFile, popover, Scope } from './dom'
import { ICONS } from './icons'

export interface MenuItem {
  label: string
  icon?: string
  kbd?: string
  checked?: boolean
  disabled?: boolean
  danger?: boolean
  run?: () => void
  submenu?: () => MenuItem[]
}
export type MenuEntry = MenuItem | 'separator'

/** Render a menu list (used by the main menu and the context menu). */
export function menuList(items: MenuEntry[], onDone: () => void): HTMLElement {
  const list = h('div', { class: 'napkin-menu', role: 'menu' })
  for (const item of items) {
    if (item === 'separator') {
      list.append(h('div', { class: 'napkin-menu-sep', role: 'separator' }))
      continue
    }
    const btn = h('button', {
      class: `napkin-menu-item${item.danger ? ' is-danger' : ''}${item.submenu ? ' has-submenu' : ''}`,
      type: 'button',
      role: item.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
      'aria-checked': item.checked === undefined ? undefined : String(item.checked),
      disabled: item.disabled,
      html: `<span class="napkin-menu-icon">${item.checked ? ICONS.check : item.icon ?? ''}</span><span class="napkin-menu-label"></span>${item.kbd ? `<kbd></kbd>` : ''}${item.submenu ? `<span class="napkin-menu-chevron">${ICONS.chevronRight}</span>` : ''}`,
    })
    btn.querySelector('.napkin-menu-label')!.textContent = item.label
    if (item.kbd) btn.querySelector('kbd')!.textContent = platformKeys(item.kbd)
    if (item.submenu) {
      const sub = item.submenu
      let open: HTMLElement | null = null
      const show = () => {
        if (open) return
        list.querySelectorAll('.napkin-submenu').forEach((s) => s.remove())
        open = menuList(sub(), onDone)
        open.classList.add('napkin-submenu', 'napkin-panel')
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
    const items = [...list.querySelectorAll<HTMLButtonElement>(':scope > .napkin-menu-item:not(:disabled)')]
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
  onTheme: (name: string) => void
  getTheme: () => string
}

export class MainMenu {
  readonly el: HTMLElement
  private scope = new Scope()

  constructor(private editor: Editor, private root: HTMLElement, private hooks: MainMenuHooks) {
    const ed = editor
    const menuBtn = h('button', { class: 'napkin-btn', type: 'button', 'aria-label': 'Menu', 'data-tip': 'Menu', html: ICONS.menu })
    menuBtn.onclick = () => this.openMenu(menuBtn)
    const pageBtn = h('button', { class: 'napkin-btn napkin-page-btn', type: 'button', 'aria-label': 'Pages', 'aria-haspopup': 'menu' })
    pageBtn.onclick = () => this.openPages(pageBtn)
    const undo = h('button', { class: 'napkin-btn', type: 'button', 'aria-label': 'Undo', 'data-tip': 'Undo · ⌘Z', html: ICONS.undo, on: { click: () => ed.undo() } })
    const redo = h('button', { class: 'napkin-btn', type: 'button', 'aria-label': 'Redo', 'data-tip': 'Redo · ⇧⌘Z', html: ICONS.redo, on: { click: () => ed.redo() } })
    this.el = h('div', { class: 'napkin-menu-bar napkin-panel' }, menuBtn, pageBtn, h('span', { class: 'napkin-sep' }), undo, redo)
    this.scope.effect(() => {
      undo.disabled = !ed.canUndo.get()
      redo.disabled = !ed.canRedo.get()
      const ro = ed.readOnly.get()
      undo.hidden = redo.hidden = ro
    })
    this.scope.effect(() => {
      ed.docVersion.get()
      const page = ed.store.getPage(ed.pageId.get())
      pageBtn.innerHTML = `<span class="napkin-page-name"></span>${ICONS.chevronDown}`
      pageBtn.querySelector('.napkin-page-name')!.textContent = page?.name ?? 'Page'
    })
  }

  private openMenu(anchor: HTMLElement) {
    const ed = this.editor
    const ro = ed.readOnly.peek()
    const name = () => (ed.store.getPage(ed.pageId.peek())?.name ?? 'napkin').replace(/[^\w.-]+/g, '-').toLowerCase()
    const selected = ed.selectedIds.peek()
    const exportOpts = selected.length ? { ids: selected } : {}
    const items: MenuEntry[] = [
      {
        label: 'Export', icon: ICONS.download, submenu: () => [
          { label: selected.length ? 'SVG (selection)' : 'SVG', run: () => download(`${name()}.svg`, ed.exportSvg(exportOpts), 'image/svg+xml') },
          { label: selected.length ? 'PNG (selection)' : 'PNG', run: async () => download(`${name()}.png`, await ed.exportPng({ ...exportOpts, scale: 2 })) },
          { label: 'Markdown', run: () => download(`${name()}.md`, ed.agent.markdown(), 'text/markdown') },
          { label: 'Mermaid', run: () => download(`${name()}.mmd`, exportMermaid(ed.store, ed.pageId.peek()), 'text/plain') },
          { label: 'napkin JSON', run: () => download(`${name()}.napkin.json`, JSON.stringify(ed.store.toJSON(), null, 2), 'application/json') },
        ],
      },
      {
        label: 'Import', icon: ICONS.upload, disabled: ro, submenu: () => [
          { label: 'Image…', run: () => this.importFile('image/*') },
          { label: 'Markdown / Mermaid / text…', run: () => this.importFile('.md,.markdown,.mmd,.mermaid,.txt,text/plain,text/markdown') },
          { label: 'napkin JSON…', run: () => this.importFile('.json,application/json') },
        ],
      },
      { label: 'Embed URL…', icon: ICONS.embed, disabled: ro, run: () => this.embedUrl() },
      'separator',
      { label: 'Zoom to fit', icon: ICONS.fit, kbd: '⇧1', run: () => ed.zoomToFit() },
      { label: 'Show grid', checked: ed.showGrid.peek(), kbd: "⌘'", run: () => ed.showGrid.update((v) => !v) },
      {
        label: 'Theme', icon: ICONS.sun, submenu: () =>
          ['system', ...Object.keys(THEMES)].map((t) => ({ label: t[0]!.toUpperCase() + t.slice(1), checked: this.hooks.getTheme() === t, run: () => this.hooks.onTheme(t) })),
      },
      ...(this.hooks.extraItems?.() ?? []),
      'separator',
      { label: 'Keyboard shortcuts', icon: ICONS.keyboard, kbd: '?', run: () => this.hooks.onHelp() },
    ]
    popover(this.root, anchor, menuList(items, closePopover), 'bottom')
  }

  private async importFile(accept: string) {
    const ed = this.editor
    const file = await pickFile(accept)
    if (!file) return
    const dt = new DataTransfer()
    if (file.type.startsWith('image/')) dt.items.add(file)
    else {
      let text = await file.text()
      try {
        // A full document snapshot: insert its shapes as a paste (never replaces the document).
        const json = JSON.parse(text)
        if (json && Array.isArray(json.shapes) && !('napkin' in json)) text = JSON.stringify({ napkin: 1, shapes: json.shapes })
      } catch {
        // Not JSON; pasted as text/markdown/mermaid.
      }
      dt.setData('text/plain', text)
    }
    await ed.clipboard.pasteData(dt, ed.clipboard.pastePoint())
  }

  private embedUrl() {
    const ed = this.editor
    const url = prompt('Embed URL (https://…)')?.trim()
    if (!url) return
    if (!/^https:\/\//i.test(url)) {
      alert('Only https:// URLs can be embedded.')
      return
    }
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
    const list = h('div', { class: 'napkin-pages' },
      pages.map((p) => {
        const name = h('span', { class: 'napkin-page-label' }, p.name)
        const row = h('div', { class: `napkin-page-row${p.id === current ? ' is-active' : ''}`, role: 'menuitemradio', tabindex: 0, 'aria-checked': String(p.id === current) },
          h('span', { class: 'napkin-menu-icon', html: p.id === current ? ICONS.check : '' }), name)
        row.onclick = () => {
          ed.setPage(p.id)
          closePopover()
          ed.zoomToFit(false)
        }
        if (!ro) {
          const rename = (e: Event) => {
            e.stopPropagation()
            const next = prompt('Rename page', p.name)?.trim()
            if (next) ed.store.updatePage(p.id, { name: next }, ed.origin)
            closePopover()
          }
          row.ondblclick = rename
          row.append(h('button', { class: 'napkin-btn napkin-btn-sm', type: 'button', 'aria-label': `Rename ${p.name}`, 'data-tip': 'Rename', html: ICONS.draw, on: { click: rename } }))
          if (pages.length > 1)
            row.append(h('button', {
                  class: 'napkin-btn napkin-btn-sm', type: 'button', 'aria-label': `Delete ${p.name}`, 'data-tip': 'Delete page', html: ICONS.trash,
                  on: {
                    click: (e) => {
                      e.stopPropagation()
                      if (!confirm(`Delete “${p.name}” and everything on it?`)) return
                      const next = pages.find((q) => q.id !== p.id)!
                      if (current === p.id) ed.setPage(next.id)
                      ed.store.deletePage(p.id, ed.origin)
                      closePopover()
                    },
                  },
            }))
        }
        return row
      }),
      ro ? null : h('button', { class: 'napkin-menu-item', type: 'button', html: `<span class="napkin-menu-icon">${ICONS.plus}</span><span>New page</span>`, on: { click: () => { ed.createPage(); closePopover() } } }),
    )
    popover(this.root, anchor, list, 'bottom')
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
