/**
 * Agent operations: a small, typed, JSON-friendly vocabulary for editing a
 * document. Ops are validated, reference-checked and applied in a single
 * transaction, so a batch appears atomically for every connected peer.
 *
 * Temporary ids: any `id` starting with `$` (e.g. "$api") is replaced with a
 * fresh shape id and can be referenced by later ops in the same batch.
 */
import { boxContainsBox, unionBoxes, type Box } from '../geometry/box'
import { mapArrow, shapeBounds } from '../geometry/shape-geometry'
import type { Vec } from '../geometry/vec'
import { layout, type LayoutAlgorithm, type LayoutDirection } from '../layout'
import { indexBetween } from '../utils/fractional'
import { shapeId as newShapeId } from '../utils/id'
import {
  anchorSchema,
  COLORS,
  isBuiltinType,
  SIZES,
  PROPS_SCHEMAS,
  shapeSchema,
  terminalSchema,
  type AnyShape,
  type Color,
  type CommentAnchor,
  type Size,
  type Terminal,
} from './schema'
import type { InkspaceStore, ShapeInput, ShapePatch } from './store'
import type { CommentSource } from './comments'
import { validate, type JSONSchema, type ValidationError } from './validate'
import { markEdits, MAX_MARKS, type Quote } from './mark'
import { HIGHLIGHT_STYLES, highlightShape, type HighlightStyle } from './highlighter'

export type Op =
  | { op: 'create'; shape: ShapeInput }
  | ({ op: 'update'; id: string } & ShapePatch)
  | { op: 'delete'; ids: string[] }
  | { op: 'connect'; from: string; to: string; id?: string; label?: string; props?: Record<string, unknown> }
  | { op: 'setText'; id: string; text: string }
  | { op: 'appendText'; id: string; text: string }
  | { op: 'mark'; id: string; quotes?: Quote[]; remove?: boolean; all?: boolean }
  | { op: 'highlight'; ids?: string[]; box?: { x: number; y: number; w: number; h: number }; shape?: string; quote?: string; style?: HighlightStyle; color?: Color; size?: Size; id?: string; pageId?: string }
  | { op: 'move'; ids: string[]; dx?: number; dy?: number; x?: number; y?: number }
  | { op: 'group'; ids: string[]; id?: string }
  | { op: 'ungroup'; id: string }
  | { op: 'reorder'; ids: string[]; to: 'front' | 'back' }
  | {
      op: 'layout'
      ids?: string[]
      algorithm?: LayoutAlgorithm
      direction?: LayoutDirection
      nodeGap?: number
      rankGap?: number
      x?: number
      y?: number
    }
  | { op: 'comment'; anchor: CommentAnchor; body: string }
  | { op: 'reply'; threadId: string; body: string }
  | { op: 'resolve'; threadId: string; resolved?: boolean }
  | { op: 'createPage'; name: string; id?: string }

export interface ApplyOptions {
  /** Transaction origin, e.g. `agent:claude`. */
  origin?: unknown
  /** Page for shapes and layout when not specified. Defaults to the first page. */
  pageId?: string
  /** Author for comments. */
  author?: { id: string; name: string }
  /** Where comment ops write (e.g. an editor's `comments` when they live in a CommentsAdapter). Default: the store. */
  comments?: Pick<CommentSource, 'getThreads' | 'createThread' | 'addReply' | 'setThreadResolved'>
  /** Extra meta merged into created shapes (e.g. `{ source: { agent: 'claude' } }`). */
  meta?: Record<string, unknown>
  /** Allow createPage ops (default true). */
  pages?: boolean
  /** Ops to refuse, e.g. `['createPage']`. A batch that uses one is rejected with an error naming it. */
  deny?: readonly string[]
  /**
   * Where a quote from a shape's text is drawn, one page-space box per line.
   * Only a live editor can tell (it depends on fonts and wrapping); without it,
   * `highlight` ops with a quote are rejected.
   */
  locateText?: (shapeId: string, quote: string) => { x: number; y: number; w: number; h: number }[] | null
}

/** Longest markdown text a shape can hold, as the shape schema allows. */
export const MAX_TEXT = 200_000

/** Shapes whose text is drawn across their box, so a guessed box over them misses the words. */
const TEXT_CARDS = new Set(['doc', 'sticky', 'text'])

export interface OpResult {
  ok: boolean
  /** Temporary id → real id for shapes created in the batch. */
  ids: Record<string, string>
  /** Ids created / touched, in op order. */
  created: string[]
  updated: string[]
  deleted: string[]
  threads: string[]
  errors: { op: number; path: string; message: string }[]
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const idList: JSONSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5000 }

