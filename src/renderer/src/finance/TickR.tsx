// TICKR — market intelligence inside Financial Intelligence. Search any listed stock, open a company
// (price, history, fundamentals and statements as far as the user's Twelve Data plan allows), see an
// explainable assessment, portfolio intelligence on the same holdings as Investments, the watchlist,
// company news and alerts. Every figure shows where it came from and how fresh it is; what the plan or
// provider does not supply is shown as unavailable with the reason. JARVIS never trades.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, BookOpen, Compass, Eye, EyeOff, FileUp, FlaskConical, GitBranch, KeyRound, Loader2, Newspaper, Pencil, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, Undo2, Wallet , Gauge } from 'lucide-react'
import { AlertsCentre, BriefCentre, Dashboard, DataHealth, ManualTrade } from './tickr/Desk'
import type { AlertSettings, Candle, CompanyView, DataStamp, HistoryRange, ListingIssue, MarketStatus, NewsItem, PortfolioIntel, Recommendation, SearchHit, Section, Trade } from '@shared/finance/market'
import { CLASSIFICATION_LABEL, REC_DISCLAIMER } from '@shared/finance/market'
import type { FinAccount, FinHolding } from '@shared/finance/types'
import { format, parseMicro } from '@shared/finance/money'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { BarList, LineChart, SERIES } from './charts'
import { CompanyLogo, SessionPulse, SimBadge, Ticker, TickRWordmark } from './tickr/brand'
import { PaperLab, ReliabilityCentre, StrategyPerformance, TradingJournal } from './tickr/PaperLab'
import { SIMULATED } from '@shared/finance/paper'

