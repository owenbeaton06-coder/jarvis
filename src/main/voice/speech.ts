// Turns streamed assistant text into an ordered sequence of synthesized clips for the renderer.
import type { MainEvent, Settings } from '@shared/types'
import type { SecretVault } from '../secrets'
import type { SpeechSink } from '../llm/orchestrator'
import { ElevenLabsSpeech, MacSay, OpenAISpeech, SentenceSplitter, speakable, type TextToSpeech } from './tts'

export class SpeechService {
  private gen = 0
  constructor(
    private settings: () => Settings,
    private vault: SecretVault,
    private emit: (e: MainEvent) => void,
    private log: (m: string, e?: unknown) => void
  ) {}

  private engine(): TextToSpeech {
    const v = this.settings().voice
    if (v.tts === 'openai') {
      const key = this.vault.get('openai')
      if (key) return new OpenAISpeech(key, v.openaiVoice, Math.max(0.5, Math.min(2, v.rate / 185)))
    }
    if (v.tts === 'elevenlabs') {
      const key = this.vault.get('elevenlabs')
      if (key) return new ElevenLabsSpeech(key, v.elevenVoiceId)
    }
    return new MacSay(v.macVoice || 'Daniel', v.rate)
  }

  get currentGen(): number {
    return this.gen
  }

  /** Stop all speech now (barge-in / cancel). */
  stop(): void {
    this.gen++
    this.emit({ type: 'tts-stop' })
  }

  sink(): SpeechSink {
    const gen = ++this.gen
    const splitter = new SentenceSplitter()
    const controller = new AbortController()
    let seq = 0
    let chain: Promise<void> = Promise.resolve()
    let engine: TextToSpeech | null = null
    let fellBack = false
    const enqueue = (sentence: string) => {
      const text = speakable(sentence)
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return
      const n = seq++
      chain = chain.then(async () => {
        if (gen !== this.gen) return
        engine ??= this.engine()
        try {
          const clip = await engine.synthesize(text, controller.signal)
          if (gen === this.gen) this.emit({ type: 'tts-audio', gen, seq: n, audio: new Uint8Array(clip.audio), mime: clip.mime, text })
        } catch (e) {
          if (gen !== this.gen) return
          this.log('speech synthesis failed', e)
          if (!fellBack && engine.id !== 'macsay') {
            // A cloud voice failed (key/quota/network): fall back to the on-device voice once.
            fellBack = true
            this.emit({ type: 'toast', level: 'warn', text: `${engine.id} voice failed; using the macOS voice instead.` })
            const v = this.settings().voice
            engine = new MacSay(v.macVoice || 'Daniel', v.rate)
            const clip = await engine.synthesize(text, controller.signal).catch(() => null)
            if (clip && gen === this.gen) this.emit({ type: 'tts-audio', gen, seq: n, audio: new Uint8Array(clip.audio), mime: clip.mime, text })
            else this.emit({ type: 'tts-audio', gen, seq: n, audio: new Uint8Array(), mime: 'none', text })
          } else this.emit({ type: 'tts-audio', gen, seq: n, audio: new Uint8Array(), mime: 'none', text })
        }
      })
    }
    return {
      begin: () => undefined,
      feed: (delta) => splitter.push(delta).forEach(enqueue),
      end: () => {
        splitter.flush().forEach(enqueue)
        chain = chain.then(() => {
          if (gen === this.gen) this.emit({ type: 'tts-final', gen, count: seq })
        })
      },
      cancel: () => {
        controller.abort()
        if (gen === this.gen) this.stop()
      }
    }
  }

  say(text: string): void {
    const s = this.sink()
    s.feed(text)
    s.end()
  }
}
