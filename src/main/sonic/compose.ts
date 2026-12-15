// SONIC INTELLIGENCE — the composition engine. From a seed (an analysed sound, a text brief, a MIDI idea)
// it decides key, tempo and meter, builds a motif from the seed's pitch, overtones and rhythm, develops it
// (sequence, inversion, augmentation) into themes, lays out a song form, chooses progressions for each
// section, writes melody, counter-melody (checked for parallel fifths/octaves), voice-led harmony, bass,
// drums and parts played by the user's own sound, and sets a starting mix. Deterministic for a given seed;
// any single track or section can be regenerated without touching the rest. Every decision is explained.
import type { Analysis } from './analysis'
import type { Note } from './midi'
import { beatsPerBar, chordPcs, detectKey, diatonicChord, DRUM, freqToMidi, GM_PROGRAM, genre, GENRES, instrument, keyName, NOTE_NAMES, parallelPerfects, romanChord, scaleNotes, scalePcs, snapToScale, structure, voiceLead, type Chord, type Key } from '@shared/sonicTheory'

export interface Mix {
  gainDb: number
  pan: number
  mute: boolean
  solo: boolean
  eq: { low: number; mid: number; high: number }
  comp: { threshold: number; ratio: number }
  reverb: number
  delay: number
  automation: { beat: number; db: number }[]
}
export type Role = 'melody' | 'counter' | 'harmony' | 'pad' | 'bass' | 'drums' | 'source' | 'texture' | 'arp'
export interface Track {
  id: string
  name: string
  instrument: string
  role: Role
  notes: Note[]
  mix: Mix
  seed: number
}
export interface Section {
  id: string
  name: string
  startBar: number
  bars: number
  energy: number
  role: string
  progression: string[]
  chords: Chord[]
  /** A genre for this section only (e.g. a ballad opening in a rock piece); defaults to the piece's genre. */
  style?: string
  /** When set, only these instruments (plus the melody and the bass) play in this section. */
  instruments?: string[]
}
export interface CompositionParams {
  genre: string
  complexity: number
  duration: number
  instrumentation?: string[]
  direction?: string
  bpm?: number | null
  key?: Key | null
  seed?: number
  /** A melodic idea to build from (a MIDI file, a hummed tune, a sequence of beeps). */
  idea?: Idea | null
}
export interface Idea {
  pitches: number[]
  durations: number[]
  unit: 'beats' | 'seconds'
  from: string
}
export interface CompositionDoc {
  title: string
  params: CompositionParams
  seedInfo: { from: 'sound' | 'text' | 'midi' | 'idea'; note: string | null; f0: number | null; motif: number[]; rhythm: number[] }
  bpm: number
  meter: [number, number]
  key: Key
  sections: Section[]
  tracks: Track[]
  master: { targetLufs: number; ceilingDb: number; glue: number }
  explain: string[]
}

// ---------------------------------------------------------------- deterministic randomness
export function rng(seed: number): () => number {
  let s = (seed >>> 0) || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >> 17
    s ^= s << 5
    s >>>= 0
    return s / 4294967296
  }
}
const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length) % xs.length]
export const hashSeed = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261)

// ---------------------------------------------------------------- transcription
/** Notes from a pitch track (a hummed or played melody, or a run of beeps): stable stretches of one pitch,
 *  split where the sound re-attacks. Returns pitches with durations in seconds. */
export function transcribe(a: Analysis): { pitch: number; start: number; duration: number }[] {
  const tr = a.pitch.track
  if (tr.length < 3) return []
  const hop = tr.length > 1 ? tr[1].t - tr[0].t : 0.05
  const notes: { pitch: number; start: number; duration: number }[] = []
  let cur: { pitch: number; start: number; end: number; n: number } | null = null
  const onset = (t0: number, t1: number) => a.time.onsets.some((o) => o > t0 + 1e-6 && o <= t1 + 1e-6)
  for (const p of tr) {
    const m = p.f && p.c > 0.6 ? Math.round(freqToMidi(p.f)) : null
    if (cur && m === cur.pitch && !onset(cur.end - hop, p.t)) {
      cur.end = p.t + hop
      cur.n++
      continue
    }
    if (cur && cur.n >= 2) notes.push({ pitch: cur.pitch, start: cur.start, duration: cur.end - cur.start })
    cur = m === null ? null : { pitch: m, start: p.t, end: p.t + hop, n: 1 }
  }
  if (cur && cur.n >= 2) notes.push({ pitch: cur.pitch, start: cur.start, duration: cur.end - cur.start })
  return notes
}
/** The melodic idea in a sound, if it has one (three or more notes, at least two different pitches). */
export function ideaFromAnalysis(a: Analysis): Idea | null {
  const n = transcribe(a)
  if (n.length < 3 || new Set(n.map((x) => x.pitch)).size < 2) return null
  return { pitches: n.map((x) => x.pitch), durations: n.map((x, i) => (n[i + 1] ? n[i + 1].start - x.start : x.duration)), unit: 'seconds', from: 'the melody in your sound' }
}

/** Requests to reproduce an existing recording or song are declined; style and genre are fine. */
export function copyrightConcern(text: string): string | null {
  const t = text.toLowerCase()
  if (/\b(recreate|reproduce|copy|replicate|transcribe|cover)\b[^.]{0,40}\b(song|track|melody|tune|theme|riff|score|hook)\b/.test(t) || /\b(exact|same) (melody|notes|tune|riff|hook) (as|of|from)\b/.test(t) || /\bcover (version )?of\b/.test(t))
    return 'Sonic Intelligence writes original music. It will not reproduce an existing song, melody or recording; describe the style, mood or genre you want instead.'
  return null
}

// ---------------------------------------------------------------- text briefs
/** Read genre, mood, tempo and instruments out of a plain-language brief (keyword rules; no model needed). */
export function readBrief(text: string): Partial<CompositionParams> & { mood: string | null } {
  const t = text.toLowerCase()
  const g = GENRES.find((x) => t.includes(x.name.toLowerCase()) || t.includes(x.id)) ?? (t.match(/epic|film|trailer|score/) ? genre('cinematic') : t.match(/calm|drone|space|atmos/) ? genre('ambient') : t.match(/synth|techno|house|edm|dance/) ? genre('electronic') : t.match(/heavy|djent|thrash/) ? genre('metal') : t.match(/swing|bebop/) ? genre('jazz') : null)
  const bpm = Number(/(\d{2,3})\s*bpm/.exec(t)?.[1]) || null
  const dur = /(\d+(?:\.\d+)?)\s*(min|minute|s|sec|second)/.exec(t)
  const duration = dur ? Number(dur[1]) * (dur[2].startsWith('m') ? 60 : 1) : undefined
  const instrumentation = ['piano', 'strings', 'cello', 'violin', 'brass', 'flute', 'choir', 'pad', 'lead', 'pluck', 'bell', 'guitar', 'bass', 'drums', 'organ'].filter((i) => t.includes(i === 'pad' ? 'pad' : i))
  const mood = t.match(/dark|sad|melanchol|tense|ominous/) ? 'dark' : t.match(/happy|bright|uplift|joy|hope/) ? 'bright' : t.match(/calm|peace|gentle|soft/) ? 'calm' : t.match(/epic|power|intense|aggress/) ? 'intense' : null
  const complexity = t.match(/simple|minimal|sparse/) ? 0.3 : t.match(/complex|intricate|elaborate|progressive/) ? 0.9 : undefined
  return { genre: g?.id, bpm, duration, instrumentation: instrumentation.length ? instrumentation : undefined, mood, complexity }
}

