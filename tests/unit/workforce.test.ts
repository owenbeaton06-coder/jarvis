// Agent Workforce on a real (temporary) database and the real job engine, with a scripted AI provider:
// the organisation, central permissions, plan validation, the task graph (parallel and dependent work),
// verification and revision, approvals (and that agents cannot bypass them), delegation ceilings,
// budgets, dynamic specialists, restart recovery, cancellation, history and rollback.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { JobEngine } from '../../src/main/jobs/engine'
import { WorkforceService, type WorkforceTools } from '../../src/main/workforce/service'
import { PLAN_SYSTEM, parseJsonObject, rulePlan } from '../../src/main/workforce/planner'
import { evaluateArithmetic, verifySubmission } from '../../src/main/workforce/verify'
import { ProviderError, type LLMProvider, type NeutralMessage, type RunParams, type TurnResult } from '../../src/main/llm/provider'
import { ALL_TOOLS } from '../../src/main/tools'
import { actionLevel, blockedTasks, costOf, decideTools, hasCycle, progressOf, readyTasks, reliability, SEED_ORG, specialistWorthIt, tierFor, tierModels, validatePlan, type ToolFacts } from '@shared/workforce'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ------------------------------------------------------------------ a scripted model
interface Script {
  plan?: unknown
  /** By task key: how the agent behaves. */
  task?: Record<string, { cite?: string; request?: { tool: string; input: unknown }; callDirect?: { tool: string; input: unknown }; delegate?: { agent: string; title: string; objective: string }; slowMs?: number; noUrl?: boolean; noEvidence?: boolean }>
  review?: { verdict: 'accept' | 'revise'; score: number; issues: string[] }
  rateLimitOnce?: boolean
  /** Every model call's system prompt and first user message (for prompt assertions). */
  log?: { system: string; prompt: string }[]
}
function scripted(s: Script) {
  const stats = { concurrent: 0, maxConcurrent: 0, calls: 0, started: new Map<string, number>(), finished: new Map<string, number>() }
  let limited = false
  const provider = (model: string): LLMProvider => ({
    id: 'fake',
    model,
    ping: async () => undefined,
    listModels: async () => [model],
    complete: async () => '',
    run: async (p: RunParams): Promise<TurnResult> => {
      stats.calls++
      s.log?.push({ system: p.system, prompt: String((p.messages[0]?.content[0] as { text?: string })?.text ?? '') })
      if (s.rateLimitOnce && !limited) {
        limited = true
        throw new ProviderError('Rate limited', 'rate_limit', true)
      }
      const text = (t: string): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'text', text: t }] }, stopReason: 'end', model, usage: { input: 100, output: 50 } })
      const tool = (name: string, input: unknown): TurnResult => ({ message: { role: 'assistant', content: [{ type: 'tool_use', id: `u${stats.calls}`, name, input }] }, stopReason: 'tool_use', model, usage: { input: 120, output: 40 } })
      if (p.system === PLAN_SYSTEM) return text(JSON.stringify(s.plan))
      if (p.system.includes('reviewing another agent')) {
        s.log?.push({ system: p.system, prompt: String((p.messages[0]?.content[0] as { text?: string })?.text ?? '') })
        return text(JSON.stringify(s.review ?? { verdict: 'accept', score: 5, issues: [] }))
      }
      const prompt = (p.messages[0].content[0] as { text: string }).text
      const key = /# Your task \(([^)]+)\)/.exec(prompt)?.[1] ?? '?'
      const b = s.task?.[key] ?? {}
      const turns = p.messages.filter((m: NeutralMessage) => m.role === 'assistant').length
      if (turns === 0) {
        stats.concurrent++
        stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.concurrent)
        stats.started.set(key, Date.now())
        await sleep(b.slowMs ?? 30)
        stats.concurrent--
        if (b.callDirect) return tool(b.callDirect.tool, b.callDirect.input)
        if (b.request) return tool('workforce_request_approval', { tool: b.request.tool, input: b.request.input, action: `Run ${b.request.tool}`, why: 'Needed for the task', systems: 'JARVIS tasks', reversible: 'Yes' })
        if (b.delegate) return tool('workforce_delegate', b.delegate)
        if (key !== 'synthesis' && p.tools.some((t) => t.name === 'web_search') && !b.noUrl) return tool('web_search', { query: key })
      }
      stats.finished.set(key, Date.now())
      return tool('workforce_submit', { result: `Result for ${key}: a sufficiently long deliverable with findings and details.`, summary: `Summary of ${key}`, evidence: b.cite ? [{ type: 'url', ref: b.cite }] : key === 'synthesis' || b.noEvidence ? [] : [{ type: 'url', ref: 'https://example.com/source' }], confidence: 0.8, reasoning: 'Read the sources.' })
    }
  })
  return { provider, stats }
}

// ------------------------------------------------------------------ tools (a slice of the real registry's shape)
function fakeTools(log: { name: string; input: unknown }[]): WorkforceTools {
  const facts: Record<string, ToolFacts & { description: string }> = {
    web_search: { name: 'web_search', risk: 'safe', category: 'information', description: 'Search the web.' },
    web_read: { name: 'web_read', risk: 'safe', category: 'information', description: 'Read a page.' },
    knowledge_search: { name: 'knowledge_search', risk: 'safe', category: 'knowledge', description: 'Search knowledge.' },
    memory_search: { name: 'memory_search', risk: 'safe', category: 'memory', description: 'Search memory.' },
    notes_create: { name: 'notes_create', risk: 'confirm', category: 'productivity', description: 'Create a note.' },
    tasks_update: { name: 'tasks_update', risk: 'confirm', category: 'productivity', description: 'Update a task.' },
    tasks_list: { name: 'tasks_list', risk: 'safe', category: 'productivity', description: 'List tasks.' },
    gmail_send_draft: { name: 'gmail_send_draft', risk: 'always-confirm', category: 'email', description: 'Send a draft.' }
  }
  return {
    facts: (n) => facts[n],
    spec: (n) => (facts[n] ? { name: n, description: facts[n].description, inputSchema: { type: 'object', properties: {} } } : null),
    validate: (n, input) => (facts[n] ? (n === 'tasks_update' && typeof (input as { id?: unknown }).id !== 'number' ? 'id: required number' : null) : 'unknown tool'),
    execute: async (name, input) => {
      log.push({ name, input })
      if (name === 'web_search') return { content: 'Results:\n1. Example — https://example.com/source\n2. Other — https://example.org/other', isError: false, status: 'ok' }
      return { content: `${name} done`, isError: false, status: 'ok' }
    }
  }
}

