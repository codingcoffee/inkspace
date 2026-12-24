/**
 * Keyboard shortcuts. One table drives both handling and the help panel.
 * Shortcuts only fire while the canvas has focus, so embedding inkspace never
 * hijacks the host page's keys.
 */
import { isMac } from '../utils/misc'
import type { Editor } from './Editor'
import type { ToolId } from '../tools'

export interface Shortcut {
  id: string
  label: string
  group: 'Tools' | 'Edit' | 'Arrange' | 'View'
  /** Display keys, e.g. ['Mod', 'Z']. "Mod" is ⌘ on macOS and Ctrl elsewhere. */
  keys: string[]
  match(e: KeyboardEvent): boolean
  run(editor: Editor, e: KeyboardEvent): void | false
}

const mod = (e: KeyboardEvent) => (isMac() ? e.metaKey : e.ctrlKey)
const plain = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey
const key = (e: KeyboardEvent, k: string) => e.key.toLowerCase() === k || e.code === `Key${k.toUpperCase()}`

const tool = (id: ToolId, label: string, k: string, extra: string[] = []): Shortcut => ({
  id: `tool.${id}`,
  label,
  group: 'Tools',
  keys: [[k, ...extra].map((x) => x.toUpperCase()).join(' / ')],
  match: (e) => plain(e) && !e.shiftKey && (key(e, k) || extra.some((x) => key(e, x.toLowerCase()))),
  // A turned-off tool's key does nothing (and isn't swallowed).
  run: (ed) => (ed.isToolEnabled(id) ? ed.setTool(id) : false),
})

const nudge = (dx: number, dy: number) => (ed: Editor, e: KeyboardEvent) => {
  const ids = ed.selectedIds.peek()
  if (!ids.length) return false
  const step = e.shiftKey ? 10 : 1
  ed.translate(ids, dx * step, dy * step)
}

