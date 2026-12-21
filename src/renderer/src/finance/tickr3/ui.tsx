// TICKR 3.0 interface primitives: dense panels, stats, deltas, freshness tags, score bars, and SVG charts
// (price with moving-average overlays and a hover readout, a correlation heatmap, bars, sparklines).
// Series colours come from the validated finance palette (SERIES); text always uses text inks.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Loader2 } from 'lucide-react'
import type { Candle, DataStamp } from '@shared/finance/market'
import { format } from '@shared/finance/money'
import { errText } from '../../lib/rpc'
import { toast } from '../../state/store'
import { SERIES } from '../charts'

export const money = (minor: number | null | undefined, ccy = 'CAD') => (minor === null || minor === undefined ? '—' : format({ minor, currency: ccy }))
export const px = (v: number | null | undefined, ccy = '') => (v === null || v === undefined ? '—' : `${v.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 })}${ccy ? ` ${ccy}` : ''}`)
/** A fraction as a signed percentage. */
export const pct = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
export const share = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(d)}%`)
export const big = (n: number | null | undefined) => (n === null || n === undefined ? '—' : Math.abs(n) >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : Math.abs(n) >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n.toLocaleString('en-CA'))
export const ago = (iso: string | null | undefined) => {
  if (!iso) return 'never'
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`
}

