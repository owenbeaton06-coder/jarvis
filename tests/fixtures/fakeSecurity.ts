// Stand-ins for Have I Been Pwned, GitHub, CISA and Apple, on this Mac only. Everything in it is made up.
// Values that look like keys are put together here, so no key-shaped text is ever saved in the repository.
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const sha1 = (s: string) => createHash('sha1').update(s).digest('hex').toUpperCase()
const letters = (n: number, seed: number) => Array.from({ length: n }, (_, i) => 'aB3dE5fG7hJ9kLmN2pQrS4tUvW6xYz'[(i * seed + 11) % 30]).join('')
export const FAKE = { github: 'ghp' + '_' + letters(36, 7), openai: 'sk' + '-proj-' + letters(44, 11), aws: 'AK' + 'IA' + 'QX7RZ2MNB4TYWU3K', db: 'postgres' + '://admin:' + letters(14, 13) + '@db.internal:5432/app' }
export const EMAIL = 'alex.tester@mail.test'
export const LEAKED = 'correct-horse-9'
export const HIBP = 'a'.repeat(32)
const breach = (Name: string, Domain: string, BreachDate: string, DataClasses: string[], x = {}) => ({ Name, Title: Name, Domain, BreachDate, AddedDate: `${BreachDate}T00:00:00Z`, PwnCount: 1234567, DataClasses, IsVerified: true, IsFabricated: false, IsRetired: false, IsSpamList: false, ...x })

export interface FakeState { mfa: boolean; keys: { id: number; title: string }[]; leak: boolean; mine: string[]; breaches: ReturnType<typeof breach>[]; mac: string; down: boolean }
export function fakeSecurity() {
  const state: FakeState = { mfa: false, keys: [{ id: 1, title: 'Old laptop' }], leak: true, mine: ['ShopTest'], breaches: [breach('ShopTest', 'shop.test', '2021-03-01', ['Email addresses', 'Passwords']), breach('LinkedIn', 'linkedin.com', '2012-05-05', ['Email addresses', 'Passwords']), breach('Made Up', 'fake.test', '2020-01-01', ['Passwords'], { IsFabricated: true })], mac: '99.1', down: false }
  const seen: { url: string; headers: Record<string, string> }[] = []
  /** Answers one request the way the real service would. */
  const answer = (path: string, h: Record<string, string>): { status: number; body: unknown; headers?: Record<string, string> } => {
    seen.push({ url: path, headers: h })
    if (state.down) return { status: 503, body: 'down' }
    if (path === '/hibp/breaches') return { status: 200, body: state.breaches }
    if (path.startsWith('/hibp/breachedAccount/')) {
      if (h['hibp-api-key'] !== HIBP) return { status: 401, body: {} }
      const x = sha1(EMAIL)
      if (path === `/hibp/breachedAccount/range/${x.slice(0, 6)}`) return { status: 200, body: [{ hashSuffix: 'F'.repeat(34), websites: ['SomebodyElse'] }, ...(state.mine.length ? [{ hashSuffix: x.slice(6), websites: state.mine }] : [])] }
      return { status: 404, body: {} }
    }
    if (path.startsWith('/pwned/range/')) { const x = sha1(LEAKED); return { status: 200, body: `0018A45C4D1DEF81644B54AB7F969B88D65:0\r\n${path.endsWith(x.slice(0, 5)) ? `${x.slice(5)}:4821\r\n` : ''}` } }
    if (path === '/kev') return { status: 200, body: { vulnerabilities: [{ cveID: 'CVE-2026-0001', vendorProject: 'Apple', product: 'Multiple Products', vulnerabilityName: 'Test flaw', dateAdded: '2026-12-20', shortDescription: 'x', requiredAction: 'update' }, { cveID: 'CVE-2026-0002', vendorProject: 'Mozilla', product: 'Firefox', vulnerabilityName: 'Firefox test flaw', dateAdded: new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10), shortDescription: 'x', requiredAction: 'update' }] } }
    if (path === '/apple') return { status: 200, body: `<table><tr><td><a href="x">macOS Test ${state.mac}</a></td><td>macOS Test</td><td>21 Dec 2026</td></tr><tr><td>macOS Test 99.0</td><td>macOS Test</td><td>10 Nov 2026</td></tr></table>` }
    if (path.startsWith('/github')) {
      if (h.authorization !== `Bearer ${FAKE.github}`) return { status: 401, body: {} }
      const p = path.slice(7).split('?')[0]
      if (p === '/user') return { status: 200, headers: { 'x-oauth-scopes': 'read:user, repo' }, body: { login: 'alextester', two_factor_authentication: state.mfa } }
      if (p === '/user/keys') return { status: 200, body: state.keys.map((k) => ({ ...k, created_at: '2024-01-01T00:00:00Z', last_used: null })) }
      if (p === '/user/emails') return { status: 200, body: [{ email: EMAIL, verified: true, primary: true }] }
      if (p === '/user/repos') return { status: 200, body: [{ full_name: 'alextester/demo', archived: false }] }
      if (p.endsWith('/secret-scanning/alerts')) return { status: 200, body: state.leak ? [{ number: 4, secret_type_display_name: 'Test Key', html_url: 'https://github.com/alextester/demo/security/4', created_at: '2026-12-01T00:00:00Z' }] : [] }
      if (p.endsWith('/dependabot/alerts')) return { status: 200, body: [] }
    }
    return { status: 404, body: {} }
  }
  let server: Server | null = null
  return {
    state, seen, answer,
    bases: { hibp: 'http://fake/hibp', pwned: 'http://fake/pwned', github: 'http://fake/github', kev: 'http://fake/kev', apple: 'http://fake/apple' },
    fetch: (async (u: string | URL | Request, o?: RequestInit) => {
      const url = new URL(String(u))
      const r = answer(url.pathname + url.search, Object.fromEntries(Object.entries((o?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])))
      return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status, headers: r.headers })
    }) as typeof fetch,
    listen: () => new Promise<string>((ok) => {
      server = createServer((q, s) => { const r = answer(q.url ?? '', q.headers as Record<string, string>); s.writeHead(r.status, { 'content-type': 'application/json', ...r.headers }); s.end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) })
      server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`))
    }),
    close: () => server?.close()
  }
}
