// SONIC INTELLIGENCE — the signal-processing engine (pure TypeScript, no native dependencies):
// FFT/IFFT (iterative radix-2), windows, STFT/ISTFT with overlap-add, magnitude/phase decomposition,
// spectrograms, biquad filters (RBJ cookbook), FFT convolution, band-limited resampling, phase-vocoder
// time stretching and pitch shifting, envelopes, gain/normalisation, loudness (ITU-R BS.1770 K-weighting
// with gating), true-peak estimation, clipping detection and WAV encode/decode. Every routine works on
// Float32Array sample buffers in [-1, 1].

export type Mono = Float32Array
export interface Audio {
  sampleRate: number
  channels: Float32Array[]
}

// ---------------------------------------------------------------- FFT
const nextPow2 = (n: number) => 1 << Math.ceil(Math.log2(Math.max(1, n)))
export { nextPow2 }

/** In-place complex FFT (re, im of equal power-of-two length). inverse=true computes the unscaled inverse. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  if (n & (n - 1)) throw new Error('FFT length must be a power of two')
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k]
        const ai = im[i + k]
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
        re[i + k] = ar + br
        im[i + k] = ai + bi
        re[i + k + len / 2] = ar - br
        im[i + k + len / 2] = ai - bi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n)
}

/** Real FFT of a signal (zero-padded to a power of two): magnitude and phase of bins 0..n/2. */
export function spectrum(x: ArrayLike<number>, size = nextPow2(x.length)): { mag: Float64Array; phase: Float64Array; size: number } {
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let i = 0; i < Math.min(size, x.length); i++) re[i] = x[i]
  fft(re, im)
  const half = size / 2 + 1
  const mag = new Float64Array(half)
  const phase = new Float64Array(half)
  for (let k = 0; k < half; k++) {
    mag[k] = Math.hypot(re[k], im[k])
    phase[k] = Math.atan2(im[k], re[k])
  }
  return { mag, phase, size }
}
/** Rebuild a real signal from half-spectrum magnitude and phase (inverse FFT with Hermitian symmetry). */
export function fromSpectrum(mag: ArrayLike<number>, phase: ArrayLike<number>, size: number): Float64Array {
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let k = 0; k <= size / 2; k++) {
    re[k] = mag[k] * Math.cos(phase[k])
    im[k] = mag[k] * Math.sin(phase[k])
    if (k > 0 && k < size / 2) {
      re[size - k] = re[k]
      im[size - k] = -im[k]
    }
  }
  fft(re, im, true)
  return re
}

// ---------------------------------------------------------------- windows and STFT
export function hann(n: number): Float64Array {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
  return w
}
export interface Stft {
  frames: { re: Float64Array; im: Float64Array }[]
  size: number
  hop: number
}
export function stft(x: Mono, size = 2048, hop = size / 4): Stft {
  const w = hann(size)
  const frames: Stft['frames'] = []
  for (let start = -size / 2; start < x.length; start += hop) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) {
      const j = start + i
      re[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0
    }
    fft(re, im)
    frames.push({ re, im })
  }
  return { frames, size, hop }
}
/** Inverse STFT by weighted overlap-add (exact reconstruction for a Hann analysis/synthesis pair at hop ≤ size/4). */
export function istft(s: Stft, length: number): Float32Array {
  const w = hann(s.size)
  const out = new Float64Array(length + s.size)
  const norm = new Float64Array(length + s.size)
  s.frames.forEach((f, idx) => {
    const re = Float64Array.from(f.re)
    const im = Float64Array.from(f.im)
    fft(re, im, true)
    const start = idx * s.hop - s.size / 2
    for (let i = 0; i < s.size; i++) {
      const j = start + i
      if (j < 0 || j >= out.length) continue
      out[j] += re[i] * w[i]
      norm[j] += w[i] * w[i]
    }
  })
  const y = new Float32Array(length)
  for (let i = 0; i < length; i++) y[i] = norm[i] > 1e-9 ? out[i] / norm[i] : 0
  return y
}

