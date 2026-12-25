// Agent Workforce tools for the conversation: start a mission from an objective, check missions and
// agents, pause / resume / cancel / retry, set up a background (scheduled or event) mission, and open
// Mission Control. Approving agents' actions is deliberately NOT a tool: only the user decides, in
// Mission Control (an agent or a conversation can never approve on the user's behalf).
import { z } from 'zod'
import { AGENT_STATE_LABEL, WORKFORCE_EVENTS } from '@shared/workforce'
import { describeRule } from '@shared/jobs'
import { defineTool, type Tool, type ToolContext } from './registry'

const svc = (ctx: ToolContext) => {
  if (!ctx.workforce) throw new Error('Agent Workforce runs in the JARVIS Mac app.')
  return ctx.workforce.wf
}
const pct = (x: number) => `${Math.round(x * 100)}%`

function findMission(ctx: ToolContext, q: string | undefined) {
  const w = svc(ctx)
  const all = w.store.missions({ limit: 200 })
  if (!q) return all.find((m) => ['running', 'planning', 'verifying', 'paused', 'awaiting_approval'].includes(m.status)) ?? all[0] ?? null
  const s = q.trim().toLowerCase()
  return all.find((m) => m.id === q || m.id.startsWith(s)) ?? all.find((m) => m.title.toLowerCase() === s) ?? all.find((m) => m.title.toLowerCase().includes(s) || m.objective.toLowerCase().includes(s)) ?? null
}

