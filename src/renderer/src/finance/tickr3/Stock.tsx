// TICKR Stock Intelligence: one research environment per company — header with price and data
// timestamp, overview, an interactive chart with moving averages, the transparent scorecard, technical
// and fundamental intelligence (explained), statements, sentiment with sources, AI research, the
// conclusion and what would change it, and TickR's own track record on this stock.
import { useMemo, useState } from 'react'
import { Bell, BookmarkPlus, Eye, EyeOff, FlaskConical, Sparkles } from 'lucide-react'
import type { Candle, HistoryRange } from '@shared/finance/market'
import type { ResearchReport, StockProfile } from '@shared/finance/tickr3'
import { overlays } from '@shared/finance/intel'
import { call, errText } from '../../lib/rpc'
import { CompanyLogo, ExchangeTag } from '../tickr/brand'
import { ReportView } from './Research'
import { act, ago, Assessment, big, Btn, Delta, ErrorNote, Fresh, Loading, Muted, Panel, pct, PriceChart, px, ScoreBar, Stat, TONE, useLoad, YearBars } from './ui'
import type { Go } from './Command'
import { Pipeline, RiskPanel, TrendPanel, useStages, PriceKindTag, type Stages } from './Pipeline'

const RANGES: { id: HistoryRange | '2y'; label: string; days: number }[] = [
  { id: '1d', label: '1D', days: 0 },
  { id: '5d', label: '5D', days: 0 },
  { id: '1m', label: '1M', days: 23 },
  { id: '3m', label: '3M', days: 66 },
  { id: '6m', label: '6M', days: 130 },
  { id: 'ytd', label: 'YTD', days: 0 },
  { id: '1y', label: '1Y', days: 252 },
  { id: '2y', label: '2Y', days: 520 },
  { id: '5y', label: '5Y', days: 0 },
  { id: 'max', label: 'MAX', days: 0 }
]
/** Ranges fetched on demand (intraday, weekly and monthly bars) rather than cut from the daily history. */
const REMOTE = new Set(['1d', '5d', '5y', 'max'])
const QUESTIONS = ['Is this company fundamentally strong?', 'Why has this stock moved recently?', 'What are the biggest risks?', 'Is the valuation high?', 'What would need to happen for this company to grow?', 'What is the strongest argument against investing in this company?', 'What are analysts and the press saying?']

