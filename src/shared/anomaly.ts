// ANOMALY DETECTION INTELLIGENCE — pure rules: baselines, detectors, correlation and root-cause reports.
// No I/O here, so every rule can be tested. Severity (how bad if real) and confidence (how sure JARVIS
// is that this is unusual) are separate everywhere. An anomaly is "unusual", never "proof of an attack".

export const CATEGORIES = ['system', 'security', 'network', 'file', 'account', 'finance'] as const
export type Category = (typeof CATEGORIES)[number]
export const CATEGORY_LABEL: Record<Category, string> = { system: 'System', security: 'Security', network: 'Network', file: 'Files', account: 'Accounts', finance: 'Finance' }
export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]
export const sevRank = (s: Severity): number => SEVERITIES.indexOf(s)
export const STATUSES = ['open', 'investigating', 'confirmed', 'resolved', 'false_positive'] as const
export type Status = (typeof STATUSES)[number]
export type Method = 'statistical' | 'time-series' | 'behavioural' | 'rule' | 'threat-list' | 'custom rule'
export type EntityType = 'process' | 'app' | 'file' | 'account' | 'connection' | 'event' | 'metric' | 'finance'
export interface Entity { type: EntityType; id: string; label: string }

/** What JARVIS may do. Only "approval" actions change anything, and each one asks first. */
export type Permission = 'automatic' | 'recommend' | 'approval' | 'restricted'
export interface Action { id: string; label: string; permission: Permission; type?: 'quit' | 'terminate' | 'quarantine' | 'disable-startup'; target?: string; pid?: number; undo?: string }

export interface Detection {
  /** Same key = same ongoing problem; it is updated, not repeated. */
  key: string
  category: Category
  detector: string
  method: Method
  severity: Severity
  /** 0–1: how sure JARVIS is that this departs from normal. Not a measure of danger. */
  confidence: number
  title: string
  resource: string
  resourceType: EntityType
  observed: string
  expected: string
  /** Size of the departure, for comparing a repeat with one you dismissed. */
  value: number | null
  beganAt: number
  evidence: string[]
  explanations: string[]
  actions: Action[]
  entities: Entity[]
}
export interface Anomaly extends Detection { id: number; uid: string; detectedAt: number; lastSeen: number; endedAt: number | null; count: number; status: Status; incidentId: number | null; note: string }

// ---------------------------------------------------------------- statistics
/** States that last. They end when they are no longer seen; everything else is a one-time event. */
export const LASTING = new Set(['cpu', 'mem', 'gpu', 'rx', 'tx', 'app-cpu', 'leak', 'thermal', 'battery', 'disk', 'disk-drop', 'posture', 'custom', 'automation-load'])
export const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export function quantile(xs: number[], q: number): number {
  const s = xs.filter(finite).sort((a, b) => a - b)
  if (!s.length) return NaN
  const i = (s.length - 1) * q
  const lo = Math.floor(i)
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo)
}
export const median = (xs: number[]): number => quantile(xs, 0.5)
export const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
export function std(xs: number[]): number {
  const m = mean(xs)
  return xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)) : 0
}
/** Median and spread that a few extreme values cannot distort (1.4826·MAD ≈ standard deviation). */
export function robust(xs: number[]): { mid: number; spread: number; n: number } {
  const v = xs.filter(finite)
  const mid = median(v)
  return { mid, spread: 1.4826 * median(v.map((x) => Math.abs(x - mid))), n: v.length }
}
/** Exponentially weighted moving average. */
export function ewma(xs: number[], alpha = 0.3): number[] {
  const out: number[] = []
  xs.forEach((x, i) => out.push(i ? alpha * x + (1 - alpha) * out[i - 1] : x))
  return out
}
/** Running mean/variance that can be stored and updated one value at a time (Welford). */
export interface Running { n: number; mean: number; m2: number }
export function welford(r: Running | null, x: number, cap = 20_000): Running {
  const n = Math.min((r?.n ?? 0) + 1, cap) // capped: old behaviour slowly fades, so the baseline adapts
  const m = r?.mean ?? 0
  const d = x - m
  const nm = m + d / n
  const keep = (r?.n ?? 0) >= cap ? (cap - 1) / cap : 1
  return { n, mean: nm, m2: (r?.m2 ?? 0) * keep + d * (x - nm) }
}
export const runningSd = (r: Running): number => (r.n > 1 ? Math.sqrt(r.m2 / (r.n - 1)) : 0)
/** Chance of seeing k or more events when lambda are normal (Poisson). */
export function poissonTail(k: number, lambda: number): number {
  if (k <= 0) return 1
  let p = Math.exp(-lambda)
  let c = p
  for (let i = 1; i < k; i++) c += p *= lambda / i
  return Math.max(0, 1 - c)
}
/** When the level of a series last changed: the split with the largest difference in means. */
export function changePoint(pts: { t: number; v: number }[]): number | null {
  const n = pts.length
  if (n < 6) return null
  let best = 0
  let at: number | null = null
  const total = pts.reduce((a, p) => a + p.v, 0)
  let left = 0
  for (let i = 1; i < n; i++) {
    left += pts[i - 1].v
    if (i < 2 || n - i < 2) continue
    const gap = Math.abs(left / i - (total - left) / (n - i)) * Math.sqrt((i * (n - i)) / n)
    if (gap > best) (best = gap), (at = pts[i].t)
  }
  return at
}
/** How sure, from how far outside normal and how much history the baseline has. */
export function confidenceOf(z: number, n: number, need: number): number {
  const far = 1 - Math.exp(-Math.max(0, z - 2) / 3)
  const known = Math.min(1, n / need)
  return Math.round(Math.max(0.2, Math.min(0.97, 0.35 + 0.62 * far * known)) * 100) / 100
}

