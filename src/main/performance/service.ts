// PERFORMANCE INTELLIGENCE: goals, milestones, habits, time and reports, on JARVIS's one database and its
// existing Tasks system (goal tasks are ordinary JARVIS tasks with a link row). All numbers come from the
// deterministic engine in @shared/performance; the AI coach interprets measured findings and proposes
// changes that are applied only after the user approves. Consequential changes are audited.
import type { CalendarEvent, MainEvent } from '@shared/types'
import {
  BUILTIN_CATEGORIES,
  DAY,
  DEFAULT_PERFORMANCE_SETTINGS,
  PRIORITIES,
  STATUS_LABEL,
  blockers,
  clamp,
  classifyKind,
  createsCycle,
  daysBetween,
  forecast,
  goalProgress,
  habitStats,
  milestoneProgress,
  parseYmd,
  risk,
  totalMinutes,
  ymd,
  type Category,
  type Dependency,
  type Finding,
  type Goal,
  type GoalStatus,
  type GoalTask,
  type GoalView,
  type Habit,
  type HabitCheck,
  type Milestone,
  type NodeType,
  type PerformanceOverview,
  type PerformanceReport,
  type PerformanceSettings,
  type Priority,
  type ProgressMode,
  type ProposedChange,
  type Recommendation,
  type ReportData,
  type TimeEntry
} from '@shared/performance'
import type { Repos } from '../db'
import { relatedSection, type KnowledgeLookup } from '../knowledge/related'
import { computeForecast, meaningfulChange, MIN_TRACKED_DAYS, simulate, type EstimationHistory, type FcGoal, type ForecastInput, type ForecastStatus, type ScenarioChange, type ServedForecast, type ServedGoalForecast, type Simulation } from '@shared/forecasting'

export interface PerfDeps {
  repos: Repos
  settings: () => PerformanceSettings
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  /** The active calendar (Google or macOS); throws when not connected or not permitted. */
  calendar?: () => { events(a: Date, b: Date): Promise<CalendarEvent[]>; createEvent(e: { title: string; start: string; end?: string; notes?: string }): Promise<CalendarEvent> }
  /** AI interpretation of measured findings (returns JSON text); throws when unavailable. */
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  remember?: (text: string) => Promise<unknown>
  /** Knowledge graph lookup for this branch (what the user's goals connect to). */
  knowledge?: KnowledgeLookup
  notify?: (title: string, body: string) => void
  /** Notion export (one-way, user-triggered). */
  notion?: () => { createPage(parent: { pageId?: string }, title: string, content: string): Promise<{ id: string; url: string }> } | null
  timezone?: () => string
  now?: () => Date
  /** Sections contributed by other JARVIS areas to weekly/monthly reports (e.g. Chess Academy). */
  reportExtras?: (from: Date, to: Date) => ({ name: string; lines: string[]; data: Record<string, number | string | null> } | null)[]
}

type GRow = { id: number; kind: 'long' | 'short'; name: string; description: string; category_id: number | null; cat: string | null; start_date: string | null; target_date: string | null; priority: Priority; status: GoalStatus; progress_mode: ProgressMode; manual_progress: number; metric_start: number | null; metric_target: number | null; metric_current: number | null; metric_unit: string | null; parent_id: number | null; notes: string; tags: string; created_at: string; updated_at: string; completed_at: string | null; archived_at: string | null; estimate_min: number | null }

const MAX_TEXT = 4000
const s = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const date = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(Date.parse(v.slice(0, 10)))) throw new Error(`“${String(v)}” is not a date (use YYYY-MM-DD).`)
  return v.slice(0, 10)
}

const minutesOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n < 0) throw new Error('An estimate must be a number of minutes.')
  return n > 0 ? Math.min(n, 1_000_000) : null
}

export class PerformanceService {
  constructor(private d: PerfDeps) {
    this.ensureCategories()
  }

  private get db() {
    return this.d.repos.db.$raw
  }
  private clock(): Date {
    return this.d.now?.() ?? new Date()
  }
  private settings(): PerformanceSettings {
    const x = this.d.settings()
    return { ...DEFAULT_PERFORMANCE_SETTINGS, ...x, notify: { ...DEFAULT_PERFORMANCE_SETTINGS.notify, ...x?.notify }, workHours: { ...DEFAULT_PERFORMANCE_SETTINGS.workHours, ...x?.workHours } }
  }
  private changed(): void {
    this.d.emit({ type: 'data-changed', entity: 'performance' })
  }
  /** Audit trail for consequential changes (before/after). */
  private audit(kind: string, entity: string, id: number | null, detail: Record<string, unknown>): void {
    this.db.prepare('INSERT INTO perf_events (at, kind, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)').run(this.clock().toISOString(), kind, entity, id, JSON.stringify(detail))
  }

  // ---------------------------------------------------------------- categories

  private ensureCategories(): void {
    const ins = this.db.prepare('INSERT OR IGNORE INTO perf_categories (name, builtin) VALUES (?, 1)')
    for (const c of BUILTIN_CATEGORIES) ins.run(c)
  }
  categories(): Category[] {
    return (this.db.prepare('SELECT id, name, builtin FROM perf_categories ORDER BY builtin DESC, name').all() as { id: number; name: string; builtin: number }[]).map((r) => ({ id: r.id, name: r.name, builtin: !!r.builtin }))
  }
  addCategory(name: string): Category[] {
    const n = s(name, 60)
    if (!n) throw new Error('A category needs a name.')
    this.db.prepare('INSERT OR IGNORE INTO perf_categories (name, builtin) VALUES (?, 0)').run(n)
    this.changed()
    return this.categories()
  }
  private categoryId(name: string | number | null | undefined): number | null {
    if (name === null || name === undefined || name === '') return null
    if (typeof name === 'number') return name
    const r = this.db.prepare('SELECT id FROM perf_categories WHERE lower(name) = lower(?)').get(name) as { id: number } | undefined
    if (r) return r.id
    // Loose match: "school" → "School / Education", "sports" → "Sports / Athletics".
    const all = this.categories()
    const hit = all.find((c) => c.name.toLowerCase().split(/[\s/]+/).includes(name.toLowerCase().replace(/s$/, ''))) ?? all.find((c) => c.name.toLowerCase().includes(name.toLowerCase()))
    return hit?.id ?? (this.addCategory(name), (this.db.prepare('SELECT id FROM perf_categories WHERE name = ?').get(s(name, 60)) as { id: number }).id)
  }

  // ---------------------------------------------------------------- goals

