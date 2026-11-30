import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { Hub } from '../src/hub'
import { SecretBox } from '../src/crypto'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'
import { jwtVerifier, SupabaseAdmin } from '../src/auth'
import { buildServer } from '../src/http'
import { Owen } from '../src/owen'
import { jarvisManifest } from '../src/owen/apps/jarvis'
import { manifestSchema, type AppManifest } from '../src/owen/registry'

const ISS = 'https://o.supabase.co/auth/v1'
const A = '66666666-6666-4666-8666-666666666666'
const B = '77777777-7777-4777-8777-777777777777'
const ultron: AppManifest = { ...jarvisManifest, id: 'ultron', name: 'ULTRON', description: 'Future product', firstParty: false, client: 'confidential', features: [{ id: 'core', name: 'Core', requires: 'ultron:free' }], data: { namespace: 'ultron', sharedReads: ['preference'] } }

class Admin extends SupabaseAdmin {
  constructor() {
    super('https://o.supabase.co', 'anon', null, null)
  }
  override async checkPassword(_e: string, p: string) {
    return p === 'pw'
  }
}

let sql: Sql
let owen: Owen
let hub: Hub
let app: Awaited<ReturnType<typeof buildServer>>['app']
let sign: (sub: string) => Promise<string>

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  owen = await Owen.create(sql, [jarvisManifest, ultron])
  hub = new Hub(sql, new SecretBox(Buffer.alloc(32, 4).toString('base64')))
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }
  sign = (sub) => new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 4)}@example.com` }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(sub).setIssuer(ISS).setAudience('authenticated').setIssuedAt().setExpirationTime('10m').sign(privateKey)
  app = (await buildServer({ hub, owen, verifier: jwtVerifier({ issuer: ISS, key: createLocalJWKSet({ keys: [jwk] }) }), admin: new Admin(), config: { supabaseUrl: 'https://o.supabase.co', supabaseAnonKey: 'anon', siteUrl: 'http://x', version: 't' } })).app
})
afterAll(async () => {
  await app.close()
  await sql.close()
})

const as = async (user: string, appId?: string) => ({ authorization: `Bearer ${await sign(user)}`, ...(appId ? { 'x-owen-app': appId } : {}) })

describe('Owen Corp control plane', () => {
  it('registers applications from validated manifests and lists them publicly', async () => {
    expect(() => manifestSchema.parse({ ...jarvisManifest, id: 'Bad Id!' })).toThrow()
    expect(() => manifestSchema.parse({ ...jarvisManifest, scopes: ['everything:all'] })).toThrow()
    const apps = (await app.inject({ url: '/owen/v1/apps' })).json() as { id: string; features: unknown[] }[]
    expect(apps.map((a) => a.id)).toEqual(['jarvis', 'ultron'])
    expect(apps[0].features.length).toBeGreaterThan(3)
  })

  it('connects a first-party product on first use and creates the Owen ID profile', async () => {
    expect((await app.inject({ url: '/api/devices', headers: await as(A) })).statusCode).toBe(200) // no header = JARVIS (older clients)
    const me = (await app.inject({ url: '/owen/v1/me', headers: await as(A) })).json()
    expect(me.profile.email).toBe('6666@example.com')
    expect(me.connections.map((c: { appId: string; revokedAt: string | null }) => [c.appId, c.revokedAt])).toEqual([['jarvis', null]])
  })

  it('refuses unknown and disabled applications', async () => {
    expect((await app.inject({ url: '/api/devices', headers: await as(A, 'skynet') })).statusCode).toBe(404)
    await owen.registry.setStatus('jarvis', 'disabled')
    const r = await app.inject({ url: '/api/devices', headers: await as(A, 'jarvis') })
    expect(r.statusCode).toBe(403)
    expect(r.json().error).toMatch(/temporarily unavailable/)
    await owen.registry.setStatus('jarvis', 'active')
  })

  it('keeps a third-party product out until the user connects it', async () => {
    expect((await app.inject({ url: '/api/devices', headers: await as(A, 'ultron') })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/owen/v1/me/connect', headers: await as(A, 'ultron') })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/devices', headers: await as(A, 'ultron') })).statusCode).toBe(200)
  })

  it('disconnecting JARVIS stops it (and its Macs) until the user signs in again', async () => {
    const dev = (await app.inject({ method: 'POST', url: '/api/devices', headers: await as(A, 'jarvis'), payload: { password: 'pw', name: 'Mac', platform: 'darwin' } })).json()
    expect((await app.inject({ method: 'DELETE', url: '/owen/v1/me/apps/jarvis', headers: await as(A) })).statusCode).toBe(200)
    const r = await app.inject({ url: '/api/sync/pull?since=0', headers: await as(A, 'jarvis') })
    expect(r.statusCode).toBe(403)
    expect(r.json().error).toMatch(/disconnected JARVIS/)
    expect(await hub.verifyDevice(A, dev.id, dev.secret)).toBe(false)
    // Signing in again reconnects it.
    expect((await app.inject({ method: 'POST', url: '/owen/v1/me/connect', headers: await as(A, 'jarvis') })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/devices', headers: await as(A, 'jarvis') })).statusCode).toBe(200)
  })

  it('keeps each Owen ID separate', async () => {
    const me = (await app.inject({ url: '/owen/v1/me', headers: await as(B) })).json()
    expect(me.connections).toEqual([])
    expect((await app.inject({ method: 'DELETE', url: '/owen/v1/me/apps/jarvis', headers: await as(B) })).statusCode).toBe(404)
    expect((await app.inject({ url: '/owen/v1/me/audit', headers: await as(B) })).json()).toEqual([])
  })

  it('audits security events without recording secrets', async () => {
    await app.inject({ method: 'PUT', url: '/api/secrets/groq', headers: await as(A, 'jarvis'), payload: { value: 'gsk_super_secret_value_123456' } })
    const log = (await app.inject({ url: '/owen/v1/me/audit', headers: await as(A) })).json() as { action: string; target: string; appId: string }[]
    const actions = log.map((l) => l.action)
    for (const a of ['app.connected', 'app.disconnected', 'device.registered', 'keys.set']) expect(actions).toContain(a)
    expect(JSON.stringify(log)).not.toContain('gsk_super_secret')
    expect(log.find((l) => l.action === 'keys.set')).toMatchObject({ target: 'groq', appId: 'jarvis' })
  })

  it('rotates and verifies confidential client secrets (stored only as hashes)', async () => {
    const secret = await owen.registry.rotateSecret('ultron')
    expect(await owen.registry.verifySecret('ultron', secret)).toBe(true)
    expect(await owen.registry.verifySecret('ultron', secret + 'x')).toBe(false)
    const [row] = await sql.query<{ secret_hash: string }>("SELECT secret_hash FROM owen.apps WHERE id = 'ultron'")
    expect(row.secret_hash).not.toContain(secret)
  })

  it('account deletion removes the Owen ID footprint and anonymizes its audit trail', async () => {
    await owen.accounts.deleteUser(A)
    expect(await owen.accounts.connections(A)).toEqual([])
    expect(await owen.accounts.profile(A)).toBeNull()
    expect(await owen.audit.forUser(A)).toEqual([])
  })
})

describe('owners', () => {
  it('OWEN_OWNER_EMAILS accounts become owners on first use and get complimentary Ultra', async () => {
    const { Commerce } = await import('../src/commerce')
    const { loadPlans } = await import('../src/plans')
    const s2 = await pgliteSql()
    await migrate(s2)
    const o2 = await Owen.create(s2, [jarvisManifest], new Set(['8888@example.com']))
    const OWNER = '88888888-8888-4888-8888-888888888888'
    await o2.accounts.access({ userId: OWNER, email: '8888@Example.com', sessionId: null }, 'jarvis')
    expect(await o2.accounts.roles(OWNER)).toEqual(['owner'])
    expect((await o2.audit.forUser(OWNER)).map((e) => e.action)).toContain('role.granted')
    await o2.accounts.access({ userId: B, email: '7777@example.com', sessionId: null }, 'jarvis')
    expect(await o2.accounts.roles(B)).toEqual([])
    const commerce = new Commerce(s2, loadPlans({}), new Set(['8888@example.com']))
    expect(await commerce.subscription(OWNER, '8888@example.com')).toMatchObject({ plan: 'ultra', status: 'comped' })
    await s2.close()
  })
})
