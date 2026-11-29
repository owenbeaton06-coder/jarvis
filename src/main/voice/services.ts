// Voice providers (speech synthesis + transcription) with independent, truthful status.
// A configured cloud engine is only "online" after a real request succeeds; when it can't be
// used, JARVIS falls back to the on-device engine and says so in the status.
import type { MainEvent, ServiceStatus, Settings } from '@shared/types'
import type { SecretVault } from '../secrets'
import { ElevenLabsSpeech, MacSay, OpenAISpeech, sayPcm16k, type TextToSpeech } from './tts'
import { FishAudioClient, FishAudioError, FishAudioSpeech } from './fish'
import { OpenAITranscriber, groqTranscriber, type SpeechToText } from './stt'

const TTS_LABEL: Record<string, string> = { fishaudio: 'Fish Audio', macsay: 'macOS voice', openai: 'OpenAI voice', elevenlabs: 'ElevenLabs' }
const STT_LABEL: Record<string, string> = { groq: 'Groq Whisper', local: 'On-device Whisper', openai: 'OpenAI transcription' }

const blank = (engine: string, label: string): ServiceStatus => ({ engine, label, state: 'untested', message: null, fallback: null, checkedAt: null, latencyMs: null })

/** Errors that mean "stop using this engine until the user changes something". */
function isHard(e: unknown): boolean {
  if (e instanceof FishAudioError) return e.kind === 'auth' || e.kind === 'credit' || e.kind === 'voice'
  const status = (e as { status?: number })?.status
  return status === 401 || status === 403 || status === 404
}
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const isNetwork = (e: unknown) => (e instanceof FishAudioError && e.kind === 'network') || /ECONN|ENOTFOUND|network|fetch failed|Connection error/i.test(errMsg(e))

export class VoiceServices {
  private tts: ServiceStatus
  private stt: ServiceStatus
  private ttsFp = ''
  private sttFp = ''

  constructor(
    private settings: () => Settings,
    private vault: SecretVault,
    private emit: (e: MainEvent) => void,
    private local: () => Promise<SpeechToText>,
    private log: (m: string, e?: unknown) => void
  ) {
    const v = settings().voice
    this.tts = blank(v.tts, TTS_LABEL[v.tts])
    this.stt = blank(v.stt, STT_LABEL[v.stt])
    this.sync()
  }

  status(): { tts: ServiceStatus; stt: ServiceStatus } {
    this.sync()
    return { tts: this.tts, stt: this.stt }
  }

  private publish(): void {
    this.emit({ type: 'service-status', tts: this.tts, stt: this.stt })
  }

  private missingTts(v: Settings['voice']): string | null {
    if (v.tts === 'fishaudio' && !this.vault.get('fishaudio')) return 'No Fish Audio API key is configured (Settings → Voice).'
    if (v.tts === 'openai' && !this.vault.get('openai')) return 'No OpenAI key is configured.'
    if (v.tts === 'elevenlabs' && !this.vault.get('elevenlabs')) return 'No ElevenLabs key is configured.'
    if (v.tts === 'elevenlabs' && !v.elevenVoiceId) return 'Choose an ElevenLabs voice ID.'
    return null
  }
  private missingStt(v: Settings['voice']): string | null {
    if (v.stt === 'groq' && !this.vault.get('groq')) return 'No GroqCloud API key is configured (Settings → AI Providers).'
    if (v.stt === 'openai' && !this.vault.get('openai')) return 'No OpenAI key is configured.'
    return null
  }

  /** Reset status whenever the relevant configuration or key changes. */
  private sync(): void {
    const v = this.settings().voice
    const k = (n: 'fishaudio' | 'openai' | 'elevenlabs' | 'groq') => (this.vault.get(n) ?? '').slice(-6)
    const ttsFp = [v.tts, v.fish.voiceId, v.fish.model, v.macVoice, v.openaiVoice, v.elevenVoiceId, k('fishaudio'), k('openai'), k('elevenlabs')].join('|')
    if (ttsFp !== this.ttsFp) {
      this.ttsFp = ttsFp
      const why = this.missingTts(v)
      this.tts = { ...blank(v.tts, TTS_LABEL[v.tts]), ...(why ? { state: 'unconfigured', message: why, fallback: 'macOS voice' } : v.tts === 'macsay' ? { state: 'online', message: 'On-device', checkedAt: new Date().toISOString() } : {}) }
      this.publish()
    }
    const sttFp = [v.stt, v.groqSttModel, v.whisperModel, k('groq'), k('openai')].join('|')
    if (sttFp !== this.sttFp) {
      this.sttFp = sttFp
      const why = this.missingStt(v)
      this.stt = { ...blank(v.stt, STT_LABEL[v.stt]), ...(why ? { state: 'unconfigured', message: why, fallback: 'On-device Whisper' } : v.stt === 'local' ? { state: 'online', message: `On-device (${v.whisperModel})`, checkedAt: new Date().toISOString() } : {}) }
      this.publish()
    }
  }

  // ---------------- speech synthesis ----------------

  private primaryTts(): TextToSpeech | null {
    const v = this.settings().voice
    if (this.missingTts(v)) return null
    if (v.tts === 'fishaudio') return new FishAudioSpeech(this.vault.get('fishaudio')!, v.fish)
    if (v.tts === 'openai') return new OpenAISpeech(this.vault.get('openai')!, v.openaiVoice, Math.max(0.5, Math.min(2, v.rate / 185)))
    if (v.tts === 'elevenlabs') return new ElevenLabsSpeech(this.vault.get('elevenlabs')!, v.elevenVoiceId)
    return null
  }