export async function act<T>(f: () => Promise<T>, ok?: string): Promise<T | null> {
  try {
    const r = await f()
    if (ok) toast(ok, 'info')
    return r
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

/** Load data; resolves to data, a clear error, or loading — never a stuck spinner. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void; set: (t: T) => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    setLoading(true)
    setError(null)
    fn().then(
      (d) => live && (setData(d), setLoading(false)),
      (e) => live && (setError(errText(e)), setLoading(false))
    )
    return () => {
      live = false
    }
  }, [...deps, n])
  return { data, error, loading, reload: useCallback(() => setN((x) => x + 1), []), set: setData }
}

export function Panel({ title, kicker, right, children, testid, className = '' }: { title: string; kicker?: string; right?: ReactNode; children: ReactNode; testid?: string; className?: string }) {
  return (
    <section data-testid={testid} className={`relative border-t border-white/[0.08] bg-[linear-gradient(180deg,rgba(120,170,255,0.035),transparent_120px)] px-3.5 pt-2.5 pb-3 ${className}`}>
      <div className="pointer-events-none absolute inset-x-0 -top-px h-px bg-[linear-gradient(90deg,transparent,rgba(120,190,255,0.35),transparent)]" />
      <header className="mb-2 flex items-baseline gap-2">
        <h3 className="text-[10.5px] font-medium tracking-[0.16em] text-[#a9c8ec] uppercase">{title}</h3>
        {kicker && <span className="truncate text-[10.5px] text-faint">{kicker}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">{right}</div>
      </header>
      {children}
    </section>
  )
}

export function Stat({ label, value, sub, testid, large }: { label: string; value: ReactNode; sub?: ReactNode; testid?: string; large?: boolean }) {
  return (
    <div data-testid={testid} className="min-w-0">
      <div className="text-[10px] tracking-[0.12em] text-faint uppercase">{label}</div>
      <div className={`tabular-nums text-ink ${large ? 'font-display text-[26px] leading-tight' : 'text-[17px] leading-snug'}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  )
}

/** A signed change with an arrow; colour is secondary to the sign. */
export function Delta({ v, d = 2, className = '' }: { v: number | null | undefined; d?: number; className?: string }) {
  if (v === null || v === undefined || !Number.isFinite(v)) return <span className={`text-faint ${className}`}>—</span>
  return (
    <span className={`inline-flex items-center gap-0.5 tabular-nums ${v > 0 ? 'text-ok' : v < 0 ? 'text-crimson' : 'text-muted'} ${className}`}>
      {v > 0 ? <ArrowUpRight size={12} aria-hidden /> : v < 0 ? <ArrowDownRight size={12} aria-hidden /> : null}
      {pct(v, d)}
    </span>
  )
}

/** Where a number came from and how current it is — as text, never colour alone. */
export function Fresh({ s }: { s: DataStamp | null | undefined }) {
  if (!s) return <span className="rounded-sm border border-amber/40 px-1 text-[9.5px] tracking-wide text-amber uppercase">Unavailable</span>
  const manual = !['Twelve Data', 'Alpha Vantage', 'Yahoo Finance', 'none'].includes(s.source)
  const label = manual ? 'Manual' : { realtime: 'Real-time', delayed: 'Delayed', eod: 'End of day', stale: 'Stale', unavailable: 'Unavailable' }[s.freshness]
  const tone = s.freshness === 'realtime' ? 'text-ok border-ok/30' : s.freshness === 'stale' || s.freshness === 'unavailable' ? 'text-amber border-amber/40' : 'text-muted border-white/15'
  return (
    <span className={`inline-flex items-center rounded-sm border px-1 py-px text-[9.5px] tracking-wide whitespace-nowrap uppercase ${tone}`} title={`${s.source}${s.asOf ? ` · ${new Date(s.asOf).toLocaleString()}` : ''}${s.note ? ` · ${s.note}` : ''}`}>
      {label} · {s.source === 'Yahoo Finance' ? 'Yahoo' : s.source}
      {s.asOf ? ` · ${new Date(s.asOf).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
    </span>
  )
}

export const Muted = ({ children }: { children: ReactNode }) => <p className="text-[12px] text-muted">{children}</p>
export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <p className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
    <Loader2 size={12} className="animate-spin" /> {label}
  </p>
)
export const ErrorNote = ({ text, retry }: { text: string; retry?: () => void }) => (
  <p className="flex items-start gap-1.5 text-[12px] text-amber" role="alert">
    <AlertTriangle size={12} className="mt-0.5 shrink-0" /> <span>{text}</span>
    {retry && (
      <button className="ml-1 text-accent underline-offset-2 hover:underline" onClick={retry}>
        Retry
      </button>
    )}
  </p>
)

export function Btn({ children, onClick, busy, primary, testid, title, disabled }: { children: ReactNode; onClick: () => void; busy?: boolean; primary?: boolean; testid?: string; title?: string; disabled?: boolean }) {
  return (
    <button type="button" data-testid={testid} title={title} disabled={busy || disabled} onClick={onClick} className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[11.5px] transition disabled:opacity-50 ${primary ? 'bg-[#1f8fff]/20 text-[#bfe0ff] ring-1 ring-[#1f8fff]/40 hover:bg-[#1f8fff]/30' : 'text-muted ring-1 ring-white/10 hover:bg-white/[0.05] hover:text-ink'}`}>
      {busy && <Loader2 size={11} className="animate-spin" />}
      {children}
    </button>
  )
}

const ASSESS_TONE: Record<string, string> = { Strong: 'text-ok', Favourable: 'text-[#8fe3c0]', Mixed: 'text-[#cfd8e3]', Weak: 'text-amber', Poor: 'text-crimson' }
export function Assessment({ label, confidence }: { label: string | null | undefined; confidence?: string | null }) {
  if (!label) return <span className="text-[11px] text-faint">not analysed</span>
  return (
    <span className="inline-flex items-baseline gap-1 text-[11.5px]">
      <span className={ASSESS_TONE[label] ?? 'text-muted'}>{label}</span>
      {confidence && confidence !== '—' && <span className="text-[10px] text-faint">· {confidence} confidence</span>}
    </span>
  )
}

/** 0–100 score bar with its number (null = not available). */
export function ScoreBar({ score, width = 90 }: { score: number | null; width?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="relative h-1.5 overflow-hidden rounded-full bg-white/[0.07]" style={{ width }} aria-hidden>
        {score !== null && <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${score}%`, background: score >= 60 ? '#00a888' : score >= 45 ? '#7d8a99' : '#e76624' }} />}
        <span className="absolute inset-y-0 left-1/2 w-px bg-white/25" />
      </span>
      <span className="w-6 text-right text-[11px] text-ink tabular-nums">{score ?? '—'}</span>
    </span>
  )
}

export function Spark({ values, width = 80, height = 22 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <span className="text-[10px] text-faint">—</span>
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - 2 - ((v - lo) / (hi - lo || 1)) * (height - 4)}`).join(' ')
  const up = values[values.length - 1] >= values[0]
  return (
    <svg width={width} height={height} aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? '#00a888' : '#e76624'} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  )
}

/** Horizontal bars with labels and values in text. */
export function Bars({ rows, fmt = (v) => share(v, 1), max }: { rows: { label: string; value: number }[]; fmt?: (v: number) => string; max?: number }) {
  const m = max ?? Math.max(...rows.map((r) => Math.abs(r.value)), 1e-9)
  return (
    <div className="space-y-1">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_3.6rem] items-center gap-2 text-[11.5px]">
          <span className="truncate text-muted" title={r.label}>
            {r.label}
          </span>
          <span className="relative h-2 rounded-sm bg-white/[0.04]">
            <span className="absolute inset-y-0 left-0 rounded-sm" style={{ width: `${(Math.abs(r.value) / m) * 100}%`, background: r.value >= 0 ? SERIES[0] : SERIES[1] }} />
          </span>
          <span className="text-right text-ink tabular-nums">{fmt(r.value)}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * Price chart: close line with optional 50/200-day averages, hover crosshair with the values, a legend,
 * and a table view. One y-axis (all series are prices).
 */
export function PriceChart({ bars, overlays, height = 260, currency = '' }: { bars: Candle[]; overlays?: { label: string; values: (number | null)[] }[]; height?: number; currency?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const W = 760
  const H = height
  const pad = { l: 8, r: 58, t: 10, b: 22 }
  const series = useMemo(() => [{ label: 'Close', color: SERIES[0], values: bars.map((b) => b.close as number | null), width: 2 }, ...(overlays ?? []).map((o, i) => ({ label: o.label, color: SERIES[i + 1] ?? '#8a96a8', values: o.values, width: 1.25 }))], [bars, overlays])
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  if (bars.length < 2 || !all.length) return <Muted>Not enough price history to chart.</Muted>
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const padY = (hi - lo) * 0.06 || hi * 0.02 || 1
  const y0 = lo - padY
  const y1 = hi + padY
  const sx = (i: number) => pad.l + (i / (bars.length - 1)) * (W - pad.l - pad.r)
  const sy = (v: number) => H - pad.b - ((v - y0) / (y1 - y0)) * (H - pad.t - pad.b)
  const path = (vals: (number | null)[]) => vals.reduce((d, v, i) => (v === null ? d : `${d}${d && vals[i - 1] !== null && i > 0 ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`), '')
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => y0 + k * (y1 - y0))
  const xt = [0, Math.floor(bars.length / 3), Math.floor((2 * bars.length) / 3), bars.length - 1]
  const onMove = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    setHover(Math.max(0, Math.min(bars.length - 1, Math.round(((x - pad.l) / (W - pad.l - pad.r)) * (bars.length - 1)))))
  }
  const first = bars[0].close
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3 text-[10.5px] text-muted">
        {series.length > 1 &&
          series.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1">
              <span className="inline-block h-[2px] w-3" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        <span className="ml-auto">
          {hover !== null ? (
            <span className="text-ink tabular-nums">
              {bars[hover].t.slice(0, 10)} · {series.map((s) => `${s.label} ${s.values[hover] === null ? '—' : px(s.values[hover])}`).join(' · ')} · {pct(bars[hover].close / first - 1)} from start
            </span>
          ) : (
            <button className="text-faint hover:text-ink" onClick={() => setTable((t) => !t)}>
              {table ? 'Chart' : 'Table'}
            </button>
          )}
        </span>
      </div>
      {table ? (
        <div className="max-h-[260px] overflow-auto text-[11px]">
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-[#0a1220] text-faint">
              <tr>
                <th className="text-left font-normal">Date</th>
                {series.map((s) => (
                  <th key={s.label} className="text-right font-normal">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...bars.keys()].reverse().map((i) => (
                <tr key={bars[i].t} className="border-t border-white/5">
                  <td>{bars[i].t.slice(0, 10)}</td>
                  {series.map((s) => (
                    <td key={s.label} className="text-right">
                      {px(s.values[i])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Price chart, ${bars[0].t.slice(0, 10)} to ${bars[bars.length - 1].t.slice(0, 10)}, from ${px(first)} to ${px(bars[bars.length - 1].close)} ${currency}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <defs>
            <linearGradient id="pc-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={SERIES[0]} stopOpacity="0.22" />
              <stop offset="100%" stopColor={SERIES[0]} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="rgba(255,255,255,0.05)" />
              <text x={W - pad.r + 6} y={sy(t) + 3} fontSize="10" fill="rgba(200,215,235,0.55)">
                {px(t)}
              </text>
            </g>
          ))}
          {xt.map((i) => (
            <text key={i} x={sx(i)} y={H - 6} fontSize="10" fill="rgba(200,215,235,0.5)" textAnchor={i === 0 ? 'start' : i === bars.length - 1 ? 'end' : 'middle'}>
              {bars[i].t.slice(0, 10)}
            </text>
          ))}
          <path d={`${path(series[0].values)}L${sx(bars.length - 1)},${H - pad.b}L${sx(0)},${H - pad.b}Z`} fill="url(#pc-fill)" />
          {series.map((s) => (
            <path key={s.label} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {hover !== null && (
            <g>
              <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={H - pad.b} stroke="rgba(255,255,255,0.25)" strokeDasharray="2 3" />
              <circle cx={sx(hover)} cy={sy(bars[hover].close)} r={4} fill={SERIES[0]} stroke="#0a1220" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
    </div>
  )
}

/** Two or more series indexed to 100 at the start (one axis), with a hover readout and legend. */
export function IndexedChart({ series, height = 200 }: { series: { label: string; points: { date: string; value: number }[] }[]; height?: number }) {
  const [hover, setHover] = useState<string | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const ok = series.filter((s) => s.points.length >= 2)
  if (!ok.length) return <Muted>Not enough history yet.</Muted>
  const norm = ok.map((s) => ({ ...s, pts: s.points.map((p) => ({ date: p.date.slice(0, 10), v: (p.value / s.points[0].value) * 100 })) }))
  const dates = [...new Set(norm.flatMap((s) => s.pts.map((p) => p.date)))].sort()
  const W = 760
  const H = height
  const pad = { l: 8, r: 46, t: 10, b: 20 }
  const vals = norm.flatMap((s) => s.pts.map((p) => p.v))
  const lo = Math.min(...vals, 100)
  const hi = Math.max(...vals, 100)
  const sx = (d: string) => pad.l + (dates.indexOf(d) / Math.max(1, dates.length - 1)) * (W - pad.l - pad.r)
  const sy = (v: number) => H - pad.b - ((v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b)
  const at = (s: (typeof norm)[number], d: string) => [...s.pts].reverse().find((p) => p.date <= d)?.v ?? null
  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-3 text-[10.5px] text-muted">
        {norm.map((s, i) => (
          <span key={s.label} className="inline-flex items-center gap-1">
            <span className="inline-block h-[2px] w-3" style={{ background: SERIES[i] }} />
            {s.label}
            {hover && <span className="text-ink tabular-nums">{at(s, hover)?.toFixed(1) ?? '—'}</span>}
          </span>
        ))}
        <span className="ml-auto text-faint">{hover ?? 'Indexed to 100 at the start'}</span>
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Indexed comparison: ${norm.map((s) => `${s.label} ${s.pts[s.pts.length - 1].v.toFixed(1)}`).join(', ')}`}
        onMouseMove={(e) => {
          const r = ref.current!.getBoundingClientRect()
          const k = Math.round(((((e.clientX - r.left) / r.width) * W - pad.l) / (W - pad.l - pad.r)) * (dates.length - 1))
          setHover(dates[Math.max(0, Math.min(dates.length - 1, k))])
        }}
        onMouseLeave={() => setHover(null)}
      >
        <line x1={pad.l} x2={W - pad.r} y1={sy(100)} y2={sy(100)} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
        <text x={W - pad.r + 5} y={sy(100) + 3} fontSize="10" fill="rgba(200,215,235,0.55)">
          100
        </text>
        <text x={W - pad.r + 5} y={sy(hi) + 8} fontSize="10" fill="rgba(200,215,235,0.55)">
          {hi.toFixed(0)}
        </text>
        <text x={W - pad.r + 5} y={sy(lo)} fontSize="10" fill="rgba(200,215,235,0.55)">
          {lo.toFixed(0)}
        </text>
        {norm.map((s, i) => (
          <path key={s.label} d={s.pts.map((p, k) => `${k ? 'L' : 'M'}${sx(p.date).toFixed(1)},${sy(p.v).toFixed(1)}`).join('')} fill="none" stroke={SERIES[i]} strokeWidth={i ? 1.5 : 2} />
        ))}
        {hover && <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={H - pad.b} stroke="rgba(255,255,255,0.25)" strokeDasharray="2 3" />}
        <text x={pad.l} y={H - 5} fontSize="10" fill="rgba(200,215,235,0.5)">
          {dates[0]}
        </text>
        <text x={W - pad.r} y={H - 5} fontSize="10" fill="rgba(200,215,235,0.5)" textAnchor="end">
          {dates[dates.length - 1]}
        </text>
      </svg>
    </div>
  )
}

/** Correlation matrix: diverging (orange = move together, blue = opposite, grey = unrelated), values printed. */
export function Heatmap({ labels, matrix }: { labels: string[]; matrix: (number | null)[][] }) {
  const color = (v: number | null) => {
    if (v === null) return 'rgba(255,255,255,0.03)'
    const a = Math.min(1, Math.abs(v))
    return v >= 0 ? `rgba(231,102,36,${0.12 + a * 0.6})` : `rgba(51,140,237,${0.12 + a * 0.6})`
  }
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-[2px] text-[10.5px] tabular-nums" aria-label="Correlation of daily returns">
        <thead>
          <tr>
            <th />
            {labels.map((l) => (
              <th key={l} className="px-1 font-normal text-muted">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((r, i) => (
            <tr key={r}>
              <th className="pr-1 text-right font-normal text-muted">{r}</th>
              {matrix[i].map((v, j) => (
                <td key={j} className="h-7 w-11 rounded-[3px] text-center text-ink" style={{ background: color(v) }} title={`${r} vs ${labels[j]}: ${v === null ? 'not enough data' : v.toFixed(2)}`}>
                  {v === null ? '—' : v.toFixed(2)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Grouped yearly columns (e.g. revenue and net income) with values printed on hover and in a legend. */
export function YearBars({ years, series }: { years: string[]; series: { label: string; values: (number | null)[] }[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const vals = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  if (!vals.length) return <Muted>No statement data.</Muted>
  const hi = Math.max(...vals, 0)
  const lo = Math.min(...vals, 0)
  const W = 420
  const H = 150
  const pad = { t: 8, b: 18 }
  const sy = (v: number) => pad.t + ((hi - v) / (hi - lo || 1)) * (H - pad.t - pad.b)
  const gw = W / years.length
  const bw = Math.min(26, (gw - 10) / series.length - 2)
  return (
    <div>
      <div className="mb-1 flex flex-wrap gap-3 text-[10.5px] text-muted">
        {series.map((s, i) => (
          <span key={s.label} className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-[2px]" style={{ background: SERIES[i] }} />
            {s.label}
            {hover !== null && <span className="text-ink tabular-nums">{big(s.values[hover])}</span>}
          </span>
        ))}
        <span className="ml-auto text-faint">{hover !== null ? years[hover] : ''}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[520px]" role="img" aria-label={series.map((s) => `${s.label}: ${s.values.map((v, i) => `${years[i]} ${big(v)}`).join(', ')}`).join('; ')}>
        <line x1={0} x2={W} y1={sy(0)} y2={sy(0)} stroke="rgba(255,255,255,0.15)" />
        {years.map((y, i) => (
          <g key={y} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={i * gw} y={0} width={gw} height={H} fill="transparent" />
            {series.map((s, k) => {
              const v = s.values[i]
              if (v === null) return null
              const x = i * gw + (gw - series.length * (bw + 2)) / 2 + k * (bw + 2)
              const top = Math.min(sy(v), sy(0))
              return <rect key={s.label} x={x} y={top} width={bw} height={Math.max(1, Math.abs(sy(v) - sy(0)))} rx={3} fill={SERIES[k]} opacity={hover === null || hover === i ? 1 : 0.45} />
            })}
            <text x={i * gw + gw / 2} y={H - 4} fontSize="10" textAnchor="middle" fill="rgba(200,215,235,0.55)">
              {y.slice(0, 4)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}

export const TONE: Record<string, string> = { good: 'text-ok', bad: 'text-crimson', warn: 'text-amber', neutral: 'text-ink' }
