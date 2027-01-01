/**
 * The operations guide: how to edit a board with ops, written for an AI model's
 * system prompt, and the matching JSON Schema. Both leave out ops that will be
 * refused, so a model only sees what it can use.
 *
 * Every op needs a line in OP_GUIDE (it's typed that way), so the guide can't
 * miss an op that exists.
 */
import { NODE_ICONS, SHAPE_TYPE_DESCRIPTIONS } from './schema'
import { MAX_TEXT, OP_SCHEMAS, type Op } from './ops'
import { MAX_MARKS } from './mark'
import type { JSONSchema } from './validate'

export type OpName = Op['op']

export interface GuideOptions {
  /**
   * A live editor (a browser) applies the ops, so `highlight` can land on quoted words.
   * Servers (REST, MCP, the Go engine) can't: they don't know where text wraps. Default false.
   */
  liveEditor?: boolean
  /** Ops that will be refused. The guide and schema leave them out. */
  deny?: readonly string[]
}

/** A paragraph of the guide, kept when any of its ops is allowed (or always, with no ops). */
export interface GuideBlock {
  ops: OpName[]
  text: string
  /** A list line: joined to the block before with one newline, not a blank line. */
  line?: boolean
}

/** 200000 → "200,000" (toLocaleString isn't in every JavaScript runtime the model runs in). */
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export const OP_NAMES = Object.keys(OP_SCHEMAS) as OpName[]

const OP_GUIDE: Record<OpName, (live: boolean) => string> = {
  create: () => '- `create` {shape: {type, id?, x?, y?, w?, h?, text?, props?, parentId?}}: add a shape. Give it an id like "$api" to refer to it later in the batch.',
  update: () => '- `update` {id, x?, y?, w?, h?, rotation?, locked?, text?, props?, parentId?, pageId?}: change a shape. props are merged; text replaces its text.',
  delete: () => '- `delete` {ids}: remove shapes, and anything inside them.',
  connect: () => '- `connect` {from, to, label?, props?}: draw an arrow bound to two shapes. It follows them when they move.',
  setText: () => '- `setText` {id, text}: replace all of a shape\'s text.',
  appendText: () => '- `appendText` {id, text}: add text to the end of a shape\'s text.',
  mark: () => '- `mark` {id, quotes, all?, remove?}: mark passages of a shape\'s text, by wrapping them in <mark>…</mark> in its markdown.',
  highlight: (live) => live
    ? '- `highlight` {ids | shape + quote | box, style?, color?}: draw a highlighter-pen stroke over shapes, words in a shape, or an area.'
    : '- `highlight` {ids | box, style?, color?}: draw a highlighter-pen stroke over whole shapes or an empty area.',
  move: () => '- `move` {ids, dx?, dy?, x?, y?}: move shapes by an offset, or so their top-left corner lands on x/y.',
  group: () => '- `group` {ids, id?}: group shapes.',
  ungroup: () => '- `ungroup` {id}: ungroup a group.',
  reorder: () => '- `reorder` {ids, to: "front" | "back"}: bring shapes to the front or send them to the back.',
  layout: () => '- `layout` {ids?, algorithm?: layered | tree | mindmap | grid, direction?: TB | BT | LR | RL}: arrange shapes using the arrows between them.',
  comment: () => '- `comment` {anchor, body}: start a comment thread.',
  reply: () => '- `reply` {threadId, body}: reply to a comment thread.',
  resolve: () => '- `resolve` {threadId, resolved?}: resolve a thread, or reopen it with resolved: false.',
  createPage: () => '- `createPage` {name, id?}: add a page.',
}

const shapeTypes = Object.entries(SHAPE_TYPE_DESCRIPTIONS)
  .filter(([t]) => t !== 'draw' && t !== 'group')
  .map(([t, d]) => `  - ${t}: ${d}`)
  .join('\n')

