// The phone app's server side: push subscriptions and delivery, the Mac link, and error monitoring.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createECDH, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { pushCategory, readableFromAnotherDevice, readableMethods, REMOTE_TOOLS, type MacAccess } from '../../src/shared/mobile'
import { RPC_METHODS } from '../../src/shared/api'
import { RemoteRequests } from '../../src/main/account/remote'
import { ToolRegistry } from '../../src/main/tools/registry'
import { jwtVerifier, SupabaseAdmin } from '../src/auth'
import { Bus } from '../src/bus'
import { SecretBox } from '../src/crypto'
import { ErrorLog, scrub } from '../src/errors'
import { buildServer } from '../src/http'
import { Hub } from '../src/hub'
import { MacLinks } from '../src/mac'
import { PushService } from '../src/push'
import { migrate } from '../src/schema'
import { pgliteSql, type Sql } from '../src/sql'

const ISS = 'https://t.supabase.co/auth/v1'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const ecdh = createECDH('prime256v1')
const keys = { p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') }
const phone = { endpoint: 'https://web.push.apple.com/abc123', keys }
let sql: Sql, hub: Hub, push: PushService, mac: MacLinks, errors: ErrorLog
let app: Awaited<ReturnType<typeof buildServer>>['app']
let sign: (u: string) => Promise<string>
let sent: { endpoint: string; payload: { title: string; body: string; url: string } }[] = []
let fail = 0
const newErrors: string[] = []

beforeAll(async () => {
  sql = await pgliteSql()
  await migrate(sql)
  await migrate(sql) // running again changes nothing
  const box = new SecretBox(Buffer.alloc(32, 9).toString('base64'))
  hub = new Hub(sql, box)
  push = new PushService(sql, box, 'https://jarvis.example', () => undefined, async (s, p) => {
    if (fail) throw Object.assign(new Error('x'), { statusCode: fail })
    sent.push({ endpoint: s.endpoint, payload: JSON.parse(p) })
  })
  hub.onNotification = (u, n) => void push.send(u, { category: pushCategory(n.kind), title: n.title, body: n.body, url: '/app?open=alerts' })
  mac = new MacLinks(() => undefined, 300)
  errors = new ErrorLog(sql, 't1', (m) => newErrors.push(m))
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }
  sign = (u) => new SignJWT({ role: 'authenticated', email: `${u[0]}@example.com`, session_id: u }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(u).setIssuer(ISS).setAudience('authenticated').setIssuedAt().setExpirationTime('10m').sign(privateKey)
  const webRoot = mkdtempSync(join(tmpdir(), 'web-'))
  mkdirSync(join(webRoot, 'assets'))
  for (const [f, t] of [['index.html', '<html>'], ['sw.js', '1'], ['manifest.webmanifest', '{}'], ['assets/a-1234.js', '1']]) writeFileSync(join(webRoot, f), t)
  app = (await buildServer({ hub, bus: new Bus(), verifier: jwtVerifier({ issuer: ISS, key: createLocalJWKSet({ keys: [jwk] }) }), admin: new SupabaseAdmin('https://t.supabase.co', 'anon', null, null), config: { supabaseUrl: 'https://t.supabase.co', supabaseAnonKey: 'a', siteUrl: 'http://x', version: 't' }, webRoot, mobile: { push, mac, errors, isOwner: async (u) => u === A } })).app
  await app.listen({ port: 0, host: '127.0.0.1' })
})
afterAll(async () => {
  await app.close()
  await sql.close()
})
beforeEach(() => {
  sent = []
  fail = 0
})
const req = async (u: string | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: u ? { authorization: `Bearer ${await sign(u)}` } : {}, payload })
const notify = (u: string, kind: string, extra = {}) => {
  const now = new Date().toISOString()
  return hub.push(u, { deviceId: 'mac-device', changes: [{ entity: 'notification', uid: randomBytes(8).toString('hex'), data: { kind, title: `T ${kind}`, body: 'b', level: 'info', readAt: null, createdAt: now, ...extra }, deleted: false, baseRev: 0, base: null, changedAt: now }] })
}

