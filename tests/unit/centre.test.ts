// The Intelligence Centre: the shared rules with known answers, then the real services together on a throwaway database.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mayPass, PER_HOUR, policyRows, routeEvent } from '../../src/shared/centre/bus'
import { allocate, analyse, readCriteria, readOptions, riskCost } from '../../src/shared/centre/decide'
import { citedAfter, conflicts } from '../../src/shared/centre/findings'
import { criticalPath, layers, type GNode } from '../../src/shared/centre/graph'
import { improvements, sameError, type Measures } from '../../src/shared/centre/improve'
import { assess, readPlan, templatePlan } from '../../src/shared/centre/objective'
import { reportCsv, reportMarkdown } from '../../src/shared/centre/report'
import { CORE_TEAM } from '../../src/shared/centre/roster'
import { SEED_ORG } from '../../src/shared/workforce'
import type { GoalView } from '../../src/shared/performance'
import { createRepos, type Repos } from '../../src/main/db'
import { Centre, type CentreDeps } from '../../src/main/centre/service'
import { lastPeriod } from '../../src/main/centre/measure'
import { PerformanceService } from '../../src/main/performance/service'
import { WorkforceService } from '../../src/main/workforce/service'
import { EventHub } from '../../src/main/ops/hub'
import { Timeline } from '../../src/main/ops/timeline'
import { ResearchWorkspace } from '../../src/main/ops/research'
import { SiiStore } from '../../src/main/sii/store'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { ApprovalBroker, ToolRegistry } from '../../src/main/tools/registry'
import { ALL_TOOLS } from '../../src/main/tools'
import { createWorkforceModule } from '../../src/main/workforce/module'
import { routeGroups } from '../../src/main/llm/toolRouter'

const agentIds = new Set(SEED_ORG.flatMap((d) => [d.director.id, ...d.agents.map((a) => a.id)]))

describe('bus rules', () => {
  it('passes only what the table allows, and never private information to a system without clearance', () => {
    expect(mayPass({ topic: 'finding.share', sender: 'research', privacy: 'normal' })).toEqual({ ok: true, to: 'agents' })
    expect(mayPass({ topic: 'finding.share', sender: 'automation', privacy: 'normal' }).ok).toBe(false)
    expect(mayPass({ topic: 'finding.share', sender: 'brain', privacy: 'finance' }).ok).toBe(false)
    expect(mayPass({ topic: 'constructor', sender: 'brain', privacy: 'normal' }).ok).toBe(false)
    expect(mayPass({ topic: 'finding.share', sender: 'research', privacy: 'normal' }, PER_HOUR).ok).toBe(false)
    expect(policyRows()).toHaveLength(6)
  })
  it('routes events and leaves the rest alone', () => {
    expect(routeEvent({ type: 'mission.failed', data: { id: 'm', title: 'X', error: 'e' } }).map((x) => x.topic)).toEqual(['objective.progress', 'improvement.signal'])
    expect(routeEvent({ type: 'note.created', data: {} })).toEqual([])
  })
})

