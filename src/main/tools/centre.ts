// The Intelligence Centre in chat and voice. Reading is free; every change asks first, and some things are left
// out on purpose: approving agents, confirming results and choosing an option are the user's alone.
import { z } from 'zod'
import { reportMarkdown } from '@shared/centre/report'
import { defineTool, type Tool, type ToolContext } from './registry'

const need = (ctx: ToolContext) => { if (!ctx.centre) throw new Error('The Intelligence Centre runs in the JARVIS Mac app.'); return ctx.centre }
const L = (xs: string[], none: string) => (xs.length ? xs.map((x) => `• ${x}`).join('\n') : none)
export const centreTools: Tool[] = [
  defineTool({
    name: 'centre_status',
    description: 'The Autonomous Intelligence Centre. overview: what JARVIS and its agents are doing, what waits for the user, what failed. pending: everything that needs the user. objectives: long-term objectives and whether they are on time. objective: one in detail (id). tasks: the agents’ task queue and what blocks it. decisions / decision (id): compared options and past choices. research / research_detail (id): the research pipeline with findings and sources. improvements: measured problems and proposals. measurements: agents’ completion, errors and speed. report: today so far; weekly_report: this week so far.',
    schema: z.object({ op: z.enum(['overview', 'pending', 'objectives', 'objective', 'tasks', 'decisions', 'decision', 'research', 'research_detail', 'improvements', 'measurements', 'report', 'weekly_report']), id: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'workforce',
    describe: (i) => ({ title: `Intelligence Centre: ${i.op.replace('_', ' ')}`, detail: '' }),
    run: async (i, ctx) => {
      const c = need(ctx), id = () => { if (!i.id) throw new Error('Say which one (its number).'); return i.id }
      switch (i.op) {
        case 'pending': return `${L(c.pending().map((p) => `${p.kind}: ${p.title}. ${p.why}`), 'Nothing is waiting for the user.')}\nOnly the user can answer these, in the Intelligence Centre.`
        case 'objectives': return L(c.objectives.list().map((o) => `#${o.id} ${o.name}: ${o.progress}%, ${o.assessment.pace}${o.due ? `, due ${o.due}` : ''}. ${o.assessment.reasons.join(' ')}`), 'No objectives yet.')
        case 'objective': { const o = c.objectives.get(id()); return `${o.goal.name}: ${Math.round(o.goal.progress)}%, ${o.assessment.pace}. ${o.assessment.reasons.join(' ')}\nMilestones:\n${L(o.goal.milestones.map((m) => `#${m.id} ${m.name}: ${m.status.replace('_', ' ')}${m.deadline ? `, due ${m.deadline}` : ''}${o.agents[m.id] ? `, ${o.agents[m.id].name}` : ''}`), 'none')}\nFinished when:\n${L(o.doneWhen.map((d) => `${d.text}: ${d.done ? 'yes' : 'not yet'}`), '')}\nSuggestions:\n${L(o.assessment.proposals.map((p) => `${p.title}. ${p.why}`), 'none')}` }
        case 'tasks': { const t = c.tasks(); return `${t.parallel} of at most ${t.limit} running.\n${L(t.queue.slice(0, 25).map((q) => `${q.title} (${q.agent}): ${q.status.replace('_', ' ')}${q.blocked ? `. ${q.blocked}` : ''}`), 'The queue is empty.')}` }
        case 'decisions': return L(c.decisions.list(30).map((d) => `#${d.id} ${d.question}: ${d.status}${d.chosen ? `, chose “${d.chosen}”` : d.pick ? `, JARVIS leans to “${d.pick}”` : ''}`), 'No decisions yet.')
        case 'decision': { const d = c.decisions.get(id()); return `${d.question}\n${L(d.analysis.ranked.map((r) => `${r.name}: ${r.final.toFixed(1)} of 10 after risk (worst ${r.worst.toFixed(1)}, best ${r.best.toFixed(1)})`), '')}\n${d.analysis.why.join(' ')} ${d.analysis.warnings.join(' ')}${d.chosen ? `\nThe user chose “${d.options.find((o) => o.id === d.chosen)?.name}”. ${d.reason}${d.outcome ? ` Outcome: ${d.outcome}` : ''}` : ''}` }
        case 'research': return L(c.pipeline.list(20).map((p) => `#${p.id} ${p.question}: ${p.stage}, ${p.accepted} of ${p.found} findings accepted, ${p.sources} sources${p.error ? `. ${p.error}` : ''}`), 'No research yet.')
        case 'research_detail': { const p = c.pipeline.get(id()); return `${p.question} (${p.stage})\n${p.conclusion ? `Conclusion: ${p.conclusion}\n` : ''}${L(p.findings.map((f) => `${f.accepted ? '' : '[not accepted yet] '}${f.text}${f.source ? ` — ${f.source.title} ${f.source.url ?? ''} (reliability ${f.source.score} of 100)` : ' — no source found'}`), 'No findings.')}\n${p.conflicts.length ? `Possible conflicts: ${p.conflicts.length}` : ''}` }
        case 'improvements': return L(c.improve().proposals.map((p) => `${p.title} (${p.status.replace('_', ' ')}). Evidence: ${p.evidence.join('; ')}. Proposed: ${p.solution}`), 'Nothing stands out.')
        case 'measurements': { const m = c.improve(); return `Last ${m.measured.days} days: ${m.measured.tasks} finished agent tasks, ${m.measured.completion === null ? 'no completion rate yet' : `${Math.round(m.measured.completion * 100)}% completed`}, ${m.measured.errors} errors, ${m.measured.retries} retries, ${m.measured.tokens} tokens.\nRepeated mistakes:\n${L(m.mistakes.map((e) => `${e.where}: ${e.error} (${e.n} times)`), 'none')}` }
        case 'report': return reportMarkdown(c.liveReport('daily'))
        case 'weekly_report': return reportMarkdown(c.liveReport('weekly'))
        default: { const o = await c.overview(); return `${o.line} Health ${o.health.score ?? 'unknown'} of 100. ${o.counts.running} agent tasks running, ${o.counts.queued} queued, ${o.counts.objectives} objectives (${o.counts.behind} behind).\nNow:\n${L(o.now.map((n) => `${n.who}: ${n.what}. ${n.why}`), 'nothing')}\nWaiting for the user:\n${L(o.pending.slice(0, 8).map((p) => p.title), 'nothing')}\nFailed this week:\n${L(o.failed.map((f) => `${f.title}. ${f.why}`), 'nothing')}` }
      }
    }
  }),
  defineTool({
    name: 'centre_change',
    description: 'Add work to the Intelligence Centre. plan_objective: make a long-term objective with milestones, tasks and agents from the text (days optional). research: start a cited research pipeline on the question in text. decision: prepare a comparison of options for the question in text. start_milestone: give one milestone (id) to the agents. look: check the agents’ work for things to improve.',
    schema: z.object({ op: z.enum(['plan_objective', 'research', 'decision', 'start_milestone', 'look']), text: z.string().max(4000).optional(), id: z.number().int().positive().optional(), days: z.number().int().min(1).max(1500).optional() }),
    risk: 'confirm',
    category: 'workforce',
    describe: (i) => ({ title: { plan_objective: 'Create an objective', research: 'Start research', decision: 'Compare options', start_milestone: 'Give a milestone to the agents', look: 'Look for improvements' }[i.op], detail: i.text?.slice(0, 400) ?? (i.id ? `Number ${i.id}` : '') }),
    run: async (i, ctx) => {
      const c = need(ctx), t = () => { if (!i.text?.trim()) throw new Error('Say what it is about.'); return i.text }
      const show = (tab: string) => ctx.emit({ type: 'navigate', target: 'view:centre', tab })
      switch (i.op) {
        case 'plan_objective': { const p = await c.objectives.plan(t(), i.days ?? null, ctx.signal); const g = c.objectives.create(p, 'JARVIS'); show(`objectives:${g}`); return `Objective #${g} “${p.name}” created with ${p.milestones.length} milestones over ${p.days} days (${p.source === 'ai' ? 'planned with AI' : 'a standard plan, without AI'}): ${p.milestones.map((m) => m.name).join('; ')}. No agent has started; the user starts a milestone in the Intelligence Centre.` }
        case 'research': { const n = c.pipeline.add(t()); show(`research:${n}`); return `Research #${n} is queued. When it is ready, the user checks its findings.` }
        case 'decision': { const n = await c.decisions.think({ question: t() }); show(`strategy:${n}`); const d = c.decisions.get(n); return `Decision #${n}: ${d.options.map((o) => o.name).join(', ')}. ${d.analysis.why.join(' ')} ${d.analysis.warnings.join(' ')} The scores are estimates; the user decides.` }
        case 'start_milestone': { if (!i.id) throw new Error('Say which milestone (its number).'); const m = c.objectives.start(i.id); return `The agents have it (mission ${m.missionId.slice(0, 8)}).` }
        default: { const r = c.look(); return `${r.created} new proposal${r.created === 1 ? '' : 's'}, ${r.updated} updated. Nothing was changed.` }
      }
    }
  })
]
