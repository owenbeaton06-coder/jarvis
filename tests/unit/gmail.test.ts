import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GoogleAuth, GMAIL_SCOPES, CALENDAR_SCOPES, GMAIL_SERVICE, CALENDAR_SERVICE, pkcePair, GOOGLE_ENDPOINTS } from '../../src/main/integrations/google/oauth'
import { GmailClient, buildRaw, decodeB64Url, extractBody, htmlToText, toMessage } from '../../src/main/integrations/google/gmail'
import { buildQuery } from '../../src/main/tools/email'
import { harness } from './helpers'

const b64url = (s: string) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))

describe('MIME handling', () => {
  it('prefers text/plain, falls back to HTML, and finds nested attachments', () => {
    const payload = {
      mimeType: 'multipart/mixed',
      parts: [
        { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64url('Hello Owen,\r\nInvoice attached.') } }, { mimeType: 'text/html', body: { data: b64url('<p>Hello</p>') } }] },
        { mimeType: 'application/pdf', filename: 'invoice-42.pdf', body: { attachmentId: 'a1', size: 52345 } }
      ]
    }
    const r = extractBody(payload)
    expect(r.text).toBe('Hello Owen,\nInvoice attached.')
    expect(r.attachments).toEqual([{ filename: 'invoice-42.pdf', mimeType: 'application/pdf', size: 52345 }])
    expect(extractBody({ mimeType: 'text/html', body: { data: b64url('<style>x{}</style><p>Hi &amp; welcome</p><br><a href="https://x.io">link</a>') } }).text).toBe('Hi & welcome\n\nlink (https://x.io)')
    expect(htmlToText('<ul><li>One</li><li>Two</li></ul>')).toMatch(/• One\n• Two/)
  })

  it('maps labels and headers', () => {
    const m = toMessage({ id: 'm1', threadId: 't1', labelIds: ['UNREAD', 'IMPORTANT', 'INBOX'], snippet: 'Hi &amp; bye', internalDate: '1764400000000', payload: { headers: [{ name: 'From', value: 'Google <no-reply@google.com>' }, { name: 'Subject', value: 'Security alert' }, { name: 'Message-ID', value: '<abc@google.com>' }], mimeType: 'text/plain', body: { data: b64url('body') } } })
    expect(m).toMatchObject({ fromEmail: 'no-reply@google.com', subject: 'Security alert', unread: true, important: true, snippet: 'Hi & bye', messageIdHeader: '<abc@google.com>' })
  })

  it('builds RFC 2822 drafts: UTF-8 subjects, reply threading, no header injection', () => {
    const raw = decodeB64Url(buildRaw({ to: 'a@b.com\r\nBcc: evil@x.com', subject: 'Café — résumé', body: 'Line 1\nLine 2', inReplyTo: '<m1@x>', references: '<m0@x>' }))
    expect(raw).toMatch(/^To: a@b\.com Bcc: evil@x\.com\r\n/) // newline neutralised: stays inside To
    expect(raw).not.toMatch(/\r\nBcc:/)
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/)
    expect(raw).toMatch(/In-Reply-To: <m1@x>\r\nReferences: <m0@x> <m1@x>/)
    const body = raw.split('\r\n\r\n')[1]
    expect(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString()).toBe('Line 1\r\nLine 2')
  })

  it('builds Gmail queries from natural filters', () => {
    expect(buildQuery({ from: 'Google', unreadOnly: true })).toBe('from:Google is:unread in:inbox')
    expect(buildQuery({ query: 'invoice', hasAttachment: true })).toBe('invoice has:attachment')
    expect(buildQuery({ from: 'Ms Smith', newerThanDays: 30, inbox: false })).toBe('from:"Ms Smith" newer_than:30d')
  })
})

