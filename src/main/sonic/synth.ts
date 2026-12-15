// SONIC INTELLIGENCE — the synthesis engine. Every instrument is built from mathematics, not samples:
//   additive (sums of partials), subtractive (band-limited oscillators through resonant filters), FM
//   (frequency modulation), wavetable (a single cycle extracted from the user's sound), granular (windowed
//   grains of the user's sound), physical modelling (Karplus–Strong plucked strings), and synthesized drums.
// The user's own sound becomes two instruments: a pitched sampler and a granular texture.
import { midiToFreq } from '@shared/sonicTheory'
import type { Instrument } from '@shared/sonicTheory'
import { biquad, filter, fromSpectrum, hann, resample } from './dsp'
import type { Note } from './midi'

export interface Source {
  x: Float32Array
  sampleRate: number
  f0: number | null
}

// ---------------------------------------------------------------- primitives
/** PolyBLEP correction for band-limited saw/square discontinuities. */
function blep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt
    return t + t - t * t - 1
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt
    return t * t + t + t + 1
  }
  return 0
}
export type Wave = 'sine' | 'saw' | 'square' | 'triangle'
/** A band-limited oscillator at frequency f(t) (array or constant). */
export function osc(wave: Wave, freq: number | Float32Array, n: number, sr: number, phase0 = 0): Float32Array {
  const y = new Float32Array(n)
  let ph = phase0
  let tri = 0
  for (let i = 0; i < n; i++) {
    const f = typeof freq === 'number' ? freq : freq[i]
    const dt = f / sr
    let v: number
    if (wave === 'sine') v = Math.sin(2 * Math.PI * ph)
    else if (wave === 'saw') v = 2 * ph - 1 - blep(ph, dt)
    else {
      v = (ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep((ph + 0.5) % 1, dt)
      if (wave === 'triangle') {
        tri = dt * v * 4 + (1 - dt * 0.5) * tri
        v = tri
      }
    }
    y[i] = v
    ph += dt
    if (ph >= 1) ph -= 1
  }
  return y
}
/** ADSR envelope (seconds; sustain level 0..1); `hold` is the note length before release. */
export function adsr(n: number, sr: number, a: number, d: number, s: number, r: number, hold: number): Float32Array {
  const e = new Float32Array(n)
  const A = Math.max(1, a * sr)
  const D = Math.max(1, d * sr)
  const H = hold * sr
  const R = Math.max(1, r * sr)
  let relFrom = 0
  for (let i = 0; i < n; i++) {
    let v: number
    if (i < H) {
      v = i < A ? i / A : i < A + D ? 1 - (1 - s) * ((i - A) / D) : s
      relFrom = v
    } else v = relFrom * Math.max(0, 1 - (i - H) / R)
    e[i] = v
  }
  return e
}
const noise = (n: number, seed = 1): Float32Array => {
  const y = new Float32Array(n)
  let s = seed * 2654435761
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    y[i] = (s / 4294967296) * 2 - 1
  }
  return y
}
const mulInto = (a: Float32Array, b: Float32Array) => {
  for (let i = 0; i < a.length; i++) a[i] *= b[i]
  return a
}

