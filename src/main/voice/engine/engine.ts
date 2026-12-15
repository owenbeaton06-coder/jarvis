// JARVIS Voice Engine — the one speech-generation service every part of JARVIS uses (conversation replies,
// briefings, notifications, tests, future modules). Documented interface: synthesize(text, signal,
// { profile }) → a WAV clip in JARVIS's voice. Steps: speakable text → pronunciation (rules + custom
// entries) → British phonemes → Kokoro with the JARVIS identity blend → profile pauses → character →
// cache. One synthesis at a time (bounded memory); the model unloads after 10 idle minutes.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeWav } from '../../sonic/dsp'
import { speakable, type Clip, type TextToSpeech } from '../tts'
import { applyCharacter, blendStyles, JARVIS_VOICE, PROFILES, silence, type ProfileId } from './identity'
import { chunkPhonemes, KOKORO_RATE, KokoroModel, phonemizeBritish } from './kokoro'
import { modelFileFor, type ModelStore } from './models'
import { pronounce, type PronunciationEntry } from './pronunciation'

/** Sentences of a paragraph (keeps abbreviations like "Dr." and decimals together; packs very short ones). */
export function sentencesOf(text: string): string[] {
  const raw = text.split(/(?<=[.!?…])\s+(?=[A-Z0-9"“(\[])/)
  const out: string[] = []
  for (const r of raw) {
    const t = r.trim()
    if (!t) continue
    if (out.length && (out[out.length - 1].length < 25 || t.length < 12)) out[out.length - 1] += ` ${t}`
    else out.push(t)
  }
  return out
}

export interface VoiceEngineSettings {
  speed: number
  pitch: number
  volume: number
  quality: 'standard' | 'high'
  profile: ProfileId
  /** 0–1: how much of the subtle synthetic character to add. */
  character: number
}
export const DEFAULT_ENGINE_SETTINGS: VoiceEngineSettings = { speed: 1, pitch: 0, volume: 1, quality: 'standard', profile: 'conversation', character: JARVIS_VOICE.character.synthetic }

export interface EngineStats {
  loaded: boolean
  quality: 'standard' | 'high'
  syntheses: number
  cacheHits: number
  lastLatencyMs: number | null
  lastAudioS: number | null
  lastRtf: number | null
  loadMs: number | null
  rssMB: number
  lastError: string | null
}

export class JarvisVoiceEngine implements TextToSpeech {
  readonly id = 'jarvis'
  private model: KokoroModel | null = null
  private style: Float32Array | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private idle: ReturnType<typeof setTimeout> | null = null
  private s: Omit<EngineStats, 'loaded' | 'quality' | 'rssMB'> = { syntheses: 0, cacheHits: 0, lastLatencyMs: null, lastAudioS: null, lastRtf: null, loadMs: null, lastError: null }
  constructor(
    private d: {
      store: ModelStore
      settings: () => VoiceEngineSettings
      custom: () => PronunciationEntry[]
      cacheDir: string
      idleMs?: number
      log?: (m: string, e?: unknown) => void
    }
  ) {
    mkdirSync(d.cacheDir, { recursive: true })
  }
  /** The model files for the current quality are on disk. */
  ready(): boolean {
    return this.d.store.installed(this.d.settings().quality)
  }
  stats(): EngineStats {
    return { ...this.s, loaded: !!this.model?.loaded, quality: this.d.settings().quality, rssMB: Math.round(process.memoryUsage().rss / 1e6) }
  }
  private async ensure(): Promise<{ model: KokoroModel; style: Float32Array }> {
    const q = this.d.settings().quality
    const file = modelFileFor(q)
    if (this.model && this.model.modelFile !== file) await this.unload()
    if (!this.model) {
      if (!this.d.store.installed(q)) throw new Error('The JARVIS voice model is not installed yet (Settings → Voice → Install).')
      const t = performance.now()
      this.model = new KokoroModel(this.d.store.dir, file)
      await this.model.load()
      const r = JARVIS_VOICE.realisations.kokoro
      this.style = blendStyles(Object.fromEntries(Object.keys(r.blend).map((n) => [n, this.model!.voice(n)])), r.blend)
      this.s.loadMs = Math.round(performance.now() - t)
    }
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => void this.unload(), this.d.idleMs ?? 10 * 60_000)
    this.idle.unref?.()
    return { model: this.model, style: this.style! }
  }
  async unload(): Promise<void> {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const m = this.model
    this.model = null
    this.style = null
    await m?.release()
  }
  private key(text: string, profile: ProfileId): string {
    const s = this.d.settings()
    return createHash('sha256').update(JSON.stringify([JARVIS_VOICE.id, JARVIS_VOICE.version, s, profile, this.d.custom(), text])).digest('hex').slice(0, 32)
  }
  private cacheGet(k: string): Buffer | null {
    const f = join(this.d.cacheDir, `${k}.wav`)
    if (!existsSync(f)) return null
    const now = new Date()
    utimesSync(f, now, now)
    return readFileSync(f)
  }
  private cachePut(k: string, wav: Buffer) {
    writeFileSync(join(this.d.cacheDir, `${k}.wav`), wav)
    // Keep the cache under 48 MB (least recently used first).
    const files = readdirSync(this.d.cacheDir)
      .filter((f) => f.endsWith('.wav'))
      .map((f) => ({ f, st: statSync(join(this.d.cacheDir, f)) }))
      .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
    let total = 0
    for (const x of files) {
      total += x.st.size
      if (total > 48 * 1024 * 1024) rmSync(join(this.d.cacheDir, x.f), { force: true })
    }
  }
  /** Text → the samples JARVIS would say (no cache), for tests and the pipeline. */
  async render(text: string, profile: ProfileId, signal?: AbortSignal): Promise<Float32Array> {
    const p = PROFILES[profile] ?? PROFILES.conversation
    const s = this.d.settings()
    const { model, style } = await this.ensure()
    const speed = Math.max(0.6, Math.min(1.6, s.speed * p.speed * JARVIS_VOICE.realisations.kokoro.speed))
    const parts: Float32Array[] = []
    if (p.leadMs) parts.push(silence(p.leadMs, KOKORO_RATE))
    const paragraphs = pronounce(text, this.d.custom())
      .split(/\n{2,}|(?<=[.!?])\s*\n/)
      .map((x) => x.trim())
      .filter(Boolean)
    for (let i = 0; i < paragraphs.length; i++) {
      // Sentence by sentence: phonemise just before synthesising, so long text starts quickly and a
      // cancellation takes effect within one sentence.
      for (const sentence of sentencesOf(paragraphs[i])) {
        if (signal?.aborted) throw new Error('Cancelled')
        for (const chunk of chunkPhonemes(await phonemizeBritish(sentence))) {
          if (signal?.aborted) throw new Error('Cancelled')
          parts.push(await model.synth(chunk, style, speed))
          parts.push(silence(p.gapMs, KOKORO_RATE))
        }
      }
      if (i < paragraphs.length - 1) parts.push(silence(p.paragraphMs - p.gapMs, KOKORO_RATE))
    }
    const n = parts.reduce((t, x) => t + x.length, 0)
    const raw = new Float32Array(n)
    let o = 0
    for (const x of parts) (raw.set(x, o), (o += x.length))
    return applyCharacter(raw, KOKORO_RATE, { ...JARVIS_VOICE.character, synthetic: s.character }, { pitch: s.pitch, gainDb: p.gainDb, volume: s.volume })
  }
  /** The documented interface: text → a WAV clip in JARVIS's voice. */
  synthesize(text: string, signal?: AbortSignal, o: { profile?: ProfileId } = {}): Promise<Clip> {
    const profile = o.profile ?? this.d.settings().profile
    const clean = speakable(text)
    const run = async (): Promise<Clip> => {
      if (signal?.aborted) throw new Error('Cancelled')
      const short = clean.length <= 300
      const k = short ? this.key(clean, profile) : null
      const hit = k ? this.cacheGet(k) : null
      if (hit) {
        this.s.cacheHits++
        return { audio: hit, mime: 'audio/wav' }
      }
      const t = performance.now()
      try {
        const y = await this.render(clean, profile, signal)
        const wav = encodeWav({ sampleRate: KOKORO_RATE, channels: [y] }, 16)
        const ms = performance.now() - t
        this.s.syntheses++
        this.s.lastLatencyMs = Math.round(ms)
        this.s.lastAudioS = +(y.length / KOKORO_RATE).toFixed(2)
        this.s.lastRtf = y.length ? +(ms / 1000 / (y.length / KOKORO_RATE)).toFixed(3) : null
        this.s.lastError = null
        if (k) this.cachePut(k, wav)
        return { audio: wav, mime: 'audio/wav' }
      } catch (e) {
        this.s.lastError = e instanceof Error ? e.message : String(e)
        throw e
      }
    }
    // One synthesis at a time keeps memory bounded; queued sentences still pipeline with playback.
    const next = this.chain.then(run, run)
    this.chain = next.catch(() => undefined)
    return next
  }
}
