import { desc, eq } from 'drizzle-orm'
import type { Report, ReportKind } from '@shared/types'
import { reports } from '../schema'
import { now, type Db } from '../client'

type Row = typeof reports.$inferSelect
const toReport = (r: Row): Report => ({ ...r, kind: r.kind as ReportKind, status: r.status as Report['status'], citations: JSON.parse(r.citations) })

export class ReportRepo {
  constructor(private db: Db) {}

  create(input: { title: string; kind: ReportKind; query: string; conversationId?: number | null }): Report {
    const ts = now()
    return toReport(this.db.insert(reports).values({ ...input, conversationId: input.conversationId ?? null, status: 'running', createdAt: ts, updatedAt: ts }).returning().get())
  }

  finish(id: number, patch: { body?: string; citations?: Report['citations']; status: Report['status']; error?: string | null; conversationId?: number }): Report | null {
    const { citations, ...rest } = patch
    const r = this.db
      .update(reports)
      .set({ ...rest, ...(citations ? { citations: JSON.stringify(citations) } : {}), updatedAt: now() })
      .where(eq(reports.id, id))
      .returning()
      .get()
    return r ? toReport(r) : null
  }

  get(id: number): Report | null {
    const r = this.db.select().from(reports).where(eq(reports.id, id)).get()
    return r ? toReport(r) : null
  }

  list(limit = 100): Report[] {
    return this.db.select().from(reports).orderBy(desc(reports.createdAt)).limit(limit).all().map(toReport)
  }

  delete(id: number): boolean {
    return this.db.delete(reports).where(eq(reports.id, id)).run().changes > 0
  }

  /** Reports left "running" by a crash or quit are marked failed on startup. */
  failStale(): void {
    this.db.$raw.prepare("UPDATE reports SET status='error', error='Interrupted (JARVIS was closed)' WHERE status='running'").run()
  }
}
