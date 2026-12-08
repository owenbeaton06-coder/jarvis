// Autonomy & Risk Management service: the single gate for consequential autonomous actions, the audit
// trail, and automation rules (trigger → action) that run on the existing job engine.
//   LOW: runs; recorded.   MEDIUM: runs only with a rollback point; recorded.
//   HIGH: asks the user (this action only).   CRITICAL: asks twice.
import type Database from 'better-sqlite3'
import type { MainEvent } from '@shared/types'
import { assessRisk, ruleMatches, type ActionDescriptor, type AuditEntry, type RiskAssessment, type WorkflowAction, type WorkflowRule, type WorkflowTrigger } from '@shared/autonomy'
import { createHash, randomUUID } from 'node:crypto'
import type { ApprovalNeed, ApprovalOutcome } from '../tools/registry'

/** The user said no. */
export class ActionDeclined extends Error {}
export class ActionBlocked extends Error {}
/** Nobody answered (or the request was cancelled): nothing was done. */
export class ActionNotApproved extends Error {}
/** A background job's high-risk action is parked until the user approves that job. */
export class ApprovalPending extends Error {
  constructor(
    message: string,
    readonly jobId: string
  ) {
    super(message)
  }
}

const SECRETISH = /\b(sk-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9]{12,}|ghp_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/g
/** Redact anything that looks like a credential before it is logged. */
export const redact = (s: string) => s.replace(SECRETISH, '[redacted]')

export interface AutonomyDeps {
  db: Database.Database
  approvals: { request(tool: string, need: ApprovalNeed, signal?: AbortSignal): Promise<boolean>; decide?(tool: string, need: ApprovalNeed, signal?: AbortSignal): Promise<ApprovalOutcome> }
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  /** Run a workflow action (registered by the modules). */
  actions?: Partial<Record<WorkflowAction, (rule: WorkflowRule, data: Record<string, unknown>) => Promise<string>>>
  /** Recurring schedules on the job engine (key, rule, enabled). */
  schedule?: (key: string, title: string, recur: string, payload: Record<string, unknown>, enabled: boolean) => void
  now?: () => Date
}

export class AutonomyService {
  constructor(private d: AutonomyDeps) {}

  private now(): string {
    return (this.d.now?.() ?? new Date()).toISOString()
  }

  assess(a: ActionDescriptor): RiskAssessment {
    return assessRisk(a)
  }

