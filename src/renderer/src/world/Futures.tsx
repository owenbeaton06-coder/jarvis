// Future world generator: up to five pathways to 2100 side by side, with a timeline and a map for any year.
import { useMemo, useState } from 'react'
import { FUTURE_KNOBS, FUTURE_PRESETS, MILESTONES, type FutureInput, type FutureResult } from '@shared/wsim/futures'
import { LineChart } from '../finance/charts'
import { call } from '../lib/rpc'
import { Empty, Page, RunButton, useRun } from './Modules'
import { LINES, Map2D, Section, fmt, scale } from './parts'
import { ExportButtons } from './Results'

export type RanFuture = { id: number | null; results: FutureResult[]; summary: string }
const METRICS = [['pop', 'Population', 1e9, 'billion', 1], ['gdp', 'World GDP', 1e12, 'US$ trillion', 0], ['gdpPc', 'GDP per person', 1e3, 'US$ thousand', 1], ['co2', 'CO₂ a year', 1, 'Gt', 1], ['temp', 'Warming', 1, '°C', 1]] as const
export function Futures({ ran, setRan }: { ran: RanFuture | null; setRan: (r: RanFuture) => void }) {
  const [paths, setPaths] = useState<FutureInput[]>(ran?.results.map((r) => r.input) ?? FUTURE_PRESETS.slice(0, 3))
  const [edit, setEdit] = useState(0)
  const [m, setM] = useState<(typeof METRICS)[number][0]>('temp')
  const [year, setYear] = useState(2050)
  const [on, setOn] = useState(0)
  const [busy, run] = useRun(async () => setRan(await call('wlab.futures', paths)))
  const p = paths[Math.min(edit, paths.length - 1)]
  const set = (x: Partial<FutureInput>) => setPaths(paths.map((q) => (q === p ? { ...q, ...x } : q)))
  const r = ran?.results[Math.min(on, ran.results.length - 1)]
  const at = r ? r.years.reduce((b, y, i) => (Math.abs(y - year) < Math.abs(r.years[b] - year) ? i : b), 0) : 0
  const vals = useMemo(() => new Map((r?.countries ?? []).map((c) => [c.iso3, { v: c.gdpPc[at] }])), [r, at])
  // One colour scale for all years, so the map changes only when incomes change.
  const color = useMemo(() => scale((r?.countries ?? []).flatMap((c) => [c.gdpPc[0], c.gdpPc[Math.floor(c.gdpPc.length / 2)], c.gdpPc[c.gdpPc.length - 1]])), [r])
  const M = METRICS.find((x) => x[0] === m)!
  return (
    <Page
      testid="wsim-page-futures"
      title="Future worlds"
      intro="Several possible pathways to 2100, never one prediction. Zero means a middle setting; move the sliders to describe a different world."
      side={
        <>
          <div className="space-y-1">
            {paths.map((x, i) => (
              <div key={i} className={`flex items-center gap-1 rounded border px-1.5 py-1 ${p === x ? 'border-accent/50' : 'border-white/10'}`}>
                <span className="h-2 w-2 rounded-full" style={{ background: LINES[i] }} />
                <button className="min-w-0 flex-1 truncate text-left text-ink" onClick={() => setEdit(i)}>{x.name}</button>
                {paths.length > 1 && <button className="text-faint hover:text-crimson" aria-label={`Remove ${x.name}`} onClick={() => (setPaths(paths.filter((_, j) => j !== i)), setEdit(0))}>×</button>}
              </div>
            ))}
            {paths.length < 5 && (
              <select className="hud-input !py-0.5 text-[11.5px]" value="" onChange={(e) => { const x = FUTURE_PRESETS.find((q) => q.name === e.target.value); setPaths([...paths, x ? { ...x } : { ...FUTURE_PRESETS[0], name: `My pathway ${paths.length + 1}` }]); setEdit(paths.length) }} data-testid="wsim-future-add">
                <option value="">+ Add a pathway…</option>
                <option value="own">My own (start from the middle)</option>
                {FUTURE_PRESETS.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
            )}
          </div>
          {p && (
            <div className="space-y-1.5 rounded border border-white/10 p-2">
              <input value={p.name} onChange={(e) => set({ name: e.target.value })} className="hud-input w-full min-w-0 !py-0.5 text-[12px]" aria-label="Pathway name" />
              {FUTURE_KNOBS.map((k) => (
                <label key={k.id} className="block text-[11.5px] text-muted">
                  <span className="flex">{k.label}<span className="ml-auto tabular-nums text-ink">{p[k.id] > 0 ? '+' : ''}{p[k.id].toFixed(1)}</span></span>
                  <input type="range" min={-1} max={1} step={0.1} value={p[k.id]} onChange={(e) => set({ [k.id]: Number(e.target.value) })} className="w-full" data-testid={`wsim-knob-${k.id}`} />
                  <span className="flex text-[10px] text-faint"><span>{k.low}</span><span className="ml-auto">{k.high}</span></span>
                </label>
              ))}
            </div>
          )}
          <RunButton busy={busy} onClick={() => void run()} label={`Generate ${paths.length} future${paths.length > 1 ? 's' : ''}`} testid="wsim-future-run" disabled={paths.some((x) => !x.name.trim())} />
        </>
      }
    >
      {!ran || !r ? <Empty>Generate the pathways to compare population, income, emissions and warming to 2100.</Empty> : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[12px] scroll-thin" data-testid="wsim-future-result">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="seg">{METRICS.map(([k, l]) => <button key={k} data-active={m === k} onClick={() => setM(k)}>{l}</button>)}</div>
            {ran.id && <span className="ml-auto"><ExportButtons id={ran.id} /></span>}
          </div>
          <LineChart title={`${M[1]} (${M[3]}), most likely path of each future`} height={210} zeroBase={false} series={ran.results.map((x, i) => ({ id: String(i), label: x.input.name, color: LINES[i], points: x.years.map((y, k) => ({ x: y, y: x.world[m][k].p50 / M[2] })) }))} formatX={(x) => String(x)} formatY={(y) => y.toFixed(M[4])} />
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px]" data-testid="wsim-future-table">
              <thead className="text-left text-[10px] text-faint uppercase"><tr><th>{M[1]}, {M[3]}</th>{MILESTONES.map((y) => <th key={y} className="text-right">{y}</th>)}</tr></thead>
              <tbody>
                {ran.results.map((x, i) => (
                  <tr key={i} className="border-t border-white/5">
                    <td className="text-ink"><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: LINES[i] }} />{x.input.name}</td>
                    {MILESTONES.map((y) => { const b = x.world[m][x.years.indexOf(y)]; return <td key={y} className="text-right tabular-nums">{b ? <>{(b.p50 / M[2]).toFixed(M[4])} <span className="text-faint">({(b.p10 / M[2]).toFixed(M[4])}–{(b.p90 / M[2]).toFixed(M[4])})</span></> : '—'}</td> })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[10.5px] text-faint">Brackets: 10th to 90th percentile of 150 runs. Real uncertainty is wider.</p>
          </div>
          <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-muted">
                <select value={on} onChange={(e) => setOn(Number(e.target.value))} className="hud-input !w-52 !py-0.5 text-[11.5px]" aria-label="Pathway shown">{ran.results.map((x, i) => <option key={i} value={i}>{x.input.name}</option>)}</select>
                GDP per person in <span className="text-ink tabular-nums">{r.years[at]}</span>
                <input type="range" min={r.years[0]} max={2100} step={5} value={year} onChange={(e) => setYear(Number(e.target.value))} className="min-w-32 flex-1" aria-label="Year" data-testid="wsim-future-year" />
              </div>
              <div className="relative h-[300px] rounded border border-white/10"><Map2D values={vals} color={color} sel={null} onPick={() => undefined} unit="US$" routes={false} /></div>
            </div>
            <Section title={`Largest economies in ${r.years[at]}: ${r.input.name}`}>
              {[...r.countries].sort((a, b) => b.gdp[at] - a.gdp[at]).slice(0, 12).map((c, i) => <div key={c.iso3} className="flex"><span className="w-6 text-faint">{i + 1}</span><span className="text-ink/90">{c.name}</span><span className="ml-auto tabular-nums text-muted">${fmt(c.gdp[at])}</span></div>)}
            </Section>
          </div>
          <div className="mt-3"><Section title="Assumptions">{r.assumptions.map((a) => <div key={a.label} className="mb-0.5 text-muted"><span className={`mr-1 text-[10px] uppercase ${a.kind === 'data' ? 'text-ok' : a.kind === 'parameter' ? 'text-accent' : 'text-amber'}`}>{a.kind}</span><span className="text-ink/90">{a.label}.</span> {a.detail}</div>)}</Section></div>
        </div>
      )}
    </Page>
  )
}
