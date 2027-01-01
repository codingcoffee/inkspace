import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/caveat/500.css'
import '@fontsource/caveat/700.css'
import './style.css'
import './nav'
import { applyOps, createInkspace, type InkspaceInstance } from '@inkspace/core'
import { agentOps } from './boards'
import { mountCopy } from './copy'
import { mountHero, paper, SITE_USER, wheelGate } from './hero'

function mountAgentDemo() {
  const json = document.getElementById('ops-json')!
  // One operation per line (wrapping with a hanging indent), as you'd write them by hand.
  const line = (text: string, cls = '') => {
    const span = document.createElement('span')
    span.className = `json-line ${cls}`
    span.textContent = text
    return span
  }
  json.replaceChildren(
    line('{ "ops": ['),
    ...agentOps.map((op, i) => line(JSON.stringify(op).replace(/":/g, '": ').replace(/,"/g, ', "') + (i < agentOps.length - 1 ? ',' : ''), 'is-op')),
    line(']}'),
  )

  const el = document.getElementById('agent-board')!
  const figure = el.closest('figure')!
  const empty = document.getElementById('agent-empty')!
  const button = document.getElementById('apply-ops') as HTMLButtonElement
  const inkspace = createInkspace(el, { theme: paper, rememberTheme: false, showGrid: false, user: SITE_USER, ui: false })
  wheelGate(figure)

  let applied = false
  button.addEventListener('click', () => {
    const ed = inkspace.editor
    if (applied) {
      ed.deleteShapes(ed.getPageShapes().map((s) => s.id))
      applied = false
      empty.hidden = false
      button.textContent = 'Apply these ops'
      return
    }
    const result = applyOps(ed.store, agentOps, { pageId: ed.pageId.peek(), origin: 'agent:demo', meta: { source: { agent: 'demo' } } })
    if (!result.ok) {
      empty.hidden = false
      empty.textContent = `The ops were rejected: ${result.errors[0]?.message ?? 'unknown error'}`
      return
    }
    applied = true
    empty.hidden = true
    button.textContent = 'Clear the board'
    const box = ed.getPageShapes().map((sh) => ed.getShapeBounds(sh.id)!)
    const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches
    const minX = Math.min(...box.map((b) => b.x)), minY = Math.min(...box.map((b) => b.y))
    const maxX = Math.max(...box.map((b) => b.x + b.w)), maxY = Math.max(...box.map((b) => b.y + b.h))
    ed.zoomToBox({ x: minX, y: minY, w: maxX - minX, h: maxY - minY }, { animate, padding: 40, maxZoom: 1.4 })
  })
}

function mountTabs() {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const select = (tab: HTMLButtonElement, focus = false) => {
    for (const t of tabs) {
      const on = t === tab
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on
    }
    if (focus) tab.focus()
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab))
    tab.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (d) {
        e.preventDefault()
        select(tabs[(i + d + tabs.length) % tabs.length]!, true)
      } else if (e.key === 'Home') select(tabs[0]!, true)
      else if (e.key === 'End') select(tabs[tabs.length - 1]!, true)
    })
  })
}

;(window as unknown as { inkspace: InkspaceInstance }).inkspace = mountHero()
mountAgentDemo()
mountTabs()
mountCopy()
