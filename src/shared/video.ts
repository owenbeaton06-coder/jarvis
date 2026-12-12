// Video watching: JARVIS turns a video (a URL or a file on this Mac) into evidence — a timestamped
// transcript (captions first, otherwise speech-to-text) and frames with on-screen text and visual
// descriptions — then a summary with timestamped key points it keeps in Notes and memory.

export interface VideoSegment {
  start: number
  end: number
  text: string
}

export interface VideoFrame {
  t: number
  path: string
  /** Text recognised on the frame (on-device). */
  ocr: string
  /** What the vision model saw (null when no vision model was available). */
  description: string | null
}

export interface VideoKeyPoint {
  t: number
  text: string
}

export interface VideoRecord {
  id: number
  source: string
  url: string | null
  title: string
  channel: string | null
  durationSec: number
  publishedAt: string | null
  transcriptSource: 'captions' | 'speech-to-text' | 'none'
  transcript: VideoSegment[]
  frames: VideoFrame[]
  summary: string
  keyPoints: VideoKeyPoint[]
  topics: string[]
  noteId: number | null
  status: 'ready' | 'failed'
  error: string | null
  /** What could not be used (e.g. no vision model, no captions and no speech-to-text). */
  gaps: string[]
  createdAt: string
}

export const fmtTime = (s: number): string => {
  const t = Math.max(0, Math.round(s))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = t % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

export function parseTime(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const p = v.trim().split(':').map(Number)
  if (p.some((x) => !Number.isFinite(x))) return null
  return p.reduce((a, x) => a * 60 + x, 0)
}

/**
 * Parse WebVTT captions into segments. YouTube's automatic captions repeat each line as it scrolls
 * ("rolling" cues); repeated text is dropped so the transcript reads once.
 */
export function parseVtt(vtt: string): VideoSegment[] {
  const out: VideoSegment[] = []
  const blocks = vtt.replace(/\r/g, '').split(/\n\n+/)
  const ts = (x: string) => {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})/.exec(x)
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : null
  }
  let last = ''
  for (const b of blocks) {
    const lines = b.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0) continue
    const [a, z] = lines[i].split('-->')
    const start = ts(a)
    const end = ts(z)
    if (start === null || end === null) continue
    const text = lines
      .slice(i + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim())
      .filter(Boolean)
    // Keep only lines not already said (rolling captions repeat the previous line first).
    const fresh = text.filter((l) => l !== last && !last.endsWith(l))
    if (!fresh.length) continue
    last = text[text.length - 1]
    const joined = fresh.join(' ').replace(/\s+/g, ' ').trim()
    if (!joined) continue
    const prev = out[out.length - 1]
    if (prev && prev.text === joined) continue
    out.push({ start, end, text: joined })
  }
  return out
}

/** Merge short segments into readable paragraphs of about `seconds` each (keeps the start time). */
export function paragraphs(segs: VideoSegment[], seconds = 30): VideoSegment[] {
  const out: VideoSegment[] = []
  for (const s of segs) {
    const cur = out[out.length - 1]
    if (cur && s.start - cur.start < seconds) {
      cur.text = `${cur.text} ${s.text}`
      cur.end = s.end
    } else out.push({ ...s })
  }
  return out
}

/**
 * Pick frame times: an even spread across the video plus the strongest scene changes (and chapter
 * starts), at least `gap` seconds apart, at most `max` in total. Deterministic.
 */
export function pickFrameTimes(o: { duration: number; scenes: { t: number; diff: number }[]; chapters?: number[]; max: number; start?: number; end?: number }): number[] {
  const a = Math.max(0, o.start ?? 0)
  const z = Math.min(o.duration, o.end ?? o.duration)
  const span = Math.max(1, z - a)
  const gap = Math.max(2, span / (o.max * 2))
  const even = Math.max(4, Math.min(Math.ceil(o.max * 0.6), Math.round(span / 20) + 4))
  const picks: number[] = []
  const add = (t: number) => {
    if (t < a || t > z) return
    if (picks.some((p) => Math.abs(p - t) < gap)) return
    picks.push(Math.round(t * 10) / 10)
  }
  // Chapter starts, then the strongest scene changes (clear outliers, up to 40 % of the budget), then an
  // even spread fills the rest — so cuts to a new slide or scene are never crowded out by the grid.
  for (const c of o.chapters ?? []) if (picks.length < o.max) add(c + 1)
  const inRange = o.scenes.filter((s) => s.t >= a && s.t <= z)
  if (inRange.length) {
    const sorted = [...inRange].sort((x, y) => y.diff - x.diff)
    const median = [...inRange].sort((x, y) => x.diff - y.diff)[Math.floor(inRange.length / 2)].diff
    const sceneBudget = Math.floor(o.max * 0.4)
    let n = 0
    for (const s of sorted) {
      if (n >= sceneBudget || picks.length >= o.max) break
      if (s.diff < Math.max(0.05, median * 3)) break
      const before = picks.length
      add(s.t + 0.5)
      if (picks.length > before) n++
    }
  }
  for (let i = 0; i < even && picks.length < o.max; i++) add(a + ((i + 0.5) / even) * span)
  return picks.sort((x, y) => x - y).slice(0, o.max)
}

/** Video sites JARVIS recognises as "a video" when given a URL. */
export const VIDEO_URL = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com\/(?:reel|p)|x\.com\/[^/]+\/status|twitter\.com\/[^/]+\/status|dailymotion\.com|twitch\.tv|loom\.com|facebook\.com\/.*video|rumble\.com)/i
export const VIDEO_FILE = /\.(mp4|mov|m4v|webm|mkv|avi)$/i