// ---------------------------------------------------------------- seed → key, tempo, motif
/** Fit a tempo into a range by musically related factors (halving/doubling, or a dotted 3:2 relation),
 *  choosing the related tempo closest to the middle of the range. */
export function foldTempo(raw: number, range: [number, number]): { bpm: number; how: string; inside: boolean } {
  const mid = (range[0] + range[1]) / 2
  const cands: { bpm: number; how: string }[] = []
  for (let k = -4; k <= 4; k++)
    for (const [r, label] of [
      [1, ''],
      [1.5, 'dotted (3:2)'],
      [2 / 3, 'triplet (2:3)']
    ] as const) {
      const bpm = raw * r * 2 ** k
      const how = [k > 0 ? `doubled${k > 1 ? ` ×${2 ** k}` : ''}` : k < 0 ? `halved${k < -1 ? ` ÷${2 ** -k}` : ''}` : '', label].filter(Boolean).join(', ')
      cands.push({ bpm, how })
    }
  // Prefer octave relations (halving/doubling); a dotted or triplet relation only when no octave fits.
  const fits = (c: { bpm: number }) => c.bpm >= range[0] && c.bpm <= range[1]
  const octave = cands.filter((c) => fits(c) && !/dotted|triplet/.test(c.how))
  const inside = octave.length ? octave : cands.filter(fits)
  const near = (xs: typeof cands) => [...xs].sort((a, b) => Math.abs(a.bpm - mid) - Math.abs(b.bpm - mid))[0]
  if (inside.length) {
    const best = inside.find((c) => !c.how) ?? near(inside)
    return { bpm: best.bpm, how: best.how, inside: true }
  }
  const best = near(cands)
  return { bpm: Math.max(range[0], Math.min(range[1], best.bpm)), how: best.how, inside: false }
}

export function seedFromAnalysis(a: Analysis | null, p: CompositionParams, mood: string | null = null): { key: Key; bpm: number; meter: [number, number]; motif: number[]; rhythm: number[]; note: string | null; f0: number | null; why: string[] } {
  const g = genre(p.genre)
  const r = rng(p.seed ?? 1)
  const why: string[] = []
  // Key: the sound's pitch is the tonic; the mode comes from the genre (and mood).
  let mode = mood === 'dark' ? (g.modes.find((m) => /minor|dorian|phrygian/.test(m)) ?? 'minor') : mood === 'bright' ? (g.modes.find((m) => /major|lydian|mixolydian/.test(m)) ?? 'major') : g.modes[0]
  let tonic = 0
  if (p.key) {
    tonic = p.key.tonic
    mode = p.key.mode
    why.push(`Key set to ${keyName(p.key)} as requested.`)
  } else if (p.idea && p.idea.pitches.length >= 3) {
    // A key that contains the idea's notes (they are the user's melody, so they are never changed to fit):
    // prefer the genre's modes, a tonic the melody starts or ends on, and the Krumhansl–Schmuckler estimate.
    const pc = (m: number) => ((m % 12) + 12) % 12
    const w = new Array(12).fill(0)
    p.idea.pitches.forEach((m, i) => (w[pc(m)] += p.idea!.durations[i] ?? 1))
    const total = w.reduce((x, y) => x + y, 0) || 1
    const ks = detectKey(w)
    const modes = [...new Set([...g.modes, 'major', 'minor'])]
    let best = { tonic: ks.key.tonic, mode: ks.key.mode, score: -Infinity }
    for (let t = 0; t < 12; t++)
      for (const md of modes) {
        const sc = scalePcs({ tonic: t, mode: md })
        const inside = w.reduce((x, v, i) => x + (sc.includes(i) ? v : 0), 0) / total
        const score = inside * 10 + (t === pc(p.idea.pitches[0]) || t === pc(p.idea.pitches[p.idea.pitches.length - 1]) ? 2 : 0) + (g.modes.includes(md) ? 1 - g.modes.indexOf(md) * 0.1 : 0) + (t === ks.key.tonic && md === ks.key.mode ? 1.5 : t === ks.key.tonic ? 0.5 : 0)
        if (score > best.score) best = { tonic: t, mode: md, score }
      }
    tonic = best.tonic
    mode = best.mode
    why.push(`The key comes from ${p.idea.from}: its ${p.idea.pitches.length} notes sit in ${NOTE_NAMES[tonic]} ${mode}.`)
  } else if (a?.pitch.midi !== null && a?.pitch.midi !== undefined) {
    tonic = ((a.pitch.midi % 12) + 12) % 12
    why.push(`The sound's pitch ${a.pitch.note} (${a.pitch.f0!.toFixed(1)} Hz) becomes the tonic: ${NOTE_NAMES[tonic]} ${mode}, the ${g.name.toLowerCase()} mode${mood ? ` for a ${mood} mood` : ''}.`)
    if (a.harmony.key && a.harmony.keyConfidence > 0.15 && a.duration > 3) {
      tonic = a.harmony.key.tonic
      mode = a.harmony.key.mode
      why.push(`Its pitch content clearly fits ${a.harmony.keyName}, so that key is kept.`)
    }
  } else {
    tonic = Math.floor(r() * 12)
    why.push(`The seed has no stable pitch; ${NOTE_NAMES[tonic]} ${mode} was chosen.`)
  }
  // Tempo: a measured tempo (folded into the genre's range), else the sound's own length as a beat.
  let bpm = p.bpm ?? 0
  if (bpm) why.push(`Tempo ${bpm} BPM as requested.`)
  else if (a?.time.tempo.bpm) {
    const f = foldTempo(a.time.tempo.bpm, g.tempo)
    bpm = f.bpm
    why.push(`Tempo from the sound's rhythm (${Math.round(a.time.tempo.bpm)} BPM${f.how ? `, ${f.how}` : ''}): ${Math.round(bpm)} BPM.`)
  } else if (a && a.duration > 0.1 && a.duration < 2) {
    const f = foldTempo(60 / a.duration, g.tempo)
    bpm = f.bpm
    why.push(`The sound lasts ${a.duration.toFixed(2)} s (${Math.round(60 / a.duration)} beats a minute if it were one beat); ${f.how || 'as it is'} that gives ${Math.round(bpm)} BPM${f.inside ? `, inside the ${g.name.toLowerCase()} range` : ` (nearest to the ${g.name.toLowerCase()} range of ${g.tempo[0]}–${g.tempo[1]})`}.`)
  } else {
    bpm = g.tempo[0] + r() * (g.tempo[1] - g.tempo[0])
    why.push(`Tempo ${Math.round(bpm)} BPM from the ${g.name.toLowerCase()} range.`)
  }
  bpm = Math.round(bpm)
  const key: Key = { tonic, mode }
  if (p.idea && p.idea.pitches.length >= 3) {
    // The idea itself is the motif: its first eight notes, in the key, with its own rhythm (in beats).
    const pitches = p.idea.pitches.slice(0, 8).map((m) => inRange(m, 55, 84))
    const toBeats = (d: number) => (p.idea!.unit === 'beats' ? d : (d * bpm) / 60)
    const rhythm = p.idea.durations.slice(0, 8).map((d) => Math.max(0.25, Math.min(4, Math.round(toBeats(d) * 4) / 4)))
    why.push(`The motif is ${p.idea.from}: ${pitches.length} notes (${pitches.map((m) => NOTE_NAMES[((m % 12) + 12) % 12]).join(' ')}) with its own rhythm, developed through the piece.`)
    return { key, bpm, meter: g.meter, motif: pitches, rhythm, note: a?.pitch.note ?? null, f0: a?.pitch.f0 ?? null, why }
  }
  // Motif: start on the seed pitch; intervals from the sound's overtones (mapped onto the scale) or the seed.
  const centre = 60 + ((tonic - 0 + 12) % 12)
  const degrees = scaleNotes(key, centre - 12, centre + 19)
  const start = a?.pitch.midi !== null && a?.pitch.midi !== undefined ? snapToScale(60 + (((a.pitch.midi % 12) + 12) % 12), key) : centre
  const steps: number[] = []
  const overtone = (a?.spectrum.partials ?? []).filter((x) => x.ratio && x.ratio > 1.4 && x.db > -45).map((x) => Math.round(12 * Math.log2(x.ratio!)) % 12)
  if (overtone.length >= 2) {
    for (const s of overtone.slice(0, 3)) steps.push(s > 6 ? -(12 - s) : s)
    why.push(`The motif's leaps come from the sound's overtones (${overtone.slice(0, 3).map((s) => `${s} semitones`).join(', ')}), snapped into the key.`)
  } else {
    const contour = [2, -1, 3, -2, 1, 4, -3]
    for (let i = 0; i < 4; i++) steps.push(pick(r, contour))
    why.push(a ? 'The sound is almost a pure tone (no usable overtones), so the motif grows from its pitch by scale steps.' : `Composed from ${p.direction ? 'a description' : 'the genre alone'}: the motif grows from the tonic by scale steps.`)
  }
  const motif = [start]
  for (const s of steps) {
    let next = snapToScale(motif[motif.length - 1] + s, key)
    if (next === motif[motif.length - 1]) next = degrees[Math.min(degrees.length - 1, degrees.indexOf(next) + 1)] ?? next + 2
    motif.push(Math.max(degrees[0], Math.min(degrees[degrees.length - 1], next)))
  }
  // Rhythm: the sound's own onset spacing when it has several onsets; else a genre-typical cell.
  let rhythm: number[]
  const ons = a?.time.onsets ?? []
  if (ons.length >= 3) {
    const ioi = ons.slice(1).map((t, i) => t - ons[i])
    const beat = 60 / bpm
    rhythm = ioi.slice(0, motif.length).map((d) => Math.max(0.25, Math.round((d / beat) * 4) / 4))
    why.push('The motif uses the rhythm of the sound’s own onsets.')
  } else rhythm = pick(r, [[1, 0.5, 0.5, 1, 1], [0.5, 0.5, 1, 1, 1], [1.5, 0.5, 1, 1], [1, 1, 0.5, 0.5, 1]])
  while (rhythm.length < motif.length) rhythm.push(1)
  const meter: [number, number] = g.meter
  return { key, bpm, meter, motif, rhythm: rhythm.slice(0, motif.length), note: a?.pitch.note ?? null, f0: a?.pitch.f0 ?? null, why }
}

