// SONIC INTELLIGENCE — the musical-intelligence engine: pitch and notes, keys, scales and modes, chords and
// Roman-numeral progressions, key detection (Krumhansl–Schmuckler), voice leading (minimal-motion voicings
// within instrument ranges), counterpoint checks (parallel fifths and octaves), meters and rhythms, song
// structures, instrument ranges and roles, and genre profiles for eleven genres. Pure and deterministic.

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12)
export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440)
export const noteName = (m: number) => `${NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`
/** Nearest note to a frequency with its deviation in cents. */
export function nearestNote(f: number): { midi: number; name: string; cents: number } {
  const m = freqToMidi(f)
  const r = Math.round(m)
  return { midi: r, name: noteName(r), cents: Math.round((m - r) * 100) }
}

export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
}
export interface Key {
  tonic: number
  mode: string
}
export const keyName = (k: Key) => `${NOTE_NAMES[k.tonic]} ${k.mode}`
/** Pitch classes of a key's scale. */
export const scalePcs = (k: Key) => (SCALES[k.mode] ?? SCALES.major).map((i) => (k.tonic + i) % 12)
/** The scale note nearest to a MIDI note (for snapping melodies into key). */
export function snapToScale(m: number, k: Key): number {
  const pcs = scalePcs(k)
  for (let d = 0; d < 7; d++) for (const s of [1, -1]) if (pcs.includes((((m + s * d) % 12) + 12) % 12)) return m + s * d
  return m
}
/** MIDI notes of the scale between lo and hi. */
export function scaleNotes(k: Key, lo: number, hi: number): number[] {
  const pcs = scalePcs(k)
  const out: number[] = []
  for (let m = lo; m <= hi; m++) if (pcs.includes(((m % 12) + 12) % 12)) out.push(m)
  return out
}

// ---------------------------------------------------------------- key detection
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const corr = (a: number[], b: number[]) => {
  const ma = a.reduce((s, x) => s + x, 0) / a.length
  const mb = b.reduce((s, x) => s + x, 0) / b.length
  let n = 0, da = 0, dbb = 0
  for (let i = 0; i < a.length; i++) (n += (a[i] - ma) * (b[i] - mb)), (da += (a[i] - ma) ** 2), (dbb += (b[i] - mb) ** 2)
  return da && dbb ? n / Math.sqrt(da * dbb) : 0
}
/** Krumhansl–Schmuckler: correlate a 12-bin chroma with rotated major/minor profiles. */
export function detectKey(chroma: number[]): { key: Key; confidence: number; ranked: { key: Key; r: number }[] } {
  const ranked: { key: Key; r: number }[] = []
  for (let t = 0; t < 12; t++) {
    const rot = (p: number[]) => p.map((_, i) => p[(i - t + 12) % 12])
    ranked.push({ key: { tonic: t, mode: 'major' }, r: corr(chroma, rot(MAJOR_PROFILE)) })
    ranked.push({ key: { tonic: t, mode: 'minor' }, r: corr(chroma, rot(MINOR_PROFILE)) })
  }
  ranked.sort((a, b) => b.r - a.r)
  return { key: ranked[0].key, confidence: Math.max(0, ranked[0].r - ranked[1].r), ranked: ranked.slice(0, 5) }
}

