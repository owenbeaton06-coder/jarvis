// Parallel execution on the real job engine and a real (temporary) database. The AI is scripted and slow on purpose, so
// overlap can be measured from the recorded start and end times.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { JobEngine } from '../../src/main/jobs/engine'
import { crunch, num, readTable } from '../../src/main/workforce/crunch'
import { CrunchPool } from '../../src/main/workforce/crunchPool'
import { Governor, type Load } from '../../src/main/workforce/governor'
import { parallelView, taskLog } from '../../src/main/workforce/parallel'
import { PLAN_SYSTEM } from '../../src/main/workforce/planner'
import { WorkforceService, type WorkforceTools } from '../../src/main/workforce/service'
import { ProviderError, type LLMProvider, type RunParams, type TurnResult } from '../../src/main/llm/provider'
import { ALL_TOOLS } from '../../src/main/tools'
import { buildGraph, chooseAgent, downstream, groupProblems, parallelism, prepare, rank, splitObjectives, unsupportedFigures } from '@shared/parallel'
import { readableFromAnotherDevice } from '@shared/mobile'
import { SEED_ORG, type PlanTask, type WfTask } from '@shared/workforce'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
interface Turn { tool: string; input: unknown }
type Step = (o: { prompt: string; turn: number; all: string; tools: string[] }) => Turn | Error | null
interface Opts { ms?: number; steps?: Record<string, Step>; load?: () => Promise<Load>; settings?: Record<string, unknown>; repos?: ReturnType<typeof createRepos>; plan?: (prompt: string) => unknown; owner?: string }
const alive: { stop: () => void }[] = []
afterEach(() => { for (const a of alive.splice(0)) a.stop() })

function setup(o: Opts = {}) {
  const repos = o.repos ?? createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-par-')), 'db.sqlite'))
  const seen = { now: 0, peak: 0, calls: 0, prompts: new Map<string, string>(), done: [] as { tool: string; input: unknown }[], notes: [] as string[] }
  const provider = (model: string) => ({
    id: 'fake', model, ping: async () => undefined, listModels: async () => [model], complete: async () => '',
    run: async (p: RunParams): Promise<TurnResult> => {
      seen.calls++; seen.now++; seen.peak = Math.max(seen.peak, seen.now)
      try {
        await new Promise<void>((ok, fail) => { const t = setTimeout(ok, o.ms ?? 20); p.signal?.addEventListener('abort', () => { clearTimeout(t); fail(p.signal!.reason) }, { once: true }) })
        const say = (text: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text }] }, stopReason: 'end', model, usage: { input: 100, output: 50 } } as TurnResult)
        const prompt = (p.messages[0].content[0] as { text: string }).text
        if (p.system === PLAN_SYSTEM) return say(JSON.stringify(o.plan?.(prompt) ?? {}))
        if (p.system.includes('reviewing another agent')) return say('{"verdict":"accept","score":5,"issues":[]}')
        const key = /# Your task \(([^)]+)\)/.exec(prompt)?.[1] ?? '?', turn = p.messages.filter((m) => m.role === 'assistant').length
        if (!turn) seen.prompts.set(key, prompt)
        const x = o.steps?.[key]?.({ prompt, turn, all: JSON.stringify(p.messages), tools: p.tools.map((t) => t.name) })
        if (x instanceof Error) throw x
        const t = x ?? { tool: 'workforce_submit', input: { result: `Result of ${key}. The work for this objective is described here in full.`, summary: `Summary of ${key}`, evidence: [{ type: 'note', ref: 'the task' }], confidence: 0.7 } }
        return { message: { role: 'assistant', content: [{ type: 'tool_use', id: `u${seen.calls}`, name: t.tool, input: t.input }] }, stopReason: 'tool_use', model, usage: { input: 100, output: 50 } } as TurnResult
      } finally { seen.now-- }
    }
  }) as unknown as LLMProvider
  const tools: WorkforceTools = {
    facts: (n) => (n === 'tasks_update' ? { name: n, risk: 'confirm', category: 'productivity', description: 'Update' } : n === 'memory_search' ? { name: n, risk: 'safe', category: 'memory', description: 'Search' } : undefined),
    spec: (n) => ({ name: n, description: n, inputSchema: { type: 'object', properties: {} } }), validate: () => null,
    execute: async (tool, input) => { seen.done.push({ tool, input }); await sleep(20); return { content: 'done', isError: false, status: 'ok' } }
  }
  let wf!: WorkforceService
  const engine: JobEngine = new JobEngine({ repos, owner: o.owner ?? 'test', runsTargets: ['any', 'mac'], runners: { mission: (j, c) => wf.runJob(j, c.signal) }, autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 99, concurrency: 1 }), log: () => undefined, changed: () => undefined, agentLane: () => wf.settings().maxConcurrentAgents + 2, admit: (j) => wf.admit(j), order: (j) => wf.order(j) })
  wf = new WorkforceService({
    db: repos.db.$raw, tools, central: () => null, providerFor: provider, providerModels: () => ({ provider: 'groq', main: 'big', utility: 'small' }), aiReady: () => ({ ok: true }), load: o.load, backoff: [30, 30, 30], crunch: async (j) => crunch(j), emit: () => undefined, log: () => undefined, notify: (t, b) => void seen.notes.push(`${t}: ${b}`),
    jobs: { create: (n) => engine.create(n), cancel: (id, r) => engine.cancel(id, r), ensure: (k, n, e) => engine.ensure(k, n, e), status: (id) => repos.jobs.get(id)?.status ?? null, paused: () => false, tick: () => void engine.tick() }
  })
  wf.store.seed()
  wf.store.setSettings({ peerReview: 'off', ...o.settings } as never, 'user')
  alive.push({ stop: () => { for (const id of wf.runningTasks()) { try { engine.cancel(wf.store.task(id)!.jobId!) } catch { /* over */ } } engine.stop() } })
  const until = async (ok: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { await engine.tick(); if (ok()) return; await sleep(10) } throw new Error(`Timed out. ${JSON.stringify(wf.store.missions().map((m) => [m.title, m.status, m.error, wf.store.tasks(m.id).map((t) => [t.key, t.status, t.stage, wf.waitReason(t.id)])]))}`) }
  const done = (id: string) => until(() => ['completed', 'failed'].includes(wf.store.mission(id)!.status))
  const task = (id: string, key: string): WfTask => wf.store.tasks(id).find((t) => t.key === key)!
  return { repos, wf, engine, seen, until, done, task }
}
const five = ['Describe the first topic', 'Describe the second topic', 'Describe the third topic', 'Describe the fourth topic', 'Describe the fifth topic'].map((text) => ({ text }))
const spans = (wf: WorkforceService, id: string, not = 'synthesis') => wf.store.runs({ missionId: id }).filter((r) => wf.store.task(r.taskId)!.key !== not).map((r) => ({ start: Date.parse(r.startedAt), end: Date.parse(r.endedAt!) }))
const submit = (result: string, more: object = {}): Turn => ({ tool: 'workforce_submit', input: { result, summary: 'Done', evidence: [{ type: 'note', ref: 'x' }], confidence: 0.7, ...more } })

