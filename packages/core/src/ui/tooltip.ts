/**
 * Hover and focus tooltips for every `[data-tip]` element in the UI and its popovers.
 *
 * One floating element, positioned against the UI layer rather than drawn
 * inside each button, so it can't be clipped by a scrolling or overflow-hidden
 * container (the toolbar scrolls horizontally on narrow screens, which used to
 * cut off CSS-only tips).
 */
import { h } from './dom'

/** Hover this long before a tip appears. */
const SHOW_DELAY_MS = 450
/** Moving to another button within this time shows its tip at once (scrubbing along the toolbar). */
const WARM_MS = 400
const GAP = 8
/** Inside menus and popovers, only icon-only items get tips (labelled items already say what they are). */
const SKIP = '.inkspace-popover, .inkspace-menu'

let uid = 0

export class Tooltips {
  private tip: HTMLDivElement
  private target: HTMLElement | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private hiddenAt = 0
  private offs: (() => void)[] = []

  constructor(private layer: HTMLElement) {
    this.tip = h('div', { class: 'inkspace-tip', id: `inkspace-tip-${++uid}`, role: 'tooltip', hidden: true })
    layer.append(this.tip)
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      layer.addEventListener(type, fn as EventListener, opts)
      this.offs.push(() => layer.removeEventListener(type, fn as EventListener, opts))
    }
    on('pointerover', (e) => {
      if (e.pointerType === 'touch') return
      const el = this.find(e.target)
      if (el !== this.target) this.schedule(el)
    })
    on('pointerout', (e) => {
      if (!this.target) return
      const to = e.relatedTarget as Node | null
      if (!to || !this.target.contains(to)) this.hide()
    })
    on('focusin', (e) => {
      const el = this.find(e.target)
      // Keyboard focus only; a click focuses too but already shows the hover tip.
      if (el && el.matches(':focus-visible')) this.schedule(el, 0)
    })
    on('focusout', () => this.hide())
    on('pointerdown', () => this.hide(), { capture: true })
    on('keydown', (e) => {
      if (e.key === 'Escape') this.hide()
    })
    const onScroll = () => this.hide()
    window.addEventListener('scroll', onScroll, true)
    this.offs.push(() => window.removeEventListener('scroll', onScroll, true))
  }

  private find(node: EventTarget | null): HTMLElement | null {
    const el = node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null
    if (!el || !this.layer.contains(el)) return null
    if (el.closest(SKIP) && el.textContent?.trim()) return null
    return el
  }

  private schedule(el: HTMLElement | null, delay?: number) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const warm = !this.tip.hidden || Date.now() - this.hiddenAt < WARM_MS
    this.hide(false)
    this.target = el
    if (!el) return
    const wait = delay ?? (warm ? 0 : SHOW_DELAY_MS)
    if (wait === 0) this.show()
    else this.timer = setTimeout(() => this.show(), wait)
  }

  private show() {
    this.timer = null
    const el = this.target
    const text = el?.getAttribute('data-tip')
    if (!el || !text || !el.isConnected || (el as HTMLButtonElement).disabled) return
    this.tip.textContent = text
    this.tip.hidden = false
    this.tip.classList.remove('is-shown')
    const box = this.layer.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const t = this.tip.getBoundingClientRect()
    // Bars along the top edge show tips below; everything else above, unless there's no room.
    const preferBelow = !!el.closest('.inkspace-top-left, .inkspace-top-right, .inkspace-side')
    const roomAbove = r.top - box.top >= t.height + GAP + 4
    const roomBelow = box.bottom - r.bottom >= t.height + GAP + 4
    const below = preferBelow ? roomBelow || !roomAbove : !roomAbove && roomBelow
    const top = below ? r.bottom - box.top + GAP : r.top - box.top - t.height - GAP
    const left = Math.min(Math.max(4, r.left - box.left + r.width / 2 - t.width / 2), box.width - t.width - 4)
    this.tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
    this.tip.dataset.side = below ? 'below' : 'above'
    el.setAttribute('aria-describedby', this.tip.id)
    // Next frame, so the fade-in starts from the new position.
    requestAnimationFrame(() => this.tip.classList.add('is-shown'))
  }

  private hide(clearTarget = true) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.tip.hidden) {
      this.hiddenAt = Date.now()
      this.tip.hidden = true
      this.tip.classList.remove('is-shown')
    }
    this.target?.removeAttribute('aria-describedby')
    if (clearTarget) this.target = null
  }

  destroy() {
    this.hide()
    for (const off of this.offs) off()
    this.tip.remove()
  }
}
