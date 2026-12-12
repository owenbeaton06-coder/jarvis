// SII persistence: one repository for the Evolution tables (sii_*) and the governance records. Human
// Development data lives in its own service (hd_* tables). JSON columns are parsed defensively.
import type Database from 'better-sqlite3'
import type { Actor, ApprovalRequest, AuditRow, Capability, CapabilityAssessment, Criterion, DevTask, Discovery, Evidence, Experiment, HistoryRow, Level, Origin, Proposal, ProposalKind, ProposalStatus, SiiAction, SiiSettings } from '@shared/sii'
import { DEFAULT_SII_SETTINGS } from '@shared/sii'

const J = <T,>(s: unknown, fallback: T): T => {
  if (typeof s !== 'string' || !s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export interface NewProposal {
  title: string
  description: string
  problem: string
  evidence: Evidence[]
  origin: Origin
  kind: ProposalKind
  benefit: string
  complexity: 'low' | 'medium' | 'high'
  level: Level
  cost: string
  successCriteria: Criterion[]
  permissions?: string[]
  dependencies?: string[]
  capabilityId?: string | null
  plan?: Record<string, unknown>
  priority: number
  /** Same problem found again → the existing proposal is updated, not duplicated. */
  dedupeKey?: string
  status?: ProposalStatus
}

export class SiiStore {
  constructor(
    readonly db: Database.Database,
    private clock: () => Date = () => new Date()
  ) {}

  now(): string {
    return this.clock().toISOString()
  }

  // ---------------------------------------------------------------- settings (kv)
  kv(key: string): string | null {
    return (this.db.prepare('SELECT value FROM sii_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
  }
  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO sii_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
  settings(): SiiSettings {
    const s = J<Partial<SiiSettings>>(this.kv('settings'), {})
    const d = DEFAULT_SII_SETTINGS
    return {
      ...d,
      ...s,
      governance: { ...d.governance, ...s.governance },
      notify: { ...d.notify, ...s.notify },
      budgets: { ...d.budgets, ...s.budgets },
      scoring: { ...d.scoring, ...s.scoring, weights: { ...d.scoring.weights, ...s.scoring?.weights } },
      human: { ...d.human, ...s.human },
      prices: { ...d.prices, ...s.prices }
    }
  }
  /** Raw write: callers (Governance) decide who may change what. */
  writeSettings(s: SiiSettings): void {
    this.setKv('settings', JSON.stringify(s))
  }

  // ---------------------------------------------------------------- metrics
  metric(key: string, value: number, unit = '', detail?: Record<string, unknown>, at?: string): void {
    if (!Number.isFinite(value)) return
    this.db.prepare('INSERT INTO sii_metrics (at, key, value, unit, detail) VALUES (?, ?, ?, ?, ?)').run(at ?? this.now(), key, value, unit, detail ? JSON.stringify(detail) : null)
  }
  metrics(key: string, sinceIso: string): { at: string; value: number; detail: Record<string, unknown> | null }[] {
    return (this.db.prepare('SELECT at, value, detail FROM sii_metrics WHERE key = ? AND at >= ? ORDER BY at').all(key, sinceIso) as { at: string; value: number; detail: string | null }[]).map((r) => ({ at: r.at, value: r.value, detail: J(r.detail, null) }))
  }
  metricKeys(): string[] {
    return (this.db.prepare('SELECT DISTINCT key FROM sii_metrics ORDER BY key').all() as { key: string }[]).map((r) => r.key)
  }
  pruneMetrics(days: number): number {
    return this.db.prepare('DELETE FROM sii_metrics WHERE at < ?').run(new Date(this.clock().getTime() - days * 86_400_000).toISOString()).changes
  }

  // ---------------------------------------------------------------- audit (append-only) and history
  audit(actor: Actor, action: SiiAction | string, level: Level, allowed: boolean, target: string | null, detail: string): void {
    this.db.prepare('INSERT INTO sii_audit (at, actor, action, level, allowed, target, detail) VALUES (?, ?, ?, ?, ?, ?, ?)').run(this.now(), actor, action, level, allowed ? 1 : 0, target, detail.slice(0, 2000))
  }
  auditLog(limit = 200): AuditRow[] {
    return (this.db.prepare('SELECT * FROM sii_audit ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[]).map((r) => ({ id: r.id as number, at: r.at as string, actor: r.actor as Actor, action: r.action as string, level: r.level as Level, allowed: !!r.allowed, target: (r.target as string) ?? null, detail: r.detail as string }))
  }
  history(domain: HistoryRow['domain'], kind: string, title: string, detail = '', ref: string | null = null): void {
    this.db.prepare('INSERT INTO sii_history (at, domain, kind, ref, title, detail) VALUES (?, ?, ?, ?, ?, ?)').run(this.now(), domain, kind, ref, title.slice(0, 300), detail.slice(0, 2000))
  }
  historyRows(o: { domain?: HistoryRow['domain']; limit?: number } = {}): HistoryRow[] {
    const rows = o.domain ? this.db.prepare('SELECT * FROM sii_history WHERE domain = ? ORDER BY id DESC LIMIT ?').all(o.domain, o.limit ?? 300) : this.db.prepare('SELECT * FROM sii_history ORDER BY id DESC LIMIT ?').all(o.limit ?? 300)
    return rows as HistoryRow[]
  }

  // ---------------------------------------------------------------- proposals
  private toProposal(r: Record<string, unknown>): Proposal {
    return {
      id: r.id as string,
      title: r.title as string,
      description: r.description as string,
      problem: r.problem as string,
      evidence: J(r.evidence, []),
      origin: r.origin as Origin,
      kind: r.kind as ProposalKind,
      benefit: r.benefit as string,
      complexity: r.complexity as Proposal['complexity'],
      level: r.level as Level,
      cost: r.cost as string,
      successCriteria: J(r.success_criteria, []),
      permissions: J(r.permissions, []),
      dependencies: J(r.dependencies, []),
      status: r.status as ProposalStatus,
      capabilityId: (r.capability_id as string) ?? null,
      plan: J(r.plan, {}),
      deployment: J(r.deployment, null),
      priority: r.priority as number,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string
    }
  }
  proposal(id: string): Proposal | null {
    const r = this.db.prepare('SELECT * FROM sii_proposals WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? this.toProposal(r) : null
  }
  proposals(o: { status?: ProposalStatus[]; limit?: number } = {}): Proposal[] {
    const rows = (o.status?.length ? this.db.prepare(`SELECT * FROM sii_proposals WHERE status IN (${o.status.map(() => '?').join(',')}) ORDER BY priority DESC, seq DESC LIMIT ?`).all(...o.status, o.limit ?? 500) : this.db.prepare('SELECT * FROM sii_proposals ORDER BY priority DESC, seq DESC LIMIT ?').all(o.limit ?? 500)) as Record<string, unknown>[]
    return rows.map((r) => this.toProposal(r))
  }
  /**
   * Create a proposal, or refresh the evidence of the open one for the same problem (dedupe key). A closed
   * proposal (rejected / verified / archived) for the same problem is not reopened automatically.
   */
  upsertProposal(p: NewProposal): { proposal: Proposal; created: boolean } {
    const at = this.now()
    if (p.dedupeKey) {
      const existing = this.db.prepare('SELECT * FROM sii_proposals WHERE dedupe_key = ?').get(p.dedupeKey) as Record<string, unknown> | undefined
      if (existing) {
        const cur = this.toProposal(existing)
        if (!['rejected', 'verified', 'archived', 'deployed', 'rolled_back'].includes(cur.status)) this.db.prepare('UPDATE sii_proposals SET evidence = ?, priority = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(p.evidence), p.priority, at, cur.id)
        return { proposal: this.proposal(cur.id)!, created: false }
      }
    }
    const seq = ((this.db.prepare('SELECT max(seq) AS m FROM sii_proposals').get() as { m: number | null }).m ?? 0) + 1
    const id = `IMP-${String(seq).padStart(4, '0')}`
    this.db
      .prepare('INSERT INTO sii_proposals (id, seq, title, description, problem, evidence, origin, kind, benefit, complexity, level, cost, success_criteria, permissions, dependencies, status, capability_id, plan, priority, dedupe_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, seq, p.title.slice(0, 200), p.description.slice(0, 4000), p.problem.slice(0, 2000), JSON.stringify(p.evidence), p.origin, p.kind, p.benefit, p.complexity, p.level, p.cost, JSON.stringify(p.successCriteria), JSON.stringify(p.permissions ?? []), JSON.stringify(p.dependencies ?? []), p.status ?? 'identified', p.capabilityId ?? null, JSON.stringify(p.plan ?? {}), p.priority, p.dedupeKey ?? null, at, at)
    return { proposal: this.proposal(id)!, created: true }
  }
  /** Raw status write (the lifecycle rules are enforced by the Evolution engine). */
  writeStatus(id: string, status: ProposalStatus): void {
    this.db.prepare('UPDATE sii_proposals SET status = ?, updated_at = ? WHERE id = ?').run(status, this.now(), id)
  }
  patchProposal(id: string, p: Partial<{ plan: Record<string, unknown>; deployment: Proposal['deployment']; successCriteria: Criterion[]; description: string }>): void {
    if (p.plan) this.db.prepare('UPDATE sii_proposals SET plan = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(p.plan), this.now(), id)
    if (p.deployment !== undefined) this.db.prepare('UPDATE sii_proposals SET deployment = ?, updated_at = ? WHERE id = ?').run(p.deployment ? JSON.stringify(p.deployment) : null, this.now(), id)
    if (p.successCriteria) this.db.prepare('UPDATE sii_proposals SET success_criteria = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(p.successCriteria), this.now(), id)
    if (p.description !== undefined) this.db.prepare('UPDATE sii_proposals SET description = ?, updated_at = ? WHERE id = ?').run(p.description.slice(0, 4000), this.now(), id)
  }

  // ---------------------------------------------------------------- approvals
  private toApproval(r: Record<string, unknown>): ApprovalRequest {
    return { id: r.id as number, proposalId: r.proposal_id as string, action: r.action as SiiAction, level: r.level as Level, title: r.title as string, risk: r.risk as string, status: r.status === 'used' ? 'approved' : (r.status as ApprovalRequest['status']), requestedAt: r.requested_at as string, decidedAt: (r.decided_at as string) ?? null, note: (r.note as string) ?? null }
  }
  requestApproval(proposalId: string, action: SiiAction, level: Level, title: string, risk: string): ApprovalRequest {
    const open = this.db.prepare("SELECT * FROM sii_approvals WHERE proposal_id = ? AND action = ? AND status = 'pending'").get(proposalId, action) as Record<string, unknown> | undefined
    if (open) return this.toApproval(open)
    const id = Number(this.db.prepare("INSERT INTO sii_approvals (proposal_id, action, level, title, risk, status, requested_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)").run(proposalId, action, level, title, risk, this.now()).lastInsertRowid)
    return this.toApproval(this.db.prepare('SELECT * FROM sii_approvals WHERE id = ?').get(id) as Record<string, unknown>)
  }
  approval(id: number): (ApprovalRequest & { used: boolean }) | null {
    const r = this.db.prepare('SELECT * FROM sii_approvals WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? { ...this.toApproval(r), used: r.status === 'used' } : null
  }
  approvals(o: { status?: 'pending' | 'decided' } = {}): ApprovalRequest[] {
    const where = o.status === 'pending' ? "WHERE status = 'pending'" : o.status === 'decided' ? "WHERE status != 'pending'" : ''
    return (this.db.prepare(`SELECT * FROM sii_approvals ${where} ORDER BY id DESC LIMIT 300`).all() as Record<string, unknown>[]).map((r) => this.toApproval(r))
  }
  writeApproval(id: number, status: 'approved' | 'rejected' | 'used', note: string | null): void {
    this.db.prepare('UPDATE sii_approvals SET status = ?, decided_at = COALESCE(decided_at, ?), note = COALESCE(?, note) WHERE id = ?').run(status, this.now(), note, id)
  }
  /** An unused approval of this exact action for this proposal (one approval authorizes one action, once). */
  grantFor(proposalId: string, action: SiiAction): number | null {
    return (this.db.prepare("SELECT id FROM sii_approvals WHERE proposal_id = ? AND action = ? AND status = 'approved' ORDER BY id DESC LIMIT 1").get(proposalId, action) as { id: number } | undefined)?.id ?? null
  }

  // ---------------------------------------------------------------- capabilities
  upsertCapability(c: { id: string; name: string; description: string; functionality: string[]; dependencies: string[]; limitations: string[] }): void {
    const at = this.now()
    this.db
      .prepare('INSERT INTO sii_capabilities (id, name, description, functionality, dependencies, limitations, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, functionality = excluded.functionality, dependencies = excluded.dependencies, limitations = excluded.limitations, updated_at = excluded.updated_at')
      .run(c.id, c.name, c.description, JSON.stringify(c.functionality), JSON.stringify(c.dependencies), JSON.stringify(c.limitations), at, at)
  }
  writeAssessment(capId: string, status: Capability['status'], a: CapabilityAssessment): void {
    this.db.prepare('UPDATE sii_capabilities SET status = ?, last_assessed_at = ?, assessment = ?, updated_at = ? WHERE id = ?').run(status, a.at, JSON.stringify(a), a.at, capId)
    this.db.prepare('INSERT INTO sii_assessments (capability_id, at, score, data) VALUES (?, ?, ?, ?)').run(capId, a.at, a.score, JSON.stringify(a))
  }
  benchmark(capId: string, key: string, label: string, value: number, unit: string, detail?: Record<string, unknown>): void {
    this.db.prepare('INSERT INTO sii_benchmarks (capability_id, key, label, value, unit, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(capId, key, label, value, unit, detail ? JSON.stringify(detail) : null, this.now())
  }
  latestBenchmarks(capId: string): Capability['benchmarks'] {
    return this.db.prepare('SELECT key, label, value, unit, max(at) AS at FROM sii_benchmarks WHERE capability_id = ? GROUP BY key').all(capId) as Capability['benchmarks']
  }
  capabilities(): Capability[] {
    const props = this.proposals()
    return (this.db.prepare('SELECT * FROM sii_capabilities ORDER BY name').all() as Record<string, unknown>[]).map((r) => ({
      id: r.id as string,
      name: r.name as string,
      description: r.description as string,
      functionality: J(r.functionality, []),
      dependencies: J(r.dependencies, []),
      limitations: J(r.limitations, []),
      status: r.status as Capability['status'],
      lastAssessedAt: (r.last_assessed_at as string) ?? null,
      assessment: J(r.assessment, null),
      proposals: props.filter((p) => p.capabilityId === r.id).map((p) => ({ id: p.id, title: p.title, status: p.status })),
      benchmarks: this.latestBenchmarks(r.id as string)
    }))
  }
  assessmentHistory(capId: string, limit = 60): { at: string; score: number | null }[] {
    return (this.db.prepare('SELECT at, score FROM sii_assessments WHERE capability_id = ? ORDER BY at DESC LIMIT ?').all(capId, limit) as { at: string; score: number | null }[]).reverse()
  }

  // ---------------------------------------------------------------- experiments and development tasks
  private toExperiment(r: Record<string, unknown>): Experiment {
    return { id: r.id as number, proposalId: r.proposal_id as string, kind: r.kind as Experiment['kind'], status: r.status as Experiment['status'], config: J(r.config, {}), baseline: J(r.baseline, {}), candidate: J(r.candidate, {}), evaluation: J(r.evaluation, null), engTaskId: (r.eng_task_id as number) ?? null, error: (r.error as string) ?? null, startedAt: (r.started_at as string) ?? null, finishedAt: (r.finished_at as string) ?? null, createdAt: r.created_at as string }
  }
  createExperiment(proposalId: string, kind: Experiment['kind'], config: Record<string, unknown>): Experiment {
    const id = Number(this.db.prepare("INSERT INTO sii_experiments (proposal_id, kind, status, config, created_at) VALUES (?, ?, 'queued', ?, ?)").run(proposalId, kind, JSON.stringify(config), this.now()).lastInsertRowid)
    return this.experiment(id)!
  }
  experiment(id: number): Experiment | null {
    const r = this.db.prepare('SELECT * FROM sii_experiments WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return r ? this.toExperiment(r) : null
  }
  experiments(proposalId?: string): Experiment[] {
    const rows = proposalId ? this.db.prepare('SELECT * FROM sii_experiments WHERE proposal_id = ? ORDER BY id DESC').all(proposalId) : this.db.prepare('SELECT * FROM sii_experiments ORDER BY id DESC LIMIT 200').all()
    return (rows as Record<string, unknown>[]).map((r) => this.toExperiment(r))
  }
  patchExperiment(id: number, p: Partial<{ status: Experiment['status']; baseline: Record<string, number | null>; candidate: Record<string, number | null>; evaluation: Experiment['evaluation']; engTaskId: number | null; jobId: string | null; error: string | null; startedAt: string; finishedAt: string }>): void {
    const map: Record<string, [string, unknown]> = {
      status: ['status', p.status],
      baseline: ['baseline', p.baseline && JSON.stringify(p.baseline)],
      candidate: ['candidate', p.candidate && JSON.stringify(p.candidate)],
      evaluation: ['evaluation', p.evaluation && JSON.stringify(p.evaluation)],
      engTaskId: ['eng_task_id', p.engTaskId],
      jobId: ['job_id', p.jobId],
      error: ['error', p.error],
      startedAt: ['started_at', p.startedAt],
      finishedAt: ['finished_at', p.finishedAt]
    }
    for (const k of Object.keys(p)) {
      const [col, v] = map[k]
      this.db.prepare(`UPDATE sii_experiments SET ${col} = ? WHERE id = ?`).run(v ?? null, id)
    }
  }
  result(experimentId: number, arm: 'baseline' | 'candidate', metric: string, value: number | null, n = 1, detail?: Record<string, unknown>): void {
    this.db.prepare('INSERT INTO sii_experiment_results (experiment_id, arm, metric, value, n, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(experimentId, arm, metric, value, n, detail ? JSON.stringify(detail) : null, this.now())
  }
  results(experimentId: number): { arm: string; metric: string; value: number | null; n: number; detail: Record<string, unknown> | null; at: string }[] {
    return (this.db.prepare('SELECT arm, metric, value, n, detail, at FROM sii_experiment_results WHERE experiment_id = ? ORDER BY id').all(experimentId) as Record<string, unknown>[]).map((r) => ({ arm: r.arm as string, metric: r.metric as string, value: (r.value as number) ?? null, n: r.n as number, detail: J(r.detail, null), at: r.at as string }))
  }
  devTask(proposalId: string, kind: DevTask['kind'], status: string, detail: string, engTaskId: number | null = null): DevTask {
    const at = this.now()
    const id = Number(this.db.prepare('INSERT INTO sii_dev_tasks (proposal_id, eng_task_id, kind, status, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(proposalId, engTaskId, kind, status, detail, at, at).lastInsertRowid)
    return this.devTasks().find((t) => t.id === id)!
  }
  patchDevTask(id: number, status: string, detail?: string): void {
    this.db.prepare('UPDATE sii_dev_tasks SET status = ?, detail = COALESCE(?, detail), updated_at = ? WHERE id = ?').run(status, detail ?? null, this.now(), id)
  }
  devTasks(proposalId?: string): DevTask[] {
    const rows = proposalId ? this.db.prepare('SELECT * FROM sii_dev_tasks WHERE proposal_id = ? ORDER BY id DESC').all(proposalId) : this.db.prepare('SELECT * FROM sii_dev_tasks ORDER BY id DESC LIMIT 200').all()
    return (rows as Record<string, unknown>[]).map((r) => ({ id: r.id as number, proposalId: r.proposal_id as string, engTaskId: (r.eng_task_id as number) ?? null, kind: r.kind as DevTask['kind'], status: r.status as string, detail: r.detail as string, createdAt: r.created_at as string, updatedAt: r.updated_at as string }))
  }

  // ---------------------------------------------------------------- discoveries
  addDiscovery(d: Omit<Discovery, 'id' | 'at' | 'status' | 'origin'>, dedupeKey: string): Discovery | null {
    const r = this.db.prepare('INSERT OR IGNORE INTO sii_discoveries (at, topic, title, summary, sources, evaluation, recommendation, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(this.now(), d.topic, d.title.slice(0, 200), d.summary.slice(0, 2000), JSON.stringify(d.sources), JSON.stringify(d.evaluation), d.recommendation, dedupeKey)
    return r.changes ? this.discoveries().find((x) => x.id === Number(r.lastInsertRowid)) ?? null : null
  }
  discoveries(): Discovery[] {
    return (this.db.prepare('SELECT * FROM sii_discoveries ORDER BY id DESC LIMIT 300').all() as Record<string, unknown>[]).map((r) => ({ id: r.id as number, at: r.at as string, topic: r.topic as string, title: r.title as string, summary: r.summary as string, sources: J(r.sources, []), evaluation: J(r.evaluation, {} as Discovery['evaluation']), recommendation: r.recommendation as Discovery['recommendation'], origin: 'ai', status: r.status as Discovery['status'] }))
  }
  setDiscoveryStatus(id: number, status: Discovery['status']): void {
    this.db.prepare('UPDATE sii_discoveries SET status = ? WHERE id = ?').run(status, id)
  }
}
