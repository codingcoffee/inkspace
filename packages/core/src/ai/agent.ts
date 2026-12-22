/**
 * Runs the AI conversation loop in the browser: sends the conversation with
 * spatial context, executes tool calls against the editor (so edits sync live
 * and undo as one step), and feeds results back until the model is done.
 */
import type { Editor } from '../editor/Editor'
import { boxCenter, unionBoxes } from '../geometry/box'
import { importMermaid } from '../model/mermaid'
import { applyOps, type Op } from '../model/ops'
import type { AIAdapter, AIContentBlock, AIMessage } from './adapter'

export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool-start'; name: string }
  | { type: 'tool-result'; name: string; ok: boolean; summary: string }
  | { type: 'done'; changed: string[] }
  | { type: 'error'; error: string }

export interface AIAgentOptions {
  /** Shown as the author of AI-made shapes and comments. Default 'AI'. */
  name?: string
  /** Max model turns per prompt. Default 16. */
  maxTurns?: number
  /** Document id sent to the server (for authorization). */
  docId?: string
}

const MAX_RESULT_CHARS = 24_000

export class AIAgent {
  messages: AIMessage[] = []
  private name: string
  private maxTurns: number

  constructor(private editor: Editor, private adapter: AIAdapter, private options: AIAgentOptions = {}) {
    this.name = options.name ?? 'AI'
    this.maxTurns = options.maxTurns ?? 16
  }

  reset() {
    this.messages = []
  }

  /** What the model is told the user is looking at. */
  describeContext(): { label: string; text: string } {
    const ed = this.editor
    const ids = ed.selectedIds.peek()
    if (ids.length) {
      return { label: `${ids.length} selected ${ids.length === 1 ? 'shape' : 'shapes'}`, text: ed.agent.context({ ids, maxText: 4000 }) }
    }
    const visible = ed.getVisiblePageBounds()
    const shapes = ed.getShapesInBox(visible, true)
    if (!shapes.length) {
      const vp = visible
      const c = boxCenter(vp)
      return { label: 'empty canvas', text: `The visible area is empty. Its center is (${Math.round(c.x)}, ${Math.round(c.y)}).` }
    }
    return { label: 'visible area', text: ed.agent.context({ region: visible, maxText: 2500 }) }
  }

