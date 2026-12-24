// Outside services, read-only. Keys come from the vault at the moment of use and are never logged. Every request
// here is a GET, and errors carry the status only, never a header, an address or a key.
import { createHash } from 'node:crypto'
import { parseAppleReleases, parseBreaches, parseKev, pwnedCount, type Breach, type Kev, type MacRelease } from '@shared/security'

export type Fetch = typeof fetch
/** Services ask who is calling. This names a kind of app, not a person or a project. */
const AGENT = 'personal-security-monitor'
export class SourceError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter = 0) { super(message) }
}
const get = async (f: Fetch, url: string, headers: Record<string, string> = {}): Promise<Response> => {
  try {
    return await f(url, { method: 'GET', headers: { 'user-agent': AGENT, ...headers }, signal: AbortSignal.timeout(30_000), redirect: headers['hibp-api-key'] ? 'error' : 'follow' })
  } catch {
    throw new SourceError('It could not be reached. Check the internet connection.', 0)
  }
}
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex').toUpperCase()

export interface Bases { hibp: string; pwned: string; github: string; kev: string; apple: string }
export const BASES: Bases = {
  hibp: 'https://haveibeenpwned.com/api/v3',
  pwned: 'https://api.pwnedpasswords.com',
  github: 'https://api.github.com',
  kev: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
  apple: 'https://support.apple.com/en-us/100100'
}

export async function breachCatalogue(f: Fetch, b: Bases): Promise<Breach[]> {
  const r = await get(f, `${b.hibp}/breaches`)
  if (!r.ok) throw new SourceError('Have I Been Pwned did not answer.', r.status)
  return parseBreaches(await r.json())
}
/** The breaches one address is in. By default only six characters of its fingerprint leave this Mac. */
export async function breachesOf(f: Fetch, b: Bases, key: string, email: string, whole: boolean): Promise<string[]> {
  const e = email.trim().toLowerCase()
  const h = sha1(e)
  const r = await get(f, whole ? `${b.hibp}/breachedAccount/${encodeURIComponent(e)}` : `${b.hibp}/breachedAccount/range/${h.slice(0, 6)}`, { 'hibp-api-key': key })
  if (r.status === 404) return []
  if (r.status === 401) throw new SourceError('Have I Been Pwned did not accept the key.', 401)
  if (r.status === 403) throw new SourceError(whole ? 'Have I Been Pwned refused the request.' : 'Your Have I Been Pwned plan may not include private lookups. You can allow full-address lookups in Settings.', 403)
  if (r.status === 429) throw new SourceError('Have I Been Pwned asked to wait. JARVIS tries again later.', 429, Number(r.headers.get('retry-after')) || 6)
  if (!r.ok) throw new SourceError(`Have I Been Pwned answered with an error (${r.status}).`, r.status)
  const j = (await r.json()) as unknown[]
  if (whole) return j.map((x) => String((x as { Name?: string }).Name ?? '')).filter(Boolean)
  // Other people's results come back too. Only the matching one is looked at; the rest is dropped here.
  const mine = (j as { hashSuffix?: string; websites?: string[] }[]).find((x) => x.hashSuffix?.toUpperCase() === h.slice(6))
  return mine?.websites?.map(String) ?? []
}
/** How often a password appears in known leaks. Five characters of its fingerprint are sent; the password is not kept. */
export async function passwordLeaks(f: Fetch, b: Bases, password: string): Promise<number> {
  const h = sha1(password)
  const r = await get(f, `${b.pwned}/range/${h.slice(0, 5)}`, { 'Add-Padding': 'true' })
  if (!r.ok) throw new SourceError('The leaked-password list did not answer.', r.status)
  return pwnedCount(await r.text(), h.slice(5))
}
export async function exploited(f: Fetch, b: Bases): Promise<Kev[]> {
  const r = await get(f, b.kev)
  if (!r.ok) throw new SourceError('CISA’s list did not answer.', r.status)
  return parseKev(await r.json())
}
export async function macReleases(f: Fetch, b: Bases): Promise<MacRelease[]> {
  const r = await get(f, b.apple)
  if (!r.ok) throw new SourceError('Apple’s security page did not answer.', r.status)
  return parseAppleReleases(await r.text())
}

