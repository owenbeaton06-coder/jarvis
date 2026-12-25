// Goals, habits and forecasts. What the screens can ask for; the work happens in the services on `jarvis`.
import { PerformanceService } from '../performance/service'
import type { JarvisApp } from '../app'

export function performanceHandlers(jarvis: JarvisApp) {
  const P = jarvis.performance
  type S = PerformanceService
  return {
    'performance.overview': (f?: Parameters<S['overview']>[0]) => P.overview(f ?? {}),
    'performance.views': (o?: { includeArchived?: boolean }) => P.views(o ?? {}),
    'performance.view': (id: number) => P.view(id),
    'performance.categories': () => P.categories(),
    'performance.addCategory': (name: string) => P.addCategory(name),
    'performance.createGoal': (g: Parameters<S['createGoal']>[0]) => P.createGoal(g),
    'performance.updateGoal': (id: number, p: Parameters<S['updateGoal']>[1]) => P.updateGoal(id, p ?? {}, 'user'),
    'performance.setStatus': (id: number, s: Parameters<S['setStatus']>[1]) => P.setStatus(id, s, 'user'),
    'performance.duplicateGoal': (id: number) => P.duplicateGoal(id),
    'performance.addMilestone': (goalId: number, m: Parameters<S['addMilestone']>[1]) => P.addMilestone(goalId, m),
    'performance.updateMilestone': (id: number, p: Parameters<S['updateMilestone']>[1]) => P.updateMilestone(id, p ?? {}, 'user'),
    'performance.deleteMilestone': (id: number) => P.deleteMilestone(id),
    'performance.createTask': (t: Parameters<S['createTask']>[0]) => P.createTask(t),
    'performance.linkTask': (taskId: number, goalId: number, o?: Parameters<S['linkTask']>[2]) => P.linkTask(taskId, goalId, o ?? {}),
    'performance.unlinkTask': (taskId: number) => P.unlinkTask(taskId),
    'performance.updateTask': (taskId: number, p: Parameters<S['updateTask']>[1]) => P.updateTask(taskId, p ?? {}, 'user'),
    'performance.dependencies': () => P.dependencies(),
    'performance.addDependency': (from: { type: 'goal' | 'milestone' | 'task'; id: number }, to: { type: 'goal' | 'milestone' | 'task'; id: number }) => P.addDependency(from, to),
    'performance.removeDependency': (id: number) => P.removeDependency(id),
    'performance.habits': () => P.habitsOverview(),
    'performance.addHabit': (h: Parameters<S['addHabit']>[0]) => P.addHabit(h),
    'performance.setHabitState': (id: number, s: 'pause' | 'resume' | 'archive') => P.setHabitState(id, s),
    'performance.checkHabit': (id: number, date: string, done: boolean) => P.checkHabit(id, date, !!done),
    'performance.timer': () => P.runningTimer(),
    'performance.startTimer': (o: Parameters<S['startTimer']>[0]) => P.startTimer(o),
    'performance.stopTimer': () => P.stopTimer(),
    'performance.timeEntries': () => P.timeEntries().slice(0, 200),
    'performance.addTime': (e: Parameters<S['addTime']>[0]) => P.addTime(e),
    'performance.editTime': (id: number, p: Parameters<S['editTime']>[1]) => P.editTime(id, p ?? {}),
    'performance.deleteTime': (id: number) => P.deleteTime(id),
    'performance.coach': () => P.coach(),
    'performance.recommendations': (s?: 'open' | 'all') => P.recommendations(s ?? 'open'),
    'performance.decide': (id: number, d: 'approve' | 'reject') => P.decide(id, d),
    'performance.reports': () => P.reports(),
    'performance.generateReport': (kind: 'weekly' | 'monthly') => P.generateReport(kind === 'monthly' ? 'monthly' : 'weekly'),
    'performance.exportReport': (id: number, page: string) => P.exportReport(id, String(page).match(/[0-9a-f]{32}/i)?.[0] ?? String(page)),
    'performance.freeSlots': (days?: number) => P.freeSlots(Math.min(14, days ?? 7)),
    'performance.proposeBlock': (goalId: number, start: string, minutes: number) => P.proposeBlock(goalId, start, minutes),
    'performance.forecast': (o?: { refreshCalendar?: boolean }) => P.forecasts(o ?? {}),
    'performance.forecastInput': () => P.forecastInput(),
    'performance.forecastLog': (goalId: number) => P.forecastLog(goalId),
    'performance.simulate': (changes: import('@shared/forecasting').ScenarioChange[]) => P.simulate(changes),
    'performance.accuracy': () => P.accuracy(),
    'performance.estimateHistory': (entity: 'goal' | 'milestone' | 'task', id: number) => P.estimateHistory(entity, id),
    'performance.explainForecast': (goalId: number) => P.explainForecast(goalId),
    'performance.setAvailability': (weeklyHours: number[]) => {
      if (!Array.isArray(weeklyHours) || weeklyHours.length !== 7 || weeklyHours.some((h) => typeof h !== 'number' || !(h >= 0 && h <= 24))) throw new Error('Availability needs 7 values between 0 and 24 hours.')
      const hours = weeklyHours.map((h) => Math.round(h * 4) / 4)
      jarvis.repos.settings.update({ performance: { ...jarvis.settings.performance, weeklyHours: hours } })
      jarvis.emit({ type: 'data-changed', entity: 'performance' })
      return hours
    }
  }
}