function setup(script: Script, o: { load?: () => Promise<{ cpu: number; memory: number; resting: string | null }>; backoff?: number[]; central?: (n: string) => string | null; settings?: Record<string, unknown>; db?: ReturnType<typeof createRepos> } = {}) {
  const repos = o.db ?? createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-wf-')), 'db.sqlite'))
  const executed: { name: string; input: unknown }[] = []
  const { provider, stats } = scripted(script)
  const remembered: string[] = []
  const proposals: string[] = []
  let wf!: WorkforceService
  const engine: JobEngine = new JobEngine({ repos, agentLane: () => wf.settings().maxConcurrentAgents + 2, admit: (j) => wf.admit(j), order: (j) => wf.order(j), owner: 'test', runsTargets: ['any', 'mac'], runners: { mission: (job, ctx) => wf.runJob(job, ctx.signal) }, autonomy: () => ({ level: 3, paused: false, dailyAgentRuns: 99, concurrency: 2 }), log: () => undefined, changed: () => undefined })
  wf = new WorkforceService({
    db: repos.db.$raw,
    jobs: { create: (n) => engine.create(n), cancel: (id, r) => engine.cancel(id, r), ensure: (k, n, e) => engine.ensure(k, n, e), status: (id) => repos.jobs.get(id)?.status ?? null, paused: () => false, tick: () => void engine.tick() },
    tools: fakeTools(executed),
    central: o.central ?? (() => null),
    providerFor: provider,
    providerModels: () => ({ provider: 'groq', main: 'big-model', utility: 'small-model' }),
    aiReady: () => ({ ok: true }),
    load: o.load,
    backoff: o.backoff,
    remember: async (t) => (remembered.push(t), 1),
    propose: (p) => (proposals.push(p.title), 'p1'),
    emit: () => undefined,
    log: () => undefined
  })
  wf.store.seed()
  if (o.settings) wf.store.setSettings(o.settings as never, 'user')
  const drain = async (ms = 8000) => {
    const end = Date.now() + ms
    let quiet = 0
    while (Date.now() < end) {
      await engine.tick()
      await sleep(15)
      const busy = engine.status().running > 0 || repos.jobs.due(new Date().toISOString(), 5).length > 0
      quiet = busy ? 0 : quiet + 1
      if (quiet >= 4) return
    }
  }
  return { repos, wf, engine, executed, stats, drain, remembered, proposals }
}

const PLAN = {
  summary: 'Two research tasks in parallel, then an analysis that uses both.',
  tasks: [
    { key: 't1', title: 'Research A', objective: 'Find out about A', deliverable: 'Sources on A', kind: 'research', department: 'research', agent: 'web-research', dependsOn: [] },
    { key: 't2', title: 'Research B', objective: 'Find out about B', deliverable: 'Sources on B', kind: 'research', department: 'research', agent: 'academic-research', dependsOn: [] },
    { key: 't3', title: 'Analyse A and B', objective: 'Compare them', deliverable: 'A comparison', kind: 'analysis', department: 'business', agent: 'competitive-strategy', dependsOn: ['t1', 't2'] }
  ],
  specialists: []
}