// ---------------------------------------------------------------- part writers
const defaultMix = (role: Role, i: number): Mix => ({
  gainDb: { melody: -6, counter: -10, harmony: -12, pad: -14, bass: -8, drums: -7, source: -9, texture: -16, arp: -13 }[role],
  pan: { melody: 0, counter: 0.3, harmony: -0.25, pad: 0, bass: 0, drums: 0, source: i % 2 ? 0.35 : -0.35, texture: 0, arp: 0.4 }[role],
  mute: false,
  solo: false,
  eq: { low: role === 'bass' || role === 'drums' ? 0 : -2, mid: 0, high: role === 'pad' || role === 'texture' ? -2 : 0 },
  comp: { threshold: role === 'drums' || role === 'bass' ? -18 : -24, ratio: role === 'drums' ? 4 : 2 },
  reverb: { melody: 0.25, counter: 0.3, harmony: 0.35, pad: 0.5, bass: 0.05, drums: 0.12, source: 0.35, texture: 0.6, arp: 0.3 }[role],
  delay: role === 'melody' || role === 'source' || role === 'arp' ? 0.15 : 0,
  automation: []
})

interface Ctx {
  doc: CompositionDoc
  bpb: number
  r: () => number
}
function inRange(m: number, lo: number, hi: number): number {
  while (m < lo) m += 12
  while (m > hi) m -= 12
  return m
}

function writeMelody(c: Ctx, sec: Section, motif: number[], rhythm: number[], inst: string, role: 'melody' | 'source'): Note[] {
  const { doc, bpb, r } = c
  const ins = instrument(inst)
  const notes: Note[] = []
  const lo = Math.max(ins.lo, 55)
  const hi = Math.min(ins.hi, 88)
  const restProb = sec.role === 'intro' || sec.role === 'outro' ? 0.45 : 0.15
  for (let b = 0; b < sec.bars; b++) {
    const chord = sec.chords[b]
    const pcs = chordPcs(chord)
    // Develop the motif: original, sequence (transposed by step), inversion, augmentation — by phrase position.
    const phrase = b % 4
    const variant = sec.role === 'development' ? (b % 2 ? 'inversion' : 'sequence') : phrase === 2 ? 'sequence' : phrase === 3 ? 'cadence' : 'original'
    let line = motif.map((m, i) => (variant === 'inversion' ? motif[0] - (m - motif[0]) : variant === 'sequence' ? m + (i === 0 ? 0 : 2) : m))
    line = line.map((m) => snapToScale(inRange(m + (sec.energy > 0.85 ? 12 : 0), lo, hi), doc.key))
    let beat = 0
    let i = 0
    const barStart = (sec.startBar + b) * bpb
    while (beat < bpb - 0.01) {
      let dur = Math.min(rhythm[i % rhythm.length] * (sec.role === 'outro' ? 2 : 1), bpb - beat)
      if (variant === 'cadence' && beat + dur >= bpb - 1) dur = bpb - beat
      let p = line[i % line.length]
      // Strong beats land on chord tones.
      if (Math.abs(beat - Math.round(beat)) < 0.01 && Math.round(beat) % 2 === 0 && !pcs.includes(((p % 12) + 12) % 12)) {
        const near = [...Array(13).keys()].map((d) => [p + d, p - d]).flat().find((m) => pcs.includes(((m % 12) + 12) % 12))
        if (near !== undefined) p = near
      }
      if (variant === 'cadence' && beat + dur >= bpb - 0.01) p = inRange(doc.key.tonic + 60, lo, hi)
      if (r() > restProb || beat === 0)
        notes.push({ pitch: inRange(p, lo, hi), start: barStart + beat, duration: dur * (role === 'source' ? 0.9 : 0.95), velocity: Math.round(70 + 45 * sec.energy + (beat === 0 ? 8 : 0) - r() * 6) })
      beat += dur
      i++
    }
  }
  return notes
}

