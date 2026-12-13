// TICKR PAPER TRADING LAB, TRADING JOURNAL, RELIABILITY CENTRE and STRATEGY PERFORMANCE. Everything here
// is a simulation (labelled SIMULATED), read from the paper.* records: the separate paper ledger, the
// permanent decision journal and the versioned strategies. Nothing here touches real holdings or money.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Download, FlaskConical, Loader2, Play, RotateCcw, Search, SkipBack, SkipForward } from 'lucide-react'
import type { DecisionDetail, JournalRow, PaperOverview, PaperPerformance, PaperSettings, PerfStats, ReplayFrame, WindowStats } from '@shared/finance/paper'
import { MICRO, SIMULATED } from '@shared/finance/paper'
import { call, errText } from '../../lib/rpc'
import { toast } from '../../state/store'
import { LineChart, SERIES } from '../charts'
import { CompanyLogo, SessionPulse, SimBadge, Ticker } from './brand'

const usd = (m: number | null | undefined, signed = false) => (m === null || m === undefined ? '—' : `${signed && m > 0 ? '+' : m < 0 ? '−' : ''}$${Math.abs(m / MICRO).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const px = (m: number | null | undefined) => (m === null || m === undefined ? '—' : `$${(m / MICRO).toFixed(2)}`)
const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
const plain = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`)
const sh = (m: number | null | undefined) => (m === null || m === undefined ? '—' : (m / MICRO).toLocaleString('en-US', { maximumFractionDigits: 0 }))
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const tone = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? 'text-ink' : v > 0 ? 'text-ok' : 'text-crimson')

function useData<T>(load: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = () => void load().then((d) => (setData(d), setError(null)), (e) => setError(errText(e)))
  useEffect(() => {
    reload()
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && reload())
    return off
  }, deps)
  return { data, error, reload }
}

export const Panel = ({ title, right, children, className = '', testid }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string; testid?: string }) => (
  <section className={`rounded-md border border-white/[0.07] bg-[linear-gradient(165deg,rgba(18,30,48,0.72),rgba(6,12,22,0.6))] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-sm ${className}`} data-testid={testid}>
    <div className="mb-2.5 flex items-center gap-2">
      <h3 className="font-display text-[10.5px] tracking-[0.2em] text-[#9fd8ff] uppercase">{title}</h3>
      <div className="ml-auto flex items-center gap-1.5">{right}</div>
    </div>
    {children}
  </section>
)
export const Metric = ({ label, value, sub, cls = 'text-ink', testid }: { label: string; value: ReactNode; sub?: ReactNode; cls?: string; testid?: string }) => (
  <div className="rounded-md border border-white/[0.06] bg-black/25 px-3 py-2" data-testid={testid}>
    <div className="text-[9.5px] tracking-[0.16em] text-faint uppercase">{label}</div>
    <div className={`mt-0.5 font-display text-[19px] tabular-nums ${cls}`}>{value}</div>
    {sub && <div className="text-[10.5px] text-muted">{sub}</div>}
  </div>
)
const Btn = ({ children, onClick, busy, primary, testid, disabled }: { children: ReactNode; onClick: () => void; busy?: boolean; primary?: boolean; testid?: string; disabled?: boolean }) => (
  <button className={`hud-btn inline-flex items-center gap-1.5 !text-[11px] ${primary ? 'primary' : ''}`} onClick={onClick} disabled={busy || disabled} data-testid={testid}>
    {busy && <Loader2 size={11} className="animate-spin" />}
    {children}
  </button>
)
const StatusChip = ({ s }: { s: JournalRow['status'] }) => {
  const c = s === 'win' ? 'border-ok/40 text-ok' : s === 'loss' ? 'border-crimson/40 text-crimson' : s === 'open' || s === 'pending' ? 'border-[#5fe3ff]/40 text-[#5fe3ff]' : 'border-white/15 text-faint'
  return <span className={`inline-flex rounded-sm border px-1.5 py-px text-[9.5px] tracking-wider uppercase ${c}`}>{s === 'no-trade' ? 'no trade' : s}</span>
}

