// Mission planning: JARVIS decomposes an objective into a task graph assigned to real agents, and decides
// whether a temporary specialist is worth creating. The AI's plan is only a proposal: it is validated
// against the organisation and the limits (see validatePlan). Without an AI provider a simpler rule-based
// plan sends the objective to the departments it mentions, labelled as such.
import type { Agent, Department, Plan, PlanTask, TaskKind } from '@shared/workforce'

export const PLAN_SYSTEM = `You are JARVIS, the central intelligence of an AI workforce. You break an objective into a small plan of tasks for your departments and agents.
Rules:
- Use existing agents whenever one fits (assign by its id). Assign a department without an agent only when no agent fits; its director will take it.
- Propose a temporary specialist ONLY when the objective needs expertise no listed agent has, and only if the mission has at least 2 tasks. Give it a short key and assign tasks to that key.
- Independent tasks have no dependencies so they run in parallel. A task depends on another only if it needs its result.
- Every task must produce a concrete, checkable deliverable. Research tasks must cite sources.
- Do not add a final summary/synthesis task: JARVIS adds and performs that itself.
- Financial work is informational only; never plan transactions. Never plan sending messages, publishing, deleting or spending money; at most plan to prepare them for the user's approval.
- Keep it minimal: the fewest tasks that fully achieve the objective.
Reply with JSON only.`

export function planPrompt(objective: string, departments: Department[], agents: Agent[], templates: Agent[], limits: { maxTasks: number; maxSpecialists: number }, context: string): string {
  const org = departments
    .map((d) => {
      const members = agents.filter((a) => a.departmentId === d.id)
      return `## ${d.name} (department id: ${d.id})\nObjective: ${d.objective}\n${members.map((a) => `- ${a.id}: ${a.name}${a.kind === 'director' ? ' [director]' : a.kind === 'temporary' ? ' [temporary]' : ''} — ${a.specialization} (capabilities: ${a.capabilities.join(', ')})`).join('\n')}`
    })
    .join('\n\n')
  return `Objective:\n${objective}\n\n${context ? `${context}\n\n` : ''}Organisation:\n${org}\n${templates.length ? `\nReusable specialist templates (propose a specialist with the same name to reuse one):\n${templates.map((t) => `- ${t.name} (${t.departmentId}): ${t.specialization}`).join('\n')}\n` : ''}\nLimits: at most ${limits.maxTasks} tasks and ${limits.maxSpecialists} new specialists.\nTask kinds: research, analysis, engineering, finance, business, operations, document, review.\n\nReturn: {"summary":"one paragraph: the approach","tasks":[{"key":"t1","title":"…","objective":"what exactly to do","deliverable":"what the output must contain","kind":"research","department":"research","agent":"web-research","dependsOn":[],"important":false}],"specialists":[{"key":"s1","name":"…","department":"research","role":"…","specialization":"…","capabilities":["…"],"why":"why no existing agent fits"}]}`
}

/** The first JSON object in a model reply (tolerates code fences and prose around it). */
export function parseJsonObject(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, '')
  const start = t.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inStr = false
  for (let i = start; i < t.length; i++) {
    const c = t[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(t.slice(start, i + 1))
      } catch {
        return null
      }
    }
  }
  return null
}

const DEPT_WORDS: [string, RegExp, TaskKind][] = [
  ['engineering', /\b(code|coding|software|bug|debug|app|website|web ?site|build|implement|repo(sitory)?|feature|tests?|refactor|api)\b/i, 'engineering'],
  ['finance', /\b(stocks?|portfolio|invest\w*|financ\w*|budget|valuation|money|savings|tickr|shares?|dividend|net worth)\b/i, 'finance'],
  ['business', /\b(business|market|opportunit\w*|startup|strategy|marketing|sales|business plan|product|pricing|competit\w*|customers?)\b/i, 'business'],
  ['operations', /\b(tasks?|deadlines?|schedule|calendar|organi[sz]e|files|workflow|project status|overdue|reminders?|coordinat\w*)\b/i, 'operations'],
  ['research', /\b(research|find|investigate|sources?|study|science|scientific|papers?|learn about|what is|who is|compare)\b/i, 'research']
]

/** Without AI: one task per department the objective mentions, for that department's director. */
export function rulePlan(objective: string, departments: Department[]): Plan {
  const active = new Set(departments.map((d) => d.id))
  const hits = DEPT_WORDS.filter(([d, re]) => active.has(d) && re.test(objective))
  const chosen = hits.length ? hits : DEPT_WORDS.filter(([d]) => d === 'research' && active.has(d))
  const fallback = chosen.length ? chosen : departments.slice(0, 1).map((d) => [d.id, /./, 'analysis' as TaskKind] as [string, RegExp, TaskKind])
  const tasks: PlanTask[] = fallback.map(([d, , kind], i) => {
    const dep = departments.find((x) => x.id === d)!
    return { key: `t${i + 1}`, title: `${dep.name}: ${objective.slice(0, 80)}`, objective: `${objective}\n\nCover the part of this objective that belongs to ${dep.name} (${dep.objective})`, deliverable: 'A report of what was found or done, with evidence', kind, department: d, agent: dep.directorId, dependsOn: [], important: false }
  })
  return { summary: `Rule-based plan (AI planning unavailable): the objective goes to ${tasks.map((t) => departments.find((d) => d.id === t.department)!.name).join(', ')}.`, tasks, specialists: [] }
}

export const SYNTHESIS_KEY = 'synthesis'

/** The report on several separate objectives. */
export function groupReportObjective(texts: string[]): string {
  return `Write one report on these objectives, from the task results only:\n${texts.map((t, i) => `${i + 1}. ${t}`).join('\n').slice(0, 2500)}\n\nOne section per objective, then what they mean together. Say each thing once. Where results disagree, say which one you accept and why, or that it stays open. Name what was not finished and what is not verified. Use only figures that are in the results.`
}

/** JARVIS's final task: combine the results, resolve conflicts, state what is verified. */
export function synthesisObjective(objective: string): string {
  return `Combine the results of every task into the final deliverable for the mission objective:\n${objective}\n\nResolve conflicting findings explicitly (say which you accept and why). State what was verified and what was not. Do not add claims the task results do not support. End with any actions that still need the user's approval.`
}
