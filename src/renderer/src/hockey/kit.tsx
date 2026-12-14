// Hockey Intelligence — shared interface kit: data hook, panels, table cells, and branding components.
// Images (logos, headshots, league marks) load only through the local image cache (jarvis-media://hockey)
// and fall back to a labelled monogram — never a substitute logo. Flags are system emoji from ISO codes.
import { useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { assetSrc, countryName, flag } from '@shared/hockeyLeagues'
import { call, errText } from '../lib/rpc'

export type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export const when = (iso: unknown) =>
  iso
    ? new Date(String(iso)).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : '—'
export const day = (iso: unknown) => (iso ? new Date(String(iso)).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '—')
export const time = (iso: unknown) => (iso ? new Date(String(iso)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—')
export const pctf = (v: unknown, d = 1) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(d)}%`)
export const f2 = (v: unknown, d = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d))
export const toi = (sec: unknown) => (sec ? `${Math.floor(Number(sec) / 60)}:${String(Math.round(Number(sec) % 60)).padStart(2, '0')}` : '—')
export const ht = (inch: unknown) => (inch ? `${Math.floor(Number(inch) / 12)}'${Number(inch) % 12}"` : '—')

export function useHk<T = R>(method: string, args: unknown[] = [], deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void; loading: boolean } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = () => {
    setLoading(true)
    void (call as (m: string, ...a: unknown[]) => Promise<T>)(method, ...args)
      .then(
        (d) => (setData(d), setError(null)),
        (e) => setError(errText(e))
      )
      .finally(() => setLoading(false))
  }
  useEffect(() => {
    reload()
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'hockey' && reload())
    return off
  }, deps)
  return { data, error, reload, loading }
}
export const hk = (method: string, ...args: unknown[]) => (call as (m: string, ...a: unknown[]) => Promise<R>)(method, ...args)

export const Panel = ({ title, right, children, testid, className = '' }: { title: ReactNode; right?: ReactNode; children: ReactNode; testid?: string; className?: string }) => (
  <section className={`rounded-md border border-white/[0.07] bg-[linear-gradient(165deg,rgba(14,26,42,0.75),rgba(5,10,18,0.6))] p-3.5 ${className}`} data-testid={testid}>
    <div className="mb-2.5 flex items-center gap-2">
      <h3 className="font-display text-[10.5px] tracking-[0.2em] text-[#8fd3ff] uppercase">{title}</h3>
      <div className="ml-auto flex items-center gap-1.5 text-[10.5px] text-faint">{right}</div>
    </div>
    {children}
  </section>
)
export const Label = ({ kind }: { kind: 'stat' | 'external' | 'jarvis' | 'ai' | 'model' }) => (
  <span
    className={`rounded-sm border px-1.5 py-px text-[9px] tracking-wider uppercase ${kind === 'stat' ? 'border-[#4dffb8]/40 text-[#4dffb8]' : kind === 'external' ? 'border-amber/40 text-amber' : kind === 'model' ? 'border-[#8fd3ff]/40 text-[#8fd3ff]' : 'border-[#b49cff]/50 text-[#cbb8ff]'}`}
  >
    {kind === 'stat' ? 'Statistics' : kind === 'external' ? 'External opinion' : kind === 'ai' ? 'AI-written' : kind === 'model' ? 'Model' : 'JARVIS projection'}
  </span>
)
export const Btn = ({
  children,
  onClick,
  busy,
  primary,
  testid,
  disabled,
  title
}: {
  children: ReactNode
  onClick: () => void
  busy?: boolean
  primary?: boolean
  testid?: string
  disabled?: boolean
  title?: string
}) => (
  <button className={`hud-btn inline-flex items-center gap-1.5 !text-[11px] ${primary ? 'primary' : ''}`} onClick={onClick} disabled={busy || disabled} data-testid={testid} title={title}>
    {busy && <Loader2 size={11} className="animate-spin" />}
    {children}
  </button>
)
export const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) => <th className={`px-1.5 pb-1 font-normal first:pl-0 last:pr-0 ${right ? 'text-right' : 'text-left'}`}>{children}</th>
export const Td = ({ children, right, className = '', colSpan }: { children?: ReactNode; right?: boolean; className?: string; colSpan?: number }) => (
  <td colSpan={colSpan} className={`px-1.5 py-1 first:pl-0 last:pr-0 ${right ? 'text-right tabular-nums' : ''} ${className}`}>
    {children}
  </td>
)
export const Empty = ({ children, testid }: { children: ReactNode; testid?: string }) => (
  <div className="rounded-sm border border-dashed border-white/10 px-3 py-4 text-center text-[12px] text-faint" data-testid={testid}>
    {children}
  </div>
)
export const Spin = () => <Loader2 className="animate-spin text-accent" size={18} />

// ---------------------------------------------------------------- branding
const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase()

