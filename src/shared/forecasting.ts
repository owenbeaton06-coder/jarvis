// PREDICTIVE PERFORMANCE INTELLIGENCE — the calculation engine. Pure and deterministic: the same inputs
// always give the same forecast, every number can be traced back to its inputs, and nothing here uses an
// LLM. The service gathers the inputs (estimates, logged time, history, calendar, availability); the UI
// and the AI coach only display or explain what this returns.
//
// Model, in short:
//  1. Remaining effort (working hours) per goal from the remaining task / milestone / goal estimates,
//     corrected by how long your estimated tasks really took (actual ÷ estimate). With little history
//     the correction is pulled toward a conservative prior (+20%), so a few lucky tasks can't make
//     forecasts optimistic. Progress percentage is NOT used to infer remaining work.
//  2. Daily capacity = the hours you plan for goals that weekday × how much of that plan you actually
//     used (from time tracking), limited by what's left of your work window after calendar commitments
//     and habit time.
//  3. A day-by-day schedule shares each day's capacity between active goals by priority and deadline
//     urgency (unused share flows to the others). A goal finishes when its remaining effort is covered,
//     and never before the goals it depends on.
//  4. Deadline probability (only with enough history): the real remaining effort is treated as
//     log-normal around the estimate, with the spread measured from your past estimate errors (widened
//     when the history is short or estimates are missing). P = chance the hours the schedule gives the
//     goal before its deadline cover it. Clamped to 5–95% and rounded to 5%: never a guarantee.
import { DAY, daysBetween, forecast as progressTrend, parseYmd, ymd, type GoalStatus, type Priority, type ProgressPoint } from './performance'

export const PRIORITY_WEIGHT: Record<Priority, number> = { low: 1, medium: 2, high: 3, critical: 4 }
/** Prior for the estimate correction when history is short: tasks take 20% longer than estimated. */
export const PRIOR_BIAS = 1.2
export const PRIOR_SIGMA = 0.5
/** How many observations the prior is worth. */
export const PRIOR_WEIGHT = 5
export const MIN_RATIOS_FOR_PROBABILITY = 5
export const MIN_TRACKED_DAYS = 10
export const HORIZON_DAYS = 3 * 365
const MIN_COVERAGE_FOR_PROBABILITY = 0.7

// ---------------------------------------------------------------- inputs

export interface FcTask {
  id: number
  title: string
  estimateMin: number | null
  originalEstimateMin: number | null
  actualMin: number
  done: boolean
  parentTaskId: number | null
  milestoneId: number | null
}
export interface FcMilestone {
  id: number
  name: string
  estimateMin: number | null
  originalEstimateMin: number | null
  done: boolean
  hasTasks: boolean
}
export interface FcGoal {
  id: number
  name: string
  priority: Priority
  status: GoalStatus
  startDate: string | null
  targetDate: string | null
  progress: number
  estimateMin: number | null
  originalEstimateMin: number | null
  /** Minutes logged on the goal (overlaps counted once). */
  actualMin: number
  milestones: FcMilestone[]
  tasks: FcTask[]
  /** Unfinished things in other goals this goal cannot finish before (mapped to their goal). */
  waitsFor: { goalId: number | null; name: string }[]
  history: ProgressPoint[]
}
export interface EstimationHistory {
  /** actual ÷ estimate for completed tasks that had an estimate and logged time. */
  ratios: number[]
  /** actual ÷ predicted calendar days for completed goals (forecast made ≥ 7 days before). */
  dateRatios: number[]
  /** Actual minutes of completed tasks with logged time (fills in unestimated tasks). */
  taskMinutes: number[]
  /** Hours logged ÷ hours planned over the last 28 days (null when time was tracked on too few days). */
  utilization: number | null
  trackedDays: number
}
export interface ForecastInput {
  /** Today in the user's timezone (YYYY-MM-DD). */
  today: string
  goals: FcGoal[]
  history: EstimationHistory
  /** Hours you plan to work on goals each weekday, Sunday first. */
  weekly: number[]
  /** Length of the daily work window (hours), e.g. 9:00–21:00 → 12. */
  windowH: number
  /** Busy calendar hours inside the work window, by date (only dates the calendar was read for). */
  calendarBusy: Record<string, number>
  /** Last date the calendar covers (null: calendar not connected / not read). */
  calendarKnownUntil: string | null
  /** Habit time by weekday (hours, Sunday first). */
  habitH: number[]
}

// ---------------------------------------------------------------- outputs

