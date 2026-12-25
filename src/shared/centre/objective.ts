// LONG-TERM OBJECTIVES: the rules. An objective is a goal in Performance Intelligence (its milestones, tasks,
// deadlines and dependencies live there); this adds who works on it, when it counts as finished and whether it
// is falling behind, with concrete proposals. Nothing here changes a date by itself.
import type { GoalView } from '../performance'
import type { GNode } from './graph'

export type CriterionKind = 'milestones' | 'tasks' | 'check'
export interface DoneWhen { id: string; text: string; kind: CriterionKind; done: boolean }
export interface PlanMilestone { key: string; name: string; description: string; days: number; needs: string[]; agent: string | null; tasks: string[] }
export interface ObjectivePlan { name: string; description: string; category: string; days: number; milestones: PlanMilestone[]; doneWhen: string[]; risks: string[]; source: 'ai' | 'template'; notes: string[] }
export type Pace = 'done' | 'paused' | 'overdue' | 'behind' | 'slipping' | 'on track' | 'not started' | 'no deadline'
export interface Assessment { pace: Pace; expected: number | null; actual: number; reasons: string[]; proposals: { id: string; title: string; why: string; change: { type: 'deadline'; goalId: number; after: string } | { type: 'milestone_deadline'; milestoneId: number; after: string } | { type: 'priority'; goalId: number; after: 'high' } | null }[] }

const DAY = 86400_000
const ymd = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const at = (s: string) => new Date(`${s.slice(0, 10)}T00:00`).getTime()

export const satisfied = (c: DoneWhen, g: Pick<GoalView, 'milestones' | 'tasks'>): boolean => (c.kind === 'milestones' ? g.milestones.length > 0 && g.milestones.every((m) => m.status === 'completed') : c.kind === 'tasks' ? g.tasks.length > 0 && g.tasks.every((t) => !!t.completedAt) : c.done)

export function assess(g: GoalView, now = new Date()): Assessment {
  const actual = Math.round(g.progress), out: Assessment = { pace: 'on track', expected: null, actual, reasons: [], proposals: [] }
  if (g.status === 'completed' || g.status === 'archived') return { ...out, pace: 'done' }
  if (g.status === 'paused') return { ...out, pace: 'paused' }
  const today = at(ymd(+now))
  const late = g.milestones.filter((m) => m.status !== 'completed' && m.deadline && at(m.deadline) < today)
  for (const m of late) out.reasons.push(`“${m.name}” was due ${Math.round((today - at(m.deadline!)) / DAY)} day(s) ago.`)
  const start = g.startDate ? at(g.startDate) : Date.parse(g.createdAt)
  const last = g.history.reduce((a, h) => Math.max(a, Date.parse(h.at) || 0), 0)
  const quiet = last ? Math.floor((+now - last) / DAY) : null
  if (g.blockedBy.length) out.reasons.push(`Blocked: ${g.blockedBy.slice(0, 2).map((b) => b.reason || b.name).join('; ')}.`)
  if (!g.targetDate) return { ...out, pace: late.length ? 'behind' : 'no deadline' }
  const end = at(g.targetDate)
  if (start > +now) return { ...out, pace: 'not started' }
  out.expected = Math.round(Math.min(1, Math.max(0, (+now - start) / Math.max(DAY, end - start))) * 100)
  const gap = out.expected - actual
  if (end < today) { out.pace = 'overdue'; out.reasons.unshift(`The deadline passed ${Math.round((today - end) / DAY)} day(s) ago at ${actual}%.`) }
  else if (gap >= 25 || (late.length && gap >= 10)) { out.pace = 'behind'; out.reasons.unshift(`${out.expected}% of the time has passed and ${actual}% is done.`) }
  else if (gap >= 12 || late.length) { out.pace = 'slipping'; if (gap >= 12) out.reasons.unshift(`${out.expected}% of the time has passed and ${actual}% is done.`) }
  if (g.forecast.projected && at(g.forecast.projected) > end + 2 * DAY) { out.reasons.push(`At the measured speed it would finish around ${g.forecast.projected.slice(0, 10)}.`); if (out.pace === 'on track') out.pace = 'slipping' }
  if (quiet !== null && quiet >= 14 && out.pace !== 'on track') out.reasons.push(`Nothing has moved for ${quiet} days.`)
  if (out.pace === 'on track') return out
  // Concrete ways back. Each is only a proposal; you decide.
  const projected = g.forecast.projected ? at(g.forecast.projected) : null
  const newEnd = Math.max(end + 7 * DAY, today + 7 * DAY, projected !== null && projected < today + 730 * DAY ? projected : 0, actual > 5 && actual < 100 ? Math.min(today + 730 * DAY, start + ((+now - start) * 100) / actual) : 0)
  if (out.pace !== 'slipping') out.proposals.push({ id: 'deadline', title: `Move the deadline to ${ymd(newEnd)}`, why: `That is when it would finish at the speed so far (${actual}% in ${Math.max(1, Math.round((+now - start) / DAY))} days).`, change: { type: 'deadline', goalId: g.id, after: ymd(newEnd) } })
  if (late[0]) out.proposals.push({ id: `ms:${late[0].id}`, title: `Give “${late[0].name}” until ${ymd(today + 7 * DAY)}`, why: 'It is the first milestone holding up the rest.', change: { type: 'milestone_deadline', milestoneId: late[0].id, after: ymd(today + 7 * DAY) } })
  if (g.priority === 'low' || g.priority === 'medium') out.proposals.push({ id: 'priority', title: 'Raise its priority to high', why: 'Its tasks then come first in your day.', change: { type: 'priority', goalId: g.id, after: 'high' } })
  const open = g.milestones.filter((m) => m.status !== 'completed')
  if (open.length > 3) out.proposals.push({ id: 'scope', title: 'Do less: decide which milestone can be dropped', why: `${open.length} milestones are still open. “${open.at(-1)!.name}” is the last one.`, change: null })
  return out
}

