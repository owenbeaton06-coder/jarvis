// JARVIS Voice Engine — identity, delivery profiles and character. The identity is JARVIS's, not the
// model's: a versioned description plus, per provider, how that provider realises it. Upgrading the model
// means adding a realisation, not changing who JARVIS sounds like.
//
// The Kokoro realisation is an original voice: a weighted blend of three of Kokoro's British male style
// vectors (chosen by measurement on this Mac: medium-low pitch ≈124 Hz, the most controlled intonation
// of the candidates, smooth spectrum), followed by a light "character" stage that adds the subtle
// synthetic precision — a gentle presence lift, a touch of warmth and a faint short-delay resonance.
// It imitates no actor or existing character.
import { biquad, filter, fromDb, lufs, peak, pitchShift, type Audio } from '../../sonic/dsp'

export interface VoiceIdentity {
  id: 'jarvis-original'
  version: number
  name: string
  direction: string
  description: string[]
  realisations: {
    kokoro: { model: string; blend: Record<string, number>; speed: number }
  }
  character: { presenceDb: number; warmthDb: number; synthetic: number; loudnessLufs: number }
}

export const JARVIS_VOICE: VoiceIdentity = {
  id: 'jarvis-original',
  version: 1,
  name: 'JARVIS Original Voice',
  direction: 'British Cinematic AI',
  description: ['Refined British English, medium-low pitch', 'Smooth, controlled, articulate delivery', 'Human conversational timing with a subtle synthetic precision', 'Calm, composed, quietly confident'],
  realisations: { kokoro: { model: 'kokoro-82m-v1.0', blend: { bm_lewis: 0.6, bm_george: 0.25, bm_daniel: 0.15 }, speed: 1.0 } },
  character: { presenceDb: 2, warmthDb: 1, synthetic: 0.35, loudnessLufs: -18 }
}

export type ProfileId = 'conversation' | 'briefing' | 'critical' | 'casual' | 'research'
export interface DeliveryProfile {
  id: ProfileId
  name: string
  describe: string
  /** Multiplies the user's speed. */
  speed: number
  /** Silence after each sentence (ms) and at paragraph breaks. */
  gapMs: number
  paragraphMs: number
  /** Loudness offset from the identity's target. */
  gainDb: number
  /** Silence before the first sentence (ms). */
  leadMs: number
}
/** What Kokoro can reliably vary: pace, pauses and level (it has no emotion controls; none are faked). */
export const PROFILES: Record<ProfileId, DeliveryProfile> = {
  conversation: { id: 'conversation', name: 'Conversation', describe: 'Natural flow, measured pace, short natural pauses.', speed: 1.0, gapMs: 180, paragraphMs: 380, gainDb: 0, leadMs: 0 },
  briefing: { id: 'briefing', name: 'System briefing', describe: 'Clear and structured: slightly slower, longer pauses between points.', speed: 0.95, gapMs: 320, paragraphMs: 600, gainDb: 0.5, leadMs: 60 },
  critical: { id: 'critical', name: 'Critical notification', describe: 'Concise and assertive: a touch quicker and louder, minimal gaps.', speed: 1.06, gapMs: 140, paragraphMs: 260, gainDb: 2, leadMs: 0 },
  casual: { id: 'casual', name: 'Casual', describe: 'Relaxed timing, a little quicker, light pauses.', speed: 1.03, gapMs: 160, paragraphMs: 320, gainDb: 0, leadMs: 0 },
  research: { id: 'research', name: 'Research and explanations', describe: 'Articulate and easy to follow: slower, clear breaks between sections.', speed: 0.93, gapMs: 300, paragraphMs: 700, gainDb: 0, leadMs: 40 }
}

/** The identity's Kokoro style table: the weighted blend of the stock style vectors (row-wise). */
export function blendStyles(voices: Record<string, Float32Array>, weights: Record<string, number>): Float32Array {
  const names = Object.keys(weights)
  const total = names.reduce((s, n) => s + weights[n], 0)
  const len = voices[names[0]].length
  const out = new Float32Array(len)
  for (const n of names) {
    const v = voices[n]
    if (!v || v.length !== len) throw new Error(`Voice ${n} is missing or the wrong size.`)
    const w = weights[n] / total
    for (let i = 0; i < len; i++) out[i] += v[i] * w
  }
  return out
}

/** The character stage: presence and warmth shelves, a faint 1.1 ms feed-forward resonance (the subtle
 *  synthetic sheen), optional pitch shift, loudness to the identity's target and a peak ceiling. */
export function applyCharacter(x: Float32Array, sr: number, c: VoiceIdentity['character'], o: { pitch?: number; gainDb?: number; volume?: number } = {}): Float32Array {
  let y: Float32Array = Float32Array.from(x)
  if (o.pitch && Math.abs(o.pitch) >= 0.1) y = Float32Array.from(pitchShift(y, Math.max(-4, Math.min(4, o.pitch)), sr))
  if (c.warmthDb) filter(y, biquad('lowshelf', 180, sr, Math.SQRT1_2, c.warmthDb))
  if (c.presenceDb) filter(y, biquad('highshelf', 4500, sr, Math.SQRT1_2, c.presenceDb))
  if (c.synthetic > 0) {
    const d = Math.round(0.0011 * sr)
    const g = 0.18 * Math.min(1, c.synthetic)
    const z = new Float32Array(y.length)
    for (let i = 0; i < y.length; i++) z[i] = y[i] + g * (i >= d ? y[i - d] : 0)
    y = z
  }
  const a: Audio = { sampleRate: sr, channels: [y] }
  const now = y.length > sr * 0.4 ? lufs(a) : -Infinity
  const target = c.loudnessLufs + (o.gainDb ?? 0)
  let g = Number.isFinite(now) ? fromDb(Math.max(-12, Math.min(18, target - now))) : 1
  g *= Math.max(0, Math.min(1.5, o.volume ?? 1))
  const pk = peak(y) * g
  if (pk > 0.89) g *= 0.89 / pk
  const fade = Math.min(Math.round(0.004 * sr), y.length >> 1)
  for (let i = 0; i < y.length; i++) y[i] *= g * Math.min(1, i / fade, (y.length - 1 - i) / fade)
  return y
}

/** Silence (ms) as samples. */
export const silence = (ms: number, sr: number) => new Float32Array(Math.max(0, Math.round((ms / 1000) * sr)))
