/** Avatars of everyone on the document. Click one to jump to their view. */
import type { Editor } from '../editor/Editor'
import { h, initials, Scope } from './dom'

export class PresenceBar {
  readonly el: HTMLElement
  private scope = new Scope()

  constructor(editor: Editor) {
    this.el = h('div', { class: 'inkspace-presence', role: 'list', 'aria-label': 'People here' })
    this.scope.effect(() => {
      const me = editor.user.get()
      const peers = [...editor.peers.get().entries()]
      const items: HTMLElement[] = []
      const MAX = 5
      for (const [, p] of peers.slice(0, MAX)) {
        const u = p.user
        const onOtherPage = p.pageId && p.pageId !== editor.pageId.get()
        const label = `${u.name}${u.isAgent ? ' (agent)' : ''}${onOtherPage ? ' · other page' : ''}`
        const av = h('button', {
          class: `inkspace-avatar${u.isAgent ? ' is-agent' : ''}${onOtherPage ? ' is-away' : ''}`,
          type: 'button', role: 'listitem', 'aria-label': `Go to ${label}`, 'data-tip': label, style: `--avatar: ${u.color}`,
        }, u.isAgent ? '✦' : initials(u.name))
        av.onclick = () => {
          if (p.pageId && p.pageId !== editor.pageId.peek()) editor.setPage(p.pageId)
          if (p.viewport) editor.zoomToBox(p.viewport, { animate: true, padding: 0 })
          else if (p.cursor) editor.centerOn(p.cursor)
        }
        items.push(av)
      }
      if (peers.length > MAX) items.push(h('span', { class: 'inkspace-avatar is-more', role: 'listitem', 'data-tip': peers.slice(MAX).map(([, p]) => p.user.name).join(', ') }, `+${peers.length - MAX}`))
      items.push(h('span', { class: 'inkspace-avatar is-me', role: 'listitem', 'data-tip': `${me.name} (you)`, style: `--avatar: ${me.color}` }, initials(me.name)))
      this.el.replaceChildren(...items)
      this.el.hidden = peers.length === 0
    })
    // Share our viewport so others can jump to it (throttled: cameras move every frame).
    let timer: ReturnType<typeof setTimeout> | null = null
    this.scope.effect(() => {
      editor.camera.get()
      editor.viewportSize.get()
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        editor.setPresence({ viewport: editor.getViewportPageBounds() })
      }, 250)
    })
    this.scope.add(() => timer && clearTimeout(timer))
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
