// HOCKEY VIDEO INTELLIGENCE — pure tracking and measurement over on-device detections. Detections come
// from Apple Vision (people only; the puck is not detected). Tracking links detections frame to frame by
// overlap after compensating the camera's pan; a camera cut ends every track. All positions are in
// stabilised frame coordinates (fractions of the frame width/height), NOT rink coordinates: there is no
// rink calibration, camera zoom is not compensated, and identities can switch when players cross. Every
// figure derived here carries those limits.

export interface Sample {
  t: number
  dx: number
  dy: number
  /** [x, y, w, h, confidence], normalised, top-left origin. */
  people: number[][]
}
export interface TrackPoint {
  t: number
  /** Box in the frame at time t (for drawing). */
  box: [number, number, number, number]
  /** Foot point (bottom-centre) in stabilised coordinates (camera pan removed). */
  sx: number
  sy: number
  conf: number
}
export interface Track {
  id: number
  points: TrackPoint[]
}

export const CUT_SHIFT = 0.25
const iou = (a: number[], b: number[]) => {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[0] + a[2], b[0] + b[2])
  const y2 = Math.min(a[1] + a[3], b[1] + b[3])
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const u = a[2] * a[3] + b[2] * b[3] - inter
  return u > 0 ? inter / u : 0
}

/**
 * Link detections into tracks. Each open track's last box is moved by the camera pan before matching;
 * matches are greedy by overlap (IoU ≥ minIoU) or, for small fast players, by foot-point distance within
 * 1.5 box widths. A track closes after `maxGap` samples without a match; a pan beyond CUT_SHIFT is a cut.
 */
export function buildTracks(samples: Sample[], o: { minIoU?: number; maxGap?: number; minLength?: number; minConf?: number } = {}): { tracks: Track[]; cuts: number[] } {
  const minIoU = o.minIoU ?? 0.2
  const maxGap = o.maxGap ?? 3
  const minLength = o.minLength ?? 5
  const minConf = o.minConf ?? 0.3
  let camX = 0
  let camY = 0
  let next = 1
  const open: { id: number; points: TrackPoint[]; last: number[]; miss: number }[] = []
  const done: Track[] = []
  const cuts: number[] = []
  const close = (i: number) => {
    const [tr] = open.splice(i, 1)
    if (tr.points.length >= minLength) done.push({ id: tr.id, points: tr.points })
  }
  for (const s of samples) {
    if (Math.abs(s.dx) > CUT_SHIFT || Math.abs(s.dy) > CUT_SHIFT) {
      cuts.push(s.t)
      while (open.length) close(0)
    } else {
      camX += s.dx
      camY += s.dy
      for (const tr of open) tr.last = [tr.last[0] + s.dx, tr.last[1] + s.dy, tr.last[2], tr.last[3]]
    }
    const dets = s.people.filter((p) => p[4] >= minConf)
    const pairs: { ti: number; di: number; score: number }[] = []
    open.forEach((tr, ti) =>
      dets.forEach((d, di) => {
        const ov = iou(tr.last, d)
        const fx = tr.last[0] + tr.last[2] / 2 - (d[0] + d[2] / 2)
        const fy = tr.last[1] + tr.last[3] - (d[1] + d[3])
        const dist = Math.hypot(fx, fy)
        const near = dist <= 1.5 * Math.max(tr.last[2], d[2])
        if (ov >= minIoU || near) pairs.push({ ti, di, score: ov + (near ? 0.1 * (1 - dist / (1.5 * Math.max(tr.last[2], d[2]))) : 0) })
      })
    )
    pairs.sort((a, b) => b.score - a.score)
    const usedT = new Set<number>()
    const usedD = new Set<number>()
    for (const p of pairs) {
      if (usedT.has(p.ti) || usedD.has(p.di)) continue
      usedT.add(p.ti)
      usedD.add(p.di)
      const d = dets[p.di]
      const tr = open[p.ti]
      tr.last = d
      tr.miss = 0
      tr.points.push({ t: s.t, box: [d[0], d[1], d[2], d[3]], sx: d[0] + d[2] / 2 - camX, sy: d[1] + d[3] - camY, conf: d[4] })
    }
    dets.forEach((d, di) => {
      if (!usedD.has(di)) open.push({ id: next++, points: [{ t: s.t, box: [d[0], d[1], d[2], d[3]], sx: d[0] + d[2] / 2 - camX, sy: d[1] + d[3] - camY, conf: d[4] }], last: d, miss: 0 })
    })
    for (let i = open.length - 1; i >= 0; i--) if (!usedT.has(i) && open[i].points[open[i].points.length - 1].t !== s.t && ++open[i].miss > maxGap) close(i)
  }
  while (open.length) close(0)
  return { tracks: done.sort((a, b) => a.id - b.id), cuts }
}

