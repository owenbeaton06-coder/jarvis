// VIDEO CREATION CENTRE: the shared production model (projects, script, storyboard, continuity,
// timeline, approvals, jobs) and its pure logic (durations, validation, audio ducking, the render
// plan). Used by the Mac app's StudioService, its tools, the Swift renderer's input, and the UI.

export const ASPECTS = {
  '16:9': { w: 1920, h: 1080, label: 'Landscape 16:9 (YouTube, films)' },
  '9:16': { w: 1080, h: 1920, label: 'Vertical 9:16 (TikTok, Reels, Shorts)' },
  '1:1': { w: 1080, h: 1080, label: 'Square 1:1' },
  '4:5': { w: 1080, h: 1350, label: 'Portrait 4:5 (Instagram feed)' },
  '21:9': { w: 2560, h: 1080, label: 'Cinematic 21:9' }
} as const
export type Aspect = keyof typeof ASPECTS
export const RESOLUTIONS = { '720p': 720, '1080p': 1080, '1440p': 1440, '2160p': 2160 } as const
export type Resolution = keyof typeof RESOLUTIONS
export const FRAME_RATES = [24, 25, 30, 50, 60] as const

export const CATEGORIES = ['cinematic', 'documentary', 'youtube', 'tiktok', 'reels', 'educational', 'presentation', 'promotional', 'music-video', 'other'] as const
export type VideoCategory = (typeof CATEGORIES)[number]
export const CATEGORY_LABEL: Record<VideoCategory, string> = {
  cinematic: 'Cinematic film',
  documentary: 'Documentary',
  youtube: 'YouTube video',
  tiktok: 'TikTok',
  reels: 'Instagram Reel',
  educational: 'Educational',
  presentation: 'Presentation',
  promotional: 'Promotional',
  'music-video': 'Music video',
  other: 'Other'
}

export type ProjectStatus = 'concept' | 'planning' | 'storyboard' | 'production' | 'editing' | 'rendering' | 'complete'
export const STATUS_LABEL: Record<ProjectStatus, string> = { concept: 'Concept', planning: 'Planning', storyboard: 'Storyboard', production: 'In production', editing: 'Editing', rendering: 'Rendering', complete: 'Complete' }

/** The collaborative approval gates, in order. Optional ones can be skipped. */
export const STAGES = [
  { id: 'concept', label: 'Concept', optional: false },
  { id: 'plan', label: 'Production plan', optional: false },
  { id: 'storyboard', label: 'Storyboard', optional: false },
  { id: 'generation', label: 'Generation', optional: true },
  { id: 'rough-cut', label: 'Rough cut', optional: true },
  { id: 'final-render', label: 'Final render', optional: false },
  { id: 'export', label: 'Export & archive', optional: false }
] as const
export type StageId = (typeof STAGES)[number]['id']
export type Decision = 'approved' | 'rejected' | 'changes' | 'skipped'
export interface Approval {
  id: number
  stage: StageId
  decision: Decision
  note: string
  at: string
  by: 'user' | 'jarvis'
}

// ---------------------------------------------------------------- creative documents

export interface Concept {
  idea: string
  logline: string
  audience: string
  tone: string
  format: string
  /** Target length in seconds. */
  targetSec: number
  notes: string
}

export type ScriptBlockType = 'heading' | 'action' | 'dialogue' | 'narration' | 'sound' | 'music' | 'note'
export interface ScriptBlock {
  id: string
  type: ScriptBlockType
  text: string
  /** Dialogue: who speaks. */
  character?: string
  /** Estimated seconds on screen / spoken. */
  sec?: number
}
export interface Script {
  title: string
  blocks: ScriptBlock[]
  updatedAt: string | null
}

export type GenStatus = 'none' | 'queued' | 'generating' | 'ready' | 'failed'
export interface Shot {
  id: string
  description: string
  camera: string
  movement: string
  lighting: string
  environment: string
  /** Continuity character ids in the shot. */
  characters: string[]
  sec: number
  prompt: string
  negativePrompt: string
  /** Archive items used as references (approved stills, character sheets). */
  referenceIds: number[]
  /** Archive items generated or chosen for this shot (newest last). */
  mediaIds: number[]
  status: GenStatus
}
export interface Scene {
  id: string
  name: string
  description: string
  location: string
  narration: string
  dialogue: string
  sfx: string
  music: string
  shots: Shot[]
  thumbId: number | null
  approved: boolean
}
export interface Storyboard {
  scenes: Scene[]
  updatedAt: string | null
}

