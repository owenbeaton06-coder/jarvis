import OpenAI from 'openai'
import { ProviderError, type Block, type LLMProvider, type NeutralMessage, type RunParams, type StopReason, type TurnResult } from './provider'

type ChatMsg = OpenAI.Chat.Completions.ChatCompletionMessageParam

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1'

/** Exponential backoff with jitter; honours Retry-After. Only transient failures are retried. */
export async function withBackoff<T>(
  fn: () => Promise<T>,
  opts: { signal?: AbortSignal; maxAttempts?: number; baseMs?: number; capMs?: number; onRetry?: (i: { attempt: number; delayMs: number; reason: string }) => void } = {}
): Promise<T> {
  const max = opts.maxAttempts ?? 5
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (opts.signal?.aborted || attempt >= max) throw err
      const transient = err instanceof OpenAI.RateLimitError || err instanceof OpenAI.InternalServerError || (err instanceof OpenAI.APIConnectionError && !(err instanceof OpenAI.APIUserAbortError)) || (err instanceof OpenAI.APIError && (err.status === 503 || err.status === 502 || err.status === 498))
      if (!transient) throw err
      const ra = err instanceof OpenAI.APIError ? err.headers?.get?.('retry-after') : null
      const raMs = ra ? (Number.isFinite(Number(ra)) ? Number(ra) * 1000 : Math.max(0, Date.parse(ra) - Date.now())) : null
      const backoff = Math.min(opts.capMs ?? 20000, (opts.baseMs ?? 1000) * 2 ** (attempt - 1)) * (0.8 + Math.random() * 0.4)
      const delayMs = Math.round(Math.min(opts.capMs ?? 20000, raMs ?? backoff))
      opts.onRetry?.({ attempt, delayMs, reason: err instanceof OpenAI.RateLimitError ? 'rate limited' : 'temporary server error' })
      await new Promise<void>((res, rej) => {
        const t = setTimeout(res, delayMs)
        opts.signal?.addEventListener('abort', () => (clearTimeout(t), rej(err)), { once: true })
      })
    }
  }
}

/** OpenAI itself, GroqCloud, or any OpenAI-compatible Chat Completions endpoint (Ollama, OpenRouter, LM Studio...). */
export class OpenAICompatProvider implements LLMProvider {
  private client: OpenAI

  constructor(
    apiKey: string | null,
    baseURL: string,
    readonly model: string,
    readonly id: 'groq' | 'openai' | 'custom' = 'custom',
    private utilityModel?: string
  ) {
    // Retries are handled by withBackoff (visible to the user); local servers ignore the key.
    this.client = new OpenAI({ apiKey: apiKey || 'not-needed', baseURL, maxRetries: 0, timeout: 120_000 })
  }