// ================================================================ PAPER TRADING LAB
export function PaperLab({ openDecision }: { openDecision: (id: string) => void }) {
  const ov = useData(() => call('paper.overview'))
  const recent = useData(() => call('paper.journal', { outcome: 'all', limit: 12 }))
  const perf = useData(() => call('paper.performance'))
  const [busy, setBusy] = useState<string | null>(null)
  const [settings, setSettings] = useState(false)
  const run = async (k: string, f: () => Promise<unknown>, ok?: (r: unknown) => string) => {
    setBusy(k)
    try {
      const r = await f()
      if (ok) toast(ok(r), 'info')
      ov.reload()
      recent.reload()
      perf.reload()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  if (ov.error) return <p className="text-[12.5px] text-amber">{ov.error}</p>
  if (!ov.data) return null
  const o: PaperOverview = ov.data
  const s = o.state
  return (
    <div className="space-y-3" data-testid="paper-lab">
      <div className="relative overflow-hidden rounded-md border border-[#b49cff]/25 bg-[radial-gradient(ellipse_at_top_left,rgba(120,90,255,0.18),transparent_55%),linear-gradient(160deg,rgba(18,22,44,0.9),rgba(6,10,20,0.85))] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <FlaskConical size={20} className="text-[#cbb8ff]" />
          <div>
            <div className="font-display text-[13px] tracking-[0.28em] text-ink uppercase">Paper Trading Lab</div>
            <div className="text-[11px] text-muted">{SIMULATED}. JARVIS researches, decides and trades on its own in a separate virtual account.</div>
          </div>
          <SimBadge />
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <SessionPulse open={o.session.open} label={o.session.open ? 'US market open' : o.session.reason} />
            <Btn busy={busy === 'cycle'} onClick={() => void run('cycle', () => call('paper.cycle'), (r) => String(r).slice(0, 200))} testid="paper-run">
              <Play size={11} /> Run a cycle now
            </Btn>
            <Btn onClick={() => setSettings((x) => !x)}>Risk &amp; costs</Btn>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
          <Metric label="Portfolio value" value={usd(s.equityMicro)} testid="paper-equity" />
          <Metric label="Total return" value={pct(s.totalReturn, 2)} cls={tone(s.totalReturn)} sub={`from ${usd(s.startingMicro)}`} />
          <Metric label="Today" value={s.dayChangeMicro === null ? '—' : usd(s.dayChangeMicro, true)} cls={tone(s.dayChangeMicro)} sub={s.dayChangeMicro === null ? 'needs yesterday’s close' : undefined} />
          <Metric label="Cash" value={usd(s.cashMicro)} testid="paper-cash" />
          <Metric label="Invested" value={usd(s.investedMicro)} sub={`${s.positions.length} position(s)`} />
          <Metric label="Positions value" value={usd(s.positionsMicro)} />
          <Metric label="Unrealised P/L" value={usd(s.unrealizedMicro, true)} cls={tone(s.unrealizedMicro)} />
          <Metric label="Realised P/L" value={usd(s.realizedMicro, true)} cls={tone(s.realizedMicro)} sub={`fees ${usd(s.feesMicro)}`} />
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-faint">
          <span>
            Strategy: {o.strategy.name} v{o.strategy.version}
            {o.candidates.length ? ` · forward-testing v${o.candidates.map((c) => c.version).join(', v')}` : ''}
          </span>
          <span>Market data: {o.dataConfigured ? `${o.credits.used}${o.credits.limit ? ` / ${o.credits.limit}` : ''} credits today` : 'not connected (Data source)'}</span>
          <span>Last cycle: {o.lastCycle ? `${when(o.lastCycle.at)} — ${o.lastCycle.summary}` : 'not run yet'}</span>
          {s.unpriced.length > 0 && <span className="text-amber">No current price for {s.unpriced.join(', ')}: valued at cost</span>}
        </div>
      </div>
      {settings && <LabSettings s={o.settings} onSaved={() => (ov.reload(), setSettings(false))} />}
      <div className="grid gap-3 xl:grid-cols-[1.4fr_1fr]">
        <Panel title="Open positions" right={<SimBadge />} testid="paper-positions">
          {s.positions.length ? (
            <table className="w-full text-[12px] tabular-nums">
              <thead className="text-[10px] tracking-wider text-faint uppercase">
                <tr>
                  <th className="pb-1 text-left font-normal">Company</th>
                  <th className="text-right font-normal">Shares</th>
                  <th className="text-right font-normal">Avg cost</th>
                  <th className="text-right font-normal">Price</th>
                  <th className="text-right font-normal">Value</th>
                  <th className="text-right font-normal">P/L</th>
                </tr>
              </thead>
              <tbody>
                {s.positions.map((p) => (
                  <tr key={`${p.symbol}:${p.exchange}`} className="border-t border-white/5 hover:bg-white/[0.02]">
                    <td className="py-1.5">
                      <Ticker symbol={p.symbol} exchange={p.exchange} onClick={p.decisionId ? () => openDecision(p.decisionId!) : undefined} size={22} />
                    </td>
                    <td className="text-right">{sh(p.qtyMicro)}</td>
                    <td className="text-right">{px(p.avgMicro)}</td>
                    <td className="text-right" title={p.markAsOf ? `${p.markSource} · ${new Date(p.markAsOf).toLocaleString()}` : 'no price'}>
                      {px(p.markMicro)} {p.stale && <span className="text-[9.5px] text-amber">stale</span>}
                    </td>
                    <td className="text-right">{usd(p.valueMicro)}</td>
                    <td className={`text-right ${tone(p.unrealizedMicro)}`}>
                      {usd(p.unrealizedMicro, true)}
                      <div className="text-[10px]">{pct(p.costMicro ? p.unrealizedMicro / p.costMicro : null)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12.5px] text-muted">No open positions. JARVIS trades only when a company meets its strategy’s criteria and every risk limit — deciding not to trade is normal.</p>
          )}
          {o.orders.length > 0 && (
            <div className="mt-2 border-t border-white/5 pt-2 text-[11.5px]">
              <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">Open simulated orders</div>
              {o.orders.map((x) => (
                <div key={x.id} className="flex items-center gap-2">
                  <CompanyLogo symbol={x.symbol} exchange={x.exchange} size={16} />
                  {x.side.toUpperCase()} {sh(x.qtyMicro)} {x.symbol} · {x.status} ({sh(x.filledMicro)} filled) · {when(x.createdAt)}
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Latest decisions" testid="paper-decisions">
          {recent.data?.length ? (
            recent.data.map((d) => (
              <button key={d.id} className="flex w-full items-center gap-2 border-t border-white/5 py-1.5 text-left first:border-0 hover:bg-white/[0.02]" onClick={() => openDecision(d.id)}>
                <CompanyLogo symbol={d.symbol} exchange={d.exchange} size={20} name={d.company} />
                <span className="min-w-0 flex-1">
                  <span className="text-[12px] text-ink">
                    {d.symbol} <span className="text-faint">· {when(d.at)}</span>
                  </span>
                  <span className="block truncate text-[11px] text-muted">{d.thesis}</span>
                </span>
                <StatusChip s={d.status} />
              </button>
            ))
          ) : (
            <p className="text-[12.5px] text-muted">No decisions yet. The lab runs every 15 minutes while US markets are open{o.session.open ? '' : ` (now: ${o.session.reason.toLowerCase()})`}.</p>
          )}
        </Panel>
      </div>
      {perf.data && perf.data.curve.length >= 2 && (
        <Panel title={`Equity vs ${perf.data.benchmark}`} right={<SimBadge />}>
          <EquityChart p={perf.data} />
        </Panel>
      )}
      {perf.data && (
        <Panel title="Lab activity">
          {perf.data.cycles.length ? (
            perf.data.cycles.slice(0, 8).map((c, i) => (
              <div key={i} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                <span className="text-faint">{when(c.at)}</span> <span className="text-ink/90">{c.summary}</span>
                {c.notes.length > 0 && <span className="text-muted"> — {c.notes.slice(0, 4).join('; ')}</span>}
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No cycles yet.</p>
          )}
        </Panel>
      )}
      <div className="flex justify-end">
        <Btn busy={busy === 'reset'} onClick={() => confirm('Start a new simulated account? The current account and its full history are kept (closed), never deleted.') && void run('reset', () => call('paper.reset'), () => 'New simulated account opened')}>
          <RotateCcw size={11} /> Start a new simulated account
        </Btn>
      </div>
    </div>
  )
}

function LabSettings({ s, onSaved }: { s: PaperSettings; onSaved: () => void }) {
  const [f, setF] = useState(s)
  const [busy, setBusy] = useState(false)
  const pctIn = (label: string, v: number, set: (x: number) => void, hint: string) => (
    <label className="space-y-0.5 text-[11.5px]">
      <span className="text-muted">{label}</span>
      <input className="hud-input w-full" type="number" step={0.5} value={+(v * 100).toFixed(2)} onChange={(e) => set(Number(e.target.value) / 100)} aria-label={label} />
      <span className="block text-[10px] text-faint">{hint}</span>
    </label>
  )
  const r = f.risk
  const c = f.costs
  const setR = (k: keyof typeof r, v: number) => setF({ ...f, risk: { ...r, [k]: v } })
  const setC = (k: keyof typeof c, v: number) => setF({ ...f, costs: { ...c, [k]: v } })
  return (
    <Panel title="Risk limits and execution costs" testid="paper-settings">
      <div className="grid gap-3 md:grid-cols-4">
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Starting capital (USD)</span>
          <input className="hud-input w-full" type="number" min={1000} step={1000} value={f.startingCash} onChange={(e) => setF({ ...f, startingCash: Number(e.target.value) })} />
          <span className="block text-[10px] text-faint">Applies to the next new account.</span>
        </label>
        {pctIn('Max position size %', r.maxPositionPct, (v) => setR('maxPositionPct', v), 'of portfolio value')}
        {pctIn('Max portfolio exposure %', r.maxExposurePct, (v) => setR('maxExposurePct', v), 'all positions together')}
        {pctIn('Max sector exposure %', r.maxSectorPct, (v) => setR('maxSectorPct', v), 'unknown sectors count as one')}
        {pctIn('Max loss per position %', r.maxLossPerPositionPct, (v) => setR('maxLossPerPositionPct', v), 'if the stop is hit (sizes positions)')}
        {pctIn('Max drawdown %', r.maxDrawdownPct, (v) => setR('maxDrawdownPct', v), 'from the peak; then no new entries')}
        {pctIn('Cash reserve %', r.cashReservePct, (v) => setR('cashReservePct', v), 'always kept in cash')}
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Max open positions</span>
          <input className="hud-input w-full" type="number" min={1} max={50} value={r.maxOpenPositions} onChange={(e) => setR('maxOpenPositions', Number(e.target.value))} />
        </label>
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Commission $/share</span>
          <input className="hud-input w-full" type="number" step={0.001} value={c.perShare} onChange={(e) => setC('perShare', Number(e.target.value))} />
          <span className="block text-[10px] text-faint">min ${c.minPerOrder}/order</span>
        </label>
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Spread (bps)</span>
          <input className="hud-input w-full" type="number" value={c.spreadBps} onChange={(e) => setC('spreadBps', Number(e.target.value))} />
          <span className="block text-[10px] text-faint">used when no bid/ask (labelled estimated)</span>
        </label>
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Slippage (bps)</span>
          <input className="hud-input w-full" type="number" value={c.slippageBps} onChange={(e) => setC('slippageBps', Number(e.target.value))} />
        </label>
        {pctIn('Max share of daily volume %', c.maxParticipation, (v) => setC('maxParticipation', v), 'larger orders fill partially')}
        <label className="space-y-0.5 text-[11.5px]">
          <span className="text-muted">Companies scanned per cycle</span>
          <input className="hud-input w-full" type="number" min={0} max={20} value={f.scanPerCycle} onChange={(e) => setF({ ...f, scanPerCycle: Number(e.target.value) })} />
          <span className="block text-[10px] text-faint">each uses market-data credits</span>
        </label>
        <label className="space-y-0.5 text-[11.5px] md:col-span-2">
          <span className="text-muted">Universe (tickers scanned besides your watchlist)</span>
          <input className="hud-input w-full" value={f.universe.join(', ')} onChange={(e) => setF({ ...f, universe: e.target.value.split(/[,\s]+/).filter(Boolean) })} />
          <span className="block text-[10px] text-faint">Your data plan has no market-wide screener, so the lab scans this list in rotation.</span>
        </label>
        <label className="flex items-center gap-2 text-[11.5px]">
          <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Lab runs on its own
        </label>
        <label className="flex items-center gap-2 text-[11.5px]">
          <input type="checkbox" checked={f.aiReviews} onChange={(e) => setF({ ...f, aiReviews: e.target.checked })} /> AI-written post-trade notes (labelled)
        </label>
      </div>
      <div className="mt-2 flex gap-2">
        <Btn primary busy={busy} onClick={() => (setBusy(true), void call('paper.setSettings', f).then(() => (toast('Saved (recorded in the lab’s audit trail)', 'info'), onSaved()), (e) => toast(errText(e), 'error')).finally(() => setBusy(false)))} testid="paper-save-settings">
          Save
        </Btn>
      </div>
    </Panel>
  )
}

function EquityChart({ p }: { p: PaperPerformance }) {
  const first = p.curve[0]
  const b0 = p.curve.find((x) => x.benchmarkMicro)?.benchmarkMicro ?? null
  const series: { id: string; label: string; color: string; points: { x: number; y: number }[] }[] = [{ id: 'e', label: 'JARVIS (simulated)', color: SERIES[0], points: p.curve.map((x) => ({ x: Date.parse(x.day), y: (x.equityMicro / first.equityMicro - 1) * 100 })) }]
  if (b0) series.push({ id: 'b', label: `${p.benchmark} (buy & hold)`, color: SERIES[1], points: p.curve.filter((x) => x.benchmarkMicro).map((x) => ({ x: Date.parse(x.day), y: (x.benchmarkMicro! / b0 - 1) * 100 })) })
  return <LineChart title="Cumulative return, %" height={200} zeroBase={false} series={series} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => `${y.toFixed(1)}%`} />
}

// ================================================================ TRADING JOURNAL (+ history, replay, export)
export function TradingJournal({ focus, setFocus }: { focus: string | null; setFocus: (id: string | null) => void }) {
  const [q, setQ] = useState('')
  const [outcome, setOutcome] = useState<'all' | 'win' | 'loss' | 'open' | 'no-trade'>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const list = useData(() => call('paper.journal', { outcome, q: q || undefined, from: from || undefined, to: to ? `${to}T23:59:59Z` : undefined, limit: 500 }), [outcome, q, from, to])
  const exp = async (kind: 'json' | 'csv') => {
    const data = (await call('paper.export')) as { decisions: JournalRow[]; ledger: unknown[]; events: unknown[] }
    let blob: Blob
    if (kind === 'json') blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    else {
      const rows = (list.data ?? []).map((d) => [d.at, d.symbol, d.company, d.kind, d.status, d.strategyId, d.strategyVersion, px(d.entryMicro), px(d.stopMicro), px(d.targetMicro), sh(d.qtyMicro), d.trade ? (d.trade.pnlMicro / MICRO).toFixed(2) : '', d.trade ? (d.trade.ret * 100).toFixed(2) : '', d.trade?.exitReason ?? '', d.thesis])
      const csv = [['simulated: no real money'], ['time', 'symbol', 'company', 'kind', 'status', 'strategy', 'version', 'entry', 'stop', 'target', 'shares', 'pnl_usd', 'return_pct', 'exit_reason', 'thesis'], ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
      blob = new Blob([csv], { type: 'text/csv' })
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tickr-paper-trading.${kind}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(340px,440px)_1fr]" data-testid="paper-journal">
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={12} className="absolute top-2 left-2 text-faint" />
            <input className="hud-input w-full !pl-6" placeholder="Company, ticker or thesis…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the journal" />
          </div>
          <Btn onClick={() => void exp('csv')}>
            <Download size={11} /> CSV
          </Btn>
          <Btn onClick={() => void exp('json')}>JSON</Btn>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {(['all', 'open', 'win', 'loss', 'no-trade'] as const).map((x) => (
            <button key={x} onClick={() => setOutcome(x)} aria-pressed={outcome === x} className={`rounded-sm border px-2 py-0.5 ${outcome === x ? 'border-[#5fe3ff]/50 text-[#5fe3ff]' : 'border-white/10 text-muted'}`}>
              {x === 'all' ? 'All' : x === 'win' ? 'Winning' : x === 'loss' ? 'Losing' : x === 'open' ? 'Open' : 'No trade'}
            </button>
          ))}
          <input type="date" className="hud-input !h-7 !py-0 text-[11px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className="hud-input !h-7 !py-0 text-[11px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
        <div className="text-[10.5px] text-faint">{list.data?.length ?? 0} decision(s) · permanent, append-only records</div>
        <div className="space-y-1">
          {list.data?.map((d) => (
            <button key={d.id} onClick={() => setFocus(d.id)} className={`flex w-full items-center gap-2 rounded-sm border px-2.5 py-2 text-left ${focus === d.id ? 'border-[#5fe3ff]/40 bg-[#5fe3ff]/5' : 'border-white/[0.06] hover:bg-white/[0.03]'}`} data-testid={`journal-${d.symbol}`}>
              <CompanyLogo symbol={d.symbol} exchange={d.exchange} size={24} name={d.company} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[12px] text-ink">
                  {d.symbol} <span className="text-faint">{when(d.at)}</span>
                </span>
                <span className="block truncate text-[11px] text-muted">{d.thesis}</span>
              </span>
              <span className="text-right">
                <StatusChip s={d.status} />
                {d.trade && <div className={`mt-0.5 text-[10.5px] tabular-nums ${tone(d.trade.pnlMicro)}`}>{pct(d.trade.ret)}</div>}
              </span>
            </button>
          ))}
          {list.data && !list.data.length && <p className="text-[12px] text-faint">No decisions match.</p>}
        </div>
      </div>
      {focus ? <DecisionView id={focus} /> : <p className="text-[12.5px] text-muted">Select a decision to see its thesis, evidence, how it evolved, and how it turned out.</p>}
    </div>
  )
}

function List({ title, items, tone: t }: { title: string; items: string[]; tone?: string }) {
  if (!items.length) return null
  return (
    <div>
      <div className="text-[10px] tracking-wider text-faint uppercase">{title}</div>
      <ul className={`mt-0.5 space-y-0.5 text-[12px] ${t ?? 'text-ink/85'}`}>
        {items.map((x, i) => (
          <li key={i}>• {x}</li>
        ))}
      </ul>
    </div>
  )
}

function DecisionView({ id }: { id: string }) {
  const d = useData(() => call('paper.detail', id), [id])
  const r = useData(() => call('paper.replay', id), [id])
  if (d.error) return <p className="text-[12px] text-amber">{d.error}</p>
  if (!d.data) return null
  const v: DecisionDetail = d.data
  const x = v.decision
  const review = v.events.find((e) => e.kind === 'review')?.payload as Record<string, unknown> | undefined
  const during = v.events.filter((e) => ['update', 'risk', 'outage', 'exit-signal', 'note'].includes(e.kind))
  return (
    <div className="space-y-3" data-testid="paper-decision">
      <Panel title={x.kind === 'entry' ? 'Decision to enter' : 'Decision not to trade'} right={<SimBadge />}>
        <div className="flex items-start gap-3">
          <CompanyLogo symbol={x.symbol} exchange={x.exchange} size={44} name={x.company} />
          <div className="min-w-0 flex-1">
            <div className="text-[15px] text-ink">
              {x.company} <span className="text-muted">({x.symbol})</span>
            </div>
            <div className="text-[11px] text-faint">
              Decision {x.id.slice(0, 8)} · {new Date(x.at).toLocaleString()} · strategy {x.strategyId} v{x.strategyVersion}
              {x.sector ? ` · ${x.sector}` : ''}
            </div>
            <p className="mt-1.5 text-[12.5px] text-ink/90">{x.thesis}</p>
          </div>
        </div>
        {x.kind === 'entry' && (
          <div className="mt-2.5 grid grid-cols-3 gap-2 md:grid-cols-6">
            <Metric label="Price at decision" value={px(x.marketPriceMicro)} />
            <Metric label="Proposed entry" value={px(x.entryMicro)} />
            <Metric label="Target" value={px(x.targetMicro)} cls="text-ok" />
            <Metric label="Stop-loss" value={px(x.stopMicro)} cls="text-crimson" />
            <Metric label="Size" value={`${sh(x.qtyMicro)} sh`} />
            <Metric label="Confidence" value={plain(x.confidence, 0)} sub={`hold ≤ ${x.holdingDays} days`} />
          </div>
        )}
        <div className="mt-2.5 grid gap-3 md:grid-cols-2">
          <List title="Decision checks" items={x.reasons} />
          <div className="space-y-2">
            <List title="Bullish scenario" items={x.bull} tone="text-ok/90" />
            <List title="Bearish scenario" items={x.bear} tone="text-crimson/90" />
            <List title="Identified risks" items={x.risks} />
          </div>
        </div>
        {x.evidence.length > 0 && (
          <div className="mt-2">
            <div className="text-[10px] tracking-wider text-faint uppercase">Supporting evidence</div>
            <div className="mt-1 grid gap-x-3 gap-y-0.5 text-[11.5px] md:grid-cols-2">
              {x.evidence.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-muted">{e.label}</span>
                  <span className="text-ink/90">{e.value}</span>
                  {e.points !== undefined && <span className={`ml-auto tabular-nums ${tone(e.points)}`}>{e.points > 0 ? '+' : ''}{e.points}</span>}
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-2 text-[11px] text-muted">
          <span className="text-faint">News considered: </span>
          {x.news.length ? x.news.map((n, i) => <span key={i}>{i ? ' · ' : ''}<a className="text-accent hover:underline" href={n.url} onClick={(e) => (e.preventDefault(), void call('app.openExternal', n.url))}>{n.title}</a> ({n.source})</span>) : 'none'}
        </div>
        <div className="mt-1 text-[10.5px] text-faint">Data: {x.sources.map((s) => `${s.what} — ${s.source}${s.asOf ? ` @ ${new Date(s.asOf).toLocaleString()}` : ''}`).join(' · ')}</div>
      </Panel>
      {x.kind === 'entry' && (
        <Panel title="During the trade">
          {v.fills.map((f) => (
            <div key={f.id} className="border-t border-white/5 py-1 text-[11.5px] tabular-nums first:border-0">
              <span className="text-faint">{when(f.at)}</span> <span className="text-ink">{f.kind === 'buy' ? 'Bought' : 'Sold'} {sh(f.qtyMicro)} @ {px(f.priceMicro)}</span> <span className="text-muted">(market {px(f.refPriceMicro)}; fees {usd(f.feesMicro)}, spread {usd(f.spreadMicro)}, slippage {usd(f.slippageMicro)}; price {f.priceSource} {f.priceAsOf ? new Date(f.priceAsOf).toLocaleTimeString() : ''})</span>
              {f.realizedMicro !== null && <span className={tone(f.realizedMicro)}> realised {usd(f.realizedMicro, true)}</span>}
              {f.estimated.length > 0 && <div className="text-[10px] text-amber/90">Estimated: {f.estimated.join('; ')}</div>}
            </div>
          ))}
          {during.map((e) => (
            <div key={e.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
              <span className="text-faint">{when(e.at)}</span> <span className="text-ink">{e.kind === 'update' ? 'Update' : e.kind === 'risk' ? 'Risk adjusted' : e.kind === 'outage' ? 'Data outage' : e.kind === 'exit-signal' ? 'Exit signal' : 'Note'}</span>
              {e.priceMicro && <span className="text-muted"> · price {px(e.priceMicro)}</span>}
              {e.kind === 'update' && <span className="text-muted"> · unrealised {usd(Number(e.payload.unrealizedMicro), true)} · thesis {String(e.payload.thesisStatus)}{e.payload.assessmentChange ? ` · ${String(e.payload.assessmentChange)}` : ''}</span>}
              {(e.kind === 'risk' || e.kind === 'exit-signal') && <span className="text-muted"> · {String(e.payload.reason)}</span>}
              {e.kind === 'outage' && <span className="text-amber"> · {String(e.payload.what)}</span>}
            </div>
          ))}
          {!v.fills.length && !during.length && <p className="text-[12px] text-faint">No fills yet.</p>}
        </Panel>
      )}
      {v.trade && review && (
        <Panel title="After closing — post-trade review">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <Metric label="Realised P/L" value={usd(v.trade.pnlMicro, true)} cls={tone(v.trade.pnlMicro)} />
            <Metric label="Return" value={pct(v.trade.ret)} cls={tone(v.trade.ret)} />
            <Metric label="Expected" value={pct(v.trade.expectedRet)} />
            <Metric label="Difference" value={pct(review.difference as number | null)} />
            <Metric label="Fees + friction" value={usd(Number(review.feesMicro) + Number(review.frictionMicro))} />
          </div>
          <div className="mt-2 grid gap-2 text-[12px] md:grid-cols-2">
            <div>
              <span className="text-faint">Exit: </span>
              {v.trade.exitReason} · closed {when(v.trade.closedAt)}
            </div>
            <div>
              <span className="text-faint">Thesis supported: </span>
              {review.thesisSupported ? 'yes' : 'no'}
            </div>
            <div>
              <span className="text-faint">Entry timing: </span>
              {String(review.entryTiming)}
            </div>
            <div>
              <span className="text-faint">Exit timing: </span>
              {String(review.exitTiming)}
            </div>
            <div>
              <span className="text-faint">Risk management: </span>
              {String(review.riskManagement)}
            </div>
          </div>
          <div className="mt-2 grid gap-3 md:grid-cols-3">
            <List title="What worked" items={(review.successful as string[]) ?? []} tone="text-ok/90" />
            <List title="Wrong assumptions / errors" items={(review.errors as string[]) ?? []} tone="text-crimson/90" />
            <List title="Lessons" items={(review.lessons as string[]) ?? []} />
          </div>
          {typeof review.narrative === 'string' && (
            <div className="mt-2 rounded-sm border border-[#b49cff]/30 px-2.5 py-1.5 text-[12px] text-ink/85">
              <div className="text-[9.5px] tracking-wider text-[#cbb8ff] uppercase">{String(review.narrativeBy)}</div>
              {review.narrative}
            </div>
          )}
        </Panel>
      )}
      {r.data && r.data.length > 1 && <Replay frames={r.data} />}
    </div>
  )
}

/** Step through the decision as it happened: each frame uses only what had been recorded by then. */
function Replay({ frames }: { frames: ReplayFrame[] }) {
  const [i, setI] = useState(0)
  const f = frames[i]
  const prices = frames.map((x) => x.priceMicro).filter((x): x is number => x !== null)
  const lo = Math.min(...prices, ...frames.map((x) => x.stopMicro ?? Infinity)) * 0.995
  const hi = Math.max(...prices, ...frames.map((x) => x.targetMicro ?? -Infinity)) * 1.005
  const W = 520
  const H = 120
  const y = (v: number) => H - 8 - ((v - lo) / (hi - lo || 1)) * (H - 16)
  const xs = (k: number) => 10 + (k / Math.max(1, frames.length - 1)) * (W - 20)
  const visible = frames.slice(0, i + 1)
  return (
    <Panel title="Trade replay" right={<span className="text-[10.5px] text-faint">only what was known at each moment</span>} testid="paper-replay">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Replay of price, stop and target">
        {f.stopMicro && <line x1={0} x2={W} y1={y(f.stopMicro)} y2={y(f.stopMicro)} stroke="#ff5470" strokeDasharray="4 3" strokeWidth={1} />}
        {f.targetMicro && <line x1={0} x2={W} y1={y(f.targetMicro)} y2={y(f.targetMicro)} stroke="#4dffb8" strokeDasharray="4 3" strokeWidth={1} />}
        <polyline fill="none" stroke={SERIES[0]} strokeWidth={2} points={visible.filter((x) => x.priceMicro).map((x) => `${xs(frames.indexOf(x))},${y(x.priceMicro!)}`).join(' ')} />
        {visible.map((x, k) => x.priceMicro && <circle key={k} cx={xs(k)} cy={y(x.priceMicro)} r={k === i ? 4 : 2.5} fill={k === i ? '#fff' : SERIES[0]} />)}
      </svg>
      <div className="mt-1 flex items-center gap-2">
        <button className="text-muted hover:text-accent" aria-label="Previous step" onClick={() => setI(Math.max(0, i - 1))}>
          <SkipBack size={14} />
        </button>
        <input type="range" min={0} max={frames.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} className="flex-1" aria-label="Replay position" />
        <button className="text-muted hover:text-accent" aria-label="Next step" onClick={() => setI(Math.min(frames.length - 1, i + 1))}>
          <SkipForward size={14} />
        </button>
        <span className="text-[11px] text-faint tabular-nums">
          {i + 1}/{frames.length}
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-2 text-[11.5px] tabular-nums md:grid-cols-6" data-testid="replay-frame">
        <div className="md:col-span-2">
          <span className="text-ink">{f.label}</span>
          <div className="text-faint">{new Date(f.at).toLocaleString()}</div>
        </div>
        <div>
          <span className="text-faint">Price </span>
          {px(f.priceMicro)}
        </div>
        <div>
          <span className="text-faint">Shares </span>
          {sh(f.qtyMicro)}
        </div>
        <div>
          <span className="text-faint">Stop / target </span>
          {px(f.stopMicro)} / {px(f.targetMicro)}
        </div>
        <div className={tone(f.unrealizedMicro ?? f.realizedMicro)}>{f.qtyMicro ? `Unrealised ${usd(f.unrealizedMicro, true)}` : `Realised ${usd(f.realizedMicro, true)}`}</div>
      </div>
      {f.note && <div className="mt-1 text-[11.5px] text-muted">{f.note}</div>}
    </Panel>
  )
}

// ================================================================ RELIABILITY CENTRE
const WINDOWS = [
  ['d30', '30 days'],
  ['d90', '90 days'],
  ['d180', '6 months'],
  ['d365', '1 year'],
  ['all', 'All time']
] as const

export function ReliabilityCentre() {
  const p = useData(() => call('paper.performance'))
  const [w, setW] = useState<(typeof WINDOWS)[number][0]>('all')
  if (p.error) return <p className="text-[12.5px] text-amber">{p.error}</p>
  if (!p.data) return null
  const d = p.data
  const x: WindowStats = d.windows[w]
  const t = x.trades
  const c = x.curve
  return (
    <div className="space-y-3" data-testid="paper-reliability">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11.5px] text-muted">How reliable JARVIS’s simulated trading has been, with the limits of what the numbers can show.</span>
        <nav className="ml-auto flex gap-1" aria-label="Period">
          {WINDOWS.map(([id, label]) => (
            <button key={id} onClick={() => setW(id)} aria-pressed={w === id} className={`rounded-sm px-2 py-0.5 text-[11px] ${w === id ? 'bg-[#5fe3ff]/10 text-[#5fe3ff]' : 'text-muted hover:text-ink'}`}>
              {label}
            </button>
          ))}
        </nav>
      </div>
      <div className="rounded-md border border-amber/30 bg-amber/5 px-3 py-2 text-[12px] text-amber" data-testid="reliability-note">
        {x.note}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        <Metric label="Simulated return" value={pct(c.ret, 2)} cls={tone(c.ret)} sub={`${c.days} day(s) of history`} />
        <Metric label={`${d.benchmark} buy & hold`} value={pct(c.benchmarkRet, 2)} cls={tone(c.benchmarkRet)} sub={c.benchmarkRet === null ? 'needs daily snapshots' : `JARVIS minus benchmark: ${pct(c.ret !== null ? c.ret - c.benchmarkRet : null, 2)}`} />
        <Metric label="Annualised" value={pct(c.annualized)} sub={c.annualized === null ? 'only shown after 90 days' : undefined} />
        <Metric label="Max drawdown" value={plain(c.maxDrawdown)} />
        <Metric label="Sharpe (risk-adjusted)" value={c.sharpe === null ? '—' : c.sharpe.toFixed(2)} sub={c.sharpe === null ? 'needs 20+ daily returns' : `volatility ${plain(c.volatility)}`} />
        <Metric label="Completed trades" value={t.trades} sub={`${t.wins} won · ${t.losses} lost`} testid="rel-trades" />
        <Metric label="Win rate" value={plain(t.winRate, 0)} sub={t.winRateCI ? `95% range ${plain(t.winRateCI[0], 0)}–${plain(t.winRateCI[1], 0)}` : 'no trades'} />
        <Metric label="Average win" value={pct(t.avgWin)} cls="text-ok" />
        <Metric label="Average loss" value={pct(t.avgLoss)} cls="text-crimson" />
        <Metric label="Profit factor" value={t.profitFactor === null ? '—' : t.profitFactor === Infinity ? '∞ (no losses)' : t.profitFactor.toFixed(2)} />
        <Metric label="Avg holding" value={t.avgHoldingDays === null ? '—' : `${t.avgHoldingDays.toFixed(1)} d`} />
        <Metric label="Prediction accuracy" value={plain(t.predictionAccuracy, 0)} sub="moved in the predicted direction" />
        <Metric label="Target hit rate" value={plain(t.targetHitRate, 0)} />
        <Metric label="Total P/L" value={usd(t.totalPnlMicro, true)} cls={tone(t.totalPnlMicro)} />
      </div>
      {d.curve.length >= 2 && (
        <Panel title={`Equity curve vs ${d.benchmark}`}>
          <EquityChart p={d} />
        </Panel>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        <Breakdown title="By sector" rows={d.bySector} />
        <Breakdown title="By strategy version" rows={d.byStrategy} />
        <Breakdown title="By market condition" rows={d.byRegime} />
      </div>
    </div>
  )
}

function Breakdown({ title, rows }: { title: string; rows: { key: string; stats: PerfStats }[] }) {
  return (
    <Panel title={title}>
      {rows.length ? (
        <table className="w-full text-[11.5px] tabular-nums">
          <thead className="text-[10px] text-faint uppercase">
            <tr>
              <th className="text-left font-normal">Group</th>
              <th className="text-right font-normal">Trades</th>
              <th className="text-right font-normal">Win rate</th>
              <th className="text-right font-normal">P/L</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-white/5">
                <td className="max-w-[160px] truncate py-0.5" title={r.key}>
                  {r.key}
                </td>
                <td className="text-right">{r.stats.trades}</td>
                <td className="text-right">{plain(r.stats.winRate, 0)}</td>
                <td className={`text-right ${tone(r.stats.totalPnlMicro)}`}>{usd(r.stats.totalPnlMicro, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[12px] text-faint">No completed trades yet.</p>
      )}
    </Panel>
  )
}

// ================================================================ STRATEGY PERFORMANCE
export function StrategyPerformance() {
  const p = useData(() => call('paper.performance'))
  const [busy, setBusy] = useState<string | null>(null)
  const act = (k: string, f: () => Promise<unknown>, ok: string) => {
    setBusy(k)
    void f()
      .then(() => (toast(ok, 'info'), p.reload()), (e) => toast(errText(e), 'error'))
      .finally(() => setBusy(null))
  }
  const ordered = useMemo(() => [...(p.data?.strategies ?? [])].sort((a, b) => b.version - a.version), [p.data])
  if (!p.data) return null
  return (
    <div className="space-y-3" data-testid="paper-strategies">
      <p className="text-[12px] text-muted">Strategies are versioned. A change is a new version that trades in its own simulated forward-test account on the same opportunities; it can be promoted only after at least 10 completed trades. Earlier versions and their results are never changed.</p>
      {ordered.map((s) => (
        <Panel key={`${s.id}@${s.version}`} title={`${s.name} — v${s.version}`} right={<span className={`rounded-sm border px-1.5 py-px text-[9.5px] tracking-wider uppercase ${s.status === 'active' ? 'border-ok/40 text-ok' : s.status === 'candidate' ? 'border-[#b49cff]/50 text-[#cbb8ff]' : 'border-white/15 text-faint'}`}>{s.status === 'candidate' ? 'forward testing' : s.status}</span>}>
          <p className="text-[12px] text-ink/85">{s.description}</p>
          {s.rationale && s.parentVersion && <p className="mt-1 text-[11.5px] text-muted">Why v{s.version} (from v{s.parentVersion}): {s.rationale}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5 text-[10.5px]">
            {Object.entries(s.params).map(([k, v]) => (
              <span key={k} className="rounded-sm border border-white/10 px-1.5 py-px text-muted">
                {k}: <span className="text-ink">{typeof v === 'number' && v < 1 && k !== 'minScore' ? `${(v * 100).toFixed(1)}%` : String(v)}</span>
              </span>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-5">
            <Metric label="Completed trades" value={s.trades.trades} />
            <Metric label="Win rate" value={plain(s.trades.winRate, 0)} sub={s.trades.winRateCI ? `95% ${plain(s.trades.winRateCI[0], 0)}–${plain(s.trades.winRateCI[1], 0)}` : undefined} />
            <Metric label="Profit factor" value={s.trades.profitFactor === null ? '—' : s.trades.profitFactor === Infinity ? '∞' : s.trades.profitFactor.toFixed(2)} />
            <Metric label="Total P/L" value={usd(s.trades.totalPnlMicro, true)} cls={tone(s.trades.totalPnlMicro)} />
            {s.forwardTest && <Metric label="Forward-test account" value={usd(s.forwardTest.state.equityMicro)} sub={`${s.forwardTest.closed} of 10 trades needed`} />}
          </div>
          {s.status === 'candidate' && (
            <div className="mt-2 flex gap-2">
              <Btn primary disabled={!s.forwardTest?.eligible} busy={busy === `p${s.version}`} onClick={() => act(`p${s.version}`, () => call('paper.promote', s.id, s.version), `v${s.version} is now active`)}>
                Promote v{s.version}
              </Btn>
              <Btn busy={busy === `r${s.version}`} onClick={() => act(`r${s.version}`, () => call('paper.reject', s.id, s.version), 'Rejected')}>
                Reject
              </Btn>
              {!s.forwardTest?.eligible && <span className="self-center text-[11px] text-faint">Not enough forward-test evidence yet.</span>}
            </div>
          )}
          <div className="mt-1 text-[10.5px] text-faint">
            Created {new Date(s.createdAt).toLocaleDateString()} by {s.createdBy === 'jarvis' ? 'JARVIS (self-improvement)' : s.createdBy}
          </div>
        </Panel>
      ))}
    </div>
  )
}
