// Single source of truth for "is the AI usable right now?". The UI never infers this from
// the presence of a key: a provider is only "online" after a real call has succeeded.
import type { MainEvent, ProviderStatus, Settings } from '@shared/types'
import { UNLOCK_HELP, type SecretVault } from '../secrets'
import { AnthropicProvider } from './anthropic'
import { GROQ_BASE_URL, OpenAICompatProvider } from './openaiCompat'
import { ProviderError, type LLMProvider } from './provider'

export class ProviderManager {
  private st: ProviderStatus
  private fingerprint = ''
  private inflight: Promise<ProviderStatus> | null = null

  constructor(
    private settings: () => Settings,
    private vault: SecretVault,
    private emit: (e: MainEvent) => void
  ) {
    const s = settings()
    this.st = { provider: s.provider, model: this.modelOf(s), state: 'untested', message: null, fix: null, checkedAt: null, latencyMs: null }
  }

  private modelOf(s: Settings): string {
    return s.provider === 'groq' ? s.groqModel : s.provider === 'anthropic' ? s.anthropicModel : s.provider === 'openai' ? s.openaiModel : s.customModel
  }

  private keyFor(s: Settings): string | null {
    return this.vault.get(s.provider)
  }

  /** Why the provider cannot be built, or null if it can. */
  private missing(s: Settings): string | null {
    const label = { groq: 'GroqCloud', anthropic: 'Anthropic', openai: 'OpenAI', custom: 'custom provider' }[s.provider]
    if (s.provider !== 'custom' && !this.keyFor(s)) {
      const stored = this.vault.status().find((x) => x.name === s.provider)?.configured
      return stored ? `The saved ${label} key is still here, but macOS is blocking JARVIS from unlocking it. ${UNLOCK_HELP}` : `No ${label} API key is configured.`
    }
    if (s.provider === 'custom' && !s.customBaseUrl) return 'The custom provider needs a base URL.'
    if (!this.modelOf(s)) return `Choose a ${label} model.`
    return null
  }

  /** The model key for the active provider (the setting a model change writes). */
  modelKey(): 'groqModel' | 'anthropicModel' | 'openaiModel' | 'customModel' {
    const p = this.settings().provider
    return p === 'groq' ? 'groqModel' : p === 'anthropic' ? 'anthropicModel' : p === 'openai' ? 'openaiModel' : 'customModel'
  }

  current(): { provider: string; model: string } {
    const s = this.settings()
    return { provider: s.provider, model: this.modelOf(s) }
  }

  build(): LLMProvider {
    const s = this.settings()
    const why = this.missing(s)
    if (why) throw new ProviderError(`${why} Open Settings → AI Providers to connect one.`, 'config')
    const key = this.keyFor(s)
    if (s.provider === 'groq') return new OpenAICompatProvider(key, GROQ_BASE_URL, s.groqModel, 'groq', s.groqUtilityModel)
    if (s.provider === 'anthropic') return new AnthropicProvider(key!, s.anthropicModel, s.utilityModel, effortFor(s))
    if (s.provider === 'openai') return new OpenAICompatProvider(key, 'https://api.openai.com/v1', s.openaiModel, 'openai')
    return new OpenAICompatProvider(key, s.customBaseUrl, s.customModel, 'custom')
  }

  /** The active provider with a different model (e.g. a vision-capable one). */
  buildFor(model: string): LLMProvider {
    const s = this.settings()
    const key = this.keyFor(s)
    if (s.provider === 'groq') return new OpenAICompatProvider(key, GROQ_BASE_URL, model, 'groq', s.groqUtilityModel)
    if (s.provider === 'anthropic') return new AnthropicProvider(key!, model, s.utilityModel, effortFor(s))
    if (s.provider === 'openai') return new OpenAICompatProvider(key, 'https://api.openai.com/v1', model, 'openai')
    return new OpenAICompatProvider(key, s.customBaseUrl, model, 'custom')
  }

  status(): ProviderStatus {
    this.syncConfig()
    return this.st
  }