export const OP_SCHEMAS: Record<Op['op'], JSONSchema> = {
  create: {
    type: 'object',
    description: 'Create a shape. Omit x/y to auto-place (or follow with a layout op). Use id "$name" to reference it later in the batch.',
    properties: { op: { const: 'create' }, shape: { type: 'object' } },
    required: ['op', 'shape'],
    additionalProperties: false,
  },
  update: {
    type: 'object',
    description: 'Patch a shape. props are merged; text replaces the markdown text.',
    properties: {
      op: { const: 'update' }, id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' },
      w: { type: 'number', minimum: 0 }, h: { type: 'number', minimum: 0 }, rotation: { type: 'number' },
      locked: { type: 'boolean' }, parentId: { type: ['string', 'null'] }, pageId: { type: 'string' },
      index: { type: 'string' }, props: { type: 'object' }, text: { type: 'string' }, meta: { type: 'object' },
    },
    required: ['op', 'id'],
    additionalProperties: false,
  },
  delete: { type: 'object', properties: { op: { const: 'delete' }, ids: idList }, required: ['op', 'ids'], additionalProperties: false },
  connect: {
    type: 'object',
    description: 'Draw an arrow bound between two shapes; it follows them when they move.',
    properties: {
      op: { const: 'connect' }, from: { type: 'string' }, to: { type: 'string' }, id: { type: 'string' },
      label: { type: 'string', maxLength: 2000 }, props: { type: 'object' },
    },
    required: ['op', 'from', 'to'],
    additionalProperties: false,
  },
  setText: {
    type: 'object',
    description: 'Replace all of a shape\'s markdown text.',
    properties: { op: { const: 'setText' }, id: { type: 'string' }, text: { type: 'string', maxLength: MAX_TEXT } },
    required: ['op', 'id', 'text'],
    additionalProperties: false,
  },
  appendText: {
    type: 'object',
    description:
      'Add markdown to the end of a shape\'s text, to write a long document in parts. ' +
      'The text is added exactly as given: start it with a blank line ("\\n\\n") to begin a new paragraph or section.',
    properties: { op: { const: 'appendText' }, id: { type: 'string' }, text: { type: 'string', minLength: 1, maxLength: MAX_TEXT } },
    required: ['op', 'id', 'text'],
    additionalProperties: false,
  },
  mark: {
    type: 'object',
    description:
      'Mark passages of a shape\'s text (a doc, sticky or label) by editing its markdown, without rewriting it. ' +
      'Quote each passage exactly as it appears in the text (markdown source); it gets wrapped in <mark>…</mark>. ' +
      'Several lines or list items are marked line by line. ' +
      'A quote that appears more than once must say which: {"quote": "…", "occurrence": 2} (counting from the start of the text) ' +
      'or {"quote": "…", "context": "a longer passage around it"}; all: true marks every occurrence. ' +
      'remove: true clears marks overlapping the quotes (no quotes = all).',
    properties: {
      op: { const: 'mark' },
      id: { type: 'string' },
      quotes: {
        type: 'array',
        maxItems: 200,
        items: {
          anyOf: [
            { type: 'string', minLength: 1, maxLength: 5000 },
            {
              type: 'object',
              properties: {
                quote: { type: 'string', minLength: 1, maxLength: 5000 },
                occurrence: { type: 'integer', minimum: 1, description: 'Which occurrence, counting from 1 (within context, if given).' },
                context: { type: 'string', minLength: 1, maxLength: 5000, description: 'A longer passage of the text that contains the quote and appears only once.' },
              },
              required: ['quote'],
              additionalProperties: false,
            },
          ],
        },
      },
      remove: { type: 'boolean' },
      all: { type: 'boolean', description: 'Every occurrence of each quote.' },
    },
    required: ['op', 'id'],
    additionalProperties: false,
  },
  highlight: {
    type: 'object',
    description:
      'Draw with the highlighter pen over shapes or an area, like a person marking up the board: ' +
      'style "highlight" swipes across it (default), "underline" under it, "strike" through it, "circle" loops around it. ' +
      'Targets: ids (one stroke per shape); shape + quote (words inside a doc, sticky or label: the pen lands exactly on them, line by line); or a page-space box. ' +
      'Never guess a box over text: you cannot know where lines wrap, so use shape + quote. A box that cuts into a doc, sticky or text is refused. ' +
      'Creates highlighter draw shapes (color default yellow, size picked from the target).',
    properties: {
      op: { const: 'highlight' },
      ids: idList,
      box: {
        type: 'object',
        properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number', exclusiveMinimum: 0 }, h: { type: 'number', exclusiveMinimum: 0 } },
        required: ['x', 'y', 'w', 'h'],
        additionalProperties: false,
      },
      shape: { type: 'string', description: 'Shape whose text contains the quote.' },
      quote: { type: 'string', minLength: 1, maxLength: 5000, description: 'Words to highlight, as they appear in the shape (markdown or plain text).' },
      style: { type: 'string', enum: [...HIGHLIGHT_STYLES] },
      color: { type: 'string', enum: [...COLORS] },
      size: { type: 'string', enum: [...SIZES] },
      id: { type: 'string', description: 'Id (or temporary $id) for the stroke when there is a single target.' },
      pageId: { type: 'string' },
    },
    required: ['op'],
    additionalProperties: false,
  },
  move: {
    type: 'object',
    description: 'Move shapes by dx/dy, or so the group top-left lands on x/y.',
    properties: { op: { const: 'move' }, ids: idList, dx: { type: 'number' }, dy: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } },
    required: ['op', 'ids'],
    additionalProperties: false,
  },
  group: { type: 'object', properties: { op: { const: 'group' }, ids: idList, id: { type: 'string' } }, required: ['op', 'ids'], additionalProperties: false },
  ungroup: { type: 'object', properties: { op: { const: 'ungroup' }, id: { type: 'string' } }, required: ['op', 'id'], additionalProperties: false },
  reorder: {
    type: 'object',
    properties: { op: { const: 'reorder' }, ids: idList, to: { type: 'string', enum: ['front', 'back'] } },
    required: ['op', 'ids', 'to'],
    additionalProperties: false,
  },
  layout: {
    type: 'object',
    description: 'Auto-arrange shapes (default: all top-level non-arrow shapes on the page) using the arrows between them.',
    properties: {
      op: { const: 'layout' }, ids: { type: 'array', items: { type: 'string' } },
      algorithm: { type: 'string', enum: ['layered', 'tree', 'mindmap', 'grid'] },
      direction: { type: 'string', enum: ['TB', 'BT', 'LR', 'RL'] },
      nodeGap: { type: 'number', minimum: 0 }, rankGap: { type: 'number', minimum: 0 },
      x: { type: 'number' }, y: { type: 'number' },
    },
    required: ['op'],
    additionalProperties: false,
  },
  comment: {
    type: 'object',
    description: 'Start a comment thread at a point, on a shape, or on a region.',
    properties: { op: { const: 'comment' }, anchor: anchorSchema, body: { type: 'string', maxLength: 20_000 } },
    required: ['op', 'anchor', 'body'],
    additionalProperties: false,
  },
  reply: {
    type: 'object',
    properties: { op: { const: 'reply' }, threadId: { type: 'string' }, body: { type: 'string', maxLength: 20_000 } },
    required: ['op', 'threadId', 'body'],
    additionalProperties: false,
  },
  resolve: {
    type: 'object',
    properties: { op: { const: 'resolve' }, threadId: { type: 'string' }, resolved: { type: 'boolean' } },
    required: ['op', 'threadId'],
    additionalProperties: false,
  },
  createPage: {
    type: 'object',
    properties: { op: { const: 'createPage' }, name: { type: 'string', maxLength: 200 }, id: { type: 'string' } },
    required: ['op', 'name'],
    additionalProperties: false,
  },
}