  private toWire(system: string, messages: NeutralMessage[]): ChatMsg[] {
    const out: ChatMsg[] = [{ role: 'system', content: system }]
    for (const m of messages) {
      if (m.role === 'assistant') {
        const text = m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('')
        const calls = m.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
        out.push({
          role: 'assistant',
          content: text || null,
          ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {})
        })
      } else {
        const results = m.content.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result')
        for (const r of results) out.push({ role: 'tool', tool_call_id: r.toolUseId, content: r.isError ? `ERROR: ${r.content}` : r.content })
        const parts: OpenAI.Chat.Completions.ChatCompletionContentPart[] = []
        for (const b of m.content) {
          if (b.type === 'text') parts.push({ type: 'text', text: b.text })
          else if (b.type === 'image') parts.push({ type: 'image_url', image_url: { url: `data:${b.mediaType};base64,${b.data}` } })
        }
        if (parts.length) out.push({ role: 'user', content: parts.every((p) => p.type === 'text') ? parts.map((p) => (p as { text: string }).text).join('\n') : parts })
      }
    }
    return out
  }

  async run(p: RunParams): Promise<TurnResult> {
    try {
      const body = {
        model: this.model,
        messages: this.toWire(p.system, p.messages),
        tools: p.tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
        stream: true as const,
        // OpenAI and Groq report token usage in a final chunk when asked (other servers may reject the field).
        ...(this.id !== 'custom' ? { stream_options: { include_usage: true } } : {}),
        max_completion_tokens: p.maxTokens ?? 8000
      }
      const isToolFail = (err: unknown) => err instanceof OpenAI.BadRequestError && /tool_use_failed|tool call validation failed|failed to call a function/i.test(err.message)
      let stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>
      try {
        stream = await withBackoff(() => this.client.chat.completions.create(body, { signal: p.signal }), { signal: p.signal, onRetry: p.onRetry })
      } catch (err) {
        if (!isToolFail(err)) throw err
        // Groq validates generated tool arguments server-side and rejects the whole turn. Try once more…
        p.onRetry?.({ attempt: 1, delayMs: 0, reason: 'tool call rejected by the provider' })
        try {
          stream = await withBackoff(() => this.client.chat.completions.create(body, { signal: p.signal }), { signal: p.signal, onRetry: p.onRetry })
        } catch (err2) {
          // …and if it fails again, recover the call the model attempted (Groq returns it as
          // `failed_generation`) and hand it to JARVIS's own validator, which sends the model a
          // specific, fixable error as a tool result instead of ending the conversation.
          const recovered = isToolFail(err2) ? recoverFailedGeneration(err2 as InstanceType<typeof OpenAI.BadRequestError>, p.tools.map((t) => t.name)) : null
          if (recovered) return { message: { role: 'assistant', content: recovered }, stopReason: 'tool_use', model: this.model }
          throw err2
        }
      }
      let text = ''
      let finish: string | null = null
      let model = this.model
      let usage: TurnResult['usage']
      const calls = new Map<number, { id: string; name: string; args: string }>()
      for await (const chunk of stream) {
        model = chunk.model || model
        if (chunk.usage) usage = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens }
        const choice = chunk.choices[0]
        if (!choice) continue
        const d = choice.delta
        if (d?.content) {
          text += d.content
          p.onText?.(d.content)
        }
        for (const tc of d?.tool_calls ?? []) {
          const cur = calls.get(tc.index) ?? { id: '', name: '', args: '' }
          if (tc.id) cur.id = tc.id
          if (tc.function?.name) cur.name += tc.function.name
          if (tc.function?.arguments) cur.args += tc.function.arguments
          calls.set(tc.index, cur)
        }
        if (choice.finish_reason) finish = choice.finish_reason
      }
      const content: Block[] = []
      if (text) content.push({ type: 'text', text })
      for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
        let input: unknown = {}
        try {
          input = c.args ? JSON.parse(c.args) : {}
        } catch {
          input = { __invalid_json: c.args }
        }
        content.push({ type: 'tool_use', id: c.id || `call_${i}`, name: c.name, input })
      }
      const stopReason: StopReason = calls.size ? 'tool_use' : finish === 'length' ? 'max_tokens' : finish === 'content_filter' ? 'refusal' : 'end'
      return { message: { role: 'assistant', content }, stopReason, model, usage }
    } catch (err) {
      throw mapOpenAIError(err, p.signal)
    }
  }

  /**
   * Verify credentials and model access. Uses GET /models (a list) rather than GET /models/{id}:
   * model IDs such as "openai/gpt-oss-120b" contain a slash, which the SDK URL-encodes into the
   * path, and providers answer that lookup with 404 even though the model exists.
   */
  async ping(signal?: AbortSignal): Promise<void> {
    let ids: string[] | null = null
    try {
      ids = []
      for await (const m of this.client.models.list({ timeout: 15000, maxRetries: 0, signal })) ids.push(m.id)
    } catch (err) {
      // Some local servers don't implement /models; fall back to a one-token completion below.
      if (!(err instanceof OpenAI.NotFoundError)) throw mapOpenAIError(err, signal)
      ids = null
    }
    if (ids && ids.length) {
      if (!ids.includes(this.model)) throw new ProviderError(`The key works, but model "${this.model}" isn't available to it. Available: ${ids.filter((i) => !/whisper|guard|tts/i.test(i)).slice(0, 8).join(', ')}`, 'config')
      return
    }
    try {
      await this.client.chat.completions.create({ model: this.model, messages: [{ role: 'user', content: 'ping' }], max_completion_tokens: 16 }, { signal, timeout: 20000 })
    } catch (err) {
      throw mapOpenAIError(err, signal)
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const out: string[] = []
      for await (const m of this.client.models.list({ timeout: 15000, maxRetries: 0 })) out.push(m.id)
      if (this.id === 'groq') return out.filter((id) => !/whisper|tts|guard|distil|playai|orpheus|prompt-guard/i.test(id)).sort()
      return this.id === 'openai' ? out.filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/audio|realtime|transcribe|tts|image|search|embedding/.test(id)).sort().reverse() : out.sort()
    } catch (err) {
      throw mapOpenAIError(err)
    }
  }

  async complete(p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }): Promise<string> {
    try {
      return await this.completeWith(this.utilityModel || this.model, p)
    } catch (err) {
      // A retired or unavailable utility model must not silently break memory and summaries:
      // fall back to the main model (which is verified at startup) and keep using it.
      const e = err as { status?: number; kind?: string; message?: string }
      if (this.utilityModel && this.utilityModel !== this.model && (e.status === 404 || (e.kind === 'config' && /not found/i.test(e.message ?? '')))) {
        console.warn(`[jarvis] utility model "${this.utilityModel}" unavailable; using "${this.model}" for background work`)
        this.utilityModel = undefined
        return this.completeWith(this.model, p)
      }
      throw err
    }
  }

  private async completeWith(model: string, p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }): Promise<string> {
    try {
      const r = await withBackoff(() => this.client.chat.completions.create(
        {
          model,
          messages: [
            { role: 'system', content: p.system },
            { role: 'user', content: p.prompt }
          ],
          max_completion_tokens: p.maxTokens ?? 4000,
          // Background work (summaries, memory extraction) needs little reasoning; keep the budget for the answer.
          ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low' as const } : {})
        },
        { signal: p.signal }
      ), { signal: p.signal })
      return r.choices[0]?.message?.content ?? ''
    } catch (err) {
      throw mapOpenAIError(err, p.signal)
    }
  }
}

