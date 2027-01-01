/** In-app replacements for the browser's confirm() and prompt(). */
import { h } from './dom'
import { openDialog } from './help'

export interface ConfirmOptions {
  title: string
  message: string
  /** Label of the confirming button. */
  action: string
  danger?: boolean
}

/** Ask for confirmation. Resolves false when cancelled or dismissed. */
export function confirmDialog(root: HTMLElement, opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const body = h('p', { class: 'inkspace-ask-message' }, opts.message)
    const { ok } = ask(root, opts.title, body, opts, () => true, (confirmed) => resolve(confirmed))
    ok.focus()
  })
}

export interface PromptOptions {
  title: string
  label: string
  action: string
  value?: string
  placeholder?: string
  /** Return a message to show under the field and keep the dialog open. */
  validate?: (value: string) => string | null
}

/** Ask for a line of text. Resolves with the trimmed text, or null when cancelled or left empty. */
export function promptDialog(root: HTMLElement, opts: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input', { class: 'inkspace-ask-input', type: 'text', placeholder: opts.placeholder, 'aria-label': opts.label, autocomplete: 'off', spellcheck: 'false' })
    input.value = opts.value ?? ''
    const error = h('p', { class: 'inkspace-ask-error', role: 'alert' })
    const accept = () => {
      const value = input.value.trim()
      const problem = value ? opts.validate?.(value) : null
      if (!problem) return true
      error.textContent = problem
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return false
    }
    const body = h('div', { class: 'inkspace-ask-field' }, input, error)
    const { ok } = ask(root, opts.title, body, opts, accept, (confirmed) => resolve((confirmed && input.value.trim()) || null))
    const sync = () => {
      ok.disabled = !input.value.trim()
      error.textContent = ''
      input.removeAttribute('aria-invalid')
    }
    input.addEventListener('input', sync)
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return
      e.preventDefault()
      ok.click()
    })
    sync()
    input.focus()
    input.select()
  })
}

/** A small modal with Cancel and one action. `accept` can refuse to close it. */
function ask(root: HTMLElement, title: string, body: HTMLElement, opts: { action: string; danger?: boolean }, accept: () => boolean, done: (confirmed: boolean) => void) {
  const before = (root.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null
  let confirmed = false
  const cancel = h('button', { class: 'inkspace-btn inkspace-ask-btn', type: 'button' }, 'Cancel')
  const ok = h('button', { class: `inkspace-btn inkspace-ask-btn ${opts.danger ? 'is-danger' : 'is-primary'}`, type: 'button' }, opts.action)
  const dialog = openDialog(root, title, h('div', { class: 'inkspace-ask' }, body, h('footer', { class: 'inkspace-ask-actions' }, cancel, ok)), {
    className: 'inkspace-ask-dialog',
    onClose: () => {
      // Hand focus back, so canvas shortcuts and an open popover keep working.
      if (before?.isConnected && root.contains(before)) before.focus()
      else root.focus()
      done(confirmed)
    },
  })
  cancel.onclick = () => dialog.close()
  ok.onclick = () => {
    if (!accept()) return
    confirmed = true
    dialog.close()
  }
  // Keep Tab inside the dialog.
  dialog.el.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return
    const stops = [...dialog.el.querySelectorAll<HTMLElement>('button:not(:disabled), input')]
    const active = (root.getRootNode() as Document | ShadowRoot).activeElement
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1]
    if (active !== edge && active !== dialog.el) return
    e.preventDefault()
    ;(e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus()
  })
  return { ok }
}
