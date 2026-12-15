// SONIC INTELLIGENCE — the audio-intelligence engine: measures a sound and explains it.
//   level: peak, RMS, integrated loudness (LUFS), crest factor, noise floor, DC offset, clipping;
//   pitch: YIN fundamental-frequency track, the dominant note and its deviation in cents;
//   spectrum: partials (peak-picked), harmonicity, inharmonicity, waveform-shape estimate, centroid,
//     roll-off, flatness, bandwidth;
//   time: amplitude envelope (attack/decay/sustain/release estimate), onsets (spectral flux), tempo
//     (onset autocorrelation), segments (silence/tone/noise);
//   harmony: chroma and key (Krumhansl–Schmuckler); the chord implied by the sound's own overtones;
//   identity: a labelled heuristic sound type (beep/sine tone, bell, pluck, sustained harmonic, percussive,
//     noise) — measured features, never a guessed source.
import { detectKey, keyName, nearestNote, NOTE_NAMES, type Key } from '@shared/sonicTheory'
import { clipping, db, envelope, fft, hann, lufs, mixdown, nextPow2, peak, peaks, rms, spectrogram, spectrum, type Audio } from './dsp'

export interface Partial {
  freq: number
  db: number
  ratio: number | null
  note: string
  cents: number
}
export interface Analysis {
  duration: number
  sampleRate: number
  channels: number
  level: { peakDb: number; rmsDb: number; lufs: number; crestDb: number; noiseFloorDb: number; dcOffset: number; clipping: { count: number; runs: number; firstAt: number | null } }
  pitch: { f0: number | null; note: string | null; midi: number | null; cents: number | null; confidence: number; track: { t: number; f: number | null; c: number }[]; stability: number | null }
  spectrum: { partials: Partial[]; harmonicity: number; inharmonicity: number | null; shape: string; centroid: number; rolloff: number; flatness: number; bandwidth: number }
  time: { envelope: { attack: number; decay: number; sustain: number; release: number }; onsets: number[]; tempo: { bpm: number | null; confidence: number; note: string }; segments: { start: number; end: number; kind: 'silence' | 'tone' | 'noise' }[] }
  harmony: { chroma: number[]; key: Key | null; keyName: string | null; keyConfidence: number; candidates: { key: string; r: number }[]; overtoneChord: string[] }
  identity: { type: string; reasons: string[]; label: string }
  interpretation: string[]
  visual: { peaks: [number, number][]; spectrum: { f: number; db: number }[]; spectrogram: { db: number[][]; times: number[]; freqs: number[] } }
}

/** YIN fundamental-frequency estimate for one frame (returns frequency and aperiodicity-based confidence). */
export function yin(frame: Float32Array, sampleRate: number, fmin = 40, fmax = 2000, threshold = 0.12): { f: number | null; c: number } {
  const maxLag = Math.min(Math.floor(sampleRate / fmin), frame.length >> 1)
  const minLag = Math.max(2, Math.floor(sampleRate / fmax))
  const d = new Float64Array(maxLag + 1)
  for (let tau = 1; tau <= maxLag; tau++) {
    let s = 0
    for (let i = 0; i < frame.length - maxLag; i++) {
      const x = frame[i] - frame[i + tau]
      s += x * x
    }
    d[tau] = s
  }
  // Cumulative mean normalised difference.
  const cmnd = new Float64Array(maxLag + 1)
  cmnd[0] = 1
  let run = 0
  for (let tau = 1; tau <= maxLag; tau++) {
    run += d[tau]
    cmnd[tau] = run ? (d[tau] * tau) / run : 1
  }
  let tau = -1
  for (let t = minLag; t <= maxLag; t++)
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++
      tau = t
      break
    }
  if (tau < 0) return { f: null, c: 0 }
  // Parabolic interpolation around the minimum.
  const a = cmnd[tau - 1] ?? cmnd[tau]
  const b = cmnd[tau]
  const c = cmnd[tau + 1] ?? cmnd[tau]
  const shift = a + c - 2 * b ? (a - c) / (2 * (a + c - 2 * b)) : 0
  return { f: sampleRate / (tau + shift), c: Math.max(0, Math.min(1, 1 - b)) }
}

