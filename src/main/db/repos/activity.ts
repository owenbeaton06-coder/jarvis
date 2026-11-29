import { desc, eq } from 'drizzle-orm'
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

  finish(id: number, status: ActivityEntry['status'], result: string | null, approvedBy?: ActivityEntry['approvedBy']): void {
    this.db
      .update(activity)
      .set({ status, result: result == null ? null : redact(result).slice(0, 4000), ...(approvedBy !== undefined ? { approvedBy } : {}) })
      .where(eq(activity.id, id))
      .run()
  }

  list(limit = 200): ActivityEntry[] {
    return this.db.select().from(activity).orderBy(desc(activity.id)).limit(limit).all().map(toEntry)
  }
}
