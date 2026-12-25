// Operations: the shared rules with known answers, then the services on a throwaway database with made-up data.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_TYPES, sampleEvent, validateEvent } from '../../src/shared/ops/events'
import * as F from '../../src/shared/ops/flow'
import { dueIn, parseIntent } from '../../src/shared/ops/intent'
import * as R from '../../src/shared/ops/research'
import { cycles, recommend, type ArchMap, type ArchModule } from '../../src/shared/ops/arch'
import { createRepos, type Repos } from '../../src/main/db'
import { EventHub, SOURCES } from '../../src/main/ops/hub'
import { AI_PER_DAY, FlowEngine, type FlowActions } from '../../src/main/ops/flows'
import { Timeline } from '../../src/main/ops/timeline'
import { ResearchWorkspace, type ResearchDeps } from '../../src/main/ops/research'
import { AppHealth, fixFor, scrub, type HealthDeps } from '../../src/main/ops/health'
import { cargoPackages, composerPackages, gemPackages, goPackages, lockPackages, pipfilePackages, pnpmPackages, poetryPackages, privateNpm, requirementPackages, uvPackages, yarnPackages } from '../../src/main/ops/lockfiles'
import { Desk } from '../../src/main/ops/desk'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { ALL_TOOLS } from '../../src/main/tools'
import arch from 'virtual:arch'

const N = (id: string, type: F.NodeType, config: Record<string, string> = {}, retries = 0): F.FlowNode => ({ id, type, name: id, x: 0, y: 0, config, retries })
const E = (from: string, to: string, port: F.Port = 'out'): F.FlowEdge => ({ from, to, port })
let dir: string, repos: Repos
const db = () => repos.db.$raw
const errs: string[] = []
const log = (m: string, e?: unknown) => { if (e) errs.push(`${m}: ${(e as Error).message}`) }
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'jarvis-ops-')); repos = createRepos(join(dir, 'j.db')); errs.length = 0 })
afterEach(() => { db().close(); rmSync(dir, { recursive: true, force: true }) })

describe('events', () => {
  it('every kind accepts its own sample and refuses a wrong shape', () => {
    for (const t of EVENT_TYPES) expect(validateEvent(t, sampleEvent(t)), t).toMatchObject({ ok: true })
    expect(validateEvent('task.created', { title: 5 }).ok).toBe(false)
    expect(validateEvent('made.up', {}).ok).toBe(false)
    expect(validateEvent('constructor', {}).ok).toBe(false)
  })
})

describe('workflow rules', () => {
  it('fills in values, never runs them, and does not reach into prototypes', () => {
    const s: F.Scope = { event: { title: 'A "quoted" one' }, vars: { n: 3 }, steps: { ai1: { text: 'hi' } } }
    expect(F.fill('{{event.title}} {{vars.n}} {{ai1.text}} {{nope.x}}', s)).toBe('A "quoted" one 3 hi ')
    expect(F.fill('{{event.constructor}}{{vars.__proto__}}', s)).toBe('')
    expect(F.fillJson('{"q": "{{event.title}}"}', s)).toEqual({ q: 'A "quoted" one' })
  })
  it('compares numbers as numbers and text as text', () => {
    expect(F.compare('10', 'is more than', '9')).toBe(true)
    expect(F.compare('High', 'equals', 'high')).toBe(true)
    expect(F.compare('', 'is empty', '')).toBe(true)
    expect(F.compare('abc', 'does not contain', 'b')).toBe(false)
  })
  it('finds what is wrong with a drawing', () => {
    const bad: F.FlowGraph = { nodes: [N('start', 'trigger', { on: 'schedule', schedule: 'sometimes' }), N('t', 'task'), N('l', 'note', { title: 'x', body: '{{zz.text}}' })], edges: [E('start', 't'), E('t', 'l'), E('l', 't')] }
    const p = F.checkGraph(bad).map((x) => x.text).join('\n')
    for (const x of ['schedule is not understood', 'needs “Title”', 'round in a circle', 'does not exist']) expect(p).toContain(x)
    for (const t of F.TEMPLATES) expect(F.checkGraph(t.graph).filter((x) => !x.warn), t.id).toEqual([])
  })
  it('a branch not taken is skipped, and a join waits for the branch that was', () => {
    const g: F.FlowGraph = { nodes: [N('start', 'trigger'), N('c', 'condition'), N('a', 'set'), N('b', 'set'), N('end', 'set')], edges: [E('start', 'c'), E('c', 'a', 'yes'), E('c', 'b', 'no'), E('a', 'end'), E('b', 'end')] }
    const st = new Map<string, Pick<F.StepState, 'status' | 'port'>>([['start', { status: 'done', port: 'out' }], ['c', { status: 'done', port: 'yes' }]])
    const p = F.plan(g, st)
    expect(p.ready).toEqual(['a'])
    expect(p.skip).toContain('b')
    expect(p.finished).toBe(false)
  })
})