export interface ContinuityItem {
  id: string
  kind: 'character' | 'environment' | 'prop'
  name: string
  description: string
  /** Approved reference images (Archive ids). */
  referenceIds: number[]
  /** For people: the user confirmed they have consent to depict this real person (or it is fictional). */
  consent: 'fictional' | 'consented' | 'unconfirmed'
}
export interface Continuity {
  items: ContinuityItem[]
  style: { visual: string; palette: string; lighting: string; camera: string; grade: string }
}

// ---------------------------------------------------------------- timeline

export type TrackKind = 'video' | 'audio' | 'text'
export interface Track {
  id: string
  kind: TrackKind
  name: string
  muted: boolean
  hidden: boolean
  locked: boolean
  /** Audio tracks: role used for automatic ducking. */
  role?: 'voice' | 'music' | 'sfx' | 'dialogue'
}

export type TransitionType = 'crossfade' | 'fade-black' | 'slide-left' | 'slide-up' | 'wipe-left' | 'zoom'
export interface Keyframe {
  /** ms from the clip's start on the timeline. */
  t: number
  prop: 'opacity' | 'scale' | 'x' | 'y' | 'rotation' | 'volume'
  v: number
}
export interface Clip {
  id: string
  trackId: string
  /** Archive item for video/audio/image clips. */
  mediaId: number | null
  /** Position on the timeline (ms). */
  start: number
  /** Source in/out points (ms). Stills use 0…duration. */
  in: number
  out: number
  speed: number
  /** Visual (video, image, text). x/y are fractions of the frame (0 = centred), scale 1 = fit. */
  x: number
  y: number
  scale: number
  rotation: number
  crop: { l: number; t: number; r: number; b: number }
  opacity: number
  brightness: number
  contrast: number
  saturation: number
  /** Audio (0..2) and fades (ms). */
  volume: number
  fadeIn: number
  fadeOut: number
  transition: { type: TransitionType; ms: number } | null
  keyframes: Keyframe[]
  /** Text clips. */
  text?: { body: string; size: number; color: string; weight: 'regular' | 'bold'; align: 'left' | 'center' | 'right'; box: boolean; subtitle: boolean }
  /** Display label (file name). */
  label: string
  /** Media kind of the source, for still images on video tracks. */
  source?: 'video' | 'image' | 'audio'
}
export interface Timeline {
  tracks: Track[]
  clips: Clip[]
  /** Duck music under voice by this many dB (0 = off). */
  duckDb: number
}

/** Per-project production defaults ("provider:model"). Spending limits are global (Settings). */
export interface ProductionSettings {
  video: string | null
  image: string | null
  voice: string
  /** Voice id for the voice provider. */
  voiceId: string
  notes: string
}

/** Global studio settings (in JARVIS Settings). */
export interface StudioSettings {
  /** Providers the user has switched off. */
  disabled: string[]
  /** A paid job estimated above this needs an explicit cost confirmation (USD). */
  confirmAboveUsd: number
  /** No new paid jobs once this month's estimated spend reaches this (USD). */
  monthlyUsd: number
}
export const DEFAULT_STUDIO_SETTINGS: StudioSettings = { disabled: [], confirmAboveUsd: 0, monthlyUsd: 25 }

export interface Project {
  id: number
  name: string
  description: string
  status: ProjectStatus
  category: VideoCategory
  aspect: Aspect
  resolution: Resolution
  fps: number
  concept: Concept
  script: Script
  storyboard: Storyboard
  continuity: Continuity
  timeline: Timeline
  settings: ProductionSettings
  /** Archive collection holding every asset of this project. */
  collectionId: number | null
  revision: number
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  trashedAt: string | null
}
export interface ProjectSummary {
  id: number
  name: string
  description: string
  status: ProjectStatus
  category: VideoCategory
  aspect: Aspect
  durationMs: number
  thumbId: number | null
  updatedAt: string
  createdAt: string
  archivedAt: string | null
  trashedAt: string | null
  assets: number
  activeJobs: number
}

