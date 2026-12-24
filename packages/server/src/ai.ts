/**
 * POST {apiPrefix}/ai: a narrow model proxy for the inkspace AI panel.
 *
 * The browser runs the agent loop (so tool calls execute in the editor, sync
 * to everyone and undo as one step) and sends the conversation here; the
 * server adds the fixed system prompt and inkspace's tools, streams one model
 * turn back as server-sent events, and keeps the API key out of the browser.
 *
 * The model behind it is an AIProvider: Claude (anthropicProvider) or any
 * OpenAI-compatible Chat Completions API (openAICompatibleProvider).
 * providerFromEnv() picks one from environment variables. Credentials stay on
 * the server and are never sent to clients.
 */
import Anthropic from '@anthropic-ai/sdk'
import { AI_SYSTEM_PROMPT, AI_TOOLS, type AIToolDefinition } from '@inkspace/core/ai'
import { openAICompatibleProvider } from './ai-openai'
import type { RouteContext } from './index'
import { HttpError, json, readJson } from './http'
import { DOC_ID_RE } from './storage/types'

export interface AIRouteOptions {
  /** The model provider. Default: providerFromEnv(). */
  provider?: AIProvider
  /** Shorthand for provider: anthropicProvider({ client, model, effort, maxTokens }). */
  client?: Anthropic
  model?: string
  effort?: AnthropicProviderOptions['effort']
  maxTokens?: number
  /** Extra instructions appended to the system prompt (e.g. house style). */
  instructions?: string
  /** URL prefix; default '/api'. */
  apiPrefix?: string
  /** Max messages in one request (the conversation so far). Default 200. */
  maxMessages?: number
  /** Max request size; conversations carry attached files (base64). Default 48 MB. */
  maxBodyBytes?: number
  /**
   * Models people may pick in the panel. Default: INKSPACE_AI_MODELS (comma
   * separated) if set, else what the provider lists, else only the default
   * model. Requests for any other model are rejected.
   */
  models?: string[]
}

/** One model turn: stream text and tool-call starts, then the complete assistant message. */
export interface AITurn {
  system: string
  tools: AIToolDefinition[]
  /** The conversation in inkspace's block format (text, tool_use, tool_result). */
  messages: { role: 'user' | 'assistant'; content: unknown }[]
  signal: AbortSignal
  send: (e: AIStreamEvent) => void
  /** Model for this turn (one the route allows); default provider.model. */
  model?: string
  /** Thinking level for this turn (one of provider.efforts); default: the provider's. */
  effort?: string
}

export interface AIProvider {
  readonly name: string
  readonly model: string
  /** Whether credentials/model are in place; false makes the route answer 503. */
  configured(): boolean
  /** Thinking levels this provider can be asked for, lowest first. Empty: no control. */
  readonly efforts?: readonly string[]
  /** The level used when a request names none (undefined: the provider's own default). */
  readonly defaultEffort?: string
  /** Models available with these credentials (for the panel's picker). */
  listModels?(): Promise<string[]>
  streamTurn(turn: AITurn): Promise<void>
  /** A user-safe message for a provider error, or null for the generic one. Never include credentials. */
  describeError?(err: unknown): string | null
}

export type AIStreamEvent =
  | { type: 'text'; text: string }
  /** Reasoning as the model produces it (or a summary of it), for progress display only. */
  | { type: 'thinking'; text: string }
  | { type: 'tool'; id: string; name: string }
  /** A fragment of a tool call's JSON input, as the model writes it. */
  | { type: 'tool-input'; id: string; json: string }
  | { type: 'message'; message: { role: 'assistant'; content: unknown[] }; stopReason: string | null; model: string }
  | { type: 'error'; error: string }