// ---------------------------------------------------------------- chords and progressions
export const CHORD_QUALITIES: Record<string, number[]> = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], dom7: [0, 4, 7, 10], m7b5: [0, 3, 6, 10], add9: [0, 4, 7, 14], min9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14] }
export interface Chord {
  root: number
  quality: string
  symbol: string
  roman: string
  /** Intervals above the root when the chord is not a named quality (scales other than seven-note ones). */
  tones?: number[]
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
/** The chord on a scale degree (1-based), stacked in alternate scale steps ("thirds" of that scale);
 *  `seventh` adds the next one. Works for any scale: whole-tone gives augmented triads, pentatonic gives
 *  open quartal-sounding chords, the seven-note modes give the familiar triads and sevenths. */
export function diatonicChord(k: Key, degree: number, seventh = false): Chord {
  const sc = SCALES[k.mode] ?? SCALES.major
  const n = sc.length
  const at = (d: number) => sc[(d - 1) % n] + 12 * Math.floor((d - 1) / n)
  const root = at(degree)
  const third = at(degree + 2) - root
  const fifth = at(degree + 4) - root
  const sev = at(degree + 6) - root
  const named = Object.entries(CHORD_QUALITIES).find(([, iv]) => iv.length === 3 && iv[1] === third && iv[2] === fifth)?.[0]
  let quality = named ?? 'scale'
  const hasSeventh = seventh && sev % 12 !== 0 && sev < 12 + 2
  if (hasSeventh && named) quality = quality === 'maj' ? (sev === 11 ? 'maj7' : sev === 10 ? 'dom7' : quality) : quality === 'min' ? (sev === 10 ? 'min7' : quality) : quality === 'dim' ? (sev === 10 ? 'm7b5' : quality) : quality
  const tones = quality === 'scale' || (hasSeventh && !CHORD_QUALITIES[quality].includes(sev)) ? [0, third, fifth, ...(hasSeventh ? [sev] : [])] : undefined
  const r = ROMAN[(degree - 1) % 7]
  const upper = quality.startsWith('maj') || quality === 'dom7' || quality === 'aug' || (quality === 'scale' && third >= 4)
  const roman = (upper ? r : r.toLowerCase()) + (quality === 'dim' ? '°' : quality === 'm7b5' ? 'ø7' : quality === 'aug' ? '+' : quality === 'dom7' || quality === 'min7' ? '7' : quality === 'maj7' ? 'maj7' : '')
  const pc = (k.tonic + root) % 12
  const symbol = `${NOTE_NAMES[pc]}${quality === 'maj' ? '' : quality === 'min' ? 'm' : quality === 'dom7' ? '7' : quality === 'min7' ? 'm7' : quality === 'scale' ? `(${[third, fifth].join(',')})` : quality}`
  return { root: pc, quality, symbol, roman, ...(tones ? { tones } : {}) }
}
/** Pitch classes of a chord. */
export const chordPcs = (c: Chord) => (c.tones ?? CHORD_QUALITIES[c.quality] ?? CHORD_QUALITIES.maj).map((i) => (c.root + i) % 12)

/**
 * Voice a chord near the previous voicing (minimal total motion), within [lo, hi], with `voices` notes.
 * The voice-leading rule: each voice moves to the nearest available chord tone.
 */
export function voiceLead(c: Chord, prev: number[] | null, lo: number, hi: number, voices = 4): number[] {
  const pcs = chordPcs(c)
  const cands: number[] = []
  for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) cands.push(m)
  if (!prev?.length) {
    const start = cands.find((m) => m % 12 === c.root && m >= lo + 5) ?? cands[0]
    const out = [start]
    for (const m of cands) if (m > out[out.length - 1] && out.length < voices && !out.some((x) => x % 12 === m % 12)) out.push(m)
    while (out.length < voices) out.push(cands.find((m) => m > out[out.length - 1]) ?? out[out.length - 1] + 12)
    return out.slice(0, voices)
  }
  const used = new Set<number>()
  const out = prev.slice(0, voices).map((p) => {
    const best = [...cands].sort((a, b) => Math.abs(a - p) - Math.abs(b - p)).find((m) => !used.has(m)) ?? p
    used.add(best)
    return best
  })
  // Make sure the chord's root and third are present.
  for (const need of [c.root, pcs[1]])
    if (!out.some((m) => m % 12 === need)) {
      const i = out.findIndex((m, j) => out.filter((x) => x % 12 === m % 12).length > 1 && j > 0)
      const idx = i >= 0 ? i : out.length - 1
      out[idx] = [...cands].sort((a, b) => Math.abs(a - out[idx]) - Math.abs(b - out[idx])).find((m) => m % 12 === need) ?? out[idx]
    }
  return out.sort((a, b) => a - b)
}
/** Counterpoint check between two voices: parallel perfect fifths and octaves (note-against-note). */
export function parallelPerfects(upper: number[], lower: number[]): { index: number; interval: 'fifth' | 'octave' }[] {
  const out: { index: number; interval: 'fifth' | 'octave' }[] = []
  for (let i = 1; i < Math.min(upper.length, lower.length); i++) {
    const a = (upper[i - 1] - lower[i - 1]) % 12
    const b = (upper[i] - lower[i]) % 12
    const moved = upper[i] !== upper[i - 1] && lower[i] !== lower[i - 1] && Math.sign(upper[i] - upper[i - 1]) === Math.sign(lower[i] - lower[i - 1])
    if (moved && a === b && (a === 7 || a === 0)) out.push({ index: i, interval: a === 7 ? 'fifth' : 'octave' })
  }
  return out
}

