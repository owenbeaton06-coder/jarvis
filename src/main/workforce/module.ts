// AGENT WORKFORCE as a registered module: the orchestration service, its job runner ("mission" jobs:
// planning, tasks, schedules, analysis — durable, leased, retried and recovered by the job engine), the
// wf.* handlers Mission Control uses, start-up reconciliation and a briefing line. Agents execute tools
// only through the central registry; approvals are decided only by the user (wf.decide).
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { MainEvent } from '@shared/types'
import type { ActionLevel, ModelTier, ProviderModels } from '@shared/workforce'
import { actionLevel, MESSAGE_TYPES, WORKFORCE_EVENTS } from '@shared/workforce'
import type { JobEngine } from '../jobs/engine'
import type { LLMProvider } from '../llm/provider'
import type { AppModule } from '../modules/types'
import type { Repos } from '../db'
import { toSpec, type ToolRegistry } from '../tools/registry'
import { WorkforceService } from './service'
import type { Worker } from 'node:worker_threads'
import type { ParallelView } from '@shared/parallel'
import { MAX_ATTACHMENT, MAX_ITEMS } from '@shared/parallel'
import { crunch } from './crunch'
import { CrunchPool } from './crunchPool'
import type { Load } from './governor'
import { parallelView, taskLog } from './parallel'

export interface WorkforceHost {
  db: Database.Database
  repos: Repos
  jobs: JobEngine
  registry: ToolRegistry
  central: (name: string) => string | null
  providerFor: (model: string) => LLMProvider
  providerModels: () => ProviderModels
  aiReady: () => { ok: true } | { ok: false; reason: string }
  knowledge?: (query: string, branch: string, max?: number) => Promise<string[]>
  remember?: (text: string) => Promise<number | null>
  propose?: (p: { title: string; description: string; kind: 'investigate' | 'config' | 'research'; level: 0 | 1 | 2 | 3 }) => string | null
  notify?: (title: string, body: string, level: 'info' | 'warn') => void
  /** How busy this Mac is right now. */
  load?: () => Promise<Load>
  /** Makes a worker thread for table arithmetic. Without it the arithmetic runs in this thread. */
  crunchWorker?: () => Worker
  processes?: () => Promise<ParallelView['processes']>
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
}

const id = z.string().min(1).max(120)
const level = z.enum(['independent', 'supervised', 'restricted'])
const tier = z.enum(['light', 'standard', 'deep'])

