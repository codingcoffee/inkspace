/**
 * The card that shows where a link goes while the pointer is on it: the site's
 * icon, the address (click to open) and a copy button. It lives in screen
 * space, so it keeps its size at every zoom.
 *
 * The icon service is asked only when a card opens, and is sent only the link's
 * domain. Domains that can't be public (localhost, IP addresses, .internal and
 * the like) aren't sent at all. The icon appears once it has loaded: when the
 * service is down or slow, the card is complete without it.
 */
import { ICONS } from '../ui/icons'
import { effect } from '../signals'
import type { Editor } from './Editor'

/** The address of a domain's icon, or null for no icon. `dark`: the board's theme is a dark one. */
export type LinkIconSource = (domain: string, opts: { dark: boolean }) => string | null

/** Icons from an iconaut server: the public one, or your own at `baseUrl`. */
export function iconautIcons(baseUrl = 'https://www.iconaut.xyz'): LinkIconSource {
  const base = baseUrl.replace(/\/+$/, '')
  return (domain, { dark }) => `${base}/icon?domain=${encodeURIComponent(domain)}&theme=${dark ? 'dark' : 'light'}`
}

const PRIVATE_TLD = /\.(?:localhost|local|internal|intranet|lan|corp|home|private|test|example|invalid|onion|arpa)$/

/** The public domain a link points to, without `www.`; null when there is none worth an icon. */
export function iconDomain(href: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  // No dot: localhost or a name on the local network. A last part that isn't a name: an IP address.
  if (!/\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host) || PRIVATE_TLD.test(host)) return null
  return host.replace(/^www\./, '')
}

/** Rest on a link this long before its card opens, so crossing one doesn't flash a card. */
const SHOW_MS = 250
/** Time to move from the link to the card. */
const HIDE_MS = 250
const COPIED_MS = 1200
const GAP = 6
const EDGE = 8
/** What an icon adds to the card's width, with its gap (kept in sync with styles.css.ts). */
const ICON_W = 24

export class LinkCard {
  private el = document.createElement('div')
  private icon = document.createElement('img')
  private url = document.createElement('a')
  private copy = document.createElement('button')
  /** The link whose card is open or about to open. */
  private link: HTMLAnchorElement | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private copied: ReturnType<typeof setTimeout> | undefined
  private offs: (() => void)[] = []

  constructor(private editor: Editor, private source: LinkIconSource | null) {
    const { el, icon, url, copy } = this
    el.className = 'inkspace-link-card'
    el.hidden = true
    icon.hidden = true
    icon.alt = ''
    icon.draggable = false
    icon.referrerPolicy = 'no-referrer'
    icon.addEventListener('load', () => (icon.hidden = false))
    icon.addEventListener('error', () => {
      icon.hidden = true
      icon.removeAttribute('src') // so the next card tries again
    })
    url.target = '_blank'
    url.rel = 'noopener noreferrer nofollow'
    url.draggable = false
    copy.type = 'button'
    copy.addEventListener('click', () => void this.copyLink())
    el.append(icon, url, copy)
    // Using the card never reaches the canvas.
    for (const type of ['pointerdown', 'dblclick', 'contextmenu']) el.addEventListener(type, (e) => e.stopPropagation())
    editor.root.append(el)

    const on = (type: 'pointerover' | 'pointerdown' | 'pointerleave' | 'keydown', fn: (e: Event) => void, capture = false) => {
      editor.root.addEventListener(type, fn, capture)
      this.offs.push(() => editor.root.removeEventListener(type, fn, capture))
    }
    on('pointerover', (e) => this.onOver(e as PointerEvent))
    on('pointerleave', () => this.leave())
    on('pointerdown', (e) => !el.contains(e.target as Node) && this.hide(), true)
    on('keydown', (e) => (e as KeyboardEvent).key === 'Escape' && this.hide(), true)
    // Moving the view moves the link away from its card.
    this.offs.push(
      effect(() => {
        editor.camera.get()
        editor.pageId.get()
        editor.editingId.get()
        this.hide()
      }),
      // An edit may remove the link, once it's drawn; edits elsewhere leave the card open.
      effect(() => {
        editor.docVersion.get()
        requestAnimationFrame(() => requestAnimationFrame(() => this.link && !this.link.isConnected && this.hide()))
      }),
    )
  }

  destroy() {
    this.hide()
    clearTimeout(this.copied)
    for (const off of this.offs) off()
    this.el.remove()
  }

  private onOver(e: PointerEvent) {
    if (e.pointerType === 'touch' || e.buttons) return
    const target = e.target as Element
    if (this.el.contains(target)) return clearTimeout(this.timer)
    const link = target.closest<HTMLAnchorElement>('[data-shape-id] a[href]')
    // In-doc links (headings, footnotes) go nowhere worth showing.
    if (!link || link.getAttribute('href')!.startsWith('#')) return this.leave()
    clearTimeout(this.timer)
    if (link === this.link && !this.el.hidden) return
    const { clientX: x, clientY: y } = e
    this.el.hidden = true
    this.link = link
    this.timer = setTimeout(() => this.show(link, x, y), SHOW_MS)
  }

  private leave() {
    clearTimeout(this.timer)
    if (this.el.hidden) this.link = null
    else this.timer = setTimeout(() => this.hide(), HIDE_MS)
  }

  private hide() {
    clearTimeout(this.timer)
    this.link = null
    this.el.hidden = true
  }

  private show(link: HTMLAnchorElement, x: number, y: number) {
    if (!link.isConnected) return this.hide()
    const { el, icon, url, editor } = this
    url.href = url.textContent = link.href
    const domain = this.source && iconDomain(link.href)
    const src = domain ? this.source!(domain, { dark: editor.theme.peek().dark }) : null
    if (icon.getAttribute('src') !== src) {
      icon.hidden = true // until it has loaded
      if (src) icon.src = src
      else icon.removeAttribute('src')
    }
    this.setCopied(false)
    el.hidden = false

    // Above the line the pointer is on (a link can wrap), below it when there's no room.
    const rects = [...link.getClientRects()]
    const r = rects.find((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) ?? rects[0]
    if (!r) return this.hide()
    const a = editor.clientToScreen(r.left, r.top)
    const b = editor.clientToScreen(r.right, r.bottom)
    const view = editor.viewportSize.peek()
    // Leave room for an icon still loading, so the card stays put when it arrives.
    const w = el.offsetWidth + (src && icon.hidden ? ICON_W : 0)
    const left = Math.max(EDGE, Math.min((a.x + b.x - w) / 2, view.w - w - EDGE))
    const above = a.y - el.offsetHeight - GAP
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(above >= EDGE ? above : b.y + GAP)}px)`
  }

  private async copyLink() {
    try {
      await navigator.clipboard.writeText(this.url.href)
    } catch {
      return // blocked by the browser; the address can still be opened
    }
    this.setCopied(true)
    this.copied = setTimeout(() => this.setCopied(false), COPIED_MS)
  }

  private setCopied(done: boolean) {
    clearTimeout(this.copied)
    this.copy.innerHTML = done ? ICONS.check : ICONS.copy
    this.copy.title = done ? 'Copied' : 'Copy link'
    this.copy.setAttribute('aria-label', this.copy.title)
  }
}