// ------------------------------------------------------------------ pure rules
describe('workforce — organisation and central permissions', () => {
  it('seeds every department with a director, and every seeded tool exists in the real registry', () => {
    const names = new Set(ALL_TOOLS.map((t) => t.name))
    for (const d of SEED_ORG) for (const a of [d.director, ...d.agents]) for (const t of a.tools) expect(names.has(t), `${a.id} → ${t}`).toBe(true)
    const { wf } = setup({})
    expect(wf.store.departments().map((d) => d.id)).toEqual(['research', 'engineering', 'finance', 'business', 'operations', 'sonic', 'core'])
    for (const d of wf.store.departments()) {
      const dir = wf.store.agent(d.directorId!)!
      expect(dir.kind).toBe('director')
      expect(dir.supervisorId).toBeNull()
      for (const a of wf.store.agents({ departmentId: d.id }).filter((x) => x.kind !== 'director')) expect(a.supervisorId).toBe(dir.id)
    }
    expect(wf.store.agents().length).toBe(SEED_ORG.reduce((n, d) => n + 1 + d.agents.length, 0))
    expect(wf.store.seed()).toBe(false) // once
    // An organisation seeded before Sonic Intelligence existed gains the department once, with its agents.
    const db = (wf.store as unknown as { db: import('better-sqlite3').Database }).db
    db.prepare("DELETE FROM wf_agents WHERE department_id = 'sonic'").run()
    db.prepare("DELETE FROM wf_departments WHERE id = 'sonic'").run()
    expect(wf.store.ensureBuiltins()).toEqual(['sonic'])
    expect(wf.store.agents({ departmentId: 'sonic' }).map((a) => a.name)).toEqual(expect.arrayContaining(['Sonic Engineer', 'Audio Analyst', 'Music Theorist', 'Composer', 'Arranger', 'Sound Designer', 'Audio Engineer', 'Quality Evaluator']))
    expect(wf.store.ensureBuiltins()).toEqual([])
    // One agent added to a department that existed already; an archived one is left alone.
    db.prepare("DELETE FROM wf_agents WHERE id = 'cybersecurity'").run()
    db.prepare("UPDATE wf_agents SET lifecycle = 'archived' WHERE id = 'web-research'").run()
    wf.store.ensureBuiltins()
    expect(wf.store.agent('cybersecurity')).toMatchObject({ lifecycle: 'active', kind: 'specialist', name: 'Cybersecurity Agent' })
    expect(wf.store.agent('web-research')!.lifecycle).toBe('archived')
  })

  it('classifies actions: research is independent, changes supervised, sending/deleting/money restricted, the computer unavailable', () => {
    const real = (n: string) => {
      const t = ALL_TOOLS.find((x) => x.name === n)!
      return actionLevel({ name: t.name, risk: t.risk, category: t.category ?? 'system' })
    }
    expect(real('web_search')).toBe('independent')
    expect(real('notes_create')).toBe('independent')
    expect(real('tasks_update')).toBe('supervised')
    expect(real('calendar_create')).toBe('supervised')
    expect(real('eng_task')).toBe('supervised')
    expect(real('gmail_send_draft')).toBe('restricted')
    expect(real('tasks_delete')).toBe('restricted')
    expect(real('memory_forget')).toBe('restricted')
    expect(real('finance_record')).toBe('restricted')
    expect(real('tickr_record_trade')).toBe('restricted')
    expect(real('shell_run')).toBe('unavailable')
    expect(real('browser_click')).toBe('unavailable')
    expect(real('open_knowledge_universe')).toBe('unavailable')
  })

  it('decides tools centrally: agents run only independent actions, request up to their level, and a ceiling only removes', () => {
    const facts = (n: string): ToolFacts | undefined => ({ web_search: { name: n, risk: 'safe' as const, category: 'information' }, tasks_update: { name: n, risk: 'confirm' as const, category: 'productivity' }, gmail_send_draft: { name: n, risk: 'always-confirm' as const, category: 'email' }, shell_run: { name: n, risk: 'always-confirm' as const, category: 'desktop' } })[n]
    const tools = ['web_search', 'tasks_update', 'gmail_send_draft', 'shell_run', 'nope']
    const by = (d: ReturnType<typeof decideTools>) => Object.fromEntries(d.map((x) => [x.name, x.direct ? 'direct' : x.requestable ? 'request' : 'no']))
    expect(by(decideTools({ tools, ceiling: null, maxLevel: 'independent', facts, central: () => null }))).toEqual({ web_search: 'direct', tasks_update: 'no', gmail_send_draft: 'no', shell_run: 'no', nope: 'no' })
    expect(by(decideTools({ tools, ceiling: null, maxLevel: 'supervised', facts, central: () => null }))).toEqual({ web_search: 'direct', tasks_update: 'request', gmail_send_draft: 'no', shell_run: 'no', nope: 'no' })
    expect(by(decideTools({ tools, ceiling: null, maxLevel: 'restricted', facts, central: () => null }))).toEqual({ web_search: 'direct', tasks_update: 'request', gmail_send_draft: 'request', shell_run: 'no', nope: 'no' })
    // The central rules (autonomy level / your per-tool setting) hold an independent tool back: it can only be requested.
    expect(by(decideTools({ tools: ['web_search'], ceiling: null, maxLevel: 'supervised', facts, central: () => 'autonomy level 1 (Observe) allows reading only' }))).toEqual({ web_search: 'request' })
    expect(by(decideTools({ tools, ceiling: ['web_search'], maxLevel: 'restricted', facts, central: () => null }))).toEqual({ web_search: 'direct', tasks_update: 'no', gmail_send_draft: 'no', shell_run: 'no', nope: 'no' })
  })

  it('validates plans against the organisation and the limits', () => {
    const org = { departments: ['research', 'business'], agents: [{ id: 'web-research', departmentId: 'research' }] }
    const ok = validatePlan(PLAN, { departments: ['research', 'business'], agents: [{ id: 'web-research', departmentId: 'research' }, { id: 'academic-research', departmentId: 'research' }, { id: 'competitive-strategy', departmentId: 'business' }] }, { maxTasks: 5, maxSpecialists: 2 })
    expect(ok.errors).toEqual([])
    expect(ok.plan!.tasks[2].dependsOn).toEqual(['t1', 't2'])
    // An unknown agent falls back to its department; the department follows a known agent.
    expect(validatePlan({ tasks: [{ key: 'a', title: 'x', objective: 'y', department: 'business', agent: 'web-research' }] }, org, { maxTasks: 5, maxSpecialists: 0 }).plan!.tasks[0].department).toBe('research')
    expect(validatePlan({ tasks: [{ key: 'a', title: 'x', objective: 'y', department: 'research', agent: 'ghost' }] }, org, { maxTasks: 5, maxSpecialists: 0 }).plan!.tasks[0].agent).toBeNull()
    const bad = (p: unknown) => validatePlan(p, org, { maxTasks: 3, maxSpecialists: 0 }).errors.join(' ')
    expect(bad({ tasks: [] })).toMatch(/no tasks/)
    expect(bad({ tasks: [{ key: 'a', title: 'x', objective: 'y', department: 'mars' }] })).toMatch(/unknown department/)
    expect(bad({ tasks: [{ key: 'a', title: 'x', objective: 'y', department: 'research', dependsOn: ['zz'] }] })).toMatch(/unknown task/)
    expect(bad({ tasks: [{ key: 'a', title: 'x', objective: 'y', department: 'research', dependsOn: ['b'] }, { key: 'b', title: 'x', objective: 'y', department: 'research', dependsOn: ['a'] }] })).toMatch(/cycle/)
    expect(bad({ tasks: Array.from({ length: 4 }, (_, i) => ({ key: `k${i}`, title: 'x', objective: 'y', department: 'research' })) })).toMatch(/limit is 3/)
    expect(hasCycle([{ key: 'a', dependsOn: ['a'] }])).toBe(true)
    expect(parseJsonObject('Here: ```json\n{"a": {"b": "}"}}\n``` done')).toEqual({ a: { b: '}' } })
    expect(rulePlan('Research the market for drones and build a website', [{ id: 'research', name: 'Research', objective: '', directorId: 'rd' }, { id: 'engineering', name: 'Eng', objective: '', directorId: 'ed' }, { id: 'business', name: 'Biz', objective: '', directorId: 'bd' }] as never).tasks.map((t) => t.department).sort()).toEqual(['business', 'engineering', 'research'])
  })

  it('task graph helpers: ready, blocked and progress', () => {
    const t = (key: string, status: string, dependsOn: string[] = []) => ({ key, status: status as never, dependsOn })
    const tasks = [t('a', 'completed'), t('b', 'failed'), t('c', 'pending', ['a']), t('d', 'pending', ['b']), t('e', 'pending', ['d']), t('f', 'pending', ['a', 'c'])]
    expect(readyTasks(tasks).map((x) => x.key)).toEqual(['c'])
    expect(blockedTasks(tasks).map((x) => x.key)).toEqual(['d', 'e'])
    expect(progressOf(tasks)).toBeCloseTo(1 / 6)
  })

  it('specialists only when worth it; model routing, cost and reliability are explained', () => {
    const base = { missionTasks: 3, assignedTasks: 1, activeTemporary: 0, maxTemporary: 2, existing: [{ name: 'Web Research Agent', role: 'Web researcher', specialization: 'web sources', capabilities: ['web search'] }] }
    expect(specialistWorthIt({ name: 'Orbital Mechanics Analyst', role: 'Analyst', specialization: 'orbital mechanics trajectories', capabilities: ['orbits'] }, base).ok).toBe(true)
    expect(specialistWorthIt({ name: 'Web Research Agent 2', role: 'Web researcher', specialization: 'web sources', capabilities: ['web search'] }, base).why).toMatch(/already covers/)
    expect(specialistWorthIt({ name: 'X Analyst', role: 'x', specialization: 'quantum chemistry', capabilities: [] }, { ...base, missionTasks: 1 }).why).toMatch(/too small/)
    expect(specialistWorthIt({ name: 'X Analyst', role: 'x', specialization: 'quantum chemistry', capabilities: [] }, { ...base, activeTemporary: 2 }).why).toMatch(/limit/)
    expect(tierModels({ provider: 'groq', main: 'big', utility: 'small' }, { light: null, standard: null, deep: 'huge' })).toEqual({ light: 'small', standard: 'big', deep: 'huge' })
    expect(tierFor('operations', 'light')).toBe('light')
    expect(tierFor('synthesis', 'light')).toBe('deep')
    expect(tierFor('research', 'deep')).toBe('deep')
    expect(costOf('m', 1_000_000, 500_000, { m: { input: 1, output: 4 } })).toBe(3)
    expect(costOf('unknown', 10, 10, {})).toBeNull()
    expect(reliability({ finished: 2, completed: 2, verifiedPassed: 2, verifiedFailed: 0 }).score).toBeNull()
    const r = reliability({ finished: 10, completed: 8, verifiedPassed: 3, verifiedFailed: 1 })
    expect(r.score).toBeCloseTo(0.8 * 0.75)
    expect(r.explain).toMatch(/8\/10 .* 3\/4/)
  })

  it('verification: retrieved citations, recomputed arithmetic, records; nothing checkable is "not verifiable"', () => {
    const { repos } = setup({})
    const db = repos.db.$raw
    const tid = Number(db.prepare("INSERT INTO tasks (title, priority, created_at) VALUES ('x', 'low', '2026-01-01')").run().lastInsertRowid)
    expect(evaluateArithmetic('(1200*0.07)/12')).toBeCloseTo(7)
    expect(evaluateArithmetic('2^10 + 5%')).toBeCloseTo(1024.05)
    expect(evaluateArithmetic('process.exit()')).toBeNull()
    const c = { db, urlsSeen: new Set(['https://www.example.com/a/']), toolsOk: new Set(['web_search']), now: 'now' }
    const long = 'A sufficiently long deliverable text for the checks to accept it.'
    expect(verifySubmission('research', [{ type: 'url', ref: 'https://example.com/a' }], long, c).passed).toBe(true)
    const v = verifySubmission('research', [{ type: 'url', ref: 'https://made-up.example/paper' }], long, c)
    expect(v.passed).toBe(false)
    expect(v.checks[0].detail).toMatch(/never retrieved/)
    expect(verifySubmission('analysis', [{ type: 'calculation', ref: '100*1.05', value: 106 }], long, c).checks[0].detail).toMatch(/claimed 106/)
    expect(verifySubmission('analysis', [{ type: 'record', ref: `tasks:${tid}` }, { type: 'tool', ref: 'web_search' }], long, c).passed).toBe(true)
    expect(verifySubmission('analysis', [{ type: 'record', ref: 'tasks:99999' }], long, c).passed).toBe(false)
    expect(verifySubmission('analysis', [{ type: 'note', ref: 'my opinion' }], long, c).passed).toBeNull()
    expect(verifySubmission('research', [], long, c).passed).toBe(false)
  })
})

