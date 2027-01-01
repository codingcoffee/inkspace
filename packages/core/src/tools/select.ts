/**
 * The select tool: click/shift-click selection, brush selection, and the
 * translate / resize / rotate / arrow-handle interactions. Every interaction
 * recomputes from its starting snapshot, so long drags never drift.
 */
import { boxCenter, boxContainsPoint, unionBoxes, type Box } from '../geometry/box'
import { mapArrow, routeArrow } from '../geometry/shape-geometry'
import { angle, dist, distToSegment, rotate, type Vec } from '../geometry/vec'
import type { Editor } from '../editor/Editor'
import { getSelectionFrame, hitHandle, type HandleId, type SelectionFrame } from '../editor/handles'
import type { PointerInfo } from '../editor/input'
import { snapBox, snapCandidates, snapEdges } from '../editor/snapping'
import type { AnyShape, Terminal } from '../model/schema'
import type { ShapePatch } from '../model/store'
import type { ResizeHandle } from '../shapes/types'
import { dragThreshold, type Tool } from './types'

interface Interaction {
  move(info: PointerInfo): void
  end(info: PointerInfo): void
  cancel(): void
}

type Pending =
  | { kind: 'canvas'; info: PointerInfo }
  | { kind: 'shape'; info: PointerInfo; id: string; hitId: string; wasSelected: boolean }
  | { kind: 'handle'; info: PointerInfo; handle: HandleId }

export class SelectTool implements Tool {
  id = 'select'
  private pending: Pending | null = null
  private interaction: Interaction | null = null

  constructor(private editor: Editor) {}

  onExit() {
    this.onCancel()
    this.editor.hoveredId.set(null)
  }

  onPointerDown(info: PointerInfo) {
    const ed = this.editor
    const handle = hitHandle(ed, info.screen, info.pointerType)
    if (handle) {
      this.pending = { kind: 'handle', info, handle: handle.id }
      return
    }
    const hit = ed.hitTest(info.point)
    const selected = ed.selectedIds.peek()
    if (hit) {
      const id = ed.getSelectableAncestor(hit.id)
      const wasSelected = selected.includes(id)
      if (info.shift) {
        if (!wasSelected) ed.select([...selected, id])
      } else if (!wasSelected) ed.select([id])
      this.pending = { kind: 'shape', info, id, hitId: hit.id, wasSelected }
      return
    }
    const b = ed.selectionBounds.peek()
    if (selected.length > 1 && b && boxContainsPoint(b, info.point) && !info.shift) {
      this.pending = { kind: 'shape', info, id: selected[0]!, hitId: selected[0]!, wasSelected: true }
      return
    }
    if (!info.shift) ed.select([])
    this.pending = { kind: 'canvas', info }
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (this.interaction) {
      this.interaction.move(info)
      return
    }
    const p = this.pending
    if (p) {
      if (dist(info.screen, p.info.screen) < dragThreshold(info)) return
      if (ed.readOnly.peek() && p.kind !== 'canvas') return
      this.interaction = this.startInteraction(p, info)
      this.pending = null
      this.interaction?.move(info)
      return
    }
    // Hover feedback.
    const handle = hitHandle(ed, info.screen, info.pointerType)
    ed.root.style.cursor = handle ? (handle.id === 'rotate' ? 'var(--inkspace-cursor-rotate)' : handle.cursor) : ''
    const hit = handle ? null : ed.hitTest(info.point)
    ed.hoveredId.set(hit ? ed.getSelectableAncestor(hit.id) : null)
  }