describe('parallel execution — rules', () => {
  it('reads several objectives from one request, with what waits for what', () => {
    expect(splitObjectives('1. Find three suppliers\n2) Compare their prices (after 1)\n   and delivery times\n3. Write a letter (after 1 and 2).').map((x) => [x.text, x.after])).toEqual([['Find three suppliers', undefined], ['Compare their prices (after 1) and delivery times', undefined], ['Write a letter', [0, 1]]])
    expect(splitObjectives('Check the news; Plan my week; Sort notes')).toHaveLength(3)
    expect(splitObjectives('Only one objective, with a comma')).toHaveLength(1)
    expect(groupProblems([{ text: 'First thing', after: [1] }, { text: 'Second thing', after: [0] }])[0]).toMatch(/circle/)
    expect(groupProblems([])).toHaveLength(1)
    expect(groupProblems([{ text: 'First thing', after: [4] }])[0]).toMatch(/does not exist/)
  })
  it('joins the plans of several objectives: a later one waits for the last tasks of an earlier one', () => {
    const p = (key: string, dependsOn: string[] = []): PlanTask => ({ key, title: key, objective: key, deliverable: '', kind: 'analysis', department: 'business', agent: null, dependsOn, important: false })
    const g = buildGraph([{ text: 'A' }, { text: 'B', after: [0], priority: 1, lock: 'x' }], [[p('t1'), p('t2', ['t1']), p('t3', ['t1'])], [p('t1'), p('t2', ['t1'])]], 3)
    expect(g.map((t) => [t.key, t.dependsOn, t.priority, t.locks])).toEqual([['o1-t1', [], 3, []], ['o1-t2', ['o1-t1'], 3, []], ['o1-t3', ['o1-t1'], 3, []], ['o2-t1', ['o1-t2', 'o1-t3'], 1, ['x']], ['o2-t2', ['o2-t1'], 1, ['x']]])
  })
  it('orders by priority, deadline, what waits for a task, and waiting time', () => {
    const now = Date.parse('2026-05-12T10:00:00Z'), r = (o: Partial<Parameters<typeof rank>[0]>) => rank({ priority: 3, deadline: null, waitedMs: 0, behind: 0, ...o }, now)
    expect(r({ priority: 2 })).toBeLessThan(r({}))
    expect(r({ behind: 3 })).toBeLessThan(r({}))
    expect(r({ priority: 4, deadline: '2026-05-12T11:00:00Z' })).toBeLessThan(r({ priority: 2 }))
    expect(r({ priority: 5, waitedMs: 3600_000 })).toBeLessThanOrEqual(r({ priority: 3 }))
    expect(r({ priority: 5, waitedMs: 1e9 })).toBeGreaterThan(r({ priority: 1 }))
    const t = (key: string, dependsOn: string[], status = 'pending') => ({ key, dependsOn, status }) as WfTask
    expect([...downstream([t('a', []), t('b', ['a']), t('c', ['b']), t('d', ['a'], 'completed')])]).toEqual([['a', 2], ['b', 1], ['c', 0], ['d', 0]])
  })
  it('measures overlap from start and end times', () => {
    expect(parallelism([{ start: 0, end: 100 }, { start: 0, end: 100 }, { start: 50, end: 150 }])).toEqual({ peak: 3, busyMs: 150, workMs: 300, speedup: 2 })
    expect(parallelism([{ start: 0, end: 100 }, { start: 100, end: 200 }])).toMatchObject({ peak: 1, speedup: 1 })
    expect(parallelism([])).toEqual({ peak: 0, busyMs: 0, workMs: 0, speedup: null })
  })
  it('chooses a fitting agent, and the less busy one of two equals', () => {
    const agents = SEED_ORG.flatMap((d) => [{ ...d.director, kind: 'director' as const, departmentId: d.id }, ...d.agents.map((a) => ({ ...a, kind: 'specialist' as const, departmentId: d.id }))])
    expect(chooseAgent('Calculate the average and trend in this spreadsheet', agents)).toBe('data-analysis')
    expect(chooseAgent('qwxz', agents)).toBeNull()
    const two = [{ ...agents[1], id: 'a' }, { ...agents[1], id: 'b' }]
    expect(chooseAgent(agents[1].specialization, two, { a: 3 })).toBe('b')
  })
  it('prepares a report: repeats once, contradictions listed, invented figures found', () => {
    const t = (key: string, result: string, status = 'completed') => ({ id: key, key, title: key, result, summary: '', status, verification: null, evidence: [], agent: key }) as unknown as Parameters<typeof prepare>[0][number]
    const same = 'Used skates sell quickly in the autumn before the season starts.'
    const r = prepare([t('a', `${same} The average price of used skates is 40 dollars in town.`), t('b', `${same} The average price of used skates is 90 dollars in town.`), t('c', '', 'failed')], 5000)
    expect(r.synthesis.repeated).toBe(1)
    expect(r.texts.get('b')).not.toContain('autumn')
    expect(r.synthesis.conflicts).toHaveLength(1)
    expect(r.synthesis.conflicts[0]).toMatchObject({ a: 'a', b: 'b' })
    expect(r.synthesis.missing).toEqual(['c'])
    expect(prepare([t('a', 'x'.repeat(9000))], 1000).texts.get('a')!.length).toBeLessThan(1100)
    expect(unsupportedFigures('Prices rose 12% to $1,450 in 2025, in 3 towns; 87 people asked.', ['rose 12 percent to 1450'])).toEqual(['87'])
  })
  it('“Look only” devices can watch tasks but not control them', () => {
    expect(readableFromAnotherDevice('wf.parallel')).toBe(true)
    expect(readableFromAnotherDevice('wf.missionControl', ['x', 'cancel'])).toBe(false)
    expect(readableFromAnotherDevice('wf.createGroup', [{}])).toBe(false)
  })
  it('the chat tool exists and asks for what it needs', () => {
    const tool = ALL_TOOLS.find((t) => t.name === 'parallel_tasks')!
    expect(tool.schema.safeParse({ objectives: [] }).success).toBe(false)
    expect(tool.schema.safeParse({ objectives: [{ text: 'First thing' }, { text: 'Second thing', after: [1] }] }).success).toBe(true)
  })
})

