// PERFORMANCE INTELLIGENCE: shared types and the deterministic engine. Every number (progress,
// completion rates, consistency, streaks, time totals, forecasts, risk) is calculated here from stored
// records; the AI only interprets these results. Facts, calculations, estimates and hypotheses are
// labelled as such.

export const BUILTIN_CATEGORIES = ['School / Education', 'Business', 'Sports / Athletics', 'Personal Development', 'Finance', 'Technology', 'Health and Wellness', 'Other'] as const
export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const
export type Priority = (typeof PRIORITIES)[number]
export const GOAL_STATUSES = ['not_started', 'active', 'at_risk', 'paused', 'completed', 'archived'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]
export const STATUS_LABEL: Record<GoalStatus, string> = { not_started: 'Not started', active: 'Active', at_risk: 'At risk', paused: 'Paused', completed: 'Completed', archived: 'Archived' }
export type GoalKind = 'long' | 'short'
export type ProgressMode = 'manual' | 'milestones' | 'tasks' | 'metric'
export const MODE_LABEL: Record<ProgressMode, string> = { manual: 'Manual', milestones: 'Milestones (weighted)', tasks: 'Tasks (weighted)', metric: 'Measured target' }

export interface Category {
  id: number
  name: string
  builtin: boolean
}

export interface Goal {
  id: number
  kind: GoalKind
  name: string
  description: string
  categoryId: number | null
  category: string | null
  startDate: string | null
  targetDate: string | null
  priority: Priority
  status: GoalStatus
  progressMode: ProgressMode
  manualProgress: number
  metric: { start: number; target: number; current: number; unit: string } | null
  parentId: number | null
  notes: string
  tags: string[]
  /** Estimated total effort (minutes), used when tasks/milestones have no estimates. */
  estimateMin: number | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
  archivedAt: string | null
}

export type MilestoneStatus = 'not_started' | 'active' | 'completed' | 'blocked'
export interface Milestone {
  id: number
  goalId: number
  name: string
  description: string
  deadline: string | null
  priority: Priority
  status: MilestoneStatus
  weight: number
  /** Manual percentage, used when the milestone has no tasks. */
  manualProgress: number
  /** Estimated effort (minutes), used when the milestone has no tasks. */
  estimateMin: number | null
  notes: string
  sort: number
  createdAt: string
  completedAt: string | null
}

/** A JARVIS task (from the existing Tasks system) with its goal link. */
export interface GoalTask {
  id: number
  title: string
  notes: string | null
  priority: Priority
  dueAt: string | null
  completedAt: string | null
  createdAt: string
  goalId: number | null
  milestoneId: number | null
  parentTaskId: number | null
  weight: number
  estimateMin: number | null
  /** The first estimate ever given (revisions never overwrite it). */
  originalEstimateMin: number | null
  /** Logged time on this task (minutes, from time entries). */
  actualMin: number
  recurrence: string | null
  /** Times the due date passed while it was still open (for "repeatedly unfinished"). */
  slips: number
}

export type NodeType = 'goal' | 'milestone' | 'task'
export interface Dependency {
  id: number
  /** `from` cannot finish before `to`. */
  fromType: NodeType
  fromId: number
  toType: NodeType
  toId: number
}

export interface Habit {
  id: number
  name: string
  description: string
  /** daily, weekly (target times per week), or specific weekdays (0=Sun … 6=Sat). */
  frequency: 'daily' | 'weekly' | 'weekdays'
  target: number
  days: number[]
  startDate: string
  endDate: string | null
  goalId: number | null
  reminder: string | null
  /** Minutes each check-in takes (reserved from weekly capacity in forecasts). */
  minutes: number | null
  pausedAt: string | null
  archivedAt: string | null
  createdAt: string
}
export interface HabitCheck {
  habitId: number
  date: string
  done: boolean
}

export interface TimeEntry {
  id: number
  goalId: number | null
  taskId: number | null
  startedAt: string
  endedAt: string | null
  minutes: number
  note: string
  source: 'timer' | 'manual'
  createdAt: string
}

export interface ProgressPoint {
  at: string
  progress: number
  source: string
}

/** A goal with everything calculated. */
export interface GoalView extends Goal {
  progress: number
  progressSource: string
  milestones: (Milestone & { progress: number; taskCount: number; doneTasks: number })[]
  tasks: GoalTask[]
  children: number[]
  minutes: number
  history: ProgressPoint[]
  forecast: Forecast
  risk: Risk
  blockedBy: { type: NodeType; id: number; name: string; reason: string }[]
}

