// HTTP and WebSocket API. Every /api route except health and config requires a verified session;
// every hub call is scoped by the verified user id, never by anything the client sends.
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import fastifyStatic from '@fastify/static'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { SHARED_SECRETS, pushSchema, type SharedSecret } from '../../src/shared/sync'
import { AuthError, type Principal, type SupabaseAdmin, type Verifier } from './auth'
import { LimitError } from './commerce'
import { Bus } from './bus'
import type { Hub } from './hub'
import { billingRoutes, publicBillingRoutes, type BillingDeps } from './billing'
import type { Commerce } from './commerce'
import { demoRoutes, type DemoOptions } from './demo'
import { releaseRoutes } from './releases'
import { owenRoutes, type Owen } from './owen'
import { MAC_ACCESS, MIRRORED_KEYS } from '../../src/shared/mobile'
import { mobileRoutes, publicMobileRoutes, type MobileDeps } from './mobile'

export interface Workspaces {
  /** A typed RPC from the web app, run in the user's workspace. */
  call(user: Principal, method: string, args: unknown[], timezone?: string): Promise<unknown>
  /** The hub changed for this user (another device pushed): refresh the workspace copy. */
  changed(userId: string): void
  /** Live workspace events (chat streaming, approvals) for a user's browser sockets. */
  subscribe(userId: string, listener: (event: unknown) => void): () => void
  /** Called when the user's keys change, so the workspace re-reads them. */
  keysChanged(userId: string): void
  /** Drop the workspace and its local copy (account deletion). */
  destroy(userId: string): Promise<void>
}

export interface ServerDeps {
  hub: Hub
  verifier: Verifier
  admin: SupabaseAdmin
  config: { supabaseUrl: string; supabaseAnonKey: string; siteUrl: string; version: string }
  workspaces?: Workspaces
  bus?: Bus
  commerce?: Commerce
  billing?: Omit<BillingDeps, 'hub' | 'bus' | 'commerce'>
  demo?: DemoOptions
  releasesDir?: string
  /** The published release manifest kept in the repository (entries point at the installer's external host). */
  publishedReleases?: string
  /** The Owen Corp control plane (identity, registry, audit). */
  owen?: Owen
  /** Push, the Mac link and error monitoring. */
  mobile?: MobileDeps
  webRoot?: string
  log?: boolean
}


const secretName = z.enum(SHARED_SECRETS)

