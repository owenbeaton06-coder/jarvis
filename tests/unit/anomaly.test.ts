// Anomaly Detection: the rules (with known answers) and the engine on a throwaway database with
// controlled readings: learning, detection, correlation, decisions, approvals, and the sealed audit.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '../../src/shared/anomaly'
import type { Connection, ProcInfo, Signing } from '../../src/shared/sysintel'
import { createRepos } from '../../src/main/db'
import * as I from '../../src/shared/anomaly2'
import { AnomalyEngine } from '../../src/main/anomaly/service'

const MIN = 60_000
const DAY = 86400_000
const cpu = A.METRICS.find((m) => m.id === 'cpu')!
/** A repeatable "random" wobble. */
const wob = (i: number, a: number) => a * Math.sin(i * 12.9898) * Math.cos(i * 4.1414)
const T = new Date(2026, 11, 20, 14, 0).getTime()

describe('baselines and outliers', () => {
  const calm = Array.from({ length: 3 * 1440 }, (_, i) => ({ t: T - (3 * 1440 - i) * MIN, v: 22 + wob(i, 8) }))
  it('stays quiet in normal use and on a one-minute spike', () => {
    expect(A.detectMetric(calm, cpu, 'normal', T)).toBeNull()
    expect(A.detectMetric(calm.map((p, i) => (i === calm.length - 2 ? { ...p, v: 100 } : p)), cpu, 'normal', T)).toBeNull()
  })
  it('reports a sustained rise with when it began and how sure it is', () => {
    const r = A.detectMetric(calm.map((p) => (p.t > T - 40 * MIN ? { ...p, v: 93 } : p)), cpu, 'normal', T)!
    expect(r.mid).toBeGreaterThan(18)
    expect(r.mid).toBeLessThan(26)
    expect(Math.abs(r.beganAt - (T - 39 * MIN))).toBeLessThan(3 * MIN)
    expect(r.confidence).toBeGreaterThan(0.8)
  })
  it('needs history first, and treats a time of day that is always busy as normal', () => {
    expect(A.detectMetric(calm.slice(-60).map((p) => ({ ...p, v: 95 })), cpu, 'normal', T)).toBeNull()
    const nightly = Array.from({ length: 10 * 1440 }, (_, i) => { const t = T - (10 * 1440 - i) * MIN; const h = new Date(t).getHours(); return { t, v: h >= 12 && h <= 16 ? 92 + wob(i, 3) : 15 + wob(i, 5) } })
    expect(A.detectMetric(nightly, cpu, 'normal', T)).toBeNull()
  })
  it('ignores broken readings', () => {
    expect(A.detectMetric([...calm.slice(0, -6), ...calm.slice(-6).map((p) => ({ ...p, v: Infinity }))], cpu, 'normal', T)).toBeNull()
  })
  it('statistics agree with known values', () => {
    let r: A.Running | null = null
    for (const x of [2, 4, 4, 4, 5, 5, 7, 9]) r = A.welford(r, x)
    expect(r!.mean).toBeCloseTo(5)
    expect(A.runningSd(r!)).toBeCloseTo(A.std([2, 4, 4, 4, 5, 5, 7, 9]))
    expect(A.poissonTail(1, 1)).toBeCloseTo(1 - Math.exp(-1))
    expect(A.robust([10, 11, 9, 10, 1000]).mid).toBe(10)
  })
})

