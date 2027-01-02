/**
 * The Editor ties a InkspaceStore (Y.Doc) to a DOM container: camera, tools,
 * selection, rendering, input, undo/redo, presence and the agent API.
 */
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { boxCenter, boxContainsBox, boxesOverlap, boxFromPoints, rotatedBounds, unionBoxes, type Box } from '../geometry/box'
import { bindTerminal, hitTestShape, pageOutline, shapeBounds } from '../geometry/shape-geometry'
import type { Vec } from '../geometry/vec'
import { MarkdownEditor, type MarkdownEditorOptions, type RemoteCaret } from '../markdown/editor'
import { LiveMarkdownEditor } from '../markdown/live-editor'
import { DocBar } from './doc-bar'
import { toggleTask } from '../markdown/render'
import { exportMarkdown, toAgentContext, toAgentJSON, type ContextOptions } from '../model/context'
import { importMermaid } from '../model/mermaid'
import { applyOps, layoutShapes, translateShapes, type ApplyOptions, type Op, type OpResult } from '../model/ops'
import { isBuiltinType, TEXT_TYPES, type AnyShape, type CommentAnchor, type Terminal } from '../model/schema'
import { DEFAULT_PAGE_ID, InkspaceStore, type ShapeInput, type ShapePatch, type StoreChange } from '../model/store'
import { AdapterComments, DocComments, type CommentSource, type CommentsAdapter } from '../model/comments'
import { BUILTIN_SHAPES, invalidateMarkdown } from '../shapes/builtin'
import { THEMES, themeToCss, type Theme } from '../shapes/styles'
import type { ShapeUtil } from '../shapes/types'
import { atom, batch, computed, effect, type Atom, type ReadSignal } from '../signals'
import { Emitter } from '../utils/emitter'
import { indexBetween } from '../utils/fractional'
import { shapeId } from '../utils/id'
import { clamp } from '../utils/misc'
import { Clipboard } from './clipboard'
import { exportPng, exportSvg, type ExportOptions } from './export'
import { Input } from './input'
import { iconautIcons, LinkCard, type LinkIconSource } from './link-card'
import { Overlay } from './overlay'
import { Renderer } from './renderer'
import { locateText } from './text-locate'
import type { Shortcut } from './shortcuts'
import { INKSPACE_CSS } from './styles.css'
import { BUILTIN_FONTS, INKSPACE_FONT_CSS } from '../shapes/fonts'
import { createTools, type Tool, type ToolId } from '../tools'

export interface Camera {
  x: number
  y: number
  z: number
}

export interface InkspaceUser {
  id: string
  name: string
  color: string
  /** Agents get a distinct cursor and label. */
  isAgent?: boolean
}

export interface PresenceState {
  user: InkspaceUser
  pageId?: string
  cursor?: Vec | null
  selection?: string[]
  editing?: { shapeId: string; anchor: unknown; head: unknown } | null
  laser?: Vec[]
  viewport?: Box
}

export interface EditorOptions {
  container: HTMLElement
  /** An existing store or Y.Doc to edit. A fresh local document is created otherwise. */
  store?: InkspaceStore
  doc?: Y.Doc
  awareness?: Awareness
  user?: Partial<InkspaceUser>
  /** Built-in theme name, 'system' (follows prefers-color-scheme) or a Theme object. */
  theme?: string | Theme
  readOnly?: boolean
  /**
   * May add comments. Defaults to `!readOnly`; pass `readOnly: true, canComment: true`
   * for a "can view and comment" role.
   */
  canComment?: boolean
  /**
   * Keep comments in your own backend instead of the board document. Without it,
   * comments are part of the Y.Doc and sync with the board.
   */
  comments?: CommentsAdapter
  /** Extra or replacement shape utils. */
  shapes?: ShapeUtil[]
  /** Initial camera. */
  camera?: Camera
  /** Wheel without modifiers pans (default) or zooms. */
  wheel?: 'pan' | 'zoom'
  showGrid?: boolean
  gridSize?: number
  /** Inject inkspace's CSS into the container's root (document or shadow root). Default true. */
  injectStyles?: boolean
  /**
   * Create the first page when the document has none (default true). Collaborative
   * setups turn this off until the document has synced, so a late joiner never
   * resurrects a page someone else deleted.
   */
  createDefaultPage?: boolean
  /** Upload pasted/dropped files and return a URL (otherwise images are embedded as data URLs). */
  uploadFile?: (file: File) => Promise<string>
  /**
   * Hovering a link shows a card with its address and the site's icon. The icon comes from
   * https://www.iconaut.xyz, which is sent the link's domain and nothing else. Pass the base URL
   * of your own iconaut server, a function to get icons elsewhere, or `false` for no icons. Default true.
   */
  linkIcons?: boolean | string | LinkIconSource
  /**
   * The tools people can use, e.g. ['draw', 'sticky', 'arrow']. Select and hand are
   * always available. Turned-off tools lose their toolbar buttons and shortcuts,
   * and setTool() ignores them. Shapes can still be made in code and by agents.
   * Default: every tool.
   */
  tools?: ToolId[]
  /**
   * Allow more than one page (default true). With false there is no page switcher,
   * createPage() does nothing, and agents' createPage ops are rejected.
   */
  pages?: boolean
}

export interface EditorEvents extends Record<string, unknown> {
  change: StoreChange
  'selection-change': string[]
  'tool-change': ToolId
  'page-change': string
  'edit-start': string
  'edit-end': string
  'context-menu': { point: Vec; screen: Vec; ids: string[] }
  'comment-request': { anchor: CommentAnchor; screen: Vec }
  dispose: void
}

const MIN_ZOOM = 0.05
const MAX_ZOOM = 8
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8]

/** localStorage key: docs open in the plain markdown editor. */
const DOC_SOURCE_KEY = 'inkspace:doc-source'

export class Editor extends Emitter<EditorEvents> {
  readonly store: InkspaceStore
  readonly ydoc: Y.Doc
  readonly awareness: Awareness
  readonly container: HTMLElement
  readonly root: HTMLDivElement
  readonly canvas: HTMLDivElement
  readonly world: HTMLDivElement
  readonly options: EditorOptions
  /** Transaction origin for this editor's edits (tracked by undo). */
  readonly origin = { source: 'inkspace-editor' }
  readonly undoManager: Y.UndoManager

