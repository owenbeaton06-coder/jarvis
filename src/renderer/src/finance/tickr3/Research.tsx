// TICKR AI Research Centre: ask questions about one company or compare up to four, get structured
// reports that separate fact, interpretation, assumption and forecast, cite their headlines, and say
// what is missing. Every report is kept; reopening one shows exactly what was written and, on request,
// what has changed in the evidence since.
import { useEffect, useState } from 'react'
import { History, Sparkles, X } from 'lucide-react'
import type { ResearchDiff, ResearchReport } from '@shared/finance/tickr3'
import { call } from '../../lib/rpc'
import { CompanyLogo } from '../tickr/brand'
import { StockPicker } from './Stock'
import { act, ago, Btn, ErrorNote, Loading, Muted, Panel, useLoad } from './ui'

const NATURE: Record<string, string> = { fact: 'Fact', interpretation: 'Interpretation', assumption: 'Assumption', forecast: 'Forecast' }
const NATURE_TONE: Record<string, string> = { fact: 'text-[#9fd8ff] border-[#1f8fff]/40', interpretation: 'text-[#d9ccff] border-[#b49cff]/40', assumption: 'text-amber border-amber/40', forecast: 'text-[#ffc59e] border-[#e76624]/40' }
const SUGGESTED = ['Is this company fundamentally strong?', 'Why has this stock moved recently?', 'What are the biggest risks?', 'Is the valuation historically high?', 'What would need to happen for this company to grow?', 'What is the strongest argument against investing in this company?']
const SUGGESTED_COMPARE = ['Compare these companies: which is the stronger business?', 'Which is better value today, and why?', 'Which carries more risk?']