describe('threat lists, files and finance', () => {
  it('matches single addresses and blocks, and never private ones', () => {
    const l = A.parseThreatList('# note\n162.243.103.246\n{"cidr":"1.10.16.0/20","sblid":"x"}\nrubbish\n999.1.1.1\n')
    expect(l).toHaveLength(2)
    expect(A.inRanges('162.243.103.246', l)).toBe(true)
    expect(A.inRanges('1.10.31.255', l)).toBe(true)
    expect(A.inRanges('1.10.32.0', l)).toBe(false)
    expect(['10.0.0.1', '192.168.1.4', '127.0.0.1', '172.20.1.1', '100.100.1.1', '[fe80::1]'].every(A.isPrivate)).toBe(true)
    expect(A.isPrivate('8.8.8.8')).toBe(false)
  })
  const f = (path: string, o: Partial<A.FileRow> = {}): A.FileRow => ({ path, size: 10, mtime: 1, mode: 0o644, hash: 'a', ...o })
  const m = (xs: A.FileRow[]) => new Map(xs.map((x) => [x.path, x]))
  const many = Array.from({ length: 60 }, (_, i) => f(`/w/doc${i}.txt`))
  it('separates tidying up, mass deletion and ransomware-like renaming', () => {
    expect(A.judgeFiles(A.diffFiles(m(many), m(many.slice(3))), 60, null)).toEqual([])
    expect(A.judgeFiles(A.diffFiles(m(many), m(many.slice(40))), 60, null)[0]).toMatchObject({ kind: 'mass-delete', severity: 'high', count: 40 })
    expect(A.judgeFiles(A.diffFiles(m(many), m(many.map((x) => f(`${x.path}.locked`)))), 60, null)[0]).toMatchObject({ kind: 'mass-rename', severity: 'critical' })
  })
  it('a same-size, same-date change is caught by its fingerprint', () => {
    expect(A.diffFiles(m([f('/a')]), m([f('/a', { hash: 'b' })])).changed).toHaveLength(1)
  })
  const money = (c: number) => `$${(c / 100).toFixed(2)}`
  const tx = (id: number, days: number, amount: number, merchant: string): A.Tx => ({ id, accountId: 1, at: T - days * DAY, amount, currency: 'CAD', description: merchant, merchant, category: null })
  it('finds duplicates and unusual amounts, but not a daily coffee', () => {
    const coffee = Array.from({ length: 20 }, (_, i) => tx(100 + i, i, -450, 'Coffee'))
    expect(A.judgeTransactions(coffee, T, 'normal', money)).toEqual([])
    const hydro = Array.from({ length: 8 }, (_, i) => tx(i, 30 * (i + 1), -8000 - i * 50, 'Hydro'))
    const r = A.judgeTransactions([...coffee, ...hydro, tx(50, 1, -61000, 'Hydro'), tx(60, 3, -4599, 'Shoe Shop'), tx(61, 2.5, -4599, 'Shoe Shop')], T, 'normal', money)
    expect(r.map((x) => x.kind).sort()).toEqual(['amount', 'duplicate'])
    expect(r.find((x) => x.kind === 'amount')!.severity).toBe('high')
  })
  it('judges price moves against the stock’s own habits', () => {
    const calm = Array.from({ length: 25 }, (_, i) => 100 + wob(i, 1))
    expect(A.judgeMove(calm, 'normal')).toBeNull()
    expect(A.judgeMove([...calm, 88], 'normal')!.pct).toBeLessThan(-10)
    expect(A.judgeMove([100, 105], 'normal')).toBeNull()
  })
})

describe('memory never overrides new evidence', () => {
  const fb: A.Feedback = { key: 'k', verdict: 'false_positive', severity: 'low', value: 100, at: 0 }
  it('silences the same thing, not a worse or much larger one, and never a critical one', () => {
    expect(A.suppressed({ key: 'k', severity: 'low', value: 110 }, fb)).toBe(true)
    expect(A.suppressed({ key: 'k', severity: 'medium', value: 100 }, fb)).toBe(false)
    expect(A.suppressed({ key: 'k', severity: 'low', value: 400 }, fb)).toBe(false)
    expect(A.suppressed({ key: 'k', severity: 'critical', value: 100 }, { ...fb, severity: 'critical' })).toBe(false)
  })
})

