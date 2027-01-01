/**
 * The inkspace document schema.
 *
 * This is the single source of truth for record types, defaults and the JSON
 * Schema used to validate edits from REST, MCP and the AI panel. Everything is
 * flat, human-readable JSON so that agents can read and write it directly.
 */
import type { JSONSchema } from './validate'

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export const COLORS = ['black', 'grey', 'blue', 'violet', 'red', 'orange', 'yellow', 'green', 'teal', 'pink', 'white'] as const
export const FILLS = ['none', 'semi', 'solid', 'pattern'] as const
export const DASHES = ['solid', 'dashed', 'dotted'] as const
export const SIZES = ['s', 'm', 'l', 'xl'] as const
export const FONTS = ['sans', 'serif', 'mono', 'hand'] as const
export const ALIGNS = ['start', 'middle', 'end'] as const
export const RENDER_STYLES = ['clean', 'sketch'] as const
export const ARROWHEADS = ['none', 'arrow', 'triangle', 'dot', 'diamond', 'bar'] as const
export const ROUTES = ['straight', 'curve', 'elbow'] as const
export const GEO_TYPES = ['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'cylinder'] as const
export const NODE_ICONS = [
  'server', 'database', 'queue', 'cloud', 'user', 'function', 'bucket', 'globe', 'lock',
  'cache', 'container', 'api', 'mobile', 'browser', 'cpu', 'key', 'mail', 'search', 'gear', 'chart',
] as const

export type Color = (typeof COLORS)[number]
export type Fill = (typeof FILLS)[number]
export type Dash = (typeof DASHES)[number]
export type Size = (typeof SIZES)[number]
export type Font = (typeof FONTS)[number]
export type Align = (typeof ALIGNS)[number]
export type RenderStyle = (typeof RENDER_STYLES)[number]
export type Arrowhead = (typeof ARROWHEADS)[number]
export type Route = (typeof ROUTES)[number]
export type GeoType = (typeof GEO_TYPES)[number]
export type NodeIcon = (typeof NODE_ICONS)[number]

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** One end of an arrow: a free point in page space, or bound to a shape. */
export type Terminal =
  | { x: number; y: number }
  | {
      shapeId: string
      /** Normalized point (0..1) inside the target. Omit to aim at the center and clip to its outline. */
      anchor?: { x: number; y: number }
      /** End at the anchor itself, inside the shape, instead of at its outline. */
      exact?: boolean
    }

export interface GeoProps {
  color: Color
  fill: Fill
  dash: Dash
  size: Size
  font: Font
  align: Align
  valign: Align
  style: RenderStyle
}
export interface TextProps { color: Color; size: Size; font: Font; align: Align; autoSize: boolean }
export interface StickyProps { color: Color; size: Size; font: Font; align: Align }
export interface DocProps { color: Color; font: Font }
export interface ArrowProps {
  start: Terminal
  end: Terminal
  /** Waypoints between the ends, in page space and in order. */
  points: { x: number; y: number }[]
  route: Route
  /** Curve bend in page units, perpendicular to the straight line (curve route). Unused with waypoints. */
  bend: number
  startHead: Arrowhead
  endHead: Arrowhead
  color: Color
  dash: Dash
  size: Size
  font: Font
  style: RenderStyle
}
export interface DrawProps {
  /** Flat list of [x, y, pressure] triplets relative to the shape origin. */
  points: number[]
  color: Color
  size: Size
  dash: Dash
  fill: Fill
  closed: boolean
  highlighter: boolean
}
export interface FrameProps { name: string; color: Color }
export interface ImageProps { src: string; alt: string }
export interface NodeProps { icon: NodeIcon; color: Color; fill: Fill; size: Size; font: Font; style: RenderStyle }
export interface EmbedProps { url: string }
export type GroupProps = Record<string, never>

export interface ShapePropsMap {
  rect: GeoProps
  ellipse: GeoProps
  diamond: GeoProps
  triangle: GeoProps
  hexagon: GeoProps
  cylinder: GeoProps
  text: TextProps
  sticky: StickyProps
  doc: DocProps
  arrow: ArrowProps
  draw: DrawProps
  frame: FrameProps
  image: ImageProps
  node: NodeProps
  embed: EmbedProps
  group: GroupProps
}

export type BuiltinShapeType = keyof ShapePropsMap

export interface ShapeRecord<T extends string = string, P = Record<string, any>> {
  id: string
  type: T
  pageId: string
  /** A frame or group that contains this shape. */
  parentId: string | null
  /** Fractional z-order key. Higher draws on top. */
  index: string
  x: number
  y: number
  w: number
  h: number
  /** Radians, clockwise. */
  rotation: number
  locked: boolean
  props: P
  /** Markdown text content (labels, notes, docs). */
  text: string
  /** Free-form metadata for hosts and agents (e.g. `source`). */
  meta: Record<string, unknown>
}

export type AnyShape = ShapeRecord<string, any>
export type BuiltinShape<T extends BuiltinShapeType = BuiltinShapeType> = ShapeRecord<T, ShapePropsMap[T]>

export interface PageRecord {
  id: string
  name: string
  index: string
}

export type CommentAnchor =
  | { kind: 'point'; pageId: string; x: number; y: number }
  | { kind: 'shape'; shapeId: string; dx: number; dy: number }
  | { kind: 'region'; pageId: string; x: number; y: number; w: number; h: number }

export interface CommentMessage {
  id: string
  authorId: string
  authorName: string
  body: string
  createdAt: number
  editedAt: number | null
}

export interface CommentThread {
  id: string
  anchor: CommentAnchor
  resolved: boolean
  createdAt: number
  messages: CommentMessage[]
}

export interface DocumentSnapshot {
  schemaVersion: number
  pages: PageRecord[]
  shapes: AnyShape[]
  comments: CommentThread[]
  meta: Record<string, unknown>
}

export const SCHEMA_VERSION = 1

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const geoDefaults = (): GeoProps => ({
  color: 'black', fill: 'none', dash: 'solid', size: 'm', font: 'hand', align: 'middle', valign: 'middle', style: 'clean',
})

export const DEFAULT_PROPS: { [K in BuiltinShapeType]: () => ShapePropsMap[K] } = {
  rect: geoDefaults,
  ellipse: geoDefaults,
  diamond: geoDefaults,
  triangle: geoDefaults,
  hexagon: geoDefaults,
  cylinder: geoDefaults,
  text: () => ({ color: 'black', size: 'm', font: 'hand', align: 'start', autoSize: true }),
  sticky: () => ({ color: 'yellow', size: 'm', font: 'hand', align: 'start' }),
  doc: () => ({ color: 'white', font: 'hand' }),
  arrow: () => ({
    start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, points: [], route: 'straight', bend: 0,
    startHead: 'none', endHead: 'arrow', color: 'black', dash: 'solid', size: 'm', font: 'hand', style: 'clean',
  }),
  draw: () => ({ points: [], color: 'black', size: 'm', dash: 'solid', fill: 'none', closed: false, highlighter: false }),
  frame: () => ({ name: 'Frame', color: 'grey' }),
  image: () => ({ src: '', alt: '' }),
  node: () => ({ icon: 'server', color: 'blue', fill: 'semi', size: 'm', font: 'hand', style: 'clean' }),
  embed: () => ({ url: '' }),
  group: () => ({}),
}

export const DEFAULT_SIZE: Record<string, { w: number; h: number }> = {
  rect: { w: 160, h: 90 },
  ellipse: { w: 140, h: 100 },
  diamond: { w: 150, h: 110 },
  triangle: { w: 140, h: 120 },
  hexagon: { w: 160, h: 110 },
  cylinder: { w: 120, h: 140 },
  text: { w: 200, h: 40 },
  sticky: { w: 200, h: 200 },
  doc: { w: 380, h: 300 },
  arrow: { w: 0, h: 0 },
  draw: { w: 0, h: 0 },
  frame: { w: 640, h: 420 },
  image: { w: 320, h: 240 },
  node: { w: 120, h: 120 },
  embed: { w: 480, h: 320 },
  group: { w: 0, h: 0 },
}

export const isBuiltinType = (t: string): t is BuiltinShapeType => t in DEFAULT_PROPS
export const isGeoType = (t: string): t is GeoType => (GEO_TYPES as readonly string[]).includes(t)
export const TEXT_TYPES = new Set(['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'cylinder', 'text', 'sticky', 'doc', 'arrow', 'node', 'frame'])

// ---------------------------------------------------------------------------
// JSON Schema
// ---------------------------------------------------------------------------

const e = <T extends readonly string[]>(values: T, description?: string): JSONSchema => ({ type: 'string', enum: [...values], ...(description ? { description } : {}) })
const num = (description?: string): JSONSchema => ({ type: 'number', ...(description ? { description } : {}) })

const pointSchema: JSONSchema = { type: 'object', properties: { x: num(), y: num() }, required: ['x', 'y'], additionalProperties: false }
export const terminalSchema: JSONSchema = {
  description: 'Arrow end: a free page point {x,y}, or {shapeId, anchor?, exact?} bound to a shape. exact ends it at the anchor, inside the shape.',
  anyOf: [
    pointSchema,
    {
      type: 'object',
      properties: { shapeId: { type: 'string' }, anchor: pointSchema, exact: { type: 'boolean' } },
      required: ['shapeId'],
      additionalProperties: false,
    },
  ],
}

const geoPropsSchema: JSONSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    color: e(COLORS), fill: e(FILLS), dash: e(DASHES), size: e(SIZES), font: e(FONTS),
    align: e(ALIGNS), valign: e(ALIGNS), style: e(RENDER_STYLES, 'clean or hand-drawn sketch look'),
  },
}

export const PROPS_SCHEMAS: Record<BuiltinShapeType, JSONSchema> = {
  rect: geoPropsSchema,
  ellipse: geoPropsSchema,
  diamond: geoPropsSchema,
  triangle: geoPropsSchema,
  hexagon: geoPropsSchema,
  cylinder: geoPropsSchema,
  text: {
    type: 'object', additionalProperties: false,
    properties: { color: e(COLORS), size: e(SIZES), font: e(FONTS), align: e(ALIGNS), autoSize: { type: 'boolean' } },
  },
  sticky: {
    type: 'object', additionalProperties: false,
    properties: { color: e(COLORS), size: e(SIZES), font: e(FONTS), align: e(ALIGNS) },
  },
  doc: { type: 'object', additionalProperties: false, properties: { color: e(COLORS), font: e(FONTS) } },
  arrow: {
    type: 'object', additionalProperties: false,
    properties: {
      start: terminalSchema, end: terminalSchema,
      points: { type: 'array', items: pointSchema, maxItems: 500, description: 'Waypoints between the ends, in page units. The curve route passes smoothly through them.' },
      route: e(ROUTES), bend: num(),
      startHead: e(ARROWHEADS), endHead: e(ARROWHEADS), color: e(COLORS), dash: e(DASHES), size: e(SIZES), font: e(FONTS), style: e(RENDER_STYLES),
    },
  },
  draw: {
    type: 'object', additionalProperties: false,
    properties: {
      points: { type: 'array', items: { type: 'number' }, description: 'Flat [x,y,pressure,...] relative to the shape origin' },
      color: e(COLORS), size: e(SIZES), dash: e(DASHES), fill: e(FILLS), closed: { type: 'boolean' }, highlighter: { type: 'boolean' },
    },
  },
  frame: { type: 'object', additionalProperties: false, properties: { name: { type: 'string', maxLength: 200 }, color: e(COLORS) } },
  image: {
    type: 'object', additionalProperties: false,
    properties: { src: { type: 'string', pattern: '^(https?:|data:image/|/)', maxLength: 8_000_000 }, alt: { type: 'string' } },
  },
  node: {
    type: 'object', additionalProperties: false,
    properties: { icon: e(NODE_ICONS), color: e(COLORS), fill: e(FILLS), size: e(SIZES), font: e(FONTS), style: e(RENDER_STYLES) },
  },
  embed: { type: 'object', additionalProperties: false, properties: { url: { type: 'string', pattern: '^https://' } } },
  group: { type: 'object', additionalProperties: false, properties: {} },
}

export const SHAPE_TYPE_DESCRIPTIONS: Record<BuiltinShapeType, string> = {
  rect: 'Rectangle with an optional markdown label',
  ellipse: 'Ellipse/circle with a label',
  diamond: 'Diamond (decision) with a label',
  triangle: 'Triangle with a label',
  hexagon: 'Hexagon with a label',
  cylinder: 'Cylinder (database/storage) with a label',
  text: 'Free text (markdown)',
  sticky: 'Sticky note (markdown)',
  doc: 'Document card: a rich markdown document placed on the canvas',
  arrow: 'Arrow or line connecting points or shapes; text is its label',
  draw: 'Freehand pen stroke',
  frame: 'Frame/section that contains other shapes (children use parentId)',
  image: 'Image from a URL',
  node: 'Infrastructure node: icon + label (server, database, queue, ...)',
  embed: 'Embedded web page (https only, sandboxed)',
  group: 'Invisible group of shapes (children use parentId)',
}

/** JSON Schema for a full shape record of a given type. */
export function shapeSchema(type: BuiltinShapeType): JSONSchema {
  return {
    type: 'object',
    description: SHAPE_TYPE_DESCRIPTIONS[type],
    properties: {
      id: { type: 'string' },
      type: { const: type },
      pageId: { type: 'string' },
      parentId: { type: ['string', 'null'] },
      index: { type: 'string' },
      x: num('Left edge in page units'),
      y: num('Top edge in page units'),
      w: { type: 'number', minimum: 0 },
      h: { type: 'number', minimum: 0 },
      rotation: num('Radians'),
      locked: { type: 'boolean' },
      props: PROPS_SCHEMAS[type],
      text: { type: 'string', maxLength: 200_000, description: 'Markdown' },
      meta: { type: 'object' },
    },
    required: ['type'],
    additionalProperties: false,
  }
}

export const anchorSchema: JSONSchema = {
  anyOf: [
    { type: 'object', properties: { kind: { const: 'point' }, pageId: { type: 'string' }, x: num(), y: num() }, required: ['kind', 'x', 'y'], additionalProperties: false },
    { type: 'object', properties: { kind: { const: 'shape' }, shapeId: { type: 'string' }, dx: num(), dy: num() }, required: ['kind', 'shapeId'], additionalProperties: false },
    {
      type: 'object',
      properties: { kind: { const: 'region' }, pageId: { type: 'string' }, x: num(), y: num(), w: num(), h: num() },
      required: ['kind', 'x', 'y', 'w', 'h'], additionalProperties: false,
    },
  ],
}
