// TickR's front page, AI brief, alerts centre and data health. Everything shown comes from the ledger,
// the market cache or the paper lab; what isn't known says so.
import { useEffect, useState, type ReactNode } from 'react'
import type { AlertSettings, Brief, MarketStatus, PortfolioIntel, Recommendation } from '@shared/finance/market'
import { call, errText } from '../../lib/rpc'
import { toast } from '../../state/store'
import { CompanyLogo } from './brand'

const PURPLE = '#9d6bff', BLUE = '#2f9fe0', AMBER = '#c9941f', GREEN = '#2fa35a'
const HUES = [PURPLE, BLUE, AMBER, GREEN, '#d1568f']
const fail = (e: unknown) => toast(errText(e), 'warn')
const cash = (minor: number, ccy: string, digits = 2) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: ccy, maximumFractionDigits: digits, minimumFractionDigits: digits }).format(minor / 100)
const pct = (x: number) => `${x >= 0 ? '▲' : '▼'} ${Math.abs(x * 100).toFixed(2)}%`
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never')

const Box = ({ title, children, right, className = '', testid }: { title: string; children: ReactNode; right?: ReactNode; className?: string; testid?: string }) => (
  <section className={`min-w-0 rounded-2xl border border-white/[0.09] bg-[#07070b] p-4 ${className}`} data-testid={testid}>
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="text-[14px] font-medium text-white">{title}</h3>
      {right}
    </div>
    {children}
  </section>
)
const Chip = ({ v }: { v: number | null }) =>
  v === null ? <span className="text-[11px] text-faint">no fresh price</span> : <span className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${v >= 0 ? 'bg-ok/10 text-ok' : 'bg-red-500/10 text-red-400'}`}>{pct(v)}</span>
const Pill = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
  <button onClick={onClick} className="rounded-full border border-white/10 px-3 py-1 text-[11.5px] text-white/80 hover:bg-white/10">{children}</button>
)

function Gauge({ score }: { score: number | null }) {
  return (
    <svg viewBox="0 0 200 110" className="mx-auto w-full max-w-[240px]" role="img" aria-label={score === null ? 'Risk unavailable' : `Risk ${score.toFixed(1)} of 10`}>
      {Array.from({ length: 30 }, (_, i) => {
        const a = Math.PI * (1 - i / 29)
        const on = score !== null && i / 29 <= score / 10
        return <line key={i} x1={100 + Math.cos(a) * 68} y1={100 - Math.sin(a) * 68} x2={100 + Math.cos(a) * 90} y2={100 - Math.sin(a) * 90} stroke={on ? AMBER : '#2b2b33'} strokeWidth={4} strokeLinecap="round" />
      })}
      <text x="100" y="86" textAnchor="middle" fill="#fff" fontSize="28">{score === null ? '—' : score.toFixed(1)}<tspan fontSize="12" fill="#888"> /10</tspan></text>
      <text x="100" y="104" textAnchor="middle" fill="#aaa" fontSize="11">{score === null ? 'Unavailable' : score < 3.5 ? 'Low' : score < 6.5 ? 'Medium' : 'High'}</text>
    </svg>
  )
}

function Unpriced({ tick, onFixed }: { tick: number; onFixed: () => void }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof call<'tickr.checkListings'>>> | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setRows(null), [tick])
  const check = () => (setBusy(true), void call('tickr.checkListings').then(setRows, fail).finally(() => setBusy(false)))
  const move = (id: number, exchange: string) => {
    setBusy(true)
    void call('tickr.moveListing', id, exchange)
      .then(() => call('tickr.refresh'))
      .then(() => (setRows((r) => r?.filter((x) => x.id !== id) ?? null), onFixed()), fail)
      .finally(() => setBusy(false))
  }
  return (
    <div>
      <Pill onClick={check}>{busy ? 'Working…' : 'Find the right exchange'}</Pill>
      {rows?.map((r) => (
        <div key={r.id} className="mt-2 text-[12px] text-muted">
          {r.message}
          <div className="mt-1 flex flex-wrap gap-1">
            {r.suggestions.filter((s) => ['NYSE', 'NASDAQ', 'OTC', 'TSX', 'TSXV', 'NEO', 'CSE'].includes(s.exchange)).map((s) => (
              <Pill key={s.exchange} onClick={() => move(r.id, s.exchange)}>Move {r.symbol} to {s.exchange} — {s.name}</Pill>
            ))}
          </div>
        </div>
      ))}
      {rows && !rows.length && <div className="mt-2 text-[12px] text-muted">No listing problem found. Try “Refresh prices”.</div>}
    </div>
  )
}

export function Dashboard({ tick, status, onOpen, go }: { tick: number; status: MarketStatus | null; onOpen: (s: string, e: string) => void; go: (to: 'brief' | 'recommendations' | 'investments' | 'alerts' | 'health') => void }) {
  const [i, setI] = useState<PortfolioIntel | null>(null)
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [log, setLog] = useState<{ title: string; at: string }[]>([])
  const [busy, setBusy] = useState(false)
  const load = () => {
    void call('tickr.intel').then(setI, fail)
    void call('tickr.recommendations').then(setRecs, () => undefined)
    void call('tickr.alertLog').then(setLog, () => undefined)
  }
  useEffect(load, [tick])
  if (!i) return <div className="text-[12px] text-faint">Loading your portfolio…</div>
  const unpriced = i.holdings.filter((h) => h.value === null)
  const stale = i.holdings.filter((h) => h.stamp.freshness === 'stale')
  const held = [...i.holdings].sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
  const assets = i.byAssetClass.filter((a) => a.value > 0)
  const top = i.concentration.top?.weight ?? null
  // Stated formula: up to 6 points for volatility (40% a year = full) and 4 for the largest position (50% = full).
  const risk = i.volatility === null || top === null ? null : Math.min(i.volatility / 0.4, 1) * 6 + Math.min(top / 0.5, 1) * 4
  const hist = i.history.filter((h) => h.value > 0)
  const lo = Math.min(...hist.map((h) => h.value)), hi = Math.max(...hist.map((h) => h.value))
  const pts = hist.map((h, n) => `${(n / Math.max(hist.length - 1, 1)) * 600},${110 - ((h.value - lo) / (hi - lo || 1)) * 96}`).join(' ')
  const ideas = [...recs].filter((r) => r.classification !== 'no-signal').sort((a, b) => b.score - a.score).slice(0, 5)
  return (
    <div className="grid gap-3 lg:grid-cols-3" data-testid="tickr-dashboard">
      <Box title="Portfolio value" testid="desk-value" right={<Pill onClick={() => (setBusy(true), void call('tickr.refresh').then(load, fail).finally(() => setBusy(false)))}>{busy ? 'Refreshing…' : 'Refresh prices'}</Pill>}>
        <div className="text-[34px] font-semibold text-white tabular-nums">{cash(i.total, i.currency)}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
          <Chip v={i.dayChangePct} /> {i.dayChange !== null && <span>{cash(i.dayChange, i.currency)} latest session</span>}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center">
          {([['Unrealized', i.unrealized], ['Realized', i.realized]] as const).map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white/[0.05] py-2">
              <div className={`text-[15px] tabular-nums ${v === null ? 'text-faint' : v >= 0 ? 'text-ok' : 'text-red-400'}`}>{v === null ? 'Unavailable' : cash(v, i.currency)}</div>
              <div className="text-[11px] text-muted">{k}</div>
            </div>
          ))}
        </div>
        {unpriced.length > 0 && <div className="mt-3 text-[12px] text-amber" data-testid="desk-unpriced">Not included: {unpriced.map((h) => h.symbol).join(', ')} (no usable price).</div>}
      </Box>

      <Box title="Asset distribution">
        {assets.length ? (
          <>
            <div className="flex h-2.5 gap-0.5">{assets.map((a, n) => <div key={a.key} className="rounded-full" style={{ width: `${a.share * 100}%`, background: HUES[n % 5] }} />)}</div>
            {assets.map((a, n) => (
              <div key={a.key} className="mt-2 flex items-center gap-2 text-[12px]">
                <span className="h-2 w-2 rotate-45" style={{ background: HUES[n % 5] }} />
                <span className="text-white/85 capitalize">{a.key}</span>
                <span className="ml-auto text-muted tabular-nums">{cash(a.value, i.currency, 0)} · {(a.share * 100).toFixed(0)}%</span>
              </div>
            ))}
          </>
        ) : (
          <div className="text-[12px] text-muted">Nothing to show until a holding or balance is recorded.</div>
        )}
      </Box>

      <Box title="Portfolio risk indicator">
        <Gauge score={risk} />
        <div className="mt-2 text-center text-[11px] text-faint">
          {i.volatility === null ? 'Needs price history for your holdings.' : `Volatility ${(i.volatility * 100).toFixed(0)}% a year · largest position ${((top ?? 0) * 100).toFixed(0)}%. Score = up to 6 for volatility (40%+) and 4 for concentration (50%+).`}
        </div>
      </Box>

      <Box title="Portfolio value over time" className="lg:col-span-2" right={<span className="text-[11px] text-faint">includes deposits and new holdings</span>}>
        {hist.length > 1 ? (
          <>
            <svg viewBox="0 0 600 116" className="h-36 w-full" preserveAspectRatio="none">
              <polyline points={pts} fill="none" stroke={PURPLE} strokeWidth={2} vectorEffect="non-scaling-stroke">
                <title>{hist.map((h) => `${h.date}: ${cash(h.value, i.currency)}`).join('\n')}</title>
              </polyline>
            </svg>
            <div className="flex justify-between text-[11px] text-faint">
              <span>{hist[0].date} · {cash(hist[0].value, i.currency, 0)}</span>
              <span>{hist[hist.length - 1].date} · {cash(hist[hist.length - 1].value, i.currency, 0)}</span>
            </div>
          </>
        ) : (
          <div className="flex h-36 items-center text-[12px] text-muted">The chart starts once there are two days of saved values.</div>
        )}
      </Box>

      <Box title="TickR assessments" right={<Pill onClick={() => go('recommendations')}>All</Pill>}>
        {ideas.length ? ideas.map((r) => (
          <button key={r.symbol + r.exchange} onClick={() => onOpen(r.symbol, r.exchange)} className="flex w-full items-center gap-2 border-b border-white/[0.06] py-1.5 text-left last:border-0">
            <CompanyLogo symbol={r.symbol} exchange={r.exchange} size={28} />
            <span className="min-w-0"><span className="block truncate text-[12.5px] text-white">{r.name || r.symbol}</span><span className="text-[11px] text-faint">{r.symbol} · {when(r.generatedAt)}</span></span>
            <span className="ml-auto text-right text-[11px] text-muted capitalize">{r.classification.replace('-', ' ')}<br />score {r.score}</span>
          </button>
        )) : <div className="text-[12px] text-muted">No company currently stands out. Assessments are rule-based, not predictions.</div>}
      </Box>

      <Box title="Holdings" className="lg:col-span-2" right={<Pill onClick={() => go('investments')}>Manage</Pill>}>
        {held.map((h) => (
          <button key={h.id} onClick={() => onOpen(h.symbol, h.exchange)} className="grid w-full grid-cols-[28px_1fr_auto_auto] items-center gap-3 border-b border-white/[0.06] py-1.5 text-left last:border-0">
            <CompanyLogo symbol={h.symbol} exchange={h.exchange} size={28} />
            <span className="min-w-0"><span className="block truncate text-[12.5px] text-white">{h.symbol} <span className="text-faint">{h.exchange || 'US'}</span></span><span className="text-[11px] text-faint">{h.quantity} shares · {h.account} · {h.stamp.freshness} · {when(h.stamp.asOf)}</span></span>
            <Chip v={h.dayChangePct} />
            <span className="w-28 text-right text-[12.5px] text-white tabular-nums">{h.value === null ? <span className="text-amber">Unavailable</span> : cash(h.value, i.currency)}</span>
          </button>
        ))}
        {!held.length && <div className="text-[12px] text-muted">Add a holding under Portfolio to see it here.</div>}
      </Box>

      <div className="space-y-3">
        <button onClick={() => go('brief')} className="block w-full rounded-2xl border border-[#9d6bff]/30 bg-[radial-gradient(120%_90%_at_50%_120%,rgba(157,107,255,0.45),#07070b_65%)] p-5 text-center" data-testid="desk-brief">
          <div className="text-[15px] font-semibold text-white">Your intelligence briefing</div>
          <div className="mt-1 text-[12px] text-white/70">What changed, what matters, and the evidence for it.</div>
          <span className="mt-3 inline-block rounded-full bg-[#9d6bff] px-4 py-1.5 text-[12px] text-white">Read it</span>
        </button>
        <Box title="Data reliability" right={<Pill onClick={() => go('health')}>Details</Pill>}>
          <div className="text-[12px] text-muted">
            {i.holdings.length - unpriced.length}/{i.holdings.length} holdings priced · {stale.length} stale · prices are delayed
            <br />Last refresh {when(status?.lastRefresh ?? null)}
          </div>
          {unpriced.length > 0 && <div className="mt-2"><Unpriced tick={tick} onFixed={load} /></div>}
        </Box>
        <Box title="Latest alerts" right={<Pill onClick={() => go('alerts')}>All</Pill>}>
          {log.slice(0, 3).map((l, n) => <div key={n} className="py-0.5 text-[12px] text-white/85">{l.title} <span className="text-faint">· {when(l.at)}</span></div>)}
          {!log.length && <div className="text-[12px] text-muted">None yet.</div>}
        </Box>
      </div>
    </div>
  )
}

export function BriefCentre({ tick }: { tick: number }) {
  const [b, setB] = useState<Brief | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => void call('tickr.brief').then(setB, fail), [tick])
  if (!b) return <div className="text-[12px] text-faint">Preparing your briefing…</div>
  return (
    <div className="space-y-3" data-testid="tickr-brief">
      <div className="flex items-center gap-2 text-[11.5px] text-faint">
        Built {when(b.generatedAt)} from your ledger and cached market data.
        <Pill onClick={() => (setBusy(true), void call('tickr.brief', true).then(setB, fail).finally(() => setBusy(false)))}>{busy ? 'Writing…' : 'Write AI summary (uses AI and news credits)'}</Pill>
      </div>
      {b.note && <div className="text-[12px] text-amber">{b.note}</div>}
      {b.ai && (
        <Box title="AI interpretation — check it against the facts below">
          <div className="whitespace-pre-wrap text-[12.5px] text-white/90">{b.ai}</div>
        </Box>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {b.sections.map((s) => (
          <Box key={s.title} title={s.title}>
            {s.lines.map((l, n) => (
              <div key={n} className="border-b border-white/[0.06] py-1.5 last:border-0">
                <div className="text-[12.5px] text-white/90">{l.text}</div>
                <div className="text-[11px] text-faint">Evidence: {l.evidence}{l.asOf ? ` · ${when(l.asOf)}` : ''}</div>
              </div>
            ))}
            {!s.lines.length && <div className="text-[12px] text-muted">Nothing to report.</div>}
          </Box>
        ))}
      </div>
    </div>
  )
}

export function AlertsCentre({ tick, children }: { tick: number; children: ReactNode }) {
  const [a, setA] = useState<AlertSettings | null>(null)
  const [log, setLog] = useState<{ title: string; at: string }[]>([])
  const [n, setN] = useState({ symbol: '', op: 'above' as 'above' | 'below', price: '' })
  useEffect(() => {
    void call('tickr.alerts').then(setA, fail)
    void call('tickr.alertLog').then(setLog, fail)
  }, [tick])
  const save = (levels: AlertSettings['levels']) => void call('tickr.setAlerts', { levels }).then(setA, fail)
  return (
    <div className="space-y-3" data-testid="tickr-alerts">
      <div className="grid gap-3 lg:grid-cols-2">
        <Box title="Price levels (US and TSX symbols)">
          <div className="flex flex-wrap gap-2">
            <input className="hud-input !w-24" placeholder="Symbol" value={n.symbol} onChange={(e) => setN({ ...n, symbol: e.target.value.toUpperCase() })} data-testid="level-symbol" />
            <select className="hud-input !w-24" value={n.op} onChange={(e) => setN({ ...n, op: e.target.value as 'above' | 'below' })}><option value="above">above</option><option value="below">below</option></select>
            <input className="hud-input !w-24" type="number" placeholder="Price" value={n.price} onChange={(e) => setN({ ...n, price: e.target.value })} data-testid="level-price" />
            <Pill onClick={() => a && n.symbol && Number(n.price) > 0 && (save([...a.levels, { symbol: n.symbol, exchange: '', op: n.op, price: Number(n.price) }]), setN({ ...n, symbol: '', price: '' }))}>Add</Pill>
          </div>
          {a?.levels.map((l, k) => (
            <div key={k} className="mt-1 flex items-center gap-2 text-[12.5px] text-white/85">
              {l.symbol} {l.op} {l.price}
              <button className="ml-auto text-faint hover:text-ink" onClick={() => save(a.levels.filter((_, x) => x !== k))} aria-label="Remove">×</button>
            </div>
          ))}
          <div className="mt-2 text-[11px] text-faint">Checked after each price refresh. Each level fires once. For a Toronto listing, use the holding’s daily-move alert.</div>
        </Box>
        <Box title="History">
          <div className="max-h-48 overflow-y-auto">
            {log.map((l, k) => <div key={k} className="py-0.5 text-[12px] text-white/85">{l.title} <span className="text-faint">· {when(l.at)}</span></div>)}
            {!log.length && <div className="text-[12px] text-muted">No alert has fired yet.</div>}
          </div>
        </Box>
      </div>
      {children}
    </div>
  )
}

export function ManualTrade({ onDone }: { onDone: () => void }) {
  const [t, setT] = useState({ symbol: '', shares: '', target: '', stop: '', thesis: '' })
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<Awaited<ReturnType<typeof call<'paper.journal'>>>>([])
  const load = () => void call('paper.journal', { outcome: 'open' }).then(setOpen, () => undefined)
  useEffect(load, [])
  const set = (k: keyof typeof t) => (e: { target: { value: string } }) => setT({ ...t, [k]: k === 'symbol' ? e.target.value.toUpperCase() : e.target.value })
  const run = (p: Promise<string>) => (setBusy(true), void p.then((m) => (toast(m, 'info'), load(), onDone()), fail).finally(() => setBusy(false)))
  return (
    <Box title="Place your own simulated trade" testid="manual-trade">
      <div className="flex flex-wrap gap-2">
        <input className="hud-input !w-24" placeholder="US symbol" value={t.symbol} onChange={set('symbol')} data-testid="mt-symbol" />
        <input className="hud-input !w-24" type="number" step={1} min={1} placeholder="Shares" value={t.shares} onChange={set('shares')} data-testid="mt-shares" />
        <input className="hud-input !w-28" type="number" placeholder="Target price" value={t.target} onChange={set('target')} data-testid="mt-target" />
        <input className="hud-input !w-28" type="number" placeholder="Stop price" value={t.stop} onChange={set('stop')} data-testid="mt-stop" />
        <input className="hud-input !w-auto flex-1" placeholder="Thesis: why, and what would prove you wrong" value={t.thesis} onChange={set('thesis')} data-testid="mt-thesis" />
        <button className="hud-btn primary" data-testid="mt-buy" disabled={busy || !t.symbol || !t.shares || !t.target || !t.stop || !t.thesis} onClick={() => run(call('paper.manualEntry', { symbol: t.symbol, exchange: '', shares: Number(t.shares), target: Number(t.target), stop: Number(t.stop), thesis: t.thesis }))}>Buy (simulated)</button>
      </div>
      {open.map((r) => (
        <div key={r.id} className="mt-1.5 flex items-center gap-2 text-[12px] text-white/85">
          {r.symbol} open position
          <button className="hud-btn !py-0.5 !text-[11px]" disabled={busy} onClick={() => run(call('paper.manualExit', r.id))}>Sell all</button>
        </div>
      ))}
    </Box>
  )
}

export function DataHealth({ tick, status, children }: { tick: number; status: MarketStatus | null; children: ReactNode }) {
  const [i, setI] = useState<PortfolioIntel | null>(null)
  useEffect(() => void call('tickr.intel').then(setI, fail), [tick])
  return (
    <div className="space-y-3" data-testid="tickr-health">
      <Box title="Data health">
        <div className="text-[12px] text-muted">
          Twelve Data: {status?.twelveData ? `connected, ${status.plan ?? 'unknown'} plan, ${status.usedToday}${status.dailyLimit ? `/${status.dailyLimit}` : ''} credits today` : 'not connected'} · Alpha Vantage: {status?.alphaVantage.configured ? `${status.alphaVantage.usedToday}/${status.alphaVantage.dailyLimit} today` : 'not connected'} · last refresh {when(status?.lastRefresh ?? null)}
        </div>
        {status?.lastError && <div className="mt-1 text-[12px] text-amber">{status.lastError}</div>}
        {i?.holdings.map((h) => (
          <div key={h.id} className="mt-1 flex flex-wrap gap-2 text-[12px] text-white/85">
            <span className="w-28">{h.symbol} {h.exchange || 'US'}</span>
            <span className={h.stamp.freshness === 'unavailable' || h.stamp.freshness === 'stale' ? 'text-amber' : 'text-ok'}>{h.stamp.freshness}</span>
            <span className="text-faint">{when(h.stamp.asOf)} · {h.stamp.source} {h.stamp.note ?? ''}</span>
          </div>
        ))}
      </Box>
      {children}
    </div>
  )
}