// ---------------------------------------------------------------- the engine
const proc = (o: Partial<ProcInfo> = {}): ProcInfo => ({ pid: 500, ppid: 1, user: 'me', cpu: 3, memBytes: 2e8, ageSec: 100, name: 'Notes', path: '/Applications/Notes.app/Contents/MacOS/Notes', args: '', ...o })
const signed: Signing = { kind: 'developer', authority: 'Dev', teamId: 'T', identifier: 'x', notarized: true, gatekeeper: null, detail: '' }
let dir: string
let e: AnomalyEngine
let raw: ReturnType<typeof createRepos>['db']['$raw']
let procs: ProcInfo[]
let conns: Connection[]
let posture: { gatekeeper: boolean; sip: boolean; fileVault: boolean; firewall: boolean }
let users: string
let secrets: string[]
let leaks: [number, { name: string; path: string; first: number; pts: { t: number; cpu: number; mem: number }[] }][] = []
const notify = vi.fn()
const remember = vi.fn(async () => undefined)
const acts = { quit: vi.fn(async () => 'Asked to quit.'), terminate: vi.fn(async () => 'Ended.'), quarantineFile: vi.fn(async () => 'Moved.'), disableStartup: vi.fn(async () => 'Stopped.') }
const evil = '162.243.103.246'
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jarvis-anom-'))
  raw = createRepos(join(dir, 'jarvis.db')).db.$raw
  procs = [proc()]
  conns = []
  posture = { gatekeeper: true, sip: true, fileVault: true, firewall: true }
  users = 'nobody -2\nme 501\n'
  secrets = ['groq']
  leaks = []
  vi.clearAllMocks()
  e = new AnomalyEngine({
    db: raw, dataDir: dir, notify, changed: () => undefined, log: () => undefined, remember, connections: () => secrets,
    ai: { ready: () => false, complete: async () => '' },
    sys: { ...acts, findings: () => [], status: () => ({ settings: { notify: true } }), grants: () => ({ grants: [], restricted: true }), leakSeries: () => leaks, trends: () => [] } as never,
    fetch: (async (u: string) => new Response(String(u).includes('feodo') ? `${evil}\n` : '', { status: 200 })) as never,
    probe: {
      processes: async () => procs, connections: async () => conns, networkBytes: async () => new Map(), posture: async () => posture as never,
      signing: async (p: string) => (p.includes('/tmp/') ? { ...signed, kind: 'unsigned' } : signed),
      run: async (cmd: string, args: string[]) => ({ out: cmd.endsWith('dscl') ? (args.includes('/Users') ? users : 'GroupMembership: root me\n') : '', err: '', code: 0 }) as never
    }
  })
})
afterEach(() => { e.stop(); vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })
const pass = async () => { e.onProcesses(procs, Date.now()); const r = await e.pass(true); await e.settled; return r }
const active = () => e.list({ status: 'active' })
/** Skip what depends on this computer (crash reports, protected files). */
const quietHost = () => e.setSettings({ off: ['crashes', 'power'] })