  /**
   * Run one prompt to completion. `files` are content blocks for attachments
   * (see attachmentBlocks); they go before the prompt in the same user turn.
   */
  async run(prompt: string, onEvent: (e: AgentEvent) => void, signal?: AbortSignal, files: AIContentBlock[] = []): Promise<void> {
    const ed = this.editor
    const ctx = this.describeContext()
    const ask = prompt || (files.length ? 'See the attached files.' : '')
    const turn: AIContentBlock[] = [...files, { type: 'text', text: `<canvas scope="${ctx.label}">\n${ctx.text}\n</canvas>\n\n${ask}` }]
    const last = this.messages[this.messages.length - 1]
    // After an interrupted run the history may end in tool results; add the new prompt to that turn.
    if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(...turn)
    else this.messages.push({ role: 'user', content: turn })
    const endGroup = ed.beginUndoGroup()
    const changed = new Set<string>()
    try {
      for (let turn = 0; turn < this.maxTurns; turn++) {
        let final: { content: AIContentBlock[]; stopReason: string | null } | null = null
        for await (const ev of this.adapter.stream({ messages: this.messages, docId: this.options.docId, signal })) {
          if (signal?.aborted) return
          if (ev.type === 'text') onEvent({ type: 'text', text: ev.text })
          else if (ev.type === 'tool') onEvent({ type: 'tool-start', name: ev.name })
          else if (ev.type === 'error') {
            onEvent({ type: 'error', error: ev.error })
            this.dropDanglingUserTurn()
            return
          } else if (ev.type === 'message') final = { content: ev.message.content, stopReason: ev.stopReason }
        }
        if (signal?.aborted) return
        if (!final) {
          onEvent({ type: 'error', error: 'The AI response ended unexpectedly.' })
          this.dropDanglingUserTurn()
          return
        }
        // Keep the assistant turn exactly as returned (thinking blocks included).
        this.messages.push({ role: 'assistant', content: final.content })
        const calls = final.content.filter((b) => b.type === 'tool_use')
        if (final.stopReason !== 'tool_use' || !calls.length) {
          if (final.stopReason === 'refusal') onEvent({ type: 'error', error: 'The model declined this request.' })
          else if (final.stopReason === 'max_tokens') onEvent({ type: 'error', error: 'The response was cut off (too long).' })
          // A tool call cut off mid-way must still be answered, or every later request is rejected.
          if (calls.length) {
            this.messages.push({
              role: 'user',
              content: calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: 'Not run: the response ended before this tool call was complete.', is_error: true })),
            })
          }
          break
        }
        const results: AIContentBlock[] = []
        for (const call of calls) {
          const name = String(call.name)
          const res = this.execute(name, call.input, prompt, changed)
          onEvent({ type: 'tool-result', name, ok: res.ok, summary: res.summary })
          results.push({ type: 'tool_result', tool_use_id: call.id, content: res.content.slice(0, MAX_RESULT_CHARS), ...(res.ok ? {} : { is_error: true }) })
        }
        this.messages.push({ role: 'user', content: results })
        if (turn === this.maxTurns - 1) onEvent({ type: 'error', error: 'Stopped after too many steps.' })
      }
    } finally {
      endGroup()
      const live = [...changed].filter((id) => ed.store.hasShape(id) && !ed.getShape(id)!.parentId)
      if (live.length) {
        ed.select(live)
        const vp = ed.getVisiblePageBounds()
        const box = unionBoxes(live.map((id) => ed.getShapeBounds(id)!).filter(Boolean))
        if (box && (box.x < vp.x || box.y < vp.y || box.x + box.w > vp.x + vp.w || box.y + box.h > vp.y + vp.h)) ed.zoomToSelection()
      }
      onEvent({ type: 'done', changed: [...changed] })
    }
  }

  /** After a failed turn, remove the unanswered user message so the history stays valid. */
  private dropDanglingUserTurn() {
    const last = this.messages[this.messages.length - 1]
    if (last?.role !== 'user') return
    const blocks = Array.isArray(last.content) ? last.content : []
    const kept = blocks.filter((b) => b.type === 'tool_result')
    if (!kept.length) this.messages.pop()
    else if (kept.length !== blocks.length) last.content = kept
  }

  private execute(name: string, input: unknown, prompt: string, changed: Set<string>): { ok: boolean; summary: string; content: string } {
    const ed = this.editor
    const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const meta = { source: { agent: this.name, prompt: prompt.slice(0, 500) } }
    try {
      switch (name) {
        case 'apply_ops': {
          if (!Array.isArray(args.ops)) return fail('apply_ops needs an "ops" array.')
          const ops = (args.ops as Op[]).map((op) => this.placeLayout(op))
          const res = applyOps(ed.store, ops, { origin: ed.origin, pageId: ed.pageId.peek(), author: { id: `agent:${this.name}`, name: this.name }, meta })
          if (!res.ok) return { ok: false, summary: `${res.errors.length} error(s), nothing changed`, content: JSON.stringify({ ok: false, errors: res.errors }) }
          for (const id of [...res.created, ...res.updated]) changed.add(id)
          const n = new Set([...res.created, ...res.updated, ...res.deleted]).size
          return { ok: true, summary: `${n} change${n === 1 ? '' : 's'}`, content: JSON.stringify({ ok: true, ids: res.ids, created: res.created.length, updated: res.updated.length, deleted: res.deleted.length }) }
        }
        case 'read_canvas': {
          const ids = Array.isArray(args.ids) ? args.ids.filter((x): x is string => typeof x === 'string') : undefined
          const scope = args.scope === 'page' || args.scope === 'selection' ? args.scope : 'viewport'
          const text = ids?.length
            ? ed.agent.context({ ids })
            : scope === 'page'
              ? ed.agent.context()
              : scope === 'selection' && ed.selectedIds.peek().length
                ? ed.agent.context({ ids: ed.selectedIds.peek() })
                : ed.agent.context({ region: ed.getVisiblePageBounds() })
          return { ok: true, summary: 'read the canvas', content: text }
        }
        case 'import_mermaid': {
          if (typeof args.source !== 'string' || !args.source.trim()) return fail('import_mermaid needs "source".')
          const at = this.freeSpot()
          const res = importMermaid(ed.store, args.source, { origin: ed.origin, pageId: ed.pageId.peek(), x: at.x, y: at.y, meta })
          for (const id of res.created) changed.add(id)
          return { ok: true, summary: `diagram with ${res.created.length} shapes`, content: JSON.stringify({ ok: true, ids: res.ids }) }
        }
        default:
          return fail(`Unknown tool: ${name}`)
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
  }

  /** Top-left for new diagrams: right of the selection, else inside the visible area. */
  private freeSpot() {
    const ed = this.editor
    const sel = ed.selectedIds.peek()
    const box = sel.length ? unionBoxes(sel.map((id) => ed.getShapeBounds(id)!).filter(Boolean)) : null
    if (box) return { x: box.x + box.w + 120, y: box.y }
    const vp = ed.getVisiblePageBounds()
    return { x: Math.round(vp.x + vp.w * 0.12), y: Math.round(vp.y + vp.h * 0.18) }
  }

  /** A layout of only new shapes with no position lands in view rather than at the page origin. */
  private placeLayout(op: Op): Op {
    if (op?.op !== 'layout' || op.x !== undefined || op.y !== undefined || !op.ids?.length) return op
    if (!op.ids.every((id) => typeof id === 'string' && id.startsWith('$'))) return op
    return { ...op, ...this.freeSpot() }
  }
}

function fail(message: string) {
  return { ok: false, summary: message, content: JSON.stringify({ ok: false, error: message }) }
}