export function ReportView({ r, diff }: { r: ResearchReport; diff?: ResearchDiff[] | null }) {
  const list = (title: string, xs: string[], tone: string) =>
    xs.length > 0 && (
      <div>
        <div className={`mb-0.5 text-[10px] tracking-wider uppercase ${tone}`}>{title}</div>
        <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-ink">
          {xs.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
    )
  return (
    <article className="space-y-3" data-testid="research-report">
      <header>
        <div className="text-[11px] text-faint">
          {r.question} · {r.symbols.map((s) => s.symbol).join(' vs ')} · {new Date(r.createdAt).toLocaleString()} · {r.ai ? 'AI analysis' : 'data-only (no AI)'}
          {r.cached ? ' · stored report' : ''}
        </div>
        <p className="mt-1 text-[14px] text-ink" data-testid="research-summary">
          {r.summary}
        </p>
      </header>
      {diff && (
        <div className="border-l-2 border-amber/50 pl-2.5" data-testid="research-diff">
          <div className="text-[10px] tracking-wider text-amber uppercase">What changed since this report</div>
          {diff.map((d) => (
            <div key={d.symbol} className="mt-1">
              <div className="text-[11.5px] text-muted">{d.symbol}</div>
              <table className="text-[11.5px] tabular-nums">
                <tbody>
                  {d.changes.map((c) => (
                    <tr key={c.label}>
                      <td className="pr-3 text-muted">{c.label}</td>
                      <td className="pr-2 text-faint">{c.then}</td>
                      <td className="pr-2 text-faint">→</td>
                      <td className={c.material ? 'text-amber' : 'text-ink'}>
                        {c.now}
                        {c.material ? ' · material' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <p className="mt-1 text-[10.5px] text-faint">The original report above is unchanged; only the comparison is new.</p>
        </div>
      )}
      {r.comparison.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11.5px] tabular-nums" data-testid="research-comparison">
            <thead>
              <tr className="text-faint">
                <th className="text-left font-normal">Metric</th>
                {r.comparison[0].values.map((v) => (
                  <th key={v.symbol} className="text-right font-normal">
                    <span className="inline-flex items-center gap-1">
                      <CompanyLogo symbol={v.symbol} size={14} />
                      {v.symbol}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.comparison.map((row) => (
                <tr key={row.metric} className="border-t border-white/5">
                  <td className="py-0.5 text-muted">{row.metric}</td>
                  {row.values.map((v) => (
                    <td key={v.symbol} className="py-0.5 text-right text-ink">
                      {v.display}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.sections.map((s, i) => (
        <section key={i}>
          <div className="flex items-center gap-2">
            <h4 className="text-[12.5px] text-ink">{s.title}</h4>
            <span className={`rounded-sm border px-1 text-[9.5px] tracking-wide uppercase ${NATURE_TONE[s.nature]}`}>{NATURE[s.nature]}</span>
          </div>
          <p className="text-[12px] whitespace-pre-wrap text-muted">{s.body}</p>
        </section>
      ))}
      <div className="grid gap-3 md:grid-cols-2">
        {list('Bull case', r.bull, 'text-ok')}
        {list('Bear case', r.bear, 'text-crimson')}
        {list('Risks', r.risks, 'text-amber')}
        {list('Potential catalysts', r.catalysts, 'text-[#9fd8ff]')}
      </div>
      {r.conclusion && (
        <div className="border-t border-white/[0.07] pt-2" data-testid="research-conclusion">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[10px] tracking-wider text-faint uppercase">Conclusion</span>
            <span className="font-display text-[15px] text-ink">{r.conclusion.assessment}</span>
            <span className="text-[11px] text-faint">
              {r.conclusion.direction} · {r.conclusion.horizon} · {r.conclusion.confidence} confidence
            </span>
          </div>
          <p className="text-[12px] text-muted">{r.conclusion.thesis}</p>
          {r.conclusion.changeMind.length > 0 && (
            <>
              <div className="mt-1 text-[10px] tracking-wider text-faint uppercase">What would change this conclusion</div>
              <ul className="list-disc pl-4 text-[12px] text-muted">
                {r.conclusion.changeMind.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {r.sources.length > 0 && (
        <div>
          <div className="text-[10px] tracking-wider text-faint uppercase">Sources</div>
          <ol className="list-decimal space-y-0.5 pl-5 text-[11.5px]">
            {r.sources.map((s, i) => (
              <li key={i} className="text-muted">
                [N{i + 1}]{' '}
                <a href={s.url} target="_blank" rel="noreferrer" className="text-ink hover:text-accent">
                  {s.title}
                </a>{' '}
                — {s.publisher}, {s.date ? new Date(s.date).toLocaleDateString() : 'undated'}
              </li>
            ))}
          </ol>
        </div>
      )}
      {r.dataNotes.length > 0 && (
        <div>
          <div className="text-[10px] tracking-wider text-faint uppercase">Limits of this report</div>
          <ul className="list-disc pl-4 text-[11px] text-faint">
            {r.dataNotes.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[10.5px] text-faint">Research, not personalised financial advice. Numbers come from the cited providers; anything not in the evidence is labelled as interpretation, assumption or forecast.</p>
    </article>
  )
}

export function ResearchCentre({ tick, preset }: { tick: number; preset: { symbols: { symbol: string; exchange: string }[]; question?: string } | null }) {
  const [symbols, setSymbols] = useState<{ symbol: string; exchange: string; name?: string }[]>([])
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [current, setCurrent] = useState<{ report: ResearchReport; diff: ResearchDiff[] | null } | null>(null)
  const [n, setN] = useState(0)
  const hist = useLoad(() => call('tickr3.researchHistory'), [tick, n])
  useEffect(() => {
    if (preset?.symbols.length) setSymbols(preset.symbols)
    if (preset?.question) setQuestion(preset.question)
  }, [preset])
  const run = async (q: string, fresh = false, parentId: number | null = null) => {
    if (!symbols.length) return
    setBusy(true)
    const r = await act(() => call('tickr3.research', { question: q, symbols: symbols.map(({ symbol, exchange }) => ({ symbol, exchange })), fresh, parentId }))
    if (r) setCurrent({ report: r, diff: null })
    setBusy(false)
    setN((x) => x + 1)
  }
  const open = async (id: number, compare: boolean) => {
    const r = await act(() => call('tickr3.researchGet', id, compare))
    if (r) {
      setCurrent(r)
      setSymbols(r.report.symbols)
    }
  }
  const suggestions = symbols.length > 1 ? SUGGESTED_COMPARE : SUGGESTED
  return (
    <div className="grid gap-x-4 gap-y-3 xl:grid-cols-[minmax(0,1fr)_320px]" data-testid="research-centre">
      <div className="space-y-3">
        <Panel title="Ask" kicker="one company, or up to four to compare">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {symbols.map((s) => (
              <span key={`${s.symbol}:${s.exchange}`} className="inline-flex items-center gap-1 rounded-sm bg-white/[0.05] py-0.5 pr-1 pl-1.5 text-[12px] text-ink ring-1 ring-white/10">
                <CompanyLogo symbol={s.symbol} exchange={s.exchange} size={14} />
                {s.symbol}
                <span className="text-faint">{s.exchange || 'US'}</span>
                <button aria-label={`Remove ${s.symbol}`} className="text-faint hover:text-crimson" onClick={() => setSymbols((x) => x.filter((y) => y !== s))}>
                  <X size={11} />
                </button>
              </span>
            ))}
            {symbols.length < 4 && (
              <div className="min-w-[260px] flex-1">
                <StockPicker testid="research-picker" placeholder={symbols.length ? 'Add a company to compare…' : 'Pick a company…'} onPick={(h) => setSymbols((x) => (x.some((y) => y.symbol === h.symbol && y.exchange === h.exchange) ? x : [...x, h]))} />
              </div>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void run(question || suggestions[0])
            }}
            className="flex gap-1.5"
          >
            <input data-testid="research-question" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={suggestions[0]} aria-label="Research question" className="min-w-0 flex-1 rounded-sm bg-white/[0.04] px-2 py-1.5 text-[12.5px] text-ink ring-1 ring-white/10 placeholder:text-faint focus:outline-none" />
            <Btn testid="research-run" primary busy={busy} disabled={!symbols.length} onClick={() => void run(question || suggestions[0])}>
              <Sparkles size={11} /> Research
            </Btn>
          </form>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} disabled={!symbols.length || busy} onClick={() => (setQuestion(s), void run(s))} className="rounded-sm px-1.5 py-0.5 text-[11px] text-muted ring-1 ring-white/10 hover:text-ink disabled:opacity-40">
                {s}
              </button>
            ))}
          </div>
          {!symbols.length && <p className="mt-2 text-[11.5px] text-faint">Pick a company first. Research uses its price history, annual statements, scorecard, recent headlines and TickR’s own track record.</p>}
        </Panel>
        {busy && <Loading label="Gathering evidence and analysing…" />}
        {current && (
          <Panel
            title="Report"
            right={
              <div className="flex gap-1.5">
                <Btn testid="research-compare-now" onClick={() => void open(current.report.id, true)}>
                  What changed since?
                </Btn>
                <Btn onClick={() => void run(current.report.question, true, current.report.id)}>Re-run with today’s data</Btn>
              </div>
            }
          >
            <ReportView r={current.report} diff={current.diff} />
          </Panel>
        )}
      </div>
      <Panel title="Research history" kicker={hist.data ? `${hist.data.length} reports` : undefined} testid="research-history">
        {hist.loading && !hist.data ? (
          <Loading />
        ) : hist.error ? (
          <ErrorNote text={hist.error} retry={hist.reload} />
        ) : hist.data?.length ? (
          <ul className="space-y-1.5">
            {hist.data.map((h) => (
              <li key={h.id} className="text-[12px]">
                <button className="w-full text-left hover:text-accent" onClick={() => void open(h.id, false)}>
                  <div className="flex gap-2 text-[10.5px] text-faint">
                    <History size={10} className="mt-0.5" /> {ago(h.at)} · {h.symbols.split(',').map((s) => s.split(':')[0]).join(' vs ')} · {h.ai ? 'AI' : 'data-only'}
                    {h.parentId ? ' · re-run' : ''}
                  </div>
                  <div className="text-ink">{h.question}</div>
                  <div className="line-clamp-2 text-[11px] text-muted">{h.summary}</div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Muted>No research yet. Reports are kept here so you can revisit them and see what changed.</Muted>
        )}
      </Panel>
    </div>
  )
}