export type ForecastStatus = 'ahead' | 'on_track' | 'behind' | 'no_deadline' | 'unknown' | 'done' | 'paused'
export interface Factor {
  text: string
  effect: 'helps' | 'hurts' | 'neutral'
  /** measured = straight from your records; calculated = derived by this model; assumption = a default used for missing data. */
  kind: 'measured' | 'calculated' | 'assumption'
}
export interface GoalForecast {
  goalId: number
  name: string
  priority: Priority
  method: 'effort' | 'velocity' | 'none' | 'done' | 'paused'
  methodNote: string
  target: string | null
  predicted: string | null
  /** Calendar days from today to the predicted date. */
  calendarDaysRemaining: number | null
  /** Predicted − target, in days (positive = late). */
  diffDays: number | null
  status: ForecastStatus
  effort: {
    originalMin: number | null
    actualMin: number
    /** Remaining working minutes, corrected for your estimate accuracy. */
    remainingMin: number | null
    /** Remaining minutes as estimated, before correction. */
    rawRemainingMin: number | null
    estimatedItems: number
    unestimatedItems: number
    coverage: number | null
    basis: 'tasks' | 'goal' | null
    overrun: boolean
  }
  /** Working hours a week needed from now to finish by the target. */
  requiredWeeklyH: number | null
  /** Hours a week the schedule gives this goal (average while active). */
  allocatedWeeklyH: number | null
  probability: number | null
  probabilityNote: string
  confidence: 'low' | 'medium' | 'high' | null
  factors: Factor[]
  waitsFor: { goalId: number | null; name: string; predicted: string | null }[]
}
export interface ForecastResult {
  today: string
  goals: GoalForecast[]
  workload: {
    /** The next 7 days. */
    plannedH: number
    calendarH: number
    habitH: number
    capacityH: number
    requiredH: number
    allocatedH: number
    overloaded: boolean
    perGoal: { goalId: number; name: string; priority: Priority; requiredWeeklyH: number | null; allocatedWeeklyH: number | null; status: ForecastStatus }[]
    competing: { goalId: number; name: string; priority: Priority }[]
    note: string
  }
  model: {
    biasFactor: number
    sigma: number
    ratios: number
    utilization: number | null
    usedUtilization: number
    trackedDays: number
    dateRatio: number | null
    calendarKnownUntil: string | null
    unestimatedFill: number | null
  }
  dataQuality: string[]
}

// ---------------------------------------------------------------- math helpers

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
/** Standard normal CDF (Abramowitz & Stegun 7.1.26, |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2)
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2
}
const r1 = (x: number) => Math.round(x * 10) / 10
const addDays = (d: string, n: number) => ymd(new Date(parseYmd(d).getTime() + n * DAY))
const hm = (min: number) => (min >= 60 ? `${r1(min / 60)} h` : `${Math.round(min)} min`)

/** Estimate correction from history, shrunk toward the conservative prior when history is short. */
export function estimateModel(ratios: number[]): { mu: number; sigma: number; bias: number; n: number } {
  const logs = ratios.filter((r) => r > 0 && Number.isFinite(r)).map((r) => Math.log(r))
  const n = logs.length
  const mean = n ? logs.reduce((a, b) => a + b, 0) / n : 0
  const variance = n ? logs.reduce((a, b) => a + (b - mean) ** 2, 0) / n : 0
  const mu = (n * mean + PRIOR_WEIGHT * Math.log(PRIOR_BIAS)) / (n + PRIOR_WEIGHT)
  const sigma = Math.sqrt((n * variance + PRIOR_WEIGHT * PRIOR_SIGMA ** 2) / (n + PRIOR_WEIGHT))
  return { mu, sigma, bias: Math.exp(mu), n }
}

/** Planned, calendar, habit and usable goal hours for one date. */
export function dayCapacity(inp: ForecastInput, date: string, utilization: number): { baseH: number; calendarH: number; habitH: number; availableH: number } {
  const wd = parseYmd(date).getDay()
  const baseH = Math.max(0, inp.weekly[wd] ?? 0)
  const calendarH = inp.calendarBusy[date] ?? 0
  const habitH = inp.habitH[wd] ?? 0
  const room = Math.max(0, inp.windowH - calendarH - habitH)
  return { baseH, calendarH, habitH, availableH: Math.min(baseH * utilization, room) }
}

// ---------------------------------------------------------------- remaining effort