/** Magnitude spectrogram in decibels: `bins` log-spaced bands from `fmin` to Nyquist, one column per hop. */
export function spectrogram(x: Mono, sampleRate: number, o: { size?: number; hop?: number; bins?: number; fmin?: number; maxFrames?: number } = {}): { db: number[][]; times: number[]; freqs: number[] } {
  const size = o.size ?? 2048
  const hop = Math.max(o.hop ?? size / 4, Math.ceil(x.length / (o.maxFrames ?? 600)))
  const bins = o.bins ?? 96
  const fmin = o.fmin ?? 30
  const nyq = sampleRate / 2
  const freqs = Array.from({ length: bins }, (_, i) => fmin * Math.pow(nyq / fmin, i / (bins - 1)))
  const w = hann(size)
  const db: number[][] = []
  const times: number[] = []
  for (let start = 0; start < x.length; start += hop) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size && start + i < x.length; i++) re[i] = x[start + i] * w[i]
    fft(re, im)
    const col = freqs.map((f, b) => {
      const lo = Math.floor(((b ? Math.sqrt(freqs[b - 1] * f) : f) / nyq) * (size / 2))
      const hi = Math.max(lo + 1, Math.ceil(((b < bins - 1 ? Math.sqrt(f * freqs[b + 1]) : f) / nyq) * (size / 2)))
      let m = 0
      for (let k = lo; k < Math.min(hi, size / 2); k++) m = Math.max(m, Math.hypot(re[k], im[k]))
      return 20 * Math.log10(m / (size / 4) + 1e-9)
    })
    db.push(col)
    times.push(start / sampleRate)
  }
  return { db, times, freqs }
}

// ---------------------------------------------------------------- filters
export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf'
/** RBJ biquad coefficients (normalised by a0). */
export function biquad(type: FilterType, freq: number, sampleRate: number, q = Math.SQRT1_2, gainDb = 0): [number, number, number, number, number] {
  const A = Math.pow(10, gainDb / 40)
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.49)) / sampleRate
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * q)
  let b0 = 0, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0
  switch (type) {
    case 'lowpass': b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break
    case 'highpass': b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break
    case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break
    case 'notch': b0 = 1; b1 = -2 * cos; b2 = 1; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break
    case 'peak': b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A; break
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha
      b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s)
      a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s
      break
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s)
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s
      break
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}
/** Run a biquad over a buffer (direct form I), in place. */
export function filter(x: Float32Array, c: [number, number, number, number, number]): Float32Array {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const y = c[0] * x[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y
    x[i] = y
  }
  return x
}
/** Magnitude response of a biquad at a frequency, in dB (for EQ curves). */
export function biquadResponse(c: [number, number, number, number, number], freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * freq) / sampleRate
  const re = (a: number[], k: number) => a.reduce((s, v, i) => s + v * Math.cos(k * i), 0)
  const imP = (a: number[], k: number) => a.reduce((s, v, i) => s - v * Math.sin(k * i), 0)
  const b = [c[0], c[1], c[2]]
  const a = [1, c[3], c[4]]
  return 20 * Math.log10(Math.max(1e-12, Math.hypot(re(b, w), imP(b, w)) / Math.hypot(re(a, w), imP(a, w))))
}

// ---------------------------------------------------------------- convolution and resampling
/** FFT convolution (overlap-add); output length x + h − 1. */
export function convolve(x: Float32Array, h: Float32Array): Float32Array {
  const block = nextPow2(Math.max(h.length, 4096))
  const size = nextPow2(block + h.length - 1)
  const hr = new Float64Array(size)
  const hi = new Float64Array(size)
  hr.set(h)
  fft(hr, hi)
  const out = new Float32Array(x.length + h.length - 1)
  for (let start = 0; start < x.length; start += block) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < block && start + i < x.length; i++) re[i] = x[start + i]
    fft(re, im)
    for (let k = 0; k < size; k++) {
      const r = re[k] * hr[k] - im[k] * hi[k]
      im[k] = re[k] * hi[k] + im[k] * hr[k]
      re[k] = r
    }
    fft(re, im, true)
    for (let i = 0; i < size && start + i < out.length; i++) out[start + i] += re[i]
  }
  return out
}
/** Band-limited resampling with a windowed-sinc kernel (anti-aliased when downsampling). */
export function resample(x: Float32Array, from: number, to: number, taps = 16): Float32Array {
  if (from === to) return Float32Array.from(x)
  const ratio = to / from
  const n = Math.round(x.length * ratio)
  const y = new Float32Array(n)
  const cutoff = Math.min(1, ratio)
  for (let i = 0; i < n; i++) {
    const t = i / ratio
    const c = Math.floor(t)
    let s = 0
    let wsum = 0
    for (let k = c - taps + 1; k <= c + taps; k++) {
      if (k < 0 || k >= x.length) continue
      const d = t - k
      const sinc = d === 0 ? 1 : Math.sin(Math.PI * d * cutoff) / (Math.PI * d * cutoff)
      const win = 0.5 + 0.5 * Math.cos((Math.PI * d) / (taps + 1))
      const wgt = sinc * win
      s += x[k] * wgt
      wsum += wgt
    }
    y[i] = wsum ? s / wsum : 0
  }
  return y
}

