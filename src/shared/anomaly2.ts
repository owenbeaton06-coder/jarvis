// Anomaly Detection 2.0: the pure rules for predictions, ranking causes, cautious learning, the digital
// health score and workflows. No clock, disk or network in here, so every rule can be tested.
import { mean, median, poissonTail, quantile, sevRank, type Category, type Point, type Severity } from './anomaly'

const HOUR = 3600_000
const DAY = 24 * HOUR

// ---------------------------------------------------------------- trends
export interface Trend {
  /** Change per millisecond (robust: the middle of all pairwise slopes), and its 99% range. */
  slope: number; lo: number; hi: number
  /** Fitted level at the last reading. */
  now: number
  p: number
  /** How much better the trend predicted the most recent 30% than "nothing changes" would have (1 = perfect, 0 = no better). */
  skill: number
  n: number; from: number; to: number
  /** Both halves of the record move the same way, neither less than a third as fast as the whole. */
  steady: boolean
}
/** Medians in equal time slots, so a busy hour can't outweigh a quiet day. */
export function buckets(pts: Point[], n = 60): Point[] {
  if (pts.length < 2) return pts
  const from = pts[0].t
  const w = (pts[pts.length - 1].t - from) / n || 1
  const by = new Map<number, Point[]>()
  for (const p of pts) { const k = Math.min(n - 1, Math.floor((p.t - from) / w)); const b = by.get(k); if (b) b.push(p); else by.set(k, [p]) }
  return [...by].sort((a, b) => a[0] - b[0]).map(([, b]) => ({ t: mean(b.map((p) => p.t)), v: median(b.map((p) => p.v)) }))
}
const phi = (z: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); return 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))) }
function sen(b: Point[]): { slopes: number[]; s: number } {
  const slopes: number[] = []
  let s = 0
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { slopes.push((b[j].v - b[i].v) / (b[j].t - b[i].t)); s += Math.sign(b[j].v - b[i].v) }
  return { slopes, s }
}
/** Takes out the daily rhythm (nights, work hours), so half a day at the end can't look like a trend. */
function withoutDailyRhythm(pts: Point[]): Point[] {
  const first = pts[0].t
  if (pts[pts.length - 1].t - first < 2.5 * DAY || pts.length < 60) return pts
  const k = median(sen(buckets(pts)).slopes)
  const level = median(pts.map((p) => p.v - k * (p.t - first)))
  const by = new Map<number, number[]>()
  const slot = (t: number) => Math.floor((t % DAY) / (2 * HOUR))
  for (const p of pts) { const b = by.get(slot(p.t)); const r = p.v - level - k * (p.t - first); if (b) b.push(r); else by.set(slot(p.t), [r]) }
  const usual = new Map([...by].map(([h, r]) => [h, median(r)]))
  return pts.map((p) => ({ t: p.t, v: p.v - usual.get(slot(p.t))! }))
}
/**
 * Theil–Sen slope, Mann–Kendall test, and a check on the part of the past it was not fitted on. Readings
 * that merely follow the previous one (a wandering line) carry less information than they seem to, so the
 * uncertainty is widened by how strongly the leftovers follow each other.
 */
