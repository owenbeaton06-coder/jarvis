// Self-Improvement Intelligence: governance, the improvement lifecycle, isolated experiments, deployment,
// verification and rollback, capability scoring, telemetry and Human Development — on a real database.
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { SiiStore } from '../../src/main/sii/store'
import { Governance, GovernanceError } from '../../src/main/sii/governance'
import { ALREADY_USED, Evolution, MODEL_BENCHMARK, type EvolutionDeps } from '../../src/main/sii/evolution'
import { HumanDevelopment } from '../../src/main/sii/human'
import { collect, instrumentProvider, llmStats } from '../../src/main/sii/telemetry'
import { PerformanceService } from '../../src/main/performance/service'
import { DEFAULT_GOVERNANCE, decide, evaluateCriteria, scoreCapability, DEFAULT_SCORING, canTransition, demonstratedChange } from '@shared/sii'
import type { LLMProvider } from '../../src/main/llm/provider'

const db = () => createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-sii-')), 'db.sqlite'))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const ANSWERS: Record<string, string> = { 'json-sum': '{"sum": 43}', 'extract-city': 'Lisbon', sentiment: 'negative', arithmetic: '144', instruction: 'OK', 'list-json': '["red","green","blue"]' }

/** A fake model: `ms` per call, correct answers unless `wrong`. */
function fakeProvider(model: string, ms: number, wrong = false): LLMProvider {
  return {
    id: 'groq',
    model,
    run: async () => ({ message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] }, stopReason: 'end', model, usage: { input: 100, output: 20 } }),
    ping: async () => undefined,
    listModels: async () => ['base-model', 'fast-model'],
    complete: async ({ prompt }) => {
      await sleep(ms)
      const t = MODEL_BENCHMARK.find((b) => b.prompt === prompt)
      return wrong || !t ? 'I am not sure.' : ANSWERS[t.id]
    }
  } as LLMProvider
}

function rig(o: { state?: string; perf?: { requests: number; successRate: number; avgMs: number } | null } = {}) {
  const repos = db()
  const store = new SiiStore(repos.db.$raw)
  const notes: string[] = []
  const gov = new Governance(store, { notify: (t) => notes.push(t) })
  const env = { state: o.state ?? 'offline', model: 'base-model', speeds: { 'base-model': 25, 'fast-model': 3, 'bad-model': 1 } as Record<string, number> }
  const jobs: { title: string; payload: Record<string, unknown> }[] = []
  const deps: EvolutionDeps = {
    store,
    gov,
    branches: async () => [],
    branchDetail: async (id) => ({ id, name: id, description: '', state: id === 'integrations' ? env.state : 'online', activity: `health ${env.state}`, lastActivity: null, connections: { ok: 0, total: 0 }, responsibilities: [], dependencies: [], settings: [], capabilities: [], connectionList: id === 'integrations' && env.state === 'offline' ? [{ name: 'Gmail', state: 'not-configured', detail: 'Not connected' }] : [], activityLog: [], logs: [], performance: o.perf === undefined ? null : o.perf && { since: '2026-12-01', requests: o.perf.requests, avgMs: o.perf.avgMs, successRate: o.perf.successRate, errorRate: 1 - o.perf.successRate }, facts: [] }) as never,
    provider: () => fakeProvider(env.model, 1),
    providerFor: (m) => fakeProvider(m, env.speeds[m] ?? 10, m === 'bad-model'),
    currentModel: () => ({ provider: 'groq', model: env.model }),
    listModels: async () => ['base-model', 'fast-model'],
    setModel: (m) => (env.model = m),
    aiReady: () => true,
    memories: () => [],
    recall: async () => [],
    eng: null,
    search: () => null,
    notify: (t) => notes.push(t),
    changed: () => undefined,
    log: () => undefined,
    enqueue: (title, payload) => (jobs.push({ title, payload }), `job-${jobs.length}`)
  }
  const evo = new Evolution(deps)
  return { repos, store, gov, evo, env, jobs, notes }
}

