// Plugins & Integrations: manager states (real, from stored credentials), Google client import,
// Notion client + mirror sync, Canva OAuth (PKCE, loopback redirect, Basic auth, single-use refresh,
// revoke), and routing of requests to the right integration. Network calls go to an in-test HTTP
// stand-in, never to a real service; nothing here is used by the app at runtime.
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { PluginManager, syncNotion } from '../../src/main/plugins/manager'
import { NotionClient } from '../../src/main/integrations/notion'
import { CanvaAuth, CanvaClient } from '../../src/main/integrations/canva'
import { notionId } from '../../src/main/tools/plugins'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { GoogleAuth } from '../../src/main/integrations/google/oauth'
import { harness } from './helpers'

type Call = { url: string; init: RequestInit }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = []
  const f = (async (u: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(u), init })
    return handler(String(u), init)
  }) as typeof fetch
  return { f, calls }
}

function manager() {
  const h = harness()
  const g = (svc: string) => new GoogleAuth(h.vault, () => h.repos.settings.get().google.clientId, async () => undefined, () => undefined, { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', userinfo: 'https://openidconnect.googleapis.com/v1/userinfo' } as never, { key: svc === 'mail' ? 'google_oauth' : 'google_oauth_calendar', label: svc, scopes: [] } as never, () => false)
  const m = new PluginManager({ repos: h.repos, vault: h.vault, settings: () => h.repos.settings.get(), updateSettings: (p) => void h.repos.settings.update(p), gmail: g('mail'), calendar: g('cal'), native: { available: false } as never, openExternal: async () => undefined, log: () => undefined, changed: () => undefined, requestCalendar: async () => ({ calendar: 'denied' }) })
  return { h, m }
}

describe('plugin manager', () => {
  it('lists the five integrations with real states: nothing is shown as connected without credentials', async () => {
    const { h, m } = manager()
    const list = await m.list()
    expect(list.map((p) => p.id)).toEqual(['google-calendar', 'tasks', 'gmail', 'notion', 'canva', 'runway', 'gemini', 'openai-images', 'elevenlabs', 'bland'])
    const by = Object.fromEntries(list.map((p) => [p.id, p]))
    for (const id of ['google-calendar', 'gmail', 'notion', 'canva']) expect(by[id].state, id).toBe('disconnected')
    // Video Creation Centre providers: no key, not connected; the key form is offered.
    for (const id of ['runway', 'gemini', 'openai-images', 'elevenlabs', 'bland']) {
      expect(by[id].state, id).toBe('unconfigured')
      expect(by[id].setup?.fields[0]).toMatchObject({ id: 'token', secret: true, stored: false })
    }
    // Google: the Mac-account route needs no setup; direct sign-in needs the one-time registration.
    expect(by.gmail.methods.map((m) => [m.id, m.available])).toEqual([
      ['mac', true],
      ['api', false]
    ])
    expect(by.notion.methods.find((m) => m.id === 'oauth')).toMatchObject({ available: false, needs: expect.stringMatching(/Register/) })
    expect(by.tasks.state).toBe('connected') // built in
    expect(by.gmail.capabilities.find((c) => c.id === 'send')).toMatchObject({ confirm: true, tools: ['gmail_send_draft'] })
    expect(by.gmail.actions).toMatchObject({ connect: true, test: false }) // the Mac route is available; nothing to test yet
    expect(by.canva.actions.connect).toBe(false) // Canva needs its one-time registration first
    // Secrets never appear in what the window receives.
    h.vault.set('google_client_secret', 'GOCSPX-realsecret123')
    h.vault.set('notion', 'secret_notiontoken456')
    expect(JSON.stringify(await m.list())).not.toMatch(/realsecret123|notiontoken456/)
  })

  it('imports the Google client from the downloaded JSON, and rejects a web client', async () => {
    const { h, m } = manager()
    await expect(m.configure('gmail', { json: JSON.stringify({ web: { client_id: 'x.apps.googleusercontent.com', client_secret: 's' } }) })).rejects.toThrow(/Desktop app/)
    await expect(m.configure('gmail', { clientId: 'not-a-client-id', clientSecret: 'x' })).rejects.toThrow(/googleusercontent/)
    const info = await m.configure('gmail', { json: JSON.stringify({ installed: { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'GOCSPX-fixture' } }) })
    expect(h.repos.settings.get().google.clientId).toBe('123-abc.apps.googleusercontent.com')
    expect(h.vault.get('google_client_secret')).toBe('GOCSPX-fixture')
    expect(info.state).toBe('disconnected') // configured, not connected: still not "connected"
    expect(info.methods.find((m) => m.id === 'api')?.available).toBe(true)
    expect((await m.info('google-calendar')).state).toBe('disconnected') // one client serves both
  })

  it('records real test outcomes, including failures', async () => {
    const { m } = manager()
    const r = await m.test('notion')
    expect(r.lastTest).toMatchObject({ ok: false, detail: expect.stringMatching(/not connected/) })
    const t = await m.test('tasks')
    expect(t.lastTest?.ok).toBe(true)
    expect(t.lastTest?.detail).toMatch(/open JARVIS task/)
  })
})

describe('Notion', () => {
  it('parses ids from links', () => {
    expect(notionId('https://www.notion.so/team/Business-Plan-1f2e3d4c5b6a79881f2e3d4c5b6a7988')).toBe('1f2e3d4c-5b6a-7988-1f2e-3d4c5b6a7988')
    expect(notionId('1f2e3d4c-5b6a-7988-1f2e-3d4c5b6a7988')).toBe('1f2e3d4c-5b6a-7988-1f2e-3d4c5b6a7988')
    expect(() => notionId('hello')).toThrow()
  })

  it('verifies the token before saving it; a rejected token is never stored', async () => {
    const { h, m } = manager()
    vi.stubGlobal('fetch', fakeFetch(() => json(401, { code: 'unauthorized', message: 'API token is invalid.' })).f)
    await expect(m.configure('notion', { token: 'secret_bad' })).rejects.toThrow(/rejected the token/)
    expect(h.vault.get('notion')).toBeNull()
    vi.stubGlobal('fetch', fakeFetch(() => json(200, { name: 'JARVIS', bot: { workspace_name: 'Fixture WS' } })).f)
    const info = await m.configure('notion', { token: 'secret_good' })
    expect(info.state).toBe('connected')
    vi.unstubAllGlobals()
  })

  it('reads pages, maps database properties, and syncs the mirror incrementally', async () => {
    const pages = [
      { object: 'page', id: 'p1', url: 'https://notion.so/p1', last_edited_time: '2026-12-01T10:00:00.000Z', parent: { type: 'workspace' }, properties: { Name: { type: 'title', title: [{ plain_text: 'Business plan' }] } } },
      { object: 'page', id: 'p2', url: 'https://notion.so/p2', last_edited_time: '2026-12-02T10:00:00.000Z', parent: { type: 'page_id', page_id: 'p1' }, properties: { title: { type: 'title', title: [{ plain_text: 'Market research' }] } } }
    ]
    let pageFetches = 0
    const { f, calls } = fakeFetch((url, init) => {
      if (url.endsWith('/search')) return json(200, { results: pages, next_cursor: null })
      if (/\/pages\/p\d$/.test(url)) return json(200, pages.find((p) => url.endsWith(p.id)))
      if (/\/blocks\/p\d\/children/.test(url)) {
        pageFetches++
        return json(200, { results: [{ type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'Goals' }] } }, { type: 'to_do', to_do: { rich_text: [{ plain_text: 'Launch' }], checked: true } }, { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Sell robots.' }] } }], next_cursor: null })
      }
      if (url.endsWith('/databases/db1')) return json(200, { properties: { Name: { type: 'title' }, Status: { type: 'select' }, Due: { type: 'date' } } })
      if (url.endsWith('/pages') && init.method === 'POST') return json(200, { object: 'page', id: 'p9', url: 'https://notion.so/p9', last_edited_time: '', properties: { Name: { type: 'title', title: [{ plain_text: 'Study' }] } } })
      return json(404, { message: 'nope' })
    })
    const c = new NotionClient('secret_x', f)
    const t = await c.pageText('p1')
    expect(t.text).toBe('## Goals\n[x] Launch\nSell robots.')
    await c.createPage({ databaseId: 'db1' }, 'Study', 'Chapter 3', { Status: 'Doing', Due: '2026-12-10', Ignored: 'x' })
    const body = JSON.parse(String(calls.find((x) => x.url.endsWith('/pages') && x.init.method === 'POST')!.init.body))
    expect(body.properties).toEqual({ Name: { title: [{ text: { content: 'Study' } }] }, Status: { select: { name: 'Doing' } }, Due: { date: { start: '2026-12-10' } } })
    expect(calls[0].init.headers).toMatchObject({ 'Notion-Version': '2022-06-28', Authorization: 'Bearer secret_x' })

    const h = harness()
    pageFetches = 0
    expect(await syncNotion(h, c, { pause: 0 })).toMatch(/2 shared item\(s\): 2 updated, 0 unchanged/)
    expect(pageFetches).toBe(2)
    expect(await syncNotion(h, c, { pause: 0 })).toMatch(/0 updated, 2 unchanged/)
    expect(pageFetches).toBe(2) // unchanged pages are not fetched again
    const hit = h.repos.db.$raw.prepare("SELECT p.title FROM notion_pages_fts f JOIN notion_pages p ON p.rowid = f.rowid WHERE notion_pages_fts MATCH 'robots'").all()
    expect(hit).toHaveLength(2)
    pages.pop() // p2 is no longer shared
    expect(await syncNotion(h, c, { pause: 0 })).toMatch(/1 removed/)
  })
})

describe('Notion sign-in', () => {
  it('signs in through Notion (state checked), stores the token, and refreshes with a rotating refresh token', async () => {
    const { NotionAuth } = await import('../../src/main/integrations/notion')
    const h = harness()
    h.vault.set('notion_client_secret', 'secret_client')
    const port = 39600 + Math.floor(Math.random() * 300)
    const cfg = { clientId: 'notion-client-id', redirect: `http://localhost:${port}/notion/callback` }
    let auth = ''
    const { f, calls } = fakeFetch((url, init) => {
      const body = JSON.parse(String(init.body))
      if (body.grant_type === 'authorization_code') return json(200, { access_token: 'ntn_access_1', refresh_token: 'rt_1', workspace_name: 'Owen WS', workspace_id: 'w1', bot_id: 'b', owner: { type: 'user', user: { person: { email: 'me@example.com' } } } })
      if (body.grant_type === 'refresh_token') return json(200, { access_token: 'ntn_access_2', refresh_token: 'rt_2', workspace_name: 'Owen WS', workspace_id: 'w1', bot_id: 'b', owner: { type: 'workspace', workspace: true } })
      return json(400, {})
    })
    const na = new NotionAuth(h.vault, () => cfg, async (url) => {
      auth = url
      setTimeout(() => void globalThis.fetch(`${cfg.redirect}?code=C1&state=${new URL(url).searchParams.get('state')}`), 20)
    }, f)
    await na.connect()
    const a = new URL(auth)
    expect(a.origin + a.pathname).toBe('https://api.notion.com/v1/oauth/authorize')
    expect(Object.fromEntries(a.searchParams)).toMatchObject({ client_id: 'notion-client-id', response_type: 'code', owner: 'user', redirect_uri: cfg.redirect })
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('notion-client-id:secret_client').toString('base64')}`)
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ grant_type: 'authorization_code', code: 'C1', redirect_uri: cfg.redirect })
    expect(h.vault.get('notion')).toBe('ntn_access_1')
    expect(na.info()).toEqual({ workspace: 'Owen WS', owner: 'me@example.com' })
    expect(await na.refresh()).toBe(true)
    expect(h.vault.get('notion')).toBe('ntn_access_2')
    expect(JSON.parse(h.vault.local('notion_oauth')!).refresh_token).toBe('rt_2')
    na.disconnect()
    expect(h.vault.get('notion')).toBeNull()
  })
})

describe('Gmail through Mail on the Mac', () => {
  it('understands the Gmail search terms JARVIS uses', async () => {
    const { parseQuery, baseSubject } = await import('../../src/main/integrations/macmail')
    expect(parseQuery('in:inbox is:unread')).toEqual({ unread: true, from: null, days: 30, words: [] })
    expect(parseQuery('from:"Jane Doe" invoice newer_than:7d')).toEqual({ unread: false, from: 'Jane Doe', days: 7, words: ['invoice'] })
    expect(baseSubject('Re: Fwd: RE: Budget')).toBe('budget')
  })
})

describe('Canva', () => {
  it('connects with PKCE via the registered loopback redirect, stores tokens, refreshes single-use tokens and revokes', async () => {
    const h = harness()
    h.vault.set('canva_client_secret', 'cnvca_fixture')
    const port = 39000 + Math.floor(Math.random() * 500)
    const cfg = { clientId: 'OC-fixture', redirect: `http://127.0.0.1:${port}/oauth/redirect` }
    let authUrl = ''
    const { f, calls } = fakeFetch((url, init) => {
      const form = new URLSearchParams(String(init.body))
      if (url.endsWith('/oauth/token') && form.get('grant_type') === 'authorization_code') return json(200, { access_token: 'at1', refresh_token: 'rt1', expires_in: 14400, scope: 'profile:read design:meta:read' })
      if (url.endsWith('/oauth/token') && form.get('grant_type') === 'refresh_token') return json(200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 14400, scope: 'profile:read design:meta:read' })
      if (url.endsWith('/oauth/revoke')) return json(200, {})
      if (url.includes('/designs')) return json(200, { items: [{ id: 'D1', title: 'Pitch', urls: { edit_url: 'https://canva.com/e', view_url: 'https://canva.com/v' }, updated_at: 1764900000, page_count: 3, design_types: ['presentation'] }] })
      return json(404, {})
    })
    const auth = new CanvaAuth(
      h.vault,
      () => cfg,
      async (url) => {
        authUrl = url
        const u = new URL(url)
        // The "browser": Canva redirects back with a code and the same state.
        setTimeout(() => void globalThis.fetch(`${cfg.redirect}?code=CODE123&state=${u.searchParams.get('state')}`), 20)
      },
      f
    )
    await auth.connect()
    const a = new URL(authUrl)
    expect(a.origin + a.pathname).toBe('https://www.canva.com/api/oauth/authorize')
    expect(a.searchParams.get('code_challenge_method')).toBe('S256')
    expect(a.searchParams.get('redirect_uri')).toBe(cfg.redirect)
    const tokenCall = calls.find((c) => c.url.endsWith('/oauth/token'))!
    expect((tokenCall.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('OC-fixture:cnvca_fixture').toString('base64')}`)
    const form = new URLSearchParams(String(tokenCall.init.body))
    const challenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(challenge).toBe(a.searchParams.get('code_challenge'))
    expect(form.get('code')).toBe('CODE123')
    expect(auth.tokens()?.refresh_token).toBe('rt1')
    expect(JSON.stringify(h.vault.status())).not.toMatch(/rt1|at1/) // tokens never leave the vault

    const t = auth.tokens()!
    h.vault.set('canva_oauth', JSON.stringify({ ...t, expires_at: Date.now() - 1000 }))
    const client = new CanvaClient(() => auth.accessToken(), f)
    const d = await client.designs('pitch', 5)
    expect(d[0]).toMatchObject({ title: 'Pitch', editUrl: 'https://canva.com/e', pageCount: 3, types: ['presentation'] })
    expect(auth.tokens()?.refresh_token).toBe('rt2') // single-use refresh token replaced
    expect(calls.at(-1)!.url).toContain('/designs?')

    await auth.disconnect()
    expect(calls.some((c) => c.url.endsWith('/oauth/revoke') && String(c.init.body).includes('token=rt2'))).toBe(true)
    expect(auth.tokens()).toBeNull()
  })
})

describe('JARVIS routes requests to the right integration', () => {
  it.each([
    ['What do I have tomorrow?', 'calendar'],
    ['What emails need my attention?', 'email'],
    ['Add studying to my tasks.', 'productivity'],
    ['Find my business plan.', 'notion'],
    ['Create a presentation about robotics', 'canva']
  ])('%s → %s', (text, group) => {
    expect(routeGroups(text, 'standby').has(group as never)).toBe(true)
  })
})
