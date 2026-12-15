// SONIC INTELLIGENCE — the heavy operations, written so they run in a worker thread (cancelled by
// terminating the worker) or inline (tests; cancelled cooperatively). Inputs and outputs are plain data:
// WAV bytes in, WAV bytes and JSON out.
import { midiToFreq } from '@shared/sonicTheory'
import { analyze, visuals, type Analysis } from './analysis'
import type { CompositionDoc } from './compose'
import { biquad, biquadResponse, convolve, decodeWav, encodeWav, filter, fromSpectrum, istft, mixdown, peak, resample, spectrum, stft, timeStretch, pitchShift, type Audio, type FilterType } from './dsp'
import { renderMix, type MixReport } from './mixer'
import { additive, adsr, extractCycle, fm, granular, osc, resynthesize, wavetable, type Source } from './synth'

export type OpName = 'analyze' | 'render' | 'lab'
export interface RenderPayload {
  doc: CompositionDoc
  source: { wav: Uint8Array; f0: number | null } | null
  stems?: boolean
  bars?: [number, number] | null
  bits?: 16 | 24
}
export interface RenderResult {
  wav: Uint8Array
  stems: Record<string, Uint8Array>
  report: MixReport
  visual: Analysis['visual']
}
export type LabKind = 'fft-roundtrip' | 'stft-roundtrip' | 'phase-scramble' | 'additive-resynthesis' | 'filter' | 'convolve-room' | 'resample' | 'time-stretch' | 'pitch-shift' | 'synth'
export interface LabPayload {
  wav: Uint8Array
  kind: LabKind
  params: Record<string, number | string>
}
export interface LabResult {
  wav: Uint8Array
  explain: string[]
  metrics: Record<string, number | string>
  visual: Analysis['visual']
  curve?: { f: number; db: number }[]
}

const MAX_LAB_SECONDS = 30
const u8 = (b: Buffer) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
const buf = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength)
const mono = (x: Float32Array, sr: number): Audio => ({ sampleRate: sr, channels: [x] })
const normalise = (x: Float32Array, to = 0.89) => {
  const p = peak(x)
  if (p > to) for (let i = 0; i < x.length; i++) x[i] *= to / p
  return x
}
/** Root-mean-square difference between two signals relative to the first (in dB; −∞ = identical). */
export function errorDb(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let e = 0
  let s = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    e += (a[i] - b[i]) ** 2
    s += a[i] ** 2
  }
  return 10 * Math.log10((e + 1e-30) / (s + 1e-30))
}

export function runAnalyze(wav: Uint8Array): Analysis {
  return analyze(decodeWav(buf(wav)))
}

export function runRender(p: RenderPayload, progress: (p: number, step: string) => void, cancelled: () => boolean): RenderResult {
  let source: Source | null = null
  if (p.source) {
    const a = decodeWav(buf(p.source.wav))
    source = { x: mixdown(a), sampleRate: a.sampleRate, f0: p.source.f0 }
  }
  const r = renderMix(p.doc, { source, stems: !!p.stems, bars: p.bars ?? null, progress, cancelled })
  const stems: Record<string, Uint8Array> = {}
  for (const [id, a] of Object.entries(r.stems)) stems[id] = u8(encodeWav(a, p.bits ?? 16))
  return { wav: u8(encodeWav(r.master, p.bits ?? 16)), stems, report: r.report, visual: visuals(r.master) }
}