/** JSON Schema for a batch of ops (used by REST, MCP and the AI panel). */
export const opsSchema: JSONSchema = {
  type: 'array',
  maxItems: 2000,
  items: { anyOf: Object.values(OP_SCHEMAS) },
}

export { terminalSchema }

/** Validate one op, including type-specific shape props. */
export function validateOp(op: unknown): ValidationError[] {
  if (!op || typeof op !== 'object' || typeof (op as any).op !== 'string') return [{ path: '/op', message: 'missing op' }]
  const kind = (op as any).op as Op['op']
  const schema = OP_SCHEMAS[kind]
  if (!schema) return [{ path: '/op', message: `unknown op "${kind}"; expected one of ${Object.keys(OP_SCHEMAS).join(', ')}` }]
  const errors = validate(op, schema)
  if (errors.length) return errors
  if (kind === 'create') {
    const shape = (op as any).shape
    if (typeof shape.type !== 'string') return [{ path: '/shape/type', message: 'is required' }]
    if (isBuiltinType(shape.type)) return validate(shape, shapeSchema(shape.type)).map((e) => ({ ...e, path: `/shape${e.path}` }))
  }
  if (kind === 'connect' && (op as any).props) {
    return validate((op as any).props, PROPS_SCHEMAS.arrow).map((e) => ({ ...e, path: `/props${e.path}` }))
  }
  return []
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

/** Rough label width for auto-sizing shapes created by agents. */
function autoSize(input: ShapeInput): { w?: number; h?: number } {
  if (input.w !== undefined || !input.text) return {}
  const longest = Math.max(...input.text.split('\n').map((l) => l.length))
  if (['rect', 'ellipse', 'diamond', 'hexagon', 'triangle'].includes(input.type)) {
    const w = Math.min(360, Math.max(140, longest * 9 + 48))
    const lines = input.text.split('\n').length + Math.floor((longest * 9) / w)
    return { w, h: Math.max(input.type === 'rect' ? 72 : 96, lines * 22 + 40) }
  }
  if (input.type === 'text') return { w: Math.min(480, Math.max(60, longest * 10 + 16)) }
  return {}
}

export function applyOps(store: InkspaceStore, ops: Op[], options: ApplyOptions = {}): OpResult {
  const result: OpResult = { ok: true, ids: {}, created: [], updated: [], deleted: [], threads: [], errors: [] }
  if (!Array.isArray(ops)) {
    result.ok = false
    result.errors.push({ op: -1, path: '/', message: 'ops must be an array' })
    return result
  }

  // 1. Validate everything before touching the document.
  const denied = new Set(options.deny ?? [])
  ops.forEach((op, i) => {
    const kind = (op as { op?: unknown } | null)?.op
    if (typeof kind === 'string' && denied.has(kind)) result.errors.push({ op: i, path: '/op', message: `the ${kind} op is turned off on this board` })
    else for (const e of validateOp(op)) result.errors.push({ op: i, ...e })
  })

  // 2. Pre-assign ids and check references against a simulation of the batch's
  //    structure (which shapes exist, their parents, which pages exist), so every
  //    op sees the state it will actually run against. Nothing is applied unless
  //    the whole batch is valid.
  const parentOf = new Map<string, string | null>(store.allShapes().map((s) => [s.id, s.parentId ?? null]))
  const pages = new Set(store.getPages().map((p) => p.id))
  const comments = options.comments ?? store
  const knownThreads = new Set(comments.getThreads().map((t) => t.id))
  const textTouched = new Set<string>()
  // Text length each shape will have, for shapes whose text the batch sets or appends to.
  const textLength = new Map<string, number>()
  const lengthOf = (id: string) => textLength.get(id) ?? store.getYText(id)?.length ?? 0
  const defaultPage = options.pageId ?? store.getPages()[0]?.id
  const strokeIds = new Map<number, string[]>()
  const strokeLines = new Map<number, Box[]>()
  const resolve = (id: string) => result.ids[id] ?? id
  const err = (i: number, path: string, message: string) => result.errors.push({ op: i, path, message })
  const checkRef = (i: number, path: string, id: string) => {
    if (!parentOf.has(resolve(id))) err(i, path, `unknown shape "${id}"`)
  }
  const assignId = (i: number, path: string, id: string | undefined) => {
    const real = !id || id.startsWith('$') ? newShapeId() : id
    if (id?.startsWith('$')) {
      if (result.ids[id]) err(i, path, `temporary id "${id}" is used twice`)
      result.ids[id] = real
    }
    if (parentOf.has(real)) err(i, path, `shape "${real}" already exists`)
    return real
  }
  const descendants = (id: string) => {
    const out = new Set<string>()
    const stack = [id]
    while (stack.length) {
      const cur = stack.pop()!
      for (const [child, parent] of parentOf) if (parent === cur && !out.has(child)) (out.add(child), stack.push(child))
    }
    return out
  }
  const remove = (id: string) => {
    for (const d of descendants(id)) parentOf.delete(d)
    parentOf.delete(id)
  }
  const checkPage = (i: number, path: string, id: string | undefined) => {
    if (id !== undefined && !pages.has(id)) err(i, path, `unknown page "${id}"`)
  }
  if (!result.errors.length) {
    ops.forEach((op, i) => {
      switch (op.op) {
        case 'create': {
          checkPage(i, '/shape/pageId', op.shape.pageId)
          if (op.shape.parentId) checkRef(i, '/shape/parentId', op.shape.parentId)
          for (const end of ['start', 'end'] as const) {
            const t = op.shape.props?.[end] as Terminal | undefined
            if (t && 'shapeId' in t) checkRef(i, `/shape/props/${end}/shapeId`, t.shapeId)
          }
          const id = assignId(i, '/shape/id', op.shape.id)
          parentOf.set(id, op.shape.parentId ? resolve(op.shape.parentId) : null)
          textLength.set(id, op.shape.text?.length ?? 0)
          break
        }
        case 'update': {
          checkRef(i, '/id', op.id)
          checkPage(i, '/pageId', op.pageId)
          if (op.text !== undefined) (textTouched.add(resolve(op.id)), textLength.set(resolve(op.id), op.text.length))
          for (const end of ['start', 'end'] as const) {
            const t = op.props?.[end] as Terminal | undefined
            if (t && 'shapeId' in t) checkRef(i, `/props/${end}/shapeId`, t.shapeId)
          }
          if (op.parentId !== undefined) {
            const id = resolve(op.id)
            const parent = op.parentId ? resolve(op.parentId) : null
            if (parent) {
              checkRef(i, '/parentId', op.parentId!)
              if (parent === id || descendants(id).has(parent)) err(i, '/parentId', 'a shape cannot be placed inside itself')
            }
            if (parentOf.has(id)) parentOf.set(id, parent)
          }
          break
        }
        case 'setText':
          checkRef(i, '/id', op.id)
          textTouched.add(resolve(op.id))
          textLength.set(resolve(op.id), op.text.length)
          break
        case 'appendText': {
          checkRef(i, '/id', op.id)
          const id = resolve(op.id)
          const total = lengthOf(id) + op.text.length
          if (total > MAX_TEXT) err(i, '/text', `the text would be ${total} characters long; a shape holds at most ${MAX_TEXT} (start another doc)`)
          textTouched.add(id)
          textLength.set(id, total)
          break
        }
        case 'highlight': {
          op.ids?.forEach((id, k) => checkRef(i, `/ids/${k}`, id))
          checkPage(i, '/pageId', op.pageId)
          let lines: Box[] = []
          if (op.quote !== undefined || op.shape !== undefined) {
            if (!op.shape || !op.quote) err(i, op.shape ? '/quote' : '/shape', 'shape and quote go together')
            else if (!parentOf.has(resolve(op.shape))) err(i, '/shape', `unknown shape "${op.shape}"`)
            else if (!store.getShape(resolve(op.shape))) err(i, '/shape', 'highlight text in a later apply_ops call, once the shape exists')
            else if (!options.locateText) err(i, '/quote', 'highlighting quoted text needs a live editor (browser); use the mark op for text instead')
            else {
              const found = options.locateText(resolve(op.shape), op.quote)
              if (!found?.length) err(i, '/quote', `not found in the text of "${op.shape}": ${JSON.stringify(op.quote.length > 80 ? op.quote.slice(0, 80) + '…' : op.quote)} (quote words exactly as they appear)`)
              else lines = (op.style ?? 'highlight') === 'circle' ? [unionBoxes(found)!] : found
            }
            strokeLines.set(i, lines)
          }
          if (op.box) {
            // A guessed box over text lands between the lines: refuse it, and say what works.
            const box = op.box
            const cut = store.getPageShapes(op.pageId ?? defaultPage ?? '').find((s) => {
              if (!TEXT_CARDS.has(s.type) || !s.text.trim()) return false
              const b = shapeBounds(s, store)
              const overlaps = box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y
              return overlaps && !boxContainsBox(box, b)
            })
            if (cut) {
              const fix = options.locateText
                ? `highlight with shape + quote to highlight words in it`
                : `use the mark op with quotes to mark words in it`
              err(i, '/box', `the box covers part of the text of "${cut.id}" (${cut.type}), so the stroke would miss the words; ${fix}, or highlight with ids to highlight the whole ${cut.type}`)
            }
          }
          const targets = (op.ids?.length ?? 0) + (op.box ? 1 : 0) + lines.length
          if (!targets && !result.errors.some((e) => e.op === i)) err(i, '/ids', 'give ids, shape + quote, or a box to highlight')
          if (targets) {
            const first = assignId(i, '/id', op.id)
            parentOf.set(first, null)
            const rest = Array.from({ length: targets - 1 }, () => newShapeId())
            for (const r of rest) parentOf.set(r, null)
            strokeIds.set(i, [first, ...rest])
          }
          break
        }
        case 'mark': {
          checkRef(i, '/id', op.id)
          if (!op.remove && !op.quotes?.length) err(i, '/quotes', 'give at least one passage to mark')
          const id = resolve(op.id)
          // Quotes are checked against the current text unless an earlier op in the batch rewrites it.
          if (store.getShape(id) && !textTouched.has(id)) {
            const text = store.getYText(id)?.toString()
            if (text === undefined) err(i, '/id', `shape "${op.id}" has no text`)
            else {
              const { missing, problems, tooMany } = markEdits(text, op.quotes ?? [], op)
              for (const p of problems) err(i, '/quotes', `${JSON.stringify(p.quote.length > 80 ? p.quote.slice(0, 80) + '…' : p.quote)} ${p.message}`)
              if (tooMany) err(i, '/quotes', `found in ${tooMany} places; mark at most ${MAX_MARKS} at once (quote longer passages, or leave out "all")`)
              for (const q of missing) err(i, '/quotes', `not found in the text of "${op.id}": ${JSON.stringify(q.length > 80 ? q.slice(0, 80) + '…' : q)} (quote it exactly as it appears in the markdown)`)
            }
          }
          break
        }
        case 'ungroup': {
          checkRef(i, '/id', op.id)
          const id = resolve(op.id)
          const parent = parentOf.get(id) ?? null
          for (const [child, p] of parentOf) if (p === id) parentOf.set(child, parent)
          parentOf.delete(id)
          break
        }
        case 'connect': {
          checkRef(i, '/from', op.from)
          checkRef(i, '/to', op.to)
          parentOf.set(assignId(i, '/id', op.id), null)
          break
        }
        case 'delete':
          op.ids.forEach((id, k) => checkRef(i, `/ids/${k}`, id))
          op.ids.forEach((id) => remove(resolve(id)))
          break
        case 'move':
        case 'reorder':
          op.ids.forEach((id, k) => checkRef(i, `/ids/${k}`, id))
          break
        case 'group': {
          op.ids.forEach((id, k) => checkRef(i, `/ids/${k}`, id))
          const first = parentOf.get(resolve(op.ids[0]!)) ?? null
          const id = assignId(i, '/id', op.id)
          parentOf.set(id, first)
          for (const member of op.ids) if (parentOf.has(resolve(member))) parentOf.set(resolve(member), id)
          break
        }
        case 'layout':
          op.ids?.forEach((id, k) => checkRef(i, `/ids/${k}`, id))
          break
        case 'comment':
          if (op.anchor.kind === 'shape') checkRef(i, '/anchor/shapeId', op.anchor.shapeId)
          else checkPage(i, '/anchor/pageId', (op.anchor as { pageId?: string }).pageId)
          break
        case 'reply':
        case 'resolve':
          if (!knownThreads.has(op.threadId)) err(i, '/threadId', `unknown thread "${op.threadId}"`)
          break
        case 'createPage':
          if (options.pages === false) err(i, '/op', 'this board has a single page; createPage is turned off')
          if (op.id !== undefined) {
            if (pages.has(op.id)) err(i, '/id', `page "${op.id}" already exists`)
            pages.add(op.id)
          }
          break
      }
    })
  }
  if (result.errors.length) {
    result.ok = false
    return result
  }

  // 3. Apply in one transaction.
  const pageId = options.pageId ?? store.ensureDefaultPage(options.origin)
  const author = options.author ?? { id: 'agent', name: 'Agent' }
  const mapTerminal = (t: Terminal): Terminal => ('shapeId' in t ? { ...t, shapeId: resolve(t.shapeId) } : t)
  let cursor: { x: number; y: number } | null = null
  const nextSpot = (h: number) => {
    // Auto-placement: a column to the right of existing content.
    if (!cursor) {
      const bounds = unionBoxes(store.getPageShapes(pageId).filter((s) => !s.parentId).map((s) => shapeBounds(s, store)))
      cursor = bounds ? { x: bounds.x + bounds.w + 120, y: bounds.y } : { x: 0, y: 0 }
    }
    const spot = { ...cursor }
    cursor.y += h + 40
    return spot
  }
  const idMapFor = (id: string | undefined) => (id ? resolve(id) : newShapeId())
  const lengthOfNow = (id: string) => store.getYText(id)?.length ?? 0

  store.transact(() => {
    ops.forEach((op, i) => {
      switch (op.op) {
        case 'create': {
          const input: ShapeInput = { ...op.shape, ...autoSize(op.shape), ...pick(op.shape, ['w', 'h']) }
          input.id = idMapFor(op.shape.id)
          input.pageId ??= pageId
          if (input.parentId) input.parentId = resolve(input.parentId)
          if (input.props?.start) input.props.start = mapTerminal(input.props.start as Terminal)
          if (input.props?.end) input.props.end = mapTerminal(input.props.end as Terminal)
          if (options.meta) input.meta = { ...options.meta, ...(input.meta ?? {}) }
          const normalized = store.normalizeShape(input)
          if (input.x === undefined && input.y === undefined && normalized.type !== 'arrow') {
            const spot = nextSpot(normalized.h)
            normalized.x = spot.x
            normalized.y = spot.y
          }
          store.createShapes([normalized])
          result.created.push(normalized.id)
          break
        }
        case 'update': {
          const { op: _op, id, ...patch } = op
          if (patch.parentId) patch.parentId = resolve(patch.parentId)
          if (patch.props?.start) patch.props.start = mapTerminal(patch.props.start as Terminal)
          if (patch.props?.end) patch.props.end = mapTerminal(patch.props.end as Terminal)
          const current = store.getShape(resolve(id))
          if (patch.pageId && patch.parentId === undefined && current?.parentId && store.getShape(current.parentId)?.pageId !== patch.pageId) {
            patch.parentId = null // leave a parent that stays on the old page
          }
          store.updateShape(resolve(id), patch)
          if (patch.pageId) {
            // Children travel with their parent to the other page.
            const kids = store.getDescendants(resolve(id))
            store.updateShapes(kids.map((k) => [k, { pageId: patch.pageId }]))
          }
          result.updated.push(resolve(id))
          break
        }
        case 'setText':
          store.setText(resolve(op.id), op.text)
          result.updated.push(resolve(op.id))
          break
        case 'appendText': {
          const id = resolve(op.id)
          store.editText(id, [{ index: lengthOfNow(id), remove: 0, insert: op.text }])
          result.updated.push(id)
          break
        }
        case 'highlight': {
          const style = op.style ?? 'highlight'
          const targets: { box: Box; pageId: string; line?: boolean }[] = []
          for (const id of op.ids ?? []) {
            const shape = store.getShape(resolve(id))
            if (shape) targets.push({ box: shapeBounds(shape, store), pageId: shape.pageId })
          }
          const host = op.shape ? store.getShape(resolve(op.shape)) : undefined
          for (const box of strokeLines.get(i) ?? []) targets.push({ box, pageId: host?.pageId ?? pageId, line: style !== 'circle' })
          if (op.box) targets.push({ box: op.box, pageId: op.pageId ?? pageId })
          const ids = strokeIds.get(i) ?? []
          targets.forEach((t, k) => {
            const m = highlightShape(t.box, style, op.size, t.line)
            const id = ids[k] ?? newShapeId()
            store.createShapes([store.normalizeShape({
              id, type: 'draw', pageId: t.pageId, x: m.x, y: m.y, w: m.w, h: m.h,
              props: { points: m.points, highlighter: true, color: op.color ?? 'yellow', size: m.size },
              meta: { ...(options.meta ?? {}), complete: true, highlight: style },
            })])
            result.created.push(id)
          })
          break
        }
        case 'mark': {
          const id = resolve(op.id)
          const text = store.getYText(id)?.toString()
          if (text === undefined) break
          const { edits } = markEdits(text, op.quotes ?? [], op)
          if (edits.length) {
            store.editText(id, edits)
            result.updated.push(id)
          }
          break
        }
        case 'delete': {
          const ids = op.ids.map(resolve)
          store.deleteShapes(ids)
          result.deleted.push(...ids)
          break
        }
        case 'connect': {
          const id = idMapFor(op.id)
          const from = store.getShape(resolve(op.from))!
          store.createShapes([
            {
              id,
              type: 'arrow',
              pageId: from.pageId,
              props: { ...(op.props ?? {}), start: { shapeId: resolve(op.from) }, end: { shapeId: resolve(op.to) } },
              text: op.label ?? '',
              meta: options.meta ? { ...options.meta } : {},
            },
          ])
          result.created.push(id)
          break
        }
        case 'move': {
          const ids = op.ids.map(resolve)
          let dx = op.dx ?? 0
          let dy = op.dy ?? 0
          if (op.x !== undefined || op.y !== undefined) {
            const b = unionBoxes(ids.map((id) => shapeBounds(store.getShape(id)!, store)))!
            if (op.x !== undefined) dx = op.x - b.x
            if (op.y !== undefined) dy = op.y - b.y
          }
          translateShapes(store, ids, dx, dy)
          result.updated.push(...ids)
          break
        }
        case 'group': {
          const id = idMapFor(op.id)
          const ids = op.ids.map(resolve)
          const first = store.getShape(ids[0]!)!
          const b = unionBoxes(ids.map((i) => shapeBounds(store.getShape(i)!, store)))!
          store.createShapes([{ id, type: 'group', pageId: first.pageId, parentId: first.parentId, x: b.x, y: b.y, w: b.w, h: b.h }])
          store.updateShapes(ids.map((i) => [i, { parentId: id }]))
          result.created.push(id)
          break
        }
        case 'ungroup': {
          const id = resolve(op.id)
          const group = store.getShape(id)!
          store.updateShapes(store.getChildren(id).map((c) => [c, { parentId: group.parentId }]))
          store.deleteShapes([id])
          result.deleted.push(id)
          break
        }
        case 'reorder': {
          const ids = op.ids.map(resolve)
          const first = store.getShape(ids[0]!)!
          const siblings = store.getPageShapes(first.pageId).filter((s) => (s.parentId ?? null) === (first.parentId ?? null))
          let edge = op.to === 'front' ? (siblings.at(-1)?.index ?? null) : (siblings[0]?.index ?? null)
          const patches: [string, ShapePatch][] = []
          for (const id of ids) {
            edge = op.to === 'front' ? indexBetween(edge, null) : indexBetween(null, edge)
            patches.push([id, { index: edge }])
          }
          store.updateShapes(patches)
          result.updated.push(...ids)
          break
        }
        case 'layout': {
          const moved = layoutShapes(store, {
            pageId,
            ids: op.ids?.map(resolve),
            algorithm: op.algorithm,
            direction: op.direction,
            nodeGap: op.nodeGap,
            rankGap: op.rankGap,
            origin: op.x !== undefined && op.y !== undefined ? { x: op.x, y: op.y } : undefined,
          })
          result.updated.push(...moved)
          break
        }
        case 'comment': {
          const anchor = op.anchor.kind === 'shape' ? { ...op.anchor, shapeId: resolve(op.anchor.shapeId), dx: op.anchor.dx ?? 0, dy: op.anchor.dy ?? 0 } : { ...op.anchor, pageId: (op.anchor as any).pageId ?? pageId }
          const t = comments.createThread(anchor as CommentAnchor, { authorId: author.id, authorName: author.name, body: op.body })
          result.threads.push(t.id)
          break
        }
        case 'reply':
          comments.addReply(op.threadId, { authorId: author.id, authorName: author.name, body: op.body })
          result.threads.push(op.threadId)
          break
        case 'resolve':
          comments.setThreadResolved(op.threadId, op.resolved ?? true)
          result.threads.push(op.threadId)
          break
        case 'createPage':
          store.createPage(op.name, op.id)
          break
      }
    })
  }, options.origin)
  return result
}

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Partial<T> {
  const out: Partial<T> = {}
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

/** Move shapes (and their descendants, and free arrow ends) by dx/dy. */
export function translateShapes(store: InkspaceStore, ids: string[], dx: number, dy: number, origin?: unknown) {
  if (!dx && !dy) return
  const all = new Set<string>()
  for (const id of ids) {
    all.add(id)
    for (const d of store.getDescendants(id)) all.add(d)
  }
  const shift = (p: Vec) => ({ x: p.x + dx, y: p.y + dy })
  const carried = new Set<string>()
  const patches: [string, ShapePatch][] = []
  for (const id of all) {
    const s = store.getShape(id)!
    if (s.type === 'arrow') {
      patches.push([id, { props: mapArrow(s.props, shift) }])
    } else {
      patches.push([id, { x: s.x + dx, y: s.y + dy }])
      // Waypoints come along when both shapes an arrow connects move.
      for (const arrowId of store.getBoundArrows(id)) {
        const a = store.getShape(arrowId)
        const ends = a ? [a.props.start, a.props.end] as Terminal[] : []
        if (a?.props.points?.length && !all.has(arrowId) && !carried.has(arrowId) && ends.every((t) => 'shapeId' in t && all.has(t.shapeId))) {
          carried.add(arrowId)
          patches.push([arrowId, { props: mapArrow(a.props, shift) }])
        }
      }
    }
  }
  store.updateShapes(patches, origin)
}

export interface LayoutShapesOptions {
  pageId: string
  ids?: string[]
  algorithm?: LayoutAlgorithm
  direction?: LayoutDirection
  nodeGap?: number
  rankGap?: number
  origin?: { x: number; y: number }
}

/** Lay out shapes using the arrows bound between them as edges. Returns moved ids. */
export function layoutShapes(store: InkspaceStore, opts: LayoutShapesOptions, origin?: unknown): string[] {
  const candidates = (opts.ids ? opts.ids.map((id) => store.getShape(id)!) : store.getPageShapes(opts.pageId).filter((s) => !s.parentId))
    .filter((s) => s && s.type !== 'arrow' && s.type !== 'draw')
  if (!candidates.length) return []
  const set = new Set(candidates.map((s) => s.id))
  const edges: { from: string; to: string }[] = []
  const bent: string[] = []
  for (const s of store.getPageShapes(candidates[0]!.pageId)) {
    if (s.type !== 'arrow') continue
    const a = s.props.start as Terminal
    const b = s.props.end as Terminal
    if ('shapeId' in a && 'shapeId' in b && set.has(a.shapeId) && set.has(b.shapeId)) {
      edges.push({ from: a.shapeId, to: b.shapeId })
      if (s.props.points?.length) bent.push(s.id)
    }
  }
  const before = unionBoxes(candidates.map((s) => shapeBounds(s, store)))!
  const positions = layout(
    candidates.map((s) => ({ id: s.id, w: s.w, h: s.h })),
    edges,
    { algorithm: opts.algorithm, direction: opts.direction, nodeGap: opts.nodeGap, rankGap: opts.rankGap, origin: opts.origin ?? { x: before.x, y: before.y } },
  )
  store.transact(() => {
    // Old waypoints would lead arrows back to where the shapes used to be.
    store.updateShapes(bent.map((id) => [id, { props: { points: [] } }]))
    for (const s of candidates) {
      const p = positions.get(s.id)
      if (p) translateShapes(store, [s.id], p.x - s.x, p.y - s.y)
    }
  }, origin)
  return [...positions.keys()]
}

export type { AnyShape }
