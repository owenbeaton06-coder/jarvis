// WORKFLOWS 2.0 — the model. A workflow is a drawing of steps joined by arrows, without loops. Pure rules live
// here: checking a drawing, filling in {{values}}, deciding conditions and working out which step comes next.
// Running them for real is src/main/ops/flows.ts.
import { EVENTS, eventSpec, type EventType, type Payload } from './events'
import { nextRun } from '../jobs'

export type NodeType = 'trigger' | 'condition' | 'delay' | 'approval' | 'set' | 'transform' | 'ai' | 'notify' | 'task' | 'note' | 'memory' | 'file' | 'research' | 'report' | 'mission' | 'refresh' | 'tool'
export type Port = 'out' | 'yes' | 'no' | 'error'
export interface FlowNode { id: string; type: NodeType; name: string; x: number; y: number; config: Record<string, string>; retries?: number }
export interface FlowEdge { from: string; port: Port; to: string }
export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[] }
export interface Flow { id: number; name: string; description: string; enabled: boolean; graph: FlowGraph; version: number; template: string | null; updatedAt: string; runs: number; failures: number; lastRunAt: string | null; nextAt: string | null; paused: string | null }
export type StepStatus = 'pending' | 'running' | 'waiting' | 'retrying' | 'done' | 'failed' | 'skipped'
export interface StepState { node: string; status: StepStatus; port: Port | null; attempts: number; wakeAt: string | null; ask: { title: string; detail: string } | null; input: string | null; output: Record<string, unknown> | null; error: string | null; startedAt: string | null; finishedAt: string | null }
export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'cancelled'
export interface FlowRun { id: number; flowId: number; name: string; status: RunStatus; test: boolean; graph: FlowGraph; event: { type: string; data: Payload }; vars: Record<string, unknown>; depth: number; startedAt: string; finishedAt: string | null; error: string | null }

export interface FieldSpec { key: string; label: string; kind: 'text' | 'long' | 'choice' | 'number'; options?: { value: string; label: string }[]; required?: boolean; hint?: string }
export interface NodeSpec { label: string; group: 'Start' | 'Logic' | 'Data' | 'Actions'; what: string; fields: FieldSpec[]; ports: Port[]; /** What it gives to later steps. */ gives: string[] }
const opt = (...xs: string[]) => xs.map((value) => ({ value, label: value.replace(/_/g, ' ') }))
export const OPERATORS = ['equals', 'is not', 'contains', 'does not contain', 'starts with', 'is more than', 'is less than', 'is at least', 'is empty', 'is not empty'] as const
export type Operator = (typeof OPERATORS)[number]