// ------------------------------------------------------------------ the engine, end to end
describe('workforce — missions end to end (real job engine, scripted model)', () => {
  it('plans, runs independent tasks in parallel and dependent ones after, verifies, synthesises and learns', async () => {
    const { wf, drain, stats, remembered } = setup({ plan: PLAN })
    const m = wf.createMission({ objective: 'Research A and B and compare them', origin: 'user' })
    await drain()
    const v = wf.missionView(m.id)
    expect(v.mission.status).toBe('completed')
    expect(v.mission.plan.source).toBe('ai')
    expect(v.tasks.map((t) => [t.key, t.status, t.agentName])).toEqual([
      ['t1', 'completed', 'Web Research Agent'],
      ['t2', 'completed', 'Academic Research Agent'],
      ['t3', 'completed', 'Competitive Strategy Agent'],
      ['synthesis', 'completed', 'JARVIS']
    ])
    // Parallel: both research tasks were in flight at once; dependent: the analysis started after both finished.
    expect(stats.maxConcurrent).toBeGreaterThanOrEqual(2)
    expect(stats.started.get('t3')!).toBeGreaterThanOrEqual(Math.max(stats.finished.get('t1')!, stats.finished.get('t2')!))
    expect(stats.started.get('synthesis')!).toBeGreaterThanOrEqual(stats.finished.get('t3')!)
    // Verified from evidence (the cited URL was retrieved by web_search in the run).
    expect(v.tasks[0].verification?.passed).toBe(true)
    expect(v.mission.verification?.passed).toBe(true)
    expect(v.mission.result).toMatch(/Result for synthesis/)
    // Metered, with usage per call; no prices configured → cost unknown.
    expect(v.mission.usedInput + v.mission.usedOutput).toBeGreaterThan(0)
    expect(v.usage.every((u) => u.usd === null)).toBe(true)
    // Structured communication and memory at all three levels; a verified outcome reaches Nexus memory.
    expect(v.messages.some((x) => x.type === 'decision' && x.subject === 'Mission plan')).toBe(true)
    expect(v.messages.filter((x) => x.type === 'report').length).toBe(4)
    expect(wf.store.memories({ scopes: [{ scope: 'agent', scopeId: 'web-research' }] })[0].kind).toBe('experience')
    expect(wf.store.memories({ scopes: [{ scope: 'department', scopeId: 'research' }] }).length).toBe(2)
    expect(wf.store.memories({ scopes: [{ scope: 'global', scopeId: 'workforce' }] })[0]).toMatchObject({ kind: 'mission', verified: true })
    expect(remembered[0]).toMatch(/Research A and B/)
    // Nexus: the completed mission becomes knowledge, labelled by how it was verified.
    const { KnowledgeStore } = await import('../../src/main/knowledge/store')
    const { ingestAll } = await import('../../src/main/knowledge/ingest')
    const kg = new KnowledgeStore(wf.store.db)
    ingestAll(kg)
    expect(kg.byKey(`wf_mission:${m.id}`)).toMatchObject({ type: 'document', name: `Mission: ${m.title}`, trust: 'verified', access: 'normal' })
    // Every agent is idle again; stats reflect the work.
    expect(wf.store.agentStats('web-research')).toMatchObject({ finished: 1, completed: 1, verifiedPassed: 1 })
  })

  it('an uncited or fabricated source fails verification: revisions are requested, then the mission fails with a diagnosis, and retry recovers it', async () => {
    const script: Script = { plan: { summary: 's', tasks: [PLAN.tasks[0], { ...PLAN.tasks[2], dependsOn: ['t1'] }], specialists: [] }, task: { t1: { cite: 'https://fabricated.example/none' } } }
    const { wf, drain } = setup(script)
    const m = wf.createMission({ objective: 'Research A then analyse it', origin: 'user' })
    await drain()
    let v = wf.missionView(m.id)
    const t1 = v.tasks.find((t) => t.key === 't1')!
    expect(t1.status).toBe('failed')
    expect(t1.revisions).toBe(2)
    expect(t1.error).toMatch(/never retrieved/)
    expect(v.messages.filter((x) => x.type === 'feedback').length).toBe(2)
    expect(v.tasks.find((t) => t.key === 't3')!.blocked).toBe(true)
    expect(v.mission.status).toBe('failed')
    expect(v.mission.error).toMatch(/“Research A” failed: .*could not start/)
    // Fix the cause (the agent now cites what it read) and retry.
    script.task!.t1 = {}
    wf.retry(m.id)
    await drain()
    v = wf.missionView(m.id)
    expect(v.mission.status).toBe('completed')
  })

  it('approvals: an agent cannot run a supervised tool itself; it requests it, you decide, and the task resumes', async () => {
    const plan = { summary: 's', tasks: [{ key: 't1', title: 'Tidy tasks', objective: 'Update task 5', kind: 'operations', department: 'operations', agent: 'task-management', dependsOn: [] }], specialists: [] }
    const script: Script = { plan, task: { t1: { callDirect: { tool: 'tasks_update', input: { id: 5, title: 'x' } }, noEvidence: true } } }
    const { wf, drain, executed } = setup(script)
    const m = wf.createMission({ objective: 'Tidy up my task list please', origin: 'user' })
    await drain()
    // The direct call was refused and never executed.
    expect(executed.some((e) => e.name === 'tasks_update')).toBe(false)
    // Now it asks properly.
    script.task!.t1 = { request: { tool: 'tasks_update', input: { id: 5, title: 'Renamed' } }, noEvidence: true }
    expect(wf.missionView(m.id).mission.status).toBe('completed') // first run submitted without acting
    const m2 = wf.createMission({ objective: 'Tidy up my task list again', origin: 'user' })
    await drain()
    let v = wf.missionView(m2.id)
    const t = v.tasks.find((x) => x.key === 't1')!
    expect(t.status).toBe('awaiting_approval')
    expect(wf.store.agent('task-management')!.state).toBe('awaiting_approval')
    const a = v.approvals[0]
    expect(a).toMatchObject({ status: 'pending', level: 'supervised', tool: 'tasks_update', agentId: 'task-management', reversible: 'Yes' })
    expect(executed.some((e) => e.name === 'tasks_update')).toBe(false)
    // An invalid or out-of-permission request is refused (sending email is above this agent's level).
    script.task!.t1 = { noEvidence: true }
    await wf.decide(a.id, true)
    expect(executed.filter((e) => e.name === 'tasks_update')).toEqual([{ name: 'tasks_update', input: { id: 5, title: 'Renamed' } }])
    expect(wf.store.approval(a.id)!.status).toBe('executed')
    await drain()
    v = wf.missionView(m2.id)
    expect(v.tasks.find((x) => x.key === 't1')!.status).toBe('completed')
    expect(v.mission.status).toBe('completed')
    expect(v.tasks.find((x) => x.key === 't1')!.attempts).toBe(1) // resuming after approval is not a retry
    await expect(wf.decide(a.id, true)).rejects.toThrow(/already executed/)
  })

  it('delegation never widens permissions, and respects the depth and size limits', async () => {
    const plan = { summary: 's', tasks: [{ key: 't1', title: 'Coordinate', objective: 'Coordinate the work', kind: 'research', department: 'research', agent: 'fact-verification', dependsOn: [] }], specialists: [] }
    const script: Script = { plan, task: { t1: { delegate: { agent: 'task-management', title: 'Update the tasks', objective: 'Change the related tasks in JARVIS' } } } }
    const { wf, drain } = setup(script)
    const m = wf.createMission({ objective: 'Verify and coordinate this', origin: 'user' })
    await drain()
    const v = wf.missionView(m.id)
    const child = v.tasks.find((t) => t.parentId)!
    expect(child).toMatchObject({ agentId: 'task-management', depth: 1 })
    // Task Management may update tasks; the Fact Verification agent may not — so the delegate may not either.
    expect(child.toolCeiling).toEqual([])
    expect(v.tasks.find((t) => t.key === 'synthesis')!.dependsOn).toContain(child.key)
    expect(v.messages.some((x) => x.type === 'delegation')).toBe(true)
  })

  it('budgets: a mission pauses at its token budget and cannot resume until it is raised', async () => {
    const { wf, drain } = setup({ plan: PLAN })
    const m = wf.createMission({ objective: 'Research A and B and compare them', origin: 'user', budgetTokens: 10_000 })
    wf.store.updateMission(m.id, { budgetTokens: 600 }) // below what the plan and first tasks use
    await drain()
    const v = wf.missionView(m.id)
    expect(v.mission.status).toBe('paused')
    expect(v.mission.pausedReason).toMatch(/token budget is used up/)
    expect(() => wf.resume(m.id)).toThrow(/Raise the budget/)
    wf.updateMission(m.id, { budgetTokens: 500_000 })
    wf.resume(m.id)
    await drain()
    expect(wf.missionView(m.id).mission.status).toBe('completed')
  })

  it('creates a temporary specialist only when no agent fits, and archives it when the mission ends', async () => {
    const plan = { summary: 's', tasks: [{ key: 't1', title: 'Orbits', objective: 'Compute transfer orbits', kind: 'research', department: 'research', agent: 's1', dependsOn: [] }, { key: 't2', title: 'Check', objective: 'Check sources', kind: 'research', department: 'research', agent: 'fact-verification', dependsOn: ['t1'] }], specialists: [{ key: 's1', name: 'Orbital Mechanics Analyst', department: 'research', role: 'Orbital analyst', specialization: 'orbital mechanics trajectories', capabilities: ['orbits', 'delta-v'], why: 'Nobody covers orbital mechanics' }] }
    const { wf, drain } = setup({ plan })
    const m = wf.createMission({ objective: 'Plan a Mars transfer orbit study', origin: 'user' })
    await drain()
    const v = wf.missionView(m.id)
    const spec = wf.store.agents({ includeArchived: true }).find((a) => a.name === 'Orbital Mechanics Analyst')!
    expect(spec).toMatchObject({ kind: 'temporary', createdFor: m.id, supervisorId: 'research-director', maxLevel: 'independent', lifecycle: 'archived', createdBy: 'jarvis' })
    // Its tools are only its director's independent tools (here: those the registry knows).
    expect([...spec.tools].sort()).toEqual(['knowledge_search', 'memory_search', 'notes_create', 'web_read', 'web_search'])
    expect(v.tasks[0].agentId).toBe(spec.id)
    expect(v.mission.plan.specialists).toEqual(['Orbital Mechanics Analyst'])
  })

  it('survives a restart: interrupted tasks are resumed, never duplicated', async () => {
    const a = setup({ plan: PLAN })
    const m = a.wf.createMission({ objective: 'Research A and B and compare them', origin: 'user' })
    await a.wf.plan(m.id) // planned, tasks queued as jobs
    const queued = a.wf.store.tasks(m.id).filter((t) => t.status === 'queued')
    expect(queued.length).toBe(2)
    // "Crash": a task was running when JARVIS quit, and its job is gone.
    a.wf.store.updateTask(queued[0].id, { status: 'running' })
    a.repos.db.$raw.prepare('DELETE FROM jobs WHERE id = ?').run(queued[0].jobId)
    a.engine.tick = async () => undefined // the old process is gone
    const b = setup({ plan: PLAN }, { db: a.repos })
    const r = b.wf.reconcile()
    expect(r.requeued).toBe(1)
    await b.drain()
    const v = b.wf.missionView(m.id)
    expect(v.mission.status).toBe('completed')
    expect(v.tasks.filter((t) => t.key === 't1' || t.key === 't2').every((t) => t.attempts === 1)).toBe(true)
  })

  it('pause, cancel and rate limits behave; a stale job never runs a task twice', async () => {
    const { wf, drain, engine } = setup({ plan: PLAN, rateLimitOnce: true })
    const m = wf.createMission({ objective: 'Research A and B and compare them', origin: 'user' })
    await engine.tick()
    await sleep(50)
    // The first (planning) call was rate-limited: the job waits instead of failing.
    const planJob = (wf.store.db.prepare("SELECT status FROM jobs WHERE json_extract(payload, '$.step') = 'plan'").get() as { status: string }).status
    expect(planJob).toBe('waiting_external')
    await wf.plan(m.id)
    wf.pause(m.id)
    expect(wf.store.tasks(m.id).filter((t) => t.key !== 'synthesis').every((t) => t.status === 'pending' || t.status === 'completed')).toBe(true)
    const t = wf.store.tasks(m.id)[0]
    expect((await wf.runTask(t.id, 'not-its-job', new AbortController().signal)).result).toMatch(/Skipped/)
    wf.cancel(m.id)
    await drain(1500)
    expect(wf.store.tasks(m.id).every((x) => x.status === 'cancelled')).toBe(true)
    expect(wf.missionView(m.id).mission.status).toBe('cancelled')
  })

  it('agents rest while the Mac is busy; urgent work does not; waiting uses no place', async () => {
    const { wf, engine, repos } = setup({ plan: PLAN }, { load: async () => ({ cpu: 20, memory: 50, resting: 'The battery is at 9%' }) })
    await wf.governor.refresh()
    const m = wf.createMission({ objective: 'Research A and B and compare them', origin: 'user' })
    await wf.plan(m.id)
    await engine.tick()
    const t = wf.store.tasks(m.id).filter((x) => x.status === 'queued')
    expect(t).toHaveLength(2)
    expect(wf.waitReason(t[0].id)).toMatch(/Resting: The battery/)
    expect(repos.jobs.get(t[0].jobId!)!.attempts).toBe(0)
    wf.updateTask(t[0].id, { priority: 1 })
    await engine.tick()
    expect(wf.store.task(t[0].id)!.status).toBe('running')
    expect(wf.store.task(t[1].id)!.status).toBe('queued')
    wf.cancel(m.id)
  })

  it('JARVIS-initiated missions wait for your approval; background schedules start missions', async () => {
    const { wf, drain } = setup({ plan: PLAN })
    const m = wf.createMission({ objective: 'Something JARVIS thought of doing', origin: 'jarvis' })
    expect(m.status).toBe('awaiting_approval')
    await drain(500)
    expect(wf.store.tasks(m.id)).toEqual([])
    const s = wf.saveSchedule({ title: 'Morning research', objective: 'Research A and B each morning', recur: 'daily@07:00', event: null, enabled: true })
    const started = wf.startScheduled(s.id)!
    expect(started).toMatchObject({ origin: 'schedule', scheduleId: s.id, status: 'planning' })
    expect(wf.startScheduled(s.id)).toBeNull() // one at a time
    const e = wf.saveSchedule({ title: 'On discoveries', objective: 'Investigate new knowledge discoveries', recur: null, event: 'knowledge.discovery', enabled: true })
    wf.onEvent('knowledge.discovery', { discoveries: 2 })
    expect(wf.store.schedule(e.id)!.lastMissionId).not.toBeNull()
    expect(() => wf.saveSchedule({ title: 'x', objective: 'bad event schedule', recur: null, event: 'nonsense', enabled: true })).toThrow(/Unknown event/)
  })

  it('agents cannot change permissions; your changes are versioned, append-only and can be rolled back', () => {
    const { wf } = setup({})
    expect(() => wf.updateAgent('web-research', { tools: ['web_search', 'gmail_send_draft'] }, 'jarvis')).toThrow(/Only you/)
    const before = wf.store.agent('web-research')!
    const after = wf.updateAgent('web-research', { maxLevel: 'supervised', specialization: 'Changed' }, 'user', 'test')
    expect(after.version).toBe(before.version + 1)
    const h = wf.store.historyRows({ entity: 'agent', entityId: 'web-research' })[0]
    expect(h).toMatchObject({ action: 'update', actor: 'user' })
    expect(() => wf.store.db.prepare('DELETE FROM wf_history').run()).toThrow(/append-only/)
    wf.rollback(h.id)
    expect(wf.store.agent('web-research')).toMatchObject({ maxLevel: before.maxLevel, specialization: before.specialization })
    expect(() => wf.agentLifecycle('research-director', 'archive')).toThrow(/another director/)
  })

  it('self-improvement: measured findings become proposals; a recurring specialist is reported as a missing role', () => {
    const { wf, proposals } = setup({})
    for (let i = 0; i < 2; i++) wf.store.insertAgent({ name: 'Patent Analyst', departmentId: 'research', role: 'x', specialization: 'patents', kind: 'temporary', supervisorId: 'research-director', objective: '', instructions: 'x', capabilities: [], tools: [], maxLevel: 'independent', modelTier: 'standard', createdBy: 'jarvis', createdFor: `m${i}` })
    const r = wf.analyze()
    expect(r.findings.some((f) => f.kind === 'missing-role' && /Patent Analyst/.test(f.title))).toBe(true)
    expect(proposals.some((p) => /Missing role: Patent Analyst/.test(p))).toBe(true)
  })
})

