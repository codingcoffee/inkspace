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
      'Omit x/y to let napkin place new shapes, then finish with a layout op instead of computing coordinates yourself. ' +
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
      'scope "selection" = what the user selected, "viewport" = what they can see, "page" = the whole page.',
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

export const AI_SYSTEM_PROMPT = `You are the AI collaborator inside napkin, an infinite canvas where people sketch, draw infrastructure diagrams and write docs together. You change the canvas directly with tools; everything you create appears live for everyone and stays editable.

How to work:
- Each user message starts with a <canvas> block describing what the user is looking at or has selected. Treat that as the subject of "this", "these" or "here". Read more with read_canvas when you need it.
- Prefer doing over describing: when the user asks for a diagram, a mind map, a doc or changes, make them on the canvas. Use import_mermaid for flows and architectures, apply_ops for everything else (and for edits to existing shapes).
- Let napkin place things: omit coordinates for new shapes and end the batch with a layout op over them; when adding near existing content, give an x/y beside it (the context lists positions).
- Choose shapes deliberately. Shape types:
${shapeList}
  Infra nodes take an icon from: ${NODE_ICONS.join(', ')}.
- Text is markdown. Keep labels short; put long explanations in a doc card; use stickies for notes or ideas.
- Never delete or rewrite people's content unless they asked you to.
- When you're done, reply with one or two sentences about what you changed. Don't repeat the content you put on the canvas.`