describe('the engine', () => {
  it('the first look only learns: nothing is reported', async () => {
    quietHost()
    conns = [{ pid: 500, proc: 'Notes', proto: 'TCP', local: 'x', remote: '8.8.8.8', remotePort: 443, state: 'ESTABLISHED' }]
    await pass()
    expect(active()).toEqual([])
    expect(e.coverage().filter((c) => c.state === 'error')).toEqual([])
  })
  it('an unfamiliar program talking to a listed address becomes one investigation with evidence', async () => {
    quietHost()
    e.setSettings({ daily: false, weekly: false }) // the evening summary is a notification too
    await pass()
    procs = [...procs, proc({ pid: 900, name: 'updater', path: '/private/tmp/.x/updater', cpu: 10 })]
    conns = [{ pid: 900, proc: 'updater', proto: 'TCP', local: 'x', remote: evil, remotePort: 443, state: 'ESTABLISHED' }]
    await pass()
    const xs = active()
    expect(xs.map((x) => x.detector)).toEqual(expect.arrayContaining(['new-program', 'threat-ip', 'new-network-app']))
    expect(new Set(xs.map((x) => x.incidentId)).size).toBe(1)
    const i = e.incident(xs[0].incidentId!)
    expect(i.severity).toBe('critical')
    expect(i.report.related.join(' ')).toContain('updater')
    for (const x of xs) {
      expect(x.uid).toMatch(/^ANM-\d{8}-\d{4}$/)
      for (const k of ['observed', 'expected', 'title', 'resource'] as const) expect(x[k]).toBeTruthy()
      expect(x.evidence.length && x.explanations.length && x.actions.length).toBeTruthy()
      expect(x.confidence).toBeLessThan(1)
    }
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatch(/Critical/)
    await pass() // the same thing again is not a second alert
    expect(active()).toHaveLength(xs.length)
    expect(notify).toHaveBeenCalledTimes(1)
  })
  it('nothing is changed without approval, and a reused process number is refused', async () => {
    quietHost()
    await pass()
    procs = [...procs, proc({ pid: 900, name: 'updater', path: '/private/tmp/.x/updater' })]
    await pass()
    const a = active().find((x) => x.detector === 'new-program')!
    expect((await e.preview(a.id, 'end')).effect).toContain('updater')
    await expect(e.act(a.id, 'end', false)).rejects.toThrow(/approval/)
    expect(acts.terminate).not.toHaveBeenCalled()
    procs = [proc({ pid: 900, name: 'Mail' })]
    await expect(e.act(a.id, 'end', true)).rejects.toThrow(/no longer running/)
    expect(acts.terminate).not.toHaveBeenCalled()
    await e.act(a.id, 'quarantine', true)
    expect(acts.quarantineFile).toHaveBeenCalledWith('/private/tmp/.x/updater', true)
    expect(e.auditLog().rows.map((r) => r.result)).toEqual(expect.arrayContaining(['Moved.', expect.stringContaining('failed')]))
  })
  it('notices a security setting turned off, and that it came back', async () => {
    quietHost()
    await pass()
    posture = { ...posture, firewall: false }
    await pass()
    await pass()
    expect(active().map((x) => x.title)).toEqual(['The firewall was turned off'])
    posture = { ...posture, firewall: true }
    await pass()
    expect(active()).toEqual([])
    expect(e.list()[0]).toMatchObject({ status: 'resolved' })
  })
  it('a setting that was already off is not reported as a change', async () => {
    quietHost()
    posture = { ...posture, firewall: false }
    await pass()
    await pass()
    expect(active()).toEqual([])
  })
  it('new Mac accounts and new connected services are noticed', async () => {
    quietHost()
    await pass()
    users += 'intruder 502\n'
    secrets = ['groq', 'gmail']
    await pass()
    expect(active().map((x) => [x.detector, x.severity]).sort()).toEqual([['connected-service', 'info'], ['mac-account', 'high']])
  })
  it('“normal” keeps it quiet, “real” is remembered, and accuracy comes only from your reviews', async () => {
    quietHost()
    await pass()
    expect(e.analytics().precision).toBeNull()
    posture = { ...posture, firewall: false }
    await pass()
    const a = active()[0]
    await e.decide(a.id, 'false_positive')
    await pass()
    expect(active()).toEqual([])
    expect(e.incident(a.incidentId!).status).toBe('resolved')
    e.forget(a.key)
    await pass()
    const again = active()[0]
    await e.decide(again.id, 'confirmed')
    expect(remember).toHaveBeenCalledTimes(1)
    expect(e.analytics()).toMatchObject({ reviewed: 2, precision: 0.5, falsePositiveRate: 0.5 })
  })
  it('the audit record cannot be edited or deleted, and tampering shows', async () => {
    quietHost()
    e.setSettings({ sensitivity: 'high' })
    expect(e.auditLog()).toMatchObject({ intact: true, total: 2 })
    expect(() => raw.prepare("UPDATE anom_audit SET result = 'x'").run()).toThrow(/cannot be changed/)
    expect(() => raw.prepare('DELETE FROM anom_audit').run()).toThrow(/cannot be deleted/)
    raw.exec('DROP TRIGGER anom_audit_no_update')
    raw.prepare("UPDATE anom_audit SET result = 'x' WHERE id = 1").run()
    expect(e.auditLog().intact).toBe(false)
  })
  it('watches a folder: normal edits are quiet; mass deletion and new programs are not; a missing folder is not “everything deleted”', async () => {
    quietHost()
    const w = join(dir, 'docs')
    mkdirSync(w)
    for (let i = 0; i < 60; i++) writeFileSync(join(w, `d${i}.txt`), `file ${i}`)
    await e.addFolder(w)
    await pass()
    writeFileSync(join(w, 'd1.txt'), 'edited')
    await pass()
    expect(active()).toEqual([])
    for (let i = 0; i < 45; i++) rmSync(join(w, `d${i}.txt`))
    writeFileSync(join(w, 'run.sh'), '#!/bin/sh\necho hi\n', { mode: 0o755 })
    await pass()
    expect(active().map((x) => x.detector)).toContain('mass-delete')
    const before = active().length
    renameSync(w, `${w}2`)
    await pass()
    expect(active().map((x) => x.detector)).toContain('folder-gone')
    expect(active()).toHaveLength(before + 1)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM anom_files').get()).toEqual({ n: 16 })
    await expect(e.addFolder('/')).rejects.toThrow(/smaller folder/)
  })
  it('your own rule fires on recorded history and ends by itself', async () => {
    quietHost()
    const put = (v: number, from: number, to: number) => { for (let i = from; i > to; i--) raw.prepare("INSERT OR REPLACE INTO sys_history (t, cpu, mem, gpu, net_rx, net_tx, battery, idle) VALUES (?,?,?,?,?,?,?,0)").run(Math.floor(Date.now() / MIN) * MIN - i * MIN, v, 50, 10, 1, 1, 80) }
    put(75, 12, -1)
    e.saveRule({ name: 'Busy', metric: 'cpu', op: '>', threshold: 70, minutes: 5, severity: 'medium', enabled: true })
    await pass()
    expect(active()[0]).toMatchObject({ title: 'Busy', method: 'custom rule', endedAt: null })
    expect(() => e.saveRule({ name: 'x', metric: 'nope', op: '>', threshold: 1, minutes: 1, severity: 'low', enabled: true })).toThrow()
  })
  it('a stuck monitor is reported as a problem and the others still run', async () => {
    quietHost()
    const d = (e as unknown as { d: { limitMs?: number } }).d
    d.limitMs = 40
    const P = (e as unknown as { P: { posture: () => Promise<unknown> } }).P
    P.posture = () => new Promise(() => undefined)
    users += 'x 1\n'
    await pass()
    const c = Object.fromEntries(e.coverage().map((x) => [x.id, x]))
    expect(c.posture).toMatchObject({ state: 'error', why: expect.stringMatching(/took too long/) })
    expect(c.macaccounts.state).toBe('on')
  })
  it('says plainly what is not monitored', () => {
    const c = Object.fromEntries(e.coverage().map((x) => [x.id, x]))
    expect(c.bank).toMatchObject({ state: 'unavailable', why: 'No bank is connected.' })
    expect(c.online.state).toBe('unavailable')
    expect(c.transactions.state).toBe('waiting')
    expect(c.permissions.why).toMatch(/Full Disk Access/)
  })
  it('one daily summary a day', () => {
    expect(e.summary('daily')!.body).toMatch(/Nothing unusual found/)
    expect(e.summary('daily')).toBeNull()
  })
})