  onPointerUp(info: PointerInfo) {
    const ed = this.editor
    if (this.interaction) {
      this.interaction.end(info)
      this.interaction = null
      ed.gesture.set(null)
      return
    }
    const p = this.pending
    this.pending = null
    if (p?.kind !== 'shape') return
    const selected = ed.selectedIds.peek()
    if (info.shift && p.wasSelected) {
      ed.select(selected.filter((id) => id !== p.id))
      return
    }
    if (!info.shift && selected.length > 1 && p.wasSelected) {
      ed.select([ed.getSelectableAncestor(p.hitId)])
      return
    }
    // Second click on a selected group drills into it.
    const shape = ed.getShape(p.id)
    if (!info.shift && p.wasSelected && shape?.type === 'group' && p.hitId !== p.id) {
      ed.focusedGroupId.set(p.id)
      ed.select([ed.getSelectableAncestor(p.hitId)])
    }
  }

  onDoubleClick(info: PointerInfo) {
    const ed = this.editor
    if (ed.readOnly.peek()) return
    const hit = ed.hitTest(info.point)
    if (!hit) {
      if (!ed.isToolEnabled('text')) return
      // Double-click on empty canvas: start a text note right there.
      const fontPx = 19
      const s = ed.createShape({ type: 'text', x: info.point.x, y: info.point.y - fontPx * 0.75, w: 24, h: 28, props: ed.stylesFor('text') })
      ed.startEditing(s.id, { created: true })
      return
    }
    const outer = ed.getSelectableAncestor(hit.id)
    if (outer !== hit.id && ed.getShape(outer)?.type === 'group') {
      ed.focusedGroupId.set(outer)
      ed.select([ed.getSelectableAncestor(hit.id)])
      return
    }
    if (hit.type === 'frame') {
      editFrameName(ed, hit)
      return
    }
    if (ed.canEditText(hit.id)) ed.startEditing(hit.id)
  }

  onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && (this.interaction || this.pending)) {
      this.onCancel()
      return true
    }
  }

  onCancel() {
    this.interaction?.cancel()
    this.interaction = null
    this.pending = null
    this.editor.gesture.set(null)
  }

  private startInteraction(p: Pending, info: PointerInfo): Interaction | null {
    const ed = this.editor
    switch (p.kind) {
      case 'canvas':
        ed.gesture.set('brushing')
        return new BrushInteraction(ed, p.info, info.shift)
      case 'shape':
        ed.gesture.set('translating')
        return new TranslateInteraction(ed, p.info, info.alt)
      case 'handle':
        if (p.handle === 'rotate') {
          ed.gesture.set('rotating')
          return new RotateInteraction(ed, p.info)
        }
        if (p.handle.startsWith('arrow-')) {
          ed.gesture.set('arrow-handle')
          return new ArrowHandleInteraction(ed, p.handle)
        }
        ed.gesture.set('resizing')
        return new ResizeInteraction(ed, p.handle as ResizeHandle)
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Selected ids without those whose ancestor is also selected. */
function topLevel(editor: Editor, ids: string[]): string[] {
  const set = new Set(ids)
  return ids.filter((id) => {
    let p = editor.getShape(id)?.parentId
    while (p) {
      if (set.has(p)) return false
      p = editor.getShape(p)?.parentId
    }
    return true
  })
}

/** Ids plus all descendants. */
function withDescendants(editor: Editor, ids: string[]): string[] {
  const out = new Set<string>()
  for (const id of ids) {
    out.add(id)
    for (const d of editor.store.getDescendants(id)) out.add(d)
  }
  return [...out]
}

function editFrameName(editor: Editor, frame: AnyShape) {
  const input = document.createElement('input')
  input.className = 'inkspace-frame-name-input'
  input.value = frame.props.name ?? ''
  const p = editor.pageToScreen({ x: frame.x, y: frame.y })
  input.style.left = `${p.x}px`
  input.style.top = `${p.y - 26}px`
  editor.root.append(input)
  input.focus()
  input.select()
  let done = false
  const finish = (save: boolean) => {
    if (done) return
    done = true
    if (save && input.value.trim() !== frame.props.name) editor.updateShape(frame.id, { props: { name: input.value.trim() || 'Frame' } })
    input.remove()
    editor.root.focus({ preventScroll: true })
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') finish(true)
    if (e.key === 'Escape') finish(false)
  })
  input.addEventListener('blur', () => finish(true))
}

// ---------------------------------------------------------------------------
// Brush
// ---------------------------------------------------------------------------

class BrushInteraction implements Interaction {
  private initial: string[]
  constructor(private editor: Editor, private start: PointerInfo, additive: boolean) {
    this.initial = additive ? editor.selectedIds.peek() : []
  }

  move(info: PointerInfo) {
    const ed = this.editor
    const a = this.start.point
    const b = info.point
    const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
    ed.brush.set(box)
    const hits = new Set(this.initial)
    for (const s of ed.getShapesInBox(box, !info.alt)) {
      const id = ed.getSelectableAncestor(s.id)
      // A frame is selected only when fully enclosed; otherwise its children are.
      if (ed.getShape(id)?.type === 'frame' && !ed.getShapesInBox(box, false).some((x) => x.id === id)) continue
      hits.add(id)
    }
    ed.select(topLevel(ed, [...hits]))
  }

  end() {
    this.editor.brush.set(null)
  }

  cancel() {
    this.editor.brush.set(null)
    this.editor.select(this.initial)
  }
}

// ---------------------------------------------------------------------------
// Translate
// ---------------------------------------------------------------------------

class TranslateInteraction implements Interaction {
  private ids: string[]
  private applied = { x: 0, y: 0 }
  private startBox: Box
  private candidates: ReturnType<typeof snapCandidates>
  private moving: Set<string>

  constructor(private editor: Editor, private start: PointerInfo, duplicate: boolean) {
    editor.mark()
    let ids = topLevel(editor, editor.selectedIds.peek()).filter((id) => !editor.getShape(id)?.locked)
    if (duplicate) ids = editor.duplicate(ids, { x: 0, y: 0 })
    this.ids = ids
    this.moving = new Set(withDescendants(editor, ids))
    this.startBox = unionBoxes(ids.map((id) => editor.getShapeBounds(id)!).filter(Boolean)) ?? { x: 0, y: 0, w: 0, h: 0 }
    this.candidates = snapCandidates(editor, this.moving)
  }

  move(info: PointerInfo) {
    const ed = this.editor
    let dx = info.point.x - this.start.point.x
    let dy = info.point.y - this.start.point.y
    if (info.shift) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0
      else dx = 0
    }
    let lines: ReturnType<typeof snapBox>['lines'] = []
    if (!info.mod) {
      const snap = snapBox(ed, { ...this.startBox, x: this.startBox.x + dx, y: this.startBox.y + dy }, this.candidates)
      if (!info.shift || dx) dx += snap.dx
      if (!info.shift || dy) dy += snap.dy
      lines = snap.lines
    }
    ed.snapLines.set(lines)
    const ix = dx - this.applied.x
    const iy = dy - this.applied.y
    if (ix || iy) {
      ed.translate(this.ids, ix, iy)
      this.applied = { x: dx, y: dy }
    }
  }

  end() {
    const ed = this.editor
    ed.snapLines.set([])
    this.reparent()
    ed.mark()
  }

  /** Drop shapes into (or out of) frames. */
  private reparent() {
    const ed = this.editor
    const patches: [string, ShapePatch][] = []
    for (const id of this.ids) {
      const s = ed.getShape(id)
      if (!s || s.type === 'frame') continue
      const parent = s.parentId ? ed.getShape(s.parentId) : null
      if (parent && parent.type === 'group') continue
      const b = ed.getShapeBounds(id)
      if (!b) continue
      const frame = ed.getFrameAt(boxCenter(b), this.moving)
      const next = frame?.id ?? null
      if (next !== (s.parentId ?? null)) patches.push([id, { parentId: next, index: ed.store.topIndex(s.pageId, next) }])
    }
    if (patches.length) ed.updateShapes(patches)
  }

  cancel() {
    const ed = this.editor
    ed.translate(this.ids, -this.applied.x, -this.applied.y)
    ed.snapLines.set([])
  }
}

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------

