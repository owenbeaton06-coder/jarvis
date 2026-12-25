// AGENT WORKFORCE — persistence. Every mission, task, message, approval, memory and model call is a row,
// so work survives restarts and every number in the interface is read from here. Changes to agents and
// departments are versioned in an append-only history (the basis for rollback).
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Agent, AgentState, AgentStats, Department, Mission, WfApproval, WfMemory, WfMessage, WfSchedule, WfTask, WorkforceSettings } from '@shared/workforce'
import type { RunRow } from '@shared/parallel'
import { clampSettings, DEFAULT_WORKFORCE_SETTINGS, instructionsFor, JARVIS, SEED_ORG } from '@shared/workforce'

type Row = Record<string, unknown>
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const J = <T>(v: unknown, d: T): T => {
  if (typeof v !== 'string') return d
  try {
    return JSON.parse(v) as T
  } catch {
    return d
  }
}

const JSON_FIELDS = new Set(['capabilities', 'tools', 'memory', 'plan', 'verification', 'dependsOn', 'toolCeiling', 'evidence', 'review', 'input', 'locks', 'tried', 'synthesis'])
const BOOL_FIELDS = new Set(['builtin', 'isTemplate', 'important', 'verified', 'enabled', 'usdKnown', 'held'])

function fromRow<T>(r: Row | undefined): T | null {
  if (!r) return null
  const o: Row = {}
  for (const [k, v] of Object.entries(r)) {
    const c = camel(k)
    o[c] = JSON_FIELDS.has(c) ? J(v, c === 'toolCeiling' || c === 'verification' || c === 'review' || c === 'synthesis' ? null : c === 'plan' || c === 'memory' ? {} : []) : BOOL_FIELDS.has(c) ? !!v : v
  }
  return o as T
}
function toRow(patch: Row): Row {
  const o: Row = {}
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    o[snake(k)] = JSON_FIELDS.has(k) ? (v === null ? null : JSON.stringify(v)) : BOOL_FIELDS.has(k) ? (v ? 1 : 0) : v
  }
  return o
}

export class WorkforceStore {
  constructor(
    readonly db: Database.Database,
    private clock: () => Date = () => new Date()
  ) {}

  now(): string {
    return this.clock().toISOString()
  }