describe('decisions', () => {
  const cs = readCriteria([{ name: 'Benefit', weight: 5 }, { name: 'Cost', weight: 1 }])
  const opt = (name: string, b: number, c: number, risks: unknown[] = []) => ({ name, scores: { Benefit: { low: b - 2, likely: b, high: b + 1 }, cost: c }, risks })
  it('calculates scores, risk and how firm the answer is', () => {
    const { options, problems } = readOptions([opt('Build', 8, 4, [{ text: 'Takes long', likelihood: 5, impact: 5, answer: '' }]), opt('Buy', 6, 6)], cs)
    expect(problems).toEqual([])
    expect(riskCost(options[0].risks)).toBeCloseTo(2.5)
    const a = analyse({ criteria: cs, options })
    // Build: (5×8 + 4) / 6 = 7.33, minus 2.5. Buy: 6.
    expect(a.ranked.map((r) => [r.name, Math.round(r.final * 100) / 100])).toEqual([['Buy', 6], ['Build', 4.83]])
    expect(a.pick).toBe('buy')
    expect(a.confidence).toBe('clear')
  })
  it('does not recommend when it is too close, and says when the safe choice differs', () => {
    const { options } = readOptions([opt('A', 7, 5), opt('B', 7, 5)], cs)
    expect(analyse({ criteria: cs, options })).toMatchObject({ pick: null, confidence: 'too close' })
    const two = readOptions([{ name: 'Bold', scores: { benefit: { low: 0, likely: 9, high: 10 }, cost: 5 } }, { name: 'Safe', scores: { benefit: { low: 6, likely: 7, high: 7 }, cost: 5 } }], cs).options
    expect(analyse({ criteria: cs, options: two }).warnings.join()).toContain('“Safe” holds up better')
  })
  it('repairs or refuses bad input', () => {
    const r = readOptions([{ name: 'A', scores: { Benefit: 99, Cost: 'x' }, risks: [{ text: 'r', likelihood: 50 }] }, { name: 'A' }, {}, null], cs)
    expect(r.options).toHaveLength(1)
    expect(r.options[0].scores.benefit.likely).toBe(10)
    expect(r.options[0].risks[0].likelihood).toBe(5)
    expect(r.problems.length).toBeGreaterThanOrEqual(2)
    expect(analyse({ criteria: cs, options: r.options }).pick).toBeNull()
  })
  it('shares out time: due first, then value per hour, never before what it needs', () => {
    const now = new Date('2026-05-01T12:00:00Z')
    const r = allocate(5, [{ id: '1', title: 'Big', hours: 4, value: 10, due: null }, { id: '2', title: 'Due', hours: 2, value: 1, due: '2026-05-03T12:00:00Z' }, { id: '3', title: 'Quick', hours: 1, value: 5, due: null, needs: ['4'] }, { id: '4', title: 'First', hours: 1, value: 1, due: null }], now)
    expect(r.chosen.map((x) => x.id)).toEqual(['2', '4', '3'])
    expect(r.used).toBe(4)
    expect(r.left.map((x) => x.id)).toEqual(['1'])
  })
})

describe('graphs', () => {
  const n = (id: string, needs: string[], size = 1, state: GNode['state'] = 'ready'): GNode => ({ id, title: id, sub: '', needs, size, state })
  it('lays out by depth and finds the longest open chain', () => {
    const g = [n('a', []), n('b', ['a'], 5), n('c', ['a']), n('d', ['b', 'c'])]
    expect(layers(g).map((x) => x.col)).toEqual([0, 1, 1, 2])
    expect(criticalPath(g)).toEqual(['a', 'b', 'd'])
    expect(criticalPath(g.map((x) => ({ ...x, state: 'done' as const })))).toEqual([])
  })
  it('survives a circle', () => { const g = [n('a', ['b']), n('b', ['a'])]; expect(layers(g)).toHaveLength(2); expect(criticalPath(g).length).toBeGreaterThan(0) })
})

describe('objectives', () => {
  const goal = (o: Partial<GoalView>): GoalView => ({ id: 1, name: 'G', status: 'active', priority: 'medium', startDate: '2026-01-01', targetDate: '2026-04-11', createdAt: '2026-01-01T00:00:00Z', progress: 50, milestones: [], tasks: [], history: [], blockedBy: [], forecast: { ratePerWeek: null, projected: null, basisDays: 0, note: '' }, ...o }) as unknown as GoalView
  const now = new Date(2026, 1, 20, 12)
  it('notices falling behind and proposes concrete ways back', () => {
    expect(assess(goal({}), now)).toMatchObject({ pace: 'on track', proposals: [] })
    const late = assess(goal({ progress: 10 }), now)
    expect(late.pace).toBe('behind')
    expect(late.proposals.map((p) => p.id)).toEqual(['deadline', 'priority'])
    expect(late.proposals[0].change).toMatchObject({ type: 'deadline', goalId: 1 })
    expect(assess(goal({ progress: 90 }), new Date(2026, 4, 1)).pace).toBe('overdue')
    expect(assess(goal({ targetDate: null }), now).pace).toBe('no deadline')
    expect(assess(goal({ status: 'completed' }), now).pace).toBe('done')
  })
  it('accepts a sound AI plan and cuts what is wrong', () => {
    const raw = { name: 'X', days: 30, milestones: [{ key: 'm1', name: 'One', days: 5, needs: ['m2'], agent: 'web-research' }, { key: 'm2', name: 'Two', days: 400, needs: ['m1'], agent: 'made-up' }] }
    const { plan, problems } = readPlan(raw, { agents: agentIds, days: 20, fallbackName: 'F' })
    expect(plan!.milestones.map((m) => [m.needs, m.agent, m.days])).toEqual([[[], 'web-research', 5], [['m1'], null, 20]])
    expect(problems.join()).toContain('made-up')
    expect(readPlan('nonsense', { agents: agentIds, days: null, fallbackName: 'F' }).plan).toBeNull()
  })
  it('standard plans use agents that exist', () => {
    for (const t of ['Build a new software module', 'Research solar storms', 'Organise my digital workspace', 'Explore a business opportunity', 'Get fit']) { const p = templatePlan(t, null); expect(p.source).toBe('template'); for (const m of p.milestones) if (m.agent) expect(agentIds.has(m.agent), `${t}: ${m.agent}`).toBe(true) }
    for (const c of CORE_TEAM) expect(agentIds.has(c.agentId), c.agentId).toBe(true)
    expect(CORE_TEAM).toHaveLength(10)
  })
})

