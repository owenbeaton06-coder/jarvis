// JARVIS server entry point. Configuration comes from the environment only; secrets are never logged.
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

const here = fileURLToPath(new URL('.', import.meta.url))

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
  const sql = dbUrl.startsWith('pglite:') ? await pgliteSql(dbUrl.slice(7) || undefined) : await pgSql(dbUrl)
  await migrate(sql)
  setFeedFetcher(safeFetchText) // user-supplied feed URLs never reach the server's own network
  const hub = new Hub(sql, box)
  const bus = new Bus()
  const dataDir = resolve(process.env.DATA_DIR ?? join(here, '..', 'data'))
  const log = (msg: string, err?: unknown) => console.error(`[jarvis-server] ${msg}`, err instanceof Error ? err.message : (err ?? ''))
  const workspaces = new WorkspaceManager({ hub, bus, box, dataDir, modelsDir: resolve(process.env.MODELS_DIR ?? join(here, '..', 'models')), log })
  const { app } = await buildServer({
    hub,
    bus,
    workspaces,
    verifier: supabaseVerifier(supabaseUrl, sql, process.env.SUPABASE_JWT_SECRET?.trim() || undefined),
    admin: new SupabaseAdmin(supabaseUrl, supabaseAnonKey, process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null, sql),
    config: { supabaseUrl, supabaseAnonKey, siteUrl: (process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, ''), version: process.env.JARVIS_VERSION ?? '0.1.0' },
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
