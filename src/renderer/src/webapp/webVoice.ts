// Voice on the website: tap the core, speak, and JARVIS answers aloud. The browser records only
// while listening (the microphone indicator is on only then), stops when you pause, sends the clip
// to your workspace for transcription (Whisper on Groq), and speaks replies with a British voice
// from the browser's own speech engine. Tapping the core while JARVIS speaks interrupts it.
import type { MainEvent } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { send, toast, useStore } from '../state/store'

const SPEAK_KEY = 'jarvis.web.speakReplies'
const SILENCE_MS = 1300
const MAX_MS = 60_000
const set = useStore.setState
const get = useStore.getState

let recorder: MediaRecorder | null = null
let stream: MediaStream | null = null
let audioCtx: AudioContext | null = null
let stopTimer: number | null = null
let awaitingReply = false
let discard = false
let starting = false
/** What the recording indicator shows: when it began and how loud you are (0..1). */
export const meter = { since: 0, level: 0 }

/** iOS only lets a page speak or use audio after a tap, so both are opened inside the tap itself. */
let primed = false
function prime(): void {
  if (!primed && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    speechSynthesis.speak(u)
    primed = true
  }
  audioCtx ??= new AudioContext()
  void audioCtx.resume().catch(() => undefined)
}

export function speakRepliesEnabled(): boolean {
  try {
    return localStorage.getItem(SPEAK_KEY) === '1'
  } catch {
    return false
  }
}
export function setSpeakReplies(on: boolean): void {
  try {
    localStorage.setItem(SPEAK_KEY, on ? '1' : '0')
  } catch {
    /* private mode */
  }
  if (!on) stopSpeaking()
}

export const listening = () => !!recorder

/** The core's tap: interrupt speech, start listening, or finish listening early. */
export async function tapCore(): Promise<void> {
  if (get().assistant === 'speaking') return stopSpeaking()
  if (recorder) return void recorder.stop()
  if (starting) return
  starting = true
  prime()
  await startListening().finally(() => (starting = false))
}

/** Stop recording and throw the clip away. */
export function cancelListening(): void {
  if (!recorder) return
  discard = true
  recorder.stop()
}

/** Home Screen apps have no site-settings button, so say where the switch is. */
const blockedHelp = () =>
  /iPhone|iPad/.test(navigator.userAgent)
    ? 'Microphone access is off for JARVIS. Turn it on in iPhone Settings → Apps → Safari → Microphone (or close JARVIS and open it again to be asked).'
    : 'Microphone access was blocked. Allow it in your browser’s site settings to talk to JARVIS.'

async function startListening(): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) return toast('This browser cannot record audio. Type instead, or use the Mac app.', 'warn')
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (e) {
    releaseMic()
    return toast(e instanceof DOMException && e.name === 'NotAllowedError' ? blockedHelp() : `Microphone unavailable: ${errText(e)}`, 'warn')
  }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
  // A phone call or another app can take the microphone away: finish with what was heard.
  stream.getAudioTracks()[0]?.addEventListener('ended', () => recorder?.state === 'recording' && recorder.stop())
  discard = false
  meter.since = Date.now()
  meter.level = 0
  const chunks: Blob[] = []
  recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  recorder.onstop = () => (discard ? (releaseMic(), set({ assistant: 'idle' })) : void finish(new Blob(chunks, { type: recorder?.mimeType || mime || 'audio/webm' })))
  recorder.start(250)
  set({ assistant: 'listening', voice: { ...get().voice, micOn: true }, transcript: '', caption: '' })
  watchSilence(stream)
  stopTimer = window.setTimeout(() => recorder?.stop(), MAX_MS)
}

