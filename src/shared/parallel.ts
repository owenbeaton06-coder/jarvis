// PARALLEL EXECUTION: the rules, without side effects. Reading several objectives from one request, turning them into
// one task graph, deciding what goes first, measuring how parallel the work really was, and preparing the final report.
import { conflicts } from './centre/findings'
import { hasCycle, profileWords, type Agent, type PlanTask, type TaskKind, type WfTask } from './workforce'

// ---------------------------------------------------------------- several objectives
export interface GroupItem {
  text: string
  agentId?: string | null
  /** 1 urgent … 5 low; empty = the group's. */
  priority?: number | null
  deadline?: string | null
  /** Positions (from 0) of the objectives that must be finished first. */
  after?: number[]
  /** Objectives that share a label never run at the same time. */
  lock?: string | null
  /** A table or text the agent works with. */
  attachment?: { name: string; text: string } | null
}
export const MAX_ITEMS = 20
export const MAX_GROUP_TASKS = 40
export const MAX_ATTACHMENT = 400_000

/** "1. …", "- …", one per line, or separated by ";". A line may end in "(after 1, 2)". Lines indented under an item belong to it. */
export function splitObjectives(text: string): GroupItem[] {
  const lines = text.replace(/\r/g, '').split('\n')
  const BULLET = /^\s{0,3}(?:[-*•]|\d{1,2}[.)])\s+/
  const listed = lines.filter((l) => BULLET.test(l)).length
  let parts: string[]
  if (listed >= 2) {
    parts = []
    for (const l of lines) {
      if (BULLET.test(l)) parts.push(l.replace(BULLET, ''))
      else if (l.trim() && parts.length) parts[parts.length - 1] += ` ${l.trim()}`
    }
  } else {
    parts = lines.filter((l) => l.trim())
    if (parts.length === 1) parts = parts[0].split(/;\s+/)
  }
  return parts.map((p) => p.trim()).filter((p) => p.length >= 3).slice(0, MAX_ITEMS).map((p, i) => {
    const m = /\s*\(after ([\d\s,and&]+)\)\s*[.;]?$/i.exec(p)
    const after = m ? [...new Set((m[1].match(/\d+/g) ?? []).map((n) => Number(n) - 1))].filter((n) => n >= 0 && n !== i) : []
    return { text: (m ? p.slice(0, m.index) : p).trim(), ...(after.length ? { after } : {}) }
  })
}

/** A text that is clearly a numbered list ("1. … 2. …") as separate objectives; otherwise null. */
export function numbered(text: string): GroupItem[] | null {
  const lines = text.trim().split(/\r?\n/)
  if (!/^\s*1[.)]\s/.test(lines[0]) || lines.filter((l) => /^\s{0,3}\d{1,2}[.)]\s/.test(l)).length < 2) return null
  const items = splitObjectives(text)
  return groupProblems(items).length ? null : items
}

/** Why these objectives cannot be started, in words. Empty = fine. */
export function groupProblems(items: GroupItem[]): string[] {
  const out: string[] = []
  if (!items.length) out.push('Add at least one objective.')
  if (items.length > MAX_ITEMS) out.push(`At most ${MAX_ITEMS} objectives at once.`)
  items.forEach((x, i) => {
    if (x.text.trim().length < 5) out.push(`Objective ${i + 1} is too short.`)
    for (const a of x.after ?? []) if (a === i || a < 0 || a >= items.length) out.push(`Objective ${i + 1} waits for one that does not exist.`)
  })
  if (!out.length && hasCycle(items.map((x, i) => ({ key: String(i), dependsOn: (x.after ?? []).map(String) })))) out.push('These objectives wait for each other in a circle, so none could start.')
  return out
}