/** Spectral flux onset strength per hop, and the detected onset times (adaptive threshold). */
export function onsets(x: Float32Array, sampleRate: number, hop = 512, size = 1024): { strength: Float32Array; times: number[] } {
  const w = hann(size)
  const frames = Math.max(1, Math.floor((x.length - size) / hop) + 1)
  const strength = new Float32Array(frames)
  const energy = new Float64Array(frames)
  // Flux against silence for the first frame, so a sound that starts immediately has an onset at 0.
  let prev = new Float64Array(size / 2)
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) re[i] = (x[f * hop + i] ?? 0) * w[i]
    for (let i = 0; i < size; i++) energy[f] += re[i] * re[i]
    fft(re, im)
    const mag = new Float64Array(size / 2)
    for (let k = 0; k < size / 2; k++) mag[k] = Math.log1p(100 * Math.hypot(re[k], im[k]))
    let s = 0
    for (let k = 0; k < size / 2; k++) s += Math.max(0, mag[k] - prev[k])
    strength[f] = s
    prev = mag
  }
  const times: number[] = []
  const win = 8
  let gmax = 0
  for (const v of strength) gmax = Math.max(gmax, v)
  for (let f = 0; f < frames; f++) {
    let m = 0
    for (let j = Math.max(0, f - win); j <= Math.min(frames - 1, f + win); j++) m += strength[j]
    m /= 2 * win + 1
    const max = Math.max(...Array.from(strength.subarray(Math.max(0, f - 3), Math.min(frames, f + 4))))
    // A peak in spectral flux, well above its neighbourhood and the sound's strongest onset, with energy not
    // falling (spectral splatter as a sound stops is an offset, not an onset).
    const rising = f === 0 || energy[f] >= 0.6 * energy[f - 1]
    // …and the sound must carry on for 80 ms after the frame's centre (a cut-off at the very end is not an onset).
    const c0 = f * hop + size / 2
    const span = Math.round(0.08 * sampleRate)
    let post = 0
    let own = 0
    for (let i = 0; i < span; i++) post += (x[c0 + i] ?? 0) ** 2
    for (let i = 0; i < size; i++) own += (x[f * hop + i] ?? 0) ** 2
    const continues = Math.sqrt(post / span) >= 0.45 * Math.sqrt(own / size)
    // …and still be sounding a frame later (a note ending splatters flux, then goes quiet).
    const sustains = f + 1 < frames && energy[f + 1] >= 0.4 * energy[f]
    if (strength[f] === max && strength[f] > m * 1.5 + 0.5 && strength[f] > 0.15 * gmax && energy[f] > 1e-8 && rising && continues && sustains && (!times.length || (f * hop) / sampleRate - times[times.length - 1] > 0.05)) times.push((f * hop) / sampleRate)
  }
  return { strength, times }
}

/** Tempo from the autocorrelation of onset strength (60–200 BPM), with a confidence. */
export function tempo(strength: Float32Array, sampleRate: number, hop = 512, onsetCount = 0): { bpm: number | null; confidence: number; note: string } {
  if (onsetCount < 3) return { bpm: null, confidence: 0, note: onsetCount <= 1 ? 'A single event: no tempo of its own (the composition sets one).' : 'Too few onsets to measure a tempo.' }
  const fps = sampleRate / hop
  const mean = strength.reduce((s, v) => s + v, 0) / strength.length
  const x = Array.from(strength, (v) => v - mean)
  let best = { lag: 0, r: -Infinity }
  const r0 = x.reduce((s, v) => s + v * v, 0) || 1
  const rs: number[] = []
  for (let bpm = 60; bpm <= 200; bpm++) {
    const lag = Math.round((60 * fps) / bpm)
    let r = 0
    for (let i = 0; i + lag < x.length; i++) r += x[i] * x[i + lag]
    rs.push(r / r0)
    if (r / r0 > best.r) best = { lag, r: r / r0 }
  }
  const bpm = (60 * fps) / best.lag
  const sorted = [...rs].sort((a, b) => b - a)
  return { bpm: Math.round(bpm * 10) / 10, confidence: Math.max(0, Math.min(1, best.r - (sorted[5] ?? 0))), note: 'From the autocorrelation of onset strength.' }
}