/** The guide's paragraphs, in order. */
export function guideBlocks(options: Pick<GuideOptions, 'liveEditor'> = {}): GuideBlock[] {
  const live = !!options.liveEditor
  return [
    {
      ops: [],
      text:
        'Edit the board with a batch of operations: a JSON array of ops, applied all at once. ' +
        'If any op is invalid, nothing changes and the errors name the op (by its index in the batch), the field and the problem: fix them and send the batch again.',
    },
    { ops: [], text: 'Operations:' },
    ...OP_NAMES.map((op): GuideBlock => ({ ops: [op], text: OP_GUIDE[op](live), line: true })),
    {
      ops: ['create', 'layout'],
      text:
        'Placing shapes: leave out x and y on new shapes and end the batch with a layout op over them, and inkspace arranges them. ' +
        'To add next to existing content, give x/y beside it (reading the board lists positions). Coordinates grow right and down.',
    },
    {
      ops: ['create'],
      text: `Shape types:\n${shapeTypes}\n  Infrastructure nodes take props.icon, one of: ${NODE_ICONS.join(', ')}.`,
    },
    {
      ops: ['create', 'update', 'setText', 'appendText'],
      text:
        'Text is GitHub Flavored Markdown: headings, lists, task lists, tables, code and <mark>marked text</mark>. ' +
        'In doc cards and stickies a single newline does not break the line (as in a .md file), so separate paragraphs with a blank line. ' +
        'Keep labels short; put long writing in a doc card.',
    },
    {
      ops: ['appendText'],
      text:
        'Long documents: create the doc card with its first part, then add the rest with appendText, a section at a time, ' +
        'so no single reply has to hold the whole document. appendText adds the text exactly as given, so start each part with the blank line ("\\n\\n") that separates it from the text before. ' +
        `A shape holds at most ${thousands(MAX_TEXT)} characters.`,
    },
    {
      ops: ['mark'],
      text: [
        'Marking text:',
        '- To emphasize passages in a doc, sticky or label (key points, things to review), use mark with exact quotes from its text. ' +
          'It wraps them in <mark>…</mark> and stays on the words when the text reflows. Don\'t rewrite the text to add emphasis.',
        '- Quote the markdown exactly as it is. If the text you read was cut short, read that shape by id first to get all of it.',
        '- A quote that appears more than once must say which: {"quote": "…", "occurrence": 2} counts from the start of the text, ' +
          'or {"quote": "…", "context": "a longer passage around it"} picks the one inside that passage. all: true marks every occurrence.',
        `- At most ${thousands(MAX_MARKS)} passages at once. remove: true clears the marks the quotes touch (with no quotes, all of them).`,
      ].join('\n'),
    },
    {
      ops: ['highlight'],
      text: live
        ? 'The highlighter pen (when someone asks for the pen or highlighter, or to point at things): highlight, with style highlight, underline, strike or circle. ' +
          'Target whole shapes with ids, or words in a doc, sticky or label with shape + quote: the stroke lands exactly on them. ' +
          'Never give a box over text: you can\'t know where its lines wrap.'
        : 'The highlighter pen: highlight draws a stroke (style highlight, underline, strike or circle) over whole shapes (ids) or an empty area of the board (box). ' +
          'It can\'t land on words inside text here, because only a browser knows where the lines wrap: never give a box over a doc, sticky or text ' +
          '(it is refused), and use mark for words.',
    },
    {
      ops: ['comment', 'reply', 'resolve'],
      text:
        'Comments: a comment anchor is {"kind": "shape", "shapeId": "…"} (on a shape), {"kind": "point", "x": 0, "y": 0} (a spot on the page) ' +
        'or {"kind": "region", "x": 0, "y": 0, "w": 100, "h": 100} (an area).',
    },
    { ops: [], text: 'Never delete or rewrite people\'s content unless they asked you to.' },
  ]
}

/** Keep the blocks that mention an allowed op (or none), and join them. */
export function joinGuide(blocks: GuideBlock[], deny: readonly string[] = []): string {
  const d = new Set(deny)
  return blocks
    .filter((b) => !b.ops.length || b.ops.some((op) => !d.has(op)))
    .map((b, i) => (i ? (b.line ? '\n' : '\n\n') : '') + b.text)
    .join('')
}

/** How to edit a board with ops, for an AI model's system prompt. */
export function opsGuide(options: GuideOptions = {}): string {
  return joinGuide(guideBlocks(options), options.deny)
}

/** The schema of one op, as a model should see it (without what only a live editor supports). */
export function agentOpSchema(op: OpName, options: Pick<GuideOptions, 'liveEditor'> = {}): JSONSchema {
  const schema = OP_SCHEMAS[op]
  if (op !== 'highlight' || options.liveEditor) return schema
  const { shape: _shape, quote: _quote, ...properties } = schema.properties!
  return {
    ...schema,
    description:
      'Draw with the highlighter pen over whole shapes or an empty area, like a person marking up the board: ' +
      'style "highlight" swipes across it (default), "underline" under it, "strike" through it, "circle" loops around it. ' +
      'Targets: ids (one stroke per shape) or a page-space box. A box over a doc, sticky or text is refused: for words, use the mark op. ' +
      'Creates highlighter draw shapes (color default yellow, size picked from the target).',
    properties,
  }
}

/** JSON Schema for a batch of ops, leaving out refused ops. */
export function agentOpsSchema(options: GuideOptions = {}): JSONSchema {
  const deny = new Set(options.deny ?? [])
  return {
    type: 'array',
    maxItems: 2000,
    items: { anyOf: OP_NAMES.filter((op) => !deny.has(op)).map((op) => agentOpSchema(op, options)) },
  }
}