/** End the recording after a pause in speech (only once you have started talking). */
function watchSilence(s: MediaStream): void {
  audioCtx ??= new AudioContext()
  const analyser = audioCtx.createAnalyser()
  analyser.fftSize = 1024
  audioCtx.createMediaStreamSource(s).connect(analyser)
  const buf = new Float32Array(analyser.fftSize)
  let heard = false
  let quietSince = performance.now()
  const started = performance.now()
  const tick = () => {
    if (!recorder || recorder.state !== 'recording') return
    analyser.getFloatTimeDomainData(buf)
    let sum = 0
    for (const v of buf) sum += v * v
    const rms = Math.sqrt(sum / buf.length)
    meter.level = Math.min(1, rms * 8)
    const now = performance.now()
    if (rms > 0.02) ((heard = true), (quietSince = now))
    if (heard && now - quietSince > SILENCE_MS) return void recorder.stop()
    if (!heard && now - started > 8000) return void recorder.stop() // nothing said
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function releaseMic(): void {
  if (stopTimer) clearTimeout(stopTimer)
  stream?.getTracks().forEach((t) => t.stop())
  void audioCtx?.close().catch(() => undefined)
  stream = null
  audioCtx = null
  recorder = null
  meter.since = 0
  meter.level = 0
  set({ voice: { ...get().voice, micOn: false } })
}

async function finish(clip: Blob): Promise<void> {
  releaseMic()
  if (clip.size < 2000) return set({ assistant: 'idle' })
  set({ assistant: 'processing', activity: 'Transcribing' })
  try {
    const b64 = await new Promise<string>((res, rej) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result).split(',')[1] ?? '')
      r.onerror = () => rej(r.error)
      r.readAsDataURL(clip)
    })
    const { text } = await call('voice.transcribe', b64, clip.type)
    if (!text) {
      set({ assistant: 'idle', activity: null })
      return toast('I didn’t catch that. Try again.', 'info')
    }
    set({ transcript: text })
    awaitingReply = true
    if (!(await send(text, { voice: true }))) awaitingReply = false
  } catch (e) {
    set({ assistant: 'idle', activity: null })
    toast(errText(e), 'error')
  }
}

// ---------------- speaking ----------------

function britishVoice(): SpeechSynthesisVoice | null {
  const voices = speechSynthesis.getVoices()
  const pref = ['Daniel', 'Google UK English Male', 'Arthur', 'Oliver', 'Microsoft Ryan', 'Microsoft George']
  return pref.map((n) => voices.find((v) => v.name.startsWith(n))).find(Boolean) ?? voices.find((v) => v.lang === 'en-GB') ?? voices.find((v) => v.lang.startsWith('en')) ?? null
}

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/\[(\d+)\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>|]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export function speak(text: string): void {
  const say = plain(text)
  if (!say || !('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  const sentences = say.match(/[^.!?]+[.!?]+["”’)]*|\S[^.!?]*$/g) ?? [say]
  const voice = britishVoice()
  sentences.forEach((s, i) => {
    const u = new SpeechSynthesisUtterance(s.trim())
    if (voice) u.voice = voice
    u.lang = voice?.lang ?? 'en-GB'
    u.rate = 1.02
    u.onstart = () => set({ assistant: 'speaking', caption: s.trim() })
    if (i === sentences.length - 1) u.onend = u.onerror = () => set({ assistant: 'idle', caption: '' })
    speechSynthesis.speak(u)
  })
}

export function stopSpeaking(): void {
  if ('speechSynthesis' in window) speechSynthesis.cancel()
  if (get().assistant === 'speaking') set({ assistant: 'idle', caption: '' })
}

/** Speak replies to voice requests (and typed ones too, if "Speak replies" is on). */
export function startWebVoice(): () => void {
  if ('speechSynthesis' in window) speechSynthesis.getVoices() // loads the voice list
  // iOS stops the microphone and speech when the app goes to the background. Never record unseen, and
  // never look as if JARVIS is still talking when it was cut off.
  const hidden = () => {
    if (!document.hidden) return
    if (recorder) {
      cancelListening()
      toast('Recording stopped because you left the app.', 'info')
    }
    if (/iPhone|iPad/.test(navigator.userAgent)) stopSpeaking()
  }
  document.addEventListener('visibilitychange', hidden)
  const off = window.jarvis.on((e: MainEvent) => {
    if (e.type === 'chat-done' && e.message.text && (awaitingReply || speakRepliesEnabled())) {
      awaitingReply = false
      // The workspace reports "idle" when the text is complete; speaking starts right after.
      setTimeout(() => speak(e.message.text), 50)
    }
    if (e.type === 'chat-error') awaitingReply = false
    if (e.type === 'chat-user') stopSpeaking()
  })
  return () => {
    off()
    document.removeEventListener('visibilitychange', hidden)
  }
}