export async function buildServer(d: ServerDeps) {
  const app = Fastify({ logger: d.log ? { level: 'info', redact: ['req.headers.authorization', 'req.headers["x-device-secret"]'] } : false, bodyLimit: 8 * 1024 * 1024, trustProxy: true })
  const bus = d.bus ?? new Bus()

  // The site's own files (hundreds of small ones) don't count, or a few quick page loads would lock a visitor out.
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute', allowList: (req) => req.method === 'GET' && req.url.startsWith('/assets/') })
  await app.register(websocket, { options: { maxPayload: 8 * 1024 * 1024 } })

  // Security headers for every response (API and web app).
  const supabaseOrigin = new URL(d.config.supabaseUrl).origin
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    reply.header('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)')
    reply.header(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' ${supabaseOrigin} https://api.open-meteo.com https://geocoding-api.open-meteo.com wss: ws:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
    )
  })

  app.setErrorHandler((err, _req, reply) => {
    const status = err instanceof AuthError ? 401 : err instanceof LimitError ? 402 : (err as { statusCode?: number }).statusCode ?? (err instanceof z.ZodError ? 400 : 500)
    // Internal details stay in the server log; clients get a plain message without data.
    if (status >= 500) {
      app.log.error(err)
      const e = err instanceof Error ? err : new Error(String(err))
      void d.mobile?.errors?.record('server', { message: e.message, stack: e.stack, where: `${_req.method} ${_req.routeOptions?.url ?? ''}` }).catch(() => undefined)
    }
    const message = err instanceof z.ZodError ? 'The request was not valid.' : status >= 500 ? 'Something went wrong on the JARVIS server.' : err instanceof Error ? err.message : 'Request failed.'
    reply.status(status).send({ error: message })
  })

  const authenticate = async (req: FastifyRequest, reply: FastifyReply) => {
    const h = req.headers.authorization
    if (!h?.startsWith('Bearer ')) throw new AuthError('Not signed in.')
    req.user = await d.verifier.verify(h.slice(7))
    // Owen Corp: the requesting product must be registered, active, and connected to this Owen ID.
    if (d.owen) {
      const a = await d.owen.accounts.access(req.user, d.owen.appOf(req))
      if (!a.ok) return reply.status(a.status).send({ error: a.error })
    }
  }
  const audit = (req: FastifyRequest, action: string, target?: string | null, details?: Record<string, unknown>) => d.owen?.audit.log(action, d.owen.ctx(req, req.user), target, details).catch((e) => app.log.error(e))
  const deviceOf = (req: FastifyRequest) => {
    const v = req.headers['x-device-id']
    return typeof v === 'string' && v.length <= 80 ? v : null
  }

  app.get('/api/health', async () => ({ ok: true, version: d.config.version }))
  if (d.owen)
    owenRoutes(app, {
      owen: d.owen,
      verifier: d.verifier,
      commerce: d.commerce,
      config: d.config,
      // Disconnecting JARVIS also revokes its Macs, so they can no longer sync or read keys.
      onDisconnect: async (userId, appId) => {
        if (appId === 'jarvis') for (const dev of await d.hub.devices(userId)) {
          await d.hub.revokeDevice(userId, dev.id)
          d.mobile?.mac?.drop(userId, dev.id)
        }
      }
    })
  const billingDeps = d.commerce ? { ...(d.billing ?? { stripe: null, webhookSecret: null, siteUrl: d.config.siteUrl, log: () => undefined }), commerce: d.commerce, hub: d.hub, bus } : null
  if (billingDeps) publicBillingRoutes(app, billingDeps)
  if (d.demo) demoRoutes(app, d.demo)
  if (d.releasesDir) releaseRoutes(app, d.releasesDir, d.publishedReleases)
  if (d.mobile) publicMobileRoutes(app, d.mobile)

  app.get('/api/config', async () => ({ supabaseUrl: d.config.supabaseUrl, supabaseAnonKey: d.config.supabaseAnonKey, siteUrl: d.config.siteUrl }))

  await app.register(async (api) => {
    api.addHook('preHandler', authenticate)

    if (billingDeps) billingRoutes(api, billingDeps)
    if (d.mobile) mobileRoutes(api, d.mobile)

    /** Mac ⇄ account sync is a plan feature (the website's own workspace always syncs in-process). */
    const requireSync = async (req: FastifyRequest, reply: FastifyReply) => {
      if (!d.commerce) return true
      const { entitlements } = await d.commerce.entitlements(req.user.userId, req.user.email)
      if (entitlements.sync) return true
      reply.status(402).send({ error: 'Syncing the Mac app with your account is included in JARVIS Plus and above. Upgrade in Settings → Account → Subscription.' })
      return false
    }

    // ---------------- sync ----------------
    api.post('/api/sync/push', async (req, reply) => {
      if (!(await requireSync(req, reply))) return reply
      const body = pushSchema.parse(req.body)
      const res = await d.hub.push(req.user.userId, body)
      bus.publish(req.user.userId, { type: 'sync', rev: res.rev }, body.deviceId)
      if (body.deviceId !== `web:${req.user.userId}`) d.workspaces?.changed(req.user.userId)
      return res
    })
    api.get('/api/sync/pull', async (req, reply) => {
      if (!(await requireSync(req, reply))) return reply
      const q = z.object({ since: z.coerce.number().int().min(0), limit: z.coerce.number().int().min(1).max(1000).default(500) }).parse(req.query)
      return d.hub.pull(req.user.userId, q.since, q.limit)
    })

    // ---------------- keys ----------------
    api.get('/api/secrets', async (req) => d.hub.secretStatus(req.user.userId))
    api.put('/api/secrets/:name', async (req) => {
      const name = secretName.parse((req.params as { name: string }).name)
      const { value } = z.object({ value: z.string().max(4000) }).parse(req.body)
      await d.hub.setSecret(req.user.userId, name, value)
      void audit(req, value.trim() ? 'keys.set' : 'keys.cleared', name)
      bus.publish(req.user.userId, { type: 'secrets' }, deviceOf(req))
      d.workspaces?.keysChanged(req.user.userId)
      return (await d.hub.secretStatus(req.user.userId)).find((s) => s.name === name)
    })
    api.delete('/api/secrets/:name', async (req) => {
      const name = secretName.parse((req.params as { name: string }).name)
      await d.hub.clearSecret(req.user.userId, name)
      void audit(req, 'keys.cleared', name)
      bus.publish(req.user.userId, { type: 'secrets' }, deviceOf(req))
      d.workspaces?.keysChanged(req.user.userId)
      return (await d.hub.secretStatus(req.user.userId)).find((s) => s.name === name)
    })
    /** Plaintext keys for a registered Mac only: needs the device credential as well as the session. */
    api.post('/api/secrets/export', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
      const id = req.headers['x-device-id']
      const secret = req.headers['x-device-secret']
      if (typeof id !== 'string' || typeof secret !== 'string' || !(await d.hub.verifyDevice(req.user.userId, id, secret))) return reply.status(403).send({ error: 'This device is not registered to your account.' })
      if (!(await requireSync(req, reply))) return reply
      reply.header('Cache-Control', 'no-store')
      void audit(req, 'keys.exported', id)
      return d.hub.secrets(req.user.userId)
    })

    /** A registered Mac publishes its home-screen panels (read-only copies) for the website and phone. */
    api.put('/api/mirror', { bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
      const id = req.headers['x-device-id'], secret = req.headers['x-device-secret']
      if (typeof id !== 'string' || typeof secret !== 'string' || !(await d.hub.verifyDevice(req.user.userId, id, secret))) return reply.status(403).send({ error: 'This device is not registered to your account.' })
      const { items } = z.object({ items: z.array(z.object({ key: z.string().max(200).refine((k) => MIRRORED_KEYS.has(k)), data: z.unknown() })).max(40) }).parse(req.body)
      await d.hub.setMirror(req.user.userId, items)
      bus.publish(req.user.userId, { type: 'mirror' }, deviceOf(req))
      return { ok: true }
    })

    // ---------------- devices ----------------
    api.post('/api/devices', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
      const b = z.object({ password: z.string().min(1).max(500), name: z.string().min(1).max(100), platform: z.enum(['darwin']) }).parse(req.body)
      if (!req.user.email || !(await d.admin.checkPassword(req.user.email, b.password))) {
        void audit(req, 'device.register-refused', b.name)
        return reply.status(403).send({ error: 'The password was not accepted.' })
      }
      reply.header('Cache-Control', 'no-store')
      const dev = await d.hub.registerDevice(req.user.userId, b.name, b.platform)
      void audit(req, 'device.registered', dev.id, { name: b.name, platform: b.platform })
      return dev
    })
    api.get('/api/devices', async (req) => d.hub.devices(req.user.userId))
    api.delete('/api/devices/:id', async (req) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id)
      const ok = await d.hub.revokeDevice(req.user.userId, id)
      if (ok) {
        d.mobile?.mac?.drop(req.user.userId, id)
        void audit(req, 'device.revoked', id)
      }
      return { ok }
    })

    // ---------------- account ----------------
    api.get('/api/account', async (req) => ({
      userId: req.user.userId,
      email: req.user.email,
      sessionId: req.user.sessionId,
      counts: await d.hub.counts(req.user.userId),
      devices: await d.hub.devices(req.user.userId),
      sessions: await d.admin.sessions(req.user.userId)
    }))
    api.delete('/api/account/sessions/:id', async (req) => {
      const id = z.string().uuid().parse((req.params as { id: string }).id)
      const ok = await d.admin.revokeSession(req.user.userId, id)
      if (ok) void audit(req, 'session.revoked', id)
      return { ok }
    })
    api.post('/api/account/signout-others', async (req) => {
      const revoked = await d.admin.revokeAllSessions(req.user.userId, req.user.sessionId)
      void audit(req, 'session.signed-out-others', null, { revoked })
      return { revoked }
    })
    api.post('/api/account/delete', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
      const b = z.object({ password: z.string().min(1).max(500), confirm: z.literal('DELETE') }).parse(req.body)
      if (!req.user.email || !(await d.admin.checkPassword(req.user.email, b.password))) return reply.status(403).send({ error: 'The password was not accepted.' })
      await d.workspaces?.destroy(req.user.userId)
      await d.hub.deleteUser(req.user.userId)
      if (d.owen) {
        await d.owen.accounts.deleteUser(req.user.userId)
        await d.owen.audit.log('account.deleted', { appId: d.owen.appOf(req) })
      }
      await d.admin.deleteUser(req.user.userId)
      bus.publish(req.user.userId, { type: 'account-deleted' })
      return { ok: true }
    })

    // ---------------- web app RPC ----------------
    api.post('/api/rpc', async (req, reply) => {
      if (!d.workspaces) return reply.status(503).send({ error: 'The web workspace is not available on this server.' })
      const b = z.object({ method: z.string().min(1).max(60), args: z.array(z.unknown()).max(10) }).parse(req.body)
      const tz = req.headers['x-timezone']
      const timezone = typeof tz === 'string' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) ? tz : undefined
      try {
        const out = await d.workspaces.call(req.user, b.method, b.args, timezone)
        // A copy of a Mac screen, from when the Mac was last reachable: say so.
        if (out && typeof out === 'object' && '__macCopyFrom' in out) return { result: (out as unknown as { value: unknown }).value ?? null, from: (out as unknown as { __macCopyFrom: string }).__macCopyFrom }
        return { result: out ?? null }
      } catch (e) {
        if (e instanceof AuthError || e instanceof LimitError || e instanceof z.ZodError) throw e
        // JARVIS's own errors are written for the user (the Mac app shows the same ones); pass them on.
        // Anything that looks internal (stack traces, file paths, SQL) stays in the server log.
        const msg = e instanceof Error ? e.message : String(e)
        if (/\/(?:Users|home|app)\/|SQLITE|at .+:\d+:\d+|ECONN|SyntaxError/i.test(msg) || msg.length > 600) throw e
        app.log.warn({ method: b.method, err: msg }, 'rpc refused')
        return reply.status(400).send({ error: msg })
      }
    })
  })

  // Live updates. The token arrives in the first message (not the URL, which may be logged).
  app.register(async (ws) => {
    ws.get('/api/ws', { websocket: true }, (socket) => {
      let cleanup: (() => void)[] = []
      let mac: { receive: (msg: unknown) => void; close: () => void } | null = null
      const timer = setTimeout(() => socket.close(4401, 'auth timeout'), 10_000)
      socket.on('message', async (raw: Buffer) => {
        // After authenticating, only a verified Mac may send anything: its answers to requests.
        if (cleanup.length) {
          try {
            mac?.receive(JSON.parse(raw.toString()))
          } catch {
            /* ignore malformed */
          }
          return
        }
        try {
          const m = z.object({ type: z.literal('auth'), token: z.string().max(8000), deviceId: z.string().max(80).nullable().optional(), web: z.boolean().optional(), mac: z.object({ id: z.string().max(80), secret: z.string().max(200), name: z.string().max(100), access: z.enum(MAC_ACCESS) }).optional(), app: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).optional() }).parse(JSON.parse(raw.toString()))
          const user = await d.verifier.verify(m.token)
          if (d.owen && !(await d.owen.accounts.access(user, typeof m.app === 'string' ? m.app : 'jarvis')).ok) return socket.close(4403, 'application disconnected')
          clearTimeout(timer)
          const send = (msg: unknown) => socket.readyState === 1 && socket.send(JSON.stringify(msg))
          cleanup.push(bus.add(user.userId, { deviceId: m.deviceId ?? null, send }))
          if (m.web && d.workspaces) cleanup.push(d.workspaces.subscribe(user.userId, (event) => send({ type: 'event', event })))
          if (m.mac && d.mobile?.mac && (await d.hub.verifyDevice(user.userId, m.mac.id, m.mac.secret)) && socket.readyState === 1) {
            mac = d.mobile.mac.attach(user.userId, { deviceId: m.mac.id, name: m.mac.name, access: m.mac.access, send })
            cleanup.push(mac.close)
          }
          send({ type: 'ready', rev: await d.hub.revision(user.userId) })
        } catch {
          socket.close(4401, 'unauthorized')
        }
      })
      socket.on('close', () => {
        clearTimeout(timer)
        cleanup.forEach((f) => f())
        cleanup = []
      })
    })
  })

  // The web app (single-page): static files, with index.html for client-side routes.
  if (d.webRoot && existsSync(d.webRoot)) {
    await app.register(fastifyStatic, {
      root: d.webRoot,
      index: 'index.html',
      cacheControl: false,
      // Hashed assets never change; the page and the service worker must always be checked for updates.
      setHeaders: (res, path) => void res.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : /\.(html|webmanifest)$|sw\.js$/.test(path) ? 'no-cache' : 'public, max-age=3600')
    })
    app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
      // A missing asset must be a 404, never the page (an old version asking for a file that is gone).
      if (/^\/(?:api|downloads|assets)\//.test(req.url)) return reply.status(404).send({ error: 'Not found' })
      reply.header('Cache-Control', 'no-cache')
      return reply.sendFile('index.html')
    })
  }

  return { app, bus }
}