const HANDLE_FACTORS: Record<ResizeHandle, { x: -1 | 0 | 1; y: -1 | 0 | 1 }> = {
  top_left: { x: -1, y: -1 }, top: { x: 0, y: -1 }, top_right: { x: 1, y: -1 }, right: { x: 1, y: 0 },
  bottom_right: { x: 1, y: 1 }, bottom: { x: 0, y: 1 }, bottom_left: { x: -1, y: 1 }, left: { x: -1, y: 0 },
}

class ResizeInteraction implements Interaction {
  private frame: SelectionFrame
  private initial = new Map<string, AnyShape>()
  private targets: string[]
  private candidates: ReturnType<typeof snapCandidates>
  private lockAspect = false

  constructor(private editor: Editor, private handle: ResizeHandle) {
    editor.mark()
    this.frame = getSelectionFrame(editor)!
    const top = topLevel(editor, this.frame.ids)
    // Groups scale their members; frames resize alone.
    this.targets = top.flatMap((id) => (editor.getShape(id)?.type === 'group' ? withDescendants(editor, [id]) : [id]))
    for (const id of this.targets) this.initial.set(id, editor.getShape(id)!)
    this.candidates = snapCandidates(editor, new Set(withDescendants(editor, top)))
    if (top.length === 1) {
      const s = editor.getShape(top[0]!)!
      this.lockAspect = !!editor.getUtil(s.type).lockAspect?.(s)
    }
  }

  move(info: PointerInfo) {
    const ed = this.editor
    const { box, rotation } = this.frame
    const c0 = boxCenter(box)
    const f = HANDLE_FACTORS[this.handle]
    const local = rotate(info.point, -rotation, c0)
    let x1 = box.x
    let y1 = box.y
    let x2 = box.x + box.w
    let y2 = box.y + box.h
    if (f.x === -1) x1 = local.x
    if (f.x === 1) x2 = local.x
    if (f.y === -1) y1 = local.y
    if (f.y === 1) y2 = local.y
    if (info.alt) {
      // Resize from the centre.
      if (f.x === -1) x2 = c0.x + (c0.x - x1)
      if (f.x === 1) x1 = c0.x - (x2 - c0.x)
      if (f.y === -1) y2 = c0.y + (c0.y - y1)
      if (f.y === 1) y1 = c0.y - (y2 - c0.y)
    }
    let nb: Box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }

    if ((info.shift || this.lockAspect) && box.w && box.h) {
      const ratio = box.w / box.h
      if (f.x === 0) nb = { ...nb, w: nb.h * ratio, x: c0.x - (nb.h * ratio) / 2 }
      else if (f.y === 0) nb = { ...nb, h: nb.w / ratio, y: c0.y - nb.w / ratio / 2 }
      else {
        const w = Math.max(nb.w, nb.h * ratio)
        const h = w / ratio
        nb = { x: f.x === -1 ? (info.alt ? c0.x - w / 2 : box.x + box.w - w) : info.alt ? c0.x - w / 2 : box.x, y: f.y === -1 ? (info.alt ? c0.y - h / 2 : box.y + box.h - h) : info.alt ? c0.y - h / 2 : box.y, w, h }
      }
    }

    if (!rotation && !info.mod && !info.shift && !this.lockAspect) {
      const snap = snapEdges(ed, nb, { left: f.x === -1, right: f.x === 1, top: f.y === -1, bottom: f.y === 1 }, this.candidates)
      if (f.x === -1) {
        nb.x += snap.dx
        nb.w -= snap.dx
      } else if (f.x === 1) nb.w += snap.dx
      if (f.y === -1) {
        nb.y += snap.dy
        nb.h -= snap.dy
      } else if (f.y === 1) nb.h += snap.dy
      ed.snapLines.set(snap.lines)
    } else ed.snapLines.set([])

    nb.w = Math.max(1, nb.w)
    nb.h = Math.max(1, nb.h)
    const sx = box.w ? nb.w / box.w : 1
    const sy = box.h ? nb.h / box.h : 1

