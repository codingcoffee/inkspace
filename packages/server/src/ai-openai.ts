/**
 * AI provider for any OpenAI-compatible Chat Completions API (OpenAI, OpenRouter,
 * Groq, Together, Mistral, vLLM, Ollama, LiteLLM, ...), using plain fetch.
 *
 * The browser keeps the conversation in inkspace's own block format (text,
 * tool_use and tool_result blocks); this provider translates it to chat
 * messages with tool_calls, streams one turn, and translates the reply back,
 * so the agent loop and the AI panel don't care which provider is behind it.
 */
import type { AIToolDefinition } from '@inkspace/core/ai'
import type { AIProvider, AITurn } from './ai'

export interface OpenAICompatibleOptions {
  /** API base URL including the version path, e.g. https://api.openai.com/v1 or http://localhost:11434/v1. */
  baseUrl: string
  /** Sent as `Authorization: Bearer …`. Optional for local servers that need none. */
  apiKey?: string
  /** Model id as the provider names it, e.g. 'gpt-4.1' or 'meta-llama/llama-3.3-70b-instruct'. */
  model: string
  /** Sent as max_tokens when set; otherwise the provider's default applies. */
  maxTokens?: number
  /** Extra request headers (e.g. OpenRouter's HTTP-Referer / X-Title). */
  headers?: Record<string, string>
  /**
   * Offer thinking levels, sent as the standard `reasoning_effort`. Default
   * true; turn off for APIs that reject the parameter.
   */
  reasoningEffort?: boolean
}

