import type { Box } from '../geometry/box'
import type { Vec } from '../geometry/vec'
import type { AnyShape, Color } from '../model/schema'
import type { ShapePatch } from '../model/store'
import type { Editor } from '../editor/Editor'
import type { Theme } from './styles'

export interface RenderContext {
  editor: Editor
  zoom: number
  selected: boolean
  editing: boolean
}

export interface ExportContext {
  theme: Theme
  color(c: Color): string
  semi(c: Color): string
  onSolid(c: Color): string
  editor: Editor
  /** Unique id prefix for defs (patterns, clip paths). */
  uid(): string
}

export type ResizeHandle = 'top_left' | 'top' | 'top_right' | 'right' | 'bottom_right' | 'bottom' | 'bottom_left' | 'left'

export interface ResizeInfo {
  /** The shape as it was when the resize started. */
  initial: AnyShape
  /** New local box (unrotated) in page coordinates. */
  box: Box
  scaleX: number
  scaleY: number
  handle: ResizeHandle
}

/**
 * A ShapeUtil teaches the editor how to draw, size and export one shape type.
 * Implement it (or use `defineShape`) to add custom shapes; framework adapters
 * wrap this so components from React, Vue or Svelte can render shapes.
 */
export interface ShapeUtil<S extends AnyShape = AnyShape> {
  type: string
  /** Build the shape's DOM inside its positioned container. */
  mount(el: HTMLElement, shape: S, ctx: RenderContext): void
  /** Patch the DOM for a new version of the shape. `prev` is null right after mount. */
  update(el: HTMLElement, shape: S, prev: S | null, ctx: RenderContext): void
  unmount?(el: HTMLElement): void

  /** Page-space box used to position the container (defaults to x/y/w/h). */
  getBox?(shape: S, editor: Editor): Box
  /** Element that hosts the markdown editor while editing text. */
  getTextHost?(el: HTMLElement, shape: S): HTMLElement | null
  /** Whether double-click edits this shape's markdown text. */
  canEditText?(shape: S): boolean
  /** Whether arrows can attach to this shape. Default true. */
  canBind?(shape: S): boolean
  /** Hit-test inside (true) or only near the outline (false). Default true. */
  isFilled?(shape: S): boolean
  canResize?(shape: S): boolean
  canRotate?(shape: S): boolean
  /** Keep aspect ratio when resizing. */
  lockAspect?(shape: S): boolean
  /** Translate a resize into a patch (default: set x/y/w/h). */
  onResize?(shape: S, info: ResizeInfo): ShapePatch
  /** Outline points in shape-local coordinates for hit-testing custom shapes. */
  getOutline?(shape: S): Vec[]
  /** SVG markup in shape-local coordinates (the exporter applies position and rotation). */
  toSvg?(shape: S, ctx: ExportContext): string
  /** Minimum size when resizing. */
  minSize?: { w: number; h: number }
}

export function defineShape<S extends AnyShape = AnyShape>(util: ShapeUtil<S>): ShapeUtil<S> {
  return util
}