interface Effort {
  remainingMin: number
  rawRemainingMin: number
  originalMin: number | null
  estimatedItems: number
  unestimatedItems: number
  basis: 'tasks' | 'goal' | null
  overrun: boolean
  filledWith: string | null
}
export function remainingEffort(g: FcGoal, bias: number, unestimatedFill: number | null): Effort {
  const parents = new Set(g.tasks.map((t) => t.parentTaskId).filter((x): x is number => x !== null))
  const leaves = g.tasks.filter((t) => !parents.has(t.id))
  const items: { est: number | null; orig: number | null; actual: number; done: boolean }[] = [
    ...leaves.map((t) => ({ est: t.estimateMin, orig: t.originalEstimateMin ?? t.estimateMin, actual: t.actualMin, done: t.done })),
    ...g.milestones.filter((m) => !m.hasTasks).map((m) => ({ est: m.estimateMin, orig: m.originalEstimateMin ?? m.estimateMin, actual: 0, done: m.done }))
  ]
  const open = items.filter((i) => !i.done)
  const known = open.filter((i) => i.est !== null && i.est > 0)
  const unknown = open.filter((i) => !(i.est !== null && i.est > 0))
  const origKnown = items.filter((i) => i.orig !== null && i.orig > 0)
  const originalFromItems = origKnown.length ? origKnown.reduce((t, i) => t + i.orig!, 0) : null
  let raw = 0
  let rem = 0
  let overrun = false
  for (const i of known) {
    const left = i.est! - i.actual
    if (left <= 0) overrun = true
    raw += Math.max(left, i.est! * 0.15)
    rem += Math.max(i.est! * bias - i.actual, i.est! * bias * 0.15)
  }
  // Items without an estimate: your typical completed-task time, else this goal's average estimate.
  let filledWith: string | null = null
  if (unknown.length) {
    const avgHere = known.length ? known.reduce((t, i) => t + i.est!, 0) / known.length : null
    const fill = unestimatedFill ?? avgHere
    if (fill !== null) {
      filledWith = unestimatedFill !== null ? `your median completed-task time (${hm(unestimatedFill)})` : `this goal's average estimate (${hm(avgHere!)})`
      for (const i of unknown) {
        raw += Math.max(fill - i.actual, fill * 0.15)
        rem += Math.max(fill * bias - i.actual, fill * bias * 0.15)
      }
    }
  }
  const itemBased = known.length > 0 || (unknown.length > 0 && filledWith !== null) || (items.length > 0 && !open.length)
  if (itemBased) return { remainingMin: rem, rawRemainingMin: raw, originalMin: originalFromItems ?? g.originalEstimateMin ?? g.estimateMin, estimatedItems: known.length, unestimatedItems: filledWith ? unknown.length : 0, basis: 'tasks', overrun, filledWith }
  if (g.estimateMin && g.estimateMin > 0) {
    const left = g.estimateMin - g.actualMin
    return {
      remainingMin: Math.max(g.estimateMin * bias - g.actualMin, g.estimateMin * bias * 0.1),
      rawRemainingMin: Math.max(left, g.estimateMin * 0.1),
      originalMin: g.originalEstimateMin ?? g.estimateMin,
      estimatedItems: 1,
      unestimatedItems: unknown.length,
      basis: 'goal',
      overrun: left <= 0,
      filledWith: null
    }
  }
  return { remainingMin: NaN, rawRemainingMin: NaN, originalMin: originalFromItems, estimatedItems: 0, unestimatedItems: unknown.length, basis: null, overrun: false, filledWith: null }
}

// ---------------------------------------------------------------- the forecast

