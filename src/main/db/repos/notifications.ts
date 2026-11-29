import { desc, eq, isNull, sql } from 'drizzle-orm'
import type { JarvisNotification } from '@shared/types'
import { notifications } from '../schema'
import { now, type Db } from '../client'

type Row = typeof notifications.$inferSelect
const toNotification = (r: Row): JarvisNotification => ({ ...r, level: r.level as JarvisNotification['level'] })

export class NotificationRepo {
  constructor(private db: Db) {}

  add(n: { kind: string; title: string; body?: string; level?: JarvisNotification['level'] }): JarvisNotification {
    return toNotification(this.db.insert(notifications).values({ kind: n.kind, title: n.title.slice(0, 300), body: (n.body ?? '').slice(0, 4000), level: n.level ?? 'info', createdAt: now() }).returning().get())
  }

  list(limit = 100): JarvisNotification[] {
    return this.db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(limit).all().map(toNotification)
  }

  unread(): number {
    return this.db.select({ n: sql<number>`count(*)` }).from(notifications).where(isNull(notifications.readAt)).get()?.n ?? 0
  }

  markRead(id?: number): void {
    const q = this.db.update(notifications).set({ readAt: now() })
    ;(id === undefined ? q.where(isNull(notifications.readAt)) : q.where(eq(notifications.id, id))).run()
  }

  delete(id: number): boolean {
    return this.db.delete(notifications).where(eq(notifications.id, id)).run().changes > 0
  }

  /** Keep the list bounded: anything beyond the newest 500 is removed. */
  prune(keep = 500): void {
    this.db.$raw.prepare('DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT ?)').run(keep)
  }
}
