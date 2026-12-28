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

/** Draw arrows (or lines) that bind to shapes under their ends. */
export class ArrowTool implements Tool {
  private start: PointerInfo | null = null
  private startTarget: string | null = null
  private arrowId: string | null = null

  constructor(private editor: Editor, readonly id: string, private line = false) {}

  onPointerDown(info: PointerInfo) {
    const ed = this.editor
    this.start = info
    const target = info.mod ? null : ed.getBindingTarget(info.point)
    this.startTarget = target?.id ?? null
    ed.mark()
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (!this.start) {
      const t = info.mod ? null : ed.getBindingTarget(info.point)
      ed.bindingTargetId.set(t?.id ?? null)
      return
    }
    if (!this.arrowId) {
      if (dist(info.screen, this.start.screen) < dragThreshold(info)) return
      ed.gesture.set('creating')
      const startTarget = this.startTarget ? ed.getShape(this.startTarget)! : null
      const s = ed.createShape({
        type: 'arrow',
        props: {
          ...ed.stylesFor('arrow'),
          ...(this.line ? { endHead: 'none', startHead: 'none' } : {}),
          start: ed.terminalFor(this.start.point, startTarget, this.start.alt),
          end: { x: info.point.x, y: info.point.y },
        },
      })
      this.arrowId = s.id
    }
    const exclude = new Set([this.arrowId, ...(this.startTarget ? [this.startTarget] : [])])
    const target = info.mod ? null : ed.getBindingTarget(info.point, exclude)
    ed.bindingTargetId.set(target?.id ?? null)
    let p = info.point
    if (!target && info.shift) p = snapAngle(this.start.point, p)
    ed.updateShape(this.arrowId, { props: { end: ed.terminalFor(p, target, info.alt) } })
  }

  onPointerUp(info: PointerInfo) {
    const ed = this.editor
    ed.bindingTargetId.set(null)
    ed.gesture.set(null)
    const start = this.start
    this.start = null
    if (!start) return
    let id = this.arrowId
    this.arrowId = null
    if (!id) {
      // Plain click: a default-length arrow to the right.
      const s = ed.createShape({
        type: 'arrow',
        props: {
          ...ed.stylesFor('arrow'),
          ...(this.line ? { endHead: 'none', startHead: 'none' } : {}),
          start: { x: info.point.x, y: info.point.y },
          end: { x: info.point.x + 160, y: info.point.y },
        },
      })
      id = s.id
    }
    ed.mark()
    ed.completeCreation([id])
  }

  onCancel() {
    if (this.arrowId) this.editor.deleteShapes([this.arrowId])
    this.arrowId = null
    this.start = null
    this.editor.bindingTargetId.set(null)
    this.editor.gesture.set(null)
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
