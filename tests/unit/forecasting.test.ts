// PREDICTIVE PERFORMANCE INTELLIGENCE — the deterministic engine, checked against hand-calculated values:
// remaining effort (never inferred from %), estimate-bias learning with a conservative prior, capacity
// from availability − calendar − habits, the shared day-by-day schedule, dependencies, statuses,
// probability only with enough data, what-if on copies, and forecast stability.
import { describe, expect, it } from 'vitest'
import { applyScenario, computeForecast, estimateModel, meaningfulChange, normalCdf, remainingEffort, simulate, type FcGoal, type FcTask, type ForecastInput } from '../../src/shared/forecasting'

const T = (id: number, p: Partial<FcTask> = {}): FcTask => ({ id, title: `t${id}`, estimateMin: 60, originalEstimateMin: null, actualMin: 0, done: false, parentTaskId: null, milestoneId: null, ...p })
const G = (id: number, p: Partial<FcGoal> = {}): FcGoal => ({ id, name: `Goal ${id}`, priority: 'medium', status: 'active', startDate: '2026-12-01', targetDate: '2026-12-31', progress: 0, estimateMin: null, originalEstimateMin: null, actualMin: 0, milestones: [], tasks: [], waitsFor: [], history: [], ...p })
const input = (goals: FcGoal[], p: Partial<ForecastInput> = {}): ForecastInput => ({
  today: '2026-12-07', // a Monday
  goals,
  history: { ratios: [], dateRatios: [], taskMinutes: [], utilization: null, trackedDays: 0 },
  weekly: [2, 2, 2, 2, 2, 2, 2],
  windowH: 12,
  calendarBusy: {},
  calendarKnownUntil: null,
  habitH: [0, 0, 0, 0, 0, 0, 0],
  ...p
})

describe('remaining effort', () => {
  it('comes from remaining estimates (not from the progress %), corrected by history', () => {
    // 50% "progress" (manual) says nothing about the work left: only the open estimates count.
    const g = G(1, { progress: 50, tasks: [T(1, { estimateMin: 120, done: true }), T(2, { estimateMin: 60 }), T(3, { estimateMin: 240, actualMin: 60 })] })
    const e = remainingEffort(g, 1, null)
    expect(e.rawRemainingMin).toBe(60 + 180)
    expect(remainingEffort(g, 1.5, null).remainingMin).toBe(90 + 300) // 60×1.5 + (240×1.5 − 60)
    expect(e.originalMin).toBe(420)
  })
  it('uses subtasks instead of their parent, keeps 15% when time ran over, fills unestimated items', () => {
    const g = G(1, { tasks: [T(1, { estimateMin: 600 }), T(2, { parentTaskId: 1, estimateMin: 30 }), T(3, { parentTaskId: 1, estimateMin: 30, actualMin: 90 }), T(4, { estimateMin: null })] })
    const e = remainingEffort(g, 1, null)
    // leaves: #2 (30), #3 (overrun → 15% of 30 = 4.5), #4 filled with this goal's average estimate (30).
    expect(e).toMatchObject({ rawRemainingMin: 30 + 4.5 + 30, overrun: true, estimatedItems: 2, unestimatedItems: 1, basis: 'tasks' })
    expect(remainingEffort(g, 1, 45).rawRemainingMin).toBe(30 + 4.5 + 45) // your median task time when known
  })
  it('falls back to the goal estimate minus time logged, and to nothing when there is no estimate at all', () => {
    expect(remainingEffort(G(1, { estimateMin: 600, actualMin: 240 }), 1, null)).toMatchObject({ rawRemainingMin: 360, basis: 'goal' })
    expect(Number.isNaN(remainingEffort(G(1), 1, null).remainingMin)).toBe(true)
  })
})

describe('estimate learning', () => {
  it('starts from a conservative +20% and moves toward measured history as it grows', () => {
    expect(estimateModel([]).bias).toBeCloseTo(1.2)
    expect(estimateModel([2, 2, 2, 2, 2]).bias).toBeCloseTo(Math.exp((5 * Math.log(2) + 5 * Math.log(1.2)) / 10))
    expect(estimateModel(Array(95).fill(1)).bias).toBeLessThan(1.01)
    expect(normalCdf(0)).toBeCloseTo(0.5, 6)
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3)
  })
})