describe('parallel execution — table work', () => {
  const table = 'team;goals;assists;note\n"Red; A";10;5;"said ""hi"""\nBlue;20;10;\nRed;30;15;x\nBlue;40;20;y\nBlue;1,000;500;z\nbroken;1'
  it('reads tables and computes exact figures', () => {
    expect(readTable(table)).toMatchObject({ columns: ['team', 'goals', 'assists', 'note'], skipped: 1 })
    const r = crunch({ text: table })
    expect(r).toContain('5 rows, 4 columns. 1 rows were left out')
    expect(r).toContain('goals: sum 1100, mean 220, median 30, min 10, max 1000')
    expect(r).toContain('goals and assists: 1.00')
    expect(crunch({ text: table, groupBy: 'Team', value: 'goals' })).toContain('- Blue: 3 rows, sum 1060')
    expect(crunch({ text: table, where: { column: 'team', equals: 'red' } })).toContain('1 rows where')
    expect(() => crunch({ text: table, groupBy: 'nope' })).toThrow(/Columns: team/)
    expect(() => crunch({ text: 'just words' })).toThrow(/not a table/)
    expect(crunch({ text: '[{"a":1,"b":"x"},{"a":3,"b":"y"}]' })).toContain('a: sum 4, mean 2')
    expect([num('$1,234.50'), num('(300)'), num('2026-01-02'), num('12%')]).toEqual([1234.5, -300, null, 12])
  })
  it('several tables are worked on at the same time in worker threads, and a crash does not stop the rest', async () => {
    const code = "const{parentPort}=require('node:worker_threads');parentPort.on('message',m=>{if(m.job.text==='crash')process.exit(1);const e=Date.now()+150;while(Date.now()<e);parentPort.postMessage({id:m.id,result:m.job.text})})"
    const pool = new CrunchPool(() => new Worker(code, { eval: true }), 3)
    await Promise.all([1, 2, 3].map((n) => pool.run({ text: String(n) }))) // the threads are started now
    const t0 = Date.now()
    expect(await Promise.all([1, 2, 3].map((n) => pool.run({ text: String(n) })))).toEqual(['1', '2', '3'])
    expect(Date.now() - t0).toBeLessThan(400) // one after the other: at least 450
    await expect(pool.run({ text: 'crash' })).rejects.toThrow(/stopped/)
    expect(await pool.run({ text: 'after' })).toBe('after')
    await pool.stop()
  })
})

