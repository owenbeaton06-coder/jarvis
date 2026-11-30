// Owen ID accounts: the profile every product shares, the products a user has connected (and the
// scopes they granted), and roles. A first-party product is connected automatically on first use;
// once the user disconnects it, it stays disconnected until they sign in to it again.
import type { Principal } from '../auth'
import type { Sql } from '../sql'
import type { AppRegistry, RegisteredApp } from './registry'

export interface Connection {
  appId: string
  appName: string
  scopes: string[]
  connectedAt: string
  lastUsedAt: string
  revokedAt: string | null
}

export type AccessResult = { ok: true; app: RegisteredApp } | { ok: false; status: 403 | 404; error: string }

export const ROLES = ['owner', 'admin', 'support'] as const
export type Role = (typeof ROLES)[number]

export class OwenAccounts {
  private seen = new Map<string, number>()
  constructor(
    private sql: Sql,
    private registry: AppRegistry,
    /** Owen Corp owners by email (OWEN_OWNER_EMAILS): granted the owner role on first sign-in. */
    private owners: Set<string> = new Set(),
    private onRoleGranted?: (userId: string, role: Role) => Promise<void>
  ) {}

  /**
   * Called on every authenticated request from a product: is the app known and active, and has this
   * user connected it (and not disconnected it)? Records the profile and last use (rate-limited).
   */
  async access(user: Principal, appId: string): Promise<AccessResult> {
    const app = await this.registry.get(appId)
    if (!app) return { ok: false, status: 404, error: `Unknown application “${appId}”.` }
    if (app.status !== 'active') return { ok: false, status: 403, error: `${app.name} is temporarily unavailable.` }
    const key = `${user.userId}/${appId}`
    const [conn] = await this.sql.query<{ revoked_at: Date | null }>('SELECT revoked_at FROM owen.user_apps WHERE user_id = $1 AND app_id = $2', [user.userId, appId])
    if (conn?.revoked_at) return { ok: false, status: 403, error: `You disconnected ${app.name} from your Owen ID. Sign in to ${app.name} again to reconnect it.` }
    if (!conn && !app.manifest.firstParty) return { ok: false, status: 403, error: `${app.name} is not connected to your Owen ID yet.` }
    const last = this.seen.get(key) ?? 0
    if (!conn || Date.now() - last > 60_000) {
      this.seen.set(key, Date.now())
      await this.touch(user, app, !conn)
    }
    return { ok: true, app }
  }

  private async touch(user: Principal, app: RegisteredApp, connect: boolean): Promise<void> {
    if (user.email && this.owners.has(user.email.toLowerCase()) && !(await this.roles(user.userId)).includes('owner')) {
      await this.grantRole(user.userId, 'owner', null)
      await this.onRoleGranted?.(user.userId, 'owner')
    }
    await this.sql.query(
      'INSERT INTO owen.profiles (user_id, email, last_app) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET email = coalesce(excluded.email, owen.profiles.email), last_seen_at = now(), last_app = excluded.last_app',
      [user.userId, user.email, app.id]
    )
    if (connect)
      await this.sql.query('INSERT INTO owen.user_apps (user_id, app_id, scopes) VALUES ($1, $2, $3) ON CONFLICT (user_id, app_id) DO NOTHING', [user.userId, app.id, JSON.stringify(app.manifest.scopes)])
    else await this.sql.query('UPDATE owen.user_apps SET last_used_at = now() WHERE user_id = $1 AND app_id = $2', [user.userId, app.id])
  }

  /** Explicit (re)connection: the user signed in to the product (this is their consent). */
  async connect(user: Principal, appId: string): Promise<boolean> {
    const app = await this.registry.get(appId)
    if (!app || app.status !== 'active') return false
    await this.touch(user, app, false)
    await this.sql.query(
      `INSERT INTO owen.user_apps (user_id, app_id, scopes) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, app_id) DO UPDATE SET revoked_at = NULL, scopes = excluded.scopes, connected_at = CASE WHEN owen.user_apps.revoked_at IS NULL THEN owen.user_apps.connected_at ELSE now() END, last_used_at = now()`,
      [user.userId, appId, JSON.stringify(app.manifest.scopes)]
    )
    this.seen.delete(`${user.userId}/${appId}`)
    return true
  }

  async disconnect(userId: string, appId: string): Promise<boolean> {
    const rows = await this.sql.query('UPDATE owen.user_apps SET revoked_at = now() WHERE user_id = $1 AND app_id = $2 AND revoked_at IS NULL RETURNING app_id', [userId, appId])
    this.seen.delete(`${userId}/${appId}`)
    return rows.length > 0
  }

  async connections(userId: string): Promise<Connection[]> {
    const rows = await this.sql.query<{ app_id: string; name: string; scopes: string[]; connected_at: Date; last_used_at: Date; revoked_at: Date | null }>(
      'SELECT ua.app_id, a.name, ua.scopes, ua.connected_at, ua.last_used_at, ua.revoked_at FROM owen.user_apps ua JOIN owen.apps a ON a.id = ua.app_id WHERE ua.user_id = $1 ORDER BY ua.connected_at',
      [userId]
    )
    return rows.map((r) => ({ appId: r.app_id, appName: r.name, scopes: r.scopes, connectedAt: new Date(r.connected_at).toISOString(), lastUsedAt: new Date(r.last_used_at).toISOString(), revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null }))
  }

  async profile(userId: string): Promise<{ email: string | null; createdAt: string; lastSeenAt: string; lastApp: string | null } | null> {
    const [r] = await this.sql.query<{ email: string | null; created_at: Date; last_seen_at: Date; last_app: string | null }>('SELECT email, created_at, last_seen_at, last_app FROM owen.profiles WHERE user_id = $1', [userId])
    return r ? { email: r.email, createdAt: new Date(r.created_at).toISOString(), lastSeenAt: new Date(r.last_seen_at).toISOString(), lastApp: r.last_app } : null
  }

  async roles(userId: string): Promise<Role[]> {
    return (await this.sql.query<{ role: Role }>('SELECT role FROM owen.roles WHERE user_id = $1', [userId])).map((r) => r.role)
  }

  async grantRole(userId: string, role: Role, by: string | null): Promise<void> {
    await this.sql.query('INSERT INTO owen.roles (user_id, role, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [userId, role, by])
  }

  /** Account deletion: the Owen ID footprint goes too (the audit log keeps only an anonymous record). */
  async deleteUser(userId: string): Promise<void> {
    await this.sql.tx(async (q) => {
      for (const t of ['user_apps', 'roles', 'profiles']) await q(`DELETE FROM owen.${t} WHERE user_id = $1`, [userId])
      await q('UPDATE owen.audit_log SET user_id = NULL, actor_id = NULL, ip = NULL, user_agent = NULL WHERE user_id = $1 OR actor_id = $1', [userId])
    })
    for (const k of this.seen.keys()) if (k.startsWith(userId)) this.seen.delete(k)
  }
}