function writeCounter(c: Ctx, sec: Section, melody: Note[], inst: string): Note[] {
  const ins = instrument(inst)
  const out: Note[] = []
  for (let b = 0; b < sec.bars; b++) {
    const chord = sec.chords[b]
    const pcs = chordPcs(chord)
    const barStart = (sec.startBar + b) * c.bpb
    const mel = melody.filter((n) => n.start >= barStart && n.start < barStart + c.bpb)
    for (let h = 0; h < c.bpb; h += 2) {
      const m = mel.find((n) => n.start >= barStart + h - 0.01) ?? mel[0]
      // Contrary motion: below the melody, moving the other way, on a chord tone.
      const target = (m?.pitch ?? 64) - 9 - (h % 4 ? 3 : 0)
      const choices = [...Array(24).keys()].map((d) => target - 12 + d).filter((x) => pcs.includes(((x % 12) + 12) % 12) && x >= Math.max(ins.lo, 48) && x <= Math.min(ins.hi, 76))
      const p = choices.sort((a, z) => Math.abs(a - target) - Math.abs(z - target))[0] ?? target
      out.push({ pitch: p, start: barStart + h, duration: Math.min(2, c.bpb - h) * 0.95, velocity: Math.round(55 + 30 * sec.energy) })
    }
  }
  // Repair parallel fifths/octaves against the melody by moving the counter note a third.
  const melAt = (t: number) => melody.find((n) => n.start <= t + 0.01 && n.start + n.duration > t)?.pitch ?? null
  const up = out.map((n) => melAt(n.start))
  const pairs = out.map((n, i) => [up[i], n.pitch] as const).filter((x) => x[0] !== null) as [number, number][]
  for (const v of parallelPerfects(pairs.map((x) => x[0]), pairs.map((x) => x[1]))) {
    const idx = out.findIndex((_, i) => i === v.index)
    if (idx >= 0) out[idx].pitch = snapToScale(out[idx].pitch - 3, c.doc.key)
  }
  return out
}

function writeHarmony(c: Ctx, sec: Section, inst: string, style: 'sustain' | 'comp' | 'arp' | 'power'): Note[] {
  const ins = instrument(inst)
  const out: Note[] = []
  let prev: number[] | null = null
  const lo = Math.max(ins.lo, 48)
  const hi = Math.min(ins.hi, 79)
  for (let b = 0; b < sec.bars; b++) {
    const v = voiceLead(sec.chords[b], prev, lo, hi, c.doc.params.complexity > 0.6 ? 4 : 3)
    prev = v
    const barStart = (sec.startBar + b) * c.bpb
    const vel = Math.round(50 + 35 * sec.energy)
    if (style === 'power') {
      // Power chords (root, fifth, octave) in driving eighths, palm-muted on the off-beats.
      const root = inRange(sec.chords[b].root + 40, Math.max(ins.lo, 40), 52)
      for (let e = 0; e < c.bpb * 2; e++) for (const iv of [0, 7, 12]) out.push({ pitch: root + iv, start: barStart + e / 2, duration: e % 2 ? 0.3 : 0.45, velocity: vel + (e % 2 ? -12 : 10) })
    } else if (style === 'sustain') for (const p of v) out.push({ pitch: p, start: barStart, duration: c.bpb * 0.98, velocity: vel })
    else if (style === 'comp') for (let h = 0; h < c.bpb; h += c.bpb % 2 ? 1.5 : 1) for (const p of v) out.push({ pitch: p, start: barStart + h + (h % 2 ? 0.5 : 0), duration: 0.45, velocity: vel - (h % 2 ? 10 : 0) })
    else {
      const seq = [...v, ...v.slice(1, -1).reverse()]
      for (let s = 0; s < c.bpb * 2; s++) out.push({ pitch: seq[s % seq.length] + 12, start: barStart + s / 2, duration: 0.45, velocity: vel - 8 })
    }
  }
  return out
}

function writeBass(c: Ctx, sec: Section, inst: string, style: string): Note[] {
  const ins = instrument(inst)
  const out: Note[] = []
  for (let b = 0; b < sec.bars; b++) {
    const ch = sec.chords[b]
    const root = inRange(ch.root + 36, ins.lo, Math.min(ins.hi, 52))
    // The chord's own fifth (diminished in locrian, augmented in whole-tone), not always a perfect fifth.
    const fifthPc = chordPcs(ch)[2] ?? (ch.root + 7) % 12
    const fifth = inRange(ch.root + ((fifthPc - ch.root + 12) % 12) + 36, ins.lo, Math.min(ins.hi, 55))
    const barStart = (sec.startBar + b) * c.bpb
    const vel = Math.round(80 + 30 * sec.energy)
    if (style === 'jazz') {
      // Walking bass: chord tones and approach notes on every beat.
      const next = sec.chords[b + 1] ?? sec.chords[0]
      const target = inRange(next.root + 36, ins.lo, 55)
      const walk = [root, snapToScale(root + 2, c.doc.key), fifth, target + (target > fifth ? -1 : 1)]
      for (let q = 0; q < c.bpb; q++) out.push({ pitch: walk[q % 4], start: barStart + q, duration: 0.9, velocity: vel - 10 })
    } else if (style === 'rock' || style === 'metal' || style === 'four') for (let e = 0; e < c.bpb * 2; e++) out.push({ pitch: e === c.bpb * 2 - 1 && style !== 'four' ? fifth : root, start: barStart + e / 2, duration: 0.45, velocity: vel - (e % 2 ? 12 : 0) })
    else if (style === 'none' || style === 'cinematic') out.push({ pitch: root, start: barStart, duration: c.bpb * 0.98, velocity: vel - 15 })
    else {
      out.push({ pitch: root, start: barStart, duration: 1.4, velocity: vel })
      out.push({ pitch: root, start: barStart + 1.5, duration: 0.5, velocity: vel - 15 })
      if (c.bpb >= 4) out.push({ pitch: fifth, start: barStart + 2.5, duration: 1, velocity: vel - 8 })
    }
  }
  return out
}

