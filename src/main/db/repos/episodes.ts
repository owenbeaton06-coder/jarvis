import { desc, eq, isNull } from 'drizzle-orm'
import type { Episode } from '@shared/types'
import { episodes } from '../schema'
import { ftsQuery, now, type Db } from '../client'

type Row = typeof episodes.$inferSelect
const toEpisode = (r: Row): Episode => {
  const { embedding: _e, ...rest } = r
  return rest
}

/** One summary per past conversation: what was discussed and decided. */
export class EpisodeRepo {
  constructor(private db: Db) {}

  upsert(conversationId: number, title: string, summary: string, startedAt: string): Episode {
    const ts = now()
    const row = this.db
      .insert(episodes)
      .values({ conversationId, title, summary, startedAt, updatedAt: ts })
      .onConflictDoUpdate({ target: episodes.conversationId, set: { title, summary, embedding: null, updatedAt: ts } })
      .returning()
      .get()
    return toEpisode(row)
  }

  setEmbedding(id: number, embedding: Buffer): void {
    this.db.update(episodes).set({ embedding }).where(eq(episodes.id, id)).run()
  }

  all(): (Episode & { embedding: Buffer | null })[] {
    return this.db.select().from(episodes).all().map((r) => ({ ...toEpisode(r), embedding: r.embedding ?? null }))
  }

  missingEmbeddings(limit = 200): { id: number; text: string }[] {
    return this.db
      .select({ id: episodes.id, title: episodes.title, summary: episodes.summary })
      .from(episodes)
      .where(isNull(episodes.embedding))
      .limit(limit)
      .all()
      .map((r) => ({ id: r.id, text: `${r.title}. ${r.summary}` }))
  }

  list(limit = 100): Episode[] {
    return this.db.select().from(episodes).orderBy(desc(episodes.updatedAt)).limit(limit).all().map(toEpisode)
  }

  search(query: string, limit = 5): Episode[] {
    const q = ftsQuery(query)
    if (!q) return []
    const ids = this.db.$raw.prepare('SELECT rowid AS id FROM episodes_fts WHERE episodes_fts MATCH ? ORDER BY bm25(episodes_fts) LIMIT ?').all(q, limit) as { id: number }[]
    return ids.map((r) => this.db.select().from(episodes).where(eq(episodes.id, r.id)).get()).filter((r): r is Row => !!r).map(toEpisode)
  }

  deleteForConversation(conversationId: number): void {
    this.db.delete(episodes).where(eq(episodes.conversationId, conversationId)).run()
  }
}