export interface TrackMetrics {
  id: number
  start: number
  end: number
  seconds: number
  detections: number
  /** Path length in stabilised frame widths (sum of foot-point steps; jitter under 0.004 ignored). */
  path: number
  /** Mean speed in frame widths per second while visible. */
  speed: number
  /** Highest speed sustained over ~1 s, frame widths per second. */
  burst: number
  /** Direction reversals (left↔right) — a rough count of stops and turns. */
  turns: number
  meanConf: number
  /** Mean box height (a proxy for distance from the camera: bigger = closer). */
  size: number
}
export function trackMetrics(tr: Track): TrackMetrics {
  const p = tr.points
  let path = 0
  let turns = 0
  let lastDir = 0
  for (let i = 1; i < p.length; i++) {
    const dx = p[i].sx - p[i - 1].sx
    const step = Math.hypot(dx, p[i].sy - p[i - 1].sy)
    if (step >= 0.004) path += step
    const dir = Math.abs(dx) >= 0.01 ? Math.sign(dx) : 0
    if (dir && lastDir && dir !== lastDir) turns++
    if (dir) lastDir = dir
  }
  const seconds = p.length ? p[p.length - 1].t - p[0].t : 0
  let burst = 0
  for (let i = 0; i < p.length; i++) {
    let j = i
    while (j + 1 < p.length && p[j + 1].t - p[i].t <= 1.05) j++
    const dt = p[j].t - p[i].t
    if (dt >= 0.6) burst = Math.max(burst, Math.hypot(p[j].sx - p[i].sx, p[j].sy - p[i].sy) / dt)
  }
  return {
    id: tr.id,
    start: p[0]?.t ?? 0,
    end: p[p.length - 1]?.t ?? 0,
    seconds,
    detections: p.length,
    path,
    speed: seconds > 0 ? path / seconds : 0,
    burst,
    turns,
    meanConf: p.reduce((a, x) => a + x.conf, 0) / Math.max(p.length, 1),
    size: p.reduce((a, x) => a + x.box[3], 0) / Math.max(p.length, 1)
  }
}

/** Where tracked people were, as a grid over the stabilised frame (counts of foot points per cell). */
export function heatmap(tracks: Track[], cols = 16, rows = 8): { cols: number; rows: number; cells: number[]; bounds: [number, number, number, number] } {
  const pts = tracks.flatMap((t) => t.points)
  if (!pts.length) return { cols, rows, cells: new Array(cols * rows).fill(0), bounds: [0, 0, 1, 1] }
  const xs = pts.map((p) => p.sx)
  const ys = pts.map((p) => p.sy)
  const b: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  const cells = new Array(cols * rows).fill(0)
  for (const p of pts) {
    const cx = Math.min(cols - 1, Math.floor(((p.sx - b[0]) / Math.max(b[2] - b[0], 1e-6)) * cols))
    const cy = Math.min(rows - 1, Math.floor(((p.sy - b[1]) / Math.max(b[3] - b[1], 1e-6)) * rows))
    cells[cy * cols + cx]++
  }
  return { cols, rows, cells, bounds: b }
}