export function computeForecast(inp: ForecastInput): ForecastResult {
  const { today } = inp
  const est = estimateModel(inp.history.ratios)
  const utilization = inp.history.utilization
  const usedUtilization = utilization === null ? 1 : Math.min(1.5, Math.max(0.1, utilization))
  const fill = inp.history.taskMinutes.length >= 5 ? median(inp.history.taskMinutes) : null
  const dr = inp.history.dateRatios.length >= 3 ? median(inp.history.dateRatios)! : null
  // Calendar-day correction from past goal forecasts, shrunk toward 1 and bounded.
  const dateFactor = dr === null ? 1 : Math.min(2, Math.max(0.8, (inp.history.dateRatios.length * dr + 3) / (inp.history.dateRatios.length + 3)))
  const quality: string[] = []
  if (est.n < MIN_RATIOS_FOR_PROBABILITY) quality.push(`Only ${est.n} completed task(s) have both an estimate and logged time; ${MIN_RATIOS_FOR_PROBABILITY} are needed before deadline probabilities are shown. A +20% planning buffer is assumed meanwhile.`)
  if (utilization === null) quality.push(`Time was tracked on ${inp.history.trackedDays} of the last 28 days (${MIN_TRACKED_DAYS} needed): forecasts assume you use all the hours you planned.`)
  if (!inp.calendarKnownUntil) quality.push('Calendar not connected or not readable: calendar commitments are not subtracted from your capacity.')
  if (!inp.weekly.some((h) => h > 0)) quality.push('No weekly availability is set: nothing can be scheduled.')

  const live = (g: FcGoal) => g.status !== 'completed' && g.status !== 'archived' && g.status !== 'paused'
  const efforts = new Map<number, Effort>()
  for (const g of inp.goals) if (live(g)) efforts.set(g.id, remainingEffort(g, est.bias, fill))

  // ---- day-by-day schedule
  const remain = new Map<number, number>()
  for (const [id, e] of efforts) if (Number.isFinite(e.remainingMin) && e.remainingMin > 0.5) remain.set(id, e.remainingMin / 60)
  const ownFinish = new Map<number, string>()
  const allocated = new Map<number, number>()
  const allocatedByTarget = new Map<number, number>()
  const activeDays = new Map<number, number>()
  const goalById = new Map(inp.goals.map((g) => [g.id, g]))
  const week = { plannedH: 0, calendarH: 0, habitH: 0, capacityH: 0, allocatedH: 0 }
  for (let d = 0; d < 7; d++) {
    const cap = dayCapacity(inp, addDays(today, d), usedUtilization)
    week.plannedH += cap.baseH
    week.calendarH += cap.calendarH
    week.habitH += cap.habitH
    week.capacityH += cap.availableH
  }
  for (let d = 0; d < HORIZON_DAYS && remain.size; d++) {
    const date = addDays(today, d)
    const cap = dayCapacity(inp, date, usedUtilization)
    let left = cap.availableH
    let pool = [...remain.keys()].filter((id) => {
      const g = goalById.get(id)!
      return !g.startDate || g.startDate <= date
    })
    for (const id of pool) activeDays.set(id, (activeDays.get(id) ?? 0) + 1)
    while (left > 1e-9 && pool.length) {
      const w = pool.map((id) => {
        const g = goalById.get(id)!
        const daysLeft = g.targetDate ? daysBetween(parseYmd(date), parseYmd(g.targetDate)) : null
        const urgency = daysLeft === null ? 0.75 : daysLeft <= 0 ? 3 : 1 + 2 * Math.max(0, 1 - daysLeft / 42)
        return PRIORITY_WEIGHT[g.priority] * urgency
      })
      const total = w.reduce((a, b) => a + b, 0)
      const finishing = pool.filter((id, i) => (left * w[i]) / total >= remain.get(id)! - 1e-9)
      if (finishing.length) {
        for (const id of finishing) {
          const need = remain.get(id)!
          left -= need
          give(id, need, date)
          remain.delete(id)
          ownFinish.set(id, date)
        }
        pool = pool.filter((id) => !finishing.includes(id))
        continue
      }
      pool.forEach((id, i) => {
        const share = (left * w[i]) / total
        remain.set(id, remain.get(id)! - share)
        give(id, share, date)
      })
      left = 0
    }
  }
  function give(id: number, h: number, date: string) {
    allocated.set(id, (allocated.get(id) ?? 0) + h)
    const g = goalById.get(id)!
    if (g.targetDate && date <= g.targetDate) allocatedByTarget.set(id, (allocatedByTarget.get(id) ?? 0) + h)
    if (date < addDays(today, 7)) week.allocatedH += h
  }

  // ---- dependencies: never before the goals this one waits for
  const finish = new Map<number, string | null>()
  const resolving = new Set<number>()
  const resolve = (id: number): string | null => {
    if (finish.has(id)) return finish.get(id)!
    const g = goalById.get(id)
    if (!g || resolving.has(id)) return null
    resolving.add(id)
    const e = efforts.get(id)
    let f: string | null = ownFinish.get(id) ?? (e && Number.isFinite(e.remainingMin) && e.remainingMin <= 0.5 ? today : null)
    for (const w of g.waitsFor) {
      if (w.goalId === null || w.goalId === id) continue
      const dep = resolve(w.goalId)
      if (dep === null) continue
      if (f !== null && dep > f) f = dep
    }
    resolving.delete(id)
    finish.set(id, f)
    return f
  }

  const goals: GoalForecast[] = inp.goals.map((g) => {
    const base = { goalId: g.id, name: g.name, priority: g.priority, target: g.targetDate }
    const emptyEffort = { originalMin: g.originalEstimateMin ?? g.estimateMin, actualMin: g.actualMin, remainingMin: null, rawRemainingMin: null, estimatedItems: 0, unestimatedItems: 0, coverage: null, basis: null, overrun: false }
    if (g.status === 'completed' || g.status === 'archived')
      return { ...base, method: 'done', methodNote: 'Completed.', predicted: null, calendarDaysRemaining: null, diffDays: null, status: 'done', effort: { ...emptyEffort, remainingMin: 0 }, requiredWeeklyH: null, allocatedWeeklyH: null, probability: null, probabilityNote: '', confidence: null, factors: [], waitsFor: [] }
    if (g.status === 'paused')
      return { ...base, method: 'paused', methodNote: 'Paused: not scheduled and not forecast until resumed.', predicted: null, calendarDaysRemaining: null, diffDays: null, status: 'paused', effort: emptyEffort, requiredWeeklyH: null, allocatedWeeklyH: null, probability: null, probabilityNote: 'Paused.', confidence: null, factors: [], waitsFor: [] }
    const e = efforts.get(g.id)!
    const factors: Factor[] = []
    const waitsFor = g.waitsFor.map((w) => ({ ...w, predicted: w.goalId ? resolve(w.goalId) : null }))
    const daysToTarget = g.targetDate ? daysBetween(parseYmd(today), parseYmd(g.targetDate)) : null

    // ---- no estimates: fall back to the measured progress trend (clearly labelled)
    if (!Number.isFinite(e.remainingMin)) {
      const trend = progressTrend(g.history, g.progress, new Date(`${today}T12:00:00`))
      const predicted = trend.projected
      factors.push({ text: 'No effort estimates on this goal, its tasks or milestones: the date (if any) comes from the measured progress trend only.', effect: 'neutral', kind: 'assumption' })
      if (trend.ratePerWeek !== null) factors.push({ text: `Measured progress: ${trend.ratePerWeek}%/week over ${trend.basisDays} days.`, effect: trend.ratePerWeek > 0 ? 'helps' : 'hurts', kind: 'measured' })
      const diff = predicted && g.targetDate ? daysBetween(parseYmd(g.targetDate), parseYmd(predicted)) : null
      return {
        ...base,
        method: predicted ? 'velocity' : 'none',
        methodNote: predicted ? `Progress trend: ${trend.note}` : `No forecast: add effort estimates (or keep recording progress). ${trend.note}`,
        predicted,
        calendarDaysRemaining: predicted ? daysBetween(parseYmd(today), parseYmd(predicted)) : null,
        diffDays: diff,
        status: statusOf(g.targetDate, predicted, diff, daysToTarget),
        effort: { ...emptyEffort, unestimatedItems: e.unestimatedItems },
        requiredWeeklyH: null,
        allocatedWeeklyH: null,
        probability: null,
        probabilityNote: 'A probability needs effort estimates.',
        confidence: predicted ? 'low' : null,
        factors,
        waitsFor
      }
    }

    // ---- effort-based
    let predicted = resolve(g.id)
    let ownDays = predicted ? daysBetween(parseYmd(today), parseYmd(predicted)) : null
    if (predicted && dateFactor !== 1 && ownDays !== null && ownDays > 0) {
      ownDays = Math.ceil(ownDays * dateFactor)
      predicted = addDays(today, ownDays)
    }
    const coverage = e.estimatedItems + e.unestimatedItems ? e.estimatedItems / (e.estimatedItems + e.unestimatedItems) : null
    const remainingH = e.remainingMin / 60
    const weeksLeft = daysToTarget === null ? null : Math.max(1, daysToTarget + 1) / 7
    const requiredWeeklyH = weeksLeft === null ? null : r1(remainingH / weeksLeft)
    const act = activeDays.get(g.id) ?? 0
    const allocatedWeeklyH = act ? r1(((allocated.get(g.id) ?? 0) / act) * 7) : 0

    // factors (measured → calculated → assumptions)
    if (est.n >= 1) factors.push({ text: `Your ${est.n} estimated, completed task(s) took ${r1(Math.exp(est.n ? inp.history.ratios.map(Math.log).reduce((a, b) => a + b, 0) / est.n : 0))}× their estimates on average (geometric mean).`, effect: est.bias > 1.05 ? 'hurts' : est.bias < 0.95 ? 'helps' : 'neutral', kind: 'measured' })
    factors.push({ text: `Remaining estimates are multiplied by ${Math.round(est.bias * 100) / 100}× (your history${est.n < PRIOR_WEIGHT * 2 ? ', blended with a conservative +20% default because the history is short' : ''}).`, effect: est.bias > 1 ? 'hurts' : 'helps', kind: est.n ? 'calculated' : 'assumption' })
    if (utilization !== null) factors.push({ text: `In the last 28 days you logged ${Math.round(utilization * 100)}% of the hours you planned for goals.`, effect: utilization < 0.9 ? 'hurts' : 'helps', kind: 'measured' })
    else factors.push({ text: 'Not enough time tracking yet: assumes you use all the hours you planned.', effect: 'neutral', kind: 'assumption' })
    factors.push({ text: `The schedule gives it about ${allocatedWeeklyH} h/week (capacity shared by priority and deadline urgency${efforts.size > 1 ? ` with ${efforts.size - 1} other active goal(s)` : ''}).`, effect: 'neutral', kind: 'calculated' })
    if (requiredWeeklyH !== null && daysToTarget !== null && daysToTarget >= 0) factors.push({ text: `Needs ${requiredWeeklyH} h/week to finish by ${g.targetDate}.`, effect: allocatedWeeklyH >= requiredWeeklyH ? 'helps' : 'hurts', kind: 'calculated' })
    if (e.filledWith) factors.push({ text: `${e.unestimatedItems} remaining item(s) have no estimate; each is counted as ${e.filledWith}.`, effect: 'hurts', kind: 'assumption' })
    if (e.overrun) factors.push({ text: 'Logged time already exceeds part of the estimate: at least 15% of it is still counted as remaining.', effect: 'hurts', kind: 'measured' })
    if (e.basis === 'goal') factors.push({ text: 'Based on the goal-level estimate minus time logged (add task estimates for a sharper forecast).', effect: 'neutral', kind: 'calculated' })
    if (inp.calendarKnownUntil) {
      const calH = Object.entries(inp.calendarBusy).filter(([d]) => d >= today && d <= inp.calendarKnownUntil!).reduce((t, [, h]) => t + h, 0)
      if (calH > 0) factors.push({ text: `Calendar commitments take ${r1(calH)} h of your work window until ${inp.calendarKnownUntil}.`, effect: 'hurts', kind: 'measured' })
    }
    if (dateFactor !== 1) factors.push({ text: `Past goal forecasts were ${dateFactor > 1 ? `${Math.round((dateFactor - 1) * 100)}% optimistic` : `${Math.round((1 - dateFactor) * 100)}% pessimistic`}; the date is adjusted for that.`, effect: dateFactor > 1 ? 'hurts' : 'helps', kind: 'measured' })
    for (const w of waitsFor) factors.push({ text: `Waits for “${w.name}”${w.predicted ? ` (predicted ${w.predicted})` : ' (no forecast)'}.`, effect: w.predicted && g.targetDate && w.predicted > g.targetDate ? 'hurts' : 'neutral', kind: 'calculated' })

    const diff = predicted && g.targetDate ? daysBetween(parseYmd(g.targetDate), parseYmd(predicted)) : null
    const status = statusOf(g.targetDate, predicted, diff, daysToTarget)

    // ---- deadline probability (only with enough data)
    let probability: number | null = null
    let probabilityNote = ''
    const missing: string[] = []
    if (!g.targetDate) missing.push('a target date')
    if (est.n < MIN_RATIOS_FOR_PROBABILITY) missing.push(`${MIN_RATIOS_FOR_PROBABILITY - est.n} more completed task(s) with an estimate and logged time`)
    if (utilization === null) missing.push(`time tracked on at least ${MIN_TRACKED_DAYS} of the last 28 days`)
    if (coverage !== null && coverage < MIN_COVERAGE_FOR_PROBABILITY) missing.push(`estimates on at least ${MIN_COVERAGE_FOR_PROBABILITY * 100}% of remaining items`)
    const unforecastDep = waitsFor.find((w) => w.goalId !== null && !w.predicted)
    if (unforecastDep) missing.push(`a forecast for “${unforecastDep.name}”`)
    if (missing.length) probabilityNote = `Not shown: needs ${missing.join(', ')}.`
    else if (daysToTarget! < 0) {
      probability = 0
      probabilityNote = 'The target date has passed.'
    } else {
      const ownH = (allocatedByTarget.get(g.id) ?? 0) + (ownFinish.get(g.id) && ownFinish.get(g.id)! <= g.targetDate! && act ? ((allocated.get(g.id) ?? 0) / act) * daysBetween(parseYmd(ownFinish.get(g.id)!), parseYmd(g.targetDate!)) : 0)
      const rawH = e.rawRemainingMin / 60
      const sigmaEff = est.sigma * Math.sqrt(1 + 1 / Math.max(1, est.n)) * (1 + (1 - (coverage ?? 1)))
      let p = rawH <= 0 ? 0.95 : ownH <= 0 ? 0 : normalCdf((Math.log(ownH) - Math.log(rawH) - est.mu) / sigmaEff)
      // Waiting on another goal predicted after the deadline caps the chance.
      for (const w of waitsFor) if (w.predicted && w.predicted > g.targetDate!) p = Math.min(p, 0.25)
      probability = Math.round(Math.min(0.95, Math.max(0.05, p)) * 20) / 20
      probabilityNote = `Chance that the ${r1(ownH)} h the schedule gives this goal before ${g.targetDate} cover its remaining work (estimate ${r1(rawH)} h, typically ${r1(remainingH)} h after your history). Never a guarantee.`
    }
    const tracked = inp.history.trackedDays
    const confidence: 'low' | 'medium' | 'high' = est.n >= 20 && (coverage ?? 1) >= 0.9 && tracked >= 20 ? 'high' : est.n >= 10 && (coverage ?? 1) >= 0.8 && tracked >= MIN_TRACKED_DAYS ? 'medium' : 'low'

    return {
      ...base,
      method: 'effort',
      methodNote: predicted ? 'Remaining effort scheduled against your available hours.' : `Does not finish within ${HORIZON_DAYS / 365} years at the current capacity${waitsFor.some((w) => w.goalId !== null && !w.predicted) ? ', or waits for a goal without a forecast' : ''}.`,
      predicted,
      calendarDaysRemaining: predicted ? daysBetween(parseYmd(today), parseYmd(predicted)) : null,
      diffDays: diff,
      status,
      effort: { originalMin: e.originalMin, actualMin: g.actualMin, remainingMin: Math.round(e.remainingMin), rawRemainingMin: Math.round(e.rawRemainingMin), estimatedItems: e.estimatedItems, unestimatedItems: e.unestimatedItems, coverage: coverage === null ? null : Math.round(coverage * 100) / 100, basis: e.basis, overrun: e.overrun },
      requiredWeeklyH,
      allocatedWeeklyH,
      probability,
      probabilityNote,
      confidence,
      factors,
      waitsFor
    }
  })

  // ---- workload
  const perGoal = goals.filter((g) => g.method === 'effort').map((g) => ({ goalId: g.goalId, name: g.name, priority: g.priority, requiredWeeklyH: g.requiredWeeklyH, allocatedWeeklyH: g.allocatedWeeklyH, status: g.status }))
  const requiredH = r1(perGoal.reduce((t, g) => t + (g.requiredWeeklyH ?? 0), 0))
  const competing = goals.filter((g) => g.status === 'behind' && (g.priority === 'high' || g.priority === 'critical')).map((g) => ({ goalId: g.goalId, name: g.name, priority: g.priority }))
  const capacityH = r1(week.capacityH)
  const overloaded = requiredH > capacityH + 0.05
  const noTarget = goals.filter((g) => g.method === 'effort' && !g.target).length
  return {
    today,
    goals,
    workload: {
      plannedH: r1(week.plannedH),
      calendarH: r1(week.calendarH),
      habitH: r1(week.habitH),
      capacityH,
      requiredH,
      allocatedH: r1(week.allocatedH),
      overloaded,
      perGoal,
      competing,
      note: `${overloaded ? `Overloaded: deadlines need ${requiredH} h this week but ${capacityH} h are available.` : `Deadlines need ${requiredH} h/week; ${capacityH} h are available in the next 7 days.`}${noTarget ? ` ${noTarget} goal(s) without a target date use spare capacity and are not counted as required.` : ''}`
    },
    model: { biasFactor: Math.round(est.bias * 100) / 100, sigma: Math.round(est.sigma * 100) / 100, ratios: est.n, utilization: utilization === null ? null : Math.round(utilization * 100) / 100, usedUtilization: Math.round(usedUtilization * 100) / 100, trackedDays: inp.history.trackedDays, dateRatio: dr === null ? null : Math.round(dateFactor * 100) / 100, calendarKnownUntil: inp.calendarKnownUntil, unestimatedFill: fill },
    dataQuality: quality
  }
}