  // State -------------------------------------------------------------------
  readonly camera: Atom<Camera>
  readonly tool = atom<ToolId>('select')
  /** Keep the current creation tool active after creating a shape. */
  readonly toolLocked = atom(false)
  /** Tools people can use besides select and hand; null = all. See EditorOptions.tools. */
  readonly enabledTools = atom<ReadonlySet<string> | null>(null)
  /** Whether the board can have more than one page (EditorOptions.pages). */
  readonly pagesEnabled: boolean
  readonly pageId: Atom<string>
  readonly selectedIds = atom<string[]>([], arrayEqual)
  readonly hoveredId = atom<string | null>(null)
  readonly editingId = atom<string | null>(null)
  readonly brush = atom<Box | null>(null)
  readonly snapLines = atom<{ x?: number; y?: number; from: number; to: number }[]>([])
  readonly bindingTargetId = atom<string | null>(null)
  readonly erasingIds = atom<string[]>([], arrayEqual)
  readonly laser = atom<Vec[]>([])
  readonly viewportSize = atom({ w: 0, h: 0 })
  /** Screen pixels at each edge covered by host UI (e.g. a side panel); camera fitting avoids them. */
  readonly insets = atom({ top: 0, right: 0, bottom: 0, left: 0 }, (a, b) => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left)
  readonly isPanning = atom(false)
  readonly gesture = atom<string | null>(null)
  readonly readOnly: Atom<boolean>
  /** Whether the user may add, reply to and resolve comments (independent of `readOnly`). */
  readonly canComment: Atom<boolean>
  /** Comment threads, from the board document or from the `comments` adapter. */
  readonly comments: CommentSource
  readonly theme: Atom<Theme>
  readonly showGrid: Atom<boolean>
  /** Styles applied to newly created shapes (updated by the style panel). */
  readonly nextStyles = atom<Record<string, unknown>>({})
  readonly canUndo = atom(false)
  readonly canRedo = atom(false)
  readonly user: Atom<InkspaceUser>
  /** Remote presence states (excluding ours), keyed by client id. */
  readonly peers = atom<Map<number, PresenceState>>(new Map())
  /** Bumped on every document change, for computeds over document content. */
  readonly docVersion = atom(0)
  readonly focusedGroupId = atom<string | null>(null)
  /** Shortcuts that only apply to this editor (checked before the built-ins). */
  readonly shortcuts: Shortcut[] = []

  readonly selectedShapes: ReadSignal<AnyShape[]>
  readonly selectionBounds: ReadSignal<Box | null>

  // Subsystems ----------------------------------------------------------------
  readonly shapeUtils = new Map<string, ShapeUtil>()
  readonly tools: Record<string, Tool>
  readonly renderer: Renderer
  readonly overlay: Overlay
  readonly input: Input
  readonly clipboard: Clipboard

  private textEditor: MarkdownEditor | LiveMarkdownEditor | null = null
  private docBar: DocBar | null = null
  private linkCard: LinkCard
  private editingCreated = false
  private disposers: (() => void)[] = []
  private frame = 0
  private dirtyShapes = new Set<string>()
  private fullRender = true
  private boundsCache = new Map<string, { shape: AnyShape; box: Box }>()
  private resizeObserver: ResizeObserver
  private disposed = false

