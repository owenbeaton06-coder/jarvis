// LEARNING FROM ITS OWN WORK. Turns what the agents, workflows and tools really did into proposals. Every
// proposal carries the figures it rests on, and none is made from too little data. Nothing here changes JARVIS.
export interface AgentWork { id: string; name: string; finished: number; completed: number; failed: number; retries: number; revisions: number; avgMs: number | null; tokens: number }
export interface Measures {
  days: number
  agents: AgentWork[]
  /** The same failure, counted. */
  errors: { where: string; error: string; n: number }[]
  workflows: { name: string; runs: number; failed: number }[]
  signals: { subject: string; n: number }[]
  /** Working parts nobody used in the period, by group. */
  unused: { agents: string[]; tools: number; toolsTotal: number }
  missions: number
  dailyTokens: { used: number; limit: number }
}
export interface Improvement { key: string; problem: string; evidence: string[]; solution: string; benefit: string; difficulty: 'low' | 'medium' | 'high'; risks: string; kind: 'investigate' | 'config' | 'code'; weight: number }
const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`

/** Two errors are the same if only ids, numbers, addresses or quoted names differ. */
export const sameError = (e: string): string => e.toLowerCase().replace(/https?:\/\/\S+/g, 'url').replace(/[“"'][^”"']{0,80}[”"']/g, 'x').replace(/\b[0-9a-f-]{8,}\b/g, 'id').replace(/\d+/g, 'n').replace(/\s+/g, ' ').trim().slice(0, 140)

export function improvements(m: Measures): Improvement[] {
  const out: Improvement[] = []
  for (const a of m.agents) {
    if (a.finished >= 4 && a.failed / a.finished >= 0.3) out.push({ key: `agent-fails:${a.id}`, problem: `${a.name} fails often`, evidence: [`${a.failed} of ${a.finished} finished tasks failed in ${m.days} days (${pct(a.failed, a.finished)})`], solution: 'Look at its failed tasks. Then change its instructions, give it a tool it lacks, or send that work to another agent.', benefit: 'More missions finish without your help.', difficulty: 'low', risks: 'New instructions can make other tasks worse. The old version stays in its history and can be restored.', kind: 'config', weight: 70 + a.failed })
    if (a.finished >= 4 && (a.retries + a.revisions) / a.finished >= 1) out.push({ key: `agent-rework:${a.id}`, problem: `${a.name} needs many second tries`, evidence: [`${a.retries} retries and ${a.revisions} revisions over ${a.finished} tasks`], solution: 'Make its tasks smaller, or say more clearly what a good result looks like.', benefit: 'Less waiting and less AI use.', difficulty: 'low', risks: 'Smaller tasks can mean more hand-overs.', kind: 'config', weight: 45 })
  }
  const timed = m.agents.filter((a) => a.avgMs !== null && a.completed >= 3)
  if (timed.length >= 3) {
    const mid = timed.map((a) => a.avgMs!).sort((x, y) => x - y)[Math.floor(timed.length / 2)]
    for (const a of timed.filter((x) => x.avgMs! > mid * 3 && x.avgMs! > 60_000).slice(0, 2)) out.push({ key: `agent-slow:${a.id}`, problem: `${a.name} is much slower than the others`, evidence: [`${Math.round(a.avgMs! / 1000)} s per task; the middle agent takes ${Math.round(mid / 1000)} s`], solution: 'Check whether it waits for a slow source or takes too many steps.', benefit: 'Missions finish sooner.', difficulty: 'medium', risks: 'Fewer steps can mean less thorough work.', kind: 'investigate', weight: 35 })
  }
  for (const e of m.errors.filter((x) => x.n >= 3).slice(0, 4)) out.push({ key: `repeat:${sameError(`${e.where} ${e.error}`).slice(0, 90)}`, problem: `The same mistake keeps happening in ${e.where}`, evidence: [`${e.n} times in ${m.days} days: ${e.error.slice(0, 200)}`], solution: 'Find the cause once and fix it, instead of trying again each time.', benefit: 'It stops coming back.', difficulty: 'medium', risks: 'The cause may be an outside service that cannot be fixed here.', kind: 'investigate', weight: 60 + e.n })
  for (const w of m.workflows.filter((x) => x.failed >= 2 && x.failed / x.runs >= 0.3).slice(0, 3)) out.push({ key: `workflow:${w.name}`, problem: `The workflow “${w.name}” fails often`, evidence: [`${w.failed} of ${w.runs} runs failed in ${m.days} days`], solution: 'Open its last failed run, fix that step, and test it before switching it back on.', benefit: 'The automation can be trusted.', difficulty: 'low', risks: 'None while testing: a test run changes nothing.', kind: 'config', weight: 55 + w.failed })
  // Only worth saying once the agents have really been used.
  if (m.missions >= 5 && m.unused.agents.length >= 10) out.push({ key: 'unused-agents', problem: `${m.unused.agents.length} agents were never used`, evidence: [`No task in ${m.days} days, across ${m.missions} missions: ${m.unused.agents.slice(0, 6).join(', ')}${m.unused.agents.length > 6 ? ' and others' : ''}`], solution: 'Archive the ones you do not need, or give them work that fits.', benefit: 'JARVIS plans with a shorter, clearer list.', difficulty: 'low', risks: 'Archived agents cannot take work until restored.', kind: 'config', weight: 15 })
  if (m.dailyTokens.limit && m.dailyTokens.used / m.dailyTokens.limit >= 0.85) out.push({ key: 'budget', problem: 'The agents nearly use up their daily AI budget', evidence: [`${m.dailyTokens.used.toLocaleString('en-CA')} of ${m.dailyTokens.limit.toLocaleString('en-CA')} tokens on the busiest day`], solution: 'Raise the limit, or run fewer missions a day.', benefit: 'Missions do not stop half way.', difficulty: 'low', risks: 'A higher limit can cost more with a paid provider.', kind: 'config', weight: 50 })
  return out.sort((a, b) => b.weight - a.weight)
}
