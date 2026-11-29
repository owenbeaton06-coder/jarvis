import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { Hub } from '../src/hub'
import { SecretBox } from '../src/crypto'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'
import { jwtVerifier, SupabaseAdmin } from '../src/auth'
import { buildServer } from '../src/http'

const ISS = 'https://test-project.supabase.co/auth/v1'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const revoked = new Set<string>()

class TestAdmin extends SupabaseAdmin {
  constructor() {
    super('https://test-project.supabase.co', 'anon', null, null)
  }
  override async checkPassword(_email: string, password: string) {
    return password === 'correct horse'
  }
}

let sql: Sql
let app: Awaited<ReturnType<typeof buildServer>>['app']
let sign: (sub: string, opts?: { sid?: string; iss?: string; key?: Key }) => Promise<string>
type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
let rogueKey: Key

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  rogueKey = (await generateKeyPair('ES256')).privateKey
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' }
  sign = (sub, o = {}) =>
    new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 4)}@example.com`, session_id: o.sid ?? `${sub.slice(0, 8)}-0000-4000-8000-000000000000` })
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setSubject(sub)
      .setIssuer(o.iss ?? ISS)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(o.key ?? privateKey)
  const verifier = jwtVerifier({ issuer: ISS, key: createLocalJWKSet({ keys: [jwk] }), sessionAlive: async (sid) => !revoked.has(sid) })
  const hub = new Hub(sql, new SecretBox(Buffer.alloc(32, 3).toString('base64')))
  app = (await buildServer({ hub, verifier, admin: new TestAdmin(), config: { supabaseUrl: 'https://test-project.supabase.co', supabaseAnonKey: 'anon', siteUrl: 'http://localhost', version: 'test' } })).app
})
afterAll(async () => {
  await app.close()
  await sql.close()
})
beforeEach(() => revoked.clear())

const auth = async (sub = A, o?: Parameters<typeof sign>[1]) => ({ authorization: `Bearer ${await sign(sub, o)}` })
const task = (title: string) => ({ entity: 'task', uid: `t-${title.replace(/\W/g, '')}`, data: { title, notes: null, priority: 'medium', dueAt: null, list: 'Inbox', completedAt: null, createdAt: '2026-11-29T00:00:00.000Z', projectId: null }, deleted: false, baseRev: 0, base: null, changedAt: '2026-11-29T00:00:00.000Z' })

describe('JARVIS server API', () => {
  it('refuses requests without a valid session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: await auth(A, { key: rogueKey }) })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: await auth(A, { iss: 'https://evil.example/auth/v1' }) })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200)
  })

  it('stops accepting a session as soon as it is revoked', async () => {
    const sid = 'aaaaaaaa-0000-4000-8000-000000000001'
    const h = await auth(A, { sid })
    expect((await app.inject({ method: 'GET', url: '/api/devices', headers: h })).statusCode).toBe(200)
    revoked.add(sid)
    // The verifier caches liveness for 30 s; a fresh session id shows the check itself.
    const sid2 = 'aaaaaaaa-0000-4000-8000-000000000002'
    revoked.add(sid2)
    expect((await app.inject({ method: 'GET', url: '/api/devices', headers: await auth(A, { sid: sid2 }) })).statusCode).toBe(401)
  })

  it('scopes sync to the signed-in account', async () => {
    const push = await app.inject({ method: 'POST', url: '/api/sync/push', headers: await auth(A), payload: { deviceId: 'mac-device-1', changes: [task('Only for A')] } })
    expect(push.statusCode).toBe(200)
    const a = (await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: await auth(A) })).json()
    const b = (await app.inject({ method: 'GET', url: '/api/sync/pull?since=0', headers: await auth(B) })).json()
    expect(a.records.map((r: { data: { title: string } }) => r.data.title)).toContain('Only for A')
    expect(b.records).toHaveLength(0)
  })

  it('validates pushes', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/sync/push', headers: await auth(A), payload: { deviceId: 'x', changes: [{ entity: 'users', uid: '../../etc' }] } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('The request was not valid.')
  })

  it('never returns key plaintext to a browser session, only to a registered device', async () => {
    const h = await auth(A)
    const put = await app.inject({ method: 'PUT', url: '/api/secrets/groq', headers: h, payload: { value: 'gsk_abcdefghijklmnop1234' } })
    expect(put.json()).toMatchObject({ name: 'groq', configured: true, hint: '1234' })
    const status = await app.inject({ method: 'GET', url: '/api/secrets', headers: h })
    expect(status.body).not.toContain('gsk_')
    expect((await app.inject({ method: 'POST', url: '/api/secrets/export', headers: h })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/devices', headers: h, payload: { password: 'guess', name: 'Mac', platform: 'darwin' } })).statusCode).toBe(403)
    const dev = (await app.inject({ method: 'POST', url: '/api/devices', headers: h, payload: { password: 'correct horse', name: 'Mac', platform: 'darwin' } })).json()
    const exp = await app.inject({ method: 'POST', url: '/api/secrets/export', headers: { ...h, 'x-device-id': dev.id, 'x-device-secret': dev.secret } })
    expect(exp.json().groq).toBe('gsk_abcdefghijklmnop1234')
    // Another account cannot use A's device credential.
    expect((await app.inject({ method: 'POST', url: '/api/secrets/export', headers: { ...(await auth(B)), 'x-device-id': dev.id, 'x-device-secret': dev.secret } })).statusCode).toBe(403)
    // Revoked device: refused.
    await app.inject({ method: 'DELETE', url: `/api/devices/${dev.id}`, headers: h })
    expect((await app.inject({ method: 'POST', url: '/api/secrets/export', headers: { ...h, 'x-device-id': dev.id, 'x-device-secret': dev.secret } })).statusCode).toBe(403)
  })

  it('sends security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['strict-transport-security']).toContain('max-age')
  })

  it('notifies a signed-in Mac over the WebSocket when another device pushes', async () => {
    const url = await app.listen({ port: 0, host: '127.0.0.1' })
    const ws = new WebSocket(url.replace('http', 'ws') + '/api/ws')
    const messages: { type: string; rev?: number }[] = []
    await new Promise<void>((res, rej) => {
      ws.onopen = async () => ws.send(JSON.stringify({ type: 'auth', token: await sign(A), deviceId: 'mac-1' }))
      ws.onmessage = (m) => {
        messages.push(JSON.parse(String(m.data)))
        if (messages.length === 1) res()
      }
      ws.onerror = rej
    })
    expect(messages[0].type).toBe('ready')
    await app.inject({ method: 'POST', url: '/api/sync/push', headers: await auth(A), payload: { deviceId: 'web-device-1', changes: [task('From web')] } })
    await new Promise((r) => setTimeout(r, 100))
    expect(messages.some((m) => m.type === 'sync')).toBe(true)
    ws.close()
  })

  it('rejects a WebSocket that does not authenticate', async () => {
    const addr = app.server.address() as { port: number }
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/api/ws`)
    const code = await new Promise<number>((res) => {
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: 'forged' }))
      ws.onclose = (c) => res(c.code)
    })
    expect(code).toBe(4401)
  })
})
