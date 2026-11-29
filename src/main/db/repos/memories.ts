import { desc, eq } from 'drizzle-orm'
import type { Memory } from '@shared/types'
import { memories } from '../schema'
import { ftsQuery, now, type Db } from '../client'

type Row = typeof memories.$inferSelect
const toMemory = (r: Row): Memory => ({ ...r, source: r.source as Memory['source'] })

export class MemoryRepo {
  constructor(private db: Db) {}

  add(content: string, opts: { category?: string; source: Memory['source']; conversationId?: number | null }): Memory {
    const ts = now()
    const row = this.db
      .insert(memories)
      .values({ content: content.trim(), category: opts.category ?? 'general', source: opts.source, conversationId: opts.conversationId ?? null, createdAt: ts, updatedAt: ts })
      .returning()
      .get()
    return toMemory(row)
  }

  update(id: number, patch: { content?: string; category?: string }): Memory | null {
    const row = this.db.update(memories).set({ ...patch, updatedAt: now() }).where(eq(memories.id, id)).returning().get()
    return row ? toMemory(row) : null
  }

  delete(id: number): boolean {
    return this.db.delete(memories).where(eq(memories.id, id)).run().changes > 0
  }

  get(id: number): Memory | null {
    const r = this.db.select().from(memories).where(eq(memories.id, id)).get()
    return r ? toMemory(r) : null
  }

  list(limit = 500): Memory[] {
    return this.db.select().from(memories).orderBy(desc(memories.updatedAt)).limit(limit).all().map(toMemory)
  }

  count(): number {
    return (this.db.$raw.prepare('SELECT COUNT(*) AS n FROM memories').get() as { n: number }).n
  }

  /** Full-text search ranked by BM25. Falls back to substring match for very short queries. */
  search(query: string, limit = 10): Memory[] {
    const q = ftsQuery(query)
    if (!q) {
      const like = `%${query.trim()}%`
      return (this.db.$raw.prepare('SELECT * FROM memories WHERE content LIKE ? ORDER BY updated_at DESC LIMIT ?').all(like, limit) as RawRow[]).map(fromRaw)
    }
    const rows = this.db.$raw
      .prepare(
        `SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid
         WHERE memories_fts MATCH ? ORDER BY bm25(memories_fts) LIMIT ?`
      )
      .all(q, limit) as RawRow[]
    return rows.map(fromRaw)
  }
}

interface RawRow {
  id: number
  content: string
  category: string
  source: string
  conversation_id: number | null
  created_at: string
  updated_at: string
}
const fromRaw = (r: RawRow): Memory => ({
  id: r.id,
  content: r.content,
  category: r.category,
  source: r.source as Memory['source'],
  conversationId: r.conversation_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})
