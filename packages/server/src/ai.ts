/**
 * POST {apiPrefix}/ai: a narrow proxy to Claude for the napkin AI panel.
 *
 * The browser runs the agent loop (so tool calls execute in the editor, sync
 * to everyone and undo as one step) and sends the conversation here; the
 * server adds the fixed system prompt and napkin's tools, streams one model
 * turn back as server-sent events, and keeps the API key out of the browser.
 *
 * Credentials come from the environment (ANTHROPIC_API_KEY, or an
 * `ant auth login` profile); they're never sent to clients.
 */
import Anthropic from '@anthropic-ai/sdk'
import { AI_SYSTEM_PROMPT, AI_TOOLS } from '@napkin/core/ai'
import type { RouteContext } from './index'
import { HttpError, json, readJson } from './http'
import { DOC_ID_RE } from './storage/types'

export interface AIRouteOptions {
  /** Defaults to an SDK client that reads credentials from the environment. */
  client?: Anthropic
  /** Default 'claude-opus-5-5'. */
  model?: string
  /** Default 'medium'. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxTokens?: number
  /** Extra instructions appended to the system prompt (e.g. house style). */
  instructions?: string
  /** URL prefix; default '/api'. */
  apiPrefix?: string
  /** Max messages in one request (the conversation so far). Default 200. */
  maxMessages?: number
}

export type AIStreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string }
  | { type: 'message'; message: { role: 'assistant'; content: unknown[] }; stopReason: string | null; model: string }
  | { type: 'error'; error: string }

export function aiConfigured() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || process.env.NAPKIN_AI_ENABLED === '1')
}

export function createAIRoute(options: AIRouteOptions = {}) {
  const prefix = options.apiPrefix ?? '/api'
  let client = options.client ?? null
  const tools = AI_TOOLS.map((t) => ({ ...t, eager_input_streaming: true })) as Anthropic.Beta.BetaToolUnion[]
  const system = options.instructions ? `${AI_SYSTEM_PROMPT}\n\n${options.instructions}` : AI_SYSTEM_PROMPT

  return async (req: Request, ctx: RouteContext): Promise<Response | null> => {
    const url = new URL(req.url)
    if (url.pathname === `${prefix}/ai/status` && req.method === 'GET') {
      return json({ enabled: !!options.client || aiConfigured(), model: options.model ?? 'claude-opus-5-5' })
    }
    if (url.pathname !== `${prefix}/ai`) return null
    if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405, { allow: 'POST' })
    const body = await readJson<{ messages?: unknown; docId?: unknown }>(req, ctx.server.options.maxBodyBytes ?? 4 * 1024 * 1024)
    const docId = typeof body.docId === 'string' && DOC_ID_RE.test(body.docId) ? body.docId : null
    await ctx.auth(docId, 'write')
    const messages = validateMessages(body.messages, options.maxMessages ?? 200)
    if (!client) {
      if (!aiConfigured()) throw new HttpError(503, 'AI is not configured on this server (set ANTHROPIC_API_KEY)')
      client = new Anthropic()
    }
    const api = client

    const encoder = new TextEncoder()
    const abort = new AbortController()
    req.signal.addEventListener('abort', () => abort.abort())
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (e: AIStreamEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`))
        try {
          const run = api.beta.messages.stream(
            {
              model: options.model ?? 'claude-opus-5-5',
              max_tokens: options.maxTokens ?? 32000,
              output_config: { effort: options.effort ?? 'medium' },
              betas: ['server-side-fallback-2026-07-01'],
              fallbacks: 'default',
              system,
              tools,
              messages,
            },
            { signal: abort.signal },
          )
          run.on('text', (text) => send({ type: 'text', text }))
          run.on('streamEvent', (event) => {
            if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
              send({ type: 'tool', id: event.content_block.id, name: event.content_block.name })
            }
          })
          const final = await run.finalMessage()
          send({ type: 'message', message: { role: 'assistant', content: final.content }, stopReason: final.stop_reason, model: final.model })
        } catch (err) {
          if (!abort.signal.aborted) send({ type: 'error', error: describeError(err) })
        } finally {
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

/** Only plain user/assistant turns; operators control the system prompt and tools. */
function validateMessages(raw: unknown, max: number): Anthropic.Beta.BetaMessageParam[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'messages must be a non-empty array')
  if (raw.length > max) throw new HttpError(413, `too many messages (max ${max}); start a new conversation`)
  raw.forEach((m, i) => {
    if (!m || typeof m !== 'object') throw new HttpError(400, `messages[${i}] must be an object`)
    const { role, content } = m as { role?: unknown; content?: unknown }
    if (role !== 'user' && role !== 'assistant') throw new HttpError(400, `messages[${i}].role must be user or assistant`)
    if (typeof content !== 'string' && !Array.isArray(content)) throw new HttpError(400, `messages[${i}].content must be a string or an array`)
  })
  if ((raw[0] as { role: string }).role !== 'user') throw new HttpError(400, 'the first message must be from the user')
  return raw as Anthropic.Beta.BetaMessageParam[]
}

function describeError(err: unknown): string {
  // Most specific first; never echo credentials or raw upstream bodies.
  if (err instanceof Anthropic.AuthenticationError) return 'The AI service rejected the server credentials.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'The server is not allowed to use this model.'
  if (err instanceof Anthropic.RateLimitError) return 'The AI service is busy (rate limited). Try again in a moment.'
  if (err instanceof Anthropic.BadRequestError) return `The AI request was rejected: ${err.message.slice(0, 300)}`
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the AI service.'
  if (err instanceof Anthropic.APIError) return `AI service error (${err.status ?? 'unknown'}).`
  console.error('[napkin] ai error', err)
  return 'Unexpected AI error.'
}