function writeDrums(c: Ctx, sec: Section, style: string): Note[] {
  const out: Note[] = []
  const D = DRUM
  const hit = (p: number, t: number, v: number) => out.push({ pitch: p, start: t, duration: 0.25, velocity: Math.max(1, Math.min(127, Math.round(v))) })
  for (let b = 0; b < sec.bars; b++) {
    const s = (sec.startBar + b) * c.bpb
    const e = sec.energy
    const last = b === sec.bars - 1
    if (sec.role === 'intro' && b < sec.bars - 1 && style !== 'four') continue
    switch (style) {
      case 'four':
        for (let q = 0; q < c.bpb; q++) hit(D.kick, s + q, 110 * e + 10)
        for (let q = 0; q < c.bpb; q++) hit(D.hatOpen, s + q + 0.5, 70 * e)
        if (e > 0.5) for (let q = 1; q < c.bpb; q += 2) hit(D.clap, s + q, 95)
        break
      case 'rock':
      case 'pop':
        hit(D.kick, s, 110); hit(D.kick, s + 2.5, 95)
        hit(D.snare, s + 1, 100 * e + 20); hit(D.snare, s + 3, 100 * e + 20)
        for (let h = 0; h < c.bpb * 2; h++) hit(style === 'rock' && e > 0.8 ? D.ride : D.hatClosed, s + h / 2, h % 2 ? 60 : 80)
        break
      case 'metal':
        for (let x = 0; x < c.bpb * 4; x++) hit(D.kick, s + x / 4, 100)
        hit(D.snare, s + 1, 120); hit(D.snare, s + 3, 120)
        for (let q = 0; q < c.bpb; q++) hit(D.crash, s + q, e > 0.9 ? 80 : 0)
        break
      case 'jazz':
        for (let q = 0; q < c.bpb; q++) {
          hit(D.ride, s + q, 75)
          if (q % 2) hit(D.ride, s + q + 0.66, 55)
        }
        hit(D.hatClosed, s + 1, 60); hit(D.hatClosed, s + 3, 60)
        break
      case 'half':
      case 'cinematic':
        hit(D.kick, s, 100 * e + 20)
        if (e > 0.5) hit(D.tomLow, s + 2, 90 * e)
        hit(D.snare, s + c.bpb / 2 + (c.bpb >= 4 ? 0 : 0), e > 0.7 ? 105 : 0)
        break
      case 'breakbeat':
        hit(D.kick, s, 105); hit(D.snare, s + 1, 100); hit(D.kick, s + 1.75, 85); hit(D.kick, s + 2.5, 95); hit(D.snare, s + 3, 100)
        for (let h = 0; h < c.bpb * 2; h++) hit(D.hatClosed, s + h / 2, 55 + (h % 3) * 10)
        break
      case 'odd':
        // Odd meters: kick on group starts (2+2+3 for 7/8), snare on the last group.
        for (const [t, p] of [[0, D.kick], [1, D.hatClosed], [2, D.snare], [2.5, D.kick]] as const) if (t < c.bpb) hit(p, s + t, 95)
        break
    }
    if (last && sec.role !== 'outro' && style !== 'none') for (let f = 0; f < 4; f++) hit(f % 2 ? D.tomHigh : D.snare, s + c.bpb - 1 + f / 4, 80 + f * 8)
  }
  out.sort((a, z) => a.start - z.start)
  return out.filter((n) => n.velocity > 1)
}

// ---------------------------------------------------------------- per-section direction
const PART_WORDS: [RegExp, Section['role'][]][] = [
  [/\b(opening|opens?|intro(?:duction)?|beginning|starts?|first)\b/, ['intro']],
  [/\b(middle|centre|center|midsection|mid-section)\b/, ['development', 'bridge']],
  [/\b(bridge|interlude|breakdown)\b/, ['bridge']],
  [/\b(climax|peak|finale|build-up|crescendo|chorus)\b/, ['climax']],
  [/\b(ending|ends?|outro|close|closing|coda|finish(?:es)?|last)\b/, ['outro']],
  [/\b(theme|verse|main)\b/, ['theme']]
]
const STYLE_WORDS: [RegExp, string][] = [
  [/\b(heavy|metal|crushing|distorted)\b/, 'metal'],
  [/\b(rock|guitar riff|power chords?)\b/, 'rock'],
  [/\b(operatic|opera|theatrical|choir|choral|orchestral|symphonic)\b/, 'orchestral'],
  [/\b(ballad|tender|gentle|quiet|soft|intimate)\b/, 'classical'],
  [/\b(jazz|swing)\b/, 'jazz'],
  [/\b(electronic|synth|dance)\b/, 'electronic'],
  [/\b(ambient|ethereal|dreamy)\b/, 'ambient'],
  [/\b(cinematic|epic)\b/, 'cinematic']
]
const INST_WORDS: [RegExp, string[]][] = [
  [/\bpiano\b/, ['piano']],
  [/\b(electric piano|rhodes)\b/, ['epiano']],
  [/\borgan\b/, ['organ']],
  [/\bstrings?\b/, ['strings', 'violin', 'cello']],
  [/\bviolins?\b/, ['violin']],
  [/\bcellos?\b/, ['cello']],
  [/\b(choir|voices|choral)\b/, ['choir']],
  [/\bbrass|horns?|trumpets?\b/, ['brass']],
  [/\bflutes?\b/, ['flute']],
  [/\b(guitars?|riffs?|power chords?)\b/, ['guitar', 'cleanguitar']],
  [/\bdrums?|percussion|beat\b/, ['drums']],
  [/\bbells?\b/, ['bell']],
  [/\bpads?\b/, ['pad']],
  [/\b(synth lead|lead synth)\b/, ['lead']]
]
/** Read a brief like "a tender piano ballad opening, a choir middle, a heavy guitar climax, a quiet ending"
 *  into per-section styles, featured instruments and energy. Returns explanation lines. */