describe('workforce — provider request limits (found running a real mission on Groq)', () => {
  it('trims old tool results to fit, and a "too large" error leads to a submission instead of an endless retry', async () => {
    const { runAgentLoop, compact, estimateTokens, TooLarge } = await import('../../src/main/workforce/agentLoop')
    expect(TooLarge).toBeDefined()
    const big = 'x'.repeat(30_000)
    let calls = 0
    const sizes: number[] = []
    const provider = (model: string): LLMProvider => ({
      id: 'fake',
      model,
      ping: async () => undefined,
      listModels: async () => [],
      complete: async () => '',
      run: async (p: RunParams): Promise<TurnResult> => {
        calls++
        const est = estimateTokens(p.system, p.messages, p.tools)
        sizes.push(est)
        // Like Groq's free tier: anything over ~8k tokens per request is refused outright.
        if (est + (p.maxTokens ?? 0) > 8000) throw new ProviderError("That request was too large for your Groq plan's per-minute limit.", 'rate_limit', false)
        const n = p.messages.filter((m) => m.role === 'assistant').length
        if (n < 3 && p.tools.some((t) => t.name === 'web_search')) return { message: { role: 'assistant', content: [{ type: 'tool_use', id: `u${calls}`, name: 'web_search', input: {} }] }, stopReason: 'tool_use', model }
        return { message: { role: 'assistant', content: [{ type: 'tool_use', id: `u${calls}`, name: 'workforce_submit', input: { result: 'A result long enough to be a deliverable for this test.', summary: 's' } }] }, stopReason: 'tool_use', model }
      }
    })
    const r = await runAgentLoop({ system: 'sys', prompt: 'do it', models: [{ model: 'm', tier: 'standard' }], provider, direct: [{ spec: { name: 'web_search', description: 'search', inputSchema: {} }, research: true }], requestable: [], internal: {}, exec: async () => ({ content: `https://example.com ${big}`, isError: false, status: 'ok' }), maxSteps: 8, maxRequestTokens: 6000, signal: new AbortController().signal, budget: () => null, meter: () => undefined, state: () => undefined })
    expect(r.submission?.result).toMatch(/deliverable/)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(6000)
    expect(r.urlsSeen.has('https://example.com')).toBe(true)
    // compact() reports when nothing can make it fit.
    expect(compact('s'.repeat(40_000), [{ role: 'user', content: [{ type: 'text', text: 'x' }] }], [], 1000)).toBe(false)
  })
})