export const workforceTools: Tool[] = [
  defineTool({
    name: 'workforce_start_mission',
    description: 'Give the Agent Workforce a mission: JARVIS plans the objective into tasks for its departments (Research, Software Engineering, Financial, Business, Operations) and specialist agents, runs independent tasks in parallel, verifies and peer-reviews the results and synthesises a final deliverable. Use for multi-part objectives (research + analysis + plan …). It runs in the background; consequential actions wait for the user’s approval in Mission Control. Uses the AI provider within a token budget.',
    schema: z.object({ objective: z.string().min(8).max(6000), title: z.string().max(120).optional(), priority: z.number().int().min(1).max(5).optional().describe('1 highest … 5 lowest'), token_budget: z.number().int().min(10_000).max(5_000_000).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'workforce',
    describe: (i) => ({ title: 'Start a workforce mission', detail: i.objective.slice(0, 300) }),
    run: async (i, ctx) => {
      const m = svc(ctx).createMission({ objective: i.objective, title: i.title, priority: i.priority, budgetTokens: i.token_budget, origin: 'user' })
      ctx.emit({ type: 'navigate', target: 'view:workforce', tab: `mission:${m.id}` })
      return `Mission “${m.title}” created (id ${m.id.slice(0, 8)}). JARVIS is planning it now; follow it in Mission Control. Budget: ${m.budgetTokens.toLocaleString()} tokens.`
    }
  }),
  defineTool({
    name: 'parallel_tasks',
    description: 'Run several separate objectives at the same time with different agents, then one combined report. Use when the user gives two or more tasks in one request ("do these", "at the same time", a list). Each objective: text, and optionally agent (id), priority (1 urgent … 5 low), deadline (ISO), after (numbers, from 1, of objectives that must finish first), separate (a label: objectives with the same label never run together). breakdown: true lets JARVIS split each objective into smaller tasks first. For one single large objective use workforce_start_mission.',
    schema: z.object({ objectives: z.array(z.object({ text: z.string().min(5).max(2000), agent: z.string().max(120).optional(), priority: z.number().int().min(1).max(5).optional(), deadline: z.string().max(40).optional(), after: z.array(z.number().int().min(1).max(20)).max(19).optional(), separate: z.string().max(40).optional() })).min(1).max(20), title: z.string().max(120).optional(), breakdown: z.boolean().optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'workforce',
    describe: (i) => ({ title: `Start ${i.objectives.length} task${i.objectives.length === 1 ? '' : 's'}`, detail: i.objectives.map((x, n) => `${n + 1}. ${x.text}`).join('\n').slice(0, 600) }),
    run: async (i, ctx) => {
      const w = svc(ctx)
      const m = w.createGroup({ title: i.title, breakdown: i.breakdown, origin: 'user', items: i.objectives.map((x) => ({ text: x.text, agentId: x.agent && w.store.agent(x.agent) ? x.agent : null, priority: x.priority ?? null, deadline: x.deadline && Number.isFinite(Date.parse(x.deadline)) ? new Date(x.deadline).toISOString() : null, after: x.after?.map((n) => n - 1), lock: x.separate ?? null })) })
      ctx.emit({ type: 'navigate', target: 'view:centre', tab: 'tasks' })
      return `Started “${m.title}” (id ${m.id.slice(0, 8)}) with ${i.objectives.length} objectives. What does not wait for something else runs at the same time, at most ${w.settings().maxConcurrentAgents} at once. The combined report comes when they are done; progress is in the Intelligence Centre under Tasks.`
    }
  }),
  defineTool({
    name: 'workforce_status',
    description: 'Status of the Agent Workforce, or of one mission (by title or id): progress, current stage, which agents are doing what, blocked tasks, approvals waiting, verification and the final deliverable when done.',
    schema: z.object({ mission: z.string().max(200).optional() }),
    risk: 'safe',
    category: 'workforce',
    describe: (i) => ({ title: 'Workforce status', detail: i.mission ?? '' }),
    run: async (i, ctx) => {
      const w = svc(ctx)
      if (!i.mission) {
        const o = w.overview()
        const lines = [`${o.counts.agents} agents (${o.counts.active} working, ${o.counts.awaitingApproval} awaiting approval). Missions: ${o.counts.missionsActive} active, ${o.counts.missionsCompleted} completed, ${o.counts.missionsFailed} failed. Approvals waiting: ${o.counts.approvalsPending}. Tokens today: ${o.resources.tokensToday.toLocaleString()} of ${o.resources.dailyTokens.toLocaleString()}.`]
        for (const m of o.missions.slice(0, 6)) lines.push(`- ${m.title} [${m.status}] ${pct(m.progress)}`)
        for (const a of o.assignments.slice(0, 8)) lines.push(`• ${w.store.nameOf(a.agentId)}: ${a.title} (${a.status})`)
        return lines.join('\n')
      }
      const m = findMission(ctx, i.mission)
      if (!m) return `No mission matches “${i.mission}”.`
      const v = w.missionView(m.id)
      return [
        `${m.title} — ${m.status}${m.pausedReason ? ` (${m.pausedReason})` : ''}, ${pct(v.progress)} complete. ${v.stage}`,
        ...v.tasks.map((t) => `- ${t.title} → ${t.agentName}: ${t.status}${t.blocked ? ' (blocked)' : ''}${t.verification ? `; verification ${t.verification.passed === null ? 'not machine-checkable' : t.verification.passed ? 'passed' : 'failed'}` : ''}${t.error ? `; ${t.error.slice(0, 120)}` : ''}`),
        v.approvals.filter((a) => a.status === 'pending').length ? `Waiting for your approval in Mission Control: ${v.approvals.filter((a) => a.status === 'pending').map((a) => a.action).join('; ')}` : '',
        m.result ? `\nDeliverable (verification: ${m.verification?.passed === null ? 'not machine-checkable' : m.verification?.passed ? 'passed' : 'some checks failed'}):\n${m.result.slice(0, 4000)}` : '',
        m.error ? `Problem: ${m.error}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'workforce_control',
    description: 'Pause, resume, cancel or retry a workforce mission or task group (by title or id), or with task (its title) only that one task. Cancelling stops the agents on it.',
    schema: z.object({ mission: z.string().max(200), task: z.string().max(200).optional(), action: z.enum(['pause', 'resume', 'cancel', 'retry']) }),
    risk: 'confirm',
    category: 'workforce',
    describe: (i) => ({ title: `${i.action[0].toUpperCase()}${i.action.slice(1)} ${i.task ? 'task' : 'mission'}`, detail: i.task ? `${i.task} (${i.mission})` : i.mission }),
    run: async (i, ctx) => {
      const m = findMission(ctx, i.mission)
      if (!m) return `No mission matches “${i.mission}”.`
      const w = svc(ctx)
      if (i.task) {
        const q = i.task.toLowerCase(), all = w.store.tasks(m.id), t = all.find((x) => x.title.toLowerCase() === q) ?? all.find((x) => x.title.toLowerCase().includes(q))
        if (!t) return `“${m.title}” has no task “${i.task}”. Its tasks: ${all.map((x) => x.title).join('; ')}.`
        const x = w.updateTask(t.id, { action: i.action })
        return `“${x.title}”: ${x.held ? 'paused' : x.status}.`
      }
      const r = i.action === 'pause' ? w.pause(m.id) : i.action === 'resume' ? w.resume(m.id) : i.action === 'cancel' ? w.cancel(m.id) : w.retry(m.id)
      return `Mission “${r.title}” is now ${r.status}.`
    }
  }),
  defineTool({
    name: 'workforce_agents',
    description: 'List the Agent Workforce: departments, their directors and agents, what each is doing right now and its reliability.',
    schema: z.object({ department: z.string().max(60).optional() }),
    risk: 'safe',
    category: 'workforce',
    describe: (i) => ({ title: 'Workforce agents', detail: i.department ?? '' }),
    run: async (i, ctx) => {
      const w = svc(ctx)
      const depts = w.store.departments().filter((d) => !i.department || d.id === i.department.toLowerCase() || d.name.toLowerCase().includes(i.department.toLowerCase()))
      return depts
        .map((d) => `${d.name}:\n${w.store.agents({ departmentId: d.id, templates: false }).map((a) => `- ${a.name}${a.kind === 'director' ? ' (director)' : a.kind === 'temporary' ? ' (temporary)' : ''}: ${AGENT_STATE_LABEL[a.state]}${a.stateDetail ? ` — ${a.stateDetail}` : ''}`).join('\n')}`)
        .join('\n\n')
    }
  }),
  defineTool({
    name: 'workforce_schedule',
    description: `Set up a background workforce mission that runs on a schedule (daily@07:00, weekdays@08:30, weekly:mon@09:00, every:6h …) or when something happens (${Object.entries(WORKFORCE_EVENTS).map(([k, v]) => `${k}: ${v}`).join('; ')}). Only for objectives the user asked for; it works only with sources and tools the agents are allowed to use.`,
    schema: z.object({ title: z.string().min(2).max(160), objective: z.string().min(8).max(4000), schedule: z.string().max(60).optional(), event: z.enum(Object.keys(WORKFORCE_EVENTS) as [string, ...string[]]).optional(), token_budget: z.number().int().min(10_000).max(2_000_000).optional() }),
    risk: 'confirm',
    category: 'workforce',
    describe: (i) => ({ title: 'Schedule a background mission', detail: `${i.title} — ${i.schedule ? describeRule(i.schedule) : `on ${i.event}`}` }),
    run: async (i, ctx) => {
      const s = svc(ctx).saveSchedule({ title: i.title, objective: i.objective, recur: i.schedule ?? null, event: i.schedule ? null : (i.event ?? null), enabled: true, budgetTokens: i.token_budget })
      return `Background mission “${s.title}” set up (${s.recur ? describeRule(s.recur) : `when ${WORKFORCE_EVENTS[s.event!]}`}). It runs while JARVIS is running on this Mac; work missed while the Mac is asleep or off resumes when it is back.`
    }
  }),
  defineTool({
    name: 'open_agent_workforce',
    description: 'Open the Agent Workforce command centre (overview, departments, agent directory, Mission Control, collaboration, performance).',
    schema: z.object({ section: z.enum(['overview', 'departments', 'directory', 'missions', 'collaboration', 'performance']).optional() }),
    risk: 'safe',
    category: 'workforce',
    describe: (i) => ({ title: 'Open Agent Workforce', detail: i.section ?? '' }),
    run: async (i, ctx) => {
      ctx.emit({ type: 'navigate', target: 'view:workforce', ...(i.section ? { tab: i.section } : {}) })
      return 'Opened Agent Workforce.'
    }
  })
]
