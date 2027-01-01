/**
 * DOM-free geometry for built-in shapes: outlines, bounds, hit-testing and
 * arrow routing. Shared by the renderer, the layout engine and the server.
 */
import type { AnyShape, Terminal } from '../model/schema'
import { boxCenter, boxFromPoints, rotatedBounds, unionBoxes, type Box } from './box'
import { add, dist, distToSegment, dot, lrp, mul, norm, per, pointInPolygon, quadAt, rotate, segmentIntersection, sub, type Vec } from './vec'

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

export type Bezier = [Vec, Vec, Vec, Vec]

export interface ArrowRoute {
  start: Vec
  end: Vec
  /** Quadratic control point for curved arrows. */
  control: Vec | null
  /** Corners of elbow arrows, and of straight ones with waypoints (including start and end). */
  elbow: Vec[] | null
  /** Cubic segments [from, control, control, to] of curves through waypoints. */
  curve: Bezier[] | null
  /** The middle of each leg between waypoints. */
  legs: Vec[]
  /** Points along the path, for bounds and hit-testing. */
  samples: Vec[]
  /** Midpoint of the path (label position). */
  mid: Vec
  /** Direction of travel at each end, for arrowheads. */
  startDir: Vec
  endDir: Vec
}

const BINDING_GAP = 6
/** How far an elbow runs out from a pinned end before it turns. */
const ELBOW_CLEARANCE = 24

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

/** The point on a closed polygon nearest to `p`, and the edge it is on. */
function nearestOnOutline(poly: Vec[], p: Vec): { point: Vec; d: number; edge: Vec } {
  let best = { point: p, d: Infinity, edge: { x: 1, y: 0 } }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const edge = sub(poly[(i + 1) % poly.length]!, a)
    const l2 = dot(edge, edge)
    const point = add(a, mul(edge, l2 ? Math.max(0, Math.min(1, dot(sub(p, a), edge) / l2)) : 0))
    const d = dist(p, point)
    if (d < best.d) best = { point, d, edge }
  }
  return best
}

/** How close (page units) an anchor must be to the outline to count as pinned to it. */
const PIN_TOLERANCE = 0.5

/** For an end pinned to the outline: whether an elbow leaves it sideways or up/down. */
function pinnedAxis(t: Terminal, shape: AnyShape | null, aim: Vec): 'x' | 'y' | null {
  if (!shape || !('shapeId' in t) || !t.anchor) return null
  const near = nearestOnOutline(pageOutline(shape), aim)
  if (near.d > PIN_TOLERANCE) return null
  return Math.abs(near.edge.y) >= Math.abs(near.edge.x) ? 'x' : 'y'
}

/**
 * The arrow end for dropping at page point `p` on a shape. Within `snap` (page units)
 * of the outline it is pinned to it. Elsewhere, `exact` ends it right at `p`; otherwise it
 * aims at `p` and stops at the outline, or stays automatic (no anchor) within `centre` of
 * the middle.
 */
export function bindTerminal(shape: AnyShape, p: Vec, { snap, centre, exact }: { snap: number; centre: number; exact: boolean }): Terminal {
  const { w, h } = shape
  const c = shapeCenter(shape)
  const local = rotate(p, -shape.rotation, c)
  if (!exact && Math.abs(local.x - c.x) <= Math.min(centre, w / 4) && Math.abs(local.y - c.y) <= Math.min(centre, h / 4)) return { shapeId: shape.id }
  const poly = pageOutline(shape)
  const near = nearestOnOutline(poly, p)
  const pinned = !pointInPolygon(p, poly) || near.d <= Math.min(snap, w / 4, h / 4)
  const q = pinned ? rotate(near.point, -shape.rotation, c) : local
  const unit = (n: number) => Math.max(0, Math.min(1, n))
  return { shapeId: shape.id, anchor: { x: unit((q.x - shape.x) / (w || 1)), y: unit((q.y - shape.y) / (h || 1)) }, ...(exact && !pinned ? { exact } : {}) }
}

/** Where the ray from `from` towards `aim` first enters the shape outline. */
function clipToOutline(shape: AnyShape, aim: Vec, from: Vec, gap: number, pinned = false): Vec {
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
  const dir = norm(sub(from, aim))
  // A pinned end stays on its spot, even when the arrow has to cross the shape to reach it.
  if (pinned) return best && dist(best, aim) > 2 * PIN_TOLERANCE ? aim : add(aim, mul(dir, gap))
  if (!best) return aim
  return add(best, mul(dir, gap))
}

