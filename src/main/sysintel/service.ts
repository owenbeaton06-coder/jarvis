// SYSTEM INTELLIGENCE — investigation, threat detection and optimisation on top of the existing System
// Monitor (which keeps sampling CPU/memory/GPU/thermal/battery; nothing here duplicates it).
// • A light tracker (one `ps` per minute) keeps per-process CPU/memory trends and writes a minute of
//   history to the database; every 10 minutes it runs a quiet check for miners, new startup items and
//   mining-pool connections. Its own cost is measured and shown.
// • Investigations are read-only. Every change (ending a process, disabling a startup item, moving a
//   file to quarantine, clearing caches) needs your explicit approval, is refused for critical macOS
//   processes and system files, and is written to the audit log. Quarantine can be undone.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import type BetterSqlite3 from 'better-sqlite3'
import { z } from 'zod'
import { assessMiner, assessProcess, CRITICAL, diagnoseHeat, leakSlope, MINER_ARGS, MINER_NAMES, processClass, remoteAccessTool, suspiciousLocation, type Assessment, type Connection, type Diagnosis, type LaunchItem, type ProcInfo, type ProcTrend, type Signing } from '@shared/sysintel'
import type { SystemDetail, SystemSample } from '@shared/system'
import * as P from './probe'

export interface SysIntelSettings {
  background: boolean
  /** Minutes between quiet checks (miners, startup items, pool connections). */
  checkEveryMin: number
  notify: boolean
}
const DEFAULTS: SysIntelSettings = { background: true, checkEveryMin: 10, notify: true }

export interface SysIntelDeps {
  db: BetterSqlite3.Database
  dataDir: string
  samples: (sinceMs: number) => SystemSample[]
  detail: () => Promise<SystemDetail>
  monitorPaused: () => boolean
  notify: (title: string, body: string) => void
  log: (m: string, e?: unknown) => void
  ai: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string> }
  trashItem: (abs: string) => Promise<void>
  quitApp: (name: string) => Promise<unknown>
  changed: () => void
}

const SYSTEM_PATH = /^\/(System|bin|sbin|Library\/Apple)\/|^\/usr\/(?!local\/)/
const now = () => new Date().toISOString()
const APPLE: Signing = { kind: 'apple', authority: 'Apple (macOS system, sealed volume)', teamId: null, identifier: null, notarized: null, gatekeeper: null, detail: 'Part of macOS on the sealed, read-only system volume.' }

export class SysIntel {
  private timer: NodeJS.Timeout | null = null
  private series = new Map<number, { name: string; path: string; first: number; pts: { t: number; cpu: number; mem: number }[] }>()
  private idle: { t: number; sec: number | null }[] = []
  private ticks = 0
  private cost = { lastMs: 0, avgMs: 0, n: 0, checkMs: 0 }
  private settingsFile: string
  private qDir: string
  private checking = false
  /** Anomaly Detection listens here, so the process list is read once a minute for both. */
  onTick: ((procs: ProcInfo[], t: number) => void) | null = null

  constructor(private d: SysIntelDeps) {
    this.settingsFile = join(d.dataDir, 'sysintel.json')
    this.qDir = join(d.dataDir, 'quarantine')
  }

  settings(): SysIntelSettings {
    try {
      return { ...DEFAULTS, ...JSON.parse(readFileSync(this.settingsFile, 'utf8')) }
    } catch {
      return DEFAULTS
    }
  }
  setSettings(p: Partial<SysIntelSettings>): SysIntelSettings {
    const s = { ...this.settings(), ...p, checkEveryMin: Math.max(5, Math.min(120, Math.round(p.checkEveryMin ?? this.settings().checkEveryMin))) }
    writeFileSync(this.settingsFile, JSON.stringify(s))
    this.stop()
    this.start()
    return s
  }