// ---------------------------------------------------------------- instruments
export interface Instrument {
  id: string
  name: string
  family: 'keys' | 'strings' | 'brass' | 'woodwind' | 'synth' | 'bass' | 'drums' | 'pluck' | 'texture' | 'sampled'
  lo: number
  hi: number
  synth: 'piano' | 'epiano' | 'strings' | 'pad' | 'brass' | 'flute' | 'lead' | 'bass' | 'subbass' | 'pluck' | 'bell' | 'organ' | 'guitar' | 'drums' | 'sampler' | 'granular' | 'choir'
}
export const INSTRUMENTS: Instrument[] = [
  { id: 'piano', name: 'Piano', family: 'keys', lo: 21, hi: 108, synth: 'piano' },
  { id: 'epiano', name: 'Electric piano', family: 'keys', lo: 28, hi: 103, synth: 'epiano' },
  { id: 'organ', name: 'Organ', family: 'keys', lo: 36, hi: 96, synth: 'organ' },
  { id: 'strings', name: 'String ensemble', family: 'strings', lo: 28, hi: 100, synth: 'strings' },
  { id: 'cello', name: 'Cello section', family: 'strings', lo: 36, hi: 76, synth: 'strings' },
  { id: 'violin', name: 'Violin section', family: 'strings', lo: 55, hi: 100, synth: 'strings' },
  { id: 'brass', name: 'Brass section', family: 'brass', lo: 40, hi: 82, synth: 'brass' },
  { id: 'flute', name: 'Flute', family: 'woodwind', lo: 60, hi: 96, synth: 'flute' },
  { id: 'choir', name: 'Choir pad', family: 'texture', lo: 48, hi: 81, synth: 'choir' },
  { id: 'pad', name: 'Synth pad', family: 'synth', lo: 36, hi: 96, synth: 'pad' },
  { id: 'lead', name: 'Synth lead', family: 'synth', lo: 55, hi: 96, synth: 'lead' },
  { id: 'pluck', name: 'Pluck', family: 'pluck', lo: 48, hi: 96, synth: 'pluck' },
  { id: 'bell', name: 'Bells', family: 'keys', lo: 60, hi: 108, synth: 'bell' },
  { id: 'guitar', name: 'Distorted guitar', family: 'pluck', lo: 40, hi: 88, synth: 'guitar' },
  { id: 'cleanguitar', name: 'Clean guitar', family: 'pluck', lo: 40, hi: 88, synth: 'pluck' },
  { id: 'bass', name: 'Bass', family: 'bass', lo: 28, hi: 55, synth: 'bass' },
  { id: 'subbass', name: 'Sub bass', family: 'bass', lo: 24, hi: 48, synth: 'subbass' },
  { id: 'drums', name: 'Drum kit', family: 'drums', lo: 35, hi: 59, synth: 'drums' },
  { id: 'source', name: 'Source sound (sampler)', family: 'sampled', lo: 24, hi: 108, synth: 'sampler' },
  { id: 'texture', name: 'Source texture (granular)', family: 'texture', lo: 24, hi: 108, synth: 'granular' }
]
export const instrument = (id: string) => INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0]
/** General MIDI programs for exported MIDI files. */
export const GM_PROGRAM: Record<string, number> = { piano: 0, epiano: 4, organ: 19, strings: 48, cello: 42, violin: 40, brass: 61, flute: 73, choir: 52, pad: 89, lead: 81, pluck: 45, bell: 14, guitar: 30, cleanguitar: 27, bass: 33, subbass: 38, source: 0, texture: 95 }
/** General MIDI drum notes used by the drum generator. */
export const DRUM = { kick: 36, snare: 38, clap: 39, hatClosed: 42, hatOpen: 46, tomLow: 45, tomHigh: 50, crash: 49, ride: 51 }

