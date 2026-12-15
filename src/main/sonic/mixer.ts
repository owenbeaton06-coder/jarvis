// SONIC INTELLIGENCE — the mixer and mastering chain. Every track is rendered by the synthesis engine,
// then: 3-band EQ (low shelf 200 Hz, peak 1 kHz, high shelf 6 kHz) → compressor → gain automation →
// equal-power pan → sends to a shared algorithmic reverb (Freeverb-style comb/all-pass network) and a
// tempo-synced feedback delay. Mute and solo follow console rules (any solo mutes every non-soloed track).
// The master bus: stereo-linked glue compression → loudness normalisation to the target (ITU-R BS.1770
// integrated LUFS) → look-ahead peak limiter at the ceiling. A report states what was measured afterwards.
import { beatsPerBar, instrument } from '@shared/sonicTheory'
import type { CompositionDoc, Mix, Track } from './compose'
import { biquad, filter, fromDb, lufs, peak, truePeak, clipping, type Audio } from './dsp'
import { renderTrack, type Source } from './synth'

export interface MixReport {
  seconds: number
  sampleRate: number
  lufs: number
  truePeakDb: number
  peakDb: number
  clipping: { count: number; runs: number; firstAt: number | null }
  normalisedByDb: number
  limiterMaxReductionDb: number
  tracks: { id: string; name: string; peakDb: number; audible: boolean }[]
  notes: string[]
}

// ---------------------------------------------------------------- processors
/** Feed-forward compressor (peak envelope follower, soft knee 6 dB), in place. Returns max gain reduction (dB). */
export function compress(chs: Float32Array[], sr: number, thresholdDb: number, ratio: number, attack = 0.01, release = 0.12, makeupDb = 0): number {
  if (ratio <= 1) return 0
  const n = chs[0].length
  const a = Math.exp(-1 / (attack * sr))
  const r = Math.exp(-1 / (release * sr))
  const knee = 6
  const mk = fromDb(makeupDb)
  let env = 0
  let maxGr = 0
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const c of chs) x = Math.max(x, Math.abs(c[i]))
    env = x > env ? a * env + (1 - a) * x : r * env + (1 - r) * x
    const lev = 20 * Math.log10(env + 1e-9)
    const over = lev - thresholdDb
    let gr = 0
    if (over > knee / 2) gr = over * (1 - 1 / ratio)
    else if (over > -knee / 2) gr = ((1 - 1 / ratio) * (over + knee / 2) ** 2) / (2 * knee)
    if (gr > maxGr) maxGr = gr
    const g = Math.pow(10, -gr / 20) * mk
    for (const c of chs) c[i] *= g
  }
  return maxGr
}

/** Look-ahead brick-wall limiter (5 ms look-ahead, 80 ms release), in place. Returns max reduction (dB). */
export function limit(chs: Float32Array[], sr: number, ceilingDb: number): number {
  const ceil = fromDb(ceilingDb)
  const n = chs[0].length
  const la = Math.max(1, Math.round(0.005 * sr))
  const rel = Math.exp(-1 / (0.08 * sr))
  // Required gain per sample, then a running minimum over the look-ahead window, then smoothed release.
  const need = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const c of chs) x = Math.max(x, Math.abs(c[i]))
    need[i] = x > ceil ? ceil / x : 1
  }
  const g = new Float32Array(n)
  // Sliding-window minimum (monotonic deque) over [i, i + la].
  const dq = new Int32Array(n)
  let h = 0
  let t = 0
  let j = 0
  for (let i = 0; i < n; i++) {
    while (j < n && j <= i + la) {
      while (t > h && need[dq[t - 1]] >= need[j]) t--
      dq[t++] = j++
    }
    while (dq[h] < i) h++
    g[i] = need[dq[h]]
  }
  let cur = 1
  let maxRed = 1
  for (let i = 0; i < n; i++) {
    cur = g[i] < cur ? g[i] : rel * cur + (1 - rel) * Math.min(1, g[i])
    if (cur > g[i]) cur = g[i]
    if (cur < maxRed) maxRed = cur
    for (const c of chs) c[i] *= cur
  }
  return -20 * Math.log10(maxRed)
}

/** Freeverb-style stereo reverb (8 damped combs + 4 all-passes per side). Returns a wet stereo buffer. */
export function reverb(input: Float32Array, sr: number, size = 0.84, damp = 0.25): [Float32Array, Float32Array] {
  const scale = sr / 44100
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
  const alls = [556, 441, 341, 225]
  const side = (spread: number): Float32Array => {
    const out = new Float32Array(input.length)
    const cb = combs.map((l) => ({ buf: new Float32Array(Math.round((l + spread) * scale)), i: 0, store: 0 }))
    const ab = alls.map((l) => ({ buf: new Float32Array(Math.round((l + spread) * scale)), i: 0 }))
    for (let n = 0; n < input.length; n++) {
      const x = input[n] * 0.015
      let y = 0
      for (const c of cb) {
        const o = c.buf[c.i]
        c.store = o * (1 - damp) + c.store * damp
        c.buf[c.i] = x + c.store * size
        if (++c.i >= c.buf.length) c.i = 0
        y += o
      }
      for (const a of ab) {
        const o = a.buf[a.i]
        a.buf[a.i] = y + o * 0.5
        if (++a.i >= a.buf.length) a.i = 0
        y = o - y
      }
      out[n] = y
    }
    return out
  }
  return [side(0), side(23)]
}