export type Sensitivity = 'low' | 'normal' | 'high'
export const Z_LIMIT: Record<Sensitivity, number> = { low: 6, normal: 4.5, high: 3.5 }

export interface MetricSpec { id: string; label: string; unit: string; floor: number; minSpread: number; high: number; critical: number }
/** floor: below this it is never worth reporting, however unusual. minSpread stops a very steady metric from alarming on tiny moves. */
export const METRICS: MetricSpec[] = [
  { id: 'cpu', label: 'CPU use', unit: '%', floor: 60, minSpread: 6, high: 85, critical: 101 },
  { id: 'mem', label: 'Memory use', unit: '%', floor: 88, minSpread: 2.5, high: 95, critical: 101 },
  { id: 'gpu', label: 'GPU use', unit: '%', floor: 70, minSpread: 8, high: 95, critical: 101 },
  { id: 'rx', label: 'Download speed', unit: 'B/s', floor: 2e6, minSpread: 4e5, high: 1e12, critical: 1e13 },
  { id: 'tx', label: 'Upload speed', unit: 'B/s', floor: 1e6, minSpread: 2e5, high: 2e7, critical: 1e13 }
]
export const fmtValue = (v: number, unit: string): string => (unit === 'B/s' ? `${bytes(v)}/s` : unit === 'B' ? bytes(v) : unit === '%' ? `${v.toFixed(0)}%` : `${Math.round(v * 100) / 100}${unit ? ` ${unit}` : ''}`)
export const bytes = (b: number): string => (Math.abs(b) >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : Math.abs(b) >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`)

export interface Point { t: number; v: number }
export interface MetricResult { z: number; now: number; mid: number; spread: number; n: number; sameHour: boolean; beganAt: number; confidence: number }
export const MIN_HISTORY = 120
/**
 * Is a metric unusually high now? "Now" is the last 6 minutes and has to be high for most of them (a
 * one-minute spike is normal). Compared with the same hour on earlier days when there is enough of it,
 * otherwise with all history. The last 30 minutes never count as normal.
 */
export function detectMetric(pts: Point[], m: MetricSpec, sens: Sensitivity, now: number): MetricResult | null {
  const good = pts.filter((p) => finite(p.v))
  const recent = good.filter((p) => p.t > now - 6 * 60_000)
  const past = good.filter((p) => p.t <= now - 30 * 60_000)
  if (recent.length < 4 || past.length < MIN_HISTORY) return null
  const h = new Date(now).getHours()
  const near = past.filter((p) => { const d = Math.abs(new Date(p.t).getHours() - h); return Math.min(d, 24 - d) <= 1 })
  const sameHour = near.length >= MIN_HISTORY
  const b = robust((sameHour ? near : past).map((p) => p.v))
  const spread = Math.max(b.spread, m.minSpread)
  const level = ewma(recent.map((p) => p.v), 0.4).at(-1)!
  const limit = Math.max(m.floor, b.mid + Z_LIMIT[sens] * spread)
  if (level < limit || recent.filter((p) => p.v >= limit).length < Math.ceil(recent.length * 0.66)) return null
  const z = (level - b.mid) / spread
  const window = good.filter((p) => p.t > now - 3 * 3600_000)
  return { z, now: level, mid: b.mid, spread, n: b.n, sameHour, beganAt: changePoint(window) ?? recent[0].t, confidence: confidenceOf(z, b.n, 600) }
}

/** An app busier than its own usual behaviour. Before enough is known, only very heavy, long use is reported, at low confidence. */
export function detectAppUse(o: { avg: number; busyMin: number; base: Running | null; sens: Sensitivity }): { z: number | null; confidence: number } | null {
  if (o.avg < 50 || o.busyMin < 10) return null
  if (o.base && o.base.n >= 200) {
    const z = (o.avg - o.base.mean) / Math.max(runningSd(o.base), 8)
    return z >= Z_LIMIT[o.sens] ? { z, confidence: confidenceOf(z, o.base.n, 1000) } : null
  }
  return o.avg >= 90 && o.busyMin >= 20 ? { z: null, confidence: 0.35 } : null
}

// ---------------------------------------------------------------- network threat lists
export const ip4 = (s: string): number | null => {
  const p = s.split('.')
  if (p.length !== 4) return null
  let n = 0
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || Number(x) > 255) return null
    n = n * 256 + Number(x)
  }
  return n
}
export const isPrivate = (ip: string): boolean => /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|2(2[4-9]|3\d)\.|255\.)/.test(ip) || /^\[?(::1|fe80|f[cd]|ff)/i.test(ip) || ip === '*' || ip === 'localhost'
export interface ThreatRange { from: number; to: number }
export function parseThreatList(text: string): ThreatRange[] {
  const out: ThreatRange[] = []
  for (const line of text.split('\n')) {
    const raw = line.startsWith('{') ? (line.match(/"cidr":"([^"]+)"/)?.[1] ?? '') : line.trim()
    const m = raw.match(/^(\d+\.\d+\.\d+\.\d+)(?:\/(\d+))?$/)
    const base = m && ip4(m[1])
    if (!m || base === null || base === undefined) continue
    const size = 2 ** (32 - Math.min(32, Math.max(8, Number(m[2] ?? 32))))
    const from = Math.floor((base as number) / size) * size
    out.push({ from, to: from + size - 1 })
  }
  return out.sort((a, b) => a.from - b.from)
}
export function inRanges(ip: string, rs: ThreatRange[]): boolean {
  const n = ip4(ip)
  if (n === null) return false
  let lo = 0
  let hi = rs.length - 1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (rs[m].from > n) hi = m - 1
    else if (rs[m].to < n) lo = m + 1
    else return true
  }
  // Ranges can nest; look back a little.
  for (let i = Math.max(0, hi - 8); i <= hi; i++) if (rs[i] && rs[i].from <= n && rs[i].to >= n) return true
  return false
}

// ---------------------------------------------------------------- files
export interface FileRow { path: string; size: number; mtime: number; mode: number; hash: string | null }
export interface FileDiff { added: FileRow[]; removed: FileRow[]; changed: { before: FileRow; after: FileRow }[] }
export function diffFiles(before: Map<string, FileRow>, after: Map<string, FileRow>): FileDiff {
  const d: FileDiff = { added: [], removed: [], changed: [] }
  for (const [p, a] of after) {
    const b = before.get(p)
    if (!b) d.added.push(a)
    else if (a.hash && b.hash ? a.hash !== b.hash : a.size !== b.size || Math.abs(a.mtime - b.mtime) > 1000) d.changed.push({ before: b, after: a })
    else if ((a.mode & 0o111) !== (b.mode & 0o111)) d.changed.push({ before: b, after: a })
  }
  for (const [p, b] of before) if (!after.has(p)) d.removed.push(b)
  return d
}
const ext = (p: string) => p.match(/\.([a-z0-9]{1,12})$/i)?.[1].toLowerCase() ?? ''
export interface FileFinding { kind: 'mass-delete' | 'mass-change' | 'mass-rename'; severity: Severity; confidence: number; count: number; share: number; detail: string }
/** Unusual bursts in a watched folder, judged against its size and its usual number of changes per scan. */
export function judgeFiles(d: FileDiff, total: number, usual: Running | null): FileFinding[] {
  const out: FileFinding[] = []
  const lim = (min: number) => Math.max(min, usual && usual.n >= 10 ? usual.mean + 5 * runningSd(usual) : 0)
  const share = (n: number) => (total ? n / total : 0)
  // Many files replaced by the same names with one new ending is what file-encrypting malware does.
  const exts = new Map<string, number>()
  const gone = new Set(d.removed.map((r) => r.path))
  for (const a of d.added) {
    const orig = a.path.replace(/\.[a-z0-9]{1,12}$/i, '')
    if (gone.has(orig)) exts.set(ext(a.path), (exts.get(ext(a.path)) ?? 0) + 1)
  }
  const top = [...exts].sort((a, b) => b[1] - a[1])[0]
  if (top && top[1] >= 10) out.push({ kind: 'mass-rename', severity: 'critical', confidence: Math.min(0.95, 0.6 + top[1] / 200), count: top[1], share: share(top[1]), detail: `${top[1]} files were replaced by copies ending in “.${top[0]}”.` })
  else if (d.removed.length >= lim(20) && share(d.removed.length) >= 0.15) out.push({ kind: 'mass-delete', severity: share(d.removed.length) >= 0.5 ? 'high' : 'medium', confidence: Math.min(0.9, 0.5 + share(d.removed.length) / 2), count: d.removed.length, share: share(d.removed.length), detail: `${d.removed.length} of ${total} files disappeared.` })
  if (d.changed.length >= lim(40) && share(d.changed.length) >= 0.25) out.push({ kind: 'mass-change', severity: share(d.changed.length) >= 0.6 ? 'high' : 'medium', confidence: Math.min(0.85, 0.45 + share(d.changed.length) / 2), count: d.changed.length, share: share(d.changed.length), detail: `${d.changed.length} of ${total} files changed.` })
  return out
}

// ---------------------------------------------------------------- finance
export interface Tx { id: number; accountId: number; at: number; amount: number; currency: string; description: string; merchant: string | null; category: string | null }
const who = (t: Tx) => (t.merchant || t.description).toLowerCase().replace(/[#*]?\d{3,}/g, '').replace(/\s+/g, ' ').trim()
export interface TxFinding { kind: 'duplicate' | 'amount' | 'new-merchant' | 'spending'; key: string; severity: Severity; confidence: number; ids: number[]; at: number; title: string; observed: string; expected: string; value: number }
export function judgeTransactions(txs: Tx[], now: number, sens: Sensitivity, money: (minor: number, cur: string) => string): TxFinding[] {
  const out: TxFinding[] = []
  const DAY = 86400_000
  const spend = txs.filter((t) => t.amount < 0).sort((a, b) => a.at - b.at)
  const by = new Map<string, Tx[]>()
  for (const t of spend) by.set(`${who(t)}|${t.currency}`, [...(by.get(`${who(t)}|${t.currency}`) ?? []), t])
  for (const [k, xs] of by) {
    const name = xs[0].merchant || xs[0].description
    for (let i = 1; i < xs.length; i++) {
      const [a, b] = [xs[i - 1], xs[i]]
      if (b.at < now - 45 * DAY || a.accountId !== b.accountId || a.amount !== b.amount || b.at - a.at > 2 * DAY) continue
      // A place where you often pay the same amount (transit, coffee) is not a duplicate.
      const same = xs.filter((x) => x.amount === b.amount).length
      if (same >= 5) continue
      out.push({ kind: 'duplicate', key: `dup:${a.id}:${b.id}`, severity: Math.abs(b.amount) >= 10_000 ? 'medium' : 'low', confidence: b.at - a.at < DAY ? 0.7 : 0.5, ids: [a.id, b.id], at: b.at, title: `Possible duplicate charge: ${name}`, observed: `${money(-b.amount, b.currency)} twice within ${Math.max(1, Math.round((b.at - a.at) / DAY))} day(s)`, expected: 'One charge', value: -b.amount })
    }
    const last = xs[xs.length - 1]
    if (last.at < now - 30 * DAY) continue
    const prev = xs.slice(0, -1).map((x) => -x.amount)
    if (prev.length >= 5) {
      const b = robust(prev)
      const z = (-last.amount - b.mid) / Math.max(b.spread, b.mid * 0.15, 200)
      if (z >= Z_LIMIT[sens]) out.push({ kind: 'amount', key: `amt:${last.id}`, severity: -last.amount >= 50_000 ? 'high' : 'medium', confidence: confidenceOf(z, prev.length, 15), ids: [last.id], at: last.at, title: `Unusually large charge: ${name}`, observed: money(-last.amount, last.currency), expected: `About ${money(b.mid, last.currency)} (from ${prev.length} earlier charges)`, value: z })
    } else if (xs.length === 1) {
      const all = spend.filter((t) => t.currency === last.currency && t.id !== last.id).map((t) => -t.amount)
      if (all.length >= 30 && -last.amount > Math.max(quantile(all, 0.98) * 1.5, 10_000)) out.push({ kind: 'new-merchant', key: `new:${k}`, severity: 'medium', confidence: 0.5, ids: [last.id], at: last.at, title: `Large first-time charge: ${name}`, observed: money(-last.amount, last.currency), expected: `98% of your charges are under ${money(quantile(all, 0.98), last.currency)}`, value: -last.amount })
    }
  }
  for (const cur of new Set(spend.map((t) => t.currency))) {
    const xs = spend.filter((t) => t.currency === cur)
    const weeks = Array.from({ length: 13 }, (_, w) => xs.filter((t) => t.at > now - (w + 1) * 7 * DAY && t.at <= now - w * 7 * DAY).reduce((a, t) => a - t.amount, 0))
    const past = weeks.slice(1).filter((x) => x > 0)
    if (past.length < 6) continue
    const b = robust(past)
    const z = (weeks[0] - b.mid) / Math.max(b.spread, b.mid * 0.2)
    if (z >= Z_LIMIT[sens]) out.push({ kind: 'spending', key: `week:${cur}:${Math.floor(now / (7 * DAY))}`, severity: 'medium', confidence: confidenceOf(z, past.length, 12), ids: xs.filter((t) => t.at > now - 7 * DAY).map((t) => t.id), at: now - 7 * DAY, title: 'Spending is much higher than usual this week', observed: money(weeks[0], cur), expected: `About ${money(b.mid, cur)} a week`, value: z })
  }
  return out
}
/** A price move that is unusual for that holding. Daily closes, oldest first. */
export function judgeMove(closes: number[], sens: Sensitivity): { pct: number; usual: number | null; confidence: number } | null {
  if (closes.length < 2 || closes.some((c) => !(c > 0))) return null
  const r = closes.slice(1).map((c, i) => (c / closes[i] - 1) * 100)
  const last = r[r.length - 1]
  const prev = r.slice(0, -1)
  if (prev.length >= 15) {
    const s = Math.max(std(prev), 0.8)
    const z = Math.abs(last) / s
    return z >= Math.max(3, Z_LIMIT[sens] - 1) && Math.abs(last) >= 4 ? { pct: last, usual: s, confidence: confidenceOf(z, prev.length, 30) } : null
  }
  return Math.abs(last) >= 12 ? { pct: last, usual: null, confidence: 0.4 } : null
}

// ---------------------------------------------------------------- learning from your decisions
export interface Feedback { key: string; verdict: 'false_positive' | 'confirmed'; severity: Severity; value: number | null; at: number }
/**
 * Something you marked as normal stays quiet, but only while it looks the same: a more severe or clearly
 * larger repeat is reported again. Critical findings are never silenced by memory.
 */
export function suppressed(d: Pick<Detection, 'key' | 'severity' | 'value'>, f: Feedback | null): boolean {
  if (!f || f.verdict !== 'false_positive' || d.severity === 'critical') return false
  if (sevRank(d.severity) > sevRank(f.severity)) return false
  return !(d.value !== null && f.value !== null && Math.abs(d.value) > Math.abs(f.value) * 1.5 + 1)
}

// ---------------------------------------------------------------- correlation
type C = Pick<Anomaly, 'id' | 'category' | 'detector' | 'beganAt' | 'lastSeen' | 'entities' | 'severity' | 'title' | 'confidence'>
export interface Link { a: number; b: number; why: string; strong: boolean }
const PATTERNS: { a: RegExp; b: RegExp; why: string }[] = [
  { a: /^(cpu|app-cpu|mem|gpu)$/, b: /^(new-program|finding)$/, why: 'Unusual resource use began close to when an unfamiliar program appeared.' },
  { a: /^(new-program|finding)$/, b: /^(threat-ip|new-network-app|upload|tx)$/, why: 'An unfamiliar program and unusual network activity happened together.' },
  { a: /^(mass-.*|protected-file|new-executable)$/, b: /^(new-program|finding|app-cpu)$/, why: 'File changes and unusual program behaviour happened together.' },
  { a: /^(mac-account|admin|posture|sharing|protected-file)$/, b: /^(failed-logins|auth-rate|remote-login)$/, why: 'Account or security settings changed around unusual sign-in activity.' },
  { a: /^(signin-alert|unknown-device|lookalike)$/, b: /^(breach|secret|pwned-key|remote-login|permission|extension)$/, why: 'A sign-in alert close in time to an exposed login or a new permission.' },
  { a: /^(persistence|new-program|new-executable)$/, b: /^(permission|new-network-app|threat-ip|posture)$/, why: 'New software appeared around the time a protection, permission or connection changed.' },
  { a: /^crash/, b: /^(leak|mem)$/, why: 'Crashes happened while memory use was climbing.' },
  { a: /^(battery|thermal)$/, b: /^(cpu|app-cpu|gpu)$/, why: 'Heat or battery drain matches heavy processor use.' },
  { a: /^(cpu|gpu|mem)$/, b: /^(app-cpu|leak)$/, why: 'This app is a likely source of the overall load.' }
]
/** Which anomalies belong together. Sharing a program, file or account is strong; a known pattern close in time is weaker and says so. */
export function correlate(xs: C[], windowMs = 45 * 60_000): Link[] {
  const out: Link[] = []
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++) {
      const [a, b] = [xs[i], xs[j]]
      const gap = Math.max(a.beganAt, b.beganAt) - Math.min(a.lastSeen, b.lastSeen)
      if (gap > windowMs) continue
      const shared = a.entities.find((e) => !['metric', 'event'].includes(e.type) && b.entities.some((f) => f.type === e.type && f.id === e.id))
      if (shared) { out.push({ a: a.id, b: b.id, why: `Both involve ${shared.label}.`, strong: true }); continue }
      const p = PATTERNS.find((p) => (p.a.test(a.detector) && p.b.test(b.detector)) || (p.a.test(b.detector) && p.b.test(a.detector)))
      if (p && Math.abs(a.beganAt - b.beganAt) <= windowMs) out.push({ a: a.id, b: b.id, why: p.why, strong: false })
    }
  return out
}
export function group(ids: number[], links: Link[]): number[][] {
  const root = new Map(ids.map((i) => [i, i]))
  const find = (x: number): number => { while (root.get(x) !== x) x = root.get(x)!; return x }
  for (const l of links) if (root.has(l.a) && root.has(l.b)) root.set(find(l.a), find(l.b))
  const g = new Map<number, number[]>()
  for (const i of ids) g.set(find(i), [...(g.get(find(i)) ?? []), i])
  return [...g.values()]
}
/** Independent security signals on the same thing raise severity one step; a weak time link does not. */
export function incidentSeverity(xs: C[], links: Link[]): Severity {
  const top = Math.max(...xs.map((x) => sevRank(x.severity)))
  const strong = links.filter((l) => l.strong)
  const cats = new Set(xs.filter((x) => strong.some((l) => l.a === x.id || l.b === x.id) && x.category !== 'system' && x.category !== 'finance').map((x) => x.category))
  return SEVERITIES[Math.min(4, top + (cats.size >= 2 && top >= 2 ? 1 : 0))]
}

// ---------------------------------------------------------------- root cause report
export interface Report { what: string; when: string; who: string[]; changed: string[]; related: string[]; expected: string; evidence: string[]; next: string[]; certainty: string }
export function rootCause(xs: Anomaly[], links: Link[], o: { context: string[]; seenBefore: number; fmt: (t: number) => string }): Report {
  const s = [...xs].sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || b.confidence - a.confidence)
  const first = Math.min(...xs.map((x) => x.beganAt))
  const ents = [...new Map(xs.flatMap((x) => x.entities).filter((e) => e.type !== 'metric' && e.type !== 'event').map((e) => [`${e.type}:${e.id}`, e])).values()]
  const weak = links.some((l) => !l.strong)
  const best = s[0]
  return {
    what: s.length === 1 ? `${best.title}. ${best.observed}.` : `${s.length} related signals: ${s.map((x) => x.title).join('; ')}.`,
    when: xs.every((x) => !LASTING.has(x.detector))
      ? `${o.fmt(first)}${xs.length > 1 ? ' and shortly after' : ''}. ${xs.length > 1 ? 'These are one-time events' : 'This is a one-time event'}, not something that is still going on.`
      : `Began about ${o.fmt(first)}${xs.every((x) => x.endedAt || !LASTING.has(x.detector)) ? `; back to normal by ${o.fmt(Math.max(...xs.map((x) => x.endedAt!)))}` : '; still going on when last checked'}.`,
    who: ents.length ? ents.map((e) => `${e.label} (${e.type})`) : ['No single program, file or account could be tied to this.'],
    changed: s.map((x) => `${x.resource}: ${x.observed}. Normal: ${x.expected}.`),
    related: links.map((l) => `${l.why}${l.strong ? '' : ' This is a link in time, not proof of a cause.'}`),
    expected: o.seenBefore >= 3 ? `This has happened ${o.seenBefore} times before, so it may be part of how this Mac is used. Marking it as normal keeps it quiet.` : 'JARVIS has no record that explains this as expected.',
    evidence: [...new Set([...s.flatMap((x) => x.evidence), ...o.context])],
    next: [...new Set(s.flatMap((x) => x.actions.map((a) => a.label)))],
    certainty: `Severity ${best.severity} (how serious it would be). Confidence ${Math.round(best.confidence * 100)}% that this is unusual.${weak ? ' Some links are based on timing only.' : ''} Possible explanations are not confirmed causes.`
  }
}

// ---------------------------------------------------------------- custom rules
export interface CustomRule { id: number; name: string; metric: string; op: '>' | '<'; threshold: number; minutes: number; severity: Severity; enabled: boolean }
export const RULE_METRICS: { id: string; label: string; unit: string }[] = [
  ...METRICS.map((m) => ({ id: m.id, label: m.label, unit: m.unit === 'B/s' ? 'MB/s' : m.unit })),
  { id: 'battery', label: 'Battery level', unit: '%' },
  { id: 'disk', label: 'Free disk space', unit: 'GB' }
]
export function ruleHit(r: CustomRule, pts: Point[], now: number): { value: number; since: number } | null {
  const w = pts.filter((p) => finite(p.v) && p.t > now - (r.minutes + 0.5) * 60_000)
  if (!w.length || (r.minutes > 1 && w.length < Math.max(1, r.minutes * 0.6))) return null
  return w.every((p) => (r.op === '>' ? p.v > r.threshold : p.v < r.threshold)) ? { value: w[w.length - 1].v, since: w[0].t } : null
}

/** 0–100 from what is open now. Low-confidence findings count for less. */
export function healthScore(xs: Pick<Anomaly, 'severity' | 'confidence'>[]): number {
  const w = [0, 3, 10, 25, 50]
  return Math.max(0, Math.round(100 - xs.reduce((a, x) => a + w[sevRank(x.severity)] * (0.4 + 0.6 * x.confidence), 0)))
}
