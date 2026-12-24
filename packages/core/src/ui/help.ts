/** Keyboard shortcut reference, generated from the shortcut table. */
import type { Editor } from '../editor/Editor'
import { formatKeys, SHORTCUTS, type Shortcut } from '../editor/shortcuts'
import { h } from './dom'
import { ICONS } from './icons'

export function openDialog(root: HTMLElement, title: string, body: HTMLElement, opts: { className?: string; onClose?: () => void } = {}) {
  const close = () => {
    backdrop.remove()
    opts.onClose?.()
  }
  const dialog = h('div', { class: `inkspace-dialog inkspace-panel ${opts.className ?? ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: -1 },
    h('header', { class: 'inkspace-dialog-head' },
      h('h2', null, title),
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': 'Close', html: ICONS.close, on: { click: close } }),
    ),
    body,
  )
  const backdrop = h('div', { class: 'inkspace-backdrop' }, dialog)
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) close()
    e.stopPropagation()
  })
  backdrop.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') close()
  })
  root.append(backdrop)
  dialog.focus()
  return { close, el: dialog }
}

export function openHelp(editor: Editor, root: HTMLElement) {
  const all: Shortcut[] = [...editor.shortcuts, ...SHORTCUTS]
  const groups = new Map<string, Shortcut[]>()
  const seen = new Set<string>()
  for (const s of all) {
    if (!s.label || !s.keys.length || seen.has(s.label)) continue
    if (s.id.startsWith('tool.') && !editor.isToolEnabled(s.id.slice(5))) continue
    seen.add(s.label)
    if (!groups.has(s.group)) groups.set(s.group, [])
    groups.get(s.group)!.push(s)
  }
  const extras: [string, string][] = [
    ['Pan', 'Space + drag · scroll'],
    ['Zoom', `${formatKeys(['Mod'])} + scroll · pinch`],
    ['Duplicate while dragging', 'Alt + drag'],
    ['Constrain / snap angle', 'Shift + drag'],
    ['Disable snapping', `${formatKeys(['Mod'])} + drag`],
    ['Bold · italic · code · link', `${formatKeys(['Mod', 'B'])} · ${formatKeys(['Mod', 'I'])} · ${formatKeys(['Mod', 'E'])} · ${formatKeys(['Mod', 'K'])}`],
    ['Finish editing', `Esc · ${formatKeys(['Mod', 'Enter'])}`],
  ]
  const body = h('div', { class: 'inkspace-help' },
    [...groups.entries()].map(([group, list]) =>
      h('section', null, h('h3', null, group), h('dl', null, list.flatMap((s) => [h('dt', null, s.label), h('dd', null, h('kbd', null, formatKeys(s.keys)))]))),
    ),
    h('section', null, h('h3', null, 'Gestures & text'), h('dl', null, extras.flatMap(([l, k]) => [h('dt', null, l), h('dd', null, h('kbd', null, k))]))),
  )
  return openDialog(root, 'Keyboard shortcuts', body, { className: 'inkspace-help-dialog', onClose: () => editor.root.focus() })
}
