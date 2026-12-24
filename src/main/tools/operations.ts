// Operations in chat and voice: the timeline, workflows, the Research Workspace and JARVIS's own health.
// A workflow made here is always saved switched off: you look at it and switch it on yourself.
import { z } from 'zod'
import { EVENTS } from '@shared/ops/events'
import { TEMPLATES } from '@shared/ops/flow'
import { CATEGORIES, type Category } from '@shared/ops/timeline'
import { VERDICT_LABEL } from '@shared/ops/research'
import { defineTool, type Tool } from './registry'

const need = <T>(x: T | undefined): T => { if (!x) throw new Error('Operations run in the JARVIS Mac app.'); return x }
const L = (xs: string[], none: string) => (xs.length ? xs.map((x) => `• ${x}`).join('\n') : none)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const operationsTools: Tool[] = [
  defineTool({
    name: 'operations_status',
    description: 'What JARVIS itself is doing and has done. overview: agents, automations, memory, connections and health now. timeline: everything that happened, newest first, optionally by category, words and dates. failures: what failed in the last 7 days. health: checks of JARVIS’s own parts, slow or failing requests and known package flaws. recommendations: how JARVIS could be improved, with evidence. events: the latest events workflows can react to.',
    schema: z.object({ op: z.enum(['overview', 'timeline', 'failures', 'health', 'recommendations', 'events']), category: z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]).optional(), text: z.string().max(100).optional(), from: day.optional(), to: day.optional() }),
    risk: 'safe',
    category: 'system',
    describe: (i) => ({ title: `Operations: ${i.op}`, detail: i.text ?? '' }),
    run: async (i, ctx) => {
      const o = need(ctx.operations)
      const line = (e: { at: string; title: string; detail: string; source: string }) => `${new Date(e.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ${e.title}${e.detail ? `. ${e.detail.slice(0, 160)}` : ''} [${e.source}]`
      switch (i.op) {
        case 'timeline': return L(o.timeline.query({ ...(i.category ? { categories: [i.category] } : {}), text: i.text, from: i.from ? new Date(`${i.from}T00:00`).toISOString() : undefined, to: i.to ? new Date(+new Date(`${i.to}T00:00`) + 86400_000).toISOString() : undefined, limit: 40 }).entries.map(line), 'Nothing recorded matches.')
        case 'failures': return L(o.timeline.query({ from: new Date(Date.now() - 7 * 86400_000).toISOString(), limit: 200 }).entries.filter((e) => e.ok === false).slice(0, 25).map(line), 'Nothing failed in the last 7 days.')
        case 'health': return L(o.health.checks().map((c) => `${c.label}: ${c.state === 'ok' ? 'fine' : c.state === 'off' ? 'off' : c.state === 'warn' ? 'NEEDS ATTENTION' : 'BROKEN'}. ${c.detail}${c.fix ? ` ${c.fix}` : ''}`), '')
        case 'recommendations': return L(o.health.recommendations().map((r) => `${r.problem}. Evidence: ${r.evidence.join('; ')}. Proposed: ${r.solution} (complexity ${r.complexity}, risk ${r.risk})`), 'Nothing to improve stands out in what JARVIS measures.')
        case 'events': return L(o.hub.recent(30).map((e) => `${e.at.slice(0, 16).replace('T', ' ')} ${EVENTS[e.type].label}: ${JSON.stringify(e.data).slice(0, 200)}`), 'No events yet.')
        default: {
          const v = await o.overview()
          const p = <T,>(x: { ok: true; v: T } | { ok: false; why: string }, f: (v: T) => string) => (x.ok ? f(x.v) : `could not be read (${x.why})`)
          return [`Agents: ${p(v.agents, (a) => `${a.total}, ${a.active} working, ${a.missions} active missions, ${a.approvals} waiting for approval`)}`, `Automations: ${p(v.automations, (a) => `${a.on} workflows on, ${a.running} running, ${a.failed} failed this week, ${a.questions.length} waiting for the user`)}`, `Memory: ${p(v.memory, (m) => `${m.total} memories, ${m.week} new this week, ${m.pending} waiting for review`)}`, `This Mac: ${p(v.system, (s) => `processor ${Math.round(s.cpu)}%, memory ${Math.round(s.mem)}%`)}`, `Security: ${p(v.security, (s) => `score ${s.score ?? 'unknown'}, ${s.threats} open findings`)}`, `Not connected: ${p(v.connections, (c) => c.filter((x) => x.state !== 'ok').map((x) => x.label).join(', ') || 'nothing')}`, `JARVIS health: ${p(v.health, (h) => `${h.ok} fine, ${h.warn} need attention, ${h.bad} broken`)}`, `Unread notifications: ${v.unread}`].join('\n')
        }
      }
    }
  }),
  defineTool({
    name: 'workflows',
    description: `See the user’s workflows and their runs. list: all workflows. runs: recent runs. run_detail: every step of one run (id). waiting: questions a workflow is asking. templates: ready-made ones (${TEMPLATES.map((t) => t.id).join(', ')}).`,
    schema: z.object({ op: z.enum(['list', 'runs', 'run_detail', 'waiting', 'templates']), id: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'system',
    describe: (i) => ({ title: `Workflows: ${i.op.replace('_', ' ')}`, detail: '' }),
    run: async (i, ctx) => {
      const f = need(ctx.operations).flows
      switch (i.op) {
        case 'runs': return L(f.runs(i.id, 20).map((r) => `Run ${r.id} of “${r.name}”: ${r.status}${r.test ? ' (test)' : ''}, ${r.startedAt.slice(0, 16).replace('T', ' ')}${r.error ? `. ${r.error}` : ''}`), 'No runs yet.')
        case 'run_detail': { if (!i.id) return 'Say which run.'; const r = f.getRun(i.id); return `“${r.name}”: ${r.status}\n${L(r.steps.map((s) => `${r.graph.nodes.find((n) => n.id === s.node)?.name ?? s.node}: ${s.status}${s.error ? `. ${s.error}` : ''}`), '')}` }
        case 'waiting': return `${L(f.waiting().map((w) => `“${w.flow}” asks: ${w.title}. ${w.detail}`), 'Nothing is waiting.')}\nOnly the user can answer, in Command Centre → Workflows.`
        case 'templates': return L(TEMPLATES.map((t) => `${t.id}: ${t.name}. ${t.description}`), '')
        default: return L(f.list().map((w) => `${w.id}: “${w.name}”, ${w.enabled ? 'on' : 'off'}, ${w.graph.nodes.length} steps, ${w.runs} runs${w.description ? `. ${w.description}` : ''}`), 'No workflows yet. Offer a template.')
      }
    }
  }),
  defineTool({
    name: 'workflow_change',
    description: 'Add a workflow from a template (it is saved switched off), run one now, test one without doing anything for real, or switch one on or off.',
    schema: z.object({ op: z.enum(['add_template', 'run', 'test', 'on', 'off']), id: z.number().int().positive().optional(), template: z.string().max(40).optional() }),
    risk: 'confirm',
    category: 'system',
    // Switching one on lets it act later without you, so it always asks, whatever your settings say.
    escalate: (i) => (i.op === 'on' || i.op === 'run'),
    describe: (i, ctx) => { const n = i.id ? ctx.operations?.flows.get(i.id).name : i.template; return { title: { add_template: 'Add a workflow', run: 'Run a workflow now', test: 'Test a workflow', on: 'Switch a workflow on', off: 'Switch a workflow off' }[i.op], detail: n ?? '' } },
    run: async (i, ctx) => {
      const f = need(ctx.operations).flows
      if (i.op === 'add_template') { const w = f.fromTemplate(i.template ?? ''); return `Added “${w.name}” (${w.id}), switched off. The user can look at it in Command Centre → Workflows.` }
      if (!i.id) return 'Say which workflow.'
      if (i.op === 'run' || i.op === 'test') return `Started run ${f.run(i.id, { test: i.op === 'test' })}. Use workflows run_detail to see how it went.`
      const w = f.enable(i.id, i.op === 'on')
      return `“${w.name}” is ${w.enabled ? 'on' : 'off'}.`
    }
  }),
  defineTool({
    name: 'research_workspace',
    description: 'The user’s own research projects: questions, hypotheses, sources with a credibility score, findings and what the evidence says so far. list, or open one by id. AI-suggested findings that the user has not accepted do not count as evidence: say so.',
    schema: z.object({ op: z.enum(['list', 'open', 'references']), id: z.number().int().positive().optional() }),
    risk: 'safe',
    category: 'web',
    describe: (i) => ({ title: 'Research Workspace', detail: i.id ? `Project ${i.id}` : '' }),
    run: async (i, ctx) => {
      const r = need(ctx.operations).research
      if (i.op === 'list' || !i.id) return L(r.list().map((p) => `${p.id}: “${p.title}” (${p.topic}, ${p.status}), ${p.sources} sources, ${p.findings} findings, ${p.open} open questions`), 'No research projects yet.')
      if (i.op === 'references') return r.export(i.id, 'references') || 'No sources yet.'
      const p = r.get(i.id)
      return [`${p.project.title}: ${p.project.goal}`, `Hypotheses:\n${L(p.hypotheses.map((h) => `${h.text}: ${VERDICT_LABEL[h.weighing.verdict]}. ${h.weighing.why}`), 'none')}`, `Open questions:\n${L(p.questions.filter((q) => q.open).map((q) => q.text), 'none')}`, `Findings:\n${L(p.findings.slice(0, 30).map((f) => `${f.accepted ? '' : '[AI suggestion, not accepted] '}${f.text}${f.sourceId ? ` (source: ${p.sources.find((s) => s.id === f.sourceId)?.title ?? 'removed'})` : ' (no source)'}`), 'none')}`, `Sources:\n${L(p.sources.slice(0, 30).map((s) => `${s.title} (${s.score}/100${s.yours ? ', the user’s rating' : ''})`), 'none')}`, p.project.conclusion ? `The user’s conclusion: ${p.project.conclusion}` : 'No conclusion yet.'].join('\n\n')
    }
  }),
  defineTool({
    name: 'research_add',
    description: 'Add to the Research Workspace: start a project, or add a question, hypothesis, source (web address or DOI), or a note to one. Never add a finding or conclusion for the user.',
    schema: z.object({ what: z.enum(['project', 'question', 'hypothesis', 'source', 'note']), id: z.number().int().positive().optional(), text: z.string().min(1).max(2000) }),
    risk: 'confirm',
    category: 'web',
    describe: (i) => ({ title: `Research: add a ${i.what}`, detail: i.text }),
    run: async (i, ctx) => {
      const r = need(ctx.operations).research
      if (i.what === 'project') return `Started research project ${r.create({ title: i.text.slice(0, 200) })}.`
      if (!i.id) return 'Say which research project.'
      if (i.what === 'source') { const s = await r.addSource(i.id, { ref: i.text }); return `Source added. ${s.note}` }
      if (i.what === 'question') r.addQuestion(i.id, i.text.slice(0, 500)); else if (i.what === 'hypothesis') r.addHypothesis(i.id, i.text.slice(0, 500)); else r.addNote(i.id, i.text)
      return 'Added.'
    }
  })
]