// ---------------------------------------------------------------- 2.0
let seed = 7
const R = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
const N = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(2 * Math.PI * R())
const Q = 15 * MIN
describe('predictions: measured on simulated histories', () => {
  const rate = (g: () => A.Point[], runs = 120) => { let h = 0; for (let i = 0; i < runs; i++) if (I.holds(I.trend(g()))) h++; return h / runs }
  it('finds real trends and is rarely fooled by noise, daily rhythms, one-off drops or random wandering', () => {
    seed = 7
    const daily = (i: number) => 8 * Math.sin((i / 96) * 2 * Math.PI)
    expect(rate(() => Array.from({ length: 700 }, (_, i) => ({ t: i * Q, v: 200 - i * 0.05 + daily(i) + N() * 3 })))).toBeGreaterThan(0.95)
    expect(rate(() => Array.from({ length: 700 }, (_, i) => ({ t: i * Q, v: 200 + daily(i) + N() * 3 })))).toBeLessThan(0.03)
    expect(rate(() => { const at = 100 + R() * 300; return Array.from({ length: 500 }, (_, i) => ({ t: i * Q, v: (i > at ? 180 : 200) + N() * 2 })) })).toBeLessThan(0.03)
    expect(rate(() => { let v = 200; return Array.from({ length: 500 }, (_, i) => ({ t: i * Q, v: (v += N()) })) }, 300)).toBeLessThan(0.07)
  })
  it('the true date falls inside the predicted range', () => {
    seed = 11
    let n = 0
    let ok = 0
    for (let k = 0; k < 120; k++) {
      const drop = 0.03 + R() * 0.08
      const p = Array.from({ length: 480 }, (_, j) => ({ t: j * Q, v: 200 - j * drop + 5 * Math.sin((j / 96) * 2 * Math.PI) + N() * 3 }))
      const t = I.trend(p)
      const truth = (60 / drop) * Q
      const eta = I.holds(t) ? I.reaches(t, 140, p[479].t) : null
      if (!eta || truth < p[479].t) continue
      n++
      if (truth >= eta.from && truth <= eta.to) ok++
    }
    expect(n).toBeGreaterThan(60)
    expect(ok / n).toBeGreaterThan(0.93)
  })
  it('gives no date when the limit is too far off or the trend goes the other way', () => {
    const t = I.trend(Array.from({ length: 300 }, (_, i) => ({ t: i * Q, v: 500 - i * 0.05 })))!
    expect(I.reaches(t, 10, 300 * Q)).toBeNull()
    expect(I.reaches(t, 600, 300 * Q)).toBeNull()
  })
  it('recurrence grows with how often it happened and stays unsure with little data', () => {
    const at = (n: number) => I.recurrence(Array.from({ length: n }, (_, i) => T - i * 2 * DAY), T).chance
    expect(at(1)).toBeLessThan(0.3)
    expect(at(10)).toBeGreaterThan(0.8)
    expect(at(10)).toBeLessThan(1)
  })
  it('battery drain counts only real use, not a full battery on the charger', () => {
    const p: A.Point[] = []
    for (let i = 0; i < 180; i++) p.push({ t: 20_000 * DAY + i * MIN, v: 100 - i * 0.2 })
    for (let i = 0; i < 300; i++) p.push({ t: 20_001 * DAY + i * MIN, v: 100 })
    const d = I.drainPerDay(p)
    expect(d).toHaveLength(1)
    expect(d[0].v).toBeCloseTo(12, 0)
  })
})
describe('ranking, learning and health', () => {
  const none: I.CauseFacts = { detectors: [], hot: null, loose: [], signed: [], threat: false, automation: null, housekeeping: [], seenBefore: 0, markedNormal: false, newProgram: false, postureOff: false, files: false, leak: null }
  it('ranks by evidence and says when there is none', () => {
    expect(I.rankCauses(none)).toEqual([])
    const program = { ...none, detectors: ['new-program'], newProgram: true, loose: [{ name: 'x', oddPlace: true }] }
    expect(I.rankCauses(program)[0].id).toBe('own-tool')
    expect(I.rankCauses({ ...program, files: true, postureOff: true }).find((c) => c.id === 'harmful')!.support).toBe('some')
    const bad = I.rankCauses({ ...program, threat: true })
    expect(bad[0]).toMatchObject({ id: 'harmful', support: 'strong' })
    expect(I.rankCauses({ ...none, detectors: ['cpu'], hot: { app: 'Game', before: 5, after: 180 } })[0].title).toContain('Game')
  })
  it('gets stricter only after many false alarms, and only a little', () => {
    expect(I.tuning({ falseAlarms: 4, real: 0 })).toBe(0)
    expect(I.tuning({ falseAlarms: 5, real: 0 })).toBe(0.5)
    expect(I.tuning({ falseAlarms: 50, real: 0 })).toBe(1)
    expect(I.tuning({ falseAlarms: 6, real: 5 })).toBe(0)
  })
  it('a missing monitor lowers visibility, not the score; one bad area is not averaged away', () => {
    const p = (id: string, score: number | null, coverage: number): I.HealthPart => ({ id, label: id, score, coverage, evidence: [] })
    expect(I.digitalHealth([p('a', 100, 1), p('b', null, 0)])).toEqual({ score: 100, coverage: 0.5 })
    expect(I.digitalHealth([p('a', 20, 1), ...'bcdefg'.split('').map((x) => p(x, 100, 1))]).score).toBe(55)
    expect(I.digitalHealth([p('a', null, 0)]).score).toBeNull()
  })
  it('an automation is blamed only when chance is a poor explanation', () => {
    expect(I.automationLink({ hits: 5, of: 6, runsPerDay: 2, windowMin: 11 }).suspicious).toBe(true)
    expect(I.automationLink({ hits: 5, of: 6, runsPerDay: 130, windowMin: 11 }).suspicious).toBe(false)
    expect(I.automationLink({ hits: 2, of: 2, runsPerDay: 1, windowMin: 11 }).suspicious).toBe(false)
  })
})
describe('2.0 in the engine', () => {
  const suspicious = async () => {
    quietHost()
    await pass()
    procs = [...procs, proc({ pid: 900, name: 'updater', path: '/private/tmp/.x/updater', cpu: 10 })]
    conns = [{ pid: 900, proc: 'updater', proto: 'TCP', local: 'x', remote: evil, remotePort: 443, state: 'ESTABLISHED' }]
    await pass()
  }
  it('investigates by itself, ranks causes, asks for approval, and changes nothing', async () => {
    await suspicious()
    const i = e.incident(active()[0].incidentId!)
    expect(i.agent!.steps.map((s) => s.title)).toEqual(expect.arrayContaining(['Received', 'Examined updater', 'Compared with normal', 'Searched for related events', 'Ranked the causes', 'Recommended']))
    expect(i.agent!.causes[0].id).toBe('harmful')
    expect(i.agent!.steps.find((s) => s.title === 'Examined updater')!.result).toContain(evil)
    expect(e.insight.approvals().length).toBeGreaterThan(0)
    expect(e.insight.workflowRuns().every((r) => r.ok)).toBe(true)
    for (const f of Object.values(acts)) expect(f).not.toHaveBeenCalled()
    const runs = e.insight.workflowRuns().length
    await pass()
    expect(e.insight.workflowRuns()).toHaveLength(runs)
  })
  it('looks again when a new signal joins, even at the same severity', async () => {
    quietHost()
    await pass()
    procs = [...procs, proc({ pid: 900, name: 'updater', path: '/private/tmp/.x/updater' })]
    await pass()
    const id = active()[0].incidentId!
    const n = e.incident(id).agent!.steps.length
    await new Promise((r) => setTimeout(r, 5))
    const a = active()[0]
    raw.prepare('INSERT INTO anom_anomalies (uid, key, detected_at, began_at, last_seen, category, detector, method, severity, confidence, title, resource, resource_type, observed, expected, evidence, explanations, actions, entities, incident_id) SELECT ?, ?, ?, ?, ?, category, ?, method, ?, confidence, ?, resource, resource_type, observed, expected, evidence, explanations, actions, entities, incident_id FROM anom_anomalies WHERE id = ?').run('X', 'x', Date.now(), Date.now(), Date.now(), 'mass-delete', 'low', 'Second signal', a.id)
    await e.insight.work()
    const s = e.incident(id).agent!.steps
    expect(s.length).toBeGreaterThan(n)
    expect(s.map((x) => x.title)).toContain('Looked again')
  })
  it('keeps checking, then finishes; an approved fix is watched and marked when the problem returns', async () => {
    await suspicious()
    const id = active()[0].incidentId!
    const n = active().find((a) => a.detector === 'new-program')!
    await e.act(n.id, 'quarantine', true)
    expect(e.insight.approvals().some((a) => a.action_id === 'quarantine' && a.anomaly_id === n.id)).toBe(false)
    for (const h of [1, 3, 12]) await e.insight.work(Date.now() + h * 3600_000)
    const a = e.incident(id).agent!
    expect(a.state).toBe('done')
    expect(a.steps.at(-1)!.title).toBe('Final check')
    expect(e.insight.fixes()[0].result).toBeNull()
    await e.insight.work(Date.now() + 8 * DAY)
    expect(e.insight.fixes()[0].result).toBe('worked')
  })
  it('predicts a growing app, then records that it came true', async () => {
    quietHost()
    const now = Date.now()
    const { totalmem } = await import('node:os')
    const half = totalmem() / 2
    leaks = [[700, { name: 'Leaky', path: '/Applications/Leaky.app/Contents/MacOS/Leaky', first: now - 120 * MIN, pts: Array.from({ length: 120 }, (_, i) => ({ t: now - (120 - i) * MIN, cpu: 5, mem: half * (0.4 + i * 0.002) + wob(i, 5e6) })) }]]
    await pass()
    const p = e.insight.predictions('active').find((x) => x.kind === 'leak')!
    expect(p.title).toContain('Leaky')
    expect(p.eta!.from).toBeGreaterThan(now)
    expect(Math.abs(p.eta!.mid - (now + 180 * MIN)) / (180 * MIN)).toBeLessThan(0.15)
    expect(p.evidence.length && p.prevention.length && p.consequences).toBeTruthy()
    expect(active().map((a) => a.detector)).toEqual(['leak']) // the growth is a finding; the prediction itself is not
    procs = [proc({ pid: 700, name: 'Leaky', path: '/Applications/Leaky.app/Contents/MacOS/Leaky', memBytes: half * 1.02 })]
    await pass()
    expect(e.insight.predictions().find((x) => x.id === p.id)!.status).toBe('happened')
    expect(e.insight.predictionView()).toMatchObject({ scored: 1, cameTrue: 1 })
  })
  it('timeline filters, reports, health and baselines work on real records', async () => {
    await suspicious()
    await e.decide(active()[0].id, 'confirmed')
    const all = e.insight.timeline()
    expect(e.incident(active()[0].incidentId!).report.when).toContain('one-time')
    expect(new Set(all.map((x) => x.kind))).toEqual(new Set(['found', 'step', 'decision', 'event']))
    expect(e.insight.timeline({ category: 'finance' })).toEqual([])
    expect(e.insight.timeline({ resource: 'updater' }).length).toBeGreaterThan(0)
    for (const k of ['daily', 'weekly', 'security', 'recurring', 'predictions', 'investigations', 'optimization'] as const) expect(e.insight.report(k).body.length).toBeGreaterThan(20)
    expect(e.insight.report('security').body).toMatch(/What changed[\s\S]*Why it matters[\s\S]*What to do/)
    const h = e.insight.digital()
    expect(h.parts.find((p) => p.id === 'network')!.score!).toBeLessThan(60)
    expect(h.parts.find((p) => p.id === 'accounts')!.coverage).toBeLessThan(1)
    expect(e.insight.learning().baselines.map((b) => b.app)).toContain('Notes')
    e.insight.resetBaseline('cpu:Notes')
    expect(e.insight.learning().baselines.map((b) => b.app)).not.toContain('Notes')
  })
  it('says so on a system without the macOS tools instead of failing', () => {
    const other = new AnomalyEngine({ ...(e as unknown as { d: ConstructorParameters<typeof AnomalyEngine>[0] }).d, platform: 'linux' })
    expect(other.coverage().find((c) => c.id === 'posture')).toMatchObject({ state: 'unavailable', why: 'Only available on a Mac.' })
  })
  it('stays light with a month of minutes', async () => {
    quietHost()
    const now = Math.floor(Date.now() / MIN) * MIN
    const put = raw.prepare("INSERT OR REPLACE INTO sys_history (t, cpu, mem, gpu, net_rx, net_tx, battery, idle) VALUES (?,?,?,?,?,?,?,0)")
    const day = raw.prepare('INSERT INTO anom_app_daily VALUES (?,?,?,?,?)')
    const disk = raw.prepare("INSERT INTO anom_metrics VALUES ('disk',?,?)")
    raw.transaction(() => {
      for (let i = 0; i < 30 * 1440; i++) put.run(now - i * MIN, 20 + wob(i, 9), 60 + wob(i, 5), 5, 2e4, 9e3, 50 + (i % 50))
      for (let i = 0; i < 30 * 288; i++) disk.run(now - i * 5 * MIN, 200 + i * 0.01 + wob(i, 1))
      for (let a = 0; a < 40; a++) for (let d = 0; d < 30; d++) day.run(`App ${a}`, now - d * DAY, 12 + wob(d * a, 3), 1e8, 600)
    })()
    ;(e as unknown as { lastDisk: unknown }).lastDisk = { freeGb: 200, pct: 40 }
    const t0 = performance.now()
    e.insight.forecast(now)
    const ms = performance.now() - t0
    expect(ms).toBeLessThan(1500)
    await pass()
    expect(e.insight.predictions('active').map((p) => p.kind)).toEqual(['disk'])
  })
  it('AI readings are off by default and capped', async () => {
    const d = (e as unknown as { d: { ai: { ready: () => boolean; complete: () => Promise<string> } } }).d
    const complete = vi.fn(async () => 'reading')
    d.ai.complete = complete
    d.ai.ready = () => true
    await suspicious()
    expect(complete).not.toHaveBeenCalled()
  })
})
