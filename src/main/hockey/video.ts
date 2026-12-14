// HOCKEY VIDEO INTELLIGENCE — the service: upload (copied into JARVIS's private data folder, owner-only
// permissions), a background queue that survives restarts, and staged processing on this Mac:
//   probe → detect (Apple Vision people + camera pan) → track → measure → annotate (keyframes and a clip)
//   → report. Every result states what it measured, in which units and with which limits; what the
// division cannot do yet (puck, shots, passes, coverage) is reported as unavailable, never approximated.
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { activity, boxesAt, buildTracks, heatmap, trackMetrics, VIDEO_CAPABILITIES, type Sample, type Track, type TrackMetrics } from '@shared/hockeyVideo'

export interface VideoNative {
  probe: (path: string) => Promise<{ duration: number; width: number; height: number; fps: number; codec: string; error?: string }>
  track: (
    path: string,
    o: { start: number; fps: number; maxSeconds: number },
    progress: (p: number) => void
  ) => Promise<{ samples: Sample[]; width: number; height: number; fps: number; detector: string; analysedSeconds: number; error?: string }>
  annotate: (path: string, outDir: string, frames: { t: number; name: string; boxes: unknown[] }[]) => Promise<{ files: string[]; error?: string }>
  clip: (path: string, out: string, fps: number, frames: { t: number; boxes: unknown[] }[], progress: (p: number) => void) => Promise<{ path: string; frames: number; error?: string }>
}
export interface HockeyVideoDeps {
  db: Database.Database
  dir: string
  native: () => VideoNative | null
  now?: () => Date
  changed?: () => void
  log?: (m: string, e?: unknown) => void
}

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
const EXT = new Set(['.mp4', '.mov', '.m4v'])
const MAX_BYTES = 8 * 1024 ** 3

/** How densely to sample: short clips finely, long games coarsely (and at most 20 minutes analysed). */
export function samplingPlan(duration: number): { fps: number; maxSeconds: number } {
  if (duration <= 120) return { fps: 5, maxSeconds: duration }
  if (duration <= 600) return { fps: 3, maxSeconds: duration }
  return { fps: 2, maxSeconds: Math.min(duration, 1200) }
}

export class HockeyVideo {
  private queue: number[] = []
  private busy = false
  private lastEmit = 0
  constructor(private d: HockeyVideoDeps) {}
  private get db() {
    return this.d.db
  }
  private iso() {
    return (this.d.now?.() ?? new Date()).toISOString()
  }
  private folder(id: number) {
    return join(this.d.dir, String(id))
  }
  private emit(force = false) {
    if (force || Date.now() - this.lastEmit > 1000) {
      this.lastEmit = Date.now()
      this.d.changed?.()
    }
  }

  /** Re-queue work interrupted by a restart. */
  resume(): void {
    const rows = this.db.prepare("SELECT id FROM hk_videos WHERE status IN ('queued', 'processing') ORDER BY id").all() as { id: number }[]
    for (const r of rows) this.enqueue(r.id)
  }

  /** Copy a user-chosen file into private storage and queue it. */
  async upload(src: string, o: { title?: string; subject?: string; notes?: string } = {}): Promise<number> {
    const ext = extname(src).toLowerCase()
    if (!EXT.has(ext)) throw new Error(`${basename(src)}: JARVIS reads MP4, MOV and M4V video (macOS cannot decode ${ext || 'this format'}; WebM/VP9 included). Export or convert it to MP4 first.`)
    const st = statSync(src)
    if (st.size > MAX_BYTES) throw new Error('The video is larger than 8 GB.')
    const native = this.d.native()
    if (!native) throw new Error('Video analysis needs the JARVIS Mac app’s native helper.')
    const probe = await native.probe(src)
    if (probe.error || !(probe.duration > 0)) throw new Error(`${basename(src)} has no readable video track (${probe.error ?? 'unknown format'}).`)
    const sha = await new Promise<string>((res, rej) => {
      const h = createHash('sha256')
      createReadStream(src)
        .on('data', (c) => h.update(c))
        .on('end', () => res(h.digest('hex')))
        .on('error', rej)
    })
    const dup = this.db.prepare('SELECT id FROM hk_videos WHERE sha256 = ?').get(sha) as { id: number } | undefined
    if (dup) return dup.id
    const id = Number(
      this.db
        .prepare(
          "INSERT INTO hk_videos (title, file, original_name, bytes, sha256, duration, width, height, fps, subject, notes, status, stage, created_at) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'waiting', ?)"
        )
        .run((o.title ?? basename(src, ext)).slice(0, 160), basename(src), st.size, sha, probe.duration, Math.round(probe.width), Math.round(probe.height), probe.fps, o.subject ?? '', o.notes ?? '', this.iso())
        .lastInsertRowid
    )
    try {
      mkdirSync(this.folder(id), { recursive: true, mode: 0o700 })
      chmodSync(this.d.dir, 0o700)
      const file = join(String(id), `video${ext}`)
      copyFileSync(src, join(this.d.dir, file))
      chmodSync(join(this.d.dir, file), 0o600)
      this.db.prepare('UPDATE hk_videos SET file = ? WHERE id = ?').run(file, id)
    } catch (e) {
      this.db.prepare('DELETE FROM hk_videos WHERE id = ?').run(id)
      rmSync(this.folder(id), { recursive: true, force: true })
      throw e
    }
    this.enqueue(id)
    this.emit(true)
    return id
  }

