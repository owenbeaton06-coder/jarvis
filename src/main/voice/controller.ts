// Voice conversation state machine. All timing uses the audio clock (samples received),
// which keeps behaviour deterministic and testable with recorded audio.
//
//  standby ──wake(score≥θ)──► capturing ──end of speech──► transcribing ──► orchestrator
//     ▲   (Whisper verifies "Jarvis" in parallel; a failed check silently returns to standby)
//     │                              │ bare "Hey JARVIS": greet, then capture the command
//     └──── follow-up window after JARVIS speaks (continuous mode) ◄── speaking ──┘
//  Barge-in: wake word or push-to-talk while JARVIS speaks stops playback immediately.
import type { MainEvent, Settings } from '@shared/types'
import type { WakeWordDetector } from './wakeWord'
import type { SpeechToText, Vad } from './stt'
import { heardWakeWord, stripWakePhrase } from './stt'

const SR = 16000
const sec = (s: number) => Math.round(s * SR)

export type VoiceMode = 'off' | 'standby' | 'capturing' | 'transcribing' | 'responding'

export interface VoiceHost {
  settings(): Settings
  emit(e: MainEvent): void
  /** Hand a finished utterance to the assistant. */
  submit(text: string): void
  /** Speak a short line (greeting / acknowledgement) outside of a model turn. */
  say(text: string): void
  stopSpeaking(): void
  cancelTurn(): void
  /** Returns true if the utterance was consumed as an approval answer. */
  tryApproval(text: string): boolean
  log?(msg: string, err?: unknown): void
}

interface Capture {
  audio: Int16Array[]
  samples: number
  speechSamples: number
  silenceRun: number
  started: boolean
  startedAt: number
  noSpeechTimeout: number
  reason: 'wake' | 'ptt' | 'followup' | 'after-greeting'
  verified: Promise<boolean> | null
  manualEnd: boolean
}

export class VoiceController {
  mode: VoiceMode = 'off'
  private clock = 0
  private ring: Int16Array = new Int16Array(sec(3))
  private ringPos = 0
  private ringFilled = 0
  private cap: Capture | null = null
  private queue: Promise<void> = Promise.resolve()
  private speaking = false
  private followUpArmed = false
  private levelAcc = 0
  private levelN = 0
  stats = { wakes: 0, rejectedWakes: 0, utterances: 0 }

  constructor(
    private host: VoiceHost,
    private wake: WakeWordDetector | null,
    private vad: Vad,
    private stt: SpeechToText,
    /** On-device transcriber used to verify the wake phrase (defaults to stt). */
    private verifier: SpeechToText = stt
  ) {}

  start(): void {
    if (this.mode === 'off') this.mode = 'standby'
  }

  stop(): void {
    this.mode = 'off'
    this.cap = null
    this.host.emit({ type: 'assistant-state', state: this.speaking ? 'speaking' : 'idle' })
  }

  /** Feed microphone PCM (16 kHz mono int16). Calls are serialized. */
  push(pcm: Int16Array): Promise<void> {
    this.queue = this.queue.then(() => this.process(pcm)).catch((e) => this.host.log?.('voice processing error', e))
    return this.queue
  }

  idle(): Promise<void> {
    return this.queue
  }

  // ---- playback notifications from the renderer ----

  playbackStarted(): void {
    this.speaking = true
    if (this.mode !== 'capturing') this.host.emit({ type: 'assistant-state', state: 'speaking' })
  }

  playbackFinished(): void {
    this.speaking = false
    if (this.mode === 'off') return this.host.emit({ type: 'assistant-state', state: 'idle' })
    if (this.pendingAfterGreeting) {
      this.pendingAfterGreeting = false
      this.beginCapture('after-greeting', sec(7))
      return
    }
    const st = this.host.settings()
    if (this.mode === 'responding' && (st.voice.continuous || st.mode === 'voice') && this.followUpArmed) {
      this.followUpArmed = false
      this.beginCapture('followup', sec(5))
      return
    }
    if (this.mode === 'responding') this.mode = 'standby'
    if (this.mode === 'standby') this.host.emit({ type: 'assistant-state', state: 'idle' })
  }

  /** The assistant finished a turn that did not produce speech. */
  turnEndedSilently(): void {
    if (this.mode === 'responding') {
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
    }
  }

  private pendingAfterGreeting = false

  pushToTalk(active: boolean): void {
    if (this.mode === 'off') this.mode = 'standby'
    if (active) {
      this.bargeIn()
      this.beginCapture('ptt', sec(8))
    } else if (this.cap) {
      this.cap.manualEnd = true
    }
  }

  private bargeIn(): void {
    if (this.speaking) {
      this.host.stopSpeaking()
      this.speaking = false
    }
    this.pendingAfterGreeting = false
    this.followUpArmed = false
  }

  private beginCapture(reason: Capture['reason'], noSpeechTimeout: number, preroll?: Int16Array, verified: Promise<boolean> | null = null): void {
    this.cap = {
      audio: preroll ? [preroll] : [],
      samples: preroll?.length ?? 0,
      speechSamples: 0,
      silenceRun: 0,
      started: false,
      startedAt: this.clock,
      noSpeechTimeout,
      reason,
      verified,
      manualEnd: false
    }
    this.mode = 'capturing'
    void this.vad.reset()
    this.host.emit({ type: 'assistant-state', state: 'listening' })
  }

  private remember(pcm: Int16Array): void {
    for (let i = 0; i < pcm.length; i++) {
      this.ring[this.ringPos] = pcm[i]
      this.ringPos = (this.ringPos + 1) % this.ring.length
    }
    this.ringFilled = Math.min(this.ring.length, this.ringFilled + pcm.length)
  }

