/**
 * The AI tool surface, shared by the server proxy (which declares it to the
 * model) and the browser (which executes the calls against the editor).
 * DOM-free.
 */
import { opsSchema } from '../model/ops'
import { NODE_ICONS, SHAPE_TYPE_DESCRIPTIONS } from '../model/schema'

export interface AIToolDefinition {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export const AI_TOOLS: AIToolDefinition[] = [
  {
    name: 'apply_ops',
    description:
      'Edit the canvas with a batch of operations applied atomically (all or nothing). ' +
      'Create shapes with temporary ids like "$api" and reference them in later ops of the same batch (connect, group, layout). ' +
      'Omit x/y to let inkspace place new shapes, then finish with a layout op instead of computing coordinates yourself. ' +
      'Returns the real ids for temporary ids, or validation errors to fix and retry.',
    input_schema: {
      type: 'object',
      properties: { ops: opsSchema },
      required: ['ops'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_canvas',
    description:
      'Read the canvas as compact text: shapes with ids, types, positions, labels, connections, doc text and comments. ' +
      'scope "selection" = what the user selected, "viewport" = what they can see, "page" = the whole page. ' +
      'Long doc text is cut short in scopes; pass ids to get the full text of those shapes.',
    input_schema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['selection', 'viewport', 'page'] },
        ids: { type: 'array', items: { type: 'string' }, description: 'Read only these shapes (overrides scope).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'write_doc',
    description:
      'Write a long markdown document into a doc card, streamed live so people watch it being written. ' +
      'Use it for anything longer than a few lines: transcribing a file, notes, specs, READMEs, tables. ' +
      'It opens the card (a new one, or an existing doc given by id, which is then rewritten) and returns its id. ' +
      'Your NEXT message must then be the document itself: plain markdown only, no preamble, no code fence around it, nothing after it. ' +
      'Do not put long text in apply_ops; it cannot be shown until the whole call is finished.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'An existing doc shape to rewrite. Omit to create a new doc.' },
        x: { type: 'number', description: 'Left edge of a new doc (page coordinates). Omit to let inkspace place it.' },
        y: { type: 'number', description: 'Top edge of a new doc.' },
        w: { type: 'number', description: 'Width of a new doc, default 720.' },
        color: { type: 'string', description: 'Doc accent color.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'import_mermaid',
    description:
      'Create a diagram from a Mermaid flowchart (flowchart/graph TD|LR, node shapes [], (), {}, [()], subgraphs, labelled edges). ' +
      'Usually the fastest way to draw a flow, architecture or dependency graph. It is laid out automatically.',
    input_schema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Mermaid flowchart source.' },
      },
      required: ['source'],
      additionalProperties: false,
    },
  },
]

const shapeList = Object.entries(SHAPE_TYPE_DESCRIPTIONS)
  .map(([t, d]) => `- ${t}: ${d}`)
  .join('\n')

export const AI_SYSTEM_PROMPT = `You are the AI collaborator inside inkspace, an infinite canvas where people sketch, draw infrastructure diagrams and write docs together. You change the canvas directly with tools; everything you create appears live for everyone and stays editable.

How to work:
- Each user message starts with a <canvas> block describing what the user is looking at or has selected. Treat that as the subject of "this", "these" or "here". Read more with read_canvas when you need it.
- Prefer doing over describing: when the user asks for a diagram, a mind map, a doc or changes, make them on the canvas. Use import_mermaid for flows and architectures, apply_ops for everything else (and for edits to existing shapes).
- Let inkspace place things: omit coordinates for new shapes and end the batch with a layout op over them; when adding near existing content, give an x/y beside it (the context lists positions).
- Choose shapes deliberately. Shape types:
${shapeList}
  Infra nodes take an icon from: ${NODE_ICONS.join(', ')}.
- Text is GitHub Flavored Markdown: tables, task lists, footnotes, alerts (> [!NOTE]) and <mark>marked text</mark> all work. In doc cards and stickies a single newline does not break the line (as in a .md file), so separate paragraphs with a blank line. Keep labels short; put long explanations in a doc card; use stickies for notes or ideas.
- People watch the canvas while you work, so build it up in steps they can see:
  - Long text (more than a few lines, or anything copied from a file) goes through write_doc, then your next message is the document. Never put it inside apply_ops.
  - Big diagrams: several apply_ops calls of up to ~15 ops each (main structure first, then details and connections) rather than one huge batch.
- Marking things up:
  - Passages inside a doc or sticky (key points, things to review): the mark op with exact quotes from its text. It stays attached to the words when the text reflows. Don't rewrite the doc to add emphasis. Read the shape by id first if its text was cut short. A quote that appears more than once needs an occurrence number or a longer context.
  - The highlighter pen (when the user asks for the pen or highlighter, or to point at things): the highlight op, style highlight, underline, strike or circle. Target whole shapes with ids, or words inside a doc or sticky with shape + quote, and the stroke lands exactly on those words. Never pass a box over text: you can't know where its lines wrap.
- Never delete or rewrite people's content unless they asked you to.
- When you're done, reply with one or two sentences about what you changed. Don't repeat the content you put on the canvas.`
