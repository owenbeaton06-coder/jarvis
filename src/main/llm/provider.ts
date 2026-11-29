// Provider-neutral conversation model. Adapters translate to/from each vendor's wire format.

export type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: string; data: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean }

export interface NeutralMessage {
  role: 'user' | 'assistant'
  content: Block[]
  /**
   * The provider's own serialization of an assistant turn (e.g. Anthropic content with
   * thinking blocks). Replayed verbatim only within the same user turn's tool loop and
   * only to the provider that produced it; never persisted.
   */
  raw?: { provider: string; content: unknown }
}

export interface ToolSpec {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other'

export interface TurnResult {
  message: NeutralMessage
  stopReason: StopReason
  model: string
  usage?: { input: number; output: number; cacheRead?: number }
}

export interface RunParams {
  system: string
  messages: NeutralMessage[]
  tools: ToolSpec[]
  signal?: AbortSignal
  onText?: (delta: string) => void
  /** Called before each automatic retry (rate limits, transient server errors). */
  onRetry?: (info: { attempt: number; delayMs: number; reason: string }) => void
  maxTokens?: number
}

export interface LLMProvider {
  readonly id: string
  readonly model: string
  /** One model call (streaming). The orchestrator owns the tool loop. */
  run(p: RunParams): Promise<TurnResult>
  /** Verify credentials and model access without generating (e.g. GET /models/{id}). */
  ping(signal?: AbortSignal): Promise<void>
  /** Models this account can use, for the settings picker. */
  listModels(): Promise<string[]>
  /** Cheap single-shot completion for summaries / extraction, on the utility model. */
  complete(p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }): Promise<string>
}

/** Errors with a message safe to show (and speak) to the user. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'rate_limit' | 'network' | 'overloaded' | 'bad_request' | 'refusal' | 'config' | 'unknown',
    readonly retryable = false
  ) {
    super(message)
  }
}

export const textOf = (m: NeutralMessage): string =>
  m.content
    .filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