    const patches: [string, ShapePatch][] = []
    const single = this.targets.length === 1 && this.frame.ids.length === 1
    for (const [id, s] of this.initial) {
      const util = ed.getUtil(s.type)
      if (s.type === 'group') continue
      if (s.type === 'arrow') {
        patches.push([id, { props: mapArrow(s.props, (p) => ({ x: nb.x + (p.x - box.x) * sx, y: nb.y + (p.y - box.y) * sy })) }])
        continue
      }
      let target: Box
      if (single) {
        // Keep the rotated frame anchored: move the new centre back into page space.
        const nc = rotate(boxCenter(nb), rotation, c0)
        target = { x: nc.x - nb.w / 2, y: nc.y - nb.h / 2, w: nb.w, h: nb.h }
      } else {
        target = { x: nb.x + (s.x - box.x) * sx, y: nb.y + (s.y - box.y) * sy, w: s.w * sx, h: s.h * sy }
      }
      const min = util.minSize ?? { w: 4, h: 4 }
      target.w = Math.max(min.w, target.w)
      target.h = Math.max(min.h, target.h)
      const patch = util.onResize?.(s, { initial: s, box: target, scaleX: sx, scaleY: sy, handle: this.handle }) ?? { x: target.x, y: target.y, w: target.w, h: target.h }
      patches.push([id, patch])
    }
    ed.updateShapes(patches)
  }

  end() {
    this.editor.snapLines.set([])
    this.editor.mark()
  }

  cancel() {
    const ed = this.editor
    ed.updateShapes([...this.initial].map(([id, s]) => [id, { x: s.x, y: s.y, w: s.w, h: s.h, props: s.props }]))
    ed.snapLines.set([])
  }
}

// ---------------------------------------------------------------------------
// Rotate
// ---------------------------------------------------------------------------

class RotateInteraction implements Interaction {
  private center: Vec
  private startAngle: number
  private initial = new Map<string, AnyShape>()

  constructor(private editor: Editor, start: PointerInfo) {
    editor.mark()
    const frame = getSelectionFrame(editor)!
    this.center = boxCenter(frame.box)
    this.startAngle = angle(this.center, start.point)
    const top = topLevel(editor, frame.ids)
    for (const id of withDescendants(editor, top)) {
      const s = editor.getShape(id)
      if (s && s.type !== 'group') this.initial.set(id, s)
    }
  }

  move(info: PointerInfo) {
    let delta = angle(this.center, info.point) - this.startAngle
    const first = this.initial.values().next().value as AnyShape | undefined
    const base = this.initial.size === 1 && first ? first.rotation : 0
    if (info.shift) {
      const step = Math.PI / 12
      delta = Math.round((base + delta) / step) * step - base
    } else {
      // Gentle magnet to right angles.
      const total = base + delta
      const nearest = Math.round(total / (Math.PI / 2)) * (Math.PI / 2)
      if (Math.abs(total - nearest) < 0.04) delta = nearest - base
    }
    const patches: [string, ShapePatch][] = []
    for (const [id, s] of this.initial) {
      if (s.type === 'arrow') {
        patches.push([id, { props: mapArrow(s.props, (p) => rotate(p, delta, this.center)) }])
        continue
      }
      const c = rotate({ x: s.x + s.w / 2, y: s.y + s.h / 2 }, delta, this.center)
      patches.push([id, { x: c.x - s.w / 2, y: c.y - s.h / 2, rotation: normalizeAngle(s.rotation + delta) }])
    }
    this.editor.updateShapes(patches)
  }

  end() {
    this.editor.mark()
  }

  cancel() {
    this.editor.updateShapes([...this.initial].map(([id, s]) => [id, { x: s.x, y: s.y, rotation: s.rotation, props: s.props }]))
  }
}