const KIND: Record<string, TaskKind> = { research: 'research', engineering: 'engineering', finance: 'finance', business: 'business', operations: 'operations' }
/** Only an agent that can read the web can be asked to cite it: a table or a file is analysis, not web research. */
export const kindFor = (departmentId: string | null, tools: string[] = []): TaskKind => {
  const k = KIND[departmentId ?? ''] ?? 'analysis'
  return k === 'research' && !tools.some((t) => /^web_|^fetch_|research/.test(t)) ? 'analysis' : k
}
const HINTS: [string, RegExp][] = [
  ['data-analysis', /\b(csv|spreadsheet|table|dataset|statistic\w*|average|median|correlat\w*|trend)\b/i],
  ['strategic-planning', /\b(plan|roadmap|strategy|prioriti\w*|milestone)\b/i],
  ['file-intelligence', /\b(files?|documents?|pdfs?)\b/i],
  ['web-research', /\b(research|find out|look up|sources?|compare|what is|who is|latest|news)\b/i]
]
const stem = (w: string) => w.replace(/(ing|ers?|ies|ed|es|s)$/, '')
/** The agent whose profile fits the text best. Ties go to the agent with less to do. Null: nobody fits. */
export function chooseAgent(text: string, agents: Pick<Agent, 'id' | 'name' | 'role' | 'specialization' | 'capabilities' | 'kind' | 'departmentId'>[], load: Record<string, number> = {}, not: string[] = []): string | null {
  const want = new Set((text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []).map(stem))
  const scored = agents.filter((a) => !not.includes(a.id)).map((a) => {
    const have = [...profileWords(a)].map(stem)
    const hit = have.filter((w) => want.has(w)).length
    const hint = HINTS.some(([id, re]) => id === a.id && re.test(text)) ? 2 : 0
    return { id: a.id, score: hit + hint - (a.kind === 'director' ? 0.5 : 0), load: load[a.id] ?? 0 }
  }).filter((x) => x.score >= 1)
  scored.sort((a, b) => b.score - a.score || a.load - b.load || a.id.localeCompare(b.id))
  return scored[0]?.id ?? null
}

/** A task of the finished graph; the plan of one objective may be several of these. */
export interface BuiltTask extends PlanTask { item: number; priority: number; deadline: string | null; locks: string[] }
/**
 * One graph from all objectives. An objective that waits for another one starts after the last tasks of that one, so
 * nothing starts early. Every objective keeps its own priority, deadline and lock.
 */
export function buildGraph(items: GroupItem[], plans: PlanTask[][], priority: number): BuiltTask[] {
  const key = (i: number, k: string) => (plans[i].length === 1 ? `o${i + 1}` : `o${i + 1}-${k}`)
  const sinks = plans.map((p, i) => p.filter((t) => !p.some((x) => x.dependsOn.includes(t.key))).map((t) => key(i, t.key)))
  return items.flatMap((it, i) => plans[i].map((t) => ({
    ...t, key: key(i, t.key), item: i, priority: it.priority ?? priority, deadline: it.deadline ?? null, locks: it.lock ? [it.lock] : [],
    dependsOn: t.dependsOn.length ? t.dependsOn.map((k) => key(i, k)) : [...new Set((it.after ?? []).flatMap((a) => sinks[a]))]
  })))
}

// ---------------------------------------------------------------- what goes first
/** How many unfinished tasks wait for each task, directly or not. */
export function downstream(tasks: Pick<WfTask, 'key' | 'dependsOn' | 'status'>[]): Map<string, number> {
  const kids = new Map<string, string[]>()
  for (const t of tasks) if (t.status !== 'completed' && t.status !== 'skipped') for (const d of t.dependsOn) kids.set(d, [...(kids.get(d) ?? []), t.key])
  const out = new Map<string, number>()
  for (const t of tasks) {
    const seen = new Set<string>(), todo = [...(kids.get(t.key) ?? [])]
    while (todo.length) { const k = todo.pop()!; if (!seen.has(k)) { seen.add(k); todo.push(...(kids.get(k) ?? [])) } }
    out.set(t.key, seen.size)
  }
  return out
}
/** Lower goes first: your priority, then deadlines, then what most others wait for. Waiting slowly raises a task, so nothing starves. */
export function rank(o: { priority: number; deadline: string | null; waitedMs: number; behind: number }, now: number): number {
  let r = o.priority
  if (o.deadline) { const left = Date.parse(o.deadline) - now; if (left < 2 * 3600_000) r = Math.min(r, 1) - 0.5; else if (left < 24 * 3600_000) r -= 1 }
  return r - Math.min(2, o.waitedMs / 600_000) - Math.min(0.5, o.behind * 0.1)
}

