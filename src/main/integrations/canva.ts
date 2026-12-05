// Canva Connect API (https://www.canva.dev/docs/connect/): OAuth 2.0 authorization code + PKCE
// (S256) in the system browser, redirect to a loopback URL the user registered in their Canva
// integration, tokens exchanged with Basic client auth and stored only in the encrypted vault.
// Refresh tokens are single-use: each refresh stores the new one.
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { SecretVault } from '../secrets'

const AUTHORIZE = 'https://www.canva.com/api/oauth/authorize'
const API = 'https://api.canva.com/rest/v1'
export const CANVA_SCOPES = ['profile:read', 'design:meta:read', 'design:content:read', 'design:content:write']
export const CANVA_DEFAULT_REDIRECT = 'http://127.0.0.1:3001/oauth/redirect'

export class CanvaError extends Error {
  constructor(
    message: string,
    readonly kind: 'config' | 'auth' | 'api' | 'cancelled'
  ) {
    super(message)
  }
}

interface Tokens {
  access_token: string
  refresh_token: string
  expires_at: number
  scope: string
}

export interface CanvaDesign {
  id: string
  title: string
  editUrl: string | null
  viewUrl: string | null
  thumbnail: string | null
  updatedAt: string | null
  pageCount: number | null
  types: string[]
}

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export class CanvaAuth {
  private refreshing: Promise<string> | null = null
  private pending: { abort: () => void } | null = null

  constructor(
    private vault: SecretVault,
    private cfg: () => { clientId: string; redirect: string },
    private openBrowser: (url: string) => Promise<void>,
    private fetchImpl: typeof fetch = fetch
  ) {}

  configured(): boolean {
    return !!this.cfg().clientId && !!this.vault.get('canva_client_secret')
  }

  tokens(): Tokens | null {
    const raw = this.vault.local('canva_oauth')
    if (!raw) return null
    try {
      return JSON.parse(raw) as Tokens
    } catch {
      return null
    }
  }

  private basic(): string {
    const id = this.cfg().clientId
    const secret = this.vault.get('canva_client_secret')
    if (!id || !secret) throw new CanvaError('Add your Canva integration’s client ID and secret first.', 'config')
    return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`
  }

  private async token(form: Record<string, string>): Promise<Tokens> {
    const res = await this.fetchImpl(`${API}/oauth/token`, { method: 'POST', headers: { Authorization: this.basic(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string }
    if (!res.ok || !j.access_token) throw new CanvaError(j.error_description ?? j.error ?? `Canva token request failed (${res.status})`, j.error === 'invalid_client' ? 'config' : 'auth')
    const t: Tokens = { access_token: j.access_token, refresh_token: j.refresh_token ?? '', expires_at: Date.now() + (j.expires_in ?? 14_400) * 1000, scope: j.scope ?? '' }
    this.vault.set('canva_oauth', JSON.stringify(t))
    return t
  }

  /** Browser sign-in; resolves when Canva redirects back to the registered loopback URL. */
  async connect(): Promise<Tokens> {
    if (!this.configured()) throw new CanvaError('Add your Canva integration’s client ID and secret first.', 'config')
    const redirect = new URL(this.cfg().redirect)
    if (!['127.0.0.1', 'localhost'].includes(redirect.hostname) || redirect.protocol !== 'http:') throw new CanvaError('The redirect URL must be a http://127.0.0.1:<port>/… address (the same one registered in your Canva integration).', 'config')
    const verifier = b64url(randomBytes(48))
    const state = b64url(randomBytes(24))
    const challenge = b64url(createHash('sha256').update(verifier).digest())
    this.pending?.abort()
    const code = await new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => {
        const u = new URL(req.url ?? '/', redirect.origin)
        if (u.pathname !== redirect.pathname) return void res.writeHead(404).end()
        const err = u.searchParams.get('error')
        const ok = !err && u.searchParams.get('state') === state && u.searchParams.get('code')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<html><body style="font-family:-apple-system;background:#05101a;color:#dff6ff;display:flex;align-items:center;justify-content:center;height:100vh"><h2>${ok ? 'Canva is connected to JARVIS. You can close this tab.' : 'Canva connection failed. You can close this tab and try again in JARVIS.'}</h2></body></html>`)
        server.close()
        clearTimeout(timer)
        this.pending = null
        if (err) reject(new CanvaError(err === 'access_denied' ? 'Canva access was declined.' : `Canva returned an error: ${err}`, 'cancelled'))
        else if (!ok) reject(new CanvaError('The Canva sign-in response did not match this request; try again.', 'auth'))
        else resolve(u.searchParams.get('code')!)
      })
      const timer = setTimeout(() => (server.close(), reject(new CanvaError('Timed out waiting for Canva sign-in (5 minutes).', 'cancelled'))), 5 * 60_000)
      this.pending = { abort: () => (server.close(), clearTimeout(timer), reject(new CanvaError('Connection cancelled.', 'cancelled'))) }
      server.on('error', (e) => reject(new CanvaError(`Could not listen on ${redirect.host} (${(e as NodeJS.ErrnoException).code ?? e.message}). Is another app using that port?`, 'config')))
      server.listen(Number(redirect.port || 80), redirect.hostname, () => {
        const url = new URL(AUTHORIZE)
        url.search = new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256', scope: CANVA_SCOPES.join(' '), response_type: 'code', client_id: this.cfg().clientId, state, redirect_uri: redirect.toString() }).toString()
        void this.openBrowser(url.toString())
      })
    })
    return this.token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect.toString() })
  }

  cancel(): void {
    this.pending?.abort()
  }

  /** A valid access token; refreshed within 2 minutes of expiry (single-use refresh tokens are replaced). */
  async accessToken(): Promise<string> {
    const t = this.tokens()
    if (!t) throw new CanvaError('Canva is not connected.', 'auth')
    if (t.expires_at - 120_000 > Date.now()) return t.access_token
    this.refreshing ??= this.token({ grant_type: 'refresh_token', refresh_token: t.refresh_token })
      .then((n) => n.access_token)
      .catch((e) => {
        if (e instanceof CanvaError && e.kind === 'auth') this.vault.clear('canva_oauth')
        throw e
      })
      .finally(() => (this.refreshing = null))
    return this.refreshing
  }

  /** Revoke at Canva (also withdraws consent) and forget the tokens here. */
  async disconnect(): Promise<void> {
    const t = this.tokens()
    try {
      if (t?.refresh_token) await this.fetchImpl(`${API}/oauth/revoke`, { method: 'POST', headers: { Authorization: this.basic(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.refresh_token }), signal: AbortSignal.timeout(15_000) })
    } finally {
      this.vault.clear('canva_oauth')
    }
  }
}

