import { applyOps, createInkspace, lightTheme, type InkspaceInstance, type Theme } from '@inkspace/core'
import { heroOps } from './boards'

/** inkspace's light theme, re-inked: ballpoint blue for "black", transparent paper. */
export const paper: Theme = {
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

export const SITE_USER = { name: 'You', color: '#2340b0' }

/**
 * The page keeps scrolling over a canvas until the visitor clicks into it;
 * after that the wheel pans and zooms the canvas, until they click outside.
 */
export function wheelGate(figure: HTMLElement) {
  figure.addEventListener('wheel', (e) => {
    if (!figure.classList.contains('is-awake') && !e.ctrlKey) e.stopPropagation()
  }, { capture: true })
  figure.addEventListener('pointerdown', () => figure.classList.add('is-awake'), { capture: true })
  document.addEventListener('pointerdown', (e) => {
    if (!figure.contains(e.target as Node) && !(e.target as Element).closest?.('.inkspace-popover')) figure.classList.remove('is-awake')
  })
}

export function mountHero(): InkspaceInstance {
  const el = document.getElementById('hero-board')!
  const inkspace = createInkspace(el, {
    theme: paper,
    // The playground shares this origin and saves its theme; the site always uses its own ink.
    rememberTheme: false,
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