  // ---------------------------------------------------------------- kv / settings / history
  kv(key: string): string | null {
    return (this.db.prepare('SELECT value FROM wf_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO wf_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
  settings(): WorkforceSettings {
    return clampSettings({ ...DEFAULT_WORKFORCE_SETTINGS, ...J<Partial<WorkforceSettings>>(this.kv('settings'), {}) })
  }
  setSettings(patch: Partial<WorkforceSettings>, actor: string, reason = ''): WorkforceSettings {
    const before = this.settings()
    const next = clampSettings({ ...before, ...patch, models: { ...before.models, ...(patch.models ?? {}) }, prices: patch.prices ?? before.prices })
    this.setKv('settings', JSON.stringify(next))
    this.history('settings', 'workforce', 'update', before, next, actor, reason)
    return next
  }

  history(entity: string, entityId: string, action: string, before: unknown, after: unknown, actor: string, reason = ''): void {
    this.db.prepare('INSERT INTO wf_history (at, entity, entity_id, action, before, after, actor, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(this.now(), entity, entityId, action, before === null || before === undefined ? null : JSON.stringify(before), after === null || after === undefined ? null : JSON.stringify(after), actor, reason.slice(0, 500))
  }
  historyRows(o: { entity?: string; entityId?: string; limit?: number } = {}): { id: number; at: string; entity: string; entityId: string; action: string; before: unknown; after: unknown; actor: string; reason: string }[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.entity) (where.push('entity = ?'), args.push(o.entity))
    if (o.entityId) (where.push('entity_id = ?'), args.push(o.entityId))
    return (this.db.prepare(`SELECT * FROM wf_history ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, o.limit ?? 200) as Row[]).map((r) => ({ id: r.id as number, at: r.at as string, entity: r.entity as string, entityId: r.entity_id as string, action: r.action as string, before: J(r.before, null), after: J(r.after, null), actor: r.actor as string, reason: r.reason as string }))
  }

  // ---------------------------------------------------------------- organisation
  /** The initial departments and agents, created once (afterwards they are yours to edit). */
  seed(): boolean {
    if ((this.db.prepare('SELECT count(*) AS n FROM wf_departments').get() as { n: number }).n) return false
    const at = this.now()
    const tx = this.db.transaction(() => {
      SEED_ORG.forEach((d, i) => {
        this.db.prepare('INSERT INTO wf_departments (id, name, objective, director_id, kg_branch, status, builtin, created_by, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)').run(d.id, d.name, d.objective, d.director.id, d.kgBranch, 'active', 'system', i, at, at)
        for (const [a, kind] of [[d.director, 'director'], ...d.agents.map((x) => [x, 'specialist'] as const)] as const)
          this.insertAgent({ id: a.id, name: a.name, departmentId: d.id, role: a.role, specialization: a.specialization, kind, supervisorId: kind === 'director' ? null : d.director.id, objective: kind === 'director' ? d.objective : a.specialization, instructions: instructionsFor(a, d.name), capabilities: a.capabilities, tools: a.tools, maxLevel: a.maxLevel, modelTier: a.modelTier, createdBy: 'system' })
      })
    })
    tx()
    this.history('organisation', 'seed', 'create', null, { departments: SEED_ORG.length, agents: SEED_ORG.reduce((n, d) => n + d.agents.length + 1, 0) }, 'system', 'Initial organisation')
    return true
  }

  /** Built-in departments added in later versions join existing organisations once (a department the user
   *  archived keeps its row, so it is not re-added). */
  ensureBuiltins(): string[] {
    const have = new Set((this.db.prepare('SELECT id FROM wf_departments').all() as { id: string }[]).map((r) => r.id))
    if (!have.size) return []
    const missing = SEED_ORG.filter((d) => !have.has(d.id) && !this.db.prepare('SELECT 1 FROM wf_agents WHERE id = ?').get(d.director.id))
    this.ensureBuiltinAgents(have)
    if (!missing.length) return []
    const at = this.now()
    this.db.transaction(() => {
      for (const d of missing) {
        const sort = (this.db.prepare('SELECT coalesce(max(sort), 0) + 1 AS s FROM wf_departments').get() as { s: number }).s
        this.db.prepare('INSERT INTO wf_departments (id, name, objective, director_id, kg_branch, status, builtin, created_by, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)').run(d.id, d.name, d.objective, d.director.id, d.kgBranch, 'active', 'system', sort, at, at)
        for (const [a, kind] of [[d.director, 'director'], ...d.agents.map((x) => [x, 'specialist'] as const)] as const)
          if (!this.db.prepare('SELECT 1 FROM wf_agents WHERE id = ?').get(a.id)) this.insertAgent({ id: a.id, name: a.name, departmentId: d.id, role: a.role, specialization: a.specialization, kind, supervisorId: kind === 'director' ? null : d.director.id, objective: kind === 'director' ? d.objective : a.specialization, instructions: instructionsFor(a, d.name), capabilities: a.capabilities, tools: a.tools, maxLevel: a.maxLevel, modelTier: a.modelTier, createdBy: 'system' })
      }
    })()
    for (const d of missing) this.history('department', d.id, 'create', null, { name: d.name, agents: d.agents.length + 1 }, 'system', 'New built-in department')
    return missing.map((d) => d.id)
  }
  /** The same for one agent added to a department that was there already. Agents are archived, never deleted, so one the user put away is not added again. */
  private ensureBuiltinAgents(have: Set<string>): void {
    for (const d of SEED_ORG) {
      if (!have.has(d.id) || this.department(d.id)?.status !== 'active') continue
      for (const a of d.agents) {
        if (this.db.prepare('SELECT 1 FROM wf_agents WHERE id = ?').get(a.id)) continue
        const kind = 'specialist' as const
        this.insertAgent({ id: a.id, name: a.name, departmentId: d.id, role: a.role, specialization: a.specialization, kind, supervisorId: d.director.id, objective: a.specialization, instructions: instructionsFor(a, d.name), capabilities: a.capabilities, tools: a.tools, maxLevel: a.maxLevel, modelTier: a.modelTier, createdBy: 'system' })
        this.history('agent', a.id, 'create', null, { name: a.name, department: d.name }, 'system', 'New built-in agent')
      }
    }
  }

  departments(o: { includeArchived?: boolean } = {}): Department[] {
    return (this.db.prepare(`SELECT * FROM wf_departments ${o.includeArchived ? '' : "WHERE status = 'active'"} ORDER BY sort, name`).all() as Row[]).map((r) => fromRow<Department>(r)!)
  }
  department(id: string): Department | null {
    return fromRow<Department>(this.db.prepare('SELECT * FROM wf_departments WHERE id = ?').get(id) as Row | undefined)
  }
  insertDepartment(d: { id: string; name: string; objective: string; kgBranch: string; createdBy: Department['createdBy'] }): Department {
    const at = this.now()
    const sort = (this.db.prepare('SELECT coalesce(max(sort), 0) + 1 AS s FROM wf_departments').get() as { s: number }).s
    this.db.prepare('INSERT INTO wf_departments (id, name, objective, director_id, kg_branch, status, builtin, created_by, sort, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, 0, ?, ?, ?, ?)').run(d.id, d.name, d.objective, d.kgBranch, 'active', d.createdBy, sort, at, at)
    const out = this.department(d.id)!
    this.history('department', d.id, 'create', null, out, d.createdBy)
    return out
  }
  updateDepartment(id: string, patch: Partial<Pick<Department, 'name' | 'objective' | 'directorId' | 'status' | 'kgBranch'>>, actor: string, reason = ''): Department {
    const before = this.department(id)
    if (!before) throw new Error(`No department “${id}”.`)
    const row = toRow({ ...patch, updatedAt: this.now() })
    this.db.prepare(`UPDATE wf_departments SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id })
    const after = this.department(id)!
    this.history('department', id, patch.status === 'archived' ? 'archive' : 'update', before, after, actor, reason)
    return after
  }

  agents(o: { departmentId?: string; includeArchived?: boolean; templates?: boolean } = {}): Agent[] {
    const where: string[] = []
    const args: unknown[] = []
    if (!o.includeArchived) where.push("lifecycle = 'active'")
    if (o.templates !== undefined) (where.push('is_template = ?'), args.push(o.templates ? 1 : 0))
    if (o.departmentId) (where.push('department_id = ?'), args.push(o.departmentId))
    return (this.db.prepare(`SELECT * FROM wf_agents ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE kind WHEN 'director' THEN 0 WHEN 'specialist' THEN 1 ELSE 2 END, name`).all(...args) as Row[]).map((r) => fromRow<Agent>(r)!)
  }
  agent(id: string): Agent | null {
    return fromRow<Agent>(this.db.prepare('SELECT * FROM wf_agents WHERE id = ?').get(id) as Row | undefined)
  }
  insertAgent(a: Pick<Agent, 'name' | 'departmentId' | 'role' | 'specialization' | 'kind' | 'supervisorId' | 'objective' | 'instructions' | 'capabilities' | 'tools' | 'maxLevel' | 'modelTier' | 'createdBy'> & { id?: string; createdFor?: string | null; isTemplate?: boolean; templateId?: string | null; memory?: Agent['memory'] }): Agent {
    const at = this.now()
    const id = a.id ?? `${a.departmentId}-${a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${randomUUID().slice(0, 6)}`
    const row = toRow({ id, name: a.name.slice(0, 80), departmentId: a.departmentId, role: a.role.slice(0, 120), specialization: a.specialization.slice(0, 300), kind: a.kind, supervisorId: a.supervisorId, objective: a.objective.slice(0, 500), instructions: a.instructions.slice(0, 4000), capabilities: a.capabilities.slice(0, 12), tools: a.tools.slice(0, 40), maxLevel: a.maxLevel, modelTier: a.modelTier, memory: a.memory ?? { agent: true, department: true, global: true }, lifecycle: 'active', isTemplate: !!a.isTemplate, templateId: a.templateId ?? null, state: 'idle', stateDetail: '', createdBy: a.createdBy, createdFor: a.createdFor ?? null, version: 1, createdAt: at, updatedAt: at })
    this.db.prepare(`INSERT INTO wf_agents (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((k) => `@${k}`).join(', ')})`).run(row)
    const out = this.agent(id)!
    this.history('agent', id, 'create', null, out, a.createdBy === 'system' ? 'system' : a.createdBy)
    return out
  }
  /** A versioned change to an agent's profile (state changes are not versioned; see setState). */
  updateAgent(id: string, patch: Partial<Pick<Agent, 'name' | 'departmentId' | 'role' | 'specialization' | 'supervisorId' | 'objective' | 'instructions' | 'capabilities' | 'tools' | 'maxLevel' | 'modelTier' | 'memory' | 'lifecycle' | 'isTemplate' | 'kind' | 'createdFor'>>, actor: string, reason = ''): Agent {
    const before = this.agent(id)
    if (!before) throw new Error(`No agent “${id}”.`)
    const row = toRow({ ...patch, version: before.version + 1, updatedAt: this.now(), ...(patch.lifecycle === 'archived' ? { archivedAt: this.now() } : patch.lifecycle === 'active' ? { archivedAt: null } : {}) })
    this.db.prepare(`UPDATE wf_agents SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id })
    const after = this.agent(id)!
    this.history('agent', id, patch.lifecycle === 'archived' ? 'archive' : patch.lifecycle === 'active' && before.lifecycle === 'archived' ? 'restore' : 'update', before, after, actor, reason)
    return after
  }
  setState(id: string, state: AgentState, detail = '', taskId: string | null = null): void {
    this.db.prepare('UPDATE wf_agents SET state = ?, state_detail = ?, current_task_id = ? WHERE id = ?').run(state, detail.slice(0, 300), taskId, id)
  }

  // ---------------------------------------------------------------- missions and tasks
  missions(o: { status?: string[]; limit?: number } = {}): Mission[] {
    const where = o.status?.length ? `WHERE status IN (${o.status.map(() => '?').join(',')})` : ''
    return (this.db.prepare(`SELECT * FROM wf_missions ${where} ORDER BY CASE WHEN status IN ('running','verifying','planning','awaiting_approval','paused') THEN 0 ELSE 1 END, updated_at DESC LIMIT ?`).all(...(o.status ?? []), o.limit ?? 100) as Row[]).map((r) => fromRow<Mission>(r)!)
  }
  mission(id: string): Mission | null {
    return fromRow<Mission>(this.db.prepare('SELECT * FROM wf_missions WHERE id = ?').get(id) as Row | undefined)
  }
  insertMission(m: Pick<Mission, 'title' | 'objective' | 'origin' | 'priority' | 'budgetTokens' | 'budgetUsd'> & { deadline?: string | null; scheduleId?: string | null; status?: Mission['status']; shape?: Mission['shape']; maxParallel?: number | null; plan?: Mission['plan'] }): Mission {
    const at = this.now()
    const id = randomUUID()
    const row = toRow({ id, title: m.title.slice(0, 200), objective: m.objective.slice(0, 6000), status: m.status ?? 'planning', origin: m.origin, scheduleId: m.scheduleId ?? null, priority: m.priority, deadline: m.deadline ?? null, plan: m.plan ?? {}, shape: m.shape ?? 'mission', maxParallel: m.maxParallel ?? null, budgetTokens: m.budgetTokens, budgetUsd: m.budgetUsd, usedInput: 0, usedOutput: 0, usedUsd: 0, usdKnown: true, createdAt: at, updatedAt: at })
    this.db.prepare(`INSERT INTO wf_missions (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((k) => `@${k}`).join(', ')})`).run(row)
    return this.mission(id)!
  }
  updateMission(id: string, patch: Partial<Omit<Mission, 'id' | 'createdAt'>>): Mission {
    const row = toRow({ ...patch, updatedAt: this.now() })
    this.db.prepare(`UPDATE wf_missions SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id })
    return this.mission(id)!
  }

  tasks(missionId: string): WfTask[] {
    return (this.db.prepare('SELECT * FROM wf_tasks WHERE mission_id = ? ORDER BY depth, created_at, rowid').all(missionId) as Row[]).map((r) => fromRow<WfTask>(r)!)
  }
  task(id: string): WfTask | null {
    return fromRow<WfTask>(this.db.prepare('SELECT * FROM wf_tasks WHERE id = ?').get(id) as Row | undefined)
  }
  tasksWhere(status: string[], limit = 200): WfTask[] {
    return (this.db.prepare(`SELECT * FROM wf_tasks WHERE status IN (${status.map(() => '?').join(',')}) ORDER BY priority, created_at LIMIT ?`).all(...status, limit) as Row[]).map((r) => fromRow<WfTask>(r)!)
  }
  insertTask(t: Pick<WfTask, 'missionId' | 'key' | 'title' | 'objective' | 'kind' | 'departmentId' | 'agentId' | 'dependsOn'> & Partial<Pick<WfTask, 'parentId' | 'deliverable' | 'toolCeiling' | 'important' | 'priority' | 'depth' | 'maxAttempts' | 'deadline' | 'locks'>>): WfTask {
    const at = this.now()
    const id = randomUUID()
    const row = toRow({ id, missionId: t.missionId, parentId: t.parentId ?? null, key: t.key, title: t.title.slice(0, 200), objective: t.objective.slice(0, 4000), deliverable: (t.deliverable ?? '').slice(0, 400), kind: t.kind, departmentId: t.departmentId, agentId: t.agentId, dependsOn: t.dependsOn, toolCeiling: t.toolCeiling ?? null, important: !!t.important, status: 'pending', priority: t.priority ?? 3, depth: t.depth ?? 0, attempts: 0, maxAttempts: t.maxAttempts ?? 3, revisions: 0, evidence: [], deadline: t.deadline ?? null, locks: t.locks ?? [], tried: [], stage: 'Waiting for its turn', createdAt: at, updatedAt: at })
    this.db.prepare(`INSERT INTO wf_tasks (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((k) => `@${k}`).join(', ')})`).run(row)
    return this.task(id)!
  }
  updateTask(id: string, patch: Partial<Omit<WfTask, 'id' | 'missionId' | 'createdAt'>>): WfTask {
    const row = toRow({ ...patch, updatedAt: this.now() })
    this.db.prepare(`UPDATE wf_tasks SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id })
    return this.task(id)!
  }

  // ---------------------------------------------------------------- executions: one row each time a task runs
  startRun(r: { taskId: string; missionId: string; agentId: string | null; attempt: number; queuedMs: number }): number {
    return Number(this.db.prepare('INSERT INTO wf_runs (task_id, mission_id, agent_id, attempt, started_at, queued_ms) VALUES (?, ?, ?, ?, ?, ?)').run(r.taskId, r.missionId, r.agentId, r.attempt, this.now(), Math.round(r.queuedMs)).lastInsertRowid)
  }
  endRun(id: number, outcome: string, m: { calls: number; ms: number; heldBack: number }, note = ''): void {
    this.db.prepare("UPDATE wf_runs SET ended_at = ?, outcome = ?, model_calls = ?, model_ms = ?, held_back_ms = ?, note = ? WHERE id = ? AND outcome = 'running'").run(this.now(), outcome, m.calls, Math.round(m.ms), Math.round(m.heldBack), note.slice(0, 400), id)
  }
  /** Runs a previous JARVIS process left open: they ended when it did, which is not known exactly, so they get their last sign of life. */
  closeRuns(): number {
    return this.db.prepare("UPDATE wf_runs SET outcome = 'interrupted', ended_at = max(started_at, coalesce((SELECT max(u.at) FROM wf_usage u WHERE u.task_id = wf_runs.task_id AND u.at >= wf_runs.started_at), started_at)) WHERE outcome = 'running'").run().changes
  }
  runs(o: { taskId?: string; missionId?: string; since?: string; limit?: number } = {}): RunRow[] {
    const w: string[] = [], a: unknown[] = []
    if (o.taskId) { w.push('task_id = ?'); a.push(o.taskId) }
    if (o.missionId) { w.push('mission_id = ?'); a.push(o.missionId) }
    if (o.since) { w.push('(started_at >= ? OR ended_at IS NULL)'); a.push(o.since) }
    return (this.db.prepare(`SELECT * FROM wf_runs ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...a, o.limit ?? 200) as Row[]).map((r) => fromRow<RunRow>(r)!)
  }
  /** The AI requests of one task, newest first. */
  calls(taskId: string): { at: string; model: string; purpose: string; input: number; output: number; ms: number; ok: boolean; error: string | null }[] {
    return (this.db.prepare('SELECT at, model, purpose, input_tokens, output_tokens, ms, ok, error FROM wf_usage WHERE task_id = ? ORDER BY id DESC LIMIT 60').all(taskId) as Row[]).map((r) => ({ at: r.at as string, model: r.model as string, purpose: r.purpose as string, input: r.input_tokens as number, output: r.output_tokens as number, ms: r.ms as number, ok: !!r.ok, error: (r.error as string | null) ?? null }))
  }
  attach(taskId: string, a: { name: string; text: string }): void { this.db.prepare('INSERT OR REPLACE INTO wf_attachments (task_id, name, text) VALUES (?, ?, ?)').run(taskId, a.name.slice(0, 160), a.text) }
  attachment(taskId: string): { name: string; text: string } | null { return (this.db.prepare('SELECT name, text FROM wf_attachments WHERE task_id = ?').get(taskId) as { name: string; text: string } | undefined) ?? null }