  enqueue(id: number): void {
    if (!this.queue.includes(id)) this.queue.push(id)
    void this.pump()
  }
  private async pump(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      while (this.queue.length) {
        const id = this.queue.shift()!
        if (!this.db.prepare('SELECT 1 FROM hk_videos WHERE id = ?').get(id)) continue
        try {
          await this.process(id)
        } catch (e) {
          this.d.log?.(`hockey video ${id} failed`, e)
          this.db.prepare("UPDATE hk_videos SET status = 'failed', error = ? WHERE id = ?").run(e instanceof Error ? e.message.slice(0, 400) : String(e), id)
        }
        this.emit(true)
      }
    } finally {
      this.busy = false
    }
  }
  private stage(id: number, stage: string, progress: number) {
    this.db.prepare("UPDATE hk_videos SET status = 'processing', stage = ?, progress = ?, error = NULL WHERE id = ?").run(stage, Math.max(0, Math.min(1, progress)), id)
    this.emit()
  }
  private save(id: number, kind: string, data: unknown, model: string) {
    this.db
      .prepare(
        'INSERT INTO hk_video_results (video_id, kind, data, model, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(video_id, kind) DO UPDATE SET data = excluded.data, model = excluded.model, created_at = excluded.created_at'
      )
      .run(id, kind, JSON.stringify(data), model, this.iso())
  }

  /** The staged pipeline; each stage's output is stored, so a failure later keeps the earlier results. */
  async process(id: number): Promise<void> {
    const v = this.db.prepare('SELECT * FROM hk_videos WHERE id = ?').get(id) as Row
    const native = this.d.native()
    if (!native) throw new Error('Video analysis needs the JARVIS Mac app’s native helper.')
    const path = join(this.d.dir, String(v.file))
    if (!existsSync(path)) throw new Error('The stored video file is missing.')
    const plan = samplingPlan(Number(v.duration))
    // 1. Detection (and camera pan), streamed progress: 0–70 %.
    this.stage(id, 'detecting people', 0)
    const det = await native.track(path, { start: 0, ...plan }, (p) => this.stage(id, 'detecting people', p * 0.7))
    if (det.error) throw new Error(det.error)
    this.save(id, 'detections', { fps: det.fps, analysedSeconds: det.analysedSeconds, width: det.width, height: det.height, samples: det.samples }, det.detector)
    // 2. Tracking and measurement.
    this.stage(id, 'tracking', 0.72)
    const { tracks, cuts } = buildTracks(det.samples)
    const metrics = tracks.map(trackMetrics)
    this.save(id, 'tracks', { tracks, cuts }, 'JARVIS tracker (overlap + camera-pan compensation)')
    // 3. Annotated keyframes (six moments with the most tracked people) and a clip of the busiest 20 s.
    this.stage(id, 'annotating', 0.78)
    const outDir = this.folder(id)
    const tol = 0.51 / det.fps
    const busy = [...det.samples].map((s) => ({ t: s.t, n: boxesAt(tracks, s.t, tol).length })).filter((x) => x.n > 0)
    const picks: number[] = []
    for (const s of [...busy].sort((a, b) => b.n - a.n)) {
      if (picks.every((p) => Math.abs(p - s.t) >= Math.max(3, det.analysedSeconds / 8))) picks.push(s.t)
      if (picks.length >= 6) break
    }
    picks.sort((a, b) => a - b)
    const frames = picks.map((t, i) => ({ t, name: `key-${i + 1}.jpg`, boxes: boxesAt(tracks, t, tol) }))
    const ann = frames.length ? await native.annotate(path, outDir, frames) : { files: [] }
    const keyframes = frames.filter((_, i) => ann.files.some((f) => f.endsWith(`key-${i + 1}.jpg`))).map((f) => ({ t: f.t, name: f.name, tracks: f.boxes.map((b) => b.label) }))
    let clip: { name: string; start: number; end: number; frames: number } | null = null
    if (busy.length) {
      const win = Math.min(20, det.analysedSeconds)
      let best = { start: 0, n: -1 }
      for (const s of det.samples) {
        const n = busy.filter((b) => b.t >= s.t && b.t < s.t + win).reduce((a, b) => a + b.n, 0)
        if (n > best.n) best = { start: s.t, n }
      }
      const clipFrames = det.samples.filter((s) => s.t >= best.start && s.t < best.start + win).map((s) => ({ t: s.t, boxes: boxesAt(tracks, s.t, tol) }))
      const c = await native.clip(path, join(outDir, 'annotated.mp4'), det.fps, clipFrames, (p) => this.stage(id, 'writing annotated clip', 0.8 + p * 0.15))
      if (!c.error) clip = { name: 'annotated.mp4', start: best.start, end: best.start + win, frames: c.frames }
    }
    this.save(id, 'annotated', { keyframes, clip }, 'Core Graphics / AVFoundation')
    // 4. Report.
    this.stage(id, 'writing report', 0.96)
    this.save(id, 'report', this.report(v, det, tracks, metrics, cuts), 'JARVIS (measurements; no AI)')
    this.db.prepare("UPDATE hk_videos SET status = 'done', stage = 'done', progress = 1, processed_at = ? WHERE id = ?").run(this.iso(), id)
  }

  /** The written report: what was measured, per-track movement, shifts (on-screen segments), heatmap and limits. */
  report(v: Row, det: { samples: Sample[]; fps: number; analysedSeconds: number; detector: string }, tracks: Track[], metrics: TrackMetrics[], cuts: number[]) {
    const act = activity(det.samples)
    const mean = act.length ? act.reduce((a, x) => a + x.n, 0) / act.length : 0
    const reliable = metrics.filter((m) => m.seconds >= 2)
    const ranked = [...reliable].sort((a, b) => b.burst - a.burst)
    const fmt = (x: number) => x.toFixed(3)
    const movement = ranked
      .slice(0, 8)
      .map(
        (m) =>
          `Track #${m.id}: visible ${m.seconds.toFixed(1)} s from ${m.start.toFixed(1)} s, path ${m.path.toFixed(2)} frame widths, mean ${fmt(m.speed)} and best ~1 s burst ${fmt(m.burst)} frame widths/s, ${m.turns} direction change${m.turns === 1 ? '' : 's'}.`
      )
    const shifts = reliable.map((m) => ({ track: m.id, start: m.start, end: m.end, seconds: m.seconds }))
    const me = String(v.subject ?? '')
    const recommendations: string[] = []
    if (!reliable.length)
      recommendations.push('No track lasted 2 seconds or more, so no movement-based recommendation can be made from this footage. Closer, steadier footage (a fixed camera covering the play) tracks better.')
    else recommendations.push('Pick your own track (“This is me”) to get recommendations grounded in your measured movement compared with the other skaters in this clip.')
    return {
      summary: `Analysed ${det.analysedSeconds.toFixed(0)} s at ${det.fps} frames per second: on average ${mean.toFixed(1)} people detected per frame, ${tracks.length} track${tracks.length === 1 ? '' : 's'} formed (${reliable.length} visible for 2 s or more)${cuts.length ? `, ${cuts.length} camera cut${cuts.length === 1 ? '' : 's'} detected` : ''}.`,
      subject: me,
      detector: det.detector,
      movement,
      metrics,
      shifts,
      heatmap: heatmap(tracks),
      activity: act,
      cuts,
      recommendations,
      limits: [
        'Detections are people (players, referees, anyone near the glass), not identified players; small, distant or overlapping players are missed.',
        'Distances and speeds are in stabilised frame widths, not metres: there is no rink calibration and zoom is not compensated. Compare within this clip only.',
        'Track identities can switch when players cross; a camera cut ends every track.',
        'The puck is not detected, so shots, passes and possession are not analysed.'
      ],
      capabilities: VIDEO_CAPABILITIES
    }
  }

  /** "This is me": recommendations from the user's track compared with the clip's other skaters (measured, labelled heuristics). */
  claimTrack(id: number, trackId: number) {
    const rep = this.result(id, 'report') as { metrics?: TrackMetrics[] } | null
    const m = rep?.metrics?.find((x) => x.id === trackId)
    if (!rep?.metrics || !m) throw new Error('No such track in this video.')
    const others = rep.metrics.filter((x) => x.id !== trackId && x.seconds >= 2)
    const pct = (k: keyof TrackMetrics) => (others.length ? others.filter((o) => (o[k] as number) < (m[k] as number)).length / others.length : null)
    const out: string[] = []
    const burst = pct('burst')
    const speed = pct('speed')
    const turns = pct('turns')
    if (others.length < 3) out.push(`Only ${others.length} other skater track${others.length === 1 ? '' : 's'} lasted 2 s or more, too few for a fair comparison; the figures below are your own.`)
    if (burst !== null && others.length >= 3)
      out.push(
        burst < 0.34
          ? `Your best ~1 s burst (${m.burst.toFixed(3)} frame widths/s) was in the bottom third of tracked skaters in this clip. Acceleration work (explosive starts, crossover starts, short sprints) targets this.`
          : burst > 0.66
            ? `Your best ~1 s burst was in the top third of tracked skaters in this clip.`
            : `Your best ~1 s burst was mid-pack among tracked skaters in this clip.`
      )
    if (speed !== null && others.length >= 3)
      out.push(
        speed < 0.34
          ? `Your average speed while visible was in the bottom third — check whether that reflects your role in these moments (e.g. holding position) before treating it as a skating issue.`
          : `Your average speed while visible was ${speed > 0.66 ? 'in the top third' : 'mid-pack'} among tracked skaters.`
      )
    if (turns !== null && others.length >= 3 && turns < 0.34 && m.seconds >= 5)
      out.push('You changed direction less than most tracked skaters; edge work (tight turns, pivots, stops and starts) builds the agility to do it more readily.')
    this.save(
      id,
      'me',
      { track: trackId, metrics: m, recommendations: out, basis: 'Measured movement in this clip compared with the other tracked skaters (frame units; heuristics, not a coach’s assessment).' },
      'JARVIS (measurements; heuristic rules)'
    )
    this.db.prepare("UPDATE hk_videos SET subject = CASE WHEN subject = '' THEN 'me' ELSE subject END WHERE id = ?").run(id)
    this.emit(true)
    return { track: trackId, metrics: m, recommendations: out }
  }

  result(id: number, kind: string): unknown {
    const r = this.db.prepare('SELECT data FROM hk_video_results WHERE video_id = ? AND kind = ?').get(id, kind) as { data: string } | undefined
    return r ? J(r.data, null) : null
  }
  list() {
    return this.db.prepare('SELECT id, title, original_name, bytes, duration, width, height, fps, subject, status, stage, progress, error, created_at, processed_at FROM hk_videos ORDER BY id DESC').all() as Row[]
  }
  detail(id: number) {
    const v = this.db.prepare('SELECT id, title, original_name, bytes, duration, width, height, fps, subject, notes, status, stage, progress, error, created_at, processed_at FROM hk_videos WHERE id = ?').get(id) as
      Row | undefined
    if (!v) throw new Error('No such video.')
    const models = Object.fromEntries((this.db.prepare('SELECT kind, model, created_at FROM hk_video_results WHERE video_id = ?').all(id) as Row[]).map((r) => [r.kind, { model: r.model, at: r.created_at }]))
    return { video: v, report: this.result(id, 'report'), annotated: this.result(id, 'annotated'), me: this.result(id, 'me'), models, capabilities: VIDEO_CAPABILITIES }
  }
  update(id: number, p: { title?: string; subject?: string; notes?: string }) {
    this.db.prepare('UPDATE hk_videos SET title = COALESCE(?, title), subject = COALESCE(?, subject), notes = COALESCE(?, notes) WHERE id = ?').run(p.title ?? null, p.subject ?? null, p.notes ?? null, id)
    this.emit(true)
  }
  reprocess(id: number) {
    this.db.prepare("UPDATE hk_videos SET status = 'queued', stage = 'waiting', progress = 0, error = NULL WHERE id = ?").run(id)
    this.enqueue(id)
    this.emit(true)
  }
  /** Delete the footage and everything derived from it. */
  delete(id: number): void {
    this.queue = this.queue.filter((x) => x !== id)
    rmSync(this.folder(id), { recursive: true, force: true })
    this.db.prepare('DELETE FROM hk_videos WHERE id = ?').run(id)
    this.emit(true)
  }
  /** For the jarvis-media server. */
  file(id: number): { path: string; type: string } | null {
    const v = this.db.prepare('SELECT file FROM hk_videos WHERE id = ?').get(id) as { file: string } | undefined
    if (!v?.file) return null
    const p = join(this.d.dir, v.file)
    return existsSync(p) ? { path: p, type: v.file.endsWith('.mov') ? 'video/quicktime' : 'video/mp4' } : null
  }
  frame(id: number, name: string): string | null {
    if (!/^[\w.-]+$/.test(name)) return null
    const p = join(this.folder(id), name)
    return existsSync(p) ? p : null
  }
}