export interface AnthropicProviderOptions {
  /** Defaults to an SDK client that reads credentials from the environment. */
  client?: Anthropic
  /** Default 'claude-opus-5-5'. */
  model?: string
  /** Default 'medium'. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxTokens?: number
}

const ANTHROPIC_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const anthropicCredentials = () =>
  !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || process.env.INKSPACE_AI_ENABLED === '1')

/** Claude through the Anthropic SDK (ANTHROPIC_API_KEY or an `ant auth login` profile). */
export function anthropicProvider(options: AnthropicProviderOptions = {}): AIProvider {
  let client = options.client ?? null
  const model = options.model ?? 'claude-opus-5-5'
  return {
    name: 'anthropic',
    model,
    efforts: ANTHROPIC_EFFORTS,
    defaultEffort: options.effort ?? 'medium',
    configured: () => !!options.client || anthropicCredentials(),
    async listModels() {
      client ??= new Anthropic()
      const ids: string[] = []
      for await (const m of client.models.list({ limit: 100 })) ids.push(m.id)
      return ids
    },
    async streamTurn({ system, tools, messages, signal, send, model: turnModel, effort }) {
      client ??= new Anthropic()
      const run = client.beta.messages.stream(
        {
          model: turnModel ?? model,
          max_tokens: options.maxTokens ?? 32000,
          output_config: { effort: (effort ?? options.effort ?? 'medium') as NonNullable<AnthropicProviderOptions['effort']> },
          // Summaries stream while the model thinks, so the panel can show progress.
          thinking: { type: 'adaptive', display: 'summarized' } as Anthropic.Beta.BetaThinkingConfigParam,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system,
          tools: tools.map((t) => ({ ...t, eager_input_streaming: true })) as Anthropic.Beta.BetaToolUnion[],
          messages: messages as Anthropic.Beta.BetaMessageParam[],
        },
        { signal },
      )
      run.on('text', (text) => send({ type: 'text', text }))
      const toolIds = new Map<number, string>()
      run.on('streamEvent', (event) => {
        if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
          toolIds.set(event.index, event.content_block.id)
          send({ type: 'tool', id: event.content_block.id, name: event.content_block.name })
        } else if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta' && event.delta.partial_json) {
          const id = toolIds.get(event.index)
          if (id) send({ type: 'tool-input', id, json: event.delta.partial_json })
        } else if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking) {
          send({ type: 'thinking', text: event.delta.thinking })
        }
      })
      const final = await run.finalMessage()
      send({ type: 'message', message: { role: 'assistant', content: final.content }, stopReason: final.stop_reason, model: final.model })
    },
    describeError: describeAnthropicError,
  }
}

/**
 * The provider configured by environment variables:
 *
 *   INKSPACE_AI_PROVIDER   'anthropic' or 'openai' (any OpenAI-compatible API). Default: 'openai'
 *                        when OPENAI_BASE_URL or OPENAI_API_KEY is set, else 'anthropic'.
 *   INKSPACE_AI_MODEL      model id (required for 'openai'; default claude-opus-5-5 for 'anthropic')
 *   INKSPACE_AI_MODELS     comma-separated models people may pick in the panel (optional;
 *                        default: what the provider lists)
 *   INKSPACE_AI_MAX_TOKENS max output tokens per turn (optional)
 *   INKSPACE_AI_REASONING_EFFORT  'off' if an OpenAI-compatible API rejects reasoning_effort
 *   OPENAI_BASE_URL      e.g. https://openrouter.ai/api/v1 (default https://api.openai.com/v1)
 *   OPENAI_API_KEY       bearer key for that API (optional for local servers)
 *   ANTHROPIC_API_KEY    for 'anthropic'
 */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): AIProvider {
  const kind = env.INKSPACE_AI_PROVIDER?.trim().toLowerCase() || (env.OPENAI_BASE_URL || env.OPENAI_API_KEY ? 'openai' : 'anthropic')
  const maxTokens = Number(env.INKSPACE_AI_MAX_TOKENS) || undefined
  const model = env.INKSPACE_AI_MODEL?.trim() || undefined
  if (kind === 'openai' || kind === 'openai-compatible') {
    return openAICompatibleProvider({
      baseUrl: env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1',
      apiKey: env.OPENAI_API_KEY?.trim() || undefined,
      model: model ?? '',
      maxTokens,
      reasoningEffort: env.INKSPACE_AI_REASONING_EFFORT?.trim().toLowerCase() !== 'off',
    })
  }
  if (kind !== 'anthropic') throw new Error(`INKSPACE_AI_PROVIDER must be 'anthropic' or 'openai' (got '${kind}')`)
  return anthropicProvider({ model, maxTokens })
}

/** Whether the environment configures an AI provider. */
export function aiConfigured() {
  try {
    return providerFromEnv().configured()
  } catch {
    return false
  }
}

