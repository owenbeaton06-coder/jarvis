// THE AUTONOMOUS INTELLIGENCE CENTRE: one place over the systems JARVIS already has. The Agent Workforce does the
// work, Performance Intelligence keeps goals, the Research Workspace keeps evidence, JARVIS Evolution keeps
// proposals. This connects them (the bus), adds what was missing (objectives, decisions, the research pipeline,
// operations reports) and shows it together. Anything with consequences still waits for the user.
import { z } from 'zod'
import { improvements } from '@shared/centre/improve'
import { headline, type OpsReport } from '@shared/centre/report'
import { routeEvent, type System } from '@shared/centre/bus'
import { CORE_TEAM } from '@shared/centre/roster'
import { criticalPath, type GNode } from '@shared/centre/graph'
import type { Work } from '@shared/centre/decide'
import type { ObjectivePlan } from '@shared/centre/objective'
import * as V from '@shared/centre/views'
import { FINISHED_TASK, reliability, decideTools, type WfTask } from '@shared/workforce'
import { priorityOf } from '@shared/sii'
import type { SystemSnapshot } from '@shared/types'
import type { Repos } from '../db'
import type { IntelService } from '../intel'
import type { JobEngine } from '../jobs/engine'
import type { Operations } from '../ops/service'
import type { PerformanceService } from '../performance/service'
import type { SiiModule } from '../sii/module'
import type { StrategyService } from '../strategy/service'
import type { ToolRegistry } from '../tools/registry'
import type { WorkforceService } from '../workforce/service'
import { Bus } from './bus'
import { Decisions } from './decisions'
import { lastPeriod, measure, operationsReport, unusedTools, upcoming, type MeasureDeps } from './measure'
import { Objectives } from './objectives'
import { Pipeline } from './pipeline'