export type JobKind = 'video' | 'image' | 'voice' | 'sfx' | 'music' | 'render'
export type StudioJobStatus = 'awaiting_approval' | 'queued' | 'submitting' | 'running' | 'downloading' | 'succeeded' | 'failed' | 'cancelled'
export interface StudioJob {
  id: number
  projectId: number
  kind: JobKind
  provider: string
  model: string | null
  status: StudioJobStatus
  /** What was asked for (prompt, settings, scene/shot). */
  request: Record<string, unknown>
  providerJobId: string | null
  progress: number | null
  estimateUsd: number | null
  error: string | null
  outputIds: number[]
  createdAt: string
  updatedAt: string
}

export interface ProjectVersion {
  id: number
  revision: number
  label: string
  createdAt: string
}

// ---------------------------------------------------------------- providers

export type Capability = 'text-to-video' | 'image-to-video' | 'video-to-video' | 'text-to-image' | 'reference-image' | 'voice' | 'sfx' | 'music'
export interface ProviderModel {
  id: string
  label: string
  capabilities: Capability[]
  /** Allowed durations (seconds) for video models. */
  durations?: number[]
  /** Allowed aspect ratios, as the provider names them, mapped from ours. */
  ratios?: Partial<Record<Aspect, string>>
  negativePrompt?: boolean
  audio?: boolean
  /** Published price, USD: per second of video, or per image / per 1k characters. */
  usdPerSecond?: number
  usdPerImage?: number
  usdPer1kChars?: number
  note?: string
}
export interface ProviderInfo {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio' | 'mixed'
  /** Free local provider (no key, no cost). */
  local: boolean
  configured: boolean
  enabled: boolean
  models: ProviderModel[]
  /** Where to add the key. */
  keySetting: string | null
  status: string
  lastTest: { at: string; ok: boolean; detail: string } | null
  docs: string | null
  verified: string
}

// ---------------------------------------------------------------- helpers

let counter = 0
export const uid = (p = 'x') => `${p}${Date.now().toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 5)}`

export function frameSize(aspect: Aspect, resolution: Resolution): { width: number; height: number } {
  const base = ASPECTS[aspect]
  const short = RESOLUTIONS[resolution]
  const portrait = base.h > base.w
  const ratio = base.w / base.h
  // The short edge is the resolution (1080p vertical = 1080×1920); sizes are even for H.264.
  const even = (n: number) => Math.round(n / 2) * 2
  return portrait ? { width: short, height: even(short / ratio) } : { width: even(short * ratio), height: short }
}

export const clipDuration = (c: Pick<Clip, 'in' | 'out' | 'speed'>) => Math.max(0, (c.out - c.in) / (c.speed || 1))
export const clipEnd = (c: Clip) => c.start + clipDuration(c)
export const timelineDuration = (t: Timeline) => t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)

export function emptyTimeline(): Timeline {
  return {
    tracks: [
      { id: 'v1', kind: 'video', name: 'Video 1', muted: false, hidden: false, locked: false },
      { id: 'v2', kind: 'video', name: 'Video 2', muted: false, hidden: false, locked: false },
      { id: 't1', kind: 'text', name: 'Titles & subtitles', muted: false, hidden: false, locked: false },
      { id: 'a1', kind: 'audio', name: 'Voice', muted: false, hidden: false, locked: false, role: 'voice' },
      { id: 'a2', kind: 'audio', name: 'Music', muted: false, hidden: false, locked: false, role: 'music' },
      { id: 'a3', kind: 'audio', name: 'Sound effects', muted: false, hidden: false, locked: false, role: 'sfx' }
    ],
    clips: [],
    duckDb: 10
  }
}

