import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Priority, Task } from '@shared/types'
import { tasks } from '../schema'
import { now, type Db } from '../client'

type Row = typeof tasks.$inferSelect
const toTask = (r: Row): Task => ({ ...r, priority: r.priority as Priority })
const PRIORITY_ORDER = sql`CASE ${tasks.priority} WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`

export class TaskRepo {
  constructor(private db: Db) {}

  add(input: { title: string; notes?: string | null; priority?: Priority; dueAt?: string | null }): Task {
    return toTask(
      this.db
        .insert(tasks)
        .values({ title: input.title.trim(), notes: input.notes ?? null, priority: input.priority ?? 'medium', dueAt: input.dueAt ?? null, createdAt: now() })
        .returning()
        .get()
    )
  }

  update(id: number, patch: Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'dueAt'>>): Task | null {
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