/** Additive synthesis: a sum of partials {ratio, amp, decay} on a fundamental, with optional stretch (inharmonicity). */
export function additive(f0: number, partials: { ratio: number; amp: number; decay?: number }[], n: number, sr: number): Float32Array {
  const y = new Float32Array(n)
  for (const p of partials) {
    const f = f0 * p.ratio
    if (f >= sr / 2) continue
    const w = (2 * Math.PI * f) / sr
    for (let i = 0; i < n; i++) y[i] += p.amp * Math.sin(w * i) * (p.decay ? Math.exp(-i / (p.decay * sr)) : 1)
  }
  return y
}
/** FM synthesis: carrier at f, modulator at f×ratio, modulation index decaying from index to index×sustainIndex. */
export function fm(f: number, ratio: number, index: number, n: number, sr: number, indexDecay = 0.5, sustainIndex = 0.2): Float32Array {
  const y = new Float32Array(n)
  const wc = (2 * Math.PI * f) / sr
  const wm = (2 * Math.PI * f * ratio) / sr
  for (let i = 0; i < n; i++) {
    const I = index * (sustainIndex + (1 - sustainIndex) * Math.exp(-i / (indexDecay * sr)))
    y[i] = Math.sin(wc * i + I * Math.sin(wm * i))
  }
  return y
}
/** Karplus–Strong plucked string (decay controls brightness and length). */
export function pluck(f: number, n: number, sr: number, damping = 0.996, seed = 7): Float32Array {
  const period = Math.max(2, Math.round(sr / f))
  const buf = noise(period, seed)
  const y = new Float32Array(n)
  let idx = 0
  for (let i = 0; i < n; i++) {
    const next = (idx + 1) % period
    const v = buf[idx]
    buf[idx] = damping * 0.5 * (buf[idx] + buf[next])
    y[i] = v
    idx = next
  }
  return y
}
/** One single cycle of the source at its fundamental (for wavetable synthesis), normalised to 2048 samples. */
export function extractCycle(src: Source): Float32Array | null {
  if (!src.f0) return null
  const period = src.sampleRate / src.f0
  // Take a cycle from the loudest region.
  let best = 0
  let bestE = 0
  const win = Math.round(period * 4)
  for (let s = 0; s + win < src.x.length; s += win) {
    let e = 0
    for (let i = s; i < s + win; i++) e += src.x[i] * src.x[i]
    if (e > bestE) (bestE = e), (best = s)
  }
  // Start at an upward zero crossing.
  let z = best
  while (z < src.x.length - 1 && !(src.x[z] <= 0 && src.x[z + 1] > 0)) z++
  const cycle = src.x.subarray(z, Math.min(src.x.length, z + Math.ceil(period) + 1))
  if (cycle.length < 4) return null
  const table = resample(cycle, cycle.length - 1, 2048)
  const m = Math.max(...Array.from(table, Math.abs)) || 1
  return table.map((v) => v / m)
}
/** Wavetable oscillator over a 2048-sample single cycle. */
export function wavetable(table: Float32Array, f: number, n: number, sr: number): Float32Array {
  const y = new Float32Array(n)
  const L = table.length
  let ph = 0
  for (let i = 0; i < n; i++) {
    const p = ph * L
    const i0 = Math.floor(p) % L
    const fr = p - Math.floor(p)
    y[i] = table[i0] * (1 - fr) + table[(i0 + 1) % L] * fr
    ph += f / sr
    if (ph >= 1) ph -= 1
  }
  return y
}
/** Granular synthesis: Hann-windowed grains of the source, re-pitched by `ratio`, at `density` grains/second. */
export function granular(src: Source, ratio: number, n: number, sr: number, o: { grain?: number; density?: number; spread?: number; seed?: number } = {}): Float32Array {
  const y = new Float32Array(n)
  const grain = Math.round((o.grain ?? 0.09) * sr)
  const density = o.density ?? 40
  const rs = src.sampleRate === sr ? src.x : resample(src.x, src.sampleRate, sr)
  const w = hann(grain)
  let s = (o.seed ?? 3) * 2654435761
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
  const count = Math.max(1, Math.round((n / sr) * density))
  const srcLen = rs.length
  for (let g = 0; g < count; g++) {
    const at = Math.floor(rnd() * Math.max(1, n - grain))
    const from = Math.floor(rnd() * Math.max(1, srcLen - grain * ratio))
    for (let i = 0; i < grain && at + i < n; i++) {
      const p = from + i * ratio
      const k = Math.floor(p)
      if (k + 1 >= srcLen) break
      y[at + i] += (rs[k] + (rs[k + 1] - rs[k]) * (p - k)) * w[i] * 0.4
    }
  }
  return y
}

