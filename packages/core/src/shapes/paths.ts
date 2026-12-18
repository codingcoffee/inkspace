/**
 * SVG path builders shared by the DOM renderer and SVG export:
 * clean and hand-drawn ("sketch") outlines for geometric shapes,
 * pressure-aware freehand strokes, and arrowheads.
 */
import type { Dash, GeoType, RenderStyle } from '../model/schema'
import { seededRandom } from '../utils/misc'
import type { Vec } from '../geometry/vec'

const f = (n: number) => (Math.round(n * 100) / 100).toString()

export function polygonPath(pts: Vec[], closed = true): string {
  if (!pts.length) return ''
  return `M${pts.map((p) => `${f(p.x)},${f(p.y)}`).join('L')}${closed ? 'Z' : ''}`
}

/** Smooth closed path through points using quadratic curves between midpoints. */
export function smoothClosedPath(pts: Vec[]): string {
  const n = pts.length
  if (n < 3) return polygonPath(pts)
  const mid = (a: Vec, b: Vec) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const start = mid(pts[n - 1]!, pts[0]!)
  let d = `M${f(start.x)},${f(start.y)}`
  for (let i = 0; i < n; i++) {
    const p = pts[i]!
    const m = mid(p, pts[(i + 1) % n]!)
    d += `Q${f(p.x)},${f(p.y)} ${f(m.x)},${f(m.y)}`
  }
  return d + 'Z'
}

function roundedRectPath(w: number, h: number, r: number): string {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  if (!r) return `M0,0H${f(w)}V${f(h)}H0Z`
  return `M${f(r)},0H${f(w - r)}A${f(r)},${f(r)} 0 0 1 ${f(w)},${f(r)}V${f(h - r)}A${f(r)},${f(r)} 0 0 1 ${f(w - r)},${f(h)}H${f(r)}A${f(r)},${f(r)} 0 0 1 0,${f(h - r)}V${f(r)}A${f(r)},${f(r)} 0 0 1 ${f(r)},0Z`
}

function geoPoints(type: GeoType, w: number, h: number): Vec[] {
  switch (type) {
    case 'diamond':
      return [{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }]
    case 'triangle':
      return [{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    case 'hexagon': {
      const i = Math.min(w * 0.25, h * 0.5)
      return [{ x: i, y: 0 }, { x: w - i, y: 0 }, { x: w, y: h / 2 }, { x: w - i, y: h }, { x: i, y: h }, { x: 0, y: h / 2 }]
    }
    default:
      return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
  }
}

function ellipsePoints(w: number, h: number, n = 32): Vec[] {
  const pts: Vec[] = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    pts.push({ x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 })
  }
  return pts
}

export interface GeoPaths {
  /** Filled area. */
  fill: string
  /** Outline (may be open strokes in sketch mode). */
  stroke: string
  /** Extra stroke-only details (e.g. the cylinder's front lip). */
  detail?: string
}

export function geoPaths(type: GeoType, w: number, h: number, style: RenderStyle, seed: string, strokeWidth: number): GeoPaths {
  if (style === 'sketch') return sketchGeoPaths(type, w, h, seed, strokeWidth)
  switch (type) {
    case 'rect': {
      const d = roundedRectPath(w, h, Math.min(10, w / 6, h / 6))
      return { fill: d, stroke: d }
    }
    case 'ellipse': {
      const d = `M${f(w / 2)},0A${f(w / 2)},${f(h / 2)} 0 1 1 ${f(w / 2)},${f(h)}A${f(w / 2)},${f(h / 2)} 0 1 1 ${f(w / 2)},0Z`
      return { fill: d, stroke: d }
    }
    case 'cylinder': {
      const ry = Math.min(h / 6, w / 4)
      const rx = w / 2
      const body = `M0,${f(ry)}A${f(rx)},${f(ry)} 0 0 1 ${f(w)},${f(ry)}V${f(h - ry)}A${f(rx)},${f(ry)} 0 0 1 0,${f(h - ry)}Z`
      return { fill: body, stroke: body, detail: `M0,${f(ry)}A${f(rx)},${f(ry)} 0 0 0 ${f(w)},${f(ry)}` }
    }
    default: {
      const d = polygonPath(geoPoints(type, w, h))
      return { fill: d, stroke: d }
    }
  }
}

/** Two jittered passes over each edge, like a quick pen sketch. */
function sketchGeoPaths(type: GeoType, w: number, h: number, seed: string, sw: number): GeoPaths {
  const rand = seededRandom(seed)
  const amp = Math.min(2.2 + sw * 0.35, Math.min(w, h) / 10 + 0.5)
  const j = () => (rand() - 0.5) * 2 * amp
  if (type === 'ellipse' || type === 'cylinder') {
    const pts = ellipsePoints(w, h, 20)
    const pass = () => smoothOpenLoop(pts.map((p) => ({ x: p.x + j() * 0.6, y: p.y + j() * 0.6 })), rand)
    if (type === 'ellipse') return { fill: smoothClosedPath(pts), stroke: pass() + pass() }
    const ry = Math.min(h / 6, w / 4)
    const g = geoPaths('cylinder', w, h, 'clean', seed, sw)
    const sides = `M${f(j() * 0.4)},${f(ry)}L${f(j() * 0.4)},${f(h - ry)}M${f(w + j() * 0.4)},${f(ry)}L${f(w + j() * 0.4)},${f(h - ry)}`
    const top = ellipseArcSketch(w / 2, ry, w / 2, ry, rand, amp, 0, Math.PI * 2)
    const bottom = ellipseArcSketch(w / 2, h - ry, w / 2, ry, rand, amp, 0, Math.PI)
    return { fill: g.fill, stroke: sides + top + bottom }
  }
  const pts = geoPoints(type, w, h)
  let stroke = ''
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!
      const b = pts[(i + 1) % pts.length]!
      stroke += sketchLine(a, b, rand, amp * (pass ? 0.8 : 1))
    }
  }
  return { fill: polygonPath(pts), stroke }
}