// ---------------------------------------------------------------- time stretch and pitch shift
/** Phase-vocoder time stretch: duration × factor, pitch unchanged. */
export function timeStretch(x: Float32Array, factor: number, size = 2048): Float32Array {
  const hopA = size / 4
  const hopS = Math.round(hopA * factor)
  const w = hann(size)
  const frames = Math.max(1, Math.ceil(x.length / hopA))
  const outLen = Math.round(x.length * factor) + size
  const out = new Float64Array(outLen)
  const norm = new Float64Array(outLen)
  const prevPhase = new Float64Array(size / 2 + 1)
  const sumPhase = new Float64Array(size / 2 + 1)
  const expected = (k: number) => (2 * Math.PI * hopA * k) / size
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) {
      const j = f * hopA + i
      re[i] = j < x.length ? x[j] * w[i] : 0
    }
    fft(re, im)
    for (let k = 0; k <= size / 2; k++) {
      const mag = Math.hypot(re[k], im[k])
      const ph = Math.atan2(im[k], re[k])
      let d = ph - prevPhase[k] - expected(k)
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI))
      prevPhase[k] = ph
      sumPhase[k] = f === 0 ? ph : sumPhase[k] + (expected(k) + d) * (hopS / hopA)
      re[k] = mag * Math.cos(sumPhase[k])
      im[k] = mag * Math.sin(sumPhase[k])
      if (k > 0 && k < size / 2) {
        re[size - k] = re[k]
        im[size - k] = -im[k]
      }
    }
    fft(re, im, true)
    const start = f * hopS
    for (let i = 0; i < size && start + i < outLen; i++) {
      out[start + i] += re[i] * w[i]
      norm[start + i] += w[i] * w[i]
    }
  }
  const n = Math.round(x.length * factor)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) y[i] = norm[i] > 1e-6 ? out[i] / norm[i] : 0
  return y
}
/** Pitch shift by semitones, duration unchanged (stretch, then resample back). */
export function pitchShift(x: Float32Array, semitones: number, sampleRate: number): Float32Array {
  if (!semitones) return Float32Array.from(x)
  const r = Math.pow(2, semitones / 12)
  const stretched = timeStretch(x, r)
  const y = resample(stretched, sampleRate * r, sampleRate)
  const z = new Float32Array(x.length)
  z.set(y.subarray(0, Math.min(y.length, x.length)))
  return z
}

// ---------------------------------------------------------------- amplitude
export function peak(x: Float32Array): number {
  let m = 0
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]))
  return m
}
export function rms(x: Float32Array): number {
  let s = 0
  for (let i = 0; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, x.length))
}
export const db = (v: number) => 20 * Math.log10(Math.max(v, 1e-9))
export const fromDb = (d: number) => Math.pow(10, d / 20)
export function gain(x: Float32Array, g: number): Float32Array {
  for (let i = 0; i < x.length; i++) x[i] *= g
  return x
}
/** Amplitude envelope: RMS per window (for waveform overviews and onset work). */
export function envelope(x: Float32Array, window: number): Float32Array {
  const n = Math.ceil(x.length / window)
  const e = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    const end = Math.min(x.length, (i + 1) * window)
    for (let j = i * window; j < end; j++) s += x[j] * x[j]
    e[i] = Math.sqrt(s / Math.max(1, end - i * window))
  }
  return e
}
/** Min/max peaks per bucket, for drawing waveforms. */
export function peaks(x: Float32Array, buckets: number): [number, number][] {
  const step = Math.max(1, Math.floor(x.length / buckets))
  const out: [number, number][] = []
  for (let i = 0; i < x.length; i += step) {
    let lo = 0, hi = 0
    for (let j = i; j < Math.min(x.length, i + step); j++) (lo = Math.min(lo, x[j])), (hi = Math.max(hi, x[j]))
    out.push([lo, hi])
  }
  return out
}
export function mixdown(a: Audio): Float32Array {
  if (a.channels.length === 1) return a.channels[0]
  const n = a.channels[0].length
  const y = new Float32Array(n)
  for (const c of a.channels) for (let i = 0; i < n; i++) y[i] += c[i] / a.channels.length
  return y
}

