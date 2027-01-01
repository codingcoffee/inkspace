/**
 * Highlighter-pen strokes an agent can put over the canvas without computing coordinates:
 * a highlighter swipe across a shape or area, an underline, a strike-through
 * or a loop around it. Output is the `draw` shape a person would make with
 * the highlighter tool (points relative to the shape origin as [x, y, pressure]),
 * with a little deterministic wobble so it reads as hand-drawn.
 */
import type { Box } from '../geometry/box'
import { STROKE_WIDTH } from '../shapes/styles'
import type { Size } from './schema'

export const HIGHLIGHT_STYLES = ['highlight', 'underline', 'strike', 'circle'] as const
export type HighlightStyle = (typeof HIGHLIGHT_STYLES)[number]

/** Most rows a highlight swipe makes; taller areas get a wider pen instead. */
const MAX_ROWS = 60

/** Small seeded PRNG so the same stroke looks the same in tests and replays. */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) / 4294967296) * 2 - 1
  }
}

const seedOf = (b: Box) => Math.round(b.x * 31 + b.y * 17 + b.w * 7 + b.h * 3)

/** Width of the highlighter stroke for a pen size (matches the draw shape's renderer). */
export const highlighterWidth = (size: Size) => STROKE_WIDTH[size] * 4.5

/** Absolute page points [x, y, pressure, ...] for a stroke over `box`. */
export function highlightPoints(box: Box, style: HighlightStyle, size: Size, oneLine = false): number[] {
  const sw = highlighterWidth(size)
  const jitter = rng(seedOf(box))
  const pts: number[] = []
  const add = (x: number, y: number) => pts.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, 0.5)
  // A stroke from (x0,y) to (x1,y) that drifts slightly, like a hand.
  const line = (x0: number, x1: number, y: number, drift = sw * 0.15) => {
    const steps = Math.max(2, Math.ceil(Math.abs(x1 - x0) / 40))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      add(x0 + (x1 - x0) * t, y + jitter() * drift + Math.sin(t * Math.PI) * drift * 0.5)
    }
  }
  const { x, y, w, h } = box
  // Over text, keep the round pen tips on the words instead of spilling onto neighbours.
  const tip = oneLine ? Math.min(sw / 2, w / 4) : -sw * 0.2
  switch (style) {
    case 'underline':
      line(x + tip, x + w - tip, oneLine ? y + h - sw * 0.15 : y + h + sw * 0.35, oneLine ? sw * 0.08 : sw * 0.15)
      break
    case 'strike':
      line(x + tip, x + w - tip, y + h * (oneLine ? 0.55 : 0.5), oneLine ? sw * 0.08 : sw * 0.15)
      break
    case 'circle': {
      // A loop a bit past one full turn, padded outside the box.
      const pad = sw * 0.8 + 6
      const cx = x + w / 2
      const cy = y + h / 2
      const rx = w / 2 + pad
      const ry = h / 2 + pad
      const steps = Math.max(24, Math.min(96, Math.round((rx + ry) / 8)))
      const start = -Math.PI * 0.75
      for (let i = 0; i <= steps * 1.12; i++) {
        const a = start + (i / steps) * Math.PI * 2
        const k = 1 + jitter() * 0.015 + (i / steps) * 0.04
        add(cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k)
      }
      break
    }
    default: {
      // Back-and-forth swipes that cover the box, overlapping a little.
      const rows = oneLine ? 1 : Math.min(MAX_ROWS, Math.max(1, Math.ceil(h / (sw * 0.85))))
      const step = rows > 1 ? (h - sw * 0.5) / (rows - 1) : 0
      for (let r = 0; r < rows; r++) {
        const ry = rows > 1 ? y + sw * 0.25 + r * step : y + h / 2
        const [a, b] = r % 2 ? [x + w - Math.max(0, tip), x + Math.max(0, tip)] : [x + Math.max(0, tip), x + w - Math.max(0, tip)]
        line(a, b, ry, sw * 0.08)
      }
    }
  }
  return pts
}

/** The pen size that makes a stroke look right over `box` when none is given. */
export function autoHighlightSize(box: Box, style: HighlightStyle, line = false): Size {
  // A line of text: the broadest pen that stays within the line, one swipe.
  if (line && (style === 'underline' || style === 'strike')) return 's'
  if (line && style !== 'circle') return (['xl', 'l', 'm', 's'] as const).find((s) => highlighterWidth(s) <= box.h * 1.05) ?? 's'
  if (style !== 'highlight') return box.h > 160 || box.w > 400 ? 'l' : 'm'
  // One swipe covers short things (a label, a line of text); taller areas use a broad pen.
  if (box.h <= highlighterWidth('m') * 1.2) return 'm'
  if (box.h <= highlighterWidth('l') * 1.2) return 'l'
  return box.h / highlighterWidth('l') > MAX_ROWS ? 'xl' : 'l'
}

/** A `draw` shape record (position, size, props) for a highlighter stroke. `line`: the box is one line of text. */
export function highlightShape(box: Box, style: HighlightStyle, size?: Size, line = false) {
  const s = size ?? autoHighlightSize(box, style, line)
  const abs = highlightPoints(box, style, s, line)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < abs.length; i += 3) {
    minX = Math.min(minX, abs[i]!)
    minY = Math.min(minY, abs[i + 1]!)
    maxX = Math.max(maxX, abs[i]!)
    maxY = Math.max(maxY, abs[i + 1]!)
  }
  const points = abs.map((v, i) => (i % 3 === 0 ? Math.round((v - minX) * 10) / 10 : i % 3 === 1 ? Math.round((v - minY) * 10) / 10 : v))
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY), size: s, points }
}