export function planSections(direction: string, sections: Section[]): string[] {
  const out: string[] = []
  for (const raw of direction.toLowerCase().split(/[,;]|\bthen\b|\band then\b|\bbefore\b|\bafter that\b/)) {
    // A lead-in such as "a rock opera:" describes the whole piece, not this part.
    const clause = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw
    const roles = PART_WORDS.find(([re]) => re.test(clause))?.[1]
    if (!roles) continue
    const targets = sections.filter((x) => roles.includes(x.role as Section['role']))
    if (!targets.length) continue
    const style = STYLE_WORDS.find(([re]) => re.test(clause))?.[1]
    const insts = [...new Set(INST_WORDS.filter(([re]) => re.test(clause)).flatMap(([, i]) => i))]
    const quiet = /\b(quiet|soft|tender|gentle|intimate|calm)\b/.test(clause)
    const loud = /\b(heavy|loud|huge|big|massive|explosive|full)\b/.test(clause)
    for (const t of targets) {
      if (style) t.style = style
      if (insts.length) t.instruments = insts
      if (quiet) t.energy = Math.min(t.energy, 0.35)
      if (loud) t.energy = Math.max(t.energy, 0.95)
    }
    if (style || insts.length || quiet || loud) out.push(`${targets.map((t) => t.name).join(' and ')}: ${[style && `${genre(style).name.toLowerCase()} style`, insts.length && `featuring ${[...new Set(insts.map((i) => instrument(i).name.toLowerCase()))].slice(0, 3).join(', ')}`, quiet && 'quiet', loud && 'full power'].filter(Boolean).join(', ')} — from “${clause.trim().slice(0, 80)}”.`)
  }
  return out
}
/** Whether a track plays in a section (sections that feature instruments keep the melody and bass). */
export function playsIn(t: { role: Role; instrument: string }, sec: Section): boolean {
  if (!sec.instruments?.length || t.role === 'melody' || t.role === 'source') return true
  if (t.role === 'bass') return !sec.instruments.every((i) => ['piano', 'choir', 'strings', 'violin', 'cello'].includes(i)) || sec.energy > 0.4 || sec.instruments.length > 1
  return sec.instruments.includes(t.instrument)
}
/** The drum, bass and comping style for a section: its own style when it has one. */
function sectionStyle(sec: Section, g: ReturnType<typeof genre>): { drums: string; comp: boolean; power: boolean } {
  const sg = sec.style ? genre(sec.style) : g
  const drums = sg.drums === 'none' ? (sec.instruments?.includes('drums') ? (g.drums === 'none' ? 'rock' : g.drums) : 'none') : sg.drums
  return { drums, comp: sg.id === 'jazz' || sg.id === 'pop', power: sg.id === 'rock' || sg.id === 'metal' }
}
/** Which part a requested instrument plays when the core arrangement has no place for it. */
function roleFor(inst: string): Role {
  const f = instrument(inst).family
  if (inst === 'drums') return 'drums'
  if (f === 'bass') return 'bass'
  if (inst === 'choir' || inst === 'pad' || f === 'texture') return 'pad'
  if (inst === 'bell' || inst === 'pluck') return 'arp'
  if (f === 'strings' || f === 'brass' || f === 'woodwind' || inst === 'lead') return 'counter'
  return 'harmony'
}

// ---------------------------------------------------------------- the composition
export function compose(a: Analysis | null, p: CompositionParams, title = 'Untitled', from: CompositionDoc['seedInfo']['from'] = a ? 'sound' : 'text'): CompositionDoc {
  const concern = p.direction ? copyrightConcern(p.direction) : null
  if (concern) throw new Error(concern)
  const brief = p.direction ? readBrief(p.direction) : { mood: null as string | null }
  const autoIdea = !p.idea && a ? ideaFromAnalysis(a) : null
  const params: CompositionParams = { ...p, genre: p.genre || brief.genre || 'cinematic', complexity: p.complexity ?? brief.complexity ?? 0.6, duration: p.duration || brief.duration || 60, bpm: p.bpm ?? brief.bpm ?? null, instrumentation: p.instrumentation?.length ? p.instrumentation : brief.instrumentation, idea: p.idea ?? autoIdea, seed: p.seed ?? hashSeed(`${title}:${a?.pitch.f0 ?? ''}:${p.direction ?? ''}`) }
  const g = genre(params.genre)
  const s = seedFromAnalysis(a, params, brief.mood)
  const bpb = beatsPerBar(s.meter)
  const plan = structure(params.duration, s.bpm, s.meter, params.complexity)
  const r = rng(params.seed!)
  const explain = [...s.why]
  let bar = 0
  const sections: Section[] = plan.map((pl, i) => {
    const prog = pl.role === 'bridge' ? ['IV', 'V', 'iii', 'vi'] : g.progressions[(i + (pl.role === 'development' ? 1 : 0)) % g.progressions.length]
    const chords = Array.from({ length: pl.bars }, (_, b) => romanChord(s.key, prog[b % prog.length], g.sevenths && params.complexity > 0.4))
    const sec = { id: `s${i + 1}`, name: pl.name, startBar: bar, bars: pl.bars, energy: pl.energy, role: pl.role, progression: prog, chords }
    bar += pl.bars
    return sec
  })
  if (params.direction) explain.push(...planSections(params.direction, sections))
  explain.push(`Form: ${sections.map((x) => `${x.name} (${x.bars} bars)`).join(', ')} — about ${Math.round((bar * bpb * 60) / s.bpm)} s at ${s.bpm} BPM in ${s.meter[0]}/${s.meter[1]}.`)
  explain.push(`Progressions: ${[...new Set(sections.map((x) => x.progression.join('–')))].join('; ')} (${g.name.toLowerCase()} vocabulary).`)
  const doc: CompositionDoc = { title, params, seedInfo: { from, note: s.note, f0: s.f0, motif: s.motif, rhythm: s.rhythm }, bpm: s.bpm, meter: s.meter, key: s.key, sections, tracks: [], master: { targetLufs: -14, ceilingDb: -1, glue: 0.5 }, explain }
  const c: Ctx = { doc, bpb, r }
  const insts = (params.instrumentation?.length ? params.instrumentation : g.instruments).filter((x, i, arr) => arr.indexOf(x) === i)
  const melodic = insts.filter((x) => !['bass', 'subbass', 'drums', 'pad', 'choir', 'texture'].includes(x))
  const lead = melodic.find((x) => ['flute', 'lead', 'violin', 'piano', 'brass', 'guitar', 'epiano', 'bell', 'pluck', 'organ', 'strings'].includes(x)) ?? 'piano'
  const harmonyInst = insts.find((x) => x !== lead && ['strings', 'piano', 'epiano', 'organ', 'pad', 'choir', 'guitar', 'cleanguitar', 'cello'].includes(x)) ?? 'pad'
  const add = (name: string, inst: string, role: Role, notes: Note[], seed: number) => doc.tracks.push({ id: `t${doc.tracks.length + 1}`, name, instrument: inst, role, notes, mix: defaultMix(role, doc.tracks.length), seed })
  const gen = (role: Role, inst: string, seed: number, secs = sections): Note[] => {
    const cc: Ctx = { doc, bpb, r: rng(seed) }
    const melody = doc.tracks.find((t) => t.role === 'melody')?.notes ?? []
    return secs.filter((sec) => playsIn({ role, instrument: inst }, sec)).flatMap((sec) => {
      const st = sectionStyle(sec, g)
      switch (role) {
        case 'melody': return sec.role === 'intro' && a ? [] : writeMelody(cc, sec, s.motif, s.rhythm, inst, 'melody')
        case 'source': return sec.role === 'intro' || sec.role === 'outro' ? writeMelody(cc, sec, s.motif, s.rhythm.map((x) => x * 2), inst, 'source') : sec.energy > 0.6 ? writeMelody(cc, sec, s.motif.slice(0, 2), [2, 2], inst, 'source') : []
        case 'counter': return sec.energy >= 0.55 ? writeCounter(cc, sec, melody, inst) : []
        case 'harmony': return writeHarmony(cc, sec, inst, st.power && instrument(inst).synth === 'guitar' ? 'power' : st.comp ? 'comp' : 'sustain')
        case 'pad': return writeHarmony(cc, sec, inst, 'sustain')
        case 'arp': return sec.energy >= 0.5 ? writeHarmony(cc, sec, inst, 'arp') : []
        case 'bass': return writeBass(cc, sec, inst, st.drums)
        case 'drums': return writeDrums(cc, sec, st.drums)
        case 'texture': return writeHarmony(cc, sec, inst, 'sustain').filter((_, i) => i % 3 === 0).map((n) => ({ ...n, pitch: n.pitch + 12, velocity: 70 }))
      }
    })
  }
  const base = params.seed!
  add(`Melody — ${instrument(lead).name}`, lead, 'melody', gen('melody', lead, base + 1), base + 1)
  if (a) add('Your sound (sampler)', 'source', 'source', gen('source', 'source', base + 2), base + 2)
  add(`Harmony — ${instrument(harmonyInst).name}`, harmonyInst, 'harmony', gen('harmony', harmonyInst, base + 3), base + 3)
  const counterInst = melodic.find((x) => x !== lead && x !== harmonyInst)
  if (params.complexity >= 0.5 && counterInst) add(`Counter-melody — ${instrument(counterInst).name}`, counterInst, 'counter', gen('counter', counterInst, base + 4), base + 4)
  if (insts.includes('pad') || insts.includes('choir')) add(`Pad — ${instrument(insts.includes('choir') ? 'choir' : 'pad').name}`, insts.includes('choir') ? 'choir' : 'pad', 'pad', gen('pad', insts.includes('choir') ? 'choir' : 'pad', base + 5), base + 5)
  if (params.complexity >= 0.7 && (insts.includes('pluck') || g.id === 'electronic')) add('Arpeggio — Pluck', 'pluck', 'arp', gen('arp', 'pluck', base + 6), base + 6)
  const bassInst = insts.find((x) => x === 'bass' || x === 'subbass') ?? (g.id === 'electronic' ? 'subbass' : g.id === 'classical' || g.id === 'orchestral' ? 'cello' : 'bass')
  add(`Bass — ${instrument(bassInst).name}`, bassInst, 'bass', gen('bass', bassInst, base + 7), base + 7)
  if ((g.drums !== 'none' || insts.includes('drums')) && (insts.includes('drums') || !params.instrumentation?.length)) add('Drums', 'drums', 'drums', gen('drums', 'drums', base + 8), base + 8)
  if (a && (['ambient', 'experimental', 'cinematic'].includes(g.id) || insts.includes('texture'))) add('Your sound (granular texture)', 'texture', 'texture', gen('texture', 'texture', base + 9), base + 9)
  // Every requested instrument gets a part.
  if (params.instrumentation?.length) {
    let k = 0
    for (const inst of insts) {
      if (doc.tracks.some((t) => t.instrument === inst)) continue
      const role = roleFor(inst)
      if (role === 'bass' && doc.tracks.some((t) => t.role === 'bass')) continue
      const label = { harmony: 'Rhythm', counter: 'Counter-melody', pad: 'Pad', arp: 'Arpeggio', drums: 'Drums', bass: 'Bass' }[role as 'harmony'] ?? 'Part'
      add(role === 'drums' ? 'Drums' : `${label} — ${instrument(inst).name}`, inst, role, gen(role, inst, base + 20 + k), base + 20 + k)
      k++
    }
  }
  explain.push(`Arrangement: ${doc.tracks.map((t) => t.name).join(', ')}.`)
  if (a) explain.push('Your sound plays its own parts: as a pitched sampler on the motif and accents' + (doc.tracks.some((t) => t.role === 'texture') ? ', and as a granular texture under the harmony.' : '.'))
  return doc
}