export const SHORTCUTS: Shortcut[] = [
  tool('select', 'Select', 'v'),
  tool('hand', 'Hand', 'h'),
  tool('rect', 'Rectangle', 'r'),
  tool('ellipse', 'Ellipse', 'o'),
  tool('diamond', 'Diamond', 'd'),
  tool('arrow', 'Arrow', 'a'),
  tool('line', 'Line', 'l'),
  tool('draw', 'Draw', 'p', ['X']),
  {
    id: 'tool.highlighter', label: 'Highlighter', group: 'Tools', keys: ['Shift', 'P'],
    match: (e) => plain(e) && e.shiftKey && key(e, 'p'),
    run: (ed) => (ed.isToolEnabled('highlighter') ? ed.setTool('highlighter') : false),
  },
  tool('text', 'Text', 't'),
  tool('sticky', 'Sticky note', 'n'),
  tool('doc', 'Doc card', 'm'),
  tool('frame', 'Frame', 'f'),
  tool('node', 'Infra node', 'i'),
  tool('eraser', 'Eraser', 'e'),
  tool('laser', 'Laser', 'k'),
  tool('comment', 'Comment', 'c'),
  {
    id: 'edit.undo', label: 'Undo', group: 'Edit', keys: ['Mod', 'Z'],
    match: (e) => mod(e) && !e.shiftKey && key(e, 'z'),
    run: (ed) => ed.undo(),
  },
  {
    id: 'edit.redo', label: 'Redo', group: 'Edit', keys: ['Mod', 'Shift', 'Z'],
    match: (e) => mod(e) && ((e.shiftKey && key(e, 'z')) || key(e, 'y')),
    run: (ed) => ed.redo(),
  },
  {
    id: 'edit.delete', label: 'Delete', group: 'Edit', keys: ['⌫'],
    match: (e) => (e.key === 'Delete' || e.key === 'Backspace') && !mod(e),
    run: (ed) => ed.deleteShapes(),
  },
  {
    id: 'edit.selectAll', label: 'Select all', group: 'Edit', keys: ['Mod', 'A'],
    match: (e) => mod(e) && !e.shiftKey && key(e, 'a'),
    run: (ed) => ed.selectAll(),
  },
  {
    id: 'edit.duplicate', label: 'Duplicate', group: 'Edit', keys: ['Mod', 'D'],
    match: (e) => mod(e) && !e.shiftKey && key(e, 'd'),
    run: (ed) => void ed.duplicate(),
  },
  {
    id: 'edit.edit', label: 'Edit text', group: 'Edit', keys: ['Enter'],
    match: (e) => e.key === 'Enter' && plain(e),
    run: (ed) => {
      const ids = ed.selectedIds.peek()
      if (ids.length !== 1) return false
      const s = ed.getShape(ids[0]!)
      if (s?.type === 'group') {
        ed.focusedGroupId.set(s.id)
        ed.select(ed.store.getChildren(s.id))
        return
      }
      ed.startEditing(ids[0]!)
    },
  },
  {
    id: 'edit.escape', label: 'Deselect', group: 'Edit', keys: ['Esc'],
    match: (e) => e.key === 'Escape',
    run: (ed) => {
      if (ed.tool.peek() !== 'select') ed.setTool('select')
      else if (ed.focusedGroupId.peek()) {
        const g = ed.focusedGroupId.peek()!
        ed.focusedGroupId.set(null)
        ed.select([g])
      } else ed.clearSelection()
    },
  },
  {
    id: 'edit.lock', label: 'Lock / unlock', group: 'Edit', keys: ['Mod', 'Shift', 'L'],
    match: (e) => mod(e) && e.shiftKey && key(e, 'l'),
    run: (ed) => ed.toggleLock(),
  },
  { id: 'arrange.up', label: 'Nudge', group: 'Arrange', keys: ['↑ ↓ ← →'], match: (e) => e.key === 'ArrowUp' && !mod(e), run: nudge(0, -1) },
  { id: 'arrange.down', label: '', group: 'Arrange', keys: [], match: (e) => e.key === 'ArrowDown' && !mod(e), run: nudge(0, 1) },
  { id: 'arrange.left', label: '', group: 'Arrange', keys: [], match: (e) => e.key === 'ArrowLeft' && !mod(e), run: nudge(-1, 0) },
  { id: 'arrange.right', label: '', group: 'Arrange', keys: [], match: (e) => e.key === 'ArrowRight' && !mod(e), run: nudge(1, 0) },
  {
    id: 'arrange.group', label: 'Group', group: 'Arrange', keys: ['Mod', 'G'],
    match: (e) => mod(e) && !e.shiftKey && key(e, 'g'),
    run: (ed) => void ed.group(),
  },
  {
    id: 'arrange.ungroup', label: 'Ungroup', group: 'Arrange', keys: ['Mod', 'Shift', 'G'],
    match: (e) => mod(e) && e.shiftKey && key(e, 'g'),
    run: (ed) => ed.ungroup(),
  },
  {
    id: 'arrange.front', label: 'Bring to front', group: 'Arrange', keys: ['Mod', ']'],
    match: (e) => mod(e) && e.key === ']',
    run: (ed) => ed.bringToFront(),
  },
  {
    id: 'arrange.back', label: 'Send to back', group: 'Arrange', keys: ['Mod', '['],
    match: (e) => mod(e) && e.key === '[',
    run: (ed) => ed.sendToBack(),
  },
  {
    id: 'arrange.forward', label: 'Bring forward', group: 'Arrange', keys: [']'],
    match: (e) => plain(e) && e.key === ']',
    run: (ed) => ed.bringForward(),
  },
  {
    id: 'arrange.backward', label: 'Send backward', group: 'Arrange', keys: ['['],
    match: (e) => plain(e) && e.key === '[',
    run: (ed) => ed.sendBackward(),
  },
  {
    id: 'arrange.layout', label: 'Auto-layout selection', group: 'Arrange', keys: ['Shift', 'L'],
    match: (e) => e.shiftKey && !mod(e) && !e.altKey && key(e, 'l'),
    run: (ed) => {
      const ids = ed.selectedIds.peek()
      ed.agent.layout(ids.length > 1 ? ids : undefined)
    },
  },
  {
    id: 'view.fit', label: 'Zoom to fit', group: 'View', keys: ['Shift', '1'],
    match: (e) => e.shiftKey && (e.code === 'Digit1' || e.key === '!'),
    run: (ed) => ed.zoomToFit(),
  },
  {
    id: 'view.selection', label: 'Zoom to selection', group: 'View', keys: ['Shift', '2'],
    match: (e) => e.shiftKey && (e.code === 'Digit2' || e.key === '@'),
    run: (ed) => ed.zoomToSelection(),
  },
  {
    id: 'view.reset', label: 'Zoom to 100%', group: 'View', keys: ['Shift', '0'],
    match: (e) => e.shiftKey && (e.code === 'Digit0' || e.key === ')'),
    run: (ed) => ed.resetZoom(),
  },
  {
    id: 'view.zoomIn', label: 'Zoom in', group: 'View', keys: ['Mod', '+'],
    match: (e) => (mod(e) && (e.key === '=' || e.key === '+')) || (plain(e) && e.key === '+'),
    run: (ed) => ed.zoomIn(),
  },
  {
    id: 'view.zoomOut', label: 'Zoom out', group: 'View', keys: ['Mod', '−'],
    match: (e) => (mod(e) && e.key === '-') || (plain(e) && e.key === '-'),
    run: (ed) => ed.zoomOut(),
  },
  {
    id: 'view.grid', label: 'Toggle grid', group: 'View', keys: ["Mod", "'"],
    match: (e) => mod(e) && e.key === "'",
    run: (ed) => ed.showGrid.update((v) => !v),
  },
  {
    id: 'tool.lock', label: 'Keep tool active', group: 'Tools', keys: ['Q'],
    match: (e) => plain(e) && !e.shiftKey && key(e, 'q'),
    run: (ed) => ed.toolLocked.update((v) => !v),
  },
]

