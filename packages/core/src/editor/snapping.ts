/**
 * Snapping of moving boxes and resized edges to other shapes' edges and
 * centres. Returns the corrective delta and guide lines to draw.
 */
import { boxesOverlap, expandBox, type Box } from '../geometry/box'
import type { Editor } from './Editor'

export interface SnapLine {
  x?: number
  y?: number
  from: number
  to: number
}

export interface SnapResult {
  dx: number
  dy: number
  lines: SnapLine[]
}

interface Candidates {
  xs: { v: number; box: Box }[]
  ys: { v: number; box: Box }[]
}

/** Collect snap targets: visible shapes not being moved. */
export function snapCandidates(editor: Editor, exclude: Set<string>): Candidates {
  const viewport = expandBox(editor.getViewportPageBounds(), 100)
  const xs: Candidates['xs'] = []
  const ys: Candidates['ys'] = []
  for (const s of editor.getPageShapes()) {
    if (exclude.has(s.id) || s.type === 'arrow' || s.type === 'draw' || s.type === 'group') continue
    if (s.parentId && exclude.has(s.parentId)) continue
    const b = editor.getShapeBounds(s.id)
    if (!b || !boxesOverlap(b, viewport)) continue
    xs.push({ v: b.x, box: b }, { v: b.x + b.w / 2, box: b }, { v: b.x + b.w, box: b })
    ys.push({ v: b.y, box: b }, { v: b.y + b.h / 2, box: b }, { v: b.y + b.h, box: b })
  }
  return { xs, ys }
}

function best(values: number[], targets: { v: number; box: Box }[], threshold: number) {
  let delta = Infinity
  for (const v of values) {
    for (const t of targets) {
      const d = t.v - v
      if (Math.abs(d) < Math.abs(delta) && Math.abs(d) <= threshold) delta = d
    }
  }
  return Number.isFinite(delta) ? delta : 0
}

function linesFor(axis: 'x' | 'y', moved: Box, targets: { v: number; box: Box }[]): SnapLine[] {
  const values = axis === 'x' ? [moved.x, moved.x + moved.w / 2, moved.x + moved.w] : [moved.y, moved.y + moved.h / 2, moved.y + moved.h]
  const out: SnapLine[] = []
  for (const v of values) {
    const hits = targets.filter((t) => Math.abs(t.v - v) < 0.01)
    if (!hits.length) continue
    if (axis === 'x') {
      const ys = hits.flatMap((h) => [h.box.y, h.box.y + h.box.h]).concat(moved.y, moved.y + moved.h)
      out.push({ x: v, from: Math.min(...ys), to: Math.max(...ys) })
    } else {
      const xs = hits.flatMap((h) => [h.box.x, h.box.x + h.box.w]).concat(moved.x, moved.x + moved.w)
      out.push({ y: v, from: Math.min(...xs), to: Math.max(...xs) })
    }
  }
  return out
}

/** Snap a box being translated. */
export function snapBox(editor: Editor, box: Box, c: Candidates): SnapResult {
  const threshold = 7 / editor.camera.peek().z
  const dx = best([box.x, box.x + box.w / 2, box.x + box.w], c.xs, threshold)
  const dy = best([box.y, box.y + box.h / 2, box.y + box.h], c.ys, threshold)
  const moved = { ...box, x: box.x + dx, y: box.y + dy }
  return {
    dx,
    dy,
    lines: [...linesFor('x', moved, c.xs), ...linesFor('y', moved, c.ys)],
  }
}

/** Snap the moving edges of a resize. `edges` says which sides move. */
export function snapEdges(editor: Editor, box: Box, edges: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean }, c: Candidates): SnapResult {
  const threshold = 7 / editor.camera.peek().z
  const xv = edges.left ? [box.x] : edges.right ? [box.x + box.w] : []
  const yv = edges.top ? [box.y] : edges.bottom ? [box.y + box.h] : []
  const dx = xv.length ? best(xv, c.xs, threshold) : 0
  const dy = yv.length ? best(yv, c.ys, threshold) : 0
  const moved = {
    x: edges.left ? box.x + dx : box.x,
    y: edges.top ? box.y + dy : box.y,
    w: box.w + (edges.left ? -dx : edges.right ? dx : 0),
    h: box.h + (edges.top ? -dy : edges.bottom ? dy : 0),
  }
  const lines: SnapLine[] = []
  if (dx || xv.length) lines.push(...linesFor('x', moved, c.xs).filter((l) => xv.some((v) => Math.abs(l.x! - (v + dx)) < 0.01)))
  if (dy || yv.length) lines.push(...linesFor('y', moved, c.ys).filter((l) => yv.some((v) => Math.abs(l.y! - (v + dy)) < 0.01)))
  return { dx, dy, lines }
}
