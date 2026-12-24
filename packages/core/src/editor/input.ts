/**
 * DOM input → editor. Normalizes pointer, wheel, pinch, keyboard and drop
 * events and routes them to the active tool. Panning and zooming are handled
 * here so they work the same with every tool.
 */
import { dist, type Vec } from '../geometry/vec'
import { isMac } from '../utils/misc'
import type { Editor } from './Editor'
import { matchShortcut } from './shortcuts'

export interface PointerInfo {
  /** Page-space point. */
  point: Vec
  /** Root-relative screen point. */
  screen: Vec
  button: number
  shift: boolean
  alt: boolean
  /** Cmd on macOS, Ctrl elsewhere. */
  mod: boolean
  pointerType: string
  pressure: number
  pointerId: number
  target: Element
  event: PointerEvent
}

/** How far (px) a right-button press may move before it becomes a pan instead of a click. */
const RIGHT_DRAG_SLOP = 4

export class Input {
  private pointers = new Map<number, Vec>()
  private pinch: { dist: number; center: Vec; z: number } | null = null
  private panning: { last: Vec; pointerId: number } | null = null
  /** A right-button press: becomes a pan once it moves, otherwise opens the menu on release. */
  private rightDrag: { start: Vec; pointerId: number; moved: boolean } | null = null
  /** Swallow the browser's contextmenu event that follows a right-button release (Windows fires it on mouseup). */
  private swallowMenuUntil = 0
  private spaceDown = false
  private lastDown: { t: number; p: Vec } | null = null
  private lastPresence = 0
  private activePointer: number | null = null
  private disposers: (() => void)[] = []

  constructor(private editor: Editor) {
    const c = editor.canvas
    const r = editor.root
    this.listen(c, 'pointerdown', this.onPointerDown as EventListener)
    this.listen(c, 'pointermove', this.onPointerMove as EventListener)
    this.listen(c, 'pointerup', this.onPointerUp as EventListener)
    this.listen(c, 'pointercancel', this.onPointerCancel as EventListener)
    this.listen(c, 'pointerleave', this.onPointerLeave as EventListener)
    this.listen(c, 'wheel', this.onWheel as EventListener, { passive: false })
    this.listen(c, 'contextmenu', this.onContextMenu as EventListener)
    this.listen(c, 'gesturestart', ((e: Event) => {
      e.preventDefault()
      this.gestureScale = 1
    }) as EventListener)
    this.listen(c, 'gesturechange', this.onGesture as EventListener)
    this.listen(c, 'dragover', this.onDragOver as EventListener)
    this.listen(c, 'drop', this.onDrop as EventListener)
    this.listen(r, 'keydown', this.onKeyDown as EventListener)
    this.listen(r, 'keyup', this.onKeyUp as EventListener)
    this.listen(r, 'blur', () => {
      this.spaceDown = false
      editor.isPanning.set(false)
    })
  }

  private listen(el: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions) {
    el.addEventListener(type, fn, opts)
    this.disposers.push(() => el.removeEventListener(type, fn, opts))
  }

  destroy() {
    for (const d of this.disposers) d()
  }

  private info(e: PointerEvent): PointerInfo {
    const screen = this.editor.clientToScreen(e.clientX, e.clientY)
    return {
      point: this.editor.screenToPage(screen),
      screen,
      button: e.button,
      shift: e.shiftKey,
      alt: e.altKey,
      mod: isMac() ? e.metaKey : e.ctrlKey,
      pointerType: e.pointerType,
      pressure: e.pointerType === 'pen' ? e.pressure : -1,
      pointerId: e.pointerId,
      target: e.target as Element,
      event: e,
    }
  }

