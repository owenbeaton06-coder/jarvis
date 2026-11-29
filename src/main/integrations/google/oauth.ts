// Google OAuth 2.0 for installed apps (https://developers.google.com/identity/protocols/oauth2/native-app):
// system browser + loopback redirect on 127.0.0.1 + PKCE (S256) + state. Tokens are stored only in
// the encrypted vault; nothing here is ever sent to the renderer or written to logs.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { GoogleService, GoogleStatus, SecretName } from '@shared/types'
import type { SecretVault } from '../../secrets'

/** Minimal scopes: read/search mail, and create/update/send drafts. No delete, archive or label changes. */
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose']
/** Minimal Calendar scopes: list your calendars, and read/create/edit events. Not calendar settings or sharing. */
export const CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events']

const SCOPE_LABELS: Record<string, string> = {
  'gmail.readonly': 'read mail',
  'gmail.compose': 'drafts & send',
  'calendar.calendarlist.readonly': 'calendar list',
  'calendar.events': 'read & edit events'
}
export const scopeLabel = (scope: string) => SCOPE_LABELS[scope.split('/').pop() ?? ''] ?? scope.split('/').pop() ?? scope

export interface ServiceConfig {
  service: GoogleService
  label: string
  scopes: string[]
  tokenKey: SecretName
  settingsHint: string
  /** Prove the grant works with a real API call; returns the account email when available. */
  verify: (accessToken: string) => Promise<string | null>
}

export const GMAIL_SERVICE: ServiceConfig = {
  service: 'gmail',
  label: 'Gmail',
  scopes: GMAIL_SCOPES,
  tokenKey: 'google_oauth',
  settingsHint: 'Settings → System → Google',
  verify: async (token) => {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new GoogleAuthError(`Signed in, but Gmail refused access (HTTP ${res.status}). Make sure the Gmail API is enabled in your Google Cloud project.`, 'invalid')
    return ((await res.json()) as { emailAddress: string }).emailAddress
  }
}

export const CALENDAR_SERVICE: ServiceConfig = {
  service: 'calendar',
  label: 'Google Calendar',
  scopes: CALENDAR_SCOPES,
  tokenKey: 'google_oauth_calendar',
  settingsHint: 'Settings → System → Google',
  verify: async (token) => {
    const res = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=50', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new GoogleAuthError(`Signed in, but Google Calendar refused access (HTTP ${res.status}). Make sure the Google Calendar API is enabled in your Google Cloud project.`, 'invalid')
    const items = ((await res.json()) as { items?: { id: string; primary?: boolean }[] }).items ?? []
    return items.find((c) => c.primary)?.id ?? null
  }
}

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

/**
 * One independently managed Google connection (Gmail or Calendar). Each has its own consent,
 * scopes, tokens, refresh and status; they share only the user's OAuth client.
 */
export class GoogleAuth {
  private status: GoogleStatus
  private refreshing: Promise<string> | null = null
  private pending: { server: Server; reject: (e: Error) => void } | null = null

  constructor(
    private vault: SecretVault,
    private clientId: () => string,
    private openBrowser: (url: string) => Promise<void>,
    private onStatus: (s: GoogleStatus) => void,
    private endpoints = GOOGLE_ENDPOINTS,
    readonly cfg: ServiceConfig = GMAIL_SERVICE,
    /** Is the *other* Google service still connected? (Revoking at Google would disconnect it too.) */
    private otherConnected: () => boolean = () => false
  ) {
    this.status = this.computeStatus()
  }

  private tokens(): StoredTokens | null {
    const raw = this.vault.get(this.cfg.tokenKey)
    if (!raw) return null
    try {
      return JSON.parse(raw) as StoredTokens
    } catch {
      return null
    }
  }

  private save(t: StoredTokens): void {
    this.vault.set(this.cfg.tokenKey, JSON.stringify(t))
  }