export function createAIRoute(options: AIRouteOptions = {}) {
  const prefix = options.apiPrefix ?? '/api'
  const provider =
    options.provider ??
    (options.client || options.model || options.effort || options.maxTokens
      ? anthropicProvider({ client: options.client, model: options.model, effort: options.effort, maxTokens: options.maxTokens })
      : providerFromEnv())
  const system = options.instructions ? `${AI_SYSTEM_PROMPT}\n\n${options.instructions}` : AI_SYSTEM_PROMPT
  const efforts = provider.efforts ?? []
  const fixedModels = options.models ?? process.env.INKSPACE_AI_MODELS?.split(',').map((m) => m.trim()).filter(Boolean)
  // The picker's list: fixed, or listed by the provider (cached; a failed listing falls back to the default model).
  let listed: { at: number; models: string[] } | null = null
  const allowedModels = async (): Promise<string[]> => {
    const withDefault = (ms: string[]) => [...new Set([provider.model, ...ms].filter(Boolean))]
    if (fixedModels?.length) return withDefault(fixedModels)
    if (!provider.listModels || !provider.configured()) return withDefault([])
    if (listed && Date.now() - listed.at < MODEL_LIST_TTL_MS) return listed.models
    try {
      const ms = await Promise.race([provider.listModels(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))])
      listed = { at: Date.now(), models: withDefault(ms.slice(0, 200)) }
    } catch {
      listed = { at: Date.now() - MODEL_LIST_TTL_MS + 60_000, models: withDefault([]) } // retry in a minute
    }
    return listed.models
  }

  return async (req: Request, ctx: RouteContext): Promise<Response | null> => {
    const url = new URL(req.url)
    if (url.pathname === `${prefix}/ai/status` && req.method === 'GET') {
      return json({
        enabled: provider.configured(),
        provider: provider.name,
        model: provider.model,
        models: await allowedModels(),
        efforts,
        effort: provider.defaultEffort ?? null,
      })
    }
    if (url.pathname !== `${prefix}/ai`) return null
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, { allow: 'POST' })
    const body = await readJson<{ messages?: unknown; docId?: unknown; model?: unknown; effort?: unknown }>(req, options.maxBodyBytes ?? 48 * 1024 * 1024)
    const docId = typeof body.docId === 'string' && DOC_ID_RE.test(body.docId) ? body.docId : null
    await ctx.auth(docId, 'write')
    const messages = validateMessages(body.messages, options.maxMessages ?? 200)
    if (!provider.configured()) throw new HttpError(503, 'AI is not configured on this server (see INKSPACE_AI_PROVIDER in .env.example)')
    // Only models and levels this server offers: clients must not be able to run up costs on arbitrary models.
    let model: string | undefined
    if (body.model !== undefined && body.model !== null && body.model !== provider.model) {
      if (typeof body.model !== 'string' || !(await allowedModels()).includes(body.model)) throw new HttpError(400, 'that model is not available on this server')
      model = body.model
    }
    let effort: string | undefined
    if (body.effort !== undefined && body.effort !== null) {
      if (typeof body.effort !== 'string' || !efforts.includes(body.effort)) throw new HttpError(400, 'unknown thinking level')
      effort = body.effort
    }

    const encoder = new TextEncoder()
    const abort = new AbortController()
    req.signal.addEventListener('abort', () => abort.abort())
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (e: AIStreamEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`))
        // Models can go quiet for a long time (reasoning, or writing a big tool
        // call). A comment frame every few seconds keeps the connection from
        // looking idle to Bun.serve, reverse proxies and load balancers.
        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'))
          } catch {
            clearInterval(heartbeat)
          }
        }, HEARTBEAT_MS)
        try {
          await provider.streamTurn({ system, tools: AI_TOOLS, messages, signal: abort.signal, send, model, effort })
        } catch (err) {
          if (!abort.signal.aborted) send({ type: 'error', error: describeError(provider, err) })
        } finally {
          clearInterval(heartbeat)
          try {
            controller.close()
          } catch {
            // Client went away.
          }
        }
      },
      cancel() {
        abort.abort()
      },
    })
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
    })
  }
}

const HEARTBEAT_MS = 5_000
const MODEL_LIST_TTL_MS = 10 * 60_000

/** Only plain user/assistant turns; operators control the system prompt and tools. */
function validateMessages(raw: unknown, max: number): AITurn['messages'] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'messages must be a non-empty array')
  if (raw.length > max) throw new HttpError(413, `too many messages (max ${max}); start a new conversation`)
  raw.forEach((m, i) => {
    if (!m || typeof m !== 'object') throw new HttpError(400, `messages[${i}] must be an object`)
    const { role, content } = m as { role?: unknown; content?: unknown }
    if (role !== 'user' && role !== 'assistant') throw new HttpError(400, `messages[${i}].role must be user or assistant`)
    if (typeof content !== 'string' && !Array.isArray(content)) throw new HttpError(400, `messages[${i}].content must be a string or an array`)
  })
  if ((raw[0] as { role: string }).role !== 'user') throw new HttpError(400, 'the first message must be from the user')
  return raw as AITurn['messages']
}

function describeError(provider: AIProvider, err: unknown): string {
  const specific = provider.describeError?.(err)
  if (specific) return specific
  if (err instanceof TypeError) return 'Could not reach the AI service.' // fetch network failure
  console.error('[inkspace] ai error', err)
  return 'Unexpected AI error.'
}

function describeAnthropicError(err: unknown): string | null {
  // Most specific first; never echo credentials or raw upstream bodies.
  if (err instanceof Anthropic.AuthenticationError) return 'The AI service rejected the server credentials.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'The server is not allowed to use this model.'
  if (err instanceof Anthropic.RateLimitError) return 'The AI service is busy (rate limited). Try again in a moment.'
  if (err instanceof Anthropic.BadRequestError) return `The AI request was rejected: ${err.message.slice(0, 300)}`
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the AI service.'
  if (err instanceof Anthropic.APIError) return `AI service error (${err.status ?? 'unknown'}).`
  return null
}
