// Anomaly Detection 2.0, on top of the engine in service.ts: predictions that are later scored, the
// investigation agent, response workflows, the digital health score, process details, the timeline and
// reports. It reads what the engine already collected; it never changes anything on the Mac by itself.
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir, totalmem } from 'node:os'
import { basename, join } from 'node:path'
import * as A from '@shared/anomaly'
import type { Anomaly, Category, Detection, Severity, Status } from '@shared/anomaly'
import * as I from '@shared/anomaly2'
import { suspiciousLocation, type Connection, type ProcInfo } from '@shared/sysintel'
import type { SysIntel } from '../sysintel/service'
import type * as P from '../sysintel/probe'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const OPEN = "('open','investigating','confirmed')"

/** What this file needs from the engine. */
export interface Host {
  q: <T = Record<string, unknown>>(sql: string, ...a: unknown[]) => T[]
  x: (sql: string, ...a: unknown[]) => { lastInsertRowid: number | bigint; changes: number }
  P: typeof P
  sys: Pick<SysIntel, 'leakSeries'> & Partial<Pick<SysIntel, 'process'>>
  procs: () => ProcInfo[]
  conns: () => Connection[]
  series: (id: string, since: number) => A.Point[]
  base: (key: string) => A.Running | null
  list: (f: { status?: string; days?: number; limit?: number }) => Anomaly[]
  row: (r: Record<string, unknown>) => Anomaly
  coverage: () => { id: string; label: string; category: Category; mode: string; state: string; why: string | null; ms: number | null }[]
  posture: () => { gatekeeper: boolean | null; sip: boolean | null; fileVault: boolean | null; firewall: boolean | null } | null
  disk: () => { freeGb: number; pct: number } | null
  settings: () => { investigateFrom: Severity; aiPerDay: number; notifyPredictions: boolean }
  audit: (actor: string, action: string, target: string, result: string) => void
  event: (t: number, source: string, kind: string, resource: string, detail?: string) => void
  notify: (title: string, body: string, level: 'info' | 'warn' | 'error') => void
  ai: { ready: () => boolean; run: (incidentId: number) => Promise<string> }
  diskIo?: () => Promise<Record<string, { read: number; written: number }>>
  appOf: (p: Pick<ProcInfo, 'name' | 'path'>) => string
  log: (m: string, e?: unknown) => void
  changed: () => void
}
export interface AgentStep { at: number; title: string; result: string }
type Row = Record<string, unknown>
const J = <T>(s: unknown): T => JSON.parse(s as string) as T
const fmt = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const dayOf = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const short = (p: string) => p.replace(homedir(), '~')
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
/** Folders that hold personal data macOS guards; measuring them would raise permission prompts. */
const GUARDED = /^com\.apple|^\.|AddressBook|CallHistory|MobileSync|Knowledge|CloudDocs|FileProvider|SyncServices|Containers|Accounts|Mail|Messages|Safari|HomeKit|Suggestions|Calendars|Trial/i

export class Insight {
  private lastPredict = 0
  private working = false
  private daily = new Map<string, { cpu: number; mem: number; n: number }>()
  private flushed = 0
  constructor(private h: Host) {}

  // ======================================================== per-app daily averages (written every 10 minutes)
  sample(by: Map<string, { cpu: number; mem: number }>, t: number): void {
    for (const [app, v] of by) { const e = this.daily.get(app) ?? { cpu: 0, mem: 0, n: 0 }; this.daily.set(app, { cpu: e.cpu + v.cpu, mem: e.mem + v.mem, n: e.n + 1 }) }
    if (t - this.flushed >= 10 * MIN) this.flush(t)
  }
  flush(t: number): void {
    if (this.flushed) for (const [app, e] of this.daily) this.h.x('INSERT INTO anom_app_daily (app, day, cpu, mem, n) VALUES (?,?,?,?,?) ON CONFLICT(app, day) DO UPDATE SET cpu = (cpu * n + excluded.cpu * excluded.n) / (n + excluded.n), mem = (mem * n + excluded.mem * excluded.n) / (n + excluded.n), n = n + excluded.n', app, dayOf(t), e.cpu / e.n, e.mem / e.n, e.n)
    if (this.flushed) this.daily.clear()
    this.flushed = t
  }
  private appDaily(app: string, since: number): { day: number; cpu: number; mem: number; n: number }[] {
    return this.h.q('SELECT day, cpu, mem, n FROM anom_app_daily WHERE app = ? AND day >= ? AND n >= 30 ORDER BY day', app, since)
  }

