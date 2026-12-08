import { and, desc, eq, inArray, isNull, or, gt, sql } from 'drizzle-orm'
import type { Memory, MemoryRevision } from '@shared/types'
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
  confidence?: number
  verified?: boolean
  projectId?: number | null
  conflictWith?: number | null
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
        confidence: Math.min(1, Math.max(0, opts.confidence ?? (opts.source === 'extracted' ? 0.6 : 0.95))),
        verified: opts.verified ?? opts.source !== 'extracted',
        projectId: opts.projectId ?? null,
        conflictWith: opts.conflictWith ?? null,
        createdAt: ts,
        updatedAt: ts
      })
      .returning()
      .get()
    const m = toMemory(row)
    this.revise(m.id, 'created', null, m.content, opts.conflictWith ? `conflicts with memory #${opts.conflictWith}` : '', opts.source)
    return m
  }

  update(id: number, patch: { content?: string; category?: string; importance?: number; expiresAt?: string | null; confidence?: number; verified?: boolean; projectId?: number | null; status?: Memory['status']; supersededBy?: number | null; conflictWith?: number | null }): Memory | null {
    // Content changes invalidate the stored embedding (recomputed by MemoryService).
    const row = this.db
      .update(memories)
      .set({ ...patch, ...(patch.content !== undefined ? { embedding: null } : {}), updatedAt: now() })
      .where(eq(memories.id, id))
      .returning()
      .get()
    return row ? toMemory(row) : null
  }

  /** You approved it: active, verified, no longer flagged as conflicting. */
  approve(id: number): Memory | null {
    const row = this.db.update(memories).set({ status: 'active', verified: true, confidence: 0.95, conflictWith: null, updatedAt: now() }).where(eq(memories.id, id)).returning().get()
    if (row) this.revise(id, 'approved', null, row.content, 'approved by you', 'user')
    return row ? toMemory(row) : null
  }

  /** Retire `oldId` in favour of `newId` (kept for history; never recalled again). */
  supersede(oldId: number, newId: number, reason: string, source: string): void {
    const old = this.get(oldId)
    if (!old) return
    this.db.update(memories).set({ status: 'superseded', supersededBy: newId, updatedAt: now() }).where(eq(memories.id, oldId)).run()
    this.revise(oldId, 'superseded', old.content, this.get(newId)?.content ?? null, reason, source)
  }

  revise(memoryId: number, kind: MemoryRevision['kind'], before: string | null, after: string | null, reason: string, source: string): void {
    this.db.$raw.prepare('INSERT INTO memory_revisions (memory_id, at, kind, before, after, reason, source) VALUES (?, ?, ?, ?, ?, ?, ?)').run(memoryId, now(), kind, before, after, reason.slice(0, 500), source)
  }

  revisions(memoryId: number): MemoryRevision[] {
    return this.db.$raw.prepare('SELECT id, memory_id AS memoryId, at, kind, before, after, reason, source FROM memory_revisions WHERE memory_id = ? ORDER BY id').all(memoryId) as MemoryRevision[]
  }

  /** What JARVIS learned and changed, newest first (optionally for one project). */
  timeline(o: { limit?: number; projectId?: number } = {}): (MemoryRevision & { category: string; projectId: number | null; status: string })[] {
    const where = o.projectId ? 'WHERE m.project_id = ?' : ''
    return this.db.$raw
      .prepare(`SELECT r.id, r.memory_id AS memoryId, r.at, r.kind, r.before, r.after, r.reason, r.source, m.category, m.project_id AS projectId, m.status FROM memory_revisions r JOIN memories m ON m.id = r.memory_id ${where} ORDER BY r.id DESC LIMIT ?`)
      .all(...(o.projectId ? [o.projectId] : []), o.limit ?? 200) as (MemoryRevision & { category: string; projectId: number | null; status: string })[]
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
    const ok = this.db.delete(memories).where(eq(memories.id, id)).run().changes > 0
    // Forgetting removes the history too: nothing of a deleted memory is kept.
    if (ok) this.db.$raw.prepare('DELETE FROM memory_revisions WHERE memory_id = ?').run(id)
    return ok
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

  /** What recall needs to rank every retrievable memory — not the memories themselves (fast). */
  rankingMeta(): { id: number; importance: number; useCount: number; lastUsedAt: string | null; updatedAt: string }[] {
    return this.db.$raw
      .prepare("SELECT id, importance, use_count AS useCount, last_used_at AS lastUsedAt, updated_at AS updatedAt FROM memories WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)")
      .all(now()) as { id: number; importance: number; useCount: number; lastUsedAt: string | null; updatedAt: string }[]
  }

  /** Stored vectors for these memories (null when not embedded yet). */
  embeddingsFor(ids: number[]): { id: number; embedding: Buffer | null }[] {
    const out: { id: number; embedding: Buffer | null }[] = []
    for (let i = 0; i < ids.length; i += 500) out.push(...this.db.select({ id: memories.id, embedding: memories.embedding }).from(memories).where(inArray(memories.id, ids.slice(i, i + 500))).all().map((r) => ({ id: r.id, embedding: (r.embedding as Buffer | null) ?? null })))
    return out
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