  private write(e: Omit<AuditEntry, 'id' | 'at'>): number {
    const id = Number(
      this.d.db
        .prepare('INSERT INTO autonomy_audit (at, module, action, level, what, why, target, files, tests, result, detail, rollback) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(this.now(), e.module, e.action, e.level, redact(e.what).slice(0, 500), redact(e.why).slice(0, 1000), e.target, JSON.stringify(e.files.slice(0, 200)), e.tests, e.result, redact(e.detail).slice(0, 4000), e.rollback).lastInsertRowid
    )
    this.d.emit({ type: 'data-changed', entity: 'autonomy' as never })
    return id
  }

  private finish(id: number, patch: { result: AuditEntry['result']; detail?: string; files?: string[]; tests?: string | null; rollback?: string | null }): void {
    this.d.db.prepare('UPDATE autonomy_audit SET result = ?, detail = COALESCE(?, detail), files = COALESCE(?, files), tests = COALESCE(?, tests), rollback = COALESCE(?, rollback) WHERE id = ?').run(patch.result, patch.detail ? redact(patch.detail).slice(0, 4000) : null, patch.files ? JSON.stringify(patch.files.slice(0, 200)) : null, patch.tests ?? null, patch.rollback ?? null, id)
    this.d.emit({ type: 'data-changed', entity: 'autonomy' as never })
  }

  /**
   * Perform one autonomous action under its risk level. `rollback` describes how to undo it (required
   * for MEDIUM). Approval of this action does not carry over to any other.
   */
  async perform<T>(o: { module: AuditEntry['module']; action: ActionDescriptor; what: string; why: string; rollback?: string | null; signal?: AbortSignal; consequences?: string; /** The background job doing this: lets an unanswered HIGH-risk request park the job instead of failing. */ jobId?: string | null }, fn: () => Promise<{ value: T; detail?: string; files?: string[]; tests?: string | null }>): Promise<T> {
    const r = assessRisk(o.action)
    const base = { module: o.module, action: o.action.kind, level: r.level, what: o.what, why: o.why, target: o.action.target ?? null, files: o.action.files ?? [], tests: null, detail: r.reasons.join('; '), rollback: o.rollback ?? null }
    if (r.level === 'medium' && !o.rollback) {
      this.write({ ...base, result: 'blocked', detail: `${base.detail}. Blocked: medium-risk actions need a rollback point.` })
      throw new ActionBlocked(`Not done: “${o.what}” is medium risk and has no rollback point.`)
    }
    if (r.needsApproval) {
      // Bound to this exact action: approval of one action never authorizes another.
      const key = createHash('sha256').update(JSON.stringify([o.module, o.action.kind, o.action.target ?? null, o.what, o.action.files ?? []])).digest('hex')
      const parkable = !!o.jobId && r.level === 'high' // CRITICAL actions are never parked: they always need two live confirmations.
      const grant = parkable ? (this.d.db.prepare("SELECT id FROM approvals WHERE action_key = ? AND job_id = ? AND status = 'granted'").get(key, o.jobId) as { id: string } | undefined) : undefined
      if (grant) this.d.db.prepare("UPDATE approvals SET status = 'used', resolved_at = ? WHERE id = ?").run(this.now(), grant.id)
      else
        for (let i = 0; i < r.confirmations; i++) {
          const need: ApprovalNeed = {
            title: i === 0 ? `${r.level === 'critical' ? 'CRITICAL' : 'High-risk'} action: ${o.what}` : `Confirm again — ${o.what} cannot be undone`,
            detail: `${o.what}\n\nWhy: ${o.why}\nRisk: ${r.reasons.join('; ')}${o.consequences ? `\nWhat could go wrong: ${o.consequences}` : ''}${o.rollback ? `\nUndo: ${o.rollback}` : '\nUndo: not possible'}`,
            danger: true,
            why: o.why,
            level: 3,
            reversible: o.rollback ?? 'No'
          }
          const outcome: ApprovalOutcome = this.d.approvals.decide ? await this.d.approvals.decide(`autonomy:${o.action.kind}`, need, o.signal) : (await this.d.approvals.request(`autonomy:${o.action.kind}`, need, o.signal)) ? 'approved' : 'declined'
          if (outcome === 'approved') continue
          if (outcome === 'declined') {
            this.write({ ...base, result: 'declined' })
            throw new ActionDeclined(`You declined: ${o.what}.`)
          }
          if (outcome === 'expired' && parkable && i === 0) {
            this.d.db.prepare("INSERT INTO approvals (id, tool, request, status, action_key, job_id, created_at) VALUES (?, ?, ?, 'awaiting', ?, ?, ?)").run(randomUUID(), `autonomy:${o.action.kind}`, JSON.stringify(need), key, o.jobId, this.now())
            this.write({ ...base, result: 'awaiting-approval', detail: `${base.detail}. Nobody answered; the job is waiting for your approval.` })
            throw new ApprovalPending(`Waiting for your approval: ${o.what}`, o.jobId!)
          }
          this.write({ ...base, result: outcome === 'expired' ? 'expired' : 'cancelled', detail: `${base.detail}. ${outcome === 'expired' ? 'Nobody answered within 5 minutes' : 'Cancelled before an answer'}; nothing was done.` })
          throw new ActionNotApproved(`Not done: ${outcome === 'expired' ? 'nobody approved' : 'the approval request was cancelled for'} “${o.what}”.`)
        }
    }
    const id = this.write({ ...base, result: 'running' })
    try {
      const out = await fn()
      this.finish(id, { result: 'done', detail: out.detail ? `${base.detail}. ${out.detail}` : undefined, files: out.files, tests: out.tests ?? null })
      return out.value
    } catch (e) {
      this.finish(id, { result: 'failed', detail: `${base.detail}. ${e instanceof Error ? e.message : String(e)}` })
      throw e
    }
  }

  /** The user approved a parked job: its waiting action may now run (once). */
  grantForJob(jobId: string): number {
    return Number(this.d.db.prepare("UPDATE approvals SET status = 'granted', resolved_at = ? WHERE job_id = ? AND status = 'awaiting'").run(this.now(), jobId).changes)
  }

  /** The user cancelled a parked job: its waiting action is declined. */
  declineForJob(jobId: string): number {
    return Number(this.d.db.prepare("UPDATE approvals SET status = 'declined', resolved_at = ? WHERE job_id = ? AND status IN ('awaiting', 'granted')").run(this.now(), jobId).changes)
  }

  /** Record a low-risk action that has already happened (reading, analysis). */
  note(module: AuditEntry['module'], action: ActionDescriptor, what: string, why: string, detail = ''): void {
    const r = assessRisk(action)
    this.write({ module, action: action.kind, level: r.level, what, why, target: action.target ?? null, files: action.files ?? [], tests: null, result: 'done', detail, rollback: null })
  }

  audit(o: { module?: string; limit?: number } = {}): AuditEntry[] {
    const rows = (o.module ? this.d.db.prepare('SELECT * FROM autonomy_audit WHERE module = ? ORDER BY id DESC LIMIT ?').all(o.module, o.limit ?? 200) : this.d.db.prepare('SELECT * FROM autonomy_audit ORDER BY id DESC LIMIT ?').all(o.limit ?? 200)) as (Omit<AuditEntry, 'files'> & { files: string })[]
    return rows.map((r) => ({ ...r, files: JSON.parse(r.files) as string[] }))
  }

  // ---------------- automation rules (Workflow Builder role) ----------------

  rules(): WorkflowRule[] {
    return (this.d.db.prepare('SELECT * FROM autonomy_rules ORDER BY id').all() as { id: number; name: string; trigger: string; schedule: string | null; action: string; conditions: string; enabled: number; last_run_at: string | null; runs: number; failures: number }[]).map((r) => ({ id: r.id, name: r.name, trigger: r.trigger as WorkflowTrigger, schedule: r.schedule, action: r.action as WorkflowAction, conditions: JSON.parse(r.conditions), enabled: !!r.enabled, lastRunAt: r.last_run_at, runs: r.runs, failures: r.failures }))
  }

  saveRule(r: Omit<WorkflowRule, 'id' | 'lastRunAt' | 'runs' | 'failures'> & { id?: number }): WorkflowRule {
    if (r.trigger === 'schedule' && !r.schedule) throw new Error('A scheduled rule needs a schedule (e.g. weekly:mon@09:00).')
    let id = r.id
    if (id) this.d.db.prepare('UPDATE autonomy_rules SET name = ?, trigger = ?, schedule = ?, action = ?, conditions = ?, enabled = ? WHERE id = ?').run(r.name.slice(0, 120), r.trigger, r.schedule, r.action, JSON.stringify(r.conditions ?? {}), r.enabled ? 1 : 0, id)
    else id = Number(this.d.db.prepare('INSERT INTO autonomy_rules (name, trigger, schedule, action, conditions, enabled, runs, failures) VALUES (?, ?, ?, ?, ?, ?, 0, 0)').run(r.name.slice(0, 120), r.trigger, r.schedule, r.action, JSON.stringify(r.conditions ?? {}), r.enabled ? 1 : 0).lastInsertRowid)
    this.syncSchedules()
    this.d.emit({ type: 'data-changed', entity: 'autonomy' as never })
    return this.rules().find((x) => x.id === id)!
  }

  deleteRule(id: number): void {
    const r = this.rules().find((x) => x.id === id)
    this.d.db.prepare('DELETE FROM autonomy_rules WHERE id = ?').run(id)
    if (r?.trigger === 'schedule') this.d.schedule?.(`workflow:${id}`, r.name, r.schedule ?? 'daily@09:00', {}, false)
    this.d.emit({ type: 'data-changed', entity: 'autonomy' as never })
  }

  /** Default rules (the examples in the brief); created once, editable and switchable. */
  seedDefaults(): void {
    const n = (this.d.db.prepare('SELECT COUNT(*) AS n FROM autonomy_rules').get() as { n: number }).n
    if (n) return
    const add = (name: string, trigger: WorkflowTrigger, action: WorkflowAction, conditions: Record<string, unknown>, schedule: string | null, enabled: boolean) => this.d.db.prepare('INSERT INTO autonomy_rules (name, trigger, schedule, action, conditions, enabled, runs, failures) VALUES (?, ?, ?, ?, ?, ?, 0, 0)').run(name, trigger, schedule, action, JSON.stringify(conditions), enabled ? 1 : 0)
    add('When a high-priority opportunity is discovered, investigate its feasibility and write a report', 'opportunity.discovered', 'investigate-opportunity', { minPriority: 3.5 }, null, true)
    add('When a watched repository changes, run the affected tests and check for regressions', 'repo.changed', 'run-relevant-tests', {}, null, false)
    add('When a high or critical security finding appears, notify me', 'security.finding', 'notify', { severity: 'high' }, null, true)
    add('Every Monday, summarise the most important discoveries and engineering work', 'schedule', 'weekly-summary', {}, 'weekly:mon@09:00', true)
    add('Scan discovery sources every 12 hours', 'schedule', 'discovery-scan', {}, 'every:12h', false)
  }

  /** Keep the job engine's recurring jobs in step with scheduled rules. */
  syncSchedules(): void {
    for (const r of this.rules().filter((x) => x.trigger === 'schedule')) this.d.schedule?.(`workflow:${r.id}`, r.name, r.schedule ?? 'daily@09:00', { ruleId: r.id }, r.enabled)
  }

  /** Something happened: run every enabled rule it matches. */
  async trigger(trigger: WorkflowTrigger, data: Record<string, unknown>): Promise<{ rule: number; result: string }[]> {
    const out: { rule: number; result: string }[] = []
    for (const r of this.rules().filter((x) => ruleMatches(x, trigger, data))) out.push({ rule: r.id, result: await this.runRule(r, data) })
    return out
  }

  async runRule(r: WorkflowRule, data: Record<string, unknown> = {}): Promise<string> {
    const f = this.d.actions?.[r.action]
    const at = this.now()
    try {
      if (!f) throw new Error(`No handler for “${r.action}”.`)
      const result = await f(r, data)
      this.d.db.prepare('UPDATE autonomy_rules SET last_run_at = ?, runs = runs + 1 WHERE id = ?').run(at, r.id)
      this.d.db.prepare('INSERT INTO autonomy_rule_runs (rule_id, at, ok, detail) VALUES (?, ?, 1, ?)').run(r.id, at, redact(result).slice(0, 2000))
      return result
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.d.db.prepare('UPDATE autonomy_rules SET last_run_at = ?, runs = runs + 1, failures = failures + 1 WHERE id = ?').run(at, r.id)
      this.d.db.prepare('INSERT INTO autonomy_rule_runs (rule_id, at, ok, detail) VALUES (?, ?, 0, ?)').run(r.id, at, redact(msg).slice(0, 2000))
      this.d.log(`workflow rule ${r.id} failed: ${msg}`)
      return `Failed: ${msg}`
    } finally {
      this.d.emit({ type: 'data-changed', entity: 'autonomy' as never })
    }
  }

  ruleRuns(ruleId?: number, limit = 50): { id: number; ruleId: number; at: string; ok: boolean; detail: string }[] {
    const rows = (ruleId ? this.d.db.prepare('SELECT * FROM autonomy_rule_runs WHERE rule_id = ? ORDER BY id DESC LIMIT ?').all(ruleId, limit) : this.d.db.prepare('SELECT * FROM autonomy_rule_runs ORDER BY id DESC LIMIT ?').all(limit)) as { id: number; rule_id: number; at: string; ok: number; detail: string }[]
    return rows.map((r) => ({ id: r.id, ruleId: r.rule_id, at: r.at, ok: !!r.ok, detail: r.detail }))
  }
}