describe('push notifications', () => {
  it('needs a session and only accepts real push services', async () => {
    expect((await req(null, 'PUT', '/api/push', { subscription: phone })).statusCode).toBe(401)
    for (const endpoint of ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://169.254.169.254/latest', 'https://web.push.apple.com.evil.example/x', 'https://web.push.apple.com:8443/x', 'https://notpush.apple.com.co/x']) expect((await req(A, 'PUT', '/api/push', { subscription: { endpoint, keys } })).statusCode, endpoint).toBe(400)
    expect((await req(A, 'PUT', '/api/push', { subscription: phone })).json()).toEqual({ ok: true })
  })
  it('reports this device’s state and keeps one signing key', async () => {
    const s = (await req(A, 'POST', '/api/push/status', { endpoint: phone.endpoint })).json()
    expect(s.subscribed).toBe(true)
    expect((await req(B, 'POST', '/api/push/status', { endpoint: phone.endpoint })).json()).toMatchObject({ subscribed: false, publicKey: s.publicKey })
    const [row] = await sql.query<{ value: string }>("SELECT value FROM jarvis.server_state WHERE key = 'vapid'")
    expect(row.value).not.toContain('privateKey') // sealed at rest
  })
  it('sends a new notification to its owner only, by chosen category, and never old or read ones', async () => {
    await notify(A, 'job')
    await notify(B, 'job')
    await notify(A, 'market') // intelligence is off by default
    await notify(A, 'job', { createdAt: '2026-01-01T00:00:00.000Z' })
    await notify(A, 'job', { readAt: new Date().toISOString() })
    await expect.poll(() => sent.map((s) => s.payload.title)).toEqual(['T job'])
    expect(sent[0].payload.url).toBe('/app?open=alerts')
    await req(A, 'PUT', '/api/push', { subscription: phone, categories: ['intelligence'] })
    await notify(A, 'market')
    await notify(A, 'job')
    await expect.poll(() => sent.map((s) => s.payload.title)).toEqual(['T job', 'T market'])
  })
  it('forgets a device the push service says is gone, and keeps it after a temporary failure', async () => {
    fail = 500
    expect(await push.send(A, { category: 'intelligence', title: 'x', body: '' })).toBe(0)
    expect(await push.categories(A, phone.endpoint)).not.toBeNull()
    fail = 410
    await push.send(A, { category: 'intelligence', title: 'x', body: '' })
    expect(await push.categories(A, phone.endpoint)).toBeNull()
  })
  it('a browser that changes account stops getting the old account’s alerts; deleting the account removes it', async () => {
    await push.subscribe(A, phone)
    await push.subscribe(B, phone)
    expect(await push.send(A, { category: 'alerts', title: 'x', body: '' })).toBe(0)
    expect(await push.send(B, { category: 'alerts', title: 'x', body: '' })).toBe(1)
    await hub.deleteUser(B)
    expect(await push.categories(B, phone.endpoint)).toBeNull()
  })
  it('sorts JARVIS’s own notification kinds', () => {
    expect(['job', 'reminder', 'finance', 'system', 'server-error', 'performance', 'studio', 'whatever'].map(pushCategory)).toEqual(['automations', 'reminders', 'intelligence', 'system', 'system', 'reminders', 'automations', 'alerts'])
  })
})

describe('the Mac link', () => {
  const ran: string[] = []
  /** A real RemoteRequests over a real registry, as on the Mac. */
  const aMac = (access: () => MacAccess) => {
    const log = { log: () => ({ id: 1 }), finish: () => undefined }
    const registry = new ToolRegistry({ repos: { activity: log }, settings: () => ({ permissions: {} }), emit: () => undefined } as never, { decide: async () => 'declined' } as never)
    registry.register(...(REMOTE_TOOLS.map((t) => ({ name: t.name, description: 'd', schema: t.schema, risk: t.kind === 'view' ? 'safe' : 'confirm', describe: () => ({ title: '', detail: '' }), run: async (i: unknown) => (ran.push(`${t.name} ${JSON.stringify(i)}`), `did ${t.name}`) })) as never[]))
    return new RemoteRequests({ access, registry: () => registry, locked: () => false })
  }
  const attach = (u: string, access: MacAccess, real = access) => {
    const r = aMac(() => real)
    const link = mac.attach(u, { deviceId: `d-${u}`, name: 'MacBook', access, send: (m) => void r.handle(m).then((a) => a && link.receive(a)) })
    return link
  }
  beforeEach(() => void (ran.length = 0))

  it('fails plainly when no Mac is connected, and never reaches another user’s Mac', async () => {
    const l = attach(B, 'actions')
    await expect(mac.request(A, 'system_status', {})).rejects.toThrow('not connected, so nothing was done')
    expect(mac.status(A)).toEqual({ online: false, name: null, access: 'off' })
    expect(ran).toEqual([])
    l.close()
  })
  it('follows the Mac’s setting: off, look only, look and act', async () => {
    let l = attach(A, 'off')
    await expect(mac.request(A, 'system_status', {})).rejects.toThrow('does not accept requests')
    l.close()
    l = attach(A, 'view')
    expect(await mac.request(A, 'system_status', {})).toBe('did system_status')
    await expect(mac.request(A, 'open_app', { name: 'Safari' })).rejects.toThrow('look, not act')
    l.receive({ type: 'mac-access', access: 'actions' })
    // The server now believes actions are allowed, but the Mac itself still says look only.
    await expect(mac.request(A, 'open_app', { name: 'Safari' })).rejects.toThrow('settings do not allow')
    l.close()
    l = attach(A, 'actions')
    expect(await mac.request(A, 'open_app', { name: 'Safari' })).toBe('did open_app')
    expect(ran).toEqual(['system_status {}', 'open_app {"name":"Safari"}'])
    l.close()
  })
  it('refuses anything outside the short list, on the server and again on the Mac', async () => {
    const l = attach(A, 'actions')
    for (const t of ['shell_run', 'move_file', 'send_imessage', 'settings.update']) await expect(mac.request(A, t, {})).rejects.toThrow('cannot be done')
    await expect(mac.request(A, 'open_url', { url: 'file:///etc/passwd' })).rejects.toThrow()
    const m = aMac(() => 'actions')
    const ask = (tool: string, input: object, id = crypto.randomUUID()) => m.handle({ type: 'mac-request', id, tool, input, expiresAt: Date.now() + 1000 })
    expect(await ask('shell_run', { command: 'ls' })).toMatchObject({ ok: false })
    expect(await ask('open_app', { name: '../../x; rm' })).toMatchObject({ ok: false })
    expect(await m.handle({ type: 'mac-request', id: crypto.randomUUID(), tool: 'open_app', input: { name: 'Safari' }, expiresAt: Date.now() - 120_000 })).toMatchObject({ ok: false, text: expect.stringContaining('too late') })
    const id = crypto.randomUUID()
    expect(await ask('open_app', { name: 'Notes' }, id)).toMatchObject({ ok: true })
    expect(await ask('open_app', { name: 'Notes' }, id)).toBeNull() // replayed
    expect(ran).toEqual(['open_app {"name":"Notes"}'])
    l.close()
  })
  it('never claims success when the Mac goes quiet or drops, and cuts off a revoked Mac', async () => {
    const silent = mac.attach(A, { deviceId: 'q', name: 'Mac', access: 'view', send: () => undefined })
    await expect(mac.request(A, 'system_status', {})).rejects.toThrow('not known whether this ran')
    const p = mac.request(A, 'system_status', {})
    mac.drop(A, 'q')
    await expect(p).rejects.toThrow('dropped before it answered')
    expect(mac.status(A).online).toBe(false)
    silent.close()
  })
  it('reads any Mac screen when allowed, never changes anything, and answers only its own question', async () => {
    let link: { receive: (m: unknown) => void; close: () => void } | null = null
    const asked: unknown[] = []
    link = mac.attach(A, {
      deviceId: 'r',
      name: 'Mac',
      access: 'view',
      send: (m) => {
        asked.push(m)
        const q = m as { id: string; method: string }
        queueMicrotask(() => link!.receive({ type: 'mac-rpc-result', id: q.id, ok: true, data: { from: q.method } }))
      }
    })
    await expect(mac.read(A, 'hockey.dashboard', [])).resolves.toEqual({ from: 'hockey.dashboard' })
    await expect(mac.read(A, 'finance.deleteAccount', ['x'])).rejects.toThrow('cannot be read')
    await expect(mac.read(A, 'secrets.list', [])).rejects.toThrow('cannot be read')
    await expect(mac.read(B, 'hockey.dashboard', [])).rejects.toThrow('not connected')
    expect(asked).toHaveLength(1)
    link.close()
    const off = mac.attach(A, { deviceId: 'o', name: 'Mac', access: 'off', send: () => undefined })
    await expect(mac.read(A, 'hockey.dashboard', [])).rejects.toThrow('does not share')
    off.close()
  })
  it('lists exactly what can be read: nothing that decides, changes, sends or spends', () => {
    const all = new Set<string>(RPC_METHODS)
    expect(readableMethods().filter((m) => !all.has(m))).toEqual([])
    for (const m of ['approval.respond', 'ops.command', 'ops.confirm', 'ops.answer', 'ops.enableFlow', 'ops.useTemplate', 'ops.runFlow', 'res.accept', 'res.del', 'archive.emptyTrash', 'archive.bulk', 'documents.execute', 'anom.act', 'sec.answer', 'sec.trust', 'web.input', 'web.navigate', 'web.debugTool', 'chat.new', 'chat.regenerate', 'memory.save', 'settings.get', 'secrets.status', 'comms.call', 'comms.iphoneCall', 'kg.maintain', 'paper.manualEntry', 'vision.frame', 'tasks.complete', 'wsim.notes']) expect(readableFromAnotherDevice(m), m).toBe(false)
    expect(readableFromAnotherDevice('hockey.briefingPrefs')).toBe(true)
    expect(readableFromAnotherDevice('hockey.briefingPrefs', [{ teams: [] }])).toBe(false)
    expect(readableFromAnotherDevice('tickr.brief', [true])).toBe(false)
    // Names that say they change something never belong in the list.
    expect(readableMethods().filter((m) => /\.(add|create|update|delete|remove|del|save|set|run[A-Z]|start|stop|send|approve|respond|reject|decide|accept|import|move|rename|record|enable|disable|connect|disconnect|reset|execute|empty|confirm|retry|clear|act$|remember|keep|answer)/.test(m))).toEqual([])
  })
  it('only a socket with a valid device credential becomes the Mac', async () => {
    const dev = await hub.registerDevice(A, 'Studio', 'darwin')
    const connect = async (m: object) => {
      const ws = new WebSocket(`ws://127.0.0.1:${(app.server.address() as { port: number }).port}/api/ws`)
      await new Promise<void>((res) => {
        ws.onopen = async () => ws.send(JSON.stringify({ type: 'auth', token: await sign(A), deviceId: 'x', mac: { name: 'Studio', access: 'view', ...m } }))
        ws.onmessage = () => res()
      })
      return ws
    }
    const bad = await connect({ id: dev.id, secret: 'guess' })
    expect((await req(A, 'GET', '/api/mac')).json().online).toBe(false)
    const ws = await connect(dev)
    expect((await req(A, 'GET', '/api/mac')).json()).toEqual({ online: true, name: 'Studio', access: 'view' })
    expect((await req(B, 'GET', '/api/mac')).json().online).toBe(false)
    bad.close()
    ws.close()
    await expect.poll(async () => (await req(A, 'GET', '/api/mac')).json().online).toBe(false)
  })
})

describe('the Mac’s panels on the website', () => {
  it('adds its table to a database set up before it existed (as the live one was)', async () => {
    const old = await pgliteSql()
    await migrate(old)
    await old.query('DROP TABLE jarvis.mirror')
    await old.query('DELETE FROM jarvis.migrations WHERE id = 4')
    await migrate(old)
    expect(await old.query('SELECT count(*)::int AS n FROM jarvis.mirror')).toEqual([{ n: 0 }])
    await old.close()
  })
  it('only a registered Mac can publish them, only the allowed ones, and only for its own account', async () => {
    const dev = await hub.registerDevice(A, 'Studio', 'darwin')
    const put = async (u: string, h: Record<string, string>, items: object[]) => app.inject({ method: 'PUT', url: '/api/mirror', headers: { authorization: `Bearer ${await sign(u)}`, ...h }, payload: { items } })
    const ok = [{ key: 'finance.overview:[]', data: { netWorth: 1 } }]
    expect((await put(A, {}, ok)).statusCode).toBe(403)
    expect((await put(B, { 'x-device-id': dev.id, 'x-device-secret': dev.secret }, ok)).statusCode).toBe(403)
    expect((await put(A, { 'x-device-id': dev.id, 'x-device-secret': dev.secret }, [{ key: 'secrets.status:[]', data: 1 }])).statusCode).toBe(400)
    expect((await put(A, { 'x-device-id': dev.id, 'x-device-secret': dev.secret }, ok)).json()).toEqual({ ok: true })
    expect((await hub.mirror(A, 'finance.overview:[]'))?.data).toEqual({ netWorth: 1 })
    expect(await hub.mirror(B, 'finance.overview:[]')).toBeNull()
  })
})

describe('error monitoring and the installable app', () => {
  it('groups errors, removes personal details and shows them to the owner only', async () => {
    expect(scrub('owen@x.com eyJabc.def.ghi gsk_abcdef123456 https://a.b/c?token=1')).toBe('<email> <token> <key> https://a.b/c?…')
    for (let i = 0; i < 3; i++) await req(null, 'POST', '/api/client-error', { message: `Boom ${i} for owen@x.com`, stack: 'Error\n at f (a.js:1:2)' })
    await errors.record('server', { message: 'db down' })
    await errors.record('server', { message: 'db down' })
    expect(newErrors).toEqual(['db down'])
    expect((await req(B, 'GET', '/api/errors')).statusCode).toBe(403)
    const list = (await req(A, 'GET', '/api/errors')).json()
    expect(list.find((e: { source: string }) => e.source === 'web')).toMatchObject({ count: 3, message: expect.stringContaining('<email>') })
  })
  it('serves the app so it can install and update', async () => {
    const h = async (u: string) => {
      const r = await app.inject({ url: u })
      return [r.statusCode, r.headers['cache-control'], String(r.headers['content-type']).split(';')[0]]
    }
    expect(await h('/app')).toEqual([200, 'no-cache', 'text/html'])
    expect(await h('/sw.js')).toEqual([200, 'no-cache', expect.stringContaining('javascript')])
    expect(await h('/manifest.webmanifest')).toEqual([200, 'no-cache', 'application/manifest+json'])
    expect((await h('/assets/a-1234.js'))[1]).toContain('immutable')
    expect((await h('/assets/gone.js'))[0]).toBe(404)
  })
})
