/** Small tools: hand, eraser, laser, comment. */
import { dist, type Vec } from '../geometry/vec'
import type { Editor } from '../editor/Editor'
import type { PointerInfo } from '../editor/input'
import { dragThreshold, type Tool } from './types'

export class HandTool implements Tool {
  id = 'hand'
  // Panning itself is handled by Input for every tool.
}

export class EraserTool implements Tool {
  id = 'eraser'
  private last: Vec | null = null
  constructor(private editor: Editor) {}

  onPointerDown(info: PointerInfo) {
    this.last = info.point
    this.editor.gesture.set('erasing')
    this.collect(info.point)
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (!this.last) {
      const hit = ed.hitTest(info.point)
      ed.hoveredId.set(hit ? ed.getSelectableAncestor(hit.id) : null)
      return
    }
    // Sample along the segment so fast strokes don't skip shapes.
    const steps = Math.max(1, Math.ceil(dist(this.last, info.point) / (6 / ed.camera.peek().z)))
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      this.collect({ x: this.last.x + (info.point.x - this.last.x) * t, y: this.last.y + (info.point.y - this.last.y) * t })
    }
    this.last = info.point
  }

  private collect(p: Vec) {
    const ed = this.editor
    const hit = ed.hitTest(p, { margin: 4 })
    if (!hit) return
    const id = ed.getSelectableAncestor(hit.id)
    if (!ed.erasingIds.peek().includes(id)) ed.erasingIds.update((ids) => [...ids, id])
  }

  onPointerUp() {
    const ed = this.editor
    const ids = ed.erasingIds.peek()
    ed.erasingIds.set([])
    ed.gesture.set(null)
    this.last = null
    if (ids.length) {
      ed.mark()
      ed.deleteShapes(ids)
      ed.mark()
    }
  }

  onCancel() {
    this.editor.erasingIds.set([])
    this.editor.gesture.set(null)
    this.last = null
  }

  onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.last) {
      this.onCancel()
      return true
    }
  }
}

const LASER_LIFETIME = 900
const LASER_SHARE_STEP = 16

/**
 * The laser trail as peers get it: the whole trail, thinned to about one point per
 * frame. Mice can report 1000 points a second, so capping the count instead would cut
 * the tail short. Steps are fixed in time, so kept points don't shift between shares.
 */
export function sharedLaserTrail(trail: { p: Vec; t: number }[]): Vec[] {
  const round = (n: number) => Math.round(n * 100) / 100
  const step = (i: number) => Math.floor(trail[i]!.t / LASER_SHARE_STEP)
  return trail
    .filter((_, i) => i === 0 || i === trail.length - 1 || step(i) !== step(i - 1))
    .map(({ p }) => ({ x: round(p.x), y: round(p.y) }))
}

export class LaserTool implements Tool {
  id = 'laser'
  wantsCoalesced = true
  private trail: { p: Vec; t: number }[] = []
  private down = false
  private raf = 0
  private lastShare = 0
  constructor(private editor: Editor) {}

  onPointerDown(info: PointerInfo) {
    this.down = true
    this.push(info.point)
  }

  onPointerMove(info: PointerInfo) {
    if (this.down) this.push(info.point)
  }

  onPointerUp() {
    this.down = false
  }

  onExit() {
    this.trail = []
    this.editor.laser.set([])
    this.editor.setPresence({ laser: [] })
  }

  private push(p: Vec) {
    this.trail.push({ p, t: performance.now() })
    this.tick()
  }

  private tick = () => {
    const now = performance.now()
    this.trail = this.trail.filter((pt) => now - pt.t < LASER_LIFETIME)
    const pts = this.trail.map((pt) => pt.p)
    this.editor.laser.set(pts)
    if (now - this.lastShare > 50 || !pts.length) {
      this.lastShare = now
      this.editor.setPresence({ laser: sharedLaserTrail(this.trail) })
    }
    cancelAnimationFrame(this.raf)
    if (this.trail.length) this.raf = requestAnimationFrame(this.tick)
  }
}

/** Ask the UI for a new comment at a page point, attached to the shape there if any. */
export function requestComment(ed: Editor, point: Vec) {
  const screen = ed.pageToScreen(point)
  const hit = ed.hitTest(point)
  if (hit && hit.type !== 'arrow') {
    ed.emit('comment-request', { anchor: { kind: 'shape', shapeId: hit.id, dx: point.x - hit.x, dy: point.y - hit.y }, screen })
  } else ed.emit('comment-request', { anchor: { kind: 'point', pageId: ed.pageId.peek(), x: point.x, y: point.y }, screen })
}

/** Comment tool: click a shape or point, or drag a region, then the UI opens a composer. */
export class CommentTool implements Tool {
  id = 'comment'
  private start: PointerInfo | null = null
  constructor(private editor: Editor) {}

  onPointerDown(info: PointerInfo) {
    this.start = info
  }

  onPointerMove(info: PointerInfo) {
    const ed = this.editor
    if (!this.start) {
      const hit = ed.hitTest(info.point)
      ed.hoveredId.set(hit ? hit.id : null)
      return
    }
    if (dist(info.screen, this.start.screen) > dragThreshold(info)) {
      const a = this.start.point
      const b = info.point
      ed.brush.set({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })
    }
  }

  onPointerUp(info: PointerInfo) {
    const ed = this.editor
    const start = this.start
    this.start = null
    if (!start) return
    const brush = ed.brush.peek()
    ed.brush.set(null)
    const pageId = ed.pageId.peek()
    if (brush && brush.w > 4 && brush.h > 4) {
      ed.emit('comment-request', { anchor: { kind: 'region', pageId, ...brush }, screen: info.screen })
      return
    }
    requestComment(ed, info.point)
  }

  onCancel() {
    this.start = null
    this.editor.brush.set(null)
  }
}
