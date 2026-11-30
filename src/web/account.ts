// The browser's side of the JARVIS account: Supabase Auth (sessions live in this browser only)
// and the account endpoints of the JARVIS server. Implements the same account.* RPCs as the Mac app.
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import type { AccountDetails, AccountStatus, BillingStatus, PlanInfo } from '@shared/types'

export interface WebConfig {
  supabaseUrl: string
  supabaseAnonKey: string
  siteUrl: string
}

export class WebAccount {
  readonly sb: SupabaseClient
  session: Session | null = null
  connected = false
  private listeners = new Set<(s: AccountStatus) => void>()

  constructor(readonly config: WebConfig) {
    this.sb = createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } })
    this.sb.auth.onAuthStateChange((_event, session) => {
      this.session = session
      this.changed()
    })
  }

  async init(): Promise<Session | null> {
    this.session = (await this.sb.auth.getSession()).data.session
    return this.session
  }

  onStatus(fn: (s: AccountStatus) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  changed(): void {
    const s = this.status()
    for (const l of this.listeners) l(s)
  }

  async token(): Promise<string> {
    const { data } = await this.sb.auth.getSession()
    if (!data.session) throw new Error('Signed out. Reload the page to sign in again.')
    return data.session.access_token
  }

  status(): AccountStatus {
    const u = this.session?.user
    return {
      configured: true,
      serverUrl: location.origin,
      signedIn: !!u,
      email: u?.email ?? null,
      name: (u?.user_metadata?.name as string | undefined) ?? null,
      userId: u?.id ?? null,
      deviceName: 'browser',
      sync: { state: !u ? 'signed-out' : this.connected ? 'idle' : 'offline', lastSyncAt: null, pending: 0, error: u && !this.connected ? 'Reconnecting to the JARVIS server…' : null, keys: null },
      accountChoice: null,
      locked: !u
    }
  }

  async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(path, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, 'x-owen-app': 'jarvis', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'x-timezone': Intl.DateTimeFormat().resolvedOptions().timeZone },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const json = (await res.json().catch(() => ({}))) as T & { error?: string }
    // Signed out, or JARVIS was disconnected from the Owen ID: back to sign-in (which reconnects it).
    if (res.status === 401 || (res.status === 403 && /disconnected/i.test(json.error ?? ''))) {
      await this.sb.auth.signOut({ scope: 'local' })
      location.assign(res.status === 403 ? '/signin?disconnected=1' : '/signin')
    }
    if (!res.ok) throw new Error(json.error ?? `The JARVIS server answered ${res.status}.`)
    return json
  }

  private fail(e: { message: string } | null): void {
    if (e) throw new Error(friendly(e.message))
  }

  // ---------------- account.* RPCs ----------------

  async signIn(email: string, password: string): Promise<AccountStatus> {
    const { error } = await this.sb.auth.signInWithPassword({ email, password })
    this.fail(error)
    await this.connect()
    return this.status()
  }

  /** Signing in to JARVIS connects it to the Owen ID (or reconnects it after a disconnect). */
  async connect(): Promise<void> {
    await this.api('POST', '/owen/v1/me/connect', {}).catch(() => undefined)
  }

  async signUp(email: string, password: string, name: string): Promise<{ confirmEmail: boolean }> {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { name: name.trim() }, emailRedirectTo: `${this.config.siteUrl}/app?confirmed=1` } })
    this.fail(error)
    if (data.session) await this.connect()
    return { confirmEmail: !data.session }
  }

  async resetPassword(email: string): Promise<void> {
    const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: `${this.config.siteUrl}/reset` })
    this.fail(error)
  }

  async setNewPassword(password: string): Promise<void> {
    const { error } = await this.sb.auth.updateUser({ password })
    this.fail(error)
  }

  async signOut(): Promise<AccountStatus> {
    await this.sb.auth.signOut({ scope: 'local' })
    location.assign('/signin')
    return this.status()
  }

  details(): Promise<AccountDetails> {
    return this.api('GET', '/api/account')
  }

  async updateProfile(name: string): Promise<AccountStatus> {
    const { error } = await this.sb.auth.updateUser({ data: { name: name.trim().slice(0, 100) } })
    this.fail(error)
    this.session = (await this.sb.auth.getSession()).data.session
    this.changed()
    return this.status()
  }

  async changePassword(current: string, next: string): Promise<void> {
    const email = this.session?.user.email
    if (!email) throw new Error('Not signed in.')
    const check = await this.sb.auth.signInWithPassword({ email, password: current })
    if (check.error) throw new Error('The current password is incorrect.')
    const { error } = await this.sb.auth.updateUser({ password: next })
    this.fail(error)
  }

  async changeEmail(email: string): Promise<void> {
    const { error } = await this.sb.auth.updateUser({ email: email.trim() }, { emailRedirectTo: `${this.config.siteUrl}/app?email-changed=1` })
    this.fail(error)
  }

  async revokeSession(id: string): Promise<void> {
    await this.api('DELETE', `/api/account/sessions/${id}`)
  }

  async revokeDevice(id: string): Promise<void> {
    await this.api('DELETE', `/api/devices/${id}`)
  }

  async signOutOthers(): Promise<number> {
    return (await this.api<{ revoked: number }>('POST', '/api/account/signout-others')).revoked
  }

  async billing(): Promise<BillingStatus> {
    const [b, p] = await Promise.all([this.api<Omit<BillingStatus, 'plans'>>('GET', '/api/billing'), fetch('/api/plans').then((r) => r.json() as Promise<{ plans: PlanInfo[] }>)])
    return { ...b, plans: p.plans }
  }

  /** Go to Stripe's page in this tab (only Stripe addresses are followed). */
  async goToStripe(path: '/api/billing/checkout' | '/api/billing/portal', body: object): Promise<{ url: string }> {
    const r = await this.api<{ url: string }>('POST', path, body)
    const u = new URL(r.url)
    if (u.protocol !== 'https:' || !/(^|\.)stripe\.com$/.test(u.hostname)) throw new Error('Unexpected billing address.')
    location.assign(u.toString())
    return r
  }

  async deleteAccount(password: string): Promise<AccountStatus> {
    await this.api('POST', '/api/account/delete', { password, confirm: 'DELETE' })
    await this.sb.auth.signOut({ scope: 'local' })
    location.assign('/?deleted=1')
    return this.status()
  }
}

function friendly(msg: string): string {
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'Could not reach the sign-in service. Check your connection and try again.'
  if (/invalid login credentials/i.test(msg)) return 'Email or password is incorrect.'
  if (/email not confirmed/i.test(msg)) return 'Confirm your email address first: check your inbox for the link.'
  if (/already registered/i.test(msg)) return 'An account with this email already exists. Sign in instead.'
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Wait a minute and try again.'
  return msg
}