  constructor(options: EditorOptions) {
    super()
    this.options = options
    this.container = options.container
    this.store = options.store ?? new InkspaceStore(options.doc ?? new Y.Doc())
    this.ydoc = this.store.ydoc
    this.awareness = options.awareness ?? new Awareness(this.ydoc)

    for (const u of [...BUILTIN_SHAPES, ...(options.shapes ?? [])]) this.shapeUtils.set(u.type, u)

    const firstPage = this.store.getPages()[0]?.id ?? (options.createDefaultPage === false ? DEFAULT_PAGE_ID : this.store.ensureDefaultPage())
    this.pageId = atom(firstPage)
    this.camera = atom<Camera>(options.camera ?? { x: 0, y: 0, z: 1 }, (a, b) => a.x === b.x && a.y === b.y && a.z === b.z)
    this.readOnly = atom(!!options.readOnly)
    this.canComment = atom(options.canComment ?? !options.readOnly)
    this.comments = options.comments ? new AdapterComments(options.comments, this.store) : new DocComments(this.store, this.commentOrigin)
    this.pagesEnabled = options.pages !== false
    if (options.tools) this.enabledTools.set(new Set(options.tools))
    this.showGrid = atom(options.showGrid ?? true)
    this.theme = atom(resolveTheme(options.theme))
    this.setTheme(options.theme ?? 'system')
    this.user = atom<InkspaceUser>({
      id: options.user?.id ?? `user-${Math.random().toString(36).slice(2, 10)}`,
      name: options.user?.name ?? 'Anonymous',
      color: options.user?.color ?? randomUserColor(),
      isAgent: options.user?.isAgent,
    })

    this.undoManager = new Y.UndoManager([this.store.shapesMap, this.store.pagesMap], {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: 400,
    })
    this.undoManager.on('stack-item-added', (e: any) => {
      e.stackItem.meta.set('selection', this.selectedIds.peek())
      this.syncUndoState()
    })
    this.undoManager.on('stack-item-popped', (e: any) => {
      const sel = (e.stackItem.meta.get('selection') as string[] | undefined) ?? []
      this.select(sel.filter((id) => this.store.hasShape(id)))
      this.syncUndoState()
    })

    this.selectedShapes = computed(() => {
      this.docVersion.get()
      return this.selectedIds.get().map((id) => this.store.getShape(id)).filter(Boolean) as AnyShape[]
    })
    this.selectionBounds = computed(() => {
      const shapes = this.selectedShapes.get()
      if (!shapes.length) return null
      return unionBoxes(shapes.map((s) => this.getShapeBounds(s.id)!).filter(Boolean))
    }, boxEqual)

    // DOM ---------------------------------------------------------------------
    if (options.injectStyles !== false) injectStyles(this.container)
    this.root = document.createElement('div')
    this.root.className = 'inkspace'
    this.root.tabIndex = 0
    this.root.setAttribute('role', 'application')
    this.root.setAttribute('aria-label', 'Inkspace canvas')
    this.canvas = document.createElement('div')
    this.canvas.className = 'inkspace-canvas'
    this.world = document.createElement('div')
    this.world.className = 'inkspace-world'
    this.canvas.append(this.world)
    this.root.append(this.canvas)
    this.container.append(this.root)

    this.renderer = new Renderer(this)
    this.overlay = new Overlay(this)
    this.tools = createTools(this)
    this.input = new Input(this)
    this.clipboard = new Clipboard(this)
    const { linkIcons = true } = options
    this.linkCard = new LinkCard(this, typeof linkIcons === 'function' ? linkIcons : linkIcons ? iconautIcons(linkIcons === true ? undefined : linkIcons) : null)

    this.resizeObserver = new ResizeObserver(() => this.measure())
    this.resizeObserver.observe(this.root)
    this.measure()

    // Reactivity --------------------------------------------------------------
    this.storeOff = this.store.on('change', this.onStoreChange)
    this.disposers.push(
      effect(() => this.applyTheme(this.theme.get())),
      effect(() => {
        this.camera.get()
        this.viewportSize.get()
        this.scheduleRender()
      }),
      effect(() => {
        this.selectedIds.get()
        this.hoveredId.get()
        this.brush.get()
        this.snapLines.get()
        this.bindingTargetId.get()
        this.erasingIds.get()
        this.laser.get()
        this.peers.get()
        this.gesture.get()
        this.editingId.get()
        this.scheduleOverlay()
      }),
      effect(() => {
        const ids = this.selectedIds.get()
        this.emit('selection-change', ids)
        this.setPresence({ selection: ids })
      }),
      effect(() => {
        const t = this.tool.get()
        this.root.dataset.tool = t
        this.emit('tool-change', t)
      }),
      effect(() => {
        this.root.classList.toggle('is-readonly', this.readOnly.get())
      }),
      effect(() => {
        const pid = this.pageId.get()
        this.fullRender = true
        this.scheduleRender()
        this.setPresence({ pageId: pid })
        this.emit('page-change', pid)
      }),
    )

    // Presence ------------------------------------------------------------------
    this.awareness.on('change', this.onAwareness)
    this.disposers.push(this.user.subscribe((u) => this.setPresence({ user: u })))
    this.onAwareness()

    this.renderNow()
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  destroy() {
    if (this.disposed) return
    this.disposed = true
    this.mediaOff?.()
    this.stopEditing()
    cancelAnimationFrame(this.frame)
    for (const d of this.disposers) d()
    this.storeOff()
    this.awareness.off('change', this.onAwareness)
    this.awareness.setLocalStateField('cursor', null)
    this.resizeObserver.disconnect()
    this.input.destroy()
    this.clipboard.destroy()
    this.linkCard.destroy()
    this.renderer.destroy()
    this.comments.destroy()
    this.undoManager.destroy()
    this.root.remove()
    this.emit('dispose', undefined)
    this.clear()
  }

  private storeOff: () => void = () => {}

  private measure() {
    const r = this.root.getBoundingClientRect()
    this.viewportSize.set({ w: r.width, h: r.height })
  }

  private applyTheme(theme: Theme) {
    for (const [k, v] of Object.entries(themeToCss(theme))) this.root.style.setProperty(k, v)
    this.root.dataset.theme = theme.name
    this.root.classList.toggle('is-dark', theme.dark)
  }

  /** The theme as chosen: a built-in name, 'system', or a custom theme's name. */
  readonly themeName = atom('system')
  private mediaOff: (() => void) | null = null

  /** Set the theme by name ('system' follows the OS colour scheme) or with a Theme object. */
  setTheme(theme: string | Theme) {
    this.mediaOff?.()
    this.mediaOff = null
    this.themeName.set(typeof theme === 'string' ? theme : theme.name)
    this.theme.set(resolveTheme(theme))
    if (theme === 'system' && typeof matchMedia !== 'undefined') {
      const mq = matchMedia('(prefers-color-scheme: dark)')
      const onChange = () => this.theme.set(resolveTheme('system'))
      mq.addEventListener('change', onChange)
      this.mediaOff = () => mq.removeEventListener('change', onChange)
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering loop
  // ---------------------------------------------------------------------------

  private onStoreChange = (c: StoreChange) => {
    batch(() => {
      this.docVersion.update((v) => v + 1)
      for (const id of [...c.added, ...c.updated, ...c.removed]) {
        this.dirtyShapes.add(id)
        this.boundsCache.delete(id)
        // Arrows bound to a changed shape must re-route.
        for (const a of this.store.getBoundArrows(id)) {
          this.dirtyShapes.add(a)
          this.boundsCache.delete(a)
        }
        // Groups depend on their children's bounds.
        const s = this.store.getShape(id)
        let parent = s?.parentId ? this.store.getShape(s.parentId) : undefined
        while (parent) {
          this.boundsCache.delete(parent.id)
          this.dirtyShapes.add(parent.id)
          parent = parent.parentId ? this.store.getShape(parent.parentId) : undefined
        }
      }
      if (c.pages && !this.store.getPage(this.pageId.peek())) {
        const first = this.store.getPages()[0]?.id
        if (first) this.pageId.set(first)
        else if (this.options.createDefaultPage !== false) this.pageId.set(this.store.ensureDefaultPage())
      }
      if (c.removed.size) {
        const sel = this.selectedIds.peek().filter((id) => !c.removed.has(id))
        if (sel.length !== this.selectedIds.peek().length) this.selectedIds.set(sel)
        if (this.editingId.peek() && c.removed.has(this.editingId.peek()!)) this.stopEditing()
      }
    })
    this.emit('change', c)
    this.scheduleRender()
    this.scheduleOverlay()
  }

  private scheduled = false
  private overlayScheduled = false

  scheduleRender() {
    if (this.scheduled) return
    this.scheduled = true
    this.requestFrame()
  }

  scheduleOverlay() {
    if (this.overlayScheduled) return
    this.overlayScheduled = true
    this.requestFrame()
  }

  private requestFrame() {
    if (this.frame || this.disposed) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.renderNow()
    })
  }

  /** Render synchronously (normally batched to the next animation frame). */
  renderNow() {
    if (this.disposed) return
    if (this.scheduled || this.fullRender) {
      this.scheduled = false
      const dirty = this.fullRender ? null : this.dirtyShapes
      this.renderer.render(dirty)
      this.dirtyShapes = new Set()
      this.fullRender = false
      this.overlayScheduled = true
    }
    if (this.overlayScheduled) {
      this.overlayScheduled = false
      this.overlay.render()
    }
  }

  // ---------------------------------------------------------------------------
  // Coordinates and camera
  // ---------------------------------------------------------------------------

  /** Where a quote from a shape's text is drawn: one page-space box per line, or null. */
  readonly locateText = (shapeId: string, quote: string) => locateText(this, shapeId, quote)

  screenToPage(p: Vec): Vec {
    const c = this.camera.peek()
    return { x: p.x / c.z - c.x, y: p.y / c.z - c.y }
  }

  pageToScreen(p: Vec): Vec {
    const c = this.camera.peek()
    return { x: (p.x + c.x) * c.z, y: (p.y + c.y) * c.z }
  }

  /** Client (event) coordinates to root-relative screen coordinates. */
  clientToScreen(clientX: number, clientY: number): Vec {
    const r = this.root.getBoundingClientRect()
    return { x: clientX - r.left, y: clientY - r.top }
  }

  getViewportPageBounds(): Box {
    const { w, h } = this.viewportSize.peek()
    const c = this.camera.peek()
    return { x: -c.x, y: -c.y, w: w / c.z, h: h / c.z }
  }

  /** The part of the viewport not covered by host UI (see `insets`), in page space. */
  getVisiblePageBounds(): Box {
    const vp = this.getViewportPageBounds()
    const i = this.insets.peek()
    const z = this.camera.peek().z
    return { x: vp.x + i.left / z, y: vp.y + i.top / z, w: Math.max(1, vp.w - (i.left + i.right) / z), h: Math.max(1, vp.h - (i.top + i.bottom) / z) }
  }

  setCamera(c: Camera) {
    this.stopCameraAnimation()
    this.camera.set({ x: c.x, y: c.y, z: clamp(c.z, MIN_ZOOM, MAX_ZOOM) })
  }

  pan(dxScreen: number, dyScreen: number) {
    const c = this.camera.peek()
    this.setCamera({ x: c.x + dxScreen / c.z, y: c.y + dyScreen / c.z, z: c.z })
  }

  /** Zoom keeping the page point under `screen` fixed. */
  zoomTo(z: number, screen?: Vec, animate = false) {
    const { w, h } = this.viewportSize.peek()
    const at = screen ?? { x: w / 2, y: h / 2 }
    const c = this.camera.peek()
    const nz = clamp(z, MIN_ZOOM, MAX_ZOOM)
    const p = { x: at.x / c.z - c.x, y: at.y / c.z - c.y }
    const next = { x: at.x / nz - p.x, y: at.y / nz - p.y, z: nz }
    if (animate) this.animateCamera(next)
    else this.setCamera(next)
  }

  zoomIn(screen?: Vec) {
    const z = this.camera.peek().z
    this.zoomTo(ZOOM_STEPS.find((s) => s > z + 0.01) ?? MAX_ZOOM, screen, true)
  }

  zoomOut(screen?: Vec) {
    const z = this.camera.peek().z
    this.zoomTo([...ZOOM_STEPS].reverse().find((s) => s < z - 0.01) ?? MIN_ZOOM, screen, true)
  }

  resetZoom() {
    this.zoomTo(1, undefined, true)
  }

  /** Fit a page-space box into the viewport. */
  zoomToBox(box: Box, opts: { animate?: boolean; padding?: number; maxZoom?: number } = {}) {
    const { w, h } = this.viewportSize.peek()
    if (!w || !h) return
    const pad = opts.padding ?? 64
    const i = this.insets.peek()
    const aw = Math.max(120, w - i.left - i.right)
    const ah = Math.max(120, h - i.top - i.bottom)
    const z = clamp(Math.min((aw - pad * 2) / Math.max(box.w, 1), (ah - pad * 2) / Math.max(box.h, 1)), MIN_ZOOM, opts.maxZoom ?? 1)
    const c = boxCenter(box)
    // Center the box in the uncovered part of the viewport.
    const next = { x: (Math.min(i.left, w - aw) + aw / 2) / z - c.x, y: (Math.min(i.top, h - ah) + ah / 2) / z - c.y, z }
    if (opts.animate !== false) this.animateCamera(next)
    else this.setCamera(next)
  }

  zoomToFit(animate = true) {
    const b = unionBoxes(this.getPageShapes().filter((s) => !s.parentId).map((s) => this.getShapeBounds(s.id)!).filter(Boolean))
    if (b) this.zoomToBox(b, { animate })
    else this.setCamera({ x: this.viewportSize.peek().w / 2, y: this.viewportSize.peek().h / 2, z: 1 })
  }

  zoomToSelection(animate = true) {
    const b = this.selectionBounds.peek()
    if (b) this.zoomToBox(b, { animate, maxZoom: 2 })
  }

  /** Center the viewport on a page point without changing zoom. */
  centerOn(p: Vec, animate = true) {
    const { w, h } = this.viewportSize.peek()
    const z = this.camera.peek().z
    const next = { x: w / 2 / z - p.x, y: h / 2 / z - p.y, z }
    if (animate) this.animateCamera(next)
    else this.setCamera(next)
  }

  private cameraAnim = 0

  animateCamera(target: Camera, duration = 320) {
    this.stopCameraAnimation()
    const from = this.camera.peek()
    const start = performance.now()
    // Interpolate zoom in log space so it feels uniform.
    const lz0 = Math.log(from.z)
    const lz1 = Math.log(clamp(target.z, MIN_ZOOM, MAX_ZOOM))
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const e = 1 - Math.pow(1 - t, 3)
      const z = Math.exp(lz0 + (lz1 - lz0) * e)
      // Interpolate the viewport center in page space for a stable path.
      const { w, h } = this.viewportSize.peek()
      const c0 = { x: w / 2 / from.z - from.x, y: h / 2 / from.z - from.y }
      const c1 = { x: w / 2 / target.z - target.x, y: h / 2 / target.z - target.y }
      const cx = c0.x + (c1.x - c0.x) * e
      const cy = c0.y + (c1.y - c0.y) * e
      this.camera.set({ x: w / 2 / z - cx, y: h / 2 / z - cy, z })
      if (t < 1) this.cameraAnim = requestAnimationFrame(step)
      else this.cameraAnim = 0
    }
    this.cameraAnim = requestAnimationFrame(step)
  }

