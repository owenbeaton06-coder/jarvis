// THE INTELLIGENCE BUS: how JARVIS's systems hand things to each other. Every message names who sends it, who gets
// it and what it is about. One table says what is allowed; everything else is refused and the refusal is recorded.
// The Event Hub says what happened; the bus carries what one system wants another to do or know.
export const SYSTEMS = { brain: 'Brain', memory: 'Memory', intelligence: 'Intelligence', agents: 'Agents', automation: 'Automation', scientific: 'Scientific', tools: 'Tools', improvement: 'Self-Improvement', knowledge: 'Knowledge Graph', objectives: 'Objectives', research: 'Research' } as const
export type System = keyof typeof SYSTEMS
export const TOPICS = {
  'finding.share': 'A finding other agents may need',
  'objective.progress': 'Something happened on an objective',
  'improvement.signal': 'Something went wrong and may repeat',
  'research.request': 'A question worth researching',
  'memory.suggest': 'Something worth remembering',
  'mission.request': 'Work for the agents'
} as const
export type Topic = keyof typeof TOPICS
/** normal: any system. personal and finance: only systems cleared for it. */
export type Privacy = 'normal' | 'personal' | 'finance'
export interface BusMessage { id: number; at: string; topic: Topic; sender: System; recipient: System; subject: string; body: string; privacy: Privacy; ref: string; status: 'delivered' | 'refused' | 'failed'; note: string }

/** Who may send what to whom. A pair that is not listed is refused. */
const POLICY: Record<Topic, { to: System; from: System[] }> = {
  'finding.share': { to: 'agents', from: ['research', 'scientific', 'knowledge', 'intelligence', 'brain', 'objectives'] },
  'objective.progress': { to: 'objectives', from: ['agents', 'research', 'automation', 'brain'] },
  'improvement.signal': { to: 'improvement', from: ['agents', 'automation', 'tools', 'research', 'objectives', 'scientific'] },
  'research.request': { to: 'research', from: ['intelligence', 'agents', 'scientific', 'objectives', 'brain', 'knowledge'] },
  'memory.suggest': { to: 'memory', from: ['research', 'agents', 'objectives', 'brain', 'intelligence'] },
  'mission.request': { to: 'agents', from: ['objectives', 'intelligence', 'brain', 'automation'] }
}
const CLEARED: Record<Privacy, System[]> = { normal: Object.keys(SYSTEMS) as System[], personal: ['brain', 'memory', 'objectives'], finance: ['brain', 'intelligence', 'objectives'] }
export const PER_HOUR = 60

export function mayPass(m: { topic: string; sender: string; privacy: Privacy }, sentThisHour = 0): { ok: true; to: System } | { ok: false; why: string } {
  if (!Object.hasOwn(POLICY, m.topic)) return { ok: false, why: `There is no topic “${m.topic}”.` }
  const p = POLICY[m.topic as Topic]
  if (!p.from.includes(m.sender as System)) return { ok: false, why: `${SYSTEMS[m.sender as System] ?? m.sender} may not send “${m.topic}”.` }
  if (!CLEARED[m.privacy]?.includes(p.to)) return { ok: false, why: `${SYSTEMS[p.to]} is not cleared for ${m.privacy} information.` }
  if (sentThisHour >= PER_HOUR) return { ok: false, why: `More than ${PER_HOUR} of these in an hour; the rest are held back.` }
  return { ok: true, to: p.to }
}
/** The table as the interface shows it. */
export const policyRows = (): { topic: Topic; label: string; from: string[]; to: string }[] => (Object.keys(POLICY) as Topic[]).map((t) => ({ topic: t, label: TOPICS[t], from: POLICY[t].from.map((s) => SYSTEMS[s]), to: SYSTEMS[POLICY[t].to] }))

/** What an event from the Event Hub becomes on the bus. Null: it concerns nobody else. */
export function routeEvent(e: { type: string; data: Record<string, unknown> }): { topic: Topic; sender: System; subject: string; body: string }[] {
  const s = (k: string) => String(e.data[k] ?? '')
  const title = s('title')
  switch (e.type) {
    case 'mission.completed': return [{ topic: 'objective.progress', sender: 'agents', subject: `Mission completed: ${title}`, body: s('id') }]
    case 'mission.failed': return [{ topic: 'objective.progress', sender: 'agents', subject: `Mission failed: ${title}`, body: s('id') }, { topic: 'improvement.signal', sender: 'agents', subject: `Mission failed: ${title}`, body: s('error') }]
    case 'workflow.failed': return [{ topic: 'improvement.signal', sender: 'automation', subject: `Workflow failed: ${title}`, body: s('error') }]
    case 'job.failed': return [{ topic: 'improvement.signal', sender: 'automation', subject: `Background job failed: ${title}`, body: s('error') }]
    case 'research.finding': return [{ topic: 'finding.share', sender: 'research', subject: `Research “${s('project')}”`, body: title }]
    case 'science.event': return [{ topic: 'finding.share', sender: 'scientific', subject: 'Scientific Intelligence', body: title }]
    case 'discovery.found': return [{ topic: 'finding.share', sender: 'knowledge', subject: 'Possible connection, not confirmed', body: `${title}. ${s('why')}` }]
    default: return []
  }
}
