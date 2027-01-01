/** Creation tools: box shapes (geo, sticky, text, doc, frame, node), arrows/lines, freehand. */
import { boxContainsBox, type Box } from '../geometry/box'
import { dist, type Vec } from '../geometry/vec'
import type { Editor } from '../editor/Editor'
import type { PointerInfo } from '../editor/input'
import { snapCandidates, snapEdges } from '../editor/snapping'
import { DEFAULT_SIZE } from '../model/schema'
import { snapAngle } from './select'
import { dragThreshold, type Tool } from './types'

/** Click to drop a default-sized shape, or drag to draw its box. */
export class BoxCreateTool implements Tool {
  private start: PointerInfo | null = null
  private createdId: string | null = null
  private candidates: ReturnType<typeof snapCandidates> | null = null

  constructor(
    private editor: Editor,
    readonly id: string,
    private type: string,
    private opts: { editOnCreate?: boolean; extraProps?: () => Record<string, unknown> } = {},
  ) {}

  onPointerDown(info: PointerInfo) {
    this.start = info
    this.editor.mark()
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (!this.start) return
    if (!this.createdId) {
      if (dist(info.screen, this.start.screen) < dragThreshold(info)) return
      ed.gesture.set('creating')
      this.candidates = snapCandidates(ed, new Set())
      const s = ed.createShape({ type: this.type, x: this.start.point.x, y: this.start.point.y, w: 1, h: 1, props: this.props() })
      this.createdId = s.id
      ed.select([s.id])
    }
    const a = this.start.point
    let b = info.point
    if (info.shift) {
      const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      b = { x: a.x + Math.sign(b.x - a.x || 1) * d, y: a.y + Math.sign(b.y - a.y || 1) * d }
    }
    let box: Box = info.alt
      ? { x: a.x - Math.abs(b.x - a.x), y: a.y - Math.abs(b.y - a.y), w: Math.abs(b.x - a.x) * 2, h: Math.abs(b.y - a.y) * 2 }
      : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
    if (!info.mod && !info.shift && !info.alt && this.candidates) {
      const snap = snapEdges(ed, box, { left: b.x < a.x, right: b.x >= a.x, top: b.y < a.y, bottom: b.y >= a.y }, this.candidates)
      if (b.x < a.x) {
        box.x += snap.dx
        box.w -= snap.dx
      } else box.w += snap.dx
      if (b.y < a.y) {
        box.y += snap.dy
        box.h -= snap.dy
      } else box.h += snap.dy
      ed.snapLines.set(snap.lines)
    }
    box = { ...box, w: Math.max(1, box.w), h: Math.max(1, box.h) }
    const patch: Record<string, unknown> = { ...box }
    if (this.type === 'text') patch.props = { autoSize: false }
    ed.updateShape(this.createdId!, patch)
  }

  onPointerUp(info: PointerInfo) {
    const ed = this.editor
    const start = this.start
    this.start = null
    ed.snapLines.set([])
    ed.gesture.set(null)
    if (!start) return
    let id = this.createdId
    this.createdId = null
    if (!id) {
      const size = DEFAULT_SIZE[this.type] ?? { w: 120, h: 80 }
      const p = info.point
      const isText = this.type === 'text'
      const s = ed.createShape({
        type: this.type,
        x: isText ? p.x : p.x - size.w / 2,
        y: isText ? p.y - 14 : p.y - size.h / 2,
        w: isText ? 24 : size.w,
        h: isText ? 28 : size.h,
        props: this.props(),
      })
      id = s.id
    }
    if (this.type === 'frame') this.adoptChildren(id)
    ed.mark()
    ed.completeCreation([id], !!this.opts.editOnCreate)
  }

  onCancel() {
    if (this.createdId) this.editor.deleteShapes([this.createdId])
    this.createdId = null
    this.start = null
    this.editor.snapLines.set([])
    this.editor.gesture.set(null)
  }

  private props() {
    return { ...this.editor.stylesFor(this.type), ...(this.opts.extraProps?.() ?? {}) }
  }

  /** A new frame takes in the top-level shapes it fully covers. */
  private adoptChildren(frameId: string) {
    const ed = this.editor
    const f = ed.getShape(frameId)!
    const box = { x: f.x, y: f.y, w: f.w, h: f.h }
    const kids = ed.getPageShapes().filter((s) => s.id !== frameId && !s.parentId && s.type !== 'frame' && boxContainsBox(box, ed.getShapeBounds(s.id)!))
    if (!kids.length) return
    // Keep the frame behind its new children.
    ed.updateShapes(kids.map((k) => [k.id, { parentId: frameId }]))
  }
}

