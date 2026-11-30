// DEVELOPMENT AND TESTS ONLY: a tiny stand-in for Supabase Auth (GoTrue) so the website, the Mac
// app and the server can be exercised end to end on one machine without Docker. It implements the
// handful of endpoints JARVIS uses, issues real ES256-signed tokens, and keeps users in memory.
// Never deploy this; production uses the user's Supabase project.
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { SignJWT, exportJWK, generateKeyPair, importJWK } from 'jose'

const port = Number(process.env.PORT ?? 9999)
const issuer = `http://localhost:${port}/auth/v1`
// With DEV_AUTH_FILE, users, sessions and the signing key survive restarts (so a signed-in Mac stays signed in).
const file = process.env.DEV_AUTH_FILE
const saved = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
let publicKey, privateKey
if (saved?.key) {
  privateKey = await importJWK(saved.key.private, 'ES256', { extractable: true })
  publicKey = await importJWK(saved.key.public, 'ES256', { extractable: true })
} else ({ publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true }))
const jwk = { ...(await exportJWK(publicKey)), kid: 'dev', alg: 'ES256', use: 'sig' }
const users = new Map((saved?.users ?? []).map((u) => [u.email, { ...u, salt: Buffer.from(u.salt, 'hex'), hash: Buffer.from(u.hash, 'hex') }])) // email -> { id, email, hash, salt, meta }
const refresh = new Map(saved?.refresh ?? []) // token -> { userId, sessionId }
async function persist() {
  if (!file) return
  const key = { private: await exportJWK(privateKey), public: await exportJWK(publicKey) }
  writeFileSync(file, JSON.stringify({ key, users: [...users.values()].map((u) => ({ ...u, salt: u.salt.toString('hex'), hash: u.hash.toString('hex') })), refresh: [...refresh] }), { mode: 0o600 })
}
await persist()

const hash = (pw, salt) => scryptSync(pw, salt, 32)
async function session(u, sessionId = randomUUID()) {
  const access_token = await new SignJWT({ role: 'authenticated', email: u.email, session_id: sessionId, user_metadata: u.meta, amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] })
    .setProtectedHeader({ alg: 'ES256', kid: 'dev' }).setSubject(u.id).setIssuer(issuer).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(privateKey)
  const rt = randomBytes(24).toString('base64url')
  refresh.set(rt, { userId: u.id, sessionId })
  await persist()
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: rt, user: view(u) }
}
const view = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.meta, app_metadata: { provider: 'email' }, created_at: u.created })
const byId = (id) => [...users.values()].find((u) => u.id === id)

async function userFrom(req) {
  const h = req.headers.authorization ?? ''
  const { jwtVerify } = await import('jose')
  try {
    const { payload } = await jwtVerify(h.replace(/^Bearer /, ''), publicKey, { issuer })
    return byId(payload.sub)
  } catch {
    return null
  }
}

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-supabase-api-version')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
  if (req.method === 'OPTIONS') return res.end()
  const url = new URL(req.url, issuer)
  let body = ''
  for await (const c of req) body += c
  const json = body ? JSON.parse(body) : {}
  const send = (status, obj) => (res.writeHead(status, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(obj)))
  const path = url.pathname.replace(/^\/auth\/v1/, '')
  if (path === '/.well-known/jwks.json') return send(200, { keys: [jwk] })
  if (path === '/settings') return send(200, { external: { email: true }, disable_signup: false, mailer_autoconfirm: true })
  if (path === '/signup' && req.method === 'POST') {
    if (users.has(json.email)) return send(422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' })
    if (!json.password || json.password.length < 6) return send(422, { msg: 'Password should be at least 6 characters' })
    const salt = randomBytes(16)
    const u = { id: randomUUID(), email: json.email, salt, hash: hash(json.password, salt), meta: json.data ?? {}, created: new Date().toISOString() }
    users.set(u.email, u)
    await persist()
    return send(200, await session(u))
  }
  if (path === '/token' && url.searchParams.get('grant_type') === 'password') {
    const u = users.get(json.email)
    if (!u || !timingSafeEqual(hash(json.password ?? '', u.salt), u.hash)) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' })
    return send(200, await session(u))
  }
  if (path === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const r = refresh.get(json.refresh_token)
    if (!r) return send(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' })
    refresh.delete(json.refresh_token)
    return send(200, await session(byId(r.userId), r.sessionId))
  }
  if (path === '/user') {
    const u = await userFrom(req)
    if (!u) return send(401, { msg: 'invalid JWT' })
    if (req.method === 'PUT') {
      if (json.data) u.meta = { ...u.meta, ...json.data }
      if (json.password) (u.salt = randomBytes(16)), (u.hash = hash(json.password, u.salt))
      await persist()
    }
    return send(200, view(u))
  }
  if (path === '/logout') return res.writeHead(204).end()
  if (path === '/recover') return send(200, {})
  send(404, { msg: `dev-auth: ${path} not implemented` })
}).listen(port, () => console.error(`[dev-auth] listening on :${port} (development only)`))
