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
import { describeToolInput, parsePartialJson, snippet } from './progress'

export type AgentEvent =
  | { type: 'text'; text: string }
  /** The model's reasoning as it streams (display only). */
  | { type: 'thinking'; text: string }
  | { type: 'tool-start'; id: string; name: string }
  /** What a tool call is doing, readable, updated while the model writes its input. */
  | { type: 'tool-progress'; id: string; name: string; lines: string[] }
  | { type: 'tool-result'; id: string; name: string; ok: boolean; summary: string }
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
/** How often a streaming tool call's description is re-parsed and sent to the panel. */
const PROGRESS_MS = 120
/** How often a doc being written by the model is updated (ms). */
const WRITE_FLUSH_MS = 60
/** Default width of a doc opened with write_doc. */
const WRITE_DOC_W = 720

/** A doc that the model's next message is being streamed into. */
interface DocWrite {
  id: string
  raw: string
  flushedAt: number
  timer: ReturnType<typeof setTimeout> | null
  /** The panel step showing this write. */
  stepId: string
}

/** Text limit when the model reads specific shapes (about 50k tokens). */
const FULL_TEXT = 200_000

export class AIAgent {
  messages: AIMessage[] = []
  /** Model for the next turns (from the adapter's status); undefined = server default. */
  model: string | undefined
  /** Thinking level for the next turns; undefined = default. */
  effort: string | undefined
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
    // Set by write_doc: the next model message streams into this doc instead of the chat.
    let writing: DocWrite | null = null
    const finishWriting = () => {
      if (!writing) return
      const w = writing
      writing = null
      this.flushWrite(w, true)
      const lines = docText(w.raw, true).split('\n').filter((l) => l.trim()).length
      onEvent({ type: 'tool-result', id: w.stepId, name: 'write_doc:text', ok: lines > 0, summary: lines ? `${lines} line${lines === 1 ? '' : 's'}` : 'nothing written' })
    }
    // Tool calls being written: their JSON so far, described for the panel at most every PROGRESS_MS.
    const inputs = new Map<string, { name: string; json: string; sent: number; timer: ReturnType<typeof setTimeout> | null; last: string }>()
    const label = (id: string) => this.shapeLabel(id)
    const progress = (id: string, input: unknown) => {
      const call = inputs.get(id)
      if (!call) return
      if (call.timer) clearTimeout(call.timer)
      call.timer = null
      call.sent = Date.now()
      const lines = describeToolInput(call.name, input, label)
      const key = lines.join('\n')
      if (!lines.length || key === call.last) return
      call.last = key
      onEvent({ type: 'tool-progress', id, name: call.name, lines })
    }
    const fragment = (id: string, json: string) => {
      const call = inputs.get(id)
      if (!call) return
      call.json += json
      const wait = PROGRESS_MS - (Date.now() - call.sent)
      if (wait <= 0) progress(id, parsePartialJson(call.json))
      else call.timer ??= setTimeout(() => progress(id, parsePartialJson(call.json)), wait)
    }
    let writeProgressAt = 0
    try {
      for (let turn = 0; turn < this.maxTurns; turn++) {
        let final: { content: AIContentBlock[]; stopReason: string | null } | null = null
        for await (const ev of this.adapter.stream({ messages: this.messages, docId: this.options.docId, signal, model: this.model, effort: this.effort })) {
          if (signal?.aborted) return
          if (ev.type === 'text') {
            if (writing) {
              writing.raw += ev.text
              this.flushWrite(writing)
              if (Date.now() - writeProgressAt > 250) {
                writeProgressAt = Date.now()
                const text = docText(writing.raw, false)
                const lines = text.split('\n').filter((l) => l.trim()).length
                const title = snippet(text.split('\n').find((l) => l.trim()) ?? '')
                onEvent({ type: 'tool-progress', id: writing.stepId, name: 'write_doc:text', lines: [`${title ? `“${title}” · ` : ''}${lines.toLocaleString()} line${lines === 1 ? '' : 's'} so far`] })
              }
            } else onEvent({ type: 'text', text: ev.text })
          } else if (ev.type === 'thinking') onEvent({ type: 'thinking', text: ev.text })
          else if (ev.type === 'tool') {
            // The document is finished once the model moves on to a tool call.
            finishWriting()
            inputs.set(ev.id, { name: ev.name, json: '', sent: 0, timer: null, last: '' })
            onEvent({ type: 'tool-start', id: ev.id, name: ev.name })
          } else if (ev.type === 'tool-input') fragment(ev.id, ev.json)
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
        finishWriting()
        // Keep the assistant turn exactly as returned (thinking blocks included).
        this.messages.push({ role: 'assistant', content: final.content })
        const calls = final.content.filter((b) => b.type === 'tool_use')
        // The complete inputs: describe each call exactly (adapters that don't stream inputs land here too).
        for (const c of calls) {
          const id = String(c.id)
          if (!inputs.has(id)) {
            inputs.set(id, { name: String(c.name), json: '', sent: 0, timer: null, last: '' })
            onEvent({ type: 'tool-start', id, name: String(c.name) })
          }
          progress(id, c.input)
        }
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
        let opened: string | null = null
        for (const call of calls) {
          const name = String(call.name)
          const res = this.execute(name, call.input, prompt, changed)
          if (name === 'write_doc' && res.ok && res.docId) opened = res.docId
          onEvent({ type: 'tool-result', id: String(call.id), name, ok: res.ok, summary: res.summary })
          results.push({ type: 'tool_result', tool_use_id: call.id, content: res.content.slice(0, MAX_RESULT_CHARS), ...(res.ok ? {} : { is_error: true }) })
        }
        this.messages.push({ role: 'user', content: results })
        if (opened) {
          writing = { id: opened, raw: '', flushedAt: 0, timer: null, stepId: `write:${opened}:${turn}` }
          writeProgressAt = 0
          onEvent({ type: 'tool-start', id: writing.stepId, name: 'write_doc:text' })
        }
        if (turn === this.maxTurns - 1) onEvent({ type: 'error', error: 'Stopped after too many steps.' })
      }
    } finally {
      for (const call of inputs.values()) if (call.timer) clearTimeout(call.timer)
      if (writing) {
        const w: DocWrite = writing
        if (w.timer) clearTimeout(w.timer)
        writing = null
        this.flushWrite(w, true)
      }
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

  /** A shape as a person would name it in a step line: the sticky “Ship it”. */
  private shapeLabel(id: string): string | undefined {
    const shape = this.editor.store.getShape(id)
    if (!shape) return undefined
    // The first line names a doc best (its title); labels and stickies are short anyway.
    const first = (typeof shape.text === 'string' ? shape.text : '').split('\n').find((l) => l.trim()) ?? ''
    const text = snippet(first, 32)
    return `the ${shape.type}${text ? ` “${text}”` : ''}`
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

  /**
   * Put the streamed document into its doc card. Throttled: called for every
   * text delta, it writes at most every WRITE_FLUSH_MS (plus a trailing write),
   * and grows the card to fit what has been rendered so far.
   */
  private flushWrite(w: DocWrite, final = false) {
    const ed = this.editor
    if (w.timer) {
      clearTimeout(w.timer)
      w.timer = null
    }
    const now = Date.now()
    if (!final && now - w.flushedAt < WRITE_FLUSH_MS) {
      w.timer = setTimeout(() => this.flushWrite(w), WRITE_FLUSH_MS - (now - w.flushedAt))
      return
    }
    w.flushedAt = now
    const s = ed.store.getShape(w.id)
    if (!s) return
    const text = docText(w.raw, final)
    if (text !== s.text) ed.store.setText(w.id, text, ed.origin)
    const grow = () => {
      const cur = ed.store.getShape(w.id)
      const body = ed.renderer.getElement(w.id)?.querySelector<HTMLElement>('.inkspace-doc-body')
      if (!cur || !body?.isConnected || !body.offsetParent) return
      const need = Math.ceil(body.scrollHeight)
      if (need > cur.h + 0.5) ed.store.updateShape(w.id, { h: need }, ed.origin)
    }
    // The card renders on the next frame; measure it then.
    requestAnimationFrame(grow)
  }

  private execute(name: string, input: unknown, prompt: string, changed: Set<string>): { ok: boolean; summary: string; content: string; docId?: string } {
    const ed = this.editor
    const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const meta = { source: { agent: this.name, prompt: prompt.slice(0, 500) } }
    try {
      switch (name) {
        case 'apply_ops': {
          if (!Array.isArray(args.ops)) return fail('apply_ops needs an "ops" array.')
          const ops = (args.ops as Op[]).map((op) => this.placeLayout(op))
          const res = applyOps(ed.store, ops, { origin: ed.origin, pageId: ed.pageId.peek(), author: { id: `agent:${this.name}`, name: this.name }, meta, locateText: ed.locateText, comments: ed.comments })
          if (!res.ok) return { ok: false, summary: `${res.errors.length} error(s), nothing changed`, content: JSON.stringify({ ok: false, errors: res.errors }) }
          for (const id of [...res.created, ...res.updated]) changed.add(id)
          const n = new Set([...res.created, ...res.updated, ...res.deleted]).size
          return { ok: true, summary: `${n} change${n === 1 ? '' : 's'}`, content: JSON.stringify({ ok: true, ids: res.ids, created: res.created.length, updated: res.updated.length, deleted: res.deleted.length }) }
        }
        case 'write_doc': {
          let id: string
          if (typeof args.id === 'string' && args.id) {
            const s = ed.store.getShape(args.id)
            if (!s || s.type !== 'doc') return fail(`"${args.id}" is not a doc on this canvas.`)
            id = s.id
            ed.store.setText(id, '', ed.origin)
          } else {
            const at = this.freeSpot()
            const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
            const shape = {
              id: '$doc', type: 'doc' as const,
              x: num(args.x) ?? at.x, y: num(args.y) ?? at.y, w: num(args.w) ?? WRITE_DOC_W, h: 160, text: '',
              ...(typeof args.color === 'string' ? { props: { color: args.color } } : {}),
            }
            const res = applyOps(ed.store, [{ op: 'create', shape } as Op], { origin: ed.origin, pageId: ed.pageId.peek(), meta })
            if (!res.ok) return { ok: false, summary: 'could not open a doc', content: JSON.stringify({ ok: false, errors: res.errors }) }
            id = res.ids.$doc!
          }
          changed.add(id)
          this.reveal(id)
          return {
            ok: true, docId: id, summary: '',
            content: JSON.stringify({ ok: true, id, next: 'Now write the document as your next message: markdown only, no preamble, no code fence around it. It streams into the doc as you write; end the message when the document is complete.' }),
          }
        }
        case 'read_canvas': {
          const ids = Array.isArray(args.ids) ? args.ids.filter((x): x is string => typeof x === 'string') : undefined
          const scope = args.scope === 'page' || args.scope === 'selection' ? args.scope : 'viewport'
          // Shapes asked for by id come back with their full text.
          const text = ids?.length
            ? ed.agent.context({ ids, maxText: FULL_TEXT })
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

  /** Bring the top of a shape into view (without zooming in) so people can watch it fill in. */
  private reveal(id: string) {
    const ed = this.editor
    const b = ed.getShapeBounds(id)
    if (!b) return
    const vp = ed.getVisiblePageBounds()
    const top = { x: b.x, y: b.y, w: Math.min(b.w, vp.w), h: Math.min(b.h, vp.h * 0.5) }
    if (top.x >= vp.x && top.y >= vp.y && top.x + top.w <= vp.x + vp.w && top.y + top.h <= vp.y + vp.h) return
    ed.centerOn({ x: b.x + b.w / 2, y: b.y + Math.min(b.h, vp.h) / 2 - 40 })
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

/**
 * The document part of a streamed message. Models sometimes wrap it in a
 * ```markdown fence despite being asked not to; unwrap that (the closing
 * fence only once the message is complete).
 */
export function docText(raw: string, final: boolean): string {
  let t = raw.replace(/^\s+/, '')
  const open = /^```(?:markdown|md)?[ \t]*\n/i.exec(t)
  if (open) {
    t = t.slice(open[0].length)
    const close = /\n```\s*$/.exec(t)
    if (close) t = t.slice(0, close.index)
    else if (!final) t = t.replace(/\n`{1,3}$/, '')
  }
  return final ? t.trimEnd() : t
}

function fail(message: string) {
  return { ok: false, summary: message, content: JSON.stringify({ ok: false, error: message }) }
}