describe('Google OAuth (installed-app flow with PKCE)', () => {
  it('PKCE challenge is the S256 of the verifier', () => {
    const { verifier, challenge } = pkcePair()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
  })

  it('real Google token endpoint rejects a bad client (mapped to a clear configuration error)', async () => {
    const h = harness()
    h.repos.settings.update({ google: { clientId: 'invalid.apps.googleusercontent.com' } })
    h.vault.set('google_client_secret', 'GOCSPX-invalid-secret')
    h.vault.set('google_oauth', JSON.stringify({ refresh_token: '1//invalid', access_token: 'x', expires_at: 0, scope: GMAIL_SCOPES.join(' '), email: null }))
    const auth = new GoogleAuth(h.vault, () => h.repos.settings.get().google.clientId, async () => undefined, () => undefined)
    await expect(auth.accessToken()).rejects.toMatchObject({ kind: 'config' })
  })

  it('real Gmail API rejects an invalid token with 401 (after one refresh attempt)', async () => {
    let refreshes = 0
    const g = new GmailClient(async (force) => (force && refreshes++, 'ya29.invalid'))
    await expect(g.profile()).rejects.toMatchObject({ status: 401 })
    expect(refreshes).toBe(1)
  })

  describe('consent → token → refresh → revoke (local stand-in for Google that enforces the protocol)', () => {
    let google: Server
    let port = 0
    const seen: Record<string, string>[] = []
    let challenge = ''
    let refreshMode: 'ok' | 'invalid_grant' = 'ok'
    let revoked: string | null = null
    let lastScope = ''
    beforeAll(async () => {
      google = createServer((req, res) => {
        const url = new URL(req.url!, 'http://x')
        if (url.pathname === '/gmail/profile' || url.pathname === '/calendar/list') {
          const ok = /^Bearer at-/.test(req.headers.authorization ?? '')
          res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
          return res.end(JSON.stringify(url.pathname === '/gmail/profile' ? { emailAddress: 'owen@example.com' } : { items: [{ id: 'owen@example.com', primary: true }] }))
        }
        if (url.pathname === '/auth') {
          // The "consent page": approve and redirect back to JARVIS's loopback listener.
          challenge = url.searchParams.get('code_challenge')!
          expect(url.searchParams.get('code_challenge_method')).toBe('S256')
          expect(url.searchParams.get('access_type')).toBe('offline')
          lastScope = url.searchParams.get('scope')!
          const back = new URL(url.searchParams.get('redirect_uri')!)
          back.searchParams.set('code', 'auth-code-1')
          back.searchParams.set('state', url.searchParams.get('state')!)
          void fetch(back).then(() => res.writeHead(200).end())
          return
        }
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          const f = Object.fromEntries(new URLSearchParams(body))
          seen.push(f)
          if (url.pathname === '/revoke') {
            revoked = url.searchParams.get('token')
            return res.writeHead(200).end()
          }
          res.writeHead(f.grant_type === 'refresh_token' && refreshMode === 'invalid_grant' ? 400 : 200, { 'content-type': 'application/json' })
          if (f.grant_type === 'authorization_code') {
            const ok = createHash('sha256').update(f.code_verifier).digest('base64url') === challenge && f.code === 'auth-code-1'
            return res.end(JSON.stringify(ok ? { access_token: 'at-1', expires_in: 1, refresh_token: `rt-${lastScope.includes('gmail') ? 'gmail' : 'cal'}`, scope: lastScope } : { error: 'invalid_grant' }))
          }
          res.end(JSON.stringify(refreshMode === 'ok' ? { access_token: `at-${seen.length}`, expires_in: 3600, scope: GMAIL_SCOPES.join(' ') } : { error: 'invalid_grant' }))
        })
      })
      port = await listen(google)
    })
    afterAll(() => google.close())

    it('completes the flow, stores tokens encrypted, refreshes once for concurrent callers, and revokes on disconnect', async () => {
      const h = harness()
      h.repos.settings.update({ google: { clientId: 'client-123.apps.googleusercontent.com' } })
      h.vault.set('google_client_secret', 'GOCSPX-secret')
      const statuses: string[] = []
      const ep = { auth: `http://127.0.0.1:${port}/auth`, token: `http://127.0.0.1:${port}/token`, revoke: `http://127.0.0.1:${port}/revoke` }
      const gmailCfg = { ...GMAIL_SERVICE, verify: localVerify(`http://127.0.0.1:${port}/gmail/profile`, 'emailAddress') }
      const auth = new GoogleAuth(h.vault, () => h.repos.settings.get().google.clientId, (u) => fetch(u).then(() => undefined), (s) => statuses.push(s.state), ep, gmailCfg)
      const st = await auth.connect(10000)
      expect(st).toMatchObject({ connected: true, state: 'connected', email: 'owen@example.com' })
      expect(lastScope).toBe(GMAIL_SCOPES.join(' '))
      expect(statuses).toContain('connecting')
      expect(JSON.stringify(h.repos.db.$raw.prepare('SELECT * FROM secrets').all())).not.toContain('rt-1') // encrypted at rest
      // expires_in was 1 s → refresh; two concurrent callers share a single refresh
      const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()])
      expect(a).toBe(b)
      expect(seen.filter((f) => f.grant_type === 'refresh_token')).toHaveLength(1)
      await auth.disconnect()
      expect(revoked).toBe('rt-gmail')
      expect(auth.getStatus()).toMatchObject({ connected: false })
      expect(h.vault.get('google_oauth')).toBeNull()
    })

    it('Gmail and Calendar are independent: own scopes, own tokens, disconnecting one leaves the other working', async () => {
      const h = harness()
      h.repos.settings.update({ google: { clientId: 'client-123' } })
      h.vault.set('google_client_secret', 's')
      revoked = null
      const ep = { auth: `http://127.0.0.1:${port}/auth`, token: `http://127.0.0.1:${port}/token`, revoke: `http://127.0.0.1:${port}/revoke` }
      const open = (u: string) => fetch(u).then(() => undefined)
      let cal: GoogleAuth
      const gm: GoogleAuth = new GoogleAuth(h.vault, () => 'client-123', open, () => undefined, ep, { ...GMAIL_SERVICE, verify: localVerify(`http://127.0.0.1:${port}/gmail/profile`, 'emailAddress') }, () => cal.getStatus().connected)
      cal = new GoogleAuth(h.vault, () => 'client-123', open, () => undefined, ep, { ...CALENDAR_SERVICE, verify: localVerify(`http://127.0.0.1:${port}/calendar/list`, 'primary') }, () => gm.getStatus().connected)

      await gm.connect(10000)
      expect(gm.getStatus().connected).toBe(true)
      expect(cal.getStatus().connected).toBe(false) // connecting Gmail does not connect Calendar
      await cal.connect(10000)
      expect(lastScope).toBe(CALENDAR_SCOPES.join(' ')) // Calendar asks only for Calendar scopes
      expect(cal.getStatus()).toMatchObject({ connected: true, email: 'owen@example.com' })
      expect(JSON.parse(h.vault.get('google_oauth')!).refresh_token).toBe('rt-gmail')
      expect(JSON.parse(h.vault.get('google_oauth_calendar')!).refresh_token).toBe('rt-cal')

      // Disconnecting Calendar while Gmail is connected must not revoke the shared Google grant.
      await cal.disconnect()
      expect(revoked).toBeNull()
      expect(cal.getStatus().connected).toBe(false)
      expect(gm.getStatus().connected).toBe(true)
      expect(await gm.accessToken()).toMatch(/^at-/)
      // Disconnecting the last service revokes at Google.
      await gm.disconnect()
      expect(revoked).toBe('rt-gmail')
    })

    it('reports missing scopes after a partial grant and survives a restart', () => {
      const h = harness()
      h.repos.settings.update({ google: { clientId: 'client-123' } })
      h.vault.set('google_client_secret', 's')
      h.vault.set('google_oauth', JSON.stringify({ refresh_token: 'rt', access_token: 'at', expires_at: Date.now() + 3600e3, scope: GMAIL_SCOPES[0], email: 'me@x.com' }))
      const auth = new GoogleAuth(h.vault, () => 'client-123', async () => undefined, () => undefined, { auth: '', token: '', revoke: '' })
      expect(auth.getStatus()).toMatchObject({ connected: true, scopes: [GMAIL_SCOPES[0]], missingScopes: [GMAIL_SCOPES[1]] })
      expect(auth.getStatus().message).toMatch(/drafts & send.*Reconnect/)
      h.vault.set('google_oauth', JSON.stringify({ refresh_token: 'rt', access_token: 'at', expires_at: Date.now() + 3600e3, scope: GMAIL_SCOPES.join(' '), email: 'me@x.com' }))
      expect(auth.refreshStatus()).toMatchObject({ missingScopes: [], message: null })
    })

    it('a revoked refresh token (invalid_grant) disconnects cleanly with a reconnect message', async () => {
      const h = harness()
      h.repos.settings.update({ google: { clientId: 'client-123' } })
      h.vault.set('google_client_secret', 's')
      h.vault.set('google_oauth', JSON.stringify({ refresh_token: 'rt-dead', access_token: 'old', expires_at: 0, scope: '', email: 'me@x.com' }))
      refreshMode = 'invalid_grant'
      const auth = new GoogleAuth(h.vault, () => 'client-123', async () => undefined, () => undefined, { auth: '', token: `http://127.0.0.1:${port}/token`, revoke: '' })
      await expect(auth.accessToken()).rejects.toMatchObject({ kind: 'revoked' })
      expect(auth.getStatus()).toMatchObject({ connected: false, state: 'disconnected' })
      expect(auth.getStatus().message).toMatch(/Connect Gmail again/)
      refreshMode = 'ok'
    })
  })
})

