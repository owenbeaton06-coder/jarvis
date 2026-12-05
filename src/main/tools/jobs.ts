// Jobs: things JARVIS does later or repeatedly on its own (background research, reminders).
import { z } from 'zod'
import { describeRule, nextRun, type Job } from '@shared/jobs'
import { defineTool, type Tool, type ToolContext } from './registry'

const engine = (ctx: ToolContext) => {
  if (!ctx.jobs) throw new Error('Background jobs run in the JARVIS app.')
  return ctx.jobs
}
const line = (j: Job) => `• [${j.status.replace('_', ' ')}] ${j.title} (${j.kind}, ${describeRule(j.recur)}${j.runAt ? `, next ${new Date(j.runAt).toLocaleString()}` : ''}) id=${j.id.slice(0, 8)}${j.lastError ? ` — last error: ${j.lastError}` : ''}`

export const jobTools: Tool[] = [
  defineTool({
    name: 'schedule_job',
    description:
      'Schedule work for JARVIS to do on its own, later or on a schedule, even while the user is away: kind "agent" = a background AI task (research, prepare a report, review a project; it can read, search the web and write notes, but cannot operate the computer, send messages or delete anything), kind "reminder" = a JARVIS notification. For phone/Reminders-app alerts use reminders_create instead. Times are local ISO-8601; schedules: daily@HH:MM, weekdays@HH:MM, weekly:mon,fri@HH:MM, monthly:1@HH:MM, every:6h.',
    schema: z.object({
      kind: z.enum(['agent', 'reminder']),
      title: z.string().min(1).max(120),
      objective: z.string().min(1).max(3000).describe('agent: exactly what to do and what to deliver; reminder: the message'),
      at: z.string().optional().describe('local ISO time; omit to start now'),
      recur: z.string().max(40).optional(),
      deadline: z.string().optional(),
      priority: z.number().int().min(1).max(5).default(3)
    }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'productivity',
    describe: (i) => ({ title: `Schedule ${i.kind === 'agent' ? 'background job' : 'reminder'}: ${i.title}`, detail: `${i.objective}\n${i.recur ? describeRule(i.recur) : i.at ? `at ${new Date(i.at).toLocaleString()}` : 'now'}`, level: 2 }),
    run: async (i, ctx) => {
      const at = i.at ? new Date(i.at) : null
      if (at && Number.isNaN(at.getTime())) throw new Error('at must be an ISO-8601 time.')
      if (at && !i.recur && at.getTime() < Date.now() - 60_000) throw new Error(`${at.toLocaleString()} is in the past.`)
      if (i.recur && !nextRun(i.recur, new Date())) throw new Error(`Invalid schedule “${i.recur}”. Use daily@HH:MM, weekdays@HH:MM, weekly:mon,fri@HH:MM, monthly:1@HH:MM or every:6h.`)
      const j = engine(ctx).create({ kind: i.kind, title: i.title, objective: i.objective, runAt: at, recur: i.recur ?? null, deadline: i.deadline ? new Date(i.deadline) : null, priority: i.priority, origin: 'user' })
      return { text: `Scheduled “${j.title}” (${j.kind}, ${describeRule(j.recur)}), ${j.status === 'awaiting_approval' ? 'waiting for approval' : `first run ${j.runAt ? new Date(j.runAt).toLocaleString() : 'now'}`}. id=${j.id.slice(0, 8)}. It appears in Workspaces → Intelligence.`, summary: `Scheduled ${j.title}` }
    }
  }),
  defineTool({
    name: 'list_jobs',
    description: 'List JARVIS’s background jobs and reminders with their status (scheduled, running, waiting, completed, failed) and recent results.',
    schema: z.object({ which: z.enum(['open', 'recent', 'failed']).default('open') }),
    risk: 'safe',
    category: 'productivity',
    describe: () => ({ title: 'List jobs', detail: '' }),
    run: async (i, ctx) => {
      const repo = ctx.repos.jobs
      const list = i.which === 'open' ? repo.list({ statuses: ['awaiting_approval', 'scheduled', 'queued', 'running', 'waiting_mac', 'waiting_external'] }) : i.which === 'failed' ? repo.list({ statuses: ['failed'], limit: 20 }) : repo.list({ statuses: ['completed', 'failed', 'cancelled'], limit: 15 })
      if (!list.length) return `No ${i.which} jobs.`
      return list.map((j) => `${line(j)}${i.which !== 'open' && j.result ? `\n  Result: ${j.result.slice(0, 400)}` : ''}`).join('\n')
    }
  }),
  defineTool({
    name: 'cancel_job',
    description: 'Cancel a background job or reminder by id (the first 8 characters are enough). A cancelled recurring job stops recurring.',
    schema: z.object({ id: z.string().min(4).max(40) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'productivity',
    describe: (i, ctx) => ({ title: 'Cancel job', detail: ctx.repos.jobs.list({ limit: 500 }).find((j) => j.id.startsWith(i.id))?.title ?? i.id }),
    run: async (i, ctx) => {
      const matches = ctx.repos.jobs.list({ limit: 500 }).filter((j) => j.id.startsWith(i.id))
      if (matches.length !== 1) throw new Error(matches.length ? 'That id matches several jobs; give more characters.' : `No job with id ${i.id}.`)
      const j = engine(ctx).cancel(matches[0].id)
      return { text: `Cancelled “${j.title}”.`, summary: `Cancelled ${j.title}` }
    }
  })
]