export interface Forecast {
  /** Average progress gained per week over the measured window (calculated). */
  ratePerWeek: number | null
  /** Projected completion date at that rate (estimate). */
  projected: string | null
  /** Days of history the estimate is based on. */
  basisDays: number
  note: string
}
export interface Risk {
  level: 'none' | 'watch' | 'at_risk' | 'overdue'
  reasons: string[]
}

// ---------------------------------------------------------------- dates

export const DAY = 86400_000
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parseYmd = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const daysBetween = (a: Date, b: Date) => Math.round((parseYmd(ymd(b)).getTime() - parseYmd(ymd(a)).getTime()) / DAY)
export const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n))
/** Long-term when it spans more than ~6 weeks (or has no end and is a parent). */
export function classifyKind(start: string | null, target: string | null): GoalKind {
  if (!target) return 'long'
  return daysBetween(start ? parseYmd(start) : new Date(), parseYmd(target)) > 42 ? 'long' : 'short'
}

// ---------------------------------------------------------------- progress

/** Task progress for a set of tasks: weighted by weight, with subtasks counting toward their parent. */
export function taskProgress(tasks: GoalTask[]): { pct: number; done: number; total: number } {
  const top = tasks.filter((t) => !t.parentTaskId || !tasks.some((p) => p.id === t.parentTaskId))
  let w = 0
  let got = 0
  for (const t of top) {
    const subs = tasks.filter((s) => s.parentTaskId === t.id)
    const weight = t.weight > 0 ? t.weight : 1
    // A task with subtasks is as done as its subtasks (unless it is itself completed).
    const frac = t.completedAt ? 1 : subs.length ? subs.filter((s) => s.completedAt).length / subs.length : 0
    w += weight
    got += weight * frac
  }
  return { pct: w ? (got / w) * 100 : 0, done: tasks.filter((t) => t.completedAt).length, total: tasks.length }
}

export function milestoneProgress(m: Milestone, tasks: GoalTask[]): number {
  if (m.status === 'completed') return 100
  const ts = tasks.filter((t) => t.milestoneId === m.id)
  return ts.length ? taskProgress(ts).pct : clamp(m.manualProgress)
}

/** Progress for a goal by its chosen mode, and a sentence saying where the number came from. */
export function goalProgress(g: Goal, ms: Milestone[], tasks: GoalTask[]): { progress: number; source: string } {
  if (g.status === 'completed') return { progress: 100, source: 'Goal marked completed' }
  if (g.progressMode === 'manual') return { progress: clamp(g.manualProgress), source: 'Entered by you' }
  if (g.progressMode === 'metric') {
    if (!g.metric) return { progress: 0, source: 'No measurable target set' }
    const { start, target, current, unit } = g.metric
    if (target === start) return { progress: current >= target ? 100 : 0, source: `${current} of ${target} ${unit}` }
    return { progress: clamp(((current - start) / (target - start)) * 100), source: `${current} of ${target} ${unit} (from ${start})` }
  }
  if (g.progressMode === 'milestones') {
    if (!ms.length) return { progress: 0, source: 'No milestones yet' }
    const w = ms.reduce((t, m) => t + (m.weight > 0 ? m.weight : 1), 0)
    const p = ms.reduce((t, m) => t + (m.weight > 0 ? m.weight : 1) * milestoneProgress(m, tasks), 0) / w
    return { progress: clamp(p), source: `${ms.filter((m) => m.status === 'completed').length} of ${ms.length} milestones done, weighted` }
  }
  const tp = taskProgress(tasks)
  return { progress: tp.total ? clamp(tp.pct) : 0, source: tp.total ? `${tp.done} of ${tp.total} tasks done, weighted` : 'No linked tasks yet' }
}

// ---------------------------------------------------------------- forecast and risk

export function forecast(history: ProgressPoint[], progress: number, now = new Date()): Forecast {
  const window = history.filter((h) => now.getTime() - new Date(h.at).getTime() <= 28 * DAY).sort((a, b) => a.at.localeCompare(b.at))
  if (progress >= 100) return { ratePerWeek: null, projected: null, basisDays: 0, note: 'Complete.' }
  if (window.length < 2) return { ratePerWeek: null, projected: null, basisDays: 0, note: 'Not enough progress history yet to estimate.' }
  const first = window[0]
  const days = (now.getTime() - new Date(first.at).getTime()) / DAY
  if (days < 3) return { ratePerWeek: null, projected: null, basisDays: Math.round(days), note: 'Less than 3 days of history: too early to estimate.' }
  const gained = progress - first.progress
  const rate = (gained / days) * 7
  if (rate <= 0) return { ratePerWeek: Math.round(rate * 10) / 10, projected: null, basisDays: Math.round(days), note: `No measured progress in the last ${Math.round(days)} days.` }
  const weeks = (100 - progress) / rate
  return { ratePerWeek: Math.round(rate * 10) / 10, projected: ymd(new Date(now.getTime() + weeks * 7 * DAY)), basisDays: Math.round(days), note: `Estimate: at ${rate.toFixed(1)}%/week (last ${Math.round(days)} days).` }
}