/**
 * Draw arrows (or lines) that bind to shapes under their ends. Drag for a single leg, or
 * click to start, click again for each waypoint, and double-click to finish. Enter and
 * Escape also finish, at the last waypoint.
 */
export class ArrowTool implements Tool {
  private start: PointerInfo | null = null
  private startTarget: string | null = null
  private arrowId: string | null = null
  /** Whether the arrow is being placed click by click, rather than dragged. */
  private clicking = false
  private points: PointerInfo[] = []
  private pressed = false
  private undoTimeout: number | null = null

  constructor(private editor: Editor, readonly id: string, private line = false) {}

  onPointerDown(info: PointerInfo) {
    const ed = this.editor
    this.pressed = true
    if (this.clicking && this.alive()) {
      this.aim(info)
      return
    }
    this.reset()
    this.pressed = true
    this.start = info
    const target = info.mod ? null : ed.getBindingTarget(info.point)
    this.startTarget = target?.id ?? null
    ed.mark()
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (!this.start || !this.alive()) {
      const t = info.mod ? null : ed.getBindingTarget(info.point)
      ed.bindingTargetId.set(t?.id ?? null)
      return
    }
    if (!this.arrowId && dist(info.screen, this.start.screen) < dragThreshold(info)) return
    this.aim(info)
  }

  onPointerUp(info: PointerInfo) {
    const pressed = this.pressed
    this.pressed = false
    if (!this.start || !pressed || !this.alive()) return
    if (!this.clicking) {
      // A drag is a whole arrow; a click only starts one.
      if (this.arrowId) this.finish()
      else this.clicking = true
      return
    }
    const last = this.points.at(-1) ?? this.start
    if (dist(info.screen, this.editor.pageToScreen(last.point)) < 8) {
      // Clicking the last point again finishes, like a slow double-click.
      if (this.points.length) this.finishAtLast()
      return
    }
    this.aim(info)
    this.points.push({ ...info, point: this.endPoint(info) })
    this.aim(info)
  }

  onDoubleClick() {
    this.pressed = false
    if (!this.start) return
    if (this.points.length) this.finishAtLast()
    else this.onCancel()
  }

  onKeyDown(e: KeyboardEvent) {
    if (!this.clicking || (e.key !== 'Escape' && e.key !== 'Enter')) return
    if (this.points.length) this.finishAtLast()
    else this.onCancel(true)
    return true
  }

  onExit() {
    // Switching tools keeps what has been placed.
    if (this.points.length && this.alive()) this.endAtLast()
    else if (this.arrowId) this.editor.deleteShapes([this.arrowId])
    this.reset()
  }

  /** A second finger (to pinch or pan) keeps an arrow that is being clicked together. */
  onCancel(force = false) {
    this.pressed = false
    if (this.clicking && !force && this.points.length) return
    if (this.arrowId) this.editor.deleteShapes([this.arrowId])
    this.reset()
  }

  /** False, after starting over, if the arrow is gone: undone, deleted by someone else, or on another page. */
  private alive(): boolean {
    if (!this.arrowId || this.editor.getShape(this.arrowId)?.pageId === this.editor.pageId.peek()) return true
    this.reset()
    return false
  }

  /** The pointer, snapped to 15° steps from the previous point while Shift is held. */
  private endPoint(info: PointerInfo): Vec {
    return info.shift ? snapAngle((this.points.at(-1) ?? this.start!).point, info.point) : info.point
  }

  /** Point the loose end at the pointer, creating the arrow on first use. */
  private aim(info: PointerInfo) {
    const ed = this.editor
    const start = this.start!
    if (!this.arrowId) {
      ed.gesture.set('creating')
      // However long it takes, drawing the arrow is one undo step.
      this.undoTimeout = ed.undoManager.captureTimeout
      ed.undoManager.captureTimeout = Infinity
      const startTarget = (this.startTarget && ed.getShape(this.startTarget)) || null
      this.arrowId = ed.createShape({
        type: 'arrow',
        props: {
          ...ed.stylesFor('arrow'),
          ...(this.line ? { endHead: 'none', startHead: 'none' } : {}),
          start: ed.terminalFor(start.point, startTarget, start.alt),
          end: { x: info.point.x, y: info.point.y },
        },
      }).id
    }
    const exclude = new Set([this.arrowId])
    // One leg can't connect a shape to itself, but a path around it can.
    if (this.startTarget && !this.points.length) exclude.add(this.startTarget)
    const target = info.mod ? null : ed.getBindingTarget(info.point, exclude)
    ed.bindingTargetId.set(target?.id ?? null)
    const points = this.points.map((p) => ({ x: p.point.x, y: p.point.y }))
    ed.updateShape(this.arrowId, {
      props: {
        end: ed.terminalFor(target ? info.point : this.endPoint(info), target, info.alt),
        points,
        // Waypoints make a smooth curve, unless a route was picked in the style panel.
        ...(points.length && !('route' in ed.nextStyles.peek()) ? { route: 'curve' } : {}),
      },
    })
  }