function statusOf(target: string | null, predicted: string | null, diff: number | null, daysToTarget: number | null): ForecastStatus {
  if (!target) return predicted ? 'no_deadline' : 'unknown'
  if (daysToTarget !== null && daysToTarget < 0) return 'behind'
  if (!predicted || diff === null) return 'unknown'
  if (diff > 0) return 'behind'
  return diff <= -Math.max(3, Math.round((daysToTarget ?? 0) * 0.1)) ? 'ahead' : 'on_track'
}

// ---------------------------------------------------------------- what-if

export type ScenarioChange =
  | { type: 'weeklyHours'; deltaH: number }
  | { type: 'deadline'; goalId: number; date: string | null }
  | { type: 'pause'; goalId: number }
  | { type: 'priority'; goalId: number; priority: Priority }
  | { type: 'complete'; taskIds: number[] }
  | { type: 'estimate'; taskId: number; minutes: number }

/** A modified copy of the inputs. Never touches records. */
export function applyScenario(inp: ForecastInput, changes: ScenarioChange[]): ForecastInput {
  const next: ForecastInput = structuredClone(inp)
  for (const c of changes) {
    if (c.type === 'weeklyHours') {
      const total = next.weekly.reduce((a, b) => a + b, 0)
      const target = Math.max(0, total + c.deltaH)
      next.weekly = total > 0 ? next.weekly.map((h) => (h / total) * target) : next.weekly.map(() => target / 7)
      continue
    }
    if (c.type === 'complete' || c.type === 'estimate') {
      for (const g of next.goals)
        for (const t of g.tasks) {
          if (c.type === 'complete' && c.taskIds.includes(t.id)) t.done = true
          if (c.type === 'estimate' && t.id === c.taskId) t.estimateMin = Math.max(0, c.minutes)
        }
      continue
    }
    const g = next.goals.find((x) => x.id === c.goalId)
    if (!g) throw new Error(`There is no goal #${c.goalId} to simulate.`)
    if (c.type === 'deadline') g.targetDate = c.date
    if (c.type === 'pause') g.status = 'paused'
    if (c.type === 'priority') g.priority = c.priority
  }
  return next
}