export class CanvaClient {
  constructor(
    private token: () => Promise<string>,
    private fetchImpl: typeof fetch = fetch
  ) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, { method, headers: { Authorization: `Bearer ${await this.token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) })
    const j = (await res.json().catch(() => ({}))) as { message?: string; code?: string }
    if (!res.ok) throw new CanvaError(res.status === 401 ? 'Canva rejected the access token; reconnect Canva.' : res.status === 403 ? `Canva denied this (${j.message ?? 'missing permission'}). Check the scopes enabled for your integration.` : res.status === 429 ? 'Canva is rate-limiting requests; try again shortly.' : (j.message ?? `Canva error ${res.status}`), res.status === 401 ? 'auth' : 'api')
    return j as T
  }

  async me(): Promise<{ userId: string; teamId: string }> {
    const j = await this.req<{ team_user: { user_id: string; team_id: string } }>('GET', '/users/me')
    return { userId: j.team_user.user_id, teamId: j.team_user.team_id }
  }

  async designs(query = '', limit = 20): Promise<CanvaDesign[]> {
    const q = new URLSearchParams({ limit: String(Math.min(100, limit)), sort_by: query ? 'relevance' : 'modified_descending', ...(query ? { query: query.slice(0, 255) } : {}) })
    const j = await this.req<{ items: Record<string, unknown>[] }>('GET', `/designs?${q}`)
    return j.items.map(design)
  }

  async create(kind: { preset: 'doc' | 'email' | 'presentation' | 'whiteboard' } | { width: number; height: number }, title?: string): Promise<CanvaDesign> {
    const j = await this.req<{ design: Record<string, unknown> }>('POST', '/designs', {
      type: 'type_and_asset',
      design_type: 'preset' in kind ? { type: 'preset', name: kind.preset } : { type: 'custom', width: kind.width, height: kind.height },
      ...(title ? { title: title.slice(0, 255) } : {})
    })
    return design(j.design)
  }
}

function design(d: Record<string, unknown>): CanvaDesign {
  const urls = (d.urls ?? {}) as { edit_url?: string; view_url?: string }
  const thumb = d.thumbnail as { url?: string } | undefined
  return { id: String(d.id), title: String(d.title ?? 'Untitled'), editUrl: urls.edit_url ?? null, viewUrl: urls.view_url ?? null, thumbnail: thumb?.url ?? null, updatedAt: typeof d.updated_at === 'number' ? new Date(d.updated_at * 1000).toISOString() : null, pageCount: typeof d.page_count === 'number' ? d.page_count : null, types: (d.design_types as string[]) ?? [] }
}
