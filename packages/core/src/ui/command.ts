/**
 * A command list in a popover: a search box over grouped items, driven from
 * the keyboard (↑ ↓ Home End to move, Enter to pick, Esc to close), in the
 * spirit of cmdk / shadcn's Command, without a framework.
 */
import { h, popover } from './dom'
import { ICONS } from './icons'

export interface CommandItem {
  id: string
  label: string
  /** Right-aligned secondary text, e.g. a time. */
  hint?: string
  /** Items with the same group are listed under one heading, in order of first appearance. */
  group?: string
  /** SVG markup. */
  icon?: string
  /** Extra words that match the search. */
  keywords?: string
  /** Marks the current item. */
  current?: boolean
  onSelect: () => void
  /** Shows a delete button on the item. */
  onDelete?: () => void | Promise<void>
  deleteLabel?: string
}

export interface CommandOptions {
  placeholder?: string
  empty?: string
  /** Items, or a loader for them. */
  items: CommandItem[] | (() => Promise<CommandItem[]>)
  placement?: 'top' | 'bottom' | 'left' | 'right'
  /** Accessible name of the list. */
  label?: string
  onClose?: () => void
}

let uid = 0

/** Open the command list anchored to `anchor`; returns a function that closes it. */
export function openCommand(root: HTMLElement, anchor: HTMLElement, options: CommandOptions): () => void {
  const listId = `inkspace-cmd-${++uid}`
  const input = h('input', {
    class: 'inkspace-cmd-input', type: 'text', placeholder: options.placeholder ?? 'Search…', spellcheck: 'false', autocomplete: 'off',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': listId, 'aria-autocomplete': 'list',
  }) as HTMLInputElement
  const list = h('div', { class: 'inkspace-cmd-list', id: listId, role: 'listbox', 'aria-label': options.label ?? 'Results' })
  const box = h('div', { class: 'inkspace-cmd' },
    h('div', { class: 'inkspace-cmd-search' }, h('span', { class: 'inkspace-cmd-search-icon', html: SEARCH_ICON }), input),
    list,
  )
  let items: CommandItem[] = []
  let shown: { item: CommandItem; el: HTMLElement }[] = []
  let active = 0
  let loading = typeof options.items === 'function'

  const setActive = (i: number, scroll = true) => {
    if (!shown.length) return input.removeAttribute('aria-activedescendant')
    active = Math.max(0, Math.min(shown.length - 1, i))
    shown.forEach((s, j) => s.el.setAttribute('aria-selected', String(j === active)))
    const el = shown[active]!.el
    input.setAttribute('aria-activedescendant', el.id)
    if (scroll) el.scrollIntoView({ block: 'nearest' })
  }

  const render = () => {
    const q = input.value.trim().toLowerCase()
    const terms = q.split(/\s+/).filter(Boolean)
    const matches = items.filter((it) => {
      const hay = `${it.label} ${it.keywords ?? ''} ${it.group ?? ''}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
    shown = []
    const groups = new Map<string, CommandItem[]>()
    for (const it of matches) {
      const g = it.group ?? ''
      if (!groups.has(g)) groups.set(g, [])
      groups.get(g)!.push(it)
    }
    const children: HTMLElement[] = []
    for (const [g, groupItems] of groups) {
      const groupEl = h('div', { class: 'inkspace-cmd-group', role: 'group', ...(g ? { 'aria-label': g } : {}) })
      if (g) groupEl.append(h('div', { class: 'inkspace-cmd-heading', 'aria-hidden': 'true' }, g))
      for (const it of groupItems) {
        const idx = shown.length
        const el = h('div', { class: `inkspace-cmd-item${it.current ? ' is-current' : ''}`, id: `${listId}-${idx}`, role: 'option', 'aria-selected': 'false' },
          it.icon ? h('span', { class: 'inkspace-cmd-icon', html: it.icon }) : null,
          h('span', { class: 'inkspace-cmd-label' }, highlight(it.label, terms)),
          it.hint ? h('span', { class: 'inkspace-cmd-hint' }, it.hint) : null,
        )
        if (it.onDelete) {
          const del = h('button', { class: 'inkspace-cmd-delete', type: 'button', 'aria-label': it.deleteLabel ?? `Delete ${it.label}`, title: it.deleteLabel ?? 'Delete', html: ICONS.trash, tabindex: '-1' })
          del.addEventListener('pointerdown', (e) => e.preventDefault()) // keep focus in the search box
          del.addEventListener('click', async (e) => {
            e.stopPropagation()
            await it.onDelete!()
            items = items.filter((x) => x !== it)
            const keep = active
            render()
            setActive(keep, false)
          })
          el.append(del)
        }
        el.addEventListener('pointermove', () => active !== idx && setActive(idx, false))
        el.addEventListener('pointerdown', (e) => e.preventDefault())
        el.addEventListener('click', () => pick(it))
        groupEl.append(el)
        shown.push({ item: it, el })
      }
      children.push(groupEl)
    }
    if (!shown.length) children.push(h('div', { class: 'inkspace-cmd-empty' }, loading ? 'Loading…' : (options.empty ?? 'No results.')))
    list.replaceChildren(...children)
    setActive(Math.min(active, shown.length - 1), false)
    pop.place()
  }

  const pick = (it: CommandItem) => {
    pop.close()
    it.onSelect()
  }

  input.addEventListener('input', () => {
    active = 0
    render()
  })
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    const page = 8
    switch (e.key) {
      case 'ArrowDown': setActive(active + 1); break
      case 'ArrowUp': setActive(active - 1); break
      case 'PageDown': setActive(active + page); break
      case 'PageUp': setActive(active - page); break
      case 'Home': if (!input.value) setActive(0); else return; break
      case 'End': if (!input.value) setActive(shown.length - 1); else return; break
      case 'Enter': if (shown[active]) pick(shown[active]!.item); break
      default: return
    }
    e.preventDefault()
    e.stopPropagation()
  })

  const pop = popover(root, anchor, box, options.placement ?? 'bottom', options.onClose)
  render()
  requestAnimationFrame(() => input.focus())
  if (typeof options.items === 'function') {
    options.items().then(
      (loaded) => {
        loading = false
        items = loaded
        const cur = loaded.findIndex((it) => it.current)
        active = 0
        render()
        if (cur >= 0 && !input.value) setActive(cur)
      },
      () => {
        loading = false
        items = []
        render()
      },
    )
  } else {
    items = options.items
    render()
  }
  return () => pop.close()
}

/** Bold the matched parts of a label. */
function highlight(label: string, terms: string[]): Node {
  if (!terms.length) return document.createTextNode(label)
  const lower = label.toLowerCase()
  const marks = new Array<boolean>(label.length).fill(false)
  for (const t of terms) {
    let i = lower.indexOf(t)
    while (i >= 0) {
      for (let j = i; j < i + t.length; j++) marks[j] = true
      i = lower.indexOf(t, i + t.length)
    }
  }
  const frag = document.createDocumentFragment()
  let i = 0
  while (i < label.length) {
    let j = i
    while (j < label.length && marks[j] === marks[i]) j++
    const part = label.slice(i, j)
    frag.append(marks[i] ? h('mark', null, part) : part)
    i = j
  }
  return frag
}

const SEARCH_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.25"/><path d="M13 13l3.5 3.5"/></svg>'