  /** Turn the last waypoint into the arrow's end. */
  private endAtLast() {
    const last = this.points.pop()!
    this.aim({ ...last, shift: false })
  }

  private finishAtLast() {
    if (!this.alive()) return
    this.endAtLast()
    this.finish()
  }

  private finish() {
    const id = this.arrowId!
    this.reset()
    this.editor.completeCreation([id])
  }

  private reset() {
    const ed = this.editor
    if (this.undoTimeout !== null) {
      ed.undoManager.captureTimeout = this.undoTimeout
      this.undoTimeout = null
      ed.mark()
    }
    this.start = this.startTarget = this.arrowId = null
    this.points = []
    this.clicking = this.pressed = false
    ed.bindingTargetId.set(null)
    ed.gesture.set(null)
  }
}

/** Freehand pen / highlighter. Points are stored relative to the shape origin as [x, y, pressure]. */
export class DrawTool implements Tool {
  wantsCoalesced = true
  private id_: string | null = null
  private origin: Vec = { x: 0, y: 0 }
  private points: number[] = []
  private pending = false
  private raf = 0

  constructor(private editor: Editor, readonly id: string, private highlighter = false) {}

  onPointerDown(info: PointerInfo) {
    const ed = this.editor
    ed.mark()
    ed.gesture.set('drawing')
    this.origin = info.point
    this.points = [0, 0, round(info.pressure)]
    const s = ed.createShape({
      type: 'draw',
      x: info.point.x,
      y: info.point.y,
      w: 1,
      h: 1,
      props: { ...ed.stylesFor('draw'), highlighter: this.highlighter, points: [...this.points] },
    })
    this.id_ = s.id
  }

  onPointerMove(info: PointerInfo) {
    if (!this.id_) return
    const x = round(info.point.x - this.origin.x)
    const y = round(info.point.y - this.origin.y)
    const n = this.points.length
    if (n >= 3 && this.points[n - 3] === x && this.points[n - 2] === y) return
    this.points.push(x, y, round(info.pressure))
    // Coalesce store writes to one per frame.
    if (!this.pending) {
      this.pending = true
      this.raf = requestAnimationFrame(() => this.flush())
    }
  }

  private flush(final = false) {
    this.pending = false
    const ed = this.editor
    if (!this.id_) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < this.points.length; i += 3) {
      minX = Math.min(minX, this.points[i]!)
      minY = Math.min(minY, this.points[i + 1]!)
      maxX = Math.max(maxX, this.points[i]!)
      maxY = Math.max(maxY, this.points[i + 1]!)
    }
    // Re-base points so the shape's box starts at the top-left of the stroke.
    const pts = this.points.map((v, i) => (i % 3 === 0 ? round(v - minX) : i % 3 === 1 ? round(v - minY) : v))
    const patch: Record<string, unknown> = {
      x: this.origin.x + minX,
      y: this.origin.y + minY,
      w: Math.max(1, maxX - minX),
      h: Math.max(1, maxY - minY),
      props: { points: pts },
    }
    if (final) {
      const n = pts.length
      const size = 8
      const closed = n > 30 && Math.hypot(pts[0]! - pts[n - 3]!, pts[1]! - pts[n - 2]!) < size * 2.5 && (maxX - minX > 30 || maxY - minY > 30)
      patch.props = { points: pts, closed }
      patch.meta = { complete: true }
    }
    ed.updateShape(this.id_, patch)
  }

  onPointerUp() {
    cancelAnimationFrame(this.raf)
    this.flush(true)
    this.id_ = null
    this.editor.gesture.set(null)
    this.editor.mark()
  }

  onCancel() {
    cancelAnimationFrame(this.raf)
    if (this.id_) this.editor.deleteShapes([this.id_])
    this.id_ = null
    this.editor.gesture.set(null)
  }
}

const round = (v: number) => Math.round(v * 100) / 100