export function sketchLine(a: Vec, b: Vec, rand: () => number, amp: number): string {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const a2 = Math.min(amp, len / 12 + 0.5)
  const j = () => (rand() - 0.5) * 2 * a2
  // Overshoot slightly at both ends, bow in the middle.
  const ox = ((b.x - a.x) / (len || 1)) * a2 * 0.6
  const oy = ((b.y - a.y) / (len || 1)) * a2 * 0.6
  const s = { x: a.x - ox + j() * 0.5, y: a.y - oy + j() * 0.5 }
  const e = { x: b.x + ox + j() * 0.5, y: b.y + oy + j() * 0.5 }
  const c = { x: (a.x + b.x) / 2 + j(), y: (a.y + b.y) / 2 + j() }
  return `M${f(s.x)},${f(s.y)}Q${f(c.x)},${f(c.y)} ${f(e.x)},${f(e.y)}`
}

function ellipseArcSketch(cx: number, cy: number, rx: number, ry: number, rand: () => number, amp: number, from: number, to: number): string {
  const n = 14
  const pts: Vec[] = []
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n
    pts.push({ x: cx + Math.cos(a) * rx + (rand() - 0.5) * amp * 0.5, y: cy + Math.sin(a) * ry + (rand() - 0.5) * amp * 0.5 })
  }
  return smoothOpenPath(pts)
}

function smoothOpenLoop(pts: Vec[], rand: () => number): string {
  // Start at a random point and run slightly past the start for a hand-drawn overlap.
  const n = pts.length
  const start = Math.floor(rand() * n)
  const ordered: Vec[] = []
  for (let i = 0; i <= n + 2; i++) ordered.push(pts[(start + i) % n]!)
  return smoothOpenPath(ordered)
}