  private recent(samples: number): Int16Array {
    const n = Math.min(samples, this.ringFilled)
    const out = new Int16Array(n)
    const start = (this.ringPos - n + this.ring.length) % this.ring.length
    for (let i = 0; i < n; i++) out[i] = this.ring[(start + i) % this.ring.length]
    return out
  }

  private emitLevel(pcm: Int16Array): void {
    let sum = 0
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i]
    this.levelAcc += sum
    this.levelN += pcm.length
    if (this.levelN >= 1280) {
      const rms = Math.sqrt(this.levelAcc / this.levelN) / 32768
      this.host.emit({ type: 'voice-level', level: Math.min(1, rms * 6) })
      this.levelAcc = 0
      this.levelN = 0
    }
  }

  private async process(pcm: Int16Array): Promise<void> {
    if (this.mode === 'off') return
    this.clock += pcm.length
    this.remember(pcm)
    this.emitLevel(pcm)
    const s = this.host.settings().voice

    // Wake detection runs in standby, while responding/speaking (barge-in), but not while capturing.
    if (this.wake && s.wakeWordEnabled && this.mode !== 'capturing' && this.mode !== 'transcribing') {
      const r = await this.wake.detect(pcm, s.wakeThreshold)
      if (r.detected) {
        this.stats.wakes++
        this.host.emit({ type: 'wake', score: r.score })
        const wakeAudio = this.recent(sec(2))
        const verified = this.verifier.transcribe(wakeAudio).then(heardWakeWord, () => true)
        const wasBusy = this.mode === 'responding' || this.speaking
        this.bargeIn()
        if (wasBusy) this.host.cancelTurn()
        // keep the wake phrase audio so "Hey JARVIS, <command>" in one breath is transcribed whole
        this.beginCapture('wake', sec(1.4), this.recent(sec(1.6)), verified)
        return
      }
    }

    if (this.mode !== 'capturing' || !this.cap) return
    const c = this.cap
    c.audio.push(pcm)
    c.samples += pcm.length
    const probs = await this.vad.push(pcm)
    const hop = this.vad.hopSamples
    for (const p of probs) {
      if (p >= 0.5) {
        c.speechSamples += hop
        c.silenceRun = 0
        if (c.speechSamples >= hop * 4) c.started = true
      } else if (p < 0.35) c.silenceRun += hop
    }
    const elapsed = this.clock - c.startedAt
    const ended = c.manualEnd || (c.started && c.silenceRun >= sec(0.8)) || elapsed >= sec(20)
    const timedOut = !c.started && !c.manualEnd && elapsed >= c.noSpeechTimeout
    if (!ended && !timedOut) return

    this.cap = null
    if (c.verified && !(await c.verified)) {
      this.stats.rejectedWakes++
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: this.speaking ? 'speaking' : 'idle' })
      return
    }
    if (timedOut && c.reason !== 'wake') {
      // nothing said after a greeting / follow-up window: go back to waiting for the wake word
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
      return
    }
    await this.finishUtterance(c, timedOut)
  }

  private async finishUtterance(c: Capture, noFollowingSpeech: boolean): Promise<void> {
    this.mode = 'transcribing'
    this.host.emit({ type: 'assistant-state', state: 'processing' })
    const audio = new Int16Array(c.samples)
    let o = 0
    for (const a of c.audio) {
      audio.set(a, o)
      o += a.length
    }
    let text = ''
    try {
      text = await this.stt.transcribe(audio, { prompt: 'Hey JARVIS.' })
    } catch (e) {
      this.host.emit({ type: 'voice-error', error: `Speech recognition failed: ${e instanceof Error ? e.message : String(e)}` })
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
      return
    }
    const command = c.reason === 'wake' ? stripWakePhrase(text) : text.trim()
    this.host.emit({ type: 'voice-transcript', text: command, final: true })

    if (!command || /^[\s.,!?]*$/.test(command) || (noFollowingSpeech && c.reason === 'wake' && command.split(/\s+/).length <= 1)) {
      // A bare "Hey JARVIS": acknowledge, then listen for the actual request.
      if (c.reason === 'wake') {
        this.mode = 'responding'
        this.pendingAfterGreeting = true
        this.host.say(greeting(new Date()))
        return
      }
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
      return
    }
    this.stats.utterances++
    if (this.host.tryApproval(command)) {
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
      return
    }
    if (/^(stop|cancel|never ?mind|be quiet|shut up|that'?s all|nothing)[.!]*$/i.test(command)) {
      this.host.cancelTurn()
      this.mode = 'standby'
      this.host.emit({ type: 'assistant-state', state: 'idle' })
      return
    }
    this.mode = 'responding'
    this.followUpArmed = true
    this.host.submit(command)
  }
}

export function greeting(now: Date): string {
  const h = now.getHours()
  const part = h < 5 ? 'evening' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'
  return h < 5 ? 'Burning the midnight oil, I see. How may I assist you?' : `Good ${part}. How may I assist you?`
}

const YES = /^(yes|yeah|yep|yup|sure|ok(ay)?|do it|go ahead|approve[d]?|confirm(ed)?|proceed|affirmative|please do)\b/i
const NO = /^(no|nope|don'?t|do not|cancel|deny|denied|stop|negative|abort|never ?mind)\b/i
export function parseYesNo(text: string): boolean | null {
  const t = text.trim().replace(/^(jarvis[, ]+)/i, '')
  if (YES.test(t)) return true
  if (NO.test(t)) return false
  return null
}
