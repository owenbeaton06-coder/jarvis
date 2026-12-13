// TickR identity and company branding: the TickR mark, company logos (from the market-data provider,
// cached; a lettered badge only when a company has no logo), exchange and country identifiers, the live
// market-session indicator and the SIMULATED label used everywhere paper trading appears.
import { useEffect, useState, type ReactNode } from 'react'
import { call } from '../../lib/rpc'

/** The TickR mark: a rising candle inside a ring. */
export function TickRMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id="tkr-g" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#1fb5ff" />
          <stop offset="1" stopColor="#4dffb8" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="14.5" fill="none" stroke="url(#tkr-g)" strokeWidth="1.6" opacity="0.9" />
      <path d="M7 21 L12.5 15.5 L16.5 18.5 L24.5 10" fill="none" stroke="url(#tkr-g)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20.5 10 H24.5 V14" fill="none" stroke="#4dffb8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function TickRWordmark({ sub }: { sub?: string }) {
  return (
    <div className="flex items-center gap-2">
      <TickRMark size={26} />
      <div className="leading-none">
        <div className="font-display text-[15px] tracking-[0.3em] text-ink">
          TICK<span className="text-[#4dffb8]">R</span>
        </div>
        {sub && <div className="mt-1 text-[9.5px] tracking-[0.18em] text-faint uppercase">{sub}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- company logos
const cache = new Map<string, string | null>()
const waiting = new Map<string, Set<() => void>>()
let queue: { symbol: string; exchange: string }[] = []
let timer: ReturnType<typeof setTimeout> | null = null
const key = (s: string, e: string) => `${s.toUpperCase()}:${e}`

/** Batch requests from every logo on screen into one call (the main process caches them for 30 days). */
function request(symbol: string, exchange: string, done: () => void): void {
  const k = key(symbol, exchange)
  if (cache.has(k)) return done()
  const w = waiting.get(k) ?? new Set()
  w.add(done)
  waiting.set(k, w)
  if (!queue.some((q) => key(q.symbol, q.exchange) === k)) queue.push({ symbol, exchange })
  if (timer) return
  timer = setTimeout(() => {
    const batch = queue.splice(0, 40)
    timer = null
    void call('tickr.logos', batch)
      .then((r) => {
        for (const b of batch) {
          const k2 = key(b.symbol, b.exchange)
          if (k2 in r) cache.set(k2, r[k2])
          for (const f of waiting.get(k2) ?? []) f()
          waiting.delete(k2)
        }
      })
      .catch(() => undefined)
  }, 60)
}

const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 11)

/** A company's logo; without one, a lettered badge (never an emoji). */
export function CompanyLogo({ symbol, exchange = '', size = 22, name }: { symbol: string; exchange?: string; size?: number; name?: string }) {
  const k = key(symbol, exchange)
  const [, setTick] = useState(0)
  useEffect(() => request(symbol, exchange, () => setTick((t) => t + 1)), [k])
  const src = cache.get(k)
  const r = Math.round(size * 0.22)
  if (src)
    return (
      <span className="inline-flex shrink-0 items-center justify-center overflow-hidden bg-white" style={{ width: size, height: size, borderRadius: r }} title={name ?? symbol}>
        <img src={src} alt={`${name ?? symbol} logo`} className="h-full w-full object-contain p-[2px]" draggable={false} />
      </span>
    )
  const h = hueOf(symbol)
  return (
    <span className="inline-flex shrink-0 items-center justify-center font-display" style={{ width: size, height: size, borderRadius: r, fontSize: size * 0.36, color: `hsl(${h} 85% 82%)`, background: `linear-gradient(145deg, hsl(${h} 55% 26%), hsl(${h} 50% 14%))`, boxShadow: `inset 0 0 0 1px hsl(${h} 60% 45% / 0.5)` }} title={`${name ?? symbol} (no logo available)`} aria-label={`${symbol} badge`}>
      {symbol.replace(/[^A-Z0-9]/gi, '').slice(0, symbol.length > 3 ? 2 : 3).toUpperCase()}
    </span>
  )
}

const COUNTRY: Record<string, string> = { US: 'US', NYSE: 'US', NASDAQ: 'US', 'NYSE ARCA': 'US', AMEX: 'US', BATS: 'US', TSX: 'CA', TSXV: 'CA', NEO: 'CA', CSE: 'CA', LSE: 'GB', XETR: 'DE', EURONEXT: 'FR', HKEX: 'HK', TSE: 'JP', ASX: 'AU' }
/** A country flag from its ISO code (regional-indicator letters). */
export const flag = (cc: string | null | undefined) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '')
export function ExchangeTag({ exchange, country }: { exchange: string; country?: string | null }) {
  const cc = country ?? COUNTRY[exchange.toUpperCase()] ?? (exchange ? null : 'US')
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-white/10 px-1 py-px text-[9.5px] tracking-wide text-muted uppercase" title={`${exchange || 'US listing'}${cc ? ` · ${cc}` : ''}`}>
      {cc && <span aria-hidden>{flag(cc)}</span>}
      {exchange || 'US'}
    </span>
  )
}

/** Logo + ticker + name, the row identity used across TickR. */
export function Ticker({ symbol, exchange = '', name, onClick, size = 24, right }: { symbol: string; exchange?: string; name?: string; onClick?: () => void; size?: number; right?: ReactNode }) {
  const body = (
    <>
      <CompanyLogo symbol={symbol} exchange={exchange} size={size} name={name} />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5">
          <span className="font-display text-[12.5px] tracking-wide text-ink">{symbol}</span>
          <ExchangeTag exchange={exchange} />
        </span>
        {name && <span className="block truncate text-[11px] text-muted">{name}</span>}
      </span>
      {right}
    </>
  )
  return onClick ? (
    <button onClick={onClick} className="flex w-full min-w-0 items-center gap-2 rounded-sm text-left hover:bg-white/[0.03]">
      {body}
    </button>
  ) : (
    <span className="flex min-w-0 items-center gap-2">{body}</span>
  )
}

/** Live market session: a pulsing dot while open (motion stops with reduced-motion). */
export function SessionPulse({ open, label }: { open: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px]" title={label}>
      <span className="relative inline-flex h-2 w-2">
        {open && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4dffb8] opacity-60 motion-reduce:animate-none" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${open ? 'bg-[#4dffb8]' : 'bg-white/25'}`} />
      </span>
      <span className={open ? 'text-[#4dffb8]' : 'text-faint'}>{label}</span>
    </span>
  )
}

/** Shown on every paper-trading surface. */
export function SimBadge({ className = '' }: { className?: string }) {
  return <span className={`inline-flex items-center rounded-sm border border-[#b49cff]/50 bg-[#b49cff]/10 px-1.5 py-px font-display text-[8.5px] tracking-[0.18em] text-[#cbb8ff] uppercase ${className}`}>Simulated</span>
}