describe('workforce — chat routing', () => {
  it('a mission request routes only the workforce tools (the objective text no longer pulls in finance, visual, desktop…)', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    const t = 'Start an Agent Workforce mission with a token budget of 60000: research what the Model Context Protocol (MCP) is and write a short brief.'
    expect([...routeGroups(t, 'standby')].sort()).toEqual(['memory', 'workforce'])
    expect(routeGroups('what is my budget this month', 'standby').has('finance')).toBe(true)
    expect(routeGroups('open mission control', 'standby').has('workforce')).toBe(true)
  })
})

describe('workforce — reviews (found on the second Groq mission)', () => {
  const plan = { summary: 's', tasks: [{ key: 't1', title: 'Research A', objective: 'Find out about A', kind: 'research', department: 'research', agent: 'web-research', dependsOn: [] }], specialists: [] }
  it('a verified result is not sent back for presentation issues (review score 3+), but is for a weak review', async () => {
    const a = setup({ plan, review: { verdict: 'revise', score: 3, issues: ['Put the URLs inline'] } }, { settings: { peerReview: 'always' } })
    const m = a.wf.createMission({ objective: 'Research A thoroughly please', origin: 'user' })
    await a.drain()
    const t = a.wf.missionView(m.id).tasks.find((x) => x.key === 't1')!
    expect(t).toMatchObject({ status: 'completed', revisions: 0 })
    expect(t.review).toMatchObject({ verdict: 'revise', score: 3, issues: ['Put the URLs inline'] })
    const b = setup({ plan, review: { verdict: 'revise', score: 2, issues: ['Misses half the objective'] } }, { settings: { peerReview: 'always' } })
    const m2 = b.wf.createMission({ objective: 'Research A thoroughly please', origin: 'user' })
    await b.drain()
    expect(b.wf.missionView(m2.id).tasks.find((x) => x.key === 't1')!.revisions).toBeGreaterThan(0)
  })
})

