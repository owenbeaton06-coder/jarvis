// PERFORMANCE INTELLIGENCE: the deterministic engine (progress modes, weights, subtasks, forecasts, risk,
// habit consistency with pauses, overlap-safe time totals, dependency cycles) and the service on a real
// database with JARVIS Tasks: unlimited goals, automatic progress from task completions made anywhere,
// manual values never overwritten, deleted tasks, single timer, reports once per period, the coach (AI
// and rule fallback, validated proposals), approvals with stale-value checks, notifications, calendar.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blockers, classifyKind, createsCycle, forecast, goalProgress, habitStats, totalMinutes, type Goal, type GoalTask, type Habit, type Milestone } from '../../src/shared/performance'
import { createRepos } from '../../src/main/db'
import { PerformanceService } from '../../src/main/performance/service'
import { performanceTools } from '../../src/main/tools/performance'
import type { CalendarEvent } from '../../src/shared/types'

const G = (p: Partial<Goal> = {}): Goal => ({ id: 1, kind: 'short', name: 'g', description: '', categoryId: null, category: null, startDate: '2026-11-01', targetDate: '2026-12-31', priority: 'medium', status: 'active', progressMode: 'tasks', manualProgress: 0, metric: null, parentId: null, notes: '', tags: [], estimateMin: null, createdAt: '2026-11-01T00:00:00Z', updatedAt: '', completedAt: null, archivedAt: null, ...p })
const T = (p: Partial<GoalTask>): GoalTask => ({ id: 1, title: 't', notes: null, priority: 'medium', dueAt: null, completedAt: null, createdAt: '', goalId: 1, milestoneId: null, parentTaskId: null, weight: 1, estimateMin: null, originalEstimateMin: null, actualMin: 0, recurrence: null, slips: 0, ...p })
const M = (p: Partial<Milestone>): Milestone => ({ id: 1, goalId: 1, name: 'm', description: '', deadline: null, priority: 'medium', status: 'active', weight: 1, manualProgress: 0, estimateMin: null, notes: '', sort: 0, createdAt: '', completedAt: null, ...p })