export const NODES: Record<NodeType, NodeSpec> = {
  trigger: { label: 'Start', group: 'Start', what: 'What starts the workflow: an event, a schedule, or you.', ports: ['out'], gives: [], fields: [
    { key: 'on', label: 'Start when', kind: 'choice', required: true, options: [{ value: 'manual', label: 'I press Run' }, { value: 'schedule', label: 'On a schedule' }, ...Object.entries(EVENTS).map(([value, e]) => ({ value, label: e.label }))] },
    { key: 'schedule', label: 'Schedule', kind: 'text', hint: 'daily@08:00, weekdays@17:30, weekly:mon@09:00, every:6h' }] },
  condition: { label: 'Condition', group: 'Logic', what: 'Goes one way when it is true and the other way when it is not.', ports: ['yes', 'no'], gives: ['result'], fields: [
    { key: 'match', label: 'Needs', kind: 'choice', options: [{ value: 'all', label: 'every line to be true' }, { value: 'any', label: 'any line to be true' }] },
    { key: 'rules', label: 'Lines', kind: 'long', required: true, hint: 'One per line: value | operator | value. Example: {{event.severity}} | equals | high' }] },
  delay: { label: 'Wait', group: 'Logic', what: 'Waits, even if JARVIS is closed in between.', ports: ['out'], gives: [], fields: [{ key: 'amount', label: 'How long', kind: 'number', required: true }, { key: 'unit', label: 'Unit', kind: 'choice', options: opt('minutes', 'hours', 'days') }] },
  approval: { label: 'Ask me', group: 'Logic', what: 'Stops until you say yes or no.', ports: ['yes', 'no'], gives: ['approved'], fields: [{ key: 'question', label: 'Question', kind: 'long', required: true }] },
  set: { label: 'Save a value', group: 'Data', what: 'Keeps a value under a name, for {{vars.name}}.', ports: ['out'], gives: ['value'], fields: [{ key: 'name', label: 'Name', kind: 'text', required: true }, { key: 'value', label: 'Value', kind: 'long' }] },
  transform: { label: 'Change text', group: 'Data', what: 'Changes text or numbers.', ports: ['out'], gives: ['text'], fields: [
    { key: 'input', label: 'From', kind: 'long', required: true },
    { key: 'op', label: 'Do', kind: 'choice', required: true, options: [{ value: 'upper', label: 'make capitals' }, { value: 'lower', label: 'make small letters' }, { value: 'trim', label: 'remove outer spaces' }, { value: 'first', label: 'keep the first N characters' }, { value: 'line', label: 'take line number N' }, { value: 'replace', label: 'replace A with B' }, { value: 'count', label: 'count the lines' }, { value: 'date', label: 'write as a date' }, { value: 'field', label: 'take a field from JSON' }, { value: 'sum', label: 'add N' }] },
    { key: 'a', label: 'N, A or field name', kind: 'text' }, { key: 'b', label: 'B', kind: 'text' }] },
  ai: { label: 'Ask the AI', group: 'Data', what: 'Asks your AI provider. The answer is AI-written, so check it before relying on it.', ports: ['out'], gives: ['text'], fields: [{ key: 'prompt', label: 'What to ask', kind: 'long', required: true }] },
  notify: { label: 'Tell me', group: 'Actions', what: 'Shows a notification.', ports: ['out'], gives: [], fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }, { key: 'body', label: 'Text', kind: 'long' }, { key: 'level', label: 'Kind', kind: 'choice', options: [{ value: 'info', label: 'normal' }, { value: 'warn', label: 'important' }] }] },
  task: { label: 'Add a task', group: 'Actions', what: 'Adds a task to your list.', ports: ['out'], gives: ['id', 'title'], fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }, { key: 'notes', label: 'Notes', kind: 'long' }, { key: 'priority', label: 'Priority', kind: 'choice', options: opt('medium', 'low', 'high', 'critical') }, { key: 'days', label: 'Due in days', kind: 'number' }] },
  note: { label: 'Write a note', group: 'Actions', what: 'Saves a note.', ports: ['out'], gives: ['id', 'title'], fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }, { key: 'body', label: 'Text', kind: 'long', required: true }] },
  memory: { label: 'Suggest a memory', group: 'Actions', what: 'Puts it in the review list. It becomes a memory only when you approve it.', ports: ['out'], gives: ['id'], fields: [{ key: 'text', label: 'What to remember', kind: 'long', required: true }] },
  file: { label: 'Suggest a folder', group: 'Actions', what: 'Classifies a file and says where similar files are. It never moves anything.', ports: ['out'], gives: ['category', 'folder', 'why', 'text'], fields: [{ key: 'path', label: 'File', kind: 'text', required: true }] },
  research: { label: 'Save to research', group: 'Actions', what: 'Turns a finished research report into a research project with its sources.', ports: ['out'], gives: ['id', 'title', 'sources'], fields: [{ key: 'report', label: 'Report number', kind: 'text', required: true }] },
  report: { label: 'Diagnostic report', group: 'Actions', what: 'Collects what failed and why into a report.', ports: ['out'], gives: ['id', 'text'], fields: [{ key: 'title', label: 'Title', kind: 'text', required: true }] },
  mission: { label: 'Give agents a mission', group: 'Actions', what: 'Creates an Agent Workforce mission. Always asks you first, because it uses AI credit.', ports: ['out'], gives: ['id'], fields: [{ key: 'objective', label: 'Objective', kind: 'long', required: true }] },
  refresh: { label: 'Refresh the Command Centre', group: 'Actions', what: 'Reads everything again so the overview is current.', ports: ['out'], gives: [], fields: [] },
  tool: { label: 'Use a JARVIS tool', group: 'Actions', what: 'Uses one of JARVIS’s tools. Anything that changes something asks you first, every time.', ports: ['out'], gives: ['text'], fields: [{ key: 'tool', label: 'Tool', kind: 'text', required: true }, { key: 'input', label: 'Input (JSON)', kind: 'long', hint: '{"query": "{{event.title}}"}' }] }
}
export const portsOf = (n: FlowNode): Port[] => [...NODES[n.type].ports, ...(n.type === 'trigger' || n.type === 'condition' ? [] : (['error'] as Port[]))]
export const PORT_LABEL: Record<Port, string> = { out: 'then', yes: 'yes', no: 'no', error: 'if it fails' }

