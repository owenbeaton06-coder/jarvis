// Identity: every request carries a Supabase access token. It is verified locally against the
// project's signing keys (JWKS, or the legacy shared secret), and its session must still exist,
// so signing out or revoking a device takes effect immediately rather than at token expiry.
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose'
import type { Sql } from './sql'

export interface Principal {
  userId: string
  email: string | null
  sessionId: string | null
}

export interface Verifier {
  verify(token: string): Promise<Principal>
}

export class AuthError extends Error {
  readonly statusCode = 401
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function jwtVerifier(opts: { issuer: string; key: JWTVerifyGetKey | Uint8Array; sessionAlive?: (sessionId: string, userId: string) => Promise<boolean> }): Verifier {
  const cache = new Map<string, { alive: boolean; at: number }>()
  return {
    async verify(token) {
      let payload: JWTPayload & { email?: string; role?: string; session_id?: string }
      try {
        const res = opts.key instanceof Uint8Array ? await jwtVerify(token, opts.key, { issuer: opts.issuer, audience: 'authenticated' }) : await jwtVerify(token, opts.key, { issuer: opts.issuer, audience: 'authenticated' })
        payload = res.payload
      } catch {
        throw new AuthError('Your session has expired. Sign in again.')
      }
      if (payload.role !== 'authenticated' || !payload.sub || !UUID.test(payload.sub)) throw new AuthError('Not signed in.')
      const sessionId = typeof payload.session_id === 'string' ? payload.session_id : null
      if (sessionId && opts.sessionAlive) {
        const hit = cache.get(sessionId)
        let alive = hit && Date.now() - hit.at < 30_000 ? hit.alive : undefined
        if (alive === undefined) {
          alive = await opts.sessionAlive(sessionId, payload.sub)
          cache.set(sessionId, { alive, at: Date.now() })
          if (cache.size > 5000) cache.clear()
        }
        if (!alive) throw new AuthError('This session was signed out. Sign in again.')
      }
      return { userId: payload.sub, email: payload.email ?? null, sessionId }
    }
  }
}

/** Supabase Auth: JWKS (asymmetric signing keys) unless a legacy JWT secret is configured. */
export function supabaseVerifier(url: string, sql: Sql | null, jwtSecret?: string): Verifier {
  const issuer = `${url.replace(/\/$/, '')}/auth/v1`
  const key = jwtSecret ? new TextEncoder().encode(jwtSecret) : createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))
  return jwtVerifier({ issuer, key, sessionAlive: sql ? (sid, uid) => sessionAlive(sql, sid, uid) : undefined })
}

async function sessionAlive(sql: Sql, sessionId: string, userId: string): Promise<boolean> {
  try {
    const rows = await sql.query('SELECT 1 FROM auth.sessions WHERE id = $1 AND user_id = $2 AND (not_after IS NULL OR not_after > now())', [sessionId, userId])
    return rows.length > 0
  } catch {
    // No access to Supabase's auth schema (e.g. a plain PostgreSQL): rely on token expiry alone.
    return true
  }
}

/** Calls to Supabase Auth that need the server's privileges or a password re-check. */
export class SupabaseAdmin {
  constructor(
    private url: string,
    private anonKey: string,
    private serviceKey: string | null,
    private sql: Sql | null
  ) {}

  /** Re-check the account password (device registration, account deletion). The probe session is signed out again. */
  async checkPassword(email: string, password: string): Promise<boolean> {
    const res = await fetch(`${this.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: this.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) return false
    const body = (await res.json().catch(() => ({}))) as { access_token?: string }
    if (body.access_token) await fetch(`${this.url}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: this.anonKey, Authorization: `Bearer ${body.access_token}` } }).catch(() => undefined)
    return true
  }

  async sessions(userId: string): Promise<{ id: string; createdAt: string; refreshedAt: string | null; userAgent: string | null; ip: string | null }[]> {
    if (!this.sql) return []
    try {
      const rows = await this.sql.query<{ id: string; created_at: Date; refreshed_at: Date | null; updated_at: Date | null; user_agent: string | null; ip: string | null }>(
        'SELECT id, created_at, refreshed_at, updated_at, user_agent, host(ip) AS ip FROM auth.sessions WHERE user_id = $1 AND (not_after IS NULL OR not_after > now()) ORDER BY coalesce(refreshed_at, updated_at, created_at) DESC',
        [userId]
      )
      return rows.map((r) => ({ id: r.id, createdAt: new Date(r.created_at).toISOString(), refreshedAt: r.refreshed_at || r.updated_at ? new Date((r.refreshed_at ?? r.updated_at)!).toISOString() : null, userAgent: r.user_agent, ip: r.ip }))
    } catch {
      return []
    }
  }

  /** Deleting the session row revokes its refresh tokens; its access token is refused at once by the session check. */
  async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    if (!this.sql) return false
    const rows = await this.sql.query('DELETE FROM auth.sessions WHERE id = $1 AND user_id = $2 RETURNING id', [sessionId, userId])
    return rows.length > 0
  }

  async revokeAllSessions(userId: string, except?: string | null): Promise<number> {
    if (!this.sql) return 0
    const rows = await this.sql.query('DELETE FROM auth.sessions WHERE user_id = $1 AND ($2::uuid IS NULL OR id <> $2::uuid) RETURNING id', [userId, except ?? null])
    return rows.length
  }

  async deleteUser(userId: string): Promise<void> {
    if (!this.serviceKey) throw new Error('Account deletion is not configured on this server (missing service key).')
    const res = await fetch(`${this.url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: { apikey: this.serviceKey, Authorization: `Bearer ${this.serviceKey}` }, signal: AbortSignal.timeout(15000) })
    if (!res.ok && res.status !== 404) throw new Error(`Supabase refused to delete the account (${res.status}).`)
  }
}