  private get tool() {
    return this.editor.tools[this.editor.tool.peek()]
  }

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  private onPointerDown = (e: PointerEvent) => {
    const ed = this.editor
    const target = e.target as Element
    // Let embedded editors and interactive content handle their own events.
    if (target.closest('.inkspace-md-editor, .inkspace-ui, .is-interactive iframe')) return
    if (document.activeElement !== ed.root && !ed.root.contains(document.activeElement)) ed.root.focus({ preventScroll: true })
    else if (ed.editingId.peek() && !target.closest('.is-editing')) {
      ed.stopEditing()
    }
    const screen = ed.clientToScreen(e.clientX, e.clientY)
    this.pointers.set(e.pointerId, screen)

    if (this.pointers.size === 2) {
      // Second finger: switch to pinch, abandoning the tool gesture.
      this.tool?.onCancel?.()
      this.activePointer = null
      const [a, b] = [...this.pointers.values()] as [Vec, Vec]
      this.pinch = { dist: dist(a, b), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z: ed.camera.peek().z }
      return
    }
    if (this.pointers.size > 2) return

    if (e.button === 2) {
      // Right-drag pans; a right-click without movement opens the menu on release.
      if (e.pointerType === 'touch') return
      this.rightDrag = { start: screen, pointerId: e.pointerId, moved: false }
      ed.canvas.setPointerCapture(e.pointerId)
      return
    }
    const info = this.info(e)
    if (e.button === 1 || this.spaceDown || ed.tool.peek() === 'hand') {
      e.preventDefault()
      this.panning = { last: screen, pointerId: e.pointerId }
      ed.isPanning.set(true)
      ed.canvas.setPointerCapture(e.pointerId)
      ed.root.classList.add('is-grabbing')
      return
    }
    if (e.button !== 0) return

    if (ed.handleContentClick(target, e)) return

    // Double click detection (works for touch and pen as well).
    const now = performance.now()
    const isDouble = this.lastDown && now - this.lastDown.t < 320 && dist(this.lastDown.p, screen) < 8
    this.lastDown = isDouble ? null : { t: now, p: screen }

    this.activePointer = e.pointerId
    ed.canvas.setPointerCapture(e.pointerId)
    if (isDouble && this.tool?.onDoubleClick) {
      this.tool.onDoubleClick(info)
      return
    }
    this.tool?.onPointerDown?.(info)
  }

