// Provider diagnostics: step-by-step checks of GroqCloud (raw HTTP) and the JARVIS Voice Engine, with the
// stored credentials. Records status codes, provider error messages and timings — never keys.
import type { Settings } from '@shared/types'
import type { SecretVault } from './secrets'
import { redact } from './db/repos/activity'
import { GROQ_BASE_URL } from './llm/openaiCompat'
import { encodeWav } from './voice/stt'
import { sayPcm16k } from './voice/tts'

export interface DiagStep {
  name: string
  ok: boolean
  /** Informational check: shown, but doesn't affect the overall result. */
  info?: boolean
  status?: number // HTTP status
  ms?: number
  detail: string // non-sensitive
}

export interface ProviderDiag {
  provider: 'groq' | 'voice'
  ok: boolean
  summary: string
  config: Record<string, string | number | boolean | null>
  steps: DiagStep[]
  ranAt: string
}

export interface DiagReport {
  groq: ProviderDiag
  voice: ProviderDiag
  /** The last voice clip produced, for the renderer's playback check (not persisted). */
  voiceClip?: Uint8Array
}


/** Describe a key without revealing it. */
export function keyShape(key: string | null, prefix?: string): Record<string, string | number | boolean | null> {
  if (!key) return { keyPresent: false }
  return {
    keyPresent: true,
    keyLength: key.length,
    keyExpectedPrefix: prefix ? key.startsWith(prefix) : null,
    keyHasWhitespace: /\s/.test(key),
    keyHasQuotes: /["'`]/.test(key),
    keyNonAscii: /[^\x21-\x7e]/.test(key),
    keyLooksLikeBearer: /^bearer\s/i.test(key)
  }
}

async function http(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; ms: number; text: string; headers: Headers; body?: Uint8Array }> {
  const t0 = Date.now()
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 30000) })
  const isAudio = /audio|octet-stream/.test(res.headers.get('content-type') ?? '')
  if (isAudio && res.ok) {
    const body = new Uint8Array(await res.arrayBuffer())
    return { status: res.status, ms: Date.now() - t0, text: '', headers: res.headers, body }
  }
  return { status: res.status, ms: Date.now() - t0, text: await res.text(), headers: res.headers }
}

/** Pull the provider's own error message out of a JSON error body. */
function providerMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string; code?: string } | string; message?: string; detail?: unknown }
    const e = typeof j.error === 'string' ? j.error : j.error?.message ? `${j.error.message}${j.error.code ? ` (${j.error.code})` : ''}` : j.message ?? (j.detail ? JSON.stringify(j.detail) : '')
    return redact(String(e)).slice(0, 400)
  } catch {
    return redact(text).slice(0, 200)
  }
}

async function step(steps: DiagStep[], name: string, f: () => Promise<Omit<DiagStep, 'name'>>): Promise<DiagStep> {
  let s: DiagStep
  try {
    s = { name, ...(await f()) }
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'Timed out' : `${e.message}${(e as { cause?: { code?: string } }).cause?.code ? ` (${(e as { cause: { code: string } }).cause.code})` : ''}`) : String(e)
    s = { name, ok: false, detail: `Request failed: ${redact(msg)}` }
  }
  steps.push(s)
  return s
}

export function keySource(vault: SecretVault, name: 'groq', _env: string): { key: string | null; source: 'keychain' | 'environment' | 'none' } {
  return { key: vault.get(name), source: vault.source(name) }
}

export type ExtraCheck = [string, () => Promise<Omit<DiagStep, 'name'>>]