  private set(patch: Partial<ProviderStatus>): void {
    this.st = { ...this.st, ...patch }
    this.emit({ type: 'provider-status', status: this.st })
  }

  /** Detect configuration changes (provider, model, key) and reset to the right state. */
  private syncConfig(): boolean {
    const s = this.settings()
    const key = this.keyFor(s)
    const fp = [s.provider, this.modelOf(s), s.customBaseUrl, s.groqUtilityModel, key ? key.slice(-6) + key.length : ''].join('|')
    if (fp === this.fingerprint) return false
    this.fingerprint = fp
    const why = this.missing(s)
    this.st = {
      provider: s.provider,
      model: this.modelOf(s),
      state: why ? 'unconfigured' : 'untested',
      message: why ? `${why} Open Settings → AI Providers to connect one.` : null,
      fix: why ? 'settings' : null,
      checkedAt: null,
      latencyMs: null
    }
    this.emit({ type: 'provider-status', status: this.st })
    return true
  }

  /** Re-check after settings or keys change; verifies with a real request when configured. */
  refresh(): Promise<ProviderStatus> {
    this.syncConfig()
    if (this.st.state === 'unconfigured') return Promise.resolve(this.st)
    return this.verify(false)
  }

  /**
   * Real connection test. Light mode checks credentials + model access (no tokens);
   * full mode also generates a short completion.
   */
  verify(full: boolean): Promise<ProviderStatus> {
    this.syncConfig()
    if (this.st.state === 'unconfigured') return Promise.resolve(this.st)
    if (this.inflight && !full) return this.inflight
    const run = async (): Promise<ProviderStatus> => {
      this.set({ state: 'testing', message: null, fix: null })
      const t0 = Date.now()
      try {
        const p = this.build()
        await p.ping()
        if (full) {
          const out = await p.complete({ system: 'Reply with the single word: ready', prompt: 'Status check.', maxTokens: 400 })
          if (!out.trim()) throw new ProviderError('The model returned an empty response.', 'unknown')
        }
        this.set({ state: 'online', message: null, fix: null, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 })
      } catch (err) {
        this.failed(err)
      }
      return this.st
    }
    this.inflight = run().finally(() => (this.inflight = null))
    return this.inflight
  }

  /** Feed results from real traffic so the status stays truthful between tests. */
  reportSuccess(latencyMs?: number): void {
    if (this.st.state !== 'online') this.set({ state: 'online', message: null, fix: null, checkedAt: new Date().toISOString(), latencyMs: latencyMs ?? this.st.latencyMs })
  }

  failed(err: unknown): void {
    const e = err instanceof ProviderError ? err : new ProviderError(err instanceof Error ? err.message : String(err), 'unknown')
    const state = e.kind === 'network' ? 'offline' : e.kind === 'config' && /No .* key|needs a base URL|Choose a/.test(e.message) ? 'unconfigured' : 'error'
    const fix = e.kind === 'auth' || e.kind === 'config' || e.kind === 'bad_request' ? 'settings' : 'retry'
    // Transient errors (rate limit, overload) don't mean the provider is misconfigured.
    if (e.kind === 'rate_limit' || e.kind === 'overloaded' || e.kind === 'refusal') return
    this.set({ state, message: e.message, fix, checkedAt: new Date().toISOString() })
  }

  /** Requests are refused up-front only when they cannot possibly succeed. */
  canSend(): { ok: true } | { ok: false; reason: string } {
    this.syncConfig()
    if (this.st.state === 'unconfigured' || (this.st.state === 'error' && this.st.fix === 'settings')) return { ok: false, reason: this.st.message ?? 'The AI provider is not configured.' }
    return { ok: true }
  }

  async listModels(): Promise<string[]> {
    return this.build().listModels()
  }
}

/** Mode-dependent reasoning depth: intelligence mode thinks harder, voice stays snappy. */
export function effortFor(s: Settings): Settings['effort'] {
  if (s.mode === 'intelligence') return 'high'
  if (s.mode === 'voice') return 'low'
  return s.effort
}