// ---------------------------------------------------------------- loudness, true peak, clipping
/** Integrated loudness in LUFS (ITU-R BS.1770-4: K-weighting, 400 ms blocks, absolute −70 and relative −10 LU gates). */
export function lufs(a: Audio): number {
  const sr = a.sampleRate
  const shelf = biquad('highshelf', 1681.97, sr, 0.7071752, 3.99984)
  const hp = biquad('highpass', 38.13, sr, 0.5003)
  const weighted = a.channels.map((c) => filter(filter(Float32Array.from(c), shelf), hp))
  const block = Math.round(0.4 * sr)
  const step = Math.round(0.1 * sr)
  const loud: number[] = []
  for (let s = 0; s + block <= weighted[0].length; s += step) {
    let z = 0
    for (const c of weighted) {
      let e = 0
      for (let i = s; i < s + block; i++) e += c[i] * c[i]
      z += e / block
    }
    loud.push(z)
  }
  if (!loud.length) return -70
  const L = (z: number) => -0.691 + 10 * Math.log10(z + 1e-12)
  const abs = loud.filter((z) => L(z) > -70)
  if (!abs.length) return -70
  const rel = L(abs.reduce((s, z) => s + z, 0) / abs.length) - 10
  const gated = abs.filter((z) => L(z) > rel)
  return L(gated.reduce((s, z) => s + z, 0) / Math.max(1, gated.length))
}
/** True-peak estimate by 4× oversampling (dBTP). */
export function truePeak(a: Audio): number {
  let m = 0
  for (const c of a.channels) m = Math.max(m, peak(resample(c.length > 400000 ? c.subarray(0, 400000) : c, 1, 4, 8)), peak(c))
  return db(m)
}
/** Runs of samples at or above full scale (clipping), with their start times. */
export function clipping(a: Audio, threshold = 0.999): { count: number; runs: number; firstAt: number | null } {
  let count = 0, runs = 0, firstAt: number | null = null
  for (const c of a.channels) {
    let inRun = false
    for (let i = 0; i < c.length; i++) {
      if (Math.abs(c[i]) >= threshold) {
        count++
        if (!inRun) (runs++, (firstAt ??= i / a.sampleRate))
        inRun = true
      } else inRun = false
    }
  }
  return { count, runs, firstAt }
}

// ---------------------------------------------------------------- WAV
export function encodeWav(a: Audio, bits: 16 | 24 = 16): Buffer {
  const n = a.channels[0]?.length ?? 0
  const ch = a.channels.length
  const bps = bits / 8
  const buf = Buffer.alloc(44 + n * ch * bps)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * ch * bps, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22)
  buf.writeUInt32LE(a.sampleRate, 24); buf.writeUInt32LE(a.sampleRate * ch * bps, 28); buf.writeUInt16LE(ch * bps, 32); buf.writeUInt16LE(bits, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * ch * bps, 40)
  let o = 44
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, a.channels[c][i]))
      if (bits === 16) buf.writeInt16LE(Math.round(v * 32767), o)
      else buf.writeIntLE(Math.round(v * 8388607), o, 3)
      o += bps
    }
  return buf
}
/** Decode PCM WAV (8/16/24/32-bit integer or 32/64-bit float, any channel count). */
export function decodeWav(b: Buffer): Audio {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file.')
  let o = 12
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4)
    const len = b.readUInt32LE(o + 4)
    if (id === 'fmt ') {
      let format = b.readUInt16LE(o + 8)
      if (format === 0xfffe) format = b.readUInt16LE(o + 32) // WAVE_FORMAT_EXTENSIBLE: sub-format GUID starts with the format code
      fmt = { format, channels: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) }
    } else if (id === 'data' && fmt) {
      const bps = fmt.bits / 8
      const end = Math.min(b.length, o + 8 + len)
      const n = Math.floor((end - o - 8) / (bps * fmt.channels))
      const channels = Array.from({ length: fmt.channels }, () => new Float32Array(n))
      let p = o + 8
      for (let i = 0; i < n; i++)
        for (let c = 0; c < fmt.channels; c++) {
          let v: number
          if (fmt.format === 3) v = fmt.bits === 64 ? b.readDoubleLE(p) : b.readFloatLE(p)
          else if (fmt.bits === 8) v = (b[p] - 128) / 128
          else if (fmt.bits === 16) v = b.readInt16LE(p) / 32768
          else if (fmt.bits === 24) v = b.readIntLE(p, 3) / 8388608
          else v = b.readInt32LE(p) / 2147483648
          channels[c][i] = v
          p += bps
        }
      return { sampleRate: fmt.rate, channels }
    }
    o += 8 + len + (len % 2)
  }
  throw new Error('WAV file has no audio data.')
}