const normalizeAngle = (a: number) => {
  const t = Math.PI * 2
  return Math.abs(a % t) < 1e-6 ? 0 : ((a % t) + t) % t
}

// ---------------------------------------------------------------------------
// Arrow handles
// ---------------------------------------------------------------------------

class ArrowHandleInteraction implements Interaction {
  private arrow: AnyShape

  constructor(private editor: Editor, private handle: HandleId) {
    editor.mark()
    this.arrow = editor.getShape(editor.selectedIds.peek()[0]!)!
  }

  move(info: PointerInfo) {
    const ed = this.editor
    const a = this.arrow
    if (this.handle === 'arrow-mid') {
      const r = routeArrow(a, ed.store)
      const [, m1, m2] = r.elbow!
      const horizontal = Math.abs(m1!.x - m2!.x) <= Math.abs(m1!.y - m2!.y)
      const moved = horizontal ? info.point.x - r.mid.x : info.point.y - r.mid.y
      ed.updateShape(a.id, { props: { bend: Math.round(a.props.bend + moved) } })
      return
    }
    const waypoint = /^arrow-(point|add)-(\d+)$/.exec(this.handle)
    if (waypoint) {
      this.moveWaypoint(info.point, Number(waypoint[2]), waypoint[1] === 'add')
      return
    }
    const key = this.handle === 'arrow-start' ? 'start' : 'end'
    const target = info.mod ? null : ed.getBindingTarget(info.point, new Set([a.id]))
    ed.bindingTargetId.set(target?.id ?? null)
    let p = info.point
    if (!target && info.shift) {
      const other = routeArrow(ed.getShape(a.id)!, ed.store)[key === 'start' ? 'end' : 'start']
      p = snapAngle(other, p)
    }
    ed.updateShape(a.id, { props: { [key]: ed.terminalFor(p, target, info.alt) } })
  }

  /** Move waypoint `i`, or add one on leg `i`. Back in line with its neighbours, it goes away. */
  private moveWaypoint(p: Vec, i: number, add: boolean) {
    const ed = this.editor
    const { route, points: before = [] } = this.arrow.props as { route: string; points?: Vec[] }
    const points = before.slice()
    points.splice(i, add ? 0 : 1, { x: p.x, y: p.y })
    const r = routeArrow(this.arrow, ed.store)
    const stops = [r.start, ...points, r.end]
    if (distToSegment(p, stops[i]!, stops[i + 2]!) < 6 / ed.camera.peek().z) points.splice(i, 1)
    // The first waypoint of a plain arrow bends it smoothly.
    const plain = add && !before.length
    ed.updateShape(this.arrow.id, { props: { points, bend: plain ? 0 : this.arrow.props.bend, route: plain && points.length ? 'curve' : route } })
  }

  end() {
    const ed = this.editor
    ed.bindingTargetId.set(null)
    raiseOverTarget(ed, this.arrow.id)
    ed.mark()
  }

  cancel() {
    const ed = this.editor
    ed.bindingTargetId.set(null)
    ed.updateShape(this.arrow.id, { props: { points: [], ...this.arrow.props } })
  }
}

/** An arrow that ends inside a shape must be drawn above it, or its tip would be hidden. */
function raiseOverTarget(ed: Editor, id: string) {
  const arrow = ed.getShape(id)
  if (!arrow) return
  const order = ed.getPageShapes().map((s) => s.id)
  const at = order.indexOf(id)
  const hidden = [arrow.props.start, arrow.props.end].some((t: Terminal) => 'shapeId' in t && t.exact && order.indexOf(t.shapeId) > at)
  if (hidden) ed.bringToFront([id])
}

/** Snap the segment from `origin` to `p` to 15° increments. */
export function snapAngle(origin: Vec, p: Vec): Vec {
  const a = angle(origin, p)
  const step = Math.PI / 12
  const snapped = Math.round(a / step) * step
  const d = dist(origin, p)
  return { x: origin.x + Math.cos(snapped) * d, y: origin.y + Math.sin(snapped) * d }
}