/** Feedback delay with a low-pass in the loop (ping-pong across the stereo field). */
export function delay(input: Float32Array, sr: number, seconds: number, feedback = 0.35): [Float32Array, Float32Array] {
  const d = Math.max(1, Math.round(seconds * sr))
  const L = new Float32Array(input.length)
  const R = new Float32Array(input.length)
  let lp = 0
  for (let i = 0; i < input.length; i++) {
    const fromR = i >= d ? R[i - d] : 0
    const fromL = i >= d ? L[i - d] : 0
    lp = 0.7 * lp + 0.3 * fromR
    L[i] = (i >= d ? input[i - d] : 0) + lp * feedback
    R[i] = fromL * feedback
  }
  return [L, R]
}

/** Gain automation: breakpoints {beat, db} linearly interpolated (in dB) across the track. */
export function automate(x: Float32Array, points: { beat: number; db: number }[], bpm: number, sr: number): void {
  if (!points.length) return
  const pts = [...points].sort((a, b) => a.beat - b.beat).map((p) => ({ i: Math.round((p.beat * 60 * sr) / bpm), db: p.db }))
  let k = 0
  for (let i = 0; i < x.length; i++) {
    while (k < pts.length - 1 && pts[k + 1].i <= i) k++
    let d: number
    if (i <= pts[0].i) d = pts[0].db
    else if (k >= pts.length - 1) d = pts[pts.length - 1].db
    else d = pts[k].db + ((pts[k + 1].db - pts[k].db) * (i - pts[k].i)) / Math.max(1, pts[k + 1].i - pts[k].i)
    x[i] *= Math.pow(10, d / 20)
  }
}

export function eq3(x: Float32Array, sr: number, e: Mix['eq']): void {
  if (e.low) filter(x, biquad('lowshelf', 200, sr, Math.SQRT1_2, e.low))
  if (e.mid) filter(x, biquad('peak', 1000, sr, 0.9, e.mid))
  if (e.high) filter(x, biquad('highshelf', 6000, sr, Math.SQRT1_2, e.high))
}

export const audible = (t: Track, all: Track[]) => !t.mix.mute && (!all.some((x) => x.mix.solo) || t.mix.solo)

// ---------------------------------------------------------------- the render
export interface RenderOptions {
  sampleRate?: number
  source?: Source | null
  /** Return each track's processed stereo stem as well as the master. */
  stems?: boolean
  /** Render a range only (bars, inclusive start, exclusive end) — used for looping a section. */
  bars?: [number, number] | null
  cancelled?: () => boolean
  progress?: (p: number, step: string) => void
  /** Skip the master chain (for raw stems). */
  raw?: boolean
}

