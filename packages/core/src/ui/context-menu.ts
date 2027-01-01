/** Right-click menu for shapes and the canvas. */
import type { Editor } from '../editor/Editor'
import { exportMermaid } from '../model/mermaid'
import { requestComment } from '../tools/simple'
import { closePopover, h, popover } from './dom'
import { ICONS } from './icons'
import { exportItems } from './io'
import { menuList, type MenuEntry } from './menu'

export type ContextMenuExtender = (editor: Editor, ids: string[]) => MenuEntry[]

export class ContextMenu {
  private off: () => void
  readonly extenders: ContextMenuExtender[] = []

  constructor(private editor: Editor, private root: HTMLElement, private options: { importExport?: boolean } = {}) {
    this.off = editor.on('context-menu', ({ point, screen, ids }) => this.open(point, screen, ids))
  }

  private open(point: { x: number; y: number }, screen: { x: number; y: number }, ids: string[]) {
    const ed = this.editor
    const ro = ed.readOnly.peek()
    const shapes = ids.map((id) => ed.getShape(id)).filter((s) => !!s)
    const locked = shapes.some((s) => s.locked)
    const copyText = async (text: string) => {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        // Clipboard permission denied; nothing else to do.
      }
    }
    // Commenters can use this on boards they can't edit.
    const comment: MenuEntry[] = ed.canComment.peek() && ed.isToolEnabled('comment')
      ? [{ label: 'Comment', icon: ICONS.comment, kbd: 'C', run: () => requestComment(ed, point) }, 'separator']
      : []
    let items: MenuEntry[]
    if (!shapes.length) {
      items = [
        ...comment,
        { label: 'Paste', icon: ICONS.copy, kbd: '⌘V', disabled: ro, run: () => this.paste() },
        { label: 'Select all', kbd: '⌘A', run: () => ed.selectAll() },
        'separator',
        { label: 'Zoom to fit', icon: ICONS.fit, kbd: '⇧1', run: () => ed.zoomToFit() },
        { label: 'Copy as Markdown', icon: ICONS.markdown, run: () => copyText(ed.agent.markdown()) },
        { label: 'Copy as Mermaid', icon: ICONS.mermaid, run: () => copyText(exportMermaid(ed.store, ed.pageId.peek())) },
      ]
    } else {
      const edit = (fn: () => void) => () => {
        ed.mark()
        fn()
      }
      const single = shapes.length === 1 ? shapes[0]! : null
      items = [
        ...comment,
        single && ed.canEditText(single.id) && !ro ? { label: 'Edit text', kbd: '↵', run: () => ed.startEditing(single.id) } : null,
        { label: 'Cut', kbd: '⌘X', disabled: ro, run: () => this.clip('cut') },
        { label: 'Copy', icon: ICONS.copy, kbd: '⌘C', run: () => this.clip('copy') },
        { label: 'Duplicate', icon: ICONS.duplicate, kbd: '⌘D', disabled: ro, run: edit(() => ed.duplicate()) },
        'separator',
        {
          label: 'Arrange', disabled: ro, submenu: () => [
            { label: 'Bring to front', icon: ICONS.front, kbd: '⌘]', run: edit(() => ed.bringToFront()) },
            { label: 'Bring forward', kbd: ']', run: edit(() => ed.bringForward()) },
            { label: 'Send backward', kbd: '[', run: edit(() => ed.sendBackward()) },
            { label: 'Send to back', icon: ICONS.back, kbd: '⌘[', run: edit(() => ed.sendToBack()) },
          ],
        },
        shapes.length > 1
          ? { label: 'Group', icon: ICONS.group, kbd: '⌘G', disabled: ro, run: edit(() => ed.group()) }
          : single?.type === 'group'
            ? { label: 'Ungroup', icon: ICONS.group, kbd: '⇧⌘G', disabled: ro, run: edit(() => ed.ungroup()) }
            : null,
        shapes.length > 1 ? { label: 'Auto-layout', icon: ICONS.layout, kbd: '⇧L', disabled: ro, run: () => ed.agent.layout(ids, { algorithm: 'layered' }) } : null,
        { label: locked ? 'Unlock' : 'Lock', icon: locked ? ICONS.unlock : ICONS.lock, kbd: '⇧⌘L', disabled: ro, run: edit(() => ed.toggleLock()) },
        'separator',
        { label: 'Zoom to selection', kbd: '⇧2', run: () => ed.zoomToSelection() },
        { label: 'Copy as PNG', icon: ICONS.image, run: () => this.copyPng(ids) },
        this.options.importExport === false ? null : { label: 'Export selection', icon: ICONS.download, submenu: () => exportItems(ed, () => {}) },
        ...this.extenders.flatMap((x) => x(ed, ids)),
        'separator',
        { label: 'Delete', icon: ICONS.trash, kbd: '⌫', danger: true, disabled: ro, run: edit(() => ed.deleteShapes(ids)) },
      ].filter((i): i is NonNullable<typeof i> => !!i) as MenuEntry[]
    }
    if (!shapes.length) items.push(...this.extenders.flatMap((x) => x(ed, ids)))
    // A zero-size anchor at the pointer position.
    const anchor = h('div', { class: 'inkspace-ctx-anchor', style: `left:${screen.x}px;top:${screen.y}px` })
    this.root.append(anchor)
    const pop = popover(this.root, anchor, menuList(trimSeparators(items), closePopover), 'right', () => {
      anchor.remove()
      ed.root.focus()
    })
    pop.el.classList.add('inkspace-ctx-menu')
    ;(pop.el.querySelector('.inkspace-menu-item') as HTMLElement | null)?.focus()
  }

  private clip(kind: 'copy' | 'cut') {
    this.editor.root.focus()
    document.execCommand(kind)
  }

  private async paste() {
    const ed = this.editor
    try {
      const items = await navigator.clipboard.read()
      const dt = new DataTransfer()
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type)
          if (type === 'text/plain') dt.setData('text/plain', await blob.text())
          else if (type.startsWith('image/')) dt.items.add(new File([blob], 'pasted', { type }))
        }
      }
      await ed.clipboard.pasteData(dt, ed.clipboard.pastePoint())
    } catch {
      // Clipboard read not permitted; the user can still press ⌘V.
    }
  }

  private async copyPng(ids: string[]) {
    try {
      const blob = await this.editor.exportPng({ ids, scale: 2 })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    } catch {
      // Clipboard write not permitted.
    }
  }

  destroy() {
    this.off()
  }
}

function trimSeparators(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const i of items) {
    if (i === 'separator' && (out.length === 0 || out[out.length - 1] === 'separator')) continue
    out.push(i)
  }
  while (out[out.length - 1] === 'separator') out.pop()
  return out
}