type Row = Record<string, unknown>
const DAY = 86400_000
export interface CentreDeps {
  repos: Repos
  wf: () => WorkforceService
  perf: PerformanceService
  ops: () => Operations
  intel: Pick<IntelService, 'start' | 'cancel' | 'wait'>
  sii: () => Pick<SiiModule, 'store' | 'evolution'>
  strategy: () => Pick<StrategyService, 'opportunities'>
  jobs: Pick<JobEngine, 'status' | 'approve' | 'cancel'>
  registry: ToolRegistry
  central: (tool: string) => string | null
  ai: { ready: () => boolean; complete: (p: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }) => Promise<string> }
  known: (q: string) => Promise<string[]>
  snapshot: () => Promise<SystemSnapshot>
  paused: () => boolean
  notify: (title: string, body: string, level: 'info' | 'warn') => void
  changed: () => void
  /** Goals, milestones or tasks changed too. */
  goalsChanged: () => void
  log: (m: string, e?: unknown) => void
  now?: () => Date
}
const cut = (s: unknown, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const wfOpen = (missionId: string | null): V.Where => ({ view: 'workforce', focus: missionId ? `mission:${missionId}` : undefined })

export class Centre {
  readonly bus: Bus
  readonly objectives: Objectives
  readonly decisions: Decisions
  readonly pipeline: Pipeline
  private off: (() => void) | null = null
  private soon: NodeJS.Timeout | null = null
  private seen: { at: number; cpu: number; mem: number; resting: string | null } | null = null
  constructor(private d: CentreDeps) {
    const db = d.repos.db.$raw, now = this.now
    this.bus = new Bus(db, now, d.changed, d.log)
    this.decisions = new Decisions({ db, ai: d.ai, now, changed: d.changed, known: d.known })
    this.pipeline = new Pipeline({
      db, research: () => d.ops().research, start: (q) => d.intel.start({ kind: 'web', query: q }), cancelReport: () => d.intel.cancel(), report: (id) => d.repos.reports.get(id), wait: (id) => d.intel.wait(id), ai: d.ai, now, changed: d.changed, rest: () => this.rest(), log: d.log,
      onChange: (goalId, text) => { if (goalId) this.objectives.log(goalId, 'Research', text) },
      remember: async (q, text, ref) => { const m = await this.bus.send({ topic: 'memory.suggest', sender: 'research', subject: cut(q, 200), body: `Research on “${cut(q, 160)}” concluded: ${text}`, ref, key: `memory:${ref}:${text.length}` }); if (m?.status === 'failed') throw new Error(m.note); return m?.note ?? 'Already sent to the memory review list.' }
    })
    this.objectives = new Objectives({
      db, perf: d.perf, wf: d.wf, ai: d.ai, now, changed: () => { d.changed(); d.goalsChanged() }, notify: (t, b) => d.notify(t, b, 'warn'),
      ask: async (goalId, milestoneId, title) => { await this.bus.send({ topic: 'mission.request', sender: 'objectives', subject: title, body: '', ref: `milestone:${milestoneId}`, key: `mission:${goalId}:${milestoneId}` }) },
      titles: (kind, ref) => (kind === 'research' ? this.pipeline.title(ref) : (() => { try { const x = this.decisions.get(Number(ref)); return { title: x.question, status: x.status } } catch { return null } })())
    })
    this.bus.handle('finding.share', (m) => {
      if (!this.settings().shareFindings) return 'Sharing findings with the agents is switched off.'
      this.d.wf().store.addMemory({ scope: 'global', scopeId: 'workforce', kind: 'finding', content: cut(`${m.subject}: ${m.body}`, 900), sourceMission: null, sourceTask: null, sourceAgent: null, verified: false, access: 'normal' })
      return 'Every agent can now find it. Marked as not verified.'
    })
    this.bus.handle('objective.progress', (m) => {
      const l = db.prepare("SELECT goal_id, milestone_id FROM ic_links WHERE kind = 'mission' AND ref = ?").get(m.body) as { goal_id: number; milestone_id: number | null } | undefined
      if (!l) return 'Not part of an objective.'
      this.objectives.log(l.goal_id, 'Agents', `${m.subject}${m.subject.startsWith('Mission completed') && l.milestone_id ? '. Check the result, then mark the milestone finished' : ''}`)
      return 'Written in the objective’s log.'
    })
    this.bus.handle('improvement.signal', () => 'Counted for the next look at what to improve.')
    this.bus.handle('research.request', (m) => { const id = this.pipeline.add(m.body || m.subject, { asked: Bus.name(m.sender) }); return `Research ${id} waits for you to start it.` })
    this.bus.handle('memory.suggest', async (m) => (await d.ops().suggestMemory(m.body || m.subject)).note)
    this.bus.handle('mission.request', (m) => {
      const ms = /^milestone:(\d+)$/.exec(m.ref)
      const x = ms ? this.objectives.start(Number(ms[1]), 'jarvis') : (() => { const c = d.wf().startWork({ objective: m.body, title: m.subject, origin: 'jarvis' }); return { missionId: c.id, waits: c.status === 'awaiting_approval' } })()
      return x.waits ? 'A mission is ready and waits for your approval.' : 'The mission started.'
    })
  }
  private now = (): Date => this.d.now?.() ?? new Date()
  private get db() { return this.d.repos.db.$raw }
  private get m(): MeasureDeps { return { db: this.db, wf: this.d.wf, perf: this.d.perf, ops: this.d.ops, registry: this.d.registry, now: this.now } }
  private all(sql: string, ...a: unknown[]): Row[] { return this.db.prepare(sql).all(...a) as Row[] }
  private kv(k: string): string | null { return (this.db.prepare('SELECT value FROM ic_kv WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null }
  private setKv(k: string, v: string): void { this.db.prepare('INSERT INTO ic_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v) }
  settings(): V.CentreSettings { try { return { ...V.DEFAULT_CENTRE, ...(JSON.parse(this.kv('settings') ?? '{}') as Partial<V.CentreSettings>) } } catch { return V.DEFAULT_CENTRE } }
  saveSettings(p: Partial<V.CentreSettings>): V.CentreSettings { const s = { ...this.settings(), ...p }; this.setKv('settings', JSON.stringify(s)); this.d.changed(); return s }

  /** Listens to the Event Hub; there is no polling. */
  start(): void {
    if (this.off) return
    this.off = this.d.ops().hub.subscribe((e) => {
      void (async () => { for (const r of routeEvent(e)) await this.bus.send({ ...r, sender: r.sender as System, ref: String(e.data.id ?? ''), key: `event:${e.id}:${r.topic}` }) })().catch((x) => this.d.log('intelligence bus routing failed', x))
      if (/^(mission|task|research)\./.test(e.type)) this.later()
    })
    this.pipeline.recover()
  }
  stop(): void { this.off?.(); this.off = null; if (this.soon) clearTimeout(this.soon); this.soon = null }
  /** Several changes at once are one look. */
  private later(): void { if (this.soon) return; this.soon = setTimeout(() => { this.soon = null; void this.tick().catch((e) => this.d.log('intelligence centre review failed', e)) }, 5000); this.soon.unref?.() }
  async tick(): Promise<void> { if (this.d.paused()) return; await this.objectives.review({ rest: await this.rest() }); await this.pipeline.pump() }

  /** Why JARVIS leaves this Mac alone right now, or null. Measured at most every 20 seconds, and only when asked. */
  async rest(): Promise<string | null> { return (await this.load()).resting }
  /** For the resource governor: the same measurement, not older than five seconds. */
  async pressure(): Promise<{ cpu: number; memory: number; resting: string | null }> {
    if (this.seen && Date.now() - this.seen.at > 5000) this.seen = null
    const l = await this.load()
    return { cpu: l.cpu, memory: l.mem, resting: l.resting }
  }
  private async load(): Promise<{ cpu: number; mem: number; resting: string | null }> {
    if (this.d.paused()) return { cpu: this.seen?.cpu ?? 0, mem: this.seen?.mem ?? 0, resting: 'Background work is paused' }
    if (this.seen && Date.now() - this.seen.at < 20_000) return this.seen
    try {
      const s = await this.d.snapshot(), on = this.settings().restWhenBusy, b = s.battery
      const resting = !on ? null : s.cpuLoad >= 90 ? `This Mac is busy (processor at ${Math.round(s.cpuLoad)}%)` : b && b.percent <= 15 && !b.charging && s.power.source !== 'ac' ? `The battery is at ${b.percent}%` : null
      this.seen = { at: Date.now(), cpu: Math.round(s.cpuLoad), mem: s.memTotal ? Math.round((s.memUsed / s.memTotal) * 100) : 0, resting }
      return this.seen
    } catch { return { cpu: 0, mem: 0, resting: null } }
  }

  // ---------------- overview ----------------
  health(): V.CentreDiagnostics['health'] {
    const checks = this.d.ops().health.checks(), groups = [...new Set(checks.map((c) => c.group))]
    const parts = groups.map((g): V.HealthPart => {
      const x = checks.filter((c) => c.group === g), bad = x.filter((c) => c.state === 'bad'), warn = x.filter((c) => c.state === 'warn'), ok = x.filter((c) => c.state === 'ok')
      return { label: g, state: bad.length ? 'bad' : warn.length ? 'warn' : ok.length ? 'ok' : 'off', detail: [...bad, ...warn].slice(0, 2).map((c) => `${c.label}: ${c.detail}`).join(' ') || `${ok.length} of ${x.length} checked and working` }
    })
    const on = checks.filter((c) => c.state !== 'off')
    return { score: on.length ? Math.round((on.reduce((a, c) => a + (c.state === 'ok' ? 1 : c.state === 'warn' ? 0.5 : 0), 0) / on.length) * 100) : null, parts }
  }
  pending(): V.Pending[] {
    const wf = this.d.wf(), out: V.Pending[] = []
    for (const m of wf.store.missions({ status: ['awaiting_approval'], limit: 30 })) out.push({ id: `mission:${m.id}`, kind: 'Mission', title: m.title, detail: cut(m.objective, 300), why: 'JARVIS prepared it. Nothing starts until you say yes.', at: m.createdAt, act: 'mission', ref: m.id, open: wfOpen(m.id) })
    for (const a of wf.store.approvals({ status: ['pending'], limit: 30 })) out.push({ id: `action:${a.id}`, kind: 'Agent action', title: cut(a.action, 160), detail: `${wf.store.nameOf(a.agentId)} asks. Reaches: ${a.systems}. ${a.reversible}`, why: cut(a.why, 300), at: a.createdAt, act: 'action', ref: a.id, open: wfOpen(a.missionId) })
    for (const w of this.objectives.waiting()) out.push({ id: `milestone:${w.milestoneId}`, kind: 'Milestone', title: `Is “${w.name}” finished?`, detail: w.goal, why: 'The agents finished their work on it. Only you can say whether it is good enough.', at: w.at, act: 'milestone', ref: String(w.milestoneId), open: { page: 'objectives', id: String(w.goalId) } })
    for (const j of this.d.repos.jobs.list({ statuses: ['awaiting_approval'], limit: 20 })) out.push({ id: `job:${j.id}`, kind: 'Background job', title: j.title, detail: cut(j.objective, 300), why: 'It needs your approval before it runs.', at: j.createdAt, act: 'job', ref: j.id, open: { page: 'history' } })
    for (const q of this.d.ops().flows.waiting()) out.push({ id: `flow:${q.runId}:${q.node}`, kind: 'Workflow', title: q.title, detail: cut(q.detail, 300), why: `The workflow “${q.flow}” asks.`, at: q.at, act: null, ref: '', open: { view: 'command', focus: 'flows' } })
    for (const p of this.pipeline.list(40)) {
      if (p.stage === 'review') out.push({ id: `check:${p.id}`, kind: 'Research', title: p.question, detail: `${p.found} finding${p.found === 1 ? '' : 's'} from ${p.sources} source${p.sources === 1 ? '' : 's'}`, why: 'A finding counts only after you accept it.', at: p.updatedAt, act: null, ref: '', open: { page: 'research', id: String(p.id) } })
      else if (p.stage === 'waiting' && p.asked !== 'you') out.push({ id: `ask:${p.id}`, kind: 'Research idea', title: p.question, detail: '', why: `${p.asked} suggests researching this.`, at: p.at, act: null, ref: '', open: { page: 'research', id: String(p.id) } })
    }
    for (const x of this.decisions.list(100).filter((y) => y.due)) out.push({ id: `review:${x.id}`, kind: 'Decision', title: `How did “${x.question}” turn out?`, detail: `You chose “${x.chosen}”.`, why: 'You asked to look back on it.', at: x.reviewAt!, act: null, ref: '', open: { page: 'strategy', id: String(x.id) } })
    for (const a of this.d.sii().store.approvals({ status: 'pending' })) out.push({ id: `improve:${a.id}`, kind: 'Improvement', title: cut(a.title, 200), detail: '', why: 'JARVIS may not change itself without you.', at: a.requestedAt, act: null, ref: '', open: { view: 'evolution' } })
    const mem = this.d.repos.memories.pending().length
    if (mem) out.push({ id: 'memories', kind: 'Memory', title: `${mem} suggested memor${mem === 1 ? 'y waits' : 'ies wait'} for you`, detail: '', why: 'JARVIS remembers them only after you approve.', at: this.now().toISOString(), act: null, ref: '', open: { view: 'memory' } })
    return out.sort((a, b) => b.at.localeCompare(a.at))
  }
  async answer(id: string, yes: boolean): Promise<string> {
    const p = this.pending().find((x) => x.id === id)
    if (!p?.act) throw new Error('That is no longer waiting for you.')
    const wf = this.d.wf()
    if (p.act === 'mission') yes ? wf.approveMission(p.ref) : wf.cancel(p.ref)
    else if (p.act === 'action') await wf.decide(p.ref, yes)
    else if (p.act === 'job') yes ? this.d.jobs.approve(p.ref) : this.d.jobs.cancel(p.ref, 'You said no')
    else yes ? this.objectives.completeMilestone(Number(p.ref)) : this.objectives.notDone(Number(p.ref))
    this.d.changed()
    return yes ? (p.act === 'milestone' ? 'Marked as finished.' : 'Approved.') : p.act === 'milestone' ? 'The milestone stays open.' : 'Not approved. Nothing was done.'
  }
  activity(limit = 40): V.Activity[] {
    const wf = this.d.wf(), out: V.Activity[] = []
    for (const m of wf.store.messages({ limit })) out.push({ id: `m${m.id}`, at: m.createdAt, who: wf.store.nameOf(m.sender === 'user' ? null : m.sender).replace(/^JARVIS$/, m.sender === 'user' ? 'You' : 'JARVIS'), what: cut(m.subject, 160), why: cut(m.body, 220), state: m.type === 'conflict' ? 'bad' : m.type === 'request' ? 'wait' : m.type === 'report' || m.type === 'finding' ? 'ok' : 'info', open: m.missionId ? wfOpen(m.missionId) : null })
    for (const r of this.all('SELECT l.*, g.name FROM ic_log l JOIN goals g ON g.id = l.goal_id ORDER BY l.id DESC LIMIT ?', limit)) out.push({ id: `l${r.id}`, at: String(r.at), who: r.actor === 'you' ? 'You' : String(r.actor), what: cut(r.text, 200), why: `For the objective “${String(r.name)}”`, state: 'info', open: { page: 'objectives', id: String(r.goal_id) } })
    for (const b of this.bus.recent(limit)) if (b.topic !== 'objective.progress') out.push({ id: `b${b.id}`, at: b.at, who: Bus.name(b.sender), what: b.status === 'refused' ? `Refused: ${cut(b.subject, 140)}` : `${b.subject} (to ${Bus.name(b.recipient)})`, why: b.note, state: b.status === 'delivered' ? 'info' : 'bad', open: { page: 'diagnostics' } })
    for (const e of this.d.ops().timeline.query({ categories: ['automation', 'research', 'discovery', 'agent'], limit }).entries) if (e.source !== 'Agent Workforce') out.push({ id: `t${e.id}`, at: e.at, who: e.source, what: cut(e.title, 200), why: cut(e.detail, 220), state: e.ok === false ? 'bad' : e.ok ? 'ok' : 'info', open: e.open && 'view' in e.open ? (e.open as V.Where) : null })
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
  }
  async overview(): Promise<V.CentreOverview> {
    const wf = this.d.wf(), o = wf.overview(), load = await this.load(), health = this.health(), pending = this.pending(), objectives = this.objectives.list().filter((x) => x.status === 'active')
    const week = new Date(+this.now() - 7 * DAY).toISOString(), midnight = new Date(this.now()); midnight.setHours(0, 0, 0, 0)
    const running = o.assignments.filter((a) => a.status === 'running' || a.status === 'review')
    const now: V.CentreOverview['now'] = running.map((a) => { const t = wf.store.task(a.taskId); return { id: a.taskId, who: wf.store.nameOf(a.agentId), what: a.title, why: `For “${a.mission}”`, since: t?.startedAt ?? null, open: wfOpen(a.missionId) } })
    for (const p of this.pipeline.list(20)) if (p.stage === 'gathering' || p.stage === 'extracting') now.push({ id: `p${p.id}`, who: 'Research', what: p.stage === 'gathering' ? 'Reading sources' : 'Picking out findings', why: p.question, since: p.updatedAt, open: { page: 'research', id: String(p.id) } })
    const jobs = this.d.repos.jobs.list({ statuses: ['running', 'queued', 'waiting_external', 'waiting_mac'], limit: 12 })
    const behind = objectives.filter((x) => ['behind', 'overdue'].includes(x.assessment.pace))
    const bad = this.d.ops().timeline.query({ from: week, limit: 200 }).entries.filter((e) => e.ok === false && ['automation', 'research'].includes(e.category))
    const failedMissions = wf.store.missions({ status: ['failed'], limit: 50 }).filter((m) => m.updatedAt >= week)
    const doneToday = Number(this.all("SELECT count(*) AS n FROM wf_tasks WHERE status = 'completed' AND completed_at >= ?", midnight.toISOString())[0].n)
    const state: V.CentreOverview['state'] = !o.settings.enabled ? 'off' : o.paused || this.d.paused() ? 'paused' : now.length || jobs.some((j) => j.status === 'running') ? 'working' : pending.length ? 'waiting' : 'idle'
    const s = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
    const line = state === 'off' ? 'The agents are switched off.' : state === 'paused' ? 'Background work is paused.' : state === 'working' ? `Working on ${s(now.length || 1, 'thing')}${pending.length ? `, and ${s(pending.length, 'thing')} need${pending.length === 1 ? 's' : ''} you` : ''}.` : state === 'waiting' ? `${s(pending.length, 'thing')} need${pending.length === 1 ? 's' : ''} you. Nothing else is running.` : 'Everything is quiet. JARVIS is ready.'
    return {
      at: this.now().toISOString(), state, line, health, load: { cpu: load.cpu, mem: load.mem, resting: load.resting },
      counts: { agents: o.counts.agents, working: new Set(running.map((a) => a.agentId)).size, running: running.length, queued: o.counts.tasksQueued, blocked: this.tasks().queue.filter((q) => q.blocked).length, doneToday, failedWeek: failedMissions.length + bad.length, objectives: objectives.length, behind: behind.length },
      pending: pending.slice(0, 30), now,
      background: jobs.map((j) => ({ id: j.id, title: j.title, status: j.status, at: j.runAt })),
      done: [...wf.store.missions({ status: ['completed'], limit: 8 }).map((m) => ({ id: m.id, at: m.completedAt ?? m.updatedAt, title: m.title, by: 'Agents', open: wfOpen(m.id) })), ...this.pipeline.list(40).filter((p) => p.stage === 'done').slice(0, 5).map((p) => ({ id: `p${p.id}`, at: p.updatedAt, title: p.question, by: 'Research', open: { page: 'research' as const, id: String(p.id) } }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8),
      failed: [...failedMissions.map((m) => ({ id: m.id, at: m.updatedAt, title: m.title, why: cut(m.error, 240), open: wfOpen(m.id), retry: m.id })), ...bad.map((e) => ({ id: e.id, at: e.at, title: `${e.title} (${e.source})`, why: cut(e.detail, 240), open: { page: 'history' as const } as V.Where, retry: null }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8),
      alerts: [...behind.map((x) => ({ title: `“${x.name}” is ${x.assessment.pace}`, detail: x.assessment.reasons[0] ?? '', state: 'warn' as const, open: { page: 'objectives', id: String(x.id) } as V.Where })), ...health.parts.filter((p) => p.state === 'bad' || p.state === 'warn').map((p) => ({ title: `${p.label} need${p.label.endsWith('s') ? '' : 's'} attention`, detail: p.detail, state: p.state as 'warn' | 'bad', open: { page: 'diagnostics' } as V.Where })), ...this.d.ops().timeline.query({ categories: ['security'], from: new Date(+this.now() - DAY).toISOString(), limit: 40 }).entries.filter((e) => /^(critical|high)\b/.test(e.detail)).slice(0, 5).map((e) => ({ title: e.title, detail: e.source, state: 'bad' as const, open: { view: e.source === 'Anomaly Detection' ? 'anomaly' : 'security' } as V.Where }))],
      upcoming: upcoming(this.m), activity: this.activity(30)
    }
  }

  // ---------------- agents and tasks ----------------
  team(): V.CentreTeam {
    const wf = this.d.wf(), open = wf.store.tasksWhere(['pending', 'queued', 'running', 'review', 'awaiting_approval'], 300)
    const facts = (n: string) => { const t = this.d.registry.get(n); return t ? { name: t.name, risk: t.risk, category: t.category ?? 'system' } : undefined }
    const since = new Date(+this.now() - 14 * DAY).toISOString()
    const core = CORE_TEAM.flatMap((c): V.CentreAgent[] => {
      const a = wf.store.agent(c.agentId)
      if (!a) return []
      const stats = wf.store.agentStats(a.id), last = this.all('SELECT error, updated_at FROM wf_tasks WHERE agent_id = ? AND error IS NOT NULL ORDER BY updated_at DESC LIMIT 1', a.id)[0], ran = this.all('SELECT max(updated_at) AS at FROM wf_tasks WHERE agent_id = ?', a.id)[0]
      const t = decideTools({ tools: a.tools, ceiling: null, maxLevel: a.maxLevel, facts: facts as never, central: this.d.central })
      return [{ role: c.role, does: c.does, agent: wf.agentView(a), stats, reliability: reliability(stats), queue: open.filter((x) => x.agentId === a.id).map((x) => ({ id: x.id, missionId: x.missionId, title: x.title, status: x.status, mission: wf.store.mission(x.missionId)?.title ?? '' })), lastError: last ? cut(last.error, 240) : null, lastAt: (ran?.at as string | null) ?? null, can: { alone: t.filter((x) => x.direct).length, ask: t.filter((x) => x.requestable).length, never: t.filter((x) => !x.direct && !x.requestable).length } }]
    })
    const links = this.all("SELECT sender, recipient, count(*) AS n, group_concat(DISTINCT type) AS types, max(created_at) AS last FROM wf_messages WHERE created_at >= ? AND sender <> recipient AND sender <> 'user' AND recipient <> 'user' GROUP BY sender, recipient ORDER BY n DESC LIMIT 80", since).map((r) => ({ from: String(r.sender), to: String(r.recipient), n: Number(r.n), types: String(r.types).split(','), last: String(r.last) }))
    const names: Record<string, string> = {}
    for (const l of links) for (const x of [l.from, l.to]) names[x] ??= wf.store.nameOf(x)
    const ten = new Set(core.map((c) => c.agent.id))
    const others = open.filter((x) => (x.status === 'running' || x.status === 'review') && x.agentId && !ten.has(x.agentId)).map((x) => ({ id: x.agentId!, name: wf.store.nameOf(x.agentId), title: x.title }))
    return { core, links, names, others }
  }
  tasks(): V.CentreTasks {
    const wf = this.d.wf(), live = wf.store.missions({ status: ['planning', 'running', 'verifying', 'paused'], limit: 12 })
    const queue: V.QueueRow[] = [], graph: GNode[] = []
    for (const m of live) {
      const ts = wf.store.tasks(m.id), by = new Map(ts.map((t) => [t.key, t]))
      for (const t of ts) {
        const needs = t.dependsOn.map((k) => by.get(k)).filter((x): x is WfTask => !!x), open = needs.filter((x) => x.status !== 'completed' && x.status !== 'skipped'), failed = open.find((x) => x.status === 'failed' || x.status === 'cancelled')
        const done = FINISHED_TASK.includes(t.status)
        const blocked = done ? null : m.status === 'paused' ? `The mission is paused: ${m.pausedReason ?? 'by you'}` : t.status === 'awaiting_approval' ? 'Waits for your approval' : failed ? `“${failed.title}” failed` : open.length ? `Waits for “${open[0].title}”${open.length > 1 ? ` and ${open.length - 1} more` : ''}` : null
        graph.push({ id: t.id, title: t.title, sub: wf.store.nameOf(t.agentId), needs: needs.map((x) => x.id), state: t.status === 'completed' || t.status === 'skipped' ? 'done' : t.status === 'failed' || t.status === 'cancelled' ? 'failed' : t.status === 'running' || t.status === 'review' ? 'running' : failed || m.status === 'paused' || t.status === 'awaiting_approval' ? 'blocked' : open.length ? 'waiting' : 'ready' })
        if (!done) queue.push({ id: t.id, missionId: m.id, mission: m.title, title: t.title, agent: wf.store.nameOf(t.agentId), status: t.status, stage: (t as unknown as { stage?: string | null }).stage ?? '', priority: t.priority, attempts: t.attempts, maxAttempts: t.maxAttempts, blocked, error: t.error ? cut(t.error, 200) : null, startedAt: t.startedAt ?? null })
      }
    }
    const rank = (q: V.QueueRow) => (q.status === 'running' || q.status === 'review' ? 0 : q.status === 'awaiting_approval' ? 1 : q.blocked ? 3 : 2)
    return { queue: queue.sort((a, b) => rank(a) - rank(b) || a.priority - b.priority), graph, critical: criticalPath(graph), parallel: graph.filter((g) => g.state === 'running').length, limit: wf.settings().maxConcurrentAgents }
  }

  // ---------------- strategy ----------------
  strategy(): V.CentreStrategy {
    const value = { critical: 10, high: 7, medium: 4, low: 2 } as Record<string, number>
    const views = this.d.perf.views().filter((g) => g.status === 'active')
    const work: Work[] = views.flatMap((g) => g.tasks.filter((t) => !t.completedAt).map((t) => ({ id: String(t.id), title: `${t.title} (${g.name})`, hours: Math.max(0.25, Math.round(((t.estimateMin ?? 60) / 60) * 100) / 100), value: Math.max(value[g.priority] ?? 4, value[t.priority] ?? 4), due: t.dueAt ?? g.milestones.find((m) => m.id === t.milestoneId)?.deadline ?? null, needs: t.parentTaskId ? [String(t.parentTaskId)] : undefined }))).slice(0, 80)
    const risks = this.objectives.list().filter((x) => x.status === 'active' && ['behind', 'overdue', 'slipping'].includes(x.assessment.pace)).map((x) => ({ title: `“${x.name}” may not finish in time`, detail: x.assessment.reasons.join(' '), open: { page: 'objectives', id: String(x.id) } as V.Where }))
    let opportunities: V.CentreStrategy['opportunities'] = []
    try { opportunities = this.d.strategy().opportunities({ sort: 'priority' }).slice(0, 6).map((x) => ({ id: x.id, title: x.title, why: cut(x.summary, 220), priority: Math.round(x.priority) })) } catch (e) { this.d.log('opportunities could not be read', e) }
    return { decisions: this.decisions.list(), opportunities, risks, work }
  }

  // ---------------- improvement ----------------
  /** Looks at the last 30 days and files what stands out with JARVIS Evolution, where approvals live. */
  look(): { created: number; updated: number } {
    let created = 0, updated = 0
    for (const i of improvements(measure(this.m))) {
      const r = this.d.sii().store.upsertProposal({ title: i.problem, description: i.solution, problem: `${i.problem}. ${i.evidence.join('. ')}`, evidence: i.evidence.map((e) => ({ kind: 'record', ref: i.key, summary: e, measured: true, at: this.now().toISOString() })), origin: 'measured', kind: 'investigate', benefit: i.benefit, complexity: i.difficulty, level: 1, cost: '', successCriteria: [], plan: { risks: i.risks, from: 'centre' }, priority: priorityOf({ impact: i.weight >= 60 ? 3 : i.weight >= 35 ? 2 : 1, complexity: i.difficulty, level: 1, measured: true }), dedupeKey: `centre:${i.key}`, status: 'proposed' })
      r.created ? created++ : updated++
    }
    this.setKv('lastLook', this.now().toISOString())
    this.d.changed()
    return { created, updated }
  }
  improve(): V.CentreImprove {
    const wf = this.d.wf(), m = measure(this.m), sum = (f: (a: (typeof m.agents)[number]) => number) => m.agents.reduce((a, x) => a + f(x), 0), fin = sum((a) => a.finished), ok = sum((a) => a.completed), timed = m.agents.filter((a) => a.avgMs !== null && a.completed)
    const since = new Date(+this.now() - 30 * DAY).toISOString()
    return {
      measured: { days: m.days, missions: m.missions, completion: fin ? ok / fin : null, avgMs: timed.length ? Math.round(timed.reduce((a, x) => a + x.avgMs! * x.completed, 0) / timed.reduce((a, x) => a + x.completed, 0)) : null, errors: m.errors.reduce((a, e) => a + e.n, 0), tasks: fin, tokens: wf.store.usageSummary(since).byDay.reduce((a, x) => a + x.tokens, 0), retries: sum((a) => a.retries) },
      byDay: this.all("SELECT substr(updated_at, 1, 10) AS day, sum(status = 'completed') AS completed, sum(status = 'failed') AS failed FROM wf_tasks WHERE status IN ('completed', 'failed') AND updated_at >= ? GROUP BY day ORDER BY day", since) as V.CentreImprove['byDay'],
      proposals: this.d.sii().store.proposals({ limit: 60 }).filter((p) => !['rejected', 'archived', 'verified', 'rolled_back'].includes(p.status)).slice(0, 30).map((p) => ({ id: p.id, title: p.title, problem: p.problem, evidence: p.evidence.map((e) => e.summary), solution: p.description, benefit: p.benefit, difficulty: p.complexity, risks: typeof p.plan.risks === 'string' ? p.plan.risks : '', status: p.status, needsApproval: p.status === 'awaiting_approval', at: p.updatedAt })),
      mistakes: m.errors.filter((e) => e.n >= 2).slice(0, 10), unused: { agents: m.unused.agents, tools: unusedTools(this.m).unused, toolsTotal: m.unused.toolsTotal }, lastLook: this.kv('lastLook')
    }
  }

  // ---------------- reports ----------------
  makeReport(kind: 'daily' | 'weekly'): number {
    const p = lastPeriod(kind, this.now()), data = operationsReport(this.m, kind, p.from, p.to)
    this.db.prepare('INSERT INTO ic_reports (kind, period, data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, period) DO UPDATE SET data = excluded.data, created_at = excluded.created_at').run(kind, p.key, JSON.stringify(data), this.now().toISOString())
    this.d.changed()
    return (this.db.prepare('SELECT id FROM ic_reports WHERE kind = ? AND period = ?').get(kind, p.key) as { id: number }).id
  }
  /** Today or this week so far. Not saved. */
  liveReport(kind: 'daily' | 'weekly'): OpsReport { const p = lastPeriod(kind, this.now()); return operationsReport(this.m, kind, p.to, this.now()) }
  private rep(r: Row): V.CentreReport { const report = JSON.parse(String(r.data)) as OpsReport; return { id: Number(r.id), kind: r.kind as 'daily', period: String(r.period), label: report.label, headline: headline(report), at: String(r.created_at), report } }
  reports(): V.CentreReportRow[] { return this.all('SELECT * FROM ic_reports ORDER BY period DESC, kind LIMIT 60').map((r) => { const { report: _, ...x } = this.rep(r); return x }) }
  report(id: number): V.CentreReport { const r = this.all('SELECT * FROM ic_reports WHERE id = ?', id)[0]; if (!r) throw new Error('That report no longer exists.'); return this.rep(r) }
  /** Every morning: the reports for complete days and weeks, a look at what to improve, and the objectives. */
  async daily(): Promise<string> {
    const s = this.settings(), made: string[] = []
    for (const kind of ['daily', 'weekly'] as const) {
      if (!s[kind] || this.db.prepare('SELECT 1 FROM ic_reports WHERE kind = ? AND period = ?').get(kind, lastPeriod(kind, this.now()).key)) continue
      const r = this.report(this.makeReport(kind)), t = r.report.totals
      made.push(kind)
      // Nothing happened: the report is kept, but it is not worth a notification.
      if (kind === 'weekly' || t.missions || t.tasks || r.report.failures.length) this.d.notify(`Your ${kind} operations report`, r.headline, 'info')
    }
    const l = this.look()
    await this.tick()
    this.bus.prune()
    return `${made.length ? `Made the ${made.join(' and ')} report` : 'No new report'}; ${l.created} new improvement${l.created === 1 ? '' : 's'} found.`
  }

  diagnostics(): V.CentreDiagnostics {
    const w = this.d.wf().settings()
    return {
      health: this.health(), bus: { messages: this.bus.recent(80), counts: this.bus.counts() }, settings: this.settings(),
      limits: [
        { label: 'Agents at the same time', value: String(w.maxConcurrentAgents), why: 'Keeps this Mac responsive' }, { label: 'Tries per task', value: '3', why: 'A failure that can pass is tried again, then it stops' },
        { label: 'Longest mission step', value: '20 minutes', why: 'A stuck step is stopped and reported' }, { label: 'Longest research', value: '12 minutes', why: 'Then it is stopped and you can start it again' },
        { label: 'Steps per task', value: String(w.maxStepsPerTask), why: 'An agent cannot go round in circles' }, { label: 'Tokens per day', value: w.dailyTokens.toLocaleString('en-CA'), why: 'Limits what the AI provider can cost' },
        { label: 'Agents handing work on', value: `${w.maxDelegationDepth} levels`, why: 'Work cannot be passed on for ever' }, { label: 'Same mission twice', value: 'Refused', why: 'Two missions with the same objective never run together' },
        { label: 'Bus messages', value: '60 an hour per sender and topic', why: 'One noisy system cannot flood the others' }
      ]
    }
  }

  handlers() {
    const id = z.number().int().positive(), text = (n: number) => z.string().max(n), kind = z.enum(['daily', 'weekly']), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
    const plan = z.object({ name: z.string().trim().min(1).max(160), description: text(1500), category: text(60), days: z.number().int().min(1).max(1500), milestones: z.array(z.object({ key: text(20), name: z.string().trim().min(1).max(160), description: text(600), days: z.number().int().min(0).max(1500), needs: z.array(text(20)).max(10), agent: text(80).nullable(), tasks: z.array(z.string().trim().min(1).max(200)).max(12) })).min(1).max(15), doneWhen: z.array(text(200)).max(9), risks: z.array(text(240)).max(8), source: z.enum(['ai', 'template']), notes: z.array(text(500)).max(20) })
    const O = this.objectives, D = this.decisions, P = this.pipeline
    return {
      'ic.overview': () => this.overview(),
      'ic.answer': (x: unknown, yes: unknown) => this.answer(text(200).parse(x), z.boolean().parse(yes)),
      'ic.retry': (x: unknown) => { this.d.wf().retry(text(120).parse(x)); this.d.changed() },
      'ic.team': () => this.team(),
      'ic.tasks': () => this.tasks(),
      'ic.agents': () => this.d.wf().store.agents({ templates: false }).filter((a) => a.kind !== 'temporary').map((a) => ({ id: a.id, name: a.name, does: a.specialization })),
      'ic.objectives': () => O.list(),
      'ic.objective': (g: unknown) => O.get(id.parse(g)),
      'ic.planObjective': (t: unknown, days?: unknown) => O.plan(text(4000).parse(t), z.number().int().min(1).max(1500).nullish().parse(days) ?? null),
      'ic.createObjective': (p: unknown, decision?: unknown) => { const g = O.create(plan.parse(p) as ObjectivePlan); const x = id.nullish().parse(decision); if (x) O.link(g, 'decision', String(x)); return g },
      'ic.startMilestone': (m: unknown) => O.start(id.parse(m)),
      'ic.completeMilestone': (m: unknown, done?: unknown) => O.completeMilestone(id.parse(m), z.boolean().optional().parse(done) ?? true),
      'ic.assign': (m: unknown, a: unknown) => O.assign(id.parse(m), text(120).nullable().parse(a)),
      'ic.check': (g: unknown, c: unknown, done: unknown) => O.check(id.parse(g), text(40).parse(c), z.boolean().parse(done)),
      'ic.doneWhen': (g: unknown, list: unknown) => { const old = O.get(id.parse(g)).doneWhen; O.setDoneWhen(id.parse(g), z.array(z.object({ id: text(40), text: z.string().trim().min(2).max(200), kind: z.enum(['milestones', 'tasks', 'check']) })).min(1).max(10).parse(list).map((c) => ({ ...c, done: c.kind === 'check' && !!old.find((x) => x.id === c.id && x.text === c.text)?.done }))) },
      'ic.finish': (g: unknown) => O.finish(id.parse(g)),
      'ic.helping': (g: unknown, on: unknown) => { O.setHelping(id.parse(g), z.boolean().parse(on)); this.later() },
      'ic.adjust': (g: unknown, p: unknown) => O.adjust(id.parse(g), text(60).parse(p)),
      'ic.strategy': () => this.strategy(),
      'ic.decision': (x: unknown) => D.get(id.parse(x)),
      'ic.think': async (o: unknown) => { const v = z.object({ question: text(400), context: text(6000).optional(), goalId: id.nullish() }).parse(o); const n = await D.think(v); if (v.goalId) O.link(v.goalId, 'decision', String(n)); return n },
      'ic.addDecision': (o: unknown) => { const v = z.object({ question: text(400), context: text(6000).optional(), goalId: id.nullish(), options: z.array(text(100)).min(2).max(6) }).parse(o); const n = D.add(v); if (v.goalId) O.link(v.goalId, 'decision', String(n)); return n },
      'ic.editDecision': (x: unknown, o: unknown) => D.edit(id.parse(x), z.object({ criteria: z.unknown(), options: z.unknown() }).parse(o)),
      'ic.decide': (x: unknown, o: unknown, why: unknown, review?: unknown) => { const f = D.decide(id.parse(x), text(60).parse(o), text(1500).parse(why), day.nullish().parse(review) ?? null); if (f.goalId) O.log(f.goalId, 'you', `Decided: ${f.question} “${f.options.find((y) => y.id === f.chosen)?.name}”`); return f },
      'ic.dropDecision': (x: unknown) => D.drop(id.parse(x)),
      'ic.outcome': (x: unknown, t: unknown) => D.outcome(id.parse(x), text(2000).parse(t)),
      'ic.decisionPlan': (x: unknown) => D.toPlan(id.parse(x)),
      'ic.improve': () => this.improve(),
      'ic.look': () => this.look(),
      'ic.submitImprovement': (x: unknown) => { this.d.sii().evolution.submit(text(60).parse(x), 'user'); this.d.changed() },
      'ic.rejectImprovement': (x: unknown) => { this.d.sii().evolution.reject(text(60).parse(x), 'user', 'Not now'); this.d.changed() },
      'ic.pipelines': () => P.list(),
      'ic.pipeline': (x: unknown) => P.get(id.parse(x)),
      'ic.ask': (q: unknown, g?: unknown) => { const goal = id.nullish().parse(g) ?? null; const n = P.add(text(1000).parse(q), { goalId: goal }); if (goal) O.link(goal, 'research', String(n)); return n },
      'ic.begin': (x: unknown) => P.begin(id.parse(x)),
      'ic.stopResearch': (x: unknown) => P.stop(id.parse(x)),
      'ic.accept': (x: unknown, f: unknown, yes: unknown) => P.accept(id.parse(x), id.parse(f), z.boolean().parse(yes)),
      'ic.draft': (x: unknown) => P.draft(id.parse(x)),
      'ic.conclude': (x: unknown, t: unknown) => P.conclude(id.parse(x), text(4000).parse(t)),
      'ic.remember': (x: unknown) => P.remember(id.parse(x)),
      'ic.exportResearch': (x: unknown) => { const r = P.get(id.parse(x)).resId; if (!r) throw new Error('There is nothing to export yet.'); return this.d.ops().research.export(r, 'markdown') },
      'ic.reports': () => this.reports(),
      'ic.report': (x: unknown) => this.report(id.parse(x)),
      'ic.liveReport': (k: unknown) => this.liveReport(kind.parse(k)),
      'ic.makeReport': (k: unknown) => this.makeReport(kind.parse(k)),
      'ic.diagnostics': () => this.diagnostics(),
      'ic.saveSettings': (p: unknown) => this.saveSettings(z.object({ daily: z.boolean(), weekly: z.boolean(), restWhenBusy: z.boolean(), shareFindings: z.boolean() }).partial().strict().parse(p))
    }
  }
}
