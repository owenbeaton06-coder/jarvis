import { desc, eq, sql } from 'drizzle-orm'
import type { Project, ProjectStatus } from '@shared/types'
import { projects } from '../schema'
import { now, type Db } from '../client'

export class ProjectRepo {
  constructor(private db: Db) {}

  private counts() {
    return {
      // Fully qualified: inside the subquery an unqualified "id" would mean the task's own id.
      openTasks: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = "projects"."id" AND t.completed_at IS NULL)`,
      notes: sql<number>`(SELECT count(*) FROM notes n WHERE n.project_id = "projects"."id")`
    }
  }

  list(includeArchived = false): Project[] {
    const q = this.db.select({ ...this.cols(), ...this.counts() }).from(projects)
    return (includeArchived ? q : q.where(sql`${projects.status} != 'archived'`)).orderBy(sql`${projects.status} = 'done'`, desc(projects.updatedAt)).all() as Project[]
  }

  get(id: number): Project | null {
    return (this.db.select({ ...this.cols(), ...this.counts() }).from(projects).where(eq(projects.id, id)).get() as Project | undefined) ?? null
  }

  /** Case-insensitive lookup by name (how the assistant refers to projects). */
  byName(name: string): Project | null {
    const r = this.db.select({ id: projects.id }).from(projects).where(sql`lower(${projects.name}) = ${name.trim().toLowerCase()}`).get()
    return r ? this.get(r.id) : null
  }

  add(input: { name: string; description?: string; status?: ProjectStatus; color?: string }): Project {
    const ts = now()
    const r = this.db.insert(projects).values({ name: input.name.trim(), description: input.description?.trim() ?? '', status: input.status ?? 'active', color: input.color ?? 'cyan', createdAt: ts, updatedAt: ts }).returning({ id: projects.id }).get()
    return this.get(r.id)!
  }

  update(id: number, patch: { name?: string; description?: string; status?: ProjectStatus; color?: string }): Project | null {
    const r = this.db.update(projects).set({ ...patch, ...(patch.name ? { name: patch.name.trim() } : {}), updatedAt: now() }).where(eq(projects.id, id)).returning({ id: projects.id }).get()
    return r ? this.get(r.id) : null
  }

  /** Tasks and notes in the project are kept and simply become unassigned. */
  delete(id: number): boolean {
    return this.db.delete(projects).where(eq(projects.id, id)).run().changes > 0
  }

  private cols() {
    return { id: projects.id, name: projects.name, description: projects.description, status: projects.status, color: projects.color, createdAt: projects.createdAt, updatedAt: projects.updatedAt }
  }
}
