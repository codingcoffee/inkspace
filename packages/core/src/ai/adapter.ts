/** How the AI panel talks to a model. Hosts can plug in their own adapter. */

export type AIContentBlock = { type: string; [key: string]: unknown }
export interface AIMessage {
  role: 'user' | 'assistant'
  content: string | AIContentBlock[]
}

export type AIStreamEvent =
  | { type: 'text'; text: string }
  /** Reasoning progress (display only; never sent back to the model). */
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string }
  /** A fragment of a tool call's JSON input as the model writes it (display only). */
  | { type: 'tool-input'; id: string; json: string }
  | { type: 'message'; message: { role: 'assistant'; content: AIContentBlock[] }; stopReason: string | null; model?: string }
  | { type: 'error'; error: string }

export interface AIRequest {
  messages: AIMessage[]
  docId?: string
  signal?: AbortSignal
  /** A model from AIStatus.models; omit for the server's default. */
  model?: string
  /** A thinking level from AIStatus.efforts; omit for the default. */
  effort?: string
}

export interface AIStatus {
  enabled: boolean
  message?: string
  /** The default model. */
  model?: string
  /** Models that can be picked (includes the default). */
  models?: string[]
  /** Thinking levels that can be picked, lowest first. */
  efforts?: string[]
  /** The level used when none is picked, if known. */
  effort?: string | null
}

export interface AIAdapter {
  /** Whether the adapter can be used (e.g. the server has credentials). */
  status?(): Promise<AIStatus>
  /** Stream one model turn. Must end with a `message` or `error` event. */
  stream(req: AIRequest): AsyncIterable<AIStreamEvent>
}

/** Talks to @inkspace/server's /api/ai proxy (server-sent events). */
export function httpAdapter(opts: { url?: string; headers?: Record<string, string> } = {}): AIAdapter {
  const url = opts.url ?? '/api/ai'
  return {
    async status() {
      try {
        const res = await fetch(`${url}/status`, { headers: opts.headers })
        if (!res.ok) return { enabled: false, message: `AI unavailable (${res.status})` }
        const body = (await res.json()) as AIStatus
        if (!body.enabled) return { enabled: false, message: 'Configure an AI provider on the inkspace server (see .env.example) to enable the AI panel.' }
        const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)
        return {
          enabled: true,
          model: typeof body.model === 'string' ? body.model : undefined,
          models: strings(body.models),
          efforts: strings(body.efforts),
          effort: typeof body.effort === 'string' ? body.effort : null,
        }
      } catch {
        return { enabled: false, message: 'The inkspace server is not reachable.' }
      }
    },
    async *stream(req) {
      let res: Response
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...opts.headers },
          body: JSON.stringify({ messages: req.messages, docId: req.docId, model: req.model, effort: req.effort }),
          signal: req.signal,
        })
      } catch (err) {
        if (req.signal?.aborted) return
        yield { type: 'error', error: 'Could not reach the server.' }
        return
      }
      if (!res.ok || !res.body) {
        let msg = `AI request failed (${res.status})`
        try {
          msg = ((await res.json()) as { error?: string }).error ?? msg
        } catch {
          // Non-JSON error body.
        }
        yield { type: 'error', error: msg }
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          let i: number
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i)
            buf = buf.slice(i + 2)
            const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
            if (data) yield JSON.parse(data) as AIStreamEvent
          }
        }
      } catch {
        if (!req.signal?.aborted) yield { type: 'error', error: 'The connection to the AI was interrupted.' }
      }
    },
  }
}

/**
 * A scripted adapter for demos and tests: it answers every prompt by drawing a
 * small diagram of the prompt's words, without calling any model.
 */
export function mockAdapter(): AIAdapter {
  let n = 0
  return {
    async status() {
      return { enabled: true, message: 'Mock AI: no model is called.' }
    },
    async *stream(req) {
      const last = req.messages[req.messages.length - 1]!
      const isToolResult = Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')
      if (isToolResult) {
        for (const word of ['Done. ', 'I sketched ', 'that on ', 'the canvas.']) {
          await new Promise((r) => setTimeout(r, 30))
          yield { type: 'text', text: word }
        }
        yield { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Done. I sketched that on the canvas.' }] }, stopReason: 'end_turn' }
        return
      }
      const text = typeof last.content === 'string' ? last.content : last.content.map((b) => (b.type === 'text' ? String(b.text) : '')).join(' ')
      const prompt = text.replace(/<canvas[^>]*>[\s\S]*?<\/canvas>/, '').trim()
      const words = prompt.split(/\s+/).filter((w) => w.length > 3).slice(0, 4)
      const id = `toolu_mock_${++n}`
      yield { type: 'tool', id, name: 'apply_ops' }
      const ops = [
        { op: 'create', shape: { id: '$root', type: 'sticky', text: `**${prompt.slice(0, 60) || 'Idea'}**` } },
        ...words.map((w, i) => ({ op: 'create', shape: { id: `$w${i}`, type: 'rect', text: w } })),
        ...words.map((_w, i) => ({ op: 'connect', from: '$root', to: `$w${i}` })),
        { op: 'layout', ids: ['$root', ...words.map((_w, i) => `$w${i}`)], algorithm: 'mindmap' },
      ]
      yield { type: 'message', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'apply_ops', input: { ops } }] }, stopReason: 'tool_use' }
    },
  }
}
