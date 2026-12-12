// SELF-IMPROVEMENT INTELLIGENCE as a registered module: the orchestrator that owns the store, governance,
// telemetry, the Evolution engine and Human Development; its background jobs ("improvement" kind) and RPC
// handlers. A failure here is contained: SII errors are caught and logged, never thrown into the core app.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { BranchDetail, BranchId, BranchSummary } from '@shared/branches'
import { BRANCH_IDS } from '@shared/branches'
import type { MainEvent } from '@shared/types'
import type { Overview, ProposalStatus } from '@shared/sii'
import { PROPOSAL_STATUSES } from '@shared/sii'
import type { JobEngine } from '../jobs/engine'
import type { LLMProvider } from '../llm/provider'
import type { MemoryService } from '../memory/service'
import type { PerformanceService } from '../performance/service'
import type { EngineeringService } from '../engineering/service'
import type { AppModule } from '../modules/types'
import { ALREADY_USED, Evolution } from './evolution'
import { Governance } from './governance'
import { HumanDevelopment } from './human'
import { SiiStore } from './store'
import { collect, costOf, instrumentProvider, llmStats } from './telemetry'

export interface SiiHost {
  db: Database.Database
  jobs: JobEngine
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  notify: (title: string, body: string, level?: 'info' | 'warn' | 'error') => void
  branches: () => Promise<BranchSummary[]>
  branchDetail: (id: BranchId) => Promise<BranchDetail>
  /** The raw provider (SII wraps it for measurement) and one for another model (nothing saved). */
  rawProvider: () => LLMProvider
  providerFor: (model: string) => LLMProvider
  currentModel: () => { provider: string; model: string }
  setModel: (model: string) => void
  aiReady: () => boolean
  memory: MemoryService
  memoryList: () => import('@shared/types').Memory[]
  perf: PerformanceService
  engineering: () => EngineeringService | null
  tavily: () => ((q: string) => Promise<{ title: string; url: string; content: string; published: string | null }[]>) | null
  systemSamples: (sinceMs: number) => { at: number; cpu: number; mem: number }[]
  appMetrics: () => { cpu: number | null; memMb: number } | null
  locked: () => boolean
}

const DAY = 86_400_000
const id = z.string().regex(/^IMP-\d{4,}$/)
const criterion = z.object({ metric: z.string().min(1).max(80), op: z.enum(['<=', '>=', '<', '>']), target: z.number(), relative: z.boolean().optional(), describe: z.string().min(1).max(200) })