/** `extra`: checks of JARVIS's own code path (provider adapter), run after the raw HTTP checks. */
export async function diagnoseGroq(vault: SecretVault, s: Settings, extra?: ExtraCheck[]): Promise<ProviderDiag> {
  const { key, source } = keySource(vault, 'groq', 'GROQ_API_KEY')
  const steps: DiagStep[] = []
  const config = { baseUrl: GROQ_BASE_URL, model: s.groqModel, utilityModel: s.groqUtilityModel, sttModel: s.voice.groqSttModel, activeProvider: s.provider, keySource: source, envVarGROQ_API_KEY: !!process.env.GROQ_API_KEY, ...keyShape(key, 'gsk_') }
  const done = (summary: string): ProviderDiag => ({ provider: 'groq', ok: steps.length > 0 && steps.every((x) => x.ok || x.info), summary, config, steps, ranAt: new Date().toISOString() })
  if (!key) return done('No GroqCloud API key is stored (Settings → AI Providers) and GROQ_API_KEY is not set.')
  const auth = { Authorization: `Bearer ${key}` }

  const models = await step(steps, 'GET /models (authentication)', async () => {
    const r = await http(`${GROQ_BASE_URL}/models`, { headers: auth })
    if (r.status !== 200) return { ok: false, status: r.status, ms: r.ms, detail: providerMessage(r.text) }
    const ids = ((JSON.parse(r.text) as { data: { id: string }[] }).data ?? []).map((m) => m.id)
    const has = ids.includes(s.groqModel)
    return { ok: has, status: 200, ms: r.ms, detail: has ? `Key accepted; ${ids.length} models available; "${s.groqModel}" is available.` : `Key accepted, but model "${s.groqModel}" is not in your account's list. Available: ${ids.filter((i) => !/whisper|guard|tts/.test(i)).slice(0, 12).join(', ')}` }
  })
  if (models.status === 401 || models.status === 403) return done('GroqCloud rejected the API key.')

  if (s.groqModel.includes('/'))
    await step(steps, 'GET /models/{id} with an encoded "/" (informational)', async () => {
      const r = await http(`${GROQ_BASE_URL}/models/${encodeURIComponent(s.groqModel)}`, { headers: auth })
      return {
        ok: r.status === 200,
        info: true,
        status: r.status,
        ms: r.ms,
        detail: r.status === 200 ? 'Model lookup succeeded.' : `${providerMessage(r.text)}. This was JARVIS's old connection check (the cause of “not connected”); it now verifies via the model list instead.`
      }
    })

  let limits: Headers | null = null
  await step(steps, 'POST /chat/completions (simple completion)', async () => {
    const r = await http(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: s.groqModel, messages: [{ role: 'user', content: 'Reply with exactly: ready' }], max_completion_tokens: 256 })
    })
    if (r.status !== 200) return { ok: false, status: r.status, ms: r.ms, detail: providerMessage(r.text) }
    const j = JSON.parse(r.text) as { choices: { message: { content: string | null } }[]; usage?: { total_tokens?: number } }
    const content = j.choices[0]?.message?.content ?? ''
    limits = r.headers
    return { ok: !!content.trim(), status: 200, ms: r.ms, detail: content.trim() ? `Model replied: “${content.trim().slice(0, 60)}”` : 'Empty reply (the model may have spent its token budget on reasoning).' }
  })

  // Rate limits decide how fast JARVIS feels: each step of a tool-using turn sends several thousand
  // tokens. Groq reports the plan's per-minute limits in response headers.
  const tpm = (h: Headers | null) => Number(h?.get('x-ratelimit-limit-tokens') ?? 0)
  if (limits) {
    const t = tpm(limits)
    await step(steps, `Rate limit for ${s.groqModel} (informational)`, async () => ({
      ok: true,
      info: true,
      detail: t ? `${t.toLocaleString()} tokens per minute, ${Number(limits!.get('x-ratelimit-limit-requests') ?? 0).toLocaleString()} requests per day.${t < 20000 ? ' A tool-using turn needs about 3,000–5,000 tokens per step, so expect waits during busy conversations on this plan.' : ''}` : 'Groq did not report limits.'
    }))
    if (t && t < 20000) {
      const list = await http(`${GROQ_BASE_URL}/models`, { headers: auth }).catch(() => null)
      const ids = list?.status === 200 ? ((JSON.parse(list.text) as { data: { id: string }[] }).data ?? []).map((m) => m.id) : []
      const candidates = ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct', 'llama-3.3-70b-versatile', 'moonshotai/kimi-k2-instruct', 'openai/gpt-oss-20b'].filter((m) => ids.includes(m) && m !== s.groqModel)
      for (const m of candidates)
        await step(steps, `Rate limit for ${m} (informational)`, async () => {
          const r = await http(`${GROQ_BASE_URL}/chat/completions`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m, messages: [{ role: 'user', content: 'Reply: ok' }], max_completion_tokens: 8 }) })
          const mt = tpm(r.headers)
          return { ok: true, info: true, status: r.status, detail: r.status === 200 ? `${mt ? mt.toLocaleString() : '?'} tokens per minute on your plan.` : providerMessage(r.text) }
        })
    }
  }

  if (s.groqUtilityModel && s.groqUtilityModel !== s.groqModel)
    // Memory extraction and conversation summaries use the utility model.
    await step(steps, `POST /chat/completions (utility model ${s.groqUtilityModel})`, async () => {
      const r = await http(`${GROQ_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: s.groqUtilityModel, messages: [{ role: 'user', content: 'Reply with exactly: ready' }], max_completion_tokens: 64 })
      })
      if (r.status === 200) return { ok: true, status: 200, ms: r.ms, detail: 'Utility model replied (used for memory extraction and summaries).' }
      const list = await http(`${GROQ_BASE_URL}/models`, { headers: auth }).catch(() => null)
      const ids = list?.status === 200 ? ((JSON.parse(list.text) as { data: { id: string }[] }).data ?? []).map((m) => m.id).filter((i) => !/whisper|guard|tts|orpheus/.test(i)) : []
      return { ok: false, status: r.status, ms: r.ms, detail: `${providerMessage(r.text)}. JARVIS falls back to "${s.groqModel}" for memory work.${ids.length ? ` Available: ${ids.join(', ')}` : ''}` }
    })

  await step(steps, 'POST /chat/completions stream=true (streaming)', async () => {
    const t0 = Date.now()
    const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: s.groqModel, messages: [{ role: 'user', content: 'Count from one to five in words.' }], stream: true, max_completion_tokens: 512 }),
      signal: AbortSignal.timeout(30000)
    })
    if (res.status !== 200) return { ok: false, status: res.status, ms: Date.now() - t0, detail: providerMessage(await res.text()) }
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let chunks = 0
    let text = ''
    let firstMs: number | null = null
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      for (const line of buf.split('\n').slice(0, -1)) {
        const m = line.match(/^data: (.*)$/)
        if (!m || m[1] === '[DONE]') continue
        try {
          const d = JSON.parse(m[1]).choices?.[0]?.delta?.content
          if (d) {
            chunks++
            text += d
            firstMs ??= Date.now() - t0
          }
        } catch {
          /* partial line */
        }
      }
      buf = buf.slice(buf.lastIndexOf('\n') + 1)
    }
    return { ok: chunks > 0, status: 200, ms: Date.now() - t0, detail: chunks ? `${chunks} chunks streamed, first after ${firstMs} ms: “${text.trim().slice(0, 50)}”` : 'Stream opened but carried no text.' }
  })

  await step(steps, 'POST /chat/completions with a tool (tool calling)', async () => {
    const r = await http(`${GROQ_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: s.groqModel,
        messages: [{ role: 'user', content: 'What is the weather? Use the tool.' }],
        tools: [{ type: 'function', function: { name: 'weather_get', description: 'Get the weather', parameters: { type: 'object', properties: {} } } }],
        max_completion_tokens: 512
      })
    })
    if (r.status !== 200) return { ok: false, status: r.status, ms: r.ms, detail: providerMessage(r.text) }
    const calls = (JSON.parse(r.text) as { choices: { message: { tool_calls?: unknown[] } }[] }).choices[0]?.message?.tool_calls ?? []
    return { ok: calls.length > 0, status: 200, ms: r.ms, detail: calls.length ? 'The model called the tool correctly.' : 'The model answered without calling the tool (tool use may be unreliable on this model).' }
  })

  await step(steps, `POST /audio/transcriptions (${s.voice.groqSttModel})`, async () => {
    const pcm = await sayPcm16k('Testing speech recognition for JARVIS.')
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(encodeWav(pcm, 16000))], { type: 'audio/wav' }), 'speech.wav')
    form.append('model', s.voice.groqSttModel)
    form.append('language', 'en')
    const r = await http(`${GROQ_BASE_URL}/audio/transcriptions`, { method: 'POST', headers: auth, body: form })
    if (r.status !== 200) return { ok: false, status: r.status, ms: r.ms, detail: providerMessage(r.text) }
    const text = (JSON.parse(r.text) as { text: string }).text
    return { ok: /testing/i.test(text), status: 200, ms: r.ms, detail: `Heard: “${text.trim()}”` }
  })

  if (extra) for (const [name, f] of extra) await step(steps, name, f)

  const failed = steps.find((x) => !x.ok && !x.info)
  return done(failed ? `Failed at “${failed.name}”${failed.status ? ` (HTTP ${failed.status})` : ''}: ${failed.detail}` : 'All GroqCloud checks passed with real requests.')
}