  private stopCameraAnimation() {
    if (this.cameraAnim) cancelAnimationFrame(this.cameraAnim)
    this.cameraAnim = 0
  }

  // ---------------------------------------------------------------------------
  // Shapes: reads
  // ---------------------------------------------------------------------------

  getUtil(type: string): ShapeUtil {
    return this.shapeUtils.get(type) ?? this.shapeUtils.get('rect')!
  }

  getShape<T extends AnyShape = AnyShape>(id: string) {
    return this.store.getShape<T>(id)
  }

  getPageShapes(pageId = this.pageId.peek()) {
    return this.store.getPageShapes(pageId)
  }

  /** Axis-aligned page bounds (cached per shape version). */
  getShapeBounds(id: string): Box | null {
    const s = this.store.getShape(id)
    if (!s) return null
    const cached = this.boundsCache.get(id)
    if (cached && cached.shape === s) return cached.box
    const util = this.getUtil(s.type)
    let box: Box
    if (s.type === 'group') {
      const kids = this.store.getChildren(id).map((c) => this.getShapeBounds(c)).filter(Boolean) as Box[]
      box = unionBoxes(kids) ?? { x: s.x, y: s.y, w: s.w, h: s.h }
    } else if (util.getBox && s.type !== 'arrow') box = rotatedBounds(util.getBox(s, this), s.rotation)
    else box = shapeBounds(s, this.store)
    this.boundsCache.set(id, { shape: s, box })
    return box
  }

  /** The selectable shape for a hit: climbs out of groups unless one is focused. */
  getSelectableAncestor(id: string): string {
    let cur = this.store.getShape(id)
    const focused = this.focusedGroupId.peek()
    while (cur?.parentId) {
      const parent = this.store.getShape(cur.parentId)
      if (!parent || parent.type !== 'group' || parent.id === focused) break
      cur = parent
    }
    return cur?.id ?? id
  }

