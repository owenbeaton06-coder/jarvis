import { and, desc, eq, isNull, or, gt, sql } from 'drizzle-orm'
import type { Memory } from '@shared/types'
import { memories } from '../schema'
import { ftsQuery, now, type Db } from '../client'

type Row = typeof memories.$inferSelect

function toMemory(r: Row): Memory {
  const { embedding: _e, ...rest } = r
  return { ...rest, source: r.source as Memory['source'], status: r.status as Memory['status'], importance: Math.min(3, Math.max(1, r.importance)) as Memory['importance'] }
}

/** Active and not expired. */
const live = () => and(eq(memories.status, 'active'), or(isNull(memories.expiresAt), gt(memories.expiresAt, now())))

export interface AddMemory {
  category?: string
  source: Memory['source']
  conversationId?: number | null
  status?: Memory['status']
  importance?: number
  sensitive?: boolean
  expiresAt?: string | null
}

export class MemoryRepo {
  constructor(private db: Db) {}

  add(content: string, opts: AddMemory): Memory {
    const ts = now()
    const row = this.db
      .insert(memories)
      .values({
        content: content.trim(),
        category: opts.category ?? 'general',
        source: opts.source,
        conversationId: opts.conversationId ?? null,
        status: opts.status ?? 'active',
        importance: Math.min(3, Math.max(1, opts.importance ?? 2)),
        sensitive: !!opts.sensitive,
        expiresAt: opts.expiresAt ?? null,
        createdAt: ts,
        updatedAt: ts
      })
      .returning()
      .get()
    return toMemory(row)
  }

  update(id: number, patch: { content?: string; category?: string; importance?: number; expiresAt?: string | null }): Memory | null {
    // Content changes invalidate the stored embedding (recomputed by MemoryService).
    const row = this.db
      .update(memories)
      .set({ ...patch, ...(patch.content !== undefined ? { embedding: null } : {}), updatedAt: now() })
      .where(eq(memories.id, id))
      .returning()
      .get()
    return row ? toMemory(row) : null
  }

  approve(id: number): Memory | null {
    const row = this.db.update(memories).set({ status: 'active', updatedAt: now() }).where(eq(memories.id, id)).returning().get()
    return row ? toMemory(row) : null
  }

  setEmbedding(id: number, embedding: Buffer): void {
    this.db.update(memories).set({ embedding }).where(eq(memories.id, id)).run()
  }

  /** Record that memories were used in a conversation (drives ranking). */
  touch(ids: number[]): void {
    if (!ids.length) return
    this.db
      .update(memories)
      .set({ lastUsedAt: now(), useCount: sql`${memories.useCount} + 1` })
      .where(sql`${memories.id} IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)
      .run()
  }

  delete(id: number): boolean {
    return this.db.delete(memories).where(eq(memories.id, id)).run().changes > 0
  }

  get(id: number): Memory | null {
    const r = this.db.select().from(memories).where(eq(memories.id, id)).get()
    return r ? toMemory(r) : null
  }

  /** All memories for the manager UI (including pending and temporary). */
  list(limit = 1000): Memory[] {
    return this.db.select().from(memories).orderBy(desc(memories.updatedAt)).limit(limit).all().map(toMemory)
  }

  pending(): Memory[] {
    return this.db.select().from(memories).where(eq(memories.status, 'pending')).orderBy(desc(memories.createdAt)).all().map(toMemory)
  }

  /** Active, unexpired memories with their embeddings, for semantic retrieval. */
  retrievable(): (Memory & { embedding: Buffer | null })[] {
    return this.db
      .select()
      .from(memories)
      .where(live())
      .all()
      .map((r) => ({ ...toMemory(r), embedding: r.embedding ?? null }))
  }

  missingEmbeddings(limit = 200): { id: number; content: string }[] {
    return this.db.select({ id: memories.id, content: memories.content }).from(memories).where(isNull(memories.embedding)).limit(limit).all()
  }

  pruneExpired(): number {
    return this.db.$raw.prepare('DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now()).changes
  }

  count(): number {
    return (this.db.$raw.prepare("SELECT COUNT(*) AS n FROM memories WHERE status = 'active'").get() as { n: number }).n
  }

  /** Keyword search (BM25) over active, unexpired memories. Falls back to substring for very short queries. */
  search(query: string, limit = 10): Memory[] {
    const q = ftsQuery(query)
    const ts = now()
    if (!q) {
      const like = `%${query.trim()}%`
      return this.db
        .select()
        .from(memories)
        .where(and(live(), sql`${memories.content} LIKE ${like}`))
        .orderBy(desc(memories.updatedAt))
        .limit(limit)
        .all()
        .map(toMemory)
    }
    const ids = this.db.$raw
      .prepare(
        `SELECT m.id FROM memories_fts f JOIN memories m ON m.id = f.rowid
         WHERE memories_fts MATCH ? AND m.status = 'active' AND (m.expires_at IS NULL OR m.expires_at > ?)
         ORDER BY bm25(memories_fts) LIMIT ?`
      )
      .all(q, ts, limit) as { id: number }[]
    return ids.map((r) => this.get(r.id)).filter((m): m is Memory => !!m)
  }
}