/** Chroma (12 pitch-class energies) from the magnitude spectrum of the whole sound. */
export function chroma(x: Float32Array, sampleRate: number): number[] {
  const c = new Array(12).fill(0)
  const size = 8192
  const w = hann(size)
  const hop = size / 2
  for (let s = 0; s + size <= Math.max(x.length, size); s += hop) {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) re[i] = (x[s + i] ?? 0) * w[i]
    fft(re, im)
    for (let k = 2; k < size / 2; k++) {
      const f = (k * sampleRate) / size
      if (f < 55 || f > 4000) continue
      const pc = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12 + 9) % 12
      c[pc] += Math.hypot(re[k], im[k])
    }
    if (x.length < size) break
  }
  const m = Math.max(...c, 1e-12)
  return c.map((v) => v / m)
}

export function analyze(a: Audio): Analysis {
  const sr = a.sampleRate
  const x = mixdown(a)
  const duration = x.length / sr
  // ---- level
  const pk = peak(x)
  const r = rms(x)
  const frameRms = Array.from(envelope(x, Math.round(sr * 0.02))).map((v) => db(v))
  const sortedRms = [...frameRms].sort((p, q) => p - q)
  const noiseFloorDb = sortedRms[Math.floor(sortedRms.length * 0.1)] ?? -120
  const dc = x.reduce((s, v) => s + v, 0) / Math.max(1, x.length)
  const level = { peakDb: db(pk), rmsDb: db(r), lufs: lufs(a), crestDb: db(pk) - db(r), noiseFloorDb, dcOffset: dc, clipping: clipping(a) }
  // ---- pitch track (YIN), on frames above the noise floor
  const size = 2048
  // At most ~300 pitch frames however long the file (YIN is quadratic in the lag range).
  const hop = Math.max(1024, Math.floor((x.length - size) / 300))
  const track: { t: number; f: number | null; c: number }[] = []
  // Voicing gate: 12 dB over the noise floor, but never above 24 dB under the loudest frame (a steady tone's
  // 10th-percentile level is the tone itself, not noise).
  const loudestDb = sortedRms[sortedRms.length - 1] ?? -120
  const gate = Math.max(-60, Math.min(noiseFloorDb + 12, loudestDb - 24))
  for (let s = 0; s + size <= x.length; s += hop) {
    const frame = x.subarray(s, s + size)
    if (db(rms(frame)) < gate) {
      track.push({ t: s / sr, f: null, c: 0 })
      continue
    }
    const y = yin(frame, sr)
    track.push({ t: s / sr, ...y })
  }
  const voiced = track.filter((p) => p.f !== null && p.c > 0.6)
  const fs = voiced.map((p) => p.f as number).sort((p, q) => p - q)
  const f0 = fs.length ? fs[Math.floor(fs.length / 2)] : null
  const nn = f0 ? nearestNote(f0) : null
  const stability = fs.length > 2 ? 1200 * Math.log2(fs[Math.floor(fs.length * 0.9)] / fs[Math.floor(fs.length * 0.1)]) : null
  // ---- spectrum of the loudest steady stretch
  const env = envelope(x, Math.round(sr * 0.05))
  const loudIdx = env.indexOf(Math.max(...Array.from(env)))
  const winLen = Math.min(nextPow2(Math.round(sr * 0.5)), nextPow2(x.length))
  const start = Math.max(0, Math.min(x.length - winLen, loudIdx * Math.round(sr * 0.05) - winLen / 4))
  const seg = new Float32Array(winLen)
  const hw = hann(winLen)
  for (let i = 0; i < winLen; i++) seg[i] = (x[start + i] ?? 0) * hw[i]
  const sp = spectrum(seg, winLen * 2)
  const binHz = sr / sp.size
  const magDb = Array.from(sp.mag, (m) => db(m / (winLen / 4)))
  const maxDb = Math.max(...magDb)
  const peaksIdx: number[] = []
  for (let k = 2; k < magDb.length - 2; k++) if (magDb[k] > magDb[k - 1] && magDb[k] >= magDb[k + 1] && magDb[k] > maxDb - 60 && k * binHz > 20) peaksIdx.push(k)
  peaksIdx.sort((p, q) => magDb[q] - magDb[p])
  const top = peaksIdx.slice(0, 16).sort((p, q) => p - q)
  const refine = (k: number) => {
    const al = magDb[k - 1], be = magDb[k], ga = magDb[k + 1]
    const p = al - 2 * be + ga ? (0.5 * (al - ga)) / (al - 2 * be + ga) : 0
    return (k + p) * binHz
  }
  const base = f0 ?? (top.length ? refine(top[0]) : null)
  const partials: Partial[] = top.map((k) => {
    const f = refine(k)
    const n = nearestNote(f)
    return { freq: f, db: magDb[k] - maxDb, ratio: base ? f / base : null, note: n.name, cents: n.cents }
  })
  const harm = partials.filter((p) => p.ratio && p.ratio > 0.9)
  const harmonicity = harm.length ? harm.filter((p) => Math.abs(p.ratio! - Math.round(p.ratio!)) < 0.04).length / harm.length : 0
  const inharmonicity = harm.length ? harm.reduce((s, p) => s + Math.abs(p.ratio! - Math.round(p.ratio!)), 0) / harm.length : null
  const energy = sp.mag.reduce((s, m) => s + m * m, 0) || 1
  let cen = 0
  for (let k = 0; k < sp.mag.length; k++) cen += k * binHz * sp.mag[k] * sp.mag[k]
  const centroid = cen / energy
  let acc = 0
  let rolloff = 0
  for (let k = 0; k < sp.mag.length; k++) {
    acc += sp.mag[k] * sp.mag[k]
    if (acc >= 0.85 * energy) {
      rolloff = k * binHz
      break
    }
  }
  const geo = Math.exp(sp.mag.reduce((s, m) => s + Math.log(m + 1e-12), 0) / sp.mag.length)
  const ari = sp.mag.reduce((s, m) => s + m, 0) / sp.mag.length
  const flatness = ari ? geo / ari : 0
  let bw = 0
  for (let k = 0; k < sp.mag.length; k++) bw += (k * binHz - centroid) ** 2 * sp.mag[k] * sp.mag[k]
  const bandwidth = Math.sqrt(bw / energy)
  // Waveform shape from harmonic amplitudes relative to the fundamental.
  const hAmp = (n: number) => partials.find((p) => p.ratio && Math.abs(p.ratio - n) < 0.05)?.db ?? -120
  const odd = [3, 5, 7].map(hAmp)
  const even = [2, 4, 6].map(hAmp)
  const shape = harm.length <= 1 || Math.max(...odd, ...even) < -40 ? 'sine-like (almost pure fundamental)' : Math.max(...even) < -35 && Math.max(...odd) > -30 ? 'square-like (odd harmonics)' : Math.max(...even) > -30 && Math.max(...odd) > -30 ? 'sawtooth-like (all harmonics)' : harmonicity < 0.5 ? 'inharmonic (bell or metallic)' : 'harmonic, mixed'
  // ---- envelope (ADSR estimate)
  const envDb = Array.from(env, (v) => db(v))
  const pkI = envDb.indexOf(Math.max(...envDb))
  const pkDb = envDb[pkI]
  const step = 0.05
  const attack = pkI * step
  let decayEnd = pkI
  while (decayEnd + 1 < envDb.length && envDb[decayEnd + 1] < envDb[decayEnd] - 0.5 && envDb[decayEnd + 1] > pkDb - 20) decayEnd++
  const sustainSlice = envDb.slice(decayEnd, Math.max(decayEnd + 1, envDb.length - Math.max(1, Math.round(0.15 / step))))
  const sustain = sustainSlice.length ? Math.pow(10, (sustainSlice.reduce((s, v) => s + v, 0) / sustainSlice.length - pkDb) / 20) : 0
  let relStart = envDb.length - 1
  while (relStart > pkI && envDb[relStart] < pkDb - 40) relStart--
  let rel = relStart
  while (rel > pkI && envDb[rel - 1] < envDb[rel] + 3) rel--
  const envelopeEst = { attack, decay: (decayEnd - pkI) * step, sustain: Math.min(1, sustain), release: (relStart - rel) * step }
  // ---- onsets, tempo, segments
  const on = onsets(x, sr)
  const tp = tempo(on.strength, sr, 512, on.times.length)
  const segments: Analysis['time']['segments'] = []
  const segStep = 0.05
  let cur: { start: number; end: number; kind: 'silence' | 'tone' | 'noise' } | null = null
  for (let i = 0; i < envDb.length; i++) {
    const t = i * segStep
    const silent = envDb[i] < gate
    const vp = track.find((p) => Math.abs(p.t - t) < 0.06)
    const kind = silent ? 'silence' : vp?.f && vp.c > 0.6 ? 'tone' : 'noise'
    if (cur && cur.kind === kind) cur.end = t + segStep
    else {
      if (cur) segments.push(cur)
      cur = { start: t, end: t + segStep, kind }
    }
  }
  if (cur) segments.push(cur)
  // ---- harmony
  const ch = chroma(x, sr)
  const voicedRatio = track.length ? voiced.length / track.length : 0
  const k = voicedRatio > 0.05 || flatness < 0.3 ? detectKey(ch) : null
  const overtoneChord = [...new Set(partials.filter((p) => p.db > -40).map((p) => p.note.replace(/-?\d+$/, '')))].slice(0, 5)
  // ---- identity (heuristic, labelled)
  const reasons: string[] = []
  let type: string
  if (flatness > 0.4 && !f0) {
    type = 'noise'
    reasons.push(`flat spectrum (flatness ${flatness.toFixed(2)}) and no stable pitch`)
  } else if (envelopeEst.attack < 0.02 && duration < 0.6 && !f0) {
    type = 'percussive'
    reasons.push('very fast attack, short, unpitched')
  } else if (f0 && shape.startsWith('sine') && (stability ?? 0) < 30) {
    type = 'beep / pure tone'
    reasons.push(`stable pitch (${(stability ?? 0).toFixed(0)} cents spread), almost no overtones`)
  } else if (f0 && harmonicity < 0.5) {
    type = 'bell / metallic tone'
    reasons.push(`inharmonic partials (harmonicity ${harmonicity.toFixed(2)})`)
  } else if (f0 && envelopeEst.sustain < 0.25 && envelopeEst.attack < 0.05) {
    type = 'plucked or struck tone'
    reasons.push('fast attack, decaying without sustain')
  } else if (f0) {
    type = 'sustained harmonic tone'
    reasons.push(`pitched, ${shape}`)
  } else {
    type = 'complex sound'
    reasons.push('no single stable pitch; mixed spectrum')
  }
  // ---- interpretation (what a composer could do with it)
  const interp: string[] = []
  if (nn) interp.push(`Its pitch is ${nn.name} (${f0!.toFixed(1)} Hz, ${nn.cents >= 0 ? '+' : ''}${nn.cents} cents): a natural tonic, or the fifth/third of ${NOTE_NAMES[(nn.midi + 5) % 12]} / ${NOTE_NAMES[(nn.midi + 8) % 12]}.`)
  if (k && voicedRatio > 0.05 && k.confidence >= 0.1) interp.push(`Pitch content fits ${keyName(k.key)} best (confidence ${k.confidence.toFixed(2)}).`)
  if (envelopeEst.attack < 0.02) interp.push('Its sharp attack makes it usable as a rhythmic accent or percussion voice.')
  if (duration < 1) interp.push(`At ${duration.toFixed(2)} s it suits a motif cell: repeated, transposed and developed into a theme.`)
  if (overtoneChord.length >= 3) interp.push(`Its overtones outline ${overtoneChord.join('–')}: a chord the sound already contains.`)
  if (on.times.length >= 2) interp.push(`It has ${on.times.length} onsets — their spacing can seed the rhythm${tp.bpm ? ` (about ${Math.round(tp.bpm)} BPM)` : ''}.`)
  return {
    duration,
    sampleRate: sr,
    channels: a.channels.length,
    level,
    pitch: { f0, note: nn?.name ?? null, midi: nn?.midi ?? null, cents: nn?.cents ?? null, confidence: voiced.length ? voiced.reduce((s, p) => s + p.c, 0) / voiced.length : 0, track: track.filter((_, i) => i % Math.max(1, Math.ceil(track.length / 400)) === 0), stability },
    spectrum: { partials, harmonicity, inharmonicity, shape, centroid, rolloff, flatness, bandwidth },
    time: { envelope: envelopeEst, onsets: on.times, tempo: tp, segments },
    harmony: { chroma: ch, key: k?.key ?? null, keyName: k ? keyName(k.key) : null, keyConfidence: k?.confidence ?? 0, candidates: (k?.ranked ?? []).map((c) => ({ key: keyName(c.key), r: Math.round(c.r * 100) / 100 })), overtoneChord },
    identity: { type, reasons, label: 'Heuristic from measured features (not a trained instrument classifier).' },
    interpretation: interp,
    visual: { peaks: peaks(x, 800), spectrum: logSpectrum(sp.mag, binHz, maxDb), spectrogram: spectrogram(x, sr, { bins: 96, maxFrames: 400 }) }
  }
}

