// TICKR 3.0 sections: portfolio intelligence, markets, discovery, watchlists, explained alerts and
// performance analytics (TickR's measured accuracy, portfolio vs benchmark).
import { useMemo, useState, type ReactNode } from 'react'
import { Plus, RefreshCw, ScanLine, Trash2 } from 'lucide-react'
import type { WatchRow } from '@shared/finance/tickr3'
import { call } from '../../lib/rpc'
import { Ticker } from '../tickr/brand'
import { act, ago, Assessment, Bars, Btn, Delta, ErrorNote, Fresh, Heatmap, IndexedChart, Loading, money, Muted, Panel, pct, px, ScoreBar, share, Stat, useLoad } from './ui'
import type { Go, Open } from './Command'

// ---------------------------------------------------------------- portfolio

export function PortfolioIntelView({ tick, open, children }: { tick: number; open: Open; children: ReactNode }) {
  const [n, setN] = useState(0)
  const { data: p, error, loading, reload } = useLoad(() => call('tickr3.portfolio'), [tick, n])
  const [busy, setBusy] = useState(false)
  const analyse = async () => {
    setBusy(true)
    const r = await act(() => call('tickr3.analyseAll'))
    if (r) await act(async () => undefined, `${r.analysed} analysed${r.failed.length ? ` · ${r.failed.length} without enough data` : ''}`)
    setBusy(false)
    setN((x) => x + 1)
  }
  return (
    <div className="space-y-3" data-testid="portfolio-intel">
      {loading && !p ? (
        <Loading label="Analysing your holdings together…" />
      ) : error || !p ? (
        <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
      ) : (
        <>
          <Panel title="Portfolio intelligence" kicker={`benchmark ${p.benchmark} · ${ago(p.generatedAt)}`} right={<Btn testid="pi-analyse" busy={busy} onClick={() => void analyse()}>Analyse every holding</Btn>}>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Stat large label="Value" value={money(p.total, p.currency)} />
              <Stat label="Today" value={<Delta v={p.dayChangePct} />} sub={money(p.dayChange, p.currency)} />
              <Stat label="Unrealised" value={<Delta v={p.unrealizedPct} />} sub={money(p.unrealized, p.currency)} />
              <Stat label="Diversification" value={p.risk ? `${p.risk.effective.toFixed(1)} effective positions` : '—'} sub={p.risk ? `avg correlation ${p.risk.avgCorrelation?.toFixed(2) ?? '—'}` : undefined} />
            </div>
            {p.unvalued.length > 0 && <p className="mt-2 text-[11.5px] text-amber">Not in the total (no usable price): {p.unvalued.join(', ')} — see “Listings to check” below.</p>}
          </Panel>
          <div className="grid gap-x-4 gap-y-3 xl:grid-cols-2">
            <Panel title="Answers" kicker="each with the evidence behind it" testid="pi-answers">
              {p.answers.length ? (
                <dl className="space-y-2">
                  {p.answers.map((a) => (
                    <div key={a.question}>
                      <dt className="text-[11px] text-[#a9c8ec]">{a.question}</dt>
                      <dd className="text-[12.5px] text-ink">{a.answer}</dd>
                      <dd className="text-[10.5px] text-faint">{a.evidence}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <Muted>Add holdings with prices to see portfolio answers.</Muted>
              )}
            </Panel>
            <Panel title="Worth investigating" testid="pi-investigate">
              {p.investigate.length ? (
                p.investigate.map((x) => (
                  <div key={`${x.symbol}:${x.exchange}`} className="border-t border-white/5 py-1 first:border-0">
                    <Ticker symbol={x.symbol} exchange={x.exchange} name={x.reason} size={20} onClick={() => open(x.symbol, x.exchange)} />
                  </div>
                ))
              ) : (
                <Muted>Nothing flagged.</Muted>
              )}
              {p.changes.length > 0 && (
                <>
                  <div className="mt-2 text-[10px] tracking-wider text-faint uppercase">Changed since your last look</div>
                  <ul className="text-[12px] text-ink">
                    {p.changes.map((c) => (
                      <li key={c}>• {c}</li>
                    ))}
                  </ul>
                </>
              )}
            </Panel>
          </div>
          <Panel title="Holdings" kicker="each holding’s own intelligence profile">
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="text-[10.5px] text-faint">
                  <tr>
                    <th className="text-left font-normal">Holding</th>
                    <th className="text-right font-normal">Weight</th>
                    <th className="text-right font-normal">Value</th>
                    <th className="text-right font-normal">Today</th>
                    <th className="text-right font-normal">Unrealised</th>
                    <th className="text-right font-normal">Share of gains/losses</th>
                    <th className="pl-3 text-left font-normal">Trend</th>
                    <th className="text-left font-normal">Score</th>
                    <th className="text-left font-normal">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {p.holdings.map((h, i) => (
                    <tr key={`${h.symbol}:${h.exchange}:${i}`} className="border-t border-white/5 align-top">
                      <td className="py-1">
                        <Ticker symbol={h.symbol} exchange={h.exchange} name={h.sector ?? h.name} size={18} onClick={() => open(h.symbol, h.exchange)} />
                      </td>
                      <td className="text-right tabular-nums">{share(h.weight)}</td>
                      <td className="text-right tabular-nums">{money(h.value, p.currency)}</td>
                      <td className="text-right">
                        <Delta v={h.dayChangePct} />
                      </td>
                      <td className="text-right">
                        <Delta v={h.unrealizedPct} />
                      </td>
                      <td className="text-right tabular-nums">{h.contribution === null ? '—' : pct(h.contribution, 0)}</td>
                      <td className="pl-3 capitalize text-muted">{h.trend}</td>
                      <td>
                        <ScoreBar score={h.overall} width={60} /> <Assessment label={h.assessment === 'Not analysed' ? null : h.assessment} />
                      </td>
                      <td className="text-[11px] text-amber">{h.flags.join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {p.risk && (
            <div className="grid gap-x-4 gap-y-3 xl:grid-cols-2">
              <Panel title="Risk" kicker={`${p.risk.sessions} common sessions`} testid="pi-risk">
                <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Stat label="Volatility" value={p.risk.volatility === null ? '—' : share(p.risk.volatility)} sub="a year" />
                  <Stat label="Beta" value={p.risk.beta?.toFixed(2) ?? '—'} sub={`vs ${p.benchmark}`} />
                  <Stat label="1-day VaR 95%" value={p.risk.var95 === null ? '—' : pct(-p.risk.var95)} sub="a bad day, 1 in 20" />
                  <Stat label="Worst month" value={<Delta v={p.risk.worstMonth} d={1} />} />
                </div>
                <div className="text-[10px] tracking-wider text-faint uppercase">Downside scenarios</div>
                {p.risk.scenarios.map((s) => (
                  <div key={s.label} className="flex gap-2 text-[12px]">
                    <span className="text-muted">{s.label}</span>
                    <span className="ml-auto tabular-nums text-crimson">{pct(s.impact, 1)}</span>
                  </div>
                ))}
                <div className="mt-2 text-[10px] tracking-wider text-faint uppercase">Share of portfolio risk</div>
                <Bars rows={p.risk.riskContribution.map((r) => ({ label: `${r.symbol} (${share(r.weight)} weight)`, value: r.share }))} />
                {p.risk.liquidity.length > 0 && (
                  <p className="mt-2 text-[11.5px] text-amber">
                    Liquidity: {p.risk.liquidity.map((l) => `${l.symbol} ≈ ${l.daysToExit.toFixed(1)} days to sell`).join(' · ')}
                  </p>
                )}
                <ul className="mt-2 list-disc pl-4 text-[10.5px] text-faint">
                  {p.risk.notes.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </Panel>
              <div className="space-y-3">
                <Panel title="Correlation" kicker="daily returns; orange = move together, blue = opposite">
                  {p.risk.symbols.length > 1 ? <Heatmap labels={p.risk.symbols} matrix={p.risk.correlation} /> : <Muted>Needs at least two priced holdings.</Muted>}
                </Panel>
                <Panel title="Sector exposure">
                  <Bars rows={p.risk.sectors.map((s) => ({ label: s.key, value: s.share }))} />
                </Panel>
                <Panel title={`Today’s holdings vs ${p.benchmark}`} kicker="today’s share counts held unchanged over each window">
                  {p.risk.backtest.map((b) => (
                    <div key={b.window} className="flex gap-3 text-[12px] tabular-nums">
                      <span className="w-20 text-muted">{b.window}</span>
                      <span>
                        Portfolio <Delta v={b.portfolio} d={1} />
                      </span>
                      <span>
                        Benchmark <Delta v={b.benchmark} d={1} />
                      </span>
                    </div>
                  ))}
                </Panel>
              </div>
            </div>
          )}
          {p.history.length > 1 && (
            <Panel title="Recorded portfolio value" kicker="from your net-worth snapshots">
              <IndexedChart series={[{ label: 'Portfolio value', points: p.history }]} />
            </Panel>
          )}
        </>
      )}
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- markets

export function MarketsView({ tick, open }: { tick: number; open: Open }) {
  const { data: m, error, loading, reload } = useLoad(() => call('tickr3.markets'), [tick])
  if (loading && !m) return <Loading label="Reading the markets…" />
  if (error || !m) return <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
  const group = (g: string) => m.tiles.filter((t) => t.group === g)
  const row = (t: (typeof m.tiles)[number]) => (
    <tr key={t.symbol} className="border-t border-white/5">
      <td className="py-1">
        <button className="text-left text-ink hover:text-accent" onClick={() => !t.symbol.includes('=') && !t.symbol.startsWith('^') && open(t.symbol, t.exchange)}>
          {t.label}
        </button>
        <span className="ml-1 text-[10px] text-faint">{t.symbol}</span>
      </td>
      <td className="text-right tabular-nums text-ink">{t.price === null ? '—' : t.group === 'rates' ? `${t.price.toFixed(2)}%` : px(t.price)}</td>
      <td className="text-right">
        <Delta v={t.d1} />
      </td>
      <td className="text-right">
        <Delta v={t.m1} d={1} />
      </td>
      <td className="text-right">
        <Delta v={t.m3} d={1} />
      </td>
      <td className="text-right">
        <Delta v={t.y1} d={1} />
      </td>
      <td className="text-right text-[11px] text-muted">{t.aboveSma200 === null ? '—' : t.aboveSma200 ? 'above' : 'below'}</td>
      <td className="pl-2 text-[11px] text-amber">{t.error?.slice(0, 60)}</td>
    </tr>
  )
  const head = (
    <thead className="text-[10.5px] text-faint">
      <tr>
        <th className="text-left font-normal" />
        <th className="text-right font-normal">Last</th>
        <th className="text-right font-normal">1D</th>
        <th className="text-right font-normal">1M</th>
        <th className="text-right font-normal">3M</th>
        <th className="text-right font-normal">1Y</th>
        <th className="text-right font-normal">vs 200d</th>
        <th />
      </tr>
    </thead>
  )
  const sectors = [...group('sector')].sort((a, b) => (b.m3 ?? -9) - (a.m3 ?? -9))
  return (
    <div className="space-y-3" data-testid="markets">
      <Panel title="Market conditions" kicker={`${ago(m.generatedAt)} · daily closes, delayed`}>
        <div className="font-display text-[18px] text-ink" data-testid="market-regime">
          {m.regime.label}
        </div>
        <ul className="mt-1 text-[12px] text-muted">
          {m.regime.evidence.map((e) => (
            <li key={e}>• {e}</li>
          ))}
        </ul>
        {m.breadth && (
          <p className="mt-1 text-[11.5px] text-faint">
            Sector breadth today: {m.breadth.up} up, {m.breadth.down} down
          </p>
        )}
      </Panel>
      <div className="grid gap-x-4 gap-y-3 xl:grid-cols-2">
        <Panel title="Indices">
          <table className="w-full text-[12px]">
            {head}
            <tbody>{group('index').map(row)}</tbody>
          </table>
        </Panel>
        <Panel title="Rates, currency & commodities">
          <table className="w-full text-[12px]">
            {head}
            <tbody>{[...group('rates'), ...group('macro')].map(row)}</tbody>
          </table>
        </Panel>
      </div>
      <Panel title="Sector performance" kicker="US sector ETFs, ranked by 3-month return">
        <div className="grid gap-4 lg:grid-cols-2">
          <Bars rows={sectors.filter((s) => s.m3 !== null).map((s) => ({ label: s.label, value: s.m3 as number }))} fmt={(v) => pct(v, 1)} />
          <table className="w-full text-[12px]">
            {head}
            <tbody>{sectors.map(row)}</tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Market news" kicker="headlines with publisher and time; reporting, not TickR’s view">
        {m.news.length ? (
          <ul className="space-y-1">
            {m.news.map((n) => (
              <li key={n.url} className="text-[12px]">
                <a href={n.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent">
                  {n.title}
                </a>
                <span className="ml-1 text-[10.5px] text-faint">
                  {n.source} · {n.publishedAt ? ago(n.publishedAt) : 'undated'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Muted>No market headlines available right now.</Muted>
        )}
      </Panel>
      <ul className="text-[11px] text-faint">
        {m.unavailable.map((u) => (
          <li key={u}>• {u}</li>
        ))}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------- discover

export function DiscoverView({ open }: { open: Open }) {
  const [screen, setScreen] = useState('undervalued_growth_stocks')
  const [run, setRun] = useState(0)
  const { data: d, error, loading, reload } = useLoad(() => (run ? call('tickr3.discover', screen) : Promise.resolve(null)), [run])
  return (
    <div className="space-y-3" data-testid="discover">
      <Panel title="Opportunity screen" kicker="candidates from a screen, then scored by TickR on their own statements and prices">
        <div className="flex flex-wrap items-center gap-1.5">
          {(d?.screens ?? [
            { id: 'undervalued_growth_stocks', title: 'Undervalued growth', description: '' },
            { id: 'undervalued_large_caps', title: 'Undervalued large caps', description: '' },
            { id: 'growth_technology_stocks', title: 'Growth technology', description: '' },
            { id: 'most_actives', title: 'Most active', description: '' },
            { id: 'day_gainers', title: 'Day gainers', description: '' }
          ]).map((s) => (
            <button key={s.id} aria-pressed={screen === s.id} onClick={() => setScreen(s.id)} title={s.description} className={`rounded-sm px-2 py-1 text-[11.5px] ring-1 ${screen === s.id ? 'bg-[#1f8fff]/20 text-[#bfe0ff] ring-[#1f8fff]/40' : 'text-muted ring-white/10 hover:text-ink'}`}>
              {s.title}
            </button>
          ))}
          <Btn testid="discover-run" primary busy={loading && run > 0} onClick={() => setRun((x) => x + 1)}>
            <ScanLine size={11} /> Run screen
          </Btn>
        </div>
        {d && <p className="mt-2 text-[11.5px] text-faint">{d.criteria}</p>}
      </Panel>
      {!run ? (
        <Muted>Choose a screen and press Run. Each candidate is scored on up to six dimensions (about two data requests each; results are cached for a day).</Muted>
      ) : loading ? (
        <Loading label="Scoring candidates…" />
      ) : error ? (
        <ErrorNote text={error} retry={reload} />
      ) : d ? (
        <>
          <Panel title={`Worth researching (${d.opportunities.length} of ${d.candidates})`} testid="discover-results">
            {d.opportunities.length ? (
              <table className="w-full text-[12px]">
                <tbody>
                  {d.opportunities.map((o) => (
                    <tr key={o.symbol} className="border-t border-white/5 align-top">
                      <td className="py-1">
                        <Ticker symbol={o.symbol} exchange={o.exchange} name={o.name} size={20} onClick={() => open(o.symbol, o.exchange)} />
                      </td>
                      <td className="text-right tabular-nums">{px(o.price, o.currency ?? '')}</td>
                      <td className="pl-3">
                        <ScoreBar score={o.overall} width={70} />
                        <div>
                          <Assessment label={o.assessment} confidence={o.confidence} />
                        </div>
                      </td>
                      <td className="pl-3 text-[11px]">
                        <div className="text-ok">{o.strengths.join(' · ') || '—'}</div>
                        <div className="text-amber">{o.concerns.join(' · ')}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Muted>No candidate met the bar today. TickR doesn’t force opportunities.</Muted>
            )}
          </Panel>
          {d.rejected.length > 0 && (
            <details className="text-[11.5px] text-muted">
              <summary className="cursor-pointer">Why {d.rejected.length} candidate(s) were left out</summary>
              <ul className="mt-1">
                {d.rejected.map((r) => (
                  <li key={r.symbol}>
                    {r.symbol}: {r.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------- watchlists

type SortKey = 'symbol' | 'dayChangePct' | 'm1' | 'y1' | 'overall'
export function WatchlistsView({ tick, open }: { tick: number; open: Open }) {
  const [n, setN] = useState(0)
  const lists = useLoad(() => call('tickr3.lists'), [tick, n])
  const [sel, setSel] = useState(0)
  const rows = useLoad(() => call('tickr3.watchRows', sel), [sel, tick, n])
  const [name, setName] = useState('')
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'overall', dir: -1 })
  const [busy, setBusy] = useState(false)
  const sorted = useMemo(() => {
    const r = [...(rows.data ?? [])]
    return r.sort((a, b) => {
      const va = a[sort.k] as number | string | null
      const vb = b[sort.k] as number | string | null
      if (va === null) return 1
      if (vb === null) return -1
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir
    })
  }, [rows.data, sort])
  const th = (k: SortKey, label: string) => (
    <th className="text-right font-normal">
      <button onClick={() => setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : -1 }))} className={sort.k === k ? 'text-ink' : 'hover:text-ink'}>
        {label}
        {sort.k === k ? (sort.dir === -1 ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  )
  const cur = lists.data?.find((l) => l.id === sel)
  const remove = async (w: WatchRow) => {
    await act(() => call('tickr3.setMember', sel, w.symbol, w.exchange, w.name, false), `Removed ${w.symbol}`)
    setN((x) => x + 1)
  }
  return (
    <div className="space-y-3" data-testid="watchlists">
      <Panel
        title="Lists"
        right={
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault()
              if (name.trim()) void act(() => call('tickr3.createList', name.trim()), `Created “${name.trim()}”`).then((id) => (setName(''), setN((x) => x + 1), id && setSel(id)))
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New list name" aria-label="New list name" className="w-36 rounded-sm bg-white/[0.04] px-1.5 py-0.5 text-[11.5px] text-ink ring-1 ring-white/10" />
            <Btn testid="wl-create" onClick={() => name.trim() && void act(() => call('tickr3.createList', name.trim()), `Created “${name.trim()}”`).then((id) => (setName(''), setN((x) => x + 1), id && setSel(id)))}>
              <Plus size={11} /> List
            </Btn>
          </form>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {lists.data?.map((l) => (
            <button key={l.id} aria-pressed={sel === l.id} onClick={() => setSel(l.id)} className={`rounded-sm px-2 py-1 text-[11.5px] ring-1 ${sel === l.id ? 'bg-[#1f8fff]/20 text-[#bfe0ff] ring-[#1f8fff]/40' : 'text-muted ring-white/10 hover:text-ink'}`}>
              {l.name} <span className="text-faint">{l.count}</span>
            </button>
          ))}
          {cur && cur.id !== 0 && (
            <Btn
              onClick={() => {
                if (window.confirm(`Delete the list “${cur.name}”? The companies stay in your other lists.`)) void act(() => call('tickr3.deleteList', cur.id), 'List deleted').then(() => (setSel(0), setN((x) => x + 1)))
              }}
            >
              <Trash2 size={11} /> Delete list
            </Btn>
          )}
          <Btn
            busy={busy}
            onClick={async () => {
              setBusy(true)
              await act(() => call('tickr3.analyseAll'), 'Scorecards updated')
              setBusy(false)
              setN((x) => x + 1)
            }}
          >
            <RefreshCw size={11} /> Score all
          </Btn>
        </div>
        <p className="mt-1.5 text-[11px] text-faint">Add companies from any stock page (Watch, or the Lists menu).</p>
      </Panel>
      <Panel title={cur?.name ?? 'Watchlist'} kicker="click a column to sort">
        {rows.loading && !rows.data ? (
          <Loading />
        ) : rows.error ? (
          <ErrorNote text={rows.error} retry={rows.reload} />
        ) : sorted.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]" data-testid="wl-table">
              <thead className="text-[10.5px] text-faint">
                <tr>
                  <th className="text-left font-normal">
                    <button onClick={() => setSort((s) => ({ k: 'symbol', dir: s.k === 'symbol' ? (-s.dir as 1 | -1) : 1 }))}>Company</button>
                  </th>
                  <th className="text-right font-normal">Price</th>
                  {th('dayChangePct', 'Today')}
                  {th('m1', '1M')}
                  {th('y1', '1Y')}
                  {th('overall', 'Score')}
                  <th className="pl-3 text-left font-normal">Latest</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sorted.map((w) => (
                  <tr key={`${w.symbol}:${w.exchange}`} className="border-t border-white/5 align-top">
                    <td className="py-1">
                      <Ticker symbol={w.symbol} exchange={w.exchange} name={w.name} size={20} onClick={() => open(w.symbol, w.exchange)} />
                    </td>
                    <td className="text-right tabular-nums">
                      {px(w.price, w.currency ?? '')}
                      <div>{w.stamp ? <Fresh s={w.stamp} /> : <span className="text-[10.5px] text-amber">{w.error?.slice(0, 50)}</span>}</div>
                    </td>
                    <td className="text-right">
                      <Delta v={w.dayChangePct} />
                    </td>
                    <td className="text-right">
                      <Delta v={w.m1} d={1} />
                    </td>
                    <td className="text-right">
                      <Delta v={w.y1} d={1} />
                    </td>
                    <td className="text-right">
                      <ScoreBar score={w.overall} width={50} />
                      <div>
                        <Assessment label={w.assessment} />
                      </div>
                    </td>
                    <td className="max-w-[280px] pl-3 text-[11px] text-muted">
                      {w.development && <div className="text-amber">{w.development}</div>}
                      {w.research && <div className="line-clamp-2">Research {w.research.at.slice(0, 10)}: {w.research.summary}</div>}
                      {w.alerts.length > 0 && <div className="text-faint">Alerts: {w.alerts.map((a) => `${a.op} ${a.price}`).join(', ')}</div>}
                    </td>
                    <td>
                      <button aria-label={`Remove ${w.symbol}`} className="text-faint hover:text-crimson" onClick={() => void remove(w)}>
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Muted>This list is empty.</Muted>
        )}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- alerts (explained log)

export function AlertLogView({ tick, children }: { tick: number; children: ReactNode }) {
  const [n, setN] = useState(0)
  const log = useLoad(() => call('tickr.alertLog'), [tick, n])
  const [busy, setBusy] = useState(false)
  const scan = async () => {
    setBusy(true)
    const r = await act(() => call('tickr3.scan'))
    if (r) await act(async () => undefined, r.length ? `${r.length} new development(s)` : 'Nothing significant found')
    setBusy(false)
    setN((x) => x + 1)
  }
  return (
    <div className="space-y-3" data-testid="alerts-view">
      <Panel title="Developments" kicker="every alert says why it fired" right={<Btn testid="alerts-scan" busy={busy} onClick={() => void scan()}><ScanLine size={11} /> Scan now</Btn>}>
        {log.loading && !log.data ? (
          <Loading />
        ) : log.error ? (
          <ErrorNote text={log.error} />
        ) : log.data?.length ? (
          <ul className="space-y-1.5">
            {log.data.map((a) => (
              <li key={a.key} className="border-t border-white/5 pt-1 text-[12px] first:border-0">
                <div className="flex gap-2">
                  <span className={a.severity === 'warn' ? 'text-amber' : 'text-ink'}>{a.title}</span>
                  <span className="ml-auto text-[10.5px] text-faint">{new Date(a.at).toLocaleString()}</span>
                </div>
                <p className="text-[11.5px] text-muted">{a.body ?? 'Recorded before alerts carried explanations.'}</p>
              </li>
            ))}
          </ul>
        ) : (
          <Muted>No alerts yet. TickR checks after every price refresh: unusual moves (compared with each stock’s own normal swing), research overtaken by the price, rising concentration, your price levels and daily-move thresholds.</Muted>
        )}
      </Panel>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- performance analytics

export function PerformanceView({ tick, go, children }: { tick: number; go: Go; children: ReactNode }) {
  const [n, setN] = useState(0)
  const { data: p, error, loading, reload } = useLoad(() => call('tickr3.performance'), [tick, n])
  const [busy, setBusy] = useState(false)
  const resolve = async () => {
    setBusy(true)
    const r = await act(() => call('tickr3.resolveCalls'))
    if (r) await act(async () => undefined, `${r.resolved} outcome(s) scored`)
    setBusy(false)
    setN((x) => x + 1)
  }
  return (
    <div className="space-y-3" data-testid="performance">
      {loading && !p ? (
        <Loading />
      ) : error || !p ? (
        <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
      ) : (
        <>
          <Panel title="TickR’s analytical accuracy" kicker={p.note} right={<Btn testid="perf-resolve" busy={busy} onClick={() => void resolve()}>Score due calls</Btn>}>
            <div className="mb-2 grid grid-cols-2 gap-4 md:grid-cols-4">
              <Stat large label="Hit rate" value={p.calibration.hitRate === null ? '—' : share(p.calibration.hitRate)} sub={`${p.calibration.right} of ${p.calibration.resolved} scored`} testid="perf-hit" />
              <Stat label="Calls recorded" value={p.calls} sub="assessments, scorecards, research" />
              <Stat label="Awaiting outcome" value={p.pending} sub="90-day horizon not reached" />
              <Stat label="Benchmark" value={p.benchmark?.name ?? '—'} />
            </div>
            {p.calibration.weaknesses.length > 0 && (
              <div className="mb-2">
                <div className="text-[10px] tracking-wider text-amber uppercase">Recurring weaknesses (fed back into new research)</div>
                <ul className="text-[12px] text-ink">
                  {p.calibration.weaknesses.map((w) => (
                    <li key={w}>• {w}</li>
                  ))}
                </ul>
              </div>
            )}
            {p.calibration.strengths.length > 0 && (
              <div className="mb-2">
                <div className="text-[10px] tracking-wider text-ok uppercase">Where it has been reliable</div>
                <ul className="text-[12px] text-ink">
                  {p.calibration.strengths.map((w) => (
                    <li key={w}>• {w}</li>
                  ))}
                </ul>
              </div>
            )}
            {p.calibration.byGroup.length ? (
              <Bars rows={p.calibration.byGroup.map((g) => ({ label: `${g.group} (n=${g.n})`, value: g.hitRate }))} fmt={(v) => share(v)} max={1} />
            ) : (
              <Muted>No call has reached its 30-day horizon yet. Outcomes appear automatically after each scheduled refresh; past calls are never edited.</Muted>
            )}
          </Panel>
          {p.portfolio.length > 1 && p.benchmark && (
            <Panel title="Your portfolio vs benchmark" kicker="recorded portfolio value (includes deposits and new purchases) vs the benchmark price, both indexed to 100">
              <IndexedChart series={[{ label: 'Portfolio value', points: p.portfolio }, { label: p.benchmark.name, points: p.benchmark.series.map((x) => ({ date: x.date, value: x.close })) }]} />
            </Panel>
          )}
          {p.outcomes.length > 0 && (
            <Panel title="Scored calls">
              <div className="max-h-[340px] overflow-auto">
                <table className="w-full text-[11.5px] tabular-nums">
                  <thead className="sticky top-0 bg-[#0a1220] text-faint">
                    <tr>
                      <th className="text-left font-normal">Made</th>
                      <th className="text-left font-normal">Stock</th>
                      <th className="text-left font-normal">Source</th>
                      <th className="text-left font-normal">Call</th>
                      <th className="text-right font-normal">Horizon</th>
                      <th className="text-right font-normal">Stock</th>
                      <th className="text-right font-normal">Benchmark</th>
                      <th className="text-right font-normal">Excess</th>
                      <th className="text-right font-normal">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.outcomes.map((o, i) => (
                      <tr key={i} className="border-t border-white/5">
                        <td>{o.at.slice(0, 10)}</td>
                        <td>{o.symbol}</td>
                        <td className="text-muted">{o.kind}</td>
                        <td className={o.direction === 'positive' ? 'text-ok' : o.direction === 'negative' ? 'text-crimson' : 'text-muted'}>{o.direction}</td>
                        <td className="text-right">{o.horizonDays}d</td>
                        <td className="text-right">{pct(o.stockReturn, 1)}</td>
                        <td className="text-right">{pct(o.benchmarkReturn, 1)}</td>
                        <td className="text-right">{pct(o.excess, 1)}</td>
                        <td className={`text-right ${o.verdict === 'right' ? 'text-ok' : 'text-crimson'}`}>{o.verdict}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
          <p className="text-[11px] text-faint">
            Paper-trading results are kept separate from your real portfolio —{' '}
            <button className="text-accent hover:underline" onClick={() => go('paper')}>
              open the Paper Trading Lab
            </button>
            .
          </p>
        </>
      )}
      {children}
    </div>
  )
}