  /**
   * Top-most shape under a page point. Frames are hit on their title or edge
   * only, so clicking inside an empty frame area starts a brush selection.
   */
  hitTest(p: Vec, opts: { margin?: number; filter?: (s: AnyShape) => boolean; includeLocked?: boolean } = {}): AnyShape | null {
    const z = this.camera.peek().z
    const margin = (opts.margin ?? 6) / z
    const shapes = this.getPageShapes()
    let frameHit: AnyShape | null = null
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i]!
      if (s.type === 'group') continue
      if (s.locked && !opts.includeLocked) continue
      if (opts.filter && !opts.filter(s)) continue
      const b = this.getShapeBounds(s.id)
      if (!b || p.x < b.x - margin - 20 || p.x > b.x + b.w + margin + 20 || p.y < b.y - margin - 40 / z || p.y > b.y + b.h + margin + 20) continue
      if (s.type === 'frame') {
        const titleHit = p.x >= s.x && p.x <= s.x + Math.min(s.w, 240 / z) && p.y <= s.y && p.y >= s.y - 24 / z
        if (titleHit) return s
        if (!frameHit && hitTestShape(s, p, this.store, margin) && !this.store.getChildren(s.id).length) frameHit = s
        if (!frameHit && isNearEdge(s, p, margin)) frameHit = s
        continue
      }
      const util = this.getUtil(s.type)
      if (!isBuiltinType(s.type) && util.getOutline) {
        const poly = util.getOutline(s).map((pt) => ({ x: pt.x + s.x, y: pt.y + s.y }))
        if (boxFromPoints(poly) && hitTestShape({ ...s, type: 'rect' }, p, this.store, margin)) return s
        continue
      }
      if (hitTestShape(s, p, this.store, margin)) return s
    }
    return frameHit
  }

  /** Shapes inside (or touching, with `touch`) a page box. */
  getShapesInBox(box: Box, touch = false): AnyShape[] {
    return this.getPageShapes().filter((s) => {
      if (s.locked) return false
      const b = this.getShapeBounds(s.id)
      if (!b) return false
      if (touch) {
        if (!boxesOverlap(box, b)) return false
        if (s.type === 'frame') return boxContainsBox(box, b)
        return true
      }
      return boxContainsBox(box, b)
    })
  }

  // ---------------------------------------------------------------------------
  // Shapes: writes (all tracked by undo)
  // ---------------------------------------------------------------------------

  /** Run several edits as one undo step. */
  batch<T>(fn: () => T): T {
    return this.store.transact(fn, this.origin)
  }

  createShape(input: ShapeInput): AnyShape {
    return this.createShapes([input])[0]!
  }

  createShapes(inputs: ShapeInput[]): AnyShape[] {
    if (this.readOnly.peek()) return []
    const pageId = this.pageId.peek()
    return this.store.createShapes(inputs.map((i) => ({ ...i, pageId: i.pageId ?? pageId })), this.origin)
  }

  updateShape(id: string, patch: ShapePatch) {
    this.updateShapes([[id, patch]])
  }

  updateShapes(patches: Iterable<[string, ShapePatch]>) {
    if (this.readOnly.peek()) return
    this.store.updateShapes(patches, this.origin)
  }

  deleteShapes(ids: string[] = this.selectedIds.peek()) {
    if (this.readOnly.peek() || !ids.length) return
    this.store.deleteShapes(ids, this.origin)
  }

  translate(ids: string[], dx: number, dy: number) {
    if (this.readOnly.peek()) return
    translateShapes(this.store, ids, dx, dy, this.origin)
  }

  /** Style for newly created shapes of `type`, merged with the chosen next styles. */
  stylesFor(type: string): Record<string, unknown> {
    const util = isBuiltinType(type) ? type : null
    const next = this.nextStyles.peek()
    if (!util) return {}
    const defaults = this.store.normalizeShape({ type }).props
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(next)) if (k in defaults) out[k] = v
    // Stickies keep their own palette unless explicitly coloured.
    if (type === 'sticky' && !('stickyColor' in next)) delete out.color
    if (type === 'sticky' && next.stickyColor) out.color = next.stickyColor
    if (type === 'doc') delete out.color
    return out
  }

  /** Apply a style prop to the selection and to future shapes. */
  setStyle(prop: string, value: unknown) {
    this.nextStyles.update((s) => ({ ...s, [prop]: value }))
    const patches: [string, ShapePatch][] = []
    const apply = (id: string) => {
      const s = this.store.getShape(id)
      if (!s) return
      if (s.type === 'group') {
        this.store.getChildren(id).forEach(apply)
        return
      }
      if (prop in s.props) patches.push([id, { props: { [prop]: value } }])
    }
    this.selectedIds.peek().forEach(apply)
    if (patches.length) this.updateShapes(patches)
  }

  duplicate(ids = this.selectedIds.peek(), offset: Vec = { x: 24, y: 24 }): string[] {
    const data = this.clipboard.serialize(ids)
    const created = this.clipboard.insert(data, { offset })
    this.select(created.roots)
    return created.roots
  }

  // Z-order ----------------------------------------------------------------------

  private siblings(s: AnyShape) {
    return this.getPageShapes(s.pageId).filter((o) => (o.parentId ?? null) === (s.parentId ?? null))
  }

  bringToFront(ids = this.selectedIds.peek()) {
    const patches: [string, ShapePatch][] = []
    for (const id of ids) {
      const s = this.store.getShape(id)
      if (!s) continue
      const sib = this.siblings(s)
      const top = sib.at(-1)
      if (top && top.id !== id) patches.push([id, { index: indexBetween(patches.at(-1)?.[1].index ?? top.index, null) }])
    }
    this.updateShapes(patches)
  }

  sendToBack(ids = this.selectedIds.peek()) {
    const patches: [string, ShapePatch][] = []
    for (const id of [...ids].reverse()) {
      const s = this.store.getShape(id)
      if (!s) continue
      const bottom = this.siblings(s)[0]
      if (bottom && bottom.id !== id) patches.push([id, { index: indexBetween(null, patches.at(-1)?.[1].index ?? bottom.index) }])
    }
    this.updateShapes(patches)
  }

  bringForward(ids = this.selectedIds.peek()) {
    const patches: [string, ShapePatch][] = []
    for (const id of ids) {
      const s = this.store.getShape(id)
      if (!s) continue
      const sib = this.siblings(s)
      const i = sib.findIndex((o) => o.id === id)
      const next = sib[i + 1]
      if (!next) continue
      patches.push([id, { index: indexBetween(next.index, sib[i + 2]?.index ?? null) }])
    }
    this.updateShapes(patches)
  }

  sendBackward(ids = this.selectedIds.peek()) {
    const patches: [string, ShapePatch][] = []
    for (const id of ids) {
      const s = this.store.getShape(id)
      if (!s) continue
      const sib = this.siblings(s)
      const i = sib.findIndex((o) => o.id === id)
      const prev = sib[i - 1]
      if (!prev) continue
      patches.push([id, { index: indexBetween(sib[i - 2]?.index ?? null, prev.index) }])
    }
    this.updateShapes(patches)
  }

  // Grouping, alignment ------------------------------------------------------------

  group(ids = this.selectedIds.peek()): string | null {
    const shapes = ids.map((id) => this.store.getShape(id)).filter(Boolean) as AnyShape[]
    if (shapes.length < 2) return null
    const id = shapeId()
    this.batch(() => {
      const b = unionBoxes(shapes.map((s) => this.getShapeBounds(s.id)!))!
      const top = shapes.reduce((a, s) => (s.index > a.index ? s : a))
      const sib = this.siblings(top)
      const index = indexBetween(top.index, sib[sib.findIndex((o) => o.id === top.id) + 1]?.index ?? null)
      this.store.createShapes([{ id, type: 'group', pageId: top.pageId, parentId: top.parentId, index, x: b.x, y: b.y, w: b.w, h: b.h }])
      this.store.updateShapes(shapes.map((s) => [s.id, { parentId: id }]))
    })
    this.select([id])
    return id
  }

  ungroup(ids = this.selectedIds.peek()) {
    const freed: string[] = []
    this.batch(() => {
      for (const id of ids) {
        const g = this.store.getShape(id)
        if (!g || g.type !== 'group') continue
        const kids = this.store.getChildren(id)
        this.store.updateShapes(kids.map((k) => [k, { parentId: g.parentId }]))
        freed.push(...kids)
        this.store.deleteShapes([id])
      }
    })
    if (freed.length) this.select(freed)
  }

  align(how: 'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom', ids = this.selectedIds.peek()) {
    if (ids.length < 2) return
    const boxes = ids.map((id) => [id, this.getShapeBounds(id)!] as const).filter(([, b]) => b)
    const all = unionBoxes(boxes.map(([, b]) => b))!
    this.batch(() => {
      for (const [id, b] of boxes) {
        let dx = 0
        let dy = 0
        if (how === 'left') dx = all.x - b.x
        if (how === 'right') dx = all.x + all.w - (b.x + b.w)
        if (how === 'center-h') dx = all.x + all.w / 2 - (b.x + b.w / 2)
        if (how === 'top') dy = all.y - b.y
        if (how === 'bottom') dy = all.y + all.h - (b.y + b.h)
        if (how === 'center-v') dy = all.y + all.h / 2 - (b.y + b.h / 2)
        translateShapes(this.store, [id], dx, dy)
      }
    })
  }

  distribute(axis: 'h' | 'v', ids = this.selectedIds.peek()) {
    if (ids.length < 3) return
    const boxes = ids.map((id) => [id, this.getShapeBounds(id)!] as const).filter(([, b]) => b)
    const k = axis === 'h' ? 'x' : 'y'
    const d = axis === 'h' ? 'w' : 'h'
    boxes.sort((a, b) => a[1][k] - b[1][k])
    const first = boxes[0]![1]
    const last = boxes.at(-1)![1]
    const total = boxes.reduce((s, [, b]) => s + b[d], 0)
    const gap = (last[k] + last[d] - first[k] - total) / (boxes.length - 1)
    let cursor = first[k]
    this.batch(() => {
      for (const [id, b] of boxes) {
        const delta = cursor - b[k]
        translateShapes(this.store, [id], axis === 'h' ? delta : 0, axis === 'v' ? delta : 0)
        cursor += b[d] + gap
      }
    })
  }

  toggleLock(ids = this.selectedIds.peek()) {
    const shapes = ids.map((id) => this.store.getShape(id)).filter(Boolean) as AnyShape[]
    const lock = shapes.some((s) => !s.locked)
    this.updateShapes(shapes.map((s) => [s.id, { locked: lock }]))
    if (lock) this.select([])
  }

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  select(ids: string[]) {
    const valid = ids.filter((id) => this.store.hasShape(id))
    batch(() => {
      this.selectedIds.set(valid)
      const focused = this.focusedGroupId.peek()
      if (focused && !valid.some((id) => this.store.getShape(id)?.parentId === focused)) this.focusedGroupId.set(null)
    })
  }

  selectAll() {
    this.select(this.getPageShapes().filter((s) => !s.locked && (!s.parentId || this.store.getShape(s.parentId)?.type === 'frame')).filter((s) => !this.isInsideGroup(s)).map((s) => s.id))
  }

  private isInsideGroup(s: AnyShape) {
    return !!s.parentId && this.store.getShape(s.parentId)?.type === 'group'
  }

  clearSelection() {
    this.select([])
  }

  // ---------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------

  /** Whether people can use a tool (select and hand always). */
  isToolEnabled(id: ToolId): boolean {
    if (id === 'select' || id === 'hand') return true
    const set = this.enabledTools.peek()
    return !set || set.has(id)
  }

  /** Change which tools people can use (null = all). Leaves a tool that was turned off. */
  setEnabledTools(ids: readonly ToolId[] | null) {
    this.enabledTools.set(ids ? new Set(ids) : null)
    if (!this.isToolEnabled(this.tool.peek())) this.setTool('select')
  }

  setTool(id: ToolId, opts: { lock?: boolean } = {}) {
    if (!this.isToolEnabled(id)) return
    if (this.readOnly.peek() && !['select', 'hand', 'laser'].includes(id) && !(id === 'comment' && this.canComment.peek())) return
    const prev = this.tools[this.tool.peek()]
    if (prev && this.tool.peek() !== id) prev.onExit?.()
    this.stopEditing()
    batch(() => {
      this.tool.set(id)
      if (opts.lock !== undefined) this.toolLocked.set(opts.lock)
      if (id !== 'select') this.hoveredId.set(null)
    })
    this.tools[id]?.onEnter?.()
  }

  /** After creating a shape: back to select unless the tool is locked. */
  completeCreation(ids: string[], edit = false) {
    if (!this.toolLocked.peek()) this.setTool('select')
    this.select(ids)
    if (edit && ids.length === 1) this.startEditing(ids[0]!, { created: true })
  }

  // ---------------------------------------------------------------------------
  // Text editing
  // ---------------------------------------------------------------------------

  canEditText(id: string) {
    const s = this.store.getShape(id)
    if (!s || s.locked || this.readOnly.peek()) return false
    if (s.type === 'embed') return true
    const util = this.getUtil(s.type)
    return util.canEditText?.(s) ?? TEXT_TYPES.has(s.type)
  }

  startEditing(id: string, opts: { created?: boolean; selectAll?: boolean; caret?: number } = {}) {
    if (!this.canEditText(id)) return
    if (this.editingId.peek() === id) return
    this.stopEditing()
    const s = this.store.getShape(id)!
    this.select([id])
    this.editingId.set(id)
    this.editingCreated = !!opts.created
    this.emit('edit-start', id)
    // A shape created this frame has no element yet; render now so editing can start.
    if (!this.renderer.getElement(id)) this.renderNow()
    if (s.type === 'embed') {
      this.renderer.update(id)
      return
    }
    this.renderer.update(id)
    const el = this.renderer.getElement(id)
    const host = el && this.getUtil(s.type).getTextHost?.(el, s)
    const ytext = this.store.getYText(id)
    if (!host || !ytext) return
    host.classList.add('is-editing')
    this.mountTextEditor(id, host, ytext, opts)
    this.undoManager.stopCapturing()
    this.updateRemoteCarets()
  }

  /**
   * Docs edit as rendered markdown (markers show on the caret's line); Mod+/
   * switches to the plain markdown editor and back. Other text uses the plain one.
   */
  private mountTextEditor(id: string, host: HTMLElement, ytext: Y.Text, opts: { created?: boolean; selectAll?: boolean; caret?: number }) {
    const s = this.store.getShape(id)!
    host.textContent = ''
    const live = s.type === 'doc' && !this.docSourceMode()
    const toggle = (caret: number) => {
      if (s.type !== 'doc') return
      try {
        localStorage.setItem(DOC_SOURCE_KEY, live ? '1' : '0')
      } catch {}
      this.textEditor?.destroy()
      this.mountTextEditor(id, host, ytext, { caret })
      this.updateRemoteCarets()
    }
    const options: MarkdownEditorOptions = {
      ytext,
      origin: this.origin,
      className: `inkspace-md-${s.type}`,
      placeholder: s.type === 'doc' ? '# Title\n\nWrite in markdown…' : s.type === 'arrow' ? 'Label' : '',
      selectAll: opts.selectAll ?? (!opts.created && s.type !== 'doc' && s.type !== 'sticky'),
      caret: opts.caret,
      onExit: () => this.stopEditing(),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onResize: (h) => this.fitTextHeight(id, h),
      onSelection: (anchor, head) => {
        this.setPresence({ editing: { shapeId: id, anchor: Y.relativePositionToJSON(anchor), head: Y.relativePositionToJSON(head) } })
        if (this.textEditor instanceof LiveMarkdownEditor) this.docBar?.setActive(this.textEditor.activeFormats())
      },
      onToggleSource: s.type === 'doc' ? toggle : undefined,
    }
    const ed = live ? new LiveMarkdownEditor(host, options) : new MarkdownEditor(host, options)
    this.textEditor = ed
    this.docBar?.destroy()
    this.docBar = null
    if (s.type === 'doc') {
      this.docBar = new DocBar(this, id, {
        rich: live,
        onMode: (rich) => rich !== live && toggle(ed.caret),
        onFormat: (format) => {
          if (!(ed instanceof LiveMarkdownEditor)) return
          // Each click is its own undo step.
          this.undoManager.stopCapturing()
          ed.format(format)
          this.undoManager.stopCapturing()
        },
      })
    }
    requestAnimationFrame(() => ed.focus())
  }

  /** Whether docs open in the plain markdown editor (toggled with Mod+/ while editing). */
  private docSourceMode() {
    try {
      return localStorage.getItem(DOC_SOURCE_KEY) === '1'
    } catch {
      return false
    }
  }

  stopEditing() {
    const id = this.editingId.peek()
    if (!id) return
    this.textEditor?.destroy()
    this.textEditor = null
    this.docBar?.destroy()
    this.docBar = null
    const s = this.store.getShape(id)
    batch(() => this.editingId.set(null))
    this.setPresence({ editing: null })
    if (s) {
      const el = this.renderer.getElement(id)
      const host = el && this.getUtil(s.type).getTextHost?.(el, s)
      if (host) {
        host.classList.remove('is-editing')
        host.innerHTML = ''
        invalidateMarkdown(host)
      }
      // Remove empty text shapes that were just created.
      if (this.editingCreated && (s.type === 'text') && !s.text.trim()) this.deleteShapes([id])
      else this.renderer.update(id, true)
    }
    this.editingCreated = false
    this.undoManager.stopCapturing()
    this.emit('edit-end', id)
    this.root.focus({ preventScroll: true })
  }

  /** Grow text-bearing shapes to fit their content while the local user types. */
  private fitTextHeight(id: string, contentHeight: number) {
    const s = this.store.getShape(id)
    if (!s) return
    if (s.type === 'text') {
      const el = this.renderer.getElement(id)
      const host = el?.querySelector('.inkspace-md-highlight') as HTMLElement | null
      const patch: ShapePatch = {}
      if (Math.abs(contentHeight - s.h) > 0.5) patch.h = contentHeight
      if (s.props.autoSize && host) {
        const w = Math.ceil(host.scrollWidth) + 2
        if (Math.abs(w - s.w) > 0.5) patch.w = Math.max(24, w)
      }
      if (Object.keys(patch).length) this.updateShape(id, patch)
      return
    }
    const pad = s.type === 'doc' ? 44 : s.type === 'sticky' ? 38 : 0
    if ((s.type === 'doc' || s.type === 'sticky') && contentHeight + pad > s.h) this.updateShape(id, { h: Math.ceil(contentHeight + pad) })
  }

  /** Toggle a markdown task checkbox in a shape's text. */
  toggleTask(id: string, line: number) {
    const s = this.store.getShape(id)
    if (!s || this.readOnly.peek()) return
    this.store.setText(id, toggleTask(s.text, line), this.origin)
  }

  // ---------------------------------------------------------------------------
  // Undo / redo
  // ---------------------------------------------------------------------------

  /**
   * Merge every local edit until the returned function is called into a single
   * undo step (used for multi-step AI runs).
   */
  beginUndoGroup(): () => void {
    const um = this.undoManager
    um.stopCapturing()
    const prev = um.captureTimeout
    um.captureTimeout = 1e12
    let ended = false
    return () => {
      if (ended) return
      ended = true
      um.captureTimeout = prev
      um.stopCapturing()
    }
  }

  undo() {
    this.undoManager.undo()
    this.syncUndoState()
  }

  redo() {
    this.undoManager.redo()
    this.syncUndoState()
  }

  /** Mark the end of a gesture so the next edit starts a new undo step. */
  mark() {
    this.undoManager.stopCapturing()
  }

  private syncUndoState() {
    batch(() => {
      this.canUndo.set(this.undoManager.undoStack.length > 0)
      this.canRedo.set(this.undoManager.redoStack.length > 0)
    })
  }

  // ---------------------------------------------------------------------------
  // Pages
  // ---------------------------------------------------------------------------

  setPage(id: string) {
    if (!this.store.getPage(id)) return
    this.stopEditing()
    batch(() => {
      this.selectedIds.set([])
      this.pageId.set(id)
    })
  }

  /** Add a page and switch to it. Returns null when pages are turned off (EditorOptions.pages). */
  createPage(name?: string) {
    if (!this.pagesEnabled) return null
    const page = this.store.createPage(name ?? `Page ${this.store.getPages().length + 1}`, undefined, this.origin)
    this.setPage(page.id)
    return page
  }

  // ---------------------------------------------------------------------------
  // Presence
  // ---------------------------------------------------------------------------

  setPresence(partial: Partial<PresenceState>) {
    const prev = (this.awareness.getLocalState() as PresenceState | null) ?? { user: this.user.peek() }
    this.awareness.setLocalState({ ...prev, user: this.user.peek(), ...partial })
  }

  private onAwareness = () => {
    const map = new Map<number, PresenceState>()
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId === this.awareness.clientID || !state?.user) return
      map.set(clientId, state as PresenceState)
    })
    this.peers.set(map)
    this.updateRemoteCarets()
  }

  private updateRemoteCarets() {
    const id = this.editingId.peek()
    if (!this.textEditor || !id) return
    const carets: RemoteCaret[] = []
    for (const [clientId, p] of this.peers.peek()) {
      if (p.editing?.shapeId !== id) continue
      try {
        const head = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p.editing.head), this.ydoc)
        const anchor = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p.editing.anchor), this.ydoc)
        if (head && anchor) carets.push({ clientId, name: p.user.name, color: p.user.color, head: head.index, anchor: anchor.index })
      } catch {
        // Malformed presence from a peer: ignore.
      }
    }
    this.textEditor.setRemoteCarets(carets)
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  exportSvg(opts: ExportOptions = {}) {
    return exportSvg(this, opts)
  }

  exportPng(opts: ExportOptions & { scale?: number } = {}) {
    return exportPng(this, opts)
  }

  // ---------------------------------------------------------------------------
  // Agent API
  // ---------------------------------------------------------------------------

  /** Agent-facing helpers. Edits made here are undoable as one step per call. */
  readonly agent = {
    apply: (ops: Op[], opts: ApplyOptions = {}): OpResult => {
      this.mark()
      const res = applyOps(this.store, ops, { pageId: this.pageId.peek(), origin: this.origin, locateText: this.locateText, pages: this.pagesEnabled, comments: this.comments, ...opts })
      this.mark()
      return res
    },
    context: (opts: ContextOptions = {}) => toAgentContext(this.store, { pageId: this.pageId.peek(), threads: this.comments, ...opts }),
    json: (opts: ContextOptions = {}) => toAgentJSON(this.store, { pageId: this.pageId.peek(), threads: this.comments, ...opts }),
    markdown: () => exportMarkdown(this.store, this.pageId.peek()),
    importMermaid: (source: string, at?: Vec) => {
      this.mark()
      const p = at ?? boxCenter(this.getViewportPageBounds())
      const res = importMermaid(this.store, source, { origin: this.origin, pageId: this.pageId.peek(), x: p.x, y: p.y })
      this.mark()
      return res
    },
    layout: (ids?: string[], opts: Omit<Parameters<typeof layoutShapes>[1], 'pageId' | 'ids'> = {}) => {
      this.mark()
      layoutShapes(this.store, { pageId: this.pageId.peek(), ids, ...opts }, this.origin)
      this.mark()
    },
  }

  // ---------------------------------------------------------------------------
  // Comments
  // ---------------------------------------------------------------------------

  /** Origin for comment edits: deliberately not tracked by undo (like other comment tools). */
  readonly commentOrigin = { source: 'inkspace-comments' }

  addComment(anchor: CommentAnchor, body: string) {
    const u = this.user.peek()
    return this.comments.createThread(anchor, { authorId: u.id, authorName: u.name, body })
  }

  replyToComment(threadId: string, body: string) {
    const u = this.user.peek()
    return this.comments.addReply(threadId, { authorId: u.id, authorName: u.name, body })
  }

  /** Page-space position of a comment anchor (follows its shape). */
  getAnchorPoint(anchor: CommentAnchor): Vec | null {
    if (anchor.kind === 'shape') {
      const s = this.store.getShape(anchor.shapeId)
      return s ? { x: s.x + anchor.dx, y: s.y + anchor.dy } : null
    }
    if (anchor.kind === 'region') return { x: anchor.x + anchor.w, y: anchor.y }
    return { x: anchor.x, y: anchor.y }
  }

  getAnchorPage(anchor: CommentAnchor): string | null {
    if (anchor.kind === 'shape') return this.store.getShape(anchor.shapeId)?.pageId ?? null
    return anchor.pageId
  }

  // ---------------------------------------------------------------------------
  // Helpers used by tools
  // ---------------------------------------------------------------------------

  /** A shape that an arrow end at `p` should bind to. */
  getBindingTarget(p: Vec, exclude: Set<string> = new Set()): AnyShape | null {
    const hit = this.hitTest(p, {
      margin: 8,
      filter: (s) => !exclude.has(s.id) && s.type !== 'arrow' && s.type !== 'draw' && (this.getUtil(s.type).canBind?.(s) ?? true),
    })
    if (hit) return hit
    // Inside a frame body (not hit by default) still binds.
    const frames = this.getPageShapes().filter((s) => s.type === 'frame' && !exclude.has(s.id))
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]!
      if (p.x >= f.x && p.x <= f.x + f.w && p.y >= f.y && p.y <= f.y + f.h) return null
    }
    return null
  }

  /**
   * An arrow end dropped at `p`. Near the outline it is pinned there. Inside a doc, image
   * or embed it ends right at `p`; other shapes are pointed at from outside. `exact` ends
   * it at `p` in any shape, without snapping.
   */
  terminalFor(p: Vec, target: AnyShape | null, exact: boolean): Terminal {
    if (!target) return { x: p.x, y: p.y }
    const z = this.camera.peek().z
    return bindTerminal(target, p, { snap: exact ? 0 : 12 / z, centre: 24 / z, exact: exact || ['doc', 'image', 'embed'].includes(target.type) })
  }

  /** Outline of a shape in screen space (for overlays). */
  screenOutline(id: string): Vec[] {
    const s = this.store.getShape(id)
    if (!s) return []
    const pts = s.type === 'group' || s.type === 'arrow' || s.type === 'draw'
      ? boxCorners(this.getShapeBounds(id)!)
      : pageOutline(s)
    return pts.map((p) => this.pageToScreen(p))
  }

  /** The frame (if any) a page point lies in, ignoring `exclude`. */
  getFrameAt(p: Vec, exclude: Set<string>): AnyShape | null {
    const shapes = this.getPageShapes()
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i]!
      if (s.type !== 'frame' || exclude.has(s.id)) continue
      if (p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h) return s
    }
    return null
  }

  /** Handle a click on interactive content (task checkboxes, links) inside a shape. */
  handleContentClick(target: Element, e: PointerEvent): boolean {
    const box = target.closest('input[type="checkbox"][data-line]') as HTMLInputElement | null
    const shapeEl = target.closest('[data-shape-id]') as HTMLElement | null
    if (box && shapeEl && !this.readOnly.peek()) {
      e.preventDefault()
      this.toggleTask(shapeEl.dataset.shapeId!, Number(box.dataset.line))
      return true
    }
    const link = target.closest('a[href]') as HTMLAnchorElement | null
    const href = link?.getAttribute('href') ?? ''
    if (link && shapeEl && href.startsWith('#')) {
      // In-doc links (headings, footnotes) scroll within their own doc.
      e.preventDefault()
      let name = href.slice(1)
      try {
        name = decodeURIComponent(name)
      } catch {}
      const dest = [...shapeEl.querySelectorAll<HTMLElement>('[data-anchor]')].find((el) => el.dataset.anchor === name)
      const body = dest?.closest<HTMLElement>('.inkspace-doc-body')
      if (dest && body) {
        const box = body.getBoundingClientRect()
        const scale = box.height / (body.offsetHeight || 1) || 1
        body.scrollTop += (dest.getBoundingClientRect().top - box.top) / scale - 8
      }
      return true
    }
    if (link && (e.metaKey || e.ctrlKey)) {
      window.open(link.href, '_blank', 'noopener,noreferrer')
      return true
    }
    return false
  }
}

