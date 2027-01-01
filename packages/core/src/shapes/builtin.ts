/**
 * Built-in shape utils: geo shapes, text, sticky, doc, arrow, draw, frame,
 * image, node, embed and group.
 */
import { boxFromPoints, expandBox, type Box } from '../geometry/box'
import { routeArrow } from '../geometry/shape-geometry'
import type { Vec } from '../geometry/vec'
import { highlightBlocks, highlightHtml } from '../markdown/code'
import { escapeHtml, joinSoftBreaks, markdownToPlain, renderMarkdown, safeUrl } from '../markdown/render'
import type { AnyShape, Color, GeoType, Size } from '../model/schema'
import type { ShapePatch } from '../model/store'
import { nodeIconSvg } from './icons'
import { arrowheadInset, arrowheadPath, dashArray, freehandPath, geoPaths, smoothOpenPath, sketchLine, type StrokePoint } from './paths'
import { ARROW_LABEL_SIZE, colorVar, FONT_FAMILY, FONT_SIZE, onSolidVar, semiVar, STICKY_FONT_SIZE, STROKE_WIDTH } from './styles'
import type { ExportContext, ResizeInfo, ShapeUtil } from './types'
import { seededRandom } from '../utils/misc'

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg'
export const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}
export const div = (cls: string) => {
  const el = document.createElement('div')
  el.className = cls
  return el
}
const setAttrs = (el: Element, attrs: Record<string, string | number | null>) => {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null) el.removeAttribute(k)
    else if (el.getAttribute(k) !== String(v)) el.setAttribute(k, String(v))
  }
}
const q = <T extends Element = HTMLElement>(el: Element, sel: string) => el.querySelector(sel) as T

const renderedText = new WeakMap<Element, string>()
/**
 * Render a shape's markdown into its element, skipping work when unchanged.
 * `file`: follow GitHub's .md file rules, where a single line break joins the
 * lines (doc cards and stickies). Labels and text shapes keep every line break.
 */
export function setMarkdown(el: HTMLElement, text: string, file = false) {
  // The markdown editor owns the element while editing.
  if (el.classList.contains('is-editing')) return
  if (renderedText.get(el) === text) return
  renderedText.set(el, text)
  el.innerHTML = text ? renderMarkdown(text, { interactiveTasks: true, breaks: !file }) : ''
  highlightBlocks(el)
}

/** Forget cached markdown so the next setMarkdown re-renders (after editing ends). */
export function invalidateMarkdown(el: HTMLElement) {
  renderedText.delete(el)
}

const labelAlign = { start: 'flex-start', middle: 'center', end: 'flex-end' } as const
const textAlign = { start: 'left', middle: 'center', end: 'right' } as const

function fillFor(fill: string, color: Color): string {
  if (fill === 'solid') return colorVar(color)
  if (fill === 'semi' || fill === 'pattern') return semiVar(color)
  return 'none'
}

// ---------------------------------------------------------------------------
// SVG export helpers
// ---------------------------------------------------------------------------

const xml = (s: string) => escapeHtml(s)

/** Word-wrapped <text> for exports. */
function svgTextBlock(
  text: string,
  box: Box,
  o: { size: number; family: string; color: string; align: 'start' | 'middle' | 'end'; valign: 'start' | 'middle' | 'end'; pad?: number; weight?: number },
): string {
  const plain = markdownToPlain(text)
  if (!plain.trim()) return ''
  const pad = o.pad ?? 8
  const maxW = Math.max(10, box.w - pad * 2)
  const charW = o.size * 0.56
  const lines: string[] = []
  for (const para of plain.split('\n')) {
    const words = para.split(/(\s+)/)
    let line = ''
    for (const w of words) {
      if ((line + w).length * charW > maxW && line.trim()) {
        lines.push(line.trimEnd())
        line = w.trimStart()
      } else line += w
    }
    lines.push(line)
  }
  const lh = o.size * 1.35
  const total = lines.length * lh
  const top = o.valign === 'start' ? box.y + pad : o.valign === 'end' ? box.y + box.h - pad - total : box.y + (box.h - total) / 2
  const x = o.align === 'start' ? box.x + pad : o.align === 'end' ? box.x + box.w - pad : box.x + box.w / 2
  const anchor = o.align === 'start' ? 'start' : o.align === 'end' ? 'end' : 'middle'
  const spans = lines.map((l, i) => `<tspan x="${x}" y="${top + lh * (i + 0.78)}">${xml(l)}</tspan>`).join('')
  return `<text font-family="${xml(o.family)}" font-size="${o.size}" fill="${o.color}" text-anchor="${anchor}"${o.weight ? ` font-weight="${o.weight}"` : ''}>${spans}</text>`
}

