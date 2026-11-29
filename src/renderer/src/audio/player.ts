// Plays synthesized speech clips in order and reports playback to the main process.
import { call } from '../lib/rpc'
import { levels } from './levels'

let ctx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let gain: GainNode | null = null
let paused = false
let volume = 1
type Listener = (s: { playing: boolean; paused: boolean }) => void
const listeners = new Set<Listener>()
const notify = () => listeners.forEach((l) => l({ playing: !!current || pending.size > 0, paused }))
export const onPlaybackChange = (l: Listener) => (listeners.add(l), () => listeners.delete(l))
let current: AudioBufferSourceNode | null = null
let gen = -1
let expected: number | null = null // total clip count once known
let nextSeq = 0
let started = false
const pending = new Map<number, { buffer: AudioBuffer | null; text: string }>()
let onCaption: ((t: string) => void) | null = null

export function setCaptionListener(f: (t: string) => void): void {
  onCaption = f
}

function ensure(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext()
    analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    gain = ctx.createGain()
    gain.gain.value = volume
    // source → analyser (waveform reflects the real audio) → gain (user volume) → speakers
    analyser.connect(gain)
    gain.connect(ctx.destination)
    const data = new Float32Array(analyser.fftSize)
    const wave = new Float32Array(128)
    const tick = () => {
      if (analyser && current) {
        analyser.getFloatTimeDomainData(data)
        let s = 0
        for (let i = 0; i < data.length; i++) s += data[i] * data[i]
        levels.tts = Math.min(1, Math.sqrt(s / data.length) * 5)
        const step = data.length / 128
        for (let k = 0; k < 128; k++) wave[k] = data[Math.floor(k * step)]
        levels.ttsWave = wave
      } else {
        levels.tts *= 0.85
        for (let k = 0; k < 128; k++) wave[k] *= 0.85
      }
      requestAnimationFrame(tick)
    }
    tick()
  }
  return ctx
}

function reset(newGen: number): void {
  try {
    current?.stop()
  } catch {
    /* already stopped */
  }
  current = null
  gen = newGen
  expected = null
  nextSeq = 0
  started = false
  pending.clear()
  if (paused && ctx) void ctx.resume()
  paused = false
  notify()
}

function finish(): void {
  const g = gen
  started = false
  onCaption?.('')
  notify()
  void call('voice.playback', 'finished', g)
}

function pump(): void {
  if (current) return
  const item = pending.get(nextSeq)
  if (!item) {
    if (expected !== null && nextSeq >= expected) {
      expected = null
      finish()
    }
    return
  }
  pending.delete(nextSeq)
  nextSeq++
  if (!item.buffer) return pump() // failed clip: skip
  const c = ensure()
  const src = c.createBufferSource()
  src.buffer = item.buffer
  src.connect(analyser!)
  current = src
  if (!started) {
    started = true
    void call('voice.playback', 'started', gen)
  }
  onCaption?.(item.text)
  src.onended = () => {
    if (current === src) current = null
    pump()
  }
  src.start()
  notify()
}

// ---------- user playback controls ----------

export function pausePlayback(): void {
  if (!ctx || paused || !current) return
  paused = true
  void ctx.suspend()
  notify()
}

export function resumePlayback(): void {
  if (!ctx || !paused) return
  paused = false
  void ctx.resume()
  notify()
}

/** Skip the current sentence. */
export function skipSentence(): void {
  if (paused) resumePlayback()
  try {
    current?.stop() // onended advances the queue
  } catch {
    /* already stopped */
  }
}

export function setVolume(v: number): void {
  volume = Math.max(0, Math.min(1, v))
  if (gain) gain.gain.value = volume
}
export const getVolume = () => volume

export async function enqueueClip(g: number, seq: number, audio: Uint8Array, mime: string, text: string): Promise<void> {
  if (g < gen) return
  if (g > gen) reset(g)
  let buffer: AudioBuffer | null = null
  if (mime !== 'none' && audio.byteLength) {
    try {
      const c = ensure()
      if (c.state === 'suspended') await c.resume()
      buffer = await c.decodeAudioData(audio.slice().buffer as ArrayBuffer)
    } catch {
      buffer = null
    }
  }
  if (g !== gen) return
  pending.set(seq, { buffer, text })
  pump()
}

export function markFinal(g: number, count: number): void {
  if (g < gen) return
  if (g > gen) reset(g)
  expected = count
  if (count === 0 || (!current && nextSeq >= count)) {
    expected = null
    finish()
  } else pump()
}

export function stopPlayback(): void {
  reset(gen + 1)
  levels.tts = 0
  onCaption?.('')
}
