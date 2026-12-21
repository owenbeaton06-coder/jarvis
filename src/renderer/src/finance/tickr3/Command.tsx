// TICKR Command Centre: where you stand, what moved, what matters — cards ordered by what is actually
// happening today (each card's priority and reason come from the intelligence service).
import { useState, type ReactNode } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import type { TickrCommand } from '@shared/finance/tickr3'
import { call } from '../../lib/rpc'
import { Ticker } from '../tickr/brand'
import { act, ago, Assessment, Bars, Btn, Delta, ErrorNote, Fresh, Loading, money, Muted, Panel, px, Stat, useLoad } from './ui'

export type Go = (section: string) => void
export type Open = (symbol: string, exchange: string) => void

export function CommandView({ tick, go, open }: { tick: number; go: Go; open: Open }) {
  const [n, setN] = useState(0)
  const { data: c, error, loading, reload } = useLoad(() => call('tickr3.command'), [tick, n])
  const [busy, setBusy] = useState<string | null>(null)
  const [ai, setAi] = useState<{ text: string; at: string } | null>(null)
  const refresh = async () => {
    setBusy('refresh')
    const r = await act(() => call('tickr.refresh'))
    if (r) await act(async () => undefined, `${r.updated} price(s) updated${r.failed.length ? ` · ${r.failed.length} failed` : ''}`)
    setBusy(null)
    setN((x) => x + 1)
  }
  const brief = async (fresh: boolean) => {
    setBusy('brief')
    const r = await act(() => call('tickr3.aiBrief', fresh))
    if (r) setAi(r)
    setBusy(null)
  }
  if (loading && !c) return <Loading label="Assembling your command centre…" />
  if (error || !c) return <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
  const aiText = ai ?? c.aiBrief
  const card: Record<TickrCommand['cards'][number]['id'], ReactNode> = {
    portfolio: (
      <Panel
        title="Portfolio"
        kicker={c.cards.find((x) => x.id === 'portfolio')?.why}
        testid="tc-portfolio"
        right={
          <Btn testid="tc-refresh" busy={busy === 'refresh'} onClick={() => void refresh()}>
            <RefreshCw size={11} /> Refresh prices
          </Btn>
        }
      >
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <Stat large label="Total value" value={money(c.total, c.currency)} testid="tc-total" />
          <Stat label="Today" value={<Delta v={c.dayChangePct} />} sub={c.dayChange !== null ? money(c.dayChange, c.currency) : 'no current prices'} />
          <Stat label="Overall" value={<Delta v={c.unrealizedPct} />} sub={c.unrealized !== null ? `${money(c.unrealized, c.currency)} unrealised` : 'cost basis incomplete'} />
          <Stat label="Available cash" value={c.cash !== null ? money(c.cash, c.currency) : '—'} sub={<span title={c.cashNote}>{c.cash !== null ? 'in investment accounts' : 'none recorded'}</span>} />
          <Stat label="Last refresh" value={<span className="text-[14px]">{ago(c.lastRefresh)}</span>} sub={c.lastRefresh ? new Date(c.lastRefresh).toLocaleTimeString() : 'not yet'} />
        </div>
        {c.lastError && <p className="mt-2 text-[11.5px] text-amber">{c.lastError}</p>}
      </Panel>
    ),
    allocation: (
      <Panel title="Allocation" kicker={c.cards.find((x) => x.id === 'allocation')?.why}>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">By sector</div>
            {c.sectors.length ? <Bars rows={c.sectors.slice(0, 7).map((s) => ({ label: s.key, value: s.share }))} /> : <Muted>No sector data.</Muted>}
          </div>
          <div>
            <div className="mb-1 text-[10px] tracking-wider text-faint uppercase">By asset class</div>
            {c.allocation.length ? <Bars rows={c.allocation.map((s) => ({ label: s.key, value: s.share }))} /> : <Muted>No valued holdings.</Muted>}
          </div>
        </div>
      </Panel>
    ),
    movers: (
      <Panel title="Your movers" kicker={c.cards.find((x) => x.id === 'movers')?.why} testid="tc-movers" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('portfolio')}>Portfolio</button>}>
        {c.movers.length ? (
          c.movers.map((m) => (
            <div key={`${m.symbol}:${m.exchange}`} className="flex items-center gap-2 border-t border-white/5 py-1 first:border-0">
              <Ticker symbol={m.symbol} exchange={m.exchange} name={m.name} size={20} onClick={() => open(m.symbol, m.exchange)} right={<span className="flex items-center gap-2">{m.z !== null && Math.abs(m.z) >= 2 && <span className="rounded-sm bg-amber/10 px-1 text-[10px] text-amber">{Math.abs(m.z).toFixed(1)}× normal</span>}<Delta v={m.dayChangePct} /></span>} />
            </div>
          ))
        ) : (
          <Muted>No current daily changes for your holdings (markets closed, or prices are older than four days).</Muted>
        )}
      </Panel>
    ),
    developments: (
      <Panel title="Developments" kicker={c.cards.find((x) => x.id === 'developments')?.why} testid="tc-developments" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('alerts')}>All alerts</button>}>
        {c.developments.length ? (
          <ul className="space-y-1.5">
            {c.developments.map((d, i) => (
              <li key={i} className="text-[12px]">
                <div className="flex items-baseline gap-2">
                  <span className={d.severity === 'warn' ? 'text-amber' : 'text-ink'}>{d.title}</span>
                  <span className="ml-auto shrink-0 text-[10.5px] text-faint">{ago(d.at)}</span>
                </div>
                {d.body && <p className="text-[11.5px] text-muted">{d.body}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <Muted>Nothing significant in the last three days. TickR only raises an alert when something unusual happens.</Muted>
        )}
      </Panel>
    ),
    watch: (
      <Panel title="Watchlist" kicker={c.cards.find((x) => x.id === 'watch')?.why} right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('watchlists')}>Watchlists</button>}>
        {c.watch.length ? (
          c.watch.map((w) => (
            <div key={`${w.symbol}:${w.exchange}`} className="border-t border-white/5 py-1 first:border-0">
              <Ticker symbol={w.symbol} exchange={w.exchange} name={w.name} size={20} onClick={() => open(w.symbol, w.exchange)} right={<span className="flex items-center gap-3 text-[11.5px]"><Assessment label={w.assessment} /><span className="w-20 text-right tabular-nums text-ink">{px(w.price, w.currency ?? '')}</span><Delta v={w.dayChangePct} className="w-16 justify-end" /></span>} />
            </div>
          ))
        ) : (
          <Muted>Your watchlist is empty. Open any stock and press Watch.</Muted>
        )}
      </Panel>
    ),
    markets: (
      <Panel title="Markets" kicker={c.cards.find((x) => x.id === 'markets')?.why} right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('markets')}>Markets</button>}>
        {c.markets.length ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 md:grid-cols-3">
            {c.markets.map((t) => (
              <div key={t.symbol} className="flex items-baseline gap-2 text-[12px]">
                <span className="min-w-0 flex-1 truncate text-muted">{t.label}</span>
                <span className="tabular-nums text-ink">{t.price === null ? '—' : t.group === 'rates' ? `${t.price.toFixed(2)}%` : px(t.price)}</span>
                <Delta v={t.d1} />
              </div>
            ))}
          </div>
        ) : (
          <Muted>Market data is unavailable right now.</Muted>
        )}
      </Panel>
    ),
    brief: (
      <Panel
        title="Daily briefing"
        kicker={c.cards.find((x) => x.id === 'brief')?.why}
        testid="tc-brief"
        right={
          <Btn testid="tc-ai-brief" busy={busy === 'brief'} onClick={() => void brief(!!aiText)}>
            <Sparkles size={11} /> {aiText ? 'Refresh AI briefing' : 'AI briefing'}
          </Btn>
        }
      >
        {aiText && (
          <div className="mb-2 border-l-2 border-[#1f8fff]/50 pl-2.5">
            <p className="text-[12.5px] whitespace-pre-wrap text-ink">{aiText.text}</p>
            <p className="mt-0.5 text-[10.5px] text-faint">AI reading of the data below and recent headlines · {ago(aiText.at)} · interpretation, not advice</p>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          {c.brief
            .filter((s) => s.lines.length)
            .map((s) => (
              <div key={s.title}>
                <div className="mb-0.5 text-[10px] tracking-wider text-faint uppercase">{s.title}</div>
                <ul className="space-y-0.5">
                  {s.lines.map((l, i) => (
                    <li key={i} className="text-[12px] text-ink" title={l.evidence}>
                      {l.text} <span className="text-[10.5px] text-faint">({l.evidence})</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      </Panel>
    ),
    events: (
      <Panel title="Upcoming events" kicker={c.cards.find((x) => x.id === 'events')?.why}>
        {c.events.length ? (
          c.events.map((e, i) => (
            <div key={i} className="flex gap-2 text-[12px]">
              <span className="w-24 tabular-nums text-muted">{e.date}</span>
              <span className="text-ink">{e.label}</span>
              <span className="ml-auto text-[10.5px] text-faint">{e.source}</span>
            </div>
          ))
        ) : (
          <Muted>{c.eventsNote}</Muted>
        )}
      </Panel>
    ),
    health: (
      <Panel title="Data providers" kicker={c.cards.find((x) => x.id === 'health')?.why} testid="tc-health" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('setup')}>Data Health & settings</button>}>
        <div className="grid gap-1.5 md:grid-cols-3">
          {c.health.map((h) => (
            <div key={h.provider} className="text-[11.5px]">
              <div className="flex items-center gap-1.5">
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${h.state === 'ok' ? 'bg-ok' : h.state === 'degraded' ? 'bg-amber' : h.state === 'down' ? 'bg-crimson' : 'bg-white/20'}`} aria-hidden />
                <span className="text-ink">{h.provider}</span>
                <span className="text-faint">{{ ok: 'healthy', degraded: 'degraded', down: 'failing', unused: h.configured ? 'not used yet' : 'not connected', off: 'turned off' }[h.state]}</span>
              </div>
              <div className="text-[10.5px] text-faint">{h.usage ?? h.role}</div>
              {h.lastOk && <div className="text-[10.5px] text-faint">last success {ago(h.lastOk)}{h.avgMs ? ` · ${h.avgMs} ms` : ''}</div>}
              {h.state !== 'ok' && h.lastError && <div className="text-[10.5px] text-amber">{h.lastError.slice(0, 140)}</div>}
            </div>
          ))}
        </div>
      </Panel>
    )
  }
  return (
    <div className="space-y-3" data-testid="tickr-command">
      <div className="flex items-center gap-2">
        <p className="text-[11.5px] text-faint">
          Updated {ago(c.generatedAt)} · cards are ordered by what matters today · {c.movers[0] ? <>biggest mover {c.movers[0].symbol} <Delta v={c.movers[0].dayChangePct} /></> : 'no movers'}
        </p>
        <span className="ml-auto" />
        {c.movers[0] && <Fresh s={c.movers[0].stamp} />}
      </div>
      <div className="grid gap-x-4 gap-y-3 xl:grid-cols-2">
        {c.cards.map((k) => (
          <div key={k.id} className={k.id === 'portfolio' || k.id === 'brief' ? 'xl:col-span-2' : ''}>
            {card[k.id]}
          </div>
        ))}
      </div>
    </div>
  )
}
