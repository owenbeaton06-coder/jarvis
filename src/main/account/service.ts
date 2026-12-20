// The Mac's side of the shared JARVIS account: Supabase sign-in, a device credential, shared API
// keys, and the sync schedule (on sign-in, live on changes from other devices, after local edits,
// and every minute as a fallback, with backoff while offline). Tokens live in the Keychain vault.
import { copyFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { SHARED_SECRETS, type PullResponse, type PushRequest, type PushResponse, type SyncEntity, type SyncTransport } from '@shared/sync'
import type { AccountDetails, AccountStatus, BillingStatus, PlanInfo, Settings } from '@shared/types'
import type { SecretVault } from '../secrets'
import { SyncEngine } from '../sync/engine'
import type Database from 'better-sqlite3'
import type { RemoteRequests } from './remote'

interface Session {
  access_token: string
  refresh_token: string
  expires_at: number // epoch seconds
  user: { id: string; email: string | null; name: string | null }
}

interface ServerConfig {
  supabaseUrl: string
  supabaseAnonKey: string
  siteUrl: string
}

/**
 * Where JARVIS accounts live: the hosted JARVIS server (docs/DEPLOY.md). JARVIS_SERVER_URL overrides it
 * (tests, or the local stack: npm run local).
 */
export const DEFAULT_SERVER = process.env.JARVIS_SERVER_URL || 'https://jarvis-22pu.onrender.com'

export class AccountError extends Error {}



export class AccountService {
  readonly engine: SyncEngine
  private config: ServerConfig | null = null
  private session: Session | null = null
  private state: AccountStatus['sync']['state'] = 'signed-out'
  private error: string | null = null
  private keys: AccountStatus['sync']['keys'] = null
  private choice: AccountStatus['accountChoice'] = null
  private timer: NodeJS.Timeout | null = null
  private watcher: NodeJS.Timeout | null = null
  private socket: WebSocket | null = null
  private retry = 0
  private stopped = false

  constructor(
    private d: {
      db: Database.Database
      dbPath: string
      vault: SecretVault
      settings: () => Settings
      emit: (s: AccountStatus) => void
      onApplied: (entities: Set<SyncEntity>) => void
      onKeys: () => void
      log: (msg: string, err?: unknown) => void
      /** Whether the app may only be used signed in (always, except in automated tests). */
      requireLogin?: () => boolean
      /** Requests from the user's other devices. */
      remote?: RemoteRequests
    }
  ) {
    this.engine = new SyncEngine(d.db, this.transport(), { onApplied: d.onApplied, log: d.log })
    const raw = d.vault.local('account_session')
    if (raw) {
      try {
        this.session = JSON.parse(raw) as Session
        this.state = 'idle'
      } catch {
        d.vault.clear('account_session')
      }
    }
  }

  /** The account server built into this copy of JARVIS, unless overridden in Settings → Account → Advanced. */
  private get server(): string {
    return (this.d.settings().account.serverUrl.trim() || DEFAULT_SERVER).replace(/\/$/, '')
  }

  status(): AccountStatus {
    return {
      configured: !!this.server,
      serverUrl: this.server || null,
      signedIn: !!this.session,
      email: this.session?.user.email ?? null,
      name: this.session?.user.name ?? null,
      userId: this.session?.user.id ?? null,
      deviceName: this.session ? hostname().replace(/\.local$/, '') : null,
      sync: { state: this.session ? this.state : 'signed-out', lastSyncAt: this.engine.lastSyncAt, pending: this.engine.pending(), error: this.error, keys: this.keys },
      accountChoice: this.choice,
      locked: (this.d.requireLogin?.() ?? true) && (!this.session || !!this.choice)
    }
  }

  private changed(): void {
    this.d.emit(this.status())
  }

  /** Begin background sync if signed in (called once at startup). */
  start(): void {
    if (!this.session || !this.server) return
    void this.syncNow()
    this.connect()
    this.schedule()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    if (this.watcher) clearInterval(this.watcher)
    this.socket?.close()
  }

  // ---------------- Supabase Auth ----------------

  private async cfg(): Promise<ServerConfig> {
    if (!this.server) throw new AccountError('No JARVIS server is configured. Enter the server address in Settings → Account.')
    if (this.config) return this.config
    let res: Response
    try {
      // A free server that has gone to sleep takes up to a minute to wake.
      res = await fetch(`${this.server}/api/config`, { signal: AbortSignal.timeout(75_000) })
    } catch {
      throw new AccountError(`Could not reach the JARVIS server at ${this.server}. If it has been unused for a while it may still be waking up: try again in a minute.`)
    }
    if (!res.ok) throw new AccountError(`The JARVIS server answered ${res.status}. Check the address in Settings → Account.`)
    this.config = (await res.json()) as ServerConfig
    return this.config
  }

  private async auth(path: string, body: unknown, token?: string): Promise<Record<string, unknown>> {
    const c = await this.cfg()
    let res: Response
    try {
      res = await fetch(`${c.supabaseUrl}/auth/v1/${path}`, {
        method: 'POST',
        headers: { apikey: c.supabaseAnonKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
      })
    } catch {
      throw new AccountError(`Could not reach the sign-in service (${new URL(c.supabaseUrl).host}). Check your connection, or that the JARVIS server is running.`)
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new AccountError(authMessage(json, res.status))
    return json
  }

  private toSession(j: Record<string, unknown>): Session {
    const u = (j.user ?? {}) as { id?: string; email?: string; user_metadata?: { name?: string } }
    if (!j.access_token || !u.id) throw new AccountError('Sign-in did not return a session.')
    return { access_token: String(j.access_token), refresh_token: String(j.refresh_token), expires_at: Number(j.expires_at ?? Date.now() / 1000 + Number(j.expires_in ?? 3600)), user: { id: u.id, email: u.email ?? null, name: u.user_metadata?.name ?? null } }
  }

  async signUp(email: string, password: string, name: string): Promise<{ confirmEmail: boolean }> {
    email = email.trim() // pasted or autofilled addresses often carry a space
    const c = await this.cfg()
    const j = await this.auth(`signup?redirect_to=${encodeURIComponent(`${c.siteUrl}/app?confirmed=1`)}`, { email, password, data: { name: name.trim() } })
    if (!j.access_token) return { confirmEmail: true }
    await this.finishSignIn(this.toSession(j), password)
    return { confirmEmail: false }
  }

  async signIn(email: string, password: string): Promise<AccountStatus> {
    email = email.trim() // pasted or autofilled addresses often carry a space
    const s = this.toSession(await this.auth('token?grant_type=password', { email, password }))
    await this.finishSignIn(s, password)
    return this.status()
  }

  /** Register this Mac (password re-checked by the server), then sync unless it holds another account's data. */
  private async finishSignIn(s: Session, password: string): Promise<void> {
    this.session = s
    this.persist()
    // Signing in to JARVIS connects it to the Owen ID (or reconnects it after a disconnect).
    await this.api('POST', '/owen/v1/me/connect', {})
    const dev = await this.api<{ id: string; secret: string }>('POST', '/api/devices', { password, name: hostname().replace(/\.local$/, '') || 'Mac', platform: 'darwin' })
    this.d.vault.set('account_device', JSON.stringify(dev))
    this.error = null
    const prev = this.engine.account
    if (prev && prev !== s.user.id && this.hasLocalData()) {
      this.choice = { previousEmail: this.engine.accountEmail }
      this.state = 'idle'
      this.changed()
      return
    }
    if (prev !== s.user.id) this.engine.setAccount(s.user.id, s.user.email)
    this.state = 'idle'
    this.changed()
    this.stopped = false
    await this.syncNow()
    this.connect()
    this.schedule()
  }

  /** This Mac held another account's data: merge it into the new account, or replace it (after a backup). */
  async resolveChoice(mode: 'merge' | 'replace'): Promise<AccountStatus> {
    if (!this.session || !this.choice) return this.status()
    if (mode === 'replace') {
      const backup = `${this.d.dbPath}.before-account-switch-${Date.now()}.bak`
      this.d.db.pragma('wal_checkpoint(TRUNCATE)')
      copyFileSync(this.d.dbPath, backup)
      this.d.log(`account switch: local data backed up to ${backup}`)
      this.engine.wipeLocal()
    } else this.engine.resetHistory()
    this.engine.setAccount(this.session.user.id, this.session.user.email)
    this.choice = null
    this.changed()
    await this.syncNow()
    this.connect()
    this.schedule()
    return this.status()
  }

  async resetPassword(email: string): Promise<void> {
    email = email.trim() // pasted or autofilled addresses often carry a space
    const c = await this.cfg()
    await this.auth(`recover?redirect_to=${encodeURIComponent(`${c.siteUrl}/reset`)}`, { email })
  }

  /** Sign out of this Mac: the session and device credential are revoked; local data stays. */
  async signOut(): Promise<AccountStatus> {
    const dev = this.device()
    try {
      if (dev) await this.api('DELETE', `/api/devices/${dev.id}`)
      if (this.session) await this.auth('logout?scope=local', {}, this.session.access_token)
    } catch (e) {
      this.d.log('sign-out: server unreachable; signed out locally', e)
    }
    this.socket?.close()
    this.socket = null
    if (this.timer) clearInterval(this.timer)
    if (this.watcher) clearInterval(this.watcher)
    this.session = null
    this.choice = null
    this.keys = null
    this.d.vault.clear('account_session')
    this.d.vault.clear('account_device')
    this.state = 'signed-out'
    this.changed()
    return this.status()
  }

  // ---------------- account management ----------------

  async details(): Promise<AccountDetails> {
    return this.api<AccountDetails>('GET', '/api/account')
  }

  private async updateUser(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const c = await this.cfg()
    const res = await fetch(`${c.supabaseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: c.supabaseAnonKey, Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new AccountError(authMessage(json, res.status))
    return json
  }

  async updateProfile(name: string): Promise<AccountStatus> {
    await this.updateUser({ data: { name: name.trim().slice(0, 100) } })
    if (this.session) this.session.user.name = name.trim() || null
    this.persist()
    this.changed()
    return this.status()
  }

  /** Requires the current password, re-checked with Supabase before the change. */
  async changePassword(current: string, next: string): Promise<void> {
    const email = this.session?.user.email
    if (!email) throw new AccountError('Not signed in.')
    await this.auth('token?grant_type=password', { email, password: current }).catch(() => {
      throw new AccountError('The current password is incorrect.')
    })
    await this.updateUser({ password: next })
  }

  /** Supabase emails a confirmation link to the new address; the change applies once it is followed. */
  async changeEmail(email: string): Promise<void> {
    await this.updateUser({ email: email.trim() })
  }

  async revokeSession(id: string): Promise<void> {
    await this.api('DELETE', `/api/account/sessions/${id}`)
  }

  async revokeDevice(id: string): Promise<void> {
    await this.api('DELETE', `/api/devices/${id}`)
    if (this.device()?.id === id) await this.signOut()
  }

  async signOutOthers(): Promise<number> {
    return (await this.api<{ revoked: number }>('POST', '/api/account/signout-others')).revoked
  }

  /** Permanently delete the account and everything it holds on the server. This Mac keeps its local copy. */
  async deleteAccount(password: string): Promise<AccountStatus> {
    await this.api('POST', '/api/account/delete', { password, confirm: 'DELETE' })
    this.engine.setAccount(null)
    this.engine.resetHistory()
    this.session = null
    this.d.vault.clear('account_session')
    this.d.vault.clear('account_device')
    this.socket?.close()
    this.state = 'signed-out'
    this.changed()
    return this.status()
  }

  // ---------------- subscription ----------------

  async billing(): Promise<BillingStatus> {
    const [b, p] = await Promise.all([this.api<Omit<BillingStatus, 'plans'>>('GET', '/api/billing'), fetch(`${this.server}/api/plans`).then((r) => r.json() as Promise<{ plans: PlanInfo[] }>)])
    return { ...b, plans: p.plans }
  }

  /** Stripe's own page; the Mac opens it in the browser (payment details never pass through JARVIS). */
  async checkout(plan: 'plus' | 'pro' | 'ultra'): Promise<{ url: string }> {
    return this.api<{ url: string }>('POST', '/api/billing/checkout', { plan })
  }

  async portal(): Promise<{ url: string }> {
    return this.api<{ url: string }>('POST', '/api/billing/portal', {})
  }

  private persist(): void {
    if (this.session) this.d.vault.set('account_session', JSON.stringify(this.session))
  }

  private device(): { id: string; secret: string } | null {
    const raw = this.d.vault.local('account_device')
    try {
      return raw ? (JSON.parse(raw) as { id: string; secret: string }) : null
    } catch {
      return null
    }
  }

  private refreshing: Promise<string> | null = null

  /** A valid access token, refreshed shortly before it expires. */
  private async token(): Promise<string> {
    const s = this.session
    if (!s) throw new AccountError('Not signed in.')
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token
    this.refreshing ??= (async () => {
      try {
        const j = await this.auth('token?grant_type=refresh_token', { refresh_token: s.refresh_token })
        this.session = this.toSession(j)
        this.persist()
        return this.session.access_token
      } catch (e) {
        if (e instanceof AccountError && /expired|invalid|revoked|not found/i.test(e.message)) await this.signedOutRemotely()
        throw e
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  /** The session was revoked elsewhere (e.g. "sign out of all devices"). */
  private async signedOutRemotely(reason?: string): Promise<void> {
    this.session = null
    this.d.vault.clear('account_session')
    this.d.vault.clear('account_device')
    this.socket?.close()
    this.state = 'signed-out'
    this.error = reason ?? 'You were signed out of your Owen ID. Sign in again to keep using JARVIS.'
    this.changed()
  }

  private async api<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`${this.server}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, 'x-owen-app': 'jarvis', 'x-device-id': this.engine.deviceId, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    })
    const json = (await res.json().catch(() => ({}))) as T & { error?: string }
    // Signed out, or JARVIS was disconnected from the Owen ID in the account dashboard.
    if (res.status === 401 || (res.status === 403 && /disconnected/i.test(json.error ?? ''))) {
      await this.signedOutRemotely(res.status === 403 ? json.error : undefined)
      throw new AccountError(json.error ?? 'Signed out.')
    }
    if (!res.ok) throw new AccountError(json.error ?? `The JARVIS server answered ${res.status}.`)
    return json
  }

  private transport(): SyncTransport {
    return {
      push: (req: PushRequest) => this.api<PushResponse>('POST', '/api/sync/push', req),
      pull: (since, limit) => this.api<PullResponse>('GET', `/api/sync/pull?since=${since}&limit=${limit}`)
    }
  }

  // ---------------- keys ----------------

  /** Keys entered once follow the account: upload keys the account lacks, then take the account's set. */
  async syncKeys(): Promise<void> {
    const dev = this.device()
    if (!dev) return
    try {
      const status = await this.api<{ name: string; configured: boolean }[]>('GET', '/api/secrets')
      for (const name of SHARED_SECRETS) {
        const local = this.d.vault.local(name)
        if (local && !status.find((s) => s.name === name)?.configured) await this.api('PUT', `/api/secrets/${name}`, { value: local })
      }
      const keys = await this.api<Partial<Record<string, string>>>('POST', '/api/secrets/export', {}, { 'x-device-id': dev.id, 'x-device-secret': dev.secret })
      let changed = false
      for (const name of SHARED_SECRETS) {
        const v = keys[name]
        if (v && v !== this.d.vault.local(name)) {
          this.d.vault.set(name, v)
          changed = true
        }
      }
      this.keys = 'synced'
      if (changed) this.d.onKeys()
    } catch (e) {
      this.keys = 'error'
      this.d.log('key sync failed', e)
    }
  }

  /** A key was set or cleared in Settings on this Mac: the account's copy follows. */
  async keyChanged(name: string, value: string | null): Promise<void> {
    if (!this.session || !(SHARED_SECRETS as readonly string[]).includes(name)) return
    try {
      if (value) await this.api('PUT', `/api/secrets/${name}`, { value })
      else await this.api('DELETE', `/api/secrets/${name}`)
      this.keys = 'synced'
    } catch (e) {
      this.keys = 'pending'
      this.d.log('could not share the key with the account', e)
    }
    this.changed()
  }

  // ---------------- schedule ----------------

  async syncNow(): Promise<AccountStatus> {
    if (!this.session || this.choice) return this.status()
    this.state = 'syncing'
    this.changed()
    try {
      await this.engine.sync()
      if (this.keys !== 'synced') await this.syncKeys()
      this.state = 'idle'
      this.error = null
      this.retry = 0
    } catch (e) {
      if (!this.session) return this.status()
      const offline = e instanceof TypeError || (e instanceof Error && /fetch failed|ENOTFOUND|ECONNREFUSED|timeout|aborted|reach/i.test(e.message))
      this.state = offline ? 'offline' : 'error'
      this.error = offline ? 'Offline: changes are saved on this Mac and will sync when the connection returns.' : e instanceof Error ? e.message : String(e)
      this.retry = Math.min(this.retry + 1, 6)
      if (!offline) this.d.log('sync failed', e)
    }
    this.changed()
    return this.status()
  }

  private schedule(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.watcher) clearInterval(this.watcher)
    // Fallback interval, stretched while offline (1, 2, 4… up to 32 minutes).
    let tick = 0
    this.timer = setInterval(() => {
      tick += 1
      if (tick % 2 ** this.retry === 0) void this.syncNow()
    }, 60_000)
    // Local edits go up a few seconds after they happen.
    let lastPending = this.engine.pending()
    this.watcher = setInterval(() => {
      if (!this.session || this.state === 'syncing' || this.state === 'offline') return
      const p = this.engine.pending()
      if (p > 0 && p === lastPending) void this.syncNow()
      lastPending = p
    }, 3_000)
  }

  /** Live updates: another device changed something, or the account's keys changed. */
  private connect(): void {
    if (!this.session || this.stopped || this.socket) return
    const url = this.server.replace(/^http/, 'ws') + '/api/ws'
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      return
    }
    this.socket = ws
    ws.onopen = async () => {
      try {
        ws.send(JSON.stringify({ type: 'auth', token: await this.token(), deviceId: this.engine.deviceId, app: 'jarvis', ...(this.device() && this.d.remote ? { mac: { ...this.device(), name: hostname().replace(/\.local$/, '').slice(0, 100) || 'Mac', access: this.d.settings().remote.access } } : {}) }))
      } catch {
        ws.close()
      }
    }
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(String(m.data)) as { type: string }
        if (msg.type === 'sync' || msg.type === 'ready') void this.syncNow()
        if (msg.type === 'secrets') void this.syncKeys().then(() => this.changed())
        if (msg.type === 'account-deleted') void this.signedOutRemotely()
        if (msg.type === 'entitlements') void this.syncNow()
        if (msg.type === 'mac-rpc') void this.d.remote?.handleRpc(msg).then((r) => r && ws.readyState === 1 && ws.send(JSON.stringify(r)), (e) => this.d.log('remote read failed', e))
        if (msg.type === 'mac-request') void this.d.remote?.handle(msg).then((r) => r && ws.readyState === 1 && ws.send(JSON.stringify(r)), (e) => this.d.log('remote request failed', e))
      } catch {
        /* ignore malformed */
      }
    }
    ws.onclose = (ev) => {
      this.socket = null
      if (ev.code === 4403) return void this.signedOutRemotely('JARVIS was disconnected from your Owen ID. Sign in to reconnect it.')
      if (!this.stopped && this.session) setTimeout(() => this.connect(), Math.min(60_000, 2_000 * 2 ** this.retry))
    }
    ws.onerror = () => undefined
  }

  private mirrored = new Map<string, string>()
  /** Upload the home-screen panels that changed since last time (read-only copies for the website and phone). */
  async publishMirror(read: () => Promise<{ key: string; data: unknown }[]>): Promise<void> {
    const dev = this.device()
    if (!dev || !this.session || this.choice) return
    const items = (await read()).filter((i) => this.mirrored.get(i.key) !== JSON.stringify(i.data))
    if (!items.length) return
    await this.api('PUT', '/api/mirror', { items }, { 'x-device-id': dev.id, 'x-device-secret': dev.secret })
    for (const i of items) this.mirrored.set(i.key, JSON.stringify(i.data))
  }

  /** The "Your other devices" setting changed on this Mac: tell the server now. */
  remoteAccessChanged(): void {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ type: 'mac-access', access: this.d.settings().remote.access }))
  }

  private hasLocalData(): boolean {
    const n = (t: string) => (this.d.db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n
    return ['conversations', 'memories', 'tasks', 'notes', 'projects', 'reports'].some((t) => n(t) > 0)
  }
}

function authMessage(j: Record<string, unknown>, status: number): string {
  const raw = String(j.msg ?? j.error_description ?? j.message ?? j.error ?? '')
  if (/invalid login credentials/i.test(raw)) return 'Email or password is incorrect.'
  if (/email not confirmed/i.test(raw)) return 'Confirm your email address first: check your inbox for the link.'
  if (/already registered|already exists/i.test(raw)) return 'An account with this email already exists. Sign in instead.'
  if (/password/i.test(raw) && /(short|weak|characters)/i.test(raw)) return raw
  if (status === 429) return 'Too many attempts. Wait a minute and try again.'
  return raw || `Sign-in failed (${status}).`
}