// ---------------------------------------------------------------- genres
export interface Genre {
  id: string
  name: string
  tempo: [number, number]
  meter: [number, number]
  modes: string[]
  progressions: string[][]
  instruments: string[]
  drums: 'none' | 'pop' | 'rock' | 'metal' | 'jazz' | 'four' | 'half' | 'breakbeat' | 'cinematic' | 'odd'
  swing: number
  density: number
  sevenths: boolean
}
export const GENRES: Genre[] = [
  { id: 'classical', name: 'Classical', tempo: [70, 110], meter: [4, 4], modes: ['major', 'harmonicMinor'], progressions: [['I', 'IV', 'V', 'I'], ['I', 'vi', 'ii', 'V'], ['i', 'iv', 'V', 'i']], instruments: ['piano', 'strings', 'cello', 'flute'], drums: 'none', swing: 0, density: 0.6, sevenths: false },
  { id: 'rock', name: 'Rock', tempo: [100, 140], meter: [4, 4], modes: ['major', 'mixolydian', 'minor'], progressions: [['I', 'V', 'vi', 'IV'], ['I', 'IV', 'V', 'IV'], ['i', 'VI', 'VII', 'i']], instruments: ['guitar', 'bass', 'drums', 'organ'], drums: 'rock', swing: 0, density: 0.7, sevenths: false },
  { id: 'progrock', name: 'Progressive rock', tempo: [90, 150], meter: [7, 8], modes: ['dorian', 'lydian', 'minor'], progressions: [['i', 'VII', 'VI', 'V'], ['I', 'II', 'IV', 'I'], ['i', 'iv', 'VII', 'III']], instruments: ['organ', 'guitar', 'bass', 'drums', 'lead'], drums: 'odd', swing: 0, density: 0.8, sevenths: true },
  { id: 'jazz', name: 'Jazz', tempo: [90, 180], meter: [4, 4], modes: ['major', 'dorian'], progressions: [['ii', 'V', 'I', 'vi'], ['I', 'vi', 'ii', 'V'], ['iii', 'vi', 'ii', 'V']], instruments: ['epiano', 'bass', 'drums', 'flute'], drums: 'jazz', swing: 0.6, density: 0.7, sevenths: true },
  { id: 'electronic', name: 'Electronic', tempo: [118, 132], meter: [4, 4], modes: ['minor', 'dorian'], progressions: [['i', 'VI', 'III', 'VII'], ['i', 'iv', 'VI', 'v'], ['vi', 'IV', 'I', 'V']], instruments: ['pad', 'lead', 'subbass', 'pluck', 'drums'], drums: 'four', swing: 0, density: 0.75, sevenths: false },
  { id: 'orchestral', name: 'Orchestral', tempo: [60, 100], meter: [4, 4], modes: ['major', 'minor'], progressions: [['I', 'vi', 'IV', 'V'], ['i', 'VI', 'iv', 'V'], ['I', 'iii', 'IV', 'I']], instruments: ['strings', 'brass', 'flute', 'cello', 'choir'], drums: 'cinematic', swing: 0, density: 0.6, sevenths: false },
  { id: 'cinematic', name: 'Cinematic', tempo: [70, 100], meter: [4, 4], modes: ['minor', 'dorian'], progressions: [['i', 'VI', 'III', 'VII'], ['i', 'iv', 'VI', 'V'], ['VI', 'VII', 'i', 'i']], instruments: ['strings', 'brass', 'pad', 'choir', 'piano', 'drums'], drums: 'cinematic', swing: 0, density: 0.65, sevenths: false },
  { id: 'ambient', name: 'Ambient', tempo: [60, 85], meter: [4, 4], modes: ['lydian', 'major', 'dorian'], progressions: [['I', 'IV', 'I', 'V'], ['I', 'iii', 'vi', 'IV'], ['i', 'VII', 'VI', 'VII']], instruments: ['pad', 'bell', 'texture', 'piano'], drums: 'none', swing: 0, density: 0.3, sevenths: true },
  { id: 'metal', name: 'Metal', tempo: [120, 180], meter: [4, 4], modes: ['phrygian', 'minor', 'harmonicMinor'], progressions: [['i', 'II', 'i', 'VII'], ['i', 'VI', 'VII', 'i'], ['i', 'iv', 'v', 'i']], instruments: ['guitar', 'bass', 'drums', 'lead'], drums: 'metal', swing: 0, density: 0.9, sevenths: false },
  { id: 'pop', name: 'Pop', tempo: [95, 125], meter: [4, 4], modes: ['major'], progressions: [['I', 'V', 'vi', 'IV'], ['vi', 'IV', 'I', 'V'], ['I', 'vi', 'IV', 'V']], instruments: ['piano', 'pad', 'bass', 'drums', 'pluck'], drums: 'pop', swing: 0, density: 0.65, sevenths: false },
  { id: 'experimental', name: 'Experimental', tempo: [70, 140], meter: [5, 4], modes: ['wholeTone', 'lydian', 'phrygian', 'locrian'], progressions: [['I', 'II', 'I', 'VII'], ['i', 'ii', 'v', 'i'], ['I', 'III', 'II', 'I']], instruments: ['texture', 'bell', 'pad', 'source', 'drums'], drums: 'breakbeat', swing: 0.2, density: 0.5, sevenths: true }
]
export const genre = (id: string) => GENRES.find((g) => g.id === id) ?? GENRES[9]