/**
 * A team or league mark at a fixed square size (object-contain keeps the aspect ratio). Without an image,
 * or when it fails to load, a monogram badge with the name in its tooltip — clearly not a logo.
 */
export function Logo({ src, name, size = 20, className = '', testid }: { src?: string | null; name: string; size?: number; className?: string; testid?: string }) {
  const url = assetSrc(src)
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  const box = { width: size, height: size }
  if (url && !failed)
    return (
      <img src={url} alt="" aria-hidden title={name} style={box} className={`shrink-0 object-contain ${className}`} onError={() => setFailed(true)} data-testid={testid ?? 'hk-logo'} data-name={name} loading="lazy" />
    )
  return (
    <span
      style={{ ...box, fontSize: Math.max(7, Math.round(size * 0.36)) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-sm border border-white/15 bg-white/[0.04] font-display tracking-wider text-muted ${className}`}
      title={`${name} (no licensed logo available)`}
      aria-hidden
      data-testid="hk-logo-fallback"
      data-name={name}
    >
      {initials(name).slice(0, size >= 28 ? 3 : 2)}
    </span>
  )
}

/** A player headshot (rounded), or a silhouette with initials when there is none. */
export function Headshot({ src, name, size = 40, className = '' }: { src?: string | null; name: string; size?: number; className?: string }) {
  const url = assetSrc(src)
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  const box = { width: size, height: size }
  if (url && !failed)
    return (
      <img
        src={url}
        alt=""
        aria-hidden
        title={name}
        style={box}
        className={`shrink-0 rounded-md bg-gradient-to-b from-white/[0.08] to-white/[0.02] object-cover object-top ${className}`}
        onError={() => setFailed(true)}
        data-testid="hk-headshot"
        loading="lazy"
      />
    )
  return (
    <span
      style={{ ...box, fontSize: Math.round(size * 0.32) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-md bg-gradient-to-b from-white/[0.08] to-white/[0.02] text-faint ${className}`}
      title={`${name} (no photo)`}
      aria-hidden
      data-testid="hk-headshot-fallback"
    >
      {initials(name).slice(0, 2)}
    </span>
  )
}

export function Flag({ code, withName = false, className = '' }: { code?: string | null; withName?: boolean; className?: string }) {
  if (!code) return null
  const codes = String(code).split(',')
  const name = codes.map((c) => countryName(c) ?? c).join(' / ')
  return (
    <span className={`inline-flex items-center gap-1 ${className}`} title={name}>
      {codes.map((c) => (
        <span key={c} aria-hidden>
          {flag(c) || '🏳'}
        </span>
      ))}
      {withName && <span>{name}</span>}
    </span>
  )
}

export const Pill = ({ children, tone = 'muted', testid }: { children: ReactNode; tone?: 'muted' | 'good' | 'warn' | 'bad' | 'accent' | 'violet'; testid?: string }) => (
  <span
    data-testid={testid}
    className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-[10px] ${tone === 'good' ? 'border-[#4dffb8]/35 text-[#4dffb8]' : tone === 'warn' ? 'border-amber/40 text-amber' : tone === 'bad' ? 'border-crimson/40 text-crimson' : tone === 'accent' ? 'border-[#8fd3ff]/40 text-[#8fd3ff]' : tone === 'violet' ? 'border-[#b49cff]/45 text-[#cbb8ff]' : 'border-white/12 text-muted'}`}
  >
    {children}
  </span>
)

export const Stat = ({ label, value, sub, big = false }: { label: string; value: ReactNode; sub?: ReactNode; big?: boolean }) => (
  <div className="rounded-md border border-white/[0.07] bg-black/25 px-3 py-1.5 text-center">
    <div className="text-[9.5px] tracking-wider text-faint uppercase">{label}</div>
    <div className={`font-display text-ink tabular-nums ${big ? 'text-[24px]' : 'text-[18px]'}`}>{value ?? '—'}</div>
    {sub && <div className="text-[9.5px] text-faint">{sub}</div>}
  </div>
)

/** Tabs (underlined), used across the centre. */
export function Tabs<T extends string>({ tabs, value, onChange, testid }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (t: T) => void; testid?: string }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-white/[0.07]" role="tablist" data-testid={testid}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-2.5 py-1.5 text-[11.5px] ${value === t.id ? 'border-[#8fd3ff] text-[#bfe6ff]' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** A horizontal bar for a value in [0, max] (accessible: the number is printed beside it). */
export const Bar = ({ value, max, tone = '#8fd3ff' }: { value: number; max: number; tone?: string }) => (
  <span className="inline-block h-1.5 w-20 rounded-full bg-white/[0.06] align-middle">
    <span className="block h-1.5 rounded-full" style={{ width: `${Math.max(2, Math.min(100, (value / Math.max(max, 1e-9)) * 100))}%`, background: tone }} />
  </span>
)