// ---------------- values ----------------

export interface Scope { event: Payload; vars: Record<string, unknown>; steps: Record<string, Record<string, unknown> | null> }
export function lookup(path: string, s: Scope): unknown {
  const [head, ...rest] = path.trim().split('.')
  const root: unknown = head === 'event' ? s.event : head === 'vars' ? s.vars : head === 'today' ? new Date().toISOString().slice(0, 10) : Object.hasOwn(s.steps, head) ? s.steps[head] : undefined
  return rest.reduce<unknown>((o, k) => (o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined), root)
}
const str = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
/** Fills {{event.title}}, {{vars.x}}, {{stepId.text}}. Unknown names become nothing. Values are never run as code. */
export const fill = (t: string | undefined, s: Scope): string => (t ?? '').replace(/\{\{([^{}]{1,80})\}\}/g, (_m, p: string) => str(lookup(p, s)))
/** The same inside JSON: values are escaped, so a file name with a quote cannot change the meaning. */
export function fillJson(t: string | undefined, s: Scope): unknown {
  if (!t?.trim()) return {}
  let v: unknown
  try { v = JSON.parse(t) } catch { throw new Error('The input is not valid JSON.') }
  const walk = (x: unknown): unknown => (typeof x === 'string' ? (/^\{\{[^{}]+\}\}$/.test(x) ? (lookup(x.slice(2, -2), s) ?? '') : fill(x, s)) : Array.isArray(x) ? x.map(walk) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x)
  return walk(v)
}
export const names = (t: string): string[] => [...t.matchAll(/\{\{([^{}]{1,80})\}\}/g)].map((m) => m[1].trim())

