/** Transient notifications. */
import { h } from './dom'

export class Toasts {
  readonly el = h('div', { class: 'inkspace-toasts', role: 'status', 'aria-live': 'polite' })

  show(message: string, opts: { kind?: 'info' | 'error'; duration?: number; action?: { label: string; run: () => void } } = {}) {
    const t = h('div', { class: `inkspace-toast inkspace-panel is-${opts.kind ?? 'info'}` }, h('span', null, message))
    if (opts.action) {
      const { label, run } = opts.action
      t.append(h('button', { class: 'inkspace-btn inkspace-btn-text', type: 'button', on: { click: () => { run(); dismiss() } } }, label))
    }
    const dismiss = () => {
      t.classList.add('is-leaving')
      setTimeout(() => t.remove(), 200)
    }
    this.el.append(t)
    setTimeout(dismiss, opts.duration ?? 3200)
    return dismiss
  }
}
