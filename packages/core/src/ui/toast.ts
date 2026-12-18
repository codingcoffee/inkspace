/** Transient notifications. */
import { h } from './dom'

export class Toasts {
  readonly el = h('div', { class: 'napkin-toasts', role: 'status', 'aria-live': 'polite' })

  show(message: string, opts: { kind?: 'info' | 'error'; duration?: number; action?: { label: string; run: () => void } } = {}) {
    const t = h('div', { class: `napkin-toast napkin-panel is-${opts.kind ?? 'info'}` }, h('span', null, message))
    if (opts.action) {
      const { label, run } = opts.action
      t.append(h('button', { class: 'napkin-btn napkin-btn-text', type: 'button', on: { click: () => { run(); dismiss() } } }, label))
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
