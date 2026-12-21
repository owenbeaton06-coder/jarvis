// TICKR 4.0 progressive analysis: the independent parts of a stock analysis load in parallel and appear
// as each finishes (market data, trend, fundamentals, news, risk), with what is done, loading or
// unavailable — and the rule-based trend engine and risk panels.
import { useEffect, useState, type ReactNode } from 'react'
import { Check, CircleSlash, Loader2 } from 'lucide-react'
import type { MarketQuote, NewsItem } from '@shared/finance/market'
import type { StageState, PriceStatus, DataQuality, PriceKind, TrendStage } from '@shared/finance/tickr4'
import { PRICE_LABEL, QUALITY_LABEL } from '@shared/finance/tickr4'
import { TREND_LABEL, type TrendClass, type TrendReport } from '@shared/finance/trend'
import { call } from '../../lib/rpc'
import { Panel, pct, px } from './ui'

export type StageKey = 'quote' | 'trend' | 'fundamentals' | 'news' | 'risk'
type Risk = { volatility: number | null; maxDrawdown1y: number | null; worstDay5pct: number | null; scenarios: { label: string; move: number }[]; weight: number | null; notes: string[] }
export interface Stages {
  quote: StageState<{ quote: MarketQuote; status: PriceStatus }> | null
  trend: StageState<TrendStage> | null
  fundamentals: StageState<unknown> | null
  news: StageState<{ items: NewsItem[] }> | null
  risk: StageState<Risk> | null
}

/** Load every stage at once; each lands in state as soon as it is ready. */
export function useStages(symbol: string, exchange: string, n = 0): Stages {
  const empty: Stages = { quote: null, trend: null, fundamentals: null, news: null, risk: null }
  const [s, setS] = useState<Stages>(empty)
  useEffect(() => {
    let live = true
    setS(empty)
    for (const k of ['quote', 'trend', 'fundamentals', 'news', 'risk'] as StageKey[])
      void call('tickr4.stage', symbol, exchange, k).then(
        (v) => live && setS((x) => ({ ...x, [k]: v })),
        (e) => live && setS((x) => ({ ...x, [k]: { state: 'unavailable', at: new Date().toISOString(), ms: 0, reason: e instanceof Error ? e.message : String(e) } }))
      )
    return () => {
      live = false
    }
  }, [symbol, exchange, n])
  return s
}

const STEPS: { key: StageKey | 'tech' | 'ai'; label: string }[] = [
  { key: 'quote', label: 'Market data' },
  { key: 'trend', label: 'Historical trend' },
  { key: 'tech', label: 'Technical indicators' },
  { key: 'fundamentals', label: 'Fundamentals' },
  { key: 'news', label: 'News' },
  { key: 'risk', label: 'Risk' },
  { key: 'ai', label: 'AI interpretation' }
]

/** The analysis pipeline: each component's state, timing and (when unavailable) the reason. */
export function Pipeline({ stages, aiState }: { stages: Stages; aiState: 'idle' | 'running' | 'done' }) {
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Analysis progress" data-testid="analysis-pipeline">
      {STEPS.map((st) => {
        const v = st.key === 'tech' ? stages.trend : st.key === 'ai' ? null : stages[st.key]
        const state = st.key === 'ai' ? (aiState === 'running' ? 'loading' : aiState === 'done' ? 'done' : 'idle') : !v ? 'loading' : v.state
        const tip = v ? (v.state === 'done' ? `Ready in ${v.ms} ms` : v.reason) : st.key === 'ai' ? (aiState === 'idle' ? 'Runs when you ask (AI Research) — the data above never waits for it.' : 'Running…') : 'Loading…'
        return (
          <li key={st.key} data-testid={`stage-${st.key}`} data-state={state} title={tip} className={`flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[10.5px] ring-1 ${state === 'done' ? 'text-ok ring-ok/25' : state === 'unavailable' ? 'text-amber ring-amber/30' : state === 'idle' ? 'text-faint ring-white/10' : 'text-muted ring-white/10'}`}>
            {state === 'done' ? <Check size={10} /> : state === 'unavailable' ? <CircleSlash size={10} /> : state === 'idle' ? null : <Loader2 size={10} className="animate-spin" />}
            {st.label}
            {v?.state === 'done' && <span className="text-faint tabular-nums">{v.ms < 1000 ? `${v.ms}ms` : `${(v.ms / 1000).toFixed(1)}s`}</span>}
            {state === 'unavailable' && <span className="text-faint">unavailable</span>}
          </li>
        )
      })}
    </ol>
  )
}