describe('commands', () => {
  it('understands the examples', () => {
    const d = (t: string) => parseIntent(t).do
    expect(parseIntent('Find my latest business research')).toMatchObject({ do: 'find', latest: true })
    expect(d('Summarize my upcoming priorities')).toBe('priorities')
    expect(parseIntent('Find documents related to Project Apollo')).toMatchObject({ do: 'find', kinds: expect.arrayContaining(['document']) })
    expect(d('Show me everything connected to this contact')).toBe('related')
    expect(d('Check whether any automations have failed')).toBe('failures')
    expect(parseIntent('Create a task from this discovery')).toMatchObject({ do: 'task', fromContext: true })
    expect(d('Show my current system performance')).toBe('performance')
    expect(d('Why is the sky blue')).toBe('ask')
  })
  it('reads a due day out of a task', () => {
    const r = dueIn('call the bank tomorrow', new Date('2026-03-10T10:00:00'))
    expect(r.text).toBe('call the bank')
    expect(new Date(r.due!).getDate()).toBe(11)
  })
})

describe('evidence', () => {
  const src = (id: number, url: string, score = 80): R.ResSource => ({ id, title: `S${id}`, url, doi: null, authors: '', publisher: '', year: 2025, type: 'peer-reviewed', score, why: [], yours: false, origin: 'you', note: '', addedAt: '' })
  const f = (id: number, sourceId: number | null, stance: R.Stance, accepted = true): R.ResFinding => ({ id, text: `F${id}`, sourceId, basis: accepted ? 'quoted' : 'ai', accepted, at: '', links: [{ hypothesisId: 1, stance }] })
  it('counts only accepted findings with a source, and one publisher once', () => {
    const s = [src(1, 'https://a.org/1'), src(2, 'https://a.org/2'), src(3, 'https://b.org/1')]
    expect(R.weigh({ id: 1 }, [f(1, null, 'supports'), f(2, 1, 'supports', false)], s).verdict).toBe('untested')
    expect(R.weigh({ id: 1 }, [f(1, 1, 'supports'), f(2, 2, 'supports')], s).independent).toBe(1)
    expect(R.weigh({ id: 1 }, [f(1, 1, 'supports'), f(3, 3, 'contradicts')], s).verdict).toBe('contested')
    expect(R.contradictions([{ id: 1, text: '', note: '', decided: '' }], [f(1, 1, 'supports'), f(3, 3, 'contradicts')])).toHaveLength(1)
  })
  it('rates kinds of source differently and says why', () => {
    const c = (type: R.SourceType) => R.credibility({ type, year: 2025, authors: 'A', url: 'https://x.org', doi: null, title: 't' })
    expect(c('peer-reviewed').score).toBeGreaterThan(c('community').score)
    expect(c('community').why.length).toBeGreaterThan(0)
    expect(R.cleanDoi('https://doi.org/10.1234/AbC.5.')).toBe('10.1234/abc.5')
  })
})

