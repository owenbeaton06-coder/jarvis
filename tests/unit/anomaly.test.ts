// Anomaly Detection: the rules (with known answers) and the engine on a throwaway database with
// controlled readings: learning, detection, correlation, decisions, approvals, and the sealed audit.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as A from '../../src/shared/anomaly'
import type { Connection, ProcInfo, Signing } from '../../src/shared/sysintel'
import { createRepos } from '../../src/main/db'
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
  vi.clearAllMocks()
  e = new AnomalyEngine({
    db: raw, dataDir: dir, notify, changed: () => undefined, log: () => undefined, remember, connections: () => secrets,
    ai: { ready: () => false, complete: async () => '' },
    sys: { ...acts, findings: () => [], status: () => ({ settings: { notify: true } }), grants: () => ({ grants: [], restricted: true }), leakSeries: () => [], trends: () => [] } as never,
    fetch: (async (u: string) => new Response(String(u).includes('feodo') ? `${evil}\n` : '', { status: 200 })) as never,
    probe: {
      processes: async () => procs, connections: async () => conns, networkBytes: async () => new Map(), posture: async () => posture as never,
      signing: async (p: string) => (p.includes('/tmp/') ? { ...signed, kind: 'unsigned' } : signed),
      run: async (cmd: string, args: string[]) => ({ out: cmd.endsWith('dscl') ? (args.includes('/Users') ? users : 'GroupMembership: root me\n') : '', err: '', code: 0 }) as never
    }
  })
})
afterEach(() => { e.stop(); vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })
const pass = async () => { e.onProcesses(procs, Date.now()); return e.pass(true) }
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
    expect(e.summary('daily')!.body).toMatch(/Health 100\/100. Nothing unusual found/)
    expect(e.summary('daily')).toBeNull()
  })
})