  private computeStatus(patch: Partial<GoogleStatus> = {}): GoogleStatus {
    const clientConfigured = !!this.clientId() && !!this.vault.get('google_client_secret')
    const t = this.tokens()
    const granted = t?.scope.split(' ').filter(Boolean) ?? []
    const missingScopes = t ? this.cfg.scopes.filter((sc) => !granted.includes(sc)) : []
    const base: GoogleStatus = {
      service: this.cfg.service,
      clientConfigured,
      connected: !!t,
      email: t?.email ?? null,
      scopes: granted,
      missingScopes,
      accessExpiresAt: t ? new Date(t.expires_at).toISOString() : null,
      state: !clientConfigured ? 'unconfigured' : t ? 'connected' : 'disconnected',
      message: !clientConfigured
        ? `Add your Google OAuth client ID and secret first (${this.cfg.settingsHint}).`
        : t
          ? missingScopes.length
            ? `Connected, but some permissions were not granted (${missingScopes.map(scopeLabel).join(', ')}). Reconnect and tick every ${this.cfg.label} checkbox.`
            : null
          : 'Not connected.'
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
    if (!clientId || !secret) {
      const e = new GoogleAuthError(`To connect ${this.cfg.label}, first create a Google OAuth client (Desktop app) and save its client ID and secret in ${this.cfg.settingsHint}. The setup steps are listed there.`, 'config')
      this.setStatus({ state: 'unconfigured', message: e.message })
      throw e
    }
    this.pending?.reject(new GoogleAuthError('Superseded by a new connection attempt.', 'denied'))
    const { verifier, challenge } = pkcePair()
    const state = b64url(randomBytes(24))
    this.setStatus({ state: 'connecting', message: `Waiting for you to approve ${this.cfg.label} access in your browser…` })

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
          res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE('Access not granted', `You can close this tab. JARVIS was not given access to ${this.cfg.label}.`))
          finish(new GoogleAuthError(err === 'access_denied' ? `You declined ${this.cfg.label} access.` : `Google returned an error: ${err ?? 'no code'}.`, 'denied'))
          return
        }
        res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE('JARVIS is connected', `${this.cfg.label} access granted. You can close this tab and return to JARVIS.`))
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
          scope: this.cfg.scopes.join(' '),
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

    try {
      const tok = await this.tokenRequest({ grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, code_verifier: verifier, client_id: clientId, client_secret: secret })
      if (!tok.refresh_token) throw new GoogleAuthError('Google did not return a refresh token. Remove JARVIS at myaccount.google.com/permissions and connect again.', 'invalid')
      const granted = tok.scope ?? ''
      const missing = this.cfg.scopes.filter((sc) => !granted.split(' ').includes(sc))
      if (missing.length === this.cfg.scopes.length) throw new GoogleAuthError(`No ${this.cfg.label} permissions were granted. Connect again and tick the ${this.cfg.label} checkboxes on Google's consent screen.`, 'denied')
      // Prove access with a real API call before reporting "connected".
      const email = await this.cfg.verify(tok.access_token)
      this.save({ refresh_token: tok.refresh_token, access_token: tok.access_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000, scope: granted, email })
      return this.setStatus(missing.length ? { message: `Connected, but these permissions were not granted: ${missing.map((m) => m.split('/').pop()).join(', ')}. Some features will not work.` } : { message: null })
    } catch (e) {
      this.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) })
      throw e
    }
  }

  /** Abort a connection attempt that is waiting for the browser. */
  cancel(): GoogleStatus {
    this.pending?.reject(new GoogleAuthError('Connection cancelled.', 'denied'))
    return this.setStatus({ message: 'Connection cancelled.' })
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
    if (!t) throw new GoogleAuthError(`${this.cfg.label} is not connected. Connect it in ${this.cfg.settingsHint}.`, 'config')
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
          this.vault.clear(this.cfg.tokenKey)
          this.setStatus({ state: 'disconnected', message: e.message.replace('Connect your Google account again', `Connect ${this.cfg.label} again`) })
        } else this.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) })
        throw e
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  /**
   * Disconnect this service. Google's revocation endpoint removes *all* of JARVIS's access for the
   * account, so it is only called when the other Google service isn't connected; otherwise this
   * service's tokens are deleted locally and the other connection keeps working.
   */
  async disconnect(): Promise<GoogleStatus> {
    const t = this.tokens()
    let revokeNote: string | null = null
    if (t && this.otherConnected()) {
      this.vault.clear(this.cfg.tokenKey)
      return this.setStatus({ message: `${this.cfg.label} disconnected. (Google access stays active for your other connected Google service; it is fully revoked when you disconnect that too.)` })
    }
    if (t) {
      try {
        const res = await fetch(`${this.endpoints.revoke}?token=${encodeURIComponent(t.refresh_token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000) })
        if (!res.ok && res.status !== 400) revokeNote = `Google revocation returned ${res.status}; tokens were removed from this Mac anyway.`
      } catch {
        revokeNote = 'Could not reach Google to revoke access; tokens were removed from this Mac. You can also revoke at myaccount.google.com/permissions.'
      }
    }
    this.vault.clear(this.cfg.tokenKey)
    return this.setStatus({ message: revokeNote ?? `${this.cfg.label} disconnected and access revoked at Google.` })
  }
}