describe('parallel execution — resource limits', () => {
  it('lowers the number of agents under pressure and raises it step by step', async () => {
    let load: Load = { cpu: 95, memory: 50, resting: null }, now = 0
    const g = new Governor({ maxAgents: () => 6, maxModel: () => 4, adaptive: () => true, load: async () => load, now: () => now })
    const look = async () => { now += 6000; await g.refresh(); return g.limit() }
    expect([await look(), await look(), await look()]).toEqual([3, 1, 1])
    expect(g.state().why).toMatch(/processor is at 95%/)
    load = { cpu: 80, memory: 50, resting: null }
    expect(await look()).toBe(1) // still warm: no change
    load = { cpu: 20, memory: 50, resting: null }
    expect([await look(), await look()]).toEqual([2, 3])
  })
  it('halves AI requests when the provider refuses, waits, and tries again without losing the work', async () => {
    let refuse = 2, active = 0, peak = 0
    const p = { run: async () => { active++; peak = Math.max(peak, active); await sleep(10); active--; if (refuse-- > 0) throw new ProviderError('slow down', 'rate_limit', true); return 'ok' } } as unknown as LLMProvider
    const g = new Governor({ maxAgents: () => 8, maxModel: () => 4, adaptive: () => true, backoff: [40, 40, 40] })
    const w = g.wrap(p, { rank: 3, retry: true }), t0 = Date.now()
    const all = await Promise.all(Array.from({ length: 8 }, () => w.run({} as RunParams)))
    expect(all).toHaveLength(8)
    expect(peak).toBeLessThanOrEqual(4)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40)
    expect(g.modelLimit()).toBeLessThan(4)
    await expect(g.wrap({ run: async () => { throw new ProviderError('no', 'rate_limit', true) } } as unknown as LLMProvider, { rank: 3, retry: false }).run({} as RunParams)).rejects.toThrow('no')
    const stop = new AbortController(); stop.abort(new Error('cancelled'))
    await expect(w.run({ signal: stop.signal } as RunParams)).rejects.toThrow('cancelled')
  })
  it('never runs more tasks than allowed, and waiting tasks use no place in the job queue', async () => {
    const x = setup({ ms: 60, settings: { maxConcurrentAgents: 2 } }), m = x.wf.createGroup({ items: five, origin: 'user' })
    await x.until(() => x.wf.runningTasks().length === 2)
    const queued = x.wf.store.tasks(m.id).filter((t) => t.status === 'queued')
    expect(queued).toHaveLength(3)
    expect(queued.every((t) => x.repos.jobs.get(t.jobId!)!.attempts === 0)).toBe(true)
    expect(x.wf.waitReason(queued[0].id)).toBe('All 2 places are taken')
    await x.done(m.id)
    expect(parallelism(spans(x.wf, m.id)).peak).toBe(2)
    expect(x.seen.peak).toBeLessThanOrEqual(2)
  })
  it('AI requests stay under their own limit even with more agents', async () => {
    const x = setup({ ms: 40, settings: { maxConcurrentAgents: 5, maxModelRequests: 2 } }), m = x.wf.createGroup({ items: five, origin: 'user' })
    await x.done(m.id)
    expect(x.seen.peak).toBe(2)
    expect(parallelism(spans(x.wf, m.id)).peak).toBe(5)
    expect(x.wf.store.runs({ missionId: m.id }).some((r) => r.heldBackMs > 20)).toBe(true)
  })
})