function sideTowards(shape: AnyShape, p: Vec, horizontal: boolean): Vec {
  const c = shapeCenter(shape)
  if (horizontal) return { x: p.x > c.x ? shape.x + shape.w : shape.x, y: c.y }
  return { x: c.x, y: p.y > c.y ? shape.y + shape.h : shape.y }
}

const isExact = (t: Terminal) => 'shapeId' in t && !!t.exact && !!t.anchor

/** Point halfway along a polyline. */
function polylineMid(pts: Vec[]): Vec {
  let left = pts.reduce((sum, p, i) => (i ? sum + dist(pts[i - 1]!, p) : 0), 0) / 2
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1]!, pts[i]!)
    if (l && left <= l) return lrp(pts[i - 1]!, pts[i]!, left / l)
    left -= l
  }
  return pts[0]!
}

/** A smooth curve through points. Handles scale with each leg, so uneven legs don't loop. */
function smoothCurve(pts: Vec[]): Bezier[] {
  const last = pts.length - 1
  const tangent = (i: number) => norm(sub(pts[i + 1]!, pts[i - 1]!))
  return pts.slice(1).map((b, i) => {
    const a = pts[i]!
    const reach = dist(a, b) / 3
    let c1 = i > 0 ? add(a, mul(tangent(i), reach)) : null
    let c2 = i + 1 < last ? sub(b, mul(tangent(i + 1), reach)) : null
    // The ends have no tangent of their own: they head for the next handle.
    c1 ??= lrp(a, c2 ?? b, 0.5)
    c2 ??= lrp(b, c1, 0.5)
    return [a, c1, c2, b]
  })
}

function bezierAt([a, b, c, d]: Bezier, t: number): Vec {
  return lrp(quadAt(a, b, c, t), quadAt(b, c, d, t), t)
}

/** Route through waypoints: straight legs, a smooth curve, or right-angled legs. */
function routeThrough(start: Vec, points: Vec[], end: Vec, route: string, axis: 'x' | 'y' | null): ArrowRoute {
  const pts = [start, ...points, end]
  const base = { start, end, control: null }
  if (route === 'curve') {
    const curve = smoothCurve(pts)
    const samples = [start, ...curve.flatMap((b) => Array.from({ length: 16 }, (_, i) => bezierAt(b, (i + 1) / 16)))]
    return {
      ...base, elbow: null, curve, samples, mid: polylineMid(samples), legs: curve.map((b) => bezierAt(b, 0.5)),
      startDir: norm(sub(start, curve[0]![1])), endDir: norm(sub(end, curve.at(-1)![2])),
    }
  }
  let corners = pts
  if (route === 'elbow') {
    const first = sub(pts[1]!, start)
    let sideways = axis ? axis === 'x' : Math.abs(first.x) >= Math.abs(first.y)
    corners = [start]
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!
      const b = pts[i]!
      if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) {
        corners.push(sideways ? { x: b.x, y: a.y } : { x: a.x, y: b.y })
        sideways = !sideways
      } else sideways = Math.abs(a.y - b.y) <= 0.01
      corners.push(b)
    }
  }
  // Skip doubled points when looking for the direction at each end.
  const next = corners.find((p) => dist(p, start) > 0.01) ?? end
  const before = corners.findLast((p) => dist(p, end) > 0.01) ?? start
  return {
    ...base, elbow: corners, curve: null, samples: corners, mid: polylineMid(corners),
    legs: route === 'elbow' ? [] : pts.slice(1).map((p, i) => lrp(pts[i]!, p, 0.5)),
    startDir: norm(sub(start, next)), endDir: norm(sub(end, before)),
  }
}

/** An arrow's free ends and waypoints, moved by `f`. Bound ends follow their shapes. */
export function mapArrow(props: Record<string, any>, f: (p: Vec) => Vec): { start: Terminal; end: Terminal; points: Vec[] } {
  const end = (t: Terminal): Terminal => ('shapeId' in t ? t : f(t))
  return { start: end(props.start), end: end(props.end), points: (props.points ?? []).map(f) }
}

/** Where an elbow meets a shape: its pin, level with its anchor, or the middle of the facing side. */
function elbowEnd(shape: AnyShape, t: Terminal, aim: Vec, other: Vec, horizontal: boolean, pinned: boolean): Vec {
  if (pinned || isExact(t)) return aim
  if (!('shapeId' in t) || !t.anchor) return sideTowards(shape, other, horizontal)
  const c = shapeCenter(shape)
  const far = shape.w + shape.h
  const from = horizontal
    ? { x: aim.x + (other.x > c.x ? far : -far), y: aim.y }
    : { x: aim.x, y: aim.y + (other.y > c.y ? far : -far) }
  return clipToOutline(shape, aim, from, 0)
}