describe('workforce — provider tool validation (found on the second Groq mission)', () => {
  it('when the provider rejects a turn for calling an unoffered tool, the agent is told its tools and the step is retried', async () => {
    const { runAgentLoop } = await import('../../src/main/workforce/agentLoop')
    let n = 0
    const provider = (model: string): LLMProvider => ({
      id: 'fake',
      model,
      ping: async () => undefined,
      listModels: async () => [],
      complete: async () => '',
      run: async (p: RunParams): Promise<TurnResult> => {
        n++
        if (n === 1) throw new ProviderError("Provider error : Tool call validation failed: attempted to call tool 'web_request' which was not in request.tools", 'bad_request', false)
        const told = JSON.stringify(p.messages).includes('“web_request” is not one of your tools')
        return { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'u', name: 'workforce_submit', input: { result: told ? 'Corrected and submitted a proper deliverable here.' : 'not told', summary: 's' } }] }, stopReason: 'tool_use', model }
      }
    })
    const r = await runAgentLoop({ system: 's', prompt: 'p', models: [{ model: 'm', tier: 'deep' }, { model: 'm2', tier: 'standard' }], provider, direct: [], requestable: [], internal: {}, exec: async () => ({ content: '', isError: false, status: 'ok' }), maxSteps: 4, signal: new AbortController().signal, budget: () => null, meter: () => undefined, state: () => undefined })
    expect(r.submission?.result).toMatch(/Corrected/)
    expect(r.toolCalls[0]).toEqual({ name: 'web_request', status: 'denied' })
  })
})

