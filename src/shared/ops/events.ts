// JARVIS's event catalogue: the one documented list of things that can happen, with the fields each event
// carries. Modules never call each other to say "this happened": the Event Hub (src/main/ops/hub.ts) notices it
// from their records, checks the fields against this list, stores it and tells whoever listens.

export type FieldType = 'string' | 'number' | 'boolean'
export interface EventSpec {
  label: string
  group: 'Tasks & projects' | 'Knowledge' | 'Files' | 'Research' | 'Agents & automation' | 'Security & system' | 'People'
  /** Field name → type. A name ending in "?" may be empty. */
  fields: Record<string, FieldType>
}
const S = 'string' as const
const N = 'number' as const
const base = { id: S, title: S } as const

export const EVENTS = {
  'task.created': { label: 'A task is added', group: 'Tasks & projects', fields: { ...base, priority: S, 'due?': S, 'projectId?': N } },
  'task.completed': { label: 'A task is completed', group: 'Tasks & projects', fields: { ...base, priority: S, 'projectId?': N } },
  'task.due': { label: 'A task is due within a day', group: 'Tasks & projects', fields: { ...base, priority: S, due: S, 'projectId?': N } },
  'project.created': { label: 'A project is created', group: 'Tasks & projects', fields: { ...base, status: S } },
  'project.updated': { label: 'A project changes', group: 'Tasks & projects', fields: { ...base, status: S, 'due?': S } },
  'project.deadline': { label: 'A project deadline is near (7 days, then 1 day)', group: 'Tasks & projects', fields: { ...base, due: S, days: N } },
  'note.created': { label: 'A note is written', group: 'Knowledge', fields: { ...base } },
  'memory.saved': { label: 'A memory is saved', group: 'Knowledge', fields: { ...base, category: S } },
  'memory.suggested': { label: 'A memory waits for your approval', group: 'Knowledge', fields: { ...base, category: S } },
  'discovery.found': { label: 'The Knowledge Graph suggests a connection', group: 'Knowledge', fields: { ...base, why: S, confidence: N } },
  'notion.changed': { label: 'A Notion page changes', group: 'Knowledge', fields: { ...base, change: S, 'url?': S } },
  'file.added': { label: 'A new file appears in an indexed folder', group: 'Files', fields: { ...base, path: S } },
  'file.changed': { label: 'An indexed file changes', group: 'Files', fields: { ...base, path: S, change: S } },
  'research.completed': { label: 'A research report is finished', group: 'Research', fields: { ...base, question: S, sources: N } },
  'research.finding': { label: 'A finding is added to a research project', group: 'Research', fields: { ...base, project: S, 'projectId?': N } },
  'science.event': { label: 'Scientific Intelligence reports something notable', group: 'Research', fields: { ...base, kind: S, severity: S } },
  'opportunity.found': { label: 'Strategic Intelligence finds an opportunity', group: 'Research', fields: { ...base, category: S, priority: N } },
  'mission.completed': { label: 'An agent mission is completed', group: 'Agents & automation', fields: { ...base } },
  'mission.failed': { label: 'An agent mission fails', group: 'Agents & automation', fields: { ...base, 'error?': S } },
  'job.failed': { label: 'A background job fails', group: 'Agents & automation', fields: { ...base, kind: S, 'error?': S } },
  'workflow.failed': { label: 'A workflow fails', group: 'Agents & automation', fields: { ...base, runId: N, 'error?': S } },
  'security.finding': { label: 'Security or Anomaly Detection finds something', group: 'Security & system', fields: { ...base, severity: S, category: S, observed: S, confidence: N } },
  'package.vulnerable': { label: 'A package JARVIS uses has a known flaw', group: 'Security & system', fields: { ...base, package: S, severity: S } },
  'contact.added': { label: 'A contact is added', group: 'People', fields: { ...base, 'company?': S } }
} as const satisfies Record<string, EventSpec>

export type EventType = keyof typeof EVENTS
export const EVENT_TYPES = Object.keys(EVENTS) as EventType[]
export const eventSpec = (t: string): EventSpec | null => (Object.hasOwn(EVENTS, t) ? (EVENTS as Record<string, EventSpec>)[t] : null)
export type Payload = Record<string, string | number | boolean | null>
export interface OpsEvent {
  id: number
  type: EventType
  /** Which record, once: the same key is never delivered twice. */
  key: string
  at: string
  data: Payload
  /** The workflow that caused it, if one did, and how many workflows deep it is. */
  causedBy: number | null
  depth: number
}

/** Checks a payload against the catalogue: unknown fields are dropped, wrong or missing ones are refused. */
export function validateEvent(type: string, data: Record<string, unknown>): { ok: true; data: Payload } | { ok: false; problem: string } {
  const spec = eventSpec(type)
  if (!spec) return { ok: false, problem: `Unknown event “${type}”.` }
  const out: Payload = {}
  for (const [raw, t] of Object.entries(spec.fields)) {
    const optional = raw.endsWith('?')
    const f = optional ? raw.slice(0, -1) : raw
    const v = data[f]
    if (v === undefined || v === null || v === '') {
      if (!optional) return { ok: false, problem: `“${type}” needs “${f}”.` }
      out[f] = null
      continue
    }
    if (typeof v !== t || (t === 'number' && !Number.isFinite(v))) return { ok: false, problem: `“${f}” of “${type}” should be a ${t}.` }
    out[f] = typeof v === 'string' ? v.slice(0, 2000) : (v as number | boolean)
  }
  return { ok: true, data: out }
}
/** A made-up but valid payload, for test runs. Clearly named as a sample. */
export function sampleEvent(type: EventType): Payload {
  const words: Record<string, string> = { id: '0', title: 'Sample', priority: 'high', status: 'active', due: new Date(Date.now() + 86400_000).toISOString(), category: 'sample', severity: 'high', path: '/Sample/report.pdf', change: 'edited', question: 'Sample question', why: 'Sample reason', observed: 'Sample observation', error: 'Sample error', kind: 'sample', package: 'sample-package', project: 'Sample project', url: 'https://example.com', company: 'Sample Ltd' }
  return Object.fromEntries(Object.entries(EVENTS[type].fields).map(([f, t]) => { const k = f.replace('?', ''); return [k, (t as FieldType) === 'number' ? 1 : (t as FieldType) === 'boolean' ? true : (words[k] ?? 'sample')] }))
}