// ---------------------------------------------------------------- drums
function drumHit(note: number, sr: number, vel: number, seed: number): Float32Array {
  const v = vel / 127
  const env = (n: number, tau: number) => {
    const e = new Float32Array(n)
    for (let i = 0; i < n; i++) e[i] = Math.exp(-i / (tau * sr))
    return e
  }
  if (note === 36 || note === 35) {
    const n = Math.round(0.5 * sr)
    const f = new Float32Array(n)
    for (let i = 0; i < n; i++) f[i] = 45 + 110 * Math.exp(-i / (0.04 * sr))
    const y = mulInto(osc('sine', f, n, sr), env(n, 0.18))
    const click = mulInto(noise(Math.round(0.004 * sr), seed), env(Math.round(0.004 * sr), 0.001))
    for (let i = 0; i < click.length; i++) y[i] += click[i] * 0.3
    return y.map((x) => Math.tanh(x * 1.5) * v)
  }
  if (note === 38 || note === 40 || note === 39) {
    const n = Math.round(0.3 * sr)
    const nz = filter(noise(n, seed), biquad('bandpass', note === 39 ? 1200 : 2500, sr, 0.8))
    const body = osc('sine', 185, n, sr)
    const y = new Float32Array(n)
    const e1 = env(n, note === 39 ? 0.05 : 0.09)
    const e2 = env(n, 0.05)
    for (let i = 0; i < n; i++) y[i] = (nz[i] * 1.6 * e1[i] + (note === 39 ? 0 : body[i] * 0.5 * e2[i])) * v
    return y
  }
  if (note === 42 || note === 44 || note === 46) {
    const n = Math.round((note === 46 ? 0.35 : 0.08) * sr)
    const y = filter(noise(n, seed), biquad('highpass', 7000, sr, 0.7))
    const e = env(n, note === 46 ? 0.12 : 0.025)
    for (let i = 0; i < n; i++) y[i] *= e[i] * 0.6 * v
    return y
  }
  if (note === 49 || note === 51 || note === 57) {
    const n = Math.round((note === 51 ? 0.8 : 1.6) * sr)
    const y = filter(noise(n, seed), biquad('highpass', note === 51 ? 5000 : 3500, sr, 0.6))
    const metal = fm(note === 51 ? 3200 : 2400, 1.41, 3, n, sr, 0.3, 0.3)
    const e = env(n, note === 51 ? 0.25 : 0.55)
    for (let i = 0; i < n; i++) y[i] = (y[i] * 0.5 + metal[i] * 0.12) * e[i] * v
    return y
  }
  // Toms (41–50): pitched sine sweeps.
  const n = Math.round(0.45 * sr)
  const base = 80 + (note - 41) * 18
  const f = new Float32Array(n)
  for (let i = 0; i < n; i++) f[i] = base + base * 0.6 * Math.exp(-i / (0.05 * sr))
  return mulInto(osc('sine', f, n, sr), env(n, 0.2)).map((x) => x * v)
}