export function risk(g: Goal, progress: number, fc: Forecast, overdueMilestones: number, now = new Date()): Risk {
  const reasons: string[] = []
  if (g.status === 'completed' || g.status === 'archived' || g.status === 'paused') return { level: 'none', reasons }
  if (g.targetDate) {
    const left = daysBetween(now, parseYmd(g.targetDate))
    if (left < 0 && progress < 100) return { level: 'overdue', reasons: [`Target date passed ${-left} day(s) ago at ${Math.round(progress)}%.`] }
    if (fc.projected && fc.projected > g.targetDate) reasons.push(`Estimated finish ${fc.projected} is after the target ${g.targetDate}.`)
    const start = g.startDate ? parseYmd(g.startDate) : new Date(g.createdAt)
    const span = daysBetween(start, parseYmd(g.targetDate))
    const elapsed = span > 0 ? clamp((daysBetween(start, now) / span) * 100) : 0
    if (span > 0 && elapsed - progress > 35) reasons.push(`${Math.round(elapsed)}% of the time is used but progress is ${Math.round(progress)}%.`)
  }
  if (overdueMilestones) reasons.push(`${overdueMilestones} milestone(s) overdue.`)
  return { level: reasons.length >= 2 || overdueMilestones ? 'at_risk' : reasons.length ? 'watch' : 'none', reasons }
}

// ---------------------------------------------------------------- habits

/** Days a habit was scheduled within [from, to] (inclusive), respecting start/end and pauses' history. */
export function scheduledDays(h: Habit, from: Date, to: Date): string[] {
  const out: string[] = []
  const start = parseYmd(h.startDate)
  const end = h.endDate ? parseYmd(h.endDate) : null
  for (let d = new Date(from); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (d < start || (end && d > end)) continue
    if (h.frequency === 'weekdays' && !h.days.includes(d.getDay())) continue
    out.push(ymd(d))
  }
  return out
}

export interface HabitStats {
  /** Completions / scheduled occurrences in the window (0..1). */
  rate: number | null
  done: number
  expected: number
  missed: number
  streak: number
  bestStreak: number
}

/** Consistency over [from, to]. Weekly habits are measured per week against their target. */
export function habitStats(h: Habit, checks: HabitCheck[], from: Date, to: Date): HabitStats {
  const done = new Set(checks.filter((c) => c.habitId === h.id && c.done).map((c) => c.date))
  if (h.frequency === 'weekly') {
    let expected = 0
    let got = 0
    for (let w = new Date(from); w <= to; w = new Date(w.getTime() + 7 * DAY)) {
      const days = scheduledDays(h, w, new Date(Math.min(to.getTime(), w.getTime() + 6 * DAY)))
      if (!days.length) continue
      expected += h.target
      got += Math.min(h.target, days.filter((d) => done.has(d)).length)
    }
    return { rate: expected ? got / expected : null, done: got, expected, missed: expected - got, streak: weeklyStreak(h, done, to), bestStreak: 0 }
  }
  const days = scheduledDays(h, from, to)
  const got = days.filter((d) => done.has(d)).length
  // Streak: consecutive scheduled days completed, counting back from today (today not yet done does not break it).
  const all = scheduledDays(h, parseYmd(h.startDate), to)
  let streak = 0
  for (let i = all.length - 1; i >= 0; i--) {
    if (done.has(all[i])) streak++
    else if (i === all.length - 1 && all[i] === ymd(to)) continue
    else break
  }
  let best = 0
  let run = 0
  for (const d of all) {
    run = done.has(d) ? run + 1 : 0
    best = Math.max(best, run)
  }
  return { rate: days.length ? got / days.length : null, done: got, expected: days.length, missed: days.length - got - (days.at(-1) === ymd(to) && !done.has(ymd(to)) ? 1 : 0), streak, bestStreak: best }
}
function weeklyStreak(h: Habit, done: Set<string>, to: Date): number {
  let streak = 0
  for (let w = 0; w < 104; w++) {
    const end = new Date(to.getTime() - w * 7 * DAY)
    const start = new Date(end.getTime() - 6 * DAY)
    const n = scheduledDays(h, start, end).filter((d) => done.has(d)).length
    if (n >= h.target) streak++
    else if (w === 0) continue
    else break
  }
  return streak
}