// ---------------------------------------------------------------------------

function boxCorners(b: Box): Vec[] {
  return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }]
}

function isNearEdge(s: AnyShape, p: Vec, margin: number) {
  const inX = p.x >= s.x - margin && p.x <= s.x + s.w + margin
  const inY = p.y >= s.y - margin && p.y <= s.y + s.h + margin
  if (!inX || !inY) return false
  return Math.abs(p.x - s.x) <= margin || Math.abs(p.x - s.x - s.w) <= margin || Math.abs(p.y - s.y) <= margin || Math.abs(p.y - s.y - s.h) <= margin
}

function arrayEqual(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function boxEqual(a: Box | null, b: Box | null) {
  if (a === b) return true
  if (!a || !b) return false
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

const USER_COLORS = ['#e0393e', '#ef7a1a', '#1f9d55', '#0e9aa7', '#2f6fed', '#7b4fe0', '#e0458f', '#b8860b']
export const randomUserColor = () => USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)]!

function resolveTheme(t: string | Theme | undefined): Theme {
  if (t && typeof t === 'object') return t
  if (!t || t === 'system') {
    const dark = typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
    return dark ? THEMES.dark! : THEMES.light!
  }
  return THEMES[t] ?? THEMES.light!
}

const injected = new WeakSet<Node>()
/** Add inkspace's stylesheet to the document or shadow root that holds `el`. */
export function injectStyles(el: HTMLElement) {
  injectFont()
  const root = el.getRootNode() as Document | ShadowRoot
  const target = root instanceof ShadowRoot ? root : document
  if (injected.has(target)) return
  injected.add(target)
  const style = document.createElement('style')
  style.dataset.inkspace = ''
  style.textContent = INKSPACE_CSS
  if (target instanceof ShadowRoot) target.prepend(style)
  else document.head.prepend(style)
}

let fontInjected = false
/** The fonts' @font-face rules go on the document: browsers ignore them inside a shadow root. */
function injectFont() {
  if (fontInjected || typeof document === 'undefined') return
  fontInjected = true
  if (document.querySelector('style[data-inkspace-font]')) return
  const style = document.createElement('style')
  style.dataset.inkspaceFont = ''
  style.textContent = INKSPACE_FONT_CSS
  document.head.prepend(style)
  // Start loading them now, so the first text people type is measured with the right font.
  for (const { family } of Object.values(BUILTIN_FONTS)) {
    for (const weight of [400, 700]) void document.fonts?.load(`${weight} 16px '${family}'`).catch(() => {})
  }
}