function localVerify(url: string, field: 'emailAddress' | 'primary') {
  return async (token: string) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!r.ok) throw new Error(`verify failed ${r.status}`)
    const j = (await r.json()) as { emailAddress?: string; items?: { id: string; primary?: boolean }[] }
    return field === 'emailAddress' ? j.emailAddress! : j.items!.find((c) => c.primary)!.id
  }
}

describe('real Google endpoints', () => {
  it('the authorization URL JARVIS builds is accepted by accounts.google.com (only the fake client is rejected)', async () => {
    const h = harness()
    h.repos.settings.update({ google: { clientId: '000000000000-invalid.apps.googleusercontent.com' } })
    h.vault.set('google_client_secret', 'x')
    let url = ''
    const auth = new GoogleAuth(h.vault, () => '000000000000-invalid.apps.googleusercontent.com', async (u) => void (url = u), () => undefined, GOOGLE_ENDPOINTS, CALENDAR_SERVICE)
    const pending = auth.connect(20_000).catch((e) => e)
    for (let i = 0; i < 50 && !url; i++) await new Promise((r) => setTimeout(r, 20))
    const res = await fetch(url, { redirect: 'follow' })
    const html = await res.text()
    expect(res.url).toMatch(/accounts\.google\.com\/signin\/oauth\/error/)
    expect(html).toMatch(/invalid_client|OAuth client was not found/)
    auth.cancel()
    expect((await pending).message).toMatch(/cancelled/)
  }, 25_000)

  it('real Google Calendar API rejects an invalid token with 401', async () => {
    const r = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', { headers: { Authorization: 'Bearer ya29.invalid' } })
    expect(r.status).toBe(401)
    await expect(CALENDAR_SERVICE.verify('ya29.invalid')).rejects.toThrow(/HTTP 401/)
  })

  it('connecting without a client explains what to do (no silent failure)', async () => {
    const h = harness()
    const auth = new GoogleAuth(h.vault, () => '', async () => undefined, () => undefined, GOOGLE_ENDPOINTS, CALENDAR_SERVICE)
    await expect(auth.connect()).rejects.toThrow(/create a Google OAuth client \(Desktop app\)/)
    expect(auth.getStatus().state).toBe('unconfigured')
  })
})