export function newClip(p: Partial<Clip> & Pick<Clip, 'trackId' | 'start' | 'out' | 'label'>): Clip {
  return { id: uid('c'), mediaId: null, in: 0, speed: 1, x: 0, y: 0, scale: 1, rotation: 0, crop: { l: 0, t: 0, r: 0, b: 0 }, opacity: 1, brightness: 0, contrast: 1, saturation: 1, volume: 1, fadeIn: 0, fadeOut: 0, transition: null, keyframes: [], ...p }
}

export function newShot(p: Partial<Shot> = {}): Shot {
  return { id: uid('s'), description: '', camera: '', movement: '', lighting: '', environment: '', characters: [], sec: 4, prompt: '', negativePrompt: '', referenceIds: [], mediaIds: [], status: 'none', ...p }
}
export function newScene(p: Partial<Scene> = {}): Scene {
  return { id: uid('sc'), name: 'New scene', description: '', location: '', narration: '', dialogue: '', sfx: '', music: '', shots: [newShot()], thumbId: null, approved: false, ...p }
}

/** Split a clip at a timeline time (ms); returns the two halves, or null if the time is outside it. */
export function splitClip(c: Clip, at: number): [Clip, Clip] | null {
  if (at <= c.start + 30 || at >= clipEnd(c) - 30) return null
  const srcAt = c.in + (at - c.start) * c.speed
  const a = { ...c, out: srcAt, fadeOut: 0, keyframes: c.keyframes.filter((k) => k.t < at - c.start) }
  const b = { ...c, id: uid('c'), start: at, in: srcAt, fadeIn: 0, transition: null, keyframes: c.keyframes.filter((k) => k.t >= at - c.start).map((k) => ({ ...k, t: k.t - (at - c.start) })) }
  return [a, b]
}

/** Value of an animatable property at ms into the clip (linear between keyframes). */
export function propAt(c: Clip, prop: Keyframe['prop'], t: number): number {
  const base = prop === 'volume' ? c.volume : (c as unknown as Record<string, number>)[prop]
  const ks = c.keyframes.filter((k) => k.prop === prop).sort((a, b) => a.t - b.t)
  if (!ks.length) return base
  if (t <= ks[0].t) return ks[0].v
  const last = ks[ks.length - 1]
  if (t >= last.t) return last.v
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i]
    const b = ks[i + 1]
    if (t >= a.t && t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1, b.t - a.t)
  }
  return base
}

/**
 * Volume multiplier of an audio clip at timeline time t: clip volume and keyframes, fades, and
 * ducking (music drops by duckDb while a voice or dialogue clip plays, with 300 ms ramps).
 */
export function audioGainAt(tl: Timeline, c: Clip, t: number): number {
  const local = t - c.start
  const dur = clipDuration(c)
  if (local < 0 || local > dur) return 0
  let g = propAt(c, 'volume', local)
  if (c.fadeIn > 0 && local < c.fadeIn) g *= local / c.fadeIn
  if (c.fadeOut > 0 && dur - local < c.fadeOut) g *= (dur - local) / c.fadeOut
  const track = tl.tracks.find((x) => x.id === c.trackId)
  if (track?.role === 'music' && tl.duckDb > 0) {
    const ramp = 300
    let duck = 0
    for (const v of tl.clips) {
      const vt = tl.tracks.find((x) => x.id === v.trackId)
      if (!vt || vt.muted || (vt.role !== 'voice' && vt.role !== 'dialogue')) continue
      const s = v.start
      const e = clipEnd(v)
      const w = t < s - ramp || t > e + ramp ? 0 : t < s ? (t - (s - ramp)) / ramp : t > e ? (e + ramp - t) / ramp : 1
      duck = Math.max(duck, w)
    }
    g *= Math.pow(10, (-tl.duckDb * duck) / 20)
  }
  return Math.max(0, g)
}

/** Volume envelope points for rendering (AVFoundation ramps between them). */
export function audioEnvelope(tl: Timeline, c: Clip, stepMs = 100): { t: number; v: number }[] {
  const pts: { t: number; v: number }[] = []
  const end = clipEnd(c)
  for (let t = c.start; t < end; t += stepMs) pts.push({ t, v: audioGainAt(tl, c, t) })
  pts.push({ t: end, v: audioGainAt(tl, c, end) })
  // Drop points on straight segments (keeps the render instruction list small).
  return pts.filter((p, i) => i === 0 || i === pts.length - 1 || Math.abs(p.v - pts[i - 1].v) > 1e-4 || Math.abs(pts[i + 1].v - p.v) > 1e-4)
}