// ---------------------------------------------------------------- instruments
/** One note of an instrument, `len` seconds long (plus release tail). */
export function renderNote(inst: Instrument, pitch: number, len: number, vel: number, sr: number, src?: Source | null, seed = 1): Float32Array {
  const v = Math.pow(vel / 127, 1.3)
  const f = midiToFreq(pitch)
  const tail = inst.synth === 'piano' ? 1.2 : inst.synth === 'bell' ? 2.5 : inst.synth === 'pad' || inst.synth === 'strings' || inst.synth === 'choir' ? 0.9 : inst.synth === 'pluck' || inst.synth === 'guitar' ? 0.6 : 0.25
  const n = Math.round((len + tail) * sr)
  let y: Float32Array
  switch (inst.synth) {
    case 'piano': {
      // Stretched partials (piano inharmonicity), faster decay for higher partials and higher notes.
      const B = 0.0004
      const decay = 3.5 * Math.pow(0.5, (pitch - 48) / 24)
      y = additive(f, Array.from({ length: 10 }, (_, k) => ({ ratio: (k + 1) * Math.sqrt(1 + B * (k + 1) ** 2), amp: (k ? 0.6 : 1) / (k + 1) ** 1.2, decay: decay / (1 + k * 0.35) })), n, sr)
      const hammer = filter(noise(Math.round(0.01 * sr), seed), biquad('bandpass', 3000, sr, 1))
      for (let i = 0; i < hammer.length; i++) y[i] += hammer[i] * 0.08 * (1 - i / hammer.length)
      return mulInto(y, adsr(n, sr, 0.002, 0.05, 1, 0.25, len)).map((x) => x * v * 0.5)
    }
    case 'epiano': {
      y = fm(f, 1, 1.8 * v + 0.4, n, sr, 0.25, 0.15)
      const tine = fm(f * 4, 1, 0.6, n, sr, 0.05, 0)
      for (let i = 0; i < n; i++) y[i] = y[i] * 0.8 + tine[i] * 0.15 * Math.exp(-i / (0.3 * sr))
      return mulInto(y, adsr(n, sr, 0.003, 1.2, 0.35, 0.3, len)).map((x) => x * v * 0.5)
    }
    case 'organ': {
      y = additive(f, [{ ratio: 0.5, amp: 0.5 }, { ratio: 1, amp: 1 }, { ratio: 2, amp: 0.6 }, { ratio: 3, amp: 0.35 }, { ratio: 4, amp: 0.3 }, { ratio: 6, amp: 0.15 }, { ratio: 8, amp: 0.1 }], n, sr)
      return mulInto(y, adsr(n, sr, 0.01, 0.05, 0.9, 0.08, len)).map((x) => x * v * 0.22)
    }
    case 'strings':
    case 'pad':
    case 'choir': {
      const vib = new Float32Array(n)
      for (let i = 0; i < n; i++) vib[i] = f * (1 + 0.004 * Math.sin((2 * Math.PI * 5.2 * i) / sr) * Math.min(1, i / (0.4 * sr)))
      y = new Float32Array(n)
      for (const d of [-0.006, 0, 0.007]) {
        const o = osc(inst.synth === 'pad' && d === 0 ? 'square' : 'saw', vib.map((x) => x * (1 + d)), n, sr, Math.abs(d) * 37)
        for (let i = 0; i < n; i++) y[i] += o[i] / 3
      }
      if (inst.synth === 'choir') {
        // "Aah" formants (F1–F3).
        const out = new Float32Array(n)
        for (const [ff, g] of [[700, 1], [1220, 0.5], [2600, 0.25]] as const) {
          const b = filter(Float32Array.from(y), biquad('bandpass', ff, sr, 6))
          for (let i = 0; i < n; i++) out[i] += b[i] * g
        }
        y = out.map((x) => x * 2.2)
      } else filter(y, biquad('lowpass', inst.synth === 'pad' ? 1800 + 2000 * v : 2600 + 3000 * v, sr, 0.8))
      const a = inst.synth === 'pad' ? 0.6 : inst.synth === 'choir' ? 0.35 : 0.18
      return mulInto(y, adsr(n, sr, a, 0.3, 0.85, 0.6, len)).map((x) => x * v * 0.32)
    }
    case 'brass': {
      y = osc('saw', f, n, sr)
      // Filter swell: the cutoff follows the envelope, as a brass player's lips do.
      const env = adsr(n, sr, 0.06, 0.2, 0.8, 0.12, len)
      const out = new Float32Array(n)
      const blockN = 256
      for (let s = 0; s < n; s += blockN) {
        const c = biquad('lowpass', 300 + 3500 * env[s] * v, sr, 1.1)
        out.set(filter(y.slice(s, s + blockN), c), s)
      }
      return mulInto(out, env).map((x) => x * v * 0.4)
    }
    case 'flute': {
      const vib = new Float32Array(n)
      for (let i = 0; i < n; i++) vib[i] = f * (1 + 0.005 * Math.sin((2 * Math.PI * 5 * i) / sr))
      y = osc('sine', vib, n, sr)
      const h2 = osc('sine', vib.map((x) => 2 * x), n, sr)
      const breath = filter(noise(n, seed), biquad('bandpass', f * 2, sr, 2))
      for (let i = 0; i < n; i++) y[i] = y[i] + 0.2 * h2[i] + 0.15 * breath[i]
      return mulInto(y, adsr(n, sr, 0.08, 0.1, 0.85, 0.15, len)).map((x) => x * v * 0.45)
    }
    case 'lead': {
      y = osc('saw', f, n, sr)
      const sq = osc('square', f * 1.005, n, sr)
      for (let i = 0; i < n; i++) y[i] = 0.6 * y[i] + 0.4 * sq[i]
      filter(y, biquad('lowpass', 2500 + 4000 * v, sr, 1.4))
      return mulInto(y, adsr(n, sr, 0.01, 0.15, 0.7, 0.12, len)).map((x) => x * v * 0.3)
    }
    case 'bass': {
      y = osc('saw', f, n, sr)
      const sub = osc('sine', f, n, sr)
      filter(y, biquad('lowpass', 600 + 900 * v, sr, 1.2))
      for (let i = 0; i < n; i++) y[i] = 0.6 * y[i] + 0.6 * sub[i]
      return mulInto(y, adsr(n, sr, 0.005, 0.2, 0.7, 0.08, len)).map((x) => Math.tanh(x * 1.2) * v * 0.55)
    }
    case 'subbass': {
      y = osc('sine', f, n, sr).map((x) => Math.tanh(1.6 * x))
      return mulInto(y, adsr(n, sr, 0.01, 0.1, 0.9, 0.1, len)).map((x) => x * v * 0.6)
    }
    case 'pluck': {
      y = pluck(f, n, sr, 0.995, seed)
      filter(y, biquad('lowpass', 3000 + 4000 * v, sr, 0.7))
      return mulInto(y, adsr(n, sr, 0.001, 0.05, 1, 0.15, len)).map((x) => x * v * 0.6)
    }
    case 'guitar': {
      // Power chord (root + fifth + octave) through soft clipping and a cabinet-like low-pass.
      y = new Float32Array(n)
      for (const iv of [0, 7, 12]) {
        const s = pluck(midiToFreq(pitch + iv), n, sr, 0.998, seed + iv)
        for (let i = 0; i < n; i++) y[i] += s[i] / 3
      }
      y = y.map((x) => Math.tanh(x * 9))
      filter(y, biquad('lowpass', 4200, sr, 0.9))
      filter(y, biquad('highpass', 90, sr, 0.7))
      return mulInto(y, adsr(n, sr, 0.002, 0.1, 0.85, 0.08, len)).map((x) => x * v * 0.3)
    }
    case 'bell': {
      y = fm(f, 3.5, 4, n, sr, 0.6, 0.1)
      const env = new Float32Array(n)
      for (let i = 0; i < n; i++) env[i] = Math.exp(-i / (1.4 * sr))
      return mulInto(y, env).map((x) => x * v * 0.3)
    }
    case 'sampler': {
      if (!src) return new Float32Array(n)
      const ratio = src.f0 ? f / src.f0 : Math.pow(2, (pitch - 60) / 12)
      // Re-pitch by resampling; a short source is looped (with a crossfade) to hold long notes.
      const rs = resample(src.x, src.sampleRate * ratio, sr)
      y = new Float32Array(n)
      const L = rs.length
      if (L >= n || L < 64) y.set(rs.subarray(0, n))
      else {
        const loopStart = Math.floor(L * 0.3)
        const loopLen = Math.max(32, L - loopStart - 1)
        const xf = Math.min(256, Math.floor(loopLen / 4))
        for (let i = 0; i < n; i++) {
          if (i < L) y[i] = rs[i]
          else {
            const k = loopStart + ((i - L) % loopLen)
            const w = (i - L) % loopLen < xf ? ((i - L) % loopLen) / xf : 1
            y[i] = rs[k] * w + rs[Math.min(L - 1, k + loopLen - xf)] * (1 - w)
          }
        }
      }
      return mulInto(y, adsr(n, sr, 0.003, 0.05, 1, 0.15, len)).map((x) => x * v * 0.8)
    }
    case 'granular': {
      if (!src) return new Float32Array(n)
      const ratio = src.f0 ? f / src.f0 : Math.pow(2, (pitch - 60) / 12)
      y = granular(src, ratio, n, sr, { density: 25 + 40 * v, seed })
      return mulInto(y, adsr(n, sr, 0.3, 0.2, 0.8, 0.6, len)).map((x) => x * v * 0.9)
    }
    case 'drums':
      return drumHit(pitch, sr, vel, seed)
  }
}

