export interface Vec {
  x: number
  y: number
}

export const vec = (x = 0, y = 0): Vec => ({ x, y })
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })
export const mul = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s })
export const len = (a: Vec) => Math.hypot(a.x, a.y)
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)
export const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y
export const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x
export const norm = (a: Vec): Vec => {
  const l = len(a)
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l }
}
export const per = (a: Vec): Vec => ({ x: a.y, y: -a.x })
export const lrp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
export const med = (a: Vec, b: Vec): Vec => lrp(a, b, 0.5)
export const angle = (a: Vec, b: Vec) => Math.atan2(b.y - a.y, b.x - a.x)

export function rotate(p: Vec, r: number, c: Vec = { x: 0, y: 0 }): Vec {
  if (!r) return p
  const s = Math.sin(r)
  const co = Math.cos(r)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co }
}

/** Distance from p to the segment ab. */
export function distToSegment(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  if (l2 === 0) return dist(p, a)
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
  return dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t })
}

/** Intersection point of segments ab and cd, if any. */
export function segmentIntersection(a: Vec, b: Vec, c: Vec, d: Vec): Vec | null {
  const r = sub(b, a)
  const s = sub(d, c)
  const denom = cross(r, s)
  if (Math.abs(denom) < 1e-9) return null
  const t = cross(sub(c, a), s) / denom
  const u = cross(sub(c, a), r) / denom
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return { x: a.x + r.x * t, y: a.y + r.y * t }
}

export function pointInPolygon(p: Vec, poly: Vec[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!
    const b = poly[j]!
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Quadratic bezier point. */
export function quadAt(a: Vec, c: Vec, b: Vec, t: number): Vec {
  const mt = 1 - t
  return { x: mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x, y: mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y }
}