  // ======================================================== predictions
  /** Everything that currently qualifies as a prediction. */
  forecast(t: number): I.Prediction[] {
    const out: I.Prediction[] = []
    const checked = (x: I.Trend, span: string) => [`Seen steadily across ${span} (${x.n} time slots). The chance of this being random is below ${x.p < 0.001 ? '0.1' : '1'}%.`, `Tested on the most recent part of the record: the trend was ${Math.round(x.skill * 100)}% closer than assuming nothing changes.`]
    const span = (x: I.Trend) => { const d = (x.to - x.from) / DAY; return d >= 1.5 ? `${Math.round(d)} days` : `${Math.max(1, Math.round((x.to - x.from) / HOUR))} hours` }

    // Disk: when will free space reach 5%?
    const disk = this.h.series('disk', t - 60 * DAY)
    const d = this.h.disk()
    if (d && disk.length && t - disk[0].t >= 2 * DAY) {
      const x = I.trend(disk)
      const limit = (d.freeGb / d.pct) * 5
      const eta = I.holds(x) ? I.reaches(x, limit, t) : null
      if (I.holds(x) && eta && x.now > limit) out.push({ key: 'disk', kind: 'disk', title: 'The disk may fill up', resource: 'Disk', confidence: I.trendConfidence(x), eta, evidence: [`Free space is falling by about ${Math.abs(x.slope * DAY).toFixed(1)} GB a day; ${d.freeGb.toFixed(0)} GB is left.`, ...checked(x, span(x))], consequences: 'Below about 5% free, macOS slows down, updates fail and apps can lose unsaved work.', prevention: ['Empty the Trash and old downloads', 'See what is using the storage under Reports', 'Move large videos or projects to another disk'], limit, dueBy: eta.to })
    }
    // Memory: which running process will take half of this Mac's memory?
    const half = totalmem() / 2
    for (const [pid, l] of this.h.sys.leakSeries()) {
      if (l.pts.length < 40) continue
      const pts = l.pts.map((p) => ({ t: p.t, v: p.mem }))
      const x = I.trend(pts)
      if (!I.holds(x) || x.slope * HOUR < 100 * 1048576) continue
      const eta = I.reaches(x, half, t)
      if (!eta) continue
      const app = this.h.appOf(l)
      out.push({ key: `leak:${app}:${pid}`, kind: 'leak', title: `${app} may use up the memory`, resource: app, confidence: I.trendConfidence(x), eta, evidence: [`${A.bytes(x.now)} now, growing about ${A.bytes(x.slope * HOUR)} an hour since ${fmt(l.first)}.`, ...checked(x, span(x))], consequences: `At ${A.bytes(half)}, half of this Mac’s memory, everything else starts to slow down.`, prevention: [`Save your work and reopen ${app}`, `Check for an update to ${app}`], limit: half, dueBy: eta.to })
    }
    // Slow drifts over days: processor, memory, battery, uploads.
    const perDay = (id: string) => { const by = new Map<number, number[]>(); for (const p of this.h.series(id, t - 60 * DAY)) { const k = dayOf(p.t); const b = by.get(k); if (b) b.push(p.v); else by.set(k, [p.v]) } return [...by].filter(([, v]) => v.length >= 60).sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ t: k, v: A.median(v), mean: A.mean(v), n: v.length })) }
    for (const [id, label] of [['cpu', 'Processor use'], ['mem', 'Memory use']] as const) {
      const x = I.trend(perDay(id))
      const rise = x ? x.slope * (x.to - x.from) : 0
      if (!I.holds(x) || rise < 10) continue
      const eta = id === 'mem' ? I.reaches(x, 90, t) : null
      out.push({ key: `drift:${id}`, kind: 'drift', title: `${label} is creeping up`, resource: label, confidence: I.trendConfidence(x), eta, evidence: [`A typical day went from about ${Math.round(x.now - rise)}% to ${Math.round(x.now)}%.`, ...checked(x, span(x))], consequences: 'The Mac slows down sooner under load, and the battery lasts less.', prevention: ['See which apps use more than before under Live monitoring', 'Review the apps that start by themselves', 'Restart the Mac if it has been on for weeks'], limit: id === 'mem' ? 90 : null, dueBy: eta?.to ?? null })
    }
    const drain = I.drainPerDay(this.h.series('battery', t - 60 * DAY))
    const b = I.trend(drain, 8)
    if (I.holds(b) && b.slope > 0 && b.now >= 1.3 * (b.now - b.slope * (b.to - b.from))) out.push({ key: 'battery', kind: 'battery', title: 'The battery is lasting less and less', resource: 'Battery', confidence: I.trendConfidence(b), eta: null, evidence: [`It now loses about ${b.now.toFixed(0)}% an hour in use; ${Math.max(0, b.now - b.slope * (b.to - b.from)).toFixed(0)}% when this began.`, ...checked(b, span(b))], consequences: 'Less time away from the charger.', prevention: ['Check which apps use the most energy in System Intelligence', 'Check battery health in System Settings → Battery'], limit: null, dueBy: null })
    const up = I.trend(perDay('tx').map((p) => ({ t: p.t, v: p.mean * p.n * 60 })))
    if (I.holds(up) && up.slope > 0 && up.now >= 2 * Math.max(1, up.now - up.slope * (up.to - up.from)) && up.now > 500 * 1048576) out.push({ key: 'network', kind: 'network', title: 'This Mac sends more data every day', resource: 'Uploads', confidence: I.trendConfidence(up), eta: null, evidence: [`About ${A.bytes(up.now)} a day now, ${A.bytes(Math.max(0, up.now - up.slope * (up.to - up.from)))} when this began.`, ...checked(up, span(up))], consequences: 'Usually backups or syncing. If you can’t explain it, an app may be sending more than it should.', prevention: ['See which apps are connected under Live monitoring', 'Check your cloud backup and sync settings'], limit: null, dueBy: null })
    // Apps that get heavier over days.
    for (const { app } of this.h.q<{ app: string }>('SELECT app FROM anom_app_daily WHERE day > ? AND n >= 30 GROUP BY app HAVING COUNT(*) >= 10 AND MAX(cpu) >= 10', t - 60 * DAY)) {
      const x = I.trend(this.appDaily(app, t - 60 * DAY).map((r) => ({ t: r.day, v: r.cpu })))
      const start = x ? Math.max(0.5, x.now - x.slope * (x.to - x.from)) : 0
      if (!I.holds(x) || x.now < 10 || x.now < 2 * start) continue
      out.push({ key: `app:${app}`, kind: 'app', title: `${app} is getting heavier`, resource: app, confidence: I.trendConfidence(x), eta: null, evidence: [`On a typical day it uses ${Math.round(x.now)}% of a processor core, up from ${Math.round(start)}%.`, ...checked(x, span(x))], consequences: `${app} feels slower and uses more battery.`, prevention: [`Update ${app}`, 'Turn off its extensions or plug-ins one at a time', 'Reinstall it if this began after an update'], limit: null, dueBy: null })
    }
    // Problems that keep returning.
    const by = new Map<string, Row[]>()
    for (const r of this.h.q("SELECT key, title, resource, detected_at FROM anom_anomalies WHERE detected_at > ? AND status <> 'false_positive' AND category IN ('system','network')", t - 30 * DAY)) by.set(r.key as string, [...(by.get(r.key as string) ?? []), r])
    for (const [key, rs] of by) {
      const x = I.recurrence(rs.map((r) => r.detected_at as number), t)
      if (x.n < 3 || x.distinctDays < 3 || x.chance < 0.5) continue
      const last = rs[rs.length - 1]
      out.push({ key: `again:${key}`, kind: 'recurrence', title: `Likely to happen again: ${last.title as string}`, resource: last.resource as string, confidence: Math.min(0.85, x.chance), eta: { from: t, to: t + 7 * DAY, mid: t + 7 * DAY }, evidence: [`It happened ${x.n} times on ${x.distinctDays} days in the last month.`, `At that rate, the chance of at least one more within 7 days is about ${Math.round(x.chance * 100)}%.`], consequences: 'The same interruption or slowdown as before.', prevention: ['Open its latest investigation and try the first recommendation'], limit: null, dueBy: t + 7 * DAY })
    }
    return out
  }
  /** Save, update and score predictions. */
  predict(t: number, force = false): void {
    if (!force && t - this.lastPredict < 10 * MIN) return
    this.lastPredict = t
    const now = this.forecast(t)
    for (const s of this.predictions('active')) {
      const f = now.find((x) => x.key === s.key)
      const outcome = this.outcome(s, t)
      const status: I.PredictionStatus | null = outcome ? 'happened' : s.dueBy && t > s.dueBy + (s.kind === 'recurrence' ? 0 : 0.25 * (s.dueBy - s.createdAt)) ? 'missed' : !f && s.kind !== 'recurrence' && t - s.updatedAt > (s.kind === 'leak' ? HOUR : DAY) ? 'withdrawn' : null
      if (status) this.h.x('UPDATE anom_predictions SET status = ?, closed_at = ? WHERE id = ?', status, t, s.id)
      // A running "again within 7 days" estimate keeps its first deadline, or it could never be wrong.
      else if (f && s.kind !== 'recurrence') this.h.x('UPDATE anom_predictions SET title = ?, confidence = ?, eta = ?, evidence = ?, updated_at = ? WHERE id = ?', f.title, f.confidence, f.eta && JSON.stringify(f.eta), JSON.stringify(f.evidence), t, s.id)
    }
    const have = new Set(this.predictions('active').map((p) => p.key))
    for (const f of now) {
      if (have.has(f.key)) continue
      this.h.x('INSERT INTO anom_predictions (key, kind, title, resource, confidence, eta, evidence, consequences, prevention, limit_value, due_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', f.key, f.kind, f.title, f.resource, f.confidence, f.eta && JSON.stringify(f.eta), JSON.stringify(f.evidence), f.consequences, JSON.stringify(f.prevention), f.limit, f.dueBy, t, t)
      this.h.event(t, 'prediction', f.kind, f.resource, f.title)
      if (this.h.settings().notifyPredictions && f.confidence >= 0.65 && f.eta && f.kind !== 'recurrence' && f.eta.mid - t < 3 * DAY) this.h.notify('A problem may be coming', `${f.title}, around ${fmt(f.eta.mid)} if nothing changes. ${f.prevention[0]}.`, 'info')
    }
  }
  private outcome(p: I.SavedPrediction, t: number): boolean {
    if (p.kind === 'recurrence') return this.h.q('SELECT 1 FROM anom_anomalies WHERE key = ? AND detected_at > ? AND detected_at <= ? LIMIT 1', p.key.slice(6), p.createdAt, p.dueBy ?? t).length > 0
    if (p.limit === null) return false
    if (p.kind === 'disk') return (this.h.disk()?.freeGb ?? Infinity) <= p.limit
    if (p.kind === 'leak') { const pid = Number(p.key.split(':').pop()); return (this.h.procs().find((x) => x.pid === pid && this.h.appOf(x) === p.resource)?.memBytes ?? 0) >= p.limit }
    if (p.key === 'drift:mem') return A.median(this.h.series('mem', t - DAY).map((x) => x.v)) >= p.limit
    return false
  }
  predictions(status?: I.PredictionStatus): I.SavedPrediction[] {
    return this.h.q(`SELECT * FROM anom_predictions ${status ? 'WHERE status = ?' : ''} ORDER BY created_at DESC LIMIT 200`, ...(status ? [status] : [])).map((r) => ({ id: r.id, key: r.key, kind: r.kind, title: r.title, resource: r.resource, confidence: r.confidence, eta: r.eta ? J(r.eta) : null, evidence: J(r.evidence), consequences: r.consequences, prevention: J(r.prevention), limit: r.limit_value, dueBy: r.due_by, createdAt: r.created_at, updatedAt: r.updated_at, status: r.status, closedAt: r.closed_at }) as I.SavedPrediction)
  }
  /** How often predictions came true, and what is still too young to predict. */
  predictionView() {
    const all = this.predictions()
    const n = (s: string) => all.filter((p) => p.status === s).length
    const hist = this.h.q<{ f: number | null }>('SELECT MIN(t) AS f FROM sys_history')[0].f
    const days = hist ? (Date.now() - hist) / DAY : 0
    const done = n('happened') + n('missed')
    const ready = (need: number, have = days) => ({ need, have: Math.min(need, have), ready: have >= need })
    const disk = this.h.q<{ f: number | null }>("SELECT MIN(t) AS f FROM anom_metrics WHERE metric = 'disk'")[0].f
    const apps = this.h.q<{ n: number }>('SELECT COUNT(DISTINCT day) AS n FROM anom_app_daily')[0].n
    return { active: all.filter((p) => p.status === 'active').sort((a, b) => (a.eta?.mid ?? Infinity) - (b.eta?.mid ?? Infinity)), past: all.filter((p) => p.status !== 'active').slice(0, 40), scored: done, cameTrue: done ? n('happened') / done : null, learning: [{ label: 'Growing memory', ...ready(40 / 1440, this.h.sys.leakSeries().some(([, l]) => l.pts.length >= 40) ? 1 : 0) }, { label: 'Disk space', ...ready(2, disk ? (Date.now() - disk) / DAY : 0) }, { label: 'Battery', ...ready(8) }, { label: 'Processor, memory and uploads', ...ready(10) }, { label: 'Apps getting heavier', ...ready(10, apps) }] }
  }

  // ======================================================== the investigation agent
  /** Start on new or worsened investigations and re-check the ones being watched. A few at a time, never in parallel. */
  async work(t = Date.now()): Promise<number> {
    if (this.working) return 0
    this.working = true
    let done = 0
    try {
      const from = A.sevRank(this.h.settings().investigateFrom)
      const todo = this.h.q<{ id: number; severity: Severity }>(`SELECT i.id, i.severity FROM anom_incidents i LEFT JOIN anom_investigations v ON v.incident_id = i.id WHERE i.status IN ${OPEN} AND (v.incident_id IS NULL OR v.severity <> i.severity OR EXISTS (SELECT 1 FROM anom_anomalies a WHERE a.incident_id = i.id AND a.detected_at > v.updated_at)) ORDER BY i.updated_at DESC LIMIT 20`).filter((i) => A.sevRank(i.severity) >= from).slice(0, 3)
      for (const i of todo) { await this.investigate(i.id, t); done++ }
      for (const v of this.h.q<{ incident_id: number }>("SELECT incident_id FROM anom_investigations WHERE state = 'watching' AND next_check <= ? LIMIT 5", t)) { this.recheck(v.incident_id, t); done++ }
      this.checkFixes(t)
      if (done) this.h.changed()
    } catch (e) {
      this.h.log('investigation agent failed', e)
    } finally {
      this.working = false
    }
    return done
  }
  async investigate(id: number, t = Date.now()): Promise<void> {
    const inc = this.h.q('SELECT * FROM anom_incidents WHERE id = ?', id)[0]
    if (!inc) throw new Error('That investigation no longer exists.')
    const xs = this.h.q('SELECT * FROM anom_anomalies WHERE incident_id = ? ORDER BY began_at', id).map(this.h.row)
    if (!xs.length) return
    const steps: AgentStep[] = []
    const step = (title: string, result: string) => steps.push({ at: Date.now(), title, result })
    const began = Math.min(...xs.map((x) => x.beganAt))
    const names = new Set(xs.flatMap((x) => x.entities.filter((e) => e.type === 'app' || e.type === 'process').map((e) => e.label)))
    const paths = new Set(xs.flatMap((x) => x.entities.filter((e) => e.type === 'file').map((e) => e.id)))
    step('Received', `${pl(xs.length, 'signal')}: ${xs.map((x) => x.title).join('; ')}.`)

    const last = this.h.q('SELECT * FROM sys_history WHERE t > ? ORDER BY t DESC LIMIT 1', t - 10 * MIN)[0]
    const disk = this.h.disk()
    const n = (v: unknown, u: string) => (A.finite(v) ? `${Math.round(v)}${u}` : 'unknown')
    step('Checked the Mac', `${last ? `Processor ${n(last.cpu, '%')}, memory ${n(last.mem, '%')}, battery ${n(last.battery, '%')}` : 'No reading in the last 10 minutes'}${disk ? `, ${disk.freeGb.toFixed(0)} GB free` : ''}.`)

    const procs = this.h.procs()
    const mine = procs.filter((p) => names.has(p.name) || names.has(this.h.appOf(p)) || paths.has(p.path)).sort((a, b) => b.cpu - a.cpu).slice(0, 4)
    const io = mine.length ? await this.h.diskIo?.().catch(() => null) : null
    const loose: I.CauseFacts['loose'] = []
    const signed: string[] = []
    for (const p of mine) {
      const s = await this.h.P.signing(p.path).catch(() => null)
      const parent = procs.find((x) => x.pid === p.ppid)
      const remotes = [...new Set(this.h.conns().filter((c) => c.pid === p.pid && c.remote && !A.isPrivate(c.remote)).map((c) => c.remote!))]
      const odd = suspiciousLocation(p.path)
      if (s && (s.kind === 'unsigned' || s.kind === 'adhoc')) loose.push({ name: p.name, oddPlace: !!odd })
      else if (s?.kind === 'apple' || s?.kind === 'developer') signed.push(this.h.appOf(p))
      const d = io?.[p.pid]
      step(`Examined ${p.name}`, `${short(p.path)}. ${s ? s.detail : 'Its signature could not be read.'} ${Math.round(p.cpu)}% of a core, ${A.bytes(p.memBytes)}${d ? `, ${A.bytes(d.written)} written to disk since it opened` : ''}. Started by ${parent?.name ?? 'macOS'}. ${remotes.length ? `Connected to ${remotes.slice(0, 4).join(', ')}.` : 'No internet connections seen.'}`)
    }
    if (!mine.length) step('Examined programs', names.size ? `${[...names].slice(0, 4).join(', ')} ${names.size > 1 ? 'are' : 'is'} not running any more.` : 'No single program is named in the evidence.')

    // What changed at the moment it began, against the half hour before.
    const top = (a: number, z: number) => { const by = new Map<string, number[]>(); for (const r of this.h.q<{ top: string }>('SELECT top FROM sys_history WHERE t BETWEEN ? AND ?', a, z)) for (const p of J<{ n: string; c: number }[]>(r.top)) by.set(p.n, [...(by.get(p.n) ?? []), p.c]); return new Map([...by].map(([k, v]) => [k, A.mean(v)])) }
    const before = top(began - 30 * MIN, began - MIN)
    const during = top(began, began + 15 * MIN)
    const rise = [...during].map(([app, after]) => ({ app, after, before: before.get(app) ?? 0 })).sort((a, b) => b.after - b.before - (a.after - a.before))[0]
    const isLoad = xs.some((x) => ['cpu', 'mem', 'gpu', 'app-cpu', 'thermal', 'battery'].includes(x.detector))
    const hot = isLoad && rise && rise.after - rise.before >= 25 ? rise : null
    const bases = [...names].map((a) => ({ a, b: this.h.base(`cpu:${a}`) })).filter((x) => x.b && x.b.n >= 200)
    step('Compared with normal', [...xs.map((x) => `${short(x.resource)}: ${x.observed} (normal: ${x.expected})`), ...bases.map((x) => `${x.a} usually uses about ${Math.round(x.b!.mean)}% of a core`), ...(hot ? [`${hot.app} rose most when it began: ${Math.round(hot.before)}% to ${Math.round(hot.after)}%`] : [])].slice(0, 6).join('. ') + '.')

    const events = this.h.q<{ source: string; resource: string; detail: string; at: number }>("SELECT at, source, resource, detail FROM anom_events WHERE at BETWEEN ? AND ? AND source NOT IN ('detection','prediction') ORDER BY at LIMIT 200", began - HOUR, began + HOUR)
    const auto = this.automationFor(xs[0].key, began)
    const seen = this.h.q<{ n: number }>('SELECT COUNT(*) AS n FROM anom_anomalies WHERE key = ? AND id <> ?', xs[0].key, xs[0].id)[0].n
    const other = this.h.q<{ title: string }>(`SELECT title FROM anom_anomalies WHERE incident_id IS NOT ? AND began_at BETWEEN ? AND ? LIMIT 5`, id, began - HOUR, began + HOUR)
    step('Searched for related events', [events.length ? `${pl(events.length, 'event')} within an hour: ${events.slice(0, 4).map((e) => `${e.resource} (${e.source})`).join(', ')}` : 'Nothing else recorded within an hour', auto ? `your automation “${auto.name}” ran just before` : '', other.length ? `also open: ${other.map((o) => o.title).join('; ')}` : '', seen ? `the same thing happened ${pl(seen, 'time')} before` : 'first time'].filter(Boolean).join('; ') + '.')

    const causes = I.rankCauses({
      detectors: xs.map((x) => x.detector), hot, loose, signed, threat: xs.some((x) => x.detector === 'threat-ip'), automation: auto,
      housekeeping: I.HOUSEKEEPING.flatMap(([re, what]) => { const c = procs.filter((p) => re.test(p.name)).reduce((a, p) => a + p.cpu, 0); return c >= 25 ? [{ what, cpu: c }] : [] }),
      seenBefore: seen, markedNormal: this.h.q("SELECT 1 FROM anom_feedback WHERE key = ? AND verdict = 'false_positive'", xs[0].key).length > 0,
      newProgram: xs.some((x) => x.detector === 'new-program'), postureOff: xs.some((x) => x.detector === 'posture'), files: xs.some((x) => /^mass-/.test(x.detector)), leak: xs.find((x) => x.detector === 'leak')?.resource ?? null
    })
    step('Ranked the causes', causes.length ? causes.slice(0, 4).map((c, i) => `${i + 1}. ${c.title} (${c.support} support)`).join(' ') : 'The evidence does not point to a cause.')
    const advice = this.advice(xs, causes)
    step('Recommended', advice.join('; ') + '.')
    const worst = xs.some((x) => !x.endedAt)
    const summary = causes.length ? `Best supported: ${causes[0].title.charAt(0).toLowerCase()}${causes[0].title.slice(1)} (${causes[0].support} support). ${causes[0].for[0]}${causes[1] ? ` Next: ${causes[1].title.toLowerCase()}.` : ''}` : 'There is not enough evidence to name a cause.'
    const old = this.h.q<{ steps: string; severity: string }>('SELECT steps, severity FROM anom_investigations WHERE incident_id = ?', id)[0]
    const all = [...(old ? [...J<AgentStep[]>(old.steps), { at: t, title: old.severity === inc.severity ? 'Looked again' : 'The severity changed', result: 'Investigated again from the start with the newest evidence.' }] : []), ...steps].slice(-40)
    this.h.x("INSERT INTO anom_investigations (incident_id, state, started_at, updated_at, severity, steps, causes, summary, advice, checks, next_check) VALUES (?,'watching',?,?,?,?,?,?,?,0,?) ON CONFLICT(incident_id) DO UPDATE SET state = 'watching', updated_at = excluded.updated_at, severity = excluded.severity, steps = excluded.steps, causes = excluded.causes, summary = excluded.summary, advice = excluded.advice, checks = 0, next_check = excluded.next_check", id, t, t, inc.severity, JSON.stringify(all), JSON.stringify(causes), summary, JSON.stringify(advice), t + 10 * MIN)
    this.h.audit('JARVIS', 'investigated', inc.uid as string, summary)
    // An AI reading is optional, rare and capped, because it costs money.
    const cap = this.h.settings().aiPerDay
    if (cap > 0 && worst && A.sevRank(inc.severity as Severity) >= 3 && !inc.ai && this.h.ai.ready() && this.h.q<{ n: number }>("SELECT COUNT(*) AS n FROM anom_audit WHERE actor = 'JARVIS' AND action = 'AI review' AND at > ?", t - DAY)[0].n < cap) await this.h.ai.run(id).catch((e) => this.h.log('automatic AI review failed', e))
  }
  private advice(xs: Anomaly[], causes: I.Cause[]): string[] {
    const first: Record<string, string> = { harmful: 'Don’t enter passwords until this is cleared up, and consider ending the program', 'own-tool': 'If you recognise the program, choose “This is normal”', app: 'Save your work, then quit and reopen that app', leak: 'Save your work, then quit and reopen that app', automation: 'Pause that automation for a day and see whether this stops', macos: 'Wait: macOS housekeeping usually ends within an hour or two', tidy: 'Check the Trash if you didn’t move these files', setting: 'Turn the protection back on in System Settings → Privacy & Security', pattern: 'Look at what was running each time, under Timeline' }
    return [...new Set([...causes.slice(0, 2).map((c) => first[c.id]), ...xs.flatMap((x) => x.actions.filter((a) => a.permission === 'recommend').map((a) => a.label))].filter(Boolean))].slice(0, 5)
  }
  /** Is it still going on? Checked after 10 minutes, an hour and six hours. */
  private recheck(id: number, t: number): void {
    const v = this.h.q('SELECT * FROM anom_investigations WHERE incident_id = ?', id)[0]
    const inc = this.h.q('SELECT status FROM anom_incidents WHERE id = ?', id)[0]
    const xs = this.h.q('SELECT * FROM anom_anomalies WHERE incident_id = ?', id).map(this.h.row)
    const n = (v.checks as number) + 1
    const since = v.updated_at as number
    const going = xs.filter((x) => !x.endedAt || x.lastSeen > since)
    const closed = !['open', 'investigating', 'confirmed'].includes(inc?.status as string)
    const running = this.h.procs().filter((p) => xs.some((x) => x.detector === 'new-program' && x.entities.some((e) => e.id === p.path)))
    const text = closed ? 'Closed.' : going.length ? `Still going on: ${going.map((x) => x.title).join('; ')}.` : running.length ? `No new signals, but ${running[0].name} is still running.` : 'Back to normal: no new signals since the last check.'
    const end = closed || n >= 3
    this.h.x('UPDATE anom_investigations SET steps = ?, checks = ?, updated_at = ?, state = ?, next_check = ? WHERE incident_id = ?', JSON.stringify([...J<AgentStep[]>(v.steps), { at: t, title: end ? 'Final check' : `Check ${n}`, result: text }].slice(-40)), n, t, end ? 'done' : 'watching', end ? null : t + [10, 60, 360][n] * MIN, id)
  }
  investigation(id: number) {
    const v = this.h.q('SELECT * FROM anom_investigations WHERE incident_id = ?', id)[0]
    return v ? { state: v.state as string, startedAt: v.started_at as number, updatedAt: v.updated_at as number, steps: J<AgentStep[]>(v.steps), causes: J<I.Cause[]>(v.causes), summary: v.summary as string, advice: J<string[]>(v.advice), nextCheck: v.next_check as number | null } : null
  }

  // ======================================================== automations
  private ruleRuns(from: number, to: number): { name: string; at: number }[] {
    try {
      return this.h.q<{ name: string; at: string }>('SELECT r.name, x.at FROM autonomy_rule_runs x JOIN autonomy_rules r ON r.id = x.rule_id WHERE x.at BETWEEN ? AND ?', new Date(from).toISOString(), new Date(to).toISOString()).map((r) => ({ name: r.name, at: Date.parse(r.at) }))
    } catch { return [] }
  }
  private automationFor(key: string, began: number): I.CauseFacts['automation'] {
    const near = this.ruleRuns(began - 10 * MIN, began + MIN)
    if (!near.length) return null
    const times = this.h.q<{ t: number }>('SELECT began_at AS t FROM anom_anomalies WHERE key = ? AND began_at > ?', key, began - 30 * DAY).map((r) => r.t)
    const best = [...new Set(near.map((r) => r.name))].map((name) => ({ name, of: times.length, hits: times.filter((x) => this.ruleRuns(x - 10 * MIN, x + MIN).some((r) => r.name === name)).length })).sort((a, b) => b.hits - a.hits)[0]
    return { ...best, hits: Math.max(1, best.hits), of: Math.max(1, best.of) }
  }
  /** Monitor: an automation that keeps running just before the same slowdown. */
  automations(t: number): Detection[] {
    const runs = this.ruleRuns(t - 30 * DAY, t)
    const out: Detection[] = []
    if (!runs.length) return out
    const by = new Map<string, Row[]>()
    for (const r of this.h.q("SELECT key, title, began_at FROM anom_anomalies WHERE detector IN ('cpu','mem','gpu','app-cpu','thermal','tx','rx') AND status <> 'false_positive' AND began_at > ?", t - 30 * DAY)) by.set(r.key as string, [...(by.get(r.key as string) ?? []), r])
    const first = Math.min(...runs.map((r) => r.at))
    for (const [key, rs] of by) for (const name of new Set(runs.map((r) => r.name))) {
      const mine = runs.filter((r) => r.name === name)
      const hits = rs.filter((r) => mine.some((m) => m.at >= (r.began_at as number) - 10 * MIN && m.at <= (r.began_at as number) + MIN))
      const l = I.automationLink({ hits: hits.length, of: rs.length, runsPerDay: mine.length / Math.max(1, (t - first) / DAY), windowMin: 11 })
      if (l.suspicious) out.push({ key: `automation:${name}:${key}`, category: 'system', detector: 'automation-load', method: 'statistical', severity: 'low', confidence: l.confidence, title: `Your automation “${name}” may be causing a slowdown`, resource: name, resourceType: 'event', observed: `It ran just before ${hits.length} of ${rs.length} times: ${rs[0].title as string}`, expected: 'Automations that don’t slow the Mac down', value: hits.length, beganAt: Math.max(...hits.map((h) => h.began_at as number)), evidence: [`It runs ${(mine.length / Math.max(1, (t - first) / DAY)).toFixed(1)} times a day, so this many matches by chance is unlikely (below 1%).`], explanations: ['The automation starts heavy work', 'Both follow the same schedule without one causing the other'], actions: [{ id: 'review', label: 'Pause the automation for a day under Autonomy and see whether this stops', permission: 'recommend' }], entities: [{ type: 'event', id: `auto:${name}`, label: name }] })
    }
    return out
  }

  // ======================================================== workflows
  workflows(): I.Workflow[] {
    if (!this.h.q('SELECT 1 FROM anom_workflows LIMIT 1').length) for (const { name, enabled, ...spec } of I.DEFAULT_WORKFLOWS) this.h.x('INSERT INTO anom_workflows (name, enabled, spec) VALUES (?,?,?)', name, enabled ? 1 : 0, JSON.stringify(spec))
    return this.h.q('SELECT * FROM anom_workflows ORDER BY id').map((r) => ({ id: r.id as number, name: r.name as string, enabled: !!r.enabled, ...J<Omit<I.Workflow, 'id' | 'name' | 'enabled'>>(r.spec) }))
  }
  saveWorkflow(w: Omit<I.Workflow, 'id'> & { id?: number }): void {
    const { id, name, enabled, ...spec } = w
    if (id) this.h.x('UPDATE anom_workflows SET name = ?, enabled = ?, spec = ? WHERE id = ?', name, enabled ? 1 : 0, JSON.stringify(spec), id)
    else this.h.x('INSERT INTO anom_workflows (name, enabled, spec) VALUES (?,?,?)', name, enabled ? 1 : 0, JSON.stringify(spec))
    this.h.audit('you', id ? 'changed a workflow' : 'added a workflow', name, `${enabled ? 'on' : 'off'}: ${spec.steps.join(', ')}`)
  }
  deleteWorkflow(id: number): void {
    // Kept as "off" when it is the last one, or the built-in ones would come back.
    if (this.workflows().length === 1) this.h.x('UPDATE anom_workflows SET enabled = 0 WHERE id = ?', id)
    else this.h.x('DELETE FROM anom_workflows WHERE id = ?', id)
    this.h.audit('you', 'removed a workflow', String(id), 'done')
  }
  workflowRuns() {
    return this.h.q<{ id: number; name: string; anomaly_id: number; at: number; ok: number; result: string }>('SELECT id, name, anomaly_id, at, ok, result FROM anom_workflow_runs ORDER BY id DESC LIMIT 60')
  }
  approvals() {
    return this.h.q<{ id: number; anomaly_id: number; action_id: string; label: string; asked_at: number; title: string; incident_id: number | null }>(`SELECT p.*, a.title, a.incident_id FROM anom_approvals p JOIN anom_anomalies a ON a.id = p.anomaly_id WHERE p.status = 'waiting' AND a.status IN ${OPEN} ORDER BY p.id DESC LIMIT 30`)
  }
  decideApproval(anomalyId: number, actionId: string, status: 'approved' | 'declined'): void {
    this.h.x('UPDATE anom_approvals SET status = ?, decided_at = ? WHERE anomaly_id = ? AND action_id = ?', status, Date.now(), anomalyId, actionId)
    if (status === 'declined') this.h.audit('you', 'declined an action', `anomaly ${anomalyId}`, actionId)
  }
  /** Run matching workflows for new anomalies. Each runs at most once every six hours for the same thing. */
  async respond(ids: number[], t = Date.now()): Promise<void> {
    for (const id of ids.slice(0, 10)) {
      const r = this.h.q('SELECT * FROM anom_anomalies WHERE id = ?', id)[0]
      if (!r) continue
      const a = this.h.row(r)
      for (const w of this.workflows()) {
        const times = this.h.q<{ n: number }>('SELECT COUNT(*) AS n FROM anom_anomalies WHERE key = ? AND detected_at > ?', a.key, t - w.days * DAY)[0].n
        if (!I.workflowMatches(w, a, times) || this.h.q('SELECT 1 FROM anom_workflow_runs WHERE workflow_id = ? AND key = ? AND at > ? LIMIT 1', w.id, a.key, t - 6 * HOUR).length) continue
        const lines: string[] = []
        let ok = true
        for (const s of w.steps) {
          try { lines.push(`${I.STEP_LABEL[s]}: ${await this.step(s, a, t)}`) } catch (e) { ok = false; lines.push(`${I.STEP_LABEL[s]}: failed (${(e as Error).message})`) }
        }
        this.h.x('INSERT INTO anom_workflow_runs (workflow_id, name, anomaly_id, key, at, ok, result) VALUES (?,?,?,?,?,?,?)', w.id, w.name, id, a.key, t, ok ? 1 : 0, lines.join('\n'))
        this.h.audit('JARVIS', `workflow “${w.name}”`, a.uid, ok ? 'finished' : 'finished with a problem')
      }
    }
  }
  private async step(s: I.Step, a: Anomaly, t: number): Promise<string> {
    if (s === 'notify') {
      // The engine already announces high and critical findings; saying it twice would be noise.
      if (A.sevRank(a.severity) < 3) this.h.notify(a.title, `${a.observed}.`, 'info')
      return A.sevRank(a.severity) < 3 ? 'sent' : 'already sent when it was found'
    }
    if (s === 'diagnostics') {
      if (!a.incidentId) return 'nothing to collect'
      if (!this.investigation(a.incidentId)) await this.investigate(a.incidentId, t)
      return this.investigation(a.incidentId)?.summary ?? 'collected'
    }
    if (s === 'storage') return (await this.storage(t)).lines.slice(0, 5).join('; ') || 'no large folders found'
    if (s === 'report') return `“${this.report(a.category === 'system' ? 'optimization' : 'investigations', t).title}” saved under Reports`
    const act = a.actions.filter((x) => x.permission === 'approval')
    for (const x of act) this.h.x('INSERT OR IGNORE INTO anom_approvals (anomaly_id, action_id, label, asked_at) VALUES (?,?,?,?)', a.id, x.id, x.label, t)
    return act.length ? `waiting for your approval: ${act.map((x) => x.label).join(', ')}` : 'JARVIS has no safe fix to offer for this'
  }
  /** Size of the app-data folders, and what grew since last time. Personal folders are left alone. */
  async storage(t = Date.now()): Promise<{ lines: string[]; rows: { path: string; kb: number; grew: number | null }[] }> {
    const lib = join(homedir(), 'Library')
    const dirs: string[] = []
    for (const d of ['Caches', 'Application Support', 'Developer', 'Logs']) for (const f of await readdir(join(lib, d), { withFileTypes: true }).catch(() => [])) if (f.isDirectory() && !GUARDED.test(f.name)) dirs.push(join(lib, d, f.name))
    if (existsSync('/Applications')) for (const f of await readdir('/Applications').catch(() => [])) if (f.endsWith('.app')) dirs.push(join('/Applications', f))
    const { out } = await this.h.P.run('/usr/bin/du', ['-sk', ...dirs.slice(0, 600)], 60_000)
    const prev = new Map(this.h.q<{ path: string; kb: number }>('SELECT path, kb FROM anom_storage s WHERE at = (SELECT MAX(at) FROM anom_storage WHERE path = s.path AND at < ?)', t - HOUR).map((r) => [r.path, r.kb]))
    const rows = out.split('\n').map((l) => l.match(/^(\d+)\t(.+)$/)).filter((m) => m !== null).map((m) => ({ path: m[2], kb: Number(m[1]), grew: prev.has(m[2]) ? Number(m[1]) - prev.get(m[2])! : null })).filter((r) => r.kb >= 50 * 1024)
    for (const r of rows) this.h.x('INSERT OR REPLACE INTO anom_storage (path, at, kb) VALUES (?,?,?)', r.path, t, r.kb)
    this.h.x('DELETE FROM anom_storage WHERE at < ?', t - 60 * DAY)
    rows.sort((a, b) => (b.grew ?? 0) - (a.grew ?? 0) || b.kb - a.kb)
    return { rows: rows.slice(0, 20), lines: rows.slice(0, 10).map((r) => `${basename(r.path).replace(/\.app$/, '')} (${short(join(r.path, '..'))}): ${A.bytes(r.kb * 1024)}${r.grew && r.grew > 10240 ? `, grew ${A.bytes(r.grew * 1024)}` : ''}`) }
  }

  // ======================================================== did the fix work?
  fixed(key: string, title: string, what: string, t = Date.now()): void {
    this.h.x('INSERT INTO anom_fixes (key, title, what, at) VALUES (?,?,?,?)', key, title, what, t)
  }
  private checkFixes(t: number): void {
    for (const f of this.h.q<{ id: number; key: string; at: number }>('SELECT id, key, at FROM anom_fixes WHERE result IS NULL')) {
      const back = this.h.q('SELECT 1 FROM anom_anomalies WHERE key = ? AND (detected_at > ? OR (ended_at IS NULL AND last_seen > ?)) LIMIT 1', f.key, f.at + 5 * MIN, f.at + 30 * MIN).length > 0
      if (back || t - f.at > 7 * DAY) this.h.x('UPDATE anom_fixes SET result = ?, checked_at = ? WHERE id = ?', back ? 'came back' : 'worked', t, f.id)
    }
  }
  fixes() {
    return this.h.q<{ id: number; title: string; what: string; at: number; result: string | null }>('SELECT id, title, what, at, result FROM anom_fixes ORDER BY id DESC LIMIT 50')
  }

  // ======================================================== learning
  tuningFor(detector: string): number {
    const r = this.h.q<{ s: string; n: number }>("SELECT status AS s, COUNT(*) AS n FROM anom_anomalies WHERE detector = ? AND status IN ('false_positive','confirmed') GROUP BY status", detector)
    return I.tuning({ falseAlarms: r.find((x) => x.s === 'false_positive')?.n ?? 0, real: r.find((x) => x.s === 'confirmed')?.n ?? 0 })
  }
  learning() {
    const cov = this.h.coverage()
    const suggestions: { rule: Omit<A.CustomRule, 'id'>; why: string }[] = []
    const rules = new Set(this.h.q<{ metric: string }>('SELECT metric FROM anom_rules').map((r) => r.metric))
    const d = this.h.disk()
    if (d && !rules.has('disk') && d.pct < 25) suggestions.push({ rule: { name: 'Free space is getting low', metric: 'disk', op: '<', threshold: Math.max(10, Math.round(d.freeGb * 0.6)), minutes: 10, severity: 'medium', enabled: true }, why: `Only ${Math.round(d.pct)}% of the disk is free. The built-in warning waits until 5%.` })
    if (!rules.has('battery') && this.h.series('battery', Date.now() - 14 * DAY).some((p) => p.v > 0 && p.v < 8)) suggestions.push({ rule: { name: 'Battery is low', metric: 'battery', op: '<', threshold: 15, minutes: 2, severity: 'low', enabled: true }, why: 'The battery went below 8% in the last two weeks.' })
    const mem = this.h.series('mem', Date.now() - 7 * DAY).map((p) => p.v)
    if (!rules.has('mem') && mem.length > 500 && A.quantile(mem, 0.9) >= 88) suggestions.push({ rule: { name: 'Memory is nearly full', metric: 'mem', op: '>', threshold: 95, minutes: 10, severity: 'medium', enabled: true }, why: 'Memory is often above 88%, so JARVIS has learned that as normal and won’t report it.' })
    const how: Record<string, string> = { permissions: 'Allow JARVIS Full Disk Access in System Settings → Privacy & Security', files: 'Choose a folder under Watched folders', transactions: 'Import a bank statement in Finance', portfolio: 'Add your holdings in TickR', rules: 'Add a rule, or use a suggestion', automations: 'Nothing to do until you use automations' }
    return {
      baselines: this.h.q<{ key: string; n: number; mean: number; m2: number; updated_at: number }>("SELECT * FROM anom_baselines WHERE key LIKE 'cpu:%' ORDER BY mean DESC LIMIT 60").map((b) => ({ key: b.key, app: b.key.slice(4), minutes: b.n, mean: b.mean, sd: b.n > 1 ? Math.sqrt(b.m2 / (b.n - 1)) : 0, ready: b.n >= 200 })),
      tuned: this.h.q<{ detector: string }>("SELECT DISTINCT detector FROM anom_anomalies WHERE status = 'false_positive'").map((r) => ({ detector: r.detector, stricter: this.tuningFor(r.detector) })).filter((r) => r.stricter > 0),
      blind: cov.filter((c) => c.state !== 'on' && c.state !== 'starting').map((c) => ({ label: c.label, why: c.why ?? (c.state === 'off' ? 'You turned it off.' : c.state), fix: c.mode === 'unavailable' ? null : (how[c.id] ?? (c.state === 'off' ? 'Turn it on under Monitoring' : null)) })),
      suggestions
    }
  }
  resetBaseline(key: string): void {
    this.h.x('DELETE FROM anom_baselines WHERE key = ?', key)
    this.h.audit('you', 'reset one learned pattern', key, 'JARVIS starts learning it again')
  }

  // ======================================================== digital health
  digital(): { score: number | null; coverage: number; parts: I.HealthPart[] } {
    const t = Date.now()
    const cov = this.h.coverage()
    const active = this.h.list({ status: 'active', days: 3650, limit: 500 })
    const recent = this.h.list({ days: 14, limit: 1000 }).filter((x) => x.status !== 'false_positive')
    const see = (...ids: string[]) => { const xs = cov.filter((c) => ids.includes(c.id)); return xs.length ? xs.filter((c) => c.state === 'on').length / xs.length : 0 }
    const part = (id: string, label: string, coverage: number, minus: number, evidence: string[]): I.HealthPart => ({ id, label, coverage, score: coverage ? Math.max(0, Math.round(100 - minus)) : null, evidence })
    const say = (xs: Anomaly[], none: string) => (xs.length ? xs.slice(0, 3).map((x) => `${x.title} (${x.severity}).`) : [none])
    const hist = this.h.q<{ n: number; c: number | null; m: number | null; hot: number }>('SELECT COUNT(*) AS n, AVG(cpu) AS c, AVG(mem) AS m, SUM(CASE WHEN thermal >= 2 THEN 1 ELSE 0 END) AS hot FROM sys_history WHERE t > ?', t - 7 * DAY)[0]
    const panics = recent.filter((x) => x.detector === 'crash-mac')
    const perf = active.filter((x) => ['cpu', 'mem', 'gpu', 'app-cpu', 'leak', 'automation-load'].includes(x.detector))
    const sec = active.filter((x) => ['security', 'file'].includes(x.category))
    const acc = active.filter((x) => x.category === 'account')
    const net = active.filter((x) => x.category === 'network')
    const crashes = recent.filter((x) => x.detector === 'crash')
    const post = this.h.posture()
    const off = post ? ([['gatekeeper', 'Gatekeeper', 20], ['sip', 'System Integrity Protection', 40], ['fileVault', 'Disk encryption (FileVault)', 15], ['firewall', 'The firewall', 10]] as const).filter(([k]) => post[k] === false) : []
    const disk = this.h.disk()
    const parts = [
      part('stability', 'Stability', see('crashes', 'power'), panics.length * 25 + (hist.n ? Math.min(30, (hist.hot / hist.n) * 300) : 0), [panics.length ? `The Mac restarted by itself ${pl(panics.length, 'time')} in two weeks.` : 'No whole-Mac crashes in two weeks.', hist.n ? `Hot for ${Math.round((hist.hot / hist.n) * 100)}% of the time this week.` : 'No heat history yet.']),
      part('performance', 'Performance', see('resources', 'apps'), I.penalty(perf) + (hist.m && hist.m > 85 ? 10 : 0), [...say(perf, 'No unusual load right now.'), ...(hist.c !== null ? [`This week: processor ${Math.round(hist.c)}%, memory ${Math.round(hist.m ?? 0)}% on average.`] : [])]),
      part('security', 'Security', see('programs', 'findings', 'posture', 'permissions', 'files'), I.penalty(sec) + off.reduce((a, x) => a + x[2], 0), [...say(sec, 'No open security findings.'), ...(post ? (off.length ? off.map((x) => `${x[1]} is off.`) : ['macOS’s own protections are on.']) : ['macOS’s protections have not been checked yet.'])]),
      part('accounts', 'Accounts', see('signins', 'macaccounts', 'connected', 'online', 'bank'), I.penalty(acc), [...say(acc, 'Nothing unusual with this Mac’s accounts.'), 'Online and bank sign-ins can’t be seen, so check those yourself.']),
      part('storage', 'Storage', disk ? 1 : 0, disk ? (disk.pct >= 20 ? 0 : disk.pct >= 10 ? (20 - disk.pct) * 3 : 30 + (10 - disk.pct) * 6) : 0, [disk ? `${disk.freeGb.toFixed(0)} GB free (${Math.round(disk.pct)}%).` : 'Not checked yet.']),
      part('apps', 'App reliability', see('crashes'), Math.min(70, crashes.length * 15), say(crashes, 'No app has been crashing repeatedly.')),
      part('network', 'Network', see('network', 'resources'), I.penalty(net), say(net, 'No unusual connections or traffic.'))
    ]
    return { ...I.digitalHealth(parts), parts }
  }
  /** Once an hour, for the history chart. */
  saveHealth(hour: number): void {
    const d = this.digital()
    if (d.score === null) return
    this.h.x("INSERT OR REPLACE INTO anom_metrics (metric, t, v) VALUES ('health', ?, ?)", hour, d.score)
    for (const p of d.parts) if (p.score !== null) this.h.x('INSERT OR REPLACE INTO anom_metrics (metric, t, v) VALUES (?, ?, ?)', `health:${p.id}`, hour, p.score)
  }

  // ======================================================== one process
  async process(pid: number) {
    if (!this.h.sys.process) throw new Error('Process details need the JARVIS Mac app.')
    const [d, io] = await Promise.all([this.h.sys.process(pid), this.h.diskIo ? this.h.diskIo().catch(() => null) : null])
    const app = this.h.appOf(d.proc)
    const b = this.h.base(`cpu:${app}`)
    const kind = d.signing?.kind
    const known = this.h.q<{ first_seen: number }>("SELECT first_seen FROM anom_known WHERE kind = 'program' AND key = ?", d.proc.path)[0]
    const verified = kind === 'apple' || kind === 'developer'
    const odd = suspiciousLocation(d.proc.path)
    const bad = d.assessment.verdict === 'CONFIRMED' || d.miner.verdict === 'CONFIRMED'
    return {
      pid, name: d.proc.name, app, path: d.proc.path, user: d.proc.user, cpu: d.proc.cpu, mem: d.proc.memBytes, startedAt: Date.now() - d.proc.ageSec * 1000,
      parent: d.parent, signing: d.signing, disk: io?.[pid] ?? null, connections: d.network.connections.slice(0, 20), trend: d.trend, growth: d.leakPerHour,
      normal: b && b.n >= 200 ? { mean: b.mean, minutes: b.n } : null, firstSeen: known?.first_seen ?? null, days: this.appDaily(app, Date.now() - 30 * DAY),
      verdict: bad ? { level: 'harmful', text: 'Confirmed harmful by System Intelligence. See its evidence there.' } : verified ? { level: 'known', text: `Made by a verified developer${d.signing?.authority ? `: ${d.signing.authority}` : ''}.` } : { level: 'unfamiliar', text: `Its maker can’t be verified${odd ? ', and it runs from an unusual folder' : ''}. That is unfamiliar, not proof of anything harmful.` },
      anomalies: this.h.list({ status: 'active', days: 3650 }).filter((a) => a.entities.some((e) => e.label === app || e.label === d.proc.name || e.id === d.proc.path)).map((a) => ({ id: a.id, title: a.title, severity: a.severity, incidentId: a.incidentId }))
    }
  }

  // ======================================================== timeline
  timeline(f: { category?: string; severity?: string; days?: number; resource?: string } = {}) {
    const since = Date.now() - (f.days ?? 7) * DAY
    const min = f.severity ? A.sevRank(f.severity as Severity) : 0
    const xs = this.h.list({ days: f.days ?? 7, limit: 400 }).filter((x) => (!f.category || x.category === f.category) && A.sevRank(x.severity) >= min)
    const ids = new Set(xs.map((x) => x.uid))
    const inc = new Map(this.h.q<{ id: number; uid: string; title: string; severity: Severity }>('SELECT id, uid, title, severity FROM anom_incidents WHERE updated_at > ?', since).map((i) => [i.id, i]))
    const mine = new Set(xs.map((x) => x.incidentId).filter((i) => i !== null))
    const incUid = new Map([...inc.values()].map((i) => [i.uid, i]))
    type T = { at: number; kind: 'found' | 'ended' | 'step' | 'decision' | 'action' | 'prediction' | 'event'; title: string; detail: string; severity: Severity | null; category: string | null; incidentId: number | null }
    const out: T[] = []
    for (const x of xs) {
      out.push({ at: x.detectedAt, kind: 'found', title: x.title, detail: `${x.observed}. Normal: ${x.expected}.`, severity: x.severity, category: x.category, incidentId: x.incidentId })
      if (A.LASTING.has(x.detector) && x.endedAt) out.push({ at: x.endedAt, kind: 'ended', title: `${x.resource}: back to normal`, detail: x.title, severity: null, category: x.category, incidentId: x.incidentId })
    }
    for (const v of this.h.q<{ incident_id: number; steps: string }>('SELECT incident_id, steps FROM anom_investigations WHERE updated_at > ?', since)) if (mine.has(v.incident_id)) for (const s of J<AgentStep[]>(v.steps)) if (/Ranked|check|Check|severity/.test(s.title)) out.push({ at: s.at, kind: 'step', title: s.title, detail: s.result, severity: null, category: null, incidentId: v.incident_id })
    for (const a of this.h.q<{ at: number; actor: string; action: string; target: string; result: string }>("SELECT at, actor, action, target, result FROM anom_audit WHERE at > ? AND actor = 'you' ORDER BY id DESC LIMIT 300", since)) {
      const i = incUid.get(a.target)
      if (ids.has(a.target) || (i && mine.has(i.id))) out.push({ at: a.at, kind: /marked/.test(a.action) ? 'decision' : 'action', title: `You: ${a.action}`, detail: a.result, severity: null, category: null, incidentId: i?.id ?? xs.find((x) => x.uid === a.target)?.incidentId ?? null })
    }
    if (!f.severity) {
      if (!f.category) for (const p of this.predictions()) if (p.createdAt > since) out.push({ at: p.createdAt, kind: 'prediction', title: `Prediction: ${p.title}`, detail: p.evidence[0], severity: null, category: null, incidentId: null })
      const cat: Record<string, string> = { process: 'security', files: 'file', network: 'network', signin: 'account' }
      for (const e of this.h.q<{ at: number; source: string; kind: string; resource: string; detail: string }>("SELECT at, source, kind, resource, detail FROM anom_events WHERE at > ? AND source NOT IN ('detection','prediction','action') ORDER BY id DESC LIMIT 150", since)) if (!f.category || cat[e.source] === f.category) out.push({ at: e.at, kind: 'event', title: `${short(e.resource)}: ${e.kind}`, detail: short(e.detail), severity: null, category: cat[e.source] ?? null, incidentId: null })
    }
    const want = f.resource?.trim().toLowerCase()
    return out.filter((x) => !want || `${x.title} ${x.detail}`.toLowerCase().includes(want)).sort((a, b) => b.at - a.at).slice(0, 300)
  }

  // ======================================================== reports: what changed, why it matters, what to do
  report(kind: ReportKind, t = Date.now(), save = true): { title: string; body: string } {
    const d = new Date(t)
    const xs = (days: number) => this.h.list({ days, limit: 1000 }).filter((x) => x.status !== 'false_positive')
    const S = (h: string, l: string[]) => (l.length ? `${h}\n${l.map((x) => `• ${x}`).join('\n')}` : '')
    const health = this.digital()
    const line = (x: Anomaly) => `${x.title}: ${x.observed} (normal: ${x.expected}). ${x.severity}, ${Math.round(x.confidence * 100)}% sure${x.endedAt || x.status === 'resolved' ? ', over' : ', still open'}.`
    const again = (days: number) => { const by = new Map<string, Anomaly[]>(); for (const x of xs(days)) by.set(x.key, [...(by.get(x.key) ?? []), x]); return [...by.values()].filter((v) => v.length > 1).sort((a, b) => b.length - a.length) }
    const todo = (l: Anomaly[]) => [...new Set(l.flatMap((x) => (x.incidentId ? this.investigation(x.incidentId)?.advice.slice(0, 1) : null) ?? x.actions.filter((a) => a.permission === 'recommend').map((a) => a.label).slice(0, 1)))].slice(0, 6)
    const pre = this.predictions('active')
    let title = ''
    let s: string[] = []
    const score = health.score === null ? 'Health: not enough data yet.' : `Health ${health.score}/100, with ${Math.round(health.coverage * 100)}% of areas visible.`
    if (kind === 'security') {
      const l = xs(30).filter((x) => ['security', 'network', 'file', 'account'].includes(x.category))
      const cov = this.h.coverage().filter((c) => ['security', 'network', 'file', 'account'].includes(c.category))
      title = 'Monthly security summary'
      s = [l.length ? `${pl(l.length, 'security finding')} in 30 days.` : 'No security findings in 30 days.', S('What changed', l.slice(0, 12).map(line)), S('Why it matters', [...health.parts.find((p) => p.id === 'security')!.evidence, ...cov.filter((c) => c.state !== 'on').map((c) => `Not watched: ${c.label}. ${c.why ?? ''}`.trim())]), S('What to do', todo(l).length ? todo(l) : ['Nothing needed. Check the sign-in pages of your online accounts yourself; JARVIS can’t see them.'])]
    } else if (kind === 'recurring') {
      const l = again(30)
      const f = this.fixes()
      title = 'Problems that keep coming back'
      s = [l.length ? `${pl(l.length, 'problem')} came back in the last 30 days.` : 'Nothing came back in the last 30 days.', S('What keeps happening', l.slice(0, 10).map((v) => `${v[0].title}: ${v.length} times, last ${fmt(Math.max(...v.map((x) => x.detectedAt)))}.`)), S('Did earlier fixes work?', f.slice(0, 10).map((x) => `${x.what} (${x.title}): ${x.result ?? 'too early to say'}.`)), S('What to do', todo(l.map((v) => v[0])))]
    } else if (kind === 'predictions') {
      const v = this.predictionView()
      title = 'What may be coming'
      s = [pre.length ? `${pl(pre.length, 'prediction')} right now. These are estimates, not events.` : 'No trend points to a coming problem.', S('What may happen', pre.map((p) => `${p.title}${p.eta ? `, between ${fmt(p.eta.from)} and ${fmt(p.eta.to)}` : ''}. ${Math.round(p.confidence * 100)}% confidence. ${p.evidence[0]}`)), S('Why it matters', [...new Set(pre.map((p) => p.consequences))]), S('What to do', [...new Set(pre.flatMap((p) => p.prevention.slice(0, 2)))]), S('How reliable these are', [v.scored ? `${Math.round(v.cameTrue! * 100)}% of ${v.scored} finished predictions came true.` : 'No prediction has finished yet, so there is no score.'])]
    } else if (kind === 'investigations') {
      const l = this.h.q<{ id: number; uid: string; title: string; severity: string; status: Status }>("SELECT id, uid, title, severity, status FROM anom_incidents WHERE status <> 'merged' AND updated_at > ? ORDER BY updated_at DESC LIMIT 15", t - 30 * DAY)
      title = 'Investigations'
      s = [l.length ? `${pl(l.length, 'investigation')} in 30 days.` : 'No investigations in 30 days.', ...l.map((i) => { const v = this.investigation(i.id); return S(`${i.title} (${i.severity}, ${i.status.replace('_', ' ')})`, v ? [v.summary, `Last step: ${v.steps[v.steps.length - 1].result}`, ...v.advice.slice(0, 2)] : ['Below the level that JARVIS investigates by itself.']) })]
    } else if (kind === 'optimization') {
      const l = xs(14).filter((x) => x.category === 'system')
      const heavy = this.h.q<{ app: string; c: number; m: number }>('SELECT app, SUM(cpu * n) / SUM(n) AS c, SUM(mem * n) / SUM(n) AS m FROM anom_app_daily WHERE day > ? GROUP BY app HAVING SUM(n) >= 30 ORDER BY c DESC LIMIT 6', t - 7 * DAY)
      const disk = this.h.q<{ path: string; kb: number }>('SELECT path, kb FROM anom_storage WHERE at = (SELECT MAX(at) FROM anom_storage) ORDER BY kb DESC LIMIT 6')
      title = 'Speed and storage report'
      s = [score, S('What slowed the Mac down', l.slice(0, 8).map(line)), S('Heaviest apps this week', heavy.map((h) => `${h.app}: ${Math.round(h.c)}% of a core, ${A.bytes(h.m)} on average.`)), S('Largest app folders', disk.map((r) => `${short(r.path)}: ${A.bytes(r.kb * 1024)}.`)), S('What to do', [...todo(l), ...pre.filter((p) => p.kind !== 'recurrence').flatMap((p) => p.prevention.slice(0, 1))])]
    } else {
      const days = kind === 'daily' ? 1 : 7
      const l = xs(days)
      const cpu = this.h.q<{ a: number | null; m: number | null }>('SELECT AVG(cpu) AS a, AVG(mem) AS m FROM sys_history WHERE t > ?', t - days * DAY)[0]
      const n = (v: Severity) => l.filter((x) => x.severity === v).length
      title = kind === 'daily' ? 'Daily system health' : 'Weekly system report'
      s = [`${score} ${l.length ? `${pl(l.length, 'unusual event')}: ${A.SEVERITIES.slice().reverse().filter((v) => n(v)).map((v) => `${n(v)} ${v}`).join(', ')}.` : 'Nothing unusual found.'}${cpu.a !== null ? ` Average processor use ${Math.round(cpu.a)}%, memory ${Math.round(cpu.m ?? 0)}%.` : ''}`, S('What changed', l.slice(0, 8).map(line)), S('Why it matters', health.parts.filter((p) => p.score !== null && p.score < 80).map((p) => `${p.label} ${p.score}/100: ${p.evidence[0]}`)), S('What may be coming', pre.slice(0, 4).map((p) => `${p.title}${p.eta ? ` around ${fmt(p.eta.mid)}` : ''} (${Math.round(p.confidence * 100)}% confidence).`)), S('What to do', todo(l))]
    }
    const body = s.filter(Boolean).join('\n\n')
    if (save) this.h.x('INSERT OR REPLACE INTO anom_reports (kind, period, at, title, body) VALUES (?,?,?,?,?)', kind, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, t, title, body)
    return { title, body }
  }
}
export const REPORTS = ['daily', 'weekly', 'security', 'recurring', 'predictions', 'investigations', 'optimization'] as const
export type ReportKind = (typeof REPORTS)[number]
