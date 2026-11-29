import Anthropic from '@anthropic-ai/sdk'
import type { Effort } from '@shared/types'
import { ProviderError, type Block, type LLMProvider, type NeutralMessage, type RunParams, type StopReason, type TurnResult } from './provider'

const BETAS = ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01']

/**
 * Claude adapter.
 * - Adaptive thinking is always on for current models; depth is controlled with effort.
 * - Server-side refusal fallbacks are enabled ("default" routing).
 * - History hygiene for preserved thinking: thinking blocks are only replayed within the
 *   current user turn (via `raw`); earlier turns are sent as text/tool blocks only, which is
 *   removal of a leading run of thinking blocks and keeps later blocks valid. drop_block is
 *   set so a mismatch degrades instead of failing the request.
 */
export class AnthropicProvider implements LLMProvider {
  readonly id = 'anthropic'
  private client: Anthropic
  /** Set when the API rejected one of the newer beta parameters; we then send a conservative body. */
  private compat = false

  constructor(
    apiKey: string,
    readonly model: string,
    private utilityModel: string,
    private effort: Effort
  ) {
    this.client = new Anthropic({ apiKey, maxRetries: 2 })
  }

  private toWire(messages: NeutralMessage[]): Anthropic.Beta.BetaMessageParam[] {
    return messages.map((m) => {
      if (m.role === 'assistant' && m.raw?.provider === this.id) return { role: 'assistant', content: m.raw.content as Anthropic.Beta.BetaContentBlockParam[] }
      const content: Anthropic.Beta.BetaContentBlockParam[] = m.content.map((b): Anthropic.Beta.BetaContentBlockParam => {
        switch (b.type) {
          case 'text':
            return { type: 'text', text: b.text }
          case 'image':
            return { type: 'image', source: { type: 'base64', media_type: b.mediaType as 'image/jpeg', data: b.data } }
          case 'tool_use':
            return { type: 'tool_use', id: b.id, name: b.name, input: b.input as Record<string, unknown> }
          case 'tool_result':
            return { type: 'tool_result', tool_use_id: b.toolUseId, content: b.content, ...(b.isError ? { is_error: true } : {}) }
        }
      })
      return { role: m.role, content }
    })
  }

  async run(p: RunParams): Promise<TurnResult> {
    const tools: Anthropic.Beta.BetaToolUnion[] = p.tools.map((t, i) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      eager_input_streaming: true,
      ...(i === p.tools.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {})
    }))
    const build = () =>
      (this.compat
        ? {
            model: this.model,
            max_tokens: p.maxTokens ?? 16000,
            system: [{ type: 'text' as const, text: p.system, cache_control: { type: 'ephemeral' as const } }],
            messages: this.toWire(p.messages),
            tools: tools.map((t) => ({ ...t, eager_input_streaming: undefined })),
            thinking: { type: 'adaptive' },
            output_config: { effort: this.effort }
          }
        : {
            model: this.model,
            max_tokens: p.maxTokens ?? 16000,
            system: [{ type: 'text' as const, text: p.system, cache_control: { type: 'ephemeral' as const } }],
            messages: this.toWire(p.messages),
            tools,
            thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
            output_config: { effort: this.effort },
            fallbacks: 'default',
            betas: BETAS
          }) as unknown as Anthropic.Beta.MessageCreateParamsStreaming

    for (let attempt = 0; ; attempt++) {
      const body = build()
      try {
        const stream = this.client.beta.messages.stream(body, { signal: p.signal })
        if (p.onText) stream.on('text', (d) => p.onText!(d))
        const msg = await stream.finalMessage()
        return this.toResult(msg)
      } catch (err) {
        if (p.signal?.aborted) throw new ProviderError('Request cancelled.', 'unknown')
        if (!this.compat && err instanceof Anthropic.BadRequestError && /fallback|block_binding|beta|eager_input_streaming|Extra inputs/i.test(err.message)) {
          this.compat = true
          continue
        }
        // Eager tool-input streaming can surface an unparseable partial tool input; re-issue once.
        if (!(err instanceof Anthropic.APIError) && !(err instanceof ProviderError) && attempt < 1 && err instanceof SyntaxError) continue
        throw mapAnthropicError(err)
      }
    }
  }

  private toResult(msg: Anthropic.Beta.BetaMessage): TurnResult {
    const content: Block[] = []
    for (const b of msg.content) {
      if (b.type === 'text') content.push({ type: 'text', text: b.text })
      else if (b.type === 'tool_use') content.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input })
      // thinking / fallback / other blocks live only in raw
    }
    const sr = msg.stop_reason as string | null
    const stopReason: StopReason =
      sr === 'end_turn' || sr === 'stop_sequence' ? 'end' : sr === 'tool_use' ? 'tool_use' : sr === 'max_tokens' ? 'max_tokens' : sr === 'refusal' ? 'refusal' : 'other'
    return {
      message: { role: 'assistant', content, raw: { provider: this.id, content: msg.content } },
      stopReason,
      model: msg.model,
      usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens, cacheRead: msg.usage.cache_read_input_tokens ?? undefined }
    }
  }

  async ping(signal?: AbortSignal): Promise<void> {
    try {
      await this.client.models.retrieve(this.model, {}, { signal, maxRetries: 0, timeout: 15000 })
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const out: string[] = []
      for await (const m of this.client.models.list({ limit: 100 })) out.push(m.id)
      return out
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }

  async complete(p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }): Promise<string> {
    try {
      const stream = this.client.messages.stream(
        {
          model: this.utilityModel,
          max_tokens: p.maxTokens ?? 4000,
          system: p.system,
          messages: [{ role: 'user', content: p.prompt }],
          output_config: { effort: 'low' }
        } as Anthropic.MessageCreateParamsStreaming,
        { signal: p.signal }
      )
      const msg = await stream.finalMessage()
      if (msg.stop_reason === 'refusal') throw new ProviderError('The utility model declined this request.', 'refusal')
      return msg.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('')
    } catch (err) {
      throw mapAnthropicError(err)
    }
  }
}

export function mapAnthropicError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err
  if (err instanceof Anthropic.AuthenticationError) return new ProviderError('The Anthropic API key was rejected. Please check it in Settings.', 'auth')
  if (err instanceof Anthropic.PermissionDeniedError) return new ProviderError('This Anthropic key lacks permission for the selected model.', 'auth')
  if (err instanceof Anthropic.NotFoundError) return new ProviderError('The selected Claude model was not found. Check the model ID in Settings.', 'config')
  if (err instanceof Anthropic.RateLimitError) return new ProviderError('Anthropic is rate-limiting requests. Give it a moment.', 'rate_limit', true)
  if (err instanceof Anthropic.BadRequestError) return new ProviderError(`Anthropic rejected the request: ${err.message}`, 'bad_request')
  if (err instanceof Anthropic.InternalServerError) return new ProviderError('Anthropic is having trouble at the moment (server error).', 'overloaded', true)
  if (err instanceof Anthropic.APIConnectionError) return new ProviderError('I cannot reach Anthropic. The network appears to be down.', 'network', true)
  if (err instanceof Anthropic.APIError) {
    if (err.status === 529) return new ProviderError('Anthropic is overloaded right now.', 'overloaded', true)
    return new ProviderError(`Anthropic error ${err.status ?? ''}: ${err.message}`, 'unknown')
  }
  return new ProviderError(err instanceof Error ? err.message : String(err), 'unknown')
}
