// Settings → Account: the shared JARVIS account (same screen on the Mac and on the website).
import { useEffect, useState, type ReactNode } from 'react'
import { Check, Cloud, CloudOff, CreditCard, ExternalLink, Laptop, Loader2, LogOut, RefreshCw, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import type { AccountDetails, AccountStatus, BillingStatus, Settings as S } from '@shared/types'
import { load, toast, updateSettings, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { H, Row, Sub } from './Settings'

export const isWeb = () => window.jarvis.platform === 'web'

function when(iso: string | null): string {
  if (!iso) return 'never'
  const d = new Date(iso)
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function useBusy() {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key)
    try {
      await fn()
      if (ok) toast(ok)
      return true
    } catch (e) {
      toast(errText(e), 'error')
      return false
    } finally {
      setBusy(null)
    }
  }
  return { busy, run }
}

export function SyncChip({ a }: { a: AccountStatus }) {
  const st = a.sync.state
  const label = { 'signed-out': 'Signed out', idle: 'Synced', syncing: 'Syncing…', offline: 'Offline', error: 'Sync error' }[st]
  const tone = st === 'idle' ? 'text-accent border-[rgba(var(--accent-rgb),0.4)]' : st === 'syncing' ? 'text-accent border-[rgba(var(--accent-rgb),0.3)]' : st === 'signed-out' ? 'text-muted border-faint' : 'text-amber border-amber/50'
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[12px] ${tone}`}>
      {st === 'syncing' ? <Loader2 size={12} className="animate-spin" /> : st === 'offline' || st === 'error' ? <CloudOff size={12} /> : <Cloud size={12} />}
      {label}
    </span>
  )
}

export function AccountSection({ s }: { s: S }) {
  const a = useStore((x) => x.account)
  useEffect(() => void load.account(), [])
  if (!a) return <Loader2 className="animate-spin text-muted" />
  return (
    <div>
      <H sub="One JARVIS for your Mac and the website: memories, conversations, tasks, notes, projects, research, notifications and preferences sync to your account. API keys entered once are shared, encrypted, and never shown to a browser.">Account</H>
      {!isWeb() && <AdvancedServer s={s} a={a} />}
      {a.configured && !a.signedIn && <SignedOut />}
      {a.signedIn && a.accountChoice && <AccountChoice a={a} />}
      {a.signedIn && !a.accountChoice && <SignedIn a={a} />}
    </div>
  )
}

/** Only for developers or self-hosting: which account server this Mac uses. Hidden by default. */
const REMOTE: [S['remote']['access'], string, string][] = [
  ['off', 'Off', 'Other devices cannot reach this Mac.'],
  ['view', 'Look only', 'Mac status, calendar, reminders and searching your indexed documents.'],
  ['actions', 'Look and act', 'Also open apps and websites, control music, add reminders and run your saved scripts. You approve each action on the other device.']
]
function OtherDevices() {
  const s = useStore((x) => x.settings)
  if (!s) return null
  return (
    <>
      <Sub>Your other devices</Sub>
      <div data-testid="remote-access">
        <p className="mb-2 text-[12.5px] text-muted">What JARVIS on your iPhone or another browser may do on this Mac while it is on and signed in. It can never use the shell, change files, send messages, place calls or change settings. Everything it does appears in this Mac’s activity log.</p>
        <div className="flex flex-wrap gap-2">
          {REMOTE.map(([id, label]) => <button key={id} aria-pressed={s.remote.access === id} className={`hud-btn ${s.remote.access === id ? 'primary' : ''}`} onClick={() => void updateSettings({ remote: { access: id } })}>{label}</button>)}
        </div>
        <p className="mt-2 text-[12px] text-faint">{REMOTE.find(([id]) => id === s.remote.access)?.[2]}</p>
      </div>
    </>
  )
}

function AdvancedServer({ s, a }: { s: S; a: AccountStatus }) {
  const [open, setOpen] = useState(!!s.account.serverUrl)
  if (!open)
    return (
      <button className="mb-4 text-[12px] text-faint hover:text-muted" onClick={() => setOpen(true)}>
        Advanced…
      </button>
    )
  return <ServerRow s={s} a={a} />
}

export function ServerRow({ s, a }: { s: S; a: AccountStatus }) {
  const [url, setUrl] = useState(s.account.serverUrl)
  const dirty = url.trim() !== s.account.serverUrl
  return (
    <Row label="Account server" hint={`Leave empty to use the built-in server (${a.serverUrl ?? ''}). Changing it requires signing in again.`}>
      <div className="flex gap-2">
        <input className="hud-input data flex-1 text-[13px]" placeholder="https://jarvis.example.com" value={url} disabled={a.signedIn} onChange={(e) => setUrl(e.target.value)} />
        {dirty && !a.signedIn && (
          <button
            className="hud-btn primary"
            onClick={async () => {
              const v = url.trim().replace(/\/$/, '')
              if (v && !/^https:\/\//.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v)) return toast('Use an https:// address (http is only allowed for localhost).', 'error')
              // Only the server address: this also works on the sign-in screen, before anything else is allowed.
              await call('settings.update', { account: { serverUrl: v } }).catch((e) => toast(errText(e), 'error'))
              await load.account()
              toast('Server saved.')
            }}
          >
            Save
          </button>
        )}
      </div>
      {!a.configured && <div className="mt-1 text-[12px] text-muted">Not connected to an account. Everything keeps working on this Mac.</div>}
    </Row>
  )
}

function Field(p: { label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete?: string; onEnter?: () => void }) {
  return (
    <label className="mb-3 block">
      <span className="hud-label mb-1 block">{p.label}</span>
      <input className="hud-input w-full" type={p.type ?? 'text'} autoComplete={p.autoComplete} value={p.value} onChange={(e) => p.onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && p.onEnter?.()} />
    </label>
  )
}

export function SignedOut({ onDone }: { onDone?: () => void }) {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const { busy, run } = useBusy()
  const submit = async () => {
    setMsg(null)
    if (!email.includes('@')) return toast('Enter your email address.', 'error')
    if (mode === 'reset') {
      if (await run('go', () => call('account.resetPassword', email))) setMsg('If that address has an account, a reset link is on its way. Open it on any device to choose a new password.')
      return
    }
    if (mode === 'up' && password.length < 10) return toast('Use at least 10 characters for your password.', 'error')
    if (mode === 'up') {
      await run('go', async () => {
        const r = await call('account.signUp', email, password, name)
        if (r.confirmEmail) setMsg(`Account created. Confirm it with the link sent to ${email}, then sign in.`)
        else onDone?.()
      })
    } else if (await run('go', () => call('account.signIn', email, password))) onDone?.()
    await load.account()
  }
  const tab = (m: typeof mode, label: string) => (
    <button className={`hud-btn ${mode === m ? 'primary' : ''}`} onClick={() => (setMode(m), setMsg(null))}>
      {label}
    </button>
  )
  return (
    <div className="max-w-md">
      <div className="mb-4 flex gap-2">
        {tab('in', 'Sign in')}
        {tab('up', 'Create account')}
        {tab('reset', 'Forgot password')}
      </div>
      {mode === 'up' && <Field label="Name" value={name} onChange={setName} autoComplete="name" />}
      <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" onEnter={submit} />
      {mode !== 'reset' && <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} onEnter={submit} />}
      <button className="hud-btn primary" disabled={!!busy} onClick={submit}>
        {busy && <Loader2 size={13} className="mr-1 inline animate-spin" />}
        {mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}
      </button>
      {msg && <p className="mt-3 text-[13px] text-accent">{msg}</p>}
      {mode === 'in' && !isWeb() && <p className="mt-3 text-[12px] text-muted">Signing in registers this Mac with your account and uploads what is already here, so nothing is lost.</p>}
    </div>
  )
}

export function AccountChoice({ a }: { a: AccountStatus }) {
  const { busy, run } = useBusy()
  return (
    <div className="hud-panel max-w-xl border-amber/40 p-4">
      <div className="mb-2 text-[14px] text-amber">This Mac holds data from another account{a.accountChoice?.previousEmail ? ` (${a.accountChoice.previousEmail})` : ''}.</div>
      <p className="mb-4 text-[13px] text-muted">Choose what happens to it before syncing with {a.email}.</p>
      <div className="flex flex-wrap gap-2">
        <button className="hud-btn primary" disabled={!!busy} onClick={() => run('merge', () => call('account.resolveChoice', 'merge').then(load.account), 'Merged into this account.')}>
          Merge it into {a.email}
        </button>
        <button className="hud-btn danger" disabled={!!busy} onClick={() => run('replace', () => call('account.resolveChoice', 'replace').then(load.account), "Replaced with this account's data. A backup of the old data was kept.")}>
          Replace it (keeps a backup file)
        </button>
        <button className="hud-btn" onClick={() => run('out', () => call('account.signOut').then(load.account))}>
          Cancel and sign out
        </button>
      </div>
    </div>
  )
}

function SignedIn({ a }: { a: AccountStatus }) {
  const { busy, run } = useBusy()
  const [details, setDetails] = useState<AccountDetails | null>(null)
  const [detailsError, setDetailsError] = useState<string | null>(null)
  const refresh = () =>
    call('account.details')
      .then((d) => (setDetails(d), setDetailsError(null)))
      .catch((e) => setDetailsError(errText(e)))
  useEffect(() => void refresh(), [])
  return (
    <div>
      <div className="hud-panel mb-5 flex flex-wrap items-center gap-4 p-4">
        <UserRound className="text-accent" size={28} />
        <div className="min-w-0 flex-1">
          <div className="text-[15px] text-ink">{a.name || a.email}</div>
          <div className="text-[12.5px] text-muted">
            {a.email}
            {a.deviceName && ` · this ${isWeb() ? 'browser' : `Mac (${a.deviceName})`}`}
          </div>
        </div>
        <div className="text-right">
          <SyncChip a={a} />
          <div className="mt-1 text-[12px] text-muted">
            Last sync {when(a.sync.lastSyncAt)}
            {a.sync.pending > 0 && ` · ${a.sync.pending} change${a.sync.pending > 1 ? 's' : ''} waiting`}
          </div>
        </div>
        <div className="flex gap-2">
          {!isWeb() && (
            <button className="hud-btn" disabled={a.sync.state === 'syncing'} onClick={() => run('sync', () => call('account.syncNow').then(load.account))}>
              <RefreshCw size={13} className={`mr-1 inline ${a.sync.state === 'syncing' ? 'animate-spin' : ''}`} />
              Sync now
            </button>
          )}
          <button className="hud-btn" onClick={() => run('out', () => call('account.signOut').then(load.account), isWeb() ? 'Signed out.' : 'Signed out. Everything stays on this Mac.')}>
            <LogOut size={13} className="mr-1 inline" />
            Sign out
          </button>
        </div>
      </div>
      {a.sync.error && <p className="mb-4 text-[13px] text-amber">{a.sync.error}</p>}
      {!isWeb() && (
        <p className="mb-4 text-[12.5px] text-muted">
          API keys: {a.sync.keys === 'synced' ? 'shared with your account (encrypted on the server).' : a.sync.keys === 'error' ? 'could not be synced yet; JARVIS will retry.' : a.sync.keys === 'pending' ? 'a change is waiting to sync.' : 'syncing…'} Microphone, wake word, shortcuts, folders, scripts and tool permissions stay specific to this Mac.
        </p>
      )}

      <Subscription />
      <Profile a={a} />
      <Security a={a} />

      {!isWeb() && <OtherDevices />}
      <Sub>Devices and sessions</Sub>
      {detailsError && <p className="text-[13px] text-amber">{detailsError}</p>}
      {details && (
        <div className="space-y-1.5">
          {details.devices.map((d) => (
            <Line key={d.id} icon={<Laptop size={14} />} title={`${d.name} (Mac)`} sub={`Last seen ${when(d.lastSeenAt)} · added ${when(d.createdAt)}`}>
              <button className="hud-btn danger" disabled={!!busy} onClick={() => run(d.id, () => call('account.revokeDevice', d.id).then(refresh).then(load.account), 'Device removed. It can no longer sync or read your keys.')}>
                Remove
              </button>
            </Line>
          ))}
          {details.sessions.map((x) => (
            <Line key={x.id} icon={<ShieldCheck size={14} />} title={`${describeAgent(x.userAgent)}${x.id === details.sessionId ? ' (this session)' : ''}`} sub={`Active ${when(x.refreshedAt ?? x.createdAt)}${x.ip ? ` · ${x.ip}` : ''}`}>
              {x.id !== details.sessionId && (
                <button className="hud-btn danger" disabled={!!busy} onClick={() => run(x.id, () => call('account.revokeSession', x.id).then(refresh), 'Session signed out.')}>
                  Sign out
                </button>
              )}
            </Line>
          ))}
          {details.sessions.length > 1 && (
            <button className="hud-btn mt-2" disabled={!!busy} onClick={() => run('others', () => call('account.signOutOthers').then((n) => (refresh(), toast(`Signed out ${n} other session${n === 1 ? '' : 's'}.`))))}>
              Sign out everywhere else
            </button>
          )}
          <p className="pt-2 text-[12px] text-muted">
            Synced: {Object.entries(details.counts).filter(([k]) => !['activity', 'setting'].includes(k)).map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`).join(' · ') || 'nothing yet'}
          </p>
        </div>
      )}
      <DeleteAccount />
    </div>
  )
}

