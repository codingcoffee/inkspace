/**
 * Import and export on the canvas: an action button with one menu for both,
 * shortcuts (⌘O import, ⇧⌘E export), and the item lists the main menu and the
 * context menu reuse. Exports cover the selection when there is one, else the
 * page; imports go through the same rules as drag and drop.
 */
import { exportSvgHighlighted } from '../editor/export'
import type { Editor } from '../editor/Editor'
import { exportMermaid } from '../model/mermaid'
import { closePopover, download, pickFiles, popover } from './dom'
import { ICONS } from './icons'
import type { InkspaceUI } from './index'
import { menuList, type MenuEntry } from './menu'

/** File types the import picker offers (anything else can still be dropped). */
export const IMPORT_ACCEPT = 'image/*,.svg,.md,.markdown,.mdx,.mmd,.mermaid,.txt,.json,.csv,.tsv,.yaml,.yml,text/plain,text/markdown,text/csv,application/json'

type Notify = (message: string, kind?: 'error' | 'success') => void

function fileBase(ed: Editor) {
  const page = ed.store.getPage(ed.pageId.peek())?.name ?? 'inkspace'
  return page.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'inkspace'
}

/** Export entries: images of the selection (or page), and the page as text formats. */
export function exportItems(ed: Editor, notify: Notify): MenuEntry[] {
  const ids = ed.selectedIds.peek()
  const hasShapes = ids.length > 0 || ed.getPageShapes().length > 0
  const scope = ids.length ? ` (${ids.length} selected)` : ''
  const opts = ids.length ? { ids } : {}
  const base = ids.length ? `${fileBase(ed)}-selection` : fileBase(ed)
  const guard = (fn: () => unknown | Promise<unknown>, done?: string) => async () => {
    try {
      await fn()
      if (done) notify(done, 'success')
    } catch (err) {
      console.warn('[inkspace] export failed', err)
      notify(err instanceof Error && err.name === 'NotAllowedError' ? 'The browser blocked clipboard access.' : 'Export failed.', 'error')
    }
  }
  return [
    { label: `PNG image${scope}`, icon: ICONS.image, kbd: '⇧⌘E', disabled: !hasShapes, run: guard(async () => download(`${base}.png`, await ed.exportPng({ ...opts, scale: 2 }))) },
    { label: `SVG image${scope}`, icon: ICONS.image, disabled: !hasShapes, run: guard(async () => download(`${base}.svg`, await exportSvgHighlighted(ed, opts), 'image/svg+xml')) },
    {
      label: `Copy as PNG${scope}`, icon: ICONS.copy, disabled: !hasShapes || typeof ClipboardItem === 'undefined',
      run: guard(async () => navigator.clipboard.write([new ClipboardItem({ 'image/png': ed.exportPng({ ...opts, scale: 2 }) })]), 'Copied as PNG'),
    },
    { label: `Copy as SVG${scope}`, icon: ICONS.copy, disabled: !hasShapes, run: guard(async () => navigator.clipboard.writeText(await exportSvgHighlighted(ed, opts)), 'Copied as SVG') },
    'separator',
    { label: 'Markdown (page)', icon: ICONS.markdown, run: guard(() => download(`${fileBase(ed)}.md`, ed.agent.markdown(), 'text/markdown')) },
    { label: 'Mermaid (page)', icon: ICONS.mermaid, run: guard(() => download(`${fileBase(ed)}.mmd`, exportMermaid(ed.store, ed.pageId.peek()), 'text/plain')) },
    ids.length
      ? { label: `inkspace JSON${scope}`, icon: ICONS.download, run: guard(() => download(`${base}.inkspace.json`, JSON.stringify(ed.clipboard.serialize(ids), null, 2), 'application/json')) }
      : { label: 'inkspace JSON (whole board)', icon: ICONS.download, run: guard(() => download(`${fileBase(ed)}.inkspace.json`, JSON.stringify(ed.store.toJSON(), null, 2), 'application/json')) },
  ]
}

/** Ask for files and insert them at the paste point (cursor, or the middle of the view). */
export async function importFromPicker(ed: Editor, notify: Notify) {
  if (ed.readOnly.peek()) return
  const files = await pickFiles(IMPORT_ACCEPT)
  if (!files.length) return
  const res = await ed.clipboard.insertFiles(files, ed.clipboard.pastePoint())
  if (res.skipped.length) notify(`Couldn't import ${res.skipped.join(', ')}: use images, Markdown, Mermaid, CSV, text or inkspace JSON.`, 'error')
  else if (res.created.length) notify(`Imported ${files.length === 1 ? files[0]!.name : `${files.length} files`}`, 'success')
  if (res.created.length) ensureVisible(ed, res.created)
}

function ensureVisible(ed: Editor, ids: string[]) {
  const vp = ed.getVisiblePageBounds()
  const boxes = ids.map((id) => ed.getShapeBounds(id)).filter((b): b is NonNullable<typeof b> => !!b)
  if (boxes.some((b) => b.x < vp.x || b.y < vp.y || b.x + b.w > vp.x + vp.w || b.y + b.h > vp.y + vp.h)) ed.zoomToSelection()
}

export function importItems(ed: Editor, notify: Notify): MenuEntry[] {
  return [{ label: 'Import files…', icon: ICONS.upload, kbd: '⌘O', disabled: ed.readOnly.peek(), run: () => void importFromPicker(ed, notify) }]
}

/** The canvas action button and shortcuts. */
export class ImportExport {
  private removeAction: () => void
  private notify: Notify

  constructor(private editor: Editor, private ui: InkspaceUI) {
    this.notify = (message, kind) => ui.toast(message, kind === 'error' ? { kind: 'error' } : undefined)
    this.removeAction = ui.addAction({ id: 'io', label: 'Import / Export', icon: ICONS.transfer, order: 25, onClick: (btn) => this.open(btn) })
    const mod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey
    editor.shortcuts.push(
      {
        id: 'io.import', label: 'Import files', group: 'Edit', keys: ['Mod', 'O'],
        match: (e) => mod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'o',
        run: () => {
          if (editor.readOnly.peek()) return false
          void importFromPicker(editor, this.notify)
        },
      },
      {
        id: 'io.export', label: 'Export as PNG', group: 'Edit', keys: ['Shift', 'Mod', 'E'],
        match: (e) => mod(e) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e',
        run: () => {
          const png = exportItems(editor, this.notify)[0]
          if (png && png !== 'separator' && !png.disabled) png.run?.()
          else return false
        },
      },
    )
  }

  /** Open the import/export menu under a button. */
  open(anchor: HTMLElement) {
    const ed = this.editor
    const items: MenuEntry[] = [...exportItems(ed, this.notify), ...(ed.readOnly.peek() ? [] : ['separator' as const, ...importItems(ed, this.notify)])]
    this.ui.setActionActive('io', true)
    popover(this.editor.root, anchor, menuList(items, closePopover), 'bottom', () => this.ui.setActionActive('io', false))
  }

  destroy() {
    this.removeAction()
    for (const id of ['io.import', 'io.export']) {
      const i = this.editor.shortcuts.findIndex((s) => s.id === id)
      if (i >= 0) this.editor.shortcuts.splice(i, 1)
    }
  }
}
