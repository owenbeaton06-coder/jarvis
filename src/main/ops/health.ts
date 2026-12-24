// App health: what is measured while JARVIS runs, checks of its own parts, known flaws in its packages, and
// recommendations about how it is built. It reads and reports. It never changes code, settings or packages.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type Database from 'better-sqlite3'
import type { ArchMap, Check, MethodStat, Recommendation } from '@shared/ops/arch'
import { recommend } from '@shared/ops/arch'
import { redact } from '../autonomy/service'

export interface HealthDeps {
  db: Database.Database
  arch: ArchMap
  /** Every method JARVIS offers and whether something answers it. */
  methods: () => { offered: string[]; answered: Set<string> }
  connections: () => { id: string; label: string; state: Check['state']; detail: string; fix: string | null }[]
  hubProblems: () => Map<string, string>
  agents: () => { failedToday: number; lastError: string | null; enabled: boolean }
  jobs: () => { paused: boolean; breakers: { kind: string }[] }
  lists: () => boolean
  onVulnerable: (v: { id: string; package: string; severity: string; summary: string }) => void
  changed: () => void
  log: (m: string, e?: unknown) => void
  fetch: typeof fetch
  osv?: string
  now?: () => Date
}
type Row = Record<string, unknown>
export interface Flaw { id: string; package: string; version: string; severity: string; summary: string; fixed: string | null; direct: boolean }
const DAY = 86400_000
const SEV: Record<string, string> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }

export class AppHealth {
  private buf = new Map<string, { calls: number; errors: number; ms: number; max: number; last: string | null }>()
  private timer: NodeJS.Timeout | null = null
  constructor(private d: HealthDeps) {}
  private now() { return this.d.now?.() ?? new Date() }
  start(): void { if (this.timer) return; this.timer = setInterval(() => this.flush(), 60_000); this.timer.unref?.() }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; try { this.flush() } catch { /* the database may already be closed */ } }

  /** Times one call. Only the method's name, time and error text are kept, never what was sent. */
  meter(method: string, ms: number, error: string | null): void {
    const b = this.buf.get(method) ?? { calls: 0, errors: 0, ms: 0, max: 0, last: null }
    b.calls++; b.ms += ms; b.max = Math.max(b.max, ms)
    if (error) { b.errors++; b.last = scrub(error) }
    this.buf.set(method, b)
  }
  fault(place: string, message: string): void {
    this.d.db.prepare('INSERT INTO ops_faults (at, place, message) VALUES (?, ?, ?) ON CONFLICT(place, message) DO UPDATE SET n = n + 1, at = excluded.at').run(this.now().toISOString(), place.slice(0, 80), scrub(message))
    this.d.db.prepare('DELETE FROM ops_faults WHERE id NOT IN (SELECT id FROM ops_faults ORDER BY at DESC LIMIT 200)').run()
  }
  flush(): void {
    if (!this.buf.size) return
    const day = this.now().toISOString().slice(0, 10)
    const p = this.d.db.prepare('INSERT INTO ops_methods (day, method, calls, errors, ms, max_ms, last_error) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(day, method) DO UPDATE SET calls = calls + excluded.calls, errors = errors + excluded.errors, ms = ms + excluded.ms, max_ms = max(max_ms, excluded.max_ms), last_error = coalesce(excluded.last_error, last_error)')
    this.d.db.transaction(() => { for (const [m, b] of this.buf) p.run(day, m, b.calls, b.errors, b.ms, b.max, b.last); this.d.db.prepare('DELETE FROM ops_methods WHERE day < ?').run(new Date(+this.now() - 30 * DAY).toISOString().slice(0, 10)) })()
    this.buf.clear()
  }
  methods(days = 7): MethodStat[] {
    this.flush()
    return (this.d.db.prepare('SELECT method, sum(calls) AS calls, sum(errors) AS errors, sum(ms) / sum(calls) AS avgMs, max(max_ms) AS maxMs, max(last_error) AS lastError FROM ops_methods WHERE day >= ? GROUP BY method ORDER BY sum(ms) DESC').all(new Date(+this.now() - days * DAY).toISOString().slice(0, 10)) as MethodStat[])
  }

  checks(): Check[] {
    const db = this.d.db, out: Check[] = []
    const since = new Date(+this.now() - 7 * DAY).toISOString()
    const guard = (id: string, group: Check['group'], label: string, f: () => Omit<Check, 'id' | 'group' | 'label'>) => { try { out.push({ id, group, label, ...f() }) } catch (e) { out.push({ id, group, label, state: 'bad', detail: `The check itself failed: ${scrub((e as Error).message)}`, fix: null }) } }
    const n = (sql: string, ...a: unknown[]) => Number((db.prepare(sql).get(...a) as Row | undefined)?.n ?? 0)
    guard('db', 'Core', 'Database', () => { const r = db.pragma('quick_check(1)', { simple: true }); return r === 'ok' ? { state: 'ok', detail: `Reads and writes correctly. ${(size(db) / 1e6).toFixed(0)} MB.`, fix: null } : { state: 'bad', detail: `Damaged: ${String(r).slice(0, 160)}`, fix: 'Restore a backup from Archive Centre → Backups.' } })
    guard('links', 'Core', 'Links between records', () => { const x = db.pragma('foreign_key_check') as unknown[]; return x.length ? { state: 'warn', detail: `${x.length} record${x.length === 1 ? ' points' : 's point'} to something that is gone.`, fix: null } : { state: 'ok', detail: 'Every record points to something that exists.', fix: null } })
    guard('methods', 'Core', 'Internal methods', () => { const m = this.d.methods(); const gone = m.offered.filter((x) => !m.answered.has(x)); return gone.length ? { state: 'bad', detail: `Nothing answers: ${gone.slice(0, 6).join(', ')}`, fix: 'This build is incomplete. Install it again.' } : { state: 'ok', detail: `All ${m.offered.length.toLocaleString('en-CA')} methods have something that answers them.`, fix: null } })
    guard('failing', 'Core', 'Failed requests', () => { const m = this.methods(1); const e = m.reduce((a, x) => a + x.errors, 0), c = m.reduce((a, x) => a + x.calls, 0); const w = [...m].sort((a, b) => b.errors - a.errors)[0]; return !e ? { state: 'ok', detail: `${c.toLocaleString('en-CA')} requests since yesterday, none failed.`, fix: null } : { state: e / c > 0.05 ? 'warn' : 'ok', detail: `${e} of ${c.toLocaleString('en-CA')} requests failed since yesterday. Most often ${w.method}: ${w.lastError ?? 'no reason given'}`, fix: null } })
    guard('screens', 'Screens', 'Screen errors', () => { const f = db.prepare('SELECT place, message, n FROM ops_faults WHERE at >= ? ORDER BY at DESC').all(since) as { place: string; message: string; n: number }[]; return f.length ? { state: 'warn', detail: `${f.length} different error${f.length === 1 ? '' : 's'} in 7 days. Latest on ${f[0].place}: ${f[0].message}`, fix: null } : { state: 'ok', detail: 'No screen has crashed in 7 days.', fix: null } })
    guard('build', 'Core', 'This build', () => ({ state: 'ok', detail: `Version ${this.d.arch.version}${this.d.arch.commit ? ` (${this.d.arch.commit})` : ''}, built ${new Date(this.d.arch.builtAt).toLocaleDateString('en-CA')}.`, fix: null }))
    guard('jobs', 'Background work', 'Background jobs', () => { const f = db.prepare("SELECT j.title, count(*) AS n FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.status = 'failed' AND e.at >= ? GROUP BY j.title ORDER BY n DESC").all(since) as { title: string; n: number }[]; const j = this.d.jobs(); return j.paused ? { state: 'off', detail: 'Paused, so nothing scheduled runs.', fix: 'Resume them in Automations.', open: { deck: 'automations' } } : f.length ? { state: 'warn', detail: `Failed in 7 days: ${f.slice(0, 3).map((x) => `${x.title} (${x.n}×)`).join(', ')}`, fix: null, open: { deck: 'automations' } } : { state: 'ok', detail: `${n("SELECT count(*) AS n FROM jobs WHERE status = 'scheduled'")} scheduled, none failed in 7 days.`, fix: null } })
    guard('flows', 'Background work', 'Workflows', () => { const f = n("SELECT count(*) AS n FROM ops_runs WHERE status = 'failed' AND test = 0 AND started_at >= ?", since), on = n('SELECT count(*) AS n FROM ops_flows WHERE enabled = 1'), p = n('SELECT count(*) AS n FROM ops_flows WHERE paused IS NOT NULL'); return f || p ? { state: 'warn', detail: `${f} failed run${f === 1 ? '' : 's'} in 7 days${p ? `, ${p} stopped by the loop guard` : ''}.`, fix: 'Open Workflows to see why and try again.', open: { view: 'command', focus: 'flows' } } : { state: on ? 'ok' : 'off', detail: on ? `${on} on, none failed in 7 days.` : 'None is switched on.', fix: null, open: { view: 'command', focus: 'flows' } } })
    guard('agents', 'Background work', 'Agents', () => { const a = this.d.agents(); return !a.enabled ? { state: 'off', detail: 'The Agent Workforce is switched off.', fix: null, open: { view: 'workforce' } } : a.failedToday ? { state: 'warn', detail: `${a.failedToday} failed today.${a.lastError ? ` Last: ${scrub(a.lastError)}` : ''}`, fix: null, open: { view: 'workforce' } } : { state: 'ok', detail: 'No agent has failed today.', fix: null, open: { view: 'workforce' } } })
    guard('events', 'Background work', 'Event Hub', () => { const p = [...this.d.hubProblems()]; return p.length ? { state: 'warn', detail: p.slice(0, 2).map(([k, v]) => `${k}: ${scrub(v)}`).join(' · '), fix: null } : { state: 'ok', detail: `${n('SELECT count(*) AS n FROM ops_events WHERE at >= ?', since)} events in 7 days.`, fix: null } })
    guard('packages', 'Core', 'Packages', () => { const at = this.checkedAt(); const v = this.vulnerable().filter((x) => x.severity === 'high' || x.severity === 'critical'); return !at ? { state: 'off', detail: 'Not checked for known flaws yet.', fix: 'Press “Check packages”.' } : v.length ? { state: 'warn', detail: `${v.length} serious known flaw${v.length === 1 ? '' : 's'}: ${[...new Set(v.map((x) => x.package))].slice(0, 4).join(', ')}`, fix: 'Update them in the next JARVIS version.' } : { state: 'ok', detail: `No serious known flaw in ${this.d.arch.packages.filter((p) => !p.dev).length} packages.`, fix: null } })
    for (const c of this.d.connections()) out.push({ ...c, group: 'Connections' })
    return out
  }

  // ---------------- packages (osv.dev, the open vulnerability database) ----------------
  private kv(k: string): string | null { return (this.d.db.prepare('SELECT value FROM ops_kv WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null }
  checkedAt(): string | null { return this.kv('packages.at') }
  vulnerable(): { id: string; package: string; version: string; severity: string; summary: string; fixed: string | null; direct: boolean; dev: boolean }[] {
    return (this.d.db.prepare("SELECT * FROM ops_vulns ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, package").all() as Row[]).map((r) => ({ id: String(r.id), package: String(r.package), version: String(r.version), severity: String(r.severity), summary: String(r.summary), fixed: r.fixed as string | null, direct: !!r.direct, dev: !!r.dev }))
  }
  private async lookUp(ps: { name: string; version: string; direct: boolean }[]): Promise<Flaw[]> {
    const base = this.d.osv ?? 'https://api.osv.dev'
    const hits: { p: (typeof ps)[number]; id: string }[] = []
    for (let i = 0; i < ps.length; i += 500) {
      const part = ps.slice(i, i + 500)
      const r = await this.d.fetch(`${base}/v1/querybatch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: part.map((p) => ({ version: p.version, package: { name: p.name, ecosystem: 'npm' } })) }), signal: AbortSignal.timeout(30_000) }).catch(() => { throw new Error('The vulnerability database could not be reached.') })
      if (!r.ok) throw new Error(`The vulnerability database answered ${r.status}.`)
      const j = (await r.json()) as { results?: { vulns?: { id: string }[] }[] }
      if (!Array.isArray(j.results) || j.results.length !== part.length) throw new Error('The vulnerability database sent an answer JARVIS does not understand.')
      j.results.forEach((x, k) => { for (const v of x.vulns ?? []) hits.push({ p: part[k], id: v.id }) })
    }
    const info = new Map<string, Row>()
    const ids = [...new Set(hits.map((h) => h.id))].slice(0, 200)
    for (let i = 0; i < ids.length; i += 8) await Promise.all(ids.slice(i, i + 8).map(async (id) => { const r = await this.d.fetch(`${base}/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null); if (r?.ok) info.set(id, (await r.json()) as Row) }))
    return hits.filter((h) => !info.get(h.id)?.withdrawn).map((h) => {
      const v = info.get(h.id)
      return { id: h.id, package: h.p.name, version: h.p.version, severity: SEV[String((v?.database_specific as Row | undefined)?.severity ?? '').toUpperCase()] ?? 'unknown', summary: String(v?.summary ?? 'Details could not be read.').slice(0, 300), fixed: fixFor(v, h.p.name, h.p.version), direct: h.p.direct }
    })
  }
  /** One of your own projects, only when you ask. Packages that are not public are never named to anyone. */
  async checkProject(dir: string): Promise<{ name: string; checked: number; skipped: number; flaws: Flaw[] }> {
    const f = join(dir, 'package-lock.json')
    if (!existsSync(f)) throw new Error('That folder has no package-lock.json. JARVIS can check npm projects that have one.')
    if (statSync(f).size > 30e6) throw new Error('That package-lock.json is too large.')
    const { packages, skipped } = lockPackages(readFileSync(f, 'utf8'))
    const flaws = packages.length ? await this.lookUp(packages) : []
    const rank = ['critical', 'high', 'medium', 'low', 'unknown']
    return { name: basename(dir), checked: packages.length, skipped, flaws: flaws.sort((a, b) => rank.indexOf(a.severity) - rank.indexOf(b.severity) || a.package.localeCompare(b.package)) }
  }
  /** Sends only public package names and versions of JARVIS itself, which are the same for everyone. */
  async checkPackages(): Promise<{ checked: number; found: number }> {
    // Tools used only for building are not part of the installed app.
    const ps = this.d.arch.packages.filter((p) => !p.dev)
    const found = await this.lookUp(ps)
    const old = new Set((this.d.db.prepare('SELECT id, package, version FROM ops_vulns').all() as Row[]).map((r) => `${r.id}|${r.package}|${r.version}`))
    const at = this.now().toISOString()
    const fresh: { id: string; package: string; severity: string; summary: string }[] = []
    this.d.db.transaction(() => {
      this.d.db.prepare('DELETE FROM ops_vulns').run()
      for (const h of found) {
        this.d.db.prepare('INSERT OR REPLACE INTO ops_vulns (id, package, version, severity, summary, fixed, direct, dev, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(h.id, h.package, h.version, h.severity, h.summary, h.fixed, h.direct ? 1 : 0, 0, at)
        if (!old.has(`${h.id}|${h.package}|${h.version}`)) fresh.push(h)
      }
      this.d.db.prepare("INSERT INTO ops_kv (key, value) VALUES ('packages.at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(at)
    })()
    for (const f of fresh) this.d.onVulnerable(f)
    this.d.changed()
    return { checked: ps.length, found: this.vulnerable().length }
  }
  /** Once a week by itself, if public security lists are allowed in the Cybersecurity Centre. */
  async weekly(): Promise<void> { const at = this.checkedAt(); if (!this.d.lists() || (at && +this.now() - Date.parse(at) < 7 * DAY)) return; await this.checkPackages().catch((e) => this.d.log('package check failed', e)) }

  recommendations(): Recommendation[] {
    const db = this.d.db
    const since = new Date(+this.now() - 7 * DAY).toISOString()
    const kinds = db.prepare('SELECT kind, count(*) AS n FROM notifications WHERE read_at IS NULL GROUP BY kind ORDER BY n DESC').all() as { kind: string; n: number }[]
    const unread = kinds.reduce((a, k) => a + k.n, 0)
    return recommend(this.d.arch, {
      methods: this.methods(), vulnerable: this.vulnerable(), dbBytes: size(db),
      failedJobs: db.prepare("SELECT j.title, count(*) AS n, max(e.message) AS error FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.status = 'failed' AND e.at >= ? GROUP BY j.title ORDER BY n DESC LIMIT 10").all(since) as { title: string; n: number; error: string | null }[],
      notifications: { unread, topKind: kinds[0]?.kind ?? null, topShare: unread ? kinds[0].n / unread : 0 }
    })
  }
}
/** Public npm packages in a lock file. Private registries, git links and local folders are counted, not listed. */
export function lockPackages(text: string): { packages: { name: string; version: string; direct: boolean }[]; skipped: number } {
  let j: { packages?: Record<string, { version?: string; resolved?: string; link?: boolean; name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }> }
  try { j = JSON.parse(text) } catch { throw new Error('That package-lock.json is not valid.') }
  if (!j.packages) throw new Error('That package-lock.json is an old kind. Run npm install once with a current npm, then try again.')
  const root = j.packages[''] ?? {}, own = new Set([...Object.keys(root.dependencies ?? {}), ...Object.keys(root.devDependencies ?? {})])
  const out = new Map<string, { name: string; version: string; direct: boolean }>()
  let skipped = 0
  for (const [path, p] of Object.entries(j.packages)) {
    const i = path.lastIndexOf('node_modules/')
    if (i < 0 || p.link) continue
    const name = p.name ?? path.slice(i + 13)
    if (!p.version || !p.resolved?.startsWith('https://registry.npmjs.org/')) { skipped++; continue }
    const k = `${name}@${p.version}`, direct = own.has(name) && i === 0
    out.set(k, { name, version: p.version, direct: direct || !!out.get(k)?.direct })
  }
  return { packages: [...out.values()], skipped }
}
const size = (db: Database.Database): number => Number(db.pragma('page_count', { simple: true })) * Number(db.pragma('page_size', { simple: true }))
/** Error text without keys, addresses or your home folder's name. */
export const scrub = (s: string): string => redact(s).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\/Users\/[^/\s]+/g, '~').replace(/\s+/g, ' ').slice(0, 240)
/** The first fixed version newer than the one in use, from the advisory's own ranges. */
export function fixFor(v: Row | undefined, name: string, version: string): string | null {
  const num = (x: string) => x.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((p) => parseInt(p, 10) || 0)
  const cmp = (a: string, b: string) => { const x = num(a), y = num(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] }
  const fixes = ((v?.affected as Row[] | undefined) ?? []).filter((a) => (a.package as Row | undefined)?.name === name).flatMap((a) => ((a.ranges as Row[] | undefined) ?? []).flatMap((r) => ((r.events as Row[] | undefined) ?? []).map((e) => e.fixed as string | undefined))).filter((x): x is string => !!x && cmp(x, version) > 0)
  return fixes.sort(cmp)[0] ?? null
}