describe('engine', () => {
  it('calculates progress by mode, with weights and subtasks, clamped to 0–100', () => {
    const tasks = [T({ id: 1, weight: 3, completedAt: 'x' }), T({ id: 2, weight: 1 }), T({ id: 3, weight: 1, parentTaskId: 2, completedAt: 'x' }), T({ id: 4, weight: 1, parentTaskId: 2 })]
    // Task 1 (w3) done; task 2 (w1) half done through its subtasks → (3 + 0.5) / 4.
    expect(goalProgress(G(), [], tasks)).toMatchObject({ progress: 87.5, source: expect.stringMatching(/weighted/) })
    expect(goalProgress(G({ progressMode: 'manual', manualProgress: 140 }), [], tasks).progress).toBe(100)
    expect(goalProgress(G({ progressMode: 'metric', metric: { start: 70, target: 90, current: 85, unit: '%' } }), [], []).progress).toBe(75)
    expect(goalProgress(G({ progressMode: 'metric', metric: { start: 70, target: 90, current: 60, unit: '%' } }), [], []).progress).toBe(0)
    const ms = [M({ id: 1, weight: 3, status: 'completed' }), M({ id: 2, weight: 1, manualProgress: 50 })]
    expect(goalProgress(G({ progressMode: 'milestones' }), ms, []).progress).toBe(87.5)
    expect(classifyKind('2026-01-01', '2026-01-20')).toBe('short')
    expect(classifyKind('2026-01-01', '2026-09-01')).toBe('long')
    expect(classifyKind(null, null)).toBe('long')
  })

  it('forecasts only from real history and labels the estimate', () => {
    const now = new Date('2026-12-05T12:00:00Z')
    expect(forecast([], 40, now).note).toMatch(/Not enough/)
    const f = forecast([{ at: '2026-11-21T12:00:00Z', progress: 20, source: '' }, { at: '2026-12-05T12:00:00Z', progress: 40, source: '' }], 40, now)
    expect(f).toMatchObject({ ratePerWeek: 10, projected: '2027-01-16', basisDays: 14 })
    expect(f.note).toMatch(/^Estimate/)
    expect(forecast([{ at: '2026-11-21T12:00:00Z', progress: 40, source: '' }, { at: '2026-12-05T12:00:00Z', progress: 40, source: '' }], 40, now).note).toMatch(/No measured progress/)
  })

  it('measures habit consistency (not just streaks) and counts overlapping time once', () => {
    const h: Habit = { id: 1, name: 'Run', description: '', frequency: 'daily', target: 1, days: [], startDate: '2026-11-28', endDate: null, goalId: null, reminder: null, minutes: null, pausedAt: null, archivedAt: null, createdAt: '' }
    const done = (d: string) => ({ habitId: 1, date: d, done: true })
    const st = habitStats(h, ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05'].map(done), new Date(2026, 10, 29), new Date(2026, 11, 5))
    expect(st).toMatchObject({ done: 5, expected: 7, streak: 2, bestStreak: 3 })
    expect(st.rate).toBeCloseTo(5 / 7)
    const weekly: Habit = { ...h, frequency: 'weekly', target: 3 }
    expect(habitStats(weekly, ['2026-11-30', '2026-12-01', '2026-12-03'].map(done), new Date(2026, 10, 29), new Date(2026, 11, 5)).rate).toBe(1)
    expect(totalMinutes([{ startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T11:00:00Z', minutes: 60 }, { startedAt: '2026-12-01T10:30:00Z', endedAt: '2026-12-01T11:30:00Z', minutes: 60 }, { startedAt: '2026-12-01T13:00:00Z', endedAt: '2026-12-01T13:15:00Z', minutes: 15 }])).toBe(105)
  })

  it('finds blockers and refuses circular dependencies', () => {
    const deps = [{ id: 1, fromType: 'goal' as const, fromId: 1, toType: 'milestone' as const, toId: 5 }]
    expect(blockers({ type: 'goal', id: 1 }, deps, () => ({ name: 'Pass exam', done: false, due: '2026-12-01' }), new Date('2026-12-05T12:00:00'))[0].reason).toMatch(/overdue since 2026-12-01/)
    expect(blockers({ type: 'goal', id: 1 }, deps, () => null)[0].reason).toMatch(/deleted/)
    expect(createsCycle(deps, { type: 'milestone', id: 5 }, { type: 'goal', id: 1 })).toBe(true)
    expect(createsCycle(deps, { type: 'goal', id: 2 }, { type: 'goal', id: 1 })).toBe(false)
  })
})

function setup(o: { now?: string; complete?: (p: { prompt: string }) => Promise<string>; events?: CalendarEvent[] } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-perf-')), 'p.db'))
  let clock = new Date(o.now ?? '2026-12-05T15:00:00')
  const notes: string[] = []
  const memories: string[] = []
  const created: { title: string; start: string }[] = []
  const events = o.events ?? []
  const svc = new PerformanceService({
    repos,
    settings: () => repos.settings.get().performance,
    emit: () => undefined,
    log: () => undefined,
    now: () => clock,
    timezone: () => 'America/Toronto',
    complete: o.complete,
    remember: async (t) => void memories.push(t),
    notify: (t, b) => notes.push(`${t}: ${b}`),
    calendar: o.events
      ? () => ({
          events: async (a, b) => events.filter((e) => new Date(e.end) > a && new Date(e.start) < b),
          createEvent: async (e) => {
            created.push({ title: e.title, start: e.start })
            const ev = { id: `ev${created.length}`, title: e.title, start: e.start, end: e.end ?? e.start, allDay: false, location: null, calendar: 'Home', notes: null }
            events.push(ev)
            return ev
          }
        })
      : undefined
  })
  return { repos, svc, notes, memories, created, setNow: (d: string) => (clock = new Date(d)) }
}

describe('goals, milestones and JARVIS tasks', () => {
  it('has no artificial goal limit and classifies long vs short term', () => {
    const t = setup()
    for (let i = 0; i < 250; i++) t.svc.createGoal({ name: `Goal ${i}`, targetDate: i % 2 ? '2027-06-01' : '2026-12-20' })
    const all = t.svc.goals()
    expect(all).toHaveLength(250)
    expect(all.filter((g) => g.kind === 'long')).toHaveLength(125)
    expect(() => t.svc.createGoal({ name: 'x', startDate: '2026-12-10', targetDate: '2026-12-01' })).toThrow(/before the start/)
    expect(() => t.svc.createGoal({ name: 'x', targetDate: 'next week' })).toThrow(/not a date/)
    expect(t.svc.createGoal({ name: 'No deadline' })).toMatchObject({ targetDate: null, kind: 'long' })
  })

  it('progress follows task completions made anywhere in JARVIS, keeps history, and never overwrites manual values', () => {
    const t = setup()
    const g = t.svc.createGoal({ name: 'Math to 90%', category: 'school', targetDate: '2026-12-20', priority: 'high' })
    expect(g.category).toBe('School / Education')
    const m1 = t.svc.addMilestone(g.id, { name: 'Unit 3 test', deadline: '2026-12-10', weight: 2 })
    const a = t.svc.createTask({ goalId: g.id, milestoneId: m1.id, title: 'Practice set A', weight: 3 })
    t.svc.createTask({ goalId: g.id, milestoneId: m1.id, title: 'Practice set B', weight: 1 })
    expect(t.repos.tasks.get(a.id)).toMatchObject({ title: 'Practice set A', list: 'Math to 90%' }) // a real JARVIS task
    expect(() => t.svc.createTask({ goalId: g.id, title: 'practice set a' })).toThrow(/similar open task/)
    // Completed from the ordinary Tasks panel, not through Performance Intelligence:
    t.repos.tasks.setCompleted(a.id, true)
    expect(t.svc.view(g.id).progress).toBe(75)
    t.svc.refresh()
    expect(t.svc.view(g.id).history.map((h) => h.progress)).toEqual([0, 75])
    // A deleted task disappears from the goal (and progress) without breaking anything.
    t.repos.tasks.delete(a.id)
    expect(t.svc.view(g.id)).toMatchObject({ progress: 0, tasks: [expect.objectContaining({ title: 'Practice set B' })] })
    // Manual mode: the user's number stands, recalculation does not touch it.
    t.svc.updateGoal(g.id, { progressMode: 'manual', manualProgress: 40 })
    t.svc.refresh()
    expect(t.svc.view(g.id)).toMatchObject({ progress: 40, progressSource: 'Entered by you' })
    // Moving a task between goals keeps the task and its history.
    const g2 = t.svc.createGoal({ name: 'Other' })
    const b = t.svc.tasksOf(g.id)[0]
    t.svc.linkTask(b.id, g2.id)
    expect(t.svc.tasksOf(g2.id).map((x) => x.id)).toEqual([b.id])
    expect((t.repos.db.$raw.prepare("SELECT count(*) AS n FROM perf_events WHERE kind = 'moved'").get() as { n: number }).n).toBe(1)
    // Completing, archiving, duplicating: history is kept; completion is remembered.
    t.svc.setStatus(g.id, 'completed')
    expect(t.memories[0]).toMatch(/Achievement: completed the goal “Math to 90%”/)
    t.svc.setStatus(g.id, 'archived')
    expect(t.svc.goals().map((x) => x.id)).not.toContain(g.id)
    expect(t.svc.view(g.id).history.length).toBeGreaterThan(2)
    expect(t.svc.duplicateGoal(g2.id).name).toBe('Other (copy)')
  })

  it('dependencies block today’s priorities and are reported', () => {
    const t = setup()
    const g = t.svc.createGoal({ name: 'Launch site', targetDate: '2026-12-30' })
    const pre = t.svc.createGoal({ name: 'Domain', startDate: '2026-11-01', targetDate: '2026-12-01' })
    t.svc.addDependency({ type: 'goal', id: g.id }, { type: 'goal', id: pre.id })
    expect(() => t.svc.addDependency({ type: 'goal', id: pre.id }, { type: 'goal', id: g.id })).toThrow(/circular/)
    expect(t.svc.view(g.id).blockedBy[0]).toMatchObject({ name: 'Domain', reason: expect.stringMatching(/overdue since 2026-12-01/) })
    const x = t.svc.createTask({ goalId: g.id, title: 'Write homepage', dueAt: '2026-12-05' })
    const y = t.svc.createTask({ goalId: g.id, title: 'Deploy', dueAt: '2026-12-05' })
    t.svc.addDependency({ type: 'task', id: y.id }, { type: 'task', id: x.id })
    expect(t.svc.todayPriorities().map((p) => p.title)).toContain('Write homepage')
    expect(t.svc.todayPriorities().map((p) => p.title)).not.toContain('Deploy')
  })
})

describe('habits and time', () => {
  it('pausing keeps history and paused days are not counted as missed', () => {
    const t = setup({ now: '2026-12-01T10:00:00' })
    const h = t.svc.addHabit({ name: 'Stretch', startDate: '2026-11-25' })
    for (const d of ['2026-11-25', '2026-11-26', '2026-11-27']) t.svc.checkHabit(h.id, d, true)
    t.svc.setHabitState(h.id, 'pause')
    t.setNow('2026-12-05T10:00:00')
    t.svc.setHabitState(h.id, 'resume')
    t.svc.checkHabit(h.id, '2026-12-05', true)
    const st = t.svc.habitReport(new Date(2026, 10, 25), new Date(2026, 11, 5))[0].stats
    // Expected: Nov 25–30 (6) + Dec 5 (1); Dec 1–4 were paused.
    expect(st).toMatchObject({ done: 4, expected: 7 })
    expect(() => t.svc.checkHabit(h.id, '2026-12-09', true)).toThrow(/future/)
  })

  it('one timer at a time, overlap is refused unless confirmed, totals never double count', () => {
    const t = setup()
    const g = t.svc.createGoal({ name: 'Guitar', category: 'Music' })
    t.svc.startTimer({ goalId: g.id })
    expect(() => t.svc.startTimer({ goalId: g.id })).toThrow(/already running/)
    t.setNow('2026-12-05T15:45:00')
    expect(t.svc.stopTimer()!.minutes).toBe(45)
    expect(() => t.svc.addTime({ goalId: g.id, start: '2026-12-05T15:20:00', minutes: 30 })).toThrow(/overlaps/)
    t.svc.addTime({ goalId: g.id, start: '2026-12-05T15:20:00', minutes: 30, allowOverlap: true })
    expect(t.svc.timeSummary(new Date(2026, 11, 5), new Date(2026, 11, 6)).total).toBe(50) // 15:00–15:50, the overlap counted once
    expect(t.svc.timeSummary(new Date(2026, 11, 5), new Date(2026, 11, 6)).byCategory[0]).toMatchObject({ category: 'Music', minutes: 50 })
    expect(() => t.svc.addTime({ goalId: g.id, start: '2026-12-06T10:00:00', minutes: 10 })).toThrow(/future/)
  })
})

describe('coach, approvals, reports and notifications', () => {
  function story(o: Parameters<typeof setup>[0] = {}) {
    const t = setup({ now: '2026-11-10T09:00:00', ...o })
    const g = t.svc.createGoal({ name: 'Run a 10K', category: 'sports', startDate: '2026-11-10', targetDate: '2026-12-10', priority: 'high' })
    const m = t.svc.addMilestone(g.id, { name: 'Run 5K non-stop', deadline: '2026-11-25' })
    t.svc.createTask({ goalId: g.id, milestoneId: m.id, title: 'Week 1 runs', dueAt: '2026-11-17' })
    t.svc.createTask({ goalId: g.id, milestoneId: m.id, title: 'Week 2 runs', dueAt: '2026-11-24' })
    t.svc.createTask({ goalId: g.id, title: 'Week 3 runs', dueAt: '2026-12-01' })
    t.svc.createTask({ goalId: g.id, title: 'Week 4 runs', dueAt: '2026-12-08' })
    t.setNow('2026-11-18T09:00:00')
    const first = t.svc.tasksOf(g.id)[0].id
    t.svc.updateTask(first, { completed: true })
    // The Tasks repo stamps completions with the real clock; pin it to the simulated day.
    t.repos.db.$raw.prepare('UPDATE tasks SET completed_at = ? WHERE id = ?').run(new Date('2026-11-18T09:00:00').toISOString(), first)
    t.setNow('2026-12-05T09:00:00')
    return { ...t, g, m }
  }

  it('measures stalls and risk, falls back to rules when the AI fails, and never applies changes without approval', async () => {
    const t = story({ complete: async () => Promise.reject(new Error('Groq rate limit')) })
    const f = await t.svc.findings()
    const kinds = f.map((x) => x.kind)
    expect(kinds).toEqual(expect.arrayContaining(['at_risk', 'stalled', 'repeated_slips']))
    expect(f.find((x) => x.kind === 'stalled')!.facts[0]).toMatch(/No measured progress on “Run a 10K” for 17 days/)
    const r = await t.svc.coach()
    expect(r.source).toBe('rules')
    expect(r.note).toMatch(/could not be reached/)
    expect(r.recommendations.every((x) => x.observed && x.action && x.basis === 'measured')).toBe(true)
    expect(t.svc.goal(t.g.id).targetDate).toBe('2026-12-10') // nothing changed by analysis
  })

  it('accepts only valid AI proposals; approval applies with before/after checks; rejection is recorded', async () => {
    const t = story({ complete: async () => JSON.stringify([
      { title: 'Move the race date', goalId: 1, observed: 'F0', why: 'pace', data: ['1 of 4 runs done'], action: 'Extend by two weeks', benefit: 'realistic', confidence: 'medium', basis: 'estimate', change: { type: 'deadline', goalId: 1, after: '2026-12-24' } },
      { title: 'Bad proposal', goalId: 99, observed: 'x', why: 'y', action: 'z', benefit: 'w', basis: 'measured', change: { type: 'priority', goalId: 99, after: 'critical' } },
      { title: 'Delete everything', goalId: 1, observed: 'x', why: 'y', action: 'z', benefit: 'w', basis: 'measured', change: { type: 'delete', goalId: 1 } }
    ]) })
    const r = await t.svc.coach()
    expect(r.source).toBe('ai')
    const [move, bad, del] = r.recommendations.slice().reverse()
    expect(move.change).toEqual({ type: 'deadline', goalId: 1, before: '2026-12-10', after: '2026-12-24' })
    expect(bad.change).toBeNull()
    expect(bad.goalId).toBeNull()
    expect(del.change).toBeNull()
    // A stale proposal is refused if the value changed since.
    t.svc.updateGoal(1, { targetDate: '2026-12-12' })
    await expect(t.svc.decide(move.id, 'approve')).rejects.toThrow(/changed since this was proposed/)
    const r2 = await t.svc.coach()
    const move2 = r2.recommendations.find((x) => x.change?.type === 'deadline')!
    expect((await t.svc.decide(move2.id, 'approve')).status).toBe('applied')
    expect(t.svc.goal(1).targetDate).toBe('2026-12-24')
    const audit = t.repos.db.$raw.prepare(`SELECT detail FROM perf_events WHERE kind = 'updated' AND entity = 'goal' ORDER BY id DESC LIMIT 1`).get() as { detail: string }
    expect(JSON.parse(audit.detail)).toMatchObject({ by: 'jarvis-approved', changes: { target_date: { before: '2026-12-12', after: '2026-12-24' } } })
    expect((await t.svc.decide(r2.recommendations.find((x) => x.id !== move2.id)!.id, 'reject')).status).toBe('rejected')
  })

  it('the Brain’s proposals wait for approval', async () => {
    const t = story()
    const ctx = { performance: t.svc, emit: () => undefined } as never
    const propose = performanceTools.find((x) => x.name === 'performance_propose')!
    const out = String(await propose.run({ goalId: t.g.id, change: 'priority', priority: 'critical', reason: 'deadline close' }, ctx))
    expect(out).toMatch(/Nothing changes until the user approves/)
    expect(t.svc.goal(t.g.id).priority).toBe('high')
    expect(t.svc.recommendations()[0].change).toEqual({ type: 'priority', goalId: t.g.id, before: 'high', after: 'critical' })
  })

  it('reports come from stored data, once per period', async () => {
    const t = story()
    t.setNow('2026-12-07T09:00:00') // a Monday: last week is Nov 30 – Dec 6
    // Created after the period with progress already entered: must not count as last week's progress.
    t.svc.updateGoal(t.svc.createGoal({ name: 'New today', progressMode: 'manual' }).id, { manualProgress: 50 })
    t.svc.refresh()
    const a = await t.svc.generateReport('weekly')
    expect(a.data.goalsProgressed).toEqual([])
    expect(a).toMatchObject({ periodStart: '2026-11-30', periodEnd: '2026-12-06' })
    expect(a.data.timezone).toBe('America/Toronto')
    expect(a.data.tasksDue).toBe(1)
    expect(a.data.onTimeRate).toBe(0)
    expect(a.data.goalsStalled.map((g) => g.name)).toEqual(['Run a 10K'])
    expect(a.summary).toMatch(/^Week of 2026-11-30 – 2026-12-06: 0 task\(s\) completed, 0 min logged/)
    expect(a.summary).not.toMatch(/\.\./)
    const b = await t.svc.generateReport('weekly')
    expect(b.id).toBe(a.id)
    expect(t.svc.reports()).toHaveLength(1)
    const m = await t.svc.generateReport('monthly')
    expect(m).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-30' })
    expect(m.data.tasksCompleted).toBe(1)
  })

  it('notifications are relevant, deduplicated and capped per day', async () => {
    const t = story()
    const sent = await t.svc.dailyCheck()
    expect(sent.length).toBe(3) // capped at 3 a day
    expect(sent.join(' ')).toMatch(/Milestone overdue|Goal at risk|Deadline/)
    expect(await t.svc.dailyCheck()).toEqual([])
  })

  it('uses the calendar for free time and conflicts, and creates a block once, only when approved', async () => {
    const t = story({ events: [{ id: 'e1', title: 'School', start: '2026-12-05T09:00:00', end: '2026-12-05T17:00:00', allDay: false, location: null, calendar: 'Home', notes: null }] })
    const slots = await t.svc.freeSlots(1)
    expect(slots[0]).toMatchObject({ start: new Date('2026-12-05T17:00:00').toISOString(), minutes: 240 })
    const rec = t.svc.proposeBlock(t.g.id, '2026-12-05T18:00:00', 60)
    expect(t.created).toEqual([])
    await t.svc.decide(rec.id, 'approve')
    expect(t.created).toEqual([{ title: 'Focus: Run a 10K', start: new Date('2026-12-05T18:00:00').toISOString() }])
    const again = t.svc.proposeBlock(t.g.id, '2026-12-05T18:00:00', 60)
    await expect(t.svc.decide(again.id, 'approve')).rejects.toThrow(/already exists/)
    expect(t.created).toHaveLength(1)
    // Without a calendar connection the coach says so instead of inventing conflicts.
    const noCal = story()
    expect((await noCal.svc.coach()).note).toMatch(/Calendar not connected/)
  })
})

describe('routing', () => {
  it('goal, habit, coaching and report requests reach the performance tools', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    for (const q of ['how are my goals going?', 'start a timer for guitar practice', 'did I do my habits this week', 'give me my weekly performance report', 'what should I focus on today to hit my goals'])
      expect(routeGroups(q, 'standby').has('performance'), q).toBe(true)
  })
})