/** Per-sample people count and the analysed seconds, for the activity timeline. */
export function activity(samples: Sample[]): { t: number; n: number }[] {
  return samples.map((s) => ({ t: s.t, n: s.people.length }))
}

/** The track boxes to draw at time t (labelled with track ids). */
export function boxesAt(tracks: Track[], t: number, tol: number): { x: number; y: number; w: number; h: number; label: string; rgb: number[] }[] {
  const out: { x: number; y: number; w: number; h: number; label: string; rgb: number[] }[] = []
  for (const tr of tracks) {
    const p = tr.points.find((x) => Math.abs(x.t - t) <= tol)
    if (p) out.push({ x: p.box[0], y: p.box[1], w: p.box[2], h: p.box[3], label: `#${tr.id}`, rgb: trackColour(tr.id) })
  }
  return out
}
export function trackColour(id: number): number[] {
  const palette = [
    [0.2, 0.85, 1],
    [1, 0.62, 0.1],
    [0.5, 1, 0.4],
    [1, 0.35, 0.55],
    [0.75, 0.55, 1],
    [1, 0.9, 0.2],
    [0.3, 1, 0.85],
    [1, 0.5, 0.3]
  ]
  return palette[(id - 1) % palette.length]
}

/** What the video division does and does not do (shown in the interface and reports). */
export const VIDEO_CAPABILITIES: { id: string; label: string; status: 'available' | 'partial' | 'not available'; detail: string }[] = [
  {
    id: 'upload',
    label: 'Upload, private storage, deletion',
    status: 'available',
    detail:
      'MP4/MOV/M4V (H.264/HEVC). Copied into JARVIS’s own data folder (owner-only permissions; protected by your Mac’s disk encryption), served only while JARVIS is unlocked; deleting removes the file and every result. WebM/VP9 is not readable by macOS’s video framework.'
  },
  { id: 'processing', label: 'Asynchronous processing with status', status: 'available', detail: 'Runs in the background on this Mac with progress; resumes after a restart.' },
  {
    id: 'players',
    label: 'Player detection',
    status: 'partial',
    detail:
      'Apple Vision (human rectangles + body pose, tiled). Measured on a 480p college broadcast clip: about 5–6 of ~10 visible people per frame; small, distant or overlapping players are missed. Referees and people near the glass are detected too: detections are people, not identified players.'
  },
  {
    id: 'tracking',
    label: 'Player tracking',
    status: 'partial',
    detail:
      'Frame-to-frame linking with camera-pan compensation (Apple Vision image registration). Identities can switch when players cross or leave the frame; a camera cut ends all tracks. No jersey-number identification yet.'
  },
  {
    id: 'movement',
    label: 'Movement and skating metrics',
    status: 'partial',
    detail: 'Path, speed, bursts and turns in stabilised frame units (frame widths per second), not metres: there is no rink calibration and camera zoom is not compensated. Comparable within one clip, not across clips.'
  },
  { id: 'shifts', label: 'Shift breakdowns', status: 'partial', detail: 'On-screen segments per track. True shifts (on-ice time per player) need player identification and continuous wide coverage.' },
  { id: 'tactical', label: 'Tactical diagrams', status: 'partial', detail: 'Occupancy heatmap in frame space. Formation diagrams on a rink need rink calibration (not built).' },
  { id: 'puck', label: 'Puck detection', status: 'not available', detail: 'No on-device puck model exists in Apple Vision; a trained detector would be needed.' },
  { id: 'shots', label: 'Shot identification', status: 'not available', detail: 'Depends on puck detection.' },
  { id: 'passing', label: 'Passing analysis', status: 'not available', detail: 'Depends on puck detection and player identification.' },
  { id: 'coverage', label: 'Defensive coverage analysis', status: 'not available', detail: 'Depends on rink calibration and team identification (jersey colour clustering not built).' },
  {
    id: 'review',
    label: 'Written AI review of your footage',
    status: 'available',
    detail: 'From the video’s frames and transcript by your AI provider (the existing footage review); observations are kept apart from judgements and labelled AI-written.'
  }
]