/** Regenerate one track (all sections, or one section) with a new seed, leaving everything else untouched. */
export function regenerate(doc: CompositionDoc, trackId: string, sectionId?: string | null, seed?: number): CompositionDoc {
  const t = doc.tracks.find((x) => x.id === trackId)
  if (!t) throw new Error('No such track.')
  const newSeed = seed ?? t.seed + 101
  const secs = sectionId ? doc.sections.filter((x) => x.id === sectionId) : doc.sections
  if (!secs.length) throw new Error('No such section.')
  const bpb = beatsPerBar(doc.meter)
  const cc: Ctx = { doc, bpb, r: rng(newSeed) }
  const g = genre(doc.params.genre)
  const melody = doc.tracks.find((x) => x.role === 'melody')?.notes ?? []
  const motif = sectionId ? doc.seedInfo.motif : doc.seedInfo.motif.map((m, i) => (i === 0 ? m : snapToScale(m + (cc.r() < 0.5 ? 2 : -2), doc.key)))
  const fresh = secs.filter((sec) => playsIn(t, sec)).flatMap((sec) => {
    const st = sectionStyle(sec, g)
    switch (t.role) {
      case 'melody': return writeMelody(cc, sec, motif, doc.seedInfo.rhythm, t.instrument, 'melody')
      case 'source': return writeMelody(cc, sec, motif, doc.seedInfo.rhythm.map((x) => x * 2), t.instrument, 'source')
      case 'counter': return writeCounter(cc, sec, melody, t.instrument)
      case 'harmony': return writeHarmony(cc, sec, t.instrument, st.power && instrument(t.instrument).synth === 'guitar' ? 'power' : cc.r() < 0.5 ? 'sustain' : 'comp')
      case 'pad':
      case 'texture': return writeHarmony(cc, sec, t.instrument, 'sustain')
      case 'arp': return writeHarmony(cc, sec, t.instrument, 'arp')
      case 'bass': return writeBass(cc, sec, t.instrument, cc.r() < 0.3 ? 'pop' : st.drums)
      case 'drums': return writeDrums(cc, sec, st.drums)
    }
  })
  const inSecs = (n: Note) => secs.some((sec) => n.start >= sec.startBar * bpb && n.start < (sec.startBar + sec.bars) * bpb)
  const notes = [...t.notes.filter((n) => !inSecs(n)), ...fresh].sort((x, y) => x.start - y.start)
  return { ...doc, tracks: doc.tracks.map((x) => (x.id === trackId ? { ...x, notes, seed: newSeed } : x)), explain: [...doc.explain, `Regenerated ${t.name}${sectionId ? ` in ${secs[0].name}` : ''} (seed ${newSeed}).`] }
}

/** Composition length in seconds. */
export const docSeconds = (d: CompositionDoc) => ((d.sections.reduce((s, x) => s + x.bars, 0) * beatsPerBar(d.meter) * 60) / d.bpm)