  private fallbackTts(): TextToSpeech {
    const v = this.settings().voice
    return new MacSay(v.macVoice || 'Daniel', v.rate)
  }

  /**
   * The engine to use right now: the configured one, unless it is unconfigured or has failed
   * with a hard error (bad key, no credit, missing voice) — then the on-device voice.
   */
  ttsEngine(): { engine: TextToSpeech; fallback: TextToSpeech | null } {
    this.sync()
    const primary = this.primaryTts()
    if (!primary || (this.tts.state === 'error' && this.tts.fallback)) return { engine: this.fallbackTts(), fallback: null }
    return { engine: primary, fallback: this.fallbackTts() }
  }

  reportTts(ok: boolean, engineId: string, info?: { latencyMs?: number | null; error?: unknown }): void {
    if (engineId === 'macsay' && this.settings().voice.tts !== 'macsay') return // fallback use says nothing about the primary
    if (ok) {
      if (this.tts.state !== 'online' || info?.latencyMs) {
        this.tts = { ...this.tts, state: 'online', message: null, fallback: null, checkedAt: new Date().toISOString(), latencyMs: info?.latencyMs ?? this.tts.latencyMs }
        this.publish()
      }
      return
    }
    const e = info?.error
    this.log(`${engineId} speech failed`, e)
    this.tts = { ...this.tts, state: isNetwork(e) ? 'offline' : 'error', message: errMsg(e), fallback: isHard(e) ? 'macOS voice' : this.tts.fallback, checkedAt: new Date().toISOString() }
    this.publish()
  }

  /** Real connection test: account credit (no cost), then the chosen voice exists and is allowed. */
  async verifyTts(): Promise<ServiceStatus> {
    this.sync()
    const v = this.settings().voice
    if (this.tts.state === 'unconfigured') return this.tts
    this.tts = { ...this.tts, state: 'testing', message: null }
    this.publish()
    const t0 = Date.now()
    try {
      if (v.tts === 'fishaudio') {
        const client = new FishAudioClient(this.vault.get('fishaudio'))
        const credit = await client.credit()
        if (v.fish.model !== 's2.1-pro-free' && Number(credit) <= 0) {
          this.tts = { ...this.tts, state: 'online', message: null, fallback: null, detail: `API credit: ${credit} — the paid model “${v.fish.model}” needs credit, so JARVIS will use the free s2.1-pro-free model`, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
          this.publish()
          return this.tts
        }
        if (v.fish.voiceId && !(await client.voice(v.fish.voiceId))) throw new FishAudioError('The selected Fish Audio voice could not be found.', 'voice')
        this.tts = { ...this.tts, state: 'online', message: null, fallback: null, detail: `API credit: ${credit}`, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
      } else {
        // Other engines have no free status endpoint: synthesize a word.
        const engine = this.primaryTts() ?? this.fallbackTts()
        await engine.synthesize('Ready.')
        this.tts = { ...this.tts, state: 'online', message: null, fallback: null, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
      }
    } catch (e) {
      this.tts = { ...this.tts, state: isNetwork(e) ? 'offline' : 'error', message: errMsg(e), fallback: 'macOS voice', checkedAt: new Date().toISOString() }
    }
    this.publish()
    return this.tts
  }

  // ---------------- transcription ----------------

  private primaryStt(): SpeechToText | null {
    const v = this.settings().voice
    if (this.missingStt(v) || v.stt === 'local') return null
    if (v.stt === 'groq') return groqTranscriber(this.vault.get('groq')!, v.groqSttModel)
    return new OpenAITranscriber(this.vault.get('openai')!)
  }

  /** Transcriber that uses the configured cloud engine and falls back to on-device Whisper. */
  transcriber(): SpeechToText {
    return {
      id: 'routed',
      transcribe: async (pcm, opts) => {
        this.sync()
        const primary = this.primaryStt()
        if (primary && !(this.stt.state === 'error' && this.stt.fallback)) {
          const t0 = Date.now()
          try {
            const text = await primary.transcribe(pcm, opts)
            if (this.stt.state !== 'online' || Date.now() - t0 < (this.stt.latencyMs ?? Infinity)) {
              this.stt = { ...this.stt, state: 'online', message: null, fallback: null, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
              this.publish()
            }
            return text
          } catch (e) {
            this.log(`${primary.id} transcription failed; using on-device Whisper`, e)
            this.stt = { ...this.stt, state: isNetwork(e) ? 'offline' : 'error', message: errMsg(e), fallback: 'On-device Whisper', checkedAt: new Date().toISOString() }
            this.publish()
          }
        }
        return (await this.local()).transcribe(pcm, opts)
      },
      release: async () => undefined
    }
  }

  /** Real test: synthesize a phrase with macOS speech and transcribe it with the configured engine. */
  async verifyStt(): Promise<ServiceStatus> {
    this.sync()
    if (this.stt.state === 'unconfigured') return this.stt
    this.stt = { ...this.stt, state: 'testing', message: null }
    this.publish()
    try {
      const pcm = await sayPcm16k('Testing speech recognition for JARVIS.')
      const engine = this.primaryStt() ?? (await this.local())
      const t0 = Date.now()
      const text = await engine.transcribe(pcm)
      if (!/testing/i.test(text)) throw new Error(`Unexpected transcript: “${text}”`)
      this.stt = { ...this.stt, state: 'online', message: null, fallback: null, detail: `Heard: “${text}”`, checkedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
    } catch (e) {
      this.stt = { ...this.stt, state: isNetwork(e) ? 'offline' : 'error', message: errMsg(e), fallback: 'On-device Whisper', checkedAt: new Date().toISOString() }
    }
    this.publish()
    return this.stt
  }
}
