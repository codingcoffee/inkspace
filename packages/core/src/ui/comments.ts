/**
 * Comments: pins on the canvas (following their shapes, clustering when
 * zoomed out), thread popovers with markdown replies, and a sidebar listing
 * every thread on the document.
 */
import type { Editor } from '../editor/Editor'
import type { Vec } from '../geometry/vec'
import { highlightBlocks } from '../markdown/code'
import { markdownToPlain, renderMarkdown } from '../markdown/render'
import type { CommentAnchor, CommentMessage, CommentThread } from '../model/schema'
import { closePopover, h, initials, popover, Scope, timeAgo } from './dom'
import { confirmDialog } from './dialog'
import { ICONS } from './icons'
import type { InkspaceUI, SidePanel } from './index'

export interface CommentEvent {
  kind: 'thread' | 'reply'
  thread: CommentThread
  message: CommentMessage
  /** @names mentioned in the message (without the @). */
  mentions: string[]
}

export interface CommentsOptions {
  /** Called after the local user posts a thread or reply (e.g. to send notifications for @mentions). */
  onComment?: (e: CommentEvent) => void
}

const CLUSTER_PX = 30

export function extractMentions(body: string): string[] {
  return [...new Set([...body.matchAll(/(?:^|[\s(])@([\w.-]{1,40})/g)].map((m) => m[1]!))]
}

/** Markdown for comments: rendered safely, with @mentions highlighted. */
function renderBody(body: string) {
  const html = renderMarkdown(body, { breaks: true })
  return html.replace(/(^|[\s(>])@([\w.-]{1,40})/g, '$1<span class="inkspace-mention">@$2</span>')
}

export class CommentsUI {
  readonly layer: HTMLElement
  private scope = new Scope()
  private pins = new Map<string, HTMLElement>()
  private clusters: HTMLElement[] = []
  private raf = 0
  private openId: string | null = null
  private openPop: ReturnType<typeof popover> | null = null
  private showResolved = false
  private regionEl: HTMLElement
  private panelList: HTMLElement | null = null
  private panelFilter: 'open' | 'resolved' | 'all' = 'open'
  private removeAction: (() => void) | null = null

  constructor(private editor: Editor, private ui: InkspaceUI, private options: CommentsOptions = {}) {
    this.layer = h('div', { class: 'inkspace-comments-layer' })
    this.regionEl = h('div', { class: 'inkspace-comment-region', hidden: true })
    this.layer.append(this.regionEl)
    ui.el.prepend(this.layer)
    this.scope.add(editor.on('comment-request', ({ anchor, screen }) => this.openComposer(anchor, screen)))
    // Pins follow their shapes.
    this.scope.add(editor.store.on('change', (c) => {
      if (c.removed.size || c.updated.size) this.schedule()
    }))
    this.scope.add(editor.comments.on('change', (ids) => {
      this.schedule()
      this.updateBadge()
      this.renderPanelList()
      if (this.openId && ids.has(this.openId)) this.refreshOpenThread()
    }))
    this.scope.add(editor.comments.on('error', (err) => {
      ui.toast(`Couldn't save the comment: ${err instanceof Error ? err.message : String(err)}`, { kind: 'error' })
    }))
    // Comment controls follow the permission (it can change when a sync session starts).
    let first = true
    this.scope.effect(() => {
      editor.canComment.get()
      editor.readOnly.get()
      if (first) return void (first = false)
      if (this.openId) this.refreshOpenThread()
    })
    this.scope.effect(() => {
      editor.camera.get()
      editor.pageId.get()
      editor.viewportSize.get()
      this.schedule()
    })
    this.removeAction = ui.addAction({
      id: 'comments', label: 'Comments', icon: ICONS.comment, order: 10,
      onClick: () => ui.togglePanel(this.panel()),
    })
    this.updateBadge()
    this.schedule()
  }

  // Pins --------------------------------------------------------------------------

  private schedule() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.renderPins()
    })
  }

  private visibleThreads() {
    const ed = this.editor
    const pageId = ed.pageId.peek()
    return ed.comments.getThreads().filter((t) => (this.showResolved || !t.resolved || t.id === this.openId) && ed.getAnchorPage(t.anchor) === pageId)
  }

  private renderPins() {
    const ed = this.editor
    const threads = this.visibleThreads()
    const seen = new Set<string>()
    const placed: { t: CommentThread; p: Vec }[] = []
    for (const t of threads) {
      const pp = ed.getAnchorPoint(t.anchor)
      if (!pp) continue
      placed.push({ t, p: ed.pageToScreen(pp) })
    }
    // Greedy clustering in screen space (the open thread never clusters).
    const groups: { items: typeof placed; x: number; y: number }[] = []
    for (const item of placed) {
      const g = item.t.id === this.openId ? null : groups.find((g) => !g.items.some((i) => i.t.id === this.openId) && Math.hypot(g.x - item.p.x, g.y - item.p.y) < CLUSTER_PX)
      if (g) {
        g.items.push(item)
        g.x = (g.x * (g.items.length - 1) + item.p.x) / g.items.length
        g.y = (g.y * (g.items.length - 1) + item.p.y) / g.items.length
      } else groups.push({ items: [item], x: item.p.x, y: item.p.y })
    }
    for (const c of this.clusters) c.remove()
    this.clusters = []
    for (const g of groups) {
      if (g.items.length === 1) {
        const { t, p } = g.items[0]!
        seen.add(t.id)
        let pin = this.pins.get(t.id)
        if (!pin) {
          pin = this.createPin(t.id)
          this.pins.set(t.id, pin)
          this.layer.append(pin)
        }
        this.updatePin(pin, t)
        pin.style.translate = `${p.x}px ${p.y}px`
      } else {
        const el = h('button', {
          class: 'inkspace-pin inkspace-pin-cluster', type: 'button', 'aria-label': `${g.items.length} comments`,
          style: `translate: ${g.x}px ${g.y}px`,
        }, h('span', { class: 'inkspace-pin-face' }, String(g.items.length)))
        el.onclick = () => {
          const pts = g.items.map((i) => ed.screenToPage(i.p))
          const xs = pts.map((p) => p.x)
          const ys = pts.map((p) => p.y)
          const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
          ed.zoomToBox(box, { animate: true, padding: 160, maxZoom: Math.max(ed.camera.peek().z * 2.5, 1) })
        }
        this.layer.append(el)
        this.clusters.push(el)
      }
    }
    for (const [id, pin] of this.pins) {
      if (!seen.has(id)) {
        pin.remove()
        this.pins.delete(id)
      }
    }
    this.updateRegion()
    this.openPop?.place()
  }

  private createPin(id: string) {
    const ed = this.editor
    const pin = h('button', { class: 'inkspace-pin', type: 'button', 'data-thread': id }, h('span', { class: 'inkspace-pin-face' }))
    // Click opens the thread; dragging moves it (and re-attaches to the shape under the drop point).
    pin.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.stopPropagation()
      const start = { x: e.clientX, y: e.clientY }
      let dragging = false
      pin.setPointerCapture(e.pointerId)
      const move = (ev: PointerEvent) => {
        if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4 && ed.canComment.peek()) {
          dragging = true
          closePopover()
          pin.classList.add('is-dragging')
        }
        if (dragging) {
          const s = ed.clientToScreen(ev.clientX, ev.clientY)
          pin.style.translate = `${s.x}px ${s.y}px`
        }
      }
      const up = (ev: PointerEvent) => {
        pin.removeEventListener('pointermove', move)
        pin.removeEventListener('pointerup', up)
        pin.classList.remove('is-dragging')
        if (!dragging) {
          this.toggleThread(id)
          return
        }
        const p = ed.screenToPage(ed.clientToScreen(ev.clientX, ev.clientY))
        ed.comments.moveThread(id, this.anchorAt(p))
      }
      pin.addEventListener('pointermove', move)
      pin.addEventListener('pointerup', up)
    })
    return pin
  }

  private updatePin(pin: HTMLElement, t: CommentThread) {
    const first = t.messages[0]
    const author = first?.authorName ?? '?'
    const face = pin.firstElementChild as HTMLElement
    const label = initials(author)
    if (face.textContent !== label) face.textContent = label
    pin.style.setProperty('--pin', this.colorFor(first?.authorId ?? ''))
    pin.classList.toggle('is-resolved', t.resolved)
    pin.classList.toggle('is-open', t.id === this.openId)
    pin.dataset.count = t.messages.length > 1 ? String(t.messages.length) : ''
    pin.setAttribute('aria-label', `Comment by ${author}: ${first?.body.slice(0, 80) ?? ''}`)
  }

  private colorFor(userId: string) {
    const me = this.editor.user.peek()
    if (userId === me.id) return me.color
    for (const p of this.editor.peers.peek().values()) if (p.user.id === userId) return p.user.color
    let hash = 0
    for (const ch of userId) hash = (hash * 31 + ch.charCodeAt(0)) | 0
    return `hsl(${Math.abs(hash) % 360} 62% 48%)`
  }

  private anchorAt(p: Vec): CommentAnchor {
    const ed = this.editor
    const hit = ed.hitTest(p)
    if (hit) return { kind: 'shape', shapeId: hit.id, dx: p.x - hit.x, dy: p.y - hit.y }
    return { kind: 'point', pageId: ed.pageId.peek(), x: p.x, y: p.y }
  }

  private updateRegion() {
    const t = this.openId ? this.editor.comments.getThread(this.openId) : null
    if (!t || t.anchor.kind !== 'region') {
      this.regionEl.hidden = true
      return
    }
    const a = this.editor.pageToScreen({ x: t.anchor.x, y: t.anchor.y })
    const z = this.editor.camera.peek().z
    this.regionEl.hidden = false
    Object.assign(this.regionEl.style, { transform: `translate(${a.x}px, ${a.y}px)`, width: `${t.anchor.w * z}px`, height: `${t.anchor.h * z}px` })
  }

  // Threads ---------------------------------------------------------------------------

  toggleThread(id: string) {
    if (this.openId === id) closePopover()
    else this.openThread(id)
  }

  /** Open a thread, moving the camera to it if needed. */
  openThread(id: string, opts: { focus?: boolean } = {}) {
    const ed = this.editor
    const t = ed.comments.getThread(id)
    if (!t) return
    const page = ed.getAnchorPage(t.anchor)
    if (page && page !== ed.pageId.peek()) ed.setPage(page)
    const p = ed.getAnchorPoint(t.anchor)
    if (p) {
      const vp = ed.getViewportPageBounds()
      const margin = 80 / ed.camera.peek().z
      if (p.x < vp.x + margin || p.x > vp.x + vp.w - margin || p.y < vp.y + margin || p.y > vp.y + vp.h - margin) ed.centerOn(p, false)
    }
    closePopover()
    this.openId = id
    this.renderPins()
    const pin = this.pins.get(id)
    if (!pin) return
    const content = this.threadView(t)
    this.openPop = popover(ed.root, pin, content, 'right', () => {
      if (this.openId === id) {
        this.openId = null
        this.openPop = null
        this.schedule()
      }
    })
    this.openPop.el.classList.add('inkspace-thread-pop')
    if (opts.focus !== false) (content.querySelector('textarea') as HTMLTextAreaElement | null)?.focus()
  }

  private refreshOpenThread() {
    const id = this.openId
    const pop = this.openPop
    if (!id || !pop) return
    const t = this.editor.comments.getThread(id)
    if (!t) {
      closePopover()
      return
    }
    const old = pop.el.querySelector('.inkspace-thread')
    const draft = (old?.querySelector('.inkspace-composer textarea') as HTMLTextAreaElement | null)?.value ?? ''
    const hadFocus = !!old?.querySelector('.inkspace-composer textarea:focus')
    const view = this.threadView(t)
    const ta = view.querySelector('.inkspace-composer textarea') as HTMLTextAreaElement | null
    if (ta) ta.value = draft
    old?.replaceWith(view)
    if (hadFocus) ta?.focus()
    pop.place()
  }

  private threadView(t: CommentThread): HTMLElement {
    const ed = this.editor
    const me = ed.user.peek()
    // Commenters resolve and reply; editors can also delete anyone's thread (moderation).
    const ro = !ed.canComment.peek()
    const canDelete = (!ed.readOnly.peek() || (!ro && t.messages.every((m) => m.authorId === me.id))) && ed.comments.canDelete(t)
    const header = h('header', { class: 'inkspace-thread-head' },
      h('span', { class: 'inkspace-thread-title' }, t.resolved ? 'Resolved' : 'Comment'),
      ro ? null : h('button', {
        class: `inkspace-btn inkspace-btn-sm${t.resolved ? ' is-active' : ''}`, type: 'button',
        'aria-label': t.resolved ? 'Reopen' : 'Resolve', 'data-tip': t.resolved ? 'Reopen' : 'Resolve', html: ICONS.resolve,
        on: { click: () => {
          ed.comments.setThreadResolved(t.id, !t.resolved)
          if (!t.resolved && !this.showResolved) closePopover()
        } },
      }),
      !canDelete ? null : h('button', {
        class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': 'Delete thread', 'data-tip': 'Delete thread', html: ICONS.trash,
        on: { click: async () => {
          const ok = await confirmDialog(ed.root, {
            title: 'Delete comment thread?', message: 'The comment and all its replies will be deleted for everyone.', action: 'Delete', danger: true,
          })
          if (!ok) return
          if (this.openId === t.id) closePopover()
          ed.comments.deleteThread(t.id)
          ed.root.focus()
        } },
      }),
      h('button', { class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': 'Close', html: ICONS.close, on: { click: () => closePopover() } }),
    )
    const list = h('div', { class: 'inkspace-messages' }, t.messages.map((m) => this.messageView(t, m)))
    const composer = ro ? null : this.composer('Reply…', (body) => {
      const msg = ed.replyToComment(t.id, body)
      const thread = ed.comments.getThread(t.id)
      if (msg && thread) this.options.onComment?.({ kind: 'reply', thread, message: msg, mentions: extractMentions(body) })
    })
    return h('div', { class: 'inkspace-thread' }, header, list, composer)
  }

  private messageView(t: CommentThread, m: CommentMessage) {
    const ed = this.editor
    const canComment = ed.canComment.peek()
    const mine = m.authorId === ed.user.peek().id && canComment
    // Editors may delete anyone's message; everyone else only their own. The
    // comments adapter can narrow that to what its backend allows.
    const canDelete = (mine || (canComment && !ed.readOnly.peek())) && ed.comments.canDelete(t, m)
    const body = h('div', { class: 'inkspace-message-body inkspace-md', html: renderBody(m.body) })
    highlightBlocks(body)
    const el = h('article', { class: 'inkspace-message' },
      h('div', { class: 'inkspace-message-meta' },
        h('span', { class: 'inkspace-message-avatar', style: `--avatar: ${this.colorFor(m.authorId)}` }, initials(m.authorName)),
        h('strong', null, m.authorName),
        h('time', { datetime: new Date(m.createdAt).toISOString(), title: new Date(m.createdAt).toLocaleString() }, timeAgo(m.createdAt) + (m.editedAt ? ' · edited' : '')),
      ),
      body,
    )
    if (canDelete || mine) {
      const actions = h('div', { class: 'inkspace-message-actions' },
        !mine ? null : h('button', { class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': 'Edit', html: ICONS.draw, on: { click: () => {
          const editor = this.composer('Edit message', (next) => ed.comments.editMessage(t.id, m.id, next), m.body, () => this.refreshOpenThread())
          body.replaceWith(editor)
          actions.remove()
          ;(editor.querySelector('textarea') as HTMLTextAreaElement).focus()
        } } }),
        !canDelete ? null : h('button', { class: 'inkspace-btn inkspace-btn-sm', type: 'button', 'aria-label': 'Delete', html: ICONS.trash, on: { click: () => {
          if (t.messages.length === 1) closePopover()
          ed.comments.deleteMessage(t.id, m.id)
        } } }),
      )
      el.querySelector('.inkspace-message-meta')!.append(actions)
    }
    return el
  }

  /** A markdown textarea: Enter sends, Shift+Enter adds a line, Esc cancels. */
  private composer(placeholder: string, onSubmit: (body: string) => void, initial = '', onCancel?: () => void) {
    const ta = h('textarea', { rows: 1, placeholder, 'aria-label': placeholder }) as HTMLTextAreaElement
    ta.value = initial
    const send = h('button', { class: 'inkspace-btn inkspace-btn-sm inkspace-send', type: 'button', 'aria-label': 'Send', html: ICONS.send })
    const grow = () => {
      ta.style.height = 'auto'
      ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`
      send.disabled = !ta.value.trim()
    }
    const submit = () => {
      const body = ta.value.trim()
      if (!body) return
      ta.value = ''
      grow()
      onSubmit(body)
    }
    ta.addEventListener('input', grow)
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        submit()
      } else if (e.key === 'Escape' && onCancel) {
        e.stopPropagation()
        onCancel()
      }
    })
    send.onclick = submit
    queueMicrotask(grow)
    return h('div', { class: 'inkspace-composer' }, ta, send)
  }

  /** New-thread composer at the clicked point. */
  openComposer(anchor: CommentAnchor, screen: Vec) {
    const ed = this.editor
    if (!ed.canComment.peek()) return
    closePopover()
    const ghost = h('div', { class: 'inkspace-pin is-ghost', style: `translate: ${screen.x}px ${screen.y}px; --pin: ${ed.user.peek().color}` }, h('span', { class: 'inkspace-pin-face' }, initials(ed.user.peek().name)))
    this.layer.append(ghost)
    if (anchor.kind === 'region') {
      const a = ed.pageToScreen({ x: anchor.x, y: anchor.y })
      const z = ed.camera.peek().z
      this.regionEl.hidden = false
      Object.assign(this.regionEl.style, { transform: `translate(${a.x}px, ${a.y}px)`, width: `${anchor.w * z}px`, height: `${anchor.h * z}px` })
    }
    const content = h('div', { class: 'inkspace-thread' },
      this.composer('Add a comment… (markdown, @name)', (body) => {
        const thread = ed.addComment(anchor, body)
        this.options.onComment?.({ kind: 'thread', thread, message: thread.messages[0]!, mentions: extractMentions(body) })
        closePopover()
        this.updateBadge()
        requestAnimationFrame(() => this.openThread(thread.id, { focus: false }))
      }, '', () => closePopover()),
    )
    const pop = popover(ed.root, ghost, content, 'right', () => {
      ghost.remove()
      this.updateRegion()
    })
    pop.el.classList.add('inkspace-thread-pop')
    ;(content.querySelector('textarea') as HTMLTextAreaElement).focus()
  }

  // Sidebar ---------------------------------------------------------------------------

  panel(): SidePanel {
    const filters = h('div', { class: 'inkspace-seg inkspace-comment-filter', role: 'tablist' },
      (['open', 'resolved', 'all'] as const).map((f) =>
        h('button', { class: `inkspace-btn${this.panelFilter === f ? ' is-active' : ''}`, type: 'button', role: 'tab', 'aria-selected': String(this.panelFilter === f), 'data-filter': f, on: { click: () => {
          this.panelFilter = f
          this.showResolved = f !== 'open'
          filters.querySelectorAll('button').forEach((b) => {
            b.classList.toggle('is-active', b.dataset.filter === f)
            b.setAttribute('aria-selected', String(b.dataset.filter === f))
          })
          this.renderPanelList()
          this.schedule()
        } } }, f[0]!.toUpperCase() + f.slice(1)),
      ),
    )
    this.panelList = h('div', { class: 'inkspace-comment-list' })
    this.renderPanelList()
    return {
      id: 'comments',
      title: 'Comments',
      el: h('div', { class: 'inkspace-comments-panel' }, filters, this.panelList),
      onClose: () => {
        this.panelList = null
        this.showResolved = false
        this.panelFilter = 'open'
        this.schedule()
      },
    }
  }

  private renderPanelList() {
    const list = this.panelList
    if (!list) return
    const ed = this.editor
    const pages = new Map(ed.store.getPages().map((p) => [p.id, p.name]))
    const threads = ed.comments.getThreads()
      .filter((t) => (this.panelFilter === 'open' ? !t.resolved : this.panelFilter === 'resolved' ? t.resolved : true))
      .sort((a, b) => b.createdAt - a.createdAt)
    if (!threads.length) {
      list.replaceChildren(h('p', { class: 'inkspace-empty' }, this.panelFilter === 'open' ? 'No open comments. Press C and click anywhere on the canvas to start a thread.' : 'Nothing here yet.'))
      return
    }
    list.replaceChildren(...threads.map((t) => {
      const first = t.messages[0]
      const page = ed.getAnchorPage(t.anchor)
      const shape = t.anchor.kind === 'shape' ? ed.getShape(t.anchor.shapeId) : null
      const context = shape ? (shape.text?.split('\n')[0]?.replace(/[#*_`>]/g, '').trim() || shape.type) : t.anchor.kind === 'region' ? 'Area' : null
      return h('button', { class: `inkspace-comment-item${t.resolved ? ' is-resolved' : ''}`, type: 'button', on: { click: () => this.openThread(t.id, { focus: false }) } },
        h('div', { class: 'inkspace-message-meta' },
          h('span', { class: 'inkspace-message-avatar', style: `--avatar: ${this.colorFor(first?.authorId ?? '')}` }, initials(first?.authorName ?? '?')),
          h('strong', null, first?.authorName ?? 'Unknown'),
          h('time', null, timeAgo(first?.createdAt ?? t.createdAt)),
        ),
        h('div', { class: 'inkspace-comment-snippet' }, markdownToPlain(first?.body ?? '')),
        h('div', { class: 'inkspace-comment-foot' },
          pages.size > 1 && page ? h('span', null, pages.get(page) ?? '') : null,
          context ? h('span', null, `on ${context.slice(0, 40)}`) : null,
          t.messages.length > 1 ? h('span', null, `${t.messages.length - 1} ${t.messages.length === 2 ? 'reply' : 'replies'}`) : null,
        ),
      )
    }))
  }

  private updateBadge() {
    const open = this.editor.comments.getThreads().filter((t) => !t.resolved).length
    const btn = this.ui.el.querySelector('[data-action="comments"]') as HTMLElement | null
    if (btn) btn.dataset.badge = open ? String(open) : ''
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.scope.dispose()
    this.removeAction?.()
    this.layer.remove()
  }
}
