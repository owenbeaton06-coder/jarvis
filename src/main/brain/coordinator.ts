// BRAIN — the coordination plan for a request. It uses the same router and tool registry the conversation
// uses (no second brain): which tool groups the request needs, which branches own them, which of the ten
// systems take part, whether an AGENT mission fits, whether AUTOMATION can repeat it, which tools would
// need the user's approval, and how SELF IMPROVEMENT will judge the result. Deterministic and explainable.
import { BRANCHES, BRANCH_IDS, type BranchId } from '@shared/branches'
import { SYSTEM, systemOf, type BrainPlan, type SystemId } from '@shared/systems'
export type { BrainPlan }
import type { OperatingMode } from '@shared/types'

export interface ToolFact {
  name: string
  risk: 'safe' | 'confirm' | 'always-confirm'
  mode: string
  category: string
}

/** An explicit schedule wins over a general "keep watching" phrase when both are present. */
const FREQ = /\b(every (?:day|morning|evening|night|week|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|month|hour|\d+ (?:minutes?|hours?|days?))|daily|weekly|monthly|hourly|each (?:day|week|month|morning)|on a schedule)\b/i
const ONGOING = /\b(keep (?:an eye on|watching|monitoring|tracking)|monitor|watch for|alert me when|notify me when|whenever|recurring)\b/i
const RECUR = { exec: (t: string) => FREQ.exec(t) ?? ONGOING.exec(t), test: (t: string) => FREQ.test(t) || ONGOING.test(t) }
const MULTI = /\b(comprehensive|in-depth|in depth|full report|deep dive|thorough|research and|compare .{3,60} and|multi-?part|end-to-end|build (?:me )?(?:an?|the) (?:app|application|website|tool|program)|plan and (?:build|execute)|investigate|analy[sz]e .{3,60} and (?:write|produce|recommend))\b/i
const SPEAK = /\b(say it|read (?:it )?(?:aloud|out)|tell me out loud|speak|voice|out loud)\b/i

function intentOf(text: string): string {
  const t = text.trim().toLowerCase()
  if (/^(what|who|when|where|why|how|which|is|are|does|do|can|should)\b/.test(t)) return 'question'
  if (RECUR.test(t)) return 'ongoing task'
  if (MULTI.test(t)) return 'multi-part objective'
  if (/^(make|create|build|write|draft|compose|generate|design|plan)\b/.test(t)) return 'creation'
  if (/^(open|show|go to|take me)\b/.test(t)) return 'navigation'
  return 'instruction'
}

const ROLE: Record<SystemId, string> = {
  brain: 'interprets the request, plans, coordinates and synthesises the answer',
  memory: 'retrieves relevant memories, past research and preferences; stores what is learned',
  voice: 'speaks the result',
  intelligence: 'provides the specialised knowledge and analysis',
  spatial: 'perceives the environment or works in 3D (with your permission)',
  automation: 'schedules it to repeat and monitors the runs',
  evolution: 'evaluates the quality of the result and records the outcome',
  science: 'runs the scientific research',
  integrations: 'executes through the tool registry and external services',
  workforce: 'delegates the parts to specialised agents and verifies their work'
}

/** BRAIN's plan for a request (route, systems, agent, automation, approval, evaluation). */
export function planRequest(text: string, mode: OperatingMode, route: (t: string, m: OperatingMode) => Set<string>, tools: ToolFact[]): BrainPlan {
  const groups = [...route(text, mode)]
  const branches = BRANCH_IDS.filter((b) => BRANCHES[b].groups.some((g) => groups.includes(g)))
  const inScope = tools.filter((t) => groups.includes(t.category) && t.mode !== 'deny')
  const needsApproval = inScope.filter((t) => t.risk === 'always-confirm' || t.mode === 'ask')
  const recur = RECUR.exec(text)
  const multi = MULTI.test(text) || (text.match(/\b(and|then|also)\b/gi)?.length ?? 0) >= 3
  const speak = mode === 'voice' || SPEAK.test(text)
  const ids = new Set<SystemId>(['brain', 'memory'])
  for (const b of branches) ids.add(systemOf(b))
  if (inScope.length) ids.add('integrations')
  if (multi) ids.add('workforce')
  if (recur) ids.add('automation')
  if (speak) ids.add('voice')
  if (multi || recur) ids.add('evolution')
  const order: SystemId[] = ['brain', 'workforce', 'intelligence', 'science', 'spatial', 'memory', 'integrations', 'automation', 'evolution', 'voice']
  const systems = order.filter((s) => ids.has(s)).map((id) => ({ id, name: SYSTEM[id].name.toUpperCase(), role: ROLE[id] }))
  const steps = [
    `BRAIN interprets it as a ${intentOf(text)}${groups.length > 1 ? ` touching ${groups.filter((g) => g !== 'memory').join(', ') || 'general conversation'}` : ''}.`,
    ...(multi ? ['AGENT splits it into tasks for specialised agents (planned, run in parallel where independent, each verified).'] : []),
    ...systems.filter((s) => !['brain', 'workforce', 'automation', 'evolution', 'voice', 'memory', 'integrations'].includes(s.id)).map((s) => `${s.name} ${s.role}.`),
    'MEMORY retrieves relevant memories and past work.',
    ...(inScope.length ? [`TOOLS runs it through ${inScope.length} registered tool(s)${needsApproval.length ? `; ${needsApproval.length} would ask for your approval first` : ''}.`] : []),
    ...(recur ? [`AUTOMATION can schedule it (${recur[0]}) and monitor every run.`] : []),
    ...(multi || recur ? ['SELF IMPROVEMENT evaluates the result and records whether it met the goal.'] : []),
    'BRAIN synthesises the answer.',
    ...(speak ? ['VOICE speaks it.'] : [])
  ]
  return {
    request: text,
    intent: intentOf(text),
    groups,
    branches,
    systems,
    tools: { total: inScope.length, safe: inScope.filter((t) => t.risk === 'safe').length, confirm: inScope.filter((t) => t.risk !== 'safe').length, approval: needsApproval.map((t) => t.name).slice(0, 12) },
    agent: { recommended: multi, why: multi ? 'A multi-part objective: parallel specialists with verification do it better than one turn.' : 'A single turn can answer it; no mission needed.' },
    automation: { possible: !!recur, why: recur ? `It asks for something ongoing (“${recur[0]}”).` : 'Nothing in it repeats.', recur: recur?.[0] ?? null },
    approval: { required: needsApproval.length > 0, why: needsApproval.length ? `Tools that act on your behalf ask first: ${needsApproval.slice(0, 5).map((t) => t.name).join(', ')}${needsApproval.length > 5 ? '…' : ''}.` : 'Only read-only or pre-approved tools are involved.' },
    steps,
    evaluation: [multi ? 'Every agent task is verified against its acceptance criteria before synthesis.' : 'The answer is checked against the question and cited sources.', ...(recur ? ['Each scheduled run is recorded with its outcome; repeated failures are flagged.'] : []), 'Tool errors and latency are recorded for SELF IMPROVEMENT.']
  }
}
