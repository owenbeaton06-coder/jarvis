// Settings → Plugins & Integrations: an integration manager. Every status comes from the main
// process (stored credentials, real API tests); secrets are typed here once and never shown again.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ExternalLink, FileUp, ListChecks, Loader2, Plug, RefreshCw, Search, ShieldCheck, X, Zap } from 'lucide-react'
import type { PluginId, PluginInfo, PluginState } from '@shared/plugins'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

/** Simple recognisable marks drawn here (not the vendors' artwork). */
export function PluginIcon({ id, size = 40 }: { id: PluginId; size?: number }) {
  const s = { width: size, height: size }
  if (id === 'google-calendar')
    return (
      <svg viewBox="0 0 40 40" style={s} aria-hidden>
        <rect x="4" y="6" width="32" height="30" rx="5" fill="#fff" />
        <rect x="4" y="6" width="32" height="9" rx="5" fill="#4285f4" />
        <rect x="4" y="11" width="32" height="4" fill="#4285f4" />
        <text x="20" y="31" textAnchor="middle" fontSize="13" fontWeight="700" fill="#4285f4" fontFamily="-apple-system">31</text>
      </svg>
    )
  if (id === 'gmail')
    return (
      <svg viewBox="0 0 40 40" style={s} aria-hidden>
        <rect x="4" y="9" width="32" height="23" rx="4" fill="#fff" />
        <path d="M4 12 L20 24 L36 12" fill="none" stroke="#ea4335" strokeWidth="4" strokeLinejoin="round" />
        <path d="M4 12 v18" stroke="#4285f4" strokeWidth="4" />
        <path d="M36 12 v18" stroke="#34a853" strokeWidth="4" />
      </svg>
    )
  if (id === 'notion')
    return (
      <svg viewBox="0 0 40 40" style={s} aria-hidden>
        <rect x="6" y="5" width="28" height="30" rx="4" fill="#fff" stroke="#111" strokeWidth="2.5" />
        <path d="M14 28 V13 L26 28 V13" fill="none" stroke="#111" strokeWidth="3" strokeLinejoin="round" />
      </svg>
    )
  if (id === 'canva')
    return (
      <svg viewBox="0 0 40 40" style={s} aria-hidden>
        <defs>
          <linearGradient id="cv" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#00c4cc" />
            <stop offset="1" stopColor="#7d2ae8" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="16" fill="url(#cv)" />
        <path d="M26 15.5 A7.5 7.5 0 1 0 26 24.5" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
    )
  return (
    <span className="flex items-center justify-center rounded-lg bg-[rgba(var(--accent-rgb),0.15)] text-accent" style={s}>
      <ListChecks size={size * 0.55} />
    </span>
  )
}

const STATE: Record<PluginState, { label: string; color: string }> = {
  connected: { label: 'Connected', color: '#3ddc84' },
  disconnected: { label: 'Not connected', color: 'var(--color-faint)' },
  unconfigured: { label: 'Needs setup', color: 'var(--color-amber)' },
  connecting: { label: 'Connecting…', color: 'var(--accent)' },
  error: { label: 'Problem', color: 'var(--color-crimson)' }
}
const Status = ({ s }: { s: PluginState }) => (
  <span className="flex items-center gap-1.5 font-display text-[10px] tracking-[0.14em] uppercase" style={{ color: STATE[s].color }}>
    <span className={`h-2 w-2 rounded-full ${s === 'connecting' ? 'animate-pulse' : ''}`} style={{ background: STATE[s].color, boxShadow: s === 'connected' ? `0 0 8px ${STATE[s].color}` : undefined }} />
    {STATE[s].label}
  </span>
)
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never')