describe('workforce — claims checked against what was read; faithful synthesis (third Groq mission)', () => {
  it('the reviewer gets the text the agent read; unsupported claims become recorded issues; the synthesis is told exactly what was verified', async () => {
    const log: { system: string; prompt: string }[] = []
    const plan = { summary: 's', tasks: [{ key: 't1', title: 'Research A', objective: 'Find out about A', kind: 'research', department: 'research', agent: 'web-research', dependsOn: [], important: true }], specialists: [] }
    const { wf, drain } = setup({ plan, log, review: { verdict: 'accept', score: 3, issues: [], unsupported: ['A uses mcp:// URIs'] } as never })
    const m = wf.createMission({ objective: 'Research A thoroughly please', origin: 'user' })
    await drain()
    const v = wf.missionView(m.id)
    expect(v.mission.status).toBe('completed')
    const review = log.find((x) => x.system.includes('reviewing another agent'))!
    expect(review.prompt).toMatch(/What the agent actually read/)
    expect(review.prompt).toMatch(/https:\/\/example\.com\/source/) // the web_search result text
    expect(review.system).toMatch(/never dispute a factual claim from your own memory/)
    const t1 = v.tasks.find((x) => x.key === 't1')!
    expect(t1.review!.issues).toContain('Not found in the sources read: A uses mcp:// URIs')
    const synth = log.find((x) => x.prompt.includes('# Your task (synthesis)'))!
    expect(synth.prompt).toMatch(/Verified by JARVIS: 1 cited source\(s\) were retrieved and read/)
    expect(synth.prompt).toMatch(/open issues: Not found in the sources read: A uses mcp:\/\/ URIs/)
    expect(synth.system).toMatch(/do not say sources were not fetched/)
  })
})