export interface GithubFacts {
  login: string
  mfa: boolean | null
  /** What the token may do, when GitHub says. Null for fine-grained tokens. */
  scopes: string[] | null
  keys: { id: string; title: string; createdAt: string | null; lastUsed: string | null }[] | null
  emails: { hint: string; verified: boolean; primary: boolean; raw: string }[] | null
  alerts: { key: string; repo: string; kind: 'secret' | 'dependency'; title: string; severity: 'medium' | 'high' | 'critical' | 'low'; url: string; at: string | null }[]
  repos: number
  missing: string[]
}
/** Scopes that let a token change things. JARVIS only reads, so it suggests a smaller one. */
export const tooMuch = (scopes: string[]): string[] => scopes.filter((s) => /^(?:repo|public_repo|workflow|user|gist|delete_repo|(?:write|admin):.*|delete:.*)$/.test(s))
export async function githubFacts(f: Fetch, b: Bases, token: string, mask: (e: string) => string): Promise<GithubFacts> {
  const missing: string[] = []
  const api = async (path: string): Promise<{ j: unknown; r: Response } | null> => {
    const r = await get(f, `${b.github}${path}`, { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' })
    if (r.status === 401) throw new SourceError('GitHub did not accept the token.', 401)
    if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) throw new SourceError('GitHub asked to wait. JARVIS tries again later.', 429)
    return r.ok ? { j: await r.json(), r } : null
  }
  const u = await api('/user')
  if (!u) throw new SourceError('GitHub refused to show the account.', 403)
  const user = u.j as { login?: string; two_factor_authentication?: boolean }
  const sc = u.r.headers.get('x-oauth-scopes')
  const mfa = typeof user.two_factor_authentication === 'boolean' ? user.two_factor_authentication : null
  if (mfa === null) missing.push('Two-step status (needs the read:user scope)')
  const k = await api('/user/keys?per_page=100')
  if (!k) missing.push('SSH keys (needs read:public_key)')
  const e = await api('/user/emails?per_page=100')
  if (!e) missing.push('Email addresses (needs user:email)')
  const rp = await api('/user/repos?affiliation=owner&sort=pushed&per_page=30')
  if (!rp) missing.push('Your repositories')
  const alerts: GithubFacts['alerts'] = []
  let refused = 0
  const repos = ((rp?.j ?? []) as { full_name: string; archived?: boolean }[]).filter((r) => !r.archived && /^[\w.-]+\/[\w.-]+$/.test(r.full_name)).slice(0, 15)
  for (const { full_name: repo } of repos) {
    // hide_secret: GitHub leaves the key itself out of the answer.
    const s = await api(`/repos/${repo}/secret-scanning/alerts?state=open&hide_secret=true&per_page=50`)
    for (const a of (s?.j ?? []) as Record<string, unknown>[]) alerts.push({ key: `gh:${repo}:s${a.number}`, repo, kind: 'secret', title: `${a.secret_type_display_name ?? 'A key'} in ${repo}`, severity: a.validity === 'active' || a.publicly_leaked === true ? 'critical' : 'high', url: String(a.html_url ?? ''), at: (a.created_at as string) ?? null })
    const d = await api(`/repos/${repo}/dependabot/alerts?state=open&per_page=50`)
    for (const a of (d?.j ?? []) as Record<string, any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
      const sev = String(a.security_advisory?.severity ?? 'medium')
      alerts.push({ key: `gh:${repo}:d${a.number}`, repo, kind: 'dependency', title: `${a.dependency?.package?.name ?? 'A package'} in ${repo}: ${String(a.security_advisory?.summary ?? 'known flaw').slice(0, 140)}`, severity: (['low', 'medium', 'high', 'critical'].includes(sev) ? sev : 'medium') as 'low', url: String(a.html_url ?? ''), at: a.created_at ?? null })
    }
    if (!s && !d) refused++
  }
  if (repos.length && refused === repos.length) missing.push('Code alerts (the token has no access to them, or they are switched off for these repositories)')
  return {
    login: String(user.login ?? 'GitHub'), mfa, scopes: sc === null ? null : sc.split(',').map((s) => s.trim()).filter(Boolean),
    keys: k ? (k.j as Record<string, unknown>[]).map((x) => ({ id: String(x.id), title: String(x.title ?? 'Key').slice(0, 100), createdAt: (x.created_at as string) ?? null, lastUsed: (x.last_used as string) ?? null })) : null,
    emails: e ? (e.j as { email: string; verified: boolean; primary: boolean }[]).map((x) => ({ raw: x.email, hint: mask(x.email), verified: !!x.verified, primary: !!x.primary })) : null,
    alerts, repos: repos.length, missing
  }
}