const TREND_TONE: Record<TrendClass, string> = { 'strong-up': 'text-ok', up: 'text-ok', sideways: 'text-ink', down: 'text-crimson', 'strong-down': 'text-crimson', insufficient: 'text-amber' }
export function TrendBadge({ t, short }: { t: TrendClass | null | undefined; short?: boolean }) {
  if (!t) return <span className="text-faint">—</span>
  const label = short ? { 'strong-up': '▲▲ Strong up', up: '▲ Up', sideways: '► Sideways', down: '▼ Down', 'strong-down': '▼▼ Strong down', insufficient: 'Not enough data' }[t] : TREND_LABEL[t]
  return (
    <span className={`whitespace-nowrap ${TREND_TONE[t]}`} title={TREND_LABEL[t]} data-trend={t}>
      {label}
    </span>
  )
}

const Q_TONE: Record<DataQuality, string> = { healthy: 'text-ok border-ok/30', delayed: 'text-muted border-white/20', partial: 'text-[#9fc7ff] border-[#9fc7ff]/30', stale: 'text-amber border-amber/40', unavailable: 'text-crimson border-crimson/40' }
export function QualityBadge({ q, title }: { q: DataQuality; title?: string }) {
  return (
    <span className={`inline-flex rounded-sm border px-1 py-px text-[9.5px] tracking-wide whitespace-nowrap uppercase ${Q_TONE[q]}`} title={title} data-quality={q}>
      {QUALITY_LABEL[q]}
    </span>
  )
}
const P_TONE: Record<PriceKind, string> = { live: 'text-ok', delayed: 'text-muted', cached: 'text-[#9fc7ff]', manual: 'text-amber', stale: 'text-amber', unavailable: 'text-crimson' }
export function PriceKindTag({ s }: { s: PriceStatus }) {
  return (
    <span className={`text-[10px] whitespace-nowrap ${P_TONE[s.kind]}`} title={s.note} data-price-kind={s.kind}>
      {PRICE_LABEL[s.kind]}
      {s.asOf ? ` · ${new Date(s.asOf).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
    </span>
  )
}

const n2 = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-CA', { maximumFractionDigits: 2 }))

/** The trend engine's answer: three horizons with their signals, momentum, volatility, volume, confidence. */
export function TrendPanel({ stage, currency }: { stage: Stages['trend']; currency?: string | null }) {
  return (
    <Panel title="Trend analysis" kicker={stage?.state === 'done' ? `${stage.data.report.bars} sessions · as of ${stage.data.report.asOf ?? '—'} · rule-based` : undefined} testid="stock-trend">
      {!stage ? (
        <p className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
          <Loader2 size={12} className="animate-spin" /> Reading the price history…
        </p>
      ) : stage.state === 'unavailable' ? (
        <p className="text-[12px] text-amber" role="alert">
          No trend: {stage.reason}
        </p>
      ) : (
        <TrendBody r={stage.data.report} currency={currency} />
      )}
    </Panel>
  )
}

function TrendBody({ r, currency }: { r: TrendReport; currency?: string | null }) {
  const i = r.indicators
  const row = (label: string, v: ReactNode) => (
    <div className="flex justify-between gap-2 py-0.5">
      <span className="text-muted">{label}</span>
      <span className="text-ink tabular-nums">{v}</span>
    </div>
  )
  return (
    <div className="space-y-3 text-[12px]">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-1">
        <div>
          <div className="text-[10.5px] text-faint uppercase">Overall</div>
          <div className="font-display text-[16px]" data-testid="trend-overall">
            <TrendBadge t={r.overall} />
          </div>
        </div>
        {[
          ['Momentum', r.momentum],
          ['Volatility', r.volatility],
          ['Volume', r.volume === 'unknown' ? 'unknown' : `${r.volume}`],
          ['Confidence', r.confidence]
        ].map(([k, v]) => (
          <div key={k}>
            <div className="text-[10.5px] text-faint uppercase">{k}</div>
            <div className="text-ink capitalize" data-testid={`trend-${k.toLowerCase()}`}>
              {v}
            </div>
          </div>
        ))}
      </div>
      <table className="w-full text-left text-[11.5px]">
        <thead>
          <tr className="text-[10px] text-faint uppercase">
            <th className="py-0.5 font-normal">Horizon</th>
            <th className="font-normal">Trend</th>
            <th className="font-normal">Signals (+1 up · 0 flat · −1 down)</th>
          </tr>
        </thead>
        <tbody>
          {r.horizons.map((h) => (
            <tr key={h.horizon} className="border-t border-white/5 align-top" data-testid={`trend-${h.horizon}`}>
              <td className="py-1 pr-2 text-muted">{h.label}</td>
              <td className="pr-2">
                <TrendBadge t={h.trend} short />
              </td>
              <td className="text-faint">
                {h.trend === 'insufficient'
                  ? `Needs ${h.need} sessions; have ${h.have}.`
                  : h.signals.map((s) => (
                      <span key={s.name} className="mr-2 inline-block" title={s.rule}>
                        {s.name}: <span className={s.vote > 0 ? 'text-ok' : s.vote < 0 ? 'text-crimson' : 'text-muted'}>{s.value === null ? '—' : pct(s.value, 1)}</span>
                      </span>
                    ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid gap-x-6 sm:grid-cols-2">
        <div>
          {row('SMA 20 / 50', `${n2(i.sma20)} / ${n2(i.sma50)}`)}
          {row('SMA 100 / 200', `${n2(i.sma100)} / ${n2(i.sma200)}`)}
          {row('EMA 12 / 26', `${n2(i.ema12)} / ${n2(i.ema26)}`)}
          {row('RSI (14)', n2(i.rsi14))}
          {row('MACD line / signal', i.macd ? `${i.macd.line.toFixed(3)} / ${i.macd.signal.toFixed(3)}` : '—')}
        </div>
        <div>
          {row('Average true range (14)', i.atr14 !== null ? `${px(i.atr14, currency ?? '')} (${pct(i.atrPct, 1).replace('+', '')})` : '—')}
          {row('Volatility 20d / 60d', `${pct(i.vol20, 0).replace('+', '')} / ${pct(i.vol60, 0).replace('+', '')}`)}
          {row('Volume 20d ÷ prior 60d', i.volumeRatio !== null ? `${i.volumeRatio.toFixed(2)}×` : '—')}
          {row('Up-day ÷ down-day volume', i.upDownVolume !== null ? `${i.upDownVolume.toFixed(2)}×` : '—')}
          {row(`vs ${i.relative?.benchmark ?? 'benchmark'} (3m / 6m)`, i.relative ? `${pct(i.relative.m3, 1)} / ${pct(i.relative.m6, 1)}` : '—')}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 text-[11px] text-muted">
        {(['d5', 'm1', 'm3', 'm6', 'y1'] as const).map((k) => (
          <span key={k}>
            {{ d5: '5d', m1: '1m', m3: '3m', m6: '6m', y1: '1y' }[k]} <span className={(i.returns[k] ?? 0) >= 0 ? 'text-ok' : 'text-crimson'}>{pct(i.returns[k], 1)}</span>
          </span>
        ))}
      </div>
      {r.missing.length > 0 && (
        <ul className="list-disc pl-4 text-[11px] text-amber" data-testid="trend-missing">
          {r.missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <details className="text-[11px] text-faint">
        <summary className="cursor-pointer">How the trend is decided</summary>
        <ul className="mt-1 list-disc pl-4">
          {r.criteria.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </details>
    </div>
  )
}

export function RiskPanel({ stage }: { stage: Stages['risk'] }) {
  return (
    <Panel title="Risk assessment" kicker="from the last year of daily prices" testid="stock-risk">
      {!stage ? (
        <p className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
          <Loader2 size={12} className="animate-spin" /> Measuring…
        </p>
      ) : stage.state === 'unavailable' ? (
        <p className="text-[12px] text-amber">{stage.reason}</p>
      ) : (
        <div className="space-y-2 text-[12px]">
          <div className="grid grid-cols-3 gap-2">
            {[
              ['Volatility (annual)', pct(stage.data.volatility, 0).replace('+', '')],
              ['Max drawdown (1y)', pct(stage.data.maxDrawdown1y === null ? null : -Math.abs(stage.data.maxDrawdown1y), 1)],
              ['Bad day (5th pct)', pct(stage.data.worstDay5pct, 1)]
            ].map(([k, v]) => (
              <div key={k}>
                <div className="text-[10.5px] text-faint uppercase">{k}</div>
                <div className="text-ink tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          <ul className="text-[11.5px]">
            {stage.data.scenarios.map((s) => (
              <li key={s.label} className="flex justify-between border-t border-white/5 py-0.5">
                <span className="text-muted">{s.label}</span>
                <span className={s.move >= 0 ? 'text-ok' : 'text-crimson'}>{pct(s.move, 1)}</span>
              </li>
            ))}
          </ul>
          {stage.data.weight !== null && <p className="text-[11.5px] text-muted">This is {pct(stage.data.weight, 1).replace('+', '')} of your investments.</p>}
          <p className="text-[10.5px] text-faint">{stage.data.notes.join(' ')}</p>
        </div>
      )}
    </Panel>
  )
}
