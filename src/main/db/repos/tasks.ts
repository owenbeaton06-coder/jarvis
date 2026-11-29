import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Priority, Task } from '@shared/types'
import { tasks } from '../schema'
import { now, type Db } from '../client'

type Row = typeof tasks.$inferSelect
const toTask = (r: Row): Task => ({ ...r, priority: r.priority as Priority })
const PRIORITY_ORDER = sql`CASE ${tasks.priority} WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`

export class TaskRepo {
  constructor(private db: Db) {}

  add(input: { title: string; notes?: string | null; priority?: Priority; dueAt?: string | null; list?: string; projectId?: number | null }): Task {
    return toTask(
      this.db
        .insert(tasks)
        .values({ title: input.title.trim(), notes: input.notes ?? null, priority: input.priority ?? 'medium', dueAt: input.dueAt ?? null, list: input.list?.trim() || 'Inbox', projectId: input.projectId ?? null, createdAt: now() })
        .returning()
        .get()
    )
  }

  update(id: number, patch: Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'dueAt' | 'list' | 'projectId'>>): Task | null {
    const r = this.db.update(tasks).set(patch).where(eq(tasks.id, id)).returning().get()
    return r ? toTask(r) : null
  }

  setCompleted(id: number, completed: boolean): Task | null {
    const r = this.db.update(tasks).set({ completedAt: completed ? now() : null }).where(eq(tasks.id, id)).returning().get()
    return r ? toTask(r) : null
  }

  delete(id: number): boolean {
    return this.db.delete(tasks).where(eq(tasks.id, id)).run().changes > 0
  }

  get(id: number): Task | null {
    const r = this.db.select().from(tasks).where(eq(tasks.id, id)).get()
    return r ? toTask(r) : null
  }

  list(filter: 'open' | 'done' | 'all' = 'open', limit = 200): Task[] {
    const where = filter === 'open' ? isNull(tasks.completedAt) : filter === 'done' ? isNotNull(tasks.completedAt) : undefined
    const q = this.db.select().from(tasks).where(where)
    const ordered =
      filter === 'done'
        ? q.orderBy(desc(tasks.completedAt))
        : q.orderBy(PRIORITY_ORDER, sql`${tasks.dueAt} IS NULL`, asc(tasks.dueAt), asc(tasks.createdAt))
    return ordered.limit(limit).all().map(toTask)
  }

  /** Full-text-ish search over title, notes and list (open and done). */
  search(q: string, limit = 100): Task[] {
    const like = `%${q.toLowerCase()}%`
    return this.db
      .select()
      .from(tasks)
      .where(sql`lower(${tasks.title}) LIKE ${like} OR lower(coalesce(${tasks.notes}, '')) LIKE ${like} OR lower(${tasks.list}) LIKE ${like}`)
      .orderBy(sql`${tasks.completedAt} IS NOT NULL`, PRIORITY_ORDER)
      .limit(limit)
      .all()
      .map(toTask)
  }

  lists(): string[] {
    return (this.db.$raw.prepare('SELECT DISTINCT list_name AS l FROM tasks ORDER BY l').all() as { l: string }[]).map((r) => r.l)
  }

  /** Open tasks due before a given time (inclusive of overdue). */
  dueBefore(iso: string): Task[] {
    return this.list('open', 500).filter((t) => t.dueAt && t.dueAt <= iso)
  }

  /** Case-insensitive title match among open tasks, used to resolve "mark the X task done". */
  findOpenByTitle(fragment: string): Task[] {
    return this.db
      .select()
      .from(tasks)
      .where(and(isNull(tasks.completedAt), sql`lower(${tasks.title}) LIKE ${'%' + fragment.toLowerCase() + '%'}`))
      .all()
      .map(toTask)
  }
}