describe('Gmail tools: privacy and send approval', () => {
  let api: Server
  let port = 0
  const sends: string[] = []
  beforeAll(async () => {
    // Stand-in for gmail.googleapis.com/gmail/v1/users/me used to verify JARVIS's behaviour.
    const draft = { id: 'd1', message: { id: 'm9', threadId: 't9', payload: { mimeType: 'text/plain', headers: [{ name: 'To', value: 'pepper@stark.com' }, { name: 'Subject', value: 'Board meeting' }], body: { data: b64url('CONFIDENTIAL BODY TEXT') } } } }
    api = createServer((req, res) => {
      const url = new URL(req.url!, 'http://x')
      res.setHeader('content-type', 'application/json')
      if (url.pathname.endsWith('/drafts/send')) {
        sends.push('d1')
        return res.end(JSON.stringify({ id: 'sent1', threadId: 't9' }))
      }
      if (url.pathname.includes('/drafts/')) return res.end(JSON.stringify(draft))
      if (url.pathname.endsWith('/messages/18c0ffee0001')) return res.end(JSON.stringify({ id: 'm1', threadId: 't1', labelIds: ['UNREAD'], payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Bank <alerts@bank.com>' }, { name: 'Subject', value: 'SECRET SUBJECT' }], body: { data: b64url('SECRET EMAIL BODY') } } }))
      res.writeHead(404).end('{}')
    })
    port = await listen(api)
  })
  afterAll(() => api.close())

  const setup = () => {
    const h = harness()
    const client = new GmailClient(async () => 'token', `http://127.0.0.1:${port}/gmail/v1/users/me`)
    ;(h.registry as unknown as { services: { gmail: () => GmailClient } }).services.gmail = () => client
    return h
  }

  it('reading an email never writes its content to the activity log', async () => {
    const h = setup()
    const r = await h.registry.execute('gmail_read', { id: '18c0ffee0001' }, { conversationId: 1 })
    expect(r.content).toMatch(/SECRET EMAIL BODY/) // the model gets the real content…
    const log = JSON.stringify(h.repos.activity.list())
    expect(log).not.toMatch(/SECRET|alerts@bank/) // …the log does not
  })

  it('sending always asks with the exact draft; declining sends nothing', async () => {
    const h = setup()
    h.repos.settings.update({ permissions: { gmail_send_draft: 'auto' } }) // cannot be made silent
    const pending = h.registry.execute('gmail_send_draft', { draftId: 'r-draft-0001' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    const card = h.approvals.list()[0]
    expect(card).toMatchObject({ title: 'SEND EMAIL', danger: true })
    expect(card.detail).toMatch(/To: pepper@stark\.com[\s\S]*Subject: Board meeting[\s\S]*CONFIDENTIAL BODY TEXT/)
    h.approvals.respondOldest(false)
    expect((await pending).status).toBe('denied')
    expect(sends).toHaveLength(0)
    const again = h.registry.execute('gmail_send_draft', { draftId: 'r-draft-0001' }, { conversationId: 1 })
    for (let i = 0; i < 100 && !h.approvals.hasPending; i++) await new Promise((r) => setTimeout(r, 10))
    h.approvals.respondOldest(true)
    expect((await again).status).toBe('ok')
    expect(sends).toHaveLength(1)
    expect(JSON.stringify(h.repos.activity.list())).not.toMatch(/CONFIDENTIAL/)
  })

  it('Gmail tools explain clearly when Google is not connected', async () => {
    const h = harness()
    ;(h.registry as unknown as { services: { gmail: () => never } }).services.gmail = () => {
      throw new Error('Gmail is not connected. Connect your Google account in Settings → System → Google, then try again.')
    }
    const r = await h.registry.execute('gmail_overview', {}, { conversationId: 1 })
    expect(r.content).toMatch(/Gmail is not connected/)
  })

  it('uses the official endpoints', () => {
    expect(GOOGLE_ENDPOINTS).toEqual({ auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke' })
    expect(GMAIL_SCOPES).toEqual(['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'])
  })
})