/** Render every note of a track into a mono buffer `seconds` long. */
export function renderTrack(inst: Instrument, notes: Note[], bpm: number, sr: number, seconds: number, src?: Source | null, cancelled?: () => boolean): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * sr))
  const spb = 60 / bpm
  notes.forEach((nt, i) => {
    if (cancelled?.() && i % 32 === 0) throw new Error('Cancelled')
    const start = Math.round(nt.start * spb * sr)
    if (start >= out.length) return
    const y = renderNote(inst, nt.pitch, nt.duration * spb, nt.velocity, sr, src, i + 1)
    const end = Math.min(out.length, start + y.length)
    for (let j = start; j < end; j++) out[j] += y[j - start]
  })
  return out
}

/** Additive resynthesis from measured partials (with the measured envelope): the "reconstruct" experiment. */
export function resynthesize(partials: { freq: number; db: number }[], seconds: number, sr: number, env: { attack: number; decay: number; sustain: number; release: number }): Float32Array {
  const n = Math.round(seconds * sr)
  const y = new Float32Array(n)
  for (const p of partials) {
    const a = Math.pow(10, p.db / 20)
    const w = (2 * Math.PI * p.freq) / sr
    for (let i = 0; i < n; i++) y[i] += a * Math.sin(w * i)
  }
  const hold = Math.max(0, seconds - env.release)
  return mulInto(y, adsr(n, sr, Math.max(0.002, env.attack), Math.max(0.01, env.decay), Math.max(0.05, env.sustain), Math.max(0.01, env.release), hold))
}
/** Inverse-FFT reconstruction from magnitude and phase (exact) — paired with the additive version for comparison. */
export const fromParts = fromSpectrum
