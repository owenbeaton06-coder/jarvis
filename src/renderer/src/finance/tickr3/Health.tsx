// TICKR 4.0 Data Health Centre: every source's status, rate-limit use, refresh times, cache, history
// coverage, and a data-quality label for every tracked listing, with manual refresh and diagnostics.
import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import type { DataHealthView, DataQuality, ListingHealth } from '@shared/finance/tickr4'
import { QUALITY_LABEL } from '@shared/finance/tickr4'
import { call, errText } from '../../lib/rpc'
import { toast } from '../../state/store'
import { PriceKindTag, QualityBadge, TrendBadge } from './Pipeline'
import { px } from './ui'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never')

export function DataHealthCentre({ tick }: { tick: number }) {
  const [h, setH] = useState<DataHealthView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    void call('tickr4.health').then(
      (v) => (setH(v), setErr(null)),
      (e) => setErr(errText(e))
    )
  }, [tick, n])
  const refreshOne = async (l: ListingHealth) => {
    setBusy(l.canonicalId)
    try {
      const r = await call('tickr4.refreshListing', l.symbol, l.exchange)
      toast(`${l.symbol}: ${QUALITY_LABEL[r.quality]} — ${r.status.note}`, r.quality === 'healthy' || r.quality === 'delayed' ? 'info' : 'error')
    } catch (e) {
      toast(`${l.symbol} could not be refreshed: ${errText(e)}`, 'error')
    } finally {
      setBusy(null)
      setN((x) => x + 1)
    }
  }
  const refreshAll = async () => {
    setBusy('all')
    try {
      const r = await call('tickr.refresh')
      toast(`${r.updated} price(s) updated${r.failed.length ? `; ${r.failed.length} failed (${r.failed[0].symbol}: ${r.failed[0].reason})` : ''}.`, r.failed.length ? 'error' : 'info')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
      setN((x) => x + 1)
    }
  }
  if (err) return <p className="text-[12px] text-amber">{err}</p>
  if (!h) return <Loader2 size={14} className="animate-spin text-accent" />
  const tile = (label: string, value: string | number, sub?: string, testid?: string) => (
    <div className="rounded-sm border border-white/8 bg-white/[0.02] p-2" data-testid={testid}>
      <div className="text-[10px] text-faint uppercase">{label}</div>
      <div className="data text-[16px] text-ink">{value}</div>
      {sub && <div className="text-[10.5px] text-muted">{sub}</div>}
    </div>
  )
  return (
    <section className="space-y-3 rounded-sm border border-white/8 bg-white/[0.02] p-3.5" data-testid="data-health">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-[11px] tracking-[0.18em] text-accent uppercase">Data Health Centre</h3>
        <span className="text-[11px] text-faint">
          Markets {h.marketOpen ? 'open' : 'closed'} · last price refresh {when(h.lastRefresh)}
          {h.nextRefresh ? ` · next ${when(h.nextRefresh)}` : ''}
        </span>
        <button className="hud-btn ml-auto flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => void refreshAll()} data-testid="health-refresh-all">
          {busy === 'all' ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Refresh all prices
        </button>
      </div>
      {h.lastError && <p className="text-[12px] text-amber">{h.lastError}</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
        {tile('Tracked securities', h.tracked, 'held + watched', 'health-tracked')}
        {(['healthy', 'delayed', 'partial', 'stale', 'unavailable'] as DataQuality[]).map((q) => tile(QUALITY_LABEL[q], h.counts[q], undefined, `health-count-${q}`))}
        {tile('History coverage', `${h.coverage.full} full`, `${h.coverage.partial} partial · ${h.coverage.none} none`)}
        {tile('Cache', `${h.cache.fresh} current`, `${h.cache.expired} expired · ${h.cache.sharedNow} in flight`)}
        {tile('Twelve Data', h.rate.twelveData ? `${h.rate.twelveData.minute}/${h.rate.twelveData.perMinute} per min` : 'not connected', h.rate.twelveData ? `${h.rate.twelveData.today}${h.rate.twelveData.dailyLimit ? `/${h.rate.twelveData.dailyLimit}` : ''} credits today` : undefined)}
        {tile('Yahoo Finance', `${h.rate.yahoo.minute}/${h.rate.yahoo.perMinute} per min`, 'free, delayed')}
      </div>
      <div>
        <h4 className="mb-1 text-[10.5px] text-faint uppercase">Providers</h4>
        <table className="w-full text-left text-[11.5px]">
          <thead className="text-[10px] text-faint uppercase">
            <tr>
              <th className="font-normal">Source</th>
              <th className="font-normal">Status</th>
              <th className="font-normal">Last success</th>
              <th className="font-normal">Today ok / failed</th>
              <th className="font-normal">Avg time</th>
              <th className="font-normal">Last error</th>
            </tr>
          </thead>
          <tbody>
            {h.providers.map((p) => (
              <tr key={p.provider} className="border-t border-white/5" data-testid={`provider-${p.provider}`}>
                <td className="py-0.5 text-ink">{p.provider}</td>
                <td className={p.state === 'ok' ? 'text-ok' : p.state === 'degraded' ? 'text-amber' : p.state === 'down' ? 'text-crimson' : 'text-faint'}>{p.state}</td>
                <td className="text-muted">{when(p.lastOk)}</td>
                <td className="text-muted tabular-nums">
                  {p.okToday} / {p.failToday}
                </td>
                <td className="text-muted tabular-nums">{p.avgMs !== null ? `${p.avgMs} ms` : '—'}</td>
                <td className="max-w-[280px] truncate text-faint" title={p.lastError ?? ''}>
                  {p.lastError ? `${when(p.lastErrorAt)} · ${p.lastError}` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto">
        <h4 className="mb-1 text-[10.5px] text-faint uppercase">Every tracked security</h4>
        <table className="w-full min-w-[820px] text-left text-[11.5px]" data-testid="health-listings">
          <thead className="text-[10px] text-faint uppercase">
            <tr>
              <th className="font-normal">Security</th>
              <th className="font-normal">Quality</th>
              <th className="font-normal">Price · updated</th>
              <th className="font-normal">History</th>
              <th className="font-normal">Trend</th>
              <th className="font-normal">Diagnostics</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {h.listings.map((l) => (
              <tr key={l.canonicalId} className="border-t border-white/5 align-top" data-testid={`health-${l.canonicalId}`}>
                <td className="py-1 pr-2">
                  <span className="font-medium text-ink">{l.symbol}</span> <span className="text-faint">{l.exchange || 'US'}</span>
                  <div className="text-[10.5px] text-faint">{[l.held ? 'held' : null, l.watched ? 'watched' : null].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="pr-2">
                  <QualityBadge q={l.quality} title={l.issue ?? l.status.note} />
                </td>
                <td className="pr-2">
                  <div className="text-ink tabular-nums">{px(l.price, l.currency ?? '')}</div>
                  <PriceKindTag s={l.status} />
                </td>
                <td className="pr-2 text-muted">{l.historyBars === null ? 'none stored' : `${l.historyBars} sessions${l.historyAsOf ? ` · to ${l.historyAsOf.slice(0, 10)}` : ''}`}</td>
                <td className="pr-2">
                  <TrendBadge t={l.trend} short />
                </td>
                <td className="max-w-[300px] text-[10.5px] text-faint">
                  {l.issue && <div className="text-amber">{l.issue}</div>}
                  <div>Sources in order: {l.sources.length ? l.sources.join(' → ') : 'none configured'}</div>
                  <div>
                    Yahoo {l.providerSymbols.yahoo} · Twelve Data {l.providerSymbols.twelveData}
                  </div>
                  <div>{l.status.note}</div>
                </td>
                <td className="text-right">
                  <button className="hud-btn !py-0 text-[11px]" disabled={!!busy} onClick={() => void refreshOne(l)} aria-label={`Refresh ${l.symbol}`}>
                    {busy === l.canonicalId ? <Loader2 size={11} className="animate-spin" /> : 'Refresh'}
                  </button>
                </td>
              </tr>
            ))}
            {!h.listings.length && (
              <tr>
                <td colSpan={7} className="py-2 text-muted">
                  Nothing tracked yet: add a holding or watch a stock.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
