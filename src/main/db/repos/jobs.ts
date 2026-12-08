// Durable jobs and their event history (see shared/jobs.ts).
import type { Job, JobEvent, JobStatus } from '@shared/jobs'
import type { Db } from '../client'

interface Row {
  id: string
  kind: string
  title: string
  objective: string
  status: string
  priority: number
  target: string
  run_at: string | null
  deadline: string | null
  recur: string | null
  payload: string
  requires_approval: number
  idempotency_key: string | null
  attempts: number
  max_attempts: number
  lease_owner: string | null
  lease_until: string | null
  last_error: string | null
  result: string | null
  verified: number | null
  parent_id: string | null
  project_id: number | null
  origin: string
  created_at: string
  updated_at: string
  completed_at: string | null
}

const toJob = (r: Row): Job => ({
  id: r.id,
  kind: r.kind as Job['kind'],
  title: r.title,
  objective: r.objective,
  status: r.status as JobStatus,
  priority: r.priority,
  target: r.target as Job['target'],
  runAt: r.run_at,
  deadline: r.deadline,
  recur: r.recur,
  payload: JSON.parse(r.payload),
  requiresApproval: !!r.requires_approval,
  idempotencyKey: r.idempotency_key,
  attempts: r.attempts,
  maxAttempts: r.max_attempts,
  leaseOwner: r.lease_owner,
  leaseUntil: r.lease_until,
  lastError: r.last_error,
  result: r.result,
  verified: r.verified === null ? null : !!r.verified,
  parentId: r.parent_id,
  projectId: r.project_id,
  origin: r.origin as Job['origin'],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  completedAt: r.completed_at
})

const COLS: Record<string, string> = {
  kind: 'kind', title: 'title', objective: 'objective', status: 'status', priority: 'priority', target: 'target', runAt: 'run_at', deadline: 'deadline', recur: 'recur',
  payload: 'payload', requiresApproval: 'requires_approval', idempotencyKey: 'idempotency_key', attempts: 'attempts', maxAttempts: 'max_attempts', leaseOwner: 'lease_owner',
  leaseUntil: 'lease_until', lastError: 'last_error', result: 'result', verified: 'verified', parentId: 'parent_id', projectId: 'project_id', origin: 'origin', completedAt: 'completed_at'
}
const toSql = (k: string, v: unknown) => (k === 'payload' ? JSON.stringify(v ?? {}) : typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null))

export class JobRepo {
  constructor(private db: Db) {}

  insert(j: Job): Job {
    const keys = Object.keys(COLS)
    this.db.$raw
      .prepare(`INSERT INTO jobs (id, ${keys.map((k) => COLS[k]).join(', ')}, created_at, updated_at) VALUES (?, ${keys.map(() => '?').join(', ')}, ?, ?)`)
      .run(j.id, ...keys.map((k) => toSql(k, (j as unknown as Record<string, unknown>)[k])), j.createdAt, j.updatedAt)
    return this.get(j.id)!
  }

  get(id: string): Job | null {
    const r = this.db.$raw.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Row | undefined
    return r ? toJob(r) : null
  }

  byKey(key: string): Job | null {
    const r = this.db.$raw.prepare('SELECT * FROM jobs WHERE idempotency_key = ?').get(key) as Row | undefined
    return r ? toJob(r) : null
  }

  update(id: string, patch: Partial<Job>, now: string): Job | null {
    const keys = Object.keys(patch).filter((k) => k in COLS)
    if (!keys.length) return this.get(id)
    this.db.$raw.prepare(`UPDATE jobs SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => toSql(k, (patch as Record<string, unknown>)[k])), now, id)
    return this.get(id)
  }

  /** Atomically take a due job: only one runner can win (status and lease are checked in one UPDATE). */
  claim(id: string, owner: string, leaseUntil: string, now: string): boolean {
    return (
      this.db.$raw
        .prepare("UPDATE jobs SET status = 'running', lease_owner = ?, lease_until = ?, attempts = attempts + 1, updated_at = ? WHERE id = ? AND status IN ('scheduled', 'queued', 'waiting_external') AND (lease_until IS NULL OR lease_until < ?)")
        .run(owner, leaseUntil, now, id, now).changes === 1
    )
  }

  /** Extend the lease of a job this runner still owns (heartbeat). False if it is no longer ours. */
  renew(id: string, owner: string, leaseUntil: string, now: string): boolean {
    return this.db.$raw.prepare("UPDATE jobs SET lease_until = ?, updated_at = ? WHERE id = ? AND status = 'running' AND lease_owner = ?").run(leaseUntil, now, id, owner).changes === 1
  }

  /** At startup: leases held by this runner's previous process are dead (single instance); expire them now. */
  expireOwner(owner: string, now: string): number {
    return Number(this.db.$raw.prepare("UPDATE jobs SET lease_until = ? WHERE status = 'running' AND lease_owner = ?").run(new Date(Date.parse(now) - 1000).toISOString(), owner).changes)
  }

  /** Jobs whose time has come, most important first. */
  due(now: string, limit: number): Job[] {
    return (this.db.$raw.prepare("SELECT * FROM jobs WHERE status IN ('scheduled', 'queued', 'waiting_external') AND (run_at IS NULL OR run_at <= ?) ORDER BY priority ASC, run_at ASC LIMIT ?").all(now, limit) as Row[]).map(toJob)
  }

  /** Running jobs whose lease ran out (the runner crashed or the Mac slept mid-job). */
  expired(now: string): Job[] {
    return (this.db.$raw.prepare("SELECT * FROM jobs WHERE status = 'running' AND lease_until < ?").all(now) as Row[]).map(toJob)
  }

  list(o: { statuses?: JobStatus[]; limit?: number } = {}): Job[] {
    const where = o.statuses?.length ? `WHERE status IN (${o.statuses.map(() => '?').join(', ')})` : ''
    return (this.db.$raw.prepare(`SELECT * FROM jobs ${where} ORDER BY COALESCE(run_at, created_at) DESC LIMIT ?`).all(...(o.statuses ?? []), o.limit ?? 200) as Row[]).map(toJob)
  }

  /** Runs of a kind that started today (for the daily budget). */
  runsSince(kind: string, since: string): number {
    return (this.db.$raw.prepare("SELECT count(*) AS n FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE j.kind = ? AND e.status = 'running' AND e.at >= ?").get(kind, since) as { n: number }).n
  }

  addEvent(jobId: string, status: JobEvent['status'], message: string, at: string): void {
    this.db.$raw.prepare('INSERT INTO job_events (job_id, at, status, message) VALUES (?, ?, ?, ?)').run(jobId, at, status, message.slice(0, 2000))
  }

  events(jobId: string): JobEvent[] {
    return (this.db.$raw.prepare('SELECT id, job_id AS jobId, at, status, message FROM job_events WHERE job_id = ? ORDER BY id').all(jobId) as JobEvent[])
  }

  /** The activity timeline across all jobs (newest first). */
  timeline(limit = 100): (JobEvent & { title: string; kind: string })[] {
    return this.db.$raw.prepare('SELECT e.id, e.job_id AS jobId, e.at, e.status, e.message, j.title, j.kind FROM job_events e JOIN jobs j ON j.id = e.job_id ORDER BY e.id DESC LIMIT ?').all(limit) as (JobEvent & { title: string; kind: string })[]
  }

  delete(id: string): boolean {
    return this.db.$raw.prepare('DELETE FROM jobs WHERE id = ?').run(id).changes > 0
  }
}