describe('database migration 29', () => {
  it('upgrades an existing database safely: a backup first, existing data kept, SII tables created', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-mig-'))
    const path = join(dir, 'jarvis.db')
    const a = createRepos(path)
    a.db.$raw.prepare("INSERT INTO memories (content, category, source, status, importance, sensitive, confidence, verified, created_at, updated_at) VALUES ('kept across the upgrade', 'fact', 'user', 'active', 2, 0, 0.9, 1, '2026-12-01', '2026-12-01')").run()
    // Simulate a database from before SII: migration 29 not applied yet.
    const raw = a.db.$raw
    for (const t of (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'sii_%' OR name LIKE 'hd_%')").all() as { name: string }[]).map((r) => r.name)) raw.exec(`DROP TABLE ${t}`)
    raw.prepare('DELETE FROM _migrations WHERE id = 29').run()
    raw.close()
    const b = createRepos(path)
    expect(readdirSync(dir).filter((f) => /\.pre-migration-0029-\d+\.bak$/.test(f))).toHaveLength(1)
    expect((b.db.$raw.prepare("SELECT count(*) AS n FROM memories WHERE content = 'kept across the upgrade'").get() as { n: number }).n).toBe(1)
    expect((b.db.$raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('sii_proposals', 'sii_audit', 'hd_skills', 'hd_plans')").get() as { n: number }).n).toBe(4)
  })
})

describe('SII governance (backend-enforced)', () => {
  it('levels: observation runs, Level 2/3 always need an approval, pause and the global switch stop autonomy', () => {
    const g = DEFAULT_GOVERNANCE
    expect(decide('monitor', 'jarvis', g)).toMatchObject({ allowed: true, level: 0, needsApproval: false })
    expect(decide('experiment', 'jarvis', g)).toMatchObject({ allowed: true, level: 1, needsApproval: false })
    expect(decide('deploy-code', 'user', g)).toMatchObject({ level: 2, needsApproval: true, confirmations: 1 })
    expect(decide('security', 'user', g)).toMatchObject({ level: 3, needsApproval: true, confirmations: 2 })
    expect(decide('experiment', 'jarvis', { ...g, level1Autonomous: false }).allowed).toBe(false)
    expect(decide('experiment', 'user', { ...g, level1Autonomous: false }).allowed).toBe(true)
    expect(decide('analyze', 'jarvis', { ...g, autonomous: false }).allowed).toBe(false)
    expect(decide('monitor', 'system', { ...g, autonomous: false }).allowed).toBe(true)
    expect(decide('monitor', 'jarvis', { ...g, paused: true }).allowed).toBe(false)
    expect(decide('experiment', 'user', { ...g, paused: true }).allowed).toBe(false)
    expect(decide('monitor', 'user', { ...g, enabled: false }).allowed).toBe(false)
  })

  it('an approval authorizes one action for one proposal, once; JARVIS cannot change governance; the audit log is append-only', () => {
    const r = rig()
    const p = r.store.upsertProposal({ title: 'T', description: 'd', problem: 'p', evidence: [], origin: 'measured', kind: 'model', benefit: '', complexity: 'low', level: 2, cost: '', successCriteria: [], priority: 1 }).proposal
    expect(() => r.gov.authorize('external-config', 'user', { proposalId: p.id })).toThrow(GovernanceError)
    const a = r.gov.request(p.id, 'external-config', 'Switch model', 'risk')
    expect(() => r.gov.decideApproval(a.id, 'approve', null, 'jarvis')).toThrow(/Only you/)
    r.gov.decideApproval(a.id, 'approve', null, 'user')
    expect(() => r.gov.authorize('deploy-code', 'user', { proposalId: p.id, approvalId: a.id })).toThrow(/different action/)
    expect(r.gov.authorize('external-config', 'user', { proposalId: p.id, approvalId: a.id }).allowed).toBe(true)
    expect(() => r.gov.authorize('external-config', 'user', { proposalId: p.id, approvalId: a.id })).toThrow(/already used/)
    expect(() => r.gov.updateSettings({ governance: { ...DEFAULT_GOVERNANCE, paused: false, level1Autonomous: true } }, 'jarvis')).toThrow(/may not change its own governance/)
    expect(() => r.gov.updateSettings({ budgets: { maxAiCallsPerDay: 999, maxResearchQueriesPerRun: 3, maxBenchmarkCalls: 24 } }, 'jarvis')).toThrow()
    r.gov.updateSettings({ governance: { ...DEFAULT_GOVERNANCE, paused: true } }, 'user')
    expect(r.gov.state().paused).toBe(true)
    const log = r.store.auditLog()
    expect(log.some((x) => x.action === 'governance-change' && !x.allowed && x.actor === 'jarvis')).toBe(true)
    expect(log.some((x) => x.action === 'external-config' && x.allowed)).toBe(true)
    expect(() => r.repos.db.$raw.prepare('DELETE FROM sii_audit').run()).toThrow(/append-only/)
    expect(() => r.repos.db.$raw.prepare("UPDATE sii_audit SET allowed = 1").run()).toThrow(/append-only/)
  })
})

describe('capabilities and gap detection', () => {
  it('scores only from evidence: too little data gives no score, never a guess', () => {
    const cfg = DEFAULT_SCORING
    expect(scoreCapability([{ id: 'availability', label: 'Availability', weight: 0.3, score: 1, evidence: '', samples: 1 }], cfg).score).toBeNull()
    const s = scoreCapability([
      { id: 'availability', label: 'Availability', weight: 0.3, score: 1, evidence: '', samples: 1 },
      { id: 'reliability', label: 'Reliability', weight: 0.35, score: 0.5, evidence: '', samples: 20 },
      { id: 'latency', label: 'Latency', weight: 0.15, score: null, evidence: '', samples: 2 }
    ], cfg)
    expect(s.score).toBeCloseTo(((0.3 * 1 + 0.35 * 0.5) / 0.65) * 100, 0)
  })

  it('an offline branch becomes one evidence-backed proposal (deduplicated on the next analysis)', async () => {
    const r = rig({ state: 'offline', perf: { requests: 40, successRate: 0.7, avgMs: 4000 } })
    await r.evo.assessAll('jarvis')
    const caps = r.evo.capabilities()
    const integ = caps.find((c) => c.id === 'integrations')!
    expect(integ.assessment!.criteria.find((c) => c.id === 'availability')!.score).toBe(0)
    expect(integ.limitations).toEqual(['Gmail: Not connected'])
    const first = await r.evo.analyze('jarvis')
    const restore = first.created.find((p) => p.title === 'Restore Integrations')!
    expect(restore).toMatchObject({ origin: 'measured', kind: 'investigate', status: 'proposed', level: 0 })
    expect(restore.evidence.every((e) => e.measured)).toBe(true)
    // 70 % reliability on every branch → code proposals (Level 2) with a measurable target
    const rel = first.created.find((p) => p.title === 'Reduce failures in Financial Intelligence')!
    expect(rel).toMatchObject({ kind: 'code', level: 2 })
    expect(rel.successCriteria[0]).toMatchObject({ metric: 'capability.finance.reliability', op: '>=' })
    const again = await r.evo.analyze('jarvis')
    expect(again.created).toHaveLength(0)
    expect(again.refreshed).toBeGreaterThan(0)
    expect(r.store.historyRows().some((h) => h.kind === 'opportunity' && h.ref === restore.id)).toBe(true)
  })
})

describe('the improvement lifecycle', () => {
  it('investigate: propose → approve → experiment → evaluate → deploy → verify (only when criteria are met)', async () => {
    const r = rig({ state: 'offline' })
    await r.evo.assessAll('jarvis')
    const p = (await r.evo.analyze('jarvis')).created.find((x) => x.title === 'Restore Integrations')!
    expect(() => r.evo.startExperiment(p.id, 'user')).toThrow(/must be approved/)
    r.evo.submit(p.id, 'jarvis')
    const ask = r.store.approvals({ status: 'pending' }).find((a) => a.proposalId === p.id)!
    await expect(r.evo.decideApproval(ask.id, 'approve', null, 'jarvis')).rejects.toThrow(/Only you/)
    expect((await r.evo.decideApproval(ask.id, 'approve', 'go', 'user')).status).toBe('approved')
    // Still offline: the experiment re-measures and fails honestly.
    const e1 = r.evo.startExperiment(p.id, 'user')
    expect(r.jobs.at(-1)!.payload).toEqual({ op: 'experiment', experimentId: e1.id })
    await r.evo.runExperiment(e1.id, new AbortController().signal)
    expect(r.store.proposal(p.id)!.status).toBe('failed')
    expect(r.store.experiment(e1.id)!.evaluation!.ok).toBe(false)
    // The user connects Gmail: a retry needs approval again, then passes.
    r.env.state = 'online'
    expect(() => r.evo.startExperiment(p.id, 'user')).toThrow(/re-submitted/)
    const ask2 = r.store.approvals({ status: 'pending' }).find((a) => a.proposalId === p.id)!
    await r.evo.decideApproval(ask2.id, 'approve', null, 'user')
    const e2 = r.evo.startExperiment(p.id, 'user')
    await r.evo.runExperiment(e2.id, new AbortController().signal)
    expect(r.store.proposal(p.id)!.status).toBe('ready_for_deployment')
    await r.evo.deploy(p.id, 'user', null)
    expect(r.store.proposal(p.id)!.status).toBe('deployed')
    await r.evo.verify(p.id, 'user')
    expect(r.store.proposal(p.id)!.status).toBe('verified')
    const t = r.evo.trace(p.id)
    expect(t.experiments).toHaveLength(2)
    expect(t.history.map((h) => h.kind)).toEqual(expect.arrayContaining(['awaiting_approval', 'approved', 'experimenting', 'testing', 'failed', 'ready_for_deployment', 'deployed', 'verified']))
    expect(canTransition('verified', 'deployed')).toBe(false)
  })

  it('model: isolated benchmark → passes only on speed AND accuracy → deploy needs its own approval → rollback restores the model', async () => {
    const r = rig()
    const now = new Date().toISOString()
    for (let i = 0; i < 25; i++) r.store.metric('llm.call', 9000 + i, 'ms', { op: 'run', model: 'base-model', ok: true }, now)
    await r.evo.assessAll('jarvis')
    const p = (await r.evo.analyze('jarvis')).created.find((x) => x.kind === 'model')!
    expect(p.successCriteria.map((c) => c.metric)).toEqual(['latency_p50', 'success_rate'])
    r.evo.submit(p.id, 'user')
    await r.evo.decideApproval(r.store.approvals({ status: 'pending' })[0].id, 'approve', null, 'user')
    // A fast but wrong model fails the accuracy criterion; settings never change during the experiment.
    const bad = r.evo.startExperiment(p.id, 'user', { candidateModel: 'bad-model' })
    await r.evo.runExperiment(bad.id, new AbortController().signal)
    expect(r.env.model).toBe('base-model')
    expect(r.store.experiment(bad.id)!.evaluation!.results.find((x) => x.criterion.metric === 'success_rate')!.met).toBe(false)
    expect(r.store.proposal(p.id)!.status).toBe('failed')
    r.store.writeStatus(p.id, 'approved') // (as if re-approved; the approval path is covered above)
    const good = r.evo.startExperiment(p.id, 'user', { candidateModel: 'fast-model' })
    await r.evo.runExperiment(good.id, new AbortController().signal)
    const ev = r.store.experiment(good.id)!
    expect(ev.status).toBe('passed')
    expect(ev.candidate.success_rate).toBe(1)
    expect(ev.candidate.latency_p50!).toBeLessThan(ev.baseline.latency_p50!)
    expect(r.store.proposal(p.id)!.status).toBe('ready_for_deployment')
    expect(r.env.model).toBe('base-model') // a passed experiment does not deploy
    await expect(r.evo.deploy(p.id, 'user', null)).rejects.toThrow(/needs your approval/)
    const dep = r.store.approvals({ status: 'pending' }).find((a) => a.action === 'external-config')!
    await r.evo.decideApproval(dep.id, 'approve', null, 'user')
    expect(r.env.model).toBe('fast-model')
    expect(r.store.proposal(p.id)!).toMatchObject({ status: 'deployed', deployment: { undo: { model: 'base-model' } } })
    // Rollback is Level 2 too.
    await expect(r.evo.rollback(p.id, 'user', null)).rejects.toThrow(/needs your approval/)
    const rb = r.gov.request(p.id, 'rollback', 'Roll back', 'undo', 'user')
    await r.evo.decideApproval(rb.id, 'approve', null, 'user')
    expect(r.env.model).toBe('base-model')
    expect(r.store.proposal(p.id)!.status).toBe('rolled_back')
  })

  it('success needs every predefined criterion measured and met', () => {
    const crit = [{ metric: 'a', op: '<=' as const, target: 0.9, relative: true, describe: '' }, { metric: 'b', op: '>=' as const, target: 1, describe: '' }]
    expect(evaluateCriteria(crit, { a: 80, b: 1 }, { a: 100 }).ok).toBe(true)
    expect(evaluateCriteria(crit, { a: 95, b: 1 }, { a: 100 }).ok).toBe(false)
    expect(evaluateCriteria(crit, { a: 80, b: null }, { a: 100 }).ok).toBe(false)
    expect(evaluateCriteria([], {}, {}).ok).toBe(false)
  })
})

describe('telemetry (real measurements only)', () => {
  it('records each model call and aggregates collected metrics; nothing when nothing happened', async () => {
    const r = rig()
    const p = instrumentProvider(fakeProvider('m1', 2), (ms, d) => r.store.metric('llm.call', ms, 'ms', d as never))
    await p.run({ system: '', messages: [], tools: [] })
    await p.complete({ system: '', prompt: 'x' })
    const failing = instrumentProvider({ ...fakeProvider('m1', 1), complete: async () => Promise.reject(new Error('rate limited 429')) } as LLMProvider, (ms, d) => r.store.metric('llm.call', ms, 'ms', d as never))
    await expect(failing.complete({ system: '', prompt: 'x' })).rejects.toThrow()
    const s = llmStats(r.store, '2000-01-01')
    expect(s).toMatchObject({ calls: 3, errors: 1, inputTokens: 100, outputTokens: 20, withUsage: 1 })
    expect(s.topErrors[0].error).toMatch(/rate limited/)
    const since = new Date(Date.now() - 60_000).toISOString()
    const none = collect(r.store, { db: r.repos.db.$raw, systemSamples: () => [], appMetrics: () => null }, new Date(Date.now() + 60_000).toISOString())
    expect(none).toEqual(['memory.corrections'])
    const keys = collect(r.store, { db: r.repos.db.$raw, systemSamples: () => [{ at: Date.now(), cpu: 20, mem: 50 }, { at: Date.now(), cpu: 40, mem: 60 }], appMetrics: () => ({ cpu: 3.5, memMb: 420 }) }, since)
    expect(keys).toEqual(expect.arrayContaining(['system.cpu', 'system.mem', 'app.cpu', 'app.mem', 'llm.latency_p50', 'llm.error_rate']))
    expect(r.store.metrics('system.cpu', since)[0].value).toBe(30)
  })
})

describe('real-data fixes', () => {
  it('reads job outcomes the way the engine records them (recurring successes, retries and time-outs)', () => {
    const r = rig()
    const raw = r.repos.db.$raw
    const at = new Date().toISOString()
    raw.prepare("INSERT INTO jobs (id, kind, title, objective, status, priority, target, payload, requires_approval, attempts, max_attempts, origin, created_at, updated_at) VALUES ('j1', 'system', 'Market prices', '', 'scheduled', 4, 'any', '{}', 0, 0, 3, 'system', ?, ?)").run(at, at)
    const ev = (status: string, message: string) => raw.prepare('INSERT INTO job_events (job_id, at, status, message) VALUES (?, ?, ?, ?)').run('j1', at, status, message)
    ev('running', 'Started (attempt 1 of 3)')
    ev('scheduled', '3 price(s) updated. — next run 12/12/2026, 1:00:00 PM')
    ev('running', 'Started (attempt 1 of 3)')
    ev('queued', 'Failed (rate limited); retrying in 1 min')
    ev('scheduled', 'Timed out after 5 min and did not stop; next run 12/12/2026, 2:00:00 PM')
    ev('scheduled', 'Scheduled for 12/13/2026, 6:00:00 PM')
    ev('completed', 'Done')
    collect(r.store, { db: raw, systemSamples: () => [], appMetrics: () => ({ cpu: null, memMb: 300 }) }, new Date(Date.now() - 60_000).toISOString())
    const since = new Date(Date.now() - 60_000).toISOString()
    expect(r.store.metrics('jobs.completed', since)[0].value).toBe(2)
    expect(r.store.metrics('jobs.failed', since)[0].value).toBe(2)
    expect(r.store.metrics('app.cpu', since)).toEqual([]) // first reading has no interval: not recorded
    expect(r.store.metrics('app.mem', since)[0].value).toBe(300)
  })

  it('only the user’s own corrections count; a problem no longer observed is archived', async () => {
    const r = rig()
    const raw = r.repos.db.$raw
    const rev = (source: string) => raw.prepare("INSERT INTO memory_revisions (memory_id, at, kind, before, after, reason, source) VALUES (1, ?, 'corrected', 'a', 'b', '', ?)").run(new Date().toISOString(), source)
    for (let i = 0; i < 11; i++) rev('jarvis') // e.g. Scientific Intelligence refreshing its own records
    await r.evo.assessAll('jarvis')
    expect((await r.evo.analyze('jarvis')).created.some((p) => p.title === 'Review how memories are extracted')).toBe(false)
    for (let i = 0; i < 6; i++) rev('user')
    const p = (await r.evo.analyze('jarvis')).created.find((x) => x.title === 'Review how memories are extracted')!
    expect(p.problem).toBe('6 memory corrections in 7 days.')
    raw.prepare("DELETE FROM memory_revisions WHERE source = 'user'").run()
    await r.evo.analyze('jarvis')
    expect(r.store.proposal(p.id)!.status).toBe('archived')
    expect(r.store.historyRows().find((h) => h.ref === p.id && h.kind === 'archived')!.detail).toMatch(/No longer observed/)
  })

  it('the memory benchmark uses rare cue words and skips memories that near-duplicates make unidentifiable', async () => {
    const r = rig()
    const mems = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: i + 1, content: `Scientific Intelligence: planet candidate JRV-${3000 + i}`, sensitive: false, status: 'active' })),
      { id: 101, content: 'My espresso grinder is set to twelve clicks for medium roast', sensitive: false, status: 'active' },
      { id: 102, content: 'Clara is my sister and lives in Montreal', sensitive: false, status: 'active' },
      { id: 103, content: 'The JARVIS repository lives under Projects on the laptop', sensitive: false, status: 'active' },
      { id: 104, content: 'Gym schedule is Tuesday and Thursday evenings with kettlebells', sensitive: false, status: 'active' },
      { id: 105, content: 'Preferred airline seat is the window near the front', sensitive: false, status: 'active' },
      { id: 106, content: 'Dentist appointment reminders should come two days early', sensitive: false, status: 'active' }
    ]
    const ev = r.evo as unknown as { d: EvolutionDeps }
    ev.d.memories = () => mems
    // A recall that ranks by how many query words a memory contains.
    ev.d.recall = async (q) => mems.map((m) => ({ id: m.id, n: q.split(' ').filter((w) => m.content.toLowerCase().includes(w)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.id)
    const b = (await r.evo.memoryBenchmark('user'))!
    expect(b.n).toBe(6) // the 12 near-identical candidate records are not identifiable from three words
    expect(b.recallAt5).toBe(1)
  })

  it('technology JARVIS is built on is not a discovery', () => {
    for (const t of ['Electron', 'electron.js', 'SQLite', 'Tavily', 'React']) expect(ALREADY_USED.test(t)).toBe(true)
    for (const t of ['Tauri', 'Graph Memory Architecture', 'LanceDB']) expect(ALREADY_USED.test(t)).toBe(false)
  })
})

describe('Human Development', () => {
  function hd() {
    const repos = db()
    const store = new SiiStore(repos.db.$raw)
    const perf = new PerformanceService({ repos, settings: () => repos.settings.get().performance, emit: () => undefined, log: () => undefined, now: () => new Date('2026-12-11T15:00:00Z'), timezone: () => 'America/Toronto', remember: async () => undefined, notify: () => undefined } as never)
    const replies: string[] = []
    const human = new HumanDevelopment({ db: repos.db.$raw, store, perf, provider: () => ({ ...fakeProvider('m', 0), complete: async () => replies.shift() ?? '{}' }) as LLMProvider, aiReady: () => true, spend: () => true, changed: () => undefined, now: () => new Date('2026-12-11T15:00:00Z') })
    return { repos, store, perf, human, replies }
  }

  it('separates confidence from demonstrated ability and never claims improvement without evidence', async () => {
    const t = hd()
    const dom = t.human.domains().find((d) => d.key === 'technical')!
    expect(t.human.domains()).toHaveLength(12)
    const s = t.human.addSkill({ domainId: dom.id, name: 'TypeScript generics', targetLevel: 4 })
    t.human.assess(s.id, { kind: 'self', level: 4 })
    expect(() => t.human.assess(s.id, { kind: 'demonstrated', level: 4 })).toThrow(/needs evidence/)
    t.human.assess(s.id, { kind: 'baseline', level: 2, evidence: 'Typed a generic repository; needed help with conditional types.' })
    expect(t.human.skills()[0]).toMatchObject({ selfLevel: 4, demonstratedLevel: 2, baselineLevel: 2 })
    expect(await t.human.generateInsights()).toBeGreaterThan(0)
    expect(t.human.insights().some((i) => i.kind === 'skill.calibration')).toBe(true)
    expect(t.human.insights().some((i) => i.kind === 'skill.improved')).toBe(false) // no demonstrated change yet
    // An exercise evaluated by AI becomes demonstrated evidence (labelled ai-evaluated).
    const ex = t.human.addExercise(s.id, 'Write a typed deep-partial utility and test it.')
    t.human.submitExercise(ex.id, 'type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] } … with 6 passing tests')
    t.replies.push('{"level": 4, "strengths": "correct recursion and tests", "gaps": "arrays not handled", "next": "handle arrays"}')
    const r = await t.human.evaluateExercise(ex.id)
    expect(r.assessment).toMatchObject({ kind: 'demonstrated', level: 4, source: 'ai-evaluated', exerciseId: ex.id })
    expect(demonstratedChange(t.human.assessments(s.id))).toMatchObject({ from: 2, to: 4 })
    await t.human.generateInsights()
    const imp = t.human.insights().find((i) => i.kind === 'skill.improved')!
    expect(imp.evidence.length).toBeGreaterThan(0)
    expect(t.human.skills()[0].status).toBe('achieved')
    t.human.setInsight(imp.id, 'challenged', 'That exercise was easier than real work.')
    expect(t.human.insights('challenged')[0].challenge).toMatch(/easier/)
  })

  it('plans become Performance goals with milestones; steps sync both ways; adaptation moves overdue steps; review, export, delete', async () => {
    const t = hd()
    const plan = await t.human.createPlan({ objective: 'Run a half marathon', steps: [{ title: 'Baseline 5k time', kind: 'assess', resource: null, due: '2026-12-01' }, { title: 'Build to 15k', kind: 'practice', resource: null, due: '2027-01-15' }] })
    expect(plan.goalId).not.toBeNull()
    const ms = t.perf.milestones(plan.goalId!)
    expect(ms.map((m) => m.name)).toEqual(['Baseline 5k time', 'Build to 15k'])
    expect(t.human.goals().find((g) => g.id === plan.goalId)!.planId).toBe(plan.id)
    t.human.setStep(plan.id, 1, true)
    expect(t.perf.milestones(plan.goalId!).find((m) => m.name === 'Build to 15k')!.status).toBe('completed')
    const adapted = t.human.adaptPlan(plan.id)
    expect(adapted.steps[0].due).toBe('2026-12-11') // was 10 days overdue on 2026-12-11
    expect(adapted.adjustments.at(-1)!.reason).toMatch(/overdue by up to 10 day/)
    const review = t.human.weeklyReview()
    expect(review.summary).toMatch(/Week 2026-12-04 → 2026-12-11/)
    expect(t.human.weeklyReview().id).toBe(review.id) // one per period
    const exp = t.human.exportAll()
    expect((exp.plans as unknown[]).length).toBe(1)
    t.human.deleteAll()
    expect(t.human.plans()).toEqual([])
    expect(t.perf.goals().length).toBe(1) // goals stay in Performance Intelligence
  })
})