  private onPointerMove = (e: PointerEvent) => {
    const ed = this.editor
    const screen = ed.clientToScreen(e.clientX, e.clientY)
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, screen)

    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [Vec, Vec]
      const d = dist(a, b)
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      ed.pan(center.x - this.pinch.center.x, center.y - this.pinch.center.y)
      ed.zoomTo(this.pinch.z * (d / this.pinch.dist), center)
      this.pinch.center = center
      return
    }
    const rd = this.rightDrag
    if (rd && rd.pointerId === e.pointerId && !rd.moved && dist(rd.start, screen) > RIGHT_DRAG_SLOP) {
      rd.moved = true
      this.panning = { last: rd.start, pointerId: e.pointerId }
      ed.isPanning.set(true)
      ed.root.classList.add('is-grabbing')
    }
    if (this.panning && this.panning.pointerId === e.pointerId) {
      ed.pan(screen.x - this.panning.last.x, screen.y - this.panning.last.y)
      this.panning.last = screen
      return
    }

    // Presence cursor (throttled).
    const now = performance.now()
    if (now - this.lastPresence > 40) {
      this.lastPresence = now
      ed.setPresence({ cursor: ed.screenToPage(screen) })
    }

    if (this.activePointer !== null && e.pointerId !== this.activePointer) return
    // Use coalesced events for smooth freehand strokes.
    const tool = this.tool
    if (!tool?.onPointerMove) return
    if (tool.wantsCoalesced && typeof e.getCoalescedEvents === 'function' && this.activePointer !== null) {
      const events = e.getCoalescedEvents()
      if (events.length > 1) {
        for (const ce of events) tool.onPointerMove(this.info(ce))
        return
      }
    }
    tool.onPointerMove(this.info(e))
  }

  private onPointerUp = (e: PointerEvent) => {
    const ed = this.editor
    this.pointers.delete(e.pointerId)
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null
      return
    }
    const rd = this.rightDrag
    if (rd && rd.pointerId === e.pointerId && e.button === 2) {
      this.rightDrag = null
      this.swallowMenuUntil = performance.now() + 600
      if (!rd.moved) this.openContextMenu(e)
    }
    if (this.panning && this.panning.pointerId === e.pointerId) {
      this.panning = null
      ed.isPanning.set(this.spaceDown)
      ed.root.classList.remove('is-grabbing')
      return
    }
    if (this.activePointer !== e.pointerId) return
    this.activePointer = null
    this.tool?.onPointerUp?.(this.info(e))
  }

  private onPointerCancel = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId)
    if (this.pointers.size < 2) this.pinch = null
    if (this.activePointer === e.pointerId) {
      this.activePointer = null
      this.tool?.onCancel?.()
    }
    this.panning = null
    this.rightDrag = null
    this.editor.isPanning.set(this.spaceDown)
    this.editor.root.classList.remove('is-grabbing')
  }

  private onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && !this.pointers.size) this.editor.setPresence({ cursor: null })
  }

  // -------------------------------------------------------------------------
  // Wheel & gestures
  // -------------------------------------------------------------------------

  private onWheel = (e: WheelEvent) => {
    const ed = this.editor
    if ((e.target as Element).closest('.inkspace-ui')) return
    e.preventDefault()
    const screen = ed.clientToScreen(e.clientX, e.clientY)
    let dx = e.deltaX
    let dy = e.deltaY
    if (e.deltaMode === 1) {
      dx *= 16
      dy *= 16
    } else if (e.deltaMode === 2) {
      dx *= 400
      dy *= 400
    }
    const zoomGesture = e.ctrlKey || e.metaKey || (ed.options.wheel === 'zoom' && !e.shiftKey)
    if (zoomGesture) {
      // Trackpad pinch arrives as ctrl+wheel with small deltas; mouse wheels as large steps.
      const factor = Math.exp(-dy * (Math.abs(dy) < 40 ? 0.012 : 0.0025))
      ed.zoomTo(ed.camera.peek().z * factor, screen)
      return
    }
    if (e.shiftKey && !dx) {
      dx = dy
      dy = 0
    }
    ed.pan(-dx, -dy)
  }

  private gestureScale = 1

  /** Safari trackpad pinch (non-standard GestureEvent). */
  private onGesture = (e: Event) => {
    e.preventDefault()
    const ed = this.editor
    const g = e as unknown as { scale: number; clientX: number; clientY: number }
    const screen = ed.clientToScreen(g.clientX, g.clientY)
    ed.zoomTo((ed.camera.peek().z * g.scale) / this.gestureScale, screen)
    this.gestureScale = g.scale
  }

  private onContextMenu = (e: MouseEvent) => {
    if ((e.target as Element).closest('.inkspace-ui, .inkspace-md-editor')) return
    e.preventDefault()
    // A right-button press we're tracking opens the menu on release instead (so it can become a pan).
    // Linux/macOS fire contextmenu on press, Windows on release; both are swallowed here.
    if (this.rightDrag || performance.now() < this.swallowMenuUntil) return
    // Keyboard menu key, macOS ctrl+click, touch long-press: open right away.
    this.openContextMenu(e)
  }

  private openContextMenu(e: MouseEvent) {
    const ed = this.editor
    const screen = ed.clientToScreen(e.clientX, e.clientY)
    const point = ed.screenToPage(screen)
    const hit = ed.hitTest(point, { includeLocked: true })
    if (hit) {
      const id = ed.getSelectableAncestor(hit.id)
      if (!ed.selectedIds.peek().includes(id)) ed.select([id])
    } else ed.select([])
    ed.emit('context-menu', { point, screen, ids: ed.selectedIds.peek() })
  }

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent) => {
    const ed = this.editor
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (e.key === ' ' && !e.repeat) {
      this.spaceDown = true
      ed.isPanning.set(true)
      e.preventDefault()
      return
    }
    if (this.tool?.onKeyDown?.(e)) {
      e.preventDefault()
      return
    }
    const action = matchShortcut(e, ed.shortcuts)
    if (action && action.run(ed, e) !== false) e.preventDefault()
  }

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ') {
      this.spaceDown = false
      if (!this.panning) this.editor.isPanning.set(false)
    }
    this.tool?.onKeyUp?.(e)
  }

  // -------------------------------------------------------------------------
  // Drag and drop
  // -------------------------------------------------------------------------

  private onDragOver = (e: DragEvent) => {
    if (e.dataTransfer?.types.includes('Files') || e.dataTransfer?.types.includes('text/uri-list')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  private onDrop = (e: DragEvent) => {
    const ed = this.editor
    if (!e.dataTransfer) return
    e.preventDefault()
    const point = ed.screenToPage(ed.clientToScreen(e.clientX, e.clientY))
    void ed.clipboard.pasteData(e.dataTransfer, point)
  }
}