export function trend(pts: Point[], minPoints = 10): Trend | null {
  const clean = pts.filter((p) => Number.isFinite(p.v))
  if (clean.length < minPoints) return null
  const b = buckets(withoutDailyRhythm(clean))
  if (b.length < minPoints) return null
  const { slopes, s } = sen(b)
  const n = b.length
  const slope = median(slopes)
  const left = b.map((p) => p.v - slope * (p.t - b[0].t))
  const mid = mean(left)
  const e = left.map((v) => v - mid)
  const power = e.reduce((x, v) => x + v * v, 0)
  const follow = power > 0 ? Math.min(0.98, Math.max(0, e.slice(1).reduce((x, v, i) => x + v * e[i], 0) / power)) : 0
  const sd = Math.sqrt(((n * (n - 1) * (2 * n + 5)) / 18) * ((1 + follow) / (1 - follow)))
  const z = s === 0 ? 0 : (s - Math.sign(s)) / sd
  const half = (2.576 * sd) / slopes.length / 2
  const at = (k: number, xs: Point[]) => median(xs.map((p) => p.v - k * (p.t - xs[xs.length - 1].t)))
  const cut = Math.max(5, Math.floor(n * 0.7))
  const train = b.slice(0, cut)
  const test = b.slice(cut)
  const k = median(sen(train).slopes)
  const base = at(k, train)
  const end = train[train.length - 1].t
  const flat = median(train.slice(-5).map((p) => p.v))
  const err = mean(test.map((p) => Math.abs(p.v - (base + k * (p.t - end)))))
  const naive = mean(test.map((p) => Math.abs(p.v - flat)))
  return { slope, lo: quantile(slopes, Math.max(0, 0.5 - half)), hi: quantile(slopes, Math.min(1, 0.5 + half)), now: at(slope, b), p: 2 * phi(z), skill: test.length && naive > 0 ? Math.max(-1, 1 - err / naive) : 0, n, from: b[0].t, to: b[n - 1].t, steady: [b.slice(0, Math.ceil(n / 2)), b.slice(Math.floor(n / 2))].every((h) => median(sen(h).slopes) / slope > 1 / 3) }
}
/** A trend worth telling someone about: unlikely to be chance, and it predicted its own recent past. */
export const holds = (t: Trend | null): t is Trend => !!t && t.p < 0.01 && t.skill > 0.3 && t.steady && Math.sign(t.lo) === Math.sign(t.hi)
export function trendConfidence(t: Trend): number {
  return Math.min(0.9, 0.35 + 0.3 * Math.min(1, t.skill) + 0.25 * Math.min(1, t.n / 40) * (t.p < 0.001 ? 1 : 0.6))
}
export interface Eta { from: number; to: number; mid: number }
/** When the trend reaches a limit. Null when that is further off than three times what was observed: that would be guessing. */
export function reaches(t: Trend, limit: number, now: number): Eta | null {
  const gap = limit - t.now
  if (!gap || Math.sign(gap) !== Math.sign(t.slope)) return null
  const horizon = 3 * (t.to - t.from)
  const mid = gap / t.slope
  if (mid > horizon) return null
  // The slope's own range, plus a tenth either way because the starting level is estimated too.
  const ends = [gap / t.lo, gap / t.hi].map((x) => (x > 0 ? x : horizon)).sort((a, b) => a - b)
  return { from: now + ends[0] * 0.9, to: now + Math.min(horizon, ends[1] * 1.1), mid: now + mid }
}
/** Chance of at least one more within `days`, from how often it happened (gamma–Poisson, so few events stay uncertain). */
export function recurrence(times: number[], now: number, windowDays = 30, days = 7): { chance: number; n: number; distinctDays: number } {
  const xs = times.filter((t) => t > now - windowDays * DAY)
  const r = xs.length + 0.5
  const b = windowDays + 5
  return { chance: 1 - Math.pow(b / (b + days), r), n: xs.length, distinctDays: new Set(xs.map((t) => Math.floor(t / DAY))).size }
}
/** Battery: percent lost per hour of use for each day, counting only minutes where the charge was not rising. */
export function drainPerDay(pts: Point[]): Point[] {
  const by = new Map<number, { drop: number; ms: number }>()
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i].t - pts[i - 1].t
    const dv = pts[i - 1].v - pts[i].v
    if (dt > 4 * 60_000 || dv < 0 || dv > 5) continue
    const d = Math.floor(pts[i].t / DAY) * DAY
    const e = by.get(d) ?? { drop: 0, ms: 0 }
    by.set(d, { drop: e.drop + dv, ms: e.ms + dt })
  }
  // A full battery on the charger also "does not rise": days without a real drop say nothing.
  return [...by].filter(([, e]) => e.ms >= HOUR && e.drop >= 5).sort((a, b) => a[0] - b[0]).map(([t, e]) => ({ t, v: e.drop / (e.ms / HOUR) }))
}

export type PredictionKind = 'disk' | 'leak' | 'drift' | 'app' | 'battery' | 'network' | 'recurrence'
export type PredictionStatus = 'active' | 'happened' | 'missed' | 'withdrawn'
export interface Prediction {
  key: string; kind: PredictionKind; title: string; resource: string; confidence: number
  eta: Eta | null
  evidence: string[]; consequences: string; prevention: string[]
  /** What counts as "it came true". */
  limit: number | null; dueBy: number | null
}
export interface SavedPrediction extends Prediction { id: number; createdAt: number; updatedAt: number; status: PredictionStatus; closedAt: number | null }

