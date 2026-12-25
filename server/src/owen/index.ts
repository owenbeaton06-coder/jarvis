// The Owen Corp control plane: registry, Owen ID accounts and the audit log, plus its public API
// (/owen/v1). Products keep their own APIs (JARVIS: /api) and pass through `access` on every request.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Principal, Verifier } from '../auth'
import { AuthError } from '../common/errors'
import type { Commerce } from '../commerce'
import type { Sql } from '../sql'
import { OwenAccounts } from './accounts'
import { Audit, type AuditContext } from './audit'
import { DEFAULT_APP, MANIFESTS } from './apps'
import { AppRegistry } from './registry'
import { migrateOwen } from './schema'

export class Owen {
  readonly registry: AppRegistry
  readonly accounts: OwenAccounts
  readonly audit: Audit

  private constructor(
    readonly sql: Sql,
    owners: Set<string>
  ) {
    this.registry = new AppRegistry(sql)
    this.audit = new Audit(sql)
    this.accounts = new OwenAccounts(sql, this.registry, owners, (userId, role) => this.audit.log('role.granted', { userId, actorId: null, appId: 'owen' }, role, { reason: 'OWEN_OWNER_EMAILS' }))
  }

  static async create(sql: Sql, manifests = MANIFESTS, owners: Set<string> = new Set()): Promise<Owen> {
    await migrateOwen(sql)
    const o = new Owen(sql, owners)
    await o.registry.sync(manifests)
    return o
  }

  /** Which product a request comes from (clients that predate app identification are JARVIS). */
  appOf(req: FastifyRequest): string {
    const h = req.headers['x-owen-app']
    return typeof h === 'string' && /^[a-z][a-z0-9-]{1,30}$/.test(h) ? h : DEFAULT_APP
  }

  ctx(req: FastifyRequest, user?: Principal | null): AuditContext {
    return { userId: user?.userId ?? null, appId: this.appOf(req), ip: req.ip, userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null }
  }
}

export interface OwenRouteDeps {
  owen: Owen
  verifier: Verifier
  commerce?: Commerce
  config: { supabaseUrl: string; supabaseAnonKey: string }
  /** Product-side cleanup when a product is disconnected (e.g. JARVIS revokes its Mac devices). */
  onDisconnect?: (userId: string, appId: string) => Promise<void>
}

export function owenRoutes(app: FastifyInstance, d: OwenRouteDeps): void {
  const { owen } = d
  app.get('/owen/v1/config', async () => ({ platform: 'Owen Corp', identity: { provider: 'supabase', url: d.config.supabaseUrl, anonKey: d.config.supabaseAnonKey } }))
  app.get('/owen/v1/apps', async () =>
    (await owen.registry.list()).filter((a) => a.status === 'active').map((a) => ({ id: a.id, name: a.name, description: a.manifest.description, platforms: a.manifest.platforms, features: a.manifest.features.map((f) => ({ id: f.id, name: f.name, requires: f.requires })) }))
  )

  app.register(async (me) => {
    me.addHook('preHandler', async (req) => {
      const h = req.headers.authorization
      if (!h?.startsWith('Bearer ')) throw new AuthError('Not signed in.')
      req.user = await d.verifier.verify(h.slice(7))
    })
    /** The Owen ID account as any product sees it. */
    me.get('/owen/v1/me', async (req) => ({
      user: { id: req.user.userId, email: req.user.email },
      profile: await owen.accounts.profile(req.user.userId),
      connections: await owen.accounts.connections(req.user.userId),
      roles: await owen.accounts.roles(req.user.userId),
      plan: d.commerce ? await d.commerce.entitlements(req.user.userId, req.user.email) : null
    }))
    /** Signing in to a product connects it to the Owen ID (or reconnects it after a disconnect). */
    me.post('/owen/v1/me/connect', async (req, reply) => {
      const appId = owen.appOf(req)
      const before = (await owen.accounts.connections(req.user.userId)).find((c) => c.appId === appId)
      if (!(await owen.accounts.connect(req.user, appId))) return reply.status(404).send({ error: `Unknown or unavailable application “${appId}”.` })
      if (!before || before.revokedAt) await owen.audit.log('app.connected', owen.ctx(req, req.user), appId)
      return { ok: true }
    })
    me.delete('/owen/v1/me/apps/:id', async (req, reply) => {
      const id = z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).parse((req.params as { id: string }).id)
      if (!(await owen.accounts.disconnect(req.user.userId, id))) return reply.status(404).send({ error: 'That application is not connected.' })
      await d.onDisconnect?.(req.user.userId, id)
      await owen.audit.log('app.disconnected', owen.ctx(req, req.user), id)
      return { ok: true }
    })
    me.get('/owen/v1/me/audit', async (req) => owen.audit.forUser(req.user.userId, 200))
  })
}