/** Parse Groq's `failed_generation` (the tool call the model tried to make) into tool_use blocks. */
export function recoverFailedGeneration(err: { error?: unknown; message: string }, toolNames: string[]): Block[] | null {
  const body = (err.error ?? {}) as { failed_generation?: string; error?: { failed_generation?: string } }
  const raw = body.failed_generation ?? body.error?.failed_generation
  if (!raw || typeof raw !== 'string') return null
  const blocks: Block[] = []
  const add = (name: unknown, args: unknown, i: number) => {
    if (typeof name !== 'string' || !toolNames.includes(name)) return
    let input: unknown = args
    if (typeof args === 'string') {
      try {
        input = JSON.parse(args)
      } catch {
        input = { __invalid_json: args }
      }
    }
    blocks.push({ type: 'tool_use', id: `recovered_${Date.now().toString(36)}_${i}`, name, input: input ?? {} })
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed) ? parsed : [parsed]
    list.forEach((c, i) => {
      const o = c as { name?: string; arguments?: unknown; parameters?: unknown; function?: { name?: string; arguments?: unknown } }
      add(o.name ?? o.function?.name, o.arguments ?? o.parameters ?? o.function?.arguments, i)
    })
  } catch {
    return null
  }
  return blocks.length ? blocks : null
}

export function mapOpenAIError(err: unknown, signal?: AbortSignal): ProviderError {
  if (err instanceof ProviderError) return err
  if (signal?.aborted) return new ProviderError('Request cancelled.', 'unknown')
  if (err instanceof OpenAI.AuthenticationError) return new ProviderError('The API key was rejected by the provider. Check it in Settings.', 'auth')
  if (err instanceof OpenAI.PermissionDeniedError) return new ProviderError('This API key does not have access to the selected model.', 'auth')
  if (err instanceof OpenAI.NotFoundError) return new ProviderError('The model or endpoint was not found. Check the base URL and model in Settings.', 'config')
  if (err instanceof OpenAI.RateLimitError) return new ProviderError('The AI provider is rate-limiting requests (still limited after several retries). Wait a minute or choose a smaller model.', 'rate_limit', true)
  if (err instanceof OpenAI.APIConnectionError) return new ProviderError('I cannot reach the AI service. Check the network or the base URL.', 'network', true)
  if (err instanceof OpenAI.APIError && err.status === 413)
    return new ProviderError(/tokens per minute|TPM/i.test(err.message) ? "That request was too large for your Groq plan's per-minute limit. Try a narrower question, start a new session, or upgrade your Groq plan (console.groq.com → Billing) for higher limits." : 'That request was too large for the AI provider.', 'rate_limit', false)
  if (err instanceof OpenAI.APIError && err.status === 429) return new ProviderError('The provider is rate-limiting requests or the account is out of credit.', 'rate_limit', true)
  if (err instanceof OpenAI.APIError) return new ProviderError(`Provider error ${err.status ?? ''}: ${err.message}`, 'unknown')
  return new ProviderError(err instanceof Error ? err.message : String(err), 'unknown')
}
