// Append-only security audit log. Records who did what, from which product and address — never
// content, keys or passwords. Users see their own entries; administrators see everything.
import type { Sql } from '../sql'

export interface AuditEntry {
  id: number
  at: string
  userId: string | null
  actorId: string | null
  appId: string | null
  action: string
  target: string | null
  ip: string | null
  userAgent: string | null
  details: Record<string, unknown> | null
}

export interface AuditContext {
  userId?: string | null
  actorId?: string | null
  appId?: string | null
  ip?: string | null
  userAgent?: string | null
}

export class Audit {
  constructor(private sql: Sql) {}

  async log(action: string, ctx: AuditContext, target?: string | null, details?: Record<string, unknown>): Promise<void> {
    await this.sql.query('INSERT INTO owen.audit_log (user_id, actor_id, app_id, action, target, ip, user_agent, details) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
      ctx.userId ?? null,
      ctx.actorId ?? ctx.userId ?? null,
      ctx.appId ?? null,
      action,
      target ?? null,
      ctx.ip ?? null,
      ctx.userAgent?.slice(0, 300) ?? null,
      details ? JSON.stringify(details) : null
    ])
  }

  async forUser(userId: string, limit = 100): Promise<AuditEntry[]> {
    return (await this.sql.query<Row>('SELECT * FROM owen.audit_log WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT $2', [userId, Math.min(limit, 500)])).map(toEntry)
  }

  async all(limit = 200): Promise<AuditEntry[]> {
    return (await this.sql.query<Row>('SELECT * FROM owen.audit_log ORDER BY at DESC, id DESC LIMIT $1', [Math.min(limit, 1000)])).map(toEntry)
  }
}

interface Row {
  id: string
  at: Date
  user_id: string | null
  actor_id: string | null
  app_id: string | null
  action: string
  target: string | null
  ip: string | null
  user_agent: string | null
  details: Record<string, unknown> | null
}
const toEntry = (r: Row): AuditEntry => ({ id: Number(r.id), at: new Date(r.at).toISOString(), userId: r.user_id, actorId: r.actor_id, appId: r.app_id, action: r.action, target: r.target, ip: r.ip, userAgent: r.user_agent, details: r.details })
