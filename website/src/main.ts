import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/caveat/500.css'
import '@fontsource/caveat/700.css'
import './style.css'
import { applyOps, createInkspace, lightTheme, type InkspaceInstance, type Theme } from '@inkspace/core'
import { agentOps, heroOps } from './boards'

/** inkspace's light theme, re-inked: ballpoint blue for "black", transparent paper. */
const paper: Theme = {
  ...lightTheme,
  name: 'site',
  colors: { ...lightTheme.colors, black: { solid: '#2340b0', semi: '#e4e8f6', onSolid: '#ffffff' } },
  ui: {
    ...lightTheme.ui,
    background: 'transparent',
    accent: '#2340b0',
    selection: '#2340b0',
    selectionFill: 'rgba(35, 64, 176, 0.07)',
    docFill: '#ffffff',
  },
  fonts: {
    ...lightTheme.fonts,
    sans: "'Bricolage Grotesque Variable', ui-sans-serif, system-ui, sans-serif",
    mono: "'JetBrains Mono Variable', ui-monospace, monospace",
    hand: "'Caveat', 'Patrick Hand', cursive",
  },
}

const SITE_USER = { name: 'You', color: '#2340b0' }

/**
 * The page keeps scrolling over a canvas until the visitor clicks into it;
 * after that the wheel pans and zooms the canvas, until they click outside.
 */
function wheelGate(figure: HTMLElement) {
  figure.addEventListener('wheel', (e) => {
    if (!figure.classList.contains('is-awake') && !e.ctrlKey) e.stopPropagation()
  }, { capture: true })
  figure.addEventListener('pointerdown', () => figure.classList.add('is-awake'), { capture: true })
  document.addEventListener('pointerdown', (e) => {
    if (!figure.contains(e.target as Node) && !(e.target as Element).closest?.('.inkspace-popover')) figure.classList.remove('is-awake')
  })
}

function mountHero(): InkspaceInstance {
  const el = document.getElementById('hero-board')!
  const inkspace = createInkspace(el, {
    theme: paper,
    showGrid: false,
    user: SITE_USER,
    ui: { minimap: false, menu: false, presence: false, comments: true },
  })
  const page = inkspace.editor.pageId.peek()
  // Seeded outside the undo history, so "undo" starts from the sketch.
  applyOps(inkspace.editor.store, heroOps, { pageId: page, origin: 'seed', author: { id: 'ada', name: 'Ada' } })
  fit(inkspace)
  wheelGate(el.closest('figure')!)
  return inkspace
}

function fit(inkspace: InkspaceInstance) {
  const ed = inkspace.editor
  const once = () => {
    const { w } = ed.viewportSize.peek()
    if (!w) return requestAnimationFrame(once)
    ed.zoomToFit(false)
  }
  once()
  new ResizeObserver(() => ed.zoomToFit(false)).observe(ed.root)
}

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
  const inkspace = createInkspace(el, { theme: paper, showGrid: false, user: SITE_USER, ui: false })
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

function mountCopy() {
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    const state = btn.querySelector('.copy-state')!
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy!)
        state.textContent = 'Copied'
      } catch {
        state.textContent = 'Select and copy'
      }
      setTimeout(() => (state.textContent = 'Copy'), 1600)
    })
  }
}

const playground = import.meta.env.VITE_PLAYGROUND_URL as string | undefined
// Development points the button at the local playground; the public site links the source.
if (playground) {
  const link = document.getElementById('playground')!
  link.setAttribute('href', playground)
  link.textContent = 'Open the playground'
}

;(window as unknown as { inkspace: InkspaceInstance }).inkspace = mountHero()
mountAgentDemo()
mountTabs()
mountCopy()