export function PluginsSection() {
  const [list, setList] = useState<PluginInfo[] | null>(null)
  const [open, setOpen] = useState<PluginId | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'connected' | 'not'>('all')
  const load = () => void call('plugins.list').then(setList, (e) => toast(errText(e), 'error'))
  useEffect(load, [open])
  useEffect(() => window.jarvis.on((e) => (e.type === 'google-status' || e.type === 'google-calendar-status') && load()), [])
  const shown = useMemo(() => (list ?? []).filter((p) => (filter === 'all' || (filter === 'connected') === (p.state === 'connected')) && `${p.name} ${p.vendor} ${p.description}`.toLowerCase().includes(q.trim().toLowerCase())), [list, q, filter])
  if (open && list) return <PluginPage id={open} initial={list.find((p) => p.id === open)!} onBack={() => setOpen(null)} />
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <Plug size={18} className="text-accent" />
        <h2 className="font-display text-[15px] tracking-[0.2em] text-ink uppercase">Plugins &amp; Integrations</h2>
      </div>
      <p className="mb-4 text-[13px] text-muted">Connect services JARVIS can use on your behalf. Reading is automatic; sending, creating and changing always ask you first. Credentials stay encrypted on this Mac.</p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-64">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search integrations…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search integrations" />
        </div>
        <div className="flex rounded-sm border border-white/10" role="radiogroup" aria-label="Filter">
          {(
            [
              ['all', 'All'],
              ['connected', 'Connected'],
              ['not', 'Not connected']
            ] as const
          ).map(([id, l]) => (
            <button key={id} role="radio" aria-checked={filter === id} onClick={() => setFilter(id)} className={`px-3 py-1 text-[12px] ${filter === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {l}
            </button>
          ))}
        </div>
        {list && <span className="text-[12px] text-faint">{list.filter((p) => p.state === 'connected').length} of {list.length} connected</span>}
      </div>
      {!list ? (
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <Loader2 size={14} className="animate-spin" /> Checking integrations…
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => (
            <button key={p.id} onClick={() => setOpen(p.id)} className="hud-panel group flex flex-col gap-2 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[rgba(var(--accent-rgb),0.45)] hover:shadow-[0_10px_30px_-18px_rgba(var(--accent-rgb),0.9)]">
              <div className="flex items-center gap-3">
                <PluginIcon id={p.id} />
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] text-ink">{p.name}</div>
                  <div className="text-[11.5px] text-faint">{p.vendor}</div>
                </div>
                <Status s={p.state} />
              </div>
              <p className="line-clamp-2 text-[12.5px] text-muted">{p.description}</p>
              <div className="mt-auto flex items-center justify-between text-[11.5px]">
                <span className="truncate text-faint">{p.account ?? p.message ?? ''}</span>
                <span className="text-accent opacity-0 transition group-hover:opacity-100">Manage →</span>
              </div>
            </button>
          ))}
          {!shown.length && <p className="text-[13px] text-muted">No integrations match.</p>}
        </div>
      )}
    </div>
  )
}

function PluginPage({ id, initial, onBack }: { id: PluginId; initial: PluginInfo; onBack: () => void }) {
  const [p, setP] = useState<PluginInfo>(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [jsonName, setJsonName] = useState<string | null>(null)
  const refresh = () => void call('plugins.get', id).then(setP, () => undefined)
  useEffect(() => {
    refresh()
    const t = setInterval(() => p.state === 'connecting' && refresh(), 1500)
    return () => clearInterval(t)
  }, [p.state])
  const act = async (name: string, f: () => Promise<PluginInfo | void>, ok?: string) => {
    setBusy(name)
    try {
      const r = await f()
      if (r) setP(r)
      if (ok) toast(ok)
    } catch (e) {
      toast(errText(e), 'error')
      refresh()
    } finally {
      setBusy(null)
    }
  }
  const saveSetup = () =>
    act(
      'setup',
      async () => {
        const r = await call('plugins.configure', id, vals)
        setVals({})
        setJsonName(null)
        return r
      },
      id === 'notion' ? 'Notion token verified and saved' : 'Saved'
    )
  const Btn = ({ name, icon, children, onClick, primary, danger, disabled }: { name: string; icon: ReactNode; children: ReactNode; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) => (
    <button className={`hud-btn flex items-center gap-1.5 ${primary ? 'primary' : ''} ${danger ? 'danger' : ''}`} disabled={!!busy || disabled} onClick={onClick}>
      {busy === name ? <Loader2 size={13} className="animate-spin" /> : icon} {children}
    </button>
  )
  return (
    <div className="space-y-4">
      <button className="flex items-center gap-1.5 text-[12.5px] text-muted hover:text-accent" onClick={onBack}>
        <ArrowLeft size={13} /> All integrations
      </button>
      <section className="hud-panel flex flex-wrap items-center gap-4 p-4">
        <PluginIcon id={p.id} size={52} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[20px] text-ink">{p.name}</h2>
            <Status s={p.state} />
          </div>
          <div className="text-[12.5px] text-muted">{p.account ?? p.message ?? p.vendor}</div>
          {p.account && p.message && <div className="text-[12px] text-amber">{p.message}</div>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {p.actions.cancel && (
            <button className="hud-btn flex items-center gap-1.5" onClick={() => void call('plugins.cancel', id).then(refresh)}>
              <X size={13} /> Cancel
            </button>
          )}
          {p.actions.reconnect && (
            <Btn name="connect" icon={<RefreshCw size={13} />} onClick={() => void act('connect', () => call('plugins.connect', id, (p.via as 'mac' | 'api' | 'oauth' | null) ?? undefined), `${p.name} reconnected`)}>
              Reconnect
            </Btn>
          )}
          {p.actions.test && (
            <Btn name="test" icon={<Zap size={13} />} onClick={() => void act('test', () => call('plugins.test', id))}>
              Test connection
            </Btn>
          )}
          {p.actions.sync && (
            <Btn name="sync" icon={<RefreshCw size={13} />} onClick={() => void act('sync', () => call('plugins.sync', id))}>
              Sync now
            </Btn>
          )}
          {p.actions.disconnect && (
            <Btn name="disconnect" icon={<X size={13} />} danger onClick={() => confirm(`Disconnect ${p.name}? JARVIS will forget its sign-in on this Mac.`) && void act('disconnect', () => call('plugins.disconnect', id), `${p.name} disconnected`)}>
              Disconnect
            </Btn>
          )}
        </div>
      </section>
      {busy === 'connect' && <p className="text-[12.5px] text-accent">Finish signing in (in your browser, or approve the macOS prompt); this page updates when it’s done.</p>}

      {p.methods.length > 0 && p.state !== 'connected' && (
        <section className="hud-panel p-4">
          <h3 className="hud-label mb-2">Sign in</h3>
          <div className="grid gap-2 md:grid-cols-2">
            {p.methods
              .filter((m) => m.id !== 'token')
              .map((m) => (
                <div key={m.id} className={`rounded-sm border p-3 ${m.primary ? 'border-[rgba(var(--accent-rgb),0.45)] bg-[rgba(var(--accent-rgb),0.06)]' : 'border-white/10'}`}>
                  <div className="mb-1 text-[14px] text-ink">{m.label}</div>
                  <p className="mb-2 text-[12px] text-muted">{m.description}</p>
                  <button className={`hud-btn flex items-center gap-1.5 ${m.primary ? 'primary' : ''}`} disabled={!m.available || !!busy} onClick={() => void act('connect', () => call('plugins.connect', id, m.id as 'mac' | 'api' | 'oauth'), `${p.name} connected`)}>
                    {busy === 'connect' ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />} {m.available ? (m.id === 'mac' ? 'Use my Mac’s account' : 'Sign in') : 'Not ready'}
                  </button>
                  {m.needs && <p className="mt-1 text-[11.5px] text-amber">{m.needs}</p>}
                </div>
              ))}
          </div>
        </section>
      )}
      {p.state === 'connected' && p.via && <p className="text-[12px] text-muted">Signed in {p.via === 'mac' ? 'through your Mac’s account' : p.via === 'api' ? 'directly with Google' : p.via === 'token' ? 'with an integration token' : `with ${p.vendor}`}.</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="hud-panel p-4">
          <h3 className="hud-label mb-2">Capabilities</h3>
          {p.capabilities.map((c) => (
            <div key={c.id} className="mb-2 text-[13px]">
              <div className="flex items-center gap-2 text-ink">
                {c.label}
                {c.confirm && <span className="rounded-sm border border-amber/40 px-1 text-[10px] text-amber">asks you first</span>}
              </div>
              <div className="text-[12px] text-muted">{c.description}</div>
              <div className="font-mono text-[10.5px] text-faint">{c.tools.join(' · ')}</div>
            </div>
          ))}
        </section>
        <section className="space-y-4">
          <div className="hud-panel p-4">
            <h3 className="hud-label mb-2">Permissions</h3>
            {p.permissions.length ? (
              p.permissions.map((x) => (
                <div key={x.label} className="flex items-center gap-2 text-[13px]">
                  {x.granted ? <Check size={13} className="text-[#3ddc84]" /> : <X size={13} className="text-crimson" />}
                  <span className={x.granted ? 'text-ink' : 'text-muted'}>{x.label}</span>
                  {!x.granted && <span className="text-[11px] text-crimson">not granted</span>}
                </div>
              ))
            ) : (
              <p className="text-[12.5px] text-muted">None yet. Granted when you connect.</p>
            )}
          </div>
          <div className="hud-panel p-4 text-[13px]">
            <h3 className="hud-label mb-2">Synchronisation</h3>
            <p className="text-muted">{p.sync.describe}</p>
            {p.sync.mode === 'mirror' && (
              <div className="mt-1.5 space-y-0.5">
                <div>Last sync: {when(p.sync.lastAt)}</div>
                <div>Last successful: {when(p.sync.lastOkAt)}</div>
                {p.sync.detail && <div className={p.sync.detail.startsWith('Failed') ? 'text-crimson' : 'text-muted'}>{p.sync.detail}</div>}
              </div>
            )}
          </div>
          <div className="hud-panel p-4 text-[13px]">
            <h3 className="hud-label mb-2 flex items-center gap-1.5">
              <ShieldCheck size={13} /> Diagnostics
            </h3>
            {p.lastTest ? (
              <div className={p.lastTest.ok ? 'text-[#3ddc84]' : 'text-crimson'}>
                {p.lastTest.ok ? '✓' : '✗'} {when(p.lastTest.at)}: <span className="text-ink">{p.lastTest.detail}</span>
              </div>
            ) : (
              <p className="text-muted">Not tested yet. “Test connection” makes a real request to {p.vendor}.</p>
            )}
            {p.lastError && (!p.lastTest || p.lastTest.ok) && <div className="mt-1 text-crimson">Last error: {p.lastError}</div>}
          </div>
        </section>
      </div>

      {p.setup && (
        <section className="hud-panel p-4">
          <h3 className="hud-label mb-2">{p.id === 'gmail' || p.id === 'google-calendar' ? 'One-time registration (only for “Sign in with Google directly”)' : p.state === 'connected' ? 'Configuration' : 'One-time registration'}</h3>
          <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-[13px] text-muted">
            {p.setup.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {p.setup.links.map((l) => (
              <button key={l.url} className="flex items-center gap-1 rounded-sm border border-white/12 px-2 py-0.5 text-[12px] text-accent hover:border-[rgba(var(--accent-rgb),0.5)]" onClick={() => void call('app.openExternal', l.url)}>
                {l.label} <ExternalLink size={11} />
              </button>
            ))}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {p.setup.fields.map((f) =>
              f.id === 'json' ? (
                <label key={f.id} className="flex flex-col gap-1 text-[12px] text-muted">
                  {f.label}
                  <span className="hud-btn flex w-fit cursor-pointer items-center gap-1.5">
                    <FileUp size={13} /> {jsonName ?? 'Choose client_secret….json'}
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        setJsonName(file.name)
                        setVals((v) => ({ ...v, json: '' }))
                        const text = await file.text()
                        setVals((v) => ({ ...v, json: text }))
                      }}
                    />
                  </span>
                  {f.hint && <span className="text-[11px] text-faint">{f.hint}</span>}
                </label>
              ) : (
                <label key={f.id} className="flex flex-col gap-1 text-[12px] text-muted">
                  {f.label}
                  <input
                    className="hud-input data"
                    type={f.secret ? 'password' : 'text'}
                    autoComplete="off"
                    placeholder={f.secret && f.stored ? '•••• stored — paste to replace' : f.placeholder}
                    value={vals[f.id] ?? (f.secret ? '' : (f.value ?? ''))}
                    onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))}
                  />
                </label>
              )
            )}
          </div>
          <div className="mt-3 flex gap-2">
            <Btn name="setup" icon={<Check size={13} />} primary disabled={!Object.values(vals).some((v) => v.trim())} onClick={() => void saveSetup()}>
              {id === 'notion' ? 'Verify and save' : 'Save'}
            </Btn>
          </div>
        </section>
      )}
    </div>
  )
}
