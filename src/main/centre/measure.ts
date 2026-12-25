// What really happened, read from JARVIS's own records: the figures behind the improvement proposals and the
// daily and weekly operations reports. Everything here is a query; nothing is estimated.
import type Database from 'better-sqlite3'
import { assess } from '@shared/centre/objective'
import { sameError, type Measures } from '@shared/centre/improve'
import type { OpsReport } from '@shared/centre/report'
import type { PerformanceService } from '../performance/service'
import type { WorkforceService } from '../workforce/service'
import type { Operations } from '../ops/service'
import type { ToolRegistry } from '../tools/registry'

type Row = Record<string, unknown>
const DAY = 86400_000
export interface MeasureDeps { db: Database.Database; wf: () => WorkforceService; perf: PerformanceService; ops: () => Operations; registry: ToolRegistry; now: () => Date }
const all = (db: Database.Database, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[]

export function unusedTools(d: MeasureDeps, days = 90): { unused: string[]; total: number } {
  const used = new Set(all(d.db, 'SELECT DISTINCT tool FROM activity_log WHERE created_at >= ?', new Date(+d.now() - days * DAY).toISOString()).map((r) => String(r.tool)))
  const info = d.registry.info().filter((t) => t.mode !== 'deny')
  return { unused: info.filter((t) => !used.has(t.name)).map((t) => t.name).sort(), total: info.length }
}
export function measure(d: MeasureDeps, days = 30): Measures {
  const since = new Date(+d.now() - days * DAY).toISOString(), wf = d.wf()
  const agents = wf.store.agents({ templates: false }).filter((a) => a.kind !== 'temporary').map((a) => ({ id: a.id, name: a.name, ...wf.store.agentStats(a.id, since) }))
  const errs = new Map<string, { where: string; error: string; n: number }>()
  const add = (where: string, error: string) => { const k = `${where}|${sameError(error)}`; const x = errs.get(k); if (x) x.n++; else errs.set(k, { where, error: error.slice(0, 300), n: 1 }) }
  for (const r of all(d.db, 'SELECT agent_id, error FROM wf_tasks WHERE error IS NOT NULL AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1000', since)) add(wf.store.nameOf(r.agent_id as string | null), String(r.error))
  for (const r of all(d.db, "SELECT j.title, e.message FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE e.status = 'failed' AND j.kind <> 'mission' AND e.at >= ? ORDER BY e.at DESC LIMIT 1000", since)) add(`“${String(r.title)}”`, String(r.message))
  const tools = unusedTools(d), usage = wf.store.usageSummary(since)
  return {
    days, agents, errors: [...errs.values()].sort((a, b) => b.n - a.n),
    workflows: all(d.db, "SELECT name, count(*) AS runs, sum(status = 'failed') AS failed FROM ops_runs WHERE test = 0 AND started_at >= ? GROUP BY name", since).map((r) => ({ name: String(r.name), runs: Number(r.runs), failed: Number(r.failed) })),
    signals: all(d.db, "SELECT subject, count(*) AS n FROM ic_bus WHERE topic = 'improvement.signal' AND at >= ? GROUP BY subject ORDER BY n DESC LIMIT 20", since).map((r) => ({ subject: String(r.subject), n: Number(r.n) })),
    unused: { agents: agents.filter((a) => !a.finished).map((a) => a.name), tools: tools.unused.length, toolsTotal: tools.total },
    missions: Number(all(d.db, "SELECT count(*) AS n FROM wf_missions WHERE status IN ('completed', 'failed') AND updated_at >= ?", since)[0].n),
    dailyTokens: { used: Math.max(0, ...usage.byDay.map((x) => x.tokens)), limit: wf.settings().dailyTokens }
  }
}
/** What comes up next, from dates you or JARVIS set. */
export function upcoming(d: MeasureDeps, days = 7, limit = 12): { title: string; when: string; kind: string }[] {
  const from = new Date(+d.now()), to = new Date(+from + days * DAY)
  const tasks = all(d.db, 'SELECT title, due_at AS at FROM tasks WHERE completed_at IS NULL AND due_at IS NOT NULL AND due_at >= ? AND due_at < ? ORDER BY due_at LIMIT ?', from.toISOString(), to.toISOString(), limit).map((r) => ({ title: String(r.title), when: String(r.at), kind: 'Task' }))
  const ms = d.perf.views().filter((g) => g.status === 'active').flatMap((g) => [...g.milestones.filter((m) => m.status !== 'completed' && m.deadline).map((m) => ({ title: `${m.name} (${g.name})`, when: m.deadline!, kind: 'Milestone' })), ...(g.targetDate ? [{ title: g.name, when: g.targetDate, kind: 'Objective' }] : [])]).filter((x) => { const t = new Date(`${x.when.slice(0, 10)}T23:59`).getTime(); return t >= +from && t <= +to })
  return [...tasks, ...ms].sort((a, b) => a.when.localeCompare(b.when)).slice(0, limit)
}
const says = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })
export function operationsReport(d: MeasureDeps, kind: 'daily' | 'weekly', from: Date, to: Date): OpsReport {
  const a = from.toISOString(), b = to.toISOString(), wf = d.wf(), ops = d.ops()
  const one = (sql: string) => Number(all(d.db, sql, a, b)[0].n ?? 0)
  const last = new Date(+to - 1)
  const missions = all(d.db, "SELECT title, completed_at AS at FROM wf_missions WHERE status = 'completed' AND completed_at >= ? AND completed_at < ? ORDER BY completed_at", a, b)
  const seen = ops.timeline.query({ from: a, to: b, limit: 200 }).entries.filter((e) => e.at >= a && e.at < b)
  return {
    kind, from: a, to: b, label: kind === 'daily' ? from.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : `${from.toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })} to ${last.toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}`,
    accomplished: [
      ...missions.map((r) => ({ at: String(r.at), title: String(r.title), by: 'Agents' })),
      ...all(d.db, "SELECT m.name, g.name AS goal, m.completed_at AS at FROM goal_milestones m JOIN goals g ON g.id = m.goal_id WHERE m.completed_at >= ? AND m.completed_at < ?", a, b).map((r) => ({ at: String(r.at), title: `Milestone “${String(r.name)}” of ${String(r.goal)}`, by: 'Objectives' })),
      ...all(d.db, "SELECT question, updated_at AS at FROM ic_pipeline WHERE stage = 'done' AND updated_at >= ? AND updated_at < ?", a, b).map((r) => ({ at: String(r.at), title: `Research: ${String(r.question)}`, by: 'Research' })),
      ...all(d.db, 'SELECT title, completed_at AS at FROM tasks WHERE completed_at >= ? AND completed_at < ? ORDER BY completed_at LIMIT 25', a, b).map((r) => ({ at: String(r.at), title: String(r.title), by: 'You' }))
    ].sort((x, y) => x.at.localeCompare(y.at)),
    discoveries: seen.filter((e) => e.category === 'discovery').slice(0, 12).map((e) => ({ title: e.title, source: e.source })),
    objectives: d.perf.views().filter((g) => g.status === 'active').map((g) => { const s = assess(g, d.now()); return { id: g.id, name: g.name, progress: Math.round(g.progress), pace: s.pace, due: g.targetDate, reasons: s.reasons.slice(0, 2) } }),
    agents: all(d.db, "SELECT agent_id, sum(status = 'completed') AS ok, sum(status = 'failed') AS bad, sum(used_input + used_output) AS tokens FROM wf_tasks WHERE status IN ('completed', 'failed') AND updated_at >= ? AND updated_at < ? GROUP BY agent_id ORDER BY ok DESC", a, b).map((r) => ({ name: wf.store.nameOf(r.agent_id as string | null), completed: Number(r.ok), failed: Number(r.bad), tokens: Number(r.tokens ?? 0) })),
    failures: seen.filter((e) => e.ok === false).slice(0, 20).map((e) => ({ at: e.at, title: `${e.title} (${e.source})`, why: e.detail.slice(0, 240) })),
    problems: ops.health.checks().filter((c) => c.state === 'warn' || c.state === 'bad').map((c) => ({ title: c.label, detail: c.detail })),
    improvements: all(d.db, "SELECT title, status FROM sii_proposals WHERE created_at >= ? AND created_at < ? ORDER BY priority DESC LIMIT 10", a, b).map((r) => ({ title: String(r.title), status: String(r.status).replace(/_/g, ' ') })),
    next: upcoming(d, kind === 'daily' ? 3 : 7).map((x) => ({ title: x.title, when: says(x.when) })),
    totals: { missions: missions.length, missionsFailed: one("SELECT count(*) AS n FROM wf_missions WHERE status = 'failed' AND updated_at >= ? AND updated_at < ?"), tasks: one("SELECT count(*) AS n FROM wf_tasks WHERE status = 'completed' AND updated_at >= ? AND updated_at < ?"), tokens: one('SELECT coalesce(sum(input_tokens + output_tokens), 0) AS n FROM wf_usage WHERE at >= ? AND at < ?'), decisions: one('SELECT count(*) AS n FROM ic_decisions WHERE decided_at >= ? AND decided_at < ?'), messages: one("SELECT count(*) AS n FROM ic_bus WHERE status = 'delivered' AND at >= ? AND at < ?"), refused: one("SELECT count(*) AS n FROM ic_bus WHERE status = 'refused' AND at >= ? AND at < ?") }
  }
}
/** The last complete day, or the last complete week (Monday to Sunday), on this Mac's clock. */
export function lastPeriod(kind: 'daily' | 'weekly', now: Date): { from: Date; to: Date; key: string } {
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const to = kind === 'daily' ? t : new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7))
  const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - (kind === 'daily' ? 1 : 7))
  return { from, to, key: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}` }
}
