// JARVIS server entry point. Configuration comes from the environment only; secrets are never logged.
import { setDefaultResultOrder } from 'node:dns'
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setFeedFetcher } from '../../src/main/integrations/news'
import { SupabaseAdmin, supabaseVerifier } from './auth'
import { Bus } from './bus'
import { SecretBox } from './crypto'
import { buildServer } from './http'
import { Hub } from './hub'
import { safeFetchText } from './safefetch'
import { migrate } from './schema'
import { pgSql, pgliteSql } from './sql'
import { WorkspaceManager } from './workspaces'
import { Commerce } from './commerce'
import { loadPlans } from './plans'
import { StripeClient } from './stripe'
import { Owen } from './owen'
import { ErrorLog } from './errors'
import { MacLinks } from './mac'
import { PushService } from './push'
import { pushCategory } from '../../src/shared/mobile'

const here = fileURLToPath(new URL('.', import.meta.url))
// Small hosting plans are slow to connect: Node's 250 ms per address made every outgoing request
// (AI providers, weather) fail as "unreachable". IPv4 first, and time enough to connect.
setDefaultAutoSelectFamilyAttemptTimeout(3000)
setDefaultResultOrder('ipv4first')

function need(name: string): string {
  const v = process.env[name]?.trim()
  if (!v) {
    console.error(`[jarvis-server] missing required environment variable ${name} (see server/README.md)`)
    process.exit(1)
  }
  return v
}

async function main() {
  const supabaseUrl = need('SUPABASE_URL').replace(/\/$/, '')
  const supabaseAnonKey = need('SUPABASE_ANON_KEY')
  const box = new SecretBox(need('JARVIS_MASTER_KEY'))
  const dbUrl = need('DATABASE_URL')
  const sql = dbUrl.startsWith('pglite:') ? await pgliteSql(dbUrl.slice(7) || undefined) : await pgSql(dbUrl, process.env.DATABASE_CA)
  await migrate(sql)
  const emails = (k: string) => new Set((process.env[k] ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))
  // Owners administer Owen Corp and never pay (complimentary Ultra). Keep Supabase's "Confirm email" on.
  const owners = emails('OWEN_OWNER_EMAILS')
  const owen = await Owen.create(sql, undefined, owners)
  setFeedFetcher(safeFetchText) // user-supplied feed URLs never reach the server's own network
  const hub = new Hub(sql, box)
  const bus = new Bus()
  const dataDir = resolve(process.env.DATA_DIR ?? join(here, '..', 'data'))
  const log = (msg: string, err?: unknown) => console.error(`[jarvis-server] ${msg}`, err instanceof Error ? err.message : (err ?? ''))
  const env = (k: string) => process.env[k]?.trim() || null
  const comped = new Set([...emails('JARVIS_COMPED_EMAILS'), ...owners])
  const commerce = new Commerce(sql, loadPlans(), comped)
  const operator = { groq: env('JARVIS_OPERATOR_GROQ_KEY') ?? undefined, tavily: env('JARVIS_OPERATOR_TAVILY_KEY') ?? undefined }
  const siteUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, '')
  const version = process.env.JARVIS_VERSION ?? process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? '0.1.0'
  const push = new PushService(sql, box, siteUrl.startsWith('https:') ? siteUrl : 'mailto:jarvis@localhost.invalid', log)
  hub.onNotification = (userId, n) => void push.send(userId, { category: pushCategory(n.kind), title: n.title, body: n.body, url: '/app?open=alerts', tag: n.kind }).catch((e) => log('push failed', e))
  const mac = new MacLinks((userId) => bus.publish(userId, { type: 'event', event: { type: 'mac-status', status: mac.status(userId) } }))
  const ownerIds = async () => (await sql.query<{ user_id: string }>("SELECT user_id FROM owen.roles WHERE role = 'owner'")).map((r) => r.user_id)
  // A new kind of server error reaches the owner as a normal JARVIS notification (and push).
  const errors = new ErrorLog(sql, version, (message) => void ownerIds().then((ids) => Promise.all(ids.map((id) => hub.notify(id, { kind: 'server-error', title: 'JARVIS server error', body: message, level: 'error' })))).catch((e) => log('could not report an error', e)))
  for (const ev of ['uncaughtException', 'unhandledRejection'] as const)
    process.on(ev, (e: unknown) => {
      const err = e instanceof Error ? e : new Error(String(e))
      log(ev, err)
      void errors.record('server', { message: err.message, stack: err.stack, where: ev }).catch(() => undefined).finally(() => ev === 'uncaughtException' && process.exit(1))
    })
  const workspaces = new WorkspaceManager({ mac, push, hub, bus, box, dataDir, modelsDir: resolve(process.env.MODELS_DIR ?? join(here, '..', 'models')), log, commerce, operator })
  const { app } = await buildServer({
    hub,
    bus,
    workspaces,
    verifier: supabaseVerifier(supabaseUrl, sql, process.env.SUPABASE_JWT_SECRET?.trim() || undefined),
    admin: new SupabaseAdmin(supabaseUrl, supabaseAnonKey, process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null, sql),
    config: { supabaseUrl, supabaseAnonKey, siteUrl, version },
    mobile: { push, mac, errors, isOwner: async (id) => (await ownerIds()).includes(id) },
    commerce,
    owen,
    billing: { stripe: env('STRIPE_SECRET_KEY') ? new StripeClient(env('STRIPE_SECRET_KEY')!) : null, webhookSecret: env('STRIPE_WEBHOOK_SECRET'), siteUrl, changed: (u) => workspaces.changed(u), audit: (userId, action, details) => owen.audit.log(action, { userId, appId: 'owen-billing' }, null, details), log },
    demo: { key: env('JARVIS_DEMO_GROQ_KEY') ?? operator.groq ?? null, dailyCap: Number(env('JARVIS_DEMO_DAILY_CAP') ?? 300) },
    releasesDir: resolve(process.env.RELEASES_DIR ?? join(here, '..', 'releases')),
    publishedReleases: resolve(join(here, '..', 'release-manifest.json')),
    webRoot: resolve(process.env.WEB_ROOT ?? join(here, '..', '..', 'out', 'web')),
    log: process.env.LOG_REQUESTS === '1'
  })
  const port = Number(process.env.PORT ?? 8787)
  await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' })
  console.error(`[jarvis-server] listening on :${port}`)
  const stop = async () => {
    await app.close()
    await workspaces.closeAll()
    await sql.close()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

void main()
