/** Contextual style panel: edits the selection, or the next shape's style when nothing is selected. */
import type { Editor } from '../editor/Editor'
import { ALIGNS, ARROWHEADS, COLORS, DASHES, FILLS, FONTS, NODE_ICONS, ROUTES, SIZES, isBuiltinType, type AnyShape } from '../model/schema'
import { nodeIconSvg } from '../shapes/icons'
import { computed } from '../signals'
import { h, Scope } from './dom'
import { ICONS } from './icons'

const MIXED = Symbol('mixed')
type Value = unknown | typeof MIXED

const CREATION_TOOLS = new Set(['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'cylinder', 'arrow', 'line', 'draw', 'highlighter', 'text', 'sticky', 'node', 'frame'])

const FILL_ICONS: Record<string, string> = {
  none: '<svg viewBox="0 0 20 20" width="20" height="20"><rect x="4" y="4" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  semi: '<svg viewBox="0 0 20 20" width="20" height="20"><rect x="4" y="4" width="12" height="12" rx="2.5" fill="currentColor" fill-opacity=".25" stroke="currentColor" stroke-width="1.5"/></svg>',
  solid: '<svg viewBox="0 0 20 20" width="20" height="20"><rect x="4" y="4" width="12" height="12" rx="2.5" fill="currentColor" stroke="currentColor" stroke-width="1.5"/></svg>',
  pattern: '<svg viewBox="0 0 20 20" width="20" height="20"><defs><clipPath id="np-fp"><rect x="4" y="4" width="12" height="12" rx="2.5"/></clipPath></defs><g clip-path="url(#np-fp)" stroke="currentColor" stroke-width="1.2"><path d="M2 10l8-8M2 16l14-14M6 18l12-12M12 18l6-6"/></g><rect x="4" y="4" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
}
const DASH_ICONS: Record<string, string> = {
  solid: '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M3 10h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  dashed: '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M3 10h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="4 3.5"/></svg>',
  dotted: '<svg viewBox="0 0 20 20" width="20" height="20"><path d="M3 10h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0.1 4"/></svg>',
}
const ALIGN_ICONS: Record<string, string> = {
  start: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 5.5h12M4 10h8M4 14.5h10"/></svg>',
  middle: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 5.5h12M6 10h8M5 14.5h10"/></svg>',
  end: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 5.5h12M8 10h8M6 14.5h10"/></svg>',
}
const HEAD_LABELS: Record<string, string> = { none: '—', arrow: '→', triangle: '▶', dot: '●', diamond: '◆', bar: '|' }
const ROUTE_ICONS: Record<string, string> = {
  straight: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 16L16 4"/></svg>',
  curve: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 16C4 8 10 4 16 4"/></svg>',
  elbow: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16v-6h12V4"/></svg>',
}
const FONT_SAMPLE: Record<string, string> = { sans: 'var(--inkspace-font-sans)', serif: 'var(--inkspace-font-serif)', mono: 'var(--inkspace-font-mono)', hand: 'var(--inkspace-font-hand)' }

export class StylePanel {
  readonly el: HTMLElement
  private scope = new Scope()
  private lastKey = ''

  constructor(private editor: Editor) {
    this.el = h('div', { class: 'inkspace-style-panel inkspace-panel', role: 'region', 'aria-label': 'Style' })
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation())
    const state = computed(() => this.computeState())
    this.scope.effect(() => {
      const s = state.get()
      if (!s) {
        this.el.hidden = true
        this.lastKey = ''
        return
      }
      const key = JSON.stringify(s, (_k, v) => (v === MIXED ? '\u0000mixed' : v))
      if (key === this.lastKey && !this.el.hidden) return
      this.lastKey = key
      this.el.hidden = false
      this.render(s)
    })
  }

  private computeState() {
    const ed = this.editor
    ed.docVersion.get()
    if (ed.readOnly.get()) return null
    const ids = ed.selectedIds.get()
    const tool = ed.tool.get()
    const editing = ed.editingId.get()
    let shapes: AnyShape[] = []
    const collect = (id: string) => {
      const s = ed.getShape(id)
      if (!s) return
      if (s.type === 'group') ed.store.getChildren(id).forEach(collect)
      else shapes.push(s)
    }
    ids.forEach(collect)
    const values: Record<string, Value> = {}
    let types: string[]
    if (shapes.length) {
      types = [...new Set(shapes.map((s) => s.type))]
      for (const s of shapes) {
        for (const [k, v] of Object.entries(s.props)) {
          if (!(k in values)) values[k] = v
          else if (values[k] !== v) values[k] = MIXED
        }
      }
    } else if (CREATION_TOOLS.has(tool) && isBuiltinType(tool === 'line' ? 'arrow' : tool === 'highlighter' ? 'draw' : tool)) {
      const type = tool === 'line' ? 'arrow' : tool === 'highlighter' ? 'draw' : tool
      types = [type]
      Object.assign(values, ed.store.normalizeShape({ type }).props, ed.stylesFor(type))
      if (tool === 'line') values.endHead = 'none'
    } else return null
    // Only expose style props (not geometry like points/start/end).
    const pick = ['color', 'fill', 'dash', 'size', 'font', 'align', 'style', 'route', 'startHead', 'endHead', 'icon']
    const out: Record<string, Value> = {}
    for (const k of pick) if (k in values) out[k] = values[k]
    if (types.every((t) => t === 'sticky')) out.stickyPalette = true
    if (types.every((t) => t === 'frame' || t === 'doc')) delete out.color
    return { values: out, types, count: ids.length, editing: !!editing, selection: shapes.length > 0 }
  }

  private render(s: NonNullable<ReturnType<StylePanel['computeState']>>) {
    const v = s.values
    const sections: HTMLElement[] = []
    const set = (prop: string, value: unknown) => {
      this.editor.mark()
      this.editor.setStyle(prop, value)
    }
    if ('color' in v) {
      const sticky = !!v.stickyPalette
      sections.push(
        h('div', { class: 'inkspace-swatches', role: 'radiogroup', 'aria-label': 'Color' },
          COLORS.filter((c) => !(sticky && (c === 'black' || c === 'white' || c === 'grey'))).map((c) =>
            h('button', {
              class: `inkspace-swatch${v.color === c ? ' is-active' : ''}`,
              type: 'button', role: 'radio', 'aria-checked': String(v.color === c), 'aria-label': c, 'data-tip': c,
              style: `--swatch: var(--inkspace-${c}${sticky ? '-semi' : ''})`,
              on: { click: () => set('color', c) },
            }),
          ),
        ),
      )
    }
    const seg = (prop: string, options: readonly string[], label: string, render: (o: string) => string, cls = '') =>
      h('div', { class: `inkspace-seg ${cls}`, role: 'radiogroup', 'aria-label': label },
        options.map((o) =>
          h('button', {
            class: `inkspace-btn${v[prop] === o ? ' is-active' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(v[prop] === o),
            'aria-label': `${label}: ${o}`, 'data-tip': `${label}: ${o}`, html: render(o), on: { click: () => set(prop, o) },
          }),
        ),
      )
    const row = (label: string, ...els: HTMLElement[]) => h('div', { class: 'inkspace-style-row' }, h('span', { class: 'inkspace-style-label' }, label), ...els)
    if ('fill' in v) sections.push(row('Fill', seg('fill', FILLS, 'Fill', (o) => FILL_ICONS[o]!)))
    if ('dash' in v) sections.push(row('Stroke', seg('dash', DASHES, 'Stroke', (o) => DASH_ICONS[o]!)))
    if ('size' in v) sections.push(row('Size', seg('size', SIZES, 'Size', (o) => `<span class="inkspace-txt">${o.toUpperCase()}</span>`)))
    if ('font' in v) sections.push(row('Font', seg('font', FONTS, 'Font', (o) => `<span class="inkspace-txt" style="font-family:${FONT_SAMPLE[o]}">Aa</span>`)))
    if ('align' in v) sections.push(row('Align', seg('align', ALIGNS, 'Align', (o) => ALIGN_ICONS[o]!)))
    if ('route' in v) sections.push(row('Route', seg('route', ROUTES, 'Route', (o) => ROUTE_ICONS[o]!)))
    if ('startHead' in v) {
      const heads = (prop: string, label: string) =>
        h('select', { class: 'inkspace-select', 'aria-label': label, on: { change: (e) => set(prop, (e.target as HTMLSelectElement).value) } },
          v[prop] === MIXED ? h('option', { value: '', selected: true, disabled: true }, 'Mixed') : null,
          ARROWHEADS.map((a) => h('option', { value: a, selected: v[prop] === a }, `${HEAD_LABELS[a]}  ${a}`)),
        )
      sections.push(row('Ends', heads('startHead', 'Start'), heads('endHead', 'End')))
    }
    if ('style' in v) {
      sections.push(row('Style', seg('style', ['clean', 'sketch'], 'Style', (o) => `<span class="inkspace-txt">${o === 'clean' ? 'Clean' : 'Sketch'}</span>`, 'inkspace-seg-wide')))
    }
    if ('icon' in v) {
      sections.push(
        h('div', { class: 'inkspace-icon-grid', role: 'radiogroup', 'aria-label': 'Icon' },
          NODE_ICONS.map((i) =>
            h('button', { class: `inkspace-btn${v.icon === i ? ' is-active' : ''}`, type: 'button', role: 'radio', 'aria-label': i, 'data-tip': i, html: nodeIconSvg(i, 18), on: { click: () => set('icon', i) } }),
          ),
        ),
      )
    }
    if (s.selection) sections.push(this.actions(s.count))
    this.el.replaceChildren(...sections)
  }

  private actions(count: number) {
    const ed = this.editor
    const btn = (icon: string, label: string, fn: () => void) =>
      h('button', { class: 'inkspace-btn', type: 'button', 'aria-label': label, 'data-tip': label, html: icon, on: { click: () => { ed.mark(); fn(); ed.root.focus() } } })
    const ids = ed.selectedIds.peek()
    const locked = ids.some((id) => ed.getShape(id)?.locked)
    const isGroup = ids.length === 1 && ed.getShape(ids[0]!)?.type === 'group'
    const rows: HTMLElement[] = []
    if (count >= 2) {
      rows.push(
        h('div', { class: 'inkspace-actions' },
          btn(ICONS.alignLeft, 'Align left', () => ed.align('left')),
          btn(ICONS.alignCenterH, 'Align center', () => ed.align('center-h')),
          btn(ICONS.alignRight, 'Align right', () => ed.align('right')),
          btn(ICONS.alignTop, 'Align top', () => ed.align('top')),
          btn(ICONS.alignCenterV, 'Align middle', () => ed.align('center-v')),
          btn(ICONS.alignBottom, 'Align bottom', () => ed.align('bottom')),
          count >= 3 ? btn(ICONS.distributeH, 'Distribute horizontally', () => ed.distribute('h')) : null,
          count >= 3 ? btn(ICONS.distributeV, 'Distribute vertically', () => ed.distribute('v')) : null,
          btn(ICONS.layout, 'Auto-layout · ⇧L', () => ed.agent.layout(ids, { algorithm: 'layered', direction: 'TB' })),
        ),
      )
    }
    rows.push(
      h('div', { class: 'inkspace-actions' },
        btn(ICONS.front, 'Bring to front · ⌘]', () => ed.bringToFront()),
        btn(ICONS.back, 'Send to back · ⌘[', () => ed.sendToBack()),
        count >= 2 ? btn(ICONS.group, 'Group · ⌘G', () => ed.group()) : isGroup ? btn(ICONS.group, 'Ungroup · ⇧⌘G', () => ed.ungroup()) : null,
        btn(ICONS.duplicate, 'Duplicate · ⌘D', () => ed.duplicate()),
        btn(locked ? ICONS.unlock : ICONS.lock, locked ? 'Unlock · ⇧⌘L' : 'Lock · ⇧⌘L', () => ed.toggleLock()),
        btn(ICONS.trash, 'Delete · ⌫', () => ed.deleteShapes()),
      ),
    )
    return h('div', { class: 'inkspace-style-actions' }, rows)
  }

  destroy() {
    this.scope.dispose()
    this.el.remove()
  }
}
