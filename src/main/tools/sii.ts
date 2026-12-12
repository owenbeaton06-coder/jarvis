// Self-Improvement Intelligence tools for the Brain: report on JARVIS's measured state and the user's
// development, and record proposals or self-ratings. No tool can approve, deploy, roll back or change
// governance — those stay with the user in Evolution Centre (and are enforced in the SII module).
import { z } from 'zod'
import { LEVELS, STATUS_LABEL } from '@shared/sii'
import { defineTool, type Tool, type ToolContext } from './registry'

const sii = (ctx: ToolContext) => {
  if (!ctx.sii) throw new Error('Self-Improvement Intelligence runs in the JARVIS Mac app.')
  return ctx.sii
}

export const siiTools: Tool[] = [
  defineTool({
    name: 'self_improvement_status',
    description: 'What JARVIS has measured about itself and is improving: capability scores (from evidence), open improvement proposals with their status, pending approvals, experiments, and verified improvements. Use when the user asks how JARVIS is doing or improving.',
    schema: z.object({}),
    risk: 'safe',
    category: 'evolution',
    describe: () => ({ title: 'Self-Improvement status', detail: 'measured state' }),
    run: async (_i, ctx) => {
      const s = sii(ctx)
      const props = s.store.proposals()
      const open = props.filter((p) => !['rejected', 'archived', 'verified', 'rolled_back'].includes(p.status))
      const caps = s.store.capabilities().filter((c) => c.assessment)
      const pending = s.store.approvals({ status: 'pending' })
      const scored = caps.filter((c) => c.assessment!.score !== null).sort((a, b) => a.assessment!.score! - b.assessment!.score!)
      return [
        `Governance: ${s.store.settings().governance.paused ? 'PAUSED' : 'active'}; last monitoring ${s.store.kv('lastMonitor') ?? 'never'}.`,
        scored.length ? `Capability scores (measured): ${scored.map((c) => `${c.name} ${Math.round(c.assessment!.score!)}`).join(', ')}.` : 'No capability has enough evidence for a score yet.',
        open.length ? `Open proposals: ${open.slice(0, 8).map((p) => `${p.id} “${p.title}” (${STATUS_LABEL[p.status]}, ${p.origin})`).join('; ')}.` : 'No open improvement proposals.',
        pending.length ? `Waiting for the user's approval in Evolution Centre: ${pending.map((a) => a.title).join('; ')}.` : 'Nothing awaits approval.',
        `Verified improvements: ${props.filter((p) => p.status === 'verified').length}.`
      ].join('\n')
    }
  }),
  defineTool({
    name: 'propose_improvement',
    description: 'Record an idea for improving JARVIS as a proposal (marked AI-generated) for the user to review in Evolution Centre. It does not approve or change anything. Give the risk level honestly: 0 observation, 1 low-risk/reversible, 2 code/dependency/schema/external configuration, 3 security/permissions/destructive.',
    schema: z.object({ title: z.string().min(3).max(200), description: z.string().min(10).max(2000), kind: z.enum(['investigate', 'code', 'model', 'config', 'research']), level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'evolution',
    describe: (i) => ({ title: 'Propose an improvement', detail: i.title }),
    run: async (i, ctx) => {
      const p = sii(ctx).evolution.propose(i, 'jarvis')
      return `Recorded ${p.id} “${p.title}” as an AI-generated proposal. The user reviews and approves it in Evolution Centre → Development; nothing changes until then.`
    }
  }),
  defineTool({
    name: 'development_status',
    description: "The user's personal development: skills with self-rated vs demonstrated levels, active development plans and their progress, and open insights with their evidence.",
    schema: z.object({}),
    risk: 'safe',
    category: 'evolution',
    describe: () => ({ title: 'Development status', detail: 'skills, plans, insights' }),
    run: async (_i, ctx) => {
      const h = sii(ctx).human
      const skills = h.skills()
      const plans = h.plans().filter((p) => p.status === 'active')
      const ins = h.insights('open')
      return [
        skills.length ? `Skills: ${skills.map((s) => `${s.name} (shown ${s.demonstratedLevel ? LEVELS[s.demonstratedLevel] : 'not yet assessed'}, self-rated ${s.selfLevel ? LEVELS[s.selfLevel] : '—'}, target ${LEVELS[s.targetLevel]})`).join('; ')}.` : 'No skills recorded yet.',
        plans.length ? `Plans: ${plans.map((p) => `“${p.objective}” ${p.steps.filter((x) => x.done).length}/${p.steps.length} steps`).join('; ')}.` : 'No active development plans.',
        ins.length ? `Insights: ${ins.slice(0, 5).map((x) => `${x.title} — ${x.body} (confidence ${Math.round(x.confidence * 100)}%)`).join(' | ')}` : 'No open insights.'
      ].join('\n')
    }
  }),
  defineTool({
    name: 'record_skill_self_rating',
    description: "Record the user's own rating of a skill they named (1 Beginner … 5 Expert). This is self-reported confidence, kept separate from demonstrated ability; it never claims the skill improved. Creates the skill if it does not exist.",
    schema: z.object({ skill: z.string().min(1).max(120), level: z.number().int().min(1).max(5), domain: z.string().max(80).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'evolution',
    describe: (i) => ({ title: 'Record a self-rating', detail: `${i.skill}: ${i.level}/5` }),
    run: async (i, ctx) => {
      const h = sii(ctx).human
      let s = h.skills().find((x) => x.name.toLowerCase() === i.skill.toLowerCase())
      if (!s) {
        const doms = h.domains()
        const d = (i.domain && doms.find((x) => x.name.toLowerCase().includes(i.domain!.toLowerCase()))) || doms.find((x) => x.key === 'learning')!
        s = h.addSkill({ domainId: d.id, name: i.skill })
      }
      h.assess(s.id, { kind: 'self', level: i.level })
      return `Recorded: you rate ${s.name} ${LEVELS[i.level]} (self-rating). Demonstrated ability is recorded separately, from evaluated work.`
    }
  })
]