// ---------------------------------------------------------------- how parallel it really was
export interface RunSpan { start: number; end: number }
export interface Parallelism {
  /** Most tasks that ran at one moment. */
  peak: number
  /** Time during which at least one task ran. */
  busyMs: number
  /** All running times added up: how long it would have taken one after the other. */
  workMs: number
  /** workMs / busyMs. 1 = nothing overlapped. Null without runs. */
  speedup: number | null
}
/** Counted from recorded start and end times, never estimated. */
export function parallelism(runs: RunSpan[]): Parallelism {
  const ev = runs.filter((r) => r.end >= r.start).flatMap((r) => [[r.start, 1], [r.end, -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let n = 0, peak = 0, busy = 0, from = 0, work = 0
  for (const [t, d] of ev) { if (n === 0 && d > 0) from = t; n += d; if (n === 0) busy += t - from; peak = Math.max(peak, n) }
  for (const r of runs) work += Math.max(0, r.end - r.start)
  return { peak, busyMs: busy, workMs: work, speedup: busy ? Math.round((work / busy) * 100) / 100 : null }
}

// ---------------------------------------------------------------- one report from many results
export interface SynthesisPart { taskId: string; key: string; title: string; agent: string; status: WfTask['status']; verified: boolean | null; sources: string[] }
export interface Synthesis {
  parts: SynthesisPart[]
  /** Statements in two results that do not agree. */
  conflicts: { a: string; b: string; why: string; textA: string; textB: string }[]
  /** Statements more than one result makes: kept once. */
  repeated: number
  /** Figures in the report that no result contains. */
  unsupported: string[]
  /** Titles of tasks that did not finish. */
  missing: string[]
}
const sentences = (t: string) => t.replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?])\s+|\n+/).map((s) => s.replace(/^[\s#>*•\d.)-]+/, '').trim()).filter((s) => s.length >= 25 && s.length <= 500)
const bag = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9][a-z0-9.%-]{2,}/g) ?? []).map(stem))
/** Collects the results: sentences several tasks repeat are kept once, contradictions are listed, the length fits the model's limit. */
export function prepare(tasks: (Pick<WfTask, 'id' | 'key' | 'title' | 'result' | 'summary' | 'status' | 'verification' | 'evidence'> & { agent: string })[], maxChars: number): { synthesis: Synthesis; texts: Map<string, string> } {
  const done = tasks.filter((t) => t.status === 'completed' && t.result)
  const each = Math.max(400, Math.floor(maxChars / Math.max(1, done.length)))
  const kept: { task: string; text: string; words: Set<string> }[] = [], texts = new Map<string, string>()
  let repeated = 0
  // “40 dollars” and “90 dollars” are not the same statement, however alike the words are.
  const figures = (s: string) => (s.match(FIGURE) ?? []).map(norm).sort().join()
  for (const t of done) {
    let text = t.result!
    for (const s of sentences(text)) {
      const w = bag(s)
      const twin = kept.find((k) => k.task !== t.key && figures(k.text) === figures(s) && Math.min(k.words.size, w.size) >= 4 && [...w].filter((x) => k.words.has(x)).length / Math.max(k.words.size, w.size) >= 0.9)
      if (twin) { text = text.replace(s, ''); repeated++ } else kept.push({ task: t.key, text: s, words: w })
    }
    text = text.replace(/\n{3,}/g, '\n\n').trim()
    // The start and the end of a long result say the most.
    texts.set(t.key, text.length > each ? `${text.slice(0, Math.floor(each * 0.75))}\n…[shortened]…\n${text.slice(-Math.floor(each * 0.25))}` : text || t.summary || '')
  }
  const facts = kept.slice(0, 400).map((k, i) => ({ id: i, text: k.text, sourceId: null, accepted: true }))
  const clash: Synthesis['conflicts'] = []
  for (let from = 0; from < facts.length && clash.length < 12; from += 60) for (const c of conflicts(facts.slice(from, from + 80))) {
    const a = kept[c.a], b = kept[c.b]
    if (a.task !== b.task && !clash.some((x) => x.textA === a.text && x.textB === b.text)) clash.push({ a: a.task, b: b.task, why: c.why, textA: a.text, textB: b.text })
  }
  return {
    texts,
    synthesis: {
      parts: tasks.map((t) => ({ taskId: t.id, key: t.key, title: t.title, agent: t.agent, status: t.status, verified: t.verification?.passed ?? null, sources: t.evidence.filter((e) => e.type === 'url').map((e) => e.ref).slice(0, 8) })),
      conflicts: clash.slice(0, 12), repeated, unsupported: [], missing: tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled').map((t) => t.title)
    }
  }
}
const FIGURE = /(?<![\w.])[$€£]?\d[\d,]*(?:\.\d+)?\s?%?(?![\w])/g
const norm = (x: string) => x.replace(/[$€£,\s]/g, '').replace(/\.0+(?=%|$)/, '')
/** Figures of the report that appear in none of the results. Small counts and years are left out: they are often the writer's own. */
export function unsupportedFigures(report: string, sources: string[]): string[] {
  const have = new Set((sources.join('\n').match(FIGURE) ?? []).map(norm))
  const out = new Set<string>()
  for (const raw of report.match(FIGURE) ?? []) {
    const n = norm(raw), v = Number(n.replace('%', ''))
    if (!n || have.has(n) || have.has(n.replace('%', '')) || have.has(`${n}%`)) continue
    if (Number.isInteger(v) && !n.includes('%') && (v <= 31 || (v >= 1900 && v <= 2100))) continue
    out.add(raw.trim())
  }
  return [...out].slice(0, 12)
}