describe('parallel execution — the real engine', () => {
  it('1: five independent tasks really run at the same time, much faster than one after the other', async () => {
    const run = async (at: number) => { const x = setup({ ms: 250, settings: { maxConcurrentAgents: at, maxModelRequests: at } }), m = x.wf.createGroup({ items: five, origin: 'user' }); await x.done(m.id); return { x, m, p: parallelism(spans(x.wf, m.id)) } }
    const five5 = await run(5), one = await run(1)
    expect(five5.x.wf.store.mission(five5.m.id)!.status).toBe('completed')
    expect(five5.p.peak).toBe(5)
    expect(five5.x.seen.peak).toBe(5)
    expect(one.p.peak).toBe(1)
    expect(five5.p.speedup!).toBeGreaterThan(3.5)
    expect(one.p.busyMs / five5.p.busyMs).toBeGreaterThan(3)
    // Separate contexts: an agent sees its own objective only.
    expect(five5.x.seen.prompts.get('o1')).not.toContain('second topic')
  })
  it('2: a dependent task starts only after everything it needs is finished', async () => {
    const x = setup({ ms: 40 }), m = x.wf.createGroup({ items: [{ text: 'Collect the numbers' }, { text: 'Collect the opinions' }, { text: 'Compare numbers and opinions', after: [0, 1] }], origin: 'user' })
    await x.done(m.id)
    const run = (k: string) => { const r = x.wf.store.runs({ taskId: x.task(m.id, k).id })[0]; return [Date.parse(r.startedAt), Date.parse(r.endedAt!)] }
    expect(run('o3')[0]).toBeGreaterThanOrEqual(Math.max(run('o1')[1], run('o2')[1]) - 1)
    expect(Math.min(run('o1')[1], run('o2')[1])).toBeGreaterThan(Math.max(run('o1')[0], run('o2')[0]))
    expect(x.seen.prompts.get('o3')).toContain('Result of o1')
  })
  it('tasks that must not run together, and a limit for one group', async () => {
    const x = setup({ ms: 40 }), m = x.wf.createGroup({ items: five.map((i, n) => ({ ...i, lock: n < 2 ? 'same' : null })), origin: 'user' })
    await x.done(m.id)
    const s = ['o1', 'o2'].map((k) => x.wf.store.runs({ taskId: x.task(m.id, k).id })[0]).map((r) => ({ start: Date.parse(r.startedAt), end: Date.parse(r.endedAt!) }))
    expect(parallelism(s).peak).toBe(1)
    const y = setup({ ms: 40 }), g = y.wf.createGroup({ items: five, maxParallel: 3, origin: 'user' })
    await y.done(g.id)
    expect(parallelism(spans(y.wf, g.id)).peak).toBe(3)
  })
  it('3: an agent asks another one, uses no place while it waits, and continues with the answer', async () => {
    const x = setup({ steps: {
      o1: ({ prompt, turn }) => (prompt.includes('Your work so far') ? submit('Final answer that uses the help: the pond is 7 metres deep.') : turn === 0 ? { tool: 'workforce_delegate', input: { agent: 'data-analysis', title: 'How deep is the pond?', objective: 'Find out how deep the pond is.', wait: true } } : submit('A first draft without the depth.')),
      d4: () => submit('The pond is 7 metres deep, measured in the middle.')
    } }), m = x.wf.createGroup({ items: [{ text: 'Describe the pond', agentId: 'market-opportunity' }, { text: 'Describe the garden' }], origin: 'user' })
    await x.done(m.id)
    const t = x.wf.store.tasks(m.id), child = t.find((y) => y.parentId)!
    expect(child).toMatchObject({ agentId: 'data-analysis', depth: 1, status: 'completed' })
    expect(x.task(m.id, 'o1').result).toContain('uses the help')
    expect(x.wf.store.runs({ taskId: x.task(m.id, 'o1').id }).map((r) => r.outcome).reverse()).toEqual(['continues later', 'completed'])
    expect(x.wf.store.mission(m.id)!.status).toBe('completed')
  })
  it('agents that work at the same time get each other’s findings while they work; other missions do not', async () => {
    let got = '', other = ''
    const x = setup({ ms: 40, steps: {
      o1: ({ turn, prompt }) => (turn === 0 && prompt.includes('Check the bridge') ? { tool: 'workforce_share_finding', input: { subject: 'Bridge closed', body: 'The bridge is closed until June.' } } : null),
      o2: ({ turn, all, prompt }) => { if (!prompt.includes('Plan the route')) return null; if (all.includes('New from agents')) got = all; return turn < 4 && !got ? { tool: 'workforce_board', input: {} } : null },
      o3: ({ turn, all }) => { other += all; return turn < 3 ? { tool: 'workforce_board', input: {} } : null }
    } })
    const a = x.wf.createGroup({ items: [{ text: 'Check the bridge' }, { text: 'Plan the route' }], origin: 'user' }), b = x.wf.createGroup({ items: [{ text: 'Task one of another group' }, { text: 'Task two of another group' }, { text: 'Task three of another group' }], origin: 'user' })
    await x.done(a.id); await x.done(b.id)
    expect(got).toContain('New from agents working at the same time')
    expect(other).not.toContain('bridge')
  })
  it('4: cancelling or pausing one task leaves the others alone; a paused one continues later', async () => {
    const x = setup({ ms: 150 }), m = x.wf.createGroup({ items: [...five.slice(0, 3), { text: 'Needs the first one', after: [0] }], origin: 'user' })
    await x.until(() => x.wf.runningTasks().length === 3)
    x.wf.updateTask(x.task(m.id, 'o1').id, { action: 'cancel' })
    x.wf.updateTask(x.task(m.id, 'o2').id, { action: 'pause' })
    await x.until(() => x.task(m.id, 'o3').status === 'completed')
    expect(x.task(m.id, 'o1')).toMatchObject({ status: 'cancelled', result: null })
    expect(x.task(m.id, 'o2')).toMatchObject({ status: 'pending', held: true, result: null })
    expect(x.task(m.id, 'o4')).toMatchObject({ status: 'cancelled', stage: expect.stringContaining('Not started') })
    expect(x.wf.store.mission(m.id)!.status).toBe('running')
    x.wf.updateTask(x.task(m.id, 'o2').id, { action: 'resume' })
    await x.done(m.id)
    expect(x.task(m.id, 'o2').status).toBe('completed')
    expect(x.wf.store.runs({ taskId: x.task(m.id, 'o2').id }).map((r) => r.outcome)).toEqual(['completed', 'paused'])
    const done = x.wf.store.mission(m.id)!
    expect(done).toMatchObject({ status: 'completed', error: expect.stringContaining('2 of 5 tasks did not finish') })
    expect(x.seen.prompts.get('synthesis')).toContain('# Not finished')
  })
  it('a running task can be given to another agent', async () => {
    const x = setup({ ms: 120 }), m = x.wf.createGroup({ items: five.slice(0, 2), origin: 'user' })
    await x.until(() => x.wf.runningTasks().length === 2)
    x.wf.updateTask(x.task(m.id, 'o1').id, { agentId: 'data-analysis' })
    await x.done(m.id)
    expect(x.task(m.id, 'o1')).toMatchObject({ status: 'completed', agentId: 'data-analysis' })
    expect(x.wf.store.runs({ taskId: x.task(m.id, 'o1').id })[0].agentId).toBe('data-analysis')
  })
  it('5: after a restart unfinished work continues, finished work is not repeated, and nothing runs twice', async () => {
    const a = setup({ ms: 100, settings: { maxConcurrentAgents: 2 } }), m = a.wf.createGroup({ items: five, origin: 'user' })
    await a.until(() => a.wf.store.tasks(m.id).some((t) => t.status === 'completed') && a.wf.runningTasks().length === 2)
    const before = a.wf.store.tasks(m.id).filter((t) => t.status === 'completed').map((t) => t.id)
    // A crash: the database is copied in the middle of the work; the old process never gets to clean up.
    const file = join(mkdtempSync(join(tmpdir(), 'jarvis-par-')), 'copy.sqlite')
    writeFileSync(file, a.repos.db.$raw.serialize()) // in one moment: no task can finish during the copy
    const b = setup({ ms: 20, repos: createRepos(file) })
    expect(b.wf.store.runs({ missionId: m.id }).filter((r) => r.outcome === 'running')).toHaveLength(2)
    b.wf.store.updateTask(b.wf.store.tasks(m.id).find((t) => t.status === 'running')!.id, { status: 'review' })
    b.engine.start(50)
    b.wf.reconcile()
    await b.done(m.id)
    expect(b.wf.store.mission(m.id)!.status).toBe('completed')
    for (const t of b.wf.store.tasks(m.id)) {
      const runs = b.wf.store.runs({ taskId: t.id })
      expect(runs.filter((r) => r.outcome === 'completed'), t.key).toHaveLength(1)
      if (before.includes(t.id)) expect(runs, t.key).toHaveLength(1)
    }
    expect(b.wf.store.runs({ missionId: m.id }).filter((r) => r.outcome === 'interrupted')).toHaveLength(2)
  })
  it('an approved action that was cut off is not done a second time', () => {
    const x = setup(), m = x.wf.store.insertMission({ title: 'M', objective: 'Something', origin: 'user', priority: 3, budgetTokens: 1e5, budgetUsd: null, status: 'running' })
    const t = x.wf.store.insertTask({ missionId: m.id, key: 't1', title: 'T', objective: 'o', kind: 'analysis', departmentId: 'business', agentId: 'market-opportunity', dependsOn: [] })
    const a = x.wf.store.addApproval({ missionId: m.id, taskId: t.id, agentId: 'market-opportunity', level: 'supervised', tool: 'tasks_update', input: {}, action: 'Rename', why: 'w', systems: 's', reversible: 'r' })
    x.wf.store.updateApproval(a.id, { status: 'approved' })
    x.wf.reconcile()
    expect(x.wf.store.approval(a.id)).toMatchObject({ status: 'failed', outcome: expect.stringContaining('may have happened') })
    expect(x.seen.done).toEqual([])
  })
  it('7: a failed task is tried again, then goes to another agent; the rest of the group is not affected', async () => {
    let tries = 0
    const x = setup({ settings: { models: { light: 'm', standard: 'm', deep: 'm' } }, steps: { o1: () => (++tries <= 3 ? new ProviderError('connection lost', 'network', true) : null), o2: () => new ProviderError('connection lost', 'network', true) } })
    const m = x.wf.createGroup({ items: [{ text: 'Describe the first topic', agentId: 'market-opportunity' }, { text: 'Describe the second topic', agentId: 'market-opportunity' }, { text: 'Describe the third topic' }], origin: 'user' })
    await x.done(m.id)
    const o1 = x.task(m.id, 'o1')
    expect(o1).toMatchObject({ status: 'completed', tried: ['market-opportunity'] })
    expect(o1.agentId).not.toBe('market-opportunity')
    expect(x.wf.store.runs({ taskId: o1.id }).map((r) => r.outcome).reverse()).toEqual(['failed, tried again', 'failed, tried again', 'failed', 'completed'])
    expect(x.task(m.id, 'o2').status).toBe('failed')
    expect(x.wf.store.mission(m.id)).toMatchObject({ status: 'completed', synthesis: { missing: ['Describe the second topic'] } })
    // Trying the failed one again in a finished group writes the report again.
    x.wf.updateTask(x.task(m.id, 'o2').id, { action: 'retry', agentId: 'data-analysis' })
    expect(x.wf.store.mission(m.id)!.status).toBe('running')
    expect(x.task(m.id, 'synthesis')).toMatchObject({ status: 'pending' })
  })
  it('a wrong key stops the group and uses up no tries; a stuck agent passes its task on or waits for you', async () => {
    const x = setup({ steps: { o1: () => new ProviderError('invalid key', 'auth') } }), m = x.wf.createGroup({ items: five.slice(0, 2), origin: 'user' })
    await x.until(() => x.wf.store.mission(m.id)!.status === 'paused')
    expect(x.task(m.id, 'o1').attempts).toBe(0)
    const stuck = (needs: string): Step => ({ turn, prompt }) => (turn === 0 && !prompt.includes('zzz') ? { tool: 'workforce_blocked', input: { reason: 'I do not know the password.', needs } } : null)
    const y = setup({ steps: { o1: stuck('user') } }), g = y.wf.createGroup({ items: five.slice(0, 2), origin: 'user' })
    await y.until(() => y.task(g.id, 'o1')?.held)
    expect(y.task(g.id, 'o1').stage).toBe('Blocked: I do not know the password.')
    expect(y.seen.notes.join()).toContain('An agent is stuck')
    let first = true
    const z = setup({ steps: { o1: ({ turn }) => { if (turn === 0 && first) { first = false; return { tool: 'workforce_blocked', input: { reason: 'This needs a data analyst.', needs: 'other_agent', agent: 'data-analysis' } } } return null } } }), h = z.wf.createGroup({ items: [{ text: 'Describe the first topic', agentId: 'market-opportunity' }, five[1]], origin: 'user' })
    await z.done(h.id)
    expect(z.task(h.id, 'o1')).toMatchObject({ status: 'completed', agentId: 'data-analysis' })
  })
  it('8: one report from all results: contradictions shown to the writer, invented figures corrected, links kept', async () => {
    const x = setup({ steps: {
      o1: () => submit('The average price of used skates is 40 dollars in this town.'), o2: () => submit('The average price of used skates is 90 dollars in this town.'),
      synthesis: ({ prompt }) => submit(prompt.includes('Revision requested') ? 'The sources disagree: 40 or 90 dollars. It stays open.' : 'The price is 40 or 90 dollars, and 5,300 people buy them.')
    } }), m = x.wf.createGroup({ items: [{ text: 'Find the price in shops', agentId: 'data-analysis' }, { text: 'Find the price at home', agentId: 'strategic-planning' }], origin: 'user' })
    await x.done(m.id)
    expect(x.seen.prompts.get('synthesis')).toContain('# Results that disagree')
    const done = x.wf.store.mission(m.id)!
    expect(done.result).toBe('The sources disagree: 40 or 90 dollars. It stays open.')
    expect(done.synthesis).toMatchObject({ unsupported: [], conflicts: [{ a: 'o1', b: 'o2' }] })
    expect(done.synthesis!.parts.map((p) => p.taskId)).toEqual([x.task(m.id, 'o1').id, x.task(m.id, 'o2').id])
  })
  it('breaks several objectives down at the same time, and keeps one whole when its plan is unusable', async () => {
    const plan = { summary: 's', specialists: [], tasks: [{ key: 't1', title: 'Look', objective: 'Look at it', kind: 'analysis', department: 'business', agent: 'market-opportunity', dependsOn: [] }, { key: 't2', title: 'Judge', objective: 'Judge it', kind: 'analysis', department: 'business', agent: null, dependsOn: ['t1'] }] }
    const x = setup({ ms: 80, plan: (p) => (p.includes('second topic') ? {} : plan) }), m = x.wf.createGroup({ items: five.slice(0, 3), breakdown: true, origin: 'user' })
    await x.until(() => x.wf.store.tasks(m.id).length > 0)
    expect(x.seen.peak).toBeGreaterThanOrEqual(3)
    expect(x.wf.store.tasks(m.id).map((t) => t.key).sort()).toEqual(['o1-t1', 'o1-t2', 'o2', 'o3-t1', 'o3-t2', 'synthesis'])
    expect(x.wf.store.mission(m.id)!.plan.notes![0]).toContain('stays one task')
    await x.done(m.id)
  })
  it('a table is worked out exactly by the agent’s tool, and the dashboard shows real records', async () => {
    let figures = ''
    const x = setup({ steps: { o1: ({ turn, all, tools }) => { expect(tools).toContain('workforce_data'); if (turn === 0) return { tool: 'workforce_data', input: {} }; figures = all; return submit('The goals of both players add up to 30, with a mean of 15.') } } })
    const m = x.wf.createGroup({ items: [{ text: 'Add up the goals', attachment: { name: 'goals.csv', text: 'name,goals\na,10\nb,20' } }, { text: 'Describe the second topic' }], origin: 'user' })
    await x.done(m.id)
    expect(x.task(m.id, 'o1').agentId).toBe('data-analysis')
    expect(figures).toContain('goals: sum 30, mean 15')
    const v = await parallelView(x.wf)
    expect(v.groups[0]).toMatchObject({ id: m.id, done: 3, total: 3, status: 'completed' })
    expect(v.runs).toHaveLength(3)
    expect(v.agents.find((a) => a.id === 'data-analysis')).toMatchObject({ done: 1, running: 0 })
    const l = taskLog(x.wf, x.task(m.id, 'o1').id, () => [])
    expect(l.runs[0]).toMatchObject({ outcome: 'completed', modelCalls: 2 })
    expect(l.calls).toHaveLength(2)
    expect(l.task.attachment).toBe('goals.csv')
  })
  it('a schedule or workflow with a numbered list runs it side by side; other text stays one mission', async () => {
    const x = setup({ ms: 60 }), g = x.wf.startWork({ objective: '1. Describe the first topic\n2. Describe the second topic', title: 'Daily', origin: 'schedule', context: 'Triggered by: a test' })
    expect(g).toMatchObject({ shape: 'group', title: 'Daily', origin: 'schedule' })
    await x.done(g.id)
    expect(parallelism(spans(x.wf, g.id)).peak).toBe(2)
    expect(x.seen.prompts.get('o2')).toContain('Triggered by: a test')
    expect(x.wf.startWork({ objective: 'Describe the market.\nInclude 2 examples.', origin: 'event' }).shape).not.toBe('group')
  })
  it('the same group is not started twice, and one from JARVIS itself waits for approval', () => {
    const x = setup()
    x.wf.createGroup({ items: five, origin: 'user' })
    expect(() => x.wf.createGroup({ items: five, origin: 'user' })).toThrow(/already have this/)
    const j = x.wf.createGroup({ items: [{ text: 'Something JARVIS wants' }], origin: 'jarvis' })
    expect(j.status).toBe('awaiting_approval')
    expect(() => x.wf.createGroup({ items: [{ text: 'Work for nobody', agentId: 'nobody' }], origin: 'user' })).toThrow(/no active agent/)
  })
})