export function createWorkforceModule(h: WorkforceHost) {
  // One conversation holds the context of every workforce tool call (tools need one); agent transcripts
  // themselves are not stored — only their results, evidence, messages and the activity log.
  const conversation = (): number => {
    const k = (h.db.prepare("SELECT value FROM wf_kv WHERE key = 'conversationId'").get() as { value: string } | undefined)?.value
    if (k && h.repos.conversations.get(Number(k))) return Number(k)
    const c = h.repos.conversations.create('Agent Workforce', { origin: 'agent' }).id
    h.db.prepare("INSERT INTO wf_kv (key, value) VALUES ('conversationId', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(c))
    return c
  }
  const pool = h.crunchWorker ? new CrunchPool(h.crunchWorker) : null
  const wf = new WorkforceService({
    db: h.db,
    jobs: {
      create: (n) => h.jobs.create(n),
      cancel: (jid, reason) => h.jobs.cancel(jid, reason),
      ensure: (key, n, enabled) => h.jobs.ensure(key, n, enabled),
      status: (jid) => h.repos.jobs.get(jid)?.status ?? null,
      paused: () => h.jobs.status().paused,
      tick: () => void h.jobs.tick()
    },
    tools: {
      facts: (name) => {
        const t = h.registry.get(name)
        return t ? { name: t.name, risk: t.risk, category: t.category ?? 'system', description: t.description } : undefined
      },
      spec: (name) => {
        const t = h.registry.get(name)
        return t ? toSpec(t) : null
      },
      validate: (name, input) => {
        const t = h.registry.get(name)
        if (!t) return 'unknown tool'
        const p = t.schema.safeParse(input)
        return p.success ? null : p.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')
      },
      execute: async (name, input, signal) => {
        const r = await h.registry.execute(name, input, { conversationId: conversation(), signal })
        return { content: r.content, isError: r.isError, status: r.status }
      }
    },
    central: h.central,
    providerFor: h.providerFor,
    providerModels: h.providerModels,
    aiReady: h.aiReady,
    knowledge: h.knowledge,
    remember: h.remember,
    load: h.load,
    crunch: (job) => (pool ? pool.run(job) : Promise.resolve().then(() => crunch(job))),
    propose: h.propose,
    notify: h.notify,
    emit: h.emit,
    log: h.log
  })

  const handlers = () => ({
    'wf.overview': () => wf.overview(),
    'wf.department': (d: string) => wf.departmentView(id.parse(d)),
    'wf.agents': (o?: { departmentId?: string; includeArchived?: boolean; templates?: boolean }) => wf.store.agents({ departmentId: o?.departmentId, includeArchived: !!o?.includeArchived, templates: o?.templates }).map((a) => wf.agentView(a)),
    'wf.agent': (a: string) => wf.agentProfile(id.parse(a)),
    'wf.updateAgent': (a: string, patch: unknown) =>
      wf.updateAgent(
        id.parse(a),
        z
          .object({ name: z.string().min(2).max(80), role: z.string().min(2).max(120), specialization: z.string().max(300), objective: z.string().max(500), instructions: z.string().min(10).max(4000), capabilities: z.array(z.string().min(1).max(60)).max(12), tools: z.array(z.string().min(1).max(80)).max(40), maxLevel: level, modelTier: tier, memory: z.object({ agent: z.boolean(), department: z.boolean(), global: z.boolean() }), supervisorId: z.string().max(120).nullable(), departmentId: z.string().max(40) })
          .partial()
          .parse(patch) as Parameters<WorkforceService['updateAgent']>[1],
        'user'
      ),
    'wf.createAgent': (o: unknown) => wf.createAgent(z.object({ name: z.string().min(2).max(80), departmentId: z.string().min(1).max(40), role: z.string().min(2).max(120), specialization: z.string().max(300), capabilities: z.array(z.string().min(1).max(60)).max(12), tools: z.array(z.string().min(1).max(80)).max(40), maxLevel: level, modelTier: tier }).parse(o) as { name: string; departmentId: string; role: string; specialization: string; capabilities: string[]; tools: string[]; maxLevel: ActionLevel; modelTier: ModelTier }, 'user'),
    'wf.agentLifecycle': (a: string, action: string) => wf.agentLifecycle(id.parse(a), z.enum(['archive', 'restore', 'promote', 'template']).parse(action)),
    'wf.saveDepartment': (o: unknown) => wf.saveDepartment(z.object({ id: z.string().max(40).optional(), name: z.string().min(2).max(80), objective: z.string().min(5).max(600), kgBranch: z.enum(['intelligence', 'engineering', 'finance', 'strategy', 'performance', 'science', 'documents', 'evolution']).optional(), directorId: z.string().max(120).nullable().optional(), status: z.enum(['active', 'archived']).optional() }).parse(o), 'user'),
    'wf.missions': (o?: { status?: string[] }) => wf.store.missions({ status: o?.status, limit: 200 }).map((m) => ({ ...m, progress: wf.missionView(m.id).progress })),
    'wf.mission': (m: string) => wf.missionView(id.parse(m)),
    'wf.createMission': (o: unknown) => {
      const p = z.object({ objective: z.string().min(8).max(6000), title: z.string().max(120).optional(), priority: z.number().int().min(1).max(5).optional(), budgetTokens: z.number().int().min(10_000).max(5_000_000).optional(), budgetUsd: z.number().positive().max(1000).nullable().optional(), deadline: z.string().max(40).nullable().optional() }).parse(o)
      return wf.createMission({ ...p, origin: 'user' })
    },
    'wf.createGroup': (o: unknown) => {
      const p = z.object({
        items: z.array(z.object({ text: z.string().trim().min(5).max(4000), agentId: z.string().max(120).nullish(), priority: z.number().int().min(1).max(5).nullish(), deadline: z.string().max(40).refine((x) => Number.isFinite(Date.parse(x))).nullish(), after: z.array(z.number().int().min(0).max(MAX_ITEMS)).max(MAX_ITEMS).optional(), lock: z.string().trim().max(40).nullish(), attachment: z.object({ name: z.string().max(160), text: z.string().min(1).max(MAX_ATTACHMENT) }).nullish() })).min(1).max(MAX_ITEMS),
        title: z.string().max(120).optional(), breakdown: z.boolean().optional(), priority: z.number().int().min(1).max(5).optional(), deadline: z.string().max(40).refine((x) => Number.isFinite(Date.parse(x))).nullish(), maxParallel: z.number().int().min(1).max(10).nullish()
      }).parse(o)
      return wf.createGroup({ ...p, origin: 'user' })
    },
    'wf.parallel': () => parallelView(wf, h.processes),
    'wf.taskLog': (t: string) => taskLog(wf, id.parse(t), (j) => h.repos.jobs.events(j).slice(-60).map((e) => ({ at: e.at, message: e.message }))),
    'wf.missionControl': (m: string, action: string) => {
      const a = z.enum(['pause', 'resume', 'cancel', 'retry', 'approve']).parse(action)
      const mid = id.parse(m)
      return a === 'pause' ? wf.pause(mid) : a === 'resume' ? wf.resume(mid) : a === 'cancel' ? wf.cancel(mid) : a === 'retry' ? wf.retry(mid) : wf.approveMission(mid)
    },
    'wf.updateMission': (m: string, patch: unknown) => wf.updateMission(id.parse(m), z.object({ priority: z.number().int().min(1).max(5), budgetTokens: z.number().int().min(10_000).max(5_000_000), budgetUsd: z.number().positive().max(1000).nullable(), deadline: z.string().max(40).nullable(), title: z.string().min(2).max(120) }).partial().parse(patch)),
    'wf.updateTask': (t: string, patch: unknown) => wf.updateTask(id.parse(t), z.object({ agentId: z.string().max(120), priority: z.number().int().min(1).max(5), objective: z.string().min(5).max(4000), title: z.string().min(2).max(200), deadline: z.string().max(40).refine((x) => Number.isFinite(Date.parse(x))).nullable(), action: z.enum(['pause', 'resume', 'cancel', 'retry', 'skip']) }).partial().parse(patch)),
    'wf.addTask': (m: string, o: unknown) => wf.addTask(id.parse(m), z.object({ title: z.string().min(3).max(200), objective: z.string().min(10).max(4000), agentId: z.string().max(120), dependsOn: z.array(z.string().max(40)).max(20).optional() }).parse(o)),
    'wf.approvals': (o?: { status?: string[] }) => wf.store.approvals({ status: o?.status ?? ['pending'], limit: 200 }).map((a) => ({ ...a, agentName: wf.store.nameOf(a.agentId), missionTitle: a.missionId ? (wf.store.mission(a.missionId)?.title ?? '') : '', toolDescription: h.registry.get(a.tool)?.description.split('.')[0] ?? '' })),
    'wf.decide': (a: string, approve: boolean) => wf.decide(id.parse(a), z.boolean().parse(approve)),
    'wf.cancelApproval': (a: string) => wf.cancelApproval(id.parse(a)),
    'wf.collaboration': (o?: { types?: string[]; missionId?: string; limit?: number }) => wf.collaboration({ types: o?.types?.filter((t) => (MESSAGE_TYPES as readonly string[]).includes(t)), missionId: o?.missionId, limit: Math.min(500, o?.limit ?? 150) }),
    'wf.performance': () => wf.performance(),
    'wf.analyze': () => wf.analyze(),
    'wf.settings': () => wf.settings(),
    'wf.updateSettings': (patch: unknown) => {
      const p = z
        .object({ enabled: z.boolean(), maxConcurrentAgents: z.number(), maxModelRequests: z.number(), adaptive: z.boolean(), maxTasksPerMission: z.number(), maxDelegationDepth: z.number(), maxTemporaryAgents: z.number(), maxStepsPerTask: z.number(), maxRequestTokens: z.number(), defaultMissionTokens: z.number(), dailyTokens: z.number(), prices: z.record(z.string(), z.object({ input: z.number().min(0), output: z.number().min(0) })), missionUsd: z.number().nullable(), models: z.object({ light: z.string().nullable(), standard: z.string().nullable(), deep: z.string().nullable() }).partial(), peerReview: z.enum(['important', 'always', 'off']), approveJarvisMissions: z.boolean(), autoOptimize: z.boolean() })
        .partial()
        .parse(patch)
      const out = wf.store.setSettings(p as never, 'user')
      wf.changed()
      return out
    },
    'wf.schedules': () => wf.store.schedules(),
    'wf.saveSchedule': (o: unknown) => wf.saveSchedule(z.object({ id: z.string().max(80).optional(), title: z.string().min(2).max(160), objective: z.string().min(8).max(4000), recur: z.string().max(60).nullable(), event: z.string().max(60).nullable(), enabled: z.boolean(), budgetTokens: z.number().int().min(10_000).max(5_000_000).optional() }).parse(o)),
    'wf.deleteSchedule': (s: string) => wf.deleteSchedule(id.parse(s)),
    'wf.memory': (o: { scope: 'agent' | 'department' | 'global'; scopeId: string; query?: string }) => wf.store.memories({ scopes: [{ scope: z.enum(['agent', 'department', 'global']).parse(o.scope), scopeId: id.parse(o.scopeId) }], query: o.query, limit: 100, includeSuperseded: true }),
    'wf.correctMemory': (mid: number, content: string, why: string) => wf.correctMemory(z.number().int().positive().parse(mid), z.string().min(3).max(2000).parse(content), z.string().min(3).max(500).parse(why)),
    'wf.history': (o?: { entity?: string; entityId?: string }) => wf.store.historyRows({ entity: o?.entity, entityId: o?.entityId, limit: 200 }),
    'wf.rollback': (hid: number) => wf.rollback(z.number().int().positive().parse(hid)),
    'wf.tools': () =>
      h.registry
        .info()
        .map((t) => ({ name: t.name, description: t.description, category: t.category, risk: t.risk, level: actionLevel({ name: t.name, risk: t.risk, category: t.category }), central: h.central(t.name) }))
        .filter((t) => t.level !== 'unavailable'),
    'wf.events': () => WORKFORCE_EVENTS,
    'wf.models': () => ({ tiers: { light: wf.modelsFor('light')[0]?.model ?? null, standard: wf.modelsFor('standard')[0]?.model ?? null, deep: wf.modelsFor('deep')[0]?.model ?? null }, provider: h.providerModels() })
  })

  const module: AppModule & { handlers: typeof handlers; wf: WorkforceService } = {
    id: 'workforce',
    handlers,
    wf,
    runners: {
      mission: (job, ctx) => wf.runJob(job, ctx.signal)
    },
    briefing: () => {
      try {
        const x = wf.health()
        const out: { level: 'info' | 'warn'; text: string }[] = []
        if (x.approvals) out.push({ level: 'warn', text: `Agent Workforce: ${x.approvals} action${x.approvals === 1 ? '' : 's'} waiting for your approval in Mission Control.` })
        if (x.activeMissions) out.push({ level: 'info', text: `Agent Workforce: ${x.activeMissions} mission${x.activeMissions === 1 ? '' : 's'} in progress.` })
        if (x.failedToday) out.push({ level: 'warn', text: `Agent Workforce: ${x.failedToday} mission${x.failedToday === 1 ? '' : 's'} failed today — see Mission Control.` })
        return out
      } catch {
        return []
      }
    },
    afterStart: () => {
      try {
        const r = wf.reconcile()
        if (r.requeued || r.replanned) h.log(`workforce: resumed ${r.requeued} task(s) and ${r.replanned} plan(s) after start-up`)
      } catch (e) {
        h.log('workforce start-up failed', e)
      }
    }
  }
  return module
}
export type WorkforceModule = ReturnType<typeof createWorkforceModule>
