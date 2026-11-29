// Fish Audio (https://docs.fish.audio): text-to-speech, the public voice library, and account credit.
import type { FishVoice } from '@shared/types'
import type { Clip, TextToSpeech } from './tts'

const API = 'https://api.fish.audio'

export class FishAudioError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'credit' | 'voice' | 'rate_limit' | 'network' | 'server' | 'bad_request',
    readonly status?: number
  ) {
    super(message)
  }
}

async function fishError(res: Response): Promise<FishAudioError> {
  let msg = ''
  try {
    const j = (await res.json()) as { message?: string; reason?: string }
    msg = [j.message, j.reason].filter(Boolean).join(': ')
  } catch {
    /* non-JSON body */
  }
  switch (res.status) {
    case 401:
    case 403:
      return new FishAudioError('The Fish Audio API key was rejected. Check it in Settings → Voice.', 'auth', res.status)
    case 402:
      return new FishAudioError('Your Fish Audio account has no API credit. Add credit at fish.audio, or choose the free “s2.1-pro-free” model.', 'credit', 402)
    case 404:
      return new FishAudioError('That Fish Audio voice was not found. Choose another voice in Settings → Voice.', 'voice', 404)
    case 429:
      return new FishAudioError('Fish Audio is rate-limiting requests.', 'rate_limit', 429)
    default:
      if (res.status >= 500) return new FishAudioError(`Fish Audio is unavailable right now (${res.status}).`, 'server', res.status)
      return new FishAudioError(`Fish Audio rejected the request (${res.status})${msg ? `: ${msg}` : ''}.`, /reference|model/i.test(msg) ? 'voice' : 'bad_request', res.status)
  }
}

/** Voices that imitate the film character or its actor are never offered or used. */
const IMPERSONATION = /\b(jarvis|j\.a\.r\.v\.i\.s|bettany|tony\s*stark|iron\s*man|marvel|mcu|avengers?)\b/i
export const isImpersonation = (v: { title: string; description?: string; tags?: string[] }) => IMPERSONATION.test([v.title, v.description ?? '', ...(v.tags ?? [])].join(' '))

export interface FishOptions {
  voiceId: string
  model: string
  latency: 'low' | 'normal' | 'balanced'
  speed: number
  volume: number
}

export const FREE_MODEL = 's2.1-pro-free'

export class FishAudioSpeech implements TextToSpeech {
  readonly id = 'fishaudio'
  /** True when a paid model hit "no credit" and this engine switched to the free model. */
  downgraded = false
  /** Time to first audio byte of the most recent request (ms). */
  lastTtfbMs: number | null = null
  constructor(
    private apiKey: string,
    private opts: FishOptions
  ) {}

  async synthesize(text: string, signal?: AbortSignal): Promise<Clip> {
    const body = {
      text,
      reference_id: this.opts.voiceId || null,
      format: 'mp3',
      mp3_bitrate: 128,
      latency: this.opts.latency,
      normalize: true,
      prosody: { speed: Math.max(0.5, Math.min(2, this.opts.speed)), volume: this.opts.volume, normalize_loudness: true }
    }
    for (let attempt = 1; ; attempt++) {
      const t0 = Date.now()
      let res: Response
      try {
        res = await fetch(`${API}/v1/tts`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', model: this.opts.model },
          body: JSON.stringify(body),
          signal: signal ?? AbortSignal.timeout(60000)
        })
      } catch (e) {
        if (signal?.aborted) throw e
        throw new FishAudioError('Cannot reach Fish Audio (network).', 'network')
      }
      if (!res.ok) {
        const err = await fishError(res)
        // Paid model without API credit: use the free developer model rather than going silent.
        if (err.kind === 'credit' && this.opts.model !== FREE_MODEL) {
          this.opts = { ...this.opts, model: FREE_MODEL }
          this.downgraded = true
          continue
        }
        if ((err.kind === 'rate_limit' || err.kind === 'server') && attempt < 4 && !signal?.aborted) {
          const ra = Number(res.headers.get('retry-after'))
          await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 500 * 2 ** attempt))
          continue
        }
        throw err
      }
      // The response is streamed (chunked transfer); collect it as it arrives.
      const reader = res.body!.getReader()
      const chunks: Uint8Array[] = []
      let first = true
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (first) {
          this.lastTtfbMs = Date.now() - t0
          first = false
        }
        chunks.push(value)
      }
      const audio = Buffer.concat(chunks)
      if (audio.length < 100) throw new FishAudioError('Fish Audio returned no audio.', 'server')
      return { audio, mime: 'audio/mpeg' }
    }
  }
}