/** The magnitude spectrum on ~200 log-spaced points (dB relative to the peak), for display. */
function logSpectrum(mag: Float64Array, binHz: number, maxDb: number): { f: number; db: number }[] {
  const out: { f: number; db: number }[] = []
  const fmax = binHz * (mag.length - 1)
  for (let i = 0; i < 200; i++) {
    const f = 20 * Math.pow(fmax / 20, i / 199)
    const k = Math.min(mag.length - 1, Math.round(f / binHz))
    let m = 0
    for (let j = Math.max(0, k - 1); j <= Math.min(mag.length - 1, k + 1); j++) m = Math.max(m, mag[j])
    out.push({ f, db: Math.max(-100, db(m / 1) - maxDb - db(1)) })
  }
  return out
}

/** A mono 16-bit test tone (sine) — the canonical beep used by tests and the demo. */
export function beep(freq = 440, seconds = 0.5, sampleRate = 44100, amp = 0.5): Audio {
  const n = Math.round(seconds * sampleRate)
  const x = new Float32Array(n)
  const fade = Math.round(0.005 * sampleRate)
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate) * Math.min(1, i / fade, (n - i) / fade)
  return { sampleRate, channels: [x] }
}

/** Display visuals for any audio (waveform peaks, averaged log spectrum, spectrogram) without a full analysis. */
export function visuals(a: Audio): Analysis['visual'] {
  const x = mixdown(a)
  const sr = a.sampleRate
  const size = 8192
  const w = hann(size)
  const acc = new Float64Array(size / 2 + 1)
  const frames = Math.max(1, Math.min(24, Math.floor(x.length / size)))
  const step = Math.max(size, Math.floor(x.length / frames))
  for (let f = 0; f < frames; f++) {
    const seg = new Float64Array(size)
    for (let i = 0; i < size && f * step + i < x.length; i++) seg[i] = x[f * step + i] * w[i]
    const s = spectrum(seg, size)
    for (let k = 0; k < acc.length; k++) acc[k] += s.mag[k] / frames
  }
  const maxDb = Math.max(...Array.from(acc, (m) => db(m)))
  return { peaks: peaks(x, 800), spectrum: logSpectrum(acc, sr / size, maxDb), spectrogram: spectrogram(x, sr, { bins: 96, maxFrames: 400 }) }
}