describe('findings, improvements and reports', () => {
  it('links a quote to the source behind it', () => {
    const r = 'Intro text here. [3]\n\nSleep improves recall by 12% in adults [1][2]. Another claim follows [4].\nNo source on this line about memory and naps.'
    expect(citedAfter(r, 'Sleep improves recall by 12% in adults')).toBe(1)
    expect(citedAfter(r, 'Another claim follows')).toBe(4)
    expect(citedAfter(r, 'No source on this line about memory')).toBeNull()
    expect(citedAfter(r, 'not in the text at all, really')).toBeNull()
  })
  it('flags different figures for the same thing, not different things', () => {
    const f = (id: number, text: string) => ({ id, text, sourceId: null, accepted: false })
    expect(conflicts([f(1, 'Sleep training improves adult recall by 12%'), f(2, 'Sleep training improves adult recall by 30%')])[0].why).toContain('12% and 30%')
    expect(conflicts([f(1, 'Sleep training improves adult recall by 12%'), f(2, 'Coffee prices rose by 30% in Brazil')])).toEqual([])
    expect(conflicts([f(1, 'Sleep training improves adult recall'), f(2, 'Sleep training does not improve adult recall')])).toHaveLength(1)
    expect(conflicts([f(1, 'The telescope launched into orbit in 2021'), f(2, 'The telescope launched into orbit in 2022')])).toEqual([])
  })
  const base: Measures = { days: 30, agents: [], errors: [], workflows: [], signals: [], unused: { agents: [], tools: 0, toolsTotal: 0 }, missions: 0, dailyTokens: { used: 0, limit: 0 } }
  it('proposes only from enough evidence', () => {
    expect(improvements(base)).toEqual([])
    const a = { id: 'x', name: 'X', retries: 0, revisions: 0, avgMs: 1000, tokens: 0 }
    expect(improvements({ ...base, agents: [{ ...a, finished: 2, completed: 0, failed: 2 }] })).toEqual([])
    expect(improvements({ ...base, agents: [{ ...a, finished: 10, completed: 5, failed: 5 }], errors: [{ where: 'X', error: 'No key 12', n: 3 }] }).map((i) => i.key)).toEqual(['agent-fails:x', expect.stringMatching(/^repeat:/)])
    expect(sameError('Task 12 “abc” failed')).toBe(sameError('Task 99 “def” failed'))
  })
  it('exports reports safely', () => {
    const r = { kind: 'daily' as const, from: '', to: '', label: 'Monday', accomplished: [{ at: 't', title: '=HYPERLINK("x")', by: 'You' }], discoveries: [], objectives: [], agents: [{ name: 'A|B', completed: 1, failed: 0, tokens: 5 }], failures: [], problems: [], improvements: [], next: [], totals: { missions: 0, missionsFailed: 0, tasks: 0, tokens: 0, decisions: 0, messages: 0, refused: 0 } }
    expect(reportMarkdown(r)).toContain('| A/B | 1 | 0 | 5 |')
    expect(reportCsv(r)).toContain(`"'=HYPERLINK(""x"")"`)
  })
  it('knows the last complete day and week', () => {
    expect(lastPeriod('daily', new Date(2026, 2, 1, 7, 30)).key).toBe('2026-02-28')
    expect(lastPeriod('weekly', new Date(2026, 2, 4, 7, 30)).key).toBe('2026-02-23')
  })
})