export function compare(a: string, op: string, b: string): boolean {
  const x = a.trim().toLowerCase(), y = b.trim().toLowerCase()
  const nx = Number(a), ny = Number(b)
  const nums = a.trim() !== '' && b.trim() !== '' && Number.isFinite(nx) && Number.isFinite(ny)
  switch (op as Operator) {
    case 'equals': return nums ? nx === ny : x === y
    case 'is not': return nums ? nx !== ny : x !== y
    case 'contains': return y !== '' && x.includes(y)
    case 'does not contain': return !x.includes(y)
    case 'starts with': return y !== '' && x.startsWith(y)
    case 'is more than': return nums && nx > ny
    case 'is less than': return nums && nx < ny
    case 'is at least': return nums ? nx >= ny : rank(x) >= 0 && rank(y) >= 0 && rank(x) >= rank(y)
    case 'is empty': return x === ''
    case 'is not empty': return x !== ''
    default: throw new Error(`Unknown comparison “${op}”.`)
  }
}
/** Severity and priority words can be compared too: high is at least medium. */
const rank = (w: string) => ['info', 'low', 'medium', 'high', 'critical'].indexOf(w)
export const parseRules = (t: string): { left: string; op: string; right: string }[] => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const p = l.split('|').map((x) => x.trim()); return { left: p[0] ?? '', op: p[1] ?? '', right: p.slice(2).join('|') } })
export function decide(config: Record<string, string>, s: Scope): boolean {
  const r = parseRules(config.rules ?? '').map((x) => compare(fill(x.left, s), x.op, fill(x.right, s)))
  return config.match === 'any' ? r.some(Boolean) : r.length > 0 && r.every(Boolean)
}
export function transform(c: Record<string, string>, s: Scope): string {
  const v = fill(c.input, s), a = fill(c.a, s), b = fill(c.b, s), n = Number(a)
  switch (c.op) {
    case 'upper': return v.toUpperCase()
    case 'lower': return v.toLowerCase()
    case 'trim': return v.trim()
    case 'first': if (!(n > 0)) throw new Error('N should be a number above 0.'); return v.slice(0, n)
    case 'line': return v.split('\n')[(n || 1) - 1] ?? ''
    case 'replace': if (!a) throw new Error('Say what to replace.'); return v.split(a).join(b)
    case 'count': return String(v.split('\n').filter((l) => l.trim()).length)
    case 'date': { const d = new Date(v); if (Number.isNaN(+d)) throw new Error(`“${v.slice(0, 40)}” is not a date.`); return d.toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' }) }
    case 'field': { let o: unknown; try { o = JSON.parse(v) } catch { throw new Error('That is not JSON.') } return str(a.split('.').reduce<unknown>((x, k) => (x !== null && typeof x === 'object' && Object.hasOwn(x, k) ? (x as Record<string, unknown>)[k] : undefined), o)) }
    case 'sum': { const r = Number(v) + n; if (!Number.isFinite(r)) throw new Error('Both should be numbers.'); return String(r) }
    default: throw new Error('Choose what to do with the text.')
  }
}
export const delayMs = (c: Record<string, string>): number => { const n = Number(c.amount) * ({ minutes: 60e3, hours: 3600e3, days: 86400e3 }[c.unit || 'minutes'] ?? 60e3); return Number.isFinite(n) && n > 0 && n <= 90 * 86400e3 ? n : 0 }

// ---------------- checking a drawing ----------------

export interface Problem { node: string | null; text: string; /** A warning does not stop it from being switched on. */ warn?: boolean }
export function checkGraph(g: FlowGraph, o: { tools?: { name: string }[] } = {}): Problem[] {
  const out: Problem[] = []
  const by = new Map(g.nodes.map((n) => [n.id, n]))
  if (by.size !== g.nodes.length) out.push({ node: null, text: 'Two steps have the same id.' })
  const starts = g.nodes.filter((n) => n.type === 'trigger')
  if (starts.length !== 1) out.push({ node: null, text: starts.length ? 'A workflow has only one start.' : 'Add a start.' })
  if (g.nodes.length < 2) out.push({ node: null, text: 'Add at least one step after the start.' })
  if (g.nodes.length > 60) out.push({ node: null, text: 'A workflow can have up to 60 steps.' })
  for (const e of g.edges) {
    const a = by.get(e.from), b = by.get(e.to)
    if (!a || !b) out.push({ node: null, text: 'An arrow points to a step that is gone.' })
    else if (!portsOf(a).includes(e.port)) out.push({ node: a.id, text: `“${a.name}” has no “${PORT_LABEL[e.port]}” exit.` })
    else if (b.type === 'trigger') out.push({ node: b.id, text: 'Nothing can lead back to the start.' })
  }
  if (order(g) === null) out.push({ node: null, text: 'The arrows go round in a circle. Remove one of them.' })
  const start = starts[0]
  if (start) {
    const c = start.config
    if (c.on === 'schedule' && !nextRun(c.schedule ?? '', new Date())) out.push({ node: start.id, text: 'That schedule is not understood. Try daily@08:00 or weekly:mon@09:00.' })
    if (c.on && c.on !== 'schedule' && c.on !== 'manual' && !eventSpec(c.on)) out.push({ node: start.id, text: 'That event no longer exists.' })
    const seen = reach(g, start.id)
    for (const n of g.nodes) if (!seen.has(n.id)) out.push({ node: n.id, text: `Nothing leads to “${n.name}”, so it never runs.`, warn: true })
  }
  const before = ancestors(g)
  const fields = start && eventSpec(start.config.on ?? '') ? Object.keys(eventSpec(start.config.on)!.fields).map((f) => f.replace('?', '')) : []
  for (const n of g.nodes) {
    const spec = NODES[n.type]
    if (!spec) { out.push({ node: n.id, text: 'Unknown kind of step.' }); continue }
    for (const f of spec.fields) if (f.required && !n.config[f.key]?.trim()) out.push({ node: n.id, text: `“${n.name}” needs “${f.label}”.` })
    if (n.type === 'delay' && n.config.amount && !delayMs(n.config)) out.push({ node: n.id, text: 'Wait between 1 minute and 90 days.' })
    if (n.type === 'condition') for (const r of parseRules(n.config.rules ?? '')) if (!OPERATORS.includes(r.op as Operator)) out.push({ node: n.id, text: `“${r.op || 'nothing'}” is not a comparison. Use one of: ${OPERATORS.join(', ')}.` })
    if (n.type === 'tool') {
      if (o.tools && n.config.tool && !o.tools.some((t) => t.name === n.config.tool)) out.push({ node: n.id, text: `JARVIS has no tool called “${n.config.tool}”, or workflows may not use it.` })
      if (n.config.input?.trim()) try { JSON.parse(n.config.input) } catch { out.push({ node: n.id, text: 'The input is not valid JSON.' }) }
    }
    for (const v of Object.values(n.config).flatMap(names)) {
      const [head, field] = v.split('.')
      if (head === 'today' || head === 'vars') continue
      if (head === 'event') { if (start?.config.on !== 'manual' && start?.config.on !== 'schedule' && field && !fields.includes(field)) out.push({ node: n.id, text: `The start event has no “${field}”. It has: ${fields.join(', ')}.` }) }
      else if (!by.has(head)) out.push({ node: n.id, text: `“{{${v}}}” points to a step that does not exist.` })
      else if (!before.get(n.id)?.has(head)) out.push({ node: n.id, text: `“${by.get(head)!.name}” does not come before “${n.name}”, so its value is empty.`, warn: true })
    }
  }
  return out
}
/** Steps in an order where everything comes after what leads to it, or null when there is a circle. */
export function order(g: FlowGraph): string[] | null {
  const need = new Map(g.nodes.map((n) => [n.id, 0]))
  for (const e of g.edges) if (need.has(e.to)) need.set(e.to, need.get(e.to)! + 1)
  const q = [...need].filter(([, n]) => !n).map(([id]) => id)
  const out: string[] = []
  while (q.length) { const id = q.shift()!; out.push(id); for (const e of g.edges) if (e.from === id && need.has(e.to)) { const n = need.get(e.to)! - 1; need.set(e.to, n); if (!n) q.push(e.to) } }
  return out.length === g.nodes.length ? out : null
}
function reach(g: FlowGraph, from: string): Set<string> { const s = new Set([from]); const q = [from]; while (q.length) { const id = q.pop()!; for (const e of g.edges) if (e.from === id && !s.has(e.to)) { s.add(e.to); q.push(e.to) } } return s }
function ancestors(g: FlowGraph): Map<string, Set<string>> { const m = new Map<string, Set<string>>(); for (const id of order(g) ?? []) { const s = new Set<string>(); for (const e of g.edges) if (e.to === id) { s.add(e.from); for (const x of m.get(e.from) ?? []) s.add(x) } m.set(id, s) } return m }

// ---------------- what comes next ----------------

/**
 * Which steps can start and which can never run now. A step waits for all its arrows: it runs once every one
 * of them is settled and at least one was taken; if none was taken it is skipped. That is how branches that run
 * side by side come back together without a special "join" step.
 */
export function plan(g: FlowGraph, st: Map<string, Pick<StepState, 'status' | 'port'>>): { ready: string[]; skip: string[]; finished: boolean } {
  const skipped = new Set([...st].filter(([, s]) => s.status === 'skipped').map(([id]) => id))
  const ready: string[] = []
  const skip: string[] = []
  const state = (id: string) => (skipped.has(id) ? 'skipped' : (st.get(id)?.status ?? 'pending'))
  for (const id of order(g) ?? []) {
    if (state(id) !== 'pending') continue
    const inn = g.edges.filter((e) => e.to === id)
    const of = inn.map((e) => {
      const s = state(e.from)
      if (s === 'skipped') return 'dead'
      if (s === 'done') return e.port === st.get(e.from)?.port ? 'taken' : 'dead'
      if (s === 'failed') return e.port === 'error' ? 'taken' : 'dead'
      return 'open'
    })
    if (!inn.length ? g.nodes.find((n) => n.id === id)?.type === 'trigger' : !of.includes('open') && of.includes('taken')) ready.push(id)
    else if (!of.includes('open')) (skip.push(id), skipped.add(id))
  }
  const live = [...st.values()].some((s) => s.status === 'running' || s.status === 'waiting' || s.status === 'retrying')
  return { ready, skip, finished: !live && !ready.length }
}
/** A run fails when a step failed and nothing was drawn to handle that. */
export const unhandled = (g: FlowGraph, st: Map<string, Pick<StepState, 'status'>>): string[] => [...st].filter(([id, s]) => s.status === 'failed' && !g.edges.some((e) => e.from === id && e.port === 'error')).map(([id]) => id)

// ---------------- ready-made workflows ----------------

const n = (id: string, type: NodeType, name: string, x: number, y: number, config: Record<string, string> = {}): FlowNode => ({ id, type, name, x, y, config })
const e = (from: string, to: string, port: Port = 'out'): FlowEdge => ({ from, to, port })
export interface Template { id: string; name: string; description: string; graph: FlowGraph }
export const TEMPLATES: Template[] = [
  { id: 'file-sort', name: 'Sort new documents', description: 'When a file appears in an indexed folder, classify it and suggest where it belongs. Nothing is moved.', graph: { nodes: [n('start', 'trigger', 'New file', 40, 140, { on: 'file.added' }), n('where', 'file', 'Suggest a folder', 300, 140, { path: '{{event.path}}' }), n('any', 'condition', 'Found a place?', 560, 140, { rules: '{{where.folder}} | is not empty |' }), n('tell', 'notify', 'Tell me', 820, 80, { title: 'Where “{{event.title}}” could go', body: '{{where.text}}' })], edges: [e('start', 'where'), e('where', 'any'), e('any', 'tell', 'yes')] } },
  { id: 'deadline', name: 'Deadline watch', description: 'When a project deadline is near, tell you, and add a task if only a day is left.', graph: { nodes: [n('start', 'trigger', 'Deadline near', 40, 160, { on: 'project.deadline' }), n('tell', 'notify', 'Tell me', 300, 80, { title: '{{event.title}} is due in {{event.days}} day(s)', body: 'Deadline: {{event.due}}', level: 'warn' }), n('soon', 'condition', 'One day left?', 300, 240, { rules: '{{event.days}} | is less than | 2' }), n('task', 'task', 'Final check task', 560, 240, { title: 'Final check: {{event.title}}', priority: 'high', days: '1' })], edges: [e('start', 'tell'), e('start', 'soon'), e('soon', 'task', 'yes')] } },
  { id: 'research-save', name: 'File finished research', description: 'When a research report is finished, make a research project from it with its sources.', graph: { nodes: [n('start', 'trigger', 'Research finished', 40, 140, { on: 'research.completed' }), n('save', 'research', 'Save to research', 300, 140, { report: '{{event.id}}' }), n('tell', 'notify', 'Tell me', 560, 140, { title: 'Research filed: {{save.title}}', body: '{{save.sources}} sources saved. Conclusions are still for you to draw.' })], edges: [e('start', 'save'), e('save', 'tell')] } },
  { id: 'memory-propose', name: 'Remember discoveries', description: 'When the Knowledge Graph suggests a strong connection, propose saving it. You decide in the memory review list.', graph: { nodes: [n('start', 'trigger', 'Connection suggested', 40, 140, { on: 'discovery.found' }), n('sure', 'condition', 'Strong enough?', 300, 140, { rules: '{{event.confidence}} | is at least | 0.8' }), n('mem', 'memory', 'Suggest a memory', 560, 140, { text: 'Possible connection (not confirmed): {{event.title}}. {{event.why}}' })], edges: [e('start', 'sure'), e('sure', 'mem', 'yes')] } },
  { id: 'failure-report', name: 'Explain failed automations', description: 'When a background job fails, collect what is known into a diagnostic report.', graph: { nodes: [n('start', 'trigger', 'Job failed', 40, 140, { on: 'job.failed' }), n('rep', 'report', 'Diagnostic report', 300, 140, { title: 'Why “{{event.title}}” failed' }), n('tell', 'notify', 'Tell me', 560, 140, { title: 'Report ready: {{event.title}}', body: '{{event.error}}', level: 'warn' })], edges: [e('start', 'rep'), e('rep', 'tell')] } },
  { id: 'project-refresh', name: 'Keep the overview fresh', description: 'When a project changes, refresh the Command Centre.', graph: { nodes: [n('start', 'trigger', 'Project changed', 40, 140, { on: 'project.updated' }), n('go', 'refresh', 'Refresh', 300, 140)], edges: [e('start', 'go')] } },
  { id: 'security-response', name: 'Serious security finding', description: 'When a high or critical finding appears, tell you and ask whether to make a task for it.', graph: { nodes: [n('start', 'trigger', 'Finding', 40, 140, { on: 'security.finding' }), n('bad', 'condition', 'High or critical?', 300, 140, { rules: '{{event.severity}} | is at least | high' }), n('ask', 'approval', 'Make a task?', 560, 140, { question: '{{event.title}}: {{event.observed}}. Add a task to deal with it?' }), n('task', 'task', 'Add a task', 820, 80, { title: 'Deal with: {{event.title}}', notes: '{{event.observed}}', priority: 'critical', days: '1' })], edges: [e('start', 'bad'), e('bad', 'ask', 'yes'), e('ask', 'task', 'yes')] } },
  { id: 'morning', name: 'Weekday planning note', description: 'Every weekday at 8, ask the AI for a short plan and save it as a note.', graph: { nodes: [n('start', 'trigger', 'Weekdays at 8', 40, 140, { on: 'schedule', schedule: 'weekdays@08:00' }), n('tasks', 'tool', 'Read my tasks', 300, 140, { tool: 'tasks_list', input: '{}' }), n('plan', 'ai', 'Make a plan', 560, 140, { prompt: 'Today is {{today}}. From these tasks only, write a five-line plan for today, most important first. Do not invent tasks.\n\n{{tasks.text}}' }), n('note', 'note', 'Save it', 820, 80, { title: 'Plan for {{today}}', body: '{{plan.text}}' }), n('fail', 'notify', 'Say it failed', 820, 220, { title: 'No plan today', body: 'The AI did not answer.' })], edges: [e('start', 'tasks'), e('tasks', 'plan'), e('plan', 'note'), e('plan', 'fail', 'error')] } }
]
export const blankGraph = (): FlowGraph => ({ nodes: [n('start', 'trigger', 'Start', 40, 140, { on: 'manual' })], edges: [] })
export const triggerOf = (g: FlowGraph): { on: EventType | 'manual' | 'schedule'; schedule: string } => { const c = g.nodes.find((x) => x.type === 'trigger')?.config ?? {}; return { on: (c.on ?? 'manual') as EventType, schedule: c.schedule ?? '' } }