  start(): void {
    if (this.timer || !this.settings().background || process.platform !== 'darwin') return
    const loop = () => {
      this.timer = setTimeout(() => void this.tick().finally(() => this.timer && loop()), 60_000)
    }
    this.timer = setTimeout(() => void this.tick().finally(() => loop()), 15_000)
  }
  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  // ======================================================== tracker
  /** One cheap pass a minute: per-process trends + a history row. */
  async tick(): Promise<void> {
    const t0 = performance.now()
    try {
      const [procs, idle] = await Promise.all([P.processes(), P.idleSeconds()])
      const t = Date.now()
      this.idle.push({ t, sec: idle })
      this.idle = this.idle.filter((x) => x.t > t - 3 * 3600_000)
      const live = new Set<number>()
      // Keep series for the busiest and biggest processes only (bounded memory).
      const keep = new Set([...procs].sort((a, b) => b.cpu - a.cpu).slice(0, 40).concat([...procs].sort((a, b) => b.memBytes - a.memBytes).slice(0, 40)).map((p) => p.pid))
      for (const p of procs) {
        live.add(p.pid)
        if (!keep.has(p.pid) && !this.series.has(p.pid)) continue
        const s = this.series.get(p.pid) ?? { name: p.name, path: p.path, first: t, pts: [] }
        s.pts.push({ t, cpu: p.cpu, mem: p.memBytes })
        if (s.pts.length > 180) s.pts.shift()
        this.series.set(p.pid, s)
      }
      for (const pid of this.series.keys()) if (!live.has(pid)) this.series.delete(pid)
      // Minute history from the monitor's samples (the monitor already reads CPU, GPU, thermal…).
      const ss = this.d.samples(60_000)
      const avg = (k: keyof SystemSample) => {
        const v = ss.map((s) => s[k]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
      }
      const top = [...procs].sort((a, b) => b.cpu - a.cpu).slice(0, 5).map((p) => ({ n: p.name, c: Math.round(p.cpu), m: Math.round(p.memBytes / 1048576) }))
      const thermal = ss.length ? Math.max(...ss.map((s) => s.thermal ?? 0)) : null
      this.d.db.prepare('INSERT OR REPLACE INTO sys_history (t, cpu, mem, gpu, thermal, pressure, swap, battery, net_rx, net_tx, idle, top) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(Math.floor(t / 60_000) * 60_000, avg('cpu'), avg('mem'), avg('gpu'), thermal, null, null, avg('battery'), avg('rx'), avg('tx'), idle !== null && idle > 120 ? 1 : 0, JSON.stringify(top))
      this.onTick?.(procs, t)
      if (++this.ticks % 60 === 0) this.d.db.prepare('DELETE FROM sys_history WHERE t < ?').run(t - 30 * 86400_000)
      if (this.ticks % this.settings().checkEveryMin === 0) {
        const c0 = performance.now()
        await this.quietCheck().catch((e) => this.d.log('system intelligence check failed', e))
        this.cost.checkMs = Math.round(performance.now() - c0)
      }
    } catch (e) {
      this.d.log('system intelligence tick failed', e)
    } finally {
      const ms = performance.now() - t0
      this.cost = { ...this.cost, lastMs: Math.round(ms), n: this.cost.n + 1, avgMs: Math.round((this.cost.avgMs * this.cost.n + ms) / (this.cost.n + 1)) }
    }
  }

  trends(windowMin = 30): ProcTrend[] {
    const since = Date.now() - windowMin * 60_000
    const out: ProcTrend[] = []
    for (const [pid, s] of this.series) {
      const pts = s.pts.filter((p) => p.t >= since)
      if (!pts.length) continue
      out.push({ pid, name: s.name, path: s.path, avgCpu: pts.reduce((a, p) => a + p.cpu, 0) / pts.length, busyMin: pts.filter((p) => p.cpu >= 50).length, since: s.first, memNow: pts[pts.length - 1].mem, memGrowth: pts[pts.length - 1].mem - pts[0].mem, energy: null })
    }
    return out.sort((a, b) => b.avgCpu - a.avgCpu)
  }
  /** Per-process memory series kept by the tracker (for leak detection). */
  leakSeries() {
    return [...this.series].map(([pid, s]) => [pid, s] as const)
  }
  private observed(pid: number): { avg: number | null; min: number; idleBusy: boolean } {
    const s = this.series.get(pid)
    if (!s?.pts.length) return { avg: null, min: 0, idleBusy: false }
    const pts = s.pts.slice(-60)
    const idleAt = (t: number) => this.idle.find((x) => Math.abs(x.t - t) < 30_000)?.sec ?? 0
    const idleBusy = pts.filter((p) => p.cpu >= 60 && idleAt(p.t) > 120).length >= 5
    return { avg: pts.reduce((a, p) => a + p.cpu, 0) / pts.length, min: (pts[pts.length - 1].t - pts[0].t) / 60_000 + 1, idleBusy }
  }

  private async sign(p: Pick<ProcInfo, 'path'>): Promise<Signing> {
    return SYSTEM_PATH.test(p.path) ? APPLE : P.signing(p.path)
  }
  private async mapLimit<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(xs.length)
    let i = 0
    await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++
        out[k] = await fn(xs[k])
      }
    }))
    return out
  }

  // ======================================================== findings & audit
  private record(kind: string, a: Assessment): void {
    if (a.verdict === 'NORMAL') return
    const key = `${kind}:${a.path ?? a.subject}`
    const existing = this.d.db.prepare('SELECT id, status, verdict FROM sys_findings WHERE key = ?').get(key) as { id: number; status: string; verdict: string } | undefined
    if (existing) {
      this.d.db.prepare('UPDATE sys_findings SET verdict = ?, confidence = ?, summary = ?, evidence = ?, last_seen = ? WHERE id = ?').run(a.verdict, a.confidence, a.summary, JSON.stringify(a.evidence), now(), existing.id)
      return
    }
    this.d.db.prepare('INSERT INTO sys_findings (key, kind, verdict, subject, path, confidence, summary, evidence, first_seen, last_seen) VALUES (?,?,?,?,?,?,?,?,?,?)').run(key, kind, a.verdict, a.subject, a.path, a.confidence, a.summary, JSON.stringify(a.evidence), now(), now())
    if (this.settings().notify && (a.verdict === 'CONFIRMED' || a.verdict === 'HIGH RISK')) this.d.notify(`System Intelligence: ${a.verdict}`, a.summary)
    this.d.changed()
  }
  findings(status?: string) {
    return (this.d.db.prepare(`SELECT * FROM sys_findings ${status ? 'WHERE status = ?' : ''} ORDER BY last_seen DESC LIMIT 200`).all(...(status ? [status] : [])) as Record<string, unknown>[]).map((r) => ({ id: r.id as number, kind: r.kind as string, verdict: r.verdict as string, subject: r.subject as string, path: r.path as string | null, confidence: r.confidence as number, summary: r.summary as string, evidence: JSON.parse(r.evidence as string), status: r.status as string, firstSeen: r.first_seen as string, lastSeen: r.last_seen as string }))
  }
  setFinding(id: number, status: 'open' | 'dismissed' | 'resolved'): void {
    this.d.db.prepare('UPDATE sys_findings SET status = ? WHERE id = ?').run(status, id)
    this.audit('finding', `#${id}`, 'you', `marked ${status}`, true)
  }
  private audit(action: string, target: string, by: string, result: string, ok: boolean): void {
    this.d.db.prepare('INSERT INTO sys_audit (at, action, target, approved_by, result, ok) VALUES (?,?,?,?,?,?)').run(now(), action, target.slice(0, 500), by, result.slice(0, 1000), ok ? 1 : 0)
  }
  auditLog() {
    return (this.d.db.prepare('SELECT * FROM sys_audit ORDER BY id DESC LIMIT 200').all() as Record<string, unknown>[]).map((r) => ({ id: r.id as number, at: r.at as string, action: r.action as string, target: r.target as string, approvedBy: r.approved_by as string, result: r.result as string, ok: !!r.ok }))
  }

  // ======================================================== background check (quiet)
  private knownLaunch(): Set<string> {
    try {
      return new Set(JSON.parse(readFileSync(join(this.d.dataDir, 'sysintel-launch.json'), 'utf8')))
    } catch {
      return new Set()
    }
  }
  async quietCheck(): Promise<{ checked: number; flagged: number }> {
    if (this.checking) return { checked: 0, flagged: 0 }
    this.checking = true
    try {
      const procs = await P.processes()
      // Candidates: name/args match a miner, or sustained heavy CPU outside macOS itself.
      const cands = procs.filter((p) => MINER_NAMES.test(p.name) || MINER_ARGS.test(p.args) || (!SYSTEM_PATH.test(p.path) && (this.observed(p.pid).avg ?? 0) >= 80))
      let flagged = 0
      if (cands.length) {
        const conns = await P.connections().catch(() => [] as Connection[])
        const { items } = await P.launchItems().catch(() => ({ items: [] as LaunchItem[] }))
        for (const p of cands) {
          const a = await this.minerFor(p, conns, items)
          this.record('miner', a)
          if (a.verdict !== 'NORMAL') flagged++
        }
      }
      // New startup items since last check.
      const { items } = await P.launchItems()
      const known = this.knownLaunch()
      const first = known.size === 0
      for (const it of items) {
        if (known.has(it.plist) || first) continue
        const loc = it.program ? suspiciousLocation(it.program) : null
        this.record('startup', { pid: it.pid, subject: it.label, path: it.plist, verdict: loc || it.signing?.kind === 'unsigned' || it.programExists === false ? 'HIGH RISK' : 'INVESTIGATE', confidence: loc ? 0.7 : 0.5, evidence: [{ signal: 'New startup item', detail: `${it.plist} appeared and runs ${it.program ?? 'an unknown program'}.`, weight: 1 }, ...(loc ? [{ signal: 'Unusual location', detail: `The program ${loc}.`, weight: 1.5 }] : [])], summary: `A new item starts automatically: ${it.label}.` })
        flagged++
      }
      writeFileSync(join(this.d.dataDir, 'sysintel-launch.json'), JSON.stringify(items.map((i) => i.plist)))
      return { checked: cands.length, flagged }
    } finally {
      this.checking = false
    }
  }

  private async minerFor(p: ProcInfo, conns: Connection[], items: LaunchItem[]): Promise<Assessment> {
    const o = this.observed(p.pid)
    const gpu = this.d.samples(10 * 60_000).filter((s) => (s.gpu ?? 0) >= 60).length > 5
    return assessMiner({ proc: p, signing: await this.sign(p), sustainedCpu: o.avg ?? p.cpu, observedMin: o.min, busyWhileIdle: o.idleBusy, gpuHigh: gpu, connections: conns.filter((c) => c.pid === p.pid), persistent: items.find((i) => i.pid === p.pid || (i.program !== null && i.program === p.path)) ?? null })
  }

  // ======================================================== investigations
  /** Crypto-miner sweep: every process outside macOS’s sealed system is checked against all indicators. */
  async miners(): Promise<{ assessments: Assessment[]; scanned: number; note: string }> {
    const [procs, conns, launch] = await Promise.all([P.processes(), P.connections().catch(() => []), P.launchItems().catch(() => ({ items: [] as LaunchItem[], systemCount: 0 }))])
    const scan = procs.filter((p) => !SYSTEM_PATH.test(p.path) || MINER_NAMES.test(p.name) || MINER_ARGS.test(p.args))
    const res = await this.mapLimit(scan, 8, (p) => this.minerFor(p, conns, launch.items))
    for (const a of res) this.record('miner', a)
    const flagged = res.filter((a) => a.verdict !== 'NORMAL').sort((a, b) => rank(b.verdict) - rank(a.verdict) || b.confidence - a.confidence)
    this.audit('miner scan', `${scan.length} processes`, 'you', `${flagged.length} flagged`, true)
    return { assessments: flagged.length ? flagged : res.sort((a, b) => b.confidence - a.confidence).slice(0, 0), scanned: scan.length, note: `Checked ${scan.length} processes outside macOS’s sealed system (${procs.length - scan.length} macOS system processes are Apple-signed on a read-only volume). Signals: known miner names, mining command lines, mining-pool connections, unusual locations, signatures, startup persistence, sustained CPU, activity while idle, GPU. CPU use alone never marks a process as a miner. Connections of processes owned by other users need administrator rights and were not visible.` }
  }

  /** Security investigation: posture, unusual processes, remote access, startup items, listening ports, privacy grants. */
  /** Which apps macOS lets record the screen, use the camera and so on. */
  grants(): ReturnType<typeof P.privacyGrants> {
    return P.privacyGrants((path) => {
      try {
        const db = new Database(path, { readonly: true, fileMustExist: true })
        try {
          return db.prepare('SELECT client, service, auth_value AS auth FROM access').all() as { client: string; service: string; auth: number }[]
        } finally {
          db.close()
        }
      } catch {
        return null
      }
    })
  }
  async security(deep = false) {
    const [procs, conns, launch, posture] = await Promise.all([P.processes(), P.connections().catch(() => [] as Connection[]), P.launchItems(), P.posture(deep)])
    const outside = procs.filter((p) => !SYSTEM_PATH.test(p.path))
    const signs = await this.mapLimit(outside, 8, (p) => this.sign(p))
    const listening = conns.filter((c) => c.state === 'LISTEN')
    const assessments: Assessment[] = []
    outside.forEach((p, i) => {
      const a = assessProcess(p, signs[i], conns.filter((c) => c.pid === p.pid), launch.items.find((l) => l.pid === p.pid || l.program === p.path) ?? null, listening.filter((c) => c.pid === p.pid))
      if (a.verdict !== 'NORMAL') {
        assessments.push(a)
        this.record('security', a)
      }
    })
    const startup = launch.items.map((it) => {
      const loc = it.program ? suspiciousLocation(it.program) : null
      const issues = [loc && `program ${loc}`, it.programExists === false && 'its program is missing', it.signing && (it.signing.kind === 'unsigned' || it.signing.kind === 'adhoc') && 'unsigned program', remoteAccessTool(basename(it.program ?? '')) && 'remote-access software'].filter(Boolean) as string[]
      return { ...it, issues }
    })
    for (const s of startup.filter((x) => x.issues.length && !x.apple)) this.record('startup', { pid: s.pid, subject: s.label, path: s.plist, verdict: s.issues.length >= 2 ? 'HIGH RISK' : 'INVESTIGATE', confidence: 0.4 + s.issues.length * 0.15, evidence: s.issues.map((x) => ({ signal: 'Startup item', detail: x, weight: 1 })), summary: `${s.label} starts automatically: ${s.issues.join(', ')}.` })
    const remote = outside.filter((p) => remoteAccessTool(p.name)).map((p) => p.name)
    const grants = this.grants()
    this.audit('security investigation', deep ? 'deep' : 'standard', 'you', `${assessments.length} process finding(s)`, true)
    return {
      posture,
      assessments: assessments.sort((a, b) => rank(b.verdict) - rank(a.verdict)),
      startup,
      systemStartupCount: launch.systemCount,
      listening: listening.map((l) => ({ proc: l.proc, pid: l.pid, local: l.local })),
      remoteAccess: [...new Set(remote)],
      privacy: grants,
      scanned: outside.length,
      limits: ['This is an investigation of what is running and what starts automatically, not a full antivirus scan of every file — macOS does not offer apps an interface for that. XProtect (Apple’s scanner) runs on its own.', 'Network connections of processes owned by other users (root daemons) need administrator rights and are not visible.', ...(grants.restricted ? ['Privacy permissions (Screen Recording, Accessibility…) need Full Disk Access for JARVIS to read; open System Settings → Privacy & Security → Full Disk Access to allow it.'] : [])]
    }
  }

  /** Why is the Mac hot / slow / using battery? */
  async thermal() {
    const det = await this.d.detail()
    const h15 = this.d.samples(15 * 60_000)
    const cpuAvg15 = h15.length ? h15.reduce((a, s) => a + s.cpu, 0) / h15.length : det.cpu.load
    let busyMin = 0
    for (let i = h15.length - 1; i >= 0 && h15[i].cpu >= 50; i--) busyMin = (Date.now() - h15[i].t) / 60_000
    const hist = this.d.db.prepare('SELECT t, cpu FROM sys_history WHERE t > ? ORDER BY t DESC').all(Date.now() - 6 * 3600_000) as { t: number; cpu: number | null }[]
    for (const r of hist) if ((r.cpu ?? 0) >= 50) busyMin = Math.max(busyMin, (Date.now() - r.t) / 60_000)
    else break
    const energy = await P.energy().catch(() => new Map<number, number>())
    let trends = this.trends(15).map((t) => ({ ...t, energy: energy.get(t.pid) ?? null }))
    // Just started (no trend yet): use a live reading of every process instead.
    if (!trends.some((t) => t.avgCpu >= 10)) trends = (await P.processes()).filter((p) => p.cpu >= 10 || p.memBytes > 512 * 1048576).map((p) => ({ pid: p.pid, name: p.name, path: p.path, avgCpu: p.cpu, busyMin: 0, since: Date.now(), memNow: p.memBytes, memGrowth: 0, energy: energy.get(p.pid) ?? null }))
    const diag: Diagnosis[] = diagnoseHeat({ thermal: det.thermal.pressure, cpuNow: det.cpu.load, cpuAvg15, gpu: det.gpu.utilization, pressure: det.memory.pressure, swapUsedBytes: det.memory.swapUsed, charging: det.battery.state === 'charging', diskBusy: ((det.storage.readSec ?? 0) + (det.storage.writeSec ?? 0)) > 80 * 1024 * 1024, trends, busyMin, cores: det.info.cores.total })
    const topEnergy = [...energy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
    const names = new Map((await P.processes()).map((p) => [p.pid, p.name]))
    const baseline = this.baseline(new Date().getHours())
    return {
      thermal: det.thermal,
      cpu: { now: det.cpu.load, avg15: Math.round(cpuAvg15), baselineThisHour: baseline },
      gpu: det.gpu.utilization,
      memory: { pressure: det.memory.pressure, swapUsed: det.memory.swapUsed },
      battery: det.battery,
      energy: topEnergy.map(([pid, e]) => ({ pid, name: names.get(pid) ?? String(pid), impact: e })),
      diagnoses: diag,
      verdict: diag.length ? (diag.some((x) => x.severity === 'bad') ? 'Your Mac is working hard — details below.' : 'Some activity is adding load — details below.') : 'Nothing unusual: no heavy processes, normal thermal pressure.',
      limits: ['Apple silicon Macs do not expose CPU/GPU temperatures or fan speeds to apps without private interfaces; JARVIS uses macOS thermal pressure (what macOS itself uses to decide on throttling) and never invents temperatures.']
    }
  }

  /** Battery drain: energy impact now, plus what used the most CPU while on battery. */
  async battery() {
    const det = await this.d.detail()
    const energy = await P.energy()
    const procs = new Map((await P.processes()).map((p) => [p.pid, p]))
    const top = [...energy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([pid, e]) => ({ pid, name: procs.get(pid)?.name ?? String(pid), impact: e, cpu: procs.get(pid)?.cpu ?? null }))
    const hist = this.d.db.prepare('SELECT t, battery FROM sys_history WHERE t > ? AND battery IS NOT NULL ORDER BY t').all(Date.now() - 6 * 3600_000) as { t: number; battery: number }[]
    let drainPerHour: number | null = null
    if (hist.length > 10) {
      const seg = hist.slice(-60)
      const dt = (seg[seg.length - 1].t - seg[0].t) / 3600_000
      const db = seg[0].battery - seg[seg.length - 1].battery
      if (dt > 0.25 && db > 0) drainPerHour = Math.round((db / dt) * 10) / 10
    }
    return { battery: det.battery, top, drainPerHour, advice: [...(top[0] && top[0].impact > 20 ? [`${top[0].name} has the highest energy impact right now (${top[0].impact.toFixed(0)}).`] : []), ...(det.gpu.utilization !== null && det.gpu.utilization > 40 ? ['The GPU is busy, which uses a lot of power.'] : []), ...(det.battery.maxCapacityPct !== null && det.battery.maxCapacityPct < 80 ? [`The battery holds ${det.battery.maxCapacityPct}% of its original charge${det.battery.condition ? ` (${det.battery.condition})` : ''}; an older battery drains faster.`] : []), 'Lowering screen brightness and closing apps you are not using helps most.'] }
  }

  /** Normal CPU for this hour of day (median of the last 14 days), learned from history. */
  baseline(hour: number): number | null {
    const rows = this.d.db.prepare('SELECT t, cpu FROM sys_history WHERE t > ? AND cpu IS NOT NULL').all(Date.now() - 14 * 86400_000) as { t: number; cpu: number }[]
    const v = rows.filter((r) => new Date(r.t).getHours() === hour).map((r) => r.cpu).sort((a, b) => a - b)
    return v.length >= 30 ? Math.round(v[Math.floor(v.length / 2)]) : null
  }

  async processList() {
    const [procs, energy] = await Promise.all([P.processes(), P.energy().catch(() => new Map<number, number>())])
    const outside = procs.filter((p) => !SYSTEM_PATH.test(p.path))
    const signs = new Map((await this.mapLimit(outside, 8, async (p) => [p.pid, await this.sign(p)] as const)))
    return procs.map((p) => {
      const s = SYSTEM_PATH.test(p.path) ? APPLE : (signs.get(p.pid) ?? null)
      return { ...p, energy: energy.get(p.pid) ?? null, cls: processClass(p, s), signer: s?.kind === 'apple' ? 'Apple' : (s?.authority?.replace(/^Developer ID Application: /, '') ?? (s?.kind === 'adhoc' ? 'ad-hoc' : s?.kind === 'unsigned' ? 'unsigned' : null)), critical: CRITICAL.test(p.name), suspicious: suspiciousLocation(p.path) }
    })
  }

  async process(pid: number) {
    const procs = await P.processes()
    const p = procs.find((x) => x.pid === pid)
    if (!p) throw new Error('That process is no longer running.')
    const [s, conns, launch, energy] = await Promise.all([this.sign(p), P.connections(pid).catch(() => []), P.launchItems().catch(() => ({ items: [] as LaunchItem[], systemCount: 0 })), P.energy().catch(() => new Map<number, number>())])
    const parent = procs.find((x) => x.pid === p.ppid)
    const persistent = launch.items.find((l) => l.pid === p.pid || l.program === p.path) ?? null
    const ser = this.series.get(pid)
    const leak = ser ? leakSlope(ser.pts.map((x) => ({ t: x.t, mem: x.mem }))) : null
    return {
      proc: p,
      parent: parent ? { pid: parent.pid, name: parent.name, path: parent.path } : null,
      children: procs.filter((x) => x.ppid === pid).map((x) => ({ pid: x.pid, name: x.name })).slice(0, 50),
      signing: s,
      cls: processClass(p, s),
      critical: CRITICAL.test(p.name),
      energy: energy.get(pid) ?? null,
      network: { connections: conns },
      startup: persistent,
      trend: ser ? ser.pts.map((x) => ({ t: x.t, cpu: x.cpu, mem: x.mem })) : [],
      leakPerHour: leak,
      assessment: assessProcess(p, s, conns, persistent, conns.filter((c) => c.state === 'LISTEN')),
      miner: assessMiner({ proc: p, signing: s, sustainedCpu: this.observed(pid).avg, observedMin: this.observed(pid).min, busyWhileIdle: this.observed(pid).idleBusy, gpuHigh: false, connections: conns, persistent })
    }
  }

  /** Plain-English explanation of a process (AI when available, using only the facts collected — command lines are redacted). */
  async explain(pid: number): Promise<string> {
    const x = await this.process(pid)
    const facts = `Name: ${x.proc.name}\nPath: ${x.proc.path}\nParent: ${x.parent?.name ?? '?'}\nUser: ${x.proc.user}\nSigned: ${x.signing.detail}\nClass: ${x.cls}\nCPU: ${x.proc.cpu}%\nMemory: ${Math.round(x.proc.memBytes / 1048576)} MB\nRunning for: ${Math.round(x.proc.ageSec / 60)} min\nStarts automatically: ${x.startup ? x.startup.plist : 'no'}\nNetwork connections: ${x.network.connections.length}\nCommand line (redacted): ${x.proc.args.slice(0, 400)}\nAssessment: ${x.assessment.verdict} — ${x.assessment.evidence.map((e) => e.detail).join(' ')}`
    if (!this.d.ai.ready()) return `${x.assessment.summary}\n\n${facts}\n\n(Connect an AI provider in Settings for a plain-English explanation.)`
    return this.d.ai.complete({ system: 'You are JARVIS explaining a macOS process to a non-technical user. Use only the facts given. Say what it is (if recognisable), whether it is normal, why it uses its resources, and what to do (if anything). 4–6 short sentences. Never invent facts; if unsure, say so.', prompt: facts, maxTokens: 400 })
  }

  async startup() {
    const [launch, login] = await Promise.all([P.launchItems(), Promise.resolve(null)])
    void login
    return { ...launch, items: launch.items.map((i) => ({ ...i, issues: [i.program && suspiciousLocation(i.program), i.programExists === false && 'program missing (left over from an uninstalled app)', i.signing && (i.signing.kind === 'unsigned' || i.signing.kind === 'adhoc') && 'unsigned', i.keepAlive && !i.apple && 'kept running at all times'].filter(Boolean) as string[] })) }
  }
  loginItems() {
    return P.loginItems()
  }

  async network() {
    const [conns, bytes] = await Promise.all([P.connections(), P.networkBytes().catch(() => new Map())])
    const by = new Map<number, { pid: number; proc: string; connections: number; remotes: Set<string>; listening: string[] }>()
    for (const c of conns) {
      const e = by.get(c.pid) ?? { pid: c.pid, proc: c.proc, connections: 0, remotes: new Set<string>(), listening: [] }
      e.connections++
      if (c.remote) e.remotes.add(`${c.remote}:${c.remotePort}`)
      if (c.state === 'LISTEN') e.listening.push(c.local)
      by.set(c.pid, e)
    }
    const rows = [...by.values()].map((e) => ({ ...e, remotes: [...e.remotes].slice(0, 20), rx: bytes.get(e.pid)?.rx ?? null, tx: bytes.get(e.pid)?.tx ?? null }))
    const unusual = conns.filter((c) => c.remote && (/^(\d+\.){3}\d+$/.test(c.remote) || c.remote.includes(':')) && c.remotePort !== null && ![80, 443, 53, 123, 993, 587, 465, 5223, 22, 5228].includes(c.remotePort) && c.state === 'ESTABLISHED')
    return { processes: rows.sort((a, b) => (b.tx ?? 0) + (b.rx ?? 0) - ((a.tx ?? 0) + (a.rx ?? 0))), unusual: unusual.map((c) => ({ proc: c.proc, pid: c.pid, remote: `${c.remote}:${c.remotePort}` })), note: 'Your own processes only; root daemons need administrator rights. “Unusual” means an established connection on an uncommon port — often normal (games, chat, developer tools), worth a look if you don’t recognise the app.' }
  }

  /** Optimisation recommendations (nothing is changed here). */
  async recommendations() {
    const [procs, launch] = await Promise.all([this.processList(), P.launchItems()])
    const trends = this.trends(30)
    const recs: { id: string; kind: 'close' | 'restart' | 'startup' | 'cache' | 'update' | 'memory'; title: string; why: string; action: null | { type: 'terminate' | 'quit' | 'disable-startup' | 'trash-cache'; target: string; pid?: number } }[] = []
    for (const t of trends.filter((t) => t.avgCpu >= 60 && t.busyMin >= 10)) {
      const p = procs.find((x) => x.pid === t.pid)
      if (!p || p.critical || p.cls === 'macOS system') continue
      recs.push({ id: `cpu:${t.pid}`, kind: 'close', title: `${t.name} has used ${Math.round(t.avgCpu)}% CPU for ${t.busyMin} min`, why: 'Constant heavy CPU use heats the Mac and drains the battery. If you are not using it, quit it.', action: p.path.includes('.app/') ? { type: 'quit', target: p.path.match(/\/([^/]+)\.app\//)?.[1] ?? p.name, pid: p.pid } : { type: 'terminate', target: p.name, pid: p.pid } })
    }
    for (const [pid, s] of this.series) {
      const slope = leakSlope(s.pts.map((x) => ({ t: x.t, mem: x.mem })))
      const p = procs.find((x) => x.pid === pid)
      if (slope && slope > 300 * 1048576 && p && !p.critical && p.memBytes > 1024 ** 3) recs.push({ id: `leak:${pid}`, kind: 'restart', title: `${s.name} keeps growing (${(slope / 1048576).toFixed(0)} MB/hour, now ${(p.memBytes / 1024 ** 3).toFixed(1)} GB)`, why: 'Memory that only grows is a sign of a leak. Restarting the app releases it.', action: p.path.includes('.app/') ? { type: 'quit', target: p.path.match(/\/([^/]+)\.app\//)?.[1] ?? p.name, pid } : null })
    }
    for (const p of [...procs].sort((a, b) => b.memBytes - a.memBytes).slice(0, 5)) if (p.memBytes > 2 * 1024 ** 3 && !p.critical && p.cls !== 'macOS system' && !recs.some((r) => r.id.endsWith(`:${p.pid}`))) recs.push({ id: `mem:${p.pid}`, kind: 'memory', title: `${p.name} is using ${(p.memBytes / 1024 ** 3).toFixed(1)} GB of memory`, why: 'Quitting large apps you are not using frees memory for the rest.', action: p.path.includes('.app/') ? { type: 'quit', target: p.path.match(/\/([^/]+)\.app\//)?.[1] ?? p.name, pid: p.pid } : null })
    for (const it of launch.items.filter((i) => i.scope === 'user-agent' && !i.apple)) {
      if (it.programExists === false) recs.push({ id: `startup:${it.plist}`, kind: 'startup', title: `Leftover startup item: ${it.label}`, why: 'Its program no longer exists (usually left behind by an uninstalled app). Disabling it is safe.', action: { type: 'disable-startup', target: it.plist } })
      else if (it.keepAlive || it.runAtLoad) recs.push({ id: `startup:${it.plist}`, kind: 'startup', title: `${it.label} starts automatically${it.keepAlive ? ' and is kept running' : ''}`, why: 'If you don’t need it at login, disabling it saves memory and battery. It can be restored from quarantine.', action: { type: 'disable-startup', target: it.plist } })
    }
    return { recommendations: recs, startupOthers: launch.items.filter((i) => i.scope !== 'user-agent' && !i.apple).map((i) => ({ label: i.label, plist: i.plist, scope: i.scope })), note: 'System-wide startup items (/Library) need an administrator to change; JARVIS lists them but only changes your own.' }
  }
  cacheList() {
    return P.caches()
  }
  async softwareUpdates(): Promise<{ updates: string[]; raw: string }> {
    const r = await P.run('/usr/sbin/softwareupdate', ['-l'], 120_000)
    const ups = [...(r.out + r.err).matchAll(/^\s*\* Label: (.+)$/gm)].map((m) => m[1])
    this.audit('check software updates', 'macOS', 'you', `${ups.length} available`, true)
    return { updates: ups, raw: (r.out + r.err).slice(0, 4000) }
  }

  // ======================================================== actions (approval required)
  private approved(confirmed: unknown, what: string): void {
    if (confirmed !== true) throw new Error(`${what} needs your explicit approval.`)
  }
  async terminate(pid: number, confirmed: boolean, force = false, by = 'you'): Promise<string> {
    this.approved(confirmed, 'Ending a process')
    const p = (await P.processes()).find((x) => x.pid === pid)
    if (!p) throw new Error('That process is no longer running.')
    if (CRITICAL.test(p.name) || pid < 100 || pid === process.pid || pid === process.ppid) throw new Error(`${p.name} is a critical process; JARVIS never ends it.`)
    if (SYSTEM_PATH.test(p.path)) throw new Error(`${p.name} is part of macOS; JARVIS does not end system processes.`)
    if (p.user !== P.me()) throw new Error(`${p.name} belongs to ${p.user}; only your own processes can be ended.`)
    try {
      process.kill(pid, force ? 'SIGKILL' : 'SIGTERM')
      this.audit(force ? 'force-quit process' : 'end process', `${p.name} (${pid}) ${p.path}`, by, 'signal sent', true)
      return `Asked ${p.name} to ${force ? 'stop immediately' : 'quit'}.`
    } catch (e) {
      this.audit('end process', `${p.name} (${pid})`, by, (e as Error).message, false)
      throw e
    }
  }
  async quit(name: string, confirmed: boolean, by = 'you'): Promise<string> {
    this.approved(confirmed, 'Quitting an app')
    await this.d.quitApp(name)
    this.audit('quit app', name, by, 'asked to quit', true)
    return `Asked ${name} to quit.`
  }
  private stash(src: string, kind: string): string {
    mkdirSync(this.qDir, { recursive: true })
    const dest = join(this.qDir, `${Date.now()}-${basename(src)}`)
    renameSync(src, dest)
    this.d.db.prepare('INSERT INTO sys_quarantine (original, stored, kind, at) VALUES (?,?,?,?)').run(src, dest, kind, now())
    return dest
  }
  /** Stop one of your startup items and move its plist to JARVIS’s quarantine (restorable). */
  async disableStartup(plist: string, confirmed: boolean, by = 'you'): Promise<string> {
    this.approved(confirmed, 'Changing startup items')
    const dir = join(homedir(), 'Library/LaunchAgents')
    if (dirname(plist) !== dir || !plist.endsWith('.plist') || !existsSync(plist)) throw new Error('Only your own startup items (~/Library/LaunchAgents) can be changed; system-wide ones need an administrator.')
    const uid = process.getuid?.() ?? 501
    await P.run('/bin/launchctl', ['bootout', `gui/${uid}`, plist], 10000)
    const dest = this.stash(plist, 'startup')
    this.audit('disable startup item', plist, by, `moved to ${dest}`, true)
    this.d.changed()
    return `Disabled ${basename(plist)}. It is kept in quarantine and can be restored.`
  }
  /** Move a file you own (not system software) to quarantine and remove its execute permission. */
  async quarantineFile(path: string, confirmed: boolean, by = 'you'): Promise<string> {
    this.approved(confirmed, 'Quarantining software')
    if (!path.startsWith(homedir() + '/') && !/^\/(private\/)?(tmp|var\/folders)\//.test(path) && !path.startsWith('/Users/Shared/')) throw new Error('JARVIS only quarantines files in your home folder, temporary folders or /Users/Shared — never system or /Applications software (move apps to the Trash yourself).')
    if (!existsSync(path)) throw new Error('That file no longer exists.')
    const dest = this.stash(path, 'file')
    await P.run('/bin/chmod', ['-R', 'a-x', dest])
    this.audit('quarantine', path, by, `moved to ${dest}`, true)
    return `Moved ${basename(path)} to quarantine (not executable). It can be restored.`
  }
  quarantine() {
    return this.d.db.prepare('SELECT id, original, stored, kind, at, restored_at AS restoredAt FROM sys_quarantine ORDER BY id DESC').all() as { id: number; original: string; stored: string; kind: string; at: string; restoredAt: string | null }[]
  }
  async restore(id: number, confirmed: boolean): Promise<string> {
    this.approved(confirmed, 'Restoring from quarantine')
    const q = this.d.db.prepare('SELECT * FROM sys_quarantine WHERE id = ?').get(id) as { original: string; stored: string; kind: string; restored_at: string | null } | undefined
    if (!q || q.restored_at) throw new Error('Nothing to restore.')
    if (existsSync(q.original)) throw new Error(`${q.original} exists again; not overwriting it.`)
    mkdirSync(dirname(q.original), { recursive: true })
    renameSync(q.stored, q.original)
    if (q.kind === 'file') await P.run('/bin/chmod', ['u+x', q.original])
    if (q.kind === 'startup') await P.run('/bin/launchctl', ['bootstrap', `gui/${process.getuid?.() ?? 501}`, q.original], 10000)
    this.d.db.prepare('UPDATE sys_quarantine SET restored_at = ? WHERE id = ?').run(now(), id)
    this.audit('restore', q.original, 'you', 'restored', true)
    return `Restored ${basename(q.original)}.`
  }
  async trashCaches(paths: string[], confirmed: boolean): Promise<string> {
    this.approved(confirmed, 'Clearing caches')
    const base = join(homedir(), 'Library/Caches') + '/'
    let n = 0
    for (const p of paths) {
      if (!p.startsWith(base) || p.slice(base.length).includes('/') || !existsSync(p)) continue
      await this.d.trashItem(p)
      n++
    }
    this.audit('clear caches', paths.join(', '), 'you', `${n} moved to the Trash`, true)
    return `Moved ${n} cache folder(s) to the Trash. Apps rebuild caches as needed.`
  }

  // ======================================================== health & history
  async health() {
    const [det, posture, thermal] = await Promise.all([this.d.detail(), P.posture(false), this.thermal()])
    const open = this.findings('open')
    const parts: { area: string; score: number; note: string }[] = []
    parts.push({ area: 'CPU', score: det.cpu.load > 85 ? 50 : det.cpu.load > 60 ? 75 : 100, note: `${Math.round(det.cpu.load)}% now, ${thermal.cpu.avg15}% over 15 min` })
    parts.push({ area: 'Memory', score: det.memory.pressure === 'critical' ? 30 : det.memory.pressure === 'warning' ? 65 : 100, note: `pressure ${det.memory.pressure ?? 'unknown'}, ${(det.memory.used / 1024 ** 3).toFixed(1)} of ${(det.memory.total / 1024 ** 3).toFixed(0)} GB` })
    parts.push({ area: 'Thermal', score: !det.thermal.pressure || det.thermal.pressure === 'nominal' ? 100 : det.thermal.pressure === 'moderate' ? 70 : 40, note: `thermal pressure ${det.thermal.pressure ?? 'unknown'}` })
    const freePct = det.storage.total && det.storage.available !== null ? (det.storage.available / det.storage.total) * 100 : null
    parts.push({ area: 'Storage', score: freePct === null ? 100 : freePct < 5 ? 30 : freePct < 10 ? 60 : 100, note: freePct === null ? 'unknown' : `${freePct.toFixed(0)}% free` })
    if (det.battery.present) parts.push({ area: 'Battery', score: det.battery.maxCapacityPct === null ? 100 : det.battery.maxCapacityPct < 80 ? 60 : 100, note: det.battery.maxCapacityPct !== null ? `${det.battery.maxCapacityPct}% capacity, ${det.battery.cycleCount ?? '?'} cycles` : 'healthy' })
    const sec = [posture.gatekeeper, posture.sip, posture.fileVault, posture.firewall].filter((x) => x === false).length
    parts.push({ area: 'Security settings', score: 100 - sec * 20, note: [posture.gatekeeper === false && 'Gatekeeper off', posture.sip === false && 'SIP off', posture.fileVault === false && 'FileVault off', posture.firewall === false && 'firewall off'].filter(Boolean).join(', ') || 'Gatekeeper, SIP, FileVault and firewall on' })
    const bad = open.filter((f) => f.verdict === 'CONFIRMED' || f.verdict === 'HIGH RISK').length
    parts.push({ area: 'Findings', score: bad ? 30 : open.length ? 80 : 100, note: open.length ? `${open.length} open (${bad} high risk)` : 'none open' })
    const score = Math.round(parts.reduce((a, p) => a + p.score, 0) / parts.length)
    const summary = `Health ${score}/100. ${parts.filter((p) => p.score < 100).map((p) => `${p.area}: ${p.note}`).join('; ') || 'Everything looks good.'}`
    this.d.db.prepare('INSERT INTO sys_reports (at, kind, score, summary, detail) VALUES (?,?,?,?,?)').run(now(), 'health', score, summary, JSON.stringify(parts))
    return { score, parts, summary, posture, thermal: thermal.diagnoses, findings: open.slice(0, 20), monitorCost: this.cost }
  }
  history(sinceMs: number) {
    return (this.d.db.prepare('SELECT * FROM sys_history WHERE t > ? ORDER BY t').all(Date.now() - Math.min(sinceMs, 30 * 86400_000)) as Record<string, unknown>[]).map((r) => ({ t: r.t as number, cpu: r.cpu as number | null, mem: r.mem as number | null, gpu: r.gpu as number | null, thermal: r.thermal as number | null, battery: r.battery as number | null, rx: r.net_rx as number | null, tx: r.net_tx as number | null, idle: !!r.idle, top: JSON.parse(r.top as string) as { n: string; c: number; m: number }[] }))
  }
  reports() {
    return this.d.db.prepare('SELECT id, at, kind, score, summary FROM sys_reports ORDER BY id DESC LIMIT 60').all()
  }
  status() {
    return { settings: this.settings(), running: !!this.timer, tracked: this.series.size, cost: this.cost, historyRows: (this.d.db.prepare('SELECT COUNT(*) AS n FROM sys_history').get() as { n: number }).n }
  }
  /** One line for the daily briefing when something needs attention. */
  briefing(): { level: 'info' | 'warn' | 'critical'; text: string }[] {
    const open = this.findings('open').filter((f) => f.verdict === 'CONFIRMED' || f.verdict === 'HIGH RISK')
    return open.length ? [{ level: open.some((f) => f.verdict === 'CONFIRMED') ? 'critical' : 'warn', text: `System Intelligence: ${open.length} high-risk finding(s) — ${open.slice(0, 2).map((f) => f.subject).join(', ')}.` }] : []
  }

  // ======================================================== RPC
  handlers() {
    const n = (v: unknown) => z.number().int().nonnegative().parse(v)
    return {
      'sysi.status': () => this.status(),
      'sysi.setSettings': (p: Partial<SysIntelSettings>) => this.setSettings(z.object({ background: z.boolean().optional(), checkEveryMin: z.number().optional(), notify: z.boolean().optional() }).parse(p)),
      'sysi.health': () => this.health(),
      'sysi.processes': () => this.processList(),
      'sysi.process': (pid: number) => this.process(n(pid)),
      'sysi.explain': (pid: number) => this.explain(n(pid)),
      'sysi.thermal': () => this.thermal(),
      'sysi.battery': () => this.battery(),
      'sysi.miners': () => this.miners(),
      'sysi.security': (deep?: boolean) => this.security(!!deep),
      'sysi.startup': () => this.startup(),
      'sysi.loginItems': () => this.loginItems(),
      'sysi.network': () => this.network(),
      'sysi.recommendations': () => this.recommendations(),
      'sysi.caches': () => this.cacheList(),
      'sysi.updates': () => this.softwareUpdates(),
      'sysi.history': (sinceMs: number) => this.history(n(sinceMs)),
      'sysi.reports': () => this.reports(),
      'sysi.findings': (status?: string) => this.findings(status ? z.enum(['open', 'dismissed', 'resolved']).parse(status) : undefined),
      'sysi.setFinding': (id: number, status: 'open' | 'dismissed' | 'resolved') => this.setFinding(n(id), z.enum(['open', 'dismissed', 'resolved']).parse(status)),
      'sysi.audit': () => this.auditLog(),
      'sysi.terminate': (pid: number, confirmed: boolean, force?: boolean) => this.terminate(n(pid), confirmed === true, !!force),
      'sysi.quit': (name: string, confirmed: boolean) => this.quit(z.string().min(1).max(200).parse(name), confirmed === true),
      'sysi.disableStartup': (plist: string, confirmed: boolean) => this.disableStartup(z.string().max(1000).parse(plist), confirmed === true),
      'sysi.quarantineFile': (path: string, confirmed: boolean) => this.quarantineFile(z.string().max(2000).parse(path), confirmed === true),
      'sysi.quarantine': () => this.quarantine(),
      'sysi.restore': (id: number, confirmed: boolean) => this.restore(n(id), confirmed === true),
      'sysi.trashCaches': (paths: string[], confirmed: boolean) => this.trashCaches(z.array(z.string().max(2000)).max(100).parse(paths), confirmed === true),
      'sysi.check': () => this.quietCheck()
    }
  }
}

const rank = (v: string) => ['NORMAL', 'INVESTIGATE', 'HIGH RISK', 'CONFIRMED'].indexOf(v)