// ------------------------------------------------------------------ the services together
let dir: string, repos: Repos, now: Date, ai: ((p: { system: string; prompt: string }) => string) | null, said: string[], load: number, c: Centre, wf: WorkforceService, hub: EventHub, perf: PerformanceService, sii: SiiStore, report: { body: string; citations: { title: string; url: string }[] } | null, jobs: string[], memories: string[]
const db = () => repos.db.$raw
const settle = () => new Promise((r) => setTimeout(r, 30))
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jarvis-centre-')); repos = createRepos(join(dir, 'j.db')); now = new Date(2026, 4, 12, 10); ai = null; said = []; load = 10; jobs = []; memories = []; report = null
  const log = (m: string, e?: unknown) => { if (process.env.DEBUG) console.log(m, e) }
  perf = new PerformanceService({ repos, settings: () => repos.settings.get().performance, emit: () => undefined, log, now: () => now, timezone: () => 'America/Toronto' } as never)
  wf = new WorkforceService({ db: db(), clock: () => now, jobs: { create: (n) => (jobs.push(n.title), { id: `j${jobs.length}` } as never), cancel: () => ({}) as never, ensure: () => undefined, status: () => null, paused: () => false }, tools: { facts: () => undefined, spec: () => null, validate: () => null, execute: async () => ({ content: '', isError: false, status: 'ok' }) } as never, central: () => null, providerFor: () => ({}) as never, providerModels: () => ({ provider: 'groq', main: 'm', utility: null }), aiReady: () => ({ ok: true }), emit: () => undefined, log })
  wf.store.seed()
  hub = new EventHub({ db: db(), log, now: () => now })
  sii = new SiiStore(db(), () => now)
  const registry = new ToolRegistry({ settings: () => repos.settings.get() } as never, new ApprovalBroker(() => undefined))
  for (const t of ALL_TOOLS) registry.register(t)
  const deps = { ready: () => !!ai, complete: async (p: { system: string; prompt: string }) => ai!(p) }
  const research = new ResearchWorkspace({ db: db(), report: (id: number) => repos.reports.get(id), ai: deps, fetch, changed: () => undefined, propose: async () => '', addTask: () => 1 } as never)
  const ops = { hub, timeline: new Timeline(db(), log), research, health: { checks: () => [{ id: 'db', group: 'Core', label: 'Database', state: 'ok', detail: 'fine', fix: null }, { id: 'x', group: 'Core', label: 'X', state: 'warn', detail: 'slow', fix: null }, { id: 'y', group: 'Connections', label: 'Y', state: 'off', detail: '', fix: null }] }, flows: { waiting: () => [] }, suggestMemory: async (t: string) => (memories.push(t), { id: 1, note: 'Added to the review list.' }) }
  const intel = { start: ({ query }: { query: string }) => { const r = repos.reports.create({ title: query, kind: 'web', query }); repos.reports.finish(r.id, report ? { status: 'done', ...report } : { status: 'error', error: 'No key' }); return repos.reports.get(r.id)! }, wait: async () => undefined, cancel: () => undefined }
  c = new Centre({ repos, wf: () => wf, perf, ops: () => ops, intel, sii: () => ({ store: sii, evolution: {} }), strategy: () => ({ opportunities: () => [] }), jobs: { status: () => ({}), approve: () => ({}), cancel: () => ({}) }, registry, central: () => null, ai: deps, known: async () => ['Known fact'], snapshot: async () => ({ cpuLoad: load, memUsed: 1, memTotal: 2, battery: null, power: { source: 'ac' } }), paused: () => false, notify: (t: string) => said.push(t), changed: () => undefined, goalsChanged: () => undefined, log, now: () => now } as unknown as CentreDeps)
})
afterEach(() => { c.stop(); db().close(); rmSync(dir, { recursive: true, force: true }) })
const run = (sql: string, ...a: unknown[]) => db().prepare(sql).run(...a)