export function routeArrow(arrow: AnyShape, lookup: ShapeLookup): ArrowRoute {
  const { start: ts, end: te, route, bend } = arrow.props as { start: Terminal; end: Terminal; route: string; bend: number }
  const sShape = terminalTarget(ts, lookup)
  const eShape = terminalTarget(te, lookup)
  const aimS = terminalAim(ts, lookup)
  const aimE = terminalAim(te, lookup)
  const axisS = pinnedAxis(ts, sShape, aimS)
  const axisE = pinnedAxis(te, eShape, aimE)

  const points = (arrow.props.points ?? []) as Vec[]
  const clip = (shape: AnyShape | null, t: Terminal, aim: Vec, from: Vec, pinned: boolean) =>
    shape && !isExact(t) ? clipToOutline(shape, aim, from, BINDING_GAP, pinned) : aim
  if (points.length) {
    return routeThrough(clip(sShape, ts, aimS, points[0]!, !!axisS), points, clip(eShape, te, aimE, points.at(-1)!, !!axisE), route, axisS)
  }

  if (route === 'elbow') {
    const dx = aimE.x - aimS.x
    const dy = aimE.y - aimS.y
    // Pinned ends leave their side squarely; otherwise follow the longer distance.
    const axis = axisE ?? axisS
    const horizontal = axis ? axis === 'x' : Math.abs(dx) >= Math.abs(dy)
    const s = sShape ? elbowEnd(sShape, ts, aimS, aimE, horizontal, !!axisS) : aimS
    const e = eShape ? elbowEnd(eShape, te, aimE, aimS, horizontal, !!axisE) : aimE
    // The middle segment runs halfway, or around a shape pinned on its far side.
    const k = horizontal ? 'x' : 'y'
    let m = (s[k] + e[k]) / 2
    for (const [shape, axis, p] of [[sShape, axisS, s], [eShape, axisE, e]] as const) {
      if (!shape || axis !== k) continue
      m = p[k] > shapeCenter(shape)[k] ? Math.max(m, p[k] + ELBOW_CLEARANCE) : Math.min(m, p[k] - ELBOW_CLEARANCE)
    }
    m += bend
    // Pinned to a side and a top or bottom: one corner is enough.
    const corner = axisS && axisE && axisS !== axisE ? (axisS === 'x' ? { x: e.x, y: s.y } : { x: s.x, y: e.y }) : null
    const pts: Vec[] = corner ? [s, corner, { ...corner }, e] : horizontal
      ? [s, { x: m, y: s.y }, { x: m, y: e.y }, e]
      : [s, { x: s.x, y: m }, { x: e.x, y: m }, e]
    // Pull the ends off the outline a little so heads don't overlap borders.
    const gapS = sShape && !isExact(ts) ? mul(norm(sub(pts[1]!, pts[0]!)), BINDING_GAP) : { x: 0, y: 0 }
    const gapE = eShape && !isExact(te) ? mul(norm(sub(pts[2]!, pts[3]!)), BINDING_GAP) : { x: 0, y: 0 }
    pts[0] = add(pts[0]!, gapS)
    pts[3] = add(pts[3]!, gapE)
    return {
      start: pts[0]!, end: pts[3]!, control: null, elbow: pts, curve: null, legs: [], samples: pts, mid: polylineMid(pts),
      startDir: norm(sub(pts[0]!, pts[1]!)), endDir: norm(sub(pts[3]!, pts[2]!)),
    }
  }

  const curved = route === 'curve' && bend !== 0
  const straightMid = { x: (aimS.x + aimE.x) / 2, y: (aimS.y + aimE.y) / 2 }
  const normal = per(norm(sub(aimE, aimS)))
  // The control point sits so the curve's midpoint is `bend` units off the chord.
  const control = curved ? add(straightMid, mul(normal, bend * 2)) : null
  const start = clip(sShape, ts, aimS, control ?? aimE, !!axisS)
  const end = clip(eShape, te, aimE, control ?? aimS, !!axisE)

  if (control) {
    const samples: Vec[] = []
    for (let i = 0; i <= 24; i++) samples.push(quadAt(start, control, end, i / 24))
    const mid = quadAt(start, control, end, 0.5)
    return {
      start, end, control, elbow: null, curve: null, samples, mid, legs: [mid],
      startDir: norm(sub(start, control)), endDir: norm(sub(end, control)),
    }
  }
  const mid = lrp(start, end, 0.5)
  return {
    start, end, control: null, elbow: null, curve: null, samples: [start, end], mid, legs: [mid],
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
