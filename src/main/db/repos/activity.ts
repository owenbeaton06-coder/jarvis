import { and, desc, eq, gte, inArray } from 'drizzle-orm'
import type { ActivityEntry } from '@shared/types'
import { activity } from '../schema'
import { now, type Db } from '../client'

type Row = typeof activity.$inferSelect
const toEntry = (r: Row): ActivityEntry => ({ ...r, status: r.status as ActivityEntry['status'], approvedBy: r.approvedBy as ActivityEntry['approvedBy'] })

const TOKEN_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{10,}/g, /sk-[A-Za-z0-9_-]{20,}/g, /tvly-[A-Za-z0-9_-]{10,}/g]
const ASSIGNMENT = /(api[_-]?key|token|password|passwd|secret)(["'\s:=]+)([^\s"',}]+)/gi

/** Remove anything that looks like a credential before it is persisted or displayed. */
export function redact(text: string): string {
  let out = text
  for (const p of TOKEN_PATTERNS) out = out.replace(p, '[REDACTED]')
  return out.replace(ASSIGNMENT, (_m, name: string, sep: string) => `${name}${sep}[REDACTED]`)
}

export class ActivityRepo {
  constructor(private db: Db) {}

  log(e: { tool: string; args: unknown; status: ActivityEntry['status']; approvedBy?: ActivityEntry['approvedBy']; result?: string | null }): ActivityEntry {
    return toEntry(
      this.db
        .insert(activity)
        .values({
          tool: e.tool,
          args: redact(JSON.stringify(e.args ?? {})).slice(0, 4000),
          status: e.status,
          approvedBy: e.approvedBy ?? null,
          result: e.result == null ? null : redact(e.result).slice(0, 4000),
          createdAt: now()
        })
        .returning()
        .get()
    )
  }

  finish(id: number, status: ActivityEntry['status'], result: string | null, approvedBy?: ActivityEntry['approvedBy'], durationMs?: number): void {
    this.db
      .update(activity)
      .set({ status, result: result == null ? null : redact(result).slice(0, 4000), ...(approvedBy !== undefined ? { approvedBy } : {}), ...(durationMs !== undefined ? { durationMs: Math.round(durationMs) } : {}) })
      .where(eq(activity.id, id))
      .run()
  }

  list(limit = 200): ActivityEntry[] {
    return this.db.select().from(activity).orderBy(desc(activity.id)).limit(limit).all().map(toEntry)
  }

  /** Measured outcomes for these tools since a date: finished runs, average tool time, success and error rates. */
  stats(tools: string[], since: string): { requests: number; avgMs: number | null; ok: number; error: number; denied: number } {
    if (!tools.length) return { requests: 0, avgMs: null, ok: 0, error: 0, denied: 0 }
    const r = this.db.$raw
      .prepare(
        `SELECT count(*) AS n, avg(duration_ms) AS avg, sum(status = 'ok') AS ok, sum(status = 'error') AS err, sum(status = 'denied') AS den
         FROM activity_log WHERE tool IN (${tools.map(() => '?').join(', ')}) AND created_at >= ? AND status != 'pending'`
      )
      .get(...tools, since) as { n: number; avg: number | null; ok: number | null; err: number | null; den: number | null }
    return { requests: r.n, avgMs: r.avg === null ? null : Math.round(r.avg), ok: r.ok ?? 0, error: r.err ?? 0, denied: r.den ?? 0 }
  }

  lastAt(tools: string[]): string | null {
    if (!tools.length) return null
    const r = this.db.$raw.prepare(`SELECT max(created_at) AS at FROM activity_log WHERE tool IN (${tools.map(() => '?').join(', ')})`).get(...tools) as { at: string | null }
    return r.at
  }

  /** Entries for these tools, newest first (branch activity and logs). */
  forTools(tools: string[], opts: { limit?: number; since?: string; errorsOnly?: boolean } = {}): ActivityEntry[] {
    if (!tools.length) return []
    const conds = [inArray(activity.tool, tools)]
    if (opts.since) conds.push(gte(activity.createdAt, opts.since))
    if (opts.errorsOnly) conds.push(eq(activity.status, 'error'))
    return this.db
      .select()
      .from(activity)
      .where(and(...conds))
      .orderBy(desc(activity.id))
      .limit(opts.limit ?? 50)
      .all()
      .map(toEntry)
  }
}