export interface Simulation {
  changes: ScenarioChange[]
  baseline: ForecastResult
  scenario: ForecastResult
  goals: { goalId: number; name: string; before: Pick<GoalForecast, 'predicted' | 'status' | 'probability' | 'requiredWeeklyH' | 'allocatedWeeklyH'>; after: Pick<GoalForecast, 'predicted' | 'status' | 'probability' | 'requiredWeeklyH' | 'allocatedWeeklyH'>; shiftDays: number | null; dependent: boolean }[]
  workload: { before: { requiredH: number; capacityH: number; overloaded: boolean }; after: { requiredH: number; capacityH: number; overloaded: boolean } }
}
export function simulate(inp: ForecastInput, changes: ScenarioChange[]): Simulation {
  const baseline = computeForecast(inp)
  const scenario = computeForecast(applyScenario(inp, changes))
  const touched = new Set<number>()
  for (const c of changes) if ('goalId' in c) touched.add(c.goalId)
  for (const c of changes) if (c.type === 'complete' || c.type === 'estimate') for (const g of inp.goals) if (g.tasks.some((t) => (c.type === 'complete' ? c.taskIds.includes(t.id) : t.id === c.taskId))) touched.add(g.id)
  const pick = (g: GoalForecast) => ({ predicted: g.predicted, status: g.status, probability: g.probability, requiredWeeklyH: g.requiredWeeklyH, allocatedWeeklyH: g.allocatedWeeklyH })
  return {
    changes,
    baseline,
    scenario,
    goals: baseline.goals.map((b) => {
      const a = scenario.goals.find((x) => x.goalId === b.goalId)!
      const g = inp.goals.find((x) => x.id === b.goalId)!
      return { goalId: b.goalId, name: b.name, before: pick(b), after: pick(a), shiftDays: b.predicted && a.predicted ? daysBetween(parseYmd(b.predicted), parseYmd(a.predicted)) : null, dependent: g.waitsFor.some((w) => w.goalId !== null && touched.has(w.goalId)) }
    }),
    workload: { before: { requiredH: baseline.workload.requiredH, capacityH: baseline.workload.capacityH, overloaded: baseline.workload.overloaded }, after: { requiredH: scenario.workload.requiredH, capacityH: scenario.workload.capacityH, overloaded: scenario.workload.overloaded } }
  }
}