// ---------------------------------------------------------------- time

/** Total minutes, counting overlapping entries once (so a duplicate timer can't inflate totals). */
export function totalMinutes(entries: Pick<TimeEntry, 'startedAt' | 'endedAt' | 'minutes'>[], now = new Date()): number {
  const spans = entries
    .map((e) => {
      const s = new Date(e.startedAt).getTime()
      const end = e.endedAt ? new Date(e.endedAt).getTime() : Math.max(s, now.getTime())
      return [s, Math.max(end, s + (e.endedAt ? 0 : 0))] as [number, number]
    })
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let cur: [number, number] | null = null
  for (const sp of spans) {
    if (!cur || sp[0] > cur[1]) {
      if (cur) total += cur[1] - cur[0]
      cur = [...sp]
    } else cur[1] = Math.max(cur[1], sp[1])
  }
  if (cur) total += cur[1] - cur[0]
  return Math.round(total / 60000)
}

// ---------------------------------------------------------------- dependencies

/** Unfinished prerequisites of a node (direct), with why each matters. */
export function blockers(
  node: { type: NodeType; id: number },
  deps: Dependency[],
  lookup: (t: NodeType, id: number) => { name: string; done: boolean; due: string | null } | null,
  now = new Date()
): { type: NodeType; id: number; name: string; reason: string }[] {
  return deps
    .filter((d) => d.fromType === node.type && d.fromId === node.id)
    .map((d) => {
      const n = lookup(d.toType, d.toId)
      if (!n) return { type: d.toType, id: d.toId, name: `(deleted ${d.toType})`, reason: 'the prerequisite was deleted' }
      if (n.done) return null
      const overdue = n.due && parseYmd(n.due) < parseYmd(ymd(now))
      return { type: d.toType, id: d.toId, name: n.name, reason: overdue ? `prerequisite overdue since ${n.due!.slice(0, 10)}` : 'prerequisite not finished' }
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
}

/** Would adding from→to create a cycle? */
export function createsCycle(deps: Pick<Dependency, 'fromType' | 'fromId' | 'toType' | 'toId'>[], from: { type: NodeType; id: number }, to: { type: NodeType; id: number }): boolean {
  const key = (t: NodeType, i: number) => `${t}:${i}`
  const edges = new Map<string, string[]>()
  for (const d of [...deps, { fromType: from.type, fromId: from.id, toType: to.type, toId: to.id }]) edges.set(key(d.fromType, d.fromId), [...(edges.get(key(d.fromType, d.fromId)) ?? []), key(d.toType, d.toId)])
  const start = key(from.type, from.id)
  const seen = new Set<string>()
  const stack = [key(to.type, to.id)]
  while (stack.length) {
    const n = stack.pop()!
    if (n === start) return true
    if (seen.has(n)) continue
    seen.add(n)
    stack.push(...(edges.get(n) ?? []))
  }
  return false
}

// ---------------------------------------------------------------- findings (what the coach interprets)

export type FindingKind = 'stalled' | 'at_risk' | 'overdue' | 'progressing' | 'repeated_slips' | 'overload' | 'blocked' | 'habit_drop' | 'schedule_conflict' | 'no_plan' | 'estimate_gap' | 'predicted_late'
export interface Finding {
  kind: FindingKind
  goalId: number | null
  /** Measured facts and calculations only (no interpretation). */
  facts: string[]
  severity: 1 | 2 | 3
}

export interface Recommendation {
  id: number
  title: string
  observed: string
  why: string
  data: string[]
  action: string
  benefit: string
  confidence: 'high' | 'medium' | 'low' | null
  /** Hypothesis vs measured: the coach must say which. */
  basis: 'measured' | 'estimate' | 'hypothesis'
  /** A concrete change JARVIS can make — only after approval. */
  change: ProposedChange | null
  goalId: number | null
  status: 'open' | 'approved' | 'rejected' | 'applied' | 'failed'
  createdAt: string
  decidedAt: string | null
  source: 'ai' | 'rules'
}

export type ProposedChange =
  | { type: 'deadline'; goalId: number; before: string | null; after: string }
  | { type: 'priority'; goalId: number; before: Priority; after: Priority }
  | { type: 'status'; goalId: number; before: GoalStatus; after: GoalStatus }
  | { type: 'split'; goalId: number; children: { name: string; targetDate: string | null }[] }
  | { type: 'milestone_deadline'; milestoneId: number; before: string | null; after: string }
  | { type: 'schedule'; goalId: number; title: string; start: string; end: string }

export interface ReportData {
  kind: 'weekly' | 'monthly'
  periodStart: string
  periodEnd: string
  timezone: string
  goalsCompleted: { id: number; name: string }[]
  goalsProgressed: { id: number; name: string; from: number; to: number }[]
  goalsStalled: { id: number; name: string; progress: number }[]
  goalsAtRisk: { id: number; name: string; reasons: string[] }[]
  milestonesCompleted: { id: number; name: string; goal: string }[]
  tasksCompleted: number
  tasksDue: number
  onTimeRate: number | null
  minutes: number
  minutesByCategory: { category: string; minutes: number }[]
  habitConsistency: number | null
  habits: { name: string; rate: number | null }[]
  strongest: string | null
  bottleneck: string | null
  achievements: string[]
  previous: { minutes: number; tasksCompleted: number; goalsCompleted: number; habitConsistency: number | null } | null
  priorities: string[]
  /** Forecasts as of when the report was generated (calculated, not measured). */
  forecast?: { asOf: string; onTrack: number; behind: number; unknown: number; requiredH: number; capacityH: number; goals: { name: string; target: string | null; predicted: string | null; status: string; probability: number | null }[] }
  /** Learning activities tracked by other JARVIS areas (e.g. Chess Academy), from their own records. */
  activities?: { name: string; lines: string[]; data: Record<string, number | string | null> }[]
}

export interface PerformanceReport {
  id: number
  kind: 'weekly' | 'monthly'
  periodStart: string
  periodEnd: string
  data: ReportData
  summary: string
  createdAt: string
  notionUrl: string | null
}

export interface PerformanceSettings {
  notify: { deadlines: boolean; overdue: boolean; stalled: boolean; atRisk: boolean; habits: boolean; reports: boolean; recommendations: boolean }
  /** Days before a deadline to warn. */
  deadlineDays: number
  /** At most this many performance notifications a day. */
  maxPerDay: number
  /** Hours you usually work toward goals (for free-slot suggestions). */
  workHours: { start: number; end: number }
  /** Days with no progress before a goal counts as stalled. */
  stalledDays: number
  /** Hours you plan to work on goals each weekday (Sunday first): the forecast's capacity. */
  weeklyHours: number[]
}
export const DEFAULT_PERFORMANCE_SETTINGS: PerformanceSettings = {
  notify: { deadlines: true, overdue: true, stalled: true, atRisk: true, habits: true, reports: true, recommendations: false },
  deadlineDays: 3,
  maxPerDay: 3,
  workHours: { start: 9, end: 21 },
  stalledDays: 10,
  weeklyHours: [3, 2, 2, 2, 2, 2, 3]
}

/** The dashboard (all calculated in the main process). */
export interface PerformanceOverview {
  counts: { active: number; completed: number; atRisk: number; total: number }
  overallProgress: number | null
  weeklyCompletion: number | null
  monthlyCompletion: number | null
  habitConsistency: number | null
  minutes: { total: number; byCategory: { category: string; minutes: number }[]; byDay: { day: string; minutes: number }[] }
  upcoming: { type: 'goal' | 'milestone' | 'task'; id: number; name: string; date: string; goal: string }[]
  overdue: { id: number; name: string; deadline: string; goal: string; goalId: number }[]
  achievements: { at: string; text: string }[]
  byCategory: { category: string; goals: number; progress: number }[]
  trend: { day: string; progress: number }[]
  priorities: { taskId: number | null; title: string; goal: string; goalId: number; why: string; score: number }[]
  goals: GoalView[]
  timer: TimeEntry | null
  forecast: import('./forecasting').ServedForecast
}
export interface GoalInput {
  name: string
  description?: string
  kind?: GoalKind
  category?: string | number | null
  startDate?: string | null
  targetDate?: string | null
  priority?: Priority
  progressMode?: ProgressMode
  metric?: { start?: number; target: number; current?: number; unit?: string } | null
  parentId?: number | null
  notes?: string
  tags?: string[]
  estimateMin?: number | null
}
export type GoalPatch = Partial<{ estimateMin: number | null; name: string; description: string; kind: GoalKind; category: string | number | null; startDate: string | null; targetDate: string | null; priority: Priority; progressMode: ProgressMode; manualProgress: number; metric: { start: number; target: number; current: number; unit: string } | null; parentId: number | null; notes: string; tags: string[] }>