export function smoothOpenPath(pts: Vec[]): string {
  if (pts.length < 2) return ''
  let d = `M${f(pts[0]!.x)},${f(pts[0]!.y)}`
  if (pts.length === 2) return d + `L${f(pts[1]!.x)},${f(pts[1]!.y)}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!
    const m = { x: (p.x + pts[i + 1]!.x) / 2, y: (p.y + pts[i + 1]!.y) / 2 }
    d += `Q${f(p.x)},${f(p.y)} ${f(m.x)},${f(m.y)}`
  }
  const last = pts.at(-1)!
  return d + `L${f(last.x)},${f(last.y)}`
}

export function dashArray(dash: Dash, sw: number): string | null {
  if (dash === 'dashed') return `${f(sw * 2.5)} ${f(sw * 2.2)}`
  if (dash === 'dotted') return `0 ${f(sw * 2.2)}`
  return null
}

// ---------------------------------------------------------------------------
// Freehand strokes
// ---------------------------------------------------------------------------

export interface StrokePoint {
  x: number
  y: number
  /** 0..1, or < 0 / NaN when unknown (pressure is then simulated from speed). */
  p: number
}

export interface StrokeOptions {
  size: number
  /** How much pressure changes width (0..1). */
  thinning?: number
  /** Low-pass factor for the input (0..1). */
  streamline?: number
  /** Whether input pressure is real (pen) or should be simulated. */
  simulatePressure?: boolean
  taperEnd?: boolean
}

/** Outline polygon of a variable-width stroke, as an SVG path to be filled. */
export function freehandPath(input: StrokePoint[], o: StrokeOptions): string {
  const size = o.size
  if (!input.length) return ''
  const thinning = o.thinning ?? 0.55
  const stream = o.streamline ?? 0.35

  // 1. Low-pass the input and drop points that are too close together.
  const pts: StrokePoint[] = [{ ...input[0]! }]
  for (let i = 1; i < input.length; i++) {
    const prev = pts.at(-1)!
    const cur = input[i]!
    const x = prev.x + (cur.x - prev.x) * (1 - stream)
    const y = prev.y + (cur.y - prev.y) * (1 - stream)
    if (Math.hypot(x - prev.x, y - prev.y) < size * 0.12 && i < input.length - 1) continue
    pts.push({ x, y, p: cur.p })
  }
  if (input.length > 1) {
    const last = input.at(-1)!
    pts.push({ ...last })
  }

  if (pts.length === 1 || (pts.length === 2 && Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y) < 1)) {
    const r = size * 0.55
    const { x, y } = pts[0]!
    return `M${f(x - r)},${f(y)}a${f(r)},${f(r)} 0 1 0 ${f(r * 2)},0a${f(r)},${f(r)} 0 1 0 ${f(-r * 2)},0Z`
  }

  // 2. Radius per point from real or simulated pressure.
  const radii: number[] = []
  let pressure = 0.5
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!
    if (o.simulatePressure || !(p.p >= 0)) {
      const d = i ? Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0
      const target = Math.min(1, Math.max(0.2, 1 - d / (size * 3)))
      pressure = pressure + (target - pressure) * 0.3
    } else pressure = pressure + (p.p - pressure) * 0.5
    let r = (size / 2) * (1 - thinning + thinning * pressure * 1.25)
    // Taper the very start and (optionally) the end for a natural pen feel.
    const taperIn = Math.min(1, (i + 1) / 4)
    const taperOut = o.taperEnd ? Math.min(1, (pts.length - i) / 4) : 1
    r *= 0.6 + 0.4 * Math.min(taperIn, taperOut)
    radii.push(Math.max(0.4, r))
  }

  // 3. Offset left/right along the normal.
  const left: Vec[] = []
  const right: Vec[] = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)]!
    const b = pts[Math.min(pts.length - 1, i + 1)]!
    let dx = b.x - a.x
    let dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    dx /= len
    dy /= len
    const r = radii[i]!
    const p = pts[i]!
    left.push({ x: p.x - dy * r, y: p.y + dx * r })
    right.push({ x: p.x + dy * r, y: p.y - dx * r })
  }

  // 4. Round caps.
  const cap = (center: StrokePoint, r: number, from: Vec, steps = 6): Vec[] => {
    const a0 = Math.atan2(from.y - center.y, from.x - center.x)
    const out: Vec[] = []
    for (let s = 1; s < steps; s++) {
      const a = a0 + (Math.PI * s) / steps
      out.push({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r })
    }
    return out
  }
  const endCap = cap(pts.at(-1)!, radii.at(-1)!, left.at(-1)!)
  const startCap = cap(pts[0]!, radii[0]!, right[0]!)
  const outline = [...left, ...endCap, ...right.reverse(), ...startCap]
  return smoothClosedPath(outline)
}

// ---------------------------------------------------------------------------
// Arrowheads
// ---------------------------------------------------------------------------

/** Arrowhead at `tip` pointing along unit vector `dir`. Returns path and whether it is filled. */
export function arrowheadPath(kind: string, tip: Vec, dir: Vec, sw: number): { d: string; fill: boolean } | null {
  const size = Math.max(10, sw * 3.6)
  const back = { x: -dir.x, y: -dir.y }
  const n = { x: -dir.y, y: dir.x }
  const at = (along: number, side: number): Vec => ({ x: tip.x + back.x * along + n.x * side, y: tip.y + back.y * along + n.y * side })
  switch (kind) {
    case 'arrow': {
      const a = at(size, size * 0.55)
      const b = at(size, -size * 0.55)
      return { d: `M${f(a.x)},${f(a.y)}L${f(tip.x)},${f(tip.y)}L${f(b.x)},${f(b.y)}`, fill: false }
    }
    case 'triangle': {
      const a = at(size, size * 0.5)
      const b = at(size, -size * 0.5)
      return { d: `M${f(tip.x)},${f(tip.y)}L${f(a.x)},${f(a.y)}L${f(b.x)},${f(b.y)}Z`, fill: true }
    }
    case 'diamond': {
      const a = at(size * 0.6, size * 0.4)
      const b = at(size * 1.2, 0)
      const c = at(size * 0.6, -size * 0.4)
      return { d: `M${f(tip.x)},${f(tip.y)}L${f(a.x)},${f(a.y)}L${f(b.x)},${f(b.y)}L${f(c.x)},${f(c.y)}Z`, fill: true }
    }
    case 'dot': {
      const r = size * 0.32
      const c = at(r, 0)
      return { d: `M${f(c.x - r)},${f(c.y)}a${f(r)},${f(r)} 0 1 0 ${f(r * 2)},0a${f(r)},${f(r)} 0 1 0 ${f(-r * 2)},0Z`, fill: true }
    }
    case 'bar': {
      const a = at(0, size * 0.5)
      const b = at(0, -size * 0.5)
      return { d: `M${f(a.x)},${f(a.y)}L${f(b.x)},${f(b.y)}`, fill: false }
    }
    default:
      return null
  }
}

/** How far an arrowhead pulls the line end back so strokes don't poke through. */
export function arrowheadInset(kind: string, sw: number): number {
  const size = Math.max(10, sw * 3.6)
  if (kind === 'triangle') return size * 0.9
  if (kind === 'diamond') return size * 1.1
  if (kind === 'dot') return size * 0.5
  return 0
}