describe('the Centre', () => {
  it('turns a plan into a goal, gives a milestone to the agents once, and lets only the user finish it', async () => {
    const plan = await c.objectives.plan('Research solar storms and their effects', null)
    expect(plan.source).toBe('template')
    const g = c.objectives.create(plan)
    expect(() => c.objectives.create(plan)).toThrow(/already have an active objective/)
    const o = c.objectives.get(g)
    expect(o.graph.map((x) => x.state)).toEqual(['ready', 'waiting', 'waiting', 'waiting'])
    const first = o.goal.milestones[0].id
    expect(o.agents[first].id).toBe('research-director')
    const { missionId } = c.objectives.start(first)
    expect(() => c.objectives.start(first)).toThrow(/already have this milestone/)
    expect(wf.store.mission(missionId)!.objective).toContain('Led by')
    run("UPDATE wf_missions SET status = 'completed', completed_at = ? WHERE id = ?", now.toISOString(), missionId)
    // The agents being done does not finish the milestone: you are asked.
    expect(c.objectives.get(g).goal.milestones[0].status).not.toBe('completed')
    const ask = c.pending().find((p) => p.act === 'milestone')!
    expect(() => c.objectives.finish(g)).toThrow(/Not finished yet/)
    await c.answer(ask.id, true)
    expect(c.objectives.get(g).graph.map((x) => x.state)).toEqual(['done', 'ready', 'waiting', 'waiting'])
    for (const m of c.objectives.get(g).goal.milestones) c.objectives.completeMilestone(m.id)
    for (const d of c.objectives.get(g).doneWhen.filter((x) => x.kind === 'check')) c.objectives.check(g, d.id, true)
    expect(() => c.objectives.check(g, 'milestones', true)).toThrow()
    c.objectives.finish(g)
    expect(perf.goal(g).status).toBe('completed')
  })
  it('uses a sound AI plan, and falls back plainly when the answer is useless', async () => {
    ai = () => JSON.stringify({ name: 'Shop', days: 10, milestones: [{ key: 'a', name: 'Look', days: 3, agent: 'web-research' }, { key: 'b', name: 'Decide', days: 9, needs: ['a'] }] })
    expect(await c.objectives.plan('Open a small online shop', null)).toMatchObject({ source: 'ai', name: 'Shop' })
    ai = () => 'Sorry, no.'
    const p = await c.objectives.plan('Open a small online shop', null)
    expect(p.source).toBe('template')
    expect(p.notes[0]).toMatch(/AI/)
  })
  it('notices an objective falling behind once, and applies an adjustment only when chosen', async () => {
    const g = c.objectives.create({ ...templatePlan('Build a small app', 40), name: 'App' })
    await c.objectives.review({ rest: null })
    now = new Date(2026, 5, 10, 10)
    await c.objectives.review({ rest: null }); await c.objectives.review({ rest: null })
    expect(said.filter((t) => t.includes('App'))).toHaveLength(1)
    const before = perf.goal(g).targetDate
    const a = c.objectives.get(g).assessment
    expect(a.pace).toBe('behind')
    expect(perf.goal(g).targetDate).toBe(before)
    await c.objectives.adjust(g, 'deadline')
    expect(perf.goal(g).targetDate! > before!).toBe(true)
    const ms = c.objectives.get(g).assessment.proposals.find((p) => p.id.startsWith('ms:'))
    if (ms) { await c.objectives.adjust(g, ms.id); expect(perf.milestones(g)[0].deadline).toBe('2026-06-17') }
  })
  it('prepares the next milestone only where allowed, waiting for approval, and not while the Mac is busy', async () => {
    const g = c.objectives.create({ ...templatePlan('Research tides', 40), name: 'Tides' })
    await c.tick()
    expect(wf.store.missions()).toHaveLength(0)
    c.objectives.setHelping(g, true)
    await c.objectives.review({ rest: 'busy' })
    expect(wf.store.missions()).toHaveLength(0)
    await c.tick(); await c.tick()
    const ms = wf.store.missions()
    expect(ms.map((m) => m.status)).toEqual(['awaiting_approval'])
    expect(jobs).toHaveLength(0)
    const p = c.pending().find((x) => x.act === 'mission')!
    await c.answer(p.id, true)
    expect(wf.store.missions()[0].status).toBe('planning')
    expect(jobs).toHaveLength(1)
  })
  it('refuses the same mission twice', () => {
    wf.createMission({ objective: 'Compare three e-bikes for commuting', origin: 'user' })
    expect(() => wf.createMission({ objective: ' compare three  E-bikes for commuting', origin: 'user' })).toThrow(/already have this mission/)
    expect(wf.createMission({ objective: 'Compare three e-bikes for commuting', origin: 'schedule' }).id).toBe(wf.store.missions()[0].id)
    expect(wf.store.missions()).toHaveLength(1)
  })
  it('bus: delivers once, records refusals, hides private text, and holds back a flood', async () => {
    const m = { topic: 'finding.share' as const, sender: 'research' as const, subject: 'S', body: 'Tides follow the Moon', key: 'k1' }
    expect((await c.bus.send(m))!.status).toBe('delivered')
    expect(await c.bus.send(m)).toBeNull()
    expect(wf.memoryFor(wf.store.agent('data-analysis')!, 'tides moon', 5).map((x) => [x.content, x.verified])).toEqual([['S: Tides follow the Moon', false]])
    expect((await c.bus.send({ ...m, sender: 'tools', key: 'k2' }))!.status).toBe('refused')
    await c.bus.send({ topic: 'objective.progress', sender: 'brain', subject: 'x', body: 'my salary', privacy: 'finance', key: 'k3' })
    expect(c.bus.recent().find((x) => x.privacy === 'finance')!.body).toBe('')
    for (let i = 0; i < PER_HOUR + 20; i++) await c.bus.send({ ...m, key: `f${i}` })
    expect(c.bus.counts().find((x) => x.topic === 'finding.share')).toMatchObject({ delivered: PER_HOUR, refused: 2 })
  })
  it('a failed mission reaches its objective’s log and the improvement signals through the Event Hub', async () => {
    const g = c.objectives.create({ ...templatePlan('Research tides', 40), name: 'Tides' })
    const { missionId } = c.objectives.start(c.objectives.get(g).goal.milestones[0].id)
    c.start(); hub.scan()
    now = new Date(+now + 60_000)
    run("UPDATE wf_missions SET status = 'failed', error = 'No key', updated_at = ? WHERE id = ?", now.toISOString(), missionId)
    hub.scan(); await settle()
    expect(c.objectives.get(g).log.map((l) => l.text).join()).toContain('Mission failed')
    expect(c.bus.counts().find((x) => x.topic === 'improvement.signal')!.delivered).toBe(1)
    expect((await c.overview()).failed[0]).toMatchObject({ retry: missionId, why: 'No key' })
  })
  it('research: gathers, quotes exactly, links sources, waits for the user, then concludes and suggests a memory', async () => {
    report = { body: 'High tides happen about twice every lunar day in most places [1]. The largest tides occur near the new and full moon phases [2].\n\n## Confidence\nWell known.', citations: [{ title: 'NOAA', url: 'https://oceanservice.noaa.gov/tides' }, { title: 'Blog', url: 'https://example.com/tides' }] }
    ai = (p) => (p.system.startsWith('You extract') ? JSON.stringify([{ quote: 'The largest tides occur near the new and full moon phases', claim: 'Tides are largest at new and full moon.' }, { quote: 'Tides are caused by whales swimming in circles', claim: 'Whales.' }]) : 'Tides are largest at new and full moon [2].')
    const id = c.pipeline.add('When are tides largest?')
    expect(c.pipeline.add('when are tides largest?')).toBe(id)
    await expect.poll(() => c.pipeline.get(id).stage).toBe('review')
    const p = c.pipeline.get(id)
    expect(p.findings).toHaveLength(1)
    expect(p.findings[0]).toMatchObject({ accepted: false, source: { title: 'Blog' } })
    expect(p.sourceList).toHaveLength(2)
    await expect(c.pipeline.draft(id)).rejects.toThrow(/Accept at least one/)
    expect(() => c.pipeline.accept(id, 999, true)).toThrow()
    c.pipeline.accept(id, p.findings[0].id, true)
    c.pipeline.conclude(id, await c.pipeline.draft(id))
    expect(await c.pipeline.remember(id)).toContain('review list')
    expect(memories[0]).toContain('https://example.com/tides')
    expect(c.pipeline.get(id)).toMatchObject({ stage: 'done', remembered: true })
  })
  it('research: a failure is shown, a system’s idea waits, and a restart continues', async () => {
    ai = () => '[]'
    const bad = c.pipeline.add('A question that fails')
    await expect.poll(() => c.pipeline.get(bad).stage).toBe('failed')
    expect(c.pipeline.get(bad).error).toBe('No key')
    await c.bus.send({ topic: 'research.request', sender: 'intelligence', subject: 'Why do tides differ?', key: 'r1' })
    const idea = c.pipeline.list().find((x) => x.asked === 'Intelligence')!
    await c.pipeline.pump()
    expect(c.pipeline.get(idea.id).stage).toBe('waiting')
    expect(c.pending().some((p) => p.id === `ask:${idea.id}`)).toBe(true)
    run("UPDATE ic_pipeline SET stage = 'gathering', attempts = 1, asked = 'you' WHERE id = ?", idea.id)
    load = 95; (c as unknown as { seen: null }).seen = null // the last measurement is kept for 20 seconds
    c.pipeline.recover(); await settle()
    expect(c.pipeline.get(idea.id)).toMatchObject({ stage: 'waiting', note: expect.stringContaining('busy') })
    run("UPDATE ic_pipeline SET stage = 'gathering', attempts = 2 WHERE id = ?", idea.id)
    c.pipeline.recover()
    expect(c.pipeline.get(idea.id).stage).toBe('failed')
  })
  it('decisions: AI options are checked, a made decision is fixed, and it reaches the Knowledge Graph', async () => {
    await expect(c.decisions.think({ question: 'Build or buy the tool?' })).rejects.toThrow(/AI provider/)
    ai = (p) => { expect(p.prompt).toContain('Known fact'); return JSON.stringify({ criteria: [{ name: 'Benefit', weight: 5 }], options: [{ name: 'Build', scores: { Benefit: 8 }, steps: ['Design', 'Make'] }, { name: 'Buy', scores: { Benefit: 5 } }] }) }
    const id = await c.decisions.think({ question: 'Build or buy the tool?' })
    const d = c.decisions.get(id)
    expect(d.analysis.pick).toBe('build')
    c.decisions.edit(id, { criteria: d.criteria, options: d.options.map((o) => (o.id === 'buy' ? { ...o, scores: { benefit: 10 } } : o)) })
    expect(c.decisions.get(id).analysis.pick).toBe('buy')
    expect(() => c.decisions.decide(id, 'nope', '', null)).toThrow()
    c.decisions.decide(id, 'build', 'I like it', '2026-05-11')
    expect(() => c.decisions.edit(id, { criteria: d.criteria, options: d.options })).toThrow(/kept/)
    expect(c.pending().some((p) => p.id === `review:${id}`)).toBe(true)
    c.decisions.outcome(id, 'It worked')
    expect(c.pending().some((p) => p.id === `review:${id}`)).toBe(false)
    expect(c.decisions.toPlan(id).milestones.map((m) => m.name)).toEqual(['Design', 'Make'])
    const kg = new KnowledgeStore(db()); await ingestAll(kg)
    expect(kg.byKey(`ic_decision:${id}`)).toMatchObject({ type: 'decision', description: expect.stringContaining('Chose “Build”') })
    const own = c.decisions.add({ question: 'Which colour first?', options: ['Red', 'Blue'] })
    expect(c.decisions.get(own).analysis.pick).toBeNull()
  })
  it('improvement: files measured proposals once, and a rejected one stays away', () => {
    const m = wf.createMission({ objective: 'Something to measure here', origin: 'user' })
    for (let i = 0; i < 5; i++) { const t = wf.store.insertTask({ missionId: m.id, key: `t${i}`, title: 'T', objective: 'o', kind: 'research', departmentId: 'research', agentId: 'web-research', dependsOn: [] }); run("UPDATE wf_tasks SET status = ?, error = ?, updated_at = ? WHERE id = ?", i < 4 ? 'failed' : 'completed', i < 4 ? `Search ${i} failed` : null, now.toISOString(), t.id) }
    expect(c.look()).toEqual({ created: 2, updated: 0 })
    expect(c.look()).toEqual({ created: 0, updated: 2 })
    const v = c.improve()
    expect(v.proposals[0].evidence[0]).toContain('4 of 5')
    expect(v.mistakes).toEqual([{ where: 'Web Research Agent', error: expect.any(String), n: 4 }])
    expect(v.measured).toMatchObject({ tasks: 5, completion: 0.2 })
    expect(v.unused.tools.length).toBeGreaterThan(50)
  })
  it('reports: complete periods are made once, and quiet days do not notify', async () => {
    await c.daily()
    expect(c.reports().map((r) => r.kind).sort()).toEqual(['daily', 'weekly'])
    expect(said).toEqual(['Your weekly operations report'])
    await c.daily()
    expect(c.reports()).toHaveLength(2)
    const t = repos.tasks.add({ title: 'Call the bank' }); run('UPDATE tasks SET completed_at = ? WHERE id = ?', new Date(+now - 3600_000).toISOString(), t.id)
    expect(c.liveReport('daily').accomplished).toEqual([{ at: expect.any(String), title: 'Call the bank', by: 'You' }])
    expect(c.liveReport('daily').problems[0].title).toBe('X')
  })
  it('overview, team, tasks and diagnostics agree with the records', async () => {
    const o = await c.overview()
    expect(o).toMatchObject({ state: 'idle', health: { score: 75 }, counts: { agents: agentIds.size, running: 0 } })
    expect(c.team().core).toHaveLength(10)
    const m = wf.createMission({ objective: 'Something to run here', origin: 'user' })
    run("UPDATE wf_missions SET status = 'running' WHERE id = ?", m.id)
    const add = (key: string, dependsOn: string[], status: string) => { const t = wf.store.insertTask({ missionId: m.id, key, title: key, objective: 'o', kind: 'research', departmentId: 'research', agentId: 'web-research', dependsOn }); run('UPDATE wf_tasks SET status = ? WHERE id = ?', status, t.id); return t.id }
    const a = add('a', [], 'running'), b = add('b', ['a'], 'pending')
    const t = c.tasks()
    expect(t.queue.map((q) => [q.title, q.blocked])).toEqual([['a', null], ['b', 'Waits for “a”']])
    expect(t.graph.map((x) => [x.id, x.state])).toEqual([[a, 'running'], [b, 'waiting']])
    expect(t.critical).toEqual([a, b])
    expect((await c.overview()).now[0]).toMatchObject({ who: 'Web Research Agent', what: 'a' })
    expect(c.diagnostics().bus.counts).toHaveLength(6)
    expect(() => c.handlers()['ic.saveSettings']({ daily: 'yes' })).toThrow()
    expect(c.handlers()['ic.saveSettings']({ restWhenBusy: false }).restWhenBusy).toBe(false)
  })
  it('the app hands the resting rule to the agents, and chat finds the Centre', async () => {
    const mod = createWorkforceModule({ db: repos.db, repos, rest: async () => 'busy' } as never) as unknown as { wf?: { d: { rest?: () => Promise<string | null> } }; service?: { d: { rest?: () => Promise<string | null> } } }
    expect(await (mod.wf ?? mod.service)!.d.rest!()).toBe('busy')
    for (const t of ['Open the intelligence centre', 'How are my long-term objectives going?', 'Show me the weekly operations report', 'What needs my approval?']) expect(routeGroups(t, 'standby').has('workforce'), t).toBe(true)
    expect(routeGroups('What is the weather today?', 'standby').has('workforce')).toBe(false)
  })
})
