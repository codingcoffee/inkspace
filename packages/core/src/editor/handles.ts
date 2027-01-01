/**
 * Selection handles, shared by the overlay (drawing) and the select tool
 * (hit-testing), so what you see is exactly what you can grab.
 */
import { boxCenter, type Box } from '../geometry/box'
import { routeArrow } from '../geometry/shape-geometry'
import { dist, rotate, type Vec } from '../geometry/vec'
import type { ResizeHandle } from '../shapes/types'
import type { Editor } from './Editor'

export type HandleId = ResizeHandle | 'rotate' | 'arrow-start' | 'arrow-end' | 'arrow-mid' | `arrow-point-${number}` | `arrow-add-${number}`

export interface SelectionFrame {
  /** Unrotated box in page space. */
  box: Box
  rotation: number
  ids: string[]
}

export interface Handle {
  id: HandleId
  /** Screen position. */
  x: number
  y: number
  cursor: string
}

export function getSelectionFrame(editor: Editor): SelectionFrame | null {
  const ids = editor.selectedIds.peek()
  if (!ids.length) return null
  if (ids.length === 1) {
    const s = editor.getShape(ids[0]!)
    if (!s) return null
    if (s.type !== 'arrow' && s.type !== 'group' && s.type !== 'draw') return { box: { x: s.x, y: s.y, w: s.w, h: s.h }, rotation: s.rotation, ids }
    if (s.type === 'draw') return { box: { x: s.x, y: s.y, w: s.w, h: s.h }, rotation: s.rotation, ids }
  }
  const b = editor.selectionBounds.peek()
  return b ? { box: b, rotation: 0, ids } : null
}

const RESIZE_POS: Record<ResizeHandle, [number, number]> = {
  top_left: [0, 0], top: [0.5, 0], top_right: [1, 0], right: [1, 0.5],
  bottom_right: [1, 1], bottom: [0.5, 1], bottom_left: [0, 1], left: [0, 0.5],
}

const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize']

/** Resize cursor for a handle, accounting for rotation. */
export function resizeCursor(handle: ResizeHandle, rotation: number): string {
  const base: Record<ResizeHandle, number> = { top: 0, top_right: 1, right: 2, bottom_right: 3, bottom: 0, bottom_left: 1, left: 2, top_left: 3 }
  const steps = Math.round((rotation / Math.PI) * 4)
  return CURSORS[(((base[handle] + steps) % 4) + 4) % 4]!
}