export function createSiiModule(h: SiiHost) {
  const changed = () => h.emit({ type: 'data-changed', entity: 'evolution' })
  const store = new SiiStore(h.db)
  const gov = new Governance(store, { changed, notify: (t, b, l) => store.settings().notify.approvals && h.notify(t, b, l) })
  const record = (ms: number, d: import('./telemetry').CallDetail) => {
    try {
      store.metric('llm.call', Math.round(ms), 'ms', d as unknown as Record<string, unknown>)
    } catch {
      /* measurement must never break a reply */
    }
  }
  const instrument = (p: LLMProvider) => instrumentProvider(p, record)
  // Memory recall timing (wraps the existing recall; behaviour unchanged).
  const recall = h.memory.recall.bind(h.memory)
  h.memory.recall = (async (q: string, o?: Parameters<MemoryService['recall']>[1]) => {
    const t0 = performance.now()
    const r = await recall(q, o)
    try {
      store.metric('memory.recall', Math.round(performance.now() - t0), 'ms')
    } catch {
      /* ignore */
    }
    return r
  }) as MemoryService['recall']

  const evolution = new Evolution({
    store,
    gov,
    branches: h.branches,
    branchDetail: h.branchDetail,
    provider: () => instrument(h.rawProvider()),
    providerFor: h.providerFor,
    currentModel: h.currentModel,
    listModels: () => h.rawProvider().listModels(),
    setModel: h.setModel,
    aiReady: h.aiReady,
    memories: () => h.memoryList().map((m) => ({ id: m.id, content: m.content, sensitive: m.sensitive, status: m.status })),
    recall: async (q) => (await h.memory.recall(q, { limit: 5, episodes: 0, touch: false })).memories.map((m) => m.id),
    eng: (() => {
      const e = () => h.engineering()
      return {
        projects: () => e()?.projects() ?? [],
        task: (tid: number) => e()?.task(tid) ?? null,
        createTask: (pid: number, kind: Parameters<EngineeringService['createTask']>[1], objective: string, input: Record<string, unknown>) => {
          const svc = e()
          if (!svc) throw new Error('Software Engineering Intelligence is not available.')
          return svc.createTask(pid, kind, objective, input, 'jarvis')
        }
      }
    })(),
    search: () => h.tavily(),
    notify: (t, b, l) => h.notify(t, b, l),
    changed,
    log: h.log,
    enqueue: (title, payload) => h.jobs.create({ kind: 'improvement', title, objective: title, payload, priority: 3, origin: 'system' }).id
  })

  const human = new HumanDevelopment({ db: h.db, store, perf: h.perf, provider: () => instrument(h.rawProvider()), aiReady: h.aiReady, spend: (n) => evolution.spend(n), changed })

  /** Guard: SII problems are reported, never allowed to break the caller (jobs, startup). */
  const safe = async <T,>(what: string, fn: () => Promise<T>): Promise<T | string> => {
    try {
      return await fn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      h.log(`sii ${what}: ${msg}`)
      return `Skipped: ${msg}`
    }
  }

  const monitor = async (): Promise<string> => {
    gov.authorize('monitor', 'system', { target: 'telemetry' })
    const since = store.kv('lastMonitor') ?? new Date(Date.now() - 60 * 60_000).toISOString()
    const keys = collect(store, { db: h.db, systemSamples: h.systemSamples, appMetrics: h.appMetrics }, since)
    store.setKv('lastMonitor', new Date().toISOString())
    await evolution.sync().catch((e) => h.log('sii sync failed', e))
    await evolution.verifyDeployed().catch((e) => h.log('sii verify failed', e))
    store.pruneMetrics(180)
    changed()
    return `Recorded ${keys.length} measurement(s).`
  }

  const schedules = () => {
    const s = store.settings()
    const on = s.governance.enabled && !s.governance.paused
    const auto = on && s.governance.autonomous
    const ensure = (key: string, title: string, recur: string, op: string, enabled: boolean) => {
      try {
        h.jobs.ensure(key, { kind: 'improvement', title, objective: title, recur, payload: { op }, priority: 5 }, enabled)
      } catch (e) {
        h.log(`sii schedule ${key} failed`, e)
      }
    }
    ensure('sii:monitor', 'Self-Improvement: monitoring', `every:${Math.max(5, Math.min(720, s.monitorEveryMin))}m`, 'monitor', on)
    ensure('sii:daily-analysis', 'Self-Improvement: daily opportunity analysis', 'daily@09:15', 'analyze', auto)
    ensure('sii:research', 'Self-Improvement: technology discovery', `every:${Math.max(1, Math.min(60, s.researchEveryDays))}d`, 'research', auto)
    ensure('sii:weekly-report', 'Self-Improvement: weekly evolution report', 'weekly:mon@08:30', 'weekly-report', auto)
    ensure('sii:hd-weekly', 'Human Development: weekly review', 'weekly:sun@18:00', 'hd-review', on && s.human.enabled && s.human.weeklyReview)
    ensure('sii:monthly-architecture', 'Self-Improvement: monthly architecture review', 'monthly:1@09:00', 'architecture', auto)
  }

  const weeklyReport = async (): Promise<string> => {
    gov.authorize('report', 'jarvis', { target: 'weekly report' })
    const since = new Date(Date.now() - 7 * DAY).toISOString()
    const hist = store.historyRows({ domain: 'evolution', limit: 500 }).filter((x) => x.at >= since)
    const llm = llmStats(store, since)
    const count = (k: string) => hist.filter((x) => x.kind === k).length
    const body = `${count('opportunity')} opportunities identified · ${count('approved')} approved · ${count('experimenting')} experiments · ${count('deployed')} deployed · ${count('verified')} verified · ${count('failed')} failed · ${count('rolled_back')} rolled back. Model calls: ${llm.calls} (${llm.errors} errors${llm.p50 !== null ? `, median ${(llm.p50 / 1000).toFixed(1)} s` : ''}).`
    store.history('evolution', 'report', 'Weekly evolution report', body, null)
    if (store.settings().notify.reports) h.notify('Weekly evolution report', body)
    return body
  }

  const architectureReview = async (): Promise<string> => {
    gov.authorize('analyze', 'jarvis', { target: 'architecture review' })
    const repo = evolution.repo()
    const eng = h.engineering()
    if (!repo || !eng) return 'Skipped: connect the JARVIS repository (Evolution Centre → Settings) for architecture reviews.'
    const t = eng.createTask(repo.id, 'analyze', 'Monthly architecture review for Self-Improvement Intelligence', {}, 'jarvis')
    store.history('evolution', 'report', 'Monthly architecture review started', `Engineering task #${t.id} analyses ${repo.name}`, null)
    return `Architecture analysis started (Engineering task #${t.id}).`
  }

  const run = async (op: string, payload: Record<string, unknown>, signal: AbortSignal): Promise<string> => {
    if (h.locked()) return 'Signed out; skipped.'
    switch (op) {
      case 'monitor':
        return String(await safe('monitor', monitor))
      case 'analyze':
        return String(await safe('analysis', async () => {
          await evolution.assessAll('jarvis')
          const r = await evolution.analyze('jarvis')
          return `${r.created.length} new proposal(s), ${r.refreshed} refreshed.`
        }))
      case 'research':
        return String(await safe('research', async () => `${await evolution.research('jarvis')} new discover(ies).`))
      case 'weekly-report':
        return String(await safe('weekly report', weeklyReport))
      case 'hd-review':
        return String(await safe('weekly review', async () => {
          const n = await human.generateInsights()
          const r = human.weeklyReview()
          if (store.settings().notify.insights && n) h.notify('Development insights', `${n} new insight(s). ${r.summary}`.slice(0, 220))
          return r.summary
        }))
      case 'architecture':
        return String(await safe('architecture review', architectureReview))
      case 'experiment':
        // Experiments report real failures (the job shows failed) — they are not "skipped".
        return evolution.runExperiment(Number(payload.experimentId), signal)
      default:
        return `Unknown operation ${op}.`
    }
  }

  const overview = async (): Promise<Overview> => {
    await evolution.sync().catch(() => undefined)
    const s = store.settings()
    const since = new Date(Date.now() - 7 * DAY).toISOString()
    const llm = llmStats(store, since)
    const last = (k: string) => store.metrics(k, new Date(Date.now() - DAY).toISOString()).at(-1) ?? null
    const props = store.proposals()
    const goals = h.perf.goals()
    const hdSkills = human.skills()
    return {
      activity: evolution.currentActivity(),
      settings: s,
      counts: {
        proposalsActive: props.filter((p) => !['rejected', 'archived', 'verified', 'rolled_back'].includes(p.status)).length,
        approvalsPending: store.approvals({ status: 'pending' }).length,
        experimentsRunning: store.experiments().filter((e) => e.status === 'running' || e.status === 'queued').length,
        verified: props.filter((p) => p.status === 'verified').length,
        discoveries: store.discoveries().filter((d) => d.status === 'new').length,
        capabilities: BRANCH_IDS.length,
        assessed: store.capabilities().filter((c) => c.assessment).length
      },
      llm: llm.calls ? { calls: llm.calls, errors: llm.errors, p50: llm.p50, p95: llm.p95, inputTokens: llm.inputTokens, outputTokens: llm.outputTokens, costUsd: costOf(llm, s.prices), since } : null,
      system: { cpu: last('system.cpu')?.value ?? null, mem: last('system.mem')?.value ?? null, appCpu: last('app.cpu')?.value ?? null, appMemMb: last('app.mem')?.value ?? null, at: last('system.cpu')?.at ?? last('app.mem')?.at ?? null },
      recentImprovements: props.filter((p) => p.status === 'verified').slice(0, 5).map((p) => ({ id: p.id, title: p.title, at: p.updatedAt })),
      topProposals: props.filter((p) => ['proposed', 'awaiting_approval', 'approved', 'experimenting', 'testing', 'ready_for_deployment', 'deployed'].includes(p.status)).slice(0, 6),
      human: { goals: goals.length, activeGoals: goals.filter((g) => g.status === 'active' || g.status === 'at_risk').length, skills: hdSkills.length, openInsights: human.insights('open').length, lastReview: human.reviews()[0]?.createdAt ?? null },
      lastMonitor: store.kv('lastMonitor'),
      lastAnalysis: store.kv('lastAnalysis')
    }
  }

  const series = (keys: string[], days: number) => {
    const since = new Date(Date.now() - Math.max(1, Math.min(180, days)) * DAY).toISOString()
    return keys.slice(0, 12).map((k) => {
      const rows = store.metrics(k, since)
      return { key: k, unit: (store.db.prepare('SELECT unit FROM sii_metrics WHERE key = ? ORDER BY id DESC LIMIT 1').get(k) as { unit: string } | undefined)?.unit ?? '', points: rows.map((r) => ({ at: r.at, value: r.value })) }
    })
  }

  const handlers = () => ({
    // ---------------- Evolution
    'sii.overview': () => overview(),
    'sii.updateSettings': (patch: unknown) => {
      const p = z
        .object({
          governance: z.object({ enabled: z.boolean(), paused: z.boolean(), autonomous: z.boolean(), level1Autonomous: z.boolean() }).partial().optional(),
          monitorEveryMin: z.number().int().min(5).max(720).optional(),
          researchEveryDays: z.number().int().min(1).max(60).optional(),
          researchTopics: z.array(z.string().min(2).max(120)).max(10).optional(),
          notify: z.object({ approvals: z.boolean(), reports: z.boolean(), insights: z.boolean() }).partial().optional(),
          budgets: z.object({ maxAiCallsPerDay: z.number().int().min(0).max(500), maxResearchQueriesPerRun: z.number().int().min(1).max(10), maxBenchmarkCalls: z.number().int().min(12).max(120) }).partial().optional(),
          latencyTargetMs: z.number().int().min(500).max(120000).optional(),
          prices: z.record(z.string().max(120), z.object({ input: z.number().min(0), output: z.number().min(0) }).nullable()).optional(),
          repoProjectId: z.number().int().positive().nullable().optional(),
          human: z.object({ enabled: z.boolean(), weeklyReview: z.boolean(), aiSuggestions: z.boolean() }).partial().optional(),
          scoring: z.object({ minSamples: z.number().int().min(1).max(1000), minCriteria: z.number().int().min(1).max(4), latencyGoodMs: z.number().int().min(100), latencyBadMs: z.number().int().min(200), weights: z.object({ availability: z.number().min(0).max(1), reliability: z.number().min(0).max(1), latency: z.number().min(0).max(1), benchmark: z.number().min(0).max(1) }).partial() }).partial().optional()
        })
        .parse(patch)
      const next = gov.updateSettings(p as never, 'user')
      schedules()
      return next
    },
    'sii.capabilities': () => evolution.capabilities(),
    'sii.capabilityHistory': (cid: unknown) => store.assessmentHistory(z.enum(BRANCH_IDS).parse(cid)),
    'sii.assess': () => evolution.assessAll('user'),
    'sii.analyze': async () => {
      await evolution.assessAll('user')
      const r = await evolution.analyze('user')
      return { created: r.created.length, refreshed: r.refreshed }
    },
    'sii.monitor': () => monitor(),
    'sii.proposals': (status?: unknown) => store.proposals({ status: status ? z.array(z.enum(PROPOSAL_STATUSES)).parse(status) as ProposalStatus[] : undefined }),
    'sii.trace': (pid: unknown) => evolution.trace(id.parse(pid)),
    'sii.propose': (input: unknown) => evolution.propose(z.object({ title: z.string().min(3).max(200), description: z.string().min(3).max(4000), kind: z.enum(['investigate', 'code', 'model', 'config', 'research']), level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]), capabilityId: z.enum(BRANCH_IDS).nullable().optional(), successCriteria: z.array(criterion).max(8).optional() }).parse(input), 'user'),
    'sii.submit': (pid: unknown) => evolution.submit(id.parse(pid), 'user'),
    'sii.reject': (pid: unknown, note?: unknown) => evolution.reject(id.parse(pid), 'user', z.string().max(500).optional().parse(note) ?? ''),
    'sii.archive': (pid: unknown) => evolution.archive(id.parse(pid), 'user'),
    'sii.reopen': (pid: unknown) => evolution.reopen(id.parse(pid), 'user'),
    'sii.approvals': (status?: unknown) => store.approvals({ status: z.enum(['pending', 'decided']).optional().parse(status) }),
    'sii.decide': (aid: unknown, decision: unknown, note?: unknown) => evolution.decideApproval(z.number().int().positive().parse(aid), z.enum(['approve', 'reject']).parse(decision), z.string().max(500).nullable().optional().parse(note) ?? null, 'user'),
    'sii.experiments': () => store.experiments().map((e) => ({ ...e, results: store.results(e.id) })),
    'sii.startExperiment': (pid: unknown, o?: unknown) => evolution.startExperiment(id.parse(pid), 'user', z.object({ candidateModel: z.string().min(1).max(120).optional() }).optional().parse(o) ?? {}),
    'sii.models': async () => ({ current: h.currentModel(), models: await h.rawProvider().listModels().catch(() => [] as string[]) }),
    'sii.deploy': (pid: unknown) => evolution.deploy(id.parse(pid), 'user', null),
    'sii.verify': (pid: unknown) => evolution.verify(id.parse(pid), 'user'),
    'sii.requestRollback': (pid: unknown) => {
      const p = store.proposal(id.parse(pid))
      if (!p) throw new Error('Proposal not found.')
      if (!p.deployment) return evolution.rollback(p.id, 'user', null) // nothing deployed: discard (Level 1)
      return gov.request(p.id, 'rollback', `Roll back ${p.id}: ${p.title}`, `You asked to undo: ${p.deployment.what}.`, 'user')
    },
    'sii.devTasks': () => store.devTasks(),
    'sii.metrics': (keys: unknown, days: unknown) => series(z.array(z.string().max(80)).max(12).parse(keys), z.number().int().min(1).max(180).parse(days)),
    'sii.metricKeys': () => store.metricKeys(),
    'sii.llm': (days: unknown) => {
      const since = new Date(Date.now() - z.number().int().min(1).max(180).parse(days) * DAY).toISOString()
      const s = llmStats(store, since)
      return { ...s, costUsd: costOf(s, store.settings().prices) }
    },
    'sii.research': async (topics?: unknown) => evolution.research('user', z.array(z.string().min(2).max(120)).max(5).optional().parse(topics)),
    'sii.discoveries': () => store.discoveries(),
    'sii.discoveryStatus': (did: unknown, status: unknown) => store.setDiscoveryStatus(z.number().int().positive().parse(did), z.enum(['new', 'dismissed']).parse(status)),
    'sii.proposeFromDiscovery': (did: unknown) => evolution.proposeFromDiscovery(z.number().int().positive().parse(did), 'user'),
    'sii.history': (domain?: unknown) => store.historyRows({ domain: z.enum(['evolution', 'human']).optional().parse(domain) }),
    'sii.audit': () => store.auditLog(300),
    'sii.repoProjects': () => (h.engineering()?.projects() ?? []).map((p) => ({ id: p.id, name: p.name, root: p.root, analyzedAt: p.analyzedAt })),
    'sii.export': () => ({ exportedAt: new Date().toISOString(), settings: store.settings(), proposals: store.proposals(), experiments: store.experiments().map((e) => ({ ...e, results: store.results(e.id) })), approvals: store.approvals(), capabilities: store.capabilities(), discoveries: store.discoveries(), history: store.historyRows({ limit: 5000 }), audit: store.auditLog(5000) }),
    // ---------------- Human Development
    'hd.profile': () => human.profile(),
    'hd.saveProfile': (p: unknown) => human.saveProfile(z.object({ objectives: z.array(z.string().max(200)).max(50), interests: z.array(z.string().max(200)).max(50), learningPreferences: z.string().max(2000), weeklyHours: z.number().min(0).max(100).nullable(), priorities: z.array(z.string().max(200)).max(50) }).partial().parse(p)),
    'hd.domains': () => human.domains(),
    'hd.addDomain': (name: unknown) => human.addDomain(z.string().min(1).max(80).parse(name)),
    'hd.setDomainActive': (did: unknown, on: unknown) => human.setDomainActive(z.number().int().positive().parse(did), z.boolean().parse(on)),
    'hd.deleteDomain': (did: unknown) => human.deleteDomain(z.number().int().positive().parse(did)),
    'hd.skills': () => human.skills(),
    'hd.addSkill': (i: unknown) => human.addSkill(z.object({ domainId: z.number().int().positive(), name: z.string().min(1).max(120), description: z.string().max(2000).optional(), targetLevel: z.number().int().min(1).max(5).optional() }).parse(i)),
    'hd.updateSkill': (sid: unknown, p: unknown) => human.updateSkill(z.number().int().positive().parse(sid), z.object({ name: z.string().max(120), description: z.string().max(2000), targetLevel: z.number().int().min(1).max(5), status: z.enum(['active', 'paused', 'achieved', 'archived']), domainId: z.number().int().positive() }).partial().parse(p)),
    'hd.deleteSkill': (sid: unknown) => human.deleteSkill(z.number().int().positive().parse(sid)),
    'hd.assessments': (sid?: unknown) => human.assessments(z.number().int().positive().optional().parse(sid)),
    'hd.assess': (sid: unknown, a: unknown) => human.assess(z.number().int().positive().parse(sid), z.object({ kind: z.enum(['baseline', 'self', 'demonstrated']), level: z.number().int().min(1).max(5), evidence: z.string().max(4000).optional() }).parse(a), 'user'),
    'hd.exercises': (sid?: unknown) => human.exercises(z.number().int().positive().optional().parse(sid)),
    'hd.addExercise': (sid: unknown, prompt: unknown) => human.addExercise(z.number().int().positive().parse(sid), z.string().min(3).max(4000).parse(prompt), 'user'),
    'hd.suggestExercise': (sid: unknown) => human.suggestExercise(z.number().int().positive().parse(sid)),
    'hd.submitExercise': (eid: unknown, text: unknown) => human.submitExercise(z.number().int().positive().parse(eid), z.string().min(1).max(20000).parse(text)),
    'hd.evaluateExercise': (eid: unknown) => human.evaluateExercise(z.number().int().positive().parse(eid)),
    'hd.goals': () => human.goals(),
    'hd.createGoal': (i: unknown) => human.createGoal(z.object({ name: z.string().min(1).max(200), description: z.string().max(4000).optional(), category: z.string().max(80).nullable().optional(), targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), priority: z.enum(['low', 'medium', 'high', 'critical']).optional(), skillIds: z.array(z.number().int().positive()).max(20).optional(), domainId: z.number().int().positive().nullable().optional() }).parse(i)),
    'hd.linkGoal': (gid: unknown, skillIds: unknown, domainId: unknown) => human.link(z.number().int().positive().parse(gid), z.array(z.number().int().positive()).max(20).parse(skillIds), z.number().int().positive().nullable().parse(domainId), null),
    'hd.suggestMilestones': (gid: unknown) => human.suggestMilestones(z.number().int().positive().parse(gid)),
    'hd.plans': () => human.plans(),
    'hd.createPlan': (i: unknown) => human.createPlan(z.object({ objective: z.string().min(3).max(500), domainId: z.number().int().positive().nullable().optional(), skillId: z.number().int().positive().nullable().optional(), targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), ai: z.boolean().optional(), steps: z.array(z.object({ title: z.string().min(1).max(200), kind: z.enum(['learn', 'practice', 'assess', 'milestone']), resource: z.string().max(300).nullable(), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() })).max(20).optional() }).parse(i)),
    'hd.setStep': (pid: unknown, idx: unknown, done: unknown) => human.setStep(z.number().int().positive().parse(pid), z.number().int().min(0).parse(idx), z.boolean().parse(done)),
    'hd.adaptPlan': (pid: unknown) => human.adaptPlan(z.number().int().positive().parse(pid)),
    'hd.archivePlan': (pid: unknown) => human.archivePlan(z.number().int().positive().parse(pid)),
    'hd.insights': (status?: unknown) => human.insights(z.enum(['open', 'dismissed', 'challenged', 'all']).optional().parse(status) ?? 'open'),
    'hd.generateInsights': () => human.generateInsights(),
    'hd.setInsight': (iid: unknown, status: unknown, note?: unknown) => human.setInsight(z.number().int().positive().parse(iid), z.enum(['open', 'dismissed', 'challenged']).parse(status), z.string().max(1000).optional().parse(note)),
    'hd.reviews': () => human.reviews(),
    'hd.weeklyReview': () => human.weeklyReview(),
    'hd.export': () => human.exportAll(),
    'hd.deleteAll': () => human.deleteAll()
  })

  const module: AppModule & { handlers: typeof handlers; instrument: typeof instrument; store: SiiStore; evolution: Evolution; human: HumanDevelopment; gov: Governance; branchInfo: () => ReturnType<typeof branchInfo> } = {
    id: 'sii',
    handlers,
    runners: {
      improvement: async (job, ctx) => ({ result: await run(String(job.payload.op), job.payload, ctx.signal), verified: true })
    },
    briefing: () => {
      try {
        const n = store.approvals({ status: 'pending' }).length
        return n ? [{ level: 'warn' as const, text: `Self-Improvement: ${n} approval(s) waiting in Evolution Centre.` }] : []
      } catch {
        return []
      }
    },
    afterStart: () => {
      try {
        evolution.seedCapabilities()
        human.domains()
        // Discoveries of technology JARVIS is already built on are noise (recorded before that filter).
        for (const d of store.discoveries()) if (d.status === 'new' && ALREADY_USED.test(d.title.trim())) store.setDiscoveryStatus(d.id, 'dismissed')
        schedules()
        // First run: assess and look for weaknesses soon, instead of waiting for tomorrow's 09:15 pass.
        const g = store.settings().governance
        if (!store.kv('lastAnalysis') && !store.kv('firstAnalysisQueued') && g.enabled && g.autonomous && !g.paused) {
          store.setKv('firstAnalysisQueued', new Date().toISOString())
          h.jobs.create({ kind: 'improvement', title: 'Self-Improvement: first assessment', objective: 'Assess every capability and look for weaknesses', payload: { op: 'analyze' }, priority: 5, origin: 'system', runAt: new Date(Date.now() + 3 * 60_000) })
        }
      } catch (e) {
        h.log('sii start-up failed', e)
      }
    },
    instrument,
    store,
    evolution,
    human,
    gov,
    branchInfo: () => branchInfo()
  }
  const branchInfo = () => {
    const s = store.settings().governance
    const err = store.kv('lastError')
    return {
      enabled: s.enabled,
      paused: s.paused,
      autonomous: s.autonomous,
      proposals: store.proposals().filter((p) => !['rejected', 'archived', 'verified', 'rolled_back'].includes(p.status)).length,
      pending: store.approvals({ status: 'pending' }).length,
      experiments: store.experiments().filter((e) => e.status === 'running' || e.status === 'queued').length,
      lastMonitor: store.kv('lastMonitor'),
      lastAnalysis: store.kv('lastAnalysis'),
      busy: evolution.currentActivity().state === 'analyzing' || evolution.currentActivity().state === 'researching',
      lastError: err && Date.now() - Date.parse((JSON.parse(err) as { at: string }).at) < DAY ? (JSON.parse(err) as { message: string }).message : null
    }
  }
  return module
}

export type SiiModule = ReturnType<typeof createSiiModule>
