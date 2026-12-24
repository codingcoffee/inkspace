/**
 * <inkspace-canvas>: inkspace as a custom element, usable from plain HTML or any
 * framework that renders DOM.
 *
 *   <inkspace-canvas server="wss://example.com/sync" doc="team-board" user-name="Ada"></inkspace-canvas>
 *
 * Attributes: server, doc, theme, readonly, user-name, user-color, grid,
 * ui ("false" for a bare canvas), ai ("server" | "mock").
 * For anything else set `.options` before the element connects.
 * Events: `inkspace-ready` (detail: the instance), `inkspace-change` (detail: StoreChange).
 */
import { createInkspace, httpAdapter, mockAdapter, type InkspaceInstance, type InkspaceOptions } from '@inkspace/core'

const REMOUNT_ATTRS = ['server', 'doc', 'ui', 'ai', 'user-name', 'user-color']
const LIVE_ATTRS = ['theme', 'readonly', 'grid']

export class InkspaceCanvasElement extends HTMLElement {
  static observedAttributes = [...REMOUNT_ATTRS, ...LIVE_ATTRS]

  /** Extra options merged under the attributes (set before connecting). */
  options: InkspaceOptions = {}
  private inst: InkspaceInstance | null = null
  private host: HTMLDivElement
  private pending = false

  constructor() {
    super()
    const shadow = this.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = ':host{display:block;position:relative;width:100%;height:100%;min-height:240px;contain:strict}.inkspace-host{position:absolute;inset:0}'
    this.host = document.createElement('div')
    this.host.className = 'inkspace-host'
    shadow.append(style, this.host)
  }

  /** The mounted inkspace (editor, ui, provider), once connected. */
  get inkspace(): InkspaceInstance | null {
    return this.inst
  }

  get editor() {
    return this.inst?.editor ?? null
  }

  connectedCallback() {
    this.mount()
  }

  disconnectedCallback() {
    // Defer, so moving the element in the DOM doesn't tear down the canvas.
    queueMicrotask(() => {
      if (!this.isConnected) this.unmount()
    })
  }

  attributeChangedCallback(name: string, old: string | null, value: string | null) {
    if (old === value || !this.inst) return
    if (REMOUNT_ATTRS.includes(name)) return this.scheduleRemount()
    const ed = this.inst.editor
    if (name === 'theme') ed.setTheme(value || 'system')
    else if (name === 'readonly') ed.readOnly.set(value !== null && value !== 'false')
    else if (name === 'grid') ed.showGrid.set(value !== 'false')
  }

  private scheduleRemount() {
    if (this.pending) return
    this.pending = true
    queueMicrotask(() => {
      this.pending = false
      if (!this.isConnected) return
      this.unmount()
      this.mount()
    })
  }

  private resolveOptions(): InkspaceOptions {
    const attr = (n: string) => this.getAttribute(n)
    const o: InkspaceOptions = { ...this.options }
    const server = attr('server')
    const doc = attr('doc')
    if (server && doc) o.sync = { url: absoluteWs(server), docId: doc }
    if (attr('theme')) o.theme = attr('theme')!
    if (this.hasAttribute('readonly') && attr('readonly') !== 'false') o.readOnly = true
    if (attr('grid') === 'false') o.showGrid = false
    const name = attr('user-name')
    const color = attr('user-color')
    if (name || color) o.user = { ...o.user, ...(name ? { name } : {}), ...(color ? { color } : {}) }
    if (attr('ui') === 'false') o.ui = false
    else {
      const ai = attr('ai')
      if (ai === 'server' || ai === 'mock') {
        const base = typeof o.ui === 'object' ? o.ui : {}
        o.ui = { ...base, ai: { adapter: ai === 'mock' ? mockAdapter() : httpAdapter({ url: aiUrl(server) }), docId: doc ?? undefined } }
      }
    }
    return o
  }

  private mount() {
    if (this.inst) return
    this.inst = createInkspace(this.host, this.resolveOptions())
    const off = this.inst.editor.store.on('change', (change) => this.dispatchEvent(new CustomEvent('inkspace-change', { detail: change })))
    const destroy = this.inst.destroy
    this.inst.destroy = () => {
      off()
      destroy()
    }
    this.dispatchEvent(new CustomEvent('inkspace-ready', { detail: this.inst }))
  }

  private unmount() {
    this.inst?.destroy()
    this.inst = null
    this.host.replaceChildren()
  }
}

/** ws(s):// from a relative path or http(s) URL. */
function absoluteWs(url: string) {
  const u = new URL(url, location.href)
  if (u.protocol === 'http:') u.protocol = 'ws:'
  else if (u.protocol === 'https:') u.protocol = 'wss:'
  return u.toString().replace(/\/$/, '')
}

/** The AI proxy lives next to the sync endpoint on an inkspace server. */
function aiUrl(server: string | null) {
  if (!server) return '/api/ai'
  const u = new URL(server, location.href)
  u.protocol = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : u.protocol
  u.pathname = u.pathname.replace(/\/sync\/?$/, '') + '/api/ai'
  return u.toString()
}

export function defineInkspaceElement(tag = 'inkspace-canvas') {
  if (!customElements.get(tag)) customElements.define(tag, class extends InkspaceCanvasElement {})
}

defineInkspaceElement()

declare global {
  interface HTMLElementTagNameMap {
    'inkspace-canvas': InkspaceCanvasElement
  }
}