  // ---------------------------------------------------------------- communication
  addMessage(m: Omit<WfMessage, 'id' | 'createdAt'>): WfMessage {
    const id = Number(this.db.prepare('INSERT INTO wf_messages (mission_id, task_id, sender, recipient, type, subject, body, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(m.missionId, m.taskId, m.sender, m.recipient, m.type, m.subject.slice(0, 200), m.body.slice(0, 6000), JSON.stringify(m.evidence.slice(0, 20)), this.now()).lastInsertRowid)
    return fromRow<WfMessage>(this.db.prepare('SELECT * FROM wf_messages WHERE id = ?').get(id) as Row)!
  }
  messages(o: { missionId?: string; types?: string[]; agentId?: string; limit?: number; beforeId?: number } = {}): WfMessage[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.missionId) (where.push('mission_id = ?'), args.push(o.missionId))
    if (o.types?.length) (where.push(`type IN (${o.types.map(() => '?').join(',')})`), args.push(...o.types))
    if (o.agentId) (where.push('(sender = ? OR recipient = ?)'), args.push(o.agentId, o.agentId))
    if (o.beforeId) (where.push('id < ?'), args.push(o.beforeId))
    return (this.db.prepare(`SELECT * FROM wf_messages ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, o.limit ?? 100) as Row[]).map((r) => fromRow<WfMessage>(r)!)
  }

  // ---------------------------------------------------------------- approvals
  addApproval(a: Omit<WfApproval, 'id' | 'status' | 'outcome' | 'createdAt' | 'decidedAt'>): WfApproval {
    const id = randomUUID()
    this.db.prepare("INSERT INTO wf_approvals (id, mission_id, task_id, agent_id, level, tool, input, action, why, systems, reversible, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)").run(id, a.missionId, a.taskId, a.agentId, a.level, a.tool, JSON.stringify(a.input ?? {}), a.action.slice(0, 500), a.why.slice(0, 1500), a.systems.slice(0, 300), a.reversible.slice(0, 300), this.now())
    return this.approval(id)!
  }
  approval(id: string): WfApproval | null {
    return fromRow<WfApproval>(this.db.prepare('SELECT * FROM wf_approvals WHERE id = ?').get(id) as Row | undefined)
  }
  approvals(o: { status?: string[]; missionId?: string; taskId?: string; limit?: number } = {}): WfApproval[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.status?.length) (where.push(`status IN (${o.status.map(() => '?').join(',')})`), args.push(...o.status))
    if (o.missionId) (where.push('mission_id = ?'), args.push(o.missionId))
    if (o.taskId) (where.push('task_id = ?'), args.push(o.taskId))
    return (this.db.prepare(`SELECT * FROM wf_approvals ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`).all(...args, o.limit ?? 100) as Row[]).map((r) => fromRow<WfApproval>(r)!)
  }
  updateApproval(id: string, patch: Partial<Pick<WfApproval, 'status' | 'outcome' | 'decidedAt'>>): WfApproval {
    const row = toRow(patch)
    this.db.prepare(`UPDATE wf_approvals SET ${Object.keys(row).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...row, id })
    return this.approval(id)!
  }

  // ---------------------------------------------------------------- memory
  addMemory(m: Omit<WfMemory, 'id' | 'createdAt' | 'updatedAt' | 'supersededBy' | 'correction' | 'nexusMemoryId'> & { nexusMemoryId?: number | null }): WfMemory {
    const at = this.now()
    // The same fact in the same scope is stored once.
    const dupe = this.db.prepare('SELECT id FROM wf_memory WHERE scope = ? AND scope_id = ? AND content = ? AND superseded_by IS NULL').get(m.scope, m.scopeId, m.content.slice(0, 2000)) as { id: number } | undefined
    if (dupe) return this.memory(dupe.id)!
    const id = Number(this.db.prepare('INSERT INTO wf_memory (scope, scope_id, kind, content, source_mission, source_task, source_agent, verified, access, nexus_memory_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(m.scope, m.scopeId, m.kind, m.content.slice(0, 2000), m.sourceMission, m.sourceTask, m.sourceAgent, m.verified ? 1 : 0, m.access, m.nexusMemoryId ?? null, at, at).lastInsertRowid)
    return this.memory(id)!
  }
  memory(id: number): WfMemory | null {
    return fromRow<WfMemory>(this.db.prepare('SELECT * FROM wf_memory WHERE id = ?').get(id) as Row | undefined)
  }
  memories(o: { scopes: { scope: WfMemory['scope']; scopeId: string }[]; query?: string; limit?: number; access?: string[]; includeSuperseded?: boolean }): WfMemory[] {
    if (!o.scopes.length) return []
    const where = [`(${o.scopes.map(() => '(scope = ? AND scope_id = ?)').join(' OR ')})`]
    const args: unknown[] = o.scopes.flatMap((s) => [s.scope, s.scopeId])
    if (!o.includeSuperseded) where.push('superseded_by IS NULL')
    if (o.access?.length) (where.push(`access IN (${o.access.map(() => '?').join(',')})`), args.push(...o.access))
    const words = (o.query ?? '').toLowerCase().match(/[a-z0-9]{3,}/g)?.slice(0, 8) ?? []
    const rows = (this.db.prepare(`SELECT * FROM wf_memory WHERE ${where.join(' AND ')} ORDER BY verified DESC, id DESC LIMIT 400`).all(...args) as Row[]).map((r) => fromRow<WfMemory>(r)!)
    if (!words.length) return rows.slice(0, o.limit ?? 20)
    const score = (m: WfMemory) => words.filter((w) => m.content.toLowerCase().includes(w)).length
    return rows
      .map((m) => ({ m, s: score(m) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || Number(b.m.verified) - Number(a.m.verified))
      .slice(0, o.limit ?? 20)
      .map((x) => x.m)
  }
  /** A correction never deletes: the old memory is superseded by the corrected one, which records why. */
  correctMemory(id: number, content: string, why: string, actor: string): WfMemory {
    const old = this.memory(id)
    if (!old) throw new Error(`No workforce memory #${id}.`)
    const at = this.now()
    const nid = Number(this.db.prepare('INSERT INTO wf_memory (scope, scope_id, kind, content, source_mission, source_task, source_agent, verified, access, correction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(old.scope, old.scopeId, old.kind, content.slice(0, 2000), old.sourceMission, old.sourceTask, actor, actor === 'user' ? 1 : 0, old.access, why.slice(0, 500), at, at).lastInsertRowid)
    this.db.prepare('UPDATE wf_memory SET superseded_by = ?, updated_at = ? WHERE id = ?').run(nid, at, id)
    this.history('memory', String(id), 'correct', old, this.memory(nid), actor, why)
    return this.memory(nid)!
  }

  // ---------------------------------------------------------------- usage
  addUsage(u: { missionId: string | null; taskId: string | null; agentId: string | null; purpose: string; model: string; tier: string; input: number; output: number; reported: boolean; usd: number | null; ok: boolean; ms: number; error?: string | null }): void {
    this.db.prepare('INSERT INTO wf_usage (at, mission_id, task_id, agent_id, purpose, model, tier, input_tokens, output_tokens, usage_reported, usd, ok, ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(this.now(), u.missionId, u.taskId, u.agentId, u.purpose, u.model, u.tier, u.input, u.output, u.reported ? 1 : 0, u.usd, u.ok ? 1 : 0, Math.round(u.ms), u.error?.slice(0, 300) ?? null)
    if (u.missionId) {
      this.db.prepare('UPDATE wf_missions SET used_input = used_input + ?, used_output = used_output + ?, used_usd = used_usd + ?, usd_known = CASE WHEN ? THEN usd_known ELSE 0 END WHERE id = ?').run(u.input, u.output, u.usd ?? 0, u.usd === null ? 0 : 1, u.missionId)
    }
    if (u.taskId) this.db.prepare('UPDATE wf_tasks SET used_input = used_input + ?, used_output = used_output + ?, model = ? WHERE id = ?').run(u.input, u.output, u.model, u.taskId)
  }
  tokensSince(iso: string): number {
    return (this.db.prepare('SELECT coalesce(sum(input_tokens + output_tokens), 0) AS n FROM wf_usage WHERE at >= ?').get(iso) as { n: number }).n
  }
  usageSummary(sinceIso: string): { calls: number; errors: number; input: number; output: number; usd: number; unpriced: number; unreported: number; byModel: { model: string; tier: string; calls: number; input: number; output: number; usd: number | null; errors: number; avgMs: number }[]; byDay: { day: string; tokens: number; usd: number; calls: number }[] } {
    const t = this.db.prepare('SELECT count(*) AS calls, sum(1 - ok) AS errors, coalesce(sum(input_tokens), 0) AS input, coalesce(sum(output_tokens), 0) AS output, coalesce(sum(usd), 0) AS usd, sum(usd IS NULL) AS unpriced, sum(1 - usage_reported) AS unreported FROM wf_usage WHERE at >= ?').get(sinceIso) as Row
    const byModel = (this.db.prepare('SELECT model, tier, count(*) AS calls, sum(input_tokens) AS input, sum(output_tokens) AS output, CASE WHEN sum(usd IS NULL) > 0 THEN NULL ELSE sum(usd) END AS usd, sum(1 - ok) AS errors, avg(ms) AS avgMs FROM wf_usage WHERE at >= ? GROUP BY model, tier ORDER BY calls DESC').all(sinceIso) as Row[]).map((r) => ({ model: r.model as string, tier: r.tier as string, calls: r.calls as number, input: r.input as number, output: r.output as number, usd: r.usd as number | null, errors: r.errors as number, avgMs: Math.round(r.avgMs as number) }))
    const byDay = (this.db.prepare("SELECT substr(at, 1, 10) AS day, sum(input_tokens + output_tokens) AS tokens, coalesce(sum(usd), 0) AS usd, count(*) AS calls FROM wf_usage WHERE at >= ? GROUP BY day ORDER BY day").all(sinceIso) as Row[]).map((r) => ({ day: r.day as string, tokens: r.tokens as number, usd: r.usd as number, calls: r.calls as number }))
    return { calls: (t.calls as number) ?? 0, errors: (t.errors as number) ?? 0, input: t.input as number, output: t.output as number, usd: t.usd as number, unpriced: (t.unpriced as number) ?? 0, unreported: (t.unreported as number) ?? 0, byModel, byDay }
  }

  // ---------------------------------------------------------------- performance
  agentStats(agentId: string, sinceIso?: string): AgentStats {
    const since = sinceIso ?? '0000'
    const r = this.db.prepare(`SELECT
        sum(status IN ('completed','failed')) AS finished,
        sum(status = 'completed') AS completed,
        sum(status = 'failed') AS failed,
        sum(json_extract(verification, '$.passed') = 1) AS vp,
        sum(json_extract(verification, '$.passed') = 0) AS vf,
        sum(verification IS NOT NULL AND json_type(verification, '$.passed') = 'null') AS vu,
        sum(review IS NOT NULL) AS reviews,
        coalesce(sum(json_extract(review, '$.score')), 0) AS rsum,
        coalesce(sum(max(attempts - 1, 0)), 0) AS retries,
        coalesce(sum(revisions), 0) AS revisions,
        avg(CASE WHEN completed_at IS NOT NULL AND started_at IS NOT NULL THEN (julianday(completed_at) - julianday(started_at)) * 86400000 END) AS avgMs,
        coalesce(sum(used_input + used_output), 0) AS tokens
      FROM wf_tasks WHERE agent_id = ? AND updated_at >= ?`).get(agentId, since) as Row
    const corrections = (this.db.prepare("SELECT count(*) AS n FROM wf_memory WHERE scope = 'agent' AND scope_id = ? AND kind IN ('correction','feedback') AND created_at >= ?").get(agentId, since) as { n: number }).n
    const n = (k: string) => Number(r[k] ?? 0)
    return { finished: n('finished'), completed: n('completed'), failed: n('failed'), verifiedPassed: n('vp'), verifiedFailed: n('vf'), unverifiable: n('vu'), reviews: n('reviews'), reviewScoreSum: n('rsum'), retries: n('retries'), revisions: n('revisions'), corrections, avgMs: r.avgMs === null || r.avgMs === undefined ? null : Math.round(Number(r.avgMs)), tokens: n('tokens') }
  }

  // ---------------------------------------------------------------- schedules
  schedules(): WfSchedule[] {
    return (this.db.prepare('SELECT * FROM wf_schedules ORDER BY created_at').all() as Row[]).map((r) => fromRow<WfSchedule>(r)!)
  }
  schedule(id: string): WfSchedule | null {
    return fromRow<WfSchedule>(this.db.prepare('SELECT * FROM wf_schedules WHERE id = ?').get(id) as Row | undefined)
  }
  saveSchedule(s: Pick<WfSchedule, 'title' | 'objective' | 'recur' | 'event' | 'enabled' | 'budgetTokens'> & { id?: string }, actor: string): WfSchedule {
    const at = this.now()
    const before = s.id ? this.schedule(s.id) : null
    const id = s.id ?? randomUUID()
    if (before) this.db.prepare('UPDATE wf_schedules SET title = ?, objective = ?, recur = ?, event = ?, enabled = ?, budget_tokens = ?, updated_at = ? WHERE id = ?').run(s.title.slice(0, 160), s.objective.slice(0, 4000), s.recur, s.event, s.enabled ? 1 : 0, s.budgetTokens, at, id)
    else this.db.prepare('INSERT INTO wf_schedules (id, title, objective, recur, event, enabled, budget_tokens, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, s.title.slice(0, 160), s.objective.slice(0, 4000), s.recur, s.event, s.enabled ? 1 : 0, s.budgetTokens, at, at)
    const after = this.schedule(id)!
    this.history('schedule', id, before ? 'update' : 'create', before, after, actor)
    return after
  }
  markScheduleRun(id: string, missionId: string): void {
    this.db.prepare('UPDATE wf_schedules SET last_mission_id = ?, last_run_at = ? WHERE id = ?').run(missionId, this.now(), id)
  }
  deleteSchedule(id: string, actor: string): void {
    const before = this.schedule(id)
    this.db.prepare('DELETE FROM wf_schedules WHERE id = ?').run(id)
    this.history('schedule', id, 'delete', before, null, actor)
  }

  /** Name of an agent id, or JARVIS / a department. */
  nameOf(id: string | null): string {
    if (!id || id === JARVIS) return 'JARVIS'
    if (id === 'mission') return 'Mission board'
    return this.agent(id)?.name ?? this.department(id)?.name ?? id
  }
}