interface ModelItem {
  _id: string
  title: string
  description?: string
  tags?: string[]
  languages?: string[]
  like_count?: number
  task_count?: number
  author?: { nickname?: string } | null
  samples?: { audio?: string }[]
}

export class FishAudioClient {
  constructor(private apiKey: string | null) {}

  private headers(): Record<string, string> {
    return this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}
  }

  /** Remaining API credit — also verifies the key without spending anything. */
  async credit(): Promise<string> {
    if (!this.apiKey) throw new FishAudioError('No Fish Audio API key is configured.', 'auth')
    let res: Response
    try {
      res = await fetch(`${API}/wallet/self/api-credit`, { headers: this.headers(), signal: AbortSignal.timeout(15000) })
    } catch {
      throw new FishAudioError('Cannot reach Fish Audio (network).', 'network')
    }
    if (!res.ok) throw await fishError(res)
    const j = (await res.json()) as { credit?: string }
    return j.credit ?? '0'
  }

  /** Search the public voice library, or list voices owned by this account. */
  async voices(opts: { query?: string; mine?: boolean; language?: string; page?: number }): Promise<{ voices: FishVoice[]; hidden: number; total: number }> {
    const q = new URLSearchParams({ page_size: '24', page_number: String(opts.page ?? 1), sort_by: opts.mine ? 'created_at' : 'score' })
    if (opts.query) q.set('title', opts.query)
    if (opts.mine) q.set('self', 'true')
    else if (opts.language !== '') q.set('language', opts.language ?? 'en')
    if (opts.mine && !this.apiKey) throw new FishAudioError('Add your Fish Audio API key to list your own voices.', 'auth')
    let res: Response
    try {
      res = await fetch(`${API}/model?${q}`, { headers: this.headers(), signal: AbortSignal.timeout(15000) })
    } catch {
      throw new FishAudioError('Cannot reach Fish Audio (network).', 'network')
    }
    if (!res.ok) throw await fishError(res)
    const j = (await res.json()) as { total: number; items: ModelItem[] }
    const allowed = j.items.filter((v) => !isImpersonation(v))
    return {
      total: j.total,
      hidden: j.items.length - allowed.length,
      voices: allowed.map((v) => ({
        id: v._id,
        title: v.title.trim(),
        description: (v.description ?? '').trim().slice(0, 200),
        languages: v.languages ?? [],
        author: v.author?.nickname ?? null,
        likes: v.like_count ?? 0,
        uses: v.task_count ?? 0,
        mine: !!opts.mine,
        sampleUrl: v.samples?.find((s) => s.audio)?.audio ?? null
      }))
    }
  }

  async voice(id: string): Promise<FishVoice | null> {
    const res = await fetch(`${API}/model/${encodeURIComponent(id)}`, { headers: this.headers(), signal: AbortSignal.timeout(15000) }).catch(() => null)
    if (!res?.ok) return null
    const v = (await res.json()) as ModelItem
    if (isImpersonation(v)) throw new FishAudioError('JARVIS will not use voices that imitate the film character or its actor. Please choose an original voice.', 'voice')
    return { id: v._id, title: v.title.trim(), description: v.description ?? '', languages: v.languages ?? [], author: v.author?.nickname ?? null, likes: v.like_count ?? 0, uses: v.task_count ?? 0, mine: false, sampleUrl: v.samples?.find((s) => s.audio)?.audio ?? null }
  }
}

/** Only Fish Audio's own sample CDN may be fetched for previews. */
export const isFishSampleUrl = (u: string) => {
  try {
    const url = new URL(u)
    if (url.protocol !== 'https:') return false
    // Fish serves samples from its own domain or its Cloudflare R2 bucket ("fish-platform-data").
    return /(^|\.)fish\.audio$/.test(url.hostname) || (/\.r2\.cloudflarestorage\.com$/.test(url.hostname) && url.pathname.startsWith('/fish-platform-data/'))
  } catch {
    return false
  }
}
