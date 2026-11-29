// Google OAuth 2.0 for installed apps (https://developers.google.com/identity/protocols/oauth2/native-app):
// system browser + loopback redirect on 127.0.0.1 + PKCE (S256) + state. Tokens are stored only in
// the encrypted vault; nothing here is ever sent to the renderer or written to logs.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { GoogleStatus } from '@shared/types'
import type { SecretVault } from '../../secrets'

/** Minimal scopes: read/search mail, and create/update/send drafts. No delete, archive or label changes. */
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose']

export const GOOGLE_ENDPOINTS = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke'
}

interface StoredTokens {
  refresh_token: string
  access_token: string
  expires_at: number // epoch ms
  scope: string
  email: string | null
}

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly kind: 'config' | 'denied' | 'revoked' | 'network' | 'timeout' | 'invalid'
  ) {
    super(message)
  }
}

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(48))
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

const PAGE = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>JARVIS</title><body style="background:#020509;color:#d5f5ff;font-family:-apple-system,sans-serif;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:13px;letter-spacing:.4em;color:#3fe6ff">J.A.R.V.I.S.</div><h1 style="font-weight:500">${title}</h1><p style="color:#6f97a6">${body}</p></div></body>`

export class GoogleAuth {
  private status: GoogleStatus
  private refreshing: Promise<string> | null = null
  private pending: { server: Server; reject: (e: Error) => void } | null = null

  constructor(
    private vault: SecretVault,
    private clientId: () => string,
    private openBrowser: (url: string) => Promise<void>,
    private onStatus: (s: GoogleStatus) => void,
    private endpoints = GOOGLE_ENDPOINTS
  ) {
    this.status = this.computeStatus()
  }

  private tokens(): StoredTokens | null {
    const raw = this.vault.get('google_oauth')
    if (!raw) return null
    try {
      return JSON.parse(raw) as StoredTokens
    } catch {
      return null
    }
  }

  private save(t: StoredTokens): void {
    this.vault.set('google_oauth', JSON.stringify(t))
  }

  private computeStatus(patch: Partial<GoogleStatus> = {}): GoogleStatus {
    const clientConfigured = !!this.clientId() && !!this.vault.get('google_client_secret')
    const t = this.tokens()
    const base: GoogleStatus = {
      clientConfigured,
      connected: !!t,
      email: t?.email ?? null,
      scopes: t?.scope.split(' ').filter(Boolean) ?? [],
      accessExpiresAt: t ? new Date(t.expires_at).toISOString() : null,
      state: !clientConfigured ? 'unconfigured' : t ? 'connected' : 'disconnected',
      message: !clientConfigured ? 'Add your Google OAuth client ID and secret (Settings → System → Google).' : t ? null : 'Not connected.'
    }
    return { ...base, ...patch }
  }

  getStatus(): GoogleStatus {
    return this.status
  }

  private setStatus(patch: Partial<GoogleStatus> = {}): GoogleStatus {
    this.status = this.computeStatus(patch)
    this.onStatus(this.status)
    return this.status
  }

  refreshStatus(): GoogleStatus {
    return this.setStatus()
  }

  /** Full consent flow. Resolves once tokens are stored (or rejects with a clear reason). */
  async connect(timeoutMs = 5 * 60_000): Promise<GoogleStatus> {
    const clientId = this.clientId()
    const secret = this.vault.get('google_client_secret')
    if (!clientId || !secret) throw new GoogleAuthError('Add your Google OAuth client ID and secret first.', 'config')
    this.pending?.reject(new GoogleAuthError('Superseded by a new connection attempt.', 'denied'))
    const { verifier, challenge } = pkcePair()
    const state = b64url(randomBytes(24))
    this.setStatus({ state: 'connecting', message: 'Waiting for you to approve access in your browser…' })

    const code = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (url.pathname !== '/') return void res.writeHead(404).end()
        const err = url.searchParams.get('error')
        const got = url.searchParams.get('code')
        if (url.searchParams.get('state') !== state) {
          res.writeHead(400, { 'content-type': 'text/html' }).end(PAGE('Something went wrong', 'The response did not match this request. Please try connecting again from JARVIS.'))
          return
        }
        if (err || !got) {
          res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE('Access not granted', 'You can close this tab. JARVIS was not given access to Gmail.'))
          finish(new GoogleAuthError(err === 'access_denied' ? 'You declined Gmail access.' : `Google returned an error: ${err ?? 'no code'}.`, 'denied'))
          return
        }
        res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE('JARVIS is connected', 'Gmail access granted. You can close this tab and return to JARVIS.'))
        finish(null, got)
      })
      const timer = setTimeout(() => finish(new GoogleAuthError('Timed out waiting for Google sign-in.', 'timeout')), timeoutMs)
      const finish = (e: Error | null, got?: string) => {
        clearTimeout(timer)
        server.close()
        this.pending = null
        if (e) reject(e)
        else resolve({ code: got!, redirect })
      }
      let redirect = ''
      this.pending = { server, reject: (e) => finish(e) }
      server.listen(0, '127.0.0.1', () => {
        redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        const params = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirect,
          response_type: 'code',
          scope: GMAIL_SCOPES.join(' '),
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline', // refresh token
          prompt: 'consent'
        })
        this.openBrowser(`${this.endpoints.auth}?${params}`).catch((e) => finish(e instanceof Error ? e : new Error(String(e))))
      })
    }).catch((e) => {
      this.setStatus({ state: 'error', message: e.message })
      throw e
    })

    const tok = await this.tokenRequest({ grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, code_verifier: verifier, client_id: clientId, client_secret: secret })
    if (!tok.refresh_token) throw new GoogleAuthError('Google did not return a refresh token. Remove JARVIS from your Google account permissions and connect again.', 'invalid')
    const granted = tok.scope ?? ''
    const missing = GMAIL_SCOPES.filter((s) => !granted.includes(s))
    this.save({ refresh_token: tok.refresh_token, access_token: tok.access_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000, scope: granted, email: null })
    const email = await this.fetchEmail(tok.access_token).catch(() => null)
    const t = this.tokens()!
    this.save({ ...t, email })
    return this.setStatus(missing.length ? { message: `Connected, but these permissions were not granted: ${missing.map((m) => m.split('/').pop()).join(', ')}. Some features will not work.` } : {})
  }

  private async fetchEmail(access: string): Promise<string | null> {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(15000) })
    return res.ok ? ((await res.json()) as { emailAddress: string }).emailAddress : null
  }

  private async tokenRequest(form: Record<string, string>): Promise<{ access_token: string; expires_in?: number; refresh_token?: string; scope?: string }> {
    let res: Response
    try {
      res = await fetch(this.endpoints.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(20000) })
    } catch {
      throw new GoogleAuthError('Cannot reach Google (network).', 'network')
    }
    const j = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string; access_token?: string; expires_in?: number; refresh_token?: string; scope?: string }
    if (!res.ok || !j.access_token) {
      if (j.error === 'invalid_grant') throw new GoogleAuthError('Google access has expired or was revoked. Connect your Google account again.', 'revoked')
      if (j.error === 'invalid_client' || j.error === 'unauthorized_client') throw new GoogleAuthError('Google rejected the OAuth client ID or secret. Check them in Settings → System → Google.', 'config')
      throw new GoogleAuthError(`Google token request failed (${res.status}${j.error ? `: ${j.error}` : ''}).`, 'invalid')
    }
    return j as { access_token: string; expires_in?: number; refresh_token?: string; scope?: string }
  }

  /** A valid access token, refreshed when within 60 s of expiry (concurrent callers share one refresh). */
  async accessToken(force = false): Promise<string> {
    const t = this.tokens()
    if (!t) throw new GoogleAuthError('Gmail is not connected. Connect your Google account in Settings → System → Google.', 'config')
    if (!force && t.expires_at - Date.now() > 60_000) return t.access_token
    this.refreshing ??= (async () => {
      try {
        const clientId = this.clientId()
        const secret = this.vault.get('google_client_secret')
        if (!clientId || !secret) throw new GoogleAuthError('The Google OAuth client is not configured.', 'config')
        const tok = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId, client_secret: secret })
        this.save({ ...t, access_token: tok.access_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000, refresh_token: tok.refresh_token ?? t.refresh_token, scope: tok.scope ?? t.scope })
        this.setStatus()
        return tok.access_token
      } catch (e) {
        if (e instanceof GoogleAuthError && e.kind === 'revoked') {
          // Refresh token is dead: forget it so the UI shows "connect again".
          this.vault.clear('google_oauth')
          this.setStatus({ state: 'disconnected', message: e.message })
        } else this.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) })
        throw e
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  /** Revoke at Google, then delete the stored tokens. */
  async disconnect(): Promise<GoogleStatus> {
    const t = this.tokens()
    let revokeNote: string | null = null
    if (t) {
      try {
        const res = await fetch(`${this.endpoints.revoke}?token=${encodeURIComponent(t.refresh_token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000) })
        if (!res.ok && res.status !== 400) revokeNote = `Google revocation returned ${res.status}; tokens were removed from this Mac anyway.`
      } catch {
        revokeNote = 'Could not reach Google to revoke access; tokens were removed from this Mac. You can also revoke at myaccount.google.com/permissions.'
      }
    }
    this.vault.clear('google_oauth')
    return this.setStatus({ message: revokeNote ?? 'Disconnected and access revoked.' })
  }
}
