/** Tiny DOM helpers for the vanilla UI. */
import { platformKeys } from '../editor/shortcuts'
import { effect } from '../signals'

type Child = Node | string | number | null | undefined | false
type Props = Record<string, unknown> & { class?: string; style?: string; on?: Record<string, EventListener> }

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue
      if (k === 'class') el.className = String(v)
      else if (k === 'style') el.setAttribute('style', String(v))
      else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, EventListener>)) el.addEventListener(ev, fn)
      else if (k === 'html') el.innerHTML = String(v)
      else if (k === 'data-tip') el.setAttribute(k, platformKeys(String(v)))
      else if (k in el && typeof v !== 'string') (el as any)[k] = v
      else el.setAttribute(k, v === true ? '' : String(v))
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue
    el.append(c instanceof Node ? c : document.createTextNode(String(c)))
  }
  return el
}

/** Disposable scope: collects effects and listeners for a UI component. */
export class Scope {
  private disposers: (() => void)[] = []
  effect(fn: () => void | (() => void)) {
    this.disposers.push(effect(fn))
  }
  on<T extends EventTarget>(target: T, type: string, fn: EventListener, opts?: AddEventListenerOptions) {
    target.addEventListener(type, fn, opts)
    this.disposers.push(() => target.removeEventListener(type, fn, opts))
  }
  add(fn: () => void) {
    this.disposers.push(fn)
  }
  dispose() {
    for (const d of this.disposers.splice(0)) d()
  }
}

/** An icon button with a tooltip label. */
export function iconButton(icon: string, label: string, onClick: (e: MouseEvent) => void, extra: Props = {}) {
  return h('button', { class: `inkspace-btn ${extra.class ?? ''}`, type: 'button', 'aria-label': label, 'data-tip': label, html: icon, on: { click: onClick as EventListener }, ...omit(extra, 'class') })
}

function omit<T extends object>(o: T, ...keys: string[]): T {
  const out = { ...o }
  for (const k of keys) delete (out as any)[k]
  return out
}

let openPopover: { el: HTMLElement; close: () => void } | null = null

/** Show a popover anchored to an element. Closes on outside click or Escape. */
export function popover(root: HTMLElement, anchor: HTMLElement, content: HTMLElement, placement: 'top' | 'bottom' | 'right' | 'left' = 'top', onClose?: () => void) {
  closePopover()
  const el = h('div', { class: 'inkspace-popover inkspace-panel', role: 'dialog' }, content)
  root.append(el)
  const place = () => {
    const r = anchor.getBoundingClientRect()
    const rr = root.getBoundingClientRect()
    const pw = el.offsetWidth
    const ph = el.offsetHeight
    let x = r.left - rr.left + r.width / 2 - pw / 2
    let y = placement === 'top' ? r.top - rr.top - ph - 8 : placement === 'bottom' ? r.bottom - rr.top + 8 : r.top - rr.top
    if (placement === 'right') x = r.right - rr.left + 8
    if (placement === 'left') x = r.left - rr.left - pw - 8
    // Stay clear of an open side panel unless the anchor itself is inside it.
    const side = root.querySelector('.inkspace-side:not([hidden])')
    const sideLeft = side && !side.contains(anchor) ? side.getBoundingClientRect().left - rr.left : rr.width
    x = Math.max(8, Math.min(sideLeft - pw - 8, x))
    y = Math.max(8, Math.min(rr.height - ph - 8, y))
    el.style.transform = `translate(${x}px, ${y}px)`
  }
  place()
  // A dialog opened from the popover handles its own clicks and keys.
  const inDialog = (e: Event) => !!(e.target as Element | null)?.closest?.('.inkspace-backdrop')
  const onDown = (e: Event) => {
    if (inDialog(e)) return
    if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) close()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !inDialog(e)) {
      e.stopPropagation()
      close()
    }
  }
  const close = () => {
    document.removeEventListener('pointerdown', onDown, true)
    root.removeEventListener('keydown', onKey as EventListener, true)
    el.remove()
    if (openPopover?.el === el) openPopover = null
    onClose?.()
  }
  setTimeout(() => document.addEventListener('pointerdown', onDown, true))
  root.addEventListener('keydown', onKey as EventListener, true)
  openPopover = { el, close }
  return { el, close, place }
}

export function closePopover() {
  openPopover?.close()
}

/** Trigger a browser download. */
export function download(name: string, data: Blob | string, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data
  const url = URL.createObjectURL(blob)
  const a = h('a', { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Let the user choose files; resolves with none if they cancel. */
export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: 'display:none' }) as HTMLInputElement
    input.addEventListener('change', () => {
      resolve([...(input.files ?? [])])
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve([])
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, style: 'display:none' })
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null)
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}

export function timeAgo(t: number): string {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const hr = Math.round(m / 60)
  if (hr < 24) return `${hr}h ago`
  return new Date(t).toLocaleDateString()
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?'
}