describe('how JARVIS is built', () => {
  it('reads its own source', () => {
    expect(arch.modules.length).toBeGreaterThan(100)
    expect(arch.modules.find((m) => m.id === 'main/ops')?.tables).toContain('ops_runs')
    expect(JSON.stringify(arch)).not.toMatch(/\/Users\//)
  })
  it('finds circles, and recommends only with evidence', () => {
    const m = (id: string, uses: string[]): ArchModule => ({ id, layer: 'main', files: 1, lines: 10, biggest: { file: 'x', lines: 10 }, uses: Object.fromEntries(uses.map((u) => [u, 1])), tests: 1, tables: [], calls: [], tools: 0 } as unknown as ArchModule)
    expect(cycles([m('a', ['b']), m('b', ['c']), m('c', ['a']), m('d', ['a'])]).map((c) => [...c].sort())).toEqual([['a', 'b', 'c']])
    const none = recommend({ ...arch, modules: [] }, { methods: [], failedJobs: [], vulnerable: [], dbBytes: 1e6, notifications: { unread: 0, topKind: null, topShare: 0 } })
    expect(none).toEqual([])
    for (const r of recommend(arch, { methods: [{ method: 'x.y', calls: 50, errors: 40, avgMs: 5, maxMs: 9, lastError: 'boom' }], failedJobs: [{ title: 'J', n: 9, error: 'no' }], vulnerable: [], dbBytes: 1e6, notifications: { unread: 900, topKind: 'job', topShare: 0.9 } })) for (const k of ['problem', 'impact', 'solution', 'complexity', 'risk'] as const) expect(r[k], r.id).toBeTruthy()
  })
})

// ---------------- services ----------------
const DAY = 86400_000
function acts(over: Partial<FlowActions> = {}): FlowActions {
  return { notify: vi.fn(), task: vi.fn((o) => { const t = repos.tasks.add({ title: o.title }); return { id: t.id, title: t.title } }), note: vi.fn(() => ({ id: 1, title: 'n' })), memory: vi.fn(async () => ({ id: null, note: 'known' })), file: vi.fn(() => ({ category: '', folder: '', why: '', text: '' })), research: vi.fn(() => ({ id: 1, title: 'r', sources: 0 })), report: vi.fn(() => ({ id: 1, text: 't' })), mission: vi.fn(() => ({ id: 'm1' })), refresh: vi.fn(async () => undefined), ai: vi.fn(async () => 'answer'), toolCheck: vi.fn(async () => ({ allow: 'yes' as const })), tool: vi.fn(async () => ({ ok: true, text: 'ok' })), tools: () => [{ name: 'web_search', what: '', asks: false }, { name: 'send_mail', what: '', asks: true }], ...over }
}
function engine(a: FlowActions, o: { now?: () => Date; paused?: () => boolean } = {}) {
  const hub = new EventHub({ db: db(), log, now: o.now })
  const notify = vi.fn()
  return { hub, notify, e: new FlowEngine({ db: db(), hub, act: a, changed: () => undefined, notify, log, paused: o.paused ?? (() => false), now: o.now }) }
}
const settle = async (e: FlowEngine, id: number, want: F.RunStatus) => { for (let i = 0; i < 200 && e.getRun(id).status !== want; i++) { await e.advance(id); await new Promise((r) => setTimeout(r, 5)) } expect(e.getRun(id).status, e.getRun(id).error ?? '').toBe(want); return e.getRun(id) }

describe('event hub', () => {
  it('every source can be read, the past is not replayed, and one record is announced once', () => {
    const { hub } = engine(acts())
    repos.tasks.add({ title: 'Old one' })
    hub.scan()
    expect(errs).toEqual([])
    expect([...hub.problems]).toEqual([])
    expect(SOURCES.length).toBeGreaterThan(10)
    expect(hub.recent()).toEqual([])
    db().prepare("INSERT INTO tasks (title, created_at) VALUES ('New one', ?)").run(new Date(Date.now() + 1000).toISOString())
    hub.scan(); hub.scan()
    expect(hub.recent().filter((x) => x.type === 'task.created').map((x) => x.data.title)).toEqual(['New one'])
  })
})

describe('workflow engine', () => {
  const save = (e: FlowEngine, graph: F.FlowGraph) => e.save({ name: 'W', graph }).id
  it('runs steps, branches on the result and keeps what happened', async () => {
    const a = acts(), { e } = engine(a)
    const id = save(e, { nodes: [N('start', 'trigger', { on: 'manual' }), N('s', 'set', { name: 'n', value: '7' }), N('c', 'condition', { match: 'all', rules: '{{vars.n}} | is more than | 5' }), N('yes', 'notify', { title: 'Big {{vars.n}}' }), N('no', 'notify', { title: 'Small' })], edges: [E('start', 's'), E('s', 'c'), E('c', 'yes', 'yes'), E('c', 'no', 'no')] })
    const r = await settle(e, e.run(id), 'done')
    expect(a.notify).toHaveBeenCalledTimes(1)
    expect(vi.mocked(a.notify).mock.calls[0][0]).toBe('Big 7')
    expect(r.steps.find((s) => s.node === 'no')?.status).toBe('skipped')
  })
  it('a test changes nothing', async () => {
    const a = acts(), { e } = engine(a)
    const id = save(e, { nodes: [N('start', 'trigger', { on: 'manual' }), N('t', 'task', { title: 'X' }), N('a', 'ai', { prompt: 'p' }), N('n', 'notify', { title: 'Y' })], edges: [E('start', 't'), E('t', 'a'), E('a', 'n')] })
    await settle(e, e.run(id, { test: true }), 'done')
    for (const f of [a.task, a.ai, a.notify]) expect(f).not.toHaveBeenCalled()
    expect(repos.tasks.list('open')).toHaveLength(0)
  })
  it('a tool that changes something waits for a yes, survives a restart, and a no stops it', async () => {
    const a = acts({ toolCheck: vi.fn(async () => ({ allow: 'ask' as const, title: 'Send?', detail: 'to: A' })) })
    const one = engine(a)
    const id = save(one.e, { nodes: [N('start', 'trigger', { on: 'manual' }), N('m', 'tool', { tool: 'send_mail', input: '{"to": "A"}' })], edges: [E('start', 'm')] })
    const run = one.e.run(id)
    await settle(one.e, run, 'waiting')
    expect(a.tool).not.toHaveBeenCalled()
    const two = engine(a) // JARVIS was closed and opened again
    expect(two.e.waiting()).toMatchObject([{ runId: run, title: 'Send?' }])
    await two.e.answer(run, 'm', true)
    await settle(two.e, run, 'done')
    expect(a.tool).toHaveBeenCalledTimes(1)
    const no = two.e.run(id)
    await settle(two.e, no, 'waiting')
    await two.e.answer(no, 'm', false)
    for (let i = 0; i < 50 && two.e.getRun(no).status === 'waiting'; i++) await new Promise((r) => setTimeout(r, 5))
    expect(a.tool).toHaveBeenCalledTimes(1)
  })
  it('a refused tool and a failing step end as failed, and an error arrow catches it', async () => {
    const a = acts({ toolCheck: vi.fn(async () => ({ allow: 'no' as const, why: 'Not for workflows.' })) }), { e } = engine(a)
    const nodes = [N('start', 'trigger', { on: 'manual' }), N('m', 'tool', { tool: 'web_search', input: '{}' }), N('n', 'notify', { title: 'Failed: {{m.error}}' })]
    const r = await settle(e, e.run(save(e, { nodes: nodes.slice(0, 2), edges: [E('start', 'm')] })), 'failed')
    expect(r.error).toContain('Not for workflows')
    await settle(e, e.run(save(e, { nodes, edges: [E('start', 'm'), E('m', 'n', 'error')] })), 'done')
    expect(a.notify).toHaveBeenCalledTimes(1)
  })
  it('tries again when asked to, then gives up', async () => {
    let t = Date.now()
    const a = acts({ refresh: vi.fn(async () => { throw new Error('busy') }) }), { e } = engine(a, { now: () => new Date(t) })
    const run = e.run(save(e, { nodes: [N('start', 'trigger', { on: 'manual' }), N('r', 'refresh', {}, 1)], edges: [E('start', 'r')] }))
    await e.advance(run)
    for (let i = 0; i < 6 && !['failed'].includes(e.getRun(run).status); i++) { await new Promise((r) => setTimeout(r, 10)); t += 10 * 60_000; e.tick(); await e.advance(run) }
    expect(e.getRun(run).status).toBe('failed')
    expect(a.refresh).toHaveBeenCalledTimes(2)
  })
  it('waits for real time, starts from events only when on, and cannot start itself for ever', async () => {
    let t = Date.now()
    const a = acts(), { e, hub } = engine(a, { now: () => new Date(t) })
    const d = e.run(save(e, { nodes: [N('start', 'trigger', { on: 'manual' }), N('w', 'delay', { amount: '2', unit: 'hours' }), N('n', 'notify', { title: 'Later' })], edges: [E('start', 'w'), E('w', 'n')] }))
    await settle(e, d, 'waiting')
    t += 3600_000; e.tick(); await e.advance(d)
    expect(a.notify).not.toHaveBeenCalled()
    t += 2 * 3600_000; e.tick(); await settle(e, d, 'done')

    const id = save(e, { nodes: [N('start', 'trigger', { on: 'task.created' }), N('t', 'task', { title: 'Again: {{event.title}}' })], edges: [E('start', 't')] })
    hub.scan(); e.start(); hub.scan()
    repos.tasks.add({ title: 'First' }); t += 1000; hub.scan()
    expect(e.runs(id)).toHaveLength(0)
    e.enable(id, true)
    db().prepare("INSERT INTO tasks (title, created_at) VALUES ('Second', ?)").run(new Date(t).toISOString())
    for (let i = 0; i < 40; i++) { hub.scan(); for (const r of e.runs(id)) await e.advance(r.id); t += 1000 }
    const n = e.runs(id).length
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThanOrEqual(4)
    e.stop()
  })
  it('does nothing by itself while paused, and has a daily AI limit', async () => {
    const a = acts(), { e } = engine(a, { paused: () => true })
    const id = save(e, { nodes: [N('start', 'trigger', { on: 'schedule', schedule: 'every:1h' }), N('n', 'notify', { title: 'x' })], edges: [E('start', 'n')] })
    e.enable(id, true); e.tick()
    expect(e.runs(id)).toHaveLength(0)
    expect(AI_PER_DAY).toBeLessThanOrEqual(100)
  })
  it('refuses to switch on a broken drawing and can bring an earlier version back', () => {
    const { e } = engine(acts())
    const good: F.FlowGraph = { nodes: [N('start', 'trigger', { on: 'manual' }), N('n', 'notify', { title: 'v1' })], edges: [E('start', 'n')] }
    const f = e.save({ name: 'V', graph: good })
    e.save({ id: f.id, name: 'V', graph: { nodes: [N('start', 'trigger', { on: 'manual' }), N('n', 'notify')], edges: [E('start', 'n')] } })
    expect(() => e.enable(f.id, true)).toThrow()
    expect(e.restore(f.id, 1).graph.nodes[1].config.title).toBe('v1')
  })
})

describe('timeline', () => {
  it('reads every source, filters, and hides personal memories', () => {
    const t = new Timeline(db(), log)
    const p = repos.projects.add({ name: 'Apollo' })
    repos.tasks.add({ title: 'Book hall', projectId: p.id })
    repos.memories.add('Private thing', { category: 'fact', source: 'user', sensitive: true })
    const all = t.query({})
    expect(all.missing).toEqual([])
    expect(errs).toEqual([])
    expect(all.entries.map((x) => x.title).join('|')).not.toContain('Private thing')
    expect(t.query({ project: p.id, categories: ['task'] }).entries).toMatchObject([{ title: 'Added: Book hall', project: 'Apollo' }])
    expect(t.query({ text: '100%_nothing' }).entries).toEqual([])
    expect(t.query({ from: new Date(Date.now() + DAY).toISOString() }).entries).toEqual([])
  })
})

describe('research workspace', () => {
  const ws = (o: Partial<ResearchDeps> = {}) => new ResearchWorkspace({ db: db(), report: (id) => repos.reports.get(id), ai: { ready: () => true, complete: async () => '[]' }, fetch: vi.fn(async () => new Response('{}', { status: 404 })) as never, changed: () => undefined, propose: vi.fn(async () => 'ok'), addTask: (title, projectId) => repos.tasks.add({ title, projectId }).id, ...o })
  it('reads a DOI from the register, counts evidence, and keeps AI suggestions apart until accepted', async () => {
    const passage = 'In the trial, sleep of eight hours improved recall by twelve percent compared with six hours.'
    const f = vi.fn(async () => new Response(JSON.stringify({ message: { title: ['Sleep and memory'], author: [{ family: 'Roe', given: 'J' }], issued: { 'date-parts': [[2024]] }, 'container-title': ['Journal'], type: 'journal-article' } })))
    const w = ws({ fetch: f as never, ai: { ready: () => true, complete: async () => JSON.stringify([{ quote: 'sleep of eight hours improved recall by twelve percent', claim: 'Eight hours helps recall', hypothesis: 1, stance: 'supports' }, { quote: 'a sentence that was never in the passage at all', claim: 'Made up', hypothesis: 1, stance: 'supports' }]) } })
    const id = w.create({ title: 'Sleep and recall' })
    expect(w.addHypothesis(id, 'More sleep improves recall')).toBe(1)
    const s = await w.addSource(id, { ref: '10.1000/xyz123' })
    expect((await w.addSource(id, { ref: 'https://doi.org/10.1000/XYZ123' })).id).toBe(s.id)
    expect(JSON.stringify(f.mock.calls)).not.toMatch(/@/)
    expect(await w.suggest(id, { text: passage, sourceId: s.id })).toEqual({ added: 1, dropped: 1 })
    let r = w.get(id)
    expect(r.sources[0]).toMatchObject({ title: 'Sleep and memory', year: 2024, authors: 'Roe, J' })
    expect(r.hypotheses[0].weighing.verdict).toBe('untested')
    w.accept(r.findings[0].id, true)
    r = w.get(id)
    expect(r.hypotheses[0].weighing.verdict).toBe('supported')
    expect(w.export(id, 'bibtex')).toContain('Sleep and memory')
    // In the Knowledge Graph as your evidence, linked to its source.
    const g = new KnowledgeStore(db()); expect(ingestAll(g, ['research']).errors).toEqual([])
    expect(g.search('More sleep improves recall', { branch: 'brain', limit: 3 })[0]?.name).toBe('More sleep improves recall')
  })
  it('a source rating of your own replaces the computed one, and an unreachable register is admitted', async () => {
    const w = ws({ fetch: vi.fn(async () => { throw new Error('offline') }) as never })
    const id = w.create({ title: 'T' })
    const s = await w.addSource(id, { ref: '10.1000/abc' })
    expect(s.note).toContain('could not be reached')
    w.rateSource(s.id, { score: 12 })
    expect(w.get(id).sources[0]).toMatchObject({ score: 12, yours: true })
    await expect(w.remember(id)).rejects.toThrow('conclusion')
  })
})

describe('app health', () => {
  const health = (o: Partial<HealthDeps> = {}) => new AppHealth({ db: db(), arch: { ...arch, packages: [{ name: 'left', version: '1.0.0', direct: true, dev: false }, { name: 'builder', version: '1.0.0', direct: true, dev: true }] } as unknown as ArchMap, methods: () => ({ offered: ['a.b'], answered: new Set(['a.b']) }), connections: () => [], hubProblems: () => new Map(), agents: () => ({ failedToday: 0, lastError: null, enabled: true }), jobs: () => ({ paused: false, breakers: [] }), lists: () => true, onVulnerable: vi.fn(), changed: () => undefined, log, fetch: fetch, ...o })
  it('measures requests without keeping what was sent, and hides private text in errors', () => {
    const h = health()
    h.meter('tasks.add', 12, null); h.meter('tasks.add', 30, 'No access to /Users/someone/Secret for a@b.co')
    expect(h.methods()[0]).toMatchObject({ method: 'tasks.add', calls: 2, errors: 1, maxMs: 30 })
    expect(h.methods()[0].lastError).not.toMatch(/someone|a@b\.co/)
    expect(scrub('key sk-abcdefghijklmnopqrstuvwxyz123456')).not.toContain('abcdefghijklmnop')
  })
  it('checks itself and notices a method nothing answers', () => {
    const ok = health().checks()
    expect(ok.filter((c) => c.state === 'bad')).toEqual([])
    expect(health({ methods: () => ({ offered: ['a.b', 'gone.x'], answered: new Set(['a.b']) }) }).checks().find((c) => c.id === 'methods')).toMatchObject({ state: 'bad' })
  })
  it('names only public packages of a project, and says how many it left out', () => {
    const t = JSON.stringify({ packages: { '': { dependencies: { a: '1' } }, 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' }, 'node_modules/@work/secret': { version: '2.0.0', resolved: 'https://npm.work.example/secret.tgz' }, 'node_modules/a/node_modules/b': { version: '3.0.0', resolved: 'https://registry.npmjs.org/b/-/b-3.0.0.tgz' }, 'packages/x': { version: '1.0.0' } } })
    expect(lockPackages(t)).toEqual({ packages: [{ name: 'a', version: '1.0.0', direct: true, ecosystem: 'npm' }, { name: 'b', version: '3.0.0', direct: false, ecosystem: 'npm' }], skipped: 1 })
    expect(() => lockPackages('{')).toThrow('not valid')
  })
  it('reads Python, Rust, Go, Ruby, PHP, Yarn and pnpm lists, and never names what may be private', () => {
    const none = new Set<string>(), open = () => false
    const show = (r: { packages: { ecosystem: string; name: string; version: string; direct: boolean }[]; skipped: number }) => [r.packages.map((p) => `${p.ecosystem}:${p.name}@${p.version}${p.direct ? '*' : ''}`).join(' '), r.skipped]
    expect(show(poetryPackages('[[package]]\nname = "Flask_Login"\nversion = "0.6.3"\n\n[[package]]\nname = "secret"\nversion = "1.0"\n\n[package.source]\ntype = "legacy"\nurl = "https://pypi.work.example"\n', new Set(['flask-login'])))).toEqual(['PyPI:flask-login@0.6.3*', 1])
    expect(show(uvPackages('[[package]]\nname = "me"\nversion = "1"\nsource = { editable = "." }\n[[package]]\nname = "idna"\nversion = "3.4"\nsource = { registry = "https://pypi.org/simple" }\n[[package]]\nname = "secret"\nversion = "1"\nsource = { registry = "https://pypi.work.example/simple" }\n', none))).toEqual(['PyPI:idna@3.4', 1])
    expect(show(requirementPackages('requests[socks]==2.19.0 ; python_version > "3"\nflask>=2 # loose\n-r other.txt\n'))).toEqual(['PyPI:requests@2.19.0*', 1])
    expect(show(requirementPackages('--extra-index-url https://pypi.work.example/simple\nsecret==1.0\n'))).toEqual(['', 1])
    expect(show(pipfilePackages(JSON.stringify({ _meta: { sources: [{ name: 'pypi', url: 'https://pypi.org/simple' }, { name: 'work', url: 'https://x.example' }] }, default: { a: { version: '==1.0', index: 'pypi' }, b: { version: '==2.0', index: 'work' }, c: { version: '==3.0' } } })))).toEqual(['PyPI:a@1.0*', 2])
    expect(show(cargoPackages('[[package]]\nname = "me"\nversion = "0.1.0"\n[[package]]\nname = "time"\nversion = "0.1.40"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n[[package]]\nname = "secret"\nversion = "1.0.0"\nsource = "git+ssh://git@work.example/x"\n', '[dependencies]\ntime = "0.1"\n'))).toEqual(['crates.io:time@0.1.40*', 1])
    expect(show(goPackages('module github.com/me/app\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.6.0\n\tgolang.org/x/text v0.3.0 // indirect\n\tgithub.com/me/secret v1.0.0\n)\n'))).toEqual(['Go:github.com/gin-gonic/gin@1.6.0* Go:golang.org/x/text@0.3.0', 1])
    expect(show(gemPackages('GEM\n  remote: https://rubygems.org/\n  specs:\n    nokogiri (1.10.0-arm64-darwin)\n      racc (~> 1.4)\n\nGEM\n  remote: https://gems.work.example/\n  specs:\n    secret (1.0)\n\nDEPENDENCIES\n  nokogiri\n'))).toEqual(['RubyGems:nokogiri@1.10.0*', 1])
    expect(show(composerPackages(JSON.stringify({ packages: [{ name: 'a/b', version: 'v1.2.0', 'notification-url': 'https://packagist.org/downloads/' }, { name: 'work/secret', version: '1.0.0' }] }), '{"require":{"a/b":"^1"}}'))).toEqual(['Packagist:a/b@1.2.0*', 1])
    expect(show(yarnPackages('"@a/b@^1.0.0", "@a/b@^1.1.0":\n  version "1.1.0"\n  resolved "https://registry.yarnpkg.com/@a/b/-/b-1.1.0.tgz#x"\n\nsecret@1:\n  version "1.0.0"\n  resolved "https://npm.work.example/s.tgz"\n', new Set(['@a/b']), open))).toEqual(['npm:@a/b@1.1.0*', 1])
    expect(show(yarnPackages('"me@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "me@workspace:."\n\n"ms@npm:^2.0.0":\n  version: 2.0.0\n  resolution: "ms@npm:2.0.0"\n', none, open))).toEqual(['npm:ms@2.0.0', 0])
    expect(show(pnpmPackages("lockfileVersion: '9.0'\n\npackages:\n\n  '@a/b@1.1.0':\n    resolution: {integrity: x}\n\n  ms@2.0.0:\n    resolution: {integrity: x}\n\n  '@work/secret@1.0.0':\n    resolution: {integrity: x}\n\nsnapshots:\n\n  ms@2.0.0: {}\n", none, privateNpm('@work:registry=https://npm.work.example')))).toEqual(['npm:@a/b@1.1.0 npm:ms@2.0.0', 1])
  })
  it('asks only about packages inside the app, reads the fix, and tells about a flaw once', async () => {
    const sent: string[] = []
    const f = vi.fn(async (u: string, i?: RequestInit) => { sent.push(String(i?.body ?? '')); return u.endsWith('/v1/querybatch') ? new Response(JSON.stringify({ results: [{ vulns: [{ id: 'GHSA-1' }] }] })) : new Response(JSON.stringify({ id: 'GHSA-1', summary: 'Bad thing', database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'left' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.0.3' }] }] }] })) })
    const told = vi.fn(), h = health({ fetch: f as never, onVulnerable: told })
    expect(await h.checkPackages()).toEqual({ checked: 1, found: 1 })
    expect(sent.join('')).not.toContain('builder')
    expect(h.vulnerable()[0]).toMatchObject({ severity: 'high', fixed: '1.0.3' })
    await h.checkPackages()
    expect(told).toHaveBeenCalledTimes(1)
    expect(fixFor({ affected: [{ package: { name: 'x' }, ranges: [{ events: [{ fixed: '0.9.0' }] }] }] }, 'x', '1.0.0')).toBeNull()
    await expect(health({ fetch: vi.fn(async () => { throw new Error('x') }) as never }).checkPackages()).rejects.toThrow('could not be reached')
  })
})

describe('command desk', () => {
  const desk = () => { const { e } = engine(acts()); return new Desk({ repos, memory: { recall: async () => ({ memories: [], episodes: [] }) } as never, graph: () => new KnowledgeStore(db()), flows: e, timeline: new Timeline(db(), log), priorities: async () => ['p'], performance: async () => ['fast'], security: () => [], agents: () => [], changed: () => undefined, fault: (p, m) => errs.push(`${p} ${m}`) }) }
  it('searches everything without one source failing, and changes nothing until confirmed', async () => {
    const d = desk()
    repos.notes.add({ title: 'Apollo plan', body: 'launch in May' }); repos.projects.add({ name: 'Apollo' })
    expect((await d.search('apollo')).map((h) => h.kind)).toEqual(expect.arrayContaining(['project', 'note']))
    await d.search('')
    expect(errs).toEqual([])
    const r = (await d.run('create task book the hall tomorrow', { view: null })).reply
    expect(r).toMatchObject({ kind: 'confirm' })
    expect(repos.tasks.list('open')).toHaveLength(0)
    if (r.kind === 'confirm') { await d.accept(r.id); await expect(d.accept(r.id)).rejects.toThrow() }
    expect(repos.tasks.list('open')).toMatchObject([{ title: 'book the hall' }])
  })
  it('uses what is open for “this”, and never keeps a secret in the history', async () => {
    const d = desk()
    expect((await d.run('Create a task from this discovery', { view: 'science', subject: { title: 'Signal X' } })).reply).toMatchObject({ kind: 'confirm', detail: expect.stringContaining('Signal X') })
    await d.run('remember my password is hunter2hunter2', { view: null }).catch(() => undefined)
    expect(JSON.stringify(d.history())).not.toContain('hunter2')
    d.clear(); expect(d.history()).toEqual([])
  })
})

describe('chat tools', () => {
  it('reading is safe, changing asks, and switching a workflow on always asks', () => {
    const t = (n: string) => ALL_TOOLS.find((x) => x.name === n)!
    for (const n of ['operations_status', 'workflows', 'research_workspace']) expect(t(n).risk).toBe('safe')
    for (const n of ['workflow_change', 'research_add']) expect(t(n).risk).toBe('confirm')
    expect(t('workflow_change').escalate!({ op: 'on', id: 1 }, {} as never)).toBe(true)
  })
})