export function StockView({ symbol, exchange, tick, go, onResearch }: { symbol: string; exchange: string; tick: number; go: Go; onResearch: (symbols: { symbol: string; exchange: string }[], q?: string) => void }) {
  const [n, setN] = useState(0)
  const { data: p, error, loading, reload, set } = useLoad(() => call('tickr3.profile', symbol, exchange), [symbol, exchange, tick, n])
  const bars = useLoad(() => call('tickr3.bars', symbol, exchange), [symbol, exchange])
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('1y')
  const five = useLoad(() => (REMOTE.has(range) ? call('tickr.history', symbol, exchange, range as HistoryRange) : Promise.resolve([] as Candle[])), [symbol, exchange, range])
  const stages = useStages(symbol, exchange, n)
  const [busy, setBusy] = useState<string | null>(null)
  const [report, setReport] = useState<ResearchReport | null>(null)
  const [alertAt, setAlertAt] = useState('')
  const chart = useMemo(() => {
    if (REMOTE.has(range)) return { bars: five.data ?? [], ov: undefined }
    const all = bars.data ?? []
    const ov = overlays(all.map((b) => b.close))
    const r = RANGES.find((x) => x.id === range)!
    const start = range === 'ytd' ? Math.max(0, all.findIndex((b) => b.t >= `${new Date().getFullYear()}-01-01`)) : Math.max(0, all.length - r.days)
    return { bars: all.slice(start), ov: [{ label: '50-day avg', values: ov.sma50.slice(start) }, { label: '200-day avg', values: ov.sma200.slice(start) }] }
  }, [bars.data, five.data, range])
  // Progressive: the price, trend and risk appear as soon as each is ready; the full profile fills in after.
  if (loading && !p) return <EarlyView symbol={symbol} exchange={exchange} stages={stages} />
  if (error || !p) return <ErrorNote text={error ?? 'Unavailable.'} retry={reload} />
  const q = p.quote.available ? p.quote.quote : null
  const research = async (question: string) => {
    setBusy(question)
    const r = await act(() => call('tickr3.research', { question, symbols: [{ symbol: p.symbol, exchange: p.exchange }] }))
    if (r) setReport(r)
    setBusy(null)
  }
  const toggleWatch = async () => {
    await act(() => call('tickr3.setMember', 0, p.symbol, p.exchange, p.name, !p.watching), p.watching ? 'Removed from watchlist' : 'Added to watchlist')
    set({ ...p, watching: !p.watching })
  }
  const addAlert = async (op: 'above' | 'below') => {
    const price = Number(alertAt)
    if (!(price > 0)) return
    const cur = await call('tickr.alerts')
    await act(() => call('tickr.setAlerts', { levels: [...cur.levels, { symbol: p.symbol, exchange: p.exchange, op, price }] }), `Alert set: ${p.symbol} ${op} ${price}`)
    setAlertAt('')
  }
  const sentiment = async () => {
    setBusy('sent')
    const s = await act(() => call('tickr3.sentiment', p.symbol, p.exchange))
    setBusy(null)
    if (s) setN((x) => x + 1)
  }
  const fin = p.fin.available ? p.fin : null
  const latest = report ?? null
  return (
    <div className="space-y-3" data-testid="stock-intel">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] pb-3">
        <CompanyLogo symbol={p.symbol} exchange={p.exchange} size={40} name={p.name} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate font-display text-[20px] text-ink" data-testid="stock-name">
              {p.name}
            </h2>
            <ExchangeTag exchange={p.exchange} />
          </div>
          <div className="text-[11.5px] text-muted">
            {p.symbol} · {p.identity.sector ?? 'sector unknown'}
            {p.identity.industry ? ` · ${p.identity.industry}` : ''}
            {p.identity.country ? ` · ${p.identity.country}` : ''}
          </div>
        </div>
        <div className="ml-4 tabular-nums">
          <div className="font-display text-[26px] leading-none text-ink" data-testid="stock-price">
            {q ? px(q.price, q.currency) : '—'}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[12px]">
            {q && <Delta v={q.changePct !== null ? q.changePct / 100 : null} />}
            {q && <Fresh s={q.stamp} />}
            {q?.marketOpen !== null && q?.marketOpen !== undefined && <span className="text-[10.5px] text-faint">{q.marketOpen ? 'Market open' : 'Market closed'}</span>}
          </div>
          {!q && !p.quote.available && <p className="text-[11px] text-amber">{p.quote.message}</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Btn testid="stock-watch" onClick={() => void toggleWatch()}>
            {p.watching ? <EyeOff size={11} /> : <Eye size={11} />} {p.watching ? 'Unwatch' : 'Watch'}
          </Btn>
          {p.lists.length > 0 && (
            <select aria-label="Add to list" className="rounded-sm bg-white/[0.04] px-1.5 py-1 text-[11.5px] text-muted ring-1 ring-white/10" value="" onChange={(e) => {
              const l = p.lists.find((x) => String(x.id) === e.target.value)
              if (!l) return
              void act(() => call('tickr3.setMember', l.id, p.symbol, p.exchange, p.name, !l.member), l.member ? `Removed from ${l.name}` : `Added to ${l.name}`).then(() => setN((x) => x + 1))
            }}>
              <option value="">Lists…</option>
              {p.lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.member ? '✓ ' : ''}
                  {l.name}
                </option>
              ))}
            </select>
          )}
          <Btn testid="stock-research" primary onClick={() => onResearch([{ symbol: p.symbol, exchange: p.exchange }])}>
            <Sparkles size={11} /> AI Research
          </Btn>
          <Btn onClick={() => go('paper')} title="Simulate a trade in the Paper Trading Lab">
            <FlaskConical size={11} /> Paper trade
          </Btn>
        </div>
      </div>

      <Pipeline stages={stages} aiState={busy ? 'running' : report ? 'done' : 'idle'} />

      <div className="grid gap-x-4 gap-y-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Panel
            title="Price"
            kicker={bars.data?.length ? `${bars.data.length} daily sessions · ${q?.stamp.source ?? ''}` : undefined}
            right={
              <div className="flex gap-0.5" role="group" aria-label="Time range">
                {RANGES.map((r) => (
                  <button key={r.id} aria-pressed={range === r.id} onClick={() => setRange(r.id)} className={`rounded-sm px-1.5 py-0.5 text-[10.5px] ${range === r.id ? 'bg-[#1f8fff]/20 text-[#bfe0ff]' : 'text-faint hover:text-ink'}`}>
                    {r.label}
                  </button>
                ))}
              </div>
            }
          >
            {bars.loading || five.loading ? <Loading /> : five.error && REMOTE.has(range) ? <ErrorNote text={five.error} /> : bars.error ? <ErrorNote text={bars.error} /> : <PriceChart bars={chart.bars} overlays={chart.ov} currency={q?.currency} />}
          </Panel>
          <TrendPanel stage={stages.trend} currency={q?.currency} />
          <RiskPanel stage={stages.risk} />
          <Panel title="Scorecard" kicker={p.score.method} testid="stock-scorecard">
            <div className="mb-2 flex flex-wrap items-end gap-5">
              <Stat large label="Overall" value={p.score.overall ?? '—'} sub={<Assessment label={p.score.assessment} confidence={p.score.confidence} />} testid="stock-overall" />
              <Stat label="Inputs available" value={`${Math.round(p.score.coverage * 100)}%`} sub="missing inputs count as neutral" />
            </div>
            <div className="divide-y divide-white/5">
              {p.score.dimensions.map((d) => (
                <details key={d.key} className="group py-1">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px]">
                    <span className="w-52 text-ink">{d.label}</span>
                    <ScoreBar score={d.score} width={140} />
                    <span className="text-[10.5px] text-faint">{d.inputs.length}/{d.inputs.length + d.missing.length} inputs</span>
                    <span className="ml-auto text-[10.5px] text-faint group-open:hidden">how?</span>
                  </summary>
                  <div className="mt-1 space-y-1 pl-2 text-[11.5px]">
                    <p className="text-muted">{d.method}</p>
                    {d.inputs.map((i) => (
                      <div key={i.label} className="flex gap-2">
                        <span className="w-48 text-muted">{i.label}</span>
                        <span className="w-24 tabular-nums text-ink">{i.value}</span>
                        <span className="tabular-nums text-faint">→ {i.points}</span>
                      </div>
                    ))}
                    {d.missing.length > 0 && <p className="text-amber">Missing (counted as neutral): {d.missing.join(', ')}</p>}
                  </div>
                </details>
              ))}
            </div>
            <ul className="mt-2 list-disc pl-4 text-[11px] text-faint">
              {p.score.caveats.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Panel>
          <Panel title="Technical intelligence" kicker={p.tech.available ? `${p.tech.report.bars} sessions · as of ${p.tech.report.asOf}` : undefined} testid="stock-technical">
            {p.tech.available ? (
              <>
                <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-5">
                  <Stat label="Trend" value={<span className="capitalize">{p.tech.report.trend}</span>} />
                  <Stat label="1 month" value={<Delta v={p.tech.report.returns.m1} d={1} />} />
                  <Stat label="6 months" value={<Delta v={p.tech.report.returns.m6} d={1} />} />
                  <Stat label="1 year" value={<Delta v={p.tech.report.returns.y1} d={1} />} />
                  <Stat label="Max drawdown (1y)" value={<Delta v={p.tech.report.maxDrawdown} d={0} />} />
                </div>
                <table className="w-full text-[11.5px]">
                  <tbody>
                    {p.tech.report.readings.map((r) => (
                      <tr key={r.key} className="border-t border-white/5 align-top">
                        <td className="w-48 py-1 text-muted">{r.label}</td>
                        <td className={`w-28 py-1 tabular-nums ${TONE[r.tone]}`}>{r.display}</td>
                        <td className="py-1 text-muted">{r.meaning}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11.5px] text-muted">
                  Estimated support: <span className="text-ink tabular-nums">{p.tech.report.support.length ? p.tech.report.support.map((x) => px(x)).join(', ') : 'none found'}</span> · resistance: <span className="text-ink tabular-nums">{p.tech.report.resistance.length ? p.tech.report.resistance.map((x) => px(x)).join(', ') : 'none found'}</span>
                </p>
                <ul className="mt-1 list-disc pl-4 text-[11px] text-faint">
                  {p.tech.report.limitations.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </>
            ) : (
              <Muted>{p.tech.message}</Muted>
            )}
          </Panel>
          <Panel title="Fundamental intelligence" kicker={fin ? `${fin.data.source} · statements in ${fin.report.currency ?? '?'} · latest fiscal year ${fin.report.latestYear ?? '?'}` : undefined} testid="stock-fundamental">
            {fin ? (
              <>
                {fin.report.notes.length > 0 && (
                  <ul className="mb-2 space-y-0.5 text-[12px] text-ink">
                    {fin.report.notes.map((n) => (
                      <li key={n}>• {n}</li>
                    ))}
                  </ul>
                )}
                <div className="grid gap-4 lg:grid-cols-2">
                  <YearBars years={fin.data.years.map((y) => y.fiscalDate)} series={[{ label: 'Revenue', values: fin.data.years.map((y) => y.revenue) }, { label: 'Net income', values: fin.data.years.map((y) => y.netIncome) }, { label: 'Free cash flow', values: fin.data.years.map((y) => y.freeCashFlow) }]} />
                  <table className="w-full text-[11.5px]">
                    <tbody>
                      {fin.report.readings.map((r) => (
                        <tr key={r.key} className="border-t border-white/5 align-top" title={r.meaning}>
                          <td className="py-0.5 text-muted">{r.label}</td>
                          <td className={`py-0.5 text-right tabular-nums ${TONE[r.tone]}`}>{r.display}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <details className="mt-2 text-[11.5px]">
                  <summary className="cursor-pointer text-muted">What each figure means</summary>
                  <dl className="mt-1 space-y-1">
                    {fin.report.readings.map((r) => (
                      <div key={r.key}>
                        <dt className="text-ink">{r.label}</dt>
                        <dd className="text-muted">{r.meaning}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <details className="mt-1 text-[11.5px]">
                  <summary className="cursor-pointer text-muted">Annual statements ({fin.data.years.length} years)</summary>
                  <div className="overflow-x-auto">
                    <table className="mt-1 w-full tabular-nums">
                      <thead className="text-faint">
                        <tr>
                          <th className="text-left font-normal">Fiscal year</th>
                          {['Revenue', 'Gross profit', 'Operating inc.', 'Net income', 'EPS', 'FCF', 'Debt', 'Cash', 'Equity'].map((h) => (
                            <th key={h} className="text-right font-normal">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {fin.data.years.map((y) => (
                          <tr key={y.fiscalDate} className="border-t border-white/5">
                            <td>{y.fiscalDate}</td>
                            {[y.revenue, y.grossProfit, y.operatingIncome, y.netIncome].map((v, i) => (
                              <td key={i} className="text-right">
                                {big(v)}
                              </td>
                            ))}
                            <td className="text-right">{y.epsDiluted?.toFixed(2) ?? '—'}</td>
                            {[y.freeCashFlow, y.totalDebt, y.cash, y.equity].map((v, i) => (
                              <td key={i} className="text-right">
                                {big(v)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            ) : (
              <Muted>{p.fin.available ? '' : p.fin.message}</Muted>
            )}
          </Panel>
        </div>

        <div className="space-y-3">
          <Panel title="Overview">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Market cap" value={big(fin?.data.marketCap ?? null)} sub={fin?.data.marketCap ? `price × ${big(fin.data.years[fin.data.years.length - 1]?.shares ?? null)} shares` : 'unavailable for this listing'} />
              <Stat label="52-week range" value={q?.week52Low && q.week52High ? `${px(q.week52Low)} – ${px(q.week52High)}` : '—'} />
            </div>
            <p className="mt-2 text-[11.5px] text-faint">A written company description and revenue breakdown are not provided by the connected sources; ask AI Research about the business model and it will answer from the statements and news it can cite.</p>
            {p.held && (
              <div className="mt-2 border-t border-white/5 pt-2 text-[12px]" data-testid="stock-held">
                <div className="text-[10px] tracking-wider text-faint uppercase">Your position</div>
                <div className="text-ink">
                  {p.held.quantity.toLocaleString()} shares · avg cost {px(p.held.avgCost, p.held.currency)} · {p.held.accounts.join(', ')}
                </div>
                {p.held.unrealizedPct !== null && (
                  <div>
                    Unrealised <Delta v={p.held.unrealizedPct} />
                  </div>
                )}
              </div>
            )}
          </Panel>
          <Panel title="Conclusion" testid="stock-conclusion">
            {(() => {
              const c = latest?.conclusion
              if (c)
                return (
                  <div className="space-y-1 text-[12px]">
                    <div className="flex items-baseline gap-2">
                      <span className="font-display text-[16px] text-ink">{c.assessment}</span>
                      <span className="text-[11px] text-faint">
                        {c.direction} · {c.horizon} · {c.confidence} confidence
                      </span>
                    </div>
                    <p className="text-muted">{c.thesis}</p>
                    {c.changeMind.length > 0 && (
                      <>
                        <div className="text-[10px] tracking-wider text-faint uppercase">What would change it</div>
                        <ul className="list-disc pl-4 text-muted">
                          {c.changeMind.map((x) => (
                            <li key={x}>{x}</li>
                          ))}
                        </ul>
                      </>
                    )}
                    <p className="text-[10.5px] text-faint">From the research report below ({latest?.ai ? 'AI analysis' : 'data-only'}). Research, not advice.</p>
                  </div>
                )
              return (
                <div className="space-y-1 text-[12px]">
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-[16px] text-ink">{p.score.assessment}</span>
                    <span className="text-[11px] text-faint">scorecard {p.score.overall ?? '—'} · {p.score.confidence} confidence · horizon 6–12 months</span>
                  </div>
                  <p className="text-muted">Rule-based reading of the evidence. Run a full research profile for a written thesis, catalysts and what would change the conclusion.</p>
                  <Btn testid="stock-full-profile" primary busy={busy === 'Give me a full research profile.'} onClick={() => void research('Give me a full research profile.')}>
                    <Sparkles size={11} /> Full research profile
                  </Btn>
                </div>
              )
            })()}
          </Panel>
          <Panel title="Ask about this company">
            <div className="flex flex-wrap gap-1.5">
              {QUESTIONS.map((x) => (
                <Btn key={x} busy={busy === x} onClick={() => void research(x)}>
                  {x}
                </Btn>
              ))}
            </div>
            {p.research.length > 0 && (
              <div className="mt-2">
                <div className="text-[10px] tracking-wider text-faint uppercase">Earlier research</div>
                {p.research.map((r) => (
                  <button key={r.id} className="block w-full truncate py-0.5 text-left text-[11.5px] text-muted hover:text-ink" onClick={() => void call('tickr3.researchGet', r.id, false).then((x) => setReport(x.report))}>
                    {r.at.slice(0, 10)} · {r.question}
                  </button>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Sentiment & news" testid="stock-news" right={<Btn busy={busy === 'sent'} onClick={() => void sentiment()}>{p.sentiment ? 'Re-classify' : 'Classify headlines'}</Btn>}>
            {p.sentiment && (
              <p className="mb-1.5 text-[12px] text-ink">
                Tone of coverage: <span className={p.sentiment.score > 0.15 ? 'text-ok' : p.sentiment.score < -0.15 ? 'text-crimson' : 'text-muted'}>{p.sentiment.score > 0.15 ? 'positive' : p.sentiment.score < -0.15 ? 'negative' : 'mixed/neutral'}</span> ({p.sentiment.score.toFixed(2)}) <span className="text-[10.5px] text-faint">· {p.sentiment.method}</span>
              </p>
            )}
            {p.news.available ? (
              p.news.items.length ? (
                <ul className="space-y-1">
                  {p.news.items.slice(0, 10).map((n) => {
                    const t = p.sentiment?.headlines.find((h) => h.url === n.url)
                    return (
                      <li key={n.url} className="text-[12px]">
                        <a href={n.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent">
                          {n.title}
                        </a>
                        <div className="text-[10.5px] text-faint">
                          {n.source} · {n.publishedAt ? new Date(n.publishedAt).toLocaleDateString() : 'undated'}
                          {t && (
                            <>
                              {' '}
                              · <span className={t.tone === 'positive' ? 'text-ok' : t.tone === 'negative' ? 'text-crimson' : ''}>{t.tone}</span> · {t.kind}
                            </>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <Muted>No recent headlines.</Muted>
              )
            ) : (
              <Muted>{p.news.message}</Muted>
            )}
          </Panel>
          <Panel title="Price alerts">
            <div className="flex items-center gap-1.5">
              <input value={alertAt} onChange={(e) => setAlertAt(e.target.value)} inputMode="decimal" placeholder={q ? px(q.price) : 'price'} aria-label="Alert price" className="w-24 rounded-sm bg-white/[0.04] px-1.5 py-1 text-[12px] text-ink ring-1 ring-white/10" />
              <Btn onClick={() => void addAlert('above')}>
                <Bell size={11} /> Above
              </Btn>
              <Btn onClick={() => void addAlert('below')}>
                <Bell size={11} /> Below
              </Btn>
            </div>
          </Panel>
          <Panel title="Events">{p.events.length ? p.events.map((e) => <div key={e.date} className="text-[12px] text-ink">{e.date} · {e.label} <span className="text-faint">({e.source})</span></div>) : <Muted>{p.eventsNote}</Muted>}</Panel>
          <Panel title="TickR track record on this stock" kicker="calls are scored against the benchmark after 30 and 90 days">
            {p.calls.length ? (
              p.calls.map((c, i) => (
                <div key={i} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
                  <div className="flex gap-2">
                    <span className="text-faint tabular-nums">{c.at.slice(0, 10)}</span>
                    <span className="text-muted">{c.kind}</span>
                    <span className={c.direction === 'positive' ? 'text-ok' : c.direction === 'negative' ? 'text-crimson' : 'text-muted'}>{c.direction}</span>
                    <span className="ml-auto text-faint">{c.outcomes.length ? c.outcomes.map((o) => `${o.horizon}d: ${o.verdict} (${pct(o.excess, 1)})`).join(' · ') : 'pending'}</span>
                  </div>
                  <div className="truncate text-faint">{c.summary}</div>
                </div>
              ))
            ) : (
              <Muted>No earlier calls on this stock.</Muted>
            )}
          </Panel>
        </div>
      </div>
      {latest && (
        <Panel title="Research report" kicker={`${latest.cached ? 'stored report (same question within 12 h)' : 'new'} · ${ago(latest.createdAt)}`} testid="stock-report">
          <ReportView r={latest} />
        </Panel>
      )}
      <p className="text-[10.5px] text-faint">Profile built {ago(p.generatedAt)} · benchmark {p.benchmark}</p>
    </div>
  )
}

export function StockPicker({ onPick, placeholder = 'Search any stock by name or ticker…', testid }: { onPick: (h: { symbol: string; exchange: string; name: string }) => void; placeholder?: string; testid?: string }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<{ symbol: string; exchange: string; name: string; type: string | null }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (!q.trim()) return
    setBusy(true)
    setErr(null)
    try {
      setHits(await call('tickr.search', q.trim()))
    } catch (e) {
      setErr(errText(e))
      setHits(null)
    }
    setBusy(false)
  }
  return (
    <div className="relative" data-testid={testid}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
        className="flex gap-1.5"
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Search stocks" className="min-w-0 flex-1 rounded-sm bg-white/[0.04] px-2 py-1.5 text-[12.5px] text-ink ring-1 ring-white/10 placeholder:text-faint focus:ring-[#1f8fff]/50 focus:outline-none" />
        <Btn busy={busy} onClick={() => void go()}>
          Search
        </Btn>
      </form>
      {err && <p className="mt-1 text-[11.5px] text-amber">{err}</p>}
      {hits && (
        <div className="absolute z-20 mt-1 max-h-[320px] w-full overflow-auto rounded-sm bg-[#0b1424] shadow-xl ring-1 ring-white/10">
          {hits.length ? (
            hits.slice(0, 12).map((h) => (
              <button key={`${h.symbol}:${h.exchange}`} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12px] hover:bg-white/[0.05]" onClick={() => (setHits(null), setQ(''), onPick(h))}>
                <CompanyLogo symbol={h.symbol} exchange={h.exchange} size={18} />
                <span className="w-16 font-medium text-ink">{h.symbol}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{h.name}</span>
                <span className="text-[10.5px] text-faint">{h.exchange || 'US'} {h.type ? `· ${h.type}` : ''}</span>
              </button>
            ))
          ) : (
            <p className="px-2 py-1.5 text-[12px] text-muted">No listings match “{q}”.</p>
          )}
          <button className="w-full px-2 py-1 text-right text-[10.5px] text-faint hover:text-ink" onClick={() => setHits(null)}>
            Close
          </button>
        </div>
      )}
    </div>
  )
}

export type { StockProfile }

/** What the page shows while the full profile is still loading: everything that has already arrived. */
function EarlyView({ symbol, exchange, stages }: { symbol: string; exchange: string; stages: Stages }) {
  const q = stages.quote?.state === 'done' ? stages.quote.data : null
  return (
    <div className="space-y-3" data-testid="stock-early">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] pb-3">
        <CompanyLogo symbol={symbol} exchange={exchange} size={40} name={q?.quote.name ?? symbol} />
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-[20px] text-ink">{q?.quote.name ?? symbol}</h2>
            <ExchangeTag exchange={exchange} />
          </div>
          <div className="text-[11.5px] text-muted">{symbol} · full analysis loading…</div>
        </div>
        <div className="ml-4 tabular-nums">
          <div className="font-display text-[26px] leading-none text-ink" data-testid="stock-early-price">
            {q ? px(q.quote.price, q.quote.currency) : stages.quote?.state === 'unavailable' ? '—' : '…'}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[12px]">
            {q && <Delta v={q.quote.changePct !== null ? q.quote.changePct / 100 : null} />}
            {q && <PriceKindTag s={q.status} />}
          </div>
          {stages.quote?.state === 'unavailable' && <p className="text-[11px] text-amber">{stages.quote.reason}</p>}
        </div>
      </div>
      <Pipeline stages={stages} aiState="idle" />
      <div className="grid gap-3 xl:grid-cols-2">
        <TrendPanel stage={stages.trend} currency={q?.quote.currency} />
        <RiskPanel stage={stages.risk} />
      </div>
    </div>
  )
}
