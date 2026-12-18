/**
 * DOM-free geometry for built-in shapes: outlines, bounds, hit-testing and
 * arrow routing. Shared by the renderer, the layout engine and the server.
 */
import type { AnyShape, Terminal } from '../model/schema'
import { boxCenter, boxFromPoints, rotatedBounds, unionBoxes, type Box } from './box'
import { add, dist, distToSegment, mul, norm, per, pointInPolygon, quadAt, rotate, segmentIntersection, sub, type Vec } from './vec'

export interface ShapeLookup {
  getShape(id: string): AnyShape | undefined
  getChildren(id: string): string[]
}

/** Outline polygon in shape-local coordinates (origin at the shape's top-left). */
export function localOutline(shape: AnyShape): Vec[] {
  const { w, h } = shape
  switch (shape.type) {
    case 'ellipse': {
      const pts: Vec[] = []
      const n = 48
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        pts.push({ x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 })
      }
      return pts
    }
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

/** Outline polygon in page coordinates, rotation applied. */
export function pageOutline(shape: AnyShape): Vec[] {
  const c = { x: shape.w / 2, y: shape.h / 2 }
  return localOutline(shape).map((p) => {
    const r = rotate(p, shape.rotation, c)
    return { x: r.x + shape.x, y: r.y + shape.y }
  })
}

export const shapeCenter = (s: AnyShape): Vec => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 })

/** Axis-aligned page bounds of any shape. */
export function shapeBounds(shape: AnyShape, lookup?: ShapeLookup): Box {
  if (shape.type === 'arrow' && lookup) {
    const route = routeArrow(shape, lookup)
    return boxFromPoints(route.samples)
  }
  if (shape.type === 'group' && lookup) {
    const kids = lookup.getChildren(shape.id).map((id) => lookup.getShape(id)).filter(Boolean) as AnyShape[]
    const u = unionBoxes(kids.map((k) => shapeBounds(k, lookup)))
    if (u) return u
  }
  return rotatedBounds({ x: shape.x, y: shape.y, w: shape.w, h: shape.h }, shape.rotation)
}

// ---------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------

export interface ArrowRoute {
  start: Vec
  end: Vec
  /** Quadratic control point for curved arrows. */
  control: Vec | null
  /** Polyline for elbow arrows (including start and end). */
  elbow: Vec[] | null
  /** Points along the path, for bounds and hit-testing. */
  samples: Vec[]
  /** Midpoint of the path (label position). */
  mid: Vec
  /** Direction of travel at each end, for arrowheads. */
  startDir: Vec
  endDir: Vec
}

const BINDING_GAP = 6

function terminalTarget(t: Terminal, lookup: ShapeLookup): AnyShape | null {
  if (!('shapeId' in t)) return null
  const s = lookup.getShape(t.shapeId)
  return s && s.type !== 'arrow' ? s : null
}

/** Rough page position of a terminal (used before clipping). */
function terminalAim(t: Terminal, lookup: ShapeLookup): Vec {
  if (!('shapeId' in t)) return { x: t.x, y: t.y }
  const s = lookup.getShape(t.shapeId)
  if (!s) return { x: 0, y: 0 }
  const a = t.anchor ?? { x: 0.5, y: 0.5 }
  return add({ x: s.x, y: s.y }, rotate({ x: s.w * a.x, y: s.h * a.y }, s.rotation, { x: s.w / 2, y: s.h / 2 }))
}

/** Where the ray from `from` towards `aim` first enters the shape outline. */
function clipToOutline(shape: AnyShape, aim: Vec, from: Vec, gap: number): Vec {
  const poly = pageOutline(shape)
  if (pointInPolygon(from, poly)) return aim
  let best: Vec | null = null
  let bestD = Infinity
  for (let i = 0; i < poly.length; i++) {
    const hit = segmentIntersection(from, aim, poly[i]!, poly[(i + 1) % poly.length]!)
    if (hit) {
      const d = dist(hit, from)
      if (d < bestD) {
        bestD = d
        best = hit
      }
    }
  }
  if (!best) return aim
  const dir = norm(sub(from, aim))
  return add(best, mul(dir, gap))
}

function sideTowards(shape: AnyShape, p: Vec, horizontal: boolean): Vec {
  const c = shapeCenter(shape)
  if (horizontal) return { x: p.x > c.x ? shape.x + shape.w : shape.x, y: c.y }
  return { x: c.x, y: p.y > c.y ? shape.y + shape.h : shape.y }
}