// ---------------------------------------------------------------- ranking causes
export interface CauseFacts {
  detectors: string[]
  hot: { app: string; before: number; after: number } | null
  /** Unsigned or self-signed programs involved, and whether they run from an unusual place. */
  loose: { name: string; oddPlace: boolean }[]
  signed: string[]
  threat: boolean
  automation: { name: string; hits: number; of: number } | null
  /** macOS housekeeping that was busy at the time. */
  housekeeping: { what: string; cpu: number }[]
  seenBefore: number
  markedNormal: boolean
  newProgram: boolean
  postureOff: boolean
  files: boolean
  leak: string | null
}
export interface Cause { id: string; title: string; support: 'strong' | 'some' | 'weak'; score: number; for: string[]; against: string[] }
/** Each explanation collects points only from facts that were seen. The score orders them; it is not a probability. */
export function rankCauses(f: CauseFacts): Cause[] {
  const out: Cause[] = []
  const add = (id: string, title: string, plus: [boolean, number, string][], minus: [boolean, number, string][] = []) => {
    const a = plus.filter((x) => x[0])
    if (!a.length) return
    const b = minus.filter((x) => x[0])
    const score = a.reduce((n, x) => n + x[1], 0) - b.reduce((n, x) => n + x[1], 0)
    if (score > 0) out.push({ id, title, score, support: score >= 5 ? 'strong' : score >= 3 ? 'some' : 'weak', for: a.map((x) => x[2]), against: b.map((x) => x[2]) })
  }
  const load = f.detectors.some((d) => ['cpu', 'mem', 'gpu', 'app-cpu', 'thermal', 'battery'].includes(d))
  const odd = f.loose.filter((l) => l.oddPlace)
  add('harmful', 'Unwanted or harmful software', [
    [f.threat, 5, 'An address it contacted is on a public threat list.'],
    [odd.length > 0, 2, `${odd.map((l) => l.name).join(', ')} has no verified maker and runs from an unusual folder.`],
    [f.newProgram && f.loose.length > 0, 1, 'It had never run on this Mac before.'],
    [f.files && f.loose.length > 0, 2, 'Files changed in bulk around the same time.'],
    [f.postureOff, 2, 'A macOS protection was turned off around the same time.']
  ], [[!f.threat, 1, 'No contact with a known bad address was seen. The rest is circumstantial.'], [f.markedNormal, 1, 'You marked the same thing as normal before.']])
  add('own-tool', 'A tool you built, downloaded or installed', [
    [f.newProgram, 2, 'It is new on this Mac.'],
    [f.loose.length > 0, 1, 'Home-made and developer tools often have no verified maker.'],
    [f.markedNormal, 2, 'You marked the same thing as normal before.']
  ], [[f.threat, 3, 'An address it contacted is on a public threat list.']])
  add('app', f.hot ? `${f.hot.app} working hard` : 'One app working hard', [
    [!!f.hot, 4, f.hot ? `${f.hot.app} rose from about ${Math.round(f.hot.before)}% to ${Math.round(f.hot.after)}% of a processor core when this began.` : ''],
    [load && f.signed.length > 0, 1, `${f.signed.slice(0, 2).join(', ')} comes from a verified maker.`]
  ])
  add('leak', `${f.leak ?? 'An app'} not giving memory back`, [[!!f.leak, 5, `${f.leak}’s memory has only grown since it opened.`]])
  add('automation', `Your automation “${f.automation?.name ?? ''}”`, [
    [!!f.automation, 2, f.automation ? `It ran just before this began.` : ''],
    [!!f.automation && f.automation.hits >= 2, 3, f.automation ? `It ran just before ${f.automation.hits} of the ${f.automation.of} times this happened.` : '']
  ])
  add('macos', 'macOS doing its own housekeeping', [[load && f.housekeeping.length > 0, 3, `${f.housekeeping.map((h) => `${h.what} (${Math.round(h.cpu)}%)`).join(', ')} was busy at the time.`]], [[!!f.hot, 1, `${f.hot?.app} explains more of the change.`]])
  add('tidy', 'You, or a sync app, moved or tidied files', [[f.files, 3, 'Clearing out, moving and syncing folders all look like this.']], [[odd.length > 0, 1, 'An unfamiliar program was running at the time.']])
  add('setting', 'A setting changed by you, an update or another app', [[f.postureOff, 3, 'Protections are usually changed in System Settings or during an update.']])
  add('pattern', 'Something that keeps coming back', [[f.seenBefore >= 2, 2, `It happened ${f.seenBefore} times before.`]])
  // New, unsigned and badly timed is unfamiliar, not proven harmful: only a known bad address makes that case strong.
  for (const c of out) if (c.id === 'harmful' && c.support === 'strong' && !f.threat) c.support = 'some'
  return out.sort((a, b) => b.score - a.score)
}
/** The running program is one of macOS's own maintenance jobs. */
export const HOUSEKEEPING: [RegExp, string][] = [
  [/^(mds|mds_stores|mdworker.*|corespotlightd)$/, 'Spotlight indexing'],
  [/^(backupd|backupd-helper)$/, 'Time Machine backup'],
  [/^(photoanalysisd|photolibraryd|mediaanalysisd)$/, 'Photos analysis'],
  [/^(softwareupdated|installd|system_installd)$/, 'a software update'],
  [/^(bird|cloudd|fileproviderd)$/, 'iCloud syncing'],
  [/^(XProtect.*|syspolicyd)$/, 'Apple’s own malware check']
]