/** The objective as a graph. A milestone without its own dependencies stands alone: work on it can run at the same time. */
export function objectiveGraph(g: GoalView, deps: { from: number; to: number }[], agents: Map<number, string>, running: Set<number>): GNode[] {
  const done = new Set(g.milestones.filter((m) => m.status === 'completed').map((m) => m.id))
  return g.milestones.map((m) => {
    const needs = deps.filter((d) => d.to === m.id).map((d) => d.from)
    const waits = needs.some((n) => !done.has(n))
    return { id: String(m.id), title: m.name, sub: agents.get(m.id) ?? 'You', needs: needs.map(String), size: Math.max(1, m.taskCount), state: done.has(m.id) ? 'done' : m.status === 'blocked' ? 'blocked' : running.has(m.id) ? 'running' : waits ? 'waiting' : 'ready' }
  })
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const strs = (v: unknown, n: number, max = 200) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : [])
/** Checks a plan written by the AI. Unknown agents are dropped, dependencies must point backwards, dates must fit. */
export function readPlan(raw: unknown, o: { agents: Set<string>; days: number | null; fallbackName: string }): { plan: ObjectivePlan | null; problems: string[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const problems: string[] = [], keys = new Set<string>()
  const days = o.days ?? Math.round(Math.min(730, Math.max(3, Number(r.days) || 30)))
  let lastDay = 0
  const milestones = (Array.isArray(r.milestones) ? r.milestones : []).slice(0, 10).flatMap((m: Record<string, unknown>, i): PlanMilestone[] => {
    const name = str(m?.name, 160)
    if (!name) { problems.push('A milestone has no name.'); return [] }
    const key = str(m.key, 20) || `m${i + 1}`
    if (keys.has(key)) { problems.push(`Two milestones are called “${key}”.`); return [] }
    // Only earlier milestones can be needed, so a circle is impossible.
    const needs = strs(m.needs, 6, 20).filter((n) => keys.has(n))
    keys.add(key)
    const agent = str(m.agent, 60)
    if (agent && !o.agents.has(agent)) problems.push(`There is no agent “${agent}”; “${name}” is yours to assign.`)
    lastDay = Math.min(days, Math.max(1, Math.round(Number(m.days) || (days * (i + 1)) / 4)))
    return [{ key, name, description: str(m.description, 600), days: lastDay, needs, agent: o.agents.has(agent) ? agent : null, tasks: strs(m.tasks, 8) }]
  })
  if (milestones.length < 2) return { plan: null, problems: [...problems, 'The plan has fewer than two milestones.'] }
  const doneWhen = strs(r.doneWhen, 6)
  return { plan: { name: str(r.name, 160) || o.fallbackName, description: str(r.description, 1500), category: str(r.category, 60) || 'Personal Development', days, milestones, doneWhen: doneWhen.length ? doneWhen : ['Every milestone is finished'], risks: strs(r.risks, 6), source: 'ai', notes: problems }, problems }
}

const TEMPLATES: { id: string; test: RegExp; category: string; days: number; steps: [string, string, string | null, string[]][]; doneWhen: string[] }[] = [
  { id: 'build', test: /\b(build|develop|implement|code|software|app|module|feature|website|program)\b/i, category: 'Business', days: 60, doneWhen: ['It does what the objective says, and you tried it yourself', 'Its tests pass'], steps: [
    ['Decide what it must do', 'Write down what it must and must not do.', 'strategic-planning', ['List what it must do', 'List what is out of scope']], ['Design it', 'Choose how it is built and what it reuses.', 'software-architect', ['Check what already exists', 'Write the design']],
    ['Build it', 'Make it in a separate branch.', 'development', ['Build the core', 'Build the screens']], ['Test it', 'Try it and fix what is wrong.', 'testing', ['Test the main paths', 'Fix what fails']], ['Release it', 'Put it into use and write down how it works.', null, ['Release', 'Write short notes']]] },
  { id: 'research', test: /\b(research|discover|scien|study|investigat|paper|explore|learn about)/i, category: 'Personal Development', days: 45, doneWhen: ['The main question has an answer with sources', 'What is still unknown is written down'], steps: [
    ['Sharpen the question', 'Turn the topic into questions that can be answered.', 'research-director', ['Write 3 to 5 questions']], ['Collect sources', 'Find independent, reliable sources.', 'web-research', ['Find primary sources', 'Rate each source']],
    ['Weigh the evidence', 'Compare what the sources say and where they disagree.', 'fact-verification', ['List agreements and conflicts']], ['Write the report', 'Answer the questions and say how sure the answer is.', 'data-analysis', ['Write the report', 'List open questions']]] },
  { id: 'organise', test: /\b(organi[sz]e|tidy|clean|sort|declutter|workspace|files|folders)\b/i, category: 'Personal Development', days: 21, doneWhen: ['You can find things without searching', 'Nothing was deleted without your approval'], steps: [
    ['See what is there', 'Count, group and find duplicates. Nothing is moved.', 'file-intelligence', ['Review the overview']], ['Decide on a structure', 'Choose folders and names.', 'file-organization', ['Choose main folders', 'Choose a naming rule']],
    ['Move things', 'Each batch is shown to you first.', 'file-organization', ['Approve the first batch', 'Approve the rest']], ['Keep it tidy', 'Set up a light routine.', 'workflow-automation', ['Choose a routine']]] },
  { id: 'business', test: /\b(business|company|startup|sell|market|product|customers?|brand|revenue)\b/i, category: 'Business', days: 60, doneWhen: ['You decided to go ahead or stop, with reasons'], steps: [
    ['Describe the idea', 'Who it is for, what it solves, how it earns.', 'strategic-planning', ['Write one page']], ['Check the market', 'Size, demand and competitors, from sources.', 'market-opportunity', ['List competitors', 'Find proof of demand']],
    ['Test it cheaply', 'Learn from real people before spending.', null, ['Talk to 5 people', 'Write down what you learned']], ['Plan the numbers', 'Costs, price and what must be true.', 'financial-modelling', ['List costs', 'Set a price']], ['Decide', 'Go ahead, change it or stop.', 'strategic-planning', ['Compare the options']]] },
  { id: 'general', test: /./, category: 'Personal Development', days: 30, doneWhen: ['The result is what you asked for'], steps: [
    ['Get clear on the result', 'Describe what finished looks like.', 'strategic-planning', ['Describe the result']], ['Make a plan', 'List the steps and what they need.', 'strategic-planning', ['List the steps']], ['Do the main work', 'Work through the steps.', null, ['Do the first step']], ['Check the result', 'Compare it with what you wanted.', 'quality-assurance', ['Check it', 'Fix what is missing']]] }
]
/** A plain starting plan when no AI is available. It says so. */
export function templatePlan(objective: string, days: number | null): ObjectivePlan {
  const t = TEMPLATES.find((x) => x.test.test(objective))!, total = days ?? t.days
  return { name: objective.split(/[.!?\n]/)[0].trim().slice(0, 160), description: objective.trim().slice(0, 1500), category: t.category, days: total, doneWhen: t.doneWhen, risks: [], source: 'template', notes: ['Made from a standard plan, without AI. Change anything that does not fit.'],
    milestones: t.steps.map(([name, description, agent, tasks], i) => ({ key: `m${i + 1}`, name, description, days: Math.max(1, Math.round((total * (i + 1)) / t.steps.length)), needs: i ? [`m${i}`] : [], agent, tasks })) }
}