// ---------------------------------------------------------------- views
export interface RunRow { id: number; taskId: string; missionId: string; agentId: string | null; attempt: number; startedAt: string; endedAt: string | null; outcome: string; queuedMs: number; modelCalls: number; modelMs: number; heldBackMs: number; note: string }
export interface EngineState {
  /** Tasks that may run now, and why not more. */
  limit: number; max: number; why: string | null
  running: number; queued: number
  modelLimit: number; modelMax: number; modelActive: number; modelWaiting: number; coolingUntil: string | null
  cpu: number | null; memory: number | null; adaptive: boolean
}
export interface ParallelTask {
  id: string; key: string; missionId: string; mission: string; title: string; agentId: string | null; agent: string; status: WfTask['status']; held: boolean; stage: string; priority: number; deadline: string | null
  attempts: number; maxAttempts: number; error: string | null; needs: string[]; waitsFor: string | null; startedAt: string | null; completedAt: string | null; final: boolean; delegated: boolean
}
export interface ParallelView {
  at: string
  engine: EngineState
  tasks: ParallelTask[]
  groups: { id: string; title: string; status: string; shape: string; pausedReason: string | null; progress: number; done: number; total: number; parallel: Parallelism; createdAt: string; result: boolean }[]
  agents: { id: string; name: string; running: number; queued: number; done: number }[]
  runs: { id: number; taskId: string; title: string; agent: string; startedAt: string; endedAt: string | null; outcome: string; missionId: string }[]
  measured: Parallelism & { runs: number }
  processes: { name: string; cpu: number; memMb: number }[]
}
export interface TaskLog { task: ParallelTask & { objective: string; result: string | null; attachment: string | null }; runs: (RunRow & { agent: string })[]; messages: { at: string; from: string; to: string; type: string; subject: string; body: string }[]; calls: { at: string; model: string; purpose: string; input: number; output: number; ms: number; ok: boolean; error: string | null }[]; job: { at: string; message: string }[] }
