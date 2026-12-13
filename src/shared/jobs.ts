// Durable jobs: work JARVIS does on its own schedule (reminders, briefings, background agents).
// Shared by the Mac app and (Phase 4) the cloud runtime. Pure helpers here are unit-tested.

export const JOB_STATUSES = ['created', 'planned', 'awaiting_approval', 'scheduled', 'queued', 'running', 'waiting_mac', 'waiting_external', 'completed', 'failed', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
export const OPEN_STATUSES: JobStatus[] = ['created', 'planned', 'awaiting_approval', 'scheduled', 'queued', 'running', 'waiting_mac', 'waiting_external']
export const JOB_KINDS = ['reminder', 'briefing', 'agent', 'system', 'studio', 'engineering', 'discovery', 'workflow', 'improvement', 'knowledge', 'mission', 'trading', 'hockey'] as const
export type JobKind = (typeof JOB_KINDS)[number]
/** Where a job can run: the cloud runtime, this Mac, or either. */
export type JobTarget = 'cloud' | 'mac' | 'any'

export interface Job {
  id: string
  kind: JobKind
  title: string
  objective: string
  status: JobStatus
  /** 1 (highest) … 5 (lowest). */
  priority: number
  target: JobTarget
  runAt: string | null
  deadline: string | null
  /** Recurrence rule (see nextRun), or null for one-off jobs. */
  recur: string | null
  payload: Record<string, unknown>
  requiresApproval: boolean
  idempotencyKey: string | null
  attempts: number
  maxAttempts: number
  leaseOwner: string | null
  leaseUntil: string | null
  lastError: string | null
  result: string | null
  /** true = outcome checked; false = check failed; null = not verifiable (e.g. an AI-written report). */
  verified: boolean | null
  parentId: string | null
  projectId: number | null
  origin: 'user' | 'jarvis' | 'system'
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export interface JobEvent {
  id: number
  jobId: string
  at: string
  status: JobStatus | 'note'
  message: string
}

export interface AutonomySettings {
  /** 1 observe · 2 recommend · 3 approved execution · 4 advanced workflows */
  level: 1 | 2 | 3 | 4
  /** Stops all background work at once (scheduled jobs wait). */
  paused: boolean
  /** Background AI jobs allowed per day (each uses the AI provider). */
  dailyAgentRuns: number
  /** Jobs running at the same time. */
  concurrency: number
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/**
 * Next occurrence strictly after `after`, in local time:
 *   daily@HH:MM · weekdays@HH:MM · weekly:mon,wed@HH:MM · monthly:15@HH:MM · every:30m | every:6h | every:2d
 * Returns null for an invalid rule.
 */
export function nextRun(rule: string, after: Date): Date | null {
  const every = /^every:(\d+)([mhd])$/.exec(rule)
  if (every) {
    const n = Number(every[1])
    if (n < 1) return null
    const ms = n * { m: 60e3, h: 3600e3, d: 86400e3 }[every[2] as 'm' | 'h' | 'd']
    if (ms < 5 * 60e3) return null // nothing more often than every 5 minutes
    return new Date(after.getTime() + ms)
  }
  const m = /^(daily|weekdays|weekly:([a-z,]+)|monthly:(\d{1,2}))@(\d{2}):(\d{2})$/.exec(rule)
  if (!m) return null
  const hh = Number(m[4])
  const mm = Number(m[5])
  if (hh > 23 || mm > 59) return null
  const days = m[2] ? m[2].split(',').map((d) => DAYS.indexOf(d)) : null
  if (days?.some((d) => d < 0)) return null
  const dom = m[3] ? Number(m[3]) : null
  if (dom !== null && (dom < 1 || dom > 31)) return null
  for (let i = 0; i <= 62; i++) {
    const d = new Date(after.getFullYear(), after.getMonth(), after.getDate() + i, hh, mm, 0, 0)
    if (d <= after) continue
    const wd = d.getDay()
    if (m[1] === 'weekdays' && (wd === 0 || wd === 6)) continue
    if (days && !days.includes(wd)) continue
    if (dom !== null && d.getDate() !== dom) continue
    return d
  }
  return null
}

/** Human wording of a rule, for the UI and for JARVIS. */
export function describeRule(rule: string | null): string {
  if (!rule) return 'once'
  const every = /^every:(\d+)([mhd])$/.exec(rule)
  if (every) return `every ${every[1]} ${{ m: 'minute', h: 'hour', d: 'day' }[every[2] as 'm' | 'h' | 'd']}${every[1] === '1' ? '' : 's'}`
  const m = /^(daily|weekdays|weekly:([a-z,]+)|monthly:(\d{1,2}))@(\d{2}:\d{2})$/.exec(rule)
  if (!m) return rule
  if (m[1] === 'daily') return `daily at ${m[4]}`
  if (m[1] === 'weekdays') return `weekdays at ${m[4]}`
  if (m[2]) return `every ${m[2].split(',').join(', ')} at ${m[4]}`
  return `monthly on day ${m[3]} at ${m[4]}`
}