describe('forecast', () => {
  it('schedules remaining hours against capacity and labels ahead / on track / behind', () => {
    // 10 h estimated → 12 h with the +20% prior; 2 h/day → done on day 6 (Mon 7 … Sat 12).
    const g = G(1, { tasks: [T(1, { estimateMin: 600 })], targetDate: '2026-12-20' })
    const r = computeForecast(input([g]))
    expect(r.goals[0]).toMatchObject({ method: 'effort', predicted: '2026-12-12', diffDays: -8, status: 'ahead', calendarDaysRemaining: 5, requiredWeeklyH: 6, allocatedWeeklyH: 14, probability: null, confidence: 'low' })
    expect(r.goals[0].effort).toMatchObject({ remainingMin: 720, rawRemainingMin: 600 })
    expect(computeForecast(input([{ ...g, targetDate: '2026-12-13' }])).goals[0].status).toBe('on_track')
    expect(computeForecast(input([{ ...g, targetDate: '2026-12-10' }])).goals[0]).toMatchObject({ status: 'behind', diffDays: 2 })
    expect(computeForecast(input([{ ...g, targetDate: '2026-12-01' }])).goals[0].status).toBe('behind') // target passed
    // Deterministic: same inputs, same output.
    expect(computeForecast(input([g]))).toEqual(r)
  })

  it('separates working hours from calendar time: calendar commitments and habits shrink capacity', () => {
    const g = G(1, { tasks: [T(1, { estimateMin: 300 })] }) // 6 h after correction
    const busy = computeForecast(input([g], { windowH: 4, calendarBusy: { '2026-12-07': 3, '2026-12-08': 3 }, calendarKnownUntil: '2026-12-20' }))
    // Mon 1 h, Tue 1 h, Wed 2, Thu 2 → done Thursday.
    expect(busy.goals[0].predicted).toBe('2026-12-10')
    expect(busy.workload).toMatchObject({ calendarH: 6, capacityH: 12 }) // 5 free days × 2 h + 2 busy days × 1 h
    const habits = computeForecast(input([g], { windowH: 3, habitH: [1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5] }))
    expect(habits.goals[0].predicted).toBe('2026-12-10') // 1.5 h/day of room → 4 days
    expect(habits.goals[0].effort.remainingMin).toBe(360) // effort unchanged; only the calendar time grows
    expect(computeForecast(input([g])).dataQuality.join(' ')).toMatch(/Calendar not connected/)
  })

  it('uses measured utilization: planned hours you do not actually work do not count', () => {
    const g = G(1, { tasks: [T(1, { estimateMin: 600 })] })
    const r = computeForecast(input([g], { history: { ratios: [], dateRatios: [], taskMinutes: [], utilization: 0.5, trackedDays: 14 } }))
    expect(r.goals[0].predicted).toBe('2026-12-18') // 1 h/day → 12 days
    expect(r.goals[0].factors.some((f) => f.kind === 'measured' && /50% of the hours you planned/.test(f.text))).toBe(true)
  })

  it('shares capacity by priority and urgency, and a goal never finishes before what it waits for', () => {
    const a = G(1, { name: 'A', priority: 'critical', tasks: [T(1, { estimateMin: 500 })], targetDate: '2027-03-01' })
    const b = G(2, { name: 'B', priority: 'low', tasks: [T(2, { estimateMin: 50 })], targetDate: '2027-03-01', waitsFor: [{ goalId: 1, name: 'A' }] })
    const r = computeForecast(input([a, b]))
    const [fa, fb] = r.goals
    expect(fa.allocatedWeeklyH).toBeGreaterThan(fb.allocatedWeeklyH!)
    expect(fb.predicted! >= fa.predicted!).toBe(true)
    expect(fb.factors.some((f) => /Waits for “A”/.test(f.text))).toBe(true)
  })

  it('shows a probability only with enough history, clamped and rounded, with confidence', () => {
    const g = G(1, { tasks: [T(1, { estimateMin: 600 })], targetDate: '2026-12-31' })
    const few = computeForecast(input([g], { history: { ratios: [1, 1], dateRatios: [], taskMinutes: [], utilization: 1, trackedDays: 20 } })).goals[0]
    expect(few.probability).toBeNull()
    expect(few.probabilityNote).toMatch(/3 more completed task/)
    const hist = { ratios: Array(12).fill(1), dateRatios: [], taskMinutes: [], utilization: 1, trackedDays: 20 }
    const easy = computeForecast(input([g], { history: hist })).goals[0]
    expect(easy.probability).toBe(0.95) // plenty of time — but never shown as certain
    expect(easy.confidence).toBe('medium')
    const tight = computeForecast(input([{ ...g, targetDate: '2026-12-10' }], { history: hist })).goals[0]
    expect(tight.probability).toBeLessThan(0.5)
    expect(tight.probability! * 20).toBeCloseTo(Math.round(tight.probability! * 20)) // rounded to 5%
    expect(tight.probability).toBeGreaterThanOrEqual(0.05)
    // Missing estimates lower it and can withhold it.
    const sparse = computeForecast(input([{ ...g, tasks: [T(1, { estimateMin: 600 }), T(2, { estimateMin: null }), T(3, { estimateMin: null })] }], { history: hist })).goals[0]
    expect(sparse.probability).toBeNull()
    expect(sparse.probabilityNote).toMatch(/estimates on at least 70%/)
  })

  it('falls back to the progress trend (labelled) when nothing is estimated, and reports workload overload', () => {
    const hist = [{ at: new Date('2026-11-23T12:00:00').toISOString(), progress: 10, source: '' }, { at: new Date('2026-12-07T12:00:00').toISOString(), progress: 30, source: '' }]
    const r = computeForecast(input([G(1, { progress: 30, history: hist })]))
    expect(r.goals[0]).toMatchObject({ method: 'velocity', predicted: '2027-01-25', status: 'behind', confidence: 'low' }) // 10%/week, 70% to go
    expect(r.goals[0].factors[0].kind).toBe('assumption')
    const heavy = computeForecast(input([G(1, { tasks: [T(1, { estimateMin: 3000 })], targetDate: '2026-12-13' })]))
    expect(heavy.workload.overloaded).toBe(true)
    expect(heavy.workload.note).toMatch(/Overloaded/)
  })
})