/** A Roman numeral → chord in a key (case decides major/minor; ° diminished; flats ignored — modal degrees come from the scale). */
export function romanChord(k: Key, numeral: string, sevenths = false): Chord {
  const n = numeral.replace(/[°ø7]/g, '')
  const deg = ROMAN.indexOf(n.toUpperCase()) + 1
  if (!deg) return diatonicChord(k, 1, sevenths)
  return diatonicChord(k, deg, sevenths)
}

// ---------------------------------------------------------------- structure and rhythm
export interface SectionPlan {
  name: string
  bars: number
  energy: number
  role: 'intro' | 'theme' | 'development' | 'climax' | 'bridge' | 'outro'
}
/** A song form sized to a target duration (seconds) at a tempo and meter. */
export function structure(seconds: number, bpm: number, meter: [number, number], complexity: number): SectionPlan[] {
  const beatsPerBar = meter[0] * (4 / meter[1])
  const barSec = (beatsPerBar * 60) / bpm
  const totalBars = Math.max(4, Math.round(seconds / barSec / 4) * 4)
  const plan: SectionPlan[] =
    totalBars <= 8
      ? [{ name: 'Intro', bars: 2, energy: 0.3, role: 'intro' }, { name: 'Theme', bars: totalBars - 2, energy: 0.7, role: 'theme' }]
      : totalBars <= 16
        ? [{ name: 'Intro', bars: 2, energy: 0.3, role: 'intro' }, { name: 'Theme', bars: 4, energy: 0.6, role: 'theme' }, { name: 'Climax', bars: 4, energy: 0.95, role: 'climax' }, { name: 'Outro', bars: 2, energy: 0.35, role: 'outro' }]
        : complexity < 0.5
        ? [{ name: 'Intro', bars: 4, energy: 0.3, role: 'intro' }, { name: 'Theme A', bars: 8, energy: 0.6, role: 'theme' }, { name: 'Theme B', bars: 8, energy: 0.85, role: 'climax' }, { name: 'Outro', bars: 4, energy: 0.35, role: 'outro' }]
        : [{ name: 'Intro', bars: 4, energy: 0.3, role: 'intro' }, { name: 'Theme A', bars: 8, energy: 0.55, role: 'theme' }, { name: 'Development', bars: 8, energy: 0.7, role: 'development' }, { name: 'Bridge', bars: 4, energy: 0.5, role: 'bridge' }, { name: 'Climax', bars: 8, energy: 1, role: 'climax' }, { name: 'Outro', bars: 4, energy: 0.35, role: 'outro' }]
  const sum = plan.reduce((s, p) => s + p.bars, 0)
  const scale = totalBars / sum
  return plan.map((p) => ({ ...p, bars: Math.max(2, Math.round((p.bars * scale) / 2) * 2) }))
}
export const beatsPerBar = (meter: [number, number]) => meter[0] * (4 / meter[1])
