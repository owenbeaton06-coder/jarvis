// PERFORMANCE INTELLIGENCE tools: the Brain answers "what should I focus on today?", "am I on track?",
// "what is holding me back?" from calculated data, and can create goals, tasks, habits and time entries.
// Consequential changes to existing goals (deadline, priority, status, structure) are proposals the user
// approves; numbers in replies come from the engine, never from the model.
import { z } from 'zod'
import { DAY, PRIORITIES, STATUS_LABEL, parseYmd, ymd, type GoalView } from '@shared/performance'
import { defineTool, type Tool, type ToolContext } from './registry'

const pf = (ctx: ToolContext) => {
  if (!ctx.performance) throw new Error('Performance Intelligence runs in the JARVIS Mac app.')
  return ctx.performance
}
const pct = (x: number | null) => (x === null ? 'no data' : `${Math.round(x * 100)}%`)
const hrs = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)
const line = (g: GoalView) => `#${g.id} “${g.name}” [${g.kind === 'long' ? 'long-term' : 'short-term'}, ${g.category ?? 'no category'}, ${g.priority}, ${STATUS_LABEL[g.status]}] ${g.progress}% (${g.progressSource})${g.targetDate ? `, target ${g.targetDate}` : ''}; ${g.forecast.note}${g.risk.reasons.length ? ` Risk: ${g.risk.reasons.join(' ')}` : ''}${g.blockedBy.length ? ` Blocked by: ${g.blockedBy.map((b) => `${b.name} (${b.reason})`).join('; ')}.` : ''}`
const MEASURED = 'All numbers are calculated from stored records. Present estimates and hypotheses as such; do not invent reasons.'