describe('what-if', () => {
  it('simulates on a copy: more hours, pausing, deadlines, completing tasks, new estimates', () => {
    const a = G(1, { name: 'Exam', priority: 'high', tasks: [T(1, { estimateMin: 1200 }), T(2, { estimateMin: 600 })], targetDate: '2026-12-20' })
    const b = G(2, { name: 'Guitar', priority: 'medium', tasks: [T(3, { estimateMin: 1200 })], targetDate: '2027-01-31' })
    const c = G(3, { name: 'Recital', tasks: [T(4, { estimateMin: 60 })], waitsFor: [{ goalId: 2, name: 'Guitar' }], targetDate: '2027-02-28' })
    const inp = input([a, b, c])
    const frozen = JSON.stringify(inp)
    const more = simulate(inp, [{ type: 'weeklyHours', deltaH: 14 }])
    expect(JSON.stringify(inp)).toBe(frozen) // the real inputs are untouched
    const exam = more.goals.find((g) => g.name === 'Exam')!
    expect(exam.after.predicted! < exam.before.predicted!).toBe(true)
    expect(more.workload.after.capacityH).toBe(more.workload.before.capacityH + 14)
    const pause = simulate(inp, [{ type: 'pause', goalId: 2 }])
    expect(pause.goals.find((g) => g.name === 'Guitar')!.after.status).toBe('paused')
    expect(pause.goals.find((g) => g.name === 'Exam')!.after.predicted! < pause.goals.find((g) => g.name === 'Exam')!.before.predicted!).toBe(true)
    expect(pause.goals.find((g) => g.name === 'Recital')!.dependent).toBe(true)
    expect(simulate(inp, [{ type: 'deadline', goalId: 1, date: '2027-01-15' }]).goals[0].after.requiredWeeklyH! < simulate(inp, []).goals[0].before.requiredWeeklyH!).toBe(true)
    expect(simulate(inp, [{ type: 'complete', taskIds: [1] }]).goals[0].after.predicted! < exam.before.predicted!).toBe(true)
    expect(applyScenario(inp, [{ type: 'estimate', taskId: 2, minutes: 60 }]).goals[0].tasks[1].estimateMin).toBe(60)
    expect(inp.goals[0].tasks[1].estimateMin).toBe(600)
    expect(() => simulate(inp, [{ type: 'pause', goalId: 99 }])).toThrow(/no goal #99/)
  })
})

describe('stability', () => {
  it('only republishes on meaningful change (or weekly), and always when the target moves', () => {
    const prev = { predicted: '2027-03-01', probability: 0.6, status: 'on_track', target: '2027-03-15', at: '2026-12-05T10:00:00Z' }
    const next = { predicted: '2027-03-02', probability: 0.62, status: 'on_track' as const, calendarDaysRemaining: 84, target: '2027-03-15' }
    expect(meaningfulChange(prev, next, '2026-12-07')).toBe(false)
    expect(meaningfulChange(prev, { ...next, predicted: '2027-03-12' }, '2026-12-07')).toBe(true) // ≥ 10% of 84 days
    expect(meaningfulChange(prev, { ...next, probability: 0.45 }, '2026-12-07')).toBe(true)
    expect(meaningfulChange(prev, { ...next, status: 'behind' }, '2026-12-07')).toBe(true)
    expect(meaningfulChange(prev, { ...next, target: '2027-04-01' }, '2026-12-07')).toBe(true)
    expect(meaningfulChange(prev, next, '2026-12-13')).toBe(true)
  })
})

// ---------------------------------------------------------------- the service, on a real database

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRepos } from '../../src/main/db'
import { PerformanceService } from '../../src/main/performance/service'
import { performanceTools } from '../../src/main/tools/performance'
import type { CalendarEvent } from '../../src/shared/types'