const exportFont = (ctx: ExportContext, font: keyof typeof FONT_FAMILY) => ctx.theme.fonts[font]

function strokeAttrs(ctx: ExportContext, color: Color, size: Size, dash: string) {
  const sw = STROKE_WIDTH[size]
  const da = dashArray(dash as any, sw)
  return `stroke="${ctx.color(color)}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${da ? ` stroke-dasharray="${da}"` : ''}`
}

function patternDef(id: string, color: string, sw: number) {
  const s = Math.max(8, sw * 3)
  return `<pattern id="${id}" width="${s}" height="${s}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${s}" stroke="${color}" stroke-width="${Math.max(1, sw * 0.5)}" opacity="0.55"/></pattern>`
}

// ---------------------------------------------------------------------------
// Geo shapes
// ---------------------------------------------------------------------------

function geoUtil(type: GeoType): ShapeUtil {
  return {
    type,
    mount(el, shape) {
      const s = svg('svg', { class: 'inkspace-geo', overflow: 'visible' })
      const defs = svg('defs')
      s.append(defs, svg('path', { class: 'inkspace-fill' }), svg('path', { class: 'inkspace-hatch' }), svg('path', { class: 'inkspace-stroke' }), svg('path', { class: 'inkspace-detail' }))
      el.append(s, div('inkspace-label'))
      void shape
    },
    update(el, shape, prev) {
      const p = shape.props
      const sw = STROKE_WIDTH[p.size as Size]
      const s = q<SVGSVGElement>(el, 'svg')
      if (!prev || prev.w !== shape.w || prev.h !== shape.h || JSON.stringify(prev.props) !== JSON.stringify(p)) {
        setAttrs(s, { width: shape.w, height: shape.h })
        const paths = geoPaths(type, shape.w, shape.h, p.style, shape.id, sw)
        const fill = s.children[1] as SVGPathElement
        setAttrs(fill, { d: paths.fill, fill: fillFor(p.fill, p.color) })
        const hatch = s.children[2] as SVGPathElement
        if (p.fill === 'pattern') {
          const pid = `inkspace-hatch-${shape.id.replace(/\W/g, '')}`
          const defs = s.children[0]!
          defs.innerHTML = `<pattern id="${pid}" width="${sw * 3 + 6}" height="${sw * 3 + 6}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${sw * 3 + 6}" stroke="${colorVar(p.color)}" stroke-width="${Math.max(1.25, sw * 0.5)}" opacity=".5"/></pattern>`
          setAttrs(hatch, { d: paths.fill, fill: `url(#${pid})` })
        } else setAttrs(hatch, { d: '' })
        const stroke = s.children[3] as SVGPathElement
        setAttrs(stroke, {
          d: paths.stroke, fill: 'none', stroke: colorVar(p.color), 'stroke-width': sw,
          'stroke-dasharray': dashArray(p.dash, sw), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        })
        setAttrs(s.children[4]!, { d: paths.detail ?? '', fill: 'none', stroke: colorVar(p.color), 'stroke-width': sw, 'stroke-dasharray': dashArray(p.dash, sw) })
      }
      const label = q(el, '.inkspace-label')
      const st = label.style
      st.fontSize = `${FONT_SIZE[p.size as Size]}px`
      st.fontFamily = FONT_FAMILY[p.font as keyof typeof FONT_FAMILY]
      st.justifyContent = labelAlign[p.valign as keyof typeof labelAlign]
      st.textAlign = textAlign[p.align as keyof typeof textAlign]
      st.color = p.fill === 'solid' ? onSolidVar(p.color) : 'var(--inkspace-text)'
      if (type === 'cylinder') st.paddingTop = `${Math.min(shape.h / 6, shape.w / 4) * 2}px`
      if (type === 'triangle') st.paddingTop = `${shape.h * 0.35}px`
      setMarkdown(label, shape.text)
    },
    getTextHost: (el) => q(el, '.inkspace-label'),
    canEditText: () => true,
    toSvg(shape, ctx) {
      const p = shape.props
      const sw = STROKE_WIDTH[p.size as Size]
      const paths = geoPaths(type, shape.w, shape.h, p.style, shape.id, sw)
      let out = ''
      if (p.fill !== 'none') out += `<path d="${paths.fill}" fill="${p.fill === 'solid' ? ctx.color(p.color) : ctx.semi(p.color)}"/>`
      if (p.fill === 'pattern') {
        const id = ctx.uid()
        out += `<defs>${patternDef(id, ctx.color(p.color), sw)}</defs><path d="${paths.fill}" fill="url(#${id})"/>`
      }
      out += `<path d="${paths.stroke}" fill="none" ${strokeAttrs(ctx, p.color, p.size, p.dash)}/>`
      if (paths.detail) out += `<path d="${paths.detail}" fill="none" ${strokeAttrs(ctx, p.color, p.size, p.dash)}/>`
      out += svgTextBlock(shape.text, { x: 0, y: type === 'cylinder' ? Math.min(shape.h / 6, shape.w / 4) * 2 : 0, w: shape.w, h: shape.h }, {
        size: FONT_SIZE[p.size as Size], family: exportFont(ctx, p.font), color: p.fill === 'solid' ? ctx.onSolid(p.color) : ctx.theme.ui.text,
        align: p.align, valign: p.valign, pad: 12,
      })
      return out
    },
  }
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const textUtil: ShapeUtil = {
  type: 'text',
  mount(el) {
    el.append(div('inkspace-text inkspace-prose'))
  },
  update(el, shape) {
    const p = shape.props
    const t = q(el, '.inkspace-text')
    t.style.fontSize = `${FONT_SIZE[p.size as Size]}px`
    t.style.fontFamily = FONT_FAMILY[p.font as keyof typeof FONT_FAMILY]
    t.style.color = p.color === 'black' ? 'var(--inkspace-text)' : colorVar(p.color)
    t.style.textAlign = textAlign[p.align as keyof typeof textAlign]
    el.toggleAttribute('data-autosize', !!p.autoSize)
    setMarkdown(t, shape.text)
  },
  getTextHost: (el) => q(el, '.inkspace-text'),
  canEditText: () => true,
  canBind: () => true,
  onResize(shape, info) {
    // Dragging a side handle switches to fixed width (wrapping); corners scale the font.
    const patch: ShapePatch = { x: info.box.x, y: info.box.y, w: info.box.w, h: info.box.h }
    if (info.handle === 'left' || info.handle === 'right') patch.props = { autoSize: false }
    void shape
    return patch
  },
  toSvg(shape, ctx) {
    const p = shape.props
    return svgTextBlock(shape.text, { x: 0, y: 0, w: shape.w, h: shape.h }, {
      size: FONT_SIZE[p.size as Size], family: exportFont(ctx, p.font), color: p.color === 'black' ? ctx.theme.ui.text : ctx.color(p.color),
      align: p.align, valign: 'start', pad: 2,
    })
  },
  minSize: { w: 20, h: 20 },
}

// ---------------------------------------------------------------------------
// Sticky
// ---------------------------------------------------------------------------

/** Size of the folded-over corner, in page units (kept in sync with .inkspace-sticky in styles.css.ts). */
const STICKY_FOLD = 22

const stickyUtil: ShapeUtil = {
  type: 'sticky',
  mount(el) {
    // Paper (clipped at the folded corner), the fold itself, a shadow and a pushpin, all plain CSS.
    const note = div('inkspace-sticky')
    note.append(div('inkspace-sticky-shadow'), div('inkspace-sticky-paper'), div('inkspace-sticky-fold'), div('inkspace-sticky-pin'), div('inkspace-sticky-text inkspace-prose'))
    el.append(note)
  },
  update(el, shape) {
    const p = shape.props
    const note = q(el, '.inkspace-sticky')
    note.style.setProperty('--sticky-bg', p.color === 'white' ? 'var(--inkspace-doc-fill)' : semiVar(p.color))
    note.style.setProperty('--sticky-accent', colorVar(p.color))
    // A red pin disappears on a red note.
    note.style.setProperty('--sticky-pin', p.color === 'red' || p.color === 'pink' ? 'var(--inkspace-blue)' : 'var(--inkspace-red)')
    const t = q(el, '.inkspace-sticky-text')
    t.style.fontSize = `${STICKY_FONT_SIZE[p.size as Size]}px`
    t.style.fontFamily = FONT_FAMILY[p.font as keyof typeof FONT_FAMILY]
    t.style.textAlign = textAlign[p.align as keyof typeof textAlign]
    setMarkdown(t, shape.text, true)
  },
  getTextHost: (el) => q(el, '.inkspace-sticky-text'),
  canEditText: () => true,
  toSvg(shape, ctx) {
    const p = shape.props
    const bg = p.color === 'white' ? ctx.theme.ui.docFill : ctx.semi(p.color)
    const f = Math.min(STICKY_FOLD, shape.w / 3, shape.h / 3)
    const { w, h } = shape
    const pin = ctx.color(p.color === 'red' || p.color === 'pink' ? 'blue' : 'red')
    return `<path d="M0 0H${w}V${h - f}L${w - f} ${h}H0Z" fill="${bg}"/>` +
      `<path d="M${w} ${h - f}L${w - f} ${h - f}L${w - f} ${h}Z" fill="${bg}"/><path d="M${w} ${h - f}L${w - f} ${h - f}L${w - f} ${h}Z" fill="#000" fill-opacity=".12"/>` +
      `<circle cx="${w / 2}" cy="7" r="6.5" fill="${pin}"/><circle cx="${w / 2 - 2}" cy="5" r="2" fill="#fff" fill-opacity=".55"/>` +
      svgTextBlock(joinSoftBreaks(shape.text), { x: 0, y: 0, w: shape.w, h: shape.h }, {
        size: STICKY_FONT_SIZE[p.size as Size], family: exportFont(ctx, p.font), color: ctx.theme.ui.text, align: p.align, valign: 'start', pad: 18,
      })
  },
  minSize: { w: 60, h: 60 },
}

// ---------------------------------------------------------------------------
// Doc card
// ---------------------------------------------------------------------------

const docUtil: ShapeUtil = {
  type: 'doc',
  mount(el) {
    const card = div('inkspace-doc')
    card.append(div('inkspace-doc-body inkspace-prose'))
    el.append(card)
  },
  update(el, shape) {
    const card = q(el, '.inkspace-doc')
    const color = shape.props.color as Color
    card.style.setProperty('--doc-accent', color === 'white' || color === 'black' ? 'transparent' : colorVar(color))
    // Docs made before they had a font keep the UI's sans.
    card.style.fontFamily = FONT_FAMILY[shape.props.font as keyof typeof FONT_FAMILY] ?? ''
    const body = q(el, '.inkspace-doc-body')
    setMarkdown(body, shape.text, true)
    body.classList.toggle('is-empty', !shape.text.trim())
  },
  getTextHost: (el) => q(el, '.inkspace-doc-body'),
  canEditText: () => true,
  toSvg(shape, ctx) {
    const html = highlightHtml(renderMarkdown(shape.text))
    return `<rect width="${shape.w}" height="${shape.h}" rx="12" fill="${ctx.theme.ui.docFill}" stroke="${ctx.theme.ui.panelBorder}"/>` +
      `<foreignObject x="0" y="0" width="${shape.w}" height="${shape.h}"><div xmlns="http://www.w3.org/1999/xhtml" class="inkspace-export-doc" style="padding:20px 24px;font:15px/1.6 ${xml(ctx.theme.fonts[(shape.props.font as keyof typeof FONT_FAMILY) ?? 'sans'] ?? ctx.theme.fonts.sans)};color:${ctx.theme.ui.text};overflow:hidden;height:100%;box-sizing:border-box">${html}</div></foreignObject>`
  },
  minSize: { w: 160, h: 80 },
}

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

const frameUtil: ShapeUtil = {
  type: 'frame',
  mount(el) {
    el.append(div('inkspace-frame'), div('inkspace-frame-title'))
  },
  update(el, shape, _prev, ctx) {
    const title = q(el, '.inkspace-frame-title')
    const name = shape.props.name || 'Frame'
    if (title.textContent !== name) title.textContent = name
    // Keep the title a constant size on screen.
    title.style.fontSize = `${12.5 / ctx.zoom}px`
    title.style.transform = `translateY(-100%) translateY(${-4 / ctx.zoom}px)`
    const frame = q(el, '.inkspace-frame')
    frame.style.setProperty('--frame-color', shape.props.color === 'grey' ? 'var(--inkspace-panel-border)' : colorVar(shape.props.color))
  },
  canBind: () => true,
  isFilled: () => false,
  toSvg(shape, ctx) {
    return `<rect width="${shape.w}" height="${shape.h}" rx="8" fill="${ctx.theme.ui.frameFill}" stroke="${ctx.theme.ui.panelBorder}"/>` +
      `<text x="2" y="-8" font-family="${xml(ctx.theme.fonts.sans)}" font-size="13" fill="${ctx.theme.ui.muted}">${xml(shape.props.name ?? '')}</text>`
  },
  minSize: { w: 80, h: 60 },
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------

const imageUtil: ShapeUtil = {
  type: 'image',
  mount(el) {
    const img = document.createElement('img')
    img.className = 'inkspace-image'
    img.draggable = false
    img.decoding = 'async'
    el.append(img)
  },
  update(el, shape) {
    const img = q<HTMLImageElement>(el, 'img')
    const src = shape.props.src ? safeUrl(shape.props.src, 'image') : ''
    if (img.getAttribute('src') !== src) img.setAttribute('src', src)
    img.alt = shape.props.alt ?? ''
  },
  lockAspect: () => true,
  toSvg(shape) {
    const src = safeUrl(shape.props.src ?? '', 'image')
    return `<image href="${xml(src)}" width="${shape.w}" height="${shape.h}" preserveAspectRatio="xMidYMid slice"/>`
  },
}

// ---------------------------------------------------------------------------
// Infra node
// ---------------------------------------------------------------------------

const nodeUtil: ShapeUtil = {
  type: 'node',
  mount(el) {
    const box = div('inkspace-node')
    box.append(div('inkspace-node-icon'), div('inkspace-node-label inkspace-label'))
    el.append(box)
  },
  update(el, shape, prev) {
    const p = shape.props
    const icon = q(el, '.inkspace-node-icon')
    if (!prev || prev.props.icon !== p.icon) icon.innerHTML = nodeIconSvg(p.icon, 24, 1.6)
    const size = Math.max(24, Math.min(shape.w, shape.h) * 0.56)
    icon.style.width = icon.style.height = `${size}px`
    icon.style.color = p.fill === 'solid' ? onSolidVar(p.color) : colorVar(p.color)
    icon.style.background = p.fill === 'none' ? 'transparent' : p.fill === 'solid' ? colorVar(p.color) : semiVar(p.color)
    icon.style.borderColor = colorVar(p.color)
    icon.style.borderStyle = p.dash === 'dashed' ? 'dashed' : 'solid'
    icon.classList.toggle('is-sketch', p.style === 'sketch')
    const label = q(el, '.inkspace-node-label')
    label.style.fontSize = `${Math.round(FONT_SIZE[p.size as Size] * 0.8)}px`
    label.style.fontFamily = FONT_FAMILY[p.font as keyof typeof FONT_FAMILY]
    setMarkdown(label, shape.text)
  },
  getTextHost: (el) => q(el, '.inkspace-node-label'),
  canEditText: () => true,
  toSvg(shape, ctx) {
    const p = shape.props
    const size = Math.max(24, Math.min(shape.w, shape.h) * 0.56)
    const x = (shape.w - size) / 2
    const bg = p.fill === 'none' ? 'none' : p.fill === 'solid' ? ctx.color(p.color) : ctx.semi(p.color)
    const fg = p.fill === 'solid' ? ctx.onSolid(p.color) : ctx.color(p.color)
    const icon = nodeIconSvg(p.icon, size * 0.55, 1.6).replace('stroke="currentColor"', `stroke="${fg}"`).replace('<svg ', `<svg x="${x + size * 0.225}" y="${size * 0.225}" `)
    return `<rect x="${x}" y="0" width="${size}" height="${size}" rx="${size * 0.22}" fill="${bg}" stroke="${ctx.color(p.color)}" stroke-width="1.5"/>${icon}` +
      svgTextBlock(shape.text, { x: -20, y: size + 4, w: shape.w + 40, h: Math.max(20, shape.h - size - 4) }, {
        size: Math.round(FONT_SIZE[p.size as Size] * 0.8), family: exportFont(ctx, p.font), color: ctx.theme.ui.text, align: 'middle', valign: 'start', pad: 2,
      })
  },
  minSize: { w: 48, h: 48 },
}

// ---------------------------------------------------------------------------
// Embed
// ---------------------------------------------------------------------------

const embedUtil: ShapeUtil = {
  type: 'embed',
  mount(el) {
    const wrap = div('inkspace-embed')
    const frame = document.createElement('iframe')
    // No allow-same-origin: embedded pages can never touch the host page.
    frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-forms allow-presentation')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.setAttribute('loading', 'lazy')
    wrap.append(frame, div('inkspace-embed-shield'))
    el.append(wrap)
  },
  update(el, shape, _prev, ctx) {
    const frame = q<HTMLIFrameElement>(el, 'iframe')
    const url = /^https:\/\//.test(shape.props.url ?? '') ? shape.props.url : 'about:blank'
    if (frame.getAttribute('src') !== url) frame.setAttribute('src', url)
    el.classList.toggle('is-interactive', ctx.editing)
  },
  toSvg(shape, ctx) {
    return `<rect width="${shape.w}" height="${shape.h}" rx="8" fill="${ctx.theme.ui.panel}" stroke="${ctx.theme.ui.panelBorder}"/>` +
      svgTextBlock(shape.props.url ?? '', { x: 0, y: 0, w: shape.w, h: shape.h }, { size: 13, family: ctx.theme.fonts.sans, color: ctx.theme.ui.muted, align: 'middle', valign: 'middle' })
  },
}

// ---------------------------------------------------------------------------
// Group
// ---------------------------------------------------------------------------

const groupUtil: ShapeUtil = {
  type: 'group',
  mount() {},
  update() {},
  getBox: (shape, editor) => editor.getShapeBounds(shape.id) ?? shape,
  canBind: () => false,
  canRotate: () => false,
  toSvg: () => '',
}

// ---------------------------------------------------------------------------
// Draw
// ---------------------------------------------------------------------------

export function drawStrokePoints(shape: AnyShape): StrokePoint[] {
  const raw: number[] = shape.props.points ?? []
  const pts: StrokePoint[] = []
  for (let i = 0; i + 2 < raw.length + 1; i += 3) pts.push({ x: raw[i]!, y: raw[i + 1]!, p: raw[i + 2] ?? -1 })
  return pts
}

function drawPathFor(shape: AnyShape): string {
  const p = shape.props
  const pts = drawStrokePoints(shape)
  const size = STROKE_WIDTH[p.size as Size] * (p.highlighter ? 4.5 : 1.6)
  const pen = pts.some((pt) => pt.p >= 0 && pt.p !== 0.5)
  if (p.dash !== 'solid' || p.highlighter) {
    // Constant-width centreline, stroked.
    return smoothOpenPath(pts)
  }
  return freehandPath(pts, { size, simulatePressure: !pen, taperEnd: !!shape.meta?.complete || p.closed })
}

const drawUtil: ShapeUtil = {
  type: 'draw',
  mount(el) {
    const s = svg('svg', { class: 'inkspace-draw', overflow: 'visible' })
    s.append(svg('path', { class: 'inkspace-draw-fill' }), svg('path', { class: 'inkspace-draw-stroke' }))
    el.append(s)
  },
  update(el, shape, prev) {
    const p = shape.props
    const s = q<SVGSVGElement>(el, 'svg')
    if (prev && prev.props === shape.props && prev.w === shape.w && prev.h === shape.h) return
    setAttrs(s, { width: Math.max(1, shape.w), height: Math.max(1, shape.h) })
    const d = drawPathFor(shape)
    const fillPath = s.children[0] as SVGPathElement
    const strokePath = s.children[1] as SVGPathElement
    const sw = STROKE_WIDTH[p.size as Size]
    if (p.closed && p.fill !== 'none') {
      setAttrs(fillPath, { d: smoothOpenPath(drawStrokePoints(shape)) + 'Z', fill: fillFor(p.fill, p.color) })
    } else setAttrs(fillPath, { d: '' })
    if (p.dash !== 'solid' || p.highlighter) {
      setAttrs(strokePath, {
        d, fill: 'none', stroke: p.highlighter ? colorVar(p.color === 'black' ? 'yellow' : p.color) : colorVar(p.color),
        'stroke-width': p.highlighter ? sw * 4.5 : sw * 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        'stroke-dasharray': p.highlighter ? null : dashArray(p.dash, sw * 1.6), opacity: p.highlighter ? 0.45 : 1,
      })
    } else setAttrs(strokePath, { d, fill: colorVar(p.color), stroke: 'none', 'stroke-dasharray': null, opacity: 1 })
  },
  canBind: () => false,
  canEditText: () => false,
  onResize(shape, info) {
    const sx = info.initial.w ? info.box.w / info.initial.w : 1
    const sy = info.initial.h ? info.box.h / info.initial.h : 1
    const raw: number[] = info.initial.props.points
    const points = raw.map((v, i) => (i % 3 === 0 ? v * sx : i % 3 === 1 ? v * sy : v))
    void shape
    return { x: info.box.x, y: info.box.y, w: info.box.w, h: info.box.h, props: { points } }
  },
  toSvg(shape, ctx) {
    const p = shape.props
    const d = drawPathFor(shape)
    const sw = STROKE_WIDTH[p.size as Size]
    if (p.dash !== 'solid' || p.highlighter) {
      return `<path d="${d}" fill="none" stroke="${ctx.color(p.highlighter && p.color === 'black' ? 'yellow' : p.color)}" stroke-width="${p.highlighter ? sw * 4.5 : sw * 1.6}" stroke-linecap="round" stroke-linejoin="round"${p.highlighter ? ' opacity="0.45"' : ''}${!p.highlighter && dashArray(p.dash, sw * 1.6) ? ` stroke-dasharray="${dashArray(p.dash, sw * 1.6)}"` : ''}/>`
    }
    return `<path d="${d}" fill="${ctx.color(p.color)}"/>`
  },
  minSize: { w: 1, h: 1 },
}

// ---------------------------------------------------------------------------
// Arrow
// ---------------------------------------------------------------------------

const ARROW_PAD = 48

function arrowGeometry(shape: AnyShape, lookup: Parameters<typeof routeArrow>[1]) {
  const p = shape.props
  const route = routeArrow(shape, lookup)
  const sw = STROKE_WIDTH[p.size as Size]
  // Pull line ends back under filled heads.
  const insetS = arrowheadInset(p.startHead, sw)
  const insetE = arrowheadInset(p.endHead, sw)
  const pull = (pt: Vec, dir: Vec, d: number) => ({ x: pt.x - dir.x * d, y: pt.y - dir.y * d })
  const start = pull(route.start, route.startDir, insetS)
  const end = pull(route.end, route.endDir, insetE)
  let d: string
  if (route.elbow) {
    const pts = [start, ...route.elbow.slice(1, -1), end]
    d = `M${pts.map((pt) => `${pt.x},${pt.y}`).join('L')}`
  } else if (route.curve) {
    const last = route.curve.length - 1
    d = `M${start.x},${start.y}` + route.curve.map(([, a, b, to], i) => `C${a.x},${a.y} ${b.x},${b.y} ${i === last ? `${end.x},${end.y}` : `${to.x},${to.y}`}`).join('')
  } else if (route.control) d = `M${start.x},${start.y}Q${route.control.x},${route.control.y} ${end.x},${end.y}`
  else d = `M${start.x},${start.y}L${end.x},${end.y}`
  if (p.style === 'sketch' && !route.elbow && !route.control && !route.curve) {
    const rand = seededRandom(shape.id)
    d = sketchLine(start, end, rand, 1.5 + sw * 0.3) + sketchLine(start, end, rand, 1 + sw * 0.2)
  }
  const heads = [
    arrowheadPath(p.startHead, route.start, route.startDir, sw),
    arrowheadPath(p.endHead, route.end, route.endDir, sw),
  ].filter(Boolean) as { d: string; fill: boolean }[]
  return { route, d, heads, sw }
}

const arrowUtil: ShapeUtil = {
  type: 'arrow',
  mount(el) {
    const s = svg('svg', { class: 'inkspace-arrow', overflow: 'visible' })
    const g = svg('g')
    g.append(svg('path', { class: 'inkspace-arrow-line' }), svg('path', { class: 'inkspace-arrow-heads-fill' }), svg('path', { class: 'inkspace-arrow-heads' }))
    s.append(g)
    el.append(s, div('inkspace-arrow-label inkspace-prose'))
  },
  update(el, shape, _prev, ctx) {
    const p = shape.props
    const box = arrowUtil.getBox!(shape, ctx.editor)
    const { route, d, heads, sw } = arrowGeometry(shape, ctx.editor.store)
    const s = q<SVGSVGElement>(el, 'svg')
    setAttrs(s, { width: box.w, height: box.h })
    const g = s.firstChild as SVGGElement
    setAttrs(g, { transform: `translate(${-box.x},${-box.y})` })
    const color = colorVar(p.color)
    setAttrs(g.children[0]!, {
      d, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': dashArray(p.dash, sw),
    })
    setAttrs(g.children[1]!, { d: heads.filter((h) => h.fill).map((h) => h.d).join(''), fill: color, stroke: color, 'stroke-width': sw, 'stroke-linejoin': 'round' })
    setAttrs(g.children[2]!, { d: heads.filter((h) => !h.fill).map((h) => h.d).join(''), fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
    const label = q(el, '.inkspace-arrow-label')
    label.style.left = `${route.mid.x - box.x}px`
    label.style.top = `${route.mid.y - box.y}px`
    label.style.fontSize = `${ARROW_LABEL_SIZE[p.size as Size]}px`
    label.style.fontFamily = FONT_FAMILY[p.font as keyof typeof FONT_FAMILY]
    label.classList.toggle('is-empty', !shape.text && !ctx.editing)
    setMarkdown(label, shape.text)
  },
  getBox(shape, editor) {
    const route = routeArrow(shape, editor.store)
    return expandBox(boxFromPoints(route.control ? [...route.samples, route.control] : route.samples), ARROW_PAD)
  },
  getTextHost: (el) => q(el, '.inkspace-arrow-label'),
  canEditText: () => true,
  canBind: () => false,
  canRotate: () => false,
  canResize: () => false,
  toSvg(shape, ctx) {
    const p = shape.props
    const { route, d, heads, sw } = arrowGeometry(shape, ctx.editor.store)
    const color = ctx.color(p.color)
    let out = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${dashArray(p.dash, sw) ? ` stroke-dasharray="${dashArray(p.dash, sw)}"` : ''}/>`
    for (const h of heads) out += `<path d="${h.d}" fill="${h.fill ? color : 'none'}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`
    if (shape.text) {
      const size = ARROW_LABEL_SIZE[p.size as Size]
      const plain = markdownToPlain(shape.text)
      const w = Math.min(240, plain.length * size * 0.58 + 16)
      out += `<rect x="${route.mid.x - w / 2}" y="${route.mid.y - size * 0.9}" width="${w}" height="${size * 1.8}" rx="4" fill="${ctx.theme.ui.background}"/>`
      out += svgTextBlock(shape.text, { x: route.mid.x - w / 2, y: route.mid.y - size * 0.9, w, h: size * 1.8 }, { size, family: exportFont(ctx, p.font), color: ctx.theme.ui.text, align: 'middle', valign: 'middle', pad: 4 })
    }
    return out
  },
}

// ---------------------------------------------------------------------------

export const BUILTIN_SHAPES: ShapeUtil[] = [
  geoUtil('rect'), geoUtil('ellipse'), geoUtil('diamond'), geoUtil('triangle'), geoUtil('hexagon'), geoUtil('cylinder'),
  textUtil, stickyUtil, docUtil, frameUtil, imageUtil, nodeUtil, embedUtil, groupUtil, drawUtil, arrowUtil,
]

export type { ResizeInfo }
