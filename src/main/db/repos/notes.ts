import { desc, eq } from 'drizzle-orm'
import type { Note } from '@shared/types'
import { notes } from '../schema'
import { ftsQuery, now, type Db } from '../client'

type Row = typeof notes.$inferSelect
const toNote = (r: Row): Note => ({ ...r, tags: JSON.parse(r.tags) as string[] })

export class NoteRepo {
  constructor(private db: Db) {}

  add(input: { title: string; body: string; tags?: string[]; category?: string; projectId?: number | null }): Note {
    const ts = now()
    return toNote(
      this.db
        .insert(notes)
        .values({ title: input.title.trim(), body: input.body, tags: JSON.stringify(input.tags ?? []), category: input.category?.trim() || 'General', projectId: input.projectId ?? null, createdAt: ts, updatedAt: ts })
        .returning()
        .get()
    )
  }

  update(id: number, patch: { title?: string; body?: string; tags?: string[]; category?: string; projectId?: number | null }): Note | null {
    const { tags, ...rest } = patch
    const r = this.db
      .update(notes)
      .set({ ...rest, ...(tags ? { tags: JSON.stringify(tags) } : {}), updatedAt: now() })
      .where(eq(notes.id, id))
      .returning()
      .get()
    return r ? toNote(r) : null
  }

  delete(id: number): boolean {
    return this.db.delete(notes).where(eq(notes.id, id)).run().changes > 0
  }

  get(id: number): Note | null {
    const r = this.db.select().from(notes).where(eq(notes.id, id)).get()
    return r ? toNote(r) : null
  }

  list(limit = 200): Note[] {
    return this.db.select().from(notes).orderBy(desc(notes.updatedAt)).limit(limit).all().map(toNote)
  }

  categories(): string[] {
    return (this.db.$raw.prepare('SELECT DISTINCT category AS c FROM notes ORDER BY c').all() as { c: string }[]).map((r) => r.c)
  }

  search(query: string, limit = 10): Note[] {
    const q = ftsQuery(query)
    if (!q) return this.list(limit)
    const ids = this.db.$raw
      .prepare('SELECT rowid AS id FROM notes_fts WHERE notes_fts MATCH ? ORDER BY bm25(notes_fts) LIMIT ?')
      .all(q, limit) as { id: number }[]
    return ids.map((r) => this.get(r.id)).filter((n): n is Note => !!n)
  }
}