export const performanceTools: Tool[] = [
  defineTool({
    name: 'performance_status',
    description: `Performance Intelligence: goals with calculated progress, forecasts and risk; today's priorities; upcoming deadlines; completion rates; habit consistency; time invested; recent achievements. Use for "what should I focus on today?", "am I on track?", "which goals are at risk?", "how much time have I invested?", "my biggest achievements this month". ${MEASURED}`,
    schema: z.object({ focus: z.enum(['summary', 'today', 'goals', 'time', 'achievements', 'habits']).default('summary'), goalId: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'performance',
    describe: () => ({ title: 'Performance status', detail: '' }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      if (i.goalId) {
        const g = p.view(i.goalId)
        return [line(g), `Milestones: ${g.milestones.map((m) => `${m.name} ${m.progress}%${m.deadline ? ` due ${m.deadline}` : ''} (${m.status})`).join('; ') || 'none'}.`, `Open tasks: ${g.tasks.filter((t) => !t.completedAt).map((t) => `#${t.id} ${t.title}${t.dueAt ? ` due ${t.dueAt.slice(0, 10)}` : ''}`).join('; ') || 'none'}.`, `Time logged: ${hrs(g.minutes)}.`].join('\n')
      }
      const o = p.overview()
      if (!o.counts.total) return 'No goals yet. Offer to create one (performance_create_goal) if the user describes something they want to achieve.'
      const parts: string[] = []
      if (i.focus === 'summary' || i.focus === 'today') parts.push(`Today's priorities (ranked by deadline, priority and risk; blocked tasks excluded):\n${o.priorities.map((x, n) => `${n + 1}. ${x.title} — ${x.goal} (${x.why})`).join('\n') || 'nothing urgent'}`)
      if (i.focus === 'summary' || i.focus === 'goals') parts.push(`Goals: ${o.counts.active} active, ${o.counts.completed} completed, ${o.counts.atRisk} at risk. Overall progress (priority-weighted): ${o.overallProgress ?? 'n/a'}%.\n${o.goals.filter((g) => g.status !== 'archived').map(line).join('\n')}`)
      if (i.focus === 'summary') parts.push(`Task completion on time: this week ${pct(o.weeklyCompletion)}, last 30 days ${pct(o.monthlyCompletion)}. Habit consistency this week: ${pct(o.habitConsistency)}.`)
      if (i.focus === 'summary' || i.focus === 'time') parts.push(`Time logged (last 30 days, overlaps counted once): ${hrs(o.minutes.total)}${o.minutes.byCategory.length ? ` — ${o.minutes.byCategory.map((c) => `${c.category} ${hrs(c.minutes)}`).join(', ')}` : ''}.${o.timer ? ` A timer is running since ${new Date(o.timer.startedAt).toLocaleTimeString()}.` : ''}`)
      if (i.focus === 'summary') parts.push(`Upcoming: ${o.upcoming.slice(0, 6).map((u) => `${u.name} (${u.type}, ${u.date})`).join('; ') || 'none'}. Overdue milestones: ${o.overdue.map((m) => `${m.name} (${m.goal}, ${m.deadline})`).join('; ') || 'none'}.`)
      if (i.focus === 'achievements') parts.push(`Achievements (last 30 days): ${o.achievements.map((a) => a.text).join('; ') || 'none recorded'}.`)
      if (i.focus === 'habits') parts.push(p.habitReport(new Date(parseYmd(ymd(new Date())).getTime() - 6 * DAY), new Date()).map((h) => `${h.habit.name}: ${h.stats.done}/${h.stats.expected} this week (${pct(h.stats.rate)}), streak ${h.stats.streak}${h.habit.pausedAt ? ', paused' : ''}`).join('\n') || 'No habits.')
      return `${parts.join('\n\n')}\n(${MEASURED})`
    }
  }),
  defineTool({
    name: 'performance_coach',
    description: 'Run the AI Performance Coach: measured bottlenecks (stalled, at-risk, overdue, repeatedly slipping tasks, blocked prerequisites, overload, calendar conflicts, habit drops) and recommendations with what was observed, why it matters, the data, the action, the benefit and confidence. Use for "what is holding me back?", "what should I change?", "am I spreading myself too thin?". Proposed changes wait for the user’s approval in Performance Intelligence.',
    schema: z.object({}),
    risk: 'safe',
    category: 'performance',
    describe: () => ({ title: 'Performance coach', detail: '' }),
    run: async (_i, ctx) => {
      const r = await pf(ctx).coach()
      ctx.emit({ type: 'navigate', target: 'view:performance' as never, tab: 'coach' })
      if (!r.findings.length) return 'No bottlenecks found in the stored data. (If goals have little history yet, there may simply not be enough to measure.)'
      return [
        `Measured findings:\n${r.findings.map((f) => `• [${f.kind}] ${f.facts.join(' ')}`).join('\n')}`,
        `Recommendations (${r.source === 'ai' ? 'AI interpretation' : 'rule-based'}):\n${r.recommendations.map((x) => `#${x.id} ${x.title} — observed: ${x.observed} Why: ${x.why} Action: ${x.action} Benefit: ${x.benefit} (${x.basis}${x.confidence ? `, ${x.confidence} confidence` : ''})${x.change ? ' [has a proposed change awaiting approval]' : ''}`).join('\n')}`,
        r.note ?? ''
      ]
        .filter(Boolean)
        .join('\n\n')
    }
  }),
  defineTool({
    name: 'performance_create_goal',
    description: 'Create a goal the user asked for (with optional milestones and first tasks). Short-term vs long-term is inferred from the dates unless given. Ask for anything essential that is missing (what success looks like, a target date) rather than guessing.',
    schema: z.object({
      name: z.string().min(2).max(200),
      description: z.string().max(2000).optional(),
      category: z.string().max(60).optional(),
      kind: z.enum(['long', 'short']).optional(),
      targetDate: z.string().max(10).optional().describe('YYYY-MM-DD'),
      priority: z.enum(PRIORITIES).optional(),
      metric: z.object({ target: z.number(), start: z.number().optional(), current: z.number().optional(), unit: z.string().max(30).optional() }).optional(),
      parentGoalId: z.number().int().positive().optional(),
      milestones: z.array(z.object({ name: z.string().max(200), deadline: z.string().max(10).optional() })).max(30).optional(),
      tasks: z.array(z.object({ title: z.string().max(300), dueAt: z.string().max(25).optional(), estimateMin: z.number().int().min(1).max(10000).optional() })).max(50).optional()
    }),
    risk: 'confirm',
    category: 'performance',
    describe: (i) => ({ title: `Create goal “${i.name}”`, detail: [i.targetDate && `target ${i.targetDate}`, i.priority, i.milestones?.length && `${i.milestones.length} milestone(s)`, i.tasks?.length && `${i.tasks.length} task(s)`].filter(Boolean).join(' · '), reversible: 'Yes: archive it in Performance Intelligence.' }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      const g = p.createGoal({ name: i.name, description: i.description, category: i.category, kind: i.kind, targetDate: i.targetDate ?? null, priority: i.priority, metric: i.metric ?? null, parentId: i.parentGoalId ?? null, progressMode: i.metric ? 'metric' : i.milestones?.length ? 'milestones' : 'tasks' })
      for (const m of i.milestones ?? []) p.addMilestone(g.id, { name: m.name, deadline: m.deadline ?? null })
      const skipped: string[] = []
      for (const t of i.tasks ?? []) {
        try {
          p.createTask({ goalId: g.id, title: t.title, dueAt: t.dueAt ?? null, estimateMin: t.estimateMin ?? null })
        } catch (e) {
          skipped.push(`${t.title}: ${e instanceof Error ? e.message : e}`)
        }
      }
      ctx.emit({ type: 'navigate', target: 'view:performance' as never, tab: `goal:${g.id}` })
      return { text: `Created goal #${g.id} “${g.name}” (${g.kind === 'long' ? 'long-term' : 'short-term'}, ${g.category ?? 'no category'}).${skipped.length ? ` Not added: ${skipped.join('; ')}.` : ''}`, summary: 'Goal created' }
    }
  }),
  defineTool({
    name: 'performance_update',
    description: 'Record progress the user reports, or a change they explicitly asked for: complete/uncomplete a task, check off a habit, log a measured value, set manual progress, add a task or milestone to a goal, complete or pause a goal. Changing a deadline or priority, or restructuring a goal, on JARVIS’s own initiative must instead go through performance_propose.',
    schema: z.object({
      action: z.enum(['complete_task', 'reopen_task', 'add_task', 'add_milestone', 'complete_milestone', 'log_value', 'set_progress', 'check_habit', 'complete_goal', 'pause_goal', 'resume_goal']),
      goalId: z.number().int().positive().optional(),
      taskId: z.number().int().positive().optional(),
      milestoneId: z.number().int().positive().optional(),
      habitId: z.number().int().positive().optional(),
      title: z.string().max(300).optional(),
      dueAt: z.string().max(25).optional(),
      value: z.number().optional(),
      date: z.string().max(10).optional()
    }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'performance',
    describe: (i) => ({ title: `Performance: ${i.action.replace('_', ' ')}`, detail: [i.title, i.goalId && `goal #${i.goalId}`, i.taskId && `task #${i.taskId}`, i.value !== undefined && `value ${i.value}`].filter(Boolean).join(' · ') }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      const need = <T>(v: T | undefined, what: string): T => {
        if (v === undefined) throw new Error(`Give ${what}.`)
        return v
      }
      switch (i.action) {
        case 'complete_task':
        case 'reopen_task':
          p.updateTask(need(i.taskId, 'taskId'), { completed: i.action === 'complete_task' })
          break
        case 'add_task':
          p.createTask({ goalId: need(i.goalId, 'goalId'), milestoneId: i.milestoneId ?? null, title: need(i.title, 'a title'), dueAt: i.dueAt ?? null })
          break
        case 'add_milestone':
          p.addMilestone(need(i.goalId, 'goalId'), { name: need(i.title, 'a name'), deadline: i.dueAt ?? null })
          break
        case 'complete_milestone':
          p.updateMilestone(need(i.milestoneId, 'milestoneId'), { status: 'completed' })
          break
        case 'log_value': {
          const g = p.goal(need(i.goalId, 'goalId'))
          if (!g.metric) return 'That goal has no measurable target. Ask the user what to measure.'
          p.updateGoal(g.id, { metric: { ...g.metric, current: need(i.value, 'a value') } })
          break
        }
        case 'set_progress':
          p.updateGoal(need(i.goalId, 'goalId'), { manualProgress: need(i.value, 'a percentage'), progressMode: 'manual' })
          break
        case 'check_habit':
          p.checkHabit(need(i.habitId, 'habitId'), i.date ?? ymd(new Date()), true)
          break
        case 'complete_goal':
          p.setStatus(need(i.goalId, 'goalId'), 'completed')
          break
        case 'pause_goal':
          p.setStatus(need(i.goalId, 'goalId'), 'paused')
          break
        case 'resume_goal':
          p.setStatus(need(i.goalId, 'goalId'), 'active')
      }
      return { text: i.goalId ? line(p.view(i.goalId)) : 'Recorded.', summary: 'Progress recorded' }
    }
  }),
  defineTool({
    name: 'performance_propose',
    description: 'Prepare (not apply) a change JARVIS recommends to an existing goal: new deadline, new priority, pause, split into smaller goals, or a calendar work block. It appears in Performance Intelligence → AI Coach with before/after values for the user to approve or reject.',
    schema: z.object({ goalId: z.number().int().positive(), change: z.enum(['deadline', 'priority', 'pause', 'split', 'calendar_block']), deadline: z.string().max(10).optional(), priority: z.enum(PRIORITIES).optional(), children: z.array(z.string().max(160)).max(8).optional(), start: z.string().max(30).optional(), minutes: z.number().int().min(15).max(480).optional(), reason: z.string().max(500) }),
    risk: 'safe',
    category: 'performance',
    describe: (i) => ({ title: 'Propose a goal change', detail: `${i.change} · goal #${i.goalId}` }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      const g = p.goal(i.goalId)
      if (i.change === 'calendar_block') {
        if (!i.start) return `Give a start time. Free slots: ${(await p.freeSlots(5).catch((e) => [{ start: String(e instanceof Error ? e.message : e), end: '', minutes: 0 }])).slice(0, 6).map((x) => (x.minutes ? `${new Date(x.start).toLocaleString()} (${x.minutes} min)` : x.start)).join('; ')}`
        const r = p.proposeBlock(g.id, i.start, i.minutes ?? 60)
        return `Proposed #${r.id}: ${r.action} Waiting for approval.`
      }
      const change =
        i.change === 'deadline' ? { type: 'deadline', goalId: g.id, after: i.deadline } : i.change === 'priority' ? { type: 'priority', goalId: g.id, after: i.priority } : i.change === 'pause' ? { type: 'status', goalId: g.id, after: 'paused' } : { type: 'split', goalId: g.id, children: (i.children ?? []).map((name) => ({ name, targetDate: null })) }
      const r = p.propose({ title: `${i.change === 'split' ? 'Split' : i.change === 'pause' ? 'Pause' : `Change ${i.change} of`} “${g.name}”`, why: i.reason, change })
      ctx.emit({ type: 'navigate', target: 'view:performance' as never, tab: 'coach' })
      return `Proposed #${r.id} (${r.change ? 'before/after shown' : 'invalid change'}). Nothing changes until the user approves it in Performance Intelligence → AI Coach.`
    }
  }),
  defineTool({
    name: 'performance_time',
    description: 'Time tracking the user controls: start or stop a timer for a goal or task, or log time they spent ("I studied for 90 minutes this morning").',
    schema: z.object({ action: z.enum(['start', 'stop', 'log']), goalId: z.number().int().positive().optional(), taskId: z.number().int().positive().optional(), minutes: z.number().int().min(1).max(1440).optional(), start: z.string().max(30).optional(), note: z.string().max(300).optional() }),
    risk: 'safe',
    category: 'performance',
    describe: (i) => ({ title: `Timer: ${i.action}`, detail: '' }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      if (i.action === 'start') return `Timer started (${new Date(p.startTimer({ goalId: i.goalId, taskId: i.taskId, note: i.note }).startedAt).toLocaleTimeString()}).`
      if (i.action === 'stop') {
        const e = p.stopTimer()
        return e ? `Stopped: ${hrs(e.minutes)} logged.` : 'No timer was running.'
      }
      if (!i.minutes) return 'How many minutes?'
      const start = i.start ? i.start : new Date(Date.now() - i.minutes * 60000).toISOString()
      const e = p.addTime({ goalId: i.goalId, taskId: i.taskId, start, minutes: i.minutes, note: i.note })
      return `Logged ${hrs(e.minutes)}.`
    }
  }),
  defineTool({
    name: 'performance_habit',
    description: 'Create a habit (optionally tied to a goal) or check one off for a day.',
    schema: z.object({ action: z.enum(['create', 'check', 'uncheck']), name: z.string().max(120).optional(), frequency: z.enum(['daily', 'weekly', 'weekdays']).optional(), target: z.number().int().min(1).max(7).optional(), days: z.array(z.number().int().min(0).max(6)).optional(), goalId: z.number().int().positive().optional(), reminder: z.string().max(5).optional(), habitId: z.number().int().positive().optional(), date: z.string().max(10).optional() }),
    risk: 'safe',
    category: 'performance',
    describe: (i) => ({ title: `Habit: ${i.action}`, detail: i.name ?? '' }),
    run: async (i, ctx) => {
      const p = pf(ctx)
      if (i.action === 'create') {
        const h = p.addHabit({ name: i.name ?? '', frequency: i.frequency, target: i.target, days: i.days, goalId: i.goalId ?? null, reminder: i.reminder ?? null })
        return `Habit #${h.id} “${h.name}” created (${h.frequency}${h.frequency === 'weekly' ? `, ${h.target}×/week` : ''}).`
      }
      const id = i.habitId ?? p.habits().find((h) => h.name.toLowerCase() === (i.name ?? '').toLowerCase())?.id
      if (!id) return `Which habit? ${p.habits().map((h) => `#${h.id} ${h.name}`).join(', ') || 'There are none yet.'}`
      p.checkHabit(id, i.date ?? ymd(new Date()), i.action === 'check')
      return 'Recorded.'
    }
  }),
  defineTool({
    name: 'performance_report',
    description: 'Weekly or monthly performance report from stored data (generated once per period; returns the existing one if already made).',
    schema: z.object({ kind: z.enum(['weekly', 'monthly']) }),
    risk: 'safe',
    category: 'performance',
    describe: (i) => ({ title: `${i.kind} report`, detail: '' }),
    run: async (i, ctx) => {
      const r = await pf(ctx).generateReport(i.kind)
      const d = r.data
      ctx.emit({ type: 'navigate', target: 'view:performance' as never, tab: `report:${r.id}` })
      return `${r.kind} report ${r.periodStart} – ${r.periodEnd}:\n${r.summary}\nTasks completed ${d.tasksCompleted}; time ${hrs(d.minutes)}; habits ${pct(d.habitConsistency)}; goals progressed ${d.goalsProgressed.length}, stalled ${d.goalsStalled.length}, at risk ${d.goalsAtRisk.length}.`
    }
  })
]
