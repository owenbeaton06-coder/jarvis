import { desc, eq, sql } from 'drizzle-orm'
import type { Milestone, Project, ProjectStatus } from '@shared/types'
import { projects } from '../schema'
import { now, type Db } from '../client'

export class ProjectRepo {
  constructor(private db: Db) {}

  private counts() {
    return {
      // Fully qualified: inside the subquery an unqualified "id" would mean the task's own id.
      openTasks: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = "projects"."id" AND t.completed_at IS NULL)`,
      notes: sql<number>`(SELECT count(*) FROM notes n WHERE n.project_id = "projects"."id")`,
      doneTasks: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = "projects"."id" AND t.completed_at IS NOT NULL)`,
      overdueTasks: sql<number>`(SELECT count(*) FROM tasks t WHERE t.project_id = "projects"."id" AND t.completed_at IS NULL AND t.due_at IS NOT NULL AND t.due_at < ${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)})`
    }
  }

  list(includeArchived = false): Project[] {
    const q = this.db.select({ ...this.cols(), ...this.counts() }).from(projects)
    return (includeArchived ? q : q.where(sql`${projects.status} != 'archived'`)).orderBy(sql`${projects.status} = 'done'`, desc(projects.updatedAt)).all().map(toProject)
  }

  get(id: number): Project | null {
    const r = this.db.select({ ...this.cols(), ...this.counts() }).from(projects).where(eq(projects.id, id)).get()
    return r ? toProject(r) : null
  }

  /** Case-insensitive lookup by name (how the assistant refers to projects). */
  byName(name: string): Project | null {
    const r = this.db.select({ id: projects.id }).from(projects).where(sql`lower(${projects.name}) = ${name.trim().toLowerCase()}`).get()
    return r ? this.get(r.id) : null
  }

  add(input: { name: string; description?: string; status?: ProjectStatus; color?: string; dueAt?: string | null; milestones?: Milestone[] }): Project {
    const ts = now()
    const r = this.db
      .insert(projects)
      .values({ name: input.name.trim(), description: input.description?.trim() ?? '', status: input.status ?? 'active', color: input.color ?? 'cyan', dueAt: input.dueAt ?? null, milestones: JSON.stringify(input.milestones ?? []), createdAt: ts, updatedAt: ts })
      .returning({ id: projects.id })
      .get()
    return this.get(r.id)!
  }

  update(id: number, patch: { name?: string; description?: string; status?: ProjectStatus; color?: string; dueAt?: string | null; milestones?: Milestone[] }): Project | null {
    const { milestones, ...rest } = patch
    const r = this.db
      .update(projects)
      .set({ ...rest, ...(patch.name ? { name: patch.name.trim() } : {}), ...(milestones ? { milestones: JSON.stringify(milestones.slice(0, 50)) } : {}), updatedAt: now() })
      .where(eq(projects.id, id))
      .returning({ id: projects.id })
      .get()
    return r ? this.get(r.id) : null
  }

  /** Tasks and notes in the project are kept and simply become unassigned. */
  delete(id: number): boolean {
    return this.db.delete(projects).where(eq(projects.id, id)).run().changes > 0
  }

  private cols() {
    return { id: projects.id, name: projects.name, description: projects.description, status: projects.status, color: projects.color, createdAt: projects.createdAt, updatedAt: projects.updatedAt, dueAt: projects.dueAt, milestones: projects.milestones }
  }
}

function toProject(r: Record<string, unknown>): Project {
  let milestones: Milestone[] = []
  try {
    milestones = JSON.parse(String(r.milestones ?? '[]')) as Milestone[]
  } catch {
    /* malformed: treat as none */
  }
  return { ...(r as unknown as Project), milestones: Array.isArray(milestones) ? milestones : [] }
}