/** The Sound Laboratory: each experiment returns the processed sound and an explanation of the mathematics. */
export function runLab(p: LabPayload): LabResult {
  const a = decodeWav(buf(p.wav))
  const sr = a.sampleRate
  let x = mixdown(a)
  if (x.length > MAX_LAB_SECONDS * sr) x = x.slice(0, MAX_LAB_SECONDS * sr)
  const num = (k: string, d: number) => (typeof p.params[k] === 'number' && Number.isFinite(p.params[k] as number) ? (p.params[k] as number) : d)
  const explain: string[] = []
  const metrics: Record<string, number | string> = {}
  let y: Float32Array
  let curve: LabResult['curve']
  switch (p.kind) {
    case 'fft-roundtrip': {
      const s = spectrum(x)
      const z = fromSpectrum(s.mag, s.phase, s.size)
      y = Float32Array.from(z.subarray(0, x.length))
      metrics.fftSize = s.size
      metrics.errorDb = Math.round(errorDb(x, y) * 10) / 10
      explain.push(`One FFT of ${s.size} points turned ${x.length} samples into ${s.size / 2 + 1} complex frequency bins: a magnitude (how much of each frequency) and a phase (where in its cycle it starts).`)
      explain.push(`The inverse FFT rebuilt the waveform from those numbers alone. Reconstruction error ${metrics.errorDb} dB relative to the signal — floating-point rounding only: the transform is exactly invertible.`)
      break
    }
    case 'stft-roundtrip': {
      const size = num('size', 2048)
      const s = stft(x, size, size / 4)
      y = istft(s, x.length)
      metrics.frames = s.frames.length
      metrics.errorDb = Math.round(errorDb(x, y) * 10) / 10
      explain.push(`The short-time Fourier transform cut the sound into ${s.frames.length} overlapping Hann-windowed frames of ${size} samples (${((size / sr) * 1000).toFixed(0)} ms), hop ${size / 4}, and took an FFT of each: frequency content over time.`)
      explain.push(`Weighted overlap-add of the inverse frames restored the sound with ${metrics.errorDb} dB error: time–frequency processing loses nothing until you change the frames.`)
      break
    }
    case 'phase-scramble': {
      const s = spectrum(x)
      let seed = 12345
      const ph = s.phase.map((v, k) => {
        if (k === 0 || k === s.size / 2) return v
        seed = (seed * 1103515245 + 12345) >>> 0
        return (seed / 4294967296) * 2 * Math.PI - Math.PI
      })
      y = normalise(Float32Array.from(fromSpectrum(s.mag, ph, s.size).subarray(0, x.length)))
      metrics.errorDb = Math.round(errorDb(x, y) * 10) / 10
      explain.push('Same magnitude spectrum, random phases: every frequency is present at the same strength, but the timing relationships between them are destroyed.')
      explain.push('Attacks and rhythm smear into a wash — phase carries the "when"; magnitude carries the "what".')
      break
    }
    case 'additive-resynthesis': {
      const an = analyze(mono(x, sr))
      const parts = an.spectrum.partials.slice(0, num('partials', 16))
      y = normalise(resynthesize(parts.map((q) => ({ freq: q.freq, db: q.db })), x.length / sr, sr, an.time.envelope))
      const target = peak(x)
      if (peak(y) > 0) for (let i = 0; i < y.length; i++) y[i] *= target / Math.max(peak(y), 1e-9)
      const b = analyze(mono(y, sr))
      metrics.partials = parts.length
      metrics.originalCentroid = Math.round(an.spectrum.centroid)
      metrics.rebuiltCentroid = Math.round(b.spectrum.centroid)
      metrics.originalF0 = an.pitch.f0 ? Math.round(an.pitch.f0 * 10) / 10 : '—'
      metrics.rebuiltF0 = b.pitch.f0 ? Math.round(b.pitch.f0 * 10) / 10 : '—'
      explain.push(`Additive resynthesis: the ${parts.length} strongest measured partials (${parts.slice(0, 5).map((q) => `${q.freq.toFixed(0)} Hz`).join(', ')}${parts.length > 5 ? ', …' : ''}) were summed as sine waves under the measured envelope (attack ${(an.time.envelope.attack * 1000).toFixed(0)} ms, release ${(an.time.envelope.release * 1000).toFixed(0)} ms).`)
      explain.push(`Pitch ${metrics.originalF0} → ${metrics.rebuiltF0} Hz; spectral centroid ${metrics.originalCentroid} → ${metrics.rebuiltCentroid} Hz. What is lost: noise, the evolution of partials over time, and phase — so tonal sounds rebuild well, noisy ones do not.`)
      break
    }
    case 'filter': {
      const type = (String(p.params.type ?? 'lowpass') as FilterType)
      const freq = Math.max(20, Math.min(sr / 2 - 100, num('freq', 1000)))
      const q = Math.max(0.1, Math.min(20, num('q', Math.SQRT1_2)))
      const g = Math.max(-24, Math.min(24, num('gain', 6)))
      const c = biquad(type, freq, sr, q, g)
      y = normalise(filter(Float32Array.from(x), c))
      curve = Array.from({ length: 120 }, (_, i) => {
        const f = 20 * Math.pow((sr / 2) / 20, i / 119)
        return { f, db: Math.round(biquadResponse(c, f, sr) * 10) / 10 }
      })
      metrics.type = type
      metrics.freq = Math.round(freq)
      metrics.q = Math.round(q * 100) / 100
      explain.push(`A second-order IIR (biquad) ${type} at ${Math.round(freq)} Hz, Q ${q.toFixed(2)}${['peak', 'lowshelf', 'highshelf'].includes(type) ? `, ${g} dB` : ''}: y[n] = b0·x[n] + b1·x[n−1] + b2·x[n−2] − a1·y[n−1] − a2·y[n−2], coefficients from the RBJ cookbook.`)
      explain.push('The curve shows its magnitude response, evaluated on the unit circle at each frequency.')
      break
    }
    case 'convolve-room': {
      const seconds = Math.max(0.2, Math.min(4, num('seconds', 1.6)))
      const n = Math.round(seconds * sr)
      const ir = new Float32Array(n)
      let s = 7
      for (let i = 0; i < n; i++) {
        s = (s * 1664525 + 1013904223) >>> 0
        ir[i] = ((s / 4294967296) * 2 - 1) * Math.exp((-6.9 * i) / n)
      }
      ir[0] = 1
      const lp = biquad('lowpass', 6000, sr)
      filter(ir, lp)
      const wet = convolve(x, ir)
      const mix = num('mix', 0.35)
      y = new Float32Array(wet.length)
      const wp = peak(wet) || 1
      const xp = peak(x) || 1
      for (let i = 0; i < y.length; i++) y[i] = (i < x.length ? x[i] * (1 - mix) : 0) + (wet[i] / wp) * xp * mix
      normalise(y)
      metrics.irSeconds = seconds
      metrics.rt60 = seconds
      explain.push(`Convolution with a synthetic room impulse response: ${seconds}s of exponentially decaying noise (−60 dB over its length, so RT60 ≈ ${seconds}s), low-passed at 6 kHz like air absorption.`)
      explain.push(`Every input sample triggers a scaled copy of the response; the sum is computed with FFT overlap-add (multiplication in the frequency domain) instead of ${(x.length * n / 1e9).toFixed(1)} billion direct multiply-adds.`)
      break
    }
    case 'resample': {
      const to = Math.max(4000, Math.min(96000, num('rate', 22050)))
      const down = resample(x, sr, to)
      y = resample(down, to, sr)
      metrics.rate = to
      metrics.errorDb = Math.round(errorDb(x, y) * 10) / 10
      explain.push(`Windowed-sinc resampling to ${to} Hz and back to ${sr} Hz. Down-sampling low-passes below the new Nyquist (${to / 2} Hz) first, so frequencies above it are removed rather than aliased.`)
      explain.push(`Round-trip error ${metrics.errorDb} dB — that is the content above ${to / 2} Hz that a ${to} Hz rate cannot hold.`)
      break
    }
    case 'time-stretch': {
      const f = Math.max(0.25, Math.min(4, num('factor', 1.5)))
      y = normalise(timeStretch(x, f))
      metrics.factor = f
      metrics.seconds = Math.round((y.length / sr) * 100) / 100
      explain.push(`Phase-vocoder time stretch ×${f}: STFT frames are read at one hop and written at another; each bin's phase is advanced by its measured instantaneous frequency so pitch stays put while duration changes to ${metrics.seconds}s.`)
      explain.push('Transients can soften ("phasiness") because frames are spread apart; that is the classic trade-off of this method.')
      break
    }
    case 'pitch-shift': {
      const st = Math.max(-24, Math.min(24, num('semitones', 7)))
      y = normalise(pitchShift(x, st, sr))
      metrics.semitones = st
      explain.push(`Pitch shift ${st > 0 ? '+' : ''}${st} semitones (×${Math.pow(2, st / 12).toFixed(3)} in frequency): stretch the duration by that ratio with the phase vocoder, then resample back to the original length.`)
      break
    }
    case 'synth': {
      const method = String(p.params.method ?? 'fm')
      const an = analyze(mono(x, sr))
      const f0 = an.pitch.f0 ?? midiToFreq(num('midi', 60))
      const secs = Math.max(0.3, Math.min(6, num('seconds', 2)))
      const n = Math.round(secs * sr)
      const env = adsr(n, sr, 0.01, 0.2, 0.6, 0.4, secs - 0.4)
      const src: Source = { x, sampleRate: sr, f0: an.pitch.f0 }
      switch (method) {
        case 'additive':
          y = additive(f0, [1, 2, 3, 4, 5, 6, 7, 8].map((h) => ({ ratio: h, amp: 1 / h, decay: 0.3 * h })), n, sr)
          explain.push(`Additive: eight harmonics of ${f0.toFixed(1)} Hz at 1/n amplitude (a sawtooth-like series), each decaying faster the higher it is.`)
          break
        case 'subtractive': {
          y = osc('saw', f0, n, sr)
          filter(y, biquad('lowpass', Math.min(sr / 2 - 100, f0 * 6), sr, 2.5))
          explain.push(`Subtractive: a band-limited (PolyBLEP) sawtooth at ${f0.toFixed(1)} Hz through a resonant low-pass at ${Math.round(f0 * 6)} Hz, Q 2.5 — start rich, remove what you don't want.`)
          break
        }
        case 'wavetable': {
          const t = extractCycle(src)
          if (!t) throw new Error('The sound has no stable pitch to take a single cycle from; wavetable synthesis needs a pitched source.')
          y = wavetable(t, f0 * Math.pow(2, num('semitones', 0) / 12), n, sr)
          explain.push(`Wavetable: one cycle (${t.length} samples) cut from your sound at a zero crossing, then looped at any pitch by fractional table lookup.`)
          break
        }
        case 'granular':
          y = granular(src, Math.pow(2, num('semitones', 0) / 12), n, sr, { grain: num('grain', 0.08), density: num('density', 40) })
          explain.push(`Granular: ${num('density', 40)} Hann-windowed grains per second, ${Math.round(num('grain', 0.08) * 1000)} ms each, taken from random points in your sound and overlapped into a texture.`)
          break
        default: {
          const ratio = num('ratio', 2)
          const index = num('index', 3)
          y = fm(f0, ratio, index, n, sr)
          explain.push(`FM: a ${f0.toFixed(1)} Hz carrier whose phase is modulated by a sine at ${ratio}× that frequency, index ${index}. Sidebands appear at carrier ± k·modulator (Bessel-function amplitudes); the index decays, so the tone brightens on the attack and mellows.`)
        }
      }
      for (let i = 0; i < n; i++) y[i] *= env[i]
      normalise(y, 0.7)
      metrics.method = method
      metrics.f0 = Math.round(f0 * 10) / 10
      break
    }
    default:
      throw new Error('Unknown experiment.')
  }
  return { wav: u8(encodeWav(mono(y, sr))), explain, metrics, visual: visuals(mono(y, sr)), curve }
}

/** The worker / inline dispatcher. */
export function runOp(op: OpName, payload: unknown, progress: (p: number, step: string) => void, cancelled: () => boolean): unknown {
  if (op === 'analyze') return runAnalyze((payload as { wav: Uint8Array }).wav)
  if (op === 'render') return runRender(payload as RenderPayload, progress, cancelled)
  if (op === 'lab') return runLab(payload as LabPayload)
  throw new Error('Unknown operation.')
}