const money = (amount: number, currency: string) => (amount === 0 ? 'Free' : new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount))
const limit = (n: number) => (n < 0 ? 'Unlimited' : n.toLocaleString())

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max <= 0 ? 0 : Math.min(100, (used / max) * 100)
  return (
    <div className="min-w-[180px] flex-1">
      <div className="mb-1 flex justify-between text-[12px] text-muted">
        <span>{label}</span>
        <span className="data">
          {used} / {limit(max)}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-white/5">
        <div className={`h-full rounded-full ${pct >= 90 ? 'bg-amber' : 'bg-accent'}`} style={{ width: `${max < 0 ? 4 : pct}%` }} />
      </div>
    </div>
  )
}

export function Subscription() {
  const [b, setB] = useState<BillingStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { busy, run } = useBusy()
  useEffect(() => {
    call('billing.status').then(setB, (e) => setError(errText(e)))
    if (new URLSearchParams(location.search).get('checkout') === 'success') toast('Thank you. Your subscription is being activated; it will appear here within a few seconds.')
  }, [])
  if (error) return <p className="mb-4 text-[13px] text-amber">Subscription: {error}</p>
  if (!b) return <Loader2 className="mb-4 animate-spin text-muted" size={16} />
  const current = b.plans.find((p) => p.id === b.plan)
  return (
    <>
      <Sub>Subscription</Sub>
      <div className="hud-panel mb-4 p-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="font-display text-[15px] tracking-[0.2em] text-accent uppercase">{b.planName}</span>
          <span className="text-[13px] text-muted">{current && money(current.price.amount, current.price.currency)}{current && current.price.amount > 0 && ' / month'}</span>
          {b.status === 'comped' && <span className="rounded-sm border border-accent/40 px-1.5 text-[11px] text-accent">Complimentary</span>}
          {b.status === 'past_due' && <span className="rounded-sm border border-amber/50 px-1.5 text-[11px] text-amber">Payment failed: update your card</span>}
        </div>
        {b.renewsAt && <p className="mt-1 text-[12.5px] text-muted">{b.cancelAtPeriodEnd ? `Ends on ${new Date(b.renewsAt).toLocaleDateString()}; you will not be charged again.` : `Renews on ${new Date(b.renewsAt).toLocaleDateString()}.`}</p>}
        <div className="mt-3 flex flex-wrap gap-4">
          <Meter label="AI messages today (JARVIS-hosted)" used={b.usage.messages} max={b.entitlements.dailyMessages} />
          <Meter label="Research today" used={b.usage.research} max={b.entitlements.dailyResearch} />
        </div>
        <p className="mt-2 text-[11.5px] text-faint">Limits apply when JARVIS uses its own AI key. With your own key (AI Providers) messages are not counted. Allowances reset at midnight UTC.</p>
        {b.managedByStripe && (
          <button className="hud-btn mt-3" disabled={!!busy} onClick={() => run('portal', () => call('billing.portal'))}>
            <CreditCard size={13} className="mr-1 inline" /> Manage billing, cancel or change card
          </button>
        )}
      </div>
      <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {b.plans.map((p) => {
          const isCurrent = p.id === b.plan
          return (
            <div key={p.id} className={`rounded-sm border p-3 ${isCurrent ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft' : 'border-white/10'}`}>
              <div className="text-[14px] text-ink">{p.name.replace('JARVIS ', '')}</div>
              <div className="data text-[13px] text-accent">{money(p.price.amount, p.price.currency)}{p.price.amount > 0 && <span className="text-muted"> /mo</span>}</div>
              <ul className="my-2 space-y-0.5 text-[12px] text-muted">
                {p.highlights.slice(0, 4).map((h) => (
                  <li key={h} className="flex gap-1">
                    <Check size={11} className="mt-0.5 shrink-0 text-accent" />
                    {h}
                  </li>
                ))}
              </ul>
              {isCurrent ? (
                <span className="text-[12px] text-accent">Current plan</span>
              ) : p.id === 'free' ? (
                b.managedByStripe && <button className="hud-btn !py-1 text-[12px]" onClick={() => run('portal', () => call('billing.portal'))}>Cancel paid plan</button>
              ) : (
                <button className="hud-btn primary !py-1 text-[12px]" disabled={!!busy || !b.billing || !p.purchasable} title={!b.billing || !p.purchasable ? 'Subscriptions are not available on this server yet' : undefined} onClick={() => run(p.id, () => call('billing.checkout', p.id as 'plus' | 'pro' | 'ultra'))}>
                  {busy === p.id ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : null}
                  {b.plans.findIndex((x) => x.id === p.id) > b.plans.findIndex((x) => x.id === b.plan) ? 'Upgrade' : 'Switch'}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {!b.billing && <p className="mb-3 text-[12px] text-muted">Paid plans are not enabled on this server yet (no Stripe account is configured).</p>}
      <p className="mb-3 text-[12px] text-muted">Payments are handled by Stripe. You see the exact amount, including any prorated difference, on Stripe's page before anything is charged; JARVIS never sees your card.</p>
      {b.invoices.length > 0 && (
        <div className="mb-2 space-y-1">
          <div className="hud-label">Payment history</div>
          {b.invoices.map((i) => (
            <div key={i.id} className="flex items-center gap-3 text-[13px]">
              <span className="data w-24 text-muted">{new Date(i.date).toLocaleDateString()}</span>
              <span className="flex-1 text-ink/85">{i.number ?? i.id}</span>
              <span className="data">{money(i.total, i.currency)}</span>
              <span className={`text-[12px] ${i.status === 'paid' ? 'text-accent' : 'text-amber'}`}>{i.status}</span>
              {i.url && (
                <a className="text-muted hover:text-accent" href={i.url} target="_blank" rel="noreferrer noopener" title="Open invoice">
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function Line(p: { icon: ReactNode; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-sm border border-white/5 bg-black/20 px-3 py-2">
      <span className="text-accent">{p.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] text-ink">{p.title}</div>
        <div className="text-[12px] text-muted">{p.sub}</div>
      </div>
      {p.children}
    </div>
  )
}

function describeAgent(ua: string | null): string {
  if (!ua) return 'Session'
  if (/JARVIS|Electron/i.test(ua) || /node|undici/i.test(ua)) return 'JARVIS for Mac'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return `${browser}${os ? ` on ${os}` : ''}`
}

function Profile({ a }: { a: AccountStatus }) {
  const [name, setName] = useState(a.name ?? '')
  const [email, setEmail] = useState('')
  const { busy, run } = useBusy()
  return (
    <>
      <Sub>Profile</Sub>
      <Row label="Display name">
        <div className="flex gap-2">
          <input className="hud-input flex-1" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="hud-btn primary" disabled={!!busy || name.trim() === (a.name ?? '')} onClick={() => run('name', () => call('account.updateProfile', name), 'Profile updated.')}>
            Save
          </button>
        </div>
      </Row>
      <Row label="Email address" hint="A confirmation link is sent to the new address.">
        <div className="flex gap-2">
          <input className="hud-input flex-1" type="email" placeholder={a.email ?? ''} value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="hud-btn primary" disabled={!!busy || !email.includes('@')} onClick={() => run('email', () => call('account.changeEmail', email).then(() => setEmail('')), `Check ${email} to confirm the change.`)}>
            Change
          </button>
        </div>
      </Row>
    </>
  )
}

function Security(_: { a: AccountStatus }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const { busy, run } = useBusy()
  const valid = cur && next.length >= 10 && next === again
  return (
    <>
      <Sub>Password</Sub>
      <Row label="Change password" hint="At least 10 characters. Other sessions stay signed in; use “Sign out everywhere else” below if needed.">
        <div className="grid max-w-md gap-2">
          <input className="hud-input" type="password" autoComplete="current-password" placeholder="Current password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <input className="hud-input" type="password" autoComplete="new-password" placeholder="New password" value={next} onChange={(e) => setNext(e.target.value)} />
          <input className="hud-input" type="password" autoComplete="new-password" placeholder="Repeat new password" value={again} onChange={(e) => setAgain(e.target.value)} />
          <button className="hud-btn primary w-fit" disabled={!valid || !!busy} onClick={() => run('pw', () => call('account.changePassword', cur, next).then(() => (setCur(''), setNext(''), setAgain(''))), 'Password changed.')}>
            Change password
          </button>
        </div>
      </Row>
    </>
  )
}

function DeleteAccount() {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const { busy, run } = useBusy()
  return (
    <>
      <Sub>Delete account</Sub>
      {!open ? (
        <button className="hud-btn danger" onClick={() => setOpen(true)}>
          <Trash2 size={13} className="mr-1 inline" />
          Delete my account…
        </button>
      ) : (
        <div className="hud-panel max-w-md border-crimson/40 p-4">
          <p className="mb-3 text-[13px] text-ink/85">
            This permanently deletes your account and everything synced to it: memories, conversations, tasks, notes, projects, research, notifications, settings and stored keys. {isWeb() ? '' : 'This Mac keeps its own local copy.'} It cannot be undone.
          </p>
          <input className="hud-input mb-2 w-full" type="password" autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <input className="hud-input mb-3 w-full" placeholder="Type DELETE to confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <div className="flex gap-2">
            <button className="hud-btn danger" disabled={!password || confirm !== 'DELETE' || !!busy} onClick={() => run('del', () => call('account.deleteAccount', password).then(load.account), 'Your account was deleted.')}>
              Delete permanently
            </button>
            <button className="hud-btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  )
}
