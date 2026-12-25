// Results of a simulation: numbers with ranges, how the change was worked out, sensitivity, the domino effect,
// JARVIS's analysis and follow-up questions; and the side-by-side comparison.
import { useEffect, useMemo, useState } from 'react'
import { Download, Sparkles } from 'lucide-react'
import { METRIC_LABEL, type CountryMeta, type Metric, type ScenarioSpec, type SimResult } from '@shared/wsim/core'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { derived } from '@shared/wsim/modules'
import { Domino } from './Domino'
import { Map2D, Section, diverging, fmt, pctOf, sign, useName } from './parts'

/* eslint-disable @typescript-eslint/no-explicit-any */
// ---------------------------------------------------------------- results
export function Results({ r: { id, result: r, summary }, wide }: { r: { id: number | null; result: SimResult; summary: string }; wide?: boolean }) {
  // Open on the country the scenario changes, when it names one.
  const first = useMemo(() => {
    const direct = Object.entries(r.spread?.direct ?? {}).filter(([k, v]) => v && r.countries.includes(k)).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    return direct.length && direct.length <= 3 ? direct[0][0] : (r.countries[0] ?? '')
  }, [r])
  const [c, setC] = useState(first)
  const [m, setM] = useState<Metric>('gdp')
  const [impl, setImpl] = useState<string[]>([])
  const [explain, setExplain] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const H = r.years.length - 1
  const name = useName()
  useEffect(() => {
    setC(first)
    if (id) void call('wsim.implications', id).then(setImpl, () => undefined)
  }, [id, r])
  const base = r.baseline[c]?.[m] ?? []
  const sc = r.scenario[c]?.[m] ?? []
  const pts = (ys: number[]) => r.years.map((x, i) => ({ x, y: ys[i] }))
  const ask = async () => {
    if (!id) return
    try {
      const e = await call('wsim.explain', id, q || undefined)
      setExplain(e.text)
    } catch (err) {
      toast(errText(err), 'error')
    }
  }
  return (
    <div className={wide ? 'gap-6 text-[12px] xl:columns-2 [&>*]:mb-3 [&>*]:break-inside-avoid' : 'space-y-3 text-[12px]'} data-testid="wsim-results">
      <div>
        <div className="font-display text-[14px] text-ink">{r.spec.name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
          <span className={`rounded-sm border px-1.5 uppercase ${r.confidence === 'low' ? 'border-amber/50 text-amber' : 'border-accent/50 text-accent'}`}>{r.confidence} confidence</span>
          <span className="text-faint">
            {r.years[0]}–{r.years[H]} · {r.spec.runs} runs · {r.ms} ms
          </span>
        </div>
        <p className="mt-1 text-muted">{summary}</p>
      </div>
      <div className="rounded border border-white/10 p-2">
        <div className="flex flex-wrap gap-1">
          <select value={c} onChange={(e) => setC(e.target.value)} className="hud-input !w-32 !py-0.5 text-[11.5px]" data-testid="wsim-result-country">
            {r.countries.map((x) => (
              <option key={x} value={x}>{name(x)}</option>
            ))}
          </select>
          <select value={m} onChange={(e) => setM(e.target.value as Metric)} className="hud-input !w-44 !py-0.5 text-[11.5px]">
            {(Object.keys(METRIC_LABEL) as Metric[]).map((k) => (
              <option key={k} value={k}>
                {METRIC_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        {base.length > 1 ? (
          <LineChart title={`${name(c)}: ${METRIC_LABEL[m]}`} height={170} zeroBase={false} series={[{ id: 'b', label: 'Baseline', color: '#8899aa', points: pts(base) }, { id: 'p50', label: 'Scenario (median)', color: SERIES[0], points: pts(sc.map((x) => x.p50)) }, { id: 'p10', label: '10th pct', color: '#2a5f86', points: pts(sc.map((x) => x.p10)) }, { id: 'p90', label: '90th pct', color: '#2a5f86', points: pts(sc.map((x) => x.p90)) }]} formatX={(x) => String(x)} formatY={(y) => fmt(y)} />
        ) : (
          <p className="text-faint">One-year horizon: see the table.</p>
        )}
      </div>
      <table className="w-full text-[11.5px]" data-testid="wsim-result-table">
        <thead className="text-left text-[10px] text-faint uppercase">
          <tr>
            <th>Country</th>
            <th className="text-right">GDP vs base</th>
            <th className="text-right">Range</th>
            <th className="text-right">Infl. Δ</th>
            <th className="text-right">Unemp. Δ</th>
            <th className="text-right">Pop. Δ</th>
          </tr>
        </thead>
        <tbody>
          {r.countries.map((x) => (
            <tr key={x} className="border-t border-white/5">
              <td className="text-ink">{name(x)}</td>
              <td className="text-right tabular-nums">{sign(pctOf(r.scenario[x].gdp[H].p50, r.baseline[x].gdp[H]))}%</td>
              <td className="text-right tabular-nums text-faint">
                {sign(pctOf(r.scenario[x].gdp[H].p10, r.baseline[x].gdp[H]), 1)}…{sign(pctOf(r.scenario[x].gdp[H].p90, r.baseline[x].gdp[H]), 1)}
              </td>
              <td className="text-right tabular-nums">{sign(r.scenario[x].inflation.reduce((a, b) => a + b.p50, 0) / r.years.length - r.baseline[x].inflation.reduce((a, b) => a + b, 0) / r.years.length)} pp</td>
              <td className="text-right tabular-nums">{sign(r.scenario[x].unemployment[H].p50 - r.baseline[x].unemployment[H], 1)} pp</td>
              <td className="text-right tabular-nums">{sign(pctOf(r.scenario[x].population[H].p50, r.baseline[x].population[H]), 2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {r.scenario[c] && (
        <Section title={`Living standards, productivity and jobs in ${name(c)} (${r.years[H]}, vs baseline)`}>
          {(() => {
            const at = (k: 'b' | 's') => derived(Object.fromEntries((['gdp', 'population', 'labour', 'unemployment', 'exports'] as const).map((x) => [x, k === 'b' ? r.baseline[c][x][H] : r.scenario[c][x][H].p50])) as never)
            const [b, x] = [at('b'), at('s')]
            const prod = pctOf(x.productivity, b.productivity)
            const exp = r.scenario[c].exports[H].p50 - r.baseline[c].exports[H]
            return (
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4" data-testid="wsim-derived">
                {[['GDP per person', `${sign(pctOf(x.living, b.living))}%`, 'Living standards'], ['Output per worker', `${sign(prod)}%`, 'Productivity'], ['People in work', `${sign(pctOf(x.employment, b.employment))}%`, 'Employment'], ['Competitiveness', sign((prod + exp) / 2, 1), 'JARVIS composite: average of the productivity change (%) and the export change (pp of GDP)']].map(([l, v, t]) => (
                  <div key={l} className="rounded border border-white/10 px-2 py-1" title={t}>
                    <div className="text-[10px] text-faint">{l}</div>
                    <div className="tabular-nums text-ink">{v}</div>
                  </div>
                ))}
              </div>
            )
          })()}
        </Section>
      )}
      {(r.modules ?? []).map((mod) => (
        <Section key={mod.title} title="How the change was worked out">
          <div className="mb-1 text-ink/90">{mod.title}</div>
          {mod.notes.map((n, i) => (
            <div key={i} className="mb-0.5">
              <span className={`mr-1 text-[10px] uppercase ${n.kind === 'data' ? 'text-ok' : n.kind === 'calculation' ? 'text-accent' : 'text-amber'}`}>{n.kind}</span>
              <span className="text-ink/90">{n.label}:</span> <span className="text-muted">{n.value}</span>
            </div>
          ))}
        </Section>
      ))}
      {!!r.sensitivity?.items.length && (
        <Section title={`What the result depends on (GDP of ${r.sensitivity.of}, %)`}>
          <Tornado items={r.sensitivity.items} />
        </Section>
      )}
      <Section title="Short, medium and long term (world GDP vs baseline)">
        <div className="flex gap-3">
          {[0, Math.min(4, H), H].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
            <div key={t} className="rounded border border-white/10 px-2 py-1">
              <div className="text-[10px] text-faint">{r.years[t]}</div>
              <div className="tabular-nums text-ink">{sign(pctOf(r.world.gdp[t].p50, r.world.gdpBaseline[t]))}%</div>
              <div className="text-[10px] tabular-nums text-faint">
                {sign(pctOf(r.world.gdp[t].p10, r.world.gdpBaseline[t]))}…{sign(pctOf(r.world.gdp[t].p90, r.world.gdpBaseline[t]))}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Regional effects (by end)">
        {Object.entries(r.regions)
          .map(([k, v]) => [k, pctOf(v.scenario[H].p50, v.baseline[H])] as const)
          .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          .map(([k, v]) => (
            <div key={k} className="flex">
              <span className="text-muted">{k}</span>
              <span className="ml-auto tabular-nums">{sign(v)}%</span>
            </div>
          ))}
      </Section>
      <Section title="Largest effects worldwide">
        {r.effects.slice(0, 12).map((e) => (
          <div key={e.iso3} className="flex">
            <span className="text-muted">{e.name}</span>
            <span className="ml-auto tabular-nums">
              {sign(e.gdpPct.p50)}% <span className="text-faint">({sign(e.gdpPct.p10, 1)}…{sign(e.gdpPct.p90, 1)})</span>
            </span>
          </div>
        ))}
      </Section>
      {impl.length > 0 && (
        <Section title="Geopolitical and structural implications">
          {impl.map((x) => (
            <div key={x} className="text-muted">
              • {x}
            </div>
          ))}
        </Section>
      )}
      <Section title="Assumptions (what drives these numbers)">
        {r.assumptions.map((a, i) => (
          <div key={i} className="mb-1">
            <span className={`mr-1 text-[10px] uppercase ${a.kind === 'data' ? 'text-ok' : a.kind === 'parameter' ? 'text-accent' : 'text-amber'}`}>{a.kind}</span>
            <span className="text-ink/90">{a.label}.</span> <span className="text-muted">{a.detail}</span>
          </div>
        ))}
      </Section>
      {id && (
        <Section title="Ask JARVIS about this scenario">
          <div className="flex gap-1">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Why does Germany lose more than Italy?" className="hud-input !py-0.5 text-[12px]" data-testid="wsim-ask" />
            <button className="hud-btn !py-0.5" onClick={() => void ask()} data-testid="wsim-explain">
              <Sparkles size={12} />
            </button>
          </div>
          {explain && <p className="mt-1 whitespace-pre-wrap text-muted" data-testid="wsim-explanation">{explain}</p>}
        </Section>
      )}
    </div>
  )
}
/** Each bar: the outcome when one uncertain parameter sits at its low or high end, others at their most likely. */
function Tornado({ items }: { items: { id: string; label: string; low: number; high: number }[] }) {
  const lo = Math.min(0, ...items.flatMap((i) => [i.low, i.high]))
  const hi = Math.max(0, ...items.flatMap((i) => [i.low, i.high]))
  const x = (v: number) => ((v - lo) / (hi - lo || 1)) * 100
  return (
    <div data-testid="wsim-sensitivity">
      {items.map((i) => (
        <div key={i.id} className="mb-1" title={`Low end: ${sign(i.low)}%. High end: ${sign(i.high)}%.`}>
          <div className="flex text-[11px]">
            <span className="min-w-0 flex-1 truncate text-muted">{i.label}</span>
            <span className="tabular-nums text-ink">{sign(Math.min(i.low, i.high))} to {sign(Math.max(i.low, i.high))}</span>
          </div>
          <div className="relative h-1.5 rounded bg-white/5">
            <div className="absolute h-1.5 rounded bg-[#3987e5]" style={{ left: `${x(Math.min(i.low, i.high))}%`, width: `${Math.max(0.6, Math.abs(x(i.high) - x(i.low)))}%` }} />
            <div className="absolute h-1.5 w-px bg-white/60" style={{ left: `${x(0)}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function Analysis({ id, run }: { id: number; run: (s: ScenarioSpec) => void }) {
  const [a, setA] = useState<any>(null)
  useEffect(() => {
    setA(null)
    void call('wlab.analyse', id).then(setA, (e) => toast(errText(e), 'warn'))
  }, [id])
  if (!a) return <p className="text-[12px] text-muted">Checking the scenario…</p>
  const list = (title: string, xs: string[], none?: string) => (
    <Section title={title}>
      {(xs.length ? xs : none ? [none] : []).map((x) => (
        <div key={x} className="mb-0.5 text-muted">• {x}</div>
      ))}
    </Section>
  )
  return (
    <div className="grid gap-4 text-[12px] lg:grid-cols-2" data-testid="wsim-analysis">
      {list('Reality check', a.challenges, 'No assumption stands out as extreme against the data.')}
      {list('Worth noticing', a.unexpected)}
      {list('Most important unknowns', a.variables, 'The result barely depends on any single unknown.')}
      {list('Missing data', a.missing)}
      {a.alternatives.length > 0 && (
        <Section title="Try next">
          {a.alternatives.map((x: any) => (
            <button key={x.title} className="mb-1 block w-full rounded border border-white/10 px-2 py-1 text-left hover:border-accent/40" onClick={() => run(x.spec)} data-testid="wsim-alternative">
              <span className="text-ink">{x.title}</span> <span className="text-muted">{x.why}</span>
            </button>
          ))}
        </Section>
      )}
    </div>
  )
}

/** Full-width result: numbers, the domino effect, the world map of effects, and the analysis. */
export function ResultView({ r, setR, fictional }: { r: { id: number | null; result: SimResult; summary: string }; setR: (r: any) => void; fictional?: boolean }) {
  const [tab, setTab] = useState<'numbers' | 'domino' | 'map' | 'analysis'>('numbers')
  const [busy, setBusy] = useState(false)
  const effects = useMemo(() => new Map(r.result.effects.map((e) => [e.iso3, { v: e.gdpPct.p50 }])), [r])
  const lim = Math.max(0.1, ...r.result.effects.slice(0, 12).map((e) => Math.abs(e.gdpPct.p50)))
  const color = useMemo(() => diverging(lim), [lim])
  const run = async (s: ScenarioSpec) => {
    setBusy(true)
    try {
      setR(await call('wsim.run', s, true))
      setTab('numbers')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="wsim-view">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5 text-[11.5px]">
        <div className="seg" role="group" aria-label="Result view">
          {([['numbers', 'Numbers'], ['domino', 'Domino effect'], ...(fictional ? [] : [['map', 'World map'], ['analysis', 'Analysis']])] as [typeof tab, string][]).map(([k, l]) => (
            <button key={k} data-active={tab === k} onClick={() => setTab(k)} data-testid={`wsim-view-${k}`}>{l}</button>
          ))}
        </div>
        <span className="min-w-0 flex-1 truncate text-ink">{busy ? 'Running…' : r.result.spec.name}</span>
        {r.id && <ExportButtons id={r.id} />}
      </div>
      {tab === 'map' ? (
        <div className="relative min-h-[380px] flex-1">
          <Map2D values={effects} color={color} sel={null} onPick={() => undefined} unit="%" routes={false} arcs={(r.result.spread?.links ?? []).slice(0, 40).map((l) => ({ from: l.from, to: l.to, w: Math.abs(l.pp), color: l.pp >= 0 ? '#3987e5' : '#e66767' }))} />
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[10.5px] text-muted">GDP vs baseline in {r.result.years[r.result.years.length - 1]}: blue gains, red losses, full colour at {lim.toFixed(1)}%. The 40 largest effects; grey: smaller or no data. Lines: effects passed on through trade.</div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin">
          {tab === 'numbers' && <Results r={r} wide />}
          {tab === 'domino' && <Domino r={r.result} />}
          {tab === 'analysis' && (r.id && !r.result.spec.baseline ? <Analysis id={r.id} run={(s) => void run(s)} /> : <p className="text-[12px] text-muted">A plain projection has no change to analyse.</p>)}
        </div>
      )}
    </div>
  )
}

export function ExportButtons({ id }: { id: number }) {
  return (
    <span className="flex items-center gap-1 text-[11px]">
      <Download size={12} className="text-muted" />
      {(['md', 'csv', 'json'] as const).map((f) => (
        <button key={f} className="hud-btn !px-1.5 !py-0" data-testid={`wsim-export-${f}`} onClick={() => void call('wlab.export', id, f).then((p) => p && toast(`Saved to ${p}`), (e) => toast(errText(e), 'error'))}>
          {f === 'md' ? 'Report' : f.toUpperCase()}
        </button>
      ))}
    </span>
  )
}

export function Compare({ ids, countries }: { ids: number[]; countries: CountryMeta[] }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => {
    if (ids.length >= 2) void call('wsim.compare', ids).then(setD, (e) => toast(errText(e), 'error'))
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  if (ids.length < 2) return <p className="text-[12px] text-muted">Tick two to six saved scenarios in “Saved”.</p>
  if (!d) return <p className="text-[12px] text-muted">Comparing…</p>
  const name = (c: string) => countries.find((x) => x.iso3 === c)?.name ?? c
  const regions = Object.keys(d.scenarios[0]?.regions ?? {})
  return (
    <div className="overflow-x-auto text-[11.5px]" data-testid="wsim-compare">
      <table className="w-full">
        <thead>
          <tr className="text-left">
            <th />
            {d.scenarios.map((s: any) => (
              <th key={s.id} className="px-1 align-bottom text-ink">
                {s.name}
                <div className="text-[10px] font-normal text-faint">by {s.horizonYear} · {s.confidence}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-white/10">
            <td className="py-0.5 text-faint">World GDP</td>
            {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.worldGdpPct.p50)}% <span className="text-faint">({sign(s.worldGdpPct.p10, 1)}…{sign(s.worldGdpPct.p90, 1)})</span></td>)}
          </tr>
          <tr className="border-t border-white/5">
            <td className="py-0.5 text-faint">World population</td>
            {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.worldPopPct)}%</td>)}
          </tr>
          {regions.map((rg) => (
            <tr key={rg} className="border-t border-white/5">
              <td className="py-0.5 text-faint">{rg}</td>
              {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.regions[rg] ?? 0)}%</td>)}
            </tr>
          ))}
          {d.countries.map((c: string) => (
            <tr key={c} className="border-t border-white/5">
              <td className="py-0.5 text-ink/90">{name(c)} GDP</td>
              {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{s.countries[c] ? `${sign(s.countries[c].gdpPct)}%` : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[10.5px] text-faint">Each scenario is compared with its own baseline at its end year. Model projections, not forecasts.</p>
    </div>
  )
}
