// The job engine: the one scheduler for everything JARVIS does on its own (no competing timers).
// Durable (SQLite), single-runner per job (leases), idempotent creation, retries with backoff,
// timeouts, a concurrency limit, a daily budget for AI work, a circuit breaker per kind, a global
// pause, recurrence, approval parking, and recovery of jobs interrupted by a crash or sleep.
import { randomUUID } from 'node:crypto'
import { JOB_KINDS, nextRun, type AutonomySettings, type Job, type JobKind, type JobStatus } from '@shared/jobs'
import type { Repos } from '../db'

export interface RunContext {
  signal: AbortSignal
  note: (message: string) => void
}
export interface RunOutcome {
  result: string
  verified?: boolean | null
  /** A runner can park the job instead of finishing it. */
  status?: Extract<JobStatus, 'completed' | 'awaiting_approval' | 'waiting_external' | 'waiting_mac'>
  /** With waiting_external: when to try again (e.g. after a provider rate limit). */
  retryAt?: Date
}
export type Runner = (job: Job, ctx: RunContext) => Promise<RunOutcome>

export interface NewJob {
  kind: JobKind
  title: string
  objective?: string
  runAt?: Date | null
  recur?: string | null
  deadline?: Date | null
  priority?: number
  target?: Job['target']
  payload?: Record<string, unknown>
  requiresApproval?: boolean
  idempotencyKey?: string
  maxAttempts?: number
  parentId?: string | null
  projectId?: number | null
  origin?: Job['origin']
}

export interface EngineDeps {
  repos: Repos
  /** Who runs jobs here: e.g. "mac:<device>" or "cloud". */
  owner: string
  /** Which targets this runner executes ("mac" jobs wait when the runner is the cloud). */
  runsTargets: Job['target'][]
  runners: Partial<Record<JobKind, Runner>>
  autonomy: () => AutonomySettings
  log: (msg: string, err?: unknown) => void
  changed: () => void
  /** A job reached an outcome the user may want to hear about. */
  outcome?: (job: Job, what: 'completed' | 'failed' | 'awaiting_approval') => void
  /** The user is in a conversation right now: AI jobs wait so they don't compete for the provider. */
  foregroundBusy?: () => boolean
  /** Agent work has its own lane. How many of its jobs may be open at once (default: the work lane's limit). */
  agentLane?: () => number
  /** Asked before an agent job is claimed. A reason = not now; the job stays in the queue and takes no slot. */
  admit?: (job: Job) => string | null
  /** The order in which due agent jobs are tried (default: priority, then time). */
  order?: (jobs: Job[]) => Job[]
  now?: () => Date
}

/** How many times a job may wait for an external service (rate limits) before it is failed. */
const MAX_EXTERNAL_WAITS = 12

const TIMEOUT_MS: Record<JobKind, number> = { reminder: 30_000, briefing: 120_000, agent: 10 * 60_000, system: 5 * 60_000, studio: 30 * 60_000, engineering: 60 * 60_000, discovery: 15 * 60_000, workflow: 30 * 60_000, improvement: 20 * 60_000, knowledge: 15 * 60_000, mission: 20 * 60_000, trading: 10 * 60_000, hockey: 15 * 60_000 }
const BREAKER = { failures: 3, openMs: 30 * 60_000 }
/**
 * Concurrency lanes. Time-critical jobs (reminders, the briefing) and housekeeping never wait behind
 * long work (engineering tasks, video generation): each lane has its own limit. The user's
 * `autonomy.concurrency` setting governs the work lane.
 */
const LANE: Record<JobKind, 'instant' | 'maintenance' | 'work' | 'agents'> = { reminder: 'instant', briefing: 'instant', system: 'maintenance', agent: 'work', studio: 'work', engineering: 'work', discovery: 'work', workflow: 'work', improvement: 'work', knowledge: 'maintenance', mission: 'agents', trading: 'work', hockey: 'maintenance' }
const LANE_LIMIT = { instant: 4, maintenance: 1 } as const
/** A running job's lease: renewed by a heartbeat while its runner is alive in this process. */
const LEASE_MS = 3 * 60_000
const HEARTBEAT_MS = 60_000
/** After a timeout, how long a runner may take to stop before the job is failed (without retry). */
const STOP_GRACE_MS = 60_000
/** One-off jobs more than this late are skipped rather than run at a meaningless time. */
const STALE_MS: Partial<Record<JobKind, number>> = { briefing: 6 * 3600e3, reminder: 12 * 3600e3 }