type Sub = 'overview' | 'discovery' | 'watchlists' | 'research' | 'recommendations' | 'investments' | 'lab' | 'journal' | 'reliability' | 'strategies' | 'news' | 'alerts' | 'setup' | 'dashboard' | 'brief' | 'alerts'
const NAV: { id: Sub; label: string; icon: ReactNode; group: 'market' | 'lab' }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <Gauge size={13} />, group: 'market' },
  { id: 'brief', label: 'AI Briefing', icon: <Sparkles size={13} />, group: 'market' },
  { id: 'alerts', label: 'Alerts Centre', icon: <Bell size={13} />, group: 'market' },
  { id: 'overview', label: 'Market Overview', icon: <Activity size={13} />, group: 'market' },
  { id: 'discovery', label: 'Stock Discovery', icon: <Compass size={13} />, group: 'market' },
  { id: 'watchlists', label: 'Watchlists', icon: <Eye size={13} />, group: 'market' },
  { id: 'research', label: 'AI Research', icon: <Sparkles size={13} />, group: 'market' },
  { id: 'recommendations', label: 'Recommendations', icon: <BarChart3 size={13} />, group: 'market' },
  { id: 'investments', label: 'Portfolio', icon: <Wallet size={13} />, group: 'market' },
  { id: 'lab', label: 'Paper Trading Lab', icon: <FlaskConical size={13} />, group: 'lab' },
  { id: 'journal', label: 'Trading Journal', icon: <BookOpen size={13} />, group: 'lab' },
  { id: 'reliability', label: 'Reliability Centre', icon: <ShieldCheck size={13} />, group: 'lab' },
  { id: 'strategies', label: 'Strategy Performance', icon: <GitBranch size={13} />, group: 'lab' }
]
const INVESTMENT_KINDS = ['investment', 'tfsa', 'rrsp', 'fhsa', 'resp']
const money = (minor: number | null, ccy = 'CAD') => (minor === null ? '—' : format({ minor, currency: ccy }))
const price = (v: number | null, ccy = '') => (v === null ? '—' : `${v.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}${ccy ? ` ${ccy}` : ''}`)
const pct = (v: number | null, d = 2) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
const big = (n: number | null) => (n === null ? '—' : Math.abs(n) >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : Math.abs(n) >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n.toLocaleString('en-CA'))
const act = async <T,>(f: () => Promise<T>, ok?: string): Promise<T | null> => {
  try {
    const r = await f()
    if (ok) toast(ok, 'info')
    return r
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export const Card = ({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) => (
  <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5">
    <div className="mb-2 flex items-center gap-2">
      <h3 className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">{title}</h3>
      <div className="ml-auto">{right}</div>
    </div>
    {children}
  </section>
)

/** Freshness as a text label (never colour alone). */
export function Fresh({ s }: { s: DataStamp }) {
  const manual = s.source !== 'Twelve Data' && s.source !== 'none' && s.freshness !== 'stale'
  const label = manual ? 'Manual' : { realtime: 'Real-time', delayed: 'Delayed', eod: 'End of day', stale: 'Stale', unavailable: 'Unavailable' }[s.freshness]
  const tone = s.freshness === 'realtime' ? 'text-ok border-ok/30' : s.freshness === 'stale' || s.freshness === 'unavailable' ? 'text-amber border-amber/40' : 'text-muted border-white/15'
  return (
    <span className={`inline-flex items-center rounded-sm border px-1.5 py-px text-[10px] tracking-wide uppercase ${tone}`} title={`${s.source}${s.asOf ? ` · ${new Date(s.asOf).toLocaleString()}` : ''}${s.note ? ` · ${s.note}` : ''}`}>
      {label}
    </span>
  )
}

/** Gain/loss with sign and arrow (colour is secondary). */
const Delta = ({ v, text }: { v: number | null; text: string }) =>
  v === null ? (
    <span className="text-faint">—</span>
  ) : (
    <span className={`inline-flex items-center gap-0.5 ${v > 0 ? 'text-ok' : v < 0 ? 'text-crimson' : 'text-muted'}`}>
      {v > 0 ? <ArrowUpRight size={12} aria-hidden /> : v < 0 ? <ArrowDownRight size={12} aria-hidden /> : null}
      {text}
    </span>
  )

const Na = ({ u }: { u: { message: string } }) => <p className="text-[12.5px] text-muted">{u.message}</p>

export function TickR({ tick }: { tick: number }) {
  const focus = useStore((s) => s.tickrFocus)
  const [sub, setSub] = useState<Sub>('dashboard')
  const [status, setStatus] = useState<MarketStatus | null>(null)
  const [open, setOpen] = useState<{ symbol: string; exchange: string } | null>(null)
  const [decision, setDecision] = useState<string | null>(null)
  const [invTab, setInvTab] = useState<'portfolio' | 'news'>('portfolio')
  const [sess, setSess] = useState<{ us: { open: boolean; reason: string }; tsx: { open: boolean; reason: string } } | null>(null)
  useEffect(() => void call('tickr.status').then(setStatus), [tick])
  useEffect(() => void call('paper.overview').then((o) => setSess({ us: o.session, tsx: o.tsx }), () => undefined), [tick, sub])
  useEffect(() => {
    if (!focus) return
    setOpen(focus)
    setSub('research')
    useStore.setState({ tickrFocus: null })
  }, [focus])
  useEffect(() => {
    if (status && !status.configured && sub !== 'setup' && !['lab', 'journal', 'reliability', 'strategies'].includes(sub)) setSub('setup')
  }, [status?.configured])
  const openCompany = (symbol: string, exchange: string) => {
    setOpen({ symbol, exchange })
    setSub('research')
  }
  const openDecision = (id: string) => {
    setDecision(id)
    setSub('journal')
  }
  const lab = ['lab', 'journal', 'reliability', 'strategies'].includes(sub)
  return (
    <div className="tickr -m-5 flex min-h-[calc(100%+2.5rem)] bg-[radial-gradient(ellipse_at_top,rgba(20,60,110,0.18),transparent_60%)]" data-testid="tickr">
      <aside className="flex w-[200px] shrink-0 flex-col border-r border-white/[0.06] bg-black/20 px-2 py-3">
        <div className="mb-3 px-2">
          <TickRWordmark sub="Market intelligence" />
        </div>
        <nav aria-label="TickR" className="space-y-0.5">
          {NAV.map((n, i) => (
            <div key={n.id}>
              {n.id === 'lab' && <div className="mx-2 mt-3 mb-1.5 flex items-center gap-1.5 border-t border-white/[0.06] pt-2.5 text-[9px] tracking-[0.2em] text-[#cbb8ff]/80 uppercase">Simulation</div>}
              <button onClick={() => setSub(n.id)} aria-current={sub === n.id ? 'page' : undefined} className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] transition ${sub === n.id ? (n.group === 'lab' ? 'bg-[#b49cff]/12 text-[#d9ccff]' : 'bg-[#1fb5ff]/12 text-[#9fd8ff]') : 'text-muted hover:bg-white/[0.04] hover:text-ink'}`}>
                {n.icon}
                {n.label}
              </button>
            </div>
          ))}
        </nav>
        <div className="mt-auto space-y-1.5 px-2 pt-4">
          {sess && (
            <div className="flex flex-col gap-1">
              <SessionPulse open={sess.us.open} label={sess.us.open ? 'US open' : `US: ${sess.us.reason}`} />
              <SessionPulse open={sess.tsx.open} label={sess.tsx.open ? 'TSX open' : `TSX: ${sess.tsx.reason}`} />
            </div>
          )}
          <button onClick={() => setSub('setup')} className={`flex items-center gap-1.5 text-[11px] ${sub === 'setup' ? 'text-[#9fd8ff]' : 'text-faint hover:text-ink'}`}>
            <KeyRound size={11} /> Settings & data health
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1 space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-[12px] tracking-[0.24em] text-ink uppercase">{NAV.find((n) => n.id === sub)?.label ?? (sub === 'setup' ? 'Settings & Data Health' : '')}</h2>
          {lab && <SimBadge />}
          {status && (
            <span className="ml-auto text-[10.5px] text-faint">
              {status.configured
                ? [status.twelveData ? `Twelve Data · ${status.plan ?? 'unknown'} plan · ${status.usedToday}${status.dailyLimit ? `/${status.dailyLimit}` : ''} credits today` : null, status.canadianSource === 'Alpha Vantage' ? `Canada: Alpha Vantage ${status.alphaVantage.usedToday}/${status.alphaVantage.dailyLimit}` : null, status.lastRefresh ? `prices ${new Date(status.lastRefresh).toLocaleTimeString()}` : null].filter(Boolean).join(' · ')
                : 'No market data source connected'}
            </span>
          )}
        </div>
        {status?.lastError && !lab && <p className="flex items-center gap-1.5 text-[12px] text-amber">{status.lastError}</p>}
        {sub === 'setup' ? (
          <DataHealth tick={tick} status={status}>
            <Setup status={status} onChange={setStatus} />
          </DataHealth>
        ) : sub === 'dashboard' ? (
          <Dashboard tick={tick} status={status} onOpen={openCompany} go={(to) => setSub(to === 'health' ? 'setup' : to)} />
        ) : sub === 'brief' ? (
          <BriefCentre tick={tick} />
        ) : sub === 'alerts' ? (
          <AlertsCentre tick={tick}>
            <Alerts />
          </AlertsCentre>
        ) : sub === 'overview' ? (
          <MarketOverview tick={tick} onOpen={openCompany} go={setSub} openDecision={openDecision} />
        ) : sub === 'discovery' ? (
          <Discover tick={tick} onOpen={openCompany} status={status} />
        ) : sub === 'watchlists' ? (
          <Watchlists tick={tick} onOpen={openCompany} />
        ) : sub === 'research' ? (
          <Market open={open} setOpen={setOpen} status={status} />
        ) : sub === 'recommendations' ? (
          <Assessments tick={tick} onOpen={openCompany} />
        ) : sub === 'investments' ? (
          <div className="space-y-3">
            <nav className="flex gap-1" aria-label="Investments">
              {(['portfolio', 'news'] as const).map((t) => (
                <button key={t} onClick={() => setInvTab(t)} aria-pressed={invTab === t} className={`rounded-sm px-2 py-0.5 text-[11.5px] capitalize ${invTab === t ? 'bg-[#1fb5ff]/12 text-[#9fd8ff]' : 'text-muted hover:text-ink'}`}>
                  {t}
                </button>
              ))}
            </nav>
            <p className="text-[11.5px] text-faint">Your real holdings from Financial Intelligence → Investments (one ledger, one source of truth). Completely separate from the simulated Paper Trading Lab.</p>
            {invTab === 'portfolio' ? <PortfolioView tick={tick} onOpen={openCompany} /> : <NewsView tick={tick} status={status} />}
          </div>
        ) : sub === 'lab' ? (
          <div className="space-y-3">
            <ManualTrade onDone={() => undefined} />
            <PaperLab openDecision={openDecision} />
          </div>
        ) : sub === 'journal' ? (
          <TradingJournal focus={decision} setFocus={setDecision} />
        ) : sub === 'reliability' ? (
          <ReliabilityCentre />
        ) : (
          <StrategyPerformance />
        )}
        <p className="text-[10.5px] text-faint">{lab ? `${SIMULATED}. Simulated results are not a guide to real investing.` : REC_DISCLAIMER}</p>
      </div>
    </div>
  )
}

// ---------------- market overview ----------------

const BENCHMARKS: { symbol: string; name: string }[] = [
  { symbol: 'SPY', name: 'S&P 500 (SPY)' },
  { symbol: 'QQQ', name: 'Nasdaq-100 (QQQ)' },
  { symbol: 'DIA', name: 'Dow Jones (DIA)' },
  { symbol: 'IWM', name: 'Russell 2000 (IWM)' }
]

function MarketOverview({ tick, onOpen, go, openDecision }: { tick: number; onOpen: (s: string, e: string) => void; go: (s: Sub) => void; openDecision: (id: string) => void }) {
  const [quotes, setQuotes] = useState<Record<string, import('@shared/finance/market').MarketQuote | { error: string }>>({})
  const [watch, setWatch] = useState<{ symbol: string; exchange: string; name: string }[]>([])
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [intel, setIntel] = useState<PortfolioIntel | null>(null)
  const [lab, setLab] = useState<import('@shared/finance/paper').PaperOverview | null>(null)
  useEffect(() => {
    void call('tickr.watchlist').then(setWatch, () => undefined)
    void call('tickr.recommendations').then(setRecs, () => undefined)
    void call('tickr.intel').then(setIntel, () => undefined)
    void call('paper.overview').then(setLab, () => undefined)
    // Benchmarks one at a time (each is a market-data credit; quotes are cached for a minute).
    void (async () => {
      for (const b of BENCHMARKS) {
        const r = await call('tickr.quote', b.symbol, '').then((q) => q, (e) => ({ error: errText(e) }))
        setQuotes((x) => ({ ...x, [b.symbol]: r }))
      }
    })()
  }, [tick])
  const movers = [...(intel?.holdings ?? [])].filter((h) => h.dayChangePct !== null).sort((a, b) => Math.abs(b.dayChangePct!) - Math.abs(a.dayChangePct!)).slice(0, 6)
  const buyWatch = recs.filter((r) => r.classification === 'buy-watch').slice(0, 5)
  const sellReview = recs.filter((r) => r.classification === 'sell-review').slice(0, 5)
  return (
    <div className="space-y-3" data-testid="tickr-overview">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {BENCHMARKS.map((b) => {
          const q = quotes[b.symbol]
          const ok = q && !('error' in q)
          return (
            <button key={b.symbol} onClick={() => onOpen(b.symbol, '')} className="group rounded-md border border-white/[0.07] bg-[linear-gradient(160deg,rgba(18,30,48,0.7),rgba(6,12,22,0.6))] p-3 text-left transition hover:border-[#1fb5ff]/40">
              <div className="flex items-center gap-2">
                <CompanyLogo symbol={b.symbol} size={20} />
                <span className="text-[11px] text-muted">{b.name}</span>
                {ok && <span className="ml-auto"><Fresh s={(q as import('@shared/finance/market').MarketQuote).stamp} /></span>}
              </div>
              {!q ? (
                <div className="mt-2 h-6 w-24 animate-pulse rounded-sm bg-white/5" />
              ) : ok ? (
                <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                  <span className="font-display text-[20px] text-ink">{price((q as import('@shared/finance/market').MarketQuote).price)}</span>
                  <Delta v={(q as import('@shared/finance/market').MarketQuote).changePct} text={pct((q as import('@shared/finance/market').MarketQuote).changePct)} />
                </div>
              ) : (
                <div className="mt-1.5 text-[11px] text-amber">{(q as { error: string }).error}</div>
              )}
            </button>
          )
        })}
      </div>
      <div className="grid gap-3 xl:grid-cols-3">
        <Card title="Your holdings — biggest moves today" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('investments')}>Portfolio</button>}>
          {movers.length ? (
            movers.map((h) => (
              <div key={h.id} className="flex items-center gap-2 border-t border-white/5 py-1 first:border-0">
                <Ticker symbol={h.symbol} exchange={h.exchange} name={h.name} size={22} onClick={() => onOpen(h.symbol, h.exchange)} right={<Delta v={h.dayChangePct} text={pct(h.dayChangePct)} />} />
              </div>
            ))
          ) : (
            <p className="text-[12px] text-muted">No daily changes yet for your holdings.</p>
          )}
        </Card>
        <Card title="Watchlist" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('watchlists')}>All</button>}>
          {watch.length ? (
            watch.slice(0, 8).map((w) => {
              const r = recs.find((x) => x.symbol === w.symbol && x.exchange === w.exchange)
              return (
                <div key={`${w.symbol}:${w.exchange}`} className="border-t border-white/5 py-1 first:border-0">
                  <Ticker symbol={w.symbol} exchange={w.exchange} name={w.name} size={22} onClick={() => onOpen(w.symbol, w.exchange)} right={r ? <span className={`rounded-sm border px-1.5 text-[10px] ${CLASS_TONE[r.classification]}`}>{CLASSIFICATION_LABEL[r.classification]}</span> : undefined} />
                </div>
              )
            })
          ) : (
            <p className="text-[12px] text-muted">Nothing on your watchlist yet. Find companies in Stock Discovery.</p>
          )}
        </Card>
        <Card title="Paper Trading Lab" right={<button className="text-[11px] text-[#cbb8ff] hover:underline" onClick={() => go('lab')}>Open lab</button>}>
          {lab ? (
            <div className="space-y-1.5 text-[12px]">
              <div className="flex items-baseline gap-2">
                <span className="font-display text-[20px] tabular-nums text-ink">${(lab.state.equityMicro / 1e6).toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
                <Delta v={lab.state.totalReturn} text={pct(lab.state.totalReturn)} />
                <SimBadge />
              </div>
              <div className="text-muted">
                {lab.state.positions.length} open position(s) · strategy {lab.strategy.name} v{lab.strategy.version}
              </div>
              {lab.state.positions.slice(0, 4).map((p) => (
                <div key={p.symbol} className="flex items-center gap-2">
                  <CompanyLogo symbol={p.symbol} exchange={p.exchange} size={16} />
                  <button className="text-ink hover:text-accent" onClick={() => p.decisionId && openDecision(p.decisionId)}>
                    {p.symbol}
                  </button>
                  <span className={`ml-auto tabular-nums ${p.unrealizedMicro >= 0 ? 'text-ok' : 'text-crimson'}`}>{pct(p.costMicro ? p.unrealizedMicro / p.costMicro : null)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-muted">Loading…</p>
          )}
        </Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Buy watch" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('recommendations')}>All assessments</button>}>
          {buyWatch.length ? buyWatch.map((r) => <div key={r.symbol} className="border-t border-white/5 py-1 first:border-0"><Ticker symbol={r.symbol} exchange={r.exchange} name={r.reasons[0] ?? r.name} size={22} onClick={() => onOpen(r.symbol, r.exchange)} right={<span className="text-[11px] tabular-nums text-ok">+{r.score}</span>} /></div>) : <p className="text-[12px] text-muted">No BUY WATCH assessments right now.</p>}
        </Card>
        <Card title="Sell review">
          {sellReview.length ? sellReview.map((r) => <div key={r.symbol} className="border-t border-white/5 py-1 first:border-0"><Ticker symbol={r.symbol} exchange={r.exchange} name={r.reasons[0] ?? r.name} size={22} onClick={() => onOpen(r.symbol, r.exchange)} right={<span className="text-[11px] tabular-nums text-crimson">{r.score}</span>} /></div>) : <p className="text-[12px] text-muted">Nothing flagged for review.</p>}
        </Card>
      </div>
    </div>
  )
}

function Watchlists({ tick, onOpen }: { tick: number; onOpen: (s: string, e: string) => void }) {
  const [watch, setWatch] = useState<{ symbol: string; exchange: string; name: string; currency: string | null; addedAt: string }[] | null>(null)
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [own, setOwn] = useState(0)
  useEffect(() => {
    void call('tickr.watchlist').then(setWatch)
    void call('tickr.recommendations').then(setRecs)
  }, [tick, own])
  if (!watch) return null
  return (
    <Card title={`Watchlist (${watch.length})`}>
      {!watch.length && <p className="text-[12.5px] text-muted">Open a company (Stock Discovery or AI Research) and press Watch to follow it here. The Paper Trading Lab also scans your watchlist.</p>}
      <div className="grid gap-1.5 md:grid-cols-2">
        {watch.map((w) => {
          const r = recs.find((x) => x.symbol === w.symbol && x.exchange === w.exchange)
          return (
            <div key={`${w.symbol}:${w.exchange}`} className="flex items-center gap-2 rounded-sm border border-white/[0.06] px-2 py-1.5">
              <Ticker symbol={w.symbol} exchange={w.exchange} name={w.name} onClick={() => onOpen(w.symbol, w.exchange)} right={r ? <span className={`rounded-sm border px-1.5 text-[10px] ${CLASS_TONE[r.classification]}`}>{CLASSIFICATION_LABEL[r.classification]} {r.score > 0 ? '+' : ''}{r.score}</span> : <span className="text-[10.5px] text-faint">not assessed</span>} />
              <button className="text-muted hover:text-crimson" title="Remove from watchlist" aria-label={`Remove ${w.symbol}`} onClick={() => void act(() => call('tickr.unwatch', w.symbol, w.exchange)).then(() => setOwn((x) => x + 1))}>
                <EyeOff size={12} />
              </button>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

// ---------------- data source ----------------

function KeyCard({ title, secret, configured, intro, verify, onChange, footer }: { title: string; secret: 'twelvedata' | 'alphavantage'; configured: boolean; intro: string; verify: () => Promise<MarketStatus>; onChange: (s: MarketStatus) => void; footer?: ReactNode }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Card title={title}>
      <p className="mb-2 text-[12.5px] text-muted">{intro}</p>
      <div className="flex gap-1.5">
        <input className="hud-input min-w-0 flex-1" type="password" placeholder={configured ? 'A key is saved — paste a new one to replace it' : 'Paste your API key'} value={key} onChange={(e) => setKey(e.target.value)} aria-label={title} />
        <button
          className="hud-btn primary flex items-center gap-1"
          disabled={!key.trim() || busy}
          onClick={async () => {
            setBusy(true)
            await act(() => call('secrets.set', secret, key.trim()))
            setKey('')
            const s = await act(() => verify(), 'Key saved and checked.')
            if (s) onChange(s)
            else void call('tickr.status').then(onChange)
            setBusy(false)
          }}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} Save & verify
        </button>
      </div>
      {configured && (
        <div className="mt-2 flex gap-2">
          <button className="hud-btn" disabled={busy} onClick={async () => (await act(() => verify(), 'Checked.')) && void call('tickr.status').then(onChange)}>
            Re-check
          </button>
          <button className="text-[12px] text-muted hover:text-crimson" onClick={async () => (await act(() => call('secrets.clear', secret), 'Key removed.')) && void call('tickr.status').then(onChange)}>
            Remove key
          </button>
        </div>
      )}
      {footer}
    </Card>
  )
}

function Setup({ status, onChange }: { status: MarketStatus | null; onChange: (s: MarketStatus) => void }) {
  const c = status?.coverage
  const row = (label: string, ok: boolean | string) => (
    <li className="flex justify-between gap-3 border-t border-white/5 py-1">
      <span className="text-ink/90">{label}</span>
      <span className={ok === true || ok === 'realtime' ? 'text-ok' : ok === 'eod' ? 'text-muted' : 'text-faint'}>{ok === true ? 'Included' : ok === 'eod' ? 'End of day' : ok === 'realtime' ? 'Real-time' : 'Not on this plan'}</span>
    </li>
  )
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <KeyCard
        title="Twelve Data API key"
        secret="twelvedata"
        configured={!!status?.twelveData}
        intro="TickR uses Twelve Data, a licensed market data provider. A free key (twelvedata.com) gives real-time US stocks and ETFs (800 requests a day), plus search and charts. Canadian (TSX) prices need its Grow plan — or a free Alpha Vantage key below; fundamentals and statements need Pro. Stored in your Keychain and never shown again."
        verify={() => call('tickr.connect')}
        onChange={onChange}
      />
      <KeyCard
        title="Alpha Vantage key — Canadian prices"
        secret="alphavantage"
        configured={!!status?.alphaVantage.configured}
        intro="Free from alphavantage.co (claim a key in seconds). Used only for TSX/TSXV holdings when your Twelve Data plan has no Canadian data: end-of-day prices, 25 requests a day, cached so a daily refresh fits easily. Stored in your Keychain."
        verify={() => call('tickr.connectAlphaVantage')}
        onChange={onChange}
        footer={
          status?.alphaVantage.configured ? (
            <p className={`mt-2 text-[12px] ${status.alphaVantage.tsx === 'verified' ? 'text-ok' : status.alphaVantage.tsx === 'refused' ? 'text-amber' : 'text-muted'}`}>
              {status.alphaVantage.tsx === 'verified' ? '✓ ' : status.alphaVantage.tsx === 'refused' ? '! ' : ''}
              {status.alphaVantage.message ?? 'Not checked yet.'} · {status.alphaVantage.usedToday}/{status.alphaVantage.dailyLimit} requests today
            </p>
          ) : null
        }
      />
      <Card title={`What your plan includes${status?.plan ? ` (${status.plan})` : ''}`}>
        {c ? (
          <ul className="text-[12.5px]">
            {row('US stocks & ETFs (prices, history, search)', status?.twelveData ? 'realtime' : false)}
            {row(`Canadian stocks (TSX, TSXV)${status?.canadianSource ? ` — via ${status.canadianSource}` : ''}`, c.canadianStocks)}
            {row('Company profile, sector', c.profile)}
            {row('Fundamentals: market cap, P/E, margins, dividend yield, debt', c.fundamentals)}
            {row('Earnings history', c.earnings)}
            {row('Financial statements', c.income)}
            {row('Analyst ratings & price targets', c.analysts)}
            {row('Company news (via Tavily, if its key is set)', status?.news === 'tavily')}
          </ul>
        ) : (
          <Loader2 size={14} className="animate-spin text-accent" />
        )}
        <p className="mt-2 text-[11px] text-faint">Prices refresh every 15 minutes while US/Canadian markets are open, plus once after the close. No brokerage is connected: holdings come from what you enter, record or import.</p>
      </Card>
    </div>
  )
}

// ---------------- market & company ----------------

function Market({ open, setOpen, status }: { open: { symbol: string; exchange: string } | null; setOpen: (o: { symbol: string; exchange: string } | null) => void; status: MarketStatus | null }) {
  return (
    <div className="space-y-3">
      <SymbolSearch onPick={(h) => setOpen({ symbol: h.symbol, exchange: h.exchange })} disabled={!status?.twelveData} />
      {open ? <Company key={`${open.symbol}:${open.exchange}`} symbol={open.symbol} exchange={open.exchange} canadianOk={status?.coverage.canadianStocks !== 'no'} /> : !status?.twelveData ? <p className="text-[12.5px] text-muted">Search and company research need a Twelve Data key (Data source). Your Canadian holdings are priced from Alpha Vantage; open them from Portfolio.</p> : <p className="text-[12.5px] text-muted">Search for a company or ticker (US, Canadian and other exchanges), or open one from your portfolio.</p>}
    </div>
  )
}

function SymbolSearch({ onPick, disabled }: { onPick: (h: SearchHit) => void; disabled?: boolean }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (!q.trim()) return
    setBusy(true)
    setHits(await act(() => call('tickr.search', q.trim())))
    setBusy(false)
  }
  return (
    <div>
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <input className="hud-input min-w-0 flex-1" placeholder="Company or ticker — e.g. Shopify, RY, XEQT, NVDA" value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} aria-label="Search stocks" />
        <button className="hud-btn flex items-center gap-1" disabled={disabled || busy || !q.trim()}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />} Search
        </button>
      </form>
      {hits && (
        <div className="mt-1.5 max-h-64 overflow-y-auto rounded-sm border border-white/8 scroll-thin">
          {!hits.length && <p className="p-2 text-[12.5px] text-muted">No matches.</p>}
          {hits.map((h) => (
            <button key={`${h.symbol}:${h.exchange}`} className="flex w-full items-center gap-2 border-b border-white/5 px-2 py-1.5 text-left text-[12.5px] last:border-0 hover:bg-white/5" onClick={() => (onPick(h), setHits(null))}>
              <CompanyLogo symbol={h.symbol} exchange={h.exchange} size={20} name={h.name} />
              <span className="w-16 shrink-0 font-medium text-ink">{h.symbol}</span>
              <span className="min-w-0 flex-1 truncate text-ink/85">{h.name}</span>
              <span className="shrink-0 text-[11px] text-faint">
                {h.exchange}
                {h.country ? ` · ${h.country}` : ''}
                {h.type ? ` · ${h.type}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const RANGES: [HistoryRange, string][] = [
  ['1m', '1M'],
  ['3m', '3M'],
  ['6m', '6M'],
  ['ytd', 'YTD'],
  ['1y', '1Y'],
  ['5y', '5Y']
]

function Company({ symbol, exchange, canadianOk }: { symbol: string; exchange: string; canadianOk: boolean }) {
  const [c, setC] = useState<CompanyView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [range, setRange] = useState<HistoryRange>('1y')
  const [bars, setBars] = useState<Candle[] | null>(null)
  const [histErr, setHistErr] = useState<string | null>(null)
  const [rec, setRec] = useState<Recommendation | null>(null)
  const [recBusy, setRecBusy] = useState(false)
  const [news, setNews] = useState<Section<{ items: NewsItem[] }> | null>(null)
  const [trade, setTrade] = useState(false)
  const load = () =>
    void call('tickr.company', symbol, exchange).then(
      (x) => (setC(x), setErr(null)),
      (e) => setErr(errText(e))
    )
  useEffect(load, [symbol, exchange])
  useEffect(() => {
    setBars(null)
    setHistErr(null)
    void call('tickr.history', symbol, exchange, range).then(setBars, (e) => setHistErr(errText(e)))
  }, [symbol, exchange, range])
  if (err) return <Card title={symbol}>{<p className="text-[12.5px] text-crimson">{err}</p>}</Card>
  if (!c) return <Loader2 className="animate-spin text-accent" />
  const q = c.quote.available ? c.quote.quote : null
  const name = c.profile.available ? c.profile.profile.name : (q?.name ?? symbol)
  const ccy = q?.currency ?? ''
  return (
    <div className="space-y-3">
      <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-[18px] text-ink">{name}</h2>
          <span className="text-[12px] text-faint">
            {symbol} · {exchange || q?.exchange || 'US'}
          </span>
          {q && <Fresh s={q.stamp} />}
          <span className="ml-auto flex gap-1.5">
            <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={async () => (await act(() => (c.watching ? call('tickr.unwatch', symbol, exchange) : call('tickr.watch', symbol, exchange, name, ccy || null)), c.watching ? 'Removed from watchlist.' : 'Added to watchlist.')) !== null && load()}>
              {c.watching ? <EyeOff size={11} /> : <Eye size={11} />} {c.watching ? 'Unwatch' : 'Watch'}
            </button>
            <button className="hud-btn !py-0.5" onClick={() => setTrade((t) => !t)}>
              Record a trade
            </button>
          </span>
        </div>
        {q ? (
          <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="data text-[26px] text-ink">{price(q.price)}</span>
            <span className="text-[12px] text-muted">{ccy}</span>
            <span className="text-[14px]">
              <Delta v={q.change} text={`${q.change !== null ? (q.change >= 0 ? '+' : '') + q.change.toFixed(2) : ''} (${pct(q.changePct === null ? null : q.changePct / 100)})`} />
            </span>
            <span className="text-[11.5px] text-faint">{q.stamp.note ?? (q.stamp.asOf ? `as of ${new Date(q.stamp.asOf).toLocaleString()}` : '')}</span>
          </div>
        ) : (
          <Na u={c.quote as { message: string }} />
        )}
        {!canadianOk && /^(TSX|TSXV|NEO|CSE)$/.test(exchange) && <p className="mt-1 text-[12px] text-amber">Canadian prices need a free Alpha Vantage key (Data source) or Twelve Data’s Grow plan.</p>}
        {c.held && (
          <p className="mt-1 text-[12px] text-muted">
            You hold {c.held.quantity.toLocaleString('en-CA')} shares in {c.held.accounts.join(', ')}.
          </p>
        )}
        {trade && <TradeForm symbol={symbol} exchange={exchange} currency={ccy || undefined} name={name} onDone={() => (setTrade(false), load())} />}
      </section>

      <Card
        title="Price history"
        right={
          <span className="flex gap-0.5" role="group" aria-label="Range">
            {RANGES.map(([r, l]) => (
              <button key={r} aria-pressed={range === r} onClick={() => setRange(r)} className={`rounded-sm px-1.5 py-0.5 text-[11px] ${range === r ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                {l}
              </button>
            ))}
          </span>
        }
      >
        {histErr ? (
          <p className="text-[12.5px] text-muted">{histErr}</p>
        ) : !bars ? (
          <Loader2 size={14} className="animate-spin text-accent" />
        ) : bars.length < 2 ? (
          <p className="text-[12.5px] text-muted">Not enough history returned for this range.</p>
        ) : (
          <>
            <LineChart zeroBase={false} title={`${symbol} closing price (${ccy})`} series={[{ id: 'close', label: `${symbol} close`, color: SERIES[0], points: bars.map((b) => ({ x: Date.parse(b.t), y: b.close })) }]} formatX={(x) => new Date(x).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: range === '5y' ? '2-digit' : undefined })} formatY={(y) => price(y)} />
            <p className="mt-1 text-[11px] text-faint">
              {bars[0].t.slice(0, 10)} → {bars[bars.length - 1].t.slice(0, 10)} · {bars.length} {range === '5y' ? 'weekly' : 'daily'} closes ·{' '}
              <Delta v={bars[bars.length - 1].close - bars[0].close} text={pct(bars[bars.length - 1].close / bars[0].close - 1)} /> over the range · Twelve Data
            </p>
          </>
        )}
      </Card>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card title="Key statistics">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-3">
            {[
              ['Open', price(q?.open ?? null)],
              ['Day range', q?.low !== null && q?.high !== null && q ? `${price(q.low)} – ${price(q.high)}` : '—'],
              ['52-week range', q && q.week52Low !== null ? `${price(q.week52Low)} – ${price(q.week52High)}` : '—'],
              ['Volume', big(q?.volume ?? null)],
              ['Avg volume', big(q?.avgVolume ?? (c.fundamentals.available ? c.fundamentals.fundamentals.avgVolume : null))],
              ...(c.fundamentals.available
                ? ([
                    ['Market cap', big(c.fundamentals.fundamentals.marketCap)],
                    ['P/E (trailing)', c.fundamentals.fundamentals.trailingPe?.toFixed(1) ?? '—'],
                    ['P/E (forward)', c.fundamentals.fundamentals.forwardPe?.toFixed(1) ?? '—'],
                    ['Dividend yield', c.fundamentals.fundamentals.dividendYield === null ? '—' : `${(c.fundamentals.fundamentals.dividendYield * 100).toFixed(2)}%`],
                    ['Profit margin', c.fundamentals.fundamentals.profitMargin === null ? '—' : `${(c.fundamentals.fundamentals.profitMargin * 100).toFixed(1)}%`],
                    ['Revenue (TTM)', big(c.fundamentals.fundamentals.revenueTtm)],
                    ['Revenue growth', pct(c.fundamentals.fundamentals.revenueGrowthYoY, 1)],
                    ['Debt / equity', c.fundamentals.fundamentals.debtToEquity?.toFixed(2) ?? '—'],
                    ['Beta', c.fundamentals.fundamentals.beta?.toFixed(2) ?? '—']
                  ] as [string, string][])
                : [])
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[10.5px] text-faint uppercase">{k}</dt>
                <dd className="data text-ink/90">{v}</dd>
              </div>
            ))}
          </dl>
          {!c.fundamentals.available && (
            <p className="mt-2 text-[12px] text-muted">
              Market cap, P/E, margins, dividends and debt: {c.fundamentals.message}
            </p>
          )}
        </Card>
        <Card title="Company">
          {c.profile.available ? (
            <div className="text-[12.5px]">
              <p className="text-ink/90">
                {[c.profile.profile.sector, c.profile.profile.industry, c.profile.profile.country].filter(Boolean).join(' · ')}
                {c.profile.profile.employees ? ` · ${c.profile.profile.employees.toLocaleString('en-CA')} employees` : ''}
              </p>
              {c.profile.profile.description && <p className="mt-1 line-clamp-6 text-muted">{c.profile.profile.description}</p>}
              {c.profile.profile.website && (
                <a className="mt-1 inline-block text-accent hover:underline" href={c.profile.profile.website} target="_blank" rel="noreferrer">
                  {c.profile.profile.website}
                </a>
              )}
            </div>
          ) : (
            <Na u={c.profile} />
          )}
        </Card>
      </div>

      <Card
        title="Assessment"
        right={
          <button
            className="hud-btn flex items-center gap-1 !py-0.5"
            disabled={recBusy}
            onClick={async () => {
              setRecBusy(true)
              setRec(await act(() => call('tickr.recommendation', symbol, exchange, true)))
              setRecBusy(false)
            }}
          >
            {recBusy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} {rec ? 'Re-assess' : 'Assess'}
          </button>
        }
      >
        {rec ? <RecDetail r={rec} /> : <p className="text-[12.5px] text-muted">An explainable assessment from price history{c.fundamentals.available ? ', fundamentals' : ''}{c.earnings.available ? ', earnings' : ''} and your portfolio — each point with its reason. Uses a few API credits.</p>}
      </Card>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card title="Earnings">
          {c.earnings.available ? (
            <table className="w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint">
                <tr>
                  <th className="font-normal">Date</th>
                  <th className="text-right font-normal">EPS est.</th>
                  <th className="text-right font-normal">EPS actual</th>
                  <th className="text-right font-normal">Surprise</th>
                </tr>
              </thead>
              <tbody>
                {c.earnings.rows.slice(0, 8).map((e) => (
                  <tr key={e.date} className="border-t border-white/5">
                    <td className="py-0.5">
                      {e.date} <span className="text-faint">{e.time ?? ''}</span>
                    </td>
                    <td className="data text-right">{e.epsEstimate ?? '—'}</td>
                    <td className="data text-right">{e.epsActual ?? 'upcoming'}</td>
                    <td className="text-right">{e.surprisePct === null ? '—' : <Delta v={e.surprisePct} text={`${e.surprisePct.toFixed(1)}%`} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Na u={c.earnings} />
          )}
        </Card>
        <Card title="Annual financials">
          {c.income.available ? (
            <table className="w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint">
                <tr>
                  <th className="font-normal">Fiscal year end</th>
                  <th className="text-right font-normal">Revenue</th>
                  <th className="text-right font-normal">Operating income</th>
                  <th className="text-right font-normal">Net income</th>
                  <th className="text-right font-normal">EPS</th>
                </tr>
              </thead>
              <tbody>
                {c.income.years.slice(-5).map((y) => (
                  <tr key={y.fiscalDate} className="border-t border-white/5">
                    <td className="py-0.5">{y.fiscalDate.slice(0, 7)}</td>
                    <td className="data text-right">{big(y.revenue)}</td>
                    <td className="data text-right">{big(y.operatingIncome)}</td>
                    <td className="data text-right">{big(y.netIncome)}</td>
                    <td className="data text-right">{y.epsDiluted ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Na u={c.income} />
          )}
        </Card>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card title="Analyst expectations">
          <Na u={c.analysts} />
        </Card>
        <Card
          title="News"
          right={
            <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={async () => setNews(await act(() => call('tickr.news', symbol, exchange, name)))}>
              <Newspaper size={11} /> {news ? 'Refresh' : 'Load news'}
            </button>
          }
        >
          {news ? <NewsList n={news} /> : <p className="text-[12.5px] text-muted">Recent coverage of {name}, with sources and dates.</p>}
        </Card>
      </div>
    </div>
  )
}

function NewsList({ n }: { n: Section<{ items: NewsItem[] }> }) {
  if (!n.available) return <Na u={n} />
  if (!n.items.length) return <p className="text-[12.5px] text-muted">No recent news found.</p>
  return (
    <ul className="space-y-2 text-[12.5px]">
      {n.items.map((x) => (
        <li key={x.url}>
          <a className="text-ink hover:text-accent hover:underline" href={x.url} target="_blank" rel="noreferrer">
            {x.title}
          </a>
          <div className="text-[11px] text-faint">
            {x.source}
            {x.publishedAt ? ` · ${new Date(x.publishedAt).toLocaleString()}` : ' · date not given'} · as reported, not verified by JARVIS
          </div>
          {x.summary && <p className="line-clamp-2 text-muted">{x.summary}</p>}
        </li>
      ))}
    </ul>
  )
}

const CLASS_TONE: Record<Recommendation['classification'], string> = { 'buy-watch': 'border-ok/40 text-ok', 'hold-review': 'border-accent/40 text-accent', 'sell-review': 'border-amber/50 text-amber', 'no-signal': 'border-white/15 text-muted' }

function RecDetail({ r }: { r: Recommendation }) {
  return (
    <div className="space-y-2 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-sm border px-2 py-0.5 font-display text-[11px] tracking-[0.14em] ${CLASS_TONE[r.classification]}`}>{CLASSIFICATION_LABEL[r.classification]}</span>
        <span className="text-ink">score {r.score > 0 ? '+' : ''}{r.score}</span>
        <span className="text-muted">confidence {r.confidence}</span>
        <Fresh s={r.freshness} />
        <span className="ml-auto text-[11px] text-faint">{new Date(r.generatedAt).toLocaleString()}</span>
      </div>
      {r.narrative && <p className="rounded-sm bg-white/[0.03] p-2 text-ink/90">{r.narrative} <span className="text-[11px] text-faint">(AI-written from the evidence below)</span></p>}
      <ul className="space-y-0.5">
        {r.reasons.map((x) => (
          <li key={x} className="text-ink/90">
            • {x}
          </li>
        ))}
      </ul>
      {r.metrics.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12px]">
          {r.metrics.map((x) => (
            <span key={x.label}>
              <span className="text-faint">{x.label}</span> <span className="data text-ink/90">{x.value}</span>
            </span>
          ))}
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-2">
        <div>
          <div className="text-[10.5px] text-faint uppercase">Bull case</div>
          {r.bull.length ? r.bull.map((x) => <p key={x} className="text-ink/85">+ {x}</p>) : <p className="text-muted">No positive factors.</p>}
        </div>
        <div>
          <div className="text-[10.5px] text-faint uppercase">Bear case</div>
          {r.bear.length ? r.bear.map((x) => <p key={x} className="text-ink/85">− {x}</p>) : <p className="text-muted">No negative factors.</p>}
        </div>
      </div>
      {r.risks.length > 0 && (
        <div>
          <div className="text-[10.5px] text-faint uppercase">Risks</div>
          {r.risks.map((x) => (
            <p key={x} className="text-amber/90">
              ! {x}
            </p>
          ))}
        </div>
      )}
      {r.invalidation.length > 0 && (
        <div>
          <div className="text-[10.5px] text-faint uppercase">What would change this</div>
          {r.invalidation.map((x) => (
            <p key={x} className="text-muted">
              {x}
            </p>
          ))}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-[11.5px] text-muted">All {r.factors.length} scored factors · not considered: {r.notConsidered.length}</summary>
        <table className="mt-1 w-full text-[12px]">
          <tbody>
            {r.factors.map((f) => (
              <tr key={f.id} className="border-t border-white/5 align-top">
                <td className="py-0.5 pr-2 text-faint">{f.group}</td>
                <td className="pr-2 text-ink/90">{f.label}</td>
                <td className="pr-2 text-muted">{f.value}</td>
                <td className="data pr-2 text-right">{f.points > 0 ? `+${f.points}` : f.points}</td>
                <td className="text-muted">{f.explanation}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.notConsidered.length > 0 && <p className="mt-1 text-[11.5px] text-faint">Not considered: {r.notConsidered.join('; ')}.</p>}
      </details>
      <p className="text-[11px] text-faint">{r.disclaimer}</p>
    </div>
  )
}

// ---------------- trades & import ----------------

export function TradeForm({ symbol, exchange, currency, name, onDone }: { symbol?: string; exchange?: string; currency?: string; name?: string; onDone: () => void }) {
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [t, setT] = useState({ accountId: '' as number | '', symbol: symbol ?? '', exchange: exchange ?? '', side: 'buy' as 'buy' | 'sell', date: new Date().toISOString().slice(0, 10), shares: '', price: '', fees: '', currency: currency ?? '' })
  useEffect(() => void call('finance.accounts').then((a) => setAccounts(a.filter((x) => INVESTMENT_KINDS.includes(x.kind)))), [])
  const submit = async () => {
    try {
      const qty = parseMicro(t.shares)
      const px = parseMicro(t.price)
      const fees = t.fees ? Math.round(Number(t.fees) * 100) : 0
      if (qty <= 0 || px <= 0) throw new Error('Enter shares and a price greater than zero.')
      if (!Number.isFinite(fees) || fees < 0) throw new Error('Fees must be zero or more.')
      const r = await call('tickr.recordTrade', { accountId: Number(t.accountId), symbol: t.symbol, exchange: t.exchange, side: t.side, date: t.date, quantityMicro: qty, priceMicro: px, feesMinor: fees, currency: t.currency || undefined, name })
      toast(`Recorded: ${t.side} ${t.shares} ${r.trade.symbol}${r.trade.realized !== null ? ` · realised ${money(r.trade.realized, r.trade.currency)}` : ''}`, 'info')
      onDone()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="mt-2 rounded-sm border border-white/8 p-2">
      <p className="mb-1.5 text-[11.5px] text-faint">Record a trade you made at your broker. It updates the holding (average cost) and any realised gain. JARVIS does not place trades.</p>
      {!accounts.length ? (
        <p className="text-[12.5px] text-muted">Add an investment account (TFSA, RRSP, FHSA, RESP or investment) in Accounts first.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <select className="hud-input !w-36" value={t.accountId} onChange={(e) => setT({ ...t, accountId: e.target.value ? Number(e.target.value) : '' })} aria-label="Account">
            <option value="">Account…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select className="hud-input !w-20" value={t.side} onChange={(e) => setT({ ...t, side: e.target.value as 'buy' | 'sell' })} aria-label="Buy or sell">
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </select>
          <input className="hud-input !w-20" placeholder="Symbol" value={t.symbol} onChange={(e) => setT({ ...t, symbol: e.target.value.toUpperCase() })} aria-label="Symbol" />
          <input className="hud-input !w-20" placeholder="Exchange" value={t.exchange} onChange={(e) => setT({ ...t, exchange: e.target.value.toUpperCase() })} aria-label="Exchange" />
          <input className="hud-input !w-32" type="date" value={t.date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setT({ ...t, date: e.target.value })} aria-label="Date" />
          <input className="hud-input !w-20" placeholder="Shares" value={t.shares} onChange={(e) => setT({ ...t, shares: e.target.value })} aria-label="Shares" />
          <input className="hud-input !w-24" placeholder="Price/share" value={t.price} onChange={(e) => setT({ ...t, price: e.target.value })} aria-label="Price per share" />
          <input className="hud-input !w-20" placeholder="Fees" value={t.fees} onChange={(e) => setT({ ...t, fees: e.target.value })} aria-label="Fees" />
          <input className="hud-input !w-16" placeholder="CCY" value={t.currency} onChange={(e) => setT({ ...t, currency: e.target.value.toUpperCase().slice(0, 3) })} aria-label="Currency" />
          <button className="hud-btn primary" disabled={!t.accountId || !t.symbol || !t.shares || !t.price} onClick={() => void submit()}>
            Record
          </button>
        </div>
      )}
    </div>
  )
}

export function HoldingsImport({ onDone }: { onDone: () => void }) {
  const [accounts, setAccounts] = useState<FinAccount[]>([])
  const [accountId, setAccountId] = useState<number | ''>('')
  const [text, setText] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<{ rows: { symbol: string; exchange: string; name: string; quantityMicro: number; cost: number | null; currency: string | null; error: string | null }[]; columns: string[] } | null>(null)
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  useEffect(() => void call('finance.accounts').then((a) => setAccounts(a.filter((x) => INVESTMENT_KINDS.includes(x.kind)))), [])
  return (
    <div className="space-y-2 text-[12.5px]">
      <p className="text-muted">Import holdings from your broker’s CSV export (columns like Symbol, Quantity, Average cost or Book cost, Currency). Preview first — nothing is saved until you confirm.</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <select className="hud-input !w-40" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} aria-label="Account">
          <option value="">Into account…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <label className="hud-btn flex cursor-pointer items-center gap-1">
          <FileUp size={12} /> {name || 'Choose CSV'}
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              const s = await f.text()
              setText(s)
              setName(f.name)
              setPreview(await act(() => call('tickr.previewHoldings', s)))
            }}
          />
        </label>
        <select className="hud-input !w-52" value={mode} onChange={(e) => setMode(e.target.value as 'merge' | 'replace')} aria-label="Import mode">
          <option value="merge">Add / update these holdings</option>
          <option value="replace">Replace the account’s holdings</option>
        </select>
        <button className="hud-btn primary" disabled={!accountId || !text || !preview} onClick={async () => (await act(() => call('tickr.commitHoldings', Number(accountId), text!, mode), 'Holdings imported.')) && (setPreview(null), setText(null), setName(''), onDone())}>
          Import {preview ? preview.rows.filter((r) => !r.error).length : ''}
        </button>
      </div>
      {preview && (
        <table className="w-full text-[12px]">
          <thead className="text-left text-[10.5px] text-faint">
            <tr>
              <th className="font-normal">Symbol</th>
              <th className="font-normal">Exchange</th>
              <th className="text-right font-normal">Quantity</th>
              <th className="text-right font-normal">Total cost</th>
              <th className="font-normal">Currency</th>
              <th className="font-normal" />
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((r, i) => (
              <tr key={i} className={`border-t border-white/5 ${r.error ? 'text-faint line-through' : ''}`}>
                <td className="py-0.5">{r.symbol || '—'}</td>
                <td>{r.exchange || 'US'}</td>
                <td className="data text-right">{(r.quantityMicro / 1e6).toLocaleString('en-CA')}</td>
                <td className="data text-right">{r.cost === null ? 'unknown' : (r.cost / 100).toFixed(2)}</td>
                <td>{r.currency ?? 'account’s'}</td>
                <td className="text-amber no-underline">{r.error ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ---------------- portfolio ----------------

/**
 * Provider prices that look like a different company with the same ticker (TSX:BYD is Boyd Group, not
 * BYD the carmaker). They are not counted; the user confirms the listing or switches to the right one.
 */
function rankHit(h: SearchHit, i: ListingIssue): number {
  const name = h.name.toUpperCase()
  const want = (i.holdingName || i.symbol).toUpperCase()
  if (i.company && h.name === i.company) return 3
  if (name.startsWith(`${i.symbol} `) || name.startsWith(want)) return 0
  return /stock|depositary/i.test(h.type ?? '') ? 1 : 2
}

function ListingIssues({ tick, onChanged }: { tick: number; onChanged: () => void }) {
  const [issues, setIssues] = useState<ListingIssue[] | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    let alive = true
    void call('tickr.listingIssues').then((x) => alive && setIssues(x), () => alive && setIssues([]))
    return () => {
      alive = false
    }
  }, [tick])
  if (!issues?.length) return null
  const key = (i: ListingIssue) => `${i.symbol}:${i.exchange}`
  const search = async () => {
    if (!query.trim()) return
    setSearching(true)
    setHits(await act(() => call('tickr.search', query.trim())))
    setSearching(false)
  }
  const use = async (i: ListingIssue, h: SearchHit) => {
    // Every holding on the old listing moves; shares, cost and its currency are kept exactly as stored.
    const raws = ((await call('finance.holdings')) as FinHolding[]).filter((x) => x.symbol.toUpperCase() === i.symbol && x.exchange === i.exchange)
    for (const raw of raws) {
      const ok = await act(() => call('finance.saveHolding', { id: raw.id, accountId: raw.accountId, symbol: h.symbol, exchange: h.exchange, name: h.name, assetClass: raw.assetClass, quantityMicro: raw.quantityMicro, cost: raw.cost, currency: raw.currency }))
      if (ok === null) return
    }
    toast(`${i.symbol} now follows ${h.name} (${h.symbol} · ${h.exchange}).`, 'info')
    setFinding(null)
    setHits(null)
    await act(() => call('tickr.refresh'))
    onChanged()
  }
  return (
    <Card title="Prices that may be the wrong company">
      <ul className="space-y-3 text-[12.5px]">
        {issues.map((i) => (
          <li key={key(i)} className="space-y-1.5" data-testid={`listing-issue-${i.symbol}`}>
            <div className="text-amber">
              {i.symbol} on {i.exchange || 'US'} is {i.company ? <b>{i.company}</b> : 'a different listing'}
              {i.holdingName ? ` — not ${i.holdingName}?` : '.'}
            </div>
            <div className="text-muted">
              Its price, {i.price.toFixed(2)} {i.currency}, is {i.ratio >= 1 ? `${i.ratio.toFixed(1)}×` : `1/${(1 / i.ratio).toFixed(1)} of`} {i.referenceLabel} ({i.reference.toFixed(2)} {i.referenceCurrency}). It is not counted in your totals; your own price is used until you choose.
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                className="hud-btn !py-0.5"
                onClick={() => {
                  setFinding(key(i))
                  setQuery(i.holdingName || i.symbol)
                  setHits(null)
                }}
              >
                <Search size={11} className="mr-1 inline" />
                Find the company I own
              </button>
              <button className="hud-btn !py-0.5" onClick={async () => (await act(() => call('tickr.confirmListing', i.symbol, i.exchange), `${i.symbol} on ${i.exchange} confirmed; its price is used again.`)) !== null && onChanged()}>
                It’s the right company
              </button>
            </div>
            {finding === key(i) && (
              <div className="space-y-1.5 rounded-sm border border-white/10 p-2">
                <form
                  className="flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void search()
                  }}
                >
                  <input className="hud-input min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Company name or ticker, e.g. BYD Company" aria-label="Company to search for" autoFocus />
                  <button className="hud-btn !py-0.5" disabled={searching || !query.trim()}>
                    {searching ? <Loader2 size={11} className="animate-spin" /> : 'Search'}
                  </button>
                </form>
                {hits && !hits.length && <div className="text-muted">No listings found. Try the full company name.</div>}
                {hits && hits.length > 0 && (
                  <ul className="max-h-60 space-y-0.5 overflow-y-auto scroll-thin">
                    {[...hits]
                      // Companies named after the ticker first (BYD Co. Ltd. for BYD), the flagged company last.
                      .sort((a, b) => rankHit(a, i) - rankHit(b, i))
                      .slice(0, 20)
                      .map((h) => (
                      <li key={`${h.symbol}:${h.exchange}:${h.type}`} className="flex items-center gap-2 border-t border-white/5 py-1">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-ink/90">{h.name}</div>
                          <div className="text-[11px] text-faint">
                            {h.symbol} · {h.exchange}
                            {h.country ? ` · ${h.country}` : ''}
                            {h.currency ? ` · ${h.currency}` : ''}
                            {h.type ? ` · ${h.type}` : ''}
                          </div>
                        </div>
                        <button className="hud-btn shrink-0 !py-0.5" onClick={() => void use(i, h)}>
                          Use this listing
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="text-[11px] text-faint">Your shares and cost stay as recorded. Check the share count matches the listing: a depositary receipt (ADR/CDR) can represent several shares.</div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function PortfolioView({ tick, onOpen, compact }: { tick: number; onOpen: (symbol: string, exchange: string) => void; compact?: boolean }) {
  const [p, setP] = useState<PortfolioIntel | null>(null)
  const [trades, setTrades] = useState<Trade[]>([])
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<'trade' | 'import' | null>(null)
  const [edit, setEdit] = useState<{ id: number; shares: string; cost: string; exchange: string } | null>(null)
  const [listings, setListings] = useState<{ id: number; symbol: string; exchange: string; listed: boolean; suggestions: SearchHit[]; message: string }[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [own, setOwn] = useState(0)
  const reload = () => {
    void call('tickr.intel').then(setP, (e) => toast(errText(e), 'error'))
    void call('tickr.trades').then(setTrades)
  }
  useEffect(reload, [tick, own])
  // Live-updating view: re-read the ledger every minute while visible (no API calls; the job refreshes prices).
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), 60_000)
    return () => clearInterval(t)
  }, [])
  if (!p) return <Loader2 className="animate-spin text-accent" />
  const ccy = p.currency
  const tile = (label: string, value: ReactNode, sub?: ReactNode) => (
    <div className="rounded-sm border border-white/8 bg-white/[0.02] p-2.5">
      <div className="text-[10.5px] text-faint uppercase">{label}</div>
      <div className="data text-[17px] text-ink">{value}</div>
      {sub && <div className="text-[11.5px]">{sub}</div>}
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <button
          className="hud-btn flex items-center gap-1"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const r = await act(() => call('tickr.refresh'))
            if (r) toast(`${r.updated} price(s) updated${r.failed.length ? `; ${r.failed.length} could not be (${r.failed[0].symbol}: ${r.failed[0].reason})` : ''}.`, r.failed.length ? 'error' : 'info')
            setBusy(false)
            setOwn((x) => x + 1)
          }}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh prices
        </button>
        <button className={`hud-btn ${panel === 'trade' ? 'primary' : ''}`} onClick={() => setPanel(panel === 'trade' ? null : 'trade')}>
          Record a trade
        </button>
        <button className={`hud-btn ${panel === 'import' ? 'primary' : ''}`} onClick={() => setPanel(panel === 'import' ? null : 'import')}>
          Import holdings CSV
        </button>
      </div>
      {panel === 'trade' && <TradeForm onDone={() => (setPanel(null), setOwn((x) => x + 1))} />}
      {panel === 'import' && (
        <Card title="Import holdings">
          <HoldingsImport onDone={() => (setPanel(null), setOwn((x) => x + 1))} />
        </Card>
      )}
      {!p.holdings.length ? (
        <p className="text-[12.5px] text-muted">No holdings yet. Add them in Investments, record a trade, or import your broker’s CSV.</p>
      ) : (
        <>
          <ListingIssues tick={own + tick} onChanged={() => setOwn((x) => x + 1)} />
          {p.holdings.some((h) => h.stamp.source !== 'Twelve Data' && h.stamp.source !== 'Alpha Vantage') && (
            <Card
              title="Holdings without a market price"
              right={
                <button
                  className="hud-btn flex items-center gap-1 !py-0.5"
                  disabled={checking}
                  onClick={async () => {
                    setChecking(true)
                    setListings(await act(() => call('tickr.checkListings')))
                    setChecking(false)
                  }}
                >
                  {checking ? <Loader2 size={11} className="animate-spin" /> : <Search size={11} />} Check listings
                </button>
              }
            >
              <p className="text-[12.5px] text-muted">
                {p.holdings.filter((h) => h.stamp.source !== 'Twelve Data' && h.stamp.source !== 'Alpha Vantage').map((h) => `${h.symbol} (${h.exchange || 'US'})`).join(', ')} {p.holdings.filter((h) => h.stamp.source !== 'Twelve Data' && h.stamp.source !== 'Alpha Vantage').length === 1 ? 'uses' : 'use'} a price you entered or none. A wrong exchange is the usual cause — check where each symbol really trades.
              </p>
              {listings && (
                <ul className="mt-2 space-y-2 text-[12.5px]">
                  {!listings.length && <li className="text-muted">Nothing to check.</li>}
                  {listings.map((l) => (
                    <li key={l.id} className="border-t border-white/5 pt-1.5">
                      <div className={l.listed ? 'text-ink/90' : 'text-amber'}>{l.message}</div>
                      {!l.listed && l.suggestions.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {l.suggestions.map((sg) => (
                            <button
                              key={`${sg.exchange}:${sg.type}`}
                              className="hud-btn !py-0.5 text-[11.5px]"
                              title={`${sg.name} · ${sg.country ?? ''} · ${sg.currency ?? ''} · ${sg.type ?? ''}. Your cost stays in its currency; the value converts with the recorded exchange rate.`}
                              onClick={async () => {
                                // Only the exchange changes: shares, cost and currency are kept exactly as stored.
                                const raw = ((await call('finance.holdings')) as FinHolding[]).find((x) => x.id === l.id)
                                if (!raw) return
                                const ok = await act(() => call('finance.saveHolding', { id: raw.id, accountId: raw.accountId, symbol: raw.symbol, exchange: sg.exchange, name: raw.name || sg.name, assetClass: raw.assetClass, quantityMicro: raw.quantityMicro, cost: raw.cost, currency: raw.currency }), `${raw.symbol} moved to ${sg.exchange}.`)
                                if (ok === null) return
                                setListings((ls) => (ls ?? []).filter((x) => x.id !== l.id))
                                await act(() => call('tickr.refresh'))
                                setOwn((x) => x + 1)
                              }}
                            >
                              Move to {sg.exchange} <span className="text-faint">· {sg.name.slice(0, 28)}{sg.currency ? ` · ${sg.currency}` : ''}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {tile('Investments', money(p.total, ccy), p.unvalued.length ? <span className="text-amber">{p.unvalued.length} not priced</span> : <span className="text-faint">in {ccy}</span>)}
            {tile('Today', <Delta v={p.dayChange} text={money(p.dayChange, ccy)} />, <span className="text-muted">{pct(p.dayChangePct)}</span>)}
            {tile('Unrealised', <Delta v={p.unrealized} text={money(p.unrealized, ccy)} />, <span className="text-muted">{pct(p.unrealizedPct)} on cost {money(p.cost, ccy)}</span>)}
            {tile('Realised', <Delta v={p.realized} text={money(p.realized, ccy)} />, <span className="text-faint">from recorded sells</span>)}
          </div>
          <Card title="Positions">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-[12.5px]">
                <thead className="text-left text-[10.5px] text-faint">
                  <tr>
                    <th className="py-1 font-normal">Holding</th>
                    <th className="text-right font-normal">Shares</th>
                    <th className="text-right font-normal">Avg cost</th>
                    <th className="text-right font-normal">Price</th>
                    <th className="text-right font-normal">Today</th>
                    <th className="text-right font-normal">Value ({ccy})</th>
                    <th className="text-right font-normal">Unrealised</th>
                    <th className="text-right font-normal">Weight</th>
                    <th className="font-normal">Data</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {p.holdings.map((h) => (
                    <tr key={h.id} className="border-t border-white/5">
                      <td className="py-1">
                        <span className="mr-1.5 inline-block align-middle">
                          <CompanyLogo symbol={h.symbol} exchange={h.exchange} size={18} name={h.name} />
                        </span>
                        <button className="font-medium text-ink hover:text-accent hover:underline" onClick={() => onOpen(h.symbol, h.exchange)}>
                          {h.symbol}
                        </button>{' '}
                        <span className="text-[11px] text-faint">
                          {h.exchange || 'US'} · {h.account}
                        </span>
                      </td>
                      <td className="data text-right">{h.quantity.toLocaleString('en-CA', { maximumFractionDigits: 6 })}</td>
                      <td className="data text-right">{h.avgCost === null ? '—' : price(h.avgCost / 100, h.currency)}</td>
                      <td className="data text-right">{price(h.price)}</td>
                      <td className="text-right">
                        <Delta v={h.dayChangePct} text={pct(h.dayChangePct)} />
                      </td>
                      <td className="data text-right">{money(h.value, ccy)}</td>
                      <td className="text-right">
                        <Delta v={h.unrealized} text={`${money(h.unrealized, ccy)} (${pct(h.unrealizedPct, 1)})`} />
                      </td>
                      <td className="data text-right">{h.weight === null ? '—' : `${(h.weight * 100).toFixed(1)}%`}</td>
                      <td>
                        <Fresh s={h.stamp} />
                      </td>
                      <td className="w-14 text-right whitespace-nowrap">
                        <button className="text-muted hover:text-ink" title="Edit shares or total cost" aria-label={`Edit ${h.symbol}`} onClick={() => setEdit(edit?.id === h.id ? null : { id: h.id, shares: String(h.quantity), cost: h.avgCost === null ? '' : ((h.avgCost * h.quantity) / 100).toFixed(2), exchange: h.exchange })}>
                          <Pencil size={12} />
                        </button>{' '}
                        <button className="text-muted hover:text-crimson" title="Remove holding" aria-label={`Remove ${h.symbol}`} onClick={() => confirm(`Remove ${h.symbol} from ${h.account}? Its trade history stays.`) && void act(() => call('finance.deleteHolding', h.id), 'Holding removed.').then(() => setOwn((x) => x + 1))}>
                          <Trash2 size={12} />
                        </button>
                        {edit?.id === h.id && (
                          <span className="mt-1 flex justify-end gap-1">
                            <input className="hud-input !w-20 !py-0" value={edit.exchange} placeholder="Exchange" onChange={(e) => setEdit({ ...edit, exchange: e.target.value.toUpperCase() })} aria-label="Exchange" />
                            <input className="hud-input !w-20 !py-0" value={edit.shares} onChange={(e) => setEdit({ ...edit, shares: e.target.value })} aria-label="Shares" />
                            <input className="hud-input !w-24 !py-0" placeholder={`Total cost ${h.currency}`} value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} aria-label="Total cost" />
                            <button
                              className="hud-btn primary !py-0"
                              onClick={async () => {
                                try {
                                  const q = parseMicro(edit.shares)
                                  const c = edit.cost.trim() ? Math.round(Number(edit.cost.replace(/[$,\s]/g, '')) * 100) : null
                                  if (q < 0 || (c !== null && (!Number.isFinite(c) || c < 0))) throw new Error('Enter non-negative numbers.')
                                  await call('finance.saveHolding', { id: h.id, accountId: h.accountId, symbol: h.symbol, exchange: edit.exchange.trim(), name: h.name, assetClass: h.assetClass as 'stock', quantityMicro: q, cost: c, currency: h.currency })
                                  setEdit(null)
                                  setOwn((x) => x + 1)
                                } catch (e) {
                                  toast(errText(e), 'error')
                                }
                              }}
                            >
                              Save
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {!compact && (
            <>
              <div className="grid gap-3 xl:grid-cols-3">
                <Card title="Sector">
                  <BarList rows={p.bySector.map((s) => ({ label: `${s.key} · ${(s.share * 100).toFixed(0)}%`, value: s.value }))} format={(v) => money(v, ccy)} />
                </Card>
                <Card title="Country">
                  <BarList rows={p.byCountry.map((s) => ({ label: `${s.key} · ${(s.share * 100).toFixed(0)}%`, value: s.value }))} format={(v) => money(v, ccy)} />
                </Card>
                <Card title="Currency">
                  <BarList rows={p.byCurrency.map((s) => ({ label: `${s.key} · ${(s.share * 100).toFixed(0)}%`, value: s.value }))} format={(v) => money(v, ccy)} />
                </Card>
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <Card title="Risk & diversification">
                  <dl className="grid grid-cols-2 gap-2 text-[12.5px]">
                    <div>
                      <dt className="text-[10.5px] text-faint uppercase">Effective positions</dt>
                      <dd className="data text-ink">{p.concentration.effective.toFixed(1)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] text-faint uppercase">Largest position</dt>
                      <dd className="data text-ink">{p.concentration.top ? `${p.concentration.top.symbol} ${(p.concentration.top.weight * 100).toFixed(1)}%` : '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] text-faint uppercase">Volatility (annual)</dt>
                      <dd className="data text-ink">{p.volatility === null ? '—' : `${(p.volatility * 100).toFixed(0)}%`}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] text-faint uppercase">Concentration (HHI)</dt>
                      <dd className="data text-ink">{p.concentration.hhi.toFixed(2)}</dd>
                    </div>
                  </dl>
                  {p.volatility === null && <p className="mt-1 text-[11.5px] text-faint">Volatility appears once price history has been loaded for your holdings (an assessment or the refresh job loads it).</p>}
                  {p.imbalances.length > 0 && (
                    <ul className="mt-2 space-y-1 text-[12.5px]">
                      {p.imbalances.map((x) => (
                        <li key={x.text} className={x.severity === 'warn' ? 'text-amber' : 'text-muted'}>
                          {x.severity === 'warn' ? '! ' : '· '}
                          {x.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card title="Contributors & detractors">
                  <div className="grid grid-cols-2 gap-3 text-[12.5px]">
                    <div>
                      {p.contributors.map((c) => (
                        <div key={c.symbol} className="flex justify-between">
                          <span>{c.symbol}</span>
                          <Delta v={c.amount} text={money(c.amount, ccy)} />
                        </div>
                      ))}
                      {!p.contributors.length && <p className="text-muted">None.</p>}
                    </div>
                    <div>
                      {p.detractors.map((c) => (
                        <div key={c.symbol} className="flex justify-between">
                          <span>{c.symbol}</span>
                          <Delta v={c.amount} text={money(c.amount, ccy)} />
                        </div>
                      ))}
                      {!p.detractors.length && <p className="text-muted">None.</p>}
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-faint">Unrealised plus realised gain per holding, in {ccy}.</p>
                </Card>
              </div>
              {p.history.length >= 2 && (
                <Card title="Investments over time">
                  <LineChart title={`Investment value (${ccy})`} series={[{ id: 'v', label: 'Investments', color: SERIES[0], points: p.history.map((x) => ({ x: Date.parse(x.date), y: x.value / 100 })) }]} formatX={(x) => new Date(x).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })} formatY={(y) => money(Math.round(y * 100), ccy)} />
                  <p className="mt-1 text-[11px] text-faint">From the daily snapshots JARVIS records (assets valued at each day’s recorded prices).</p>
                </Card>
              )}
            </>
          )}
          {trades.length > 0 && (
            <Card title="Trade history">
              <table className="w-full text-[12px]">
                <thead className="text-left text-[10.5px] text-faint">
                  <tr>
                    <th className="font-normal">Date</th>
                    <th className="font-normal">Trade</th>
                    <th className="text-right font-normal">Price</th>
                    <th className="text-right font-normal">Fees</th>
                    <th className="text-right font-normal">Realised</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {trades.slice(0, compact ? 8 : 50).map((t) => (
                    <tr key={t.id} className="border-t border-white/5">
                      <td className="py-0.5">{t.date}</td>
                      <td>
                        {t.side === 'buy' ? 'Bought' : 'Sold'} {(t.quantityMicro / 1e6).toLocaleString('en-CA')} {t.symbol}
                        {t.source !== 'manual' ? <span className="text-faint"> · via {t.source}</span> : null}
                      </td>
                      <td className="data text-right">{price(t.priceMicro / 1e6, t.currency)}</td>
                      <td className="data text-right">{money(t.fees, t.currency)}</td>
                      <td className="text-right">{t.realized === null ? '—' : <Delta v={t.realized} text={money(t.realized, t.currency)} />}</td>
                      <td className="w-6 text-right">
                        <button className="text-muted hover:text-ink" title="Undo this trade (only the most recent of a position)" aria-label="Undo trade" onClick={() => void act(() => call('tickr.undoTrade', t.id), 'Trade undone.').then(() => setOwn((x) => x + 1))}>
                          <Undo2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </div>
  )
}

/** Compact market summary for the Financial Intelligence overview. */
export function TickRSummary({ tick, open }: { tick: number; open: () => void }) {
  const [p, setP] = useState<PortfolioIntel | null>(null)
  const [recs, setRecs] = useState<Recommendation[]>([])
  useEffect(() => {
    void call('tickr.intel').then(setP, () => setP(null))
    void call('tickr.recommendations').then(setRecs, () => setRecs([]))
  }, [tick])
  if (!p || !p.holdings.length) return null
  const sell = recs.filter((r) => r.classification === 'sell-review').length
  const buy = recs.filter((r) => r.classification === 'buy-watch').length
  const freshest = p.holdings.map((h) => h.stamp).find((s) => s.source === 'Twelve Data')
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-sm border border-white/8 bg-white/[0.02] px-3.5 py-2.5 text-[12.5px]">
      <span className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">Markets · TickR</span>
      <span>
        Today <Delta v={p.dayChange} text={`${money(p.dayChange, p.currency)} (${pct(p.dayChangePct)})`} />
      </span>
      <span>
        Unrealised <Delta v={p.unrealized} text={money(p.unrealized, p.currency)} />
      </span>
      {(sell > 0 || buy > 0) && (
        <span className="text-muted">
          {sell ? `${sell} SELL REVIEW` : ''}
          {sell && buy ? ' · ' : ''}
          {buy ? `${buy} BUY WATCH` : ''}
        </span>
      )}
      {freshest ? <Fresh s={freshest} /> : <span className="text-faint">prices entered manually</span>}
      <button className="ml-auto text-accent hover:underline" onClick={open}>
        Open TickR
      </button>
    </section>
  )
}

// ---------------- assessments ----------------

function Assessments({ tick, onOpen }: { tick: number; onOpen: (s: string, e: string) => void }) {
  const [list, setList] = useState<Recommendation[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [own, setOwn] = useState(0)
  useEffect(() => void call('tickr.recommendations').then(setList), [tick, own])
  const groups = useMemo(() => {
    const g: Record<string, Recommendation[]> = { 'sell-review': [], 'buy-watch': [], 'hold-review': [], 'no-signal': [] }
    for (const r of list ?? []) g[r.classification].push(r)
    return g
  }, [list])
  const chosen = list?.find((r) => `${r.symbol}:${r.exchange}` === sel) ?? null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button
          className="hud-btn flex items-center gap-1"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const r = await act(() => call('tickr.evaluateAll'))
            if (r) toast(`${r.evaluated} assessed${r.stopped ? ` — stopped: ${r.stopped}` : ''}.`, r.stopped ? 'error' : 'info')
            setBusy(false)
            setOwn((x) => x + 1)
          }}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Assess holdings & watchlist
        </button>
        <span className="text-[11.5px] text-faint">Also refreshed automatically a few times a day while markets are open.</span>
      </div>
      {!list ? (
        <Loader2 className="animate-spin text-accent" />
      ) : !list.length ? (
        <p className="text-[12.5px] text-muted">No assessments yet. Assess your holdings and watchlist, or open a company and press Assess.</p>
      ) : (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <div className="space-y-2">
            {(['sell-review', 'buy-watch', 'hold-review', 'no-signal'] as const).map((k) =>
              groups[k].length ? (
                <Card key={k} title={`${CLASSIFICATION_LABEL[k]} (${groups[k].length})`}>
                  {groups[k].map((r) => (
                    <button key={`${r.symbol}:${r.exchange}`} onClick={() => setSel(`${r.symbol}:${r.exchange}`)} className={`flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left text-[12.5px] ${sel === `${r.symbol}:${r.exchange}` ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
                      <CompanyLogo symbol={r.symbol} exchange={r.exchange} size={20} name={r.name} />
                      <span className="w-14 font-medium text-ink">{r.symbol}</span>
                      <span className="min-w-0 flex-1 truncate text-muted">{r.name}</span>
                      <span className="data text-ink/90">{r.score > 0 ? '+' : ''}{r.score}</span>
                      <span className="w-14 text-right text-[11px] text-faint">{r.confidence}</span>
                    </button>
                  ))}
                </Card>
              ) : null
            )}
          </div>
          <div>
            {chosen ? (
              <Card title={`${chosen.symbol} — ${chosen.name}`} right={<button className="text-[12px] text-accent hover:underline" onClick={() => onOpen(chosen.symbol, chosen.exchange)}>Open company</button>}>
                <RecDetail r={chosen} />
              </Card>
            ) : (
              <p className="text-[12.5px] text-muted">Select an assessment to see its evidence.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------- discover ----------------

function Discover({ tick, onOpen, status }: { tick: number; onOpen: (s: string, e: string) => void; status: MarketStatus | null }) {
  const [watch, setWatch] = useState<{ symbol: string; exchange: string; name: string; currency: string | null; addedAt: string }[]>([])
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [own, setOwn] = useState(0)
  useEffect(() => {
    void call('tickr.watchlist').then(setWatch)
    void call('tickr.recommendations').then(setRecs)
  }, [tick, own])
  const recOf = (s: string, e: string) => recs.find((r) => r.symbol === s && r.exchange === e)
  return (
    <div className="space-y-3">
      <Card title="Find companies">
        <SymbolSearch disabled={!status?.twelveData} onPick={(h) => onOpen(h.symbol, h.exchange)} />
        <p className="mt-2 text-[11.5px] text-faint">Search covers every symbol Twelve Data lists (by company name or ticker, any exchange). Screening the whole market by industry or fundamentals would need a company profile and statistics for each stock{status?.coverage.fundamentals ? '' : ' — not included in your plan'}; instead, add companies to your watchlist and TickR assesses them with the same evidence as your holdings.</p>
      </Card>
      <Card title={`Watchlist (${watch.length})`}>
        {!watch.length && <p className="text-[12.5px] text-muted">Open a company and press Watch to follow it here.</p>}
        {watch.map((w) => {
          const r = recOf(w.symbol, w.exchange)
          return (
            <div key={`${w.symbol}:${w.exchange}`} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0">
              <CompanyLogo symbol={w.symbol} exchange={w.exchange} size={20} name={w.name} />
              <button className="w-16 text-left font-medium text-ink hover:text-accent hover:underline" onClick={() => onOpen(w.symbol, w.exchange)}>
                {w.symbol}
              </button>
              <span className="min-w-0 flex-1 truncate text-muted">
                {w.name} <span className="text-faint">· {w.exchange || 'US'}</span>
              </span>
              {r ? <span className={`rounded-sm border px-1.5 text-[10.5px] ${CLASS_TONE[r.classification]}`}>{CLASSIFICATION_LABEL[r.classification]}</span> : <span className="text-[11px] text-faint">not assessed yet</span>}
              <button className="text-muted hover:text-crimson" title="Remove from watchlist" aria-label={`Remove ${w.symbol}`} onClick={() => void act(() => call('tickr.unwatch', w.symbol, w.exchange)).then(() => setOwn((x) => x + 1))}>
                <EyeOff size={12} />
              </button>
            </div>
          )
        })}
      </Card>
    </div>
  )
}

// ---------------- news ----------------

function NewsView({ tick, status }: { tick: number; status: MarketStatus | null }) {
  const [p, setP] = useState<PortfolioIntel | null>(null)
  const [news, setNews] = useState<Record<string, Section<{ items: NewsItem[] }>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => void call('tickr.intel').then(setP), [tick])
  if (status?.news !== 'tavily')
    return (
      <Card title="Company news">
        <p className="text-[12.5px] text-muted">Company news needs a Tavily key (Settings → AI Providers; a free tier is available). Twelve Data does not provide news. JARVIS does not show headlines it cannot source.</p>
      </Card>
    )
  const top = [...(p?.holdings ?? [])].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
  return (
    <div className="space-y-3">
      <p className="text-[12px] text-muted">News for your holdings, largest first. Each headline links to its source with its publication date; headlines are reported claims, not confirmed facts.</p>
      {top.map((h) => {
        const k = `${h.symbol}:${h.exchange}`
        return (
          <Card
            key={k}
            title={`${h.symbol}${h.name ? ` — ${h.name}` : ''}`}
            right={
              <button
                className="hud-btn flex items-center gap-1 !py-0.5"
                disabled={busy === k}
                onClick={async () => {
                  setBusy(k)
                  const r = await act(() => call('tickr.news', h.symbol, h.exchange, h.name || undefined))
                  if (r) setNews((n) => ({ ...n, [k]: r }))
                  setBusy(null)
                }}
              >
                {busy === k ? <Loader2 size={11} className="animate-spin" /> : <Newspaper size={11} />} {news[k] ? 'Refresh' : 'Load'}
              </button>
            }
          >
            {news[k] ? <NewsList n={news[k]} /> : <p className="text-[12px] text-faint">Not loaded (each load uses a news search).</p>}
          </Card>
        )
      })}
      {!top.length && <p className="text-[12.5px] text-muted">No holdings yet.</p>}
    </div>
  )
}

// ---------------- alerts ----------------

function Alerts() {
  const [a, setA] = useState<AlertSettings | null>(null)
  const [muted, setMuted] = useState('')
  useEffect(() => void call('tickr.alerts').then((x) => (setA(x), setMuted(x.muted.join(', ')))), [])
  if (!a) return <Loader2 className="animate-spin text-accent" />
  const save = (p: Partial<AlertSettings>) => void act(() => call('tickr.setAlerts', p)).then((x) => x && setA(x))
  const num = (label: string, key: 'priceMovePct' | 'portfolioMovePct' | 'concentrationPct', step: number) => (
    <label className="flex items-center justify-between gap-3 border-t border-white/5 py-1.5 text-[12.5px]">
      <span className="text-ink/90">{label}</span>
      <span className="flex items-center gap-1">
        <input className="hud-input !w-20 text-right" type="number" step={step} defaultValue={a[key]} onBlur={(e) => save({ [key]: Number(e.target.value) })} aria-label={label} />%
      </span>
    </label>
  )
  const tog = (label: string, key: 'earnings' | 'classificationChanges' | 'enabled') => (
    <label className="flex items-center justify-between gap-3 border-t border-white/5 py-1.5 text-[12.5px]">
      <span className="text-ink/90">{label}</span>
      <input type="checkbox" checked={a[key]} onChange={(e) => save({ [key]: e.target.checked })} />
    </label>
  )
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card title="Alerts" right={<Bell size={13} className="text-accent" />}>
        {tog('Market alerts on', 'enabled')}
        {num('A holding moves more than (in a day)', 'priceMovePct', 0.5)}
        {num('Your investments move more than (in a day)', 'portfolioMovePct', 0.25)}
        {num('One position is more than … of investments', 'concentrationPct', 1)}
        {tog('Earnings coming up (within 3 days; needs earnings data on your plan)', 'earnings')}
        {tog('An assessment changes class (e.g. HOLD → SELL REVIEW)', 'classificationChanges')}
        <label className="block border-t border-white/5 py-1.5 text-[12.5px]">
          <span className="text-ink/90">Muted symbols</span>
          <input className="hud-input mt-1 w-full" placeholder="e.g. AAPL, RY" value={muted} onChange={(e) => setMuted(e.target.value)} onBlur={() => save({ muted: muted.split(/[,\s]+/).filter(Boolean) })} />
        </label>
      </Card>
      <Card title="How alerts work">
        <p className="text-[12.5px] text-muted">Alerts are checked after each price refresh (every 15 minutes while markets are open) and appear in JARVIS’s notifications. Each one fires once per event. They are based on the prices and assessments TickR has — never on guesses — and they never place trades.</p>
      </Card>
    </div>
  )
}

export type { Candle }