/** The JARVIS Voice Engine, checked on this Mac with the production code path (no network). */
export async function diagnoseVoice(engine: import('./voice/engine/engine').JarvisVoiceEngine | null, s: Settings): Promise<{ diag: ProviderDiag; clip?: Uint8Array }> {
  const steps: DiagStep[] = []
  const e = s.voice.engine
  const config = { engine: 'JARVIS Voice Engine (Kokoro-82M, on-device)', identity: 'JARVIS Original Voice · British Cinematic AI', quality: e.quality, profile: e.profile, speed: e.speed, pitch: e.pitch, activeVoiceEngine: s.voice.tts }
  let clip: Uint8Array | undefined
  const done = (summary: string): { diag: ProviderDiag; clip?: Uint8Array } => ({ diag: { provider: 'voice', ok: steps.length > 0 && steps.every((x) => x.ok || x.info), summary, config, steps, ranAt: new Date().toISOString() }, clip })
  if (!engine) return done('The JARVIS Voice Engine runs in the JARVIS Mac app.')
  const installed = await step(steps, 'Model files on this Mac (sizes verified)', async () => ({ ok: engine.ready(), detail: engine.ready() ? `Installed (${e.quality === 'high' ? 'full precision' : 'compact'} model)` : 'Not installed: Settings → Voice → Install voice' }))
  if (!installed.ok) return done('The JARVIS voice model is not installed yet; JARVIS speaks with the macOS voice until it is.')
  await step(steps, 'Synthesize with the JARVIS identity (production path)', async () => {
    const t0 = Date.now()
    const c = await engine.synthesize('JARVIS voice systems online.', undefined, { profile: 'conversation' })
    clip = new Uint8Array(c.audio)
    const st = engine.stats()
    return { ok: c.audio.length > 10_000, ms: Date.now() - t0, detail: `${(c.audio.length / 1024).toFixed(1)} KB WAV · ${st.lastAudioS ?? '—'} s of speech · real-time factor ${st.lastRtf ?? '—'}${st.loadMs ? ` · model load ${st.loadMs} ms` : ''}` }
  })
  await step(steps, 'Memory', async () => ({ ok: true, info: true, detail: `JARVIS process ${engine.stats().rssMB} MB resident (model loaded: ${engine.stats().loaded ? 'yes' : 'no'})` }))
  const failed = steps.find((x) => !x.ok && !x.info)
  return done(failed ? `Failed at “${failed.name}”: ${failed.detail}` : 'The JARVIS voice was generated on this Mac with the production engine.')
}
