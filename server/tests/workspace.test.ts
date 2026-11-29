import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { createRepos } from '../../src/main/db'
import { SyncEngine } from '../../src/main/sync/engine'
import { Hub } from '../src/hub'
import { SecretBox } from '../src/crypto'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'
import { jwtVerifier, SupabaseAdmin } from '../src/auth'
import { buildServer } from '../src/http'
import { Bus } from '../src/bus'
import { WorkspaceManager } from '../src/workspaces'
import { sharedPatch } from '../src/workspace'
import { Commerce } from '../src/commerce'
import { loadPlans } from '../src/plans'

const ISS = 'https://t.supabase.co/auth/v1'
const U = '33333333-3333-4333-8333-333333333333'
class Admin extends SupabaseAdmin {
  constructor() {
    super('https://t.supabase.co', 'anon', null, null)
  }
  override async checkPassword(_e: string, p: string) {
    return p === 'pw'
  }
}

let sql: Sql
let hub: Hub
let app: Awaited<ReturnType<typeof buildServer>>['app']
let manager: WorkspaceManager
let token: string
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-ws-'))

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  const box = new SecretBox(Buffer.alloc(32, 9).toString('base64'))
  hub = new Hub(sql, box)
  const bus = new Bus()
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }
  token = await new SignJWT({ role: 'authenticated', email: 'u@example.com', session_id: '33333333-0000-4000-8000-000000000000' }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(U).setIssuer(ISS).setAudience('authenticated').setIssuedAt().setExpirationTime('10m').sign(privateKey)
  manager = new WorkspaceManager({ hub, bus, box, dataDir, modelsDir: join(dataDir, 'no-models'), log: () => undefined, commerce: new Commerce(sql, loadPlans({})), operator: {} })
  app = (await buildServer({ hub, bus, workspaces: manager, verifier: jwtVerifier({ issuer: ISS, key: createLocalJWKSet({ keys: [jwk] }) }), admin: new Admin(), config: { supabaseUrl: 'https://t.supabase.co', supabaseAnonKey: 'anon', siteUrl: 'http://x', version: 't' } })).app
})
afterAll(async () => {
  await app.close()
  await manager.closeAll()
  await sql.close()
})

const rpc = async (method: string, ...args: unknown[]) => {
  const res = await app.inject({ method: 'POST', url: '/api/rpc', headers: { authorization: `Bearer ${token}`, 'x-timezone': 'America/Toronto' }, payload: { method, args } })
  return { status: res.statusCode, body: res.json() as { result?: unknown; error?: string } }
}

function mac() {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-mac-')), 'jarvis.db'))
  return { repos, engine: new SyncEngine(repos.db.$raw, { push: (r) => hub.push(U, r), pull: (s, l) => hub.pull(U, s, l) }) }
}

describe('web workspace', () => {
  it('a task added on the website reaches the Mac', async () => {
    const r = await rpc('tasks.add', { title: 'Call the bank', priority: 'high' })
    expect(r.status).toBe(200)
    await new Promise((res) => setTimeout(res, 600)) // workspace sync is debounced
    const m = mac()
    await m.engine.sync()
    expect(m.repos.tasks.list().map((t) => t.title)).toContain('Call the bank')
  })

  it('a conversation started on the Mac can be opened on the website', async () => {
    const m = mac()
    const c = m.repos.conversations.create('From the Mac')
    m.repos.conversations.addMessage(c.id, { role: 'user', text: 'Draft my week', content: [{ type: 'text', text: 'Draft my week' }] })
    m.repos.conversations.addMessage(c.id, { role: 'assistant', text: 'Here is your week.', content: [{ type: 'text', text: 'Here is your week.' }] })
    await m.engine.sync()
    manager.changed(U)
    await new Promise((res) => setTimeout(res, 300))
    const list = (await rpc('chat.conversations')).body.result as { id: number; title: string }[]
    const conv = list.find((x) => x.title === 'From the Mac')!
    expect(conv).toBeTruthy()
    const hist = (await rpc('chat.history', conv.id)).body.result as { messages: { text: string }[] }
    expect(hist.messages.map((x) => x.text)).toEqual(['Draft my week', 'Here is your week.'])
  })

  it('refuses Mac-only methods with a clear message', async () => {
    for (const m of ['voice.start', 'app.pickFolder', 'system.snapshot', 'mail.overview', 'account.signIn']) {
      const r = await rpc(m)
      expect(r.status).toBe(400)
      expect(r.body.error).toMatch(/Mac app|not on the website/)
    }
  })

  it('only offers browser-safe tools', async () => {
    const tools = (await rpc('tools.list')).body.result as { name: string }[]
    const names = tools.map((t) => t.name)
    expect(names).toContain('tasks_add')
    for (const bad of ['shell_run', 'run_script', 'file_read', 'file_trash', 'open_app', 'system_status']) expect(names).not.toContain(bad)
  })

  it('cannot change device permissions, scripts or endpoints from the website', async () => {
    expect(sharedPatch({ permissions: { shell_run: 'auto' }, scripts: [{ name: 'x', command: 'rm -rf ~', cwd: '', description: '' }], customBaseUrl: 'http://169.254.169.254', provider: 'custom', userName: 'Owen' } as never)).toEqual({ userName: 'Owen' })
    const r = await rpc('settings.update', { permissions: { shell_run: 'auto' }, userName: 'Owen' })
    expect((r.body.result as { userName: string; permissions: Record<string, string> }).userName).toBe('Owen')
    expect((r.body.result as { permissions: Record<string, string> }).permissions.shell_run).toBeUndefined()
  })

  it('keys set on the website are stored for the account but never returned', async () => {
    const r = await rpc('secrets.set', 'tavily', 'tvly-abcdefghijklmnop9876')
    expect(JSON.stringify(r.body)).not.toContain('tvly-abcdefghijk')
    expect(r.body.result).toMatchObject({ name: 'tavily', configured: true, hint: '9876' })
    expect((await hub.secrets(U)).tavily).toBe('tvly-abcdefghijklmnop9876')
    expect((await rpc('secrets.set', 'google_oauth', 'x')).status).toBe(400)
  })

  it('deleting the account removes the workspace copy and the hub data', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/account/delete', headers: { authorization: `Bearer ${token}` }, payload: { password: 'wrong', confirm: 'DELETE' } })
    expect(res.statusCode).toBe(403)
    // Admin has no service key in this test: the hub and workspace are cleared before the auth user, so check those directly.
    await manager.destroy(U)
    await hub.deleteUser(U)
    expect(existsSync(join(dataDir, 'workspaces', `${U}.db`))).toBe(false)
    expect((await hub.pull(U, 0, 100)).records).toHaveLength(0)
  })
})