type Block = { type: string; [k: string]: unknown }
type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }
type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export function openAICompatibleProvider(options: OpenAICompatibleOptions): AIProvider {
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`
  return {
    name: 'openai-compatible',
    model: options.model,
    efforts: options.reasoningEffort === false ? [] : ['low', 'medium', 'high'],
    configured: () => !!options.model && !!options.baseUrl,
    async listModels() {
      const res = await fetch(`${options.baseUrl.replace(/\/+$/, '')}/models`, {
        headers: { ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}), ...options.headers },
      })
      if (!res.ok) throw new UpstreamError(res.status, await safeText(res))
      const body = (await res.json()) as { data?: { id?: unknown }[] }
      return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string').sort()
    },
    async streamTurn({ system, tools, messages, signal, send, model: turnModel, effort }: AITurn) {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
          ...options.headers,
        },
        body: JSON.stringify({
          model: turnModel ?? options.model,
          stream: true,
          ...(effort ? { reasoning_effort: effort } : {}),
          ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
          messages: toChatMessages(system, messages),
          tools: tools.map(toFunctionTool),
          tool_choice: 'auto',
        }),
      })
      if (!res.ok || !res.body) throw new UpstreamError(res.status, await safeText(res))

      let text = ''
      let finish: string | null = null
      let model = turnModel ?? options.model
      const calls: { id: string; name: string; args: string; announced: boolean }[] = []

      for await (const data of sseData(res.body)) {
        if (data === '[DONE]') break
        let chunk: any
        try {
          chunk = JSON.parse(data)
        } catch {
          continue // keep-alives and comments some proxies inject
        }
        if (chunk.error) throw new UpstreamError(502, JSON.stringify(chunk.error))
        if (typeof chunk.model === 'string') model = chunk.model
        const choice = chunk.choices?.[0]
        if (!choice) continue
        const delta = choice.delta ?? {}
        // Reasoning models (DeepSeek, GLM, Qwen, vLLM/OpenRouter...) stream their reasoning separately.
        const reasoning = delta.reasoning_content ?? delta.reasoning
        if (typeof reasoning === 'string' && reasoning) send({ type: 'thinking', text: reasoning })
        if (typeof delta.content === 'string' && delta.content) {
          text += delta.content
          send({ type: 'text', text: delta.content })
        }
        for (const tc of delta.tool_calls ?? []) {
          const i = typeof tc.index === 'number' ? tc.index : calls.length
          const call = (calls[i] ??= { id: '', name: '', args: '', announced: false })
          if (tc.id) call.id = tc.id
          if (tc.function?.name) call.name += tc.function.name
          if (tc.function?.arguments) call.args += tc.function.arguments
          if (!call.announced && call.name) {
            call.id ||= `call_${i}_${Math.random().toString(36).slice(2, 10)}`
            call.announced = true
            send({ type: 'tool', id: call.id, name: call.name })
            // Arguments that arrived with (or before) the name.
            if (call.args) send({ type: 'tool-input', id: call.id, json: call.args })
          } else if (call.announced && tc.function?.arguments) send({ type: 'tool-input', id: call.id, json: tc.function.arguments })
        }
        if (choice.finish_reason) finish = choice.finish_reason
      }

      const content: Block[] = []
      if (text) content.push({ type: 'text', text })
      for (const [i, c] of calls.entries()) {
        if (!c) continue
        content.push({ type: 'tool_use', id: c.id || `call_${i}`, name: c.name, input: parseArgs(c.args) })
      }
      send({ type: 'message', message: { role: 'assistant', content }, stopReason: stopReason(finish, calls.length > 0), model })
    },
    describeError(err) {
      if (!(err instanceof UpstreamError)) return null
      if (err.status === 401) return 'The AI service rejected the server credentials.'
      if (err.status === 403) return 'The server is not allowed to use this model.'
      if (err.status === 404) return `The AI service has no model "${options.model}" (or the base URL is wrong).`
      if (err.status === 429) return 'The AI service is busy (rate limited). Try again in a moment.'
      if (err.status === 400 || err.status === 422) return `The AI request was rejected: ${err.detail.slice(0, 300)}`
      return `AI service error (${err.status}).`
    },
  }
}

class UpstreamError extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(`upstream ${status}`)
  }
}

async function safeText(res: Response) {
  try {
    return (await res.text()).slice(0, 2000)
  } catch {
    return ''
  }
}

function toFunctionTool(t: AIToolDefinition) {
  return { type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.input_schema } }
}

/** Invalid JSON is passed through as a string; the editor rejects it with a tool error the model can fix. */
function parseArgs(args: string): unknown {
  if (!args.trim()) return {}
  try {
    return JSON.parse(args)
  } catch {
    return args
  }
}

function stopReason(finish: string | null, hasCalls: boolean): string | null {
  if (finish === 'tool_calls' || finish === 'function_call') return 'tool_use'
  if (finish === 'length') return 'max_tokens'
  if (finish === 'content_filter') return 'refusal'
  if (finish === 'stop') return hasCalls ? 'tool_use' : 'end_turn' // some servers say 'stop' after tool calls
  return hasCalls ? 'tool_use' : finish ? 'end_turn' : null
}

const blockText = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((b: Block) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : '')).filter(Boolean).join('\n')
      : ''

/** inkspace/Anthropic-style blocks → Chat Completions messages. */
export function toChatMessages(system: string, messages: { role: string; content: unknown }[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: system }]
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push(m.role === 'assistant' ? { role: 'assistant', content: m.content } : { role: 'user', content: m.content })
      continue
    }
    const blocks = (m.content as Block[]).filter((b) => b && typeof b === 'object')
    if (m.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('')
      const toolCalls = blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({
          id: String(b.id),
          type: 'function' as const,
          function: { name: String(b.name), arguments: typeof b.input === 'string' ? b.input : JSON.stringify(b.input ?? {}) },
        }))
      out.push({ role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) })
    } else {
      // Tool results must directly follow the assistant turn that called them; any text comes after.
      for (const b of blocks) {
        if (b.type !== 'tool_result') continue
        const body = blockText(b.content)
        out.push({ role: 'tool', tool_call_id: String(b.tool_use_id), content: b.is_error ? `Error: ${body}` : body })
      }
      // Attachments: images as image_url parts, PDFs as file parts (both as data URLs).
      const parts: ContentPart[] = []
      for (const b of blocks) {
        const src = b.source as { type?: string; media_type?: string; data?: string } | undefined
        if (b.type === 'text' && typeof b.text === 'string' && b.text) parts.push({ type: 'text', text: b.text })
        else if (b.type === 'image' && src?.type === 'base64') parts.push({ type: 'image_url', image_url: { url: `data:${src.media_type};base64,${src.data}` } })
        else if (b.type === 'document' && src?.type === 'base64') {
          parts.push({ type: 'file', file: { filename: String(b.title ?? 'document.pdf'), file_data: `data:${src.media_type};base64,${src.data}` } })
        }
      }
      if (parts.length && parts.every((p) => p.type === 'text')) out.push({ role: 'user', content: parts.map((p) => (p as { text: string }).text).join('\n') })
      else if (parts.length) out.push({ role: 'user', content: parts })
    }
  }
  return out
}

/** Yields the `data:` payload of each server-sent event. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let buf = ''
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buf.search(/\r?\n\r?\n/)) >= 0) {
      const event = buf.slice(0, nl)
      buf = buf.slice(nl).replace(/^\r?\n\r?\n/, '')
      const data = event
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n')
      if (data) yield data
    }
  }
  const tail = buf.trim()
  if (tail.startsWith('data:')) yield tail.slice(5).trimStart()
}
