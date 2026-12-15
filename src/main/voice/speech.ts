// Turns streamed assistant text into an ordered sequence of synthesized clips for the renderer.
// Sentences are synthesized while earlier ones play, so speech starts after the first sentence.
import type { MainEvent } from '@shared/types'
import type { SpeechSink } from '../llm/orchestrator'
import { SentenceSplitter, speakable, type Clip, type TextToSpeech } from './tts'
import type { VoiceServices } from './services'

export class SpeechService {
  private gen = 0
  private generating = 0
  constructor(
    private services: VoiceServices,
    private emit: (e: MainEvent) => void,
    private log: (m: string, e?: unknown) => void
  ) {}

  get currentGen(): number {
    return this.gen
  }

  /** Stop all speech now (barge-in / cancel). */
  stop(): void {
    this.gen++
    this.setGenerating(-this.generating)
    this.emit({ type: 'tts-stop' })
  }

  private setGenerating(delta: number): void {
    const was = this.generating > 0
    this.generating = Math.max(0, this.generating + delta)
    if (was !== this.generating > 0) this.emit({ type: 'tts-generating', active: this.generating > 0 })
  }

  private async synth(engine: TextToSpeech, fallback: TextToSpeech | null, text: string, signal: AbortSignal, profile?: string): Promise<Clip | null> {
    this.setGenerating(1)
    try {
      const t0 = Date.now()
      const clip = await engine.synthesize(text, signal, { profile })
      this.services.reportTts(true, engine.id, { latencyMs: Date.now() - t0 })
      return clip
    } catch (e) {
      if (signal.aborted) return null
      this.services.reportTts(false, engine.id, { error: e })
      if (!fallback) return null
      // Keep talking on the on-device voice rather than going silent.
      return fallback.synthesize(text, signal).catch((e2) => (this.log('fallback speech failed', e2), null))
    } finally {
      this.setGenerating(-1)
    }
  }

  /** A speech stream; `profile` is the delivery profile (conversation, briefing, critical, casual, research). */
  sink(profile?: string): SpeechSink {
    const gen = ++this.gen
    const splitter = new SentenceSplitter()
    const controller = new AbortController()
    let seq = 0
    let chain: Promise<void> = Promise.resolve()
    let chosen: { engine: TextToSpeech; fallback: TextToSpeech | null } | null = null
    const enqueue = (sentence: string) => {
      const text = speakable(sentence)
      if (!text || !/[\p{L}\p{N}]/u.test(text)) return
      const n = seq++
      // Start synthesizing immediately (pipelined), but deliver clips strictly in order.
      chosen ??= this.services.ttsEngine()
      const pending = this.synth(chosen.engine, chosen.fallback, text, controller.signal, profile)
      chain = chain.then(async () => {
        const clip = await pending
        if (gen !== this.gen) return
        this.emit({ type: 'tts-audio', gen, seq: n, audio: clip ? new Uint8Array(clip.audio) : new Uint8Array(), mime: clip?.mime ?? 'none', text })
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

  say(text: string, profile?: string): void {
    const s = this.sink(profile)
    s.feed(text)
    s.end()
  }

  /** Play an already-encoded clip (e.g. a voice test) through the normal pipeline. */
  playClip(audio: Buffer, mime: string, text: string): void {
    const gen = ++this.gen
    this.emit({ type: 'tts-audio', gen, seq: 0, audio: new Uint8Array(audio), mime, text })
    this.emit({ type: 'tts-final', gen, count: 1 })
  }
}