/** Find the shortcut for a key event. Extra shortcuts (e.g. from the UI) take precedence. */
/** Find the shortcut for a key event: per-editor shortcuts first, then registered ones, then built-ins. */
export function matchShortcut(e: KeyboardEvent, local: readonly Shortcut[] = []): Shortcut | null {
  for (const list of [local, extraShortcuts, SHORTCUTS]) for (const s of list) if (s.match(e)) return s
  return null
}

const extraShortcuts: Shortcut[] = []

/** Register additional shortcuts (used by the built-in UI and by hosts). */
export function registerShortcut(s: Shortcut): () => void {
  extraShortcuts.push(s)
  return () => {
    const i = extraShortcuts.indexOf(s)
    if (i >= 0) extraShortcuts.splice(i, 1)
  }
}

/** Turn mac-style hints ("⇧⌘G") into the platform's convention ("Ctrl+Shift+G" elsewhere). */
export function platformKeys(hint: string): string {
  if (isMac()) return hint
  return hint.replace(/([⇧⌘⌥]+)(\S+)/g, (_m, mods: string, rest: string) => {
    const names = [mods.includes('⌘') && 'Ctrl', mods.includes('⇧') && 'Shift', mods.includes('⌥') && 'Alt'].filter(Boolean)
    return [...names, rest].join('+')
  })
}

export function formatKeys(keys: string[]): string {
  return keys.map((k) => (k === 'Mod' ? (isMac() ? '⌘' : 'Ctrl') : k === 'Shift' ? (isMac() ? '⇧' : 'Shift') : k === 'Alt' ? (isMac() ? '⌥' : 'Alt') : k)).join(isMac() ? '' : '+')
}
