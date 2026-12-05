// The Brain's execution record: one row per reasoning turn (chat, voice, background job) with the
// branches it planned (from tool routing), the branches it actually used (from tool calls), tool
// counts and the outcome. Also tracks which branches are working right now, for live status.
import { randomUUID } from 'node:crypto'
import type { BranchId, BranchPerformance } from '@shared/branches'
import { branchesForGroups, branchOfTool } from '@shared/branches'
import type { Db } from '../db/client'
import { now } from '../db/client'

export interface BrainRun {
  id: string
  conversationId: number | null
  origin: string
  startedAt: string
  finishedAt: string | null
  ms: number | null
  status: 'running' | 'ok' | 'error' | 'cancelled'
  planned: BranchId[]
  used: BranchId[]
  tools: number
  toolErrors: number
  error: string | null
}

/** What the orchestrator reports during a turn (see Orchestrator deps.trace). */
export interface TurnTrace {
  start(t: { conversationId: number; groups: Iterable<string>; origin: string }): string
  groups(id: string, groups: Iterable<string>): void
  tool(id: string, t: { name: string; category: string | undefined; status: 'ok' | 'error' | 'denied' }): void
  end(id: string, outcome: { status: 'ok' | 'error' | 'cancelled'; error?: string }): void
}

interface Live {
  t0: number
  planned: Set<BranchId>
  used: Set<BranchId>
  tools: number
  toolErrors: number
}

type Row = { id: string; conversation_id: number | null; origin: string; started_at: string; finished_at: string | null; ms: number | null; status: BrainRun['status']; planned: string; used: string; tools: number; tool_errors: number; error: string | null }
const toRun = (r: Row): BrainRun => ({
  id: r.id,
  conversationId: r.conversation_id,
  origin: r.origin,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  ms: r.ms,
  status: r.status,
  planned: JSON.parse(r.planned) as BranchId[],
  used: JSON.parse(r.used) as BranchId[],
  tools: r.tools,
  toolErrors: r.tool_errors,
  error: r.error
})

export class BrainRuns implements TurnTrace {
  private live = new Map<string, Live>()

  constructor(
    private db: Db,
    private onChange: () => void = () => undefined
  ) {
    // A run still "running" from a previous session was interrupted (quit or crash).
    this.db.$raw.prepare("UPDATE brain_runs SET status = 'cancelled', error = 'Interrupted (JARVIS closed)' WHERE status = 'running'").run()
  }

  start(t: { conversationId: number; groups: Iterable<string>; origin: string }): string {
    const id = randomUUID()
    const planned = new Set<BranchId>(['brain', ...branchesForGroups(t.groups)])
    this.live.set(id, { t0: Date.now(), planned, used: new Set(['brain']), tools: 0, toolErrors: 0 })
    this.db.$raw
      .prepare('INSERT INTO brain_runs (id, conversation_id, origin, started_at, status, planned, used) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, t.conversationId || null, t.origin, now(), 'running', JSON.stringify([...planned]), '["brain"]')
    this.onChange()
    return id
  }

  groups(id: string, groups: Iterable<string>): void {
    const l = this.live.get(id)
    if (!l) return
    for (const b of branchesForGroups(groups)) l.planned.add(b)
    this.db.$raw.prepare('UPDATE brain_runs SET planned = ? WHERE id = ?').run(JSON.stringify([...l.planned]), id)
  }

  tool(id: string, t: { name: string; category: string | undefined; status: 'ok' | 'error' | 'denied' }): void {
    const l = this.live.get(id)
    if (!l) return
    l.tools++
    if (t.status === 'error') l.toolErrors++
    const b = branchOfTool(t.name, t.category)
    const added = !l.used.has(b)
    l.used.add(b)
    this.db.$raw.prepare('UPDATE brain_runs SET used = ?, tools = ?, tool_errors = ? WHERE id = ?').run(JSON.stringify([...l.used]), l.tools, l.toolErrors, id)
    if (added) this.onChange()
  }

  end(id: string, outcome: { status: 'ok' | 'error' | 'cancelled'; error?: string }): void {
    const l = this.live.get(id)
    if (!l) return
    this.live.delete(id)
    this.db.$raw
      .prepare('UPDATE brain_runs SET status = ?, finished_at = ?, ms = ?, used = ?, tools = ?, tool_errors = ?, error = ? WHERE id = ?')
      .run(outcome.status, now(), Date.now() - l.t0, JSON.stringify([...l.used]), l.tools, l.toolErrors, outcome.error?.slice(0, 500) ?? null, id)
    this.onChange()
  }

  /** Branches working right now: those planned for or used by a turn in progress. */
  busy(): Set<BranchId> {
    const out = new Set<BranchId>()
    for (const l of this.live.values()) for (const b of [...l.planned, ...l.used]) out.add(b)
    return out
  }

  recent(limit = 50, opts: { branch?: BranchId; errorsOnly?: boolean } = {}): BrainRun[] {
    const where: string[] = []
    const args: unknown[] = []
    if (opts.branch && opts.branch !== 'brain') {
      where.push("used LIKE ?")
      args.push(`%"${opts.branch}"%`)
    }
    if (opts.errorsOnly) where.push("status = 'error'")
    const sql = `SELECT * FROM brain_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC LIMIT ?`
    return (this.db.$raw.prepare(sql).all(...args, limit) as Row[]).map(toRun)
  }

  lastFrom(origin: string): string | null {
    return (this.db.$raw.prepare('SELECT max(started_at) AS at FROM brain_runs WHERE origin = ?').get(origin) as { at: string | null }).at
  }

  lastUsed(branch: BranchId): string | null {
    const r = this.db.$raw.prepare(branch === 'brain' ? 'SELECT max(started_at) AS at FROM brain_runs' : 'SELECT max(started_at) AS at FROM brain_runs WHERE used LIKE ?').get(...(branch === 'brain' ? [] : [`%"${branch}"%`])) as { at: string | null }
    return r.at
  }

  /** Measured figures for finished turns since `since` (cancelled turns are excluded from rates). */
  performance(since: string, origin?: string): BranchPerformance {
    const r = this.db.$raw
      .prepare(
        `SELECT count(*) AS n, avg(ms) AS avg, sum(status = 'ok') AS ok, sum(status = 'error') AS err,
                sum(json_array_length(used) >= 3) AS multi
         FROM brain_runs WHERE started_at >= ? AND status IN ('ok', 'error') ${origin ? 'AND origin = ?' : ''}`
      )
      .get(...(origin ? [since, origin] : [since])) as { n: number; avg: number | null; ok: number | null; err: number | null; multi: number | null }
    // "brain" is always in `used`, so 3+ entries = two or more other branches.
    return { since, requests: r.n, avgMs: r.avg === null ? null : Math.round(r.avg), successRate: r.n ? (r.ok ?? 0) / r.n : null, errorRate: r.n ? (r.err ?? 0) / r.n : null, multiBranch: r.multi ?? 0 }
  }
}