/** A forecast as served: the published values (changed only on meaningful new data) plus the latest calculation. */
export type ServedGoalForecast = GoalForecast & { publishedAt: string | null; latest: { predicted: string | null; probability: number | null; status: ForecastStatus } | null }
export type ServedForecast = Omit<ForecastResult, 'goals'> & { goals: ServedGoalForecast[] }

/** Whether a newly calculated forecast differs enough from the published one to replace it. */
export function meaningfulChange(prev: { predicted: string | null; probability: number | null; status: string; target: string | null; at: string } | null, next: Pick<GoalForecast, 'predicted' | 'probability' | 'status' | 'calendarDaysRemaining' | 'target'>, today: string): boolean {
  if (!prev) return true
  if (prev.target !== next.target) return true
  if (prev.status !== next.status) return true
  if ((prev.predicted === null) !== (next.predicted === null)) return true
  if (prev.predicted && next.predicted) {
    const shift = Math.abs(daysBetween(parseYmd(prev.predicted), parseYmd(next.predicted)))
    if (shift >= Math.max(2, Math.round((next.calendarDaysRemaining ?? 0) * 0.1))) return true
  }
  if ((prev.probability === null) !== (next.probability === null)) return true
  if (prev.probability !== null && next.probability !== null && Math.abs(prev.probability - next.probability) >= 0.1) return true
  // A weekly refresh even without big moves, so the published forecast never goes stale.
  return daysBetween(new Date(prev.at), parseYmd(today)) >= 7
}