// ---------------------------------------------------------------- learning
export interface Review { falseAlarms: number; real: number }
/** Extra strictness after many false alarms: small, capped, and never used for medium or worse. */
export function tuning(r: Review): number {
  const n = r.falseAlarms + r.real
  if (n < 5 || r.falseAlarms / n < 0.8) return 0
  return n >= 10 ? 1 : 0.5
}

// ---------------------------------------------------------------- digital health
export interface HealthPart {
  id: string; label: string
  /** null: not enough information to judge. It is never counted as bad. */
  score: number | null
  /** 0–1: how much of this area JARVIS can see. */
  coverage: number
  evidence: string[]
}
/** Areas count by how much of them is visible. Missing monitors lower coverage, never the score. */
export function digitalHealth(parts: HealthPart[]): { score: number | null; coverage: number } {
  const seen = parts.filter((p) => p.score !== null && p.coverage > 0)
  const w = seen.reduce((a, p) => a + p.coverage, 0)
  const coverage = parts.length ? parts.reduce((a, p) => a + p.coverage, 0) / parts.length : 0
  if (!w) return { score: null, coverage }
  const avg = seen.reduce((a, p) => a + p.score! * p.coverage, 0) / w
  // One bad area must not hide behind six good ones.
  const worst = Math.min(...seen.map((p) => p.score!))
  return { score: Math.round(Math.min(avg, worst + 35)), coverage }
}
export const PENALTY: Record<Severity, number> = { info: 0, low: 5, medium: 15, high: 35, critical: 60 }
export const penalty = (xs: { severity: Severity; confidence: number }[]): number => xs.reduce((a, x) => a + PENALTY[x.severity] * (0.4 + 0.6 * x.confidence), 0)

// ---------------------------------------------------------------- workflows
export const STEPS = ['notify', 'diagnostics', 'storage', 'contain', 'report'] as const
export type Step = (typeof STEPS)[number]
export const STEP_LABEL: Record<Step, string> = { notify: 'Notify me', diagnostics: 'Collect details about the programs involved', storage: 'Find what is using the storage', contain: 'Prepare a fix and ask me to approve it', report: 'Write a report' }
export interface Workflow {
  id: number; name: string; enabled: boolean
  /** Empty lists match everything. */
  categories: Category[]; detectors: string[]; minSeverity: Severity
  /** Start only when the same thing happened this many times in `days`. */
  repeats: number; days: number
  steps: Step[]
}
export const DEFAULT_WORKFLOWS: Omit<Workflow, 'id'>[] = [
  { name: 'Critical problem', enabled: true, categories: [], detectors: [], minSeverity: 'critical', repeats: 1, days: 1, steps: ['notify', 'diagnostics', 'report'] },
  { name: 'An app keeps crashing', enabled: true, categories: [], detectors: ['crash', 'crash-mac'], minSeverity: 'low', repeats: 1, days: 7, steps: ['diagnostics', 'report'] },
  { name: 'Storage is filling up', enabled: true, categories: [], detectors: ['disk', 'disk-drop'], minSeverity: 'low', repeats: 1, days: 1, steps: ['storage', 'notify'] },
  { name: 'Unfamiliar program', enabled: true, categories: [], detectors: ['new-program', 'threat-ip', 'finding'], minSeverity: 'medium', repeats: 1, days: 1, steps: ['diagnostics', 'contain'] },
  { name: 'Slowdown that keeps coming back', enabled: true, categories: ['system'], detectors: ['cpu', 'mem', 'gpu', 'app-cpu', 'leak', 'thermal'], minSeverity: 'low', repeats: 3, days: 14, steps: ['diagnostics', 'report'] }
]
export function workflowMatches(w: Workflow, a: { category: Category; detector: string; severity: Severity }, timesSeen: number): boolean {
  return w.enabled && (!w.categories.length || w.categories.includes(a.category)) && (!w.detectors.length || w.detectors.includes(a.detector)) && sevRank(a.severity) >= sevRank(w.minSeverity) && timesSeen >= w.repeats
}

/** An automation that runs just before the same problem far more often than chance would allow. */
export function automationLink(o: { hits: number; of: number; runsPerDay: number; windowMin: number }): { suspicious: boolean; confidence: number } {
  const expected = o.of * Math.min(1, (o.runsPerDay * o.windowMin) / 1440)
  const p = poissonTail(o.hits, Math.max(expected, 0.01))
  return { suspicious: o.hits >= 3 && o.hits / o.of >= 0.5 && p < 0.01, confidence: Math.min(0.9, 0.5 + 0.1 * o.hits) }
}