  private toGoal(r: GRow): Goal {
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      description: r.description,
      categoryId: r.category_id,
      category: r.cat,
      startDate: r.start_date,
      targetDate: r.target_date,
      priority: r.priority,
      status: r.status,
      progressMode: r.progress_mode,
      manualProgress: r.manual_progress,
      metric: r.metric_target !== null ? { start: r.metric_start ?? 0, target: r.metric_target, current: r.metric_current ?? r.metric_start ?? 0, unit: r.metric_unit ?? '' } : null,
      parentId: r.parent_id,
      notes: r.notes,
      tags: JSON.parse(r.tags),
      estimateMin: r.estimate_min,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      completedAt: r.completed_at,
      archivedAt: r.archived_at
    }
  }
  goal(id: number): Goal {
    const r = this.db.prepare('SELECT g.*, c.name AS cat FROM goals g LEFT JOIN perf_categories c ON c.id = g.category_id WHERE g.id = ?').get(id) as GRow | undefined
    if (!r) throw new Error(`There is no goal #${id}.`)
    return this.toGoal(r)
  }
  goals(o: { includeArchived?: boolean } = {}): Goal[] {
    return (this.db.prepare(`SELECT g.*, c.name AS cat FROM goals g LEFT JOIN perf_categories c ON c.id = g.category_id ${o.includeArchived ? '' : "WHERE g.status != 'archived'"} ORDER BY CASE g.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, g.target_date IS NULL, g.target_date, g.id`).all() as GRow[]).map((r) => this.toGoal(r))
  }

  createGoal(i: { name: string; description?: string; kind?: 'long' | 'short'; category?: string | number | null; startDate?: string | null; targetDate?: string | null; priority?: Priority; progressMode?: ProgressMode; metric?: { start?: number; target: number; current?: number; unit?: string } | null; parentId?: number | null; notes?: string; tags?: string[]; estimateMin?: number | null }): Goal {
    const name = s(i.name, 200)
    if (!name) throw new Error('A goal needs a name.')
    const start = date(i.startDate) ?? ymd(this.clock())
    const target = date(i.targetDate)
    if (target && target < start) throw new Error('The target date is before the start date.')
    if (i.parentId) this.goal(i.parentId)
    const priority = PRIORITIES.includes(i.priority as Priority) ? (i.priority as Priority) : 'medium'
    const mode: ProgressMode = i.progressMode ?? (i.metric ? 'metric' : 'tasks')
    const t = this.clock().toISOString()
    const id = Number(
      this.db
        .prepare('INSERT INTO goals (kind, name, description, category_id, start_date, target_date, priority, status, progress_mode, manual_progress, metric_start, metric_target, metric_current, metric_unit, parent_id, notes, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(i.kind ?? classifyKind(start, target), name, s(i.description, MAX_TEXT), this.categoryId(i.category), start, target, priority, start > ymd(this.clock()) ? 'not_started' : 'active', mode, i.metric ? i.metric.start ?? 0 : null, i.metric?.target ?? null, i.metric ? i.metric.current ?? i.metric.start ?? 0 : null, i.metric?.unit ?? null, i.parentId ?? null, s(i.notes, MAX_TEXT), JSON.stringify((i.tags ?? []).map((x) => s(x, 40)).filter(Boolean)), t, t).lastInsertRowid
    )
    const est = minutesOrNull(i.estimateMin)
    if (est) (this.db.prepare('UPDATE goals SET estimate_min = ? WHERE id = ?').run(est, id), this.recordEstimate('goal', id, est))
    this.audit('created', 'goal', id, { name })
    this.snapshot(id, 'created')
    this.changed()
    return this.goal(id)
  }

  /** Edits from the user. Manual progress is only ever changed here (by the user), never recalculated over. */
  updateGoal(id: number, p: Partial<{ estimateMin: number | null; name: string; description: string; kind: 'long' | 'short'; category: string | number | null; startDate: string | null; targetDate: string | null; priority: Priority; progressMode: ProgressMode; manualProgress: number; metric: { start: number; target: number; current: number; unit: string } | null; parentId: number | null; notes: string; tags: string[] }>, by: 'user' | 'jarvis-approved' = 'user'): Goal {
    const g = this.goal(id)
    const set: Record<string, unknown> = {}
    if (p.name !== undefined) set.name = s(p.name, 200) || g.name
    if (p.description !== undefined) set.description = s(p.description, MAX_TEXT)
    if (p.kind) set.kind = p.kind
    if (p.category !== undefined) set.category_id = this.categoryId(p.category)
    if (p.startDate !== undefined) set.start_date = date(p.startDate)
    if (p.targetDate !== undefined) set.target_date = date(p.targetDate)
    if ((set.target_date ?? g.targetDate) && (set.start_date ?? g.startDate) && String(set.target_date ?? g.targetDate) < String(set.start_date ?? g.startDate)) throw new Error('The target date is before the start date.')
    if (p.priority) {
      if (!PRIORITIES.includes(p.priority)) throw new Error('Priority must be low, medium, high or critical.')
      set.priority = p.priority
    }
    if (p.progressMode) set.progress_mode = p.progressMode
    if (p.manualProgress !== undefined) set.manual_progress = clamp(Number(p.manualProgress) || 0)
    if (p.metric !== undefined) {
      set.metric_start = p.metric?.start ?? null
      set.metric_target = p.metric?.target ?? null
      set.metric_current = p.metric?.current ?? null
      set.metric_unit = p.metric?.unit ?? null
      if (p.metric && g.metric && p.metric.current !== g.metric.current) this.db.prepare('INSERT INTO goal_metric_log (goal_id, at, value) VALUES (?, ?, ?)').run(id, this.clock().toISOString(), p.metric.current)
    }
    if (p.parentId !== undefined) {
      if (p.parentId === id) throw new Error('A goal cannot be its own parent.')
      for (let x = p.parentId; x; x = this.goal(x).parentId) if (x === id) throw new Error('That would make the goal its own ancestor.')
      set.parent_id = p.parentId
    }
    if (p.notes !== undefined) set.notes = s(p.notes, MAX_TEXT)
    if (p.tags) set.tags = JSON.stringify(p.tags.map((x) => s(x, 40)).filter(Boolean))
    if (p.estimateMin !== undefined) {
      set.estimate_min = minutesOrNull(p.estimateMin)
      this.recordEstimate('goal', id, set.estimate_min as number | null, g.estimateMin)
    }
    const keys = Object.keys(set)
    if (!keys.length) return g
    this.db.prepare(`UPDATE goals SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => set[k]), this.clock().toISOString(), id)
    this.audit('updated', 'goal', id, { by, changes: Object.fromEntries(keys.map((k) => [k, { before: (g as unknown as Record<string, unknown>)[camel(k)] ?? null, after: set[k] }])) })
    this.snapshot(id, p.manualProgress !== undefined ? 'manual update' : p.metric ? 'measurement' : 'edit')
    this.changed()
    return this.goal(id)
  }

  setStatus(id: number, status: GoalStatus, by: 'user' | 'jarvis-approved' = 'user'): Goal {
    const g = this.goal(id)
    const t = this.clock().toISOString()
    this.db.prepare('UPDATE goals SET status = ?, completed_at = ?, archived_at = ?, updated_at = ? WHERE id = ?').run(status, status === 'completed' ? g.completedAt ?? t : null, status === 'archived' ? t : null, t, id)
    this.audit('status', 'goal', id, { by, before: g.status, after: status })
    this.snapshot(id, `status: ${STATUS_LABEL[status]}`)
    if (status === 'completed' && g.status !== 'completed') void this.d.remember?.(`Achievement: completed the goal “${g.name}” on ${ymd(this.clock())}${g.targetDate ? ` (target ${g.targetDate})` : ''}.`).catch(() => undefined)
    this.changed()
    return this.goal(id)
  }

  /** Copies the goal, its milestones and (as new tasks) its open tasks; history stays with the original. */
  duplicateGoal(id: number): Goal {
    const g = this.goal(id)
    const c = this.createGoal({ name: `${g.name} (copy)`, description: g.description, kind: g.kind, category: g.categoryId, startDate: ymd(this.clock()), targetDate: g.targetDate && g.targetDate >= ymd(this.clock()) ? g.targetDate : null, priority: g.priority, progressMode: g.progressMode, metric: g.metric ? { ...g.metric, current: g.metric.start } : null, parentId: g.parentId, notes: g.notes, tags: g.tags })
    const map = new Map<number, number>()
    for (const m of this.milestones(id)) map.set(m.id, this.addMilestone(c.id, { name: m.name, description: m.description, deadline: m.deadline, priority: m.priority, weight: m.weight }).id)
    for (const t of this.tasksOf(id).filter((x) => !x.completedAt && !x.parentTaskId)) this.createTask({ goalId: c.id, milestoneId: t.milestoneId ? map.get(t.milestoneId) ?? null : null, title: t.title, priority: t.priority, weight: t.weight, estimateMin: t.estimateMin })
    return this.goal(c.id)
  }

  // ---------------------------------------------------------------- milestones

  milestones(goalId?: number): Milestone[] {
    const rows = (goalId ? this.db.prepare('SELECT * FROM goal_milestones WHERE goal_id = ? ORDER BY sort, id').all(goalId) : this.db.prepare('SELECT * FROM goal_milestones ORDER BY goal_id, sort, id').all()) as { id: number; goal_id: number; name: string; description: string; deadline: string | null; priority: Priority; status: Milestone['status']; weight: number; manual_progress: number; notes: string; sort: number; created_at: string; completed_at: string | null; estimate_min: number | null }[]
    return rows.map((r) => ({ id: r.id, goalId: r.goal_id, name: r.name, description: r.description, deadline: r.deadline, priority: r.priority, status: r.status, weight: r.weight, manualProgress: r.manual_progress, estimateMin: r.estimate_min, notes: r.notes, sort: r.sort, createdAt: r.created_at, completedAt: r.completed_at }))
  }
  milestone(id: number): Milestone {
    const m = this.milestones().find((x) => x.id === id)
    if (!m) throw new Error(`There is no milestone #${id}.`)
    return m
  }
  addMilestone(goalId: number, i: { name: string; description?: string; deadline?: string | null; priority?: Priority; weight?: number; notes?: string; estimateMin?: number | null }): Milestone {
    this.goal(goalId)
    const name = s(i.name, 200)
    if (!name) throw new Error('A milestone needs a name.')
    const sort = ((this.db.prepare('SELECT max(sort) AS m FROM goal_milestones WHERE goal_id = ?').get(goalId) as { m: number | null }).m ?? 0) + 1
    const id = Number(this.db.prepare('INSERT INTO goal_milestones (goal_id, name, description, deadline, priority, status, weight, manual_progress, notes, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)').run(goalId, name, s(i.description, MAX_TEXT), date(i.deadline), i.priority ?? 'medium', 'not_started', Math.max(0.1, Math.min(100, i.weight ?? 1)), s(i.notes, MAX_TEXT), sort, this.clock().toISOString()).lastInsertRowid)
    const est = minutesOrNull(i.estimateMin)
    if (est) (this.db.prepare('UPDATE goal_milestones SET estimate_min = ? WHERE id = ?').run(est, id), this.recordEstimate('milestone', id, est))
    this.audit('created', 'milestone', id, { goalId, name })
    this.snapshot(goalId, 'milestone added')
    this.changed()
    return this.milestone(id)
  }
  updateMilestone(id: number, p: Partial<{ estimateMin: number | null; name: string; description: string; deadline: string | null; priority: Priority; status: Milestone['status']; weight: number; manualProgress: number; notes: string; sort: number }>, by: 'user' | 'jarvis-approved' = 'user'): Milestone {
    const m = this.milestone(id)
    const set: Record<string, unknown> = {}
    if (p.name !== undefined) set.name = s(p.name, 200) || m.name
    if (p.description !== undefined) set.description = s(p.description, MAX_TEXT)
    if (p.deadline !== undefined) set.deadline = date(p.deadline)
    if (p.priority) set.priority = p.priority
    if (p.status) {
      set.status = p.status
      set.completed_at = p.status === 'completed' ? m.completedAt ?? this.clock().toISOString() : null
    }
    if (p.weight !== undefined) set.weight = Math.max(0.1, Math.min(100, p.weight))
    if (p.manualProgress !== undefined) set.manual_progress = clamp(p.manualProgress)
    if (p.notes !== undefined) set.notes = s(p.notes, MAX_TEXT)
    if (p.sort !== undefined) set.sort = p.sort
    if (p.estimateMin !== undefined) {
      set.estimate_min = minutesOrNull(p.estimateMin)
      this.recordEstimate('milestone', id, set.estimate_min as number | null, m.estimateMin)
    }
    const keys = Object.keys(set)
    if (!keys.length) return m
    this.db.prepare(`UPDATE goal_milestones SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), id)
    this.audit('updated', 'milestone', id, { by, changes: Object.fromEntries(keys.map((k) => [k, { before: (m as unknown as Record<string, unknown>)[camel(k)] ?? null, after: set[k] }])) })
    this.snapshot(m.goalId, p.status === 'completed' ? `milestone “${m.name}” completed` : 'milestone updated')
    this.changed()
    return this.milestone(id)
  }
  /** Removes a milestone; its tasks stay with the goal (unlinked from the milestone). */
  deleteMilestone(id: number): void {
    const m = this.milestone(id)
    this.db.prepare('UPDATE perf_task_links SET milestone_id = NULL WHERE milestone_id = ?').run(id)
    this.db.prepare("DELETE FROM perf_dependencies WHERE (from_type = 'milestone' AND from_id = ?) OR (to_type = 'milestone' AND to_id = ?)").run(id, id)
    this.db.prepare('DELETE FROM goal_milestones WHERE id = ?').run(id)
    this.audit('deleted', 'milestone', id, { goalId: m.goalId, name: m.name })
    this.snapshot(m.goalId, 'milestone removed')
    this.changed()
  }

  // ---------------------------------------------------------------- tasks (the existing JARVIS Tasks system)

  tasksOf(goalId?: number): GoalTask[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.title, t.notes, t.priority, t.due_at, t.completed_at, t.created_at, l.goal_id, l.milestone_id, l.parent_task_id, l.weight, l.estimate_min, l.recurrence, l.slips,
           (SELECT minutes FROM perf_estimates pe WHERE pe.entity = 'task' AND pe.entity_id = t.id ORDER BY pe.id LIMIT 1) AS orig_est,
           (SELECT coalesce(sum(minutes), 0) FROM time_entries e WHERE e.task_id = t.id) AS actual
         FROM perf_task_links l JOIN tasks t ON t.id = l.task_id ${goalId ? 'WHERE l.goal_id = ?' : ''} ORDER BY t.completed_at IS NOT NULL, t.due_at IS NULL, t.due_at, t.id`
      )
      .all(...(goalId ? [goalId] : [])) as { id: number; title: string; notes: string | null; priority: Priority; due_at: string | null; completed_at: string | null; created_at: string; goal_id: number | null; milestone_id: number | null; parent_task_id: number | null; weight: number; estimate_min: number | null; recurrence: string | null; slips: number; actual: number; orig_est: number | null }[]
    return rows.map((r) => ({ originalEstimateMin: r.orig_est ?? r.estimate_min, id: r.id, title: r.title, notes: r.notes, priority: r.priority, dueAt: r.due_at, completedAt: r.completed_at, createdAt: r.created_at, goalId: r.goal_id, milestoneId: r.milestone_id, parentTaskId: r.parent_task_id, weight: r.weight, estimateMin: r.estimate_min, actualMin: r.actual, recurrence: r.recurrence, slips: r.slips }))
  }

  /** Creates a real JARVIS task (it appears in Tasks everywhere) and links it to the goal. */
  createTask(i: { goalId: number; milestoneId?: number | null; parentTaskId?: number | null; title: string; notes?: string; dueAt?: string | null; priority?: Priority; weight?: number; estimateMin?: number | null; recurrence?: string | null }): GoalTask {
    const g = this.goal(i.goalId)
    if (i.milestoneId && this.milestone(i.milestoneId).goalId !== i.goalId) throw new Error('That milestone belongs to another goal.')
    const title = s(i.title, 300)
    if (!title) throw new Error('A task needs a title.')
    const dup = this.duplicateTask(title, i.goalId)
    if (dup) throw new Error(`A very similar open task already exists: “${dup.title}” (#${dup.id}). Link that one instead, or change the title.`)
    const t = this.d.repos.tasks.add({ title, notes: i.notes ?? null, priority: i.priority ?? 'medium', dueAt: i.dueAt ?? null, list: g.name.slice(0, 60) })
    this.db.prepare('INSERT INTO perf_task_links (task_id, goal_id, milestone_id, parent_task_id, weight, estimate_min, recurrence, linked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(t.id, i.goalId, i.milestoneId ?? null, i.parentTaskId ?? null, Math.max(0.1, Math.min(100, i.weight ?? 1)), i.estimateMin ?? null, i.recurrence ?? null, this.clock().toISOString())
    this.recordEstimate('task', t.id, minutesOrNull(i.estimateMin))
    this.audit('created', 'task', t.id, { goalId: i.goalId, title })
    this.snapshot(i.goalId, 'task added')
    this.d.emit({ type: 'data-changed', entity: 'tasks' })
    this.changed()
    return this.tasksOf(i.goalId).find((x) => x.id === t.id)!
  }
  /** Link an existing JARVIS task to a goal (or move it to another goal/milestone, keeping its history). */
  linkTask(taskId: number, goalId: number, o: { milestoneId?: number | null; weight?: number; estimateMin?: number | null; parentTaskId?: number | null } = {}): GoalTask {
    if (!this.d.repos.tasks.get(taskId)) throw new Error(`There is no task #${taskId}.`)
    this.goal(goalId)
    const prev = this.db.prepare('SELECT goal_id FROM perf_task_links WHERE task_id = ?').get(taskId) as { goal_id: number | null } | undefined
    this.db
      .prepare('INSERT INTO perf_task_links (task_id, goal_id, milestone_id, parent_task_id, weight, estimate_min, linked_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET goal_id = excluded.goal_id, milestone_id = excluded.milestone_id, parent_task_id = coalesce(excluded.parent_task_id, perf_task_links.parent_task_id), weight = coalesce(?, perf_task_links.weight), estimate_min = coalesce(excluded.estimate_min, perf_task_links.estimate_min)')
      .run(taskId, goalId, o.milestoneId ?? null, o.parentTaskId ?? null, o.weight ?? 1, o.estimateMin ?? null, this.clock().toISOString(), o.weight ?? null)
    if (o.estimateMin) this.recordEstimate('task', taskId, minutesOrNull(o.estimateMin))
    this.audit(prev ? 'moved' : 'linked', 'task', taskId, { from: prev?.goal_id ?? null, to: goalId })
    if (prev?.goal_id && prev.goal_id !== goalId) this.snapshot(prev.goal_id, 'task moved away')
    this.snapshot(goalId, 'task linked')
    this.changed()
    return this.tasksOf(goalId).find((x) => x.id === taskId)!
  }
  unlinkTask(taskId: number): void {
    const prev = this.db.prepare('SELECT goal_id FROM perf_task_links WHERE task_id = ?').get(taskId) as { goal_id: number } | undefined
    this.db.prepare('DELETE FROM perf_task_links WHERE task_id = ?').run(taskId)
    if (prev) (this.audit('unlinked', 'task', taskId, { goalId: prev.goal_id }), this.snapshot(prev.goal_id, 'task unlinked'))
    this.changed()
  }
  /** Task edits go through the existing Tasks repository; due-date pushes are counted as slips. */
  updateTask(taskId: number, p: { title?: string; dueAt?: string | null; priority?: Priority; completed?: boolean; weight?: number; estimateMin?: number | null; milestoneId?: number | null }, by: 'user' | 'jarvis-approved' = 'user'): void {
    const t = this.d.repos.tasks.get(taskId)
    if (!t) throw new Error(`There is no task #${taskId}.`)
    if (p.title !== undefined || p.dueAt !== undefined || p.priority) this.d.repos.tasks.update(taskId, { ...(p.title ? { title: s(p.title, 300) } : {}), ...(p.dueAt !== undefined ? { dueAt: p.dueAt } : {}), ...(p.priority ? { priority: p.priority } : {}) })
    if (p.dueAt !== undefined && t.dueAt && p.dueAt && p.dueAt > t.dueAt && !t.completedAt) this.db.prepare('UPDATE perf_task_links SET slips = slips + 1 WHERE task_id = ?').run(taskId)
    if (p.completed !== undefined) this.d.repos.tasks.setCompleted(taskId, p.completed)
    const link: Record<string, unknown> = {}
    if (p.weight !== undefined) link.weight = Math.max(0.1, Math.min(100, p.weight))
    if (p.estimateMin !== undefined) {
      link.estimate_min = minutesOrNull(p.estimateMin)
      const cur = this.db.prepare('SELECT estimate_min FROM perf_task_links WHERE task_id = ?').get(taskId) as { estimate_min: number | null } | undefined
      this.recordEstimate('task', taskId, link.estimate_min as number | null, cur?.estimate_min ?? null)
    }
    if (p.milestoneId !== undefined) link.milestone_id = p.milestoneId
    const keys = Object.keys(link)
    if (keys.length) this.db.prepare(`UPDATE perf_task_links SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE task_id = ?`).run(...keys.map((k) => link[k]), taskId)
    this.audit('updated', 'task', taskId, { by, before: { title: t.title, dueAt: t.dueAt, priority: t.priority, completed: !!t.completedAt }, after: p })
    const g = this.db.prepare('SELECT goal_id FROM perf_task_links WHERE task_id = ?').get(taskId) as { goal_id: number } | undefined
    if (g) this.snapshot(g.goal_id, p.completed ? 'task completed' : 'task updated')
    this.d.emit({ type: 'data-changed', entity: 'tasks' })
    this.changed()
  }
  /** An open task with (nearly) the same title, in this goal or unlinked. */
  duplicateTask(title: string, goalId: number): { id: number; title: string } | null {
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
    const n = norm(title)
    for (const t of this.d.repos.tasks.list('open', 2000)) {
      const link = this.db.prepare('SELECT goal_id FROM perf_task_links WHERE task_id = ?').get(t.id) as { goal_id: number } | undefined
      if (link && link.goal_id !== goalId) continue
      if (norm(t.title) === n) return { id: t.id, title: t.title }
    }
    return null
  }

  // ---------------------------------------------------------------- estimates (history is never overwritten)

  /** Records an estimate; the first is the original, later ones are revisions. `current` backfills an
   *  estimate that existed before history was kept, so it stays the original. */
  private recordEstimate(entity: 'goal' | 'milestone' | 'task', id: number, minutes: number | null, current: number | null = null): void {
    const last = this.db.prepare('SELECT minutes FROM perf_estimates WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT 1').get(entity, id) as { minutes: number } | undefined
    const ins = this.db.prepare('INSERT INTO perf_estimates (entity, entity_id, minutes, kind, at) VALUES (?, ?, ?, ?, ?)')
    if (!last && current) ins.run(entity, id, current, 'original', this.clock().toISOString())
    if (!minutes) return
    const prev = last?.minutes ?? current ?? null
    if (prev === minutes) return
    ins.run(entity, id, minutes, prev === null ? 'original' : 'revised', this.clock().toISOString())
  }
  estimateHistory(entity: 'goal' | 'milestone' | 'task', id: number): { minutes: number; kind: 'original' | 'revised'; at: string }[] {
    return this.db.prepare('SELECT minutes, kind, at FROM perf_estimates WHERE entity = ? AND entity_id = ? ORDER BY id').all(entity, id) as { minutes: number; kind: 'original' | 'revised'; at: string }[]
  }
  private originals(entity: 'goal' | 'milestone'): Map<number, number> {
    const rows = this.db.prepare('SELECT entity_id, minutes FROM perf_estimates WHERE id IN (SELECT min(id) FROM perf_estimates WHERE entity = ? GROUP BY entity_id)').all(entity) as { entity_id: number; minutes: number }[]
    return new Map(rows.map((r) => [r.entity_id, r.minutes]))
  }

  // ---------------------------------------------------------------- dependencies

  dependencies(): Dependency[] {
    return (this.db.prepare('SELECT * FROM perf_dependencies').all() as { id: number; from_type: NodeType; from_id: number; to_type: NodeType; to_id: number }[]).map((r) => ({ id: r.id, fromType: r.from_type, fromId: r.from_id, toType: r.to_type, toId: r.to_id }))
  }
  addDependency(from: { type: NodeType; id: number }, to: { type: NodeType; id: number }): Dependency[] {
    if (!this.node(from.type, from.id) || !this.node(to.type, to.id)) throw new Error('Both items must exist.')
    if (from.type === to.type && from.id === to.id) throw new Error('Something cannot depend on itself.')
    if (createsCycle(this.dependencies(), from, to)) throw new Error('That would create a circular dependency.')
    this.db.prepare('INSERT OR IGNORE INTO perf_dependencies (from_type, from_id, to_type, to_id) VALUES (?, ?, ?, ?)').run(from.type, from.id, to.type, to.id)
    this.audit('dependency added', from.type, from.id, { on: to })
    this.changed()
    return this.dependencies()
  }
  removeDependency(id: number): void {
    this.db.prepare('DELETE FROM perf_dependencies WHERE id = ?').run(id)
    this.audit('dependency removed', 'dependency', id, {})
    this.changed()
  }
  private node(t: NodeType, id: number): { name: string; done: boolean; due: string | null } | null {
    if (t === 'goal') {
      const g = this.db.prepare('SELECT name, status, target_date FROM goals WHERE id = ?').get(id) as { name: string; status: string; target_date: string | null } | undefined
      return g ? { name: g.name, done: g.status === 'completed', due: g.target_date } : null
    }
    if (t === 'milestone') {
      const m = this.db.prepare('SELECT name, status, deadline FROM goal_milestones WHERE id = ?').get(id) as { name: string; status: string; deadline: string | null } | undefined
      return m ? { name: m.name, done: m.status === 'completed', due: m.deadline } : null
    }
    const k = this.d.repos.tasks.get(id)
    return k ? { name: k.title, done: !!k.completedAt, due: k.dueAt } : null
  }

  // ---------------------------------------------------------------- calculated views and history

  /** Record calculated progress when it changed (so history follows task completions automatically). */
  private snapshot(goalId: number, source: string): void {
    const g = this.goal(goalId)
    const { progress } = goalProgress(g, this.milestones(goalId), this.tasksOf(goalId))
    const last = this.db.prepare('SELECT progress FROM goal_progress_history WHERE goal_id = ? ORDER BY id DESC LIMIT 1').get(goalId) as { progress: number } | undefined
    if (!last || Math.abs(last.progress - progress) >= 0.05) this.db.prepare('INSERT INTO goal_progress_history (goal_id, at, progress, source) VALUES (?, ?, ?, ?)').run(goalId, this.clock().toISOString(), Math.round(progress * 10) / 10, source)
  }
  /** Re-check every goal (task completions elsewhere in JARVIS, the daily job). */
  refresh(): void {
    for (const g of this.goals()) this.snapshot(g.id, 'recalculated')
  }

  view(id: number): GoalView {
    const g = this.goal(id)
    const ms = this.milestones(id)
    const tasks = this.tasksOf(id)
    const { progress, source } = goalProgress(g, ms, tasks)
    const history = (this.db.prepare('SELECT at, progress, source FROM goal_progress_history WHERE goal_id = ? ORDER BY id').all(id) as { at: string; progress: number; source: string }[]).map((h) => ({ at: h.at, progress: h.progress, source: h.source }))
    const fc = forecast(history, progress, this.clock())
    const today = ymd(this.clock())
    const overdueMs = ms.filter((m) => m.status !== 'completed' && m.deadline && m.deadline < today).length
    const deps = this.dependencies()
    const blocked = blockers({ type: 'goal', id }, deps, (t, i) => this.node(t, i), this.clock())
    for (const m of ms) blocked.push(...blockers({ type: 'milestone', id: m.id }, deps, (t, i) => this.node(t, i), this.clock()).map((b) => ({ ...b, reason: `${m.name}: ${b.reason}` })))
    return {
      ...g,
      progress: Math.round(progress * 10) / 10,
      progressSource: source,
      milestones: ms.map((m) => {
        const mt = tasks.filter((t) => t.milestoneId === m.id)
        return { ...m, progress: Math.round(milestoneProgress(m, tasks)), taskCount: mt.length, doneTasks: mt.filter((t) => t.completedAt).length }
      }),
      tasks,
      children: (this.db.prepare('SELECT id FROM goals WHERE parent_id = ?').all(id) as { id: number }[]).map((r) => r.id),
      minutes: totalMinutes(this.timeEntries({ goalId: id }), this.clock()),
      history,
      forecast: fc,
      risk: risk(g, progress, fc, overdueMs, this.clock()),
      blockedBy: blocked
    }
  }
  views(o: { includeArchived?: boolean } = {}): GoalView[] {
    return this.goals(o).map((g) => this.view(g.id))
  }

  // ---------------------------------------------------------------- habits

  habits(o: { includeArchived?: boolean } = {}): Habit[] {
    return (this.db.prepare(`SELECT * FROM habits ${o.includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY id`).all() as { id: number; name: string; description: string; frequency: Habit['frequency']; target: number; days: string; start_date: string; end_date: string | null; goal_id: number | null; reminder: string | null; paused_at: string | null; archived_at: string | null; created_at: string; minutes: number | null }[]).map((r) => ({ minutes: r.minutes, id: r.id, name: r.name, description: r.description, frequency: r.frequency, target: r.target, days: JSON.parse(r.days), startDate: r.start_date, endDate: r.end_date, goalId: r.goal_id, reminder: r.reminder, pausedAt: r.paused_at, archivedAt: r.archived_at, createdAt: r.created_at }))
  }
  addHabit(i: { name: string; description?: string; frequency?: Habit['frequency']; target?: number; days?: number[]; startDate?: string | null; endDate?: string | null; goalId?: number | null; reminder?: string | null; minutes?: number | null }): Habit {
    const name = s(i.name, 120)
    if (!name) throw new Error('A habit needs a name.')
    if (i.goalId) this.goal(i.goalId)
    const freq = i.frequency ?? 'daily'
    const days = (i.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    if (freq === 'weekdays' && !days.length) throw new Error('Choose at least one day of the week.')
    if (i.reminder && !/^\d{2}:\d{2}$/.test(i.reminder)) throw new Error('Reminder time must look like 07:30.')
    const id = Number(this.db.prepare('INSERT INTO habits (name, description, frequency, target, days, start_date, end_date, goal_id, reminder, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(name, s(i.description, 1000), freq, Math.max(1, Math.min(7, i.target ?? (freq === 'weekly' ? 3 : 1))), JSON.stringify(days), date(i.startDate) ?? ymd(this.clock()), date(i.endDate), i.goalId ?? null, i.reminder ?? null, this.clock().toISOString()).lastInsertRowid)
    const hm = minutesOrNull(i.minutes)
    if (hm) this.db.prepare('UPDATE habits SET minutes = ? WHERE id = ?').run(hm, id)
    this.changed()
    return this.habits().find((h) => h.id === id)!
  }
  /** Pausing stops it being expected from today; the history is kept (end_date records when it stopped). */
  setHabitState(id: number, state: 'pause' | 'resume' | 'archive'): void {
    const t = this.clock().toISOString()
    if (state === 'pause') this.db.prepare('UPDATE habits SET paused_at = ? WHERE id = ?').run(t, id)
    if (state === 'resume') {
      // Resuming continues from today: paused days are not counted as missed.
      const h = this.habits({ includeArchived: true }).find((x) => x.id === id)
      if (h?.pausedAt) this.db.prepare('INSERT INTO habit_pauses (habit_id, from_date, to_date) VALUES (?, ?, ?)').run(id, ymd(new Date(h.pausedAt)), ymd(new Date(this.clock().getTime() - DAY)))
      this.db.prepare('UPDATE habits SET paused_at = NULL WHERE id = ?').run(id)
    }
    if (state === 'archive') this.db.prepare('UPDATE habits SET archived_at = ? WHERE id = ?').run(t, id)
    this.changed()
  }
  checkHabit(habitId: number, day: string, done: boolean): void {
    const dd = date(day)!
    if (dd > ymd(this.clock())) throw new Error('You cannot check off a future day.')
    this.db.prepare('INSERT INTO habit_checks (habit_id, date, done, at) VALUES (?, ?, ?, ?) ON CONFLICT(habit_id, date) DO UPDATE SET done = excluded.done, at = excluded.at').run(habitId, dd, done ? 1 : 0, this.clock().toISOString())
    this.changed()
  }
  /** Days a habit was checked off in a date range (inclusive, YYYY-MM-DD). */
  habitDays(habitId: number, from: string, to: string): string[] {
    return (this.db.prepare('SELECT date FROM habit_checks WHERE habit_id = ? AND done = 1 AND date >= ? AND date <= ? ORDER BY date').all(habitId, from, to) as { date: string }[]).map((r) => r.date)
  }

  private checks(): HabitCheck[] {
    return (this.db.prepare('SELECT habit_id, date, done FROM habit_checks').all() as { habit_id: number; date: string; done: number }[]).map((r) => ({ habitId: r.habit_id, date: r.date, done: !!r.done }))
  }
  /** Stats over a window; days while paused are not expected. */
  habitReport(from: Date, to: Date): { habit: Habit; stats: ReturnType<typeof habitStats> }[] {
    const checks = this.checks()
    const pauses = this.db.prepare('SELECT habit_id, from_date, to_date FROM habit_pauses').all() as { habit_id: number; from_date: string; to_date: string }[]
    return this.habits({ includeArchived: true })
      .filter((h) => !h.archivedAt || h.archivedAt.slice(0, 10) >= ymd(from))
      .map((h) => {
        const end = h.pausedAt ? new Date(Math.min(to.getTime(), parseYmd(h.pausedAt).getTime() - DAY)) : h.archivedAt ? new Date(Math.min(to.getTime(), parseYmd(h.archivedAt).getTime())) : to
        const ps = pauses.filter((p) => p.habit_id === h.id)
        // Paused spans count as neither done nor missed: mark them done for the calculation, then subtract.
        const fakeDays = ps.flatMap((p) => {
          const out: string[] = []
          for (let x = parseYmd(p.from_date); x <= parseYmd(p.to_date); x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1)) out.push(ymd(x))
          return out
        })
        const st = habitStats({ ...h }, [...checks, ...fakeDays.map((d) => ({ habitId: h.id, date: d, done: true }))], from, end < from ? from : end)
        const fakeIn = fakeDays.filter((d) => d >= ymd(from) && d <= ymd(end)).length
        const expected = Math.max(0, st.expected - fakeIn)
        const done = Math.max(0, st.done - fakeIn)
        return { habit: h, stats: { ...st, expected, done, rate: expected ? done / expected : null, missed: Math.max(0, st.missed) } }
      })
  }

  /** For the habits panel: this week's and the last 30 days' consistency, streak, and the days done this week. */
  habitsOverview(): { habit: Habit; week: { rate: number | null; streak: number; days: string[] }; month: { rate: number | null } }[] {
    const t = parseYmd(ymd(this.clock()))
    const wk = new Date(t.getTime() - 6 * DAY)
    const week = this.habitReport(wk, t)
    const month = this.habitReport(new Date(t.getTime() - 29 * DAY), t)
    const done = this.checks().filter((c) => c.done && c.date >= ymd(wk))
    return this.habits().map((h) => {
      const w = week.find((x) => x.habit.id === h.id)!.stats
      return { habit: h, week: { rate: w.rate, streak: w.streak, days: done.filter((c) => c.habitId === h.id).map((c) => c.date) }, month: { rate: month.find((x) => x.habit.id === h.id)!.stats.rate } }
    })
  }

  // ---------------------------------------------------------------- time

  timeEntries(o: { goalId?: number; taskId?: number; from?: Date; to?: Date } = {}): TimeEntry[] {
    const where: string[] = []
    const args: unknown[] = []
    if (o.goalId) (where.push('(goal_id = ? OR task_id IN (SELECT task_id FROM perf_task_links WHERE goal_id = ?))'), args.push(o.goalId, o.goalId))
    if (o.taskId) (where.push('task_id = ?'), args.push(o.taskId))
    if (o.from) (where.push('coalesce(ended_at, ?) >= ?'), args.push(this.clock().toISOString(), o.from.toISOString()))
    if (o.to) (where.push('started_at < ?'), args.push(o.to.toISOString()))
    return (this.db.prepare(`SELECT * FROM time_entries ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC`).all(...args) as { id: number; goal_id: number | null; task_id: number | null; started_at: string; ended_at: string | null; minutes: number; note: string; source: 'timer' | 'manual'; created_at: string }[]).map((r) => ({ id: r.id, goalId: r.goal_id, taskId: r.task_id, startedAt: r.started_at, endedAt: r.ended_at, minutes: r.minutes, note: r.note, source: r.source, createdAt: r.created_at }))
  }
  runningTimer(): TimeEntry | null {
    return this.timeEntries().find((e) => !e.endedAt) ?? null
  }
  startTimer(o: { goalId?: number | null; taskId?: number | null; note?: string }): TimeEntry {
    const r = this.runningTimer()
    if (r) throw new Error('A timer is already running. Stop it first (only one timer at a time, so time is never counted twice).')
    if (!o.goalId && !o.taskId) throw new Error('Choose a goal or task to time.')
    const goalId = o.goalId ?? ((o.taskId && (this.db.prepare('SELECT goal_id FROM perf_task_links WHERE task_id = ?').get(o.taskId) as { goal_id: number } | undefined)?.goal_id) || null)
    const id = Number(this.db.prepare('INSERT INTO time_entries (goal_id, task_id, started_at, minutes, note, source, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)').run(goalId, o.taskId ?? null, this.clock().toISOString(), s(o.note, 300), 'timer', this.clock().toISOString()).lastInsertRowid)
    this.changed()
    return this.timeEntries().find((e) => e.id === id)!
  }
  stopTimer(): TimeEntry | null {
    const r = this.runningTimer()
    if (!r) return null
    const end = this.clock()
    const minutes = Math.max(0, Math.round((end.getTime() - new Date(r.startedAt).getTime()) / 60000))
    this.db.prepare('UPDATE time_entries SET ended_at = ?, minutes = ? WHERE id = ?').run(end.toISOString(), minutes, r.id)
    this.changed()
    return this.timeEntries().find((e) => e.id === r.id)!
  }
  /** Manual entry; overlapping an existing entry is refused unless the user confirms it is separate work. */
  addTime(i: { goalId?: number | null; taskId?: number | null; start: string; minutes: number; note?: string; allowOverlap?: boolean }): TimeEntry {
    const start = new Date(i.start)
    if (Number.isNaN(start.getTime())) throw new Error('Invalid start time.')
    const minutes = Math.round(i.minutes)
    if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error('Minutes must be between 1 and 1440.')
    if (start.getTime() > this.clock().getTime()) throw new Error('Time entries cannot be in the future.')
    if (!i.goalId && !i.taskId) throw new Error('Choose a goal or task.')
    const end = new Date(start.getTime() + minutes * 60000)
    const overlap = this.timeEntries().find((e) => new Date(e.startedAt) < end && new Date(e.endedAt ?? this.clock().toISOString()) > start)
    if (overlap && !i.allowOverlap) throw new Error(`This overlaps another entry (${new Date(overlap.startedAt).toLocaleString()}, ${overlap.minutes} min). Totals count overlapping time once; confirm if it is separate work.`)
    const id = Number(this.db.prepare('INSERT INTO time_entries (goal_id, task_id, started_at, ended_at, minutes, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(i.goalId ?? null, i.taskId ?? null, start.toISOString(), end.toISOString(), minutes, s(i.note, 300), 'manual', this.clock().toISOString()).lastInsertRowid)
    this.changed()
    return this.timeEntries().find((e) => e.id === id)!
  }
  editTime(id: number, p: { start?: string; minutes?: number; note?: string; goalId?: number | null }): void {
    const e = this.timeEntries().find((x) => x.id === id)
    if (!e) throw new Error('No such time entry.')
    if (!e.endedAt) throw new Error('Stop the timer before editing it.')
    const start = p.start ? new Date(p.start) : new Date(e.startedAt)
    const minutes = p.minutes !== undefined ? Math.round(p.minutes) : e.minutes
    if (!(minutes > 0 && minutes <= 1440)) throw new Error('Minutes must be between 1 and 1440.')
    this.db.prepare('UPDATE time_entries SET started_at = ?, ended_at = ?, minutes = ?, note = ?, goal_id = ? WHERE id = ?').run(start.toISOString(), new Date(start.getTime() + minutes * 60000).toISOString(), minutes, p.note !== undefined ? s(p.note, 300) : e.note, p.goalId !== undefined ? p.goalId : e.goalId, id)
    this.audit('edited', 'time', id, { before: e, after: p })
    this.changed()
  }
  deleteTime(id: number): void {
    const e = this.timeEntries().find((x) => x.id === id)
    this.db.prepare('DELETE FROM time_entries WHERE id = ?').run(id)
    if (e) this.audit('deleted', 'time', id, { entry: e })
    this.changed()
  }
  /** Minutes in a window (overlaps counted once), by goal category. */
  timeSummary(from: Date, to: Date): { total: number; byCategory: { category: string; minutes: number }[]; byDay: { day: string; minutes: number }[] } {
    const entries = this.timeEntries({ from, to }).map((e) => ({ ...e, startedAt: new Date(Math.max(new Date(e.startedAt).getTime(), from.getTime())).toISOString(), endedAt: new Date(Math.min(new Date(e.endedAt ?? this.clock().toISOString()).getTime(), to.getTime())).toISOString() }))
    const cat = new Map<string, typeof entries>()
    for (const e of entries) {
      const g = e.goalId ? this.goals({ includeArchived: true }).find((x) => x.id === e.goalId) : null
      const k = g?.category ?? 'Unassigned'
      cat.set(k, [...(cat.get(k) ?? []), e])
    }
    const byDay = new Map<string, typeof entries>()
    for (const e of entries) byDay.set(ymd(new Date(e.startedAt)), [...(byDay.get(ymd(new Date(e.startedAt))) ?? []), e])
    return {
      total: totalMinutes(entries, this.clock()),
      byCategory: [...cat.entries()].map(([category, es]) => ({ category, minutes: totalMinutes(es, this.clock()) })).sort((a, b) => b.minutes - a.minutes),
      byDay: [...byDay.entries()].map(([day, es]) => ({ day, minutes: totalMinutes(es, this.clock()) })).sort((a, b) => a.day.localeCompare(b.day))
    }
  }

  // ---------------------------------------------------------------- overview

  overview(f: { from?: string; to?: string; category?: number | null; priority?: Priority | null; kind?: 'long' | 'short' | null; status?: GoalStatus | null } = {}): PerformanceOverview {
    const today = parseYmd(ymd(this.clock()))
    const all = this.views({ includeArchived: true })
    const views = all.filter((g) => (!f.category || g.categoryId === f.category) && (!f.priority || g.priority === f.priority) && (!f.kind || g.kind === f.kind) && (!f.status || g.status === f.status))
    const live = views.filter((g) => g.status !== 'archived' && g.status !== 'completed')
    const weekAgo = new Date(today.getTime() - 6 * DAY)
    const monthAgo = new Date(today.getTime() - 29 * DAY)
    const from = f.from ? parseYmd(f.from) : monthAgo
    const to = f.to ? new Date(parseYmd(f.to).getTime() + DAY - 1) : new Date(today.getTime() + DAY - 1)
    const tasks = this.tasksOf()
    const rate = (a: Date, b: Date) => {
      const due = tasks.filter((t) => t.dueAt && parseYmd(t.dueAt) >= a && parseYmd(t.dueAt) <= b)
      return due.length ? due.filter((t) => t.completedAt && t.completedAt.slice(0, 10) <= t.dueAt!.slice(0, 10)).length / due.length : null
    }
    const hr = this.habitReport(weekAgo, today)
    const habitRate = hr.filter((h) => h.stats.rate !== null && !h.habit.pausedAt)
    const upcoming = [
      ...live.filter((g) => g.targetDate && parseYmd(g.targetDate) >= today).map((g) => ({ type: 'goal' as const, id: g.id, name: g.name, date: g.targetDate!, goal: g.name })),
      ...live.flatMap((g) => g.milestones.filter((m) => m.status !== 'completed' && m.deadline && parseYmd(m.deadline) >= today).map((m) => ({ type: 'milestone' as const, id: m.id, name: m.name, date: m.deadline!, goal: g.name }))),
      ...tasks.filter((t) => !t.completedAt && t.dueAt && parseYmd(t.dueAt) >= today).map((t) => ({ type: 'task' as const, id: t.id, name: t.title, date: t.dueAt!.slice(0, 10), goal: all.find((g) => g.id === t.goalId)?.name ?? '' }))
    ].sort((a, b) => a.date.localeCompare(b.date))
    const overdue = live.flatMap((g) => g.milestones.filter((m) => m.status !== 'completed' && m.deadline && parseYmd(m.deadline) < today).map((m) => ({ id: m.id, name: m.name, deadline: m.deadline!, goal: g.name, goalId: g.id })))
    const ts = this.timeSummary(from, to)
    const achievements = [
      ...all.filter((g) => g.completedAt && new Date(g.completedAt) >= monthAgo).map((g) => ({ at: g.completedAt!, text: `Completed goal “${g.name}”` })),
      ...all.flatMap((g) => g.milestones.filter((m) => m.completedAt && new Date(m.completedAt) >= monthAgo).map((m) => ({ at: m.completedAt!, text: `Milestone “${m.name}” (${g.name})` }))),
      ...hr.filter((h) => h.stats.streak >= 7).map((h) => ({ at: this.clock().toISOString(), text: `${h.stats.streak}-day streak: ${h.habit.name}` }))
    ].sort((a, b) => b.at.localeCompare(a.at))
    const priorities = this.todayPriorities()
    const forecast = this.forecastNow()
    const late = new Set(forecast.goals.filter((x) => x.status === 'behind').map((x) => x.goalId))
    return {
      counts: { active: live.length, completed: views.filter((g) => g.status === 'completed').length, atRisk: live.filter((g) => g.risk.level === 'at_risk' || g.risk.level === 'overdue' || g.status === 'at_risk' || late.has(g.id)).length, total: views.length },
      overallProgress: live.length ? Math.round((live.reduce((t, g) => t + g.progress * PRI_W[g.priority], 0) / live.reduce((t, g) => t + PRI_W[g.priority], 0)) * 10) / 10 : null,
      weeklyCompletion: rate(weekAgo, today),
      monthlyCompletion: rate(monthAgo, today),
      habitConsistency: habitRate.length ? habitRate.reduce((t, h) => t + (h.stats.rate ?? 0), 0) / habitRate.length : null,
      minutes: ts,
      upcoming: upcoming.slice(0, 12),
      overdue,
      achievements: achievements.slice(0, 10),
      byCategory: [...new Set(live.map((g) => g.category ?? 'Uncategorised'))].map((c) => ({ category: c, goals: live.filter((g) => (g.category ?? 'Uncategorised') === c).length, progress: Math.round(live.filter((g) => (g.category ?? 'Uncategorised') === c).reduce((t, g) => t + g.progress, 0) / live.filter((g) => (g.category ?? 'Uncategorised') === c).length) })),
      trend: this.trend(from, to),
      priorities,
      goals: views,
      timer: this.runningTimer(),
      forecast
    }
  }
  /** Daily average progress across active goals (from history), for the trend chart. */
  private trend(from: Date, to: Date): { day: string; progress: number }[] {
    const goals = this.goals().filter((g) => g.status !== 'completed')
    if (!goals.length) return []
    const hist = this.db.prepare('SELECT goal_id, at, progress FROM goal_progress_history ORDER BY at').all() as { goal_id: number; at: string; progress: number }[]
    const out: { day: string; progress: number }[] = []
    for (let d = new Date(from); d <= to; d = new Date(d.getTime() + DAY)) {
      const end = new Date(d.getTime() + DAY).toISOString()
      const vals = goals.map((g) => hist.filter((h) => h.goal_id === g.id && h.at < end).at(-1)?.progress).filter((v): v is number => v !== undefined)
      if (vals.length) out.push({ day: ymd(d), progress: Math.round((vals.reduce((t, v) => t + v, 0) / vals.length) * 10) / 10 })
    }
    return out
  }

  /** What to work on today: overdue and due-soon items on unblocked goals, weighted by priority. Deterministic. */
  todayPriorities(): { taskId: number | null; title: string; goal: string; goalId: number; why: string; score: number }[] {
    const today = parseYmd(ymd(this.clock()))
    const out: { taskId: number | null; title: string; goal: string; goalId: number; why: string; score: number }[] = []
    for (const g of this.views()) {
      if (g.status === 'paused' || g.status === 'completed' || g.status === 'archived') continue
      for (const t of g.tasks.filter((x) => !x.completedAt)) {
        const days = t.dueAt ? daysBetween(today, parseYmd(t.dueAt)) : null
        const tb = blockers({ type: 'task', id: t.id }, this.dependencies(), (a, b) => this.node(a, b), this.clock())
        if (tb.length) continue
        let score = PRI_W[g.priority] * 10 + PRI_W[t.priority] * 6
        let why = `${g.priority} goal`
        if (days !== null && days < 0) ((score += 60), (why = `overdue by ${-days} day(s)`))
        else if (days !== null && days <= 2) ((score += 40 - days * 8), (why = days === 0 ? 'due today' : `due in ${days} day(s)`))
        else if (days !== null && days <= 7) ((score += 15), (why = `due in ${days} days`))
        if (g.risk.level === 'at_risk' || g.risk.level === 'overdue') ((score += 20), (why += '; goal at risk'))
        out.push({ taskId: t.id, title: t.title, goal: g.name, goalId: g.id, why, score })
      }
      if (!g.tasks.some((t) => !t.completedAt) && g.progressMode !== 'manual' && g.progress < 100) out.push({ taskId: null, title: `Plan the next step for “${g.name}”`, goal: g.name, goalId: g.id, why: 'no open tasks', score: PRI_W[g.priority] * 8 })
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 6)
  }

  // ---------------------------------------------------------------- findings (measured) and the coach

  /** Measured facts about performance: the only input the AI coach interprets. */
  async findings(): Promise<Finding[]> {
    const st = this.settings()
    const today = parseYmd(ymd(this.clock()))
    const out: Finding[] = []
    const views = this.views()
    for (const g of views) {
      if (g.status === 'paused' || g.status === 'completed' || g.status === 'archived') continue
      const lastChange = [...g.history].reverse().find((h, i, arr) => i === arr.length - 1 || arr[i + 1].progress !== h.progress)
      const sinceDays = lastChange ? daysBetween(new Date(lastChange.at), today) : null
      if (g.risk.level === 'overdue') out.push({ kind: 'overdue', goalId: g.id, facts: [`“${g.name}” passed its target date (${g.targetDate}) at ${g.progress}%.`], severity: 3 })
      else if (g.risk.level === 'at_risk') out.push({ kind: 'at_risk', goalId: g.id, facts: [`“${g.name}” is at ${g.progress}% (${g.progressSource}).`, ...g.risk.reasons], severity: 3 })
      if (sinceDays !== null && sinceDays >= st.stalledDays && g.progress < 100 && g.history.length > 1) out.push({ kind: 'stalled', goalId: g.id, facts: [`No measured progress on “${g.name}” for ${sinceDays} days (last change ${lastChange!.at.slice(0, 10)}, now ${g.progress}%).`, `Time logged on it in the last ${sinceDays} days: ${totalMinutes(this.timeEntries({ goalId: g.id, from: new Date(today.getTime() - sinceDays * DAY) }), this.clock())} min.`], severity: 2 })
      else if (g.forecast.ratePerWeek && g.forecast.ratePerWeek > 0 && g.risk.level === 'none') out.push({ kind: 'progressing', goalId: g.id, facts: [`“${g.name}” gained ${g.forecast.ratePerWeek}%/week over the last ${g.forecast.basisDays} days (calculated); now ${g.progress}%.`], severity: 1 })
      const slipped = g.tasks.filter((t) => !t.completedAt && (t.slips >= 2 || (t.dueAt && daysBetween(parseYmd(t.dueAt), today) >= 7)))
      if (slipped.length) out.push({ kind: 'repeated_slips', goalId: g.id, facts: slipped.slice(0, 5).map((t) => `Task “${t.title}”: ${t.slips ? `due date pushed ${t.slips} time(s)` : ''}${t.dueAt && daysBetween(parseYmd(t.dueAt), today) > 0 ? `${t.slips ? '; ' : ''}overdue ${daysBetween(parseYmd(t.dueAt), today)} day(s)` : ''}.`), severity: 2 })
      if (g.blockedBy.length) out.push({ kind: 'blocked', goalId: g.id, facts: g.blockedBy.slice(0, 5).map((b) => `“${g.name}” depends on ${b.type} “${b.name}”: ${b.reason}.`), severity: 2 })
      if (!g.tasks.some((t) => !t.completedAt) && !g.milestones.some((m) => m.status !== 'completed') && g.progress < 100 && g.progressMode !== 'manual' && g.progressMode !== 'metric') out.push({ kind: 'no_plan', goalId: g.id, facts: [`“${g.name}” is at ${g.progress}% with no open tasks or milestones.`], severity: 1 })
      const est = g.tasks.filter((t) => t.completedAt && t.estimateMin && t.actualMin)
      if (est.length >= 3) {
        const ratio = est.reduce((a, t) => a + t.actualMin, 0) / est.reduce((a, t) => a + (t.estimateMin ?? 0), 0)
        if (ratio > 1.5 || ratio < 0.5) out.push({ kind: 'estimate_gap', goalId: g.id, facts: [`For ${est.length} finished tasks in “${g.name}”, actual time was ${Math.round(ratio * 100)}% of the estimates.`], severity: 1 })
      }
    }
    // Workload: estimated open work due in the next 14 days vs the hours available in your work window.
    const horizon = new Date(today.getTime() + 14 * DAY)
    const dueSoon = this.tasksOf().filter((t) => !t.completedAt && t.dueAt && parseYmd(t.dueAt) <= horizon)
    const estimated = dueSoon.reduce((a, t) => a + (t.estimateMin ?? 0), 0)
    const withEst = dueSoon.filter((t) => t.estimateMin).length
    const activeGoals = views.filter((g) => g.status === 'active' || g.status === 'at_risk' || g.status === 'not_started').length
    if (activeGoals >= 6) out.push({ kind: 'overload', goalId: null, facts: [`${activeGoals} goals are active at once (${views.filter((g) => g.priority === 'high' || g.priority === 'critical').length} high or critical).`], severity: 2 })
    if (estimated > 0) {
      let busyMin: number | null = null
      try {
        const evs = this.d.calendar ? await this.d.calendar().events(today, horizon) : null
        if (evs) busyMin = evs.filter((e) => !e.allDay).reduce((a, e) => a + (new Date(e.end).getTime() - new Date(e.start).getTime()) / 60000, 0)
      } catch {
        busyMin = null
      }
      const window = (st.workHours.end - st.workHours.start) * 60 * 14
      const free = busyMin !== null ? window - busyMin : null
      if (free !== null && estimated > free * 0.6) out.push({ kind: 'overload', goalId: null, facts: [`${Math.round(estimated / 60)} h of estimated work (${withEst} of ${dueSoon.length} tasks have estimates) is due in the next 14 days.`, `Your calendar leaves about ${Math.round(free / 60)} h free inside your ${st.workHours.start}:00–${st.workHours.end}:00 work window.`], severity: 3 })
    }
    // Calendar conflicts: deadlines on days your calendar is nearly full.
    try {
      if (this.d.calendar) {
        const evs = await this.d.calendar().events(today, horizon)
        const dayLoad = new Map<string, number>()
        for (const e of evs.filter((x) => !x.allDay)) dayLoad.set(ymd(new Date(e.start)), (dayLoad.get(ymd(new Date(e.start))) ?? 0) + (new Date(e.end).getTime() - new Date(e.start).getTime()) / 60000)
        const cap = (st.workHours.end - st.workHours.start) * 60
        for (const g of views) for (const m of g.milestones.filter((x) => x.status !== 'completed' && x.deadline && parseYmd(x.deadline) <= horizon && parseYmd(x.deadline) >= today)) {
          const load = dayLoad.get(m.deadline!) ?? 0
          if (load > cap * 0.75) out.push({ kind: 'schedule_conflict', goalId: g.id, facts: [`Milestone “${m.name}” is due ${m.deadline}, a day with ${Math.round(load / 60)} h of calendar events.`], severity: 2 })
        }
      }
    } catch {
      /* calendar not connected or not permitted: no conflict analysis (stated in the coach) */
    }
    // Forecasts (calculated by the deterministic engine): predicted late goals and weekly overload.
    try {
      const fc = await this.forecasts()
      for (const f of fc.goals.filter((x) => x.method === 'effort' && x.status === 'behind' && x.target)) {
        out.push({
          kind: 'predicted_late',
          goalId: f.goalId,
          facts: [
            `Forecast (calculated): “${f.name}” is predicted to finish ${f.predicted ?? 'beyond the 3-year horizon'}${f.diffDays !== null ? `, ${f.diffDays} day(s) after its target ${f.target}` : ` (target ${f.target})`}.`,
            `Remaining effort ${Math.round(((f.effort.remainingMin ?? 0) / 60) * 10) / 10} h; needs ${f.requiredWeeklyH} h/week, the schedule gives it ${f.allocatedWeeklyH} h/week.`,
            ...(f.probability !== null ? [`Deadline probability ${Math.round(f.probability * 100)}% (confidence ${f.confidence}).`] : [])
          ],
          severity: 3
        })
      }
      if (fc.workload.overloaded) out.push({ kind: 'overload', goalId: null, facts: [`Forecast workload (calculated): deadlines need ${fc.workload.requiredH} h this week; ${fc.workload.capacityH} h are available after calendar commitments and habits.`, ...fc.workload.perGoal.filter((g) => g.requiredWeeklyH).slice(0, 5).map((g) => `“${g.name}” (${g.priority}): needs ${g.requiredWeeklyH} h/week.`)], severity: 3 })
    } catch (e) {
      this.d.log('performance: forecast unavailable for findings', e)
    }
    for (const h of this.habitReport(new Date(today.getTime() - 27 * DAY), today)) {
      if (h.habit.pausedAt || h.habit.archivedAt) continue
      const recent = this.habitReport(new Date(today.getTime() - 6 * DAY), today).find((x) => x.habit.id === h.habit.id)!
      if (h.stats.rate !== null && recent.stats.rate !== null && h.stats.expected >= 7 && recent.stats.rate < h.stats.rate - 0.25) out.push({ kind: 'habit_drop', goalId: h.habit.goalId, facts: [`“${h.habit.name}”: ${Math.round(recent.stats.rate * 100)}% this week vs ${Math.round(h.stats.rate * 100)}% over 4 weeks (${recent.stats.done}/${recent.stats.expected} vs ${h.stats.done}/${h.stats.expected}).`], severity: 1 })
    }
    return out.sort((a, b) => b.severity - a.severity)
  }

  recommendations(status: Recommendation['status'] | 'all' = 'open'): Recommendation[] {
    const rows = (status === 'all' ? this.db.prepare('SELECT * FROM perf_recommendations ORDER BY id DESC LIMIT 100').all() : this.db.prepare('SELECT * FROM perf_recommendations WHERE status = ? ORDER BY id DESC').all(status)) as { id: number; title: string; observed: string; why: string; data: string; action: string; benefit: string; confidence: Recommendation['confidence']; basis: Recommendation['basis']; change: string | null; goal_id: number | null; status: Recommendation['status']; created_at: string; decided_at: string | null; source: 'ai' | 'rules' }[]
    return rows.map((r) => ({ id: r.id, title: r.title, observed: r.observed, why: r.why, data: JSON.parse(r.data), action: r.action, benefit: r.benefit, confidence: r.confidence, basis: r.basis, change: r.change ? JSON.parse(r.change) : null, goalId: r.goal_id, status: r.status, createdAt: r.created_at, decidedAt: r.decided_at, source: r.source }))
  }

  /**
   * The Performance Coach: measured findings → recommendations (the AI interprets; the rules are the
   * fallback). Each says what was observed, why it matters, the data, the action, the benefit and how
   * sure it is. Proposed changes are stored, never applied.
   */
  async coach(): Promise<{ recommendations: Recommendation[]; findings: Finding[]; source: 'ai' | 'rules'; note: string | null }> {
    const findings = await this.findings()
    const views = this.views()
    let recs: Omit<Recommendation, 'id' | 'status' | 'createdAt' | 'decidedAt'>[] = []
    let source: 'ai' | 'rules' = 'rules'
    let note: string | null = this.d.calendar ? null : 'Calendar not connected: scheduling and workload checks used tasks only.'
    if (this.d.complete && findings.length) {
      try {
        const past = this.recommendations('all').slice(0, 10).map((r) => `${r.title} → ${r.status}`)
        const related = await relatedSection(this.d.knowledge, views.filter((g) => g.status !== 'completed').slice(0, 8).map((g) => g.name).join('; '), { max: 6 })
        const txt = await this.d.complete({
          system: 'You are the Performance Coach inside J.A.R.V.I.S. You interpret measured findings about the user’s goals and suggest concrete improvements. Use ONLY the facts given; never invent numbers, dates or reasons. When a reason is a guess, set basis "hypothesis" and say so in "why". Be direct and specific. Reply with JSON only.',
          prompt: `Today: ${ymd(this.clock())}.\nGoals:\n${views.map((g) => `#${g.id} ${g.name} [${g.kind}, ${g.category ?? 'no category'}, ${g.priority}, ${g.status}] ${g.progress}% (${g.progressSource}); target ${g.targetDate ?? 'none'}; ${g.forecast.note}`).join('\n')}\n\nForecasts (calculated deterministically; quote, do not recompute):\n${this.forecastNow().goals.filter((f) => f.method !== 'done').map((f) => `#${f.goalId}: predicted ${f.predicted ?? 'none'} (${f.status}); needs ${f.requiredWeeklyH ?? '?'} h/week, gets ${f.allocatedWeeklyH ?? '?'} h/week; probability ${f.probability === null ? `not shown (${f.probabilityNote})` : `${Math.round(f.probability * 100)}% (${f.confidence} confidence)`}`).join('\n')}\n\nMeasured findings:\n${findings.map((f, i) => `F${i} [${f.kind}${f.goalId ? ` goal #${f.goalId}` : ''}] ${f.facts.join(' ')}`).join('\n')}\n\nPrevious recommendations and what the user decided: ${past.join('; ') || 'none'}.\n\nReturn up to 6 recommendations, most important first: [{"title": short, "goalId": number|null, "observed": what the data shows (cite F-numbers), "why": why it matters, "data": ["exact facts from the findings"], "action": the suggested action, "benefit": expected benefit, "confidence": "high"|"medium"|"low", "basis": "measured"|"estimate"|"hypothesis", "change": null or one of {"type":"deadline","goalId":n,"after":"YYYY-MM-DD"} | {"type":"priority","goalId":n,"after":"low|medium|high|critical"} | {"type":"status","goalId":n,"after":"paused|active"} | {"type":"split","goalId":n,"children":[{"name":"...","targetDate":"YYYY-MM-DD"|null}]}}]. Only propose a change when the findings clearly support it.${related ? `\n\n${related}\nYou may mention a related record in "why" or "action", but every number and finding must still come from the measured findings above.` : ''}`,
          maxTokens: 2500
        })
        const m = txt.match(/\[[\s\S]*\]/)
        const arr = m ? (JSON.parse(m[0]) as Record<string, unknown>[]) : []
        recs = arr.slice(0, 6).map((r) => ({
          title: s(r.title, 160),
          observed: s(r.observed, 1000),
          why: s(r.why, 1000),
          data: Array.isArray(r.data) ? (r.data as unknown[]).map((x) => s(x, 300)).filter(Boolean).slice(0, 6) : [],
          action: s(r.action, 800),
          benefit: s(r.benefit, 500),
          confidence: ['high', 'medium', 'low'].includes(String(r.confidence)) ? (r.confidence as 'high') : null,
          basis: (['measured', 'estimate', 'hypothesis'].includes(String(r.basis)) ? r.basis : 'hypothesis') as Recommendation['basis'],
          change: this.validChange(r.change),
          goalId: typeof r.goalId === 'number' && views.some((g) => g.id === r.goalId) ? r.goalId : null,
          source: 'ai' as const
        })).filter((r) => r.title && r.action)
        source = 'ai'
      } catch (e) {
        this.d.log('performance: AI coach failed, using rules', e)
        note = `The AI could not be reached (${e instanceof Error ? e.message.slice(0, 120) : 'error'}); these are rule-based recommendations.`
      }
    }
    if (!recs.length) recs = this.ruleRecommendations(findings, views)
    // Replace previous open recommendations; history of decided ones is kept.
    this.db.prepare(`DELETE FROM perf_recommendations WHERE status = 'open'`).run()
    const ins = this.db.prepare('INSERT INTO perf_recommendations (title, observed, why, data, action, benefit, confidence, basis, change, goal_id, status, created_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (const r of recs) ins.run(r.title, r.observed, r.why, JSON.stringify(r.data), r.action, r.benefit, r.confidence, r.basis, r.change ? JSON.stringify(r.change) : null, r.goalId, 'open', this.clock().toISOString(), r.source)
    this.changed()
    return { recommendations: this.recommendations(), findings, source, note }
  }

  private validChange(c: unknown): ProposedChange | null {
    if (!c || typeof c !== 'object') return null
    const x = c as Record<string, unknown>
    try {
      const g = typeof x.goalId === 'number' ? this.goal(x.goalId) : null
      if (!g) return null
      if (x.type === 'deadline' && typeof x.after === 'string') return { type: 'deadline', goalId: g.id, before: g.targetDate, after: date(x.after)! }
      if (x.type === 'milestone_deadline' && typeof x.after === 'string' && typeof x.milestoneId === 'number') { const m = this.milestone(x.milestoneId); return m.goalId === g.id ? { type: 'milestone_deadline', milestoneId: m.id, before: m.deadline, after: date(x.after)! } : null }
      if (x.type === 'priority' && PRIORITIES.includes(x.after as Priority)) return { type: 'priority', goalId: g.id, before: g.priority, after: x.after as Priority }
      if (x.type === 'status' && (x.after === 'paused' || x.after === 'active')) return { type: 'status', goalId: g.id, before: g.status, after: x.after }
      if (x.type === 'split' && Array.isArray(x.children)) {
        const children = (x.children as Record<string, unknown>[]).slice(0, 8).map((ch) => ({ name: s(ch.name, 160), targetDate: typeof ch.targetDate === 'string' ? date(ch.targetDate) : null })).filter((ch) => ch.name)
        return children.length ? { type: 'split', goalId: g.id, children } : null
      }
    } catch {
      return null
    }
    return null
  }

  /** Deterministic recommendations when the AI is unavailable (no hypotheses about why). */
  private ruleRecommendations(findings: Finding[], views: GoalView[]): Omit<Recommendation, 'id' | 'status' | 'createdAt' | 'decidedAt'>[] {
    const name = (id: number | null) => views.find((g) => g.id === id)?.name ?? ''
    return findings
      .filter((f) => f.kind !== 'progressing')
      .slice(0, 6)
      .map((f) => {
        const g = views.find((x) => x.id === f.goalId)
        const base = { observed: f.facts[0], data: f.facts, confidence: null, basis: 'measured' as const, goalId: f.goalId, source: 'rules' as const }
        switch (f.kind) {
          case 'overdue':
            return { ...base, title: `Reset the target for “${name(f.goalId)}”`, why: 'A passed deadline no longer guides the work.', action: 'Choose a new realistic target date, or mark the goal complete/paused.', benefit: 'An honest plan you can track against.', change: g ? { type: 'deadline' as const, goalId: g.id, before: g.targetDate, after: g.forecast.projected ?? ymd(new Date(this.clock().getTime() + 14 * DAY)) } : null }
          case 'predicted_late': {
            const fc = this.forecastNow().goals.find((x) => x.goalId === f.goalId)
            return { ...base, basis: 'estimate' as const, title: `“${name(f.goalId)}” is forecast to finish late`, why: 'The remaining estimated work does not fit the hours available before the target.', action: fc?.predicted ? `Move the target to the forecast date (${fc.predicted}), or give it about ${fc.requiredWeeklyH} h/week (now ${fc.allocatedWeeklyH} h/week) by adding hours or pausing something less important.` : 'Add hours, reduce scope, or move the target.', benefit: 'A deadline the plan can actually meet.', change: g && fc?.predicted && g.targetDate && fc.predicted > g.targetDate ? { type: 'deadline' as const, goalId: g.id, before: g.targetDate, after: fc.predicted } : null }
          }
          case 'at_risk':
            return { ...base, title: `Protect “${name(f.goalId)}”`, why: 'At the current pace it may miss its target.', action: 'Schedule focused time for its next task this week, or move the target date.', benefit: 'Keeps the deadline achievable.', change: null }
          case 'stalled':
            return { ...base, title: `Restart “${name(f.goalId)}”`, why: 'No measured progress recently. The data does not show why.', action: 'Pick one small next task and do it today, or pause the goal deliberately.', benefit: 'Momentum, or a clear decision to pause.', change: g && g.priority !== 'low' ? null : null }
          case 'repeated_slips':
            return { ...base, title: `Break down repeatedly delayed tasks in “${name(f.goalId)}”`, why: 'Tasks that keep slipping often hide a missing step.', action: 'Split them into smaller tasks with a first step under 30 minutes.', benefit: 'Easier to start.', change: null }
          case 'blocked':
            return { ...base, title: `Clear the blocker for “${name(f.goalId)}”`, why: 'Unfinished prerequisites delay dependent work.', action: 'Do the prerequisite first.', benefit: 'Unblocks the dependent milestone.', change: null }
          case 'overload':
            return { ...base, title: 'Reduce what you are carrying', why: 'More work than available time spreads effort thin.', action: 'Pause one lower-priority goal or extend a deadline.', benefit: 'More progress on what matters most.', change: null }
          case 'schedule_conflict':
            return { ...base, title: 'Move work earlier than a busy deadline day', why: 'The deadline falls on a heavily booked day.', action: 'Finish the milestone a day early or move the deadline.', benefit: 'Avoids a last-minute crunch.', change: null }
          case 'habit_drop':
            return { ...base, title: 'Habit consistency dropped this week', why: 'Consistency is lower than your recent average.', action: 'Set a reminder or lower the target temporarily.', benefit: 'Gets the habit back on track.', change: null }
          case 'no_plan':
            return { ...base, title: `Add next steps to “${name(f.goalId)}”`, why: 'A goal with no open tasks cannot progress automatically.', action: 'Add milestones or tasks.', benefit: 'Progress becomes measurable.', change: null }
          default:
            return { ...base, title: 'Estimates differ from actual time', why: 'Plans built on these estimates will be off.', action: 'Adjust estimates for similar tasks.', benefit: 'More realistic plans.', change: null }
        }
      })
  }

  /** Approve applies the proposed change (with before/after verification) — or just accepts advice; reject records it. */
  async decide(id: number, decision: 'approve' | 'reject'): Promise<Recommendation> {
    const r = this.recommendations('all').find((x) => x.id === id)
    if (!r) throw new Error('No such recommendation.')
    if (r.status !== 'open') throw new Error(`Already ${r.status}.`)
    if (decision === 'reject') {
      this.db.prepare(`UPDATE perf_recommendations SET status = 'rejected', decided_at = ? WHERE id = ?`).run(this.clock().toISOString(), id)
      this.changed()
      return this.recommendations('all').find((x) => x.id === id)!
    }
    let status: Recommendation['status'] = 'approved'
    try {
      if (r.change) {
        await this.apply(r.change)
        status = 'applied'
      }
    } catch (e) {
      this.db.prepare(`UPDATE perf_recommendations SET status = 'failed', decided_at = ? WHERE id = ?`).run(this.clock().toISOString(), id)
      this.changed()
      throw e
    }
    this.db.prepare('UPDATE perf_recommendations SET status = ?, decided_at = ? WHERE id = ?').run(status, this.clock().toISOString(), id)
    void this.d.remember?.(`Performance: you accepted the recommendation “${r.title}” on ${ymd(this.clock())}.`).catch(() => undefined)
    this.changed()
    return this.recommendations('all').find((x) => x.id === id)!
  }

  private async apply(c: ProposedChange): Promise<void> {
    if (c.type === 'deadline') {
      const g = this.goal(c.goalId)
      if (g.targetDate !== c.before) throw new Error(`The deadline changed since this was proposed (now ${g.targetDate ?? 'none'}); review again.`)
      this.updateGoal(c.goalId, { targetDate: c.after }, 'jarvis-approved')
      if (this.goal(c.goalId).targetDate !== c.after) throw new Error('The new deadline could not be verified.')
    } else if (c.type === 'priority') {
      this.updateGoal(c.goalId, { priority: c.after }, 'jarvis-approved')
    } else if (c.type === 'status') {
      this.setStatus(c.goalId, c.after, 'jarvis-approved')
    } else if (c.type === 'split') {
      const g = this.goal(c.goalId)
      for (const ch of c.children) this.createGoal({ name: ch.name, parentId: g.id, category: g.categoryId, targetDate: ch.targetDate, priority: g.priority, kind: 'short' })
    } else if (c.type === 'milestone_deadline') {
      const m = this.milestone(c.milestoneId)
      if (m.deadline !== c.before) throw new Error('The milestone deadline changed since this was proposed; review again.')
      this.updateMilestone(c.milestoneId, { deadline: c.after }, 'jarvis-approved')
    } else if (c.type === 'schedule') {
      if (!this.d.calendar) throw new Error('No calendar is connected.')
      const cal = this.d.calendar()
      const existing = await cal.events(new Date(new Date(c.start).getTime() - 60000), new Date(c.end))
      if (existing.some((e) => e.title === c.title && Math.abs(new Date(e.start).getTime() - new Date(c.start).getTime()) < 60000)) throw new Error('That calendar block already exists.')
      const ev = await cal.createEvent({ title: c.title, start: c.start, end: c.end, notes: `Work on goal #${c.goalId} (Performance Intelligence)` })
      this.db.prepare('INSERT OR IGNORE INTO perf_event_links (event_id, goal_id, created_at) VALUES (?, ?, ?)').run(ev.id, c.goalId, this.clock().toISOString())
    }
    this.audit('applied', 'change', null, { change: c })
  }

  /** Free work periods in your calendar over the next days (inside your work window). */
  async freeSlots(days = 7, minMinutes = 45): Promise<{ start: string; end: string; minutes: number }[]> {
    if (!this.d.calendar) throw new Error('No calendar is connected (Settings → Plugins & Integrations, or allow Calendar access).')
    const st = this.settings()
    const now0 = this.clock()
    const from = new Date(now0)
    const to = new Date(parseYmd(ymd(now0)).getTime() + days * DAY)
    const evs = (await this.d.calendar().events(from, to)).filter((e) => !e.allDay).map((e) => [new Date(e.start).getTime(), new Date(e.end).getTime()] as [number, number])
    const out: { start: string; end: string; minutes: number }[] = []
    for (let d = parseYmd(ymd(now0)); d < to; d = new Date(d.getTime() + DAY)) {
      let a = Math.max(new Date(d.getFullYear(), d.getMonth(), d.getDate(), st.workHours.start).getTime(), now0.getTime())
      const b = new Date(d.getFullYear(), d.getMonth(), d.getDate(), st.workHours.end).getTime()
      for (const [s0, e0] of evs.filter(([s1, e1]) => e1 > a && s1 < b).sort((x, y) => x[0] - y[0])) {
        if (s0 - a >= minMinutes * 60000) out.push({ start: new Date(a).toISOString(), end: new Date(s0).toISOString(), minutes: Math.round((s0 - a) / 60000) })
        a = Math.max(a, e0)
      }
      if (b - a >= minMinutes * 60000) out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString(), minutes: Math.round((b - a) / 60000) })
    }
    return out
  }

  /** A change JARVIS recommends, stored with before/after values, applied only when approved. */
  propose(o: { title: string; why: string; change: Record<string, unknown> }): Recommendation {
    const change = this.validChange(o.change)
    if (!change) throw new Error('That change is not valid (check the goal and the new value).')
    const after = 'after' in change ? String(change.after) : change.type === 'split' ? change.children.map((c) => c.name).join(', ') : ''
    const before = 'before' in change ? String(change.before ?? 'none') : ''
    const id = Number(this.db.prepare('INSERT INTO perf_recommendations (title, observed, why, data, action, benefit, confidence, basis, change, goal_id, status, created_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(s(o.title, 160), 'Proposed by JARVIS in conversation.', s(o.why, 1000), JSON.stringify(before ? [`Before: ${before}`, `After: ${after}`] : [`New: ${after}`]), change.type === 'split' ? `Create sub-goals: ${after}.` : `Change ${change.type} from ${before} to ${after}.`, 'See reason.', null, 'hypothesis', JSON.stringify(change), 'goalId' in change ? change.goalId : null, 'open', this.clock().toISOString(), 'ai').lastInsertRowid)
    this.changed()
    return this.recommendations().find((r) => r.id === id)!
  }

  /** Propose a calendar block for a goal (applied only when approved, never duplicated). */
  proposeBlock(goalId: number, start: string, minutes: number): Recommendation {
    const g = this.goal(goalId)
    const s0 = new Date(start)
    if (Number.isNaN(s0.getTime())) throw new Error('Invalid start time.')
    const change: ProposedChange = { type: 'schedule', goalId, title: `Focus: ${g.name}`, start: s0.toISOString(), end: new Date(s0.getTime() + minutes * 60000).toISOString() }
    const id = Number(this.db.prepare('INSERT INTO perf_recommendations (title, observed, why, data, action, benefit, confidence, basis, change, goal_id, status, created_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(`Block ${minutes} min for “${g.name}”`, 'You asked for a work block.', 'Scheduled time makes progress more likely.', '[]', `Add “Focus: ${g.name}” to your calendar ${s0.toLocaleString()}.`, 'Protected time for this goal.', null, 'measured', JSON.stringify(change), goalId, 'open', this.clock().toISOString(), 'rules').lastInsertRowid)
    this.changed()
    return this.recommendations().find((r) => r.id === id)!
  }

  /** Planned (linked calendar blocks) vs actual (time entries) for a goal, last 30 days. */
  async plannedVsActual(goalId: number): Promise<{ plannedMin: number | null; actualMin: number }> {
    const to = this.clock()
    const from = new Date(to.getTime() - 30 * DAY)
    const actual = totalMinutes(this.timeEntries({ goalId, from, to }), to)
    if (!this.d.calendar) return { plannedMin: null, actualMin: actual }
    const ids = new Set((this.db.prepare('SELECT event_id FROM perf_event_links WHERE goal_id = ?').all(goalId) as { event_id: string }[]).map((r) => r.event_id))
    if (!ids.size) return { plannedMin: 0, actualMin: actual }
    try {
      const evs = (await this.d.calendar().events(from, to)).filter((e) => ids.has(e.id))
      return { plannedMin: Math.round(evs.reduce((a, e) => a + (new Date(e.end).getTime() - new Date(e.start).getTime()) / 60000, 0)), actualMin: actual }
    } catch {
      return { plannedMin: null, actualMin: actual }
    }
  }

  // ---------------------------------------------------------------- reports

  reports(): PerformanceReport[] {
    return (this.db.prepare('SELECT * FROM perf_reports ORDER BY period_start DESC, kind').all() as { id: number; kind: 'weekly' | 'monthly'; period_start: string; period_end: string; data: string; summary: string; created_at: string; notion_url: string | null }[]).map((r) => ({ id: r.id, kind: r.kind, periodStart: r.period_start, periodEnd: r.period_end, data: JSON.parse(r.data), summary: r.summary, createdAt: r.created_at, notionUrl: r.notion_url }))
  }

  /** The most recent complete period of a kind, in the user's time zone. */
  lastPeriod(kind: 'weekly' | 'monthly'): { start: Date; end: Date } {
    const t = parseYmd(ymd(this.clock()))
    if (kind === 'weekly') {
      const monday = new Date(t.getTime() - ((t.getDay() + 6) % 7) * DAY)
      return { start: new Date(monday.getTime() - 7 * DAY), end: new Date(monday.getTime() - DAY) }
    }
    return { start: new Date(t.getFullYear(), t.getMonth() - 1, 1), end: new Date(t.getFullYear(), t.getMonth(), 0) }
  }

  /** Builds a report from stored records. One report per kind and period: generating again returns the existing one unless `regenerate`. */
  async generateReport(kind: 'weekly' | 'monthly', period?: { start: string; end: string }, o: { regenerate?: boolean } = {}): Promise<PerformanceReport> {
    const p = period ? { start: parseYmd(period.start), end: parseYmd(period.end) } : this.lastPeriod(kind)
    const startS = ymd(p.start)
    const existing = this.reports().find((r) => r.kind === kind && r.periodStart === startS)
    if (existing && !o.regenerate) return existing
    const data = this.reportData(kind, p.start, p.end)
    let summary = ''
    if (this.d.complete) {
      try {
        summary = (await this.d.complete({ system: 'You write a short, honest performance summary from the given numbers only. No invented facts; say plainly when data is missing. 4–6 sentences.', prompt: JSON.stringify(data), maxTokens: 500 })).trim().slice(0, 2000)
      } catch {
        summary = ''
      }
    }
    if (!summary) summary = defaultSummary(data)
    this.db.prepare('INSERT INTO perf_reports (kind, period_start, period_end, timezone, data, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(kind, period_start) DO UPDATE SET data = excluded.data, summary = excluded.summary, created_at = excluded.created_at').run(kind, startS, ymd(p.end), data.timezone, JSON.stringify(data), summary, this.clock().toISOString())
    void this.d.remember?.(`${kind === 'weekly' ? 'Weekly' : 'Monthly'} performance report ${startS}–${ymd(p.end)}: ${summary.slice(0, 300)}`).catch(() => undefined)
    this.changed()
    return this.reports().find((r) => r.kind === kind && r.periodStart === startS)!
  }

  reportData(kind: 'weekly' | 'monthly', from: Date, to: Date): ReportData {
    const end = new Date(to.getTime() + DAY - 1)
    const inP = (iso: string | null) => !!iso && new Date(iso) >= from && new Date(iso) <= end
    const all = this.views({ includeArchived: true })
    const progressAt = (g: GoalView, at: Date) => g.history.filter((h) => new Date(h.at) <= at).at(-1)?.progress ?? null
    // Only measured history counts: a goal with no snapshot by the end of the period did not "move" in it.
    const progressed = all
      .map((g) => ({ id: g.id, name: g.name, from: progressAt(g, from) ?? 0, to: progressAt(g, end) }))
      .filter((x): x is { id: number; name: string; from: number; to: number } => x.to !== null && x.to > x.from)
    const live = all.filter((g) => g.status !== 'archived' && g.status !== 'completed' && g.status !== 'paused' && new Date(g.createdAt) <= end)
    const stalled = live.filter((g) => !progressed.some((x) => x.id === g.id) && g.progress < 100).map((g) => ({ id: g.id, name: g.name, progress: g.progress }))
    const tasks = this.tasksOf()
    const due = tasks.filter((t) => t.dueAt && inP(new Date(parseYmd(t.dueAt).getTime() + 12 * 3600e3).toISOString()))
    const onTime = due.filter((t) => t.completedAt && t.completedAt.slice(0, 10) <= t.dueAt!.slice(0, 10)).length
    const ts = this.timeSummary(from, end)
    const hr = this.habitReport(from, to).filter((h) => h.stats.expected > 0)
    const habitRate = hr.length ? hr.reduce((a, h) => a + (h.stats.rate ?? 0), 0) / hr.length : null
    const len = Math.round((to.getTime() - from.getTime()) / DAY) + 1
    const prevFrom = kind === 'monthly' ? new Date(from.getFullYear(), from.getMonth() - 1, 1) : new Date(from.getTime() - len * DAY)
    const prevTo = new Date(from.getTime() - 1)
    const prevIn = (iso: string | null) => !!iso && new Date(iso) >= prevFrom && new Date(iso) <= prevTo
    const prevHr = this.habitReport(prevFrom, prevTo).filter((h) => h.stats.expected > 0)
    const catProgress = new Map<string, number>()
    for (const x of progressed) {
      const c = all.find((g) => g.id === x.id)?.category ?? 'Uncategorised'
      catProgress.set(c, (catProgress.get(c) ?? 0) + (x.to - x.from))
    }
    const strongest = [...catProgress.entries()].sort((a, b) => b[1] - a[1])[0]
    const atRisk = all.filter((g) => g.risk.level === 'at_risk' || g.risk.level === 'overdue').map((g) => ({ id: g.id, name: g.name, reasons: g.risk.reasons }))
    const slipped = tasks.filter((t) => !t.completedAt && t.dueAt && new Date(t.dueAt) <= end)
    const bottleneck = atRisk[0] ? `“${atRisk[0].name}”: ${atRisk[0].reasons[0] ?? 'at risk'}` : slipped.length ? `${slipped.length} task(s) still open past their due date` : stalled[0] ? `No progress on “${stalled[0].name}” this period` : null
    let forecastSummary: ReportData['forecast']
    try {
      const fc = this.forecastNow()
      const live = fc.goals.filter((x) => x.method !== 'done' && x.method !== 'paused')
      forecastSummary = { asOf: fc.today, onTrack: live.filter((x) => x.status === 'on_track' || x.status === 'ahead').length, behind: live.filter((x) => x.status === 'behind').length, unknown: live.filter((x) => x.status === 'unknown' || x.status === 'no_deadline').length, requiredH: fc.workload.requiredH, capacityH: fc.workload.capacityH, goals: live.map((x) => ({ name: x.name, target: x.target, predicted: x.predicted, status: x.status, probability: x.probability })) }
    } catch {
      forecastSummary = undefined
    }
    let activities: ReportData['activities']
    try {
      const xs = (this.d.reportExtras?.(from, to) ?? []).filter((x): x is NonNullable<typeof x> => !!x)
      activities = xs.length ? xs : undefined
    } catch {
      activities = undefined
    }
    return {
      forecast: forecastSummary,
      activities,
      kind,
      periodStart: ymd(from),
      periodEnd: ymd(to),
      timezone: this.d.timezone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      goalsCompleted: all.filter((g) => inP(g.completedAt)).map((g) => ({ id: g.id, name: g.name })),
      goalsProgressed: progressed,
      goalsStalled: stalled,
      goalsAtRisk: atRisk,
      milestonesCompleted: all.flatMap((g) => g.milestones.filter((m) => inP(m.completedAt)).map((m) => ({ id: m.id, name: m.name, goal: g.name }))),
      tasksCompleted: tasks.filter((t) => inP(t.completedAt)).length,
      tasksDue: due.length,
      onTimeRate: due.length ? onTime / due.length : null,
      minutes: ts.total,
      minutesByCategory: ts.byCategory,
      habitConsistency: habitRate,
      habits: hr.map((h) => ({ name: h.habit.name, rate: h.stats.rate })),
      strongest: strongest ? `${strongest[0]} (+${Math.round(strongest[1])} progress points)` : null,
      bottleneck,
      achievements: [...all.filter((g) => inP(g.completedAt)).map((g) => `Completed “${g.name}”`), ...all.flatMap((g) => g.milestones.filter((m) => inP(m.completedAt)).map((m) => `Milestone “${m.name}”`))].slice(0, 12),
      previous: { minutes: this.timeSummary(prevFrom, prevTo).total, tasksCompleted: tasks.filter((t) => prevIn(t.completedAt)).length, goalsCompleted: all.filter((g) => prevIn(g.completedAt)).length, habitConsistency: prevHr.length ? prevHr.reduce((a, h) => a + (h.stats.rate ?? 0), 0) / prevHr.length : null },
      priorities: this.todayPriorities().slice(0, 5).map((x) => `${x.title} (${x.goal}: ${x.why})`)
    }
  }

  /** One-way export of a report to Notion (the JARVIS database stays the source of truth). */
  async exportReport(id: number, parentPageId: string): Promise<string> {
    const r = this.reports().find((x) => x.id === id)
    if (!r) throw new Error('No such report.')
    if (r.notionUrl) return r.notionUrl
    const n = this.d.notion?.()
    if (!n) throw new Error('Notion is not connected (Settings → Plugins & Integrations).')
    const d = r.data
    const body = [r.summary, '', `Tasks completed: ${d.tasksCompleted}`, `Time invested: ${Math.round(d.minutes / 60)} h`, `Habit consistency: ${d.habitConsistency === null ? 'n/a' : `${Math.round(d.habitConsistency * 100)}%`}`, d.goalsCompleted.length ? `Goals completed: ${d.goalsCompleted.map((g) => g.name).join(', ')}` : '', d.bottleneck ? `Biggest bottleneck: ${d.bottleneck}` : '', d.priorities.length ? `Priorities: ${d.priorities.join('; ')}` : ''].filter(Boolean).join('\n')
    const page = await n.createPage({ pageId: parentPageId }, `${r.kind === 'weekly' ? 'Weekly' : 'Monthly'} performance report ${r.periodStart} – ${r.periodEnd}`, body)
    this.db.prepare('UPDATE perf_reports SET notion_url = ? WHERE id = ?').run(page.url, id)
    this.changed()
    return page.url
  }

  // ---------------------------------------------------------------- predictive forecasting
  // All numbers come from the deterministic engine in shared/forecasting.ts. This section only gathers
  // its inputs from records (estimates, logged time, history, calendar, availability), publishes
  // forecasts when they change meaningfully, and asks the AI to *explain* (never to calculate).

  private calCache: { busy: Record<string, number>; until: string | null; at: number } = { busy: {}, until: null, at: 0 }

  /** Calendar commitments inside the work window for the next 14 days (overlaps merged). */
  async refreshCalendar(): Promise<void> {
    const st = this.settings()
    if (!this.d.calendar) {
      this.calCache = { busy: {}, until: null, at: Date.now() }
      return
    }
    try {
      const t0 = parseYmd(ymd(this.clock()))
      const end = new Date(t0.getTime() + 14 * DAY)
      const evs = (await this.d.calendar().events(t0, end)).filter((e) => !e.allDay)
      const busy: Record<string, number> = {}
      for (let d = t0; d < end; d = new Date(d.getTime() + DAY)) {
        const ws = new Date(d)
        ws.setHours(st.workHours.start, 0, 0, 0)
        const we = new Date(d)
        we.setHours(st.workHours.end, 0, 0, 0)
        const spans = evs
          .map((e) => [Math.max(ws.getTime(), new Date(e.start).getTime()), Math.min(we.getTime(), new Date(e.end).getTime())] as const)
          .filter(([a, b]) => b > a)
          .sort((x, y) => x[0] - y[0])
        let total = 0
        let cur: [number, number] | null = null
        for (const [a, b] of spans) {
          if (cur && a <= cur[1]) cur[1] = Math.max(cur[1], b)
          else {
            if (cur) total += cur[1] - cur[0]
            cur = [a, b]
          }
        }
        if (cur) total += cur[1] - cur[0]
        if (total > 0) busy[ymd(d)] = Math.round((total / 3600e3) * 100) / 100
      }
      this.calCache = { busy, until: ymd(new Date(end.getTime() - DAY)), at: Date.now() }
    } catch (e) {
      this.d.log('performance: calendar unavailable for forecasting', e)
      this.calCache = { busy: {}, until: null, at: Date.now() }
    }
  }

  /** Everything the forecast is calculated from (also shown in the UI, so each prediction is reproducible). */
  forecastInput(): ForecastInput {
    const st = this.settings()
    const now = this.clock()
    const today = ymd(now)
    const goals = this.goals()
    const deps = this.dependencies()
    const tasks = this.tasksOf()
    const ms = this.milestones()
    const gOrig = this.originals('goal')
    const mOrig = this.originals('milestone')
    const hist = this.db.prepare('SELECT goal_id, at, progress, source FROM goal_progress_history ORDER BY id').all() as { goal_id: number; at: string; progress: number; source: string }[]
    const goalOf = (t: NodeType, id: number): number | null => (t === 'goal' ? id : t === 'milestone' ? ms.find((m) => m.id === id)?.goalId ?? null : tasks.find((x) => x.id === id)?.goalId ?? null)
    const fcGoals: FcGoal[] = goals.map((g) => {
      const gm = ms.filter((m) => m.goalId === g.id)
      const gt = tasks.filter((t) => t.goalId === g.id)
      const own = (t: NodeType, id: number) => goalOf(t, id) === g.id
      const waitsFor = deps
        .filter((d) => own(d.fromType, d.fromId) && !own(d.toType, d.toId))
        .map((d) => ({ n: this.node(d.toType, d.toId), goalId: goalOf(d.toType, d.toId) }))
        .filter((x) => x.n && !x.n.done)
        .map((x) => ({ goalId: x.goalId, name: x.n!.name }))
      return {
        id: g.id,
        name: g.name,
        priority: g.priority,
        status: g.status,
        startDate: g.startDate,
        targetDate: g.targetDate,
        progress: goalProgress(g, gm, gt).progress,
        estimateMin: g.estimateMin,
        originalEstimateMin: gOrig.get(g.id) ?? g.estimateMin,
        actualMin: totalMinutes(this.timeEntries({ goalId: g.id }), now),
        milestones: gm.map((m) => ({ id: m.id, name: m.name, estimateMin: m.estimateMin, originalEstimateMin: mOrig.get(m.id) ?? m.estimateMin, done: m.status === 'completed', hasTasks: gt.some((t) => t.milestoneId === m.id) })),
        tasks: gt.map((t) => ({ id: t.id, title: t.title, estimateMin: t.estimateMin, originalEstimateMin: t.originalEstimateMin, actualMin: t.actualMin, done: !!t.completedAt, parentTaskId: t.parentTaskId, milestoneId: t.milestoneId })),
        waitsFor,
        history: hist.filter((h) => h.goal_id === g.id).map((h) => ({ at: h.at, progress: h.progress, source: h.source }))
      }
    })
    return { today, goals: fcGoals, history: this.estimationHistory(), weekly: st.weeklyHours, windowH: Math.max(0, st.workHours.end - st.workHours.start), calendarBusy: this.calCache.busy, calendarKnownUntil: this.calCache.until, habitH: this.habitHours() }
  }

  /** Measured history the forecast learns from: estimate accuracy, task durations, time use, past forecasts. */
  estimationHistory(): EstimationHistory {
    const st = this.settings()
    const now = this.clock()
    const done = this.tasksOf().filter((t) => t.completedAt)
    const ratios = done.filter((t) => (t.originalEstimateMin ?? t.estimateMin) && t.actualMin > 0).map((t) => t.actualMin / (t.originalEstimateMin ?? t.estimateMin)!)
    const taskMinutes = done.filter((t) => t.actualMin > 0).map((t) => t.actualMin)
    const from = new Date(parseYmd(ymd(now)).getTime() - 27 * DAY)
    const entries = this.timeEntries({ from, to: now }).filter((e) => e.endedAt)
    const trackedDays = new Set(entries.map((e) => ymd(new Date(e.startedAt)))).size
    let planned = 0
    for (let d = from; d <= now; d = new Date(d.getTime() + DAY)) planned += st.weeklyHours[d.getDay()] ?? 0
    const logged = totalMinutes(entries, now) / 60
    const utilization = trackedDays >= MIN_TRACKED_DAYS && planned > 0 ? logged / planned : null
    // Past forecasts vs reality, for completed goals (the latest forecast made ≥ 7 days before completion).
    const dateRatios: number[] = []
    for (const g of this.goals({ includeArchived: true }).filter((x) => x.completedAt)) {
      const done = new Date(g.completedAt!)
      const f = this.db.prepare("SELECT at, predicted FROM perf_forecasts WHERE goal_id = ? AND predicted IS NOT NULL AND at <= ? AND method = 'effort' ORDER BY id DESC LIMIT 1").get(g.id, new Date(done.getTime() - 7 * DAY).toISOString()) as { at: string; predicted: string } | undefined
      if (!f) continue
      const planned = daysBetween(new Date(f.at), parseYmd(f.predicted))
      if (planned > 0) dateRatios.push(Math.max(0, daysBetween(new Date(f.at), done)) / planned)
    }
    return { ratios, dateRatios, taskMinutes, utilization, trackedDays }
  }

  /** Hours a weekday that active habits with a duration take. */
  private habitHours(): number[] {
    const out = [0, 0, 0, 0, 0, 0, 0]
    for (const h of this.habits()) {
      if (!h.minutes || h.pausedAt || h.archivedAt) continue
      const hrs = h.minutes / 60
      for (let wd = 0; wd < 7; wd++) {
        if (h.frequency === 'daily') out[wd] += hrs
        else if (h.frequency === 'weekdays' && h.days.includes(wd)) out[wd] += hrs
        else if (h.frequency === 'weekly') out[wd] += (hrs * h.target) / 7
      }
    }
    return out.map((x) => Math.round(x * 100) / 100)
  }

  /** The forecast as served: published values change only on meaningful new data (each publish is logged). */
  forecastNow(): ServedForecast {
    const inp = this.forecastInput()
    const r = computeForecast(inp)
    const today = inp.today
    const last = this.db.prepare('SELECT f.* FROM perf_forecasts f WHERE f.id IN (SELECT max(id) FROM perf_forecasts GROUP BY goal_id)').all() as { goal_id: number; at: string; method: string; predicted: string | null; target: string | null; status: string; probability: number | null }[]
    const ins = this.db.prepare('INSERT INTO perf_forecasts (goal_id, at, method, predicted, target, status, probability, confidence, remaining_min, inputs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const goals: ServedGoalForecast[] = r.goals.map((g) => {
      if (g.method === 'done' || g.method === 'paused') return { ...g, publishedAt: null, latest: null }
      const prev = last.find((x) => x.goal_id === g.goalId) ?? null
      if (!prev || prev.method !== g.method || meaningfulChange(prev, g, today)) {
        const at = this.clock().toISOString()
        ins.run(g.goalId, at, g.method, g.predicted, g.target, g.status, g.probability, g.confidence, g.effort.remainingMin, JSON.stringify({ remainingMin: g.effort.remainingMin, requiredWeeklyH: g.requiredWeeklyH, allocatedWeeklyH: g.allocatedWeeklyH, coverage: g.effort.coverage, model: r.model, weekly: inp.weekly }))
        return { ...g, publishedAt: at, latest: null }
      }
      // Small fluctuation: keep the published forecast, show the latest calculation alongside.
      const pub = { predicted: prev.predicted, probability: prev.probability, status: prev.status as ForecastStatus }
      return {
        ...g,
        ...pub,
        diffDays: pub.predicted && g.target ? daysBetween(parseYmd(g.target), parseYmd(pub.predicted)) : null,
        calendarDaysRemaining: pub.predicted ? daysBetween(parseYmd(today), parseYmd(pub.predicted)) : null,
        publishedAt: prev.at,
        latest: g.predicted !== pub.predicted || g.probability !== pub.probability ? { predicted: g.predicted, probability: g.probability, status: g.status } : null
      }
    })
    return { ...r, goals }
  }
  /** Re-reads the calendar (at most every 10 minutes) and returns the served forecast. */
  async forecasts(o: { refreshCalendar?: boolean } = {}): Promise<ServedForecast> {
    if (o.refreshCalendar || Date.now() - this.calCache.at > 10 * 60e3) await this.refreshCalendar()
    return this.forecastNow()
  }
  forecastLog(goalId: number): { at: string; predicted: string | null; probability: number | null; status: string; confidence: string | null; remainingMin: number | null }[] {
    return (this.db.prepare('SELECT at, predicted, probability, status, confidence, remaining_min FROM perf_forecasts WHERE goal_id = ? ORDER BY id').all(goalId) as { at: string; predicted: string | null; probability: number | null; status: string; confidence: string | null; remaining_min: number | null }[]).map((x) => ({ at: x.at, predicted: x.predicted, probability: x.probability, status: x.status, confidence: x.confidence, remainingMin: x.remaining_min }))
  }

  /** What-if: recalculates on a modified copy of the inputs. Never writes goals, tasks, the calendar or forecasts. */
  simulate(changes: ScenarioChange[]): Simulation {
    if (!Array.isArray(changes) || !changes.length) throw new Error('Describe at least one change to simulate.')
    for (const c of changes) if (c.type === 'deadline' && c.date !== null) date(c.date)
    return simulate(this.forecastInput(), changes)
  }

  /** How good estimates and forecasts have been (measured). */
  accuracy(): {
    tasks: { n: number; medianRatio: number | null; within25: number | null; recent: { id: number; title: string; originalMin: number; latestMin: number | null; actualMin: number; ratio: number }[] }
    revisions: number
    goals: { goalId: number; name: string; target: string | null; completed: string; firstPredicted: string | null; lastPredicted: string | null; errorDays: number | null }[]
    note: string
  } {
    const done = this.tasksOf().filter((t) => t.completedAt && (t.originalEstimateMin ?? t.estimateMin) && t.actualMin > 0)
    const rows = done.map((t) => ({ id: t.id, title: t.title, originalMin: (t.originalEstimateMin ?? t.estimateMin)!, latestMin: t.estimateMin, actualMin: t.actualMin, ratio: Math.round((t.actualMin / (t.originalEstimateMin ?? t.estimateMin)!) * 100) / 100, at: t.completedAt! }))
    const sorted = rows.map((r) => r.ratio).sort((a, b) => a - b)
    const med = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null
    const revisions = (this.db.prepare("SELECT count(*) AS n FROM perf_estimates WHERE kind = 'revised'").get() as { n: number }).n
    const goals = this.goals({ includeArchived: true })
      .filter((g) => g.completedAt)
      .map((g) => {
        const log = this.db.prepare("SELECT at, predicted FROM perf_forecasts WHERE goal_id = ? AND predicted IS NOT NULL AND method = 'effort' ORDER BY id").all(g.id) as { at: string; predicted: string }[]
        const done = new Date(g.completedAt!)
        const ref = [...log].reverse().find((f) => new Date(f.at).getTime() <= done.getTime() - 7 * DAY) ?? null
        return { goalId: g.id, name: g.name, target: g.targetDate, completed: ymd(done), firstPredicted: log[0]?.predicted ?? null, lastPredicted: ref?.predicted ?? null, errorDays: ref ? daysBetween(parseYmd(ref.predicted), done) : null }
      })
    return {
      tasks: { n: rows.length, medianRatio: med, within25: rows.length ? Math.round((rows.filter((r) => r.ratio >= 0.75 && r.ratio <= 1.25).length / rows.length) * 100) / 100 : null, recent: rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12).map(({ at: _at, ...r }) => r) },
      revisions,
      goals,
      note: rows.length ? `Based on ${rows.length} completed task(s) with an original estimate and logged time.` : 'No completed tasks have both an estimate and logged time yet: estimate accuracy will appear as you log time on estimated tasks.'
    }
  }

  /** Plain-language explanation of a forecast. The AI explains the numbers it is given; it never computes them. */
  async explainForecast(goalId: number): Promise<{ text: string; source: 'ai' | 'rules' }> {
    const f = (await this.forecasts()).goals.find((g) => g.goalId === goalId)
    if (!f) throw new Error(`There is no forecast for goal #${goalId}.`)
    const facts = [
      `Goal: ${f.name} (priority ${f.priority}). Target: ${f.target ?? 'none'}. Predicted: ${f.predicted ?? 'no prediction'} (${f.status}${f.diffDays !== null ? `, ${f.diffDays > 0 ? `${f.diffDays} days late` : `${-f.diffDays} days early`}` : ''}).`,
      `Method: ${f.methodNote}`,
      f.effort.remainingMin !== null ? `Remaining effort: ${Math.round((f.effort.remainingMin / 60) * 10) / 10} h (estimated ${Math.round(((f.effort.rawRemainingMin ?? 0) / 60) * 10) / 10} h before correction); logged so far ${Math.round((f.effort.actualMin / 60) * 10) / 10} h.` : '',
      f.requiredWeeklyH !== null ? `Needs ${f.requiredWeeklyH} h/week; the schedule gives ${f.allocatedWeeklyH} h/week.` : '',
      f.probability !== null ? `Deadline probability: ${Math.round(f.probability * 100)}% (confidence ${f.confidence}).` : `Probability: ${f.probabilityNote}`,
      ...f.factors.map((x) => `[${x.kind}, ${x.effect}] ${x.text}`)
    ].filter(Boolean)
    const rules = `${facts[0]} ${f.factors.filter((x) => x.effect === 'hurts').map((x) => x.text).slice(0, 3).join(' ')}`.trim()
    if (!this.d.complete) return { text: rules, source: 'rules' }
    try {
      const text = await this.d.complete({ system: 'You explain a deterministic goal forecast to its owner in 3–5 plain sentences. Use ONLY the numbers and facts given; never compute new numbers or dates; never present the forecast as certain. Say what drives the date and what would change it most.', prompt: facts.join('\n'), maxTokens: 400 })
      return { text: text.trim().slice(0, 1500), source: 'ai' }
    } catch {
      return { text: rules, source: 'rules' }
    }
  }

  // ---------------------------------------------------------------- notifications (daily check)

  /** Deadlines, overdue milestones, stalled and at-risk goals, habit reminders. Deduplicated, capped per day. */
  async dailyCheck(): Promise<string[]> {
    const st = this.settings()
    const today = ymd(this.clock())
    const sent = (this.db.prepare(`SELECT count(*) AS n FROM perf_events WHERE kind = 'notified' AND json_extract(detail, '$.day') = ?`).get(today) as { n: number }).n
    let budget = Math.max(0, st.maxPerDay - sent)
    const out: string[] = []
    const once = (key: string, title: string, body: string) => {
      if (budget <= 0) return
      if (this.db.prepare(`SELECT 1 FROM perf_events WHERE kind = 'notified' AND entity = ? AND json_extract(detail, '$.day') = ?`).get(key, today)) return
      this.audit('notified', key, null, { title, day: today })
      this.d.notify?.(title, body)
      out.push(`${title}: ${body}`)
      budget--
    }
    const views = this.views()
    for (const g of views) {
      if (g.status === 'paused' || g.status === 'completed') continue
      if (st.notify.overdue) for (const m of g.milestones.filter((x) => x.status !== 'completed' && x.deadline && x.deadline < today)) once(`overdue:m${m.id}`, 'Milestone overdue', `“${m.name}” (${g.name}) was due ${m.deadline}.`)
      if (st.notify.deadlines) {
        const soon = [g.targetDate && { name: g.name, d: g.targetDate }, ...g.milestones.filter((m) => m.status !== 'completed').map((m) => m.deadline && { name: m.name, d: m.deadline })].filter((x): x is { name: string; d: string } => !!x).filter((x) => x.d >= today && daysBetween(parseYmd(today), parseYmd(x.d)) <= st.deadlineDays)
        for (const x of soon) once(`deadline:${x.name}:${x.d}`, 'Deadline coming up', `“${x.name}” is due ${x.d}.`)
      }
      if (st.notify.atRisk && (g.risk.level === 'at_risk' || g.risk.level === 'overdue')) once(`risk:g${g.id}`, 'Goal at risk', `“${g.name}”: ${g.risk.reasons[0]}`)
    }
    if (st.notify.stalled) for (const f of (await this.findings()).filter((x) => x.kind === 'stalled')) once(`stalled:g${f.goalId}`, 'Goal stalled', f.facts[0])
    // A goal newly forecast to finish late: once per published prediction, not every day.
    if (st.notify.atRisk)
      for (const f of this.forecastNow().goals.filter((x) => x.method === 'effort' && x.status === 'behind' && x.target)) {
        const key = `late:g${f.goalId}:${f.predicted ?? 'none'}`
        if (this.db.prepare(`SELECT 1 FROM perf_events WHERE kind = 'notified' AND entity = ?`).get(key)) continue
        once(key, 'Forecast: goal likely late', `“${f.name}” is predicted to finish ${f.predicted ?? 'well after its target'} (target ${f.target}). Open Performance → Forecasts for what would change it.`)
      }
    if (st.notify.habits) {
      const nowT = `${String(this.clock().getHours()).padStart(2, '0')}:${String(this.clock().getMinutes()).padStart(2, '0')}`
      const checks = this.checks()
      for (const h of this.habits().filter((x) => !x.pausedAt && x.reminder && x.reminder <= nowT)) {
        const due = h.frequency !== 'weekdays' || h.days.includes(this.clock().getDay())
        if (due && !checks.some((c) => c.habitId === h.id && c.date === today && c.done)) once(`habit:${h.id}`, 'Habit reminder', h.name)
      }
    }
    return out
  }
}

const PRI_W: Record<Priority, number> = { low: 1, medium: 2, high: 3, critical: 4 }
const camel = (k: string) => k.replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())

function defaultSummary(d: ReportData): string {
  const pct = (x: number | null) => (x === null ? 'n/a' : `${Math.round(x * 100)}%`)
  return [
    `${d.kind === 'weekly' ? 'Week' : 'Month'} of ${d.periodStart} – ${d.periodEnd}: ${d.tasksCompleted} task(s) completed, ${d.minutes >= 60 ? `${(d.minutes / 60).toFixed(1)} h` : `${d.minutes} min`} logged, habit consistency ${pct(d.habitConsistency)}.`,
    d.goalsCompleted.length ? `Completed: ${d.goalsCompleted.map((g) => g.name).join(', ')}.` : '',
    d.goalsProgressed.length ? `${d.goalsProgressed.length} goal(s) moved forward.` : 'No goal recorded progress.',
    d.goalsStalled.length ? `${d.goalsStalled.length} goal(s) did not move.` : '',
    d.bottleneck ? `Biggest bottleneck: ${d.bottleneck.replace(/\.+$/, '')}.` : '',
    d.forecast && d.forecast.onTrack + d.forecast.behind ? `Forecast as of ${d.forecast.asOf} (estimate): ${d.forecast.onTrack} goal(s) on track, ${d.forecast.behind} predicted late; deadlines need ${d.forecast.requiredH} h/week of ${d.forecast.capacityH} h available.` : '',
    ...(d.activities ?? []).map((a) => `${a.name}: ${a.lines[0] ?? ''}`)
  ]
    .filter(Boolean)
    .join(' ')
}