/** Musical coherence checks for the Quality Evaluator: notes outside the key, range violations, parallels. */
export function coherence(d: CompositionDoc): { outOfKey: number; rangeViolations: number; parallels: number; notes: number; findings: string[] } {
  const pcs = scalePcs(d.key)
  let outOfKey = 0
  let range = 0
  let n = 0
  for (const t of d.tracks) {
    if (t.role === 'drums') continue
    const ins = instrument(t.instrument)
    for (const x of t.notes) {
      n++
      if (!pcs.includes(((x.pitch % 12) + 12) % 12)) outOfKey++
      if (x.pitch < ins.lo || x.pitch > ins.hi) range++
    }
  }
  const mel = d.tracks.find((t) => t.role === 'melody')?.notes ?? []
  const ctr = d.tracks.find((t) => t.role === 'counter')?.notes ?? []
  const pairs = ctr.map((c) => [mel.find((m) => m.start <= c.start + 0.01 && m.start + m.duration > c.start)?.pitch, c.pitch]).filter((p) => p[0] !== undefined) as [number, number][]
  const parallels = parallelPerfects(pairs.map((p) => p[0]), pairs.map((p) => p[1])).length
  const findings: string[] = []
  if (outOfKey / Math.max(1, n) > 0.15) findings.push(`${Math.round((outOfKey / n) * 100)}% of notes fall outside ${keyName(d.key)} (chromatic chords such as V in minor account for some).`)
  if (range) findings.push(`${range} note(s) outside their instrument's range.`)
  if (parallels) findings.push(`${parallels} parallel fifth/octave(s) between melody and counter-melody.`)
  if (!findings.length) findings.push('No coherence problems found: notes in key, within instrument ranges, no parallel fifths or octaves between the main voices.')
  return { outOfKey, rangeViolations: range, parallels, notes: n, findings }
}

// ---------------------------------------------------------------- MIDI → composition
/** The JARVIS instrument for a General MIDI program (by GM family). */
export function instrumentForProgram(program: number, channel: number): string {
  if (channel === 9) return 'drums'
  const p = program
  if (p < 4) return 'piano'
  if (p < 8) return 'epiano'
  if (p < 16) return 'bell'
  if (p < 24) return 'organ'
  if (p < 29) return 'cleanguitar'
  if (p < 32) return 'guitar'
  if (p < 40) return p === 38 || p === 39 ? 'subbass' : 'bass'
  if (p === 40 || p === 41) return 'violin'
  if (p === 42 || p === 43) return 'cello'
  if (p < 52) return 'strings'
  if (p < 56) return 'choir'
  if (p < 64) return 'brass'
  if (p < 80) return 'flute'
  if (p < 88) return 'lead'
  if (p < 96) return 'pad'
  return 'pad'
}

/** Best diatonic triad for a bar's pitch-class weights. */
function barChord(weights: number[], key: Key): Chord {
  let best = romanChord(key, 'I')
  let bestScore = -1
  for (let d = 0; d < 7; d++) {
    const pcsScale = scalePcs(key)
    const root = pcsScale[d]
    const third = pcsScale[(d + 2) % 7]
    const fifth = pcsScale[(d + 4) % 7]
    const score = weights[root] * 1.2 + weights[third] + weights[fifth] * 0.8
    if (score > bestScore) {
      bestScore = score
      best = diatonicChord(key, d + 1)
    }
  }
  return best
}

export function fromMidi(song: { bpm: number; meter: [number, number]; tracks: { name: string; channel: number; program: number; notes: Note[] }[] }, title: string): CompositionDoc {
  const meter: [number, number] = song.meter[0] > 0 && song.meter[1] > 0 ? song.meter : [4, 4]
  const bpb = beatsPerBar(meter)
  const pitched = song.tracks.filter((t) => t.channel !== 9).flatMap((t) => t.notes)
  const ch = new Array(12).fill(0)
  for (const n of pitched) ch[((n.pitch % 12) + 12) % 12] += n.duration
  const k = detectKey(ch)
  const key = k.key
  const end = Math.max(bpb, ...song.tracks.flatMap((t) => t.notes.map((n) => n.start + n.duration)))
  const bars = Math.ceil(end / bpb)
  const sections: Section[] = []
  for (let b = 0, i = 1; b < bars; b += 8, i++) {
    const n = Math.min(8, bars - b)
    const chords = Array.from({ length: n }, (_, j) => {
      const w = new Array(12).fill(0)
      for (const x of pitched) if (x.start < (b + j + 1) * bpb && x.start + x.duration > (b + j) * bpb) w[((x.pitch % 12) + 12) % 12] += x.duration
      return barChord(w, key)
    })
    sections.push({ id: `s${i}`, name: `Part ${i}`, startBar: b, bars: n, energy: 0.7, role: i === 1 ? 'theme' : 'development', progression: chords.map((c) => c.roman), chords })
  }
  const longest = [...song.tracks].filter((t) => t.channel !== 9).sort((a, z) => z.notes.length - a.notes.length)[0]
  const tracks: Track[] = song.tracks
    .filter((t) => t.notes.length)
    .map((t, i) => {
      const inst = instrumentForProgram(t.program, t.channel)
      const role: Role = t.channel === 9 ? 'drums' : t === longest ? 'melody' : instrument(inst).family === 'bass' ? 'bass' : 'harmony'
      return { id: `t${i + 1}`, name: t.name || `${instrument(inst).name} ${i + 1}`, instrument: inst, role, notes: t.notes, mix: defaultMix(role, i), seed: 1000 + i }
    })
  const mel = longest?.notes.slice(0, 8) ?? []
  return {
    title,
    params: { genre: 'experimental', complexity: 0.6, duration: (bars * bpb * 60) / song.bpm, bpm: song.bpm, key },
    seedInfo: { from: 'midi', note: null, f0: null, motif: mel.map((n) => n.pitch), rhythm: mel.map((n) => n.duration) },
    bpm: Math.round(song.bpm),
    meter,
    key,
    sections,
    tracks,
    master: { targetLufs: -14, ceilingDb: -1, glue: 0.4 },
    explain: [`Imported from MIDI: ${tracks.length} track(s), ${bars} bars at ${Math.round(song.bpm)} BPM in ${meter[0]}/${meter[1]}.`, `Key estimated from the notes: ${keyName(key)} (confidence ${k.confidence.toFixed(2)}).`, 'Instruments were chosen from each track’s General MIDI program; chords per bar were estimated from the notes sounding in it.']
  }
}

/** A composition as a MIDI song (General MIDI programs; drums on channel 10). */
export function toMidiSong(d: CompositionDoc): { bpm: number; meter: [number, number]; tracks: { name: string; channel: number; program: number; notes: Note[] }[] } {
  // Melodic channels 1–9 and 11–16 in turn (0-based 0–8, 10–15); channel 10 (9) is reserved for drums.
  const free = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]
  let next = 0
  return {
    bpm: d.bpm,
    meter: d.meter,
    tracks: d.tracks.map((t) => {
      const channel = t.instrument === 'drums' ? 9 : free[next++ % free.length]
      return { name: t.name, channel, program: GM_PROGRAM[t.instrument] ?? 0, notes: t.notes }
    })
  }
}