export function renderMix(doc: CompositionDoc, o: RenderOptions = {}): { master: Audio; stems: Record<string, Audio>; report: MixReport } {
  const sr = o.sampleRate ?? 44100
  const bpb = beatsPerBar(doc.meter)
  const totalBars = doc.sections.reduce((s, x) => s + x.bars, 0)
  const [b0, b1] = o.bars ?? [0, totalBars]
  const offsetBeats = b0 * bpb
  const beats = (b1 - b0) * bpb
  const tail = o.bars ? 0.25 : 2.5
  const seconds = (beats * 60) / doc.bpm + tail
  const n = Math.ceil(seconds * sr)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const revBus = new Float32Array(n)
  const dlyBus = new Float32Array(n)
  const stems: Record<string, Audio> = {}
  const reportTracks: MixReport['tracks'] = []
  const cancelled = o.cancelled ?? (() => false)
  const live = doc.tracks.filter((t) => audible(t, doc.tracks))
  doc.tracks.forEach((t, ti) => {
    if (cancelled()) throw new Error('Cancelled')
    o.progress?.(ti / (doc.tracks.length + 2), `Rendering ${t.name}`)
    const on = live.includes(t)
    if (!on && !o.stems) {
      reportTracks.push({ id: t.id, name: t.name, peakDb: -Infinity, audible: false })
      return
    }
    const notes = t.notes.filter((x) => x.start >= offsetBeats && x.start < offsetBeats + beats).map((x) => ({ ...x, start: x.start - offsetBeats }))
    const x = renderTrack(instrument(t.instrument), notes, doc.bpm, sr, seconds, o.source ?? null, cancelled)
    eq3(x, sr, t.mix.eq)
    compress([x], sr, t.mix.comp.threshold, t.mix.comp.ratio, t.instrument === 'drums' ? 0.003 : 0.01)
    const g = fromDb(t.mix.gainDb)
    for (let i = 0; i < n; i++) x[i] *= g
    automate(x, t.mix.automation.map((p) => ({ beat: p.beat - offsetBeats, db: p.db })), doc.bpm, sr)
    const pan = Math.max(-1, Math.min(1, t.mix.pan))
    const gl = Math.cos(((pan + 1) * Math.PI) / 4)
    const gr = Math.sin(((pan + 1) * Math.PI) / 4)
    const pk = peak(x)
    reportTracks.push({ id: t.id, name: t.name, peakDb: 20 * Math.log10(pk + 1e-9), audible: on })
    if (o.stems) {
      const sl = new Float32Array(n)
      const sR = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        sl[i] = x[i] * gl
        sR[i] = x[i] * gr
      }
      stems[t.id] = { sampleRate: sr, channels: [sl, sR] }
    }
    if (!on) return
    for (let i = 0; i < n; i++) {
      L[i] += x[i] * gl
      R[i] += x[i] * gr
      revBus[i] += x[i] * t.mix.reverb
      dlyBus[i] += x[i] * t.mix.delay
    }
  })
  if (cancelled()) throw new Error('Cancelled')
  o.progress?.(doc.tracks.length / (doc.tracks.length + 2), 'Reverb and delay')
  if (live.some((t) => t.mix.reverb > 0)) {
    const [rl, rr] = reverb(revBus, sr)
    for (let i = 0; i < n; i++) {
      L[i] += rl[i]
      R[i] += rr[i]
    }
  }
  if (live.some((t) => t.mix.delay > 0)) {
    const [dl, dr] = delay(dlyBus, sr, (60 / doc.bpm) * 0.75)
    for (let i = 0; i < n; i++) {
      L[i] += dl[i] * 0.6
      R[i] += dr[i] * 0.6
    }
  }
  const notes: string[] = []
  let normalisedByDb = 0
  let limiterMax = 0
  const master: Audio = { sampleRate: sr, channels: [L, R] }
  if (!o.raw) {
    if (cancelled()) throw new Error('Cancelled')
    o.progress?.((doc.tracks.length + 1) / (doc.tracks.length + 2), 'Mastering')
    // Glue: gentle bus compression (2:1 above −18 dBFS) scaled by the glue amount.
    const glue = Math.max(0, Math.min(1, doc.master.glue))
    if (glue > 0) {
      const gr = compress([L, R], sr, -18, 1 + glue * 1.5, 0.03, 0.25)
      notes.push(`Bus compression ${(1 + glue * 1.5).toFixed(1)}:1 above −18 dBFS (up to ${gr.toFixed(1)} dB of reduction).`)
    }
    // Loudness: normalise to the target, then limit at the ceiling. (Loudness is re-measured afterwards.)
    const before = lufs(master)
    if (Number.isFinite(before)) {
      normalisedByDb = Math.max(-30, Math.min(24, doc.master.targetLufs - before))
      const g = fromDb(normalisedByDb)
      for (const c of master.channels) for (let i = 0; i < n; i++) c[i] *= g
    }
    limiterMax = limit([L, R], sr, doc.master.ceilingDb - 0.3)
    // True-peak safety: oversampled peak can exceed the sample peak; trim if it does.
    const tp = truePeak(master)
    if (tp > doc.master.ceilingDb) {
      const g = fromDb(doc.master.ceilingDb - tp - 0.05)
      for (const c of master.channels) for (let i = 0; i < n; i++) c[i] *= g
      notes.push(`Trimmed ${(tp - doc.master.ceilingDb + 0.05).toFixed(2)} dB so inter-sample peaks stay under ${doc.master.ceilingDb} dBTP.`)
    }
    notes.push(`Loudness moved ${normalisedByDb >= 0 ? '+' : ''}${normalisedByDb.toFixed(1)} dB toward ${doc.master.targetLufs} LUFS; limiter ceiling ${doc.master.ceilingDb} dBTP (max ${limiterMax.toFixed(1)} dB reduction).`)
    if (limiterMax > 6) notes.push('The limiter worked hard (over 6 dB); lowering the target loudness would keep more dynamics.')
  }
  const report: MixReport = {
    seconds,
    sampleRate: sr,
    lufs: lufs(master),
    truePeakDb: truePeak(master),
    peakDb: 20 * Math.log10(Math.max(peak(L), peak(R)) + 1e-9),
    clipping: clipping(master),
    normalisedByDb,
    limiterMaxReductionDb: limiterMax,
    tracks: reportTracks,
    notes
  }
  o.progress?.(1, 'Done')
  return { master, stems, report }
}