function svc(o: { now?: string; events?: CalendarEvent[] | 'fail'; complete?: (p: { prompt: string }) => Promise<string> } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-fc-')), 'f.db'))
  let clock = new Date(o.now ?? '2026-12-07T10:00:00')
  const created: string[] = []
  const prompts: string[] = []
  const s = new PerformanceService({
    repos,
    settings: () => repos.settings.get().performance,
    emit: () => undefined,
    log: () => undefined,
    now: () => clock,
    timezone: () => 'America/Toronto',
    complete: o.complete ? async (p) => (prompts.push(p.prompt), o.complete!(p)) : undefined,
    calendar: o.events
      ? () => ({
          events: async (a, b) => {
            if (o.events === 'fail') throw new Error('Calendar access was denied')
            return (o.events as CalendarEvent[]).filter((e) => new Date(e.end) > a && new Date(e.start) < b)
          },
          createEvent: async (e) => {
            created.push(e.title)
            return { id: 'x', title: e.title, start: e.start, end: e.end ?? e.start, allDay: false, location: null, calendar: 'Home', notes: null }
          }
        })
      : undefined
  })
  const count = (t: string) => (repos.db.$raw.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n
  return { repos, s, created, prompts, count, setNow: (d: string) => (clock = new Date(d)) }
}

describe('forecasting service', () => {
  it('keeps every estimate: originals are never overwritten, revisions are recorded', () => {
    const t = svc()
    const g = t.s.createGoal({ name: 'Thesis', targetDate: '2027-02-01', estimateMin: 6000 })
    t.s.updateGoal(g.id, { estimateMin: 9000 })
    expect(t.s.estimateHistory('goal', g.id).map((x) => [x.minutes, x.kind])).toEqual([[6000, 'original'], [9000, 'revised']])
    const k = t.s.createTask({ goalId: g.id, title: 'Literature review', estimateMin: 60 })
    t.s.updateTask(k.id, { estimateMin: 90 })
    t.s.updateTask(k.id, { estimateMin: 90 }) // same value: not a new revision
    expect(t.s.estimateHistory('task', k.id).map((x) => x.kind)).toEqual(['original', 'revised'])
    expect(t.s.tasksOf(g.id)[0]).toMatchObject({ estimateMin: 90, originalEstimateMin: 60 })
    // An estimate that existed before history was kept stays the original.
    const old = t.s.createTask({ goalId: g.id, title: 'Outline' })
    t.repos.db.$raw.prepare('UPDATE perf_task_links SET estimate_min = 45 WHERE task_id = ?').run(old.id)
    t.s.updateTask(old.id, { estimateMin: 120 })
    expect(t.s.estimateHistory('task', old.id).map((x) => [x.minutes, x.kind])).toEqual([[45, 'original'], [120, 'revised']])
    const m = t.s.addMilestone(g.id, { name: 'Draft', estimateMin: 600 })
    t.s.updateMilestone(m.id, { estimateMin: 800 })
    expect(t.s.estimateHistory('milestone', m.id)).toHaveLength(2)
    expect(t.s.accuracy().revisions).toBe(4)
  })

  it('learns from real outcomes: logged time on estimated tasks changes the forecast and unlocks a probability', () => {
    const t = svc()
    const g = t.s.createGoal({ name: 'Portfolio', startDate: '2026-11-01', targetDate: '2027-01-31', priority: 'high' })
    const fresh = () => t.s.forecastNow().goals.find((x) => x.goalId === g.id)!
    t.s.createTask({ goalId: g.id, title: 'Remaining work', estimateMin: 1200 })
    // 6 finished tasks, each estimated at 60 min and taking 90 (logged on separate days → time tracking).
    for (let i = 0; i < 6; i++) {
      const k = t.s.createTask({ goalId: g.id, title: `Done ${i}`, estimateMin: 60 })
      t.s.addTime({ taskId: k.id, goalId: g.id, start: `2026-11-${20 + i}T18:00:00`, minutes: 90 })
      t.s.updateTask(k.id, { completed: true })
    }
    for (let i = 0; i < 6; i++) t.s.addTime({ goalId: g.id, start: `2026-12-0${1 + i}T18:00:00`, minutes: 60 })
    const h = t.s.estimationHistory()
    expect(h.ratios).toEqual([1.5, 1.5, 1.5, 1.5, 1.5, 1.5])
    expect(h.trackedDays).toBe(12)
    expect(h.utilization).not.toBeNull()
    const f = fresh()
    expect(f.effort.rawRemainingMin).toBe(1200)
    expect(f.effort.remainingMin).toBeGreaterThan(1200 * 1.35) // pulled from +20% toward your measured +50%
    expect(f.probability).not.toBeNull()
    expect(f.confidence).toBe('low') // only 6 data points
    expect(f.factors.find((x) => x.kind === 'measured')!.text).toMatch(/6 estimated, completed task\(s\) took 1.5×/)
  })

  it('publishes forecasts only on meaningful change and logs them; the what-if never writes anything', () => {
    const t = svc()
    const g = t.s.createGoal({ name: 'Website', targetDate: '2027-03-31' })
    const k = t.s.createTask({ goalId: g.id, title: 'Build', estimateMin: 3000 })
    const a = t.s.forecastNow().goals[0]
    t.s.forecastNow()
    expect(t.s.forecastLog(g.id)).toHaveLength(1)
    t.s.createTask({ goalId: g.id, title: 'Favicon', estimateMin: 10 }) // a minor fluctuation
    const b = t.s.forecastNow().goals[0]
    expect(t.s.forecastLog(g.id)).toHaveLength(1)
    expect(b.predicted).toBe(a.predicted)
    t.s.updateTask(k.id, { estimateMin: 6000 }) // meaningful: the published forecast moves
    expect(t.s.forecastNow().goals[0].predicted! > a.predicted!).toBe(true)
    expect(t.s.forecastLog(g.id)).toHaveLength(2)

    const before = ['goals', 'tasks', 'perf_task_links', 'perf_forecasts', 'perf_estimates', 'perf_events'].map(t.count)
    const settings = JSON.stringify(t.repos.settings.get().performance)
    const goal = JSON.stringify(t.s.goal(g.id))
    const sim = t.s.simulate([{ type: 'weeklyHours', deltaH: 10 }, { type: 'deadline', goalId: g.id, date: '2027-01-15' }, { type: 'priority', goalId: g.id, priority: 'critical' }, { type: 'complete', taskIds: [k.id] }, { type: 'pause', goalId: g.id }])
    expect(sim.goals[0].after.status).toBe('paused')
    expect(['goals', 'tasks', 'perf_task_links', 'perf_forecasts', 'perf_estimates', 'perf_events'].map(t.count)).toEqual(before)
    expect(JSON.stringify(t.repos.settings.get().performance)).toBe(settings)
    expect(JSON.stringify(t.s.goal(g.id))).toBe(goal)
    expect(t.repos.tasks.get(k.id)!.completedAt).toBeNull()
    expect(() => t.s.simulate([])).toThrow(/at least one change/)
    expect(() => t.s.simulate([{ type: 'deadline', goalId: g.id, date: 'soon' }])).toThrow(/not a date/)
  })

  it('subtracts calendar commitments (overlaps merged), and says so when the calendar is missing or denied', async () => {
    const ev = (start: string, end: string): CalendarEvent => ({ id: start, title: 'x', start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay: false, location: null, calendar: 'Home', notes: null })
    const t = svc({ events: [ev('2026-12-08T09:00:00', '2026-12-08T17:00:00'), ev('2026-12-08T16:00:00', '2026-12-08T18:00:00'), ev('2026-12-08T22:00:00', '2026-12-08T23:00:00')] })
    t.s.createTask({ goalId: t.s.createGoal({ name: 'G' }).id, title: 'Work', estimateMin: 600 })
    const r = await t.s.forecasts({ refreshCalendar: true })
    expect(t.s.forecastInput().calendarBusy).toEqual({ '2026-12-08': 9 }) // 9–18 merged; 22–23 is outside 9–21
    expect(r.workload.calendarH).toBe(9)
    expect(r.dataQuality.join(' ')).not.toMatch(/Calendar not connected/)
    expect(t.created).toEqual([]) // forecasting never creates events
    for (const x of [svc(), svc({ events: 'fail' })]) {
      x.s.createTask({ goalId: x.s.createGoal({ name: 'G' }).id, title: 'Work', estimateMin: 600 })
      expect((await x.s.forecasts({ refreshCalendar: true })).dataQuality.join(' ')).toMatch(/Calendar not connected or not readable/)
    }
  })

  it('feeds the coach (predicted late → a deadline proposal that waits for approval), reports and notifications', async () => {
    const t = svc({ complete: async () => Promise.reject(new Error('offline')) })
    const g = t.s.createGoal({ name: 'Exam prep', targetDate: '2026-12-12', priority: 'high' })
    t.s.createTask({ goalId: g.id, title: 'Past papers', estimateMin: 3000 })
    const f = await t.s.findings()
    const late = f.find((x) => x.kind === 'predicted_late')!
    expect(late.facts[0]).toMatch(/Forecast \(calculated\): “Exam prep” is predicted to finish 20\d\d-\d\d-\d\d, \d+ day\(s\) after its target 2026-12-12/)
    expect(f.find((x) => x.kind === 'overload')!.facts[0]).toMatch(/deadlines need [\d.]+ h this week/)
    const rec = (await t.s.coach()).recommendations.find((x) => x.change?.type === 'deadline')!
    const predicted = t.s.forecastNow().goals[0].predicted!
    expect(rec.change).toEqual({ type: 'deadline', goalId: g.id, before: '2026-12-12', after: predicted })
    expect(t.s.goal(g.id).targetDate).toBe('2026-12-12') // nothing changed yet
    await t.s.decide(rec.id, 'approve')
    expect(t.s.goal(g.id).targetDate).toBe(predicted)
    // Reports carry the forecast as of generation.
    const g2 = t.s.createGoal({ name: 'Later', targetDate: '2026-12-10' })
    t.s.createTask({ goalId: g2.id, title: 'Lots', estimateMin: 6000 })
    const rep = await t.s.generateReport('weekly')
    // (The new goal also takes capacity from “Exam prep”, so both may now be late.)
    expect(rep.data.forecast).toMatchObject({ asOf: '2026-12-07', goals: expect.arrayContaining([expect.objectContaining({ name: 'Later', target: '2026-12-10', status: 'behind' })]) })
    expect(rep.summary).toMatch(/Forecast as of 2026-12-07 \(estimate\)/)
    // Notified once per published prediction (not every day).
    const n1 = await t.s.dailyCheck()
    expect(n1.join(' ')).toMatch(/Forecast: goal likely late/)
    t.setNow('2026-12-08T10:00:00')
    expect((await t.s.dailyCheck()).join(' ')).not.toMatch(/Forecast: goal likely late: “Later”/)
  })

  it('answers natural-language questions through tools that quote the engine, and explains without calculating', async () => {
    const t = svc({ complete: async (p) => `Explained: ${p.prompt.split('\n')[0]}` })
    const g = t.s.createGoal({ name: 'Novel', targetDate: '2027-06-30' })
    t.s.createTask({ goalId: g.id, title: 'Draft chapters', estimateMin: 6000 })
    const ctx = { performance: t.s, emit: () => undefined } as never
    const run = (name: string, args: unknown) => performanceTools.find((x) => x.name === name)!.run(args as never, ctx)
    const out = String(await run('performance_forecast', { goalId: g.id, include: 'forecast' }))
    expect(out).toMatch(/“Novel”: predicted 20\d\d-\d\d-\d\d vs target 2027-06-30/)
    expect(out).toMatch(/Not shown: needs/)
    expect(String(await run('performance_forecast', { include: 'workload' }))).toMatch(/Workload \(next 7 days\): planned 16 h/)
    const sim = String(await run('performance_simulate', { changes: [{ type: 'weeklyHours', deltaH: 7 }] }))
    expect(sim).toMatch(/^Simulation only — no goals, tasks or calendar events were changed/)
    expect(sim).toMatch(/“Novel”: 20\d\d-\d\d-\d\d → 20\d\d-\d\d-\d\d \(-\d+ days\)/)
    const ex = await t.s.explainForecast(g.id)
    expect(ex.source).toBe('ai')
    expect(t.prompts.at(-1)).toMatch(/Predicted: 20\d\d-\d\d-\d\d/)
    const off = svc({ complete: async () => Promise.reject(new Error('down')) })
    const g2 = off.s.createGoal({ name: 'X', targetDate: '2026-12-09' })
    off.s.createTask({ goalId: g2.id, title: 'Y', estimateMin: 3000 })
    expect(await off.s.explainForecast(g2.id)).toMatchObject({ source: 'rules', text: expect.stringMatching(/^Goal: X/) })
  })

  it('compares past forecasts with actual completion (accuracy), and leaves paused goals out of the schedule', () => {
    const t = svc({ now: '2026-11-01T10:00:00' })
    const g = t.s.createGoal({ name: 'Course', targetDate: '2026-12-31' })
    t.s.createTask({ goalId: g.id, title: 'Modules', estimateMin: 1500 })
    const first = t.s.forecastNow().goals[0].predicted!
    t.setNow('2026-12-01T10:00:00')
    t.s.setStatus(g.id, 'completed')
    const acc = t.s.accuracy().goals[0]
    expect(acc).toMatchObject({ name: 'Course', completed: '2026-12-01', lastPredicted: first })
    expect(acc.errorDays).toBe(Math.round((new Date('2026-12-01T12:00:00').getTime() - new Date(`${first}T12:00:00`).getTime()) / 86400000))
    expect(t.s.estimationHistory().dateRatios).toHaveLength(1)
    const a = t.s.createGoal({ name: 'A', targetDate: '2027-01-31', priority: 'high' })
    const b = t.s.createGoal({ name: 'B', targetDate: '2027-01-31' })
    t.s.createTask({ goalId: a.id, title: 'a', estimateMin: 1800 })
    t.s.createTask({ goalId: b.id, title: 'b', estimateMin: 1800 })
    const before = t.s.forecastNow().goals.find((x) => x.goalId === a.id)!.latest?.predicted ?? t.s.forecastNow().goals.find((x) => x.goalId === a.id)!.predicted!
    t.s.setStatus(b.id, 'paused')
    const after = t.s.forecastNow().goals
    expect(after.find((x) => x.goalId === b.id)).toMatchObject({ status: 'paused', predicted: null })
    const aNow = after.find((x) => x.goalId === a.id)!
    expect((aNow.latest?.predicted ?? aNow.predicted)! <= before).toBe(true)
  })

  it('uses your saved availability and reserves habit time', () => {
    const t = svc()
    t.s.createTask({ goalId: t.s.createGoal({ name: 'G' }).id, title: 'Work', estimateMin: 600 })
    expect(t.s.forecastInput().weekly).toEqual([3, 2, 2, 2, 2, 2, 3])
    t.s.addHabit({ name: 'Run', minutes: 60 })
    t.s.addHabit({ name: 'Piano', frequency: 'weekly', target: 7, minutes: 30 })
    expect(t.s.forecastInput().habitH).toEqual([1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5])
    t.repos.settings.update({ performance: { ...t.repos.settings.get().performance, weeklyHours: [0, 1, 1, 1, 1, 1, 0], workHours: { start: 9, end: 11 } } })
    // Window 2 h − 1.5 h habits = 0.5 h/day on weekdays → 12 h of work takes many weeks.
    const f = t.s.forecastNow()
    expect(f.workload).toMatchObject({ plannedH: 5, habitH: 10.5, capacityH: 2.5 })
    expect(f.goals[0].allocatedWeeklyH).toBeCloseTo(2.5, 0) // average over the schedule (the last week is partial)
  })

  it('routes forecasting questions to the performance tools', async () => {
    const { routeGroups } = await import('../../src/main/llm/toolRouter')
    for (const q of ['when will I finish my thesis?', 'will I make the deadline for the exam', 'what if I worked 5 more hours a week', 'am I overloaded this week', 'how accurate are my estimates', 'forecast for my goals'])
      expect(routeGroups(q, 'standby').has('performance'), q).toBe(true)
  })
})