export class JobEngine {
  private timer: NodeJS.Timeout | null = null
  private running = new Map<string, AbortController>()
  /** Jobs whose runner overran and was let go but may still be working: never started again until it stops. */
  private overrunning = new Set<string>()
  /** Kind of each running job (for per-lane limits). */
  private runningKind = new Map<string, JobKind>()
  private breaker = new Map<JobKind, { fails: number; openUntil: number }>()
  private ticking = false

  constructor(private d: EngineDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private iso(): string {
    return this.now().toISOString()
  }

  start(intervalMs = 30_000): void {
    // Only one JARVIS runs per profile: anything "running" under our name belongs to a previous process.
    this.d.repos.jobs.expireOwner(this.d.owner, this.iso())
    this.recover()
    this.timer = setInterval(() => void this.tick(), intervalMs)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    for (const c of this.running.values()) c.abort()
  }

  private heartbeat: NodeJS.Timeout | null = null
  /** Renew the leases of every job this process is still running. */
  private renewLeases(): void {
    const now = this.now()
    for (const id of this.running.keys()) this.d.repos.jobs.renew(id, this.d.owner, new Date(now.getTime() + LEASE_MS).toISOString(), now.toISOString())
  }

  private laneCount(lane: 'instant' | 'maintenance' | 'work' | 'agents'): number {
    let n = 0
    for (const k of this.runningKind.values()) if (LANE[k] === lane) n++
    return n
  }

  private laneFull(kind: JobKind, a: AutonomySettings): boolean {
    const lane = LANE[kind]
    return this.laneCount(lane) >= (lane === 'work' ? a.concurrency : lane === 'agents' ? (this.d.agentLane?.() ?? a.concurrency) : LANE_LIMIT[lane])
  }

  private event(job: Job | string, status: JobStatus | 'note', message: string): void {
    this.d.repos.jobs.addEvent(typeof job === 'string' ? job : job.id, status, message, this.iso())
  }

  private set(id: string, patch: Partial<Job>, message?: string): Job | null {
    const j = this.d.repos.jobs.update(id, patch, this.iso())
    if (j && message !== undefined) this.event(j, patch.status ?? 'note', message)
    this.d.changed()
    return j
  }

  /** Create a job. With an idempotency key, an existing job with that key is returned instead. */
  create(n: NewJob): Job {
    if (!JOB_KINDS.includes(n.kind)) throw new Error(`Unknown job kind “${n.kind}”.`)
    if (n.idempotencyKey) {
      const existing = this.d.repos.jobs.byKey(n.idempotencyKey)
      if (existing) return existing
    }
    const now = this.now()
    let runAt = n.runAt ?? null
    if (n.recur) {
      const first = nextRun(n.recur, new Date(now.getTime() - 1000))
      if (!first) throw new Error(`Invalid schedule “${n.recur}”. Use daily@HH:MM, weekdays@HH:MM, weekly:mon,wed@HH:MM, monthly:15@HH:MM or every:6h (at least every 5 minutes).`)
      // "every:6h" starts now; clock-time rules (daily@07:30 …) wait for their time.
      runAt = runAt ?? (n.recur.startsWith('every:') ? now : first)
    }
    if (n.deadline && runAt && n.deadline < runAt) throw new Error('The deadline is before the scheduled time.')
    const status: JobStatus = n.requiresApproval ? 'awaiting_approval' : 'scheduled'
    const job: Job = {
      id: randomUUID(),
      kind: n.kind,
      title: n.title.trim().slice(0, 200),
      objective: (n.objective ?? '').slice(0, 4000),
      status,
      priority: Math.min(5, Math.max(1, Math.round(n.priority ?? 3))),
      target: n.target ?? 'any',
      runAt: runAt?.toISOString() ?? null,
      deadline: n.deadline?.toISOString() ?? null,
      recur: n.recur ?? null,
      payload: n.payload ?? {},
      requiresApproval: !!n.requiresApproval,
      idempotencyKey: n.idempotencyKey ?? null,
      attempts: 0,
      maxAttempts: n.maxAttempts ?? 3,
      leaseOwner: null,
      leaseUntil: null,
      lastError: null,
      result: null,
      verified: null,
      parentId: n.parentId ?? null,
      projectId: n.projectId ?? null,
      origin: n.origin ?? 'user',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      completedAt: null
    }
    const saved = this.d.repos.jobs.insert(job)
    this.event(saved, 'created', `Created (${n.origin ?? 'user'})`)
    this.event(saved, status, status === 'awaiting_approval' ? 'Waiting for your approval before it can run' : `Scheduled for ${runAt ? runAt.toLocaleString() : 'now'}`)
    this.d.changed()
    queueMicrotask(() => void this.tick())
    return saved
  }

  approve(id: string): Job {
    const j = this.mustGet(id)
    if (j.status !== 'awaiting_approval') throw new Error(`“${j.title}” is ${j.status.replace('_', ' ')}, not waiting for approval.`)
    const out = this.set(id, { status: 'scheduled', requiresApproval: false }, 'Approved by you')!
    void this.tick()
    return out
  }

  cancel(id: string, reason = 'Cancelled by you'): Job {
    const j = this.mustGet(id)
    if (['completed', 'failed', 'cancelled'].includes(j.status)) throw new Error(`“${j.title}” has already ${j.status === 'cancelled' ? 'been cancelled' : j.status}.`)
    this.running.get(id)?.abort()
    // A cancelled recurring job stops recurring: it never comes back on its own.
    return this.set(id, { status: 'cancelled', completedAt: this.iso(), leaseOwner: null, leaseUntil: null }, reason)!
  }

  /** Run a scheduled job now (or retry a failed one). */
  runNow(id: string): Job {
    const j = this.mustGet(id)
    if (!['scheduled', 'queued', 'failed'].includes(j.status)) throw new Error(`“${j.title}” is ${j.status.replace('_', ' ')}; it cannot be started now.`)
    const out = this.set(id, { status: 'queued', runAt: this.iso(), ...(j.status === 'failed' ? { attempts: 0, lastError: null } : {}) }, j.status === 'failed' ? 'Retry requested' : 'Run now requested')!
    void this.tick()
    return out
  }

  private mustGet(id: string): Job {
    const j = this.d.repos.jobs.get(id)
    if (!j) throw new Error(`No job ${id}.`)
    return j
  }

  /** Jobs interrupted by a crash, quit or sleep: back to the queue (or failed when out of attempts). */
  recover(): void {
    // Our own runners are still alive (e.g. the Mac slept and wall-clock time passed): renew, never requeue.
    this.renewLeases()
    for (const j of this.d.repos.jobs.expired(this.iso())) {
      if (this.running.has(j.id)) continue
      if (j.attempts >= j.maxAttempts) this.set(j.id, { status: 'failed', lastError: 'Interrupted too many times', leaseOwner: null, leaseUntil: null, completedAt: this.iso() }, 'Failed: interrupted too many times')
      else this.set(j.id, { status: 'queued', leaseOwner: null, leaseUntil: null }, 'Interrupted (JARVIS stopped or the Mac slept); queued again')
    }
  }

  private startOfDay(): string {
    const n = this.now()
    return new Date(n.getFullYear(), n.getMonth(), n.getDate()).toISOString()
  }

  /** Why a due job cannot start right now (null = it can). */
  private blocked(j: Job): string | null {
    const a = this.d.autonomy()
    if (a.paused) return 'paused'
    if (!this.d.runsTargets.includes(j.target)) return 'target'
    const b = this.breaker.get(j.kind)
    if (b && b.openUntil > this.now().getTime()) return 'breaker'
    if (j.kind === 'agent' && this.d.repos.jobs.runsSince('agent', this.startOfDay()) >= a.dailyAgentRuns) return 'budget'
    if ((j.kind === 'agent' || j.kind === 'mission') && this.d.foregroundBusy?.()) return 'busy'
    if (!this.d.runners[j.kind]) return 'runner'
    return null
  }

  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      this.recover()
      const a = this.d.autonomy()
      if (a.paused) return
      const now = this.now()
      const due = this.d.repos.jobs.due(now.toISOString(), 300)
      // Agent jobs are put in the order the workforce wants; everything else keeps its place in front of them.
      const agents = due.filter((j) => LANE[j.kind] === 'agents')
      for (const j of [...due.filter((j) => LANE[j.kind] !== 'agents'), ...(this.d.order && agents.length > 1 ? this.d.order(agents) : agents)]) {
        if (this.running.has(j.id) || this.overrunning.has(j.id)) continue
        if (this.laneFull(j.kind, a)) continue
        // Too late to be useful: skip this occurrence (a recurring job moves to its next one).
        const stale = STALE_MS[j.kind]
        if (stale && j.runAt && now.getTime() - Date.parse(j.runAt) > stale) {
          this.finish(j, { result: `Skipped: it was due at ${new Date(j.runAt).toLocaleString()} and it is now too late to be useful.`, verified: null })
          continue
        }
        if (j.deadline && now.getTime() > Date.parse(j.deadline)) {
          this.set(j.id, { status: 'failed', lastError: 'Deadline passed before it could run', completedAt: now.toISOString() }, 'Failed: the deadline passed before it could run')
          continue
        }
        const why = this.blocked(j)
        if (why === 'target') {
          if (j.status !== 'waiting_mac') this.set(j.id, { status: 'waiting_mac' }, 'Waiting for the Mac: this needs the JARVIS Mac app')
          continue
        }
        if (why) continue
        if (LANE[j.kind] === 'agents' && this.d.admit?.(j)) continue
        if (!this.d.repos.jobs.claim(j.id, this.d.owner, new Date(now.getTime() + LEASE_MS).toISOString(), now.toISOString())) continue
        void this.execute(this.d.repos.jobs.get(j.id)!)
      }
    } catch (e) {
      this.d.log('job engine tick failed', e)
    } finally {
      this.ticking = false
    }
  }

  private async execute(j: Job): Promise<void> {
    const ctrl = new AbortController()
    this.running.set(j.id, ctrl)
    this.runningKind.set(j.id, j.kind)
    if (!this.heartbeat) this.heartbeat = setInterval(() => this.renewLeases(), HEARTBEAT_MS)
    this.event(j, 'running', `Started (attempt ${j.attempts} of ${j.maxAttempts})`)
    this.d.changed()
    let abandoned = false
    let stopTimer: NodeJS.Timeout | null = null
    const timeout = setTimeout(() => {
      ctrl.abort(new Error('timeout'))
      // A runner that ignores the abort must not hold its slot forever, and must never be started a
      // second time while it may still be working. A one-off job fails (no retry); a recurring job keeps
      // its schedule — its next occurrence starts only once the overrunning run has actually stopped.
      stopTimer = setTimeout(() => {
        if (!this.running.has(j.id)) return
        abandoned = true
        this.running.delete(j.id)
        this.runningKind.delete(j.id)
        this.overrunning.add(j.id)
        const why = `Timed out after ${Math.round(TIMEOUT_MS[j.kind] / 60000) || 1} min and did not stop`
        const next = j.recur ? nextRun(j.recur, this.now()) : null
        if (next) {
          this.set(j.id, { status: 'scheduled', lastError: why, attempts: 0, runAt: next.toISOString(), leaseOwner: null, leaseUntil: null }, `${why}; next run ${next.toLocaleString()} (not before this one has stopped)`)
        } else {
          const failed = this.set(j.id, { status: 'failed', lastError: why, leaseOwner: null, leaseUntil: null, completedAt: this.iso() }, 'Failed: timed out and did not stop; not retried automatically in case it is still running')
          if (failed) this.d.outcome?.(failed, 'failed')
        }
        void this.tick()
      }, STOP_GRACE_MS)
    }, TIMEOUT_MS[j.kind])
    try {
      const out = await this.d.runners[j.kind]!(j, { signal: ctrl.signal, note: (m) => (this.event(j, 'note', m), this.d.changed()) })
      if (abandoned) return
      if (ctrl.signal.aborted) throw ctrl.signal.reason ?? new Error('cancelled')
      this.breaker.delete(j.kind)
      if (out.status === 'waiting_external') {
        // Not a failure of the job: the service asked us to wait. Bounded, and the attempt is given back.
        const waits = Number(j.payload.externalWaits ?? 0) + 1
        if (waits > MAX_EXTERNAL_WAITS) throw new Error(`${out.result} (gave up after ${MAX_EXTERNAL_WAITS} waits)`)
        const at = out.retryAt ?? new Date(this.now().getTime() + 5 * 60_000)
        this.set(j.id, { status: 'waiting_external', runAt: at.toISOString(), attempts: Math.max(0, j.attempts - 1), payload: { ...j.payload, externalWaits: waits }, leaseOwner: null, leaseUntil: null }, `${out.result} Trying again at ${at.toLocaleTimeString()}.`)
      } else if (out.status && out.status !== 'completed') {
        const parked = this.set(j.id, { status: out.status, result: out.result, leaseOwner: null, leaseUntil: null }, out.result)
        if (parked && out.status === 'awaiting_approval') this.d.outcome?.(parked, 'awaiting_approval')
      } else this.finish(this.mustGet(j.id), out)
    } catch (e) {
      if (abandoned) return
      const cur = this.d.repos.jobs.get(j.id)
      if (!cur || cur.status === 'cancelled') return // cancelled while running: stays cancelled
      const msg = (e as Error)?.message === 'timeout' ? `Timed out after ${Math.round(TIMEOUT_MS[j.kind] / 60000) || 1} min` : e instanceof Error ? e.message : String(e)
      const b = this.breaker.get(j.kind) ?? { fails: 0, openUntil: 0 }
      b.fails += 1
      if (b.fails >= BREAKER.failures) {
        b.openUntil = this.now().getTime() + BREAKER.openMs
        this.d.log(`job engine: ${j.kind} jobs paused for 30 min after ${b.fails} failures in a row`)
      }
      this.breaker.set(j.kind, b)
      // A runner can mark an error permanent (e.g. a paid generation the provider rejected: retrying
      // would charge again without asking), which fails the job now instead of retrying.
      if (cur.attempts < cur.maxAttempts && !(e as { permanent?: boolean })?.permanent) {
        const delay = 60_000 * 2 ** (cur.attempts - 1) // 1, 2, 4 … minutes
        this.set(j.id, { status: 'queued', lastError: msg, runAt: new Date(this.now().getTime() + delay).toISOString(), leaseOwner: null, leaseUntil: null }, `Failed (${msg}); retrying in ${Math.round(delay / 60000)} min`)
      } else {
        const failed = this.set(j.id, { status: 'failed', lastError: msg, leaseOwner: null, leaseUntil: null, completedAt: this.iso() }, `Failed: ${msg}`)
        if (failed) this.d.outcome?.(failed, 'failed')
      }
    } finally {
      clearTimeout(timeout)
      if (stopTimer) clearTimeout(stopTimer)
      if (!abandoned) {
        this.running.delete(j.id)
        this.runningKind.delete(j.id)
      }
      // The overrunning runner has finally stopped: its job may run again (at its next time).
      if (abandoned) {
        this.overrunning.delete(j.id)
        queueMicrotask(() => void this.tick())
      }
      if (!this.running.size && this.heartbeat) {
        clearInterval(this.heartbeat)
        this.heartbeat = null
      }
      this.d.changed()
      // A slot freed up: start whatever is waiting without waiting for the next timer tick.
      if (!abandoned) queueMicrotask(() => void this.tick())
    }
  }

  /** Completion; a recurring job is rescheduled for its next occurrence (same job, same history). */
  private finish(j: Job, out: RunOutcome): void {
    if (j.recur) {
      const next = nextRun(j.recur, this.now())
      if (next) {
        const r = this.set(j.id, { status: 'scheduled', result: out.result, verified: out.verified ?? null, attempts: 0, lastError: null, runAt: next.toISOString(), leaseOwner: null, leaseUntil: null }, `${out.result.slice(0, 300)} — next run ${next.toLocaleString()}`)
        if (r) this.d.outcome?.(r, 'completed')
        return
      }
    }
    const r = this.set(j.id, { status: 'completed', result: out.result, verified: out.verified ?? null, lastError: null, leaseOwner: null, leaseUntil: null, completedAt: this.iso() }, out.result.slice(0, 500))
    if (r) this.d.outcome?.(r, 'completed')
  }

  /** Keep a system job (e.g. the morning briefing) matching its settings: created once, rescheduled on change. */
  ensure(key: string, n: NewJob & { recur: string }, enabled: boolean): void {
    const existing = this.d.repos.jobs.byKey(key)
    const open = existing && !['completed', 'failed', 'cancelled'].includes(existing.status)
    if (!enabled) {
      if (existing && open && existing.status !== 'running') this.cancel(existing.id, 'Turned off in Settings')
      return
    }
    if (!existing) {
      this.create({ ...n, idempotencyKey: key, origin: 'system' })
      return
    }
    if (open && existing.recur === n.recur) return
    const next = nextRun(n.recur, this.now())
    if (!next) throw new Error(`Invalid schedule “${n.recur}”.`)
    this.set(existing.id, { recur: n.recur, status: 'scheduled', runAt: next.toISOString(), attempts: 0, lastError: null, completedAt: null }, `Rescheduled: ${n.recur} (next ${next.toLocaleString()})`)
  }

  isRunning(id: string): boolean {
    return this.running.has(id)
  }

  status(): { running: number; paused: boolean; agentRunsToday: number; breakers: { kind: JobKind; openUntil: string }[] } {
    const now = this.now().getTime()
    return {
      running: this.running.size,
      paused: this.d.autonomy().paused,
      agentRunsToday: this.d.repos.jobs.runsSince('agent', this.startOfDay()),
      breakers: [...this.breaker.entries()].filter(([, b]) => b.openUntil > now).map(([kind, b]) => ({ kind, openUntil: new Date(b.openUntil).toISOString() }))
    }
  }
}