export function getHandles(editor: Editor): Handle[] {
  const ids = editor.selectedIds.peek()
  if (!ids.length || editor.readOnly.peek()) return []
  if (editor.editingId.peek()) return []
  if (ids.length === 1) {
    const s = editor.getShape(ids[0]!)
    if (!s || s.locked) return []
    if (s.type === 'arrow') {
      const r = routeArrow(s, editor.store)
      const start = editor.pageToScreen(r.start)
      const end = editor.pageToScreen(r.end)
      const mid = editor.pageToScreen(r.mid)
      const handles: Handle[] = [
        { id: 'arrow-start', ...start, cursor: 'grab' },
        { id: 'arrow-end', ...end, cursor: 'grab' },
      ]
      // An elbow without a middle segment has nothing to slide.
      const points = (s.props.points ?? []) as Vec[]
      if (r.elbow && !points.length && dist(start, end) > 40 && dist(r.elbow[1]!, r.elbow[2]!) >= 1) handles.push({ id: 'arrow-mid', ...mid, cursor: 'grab' })
      points.forEach((p, i) => handles.push({ id: `arrow-point-${i}`, ...editor.pageToScreen(p), cursor: 'grab' }))
      // Dragging the middle of a leg adds a waypoint there.
      const stops = [start, ...points.map((p) => editor.pageToScreen(p)), end]
      r.legs.forEach((p, i) => {
        if (dist(stops[i]!, stops[i + 1]!) > 40) handles.push({ id: `arrow-add-${i}`, ...editor.pageToScreen(p), cursor: 'grab' })
      })
      return handles
    }
  }
  const frame = getSelectionFrame(editor)
  if (!frame) return []
  const single = ids.length === 1 ? editor.getShape(ids[0]!) : null
  const util = single ? editor.getUtil(single.type) : null
  if (single && util?.canResize?.(single) === false) return []
  const { box, rotation } = frame
  const c = boxCenter(box)
  const z = editor.camera.peek().z
  const sw = box.w * z
  const sh = box.h * z
  const handles: Handle[] = []
  for (const [id, [fx, fy]] of Object.entries(RESIZE_POS) as [ResizeHandle, [number, number]][]) {
    const isEdge = fx === 0.5 || fy === 0.5
    // Tiny selections only get corners (or nothing for very thin ones).
    if (isEdge && (sw < 36 || sh < 36)) continue
    if (fx === 0.5 && sh < 8) continue
    if (fy === 0.5 && sw < 8) continue
    const p = rotate({ x: box.x + box.w * fx, y: box.y + box.h * fy }, rotation, c)
    handles.push({ id, ...editor.pageToScreen(p), cursor: resizeCursor(id, rotation) })
  }
  const canRotate = !single || (util?.canRotate?.(single) ?? true)
  if (canRotate) {
    const top = rotate({ x: box.x + box.w / 2, y: box.y }, rotation, c)
    const s = editor.pageToScreen(top)
    const dir = rotate({ x: 0, y: -1 }, rotation)
    handles.push({ id: 'rotate', x: s.x + dir.x * 26, y: s.y + dir.y * 26, cursor: 'grab' })
  }
  return handles
}

/** The handle under a screen point. Corners have an outer zone that rotates. */
export function hitHandle(editor: Editor, screen: Vec, pointerType = 'mouse'): Handle | null {
  const handles = getHandles(editor)
  const r = pointerType === 'touch' ? 18 : 9
  let best: Handle | null = null
  let bestD = Infinity
  for (const h of handles) {
    const d = dist(screen, h)
    if (d <= r && d < bestD) {
      best = h
      bestD = d
    }
  }
  if (best) return best
  // Edges: anywhere along the selection side, not just the midpoint.
  const frame = getSelectionFrame(editor)
  if (!frame || !handles.some((h) => h.id === 'top_left')) return null
  const { box, rotation } = frame
  const c = boxCenter(box)
  const p = rotate(editor.screenToPage(screen), -rotation, c)
  const z = editor.camera.peek().z
  const m = 5 / z
  const inX = p.x > box.x + m && p.x < box.x + box.w - m
  const inY = p.y > box.y + m && p.y < box.y + box.h - m
  const edge = (id: ResizeHandle): Handle => ({ id, x: screen.x, y: screen.y, cursor: resizeCursor(id, rotation) })
  if (box.w * z >= 36 && box.h * z >= 36) {
    if (inX && Math.abs(p.y - box.y) <= m) return edge('top')
    if (inX && Math.abs(p.y - box.y - box.h) <= m) return edge('bottom')
    if (inY && Math.abs(p.x - box.x) <= m) return edge('left')
    if (inY && Math.abs(p.x - box.x - box.w) <= m) return edge('right')
  }
  // Rotation zones just outside the corners.
  if (handles.some((h) => h.id === 'rotate')) {
    for (const h of handles) {
      if (!['top_left', 'top_right', 'bottom_left', 'bottom_right'].includes(h.id)) continue
      const d = dist(screen, h)
      if (d > r && d < r + 14) {
        const local = rotate(editor.screenToPage(screen), -rotation, c)
        const outside = local.x < box.x || local.x > box.x + box.w || local.y < box.y || local.y > box.y + box.h
        if (outside) return { id: 'rotate', x: h.x, y: h.y, cursor: 'grab' }
      }
    }
  }
  return null
}