export function routeArrow(arrow: AnyShape, lookup: ShapeLookup): ArrowRoute {
  const { start: ts, end: te, route, bend } = arrow.props as { start: Terminal; end: Terminal; route: string; bend: number }
  const sShape = terminalTarget(ts, lookup)
  const eShape = terminalTarget(te, lookup)
  const aimS = terminalAim(ts, lookup)
  const aimE = terminalAim(te, lookup)

  if (route === 'elbow') {
    const dx = aimE.x - aimS.x
    const dy = aimE.y - aimS.y
    const horizontal = Math.abs(dx) >= Math.abs(dy)
    const s = sShape ? sideTowards(sShape, aimE, horizontal) : aimS
    const e = eShape ? sideTowards(eShape, aimS, horizontal) : aimE
    const pts: Vec[] = horizontal
      ? [s, { x: (s.x + e.x) / 2 + bend, y: s.y }, { x: (s.x + e.x) / 2 + bend, y: e.y }, e]
      : [s, { x: s.x, y: (s.y + e.y) / 2 + bend }, { x: e.x, y: (s.y + e.y) / 2 + bend }, e]
    // Pull the ends off the outline a little so heads don't overlap borders.
    const gapS = sShape ? mul(norm(sub(pts[1]!, pts[0]!)), BINDING_GAP) : { x: 0, y: 0 }
    const gapE = eShape ? mul(norm(sub(pts[2]!, pts[3]!)), BINDING_GAP) : { x: 0, y: 0 }
    pts[0] = add(pts[0]!, gapS)
    pts[3] = add(pts[3]!, gapE)
    const lens = [dist(pts[0]!, pts[1]!), dist(pts[1]!, pts[2]!), dist(pts[2]!, pts[3]!)]
    const total = lens[0]! + lens[1]! + lens[2]!
    let acc = 0
    let mid = pts[0]!
    for (let i = 0; i < 3; i++) {
      if (acc + lens[i]! >= total / 2) {
        const t = lens[i] ? (total / 2 - acc) / lens[i]! : 0
        mid = { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * t, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * t }
        break
      }
      acc += lens[i]!
    }
    return {
      start: pts[0]!, end: pts[3]!, control: null, elbow: pts, samples: pts, mid,
      startDir: norm(sub(pts[0]!, pts[1]!)), endDir: norm(sub(pts[3]!, pts[2]!)),
    }
  }

  const curved = route === 'curve' && bend !== 0
  const straightMid = { x: (aimS.x + aimE.x) / 2, y: (aimS.y + aimE.y) / 2 }
  const normal = per(norm(sub(aimE, aimS)))
  // The control point sits so the curve's midpoint is `bend` units off the chord.
  const control = curved ? add(straightMid, mul(normal, bend * 2)) : null
  const start = sShape ? clipToOutline(sShape, aimS, control ?? aimE, BINDING_GAP) : aimS
  const end = eShape ? clipToOutline(eShape, aimE, control ?? aimS, BINDING_GAP) : aimE

  if (control) {
    const samples: Vec[] = []
    for (let i = 0; i <= 24; i++) samples.push(quadAt(start, control, end, i / 24))
    return {
      start, end, control, elbow: null, samples, mid: quadAt(start, control, end, 0.5),
      startDir: norm(sub(start, control)), endDir: norm(sub(end, control)),
    }
  }
  return {
    start, end, control: null, elbow: null, samples: [start, end], mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    startDir: norm(sub(start, end)), endDir: norm(sub(end, start)),
  }
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------

export function distanceToPolyline(p: Vec, pts: Vec[]): number {
  let d = Infinity
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distToSegment(p, pts[i]!, pts[i + 1]!))
  return d
}

/**
 * Whether a page point hits a shape. `filled` shapes hit anywhere inside;
 * hollow ones only near their outline or label.
 */
export function hitTestShape(shape: AnyShape, p: Vec, lookup: ShapeLookup, margin: number): boolean {
  if (shape.type === 'arrow') return distanceToPolyline(p, routeArrow(shape, lookup).samples) <= margin + 4
  if (shape.type === 'draw') {
    const pts = drawPoints(shape)
    if (pts.length === 1) return dist(p, pts[0]!) <= margin + 6
    return distanceToPolyline(p, pts) <= margin + 6
  }
  if (shape.type === 'group') return false
  const poly = pageOutline(shape)
  if (pointInPolygon(p, poly)) return true
  return distanceToPolyline(p, [...poly, poly[0]!]) <= margin
}

/** Draw-shape points in page space. */
export function drawPoints(shape: AnyShape): Vec[] {
  const raw: number[] = shape.props.points ?? []
  const out: Vec[] = []
  for (let i = 0; i + 1 < raw.length; i += 3) out.push({ x: shape.x + raw[i]!, y: shape.y + raw[i + 1]! })
  return out
}

export { boxCenter }