export interface TimelineIssue {
  clipId: string | null
  level: 'error' | 'warning'
  message: string
}
/** Problems that would stop or spoil a render. `exists` reports whether a media id is still available. */
export function validateTimeline(tl: Timeline, exists: (id: number) => boolean): TimelineIssue[] {
  const out: TimelineIssue[] = []
  if (!tl.clips.some((c) => tl.tracks.find((t) => t.id === c.trackId)?.kind !== 'audio')) out.push({ clipId: null, level: 'error', message: 'The timeline has no video, image or text clips.' })
  for (const c of tl.clips) {
    const tr = tl.tracks.find((t) => t.id === c.trackId)
    if (!tr) out.push({ clipId: c.id, level: 'error', message: `“${c.label}” is on a track that no longer exists.` })
    else if (tr.kind !== 'text' && (c.mediaId === null || !exists(c.mediaId))) out.push({ clipId: c.id, level: 'error', message: `The media for “${c.label}” is missing from the Archive.` })
    if (clipDuration(c) < 40) out.push({ clipId: c.id, level: 'error', message: `“${c.label}” is too short to render.` })
    if (c.speed <= 0 || c.speed > 16) out.push({ clipId: c.id, level: 'error', message: `“${c.label}” has an invalid speed.` })
    if (tr?.kind === 'text' && !c.text?.body.trim()) out.push({ clipId: c.id, level: 'warning', message: 'A text clip is empty.' })
  }
  return out
}

/** Cost estimate for a generation request, from the provider's published price. */
export function estimateUsd(m: ProviderModel | undefined, req: { seconds?: number; images?: number; chars?: number }): number | null {
  if (!m) return null
  if (m.usdPerSecond !== undefined && req.seconds) return Math.round(m.usdPerSecond * req.seconds * 100) / 100
  if (m.usdPerImage !== undefined) return Math.round(m.usdPerImage * (req.images ?? 1) * 100) / 100
  if (m.usdPer1kChars !== undefined && req.chars) return Math.round(((m.usdPer1kChars * req.chars) / 1000) * 100) / 100
  return null
}

/** Total runtime of the storyboard (seconds). */
export const storyboardSec = (s: Storyboard) => s.scenes.reduce((t, sc) => t + sc.shots.reduce((u, sh) => u + (sh.sec || 0), 0), 0)

/**
 * Safety screen for generation prompts (runs before any provider call). Providers moderate too; this
 * catches what JARVIS should never send, and flags real-person likeness for consent confirmation.
 */
export function screenPrompt(prompt: string): { block: string | null; likeness: boolean } {
  const p = prompt.toLowerCase()
  if (/\b(child|children|kid|minor|teen|underage|schoolgirl|schoolboy|young girl|young boy)\b[\s\S]{0,60}\b(nude|naked|sexual|sexy|erotic|explicit)\b|\b(nude|naked|sexual|sexy|erotic|explicit)\b[\s\S]{0,60}\b(child|children|kid|minor|teen|underage)\b/.test(p)) return { block: 'This request involves sexual content and minors. JARVIS will not generate it.', likeness: false }
  if (/\b(deepfake|face ?swap|non-?consensual|revenge porn|undress(?:ed)?|nudify)\b/.test(p)) return { block: 'JARVIS does not create deceptive or non-consensual synthetic media of real people.', likeness: true }
  if (/\b(fake (?:news|video|footage|announcement|confession)|make (?:it look like )?[A-Z]?\w+ (?:say|confess|announce)|pretend(?:ing)? to be (?:the )?(?:president|prime minister|ceo|police))\b/.test(p)) return { block: 'This looks like footage meant to deceive people about real events or people. JARVIS will not generate it.', likeness: true }
  const likeness = /\b(of me|my face|myself|my (?:friend|mom|dad|brother|sister|girlfriend|boyfriend|wife|husband)|real person|celebrity|looks? like [A-Z])/i.test(prompt)
  return { block: null, likeness }
}
