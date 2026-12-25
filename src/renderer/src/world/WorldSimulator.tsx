// WORLD SIMULATOR — globe / map of real World Bank data, country intelligence, a scenario builder, results
// (baseline vs scenario with uncertainty bands), saved scenarios and side-by-side comparison. Real data is
// labelled with its year and source; projections are labelled as model projections.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Box, GitCompare, Globe2, Loader2, Map as MapIcon, Pause, Play, Plus, RefreshCw, Trash2, Wand2, X } from 'lucide-react'
import { CHOKEPOINTS, COMMODITIES, INDICATORS, PRESETS, SHOCK_LABEL, type CountryMeta, type ScenarioSpec, type Shock, type ShockType, type SimResult } from '@shared/wsim/core'
import { moduleTitle } from '@shared/wsim/modules'
import type { HistoryInput } from '@shared/wsim/history'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { CountryPicker, Globe, Map2D, Names, Num, RAMP, fmt, scale } from './parts'
import { Compare, ResultView, Results } from './Results'
import { Modules, type Ran } from './Modules'
import type { RanFuture } from './Futures'
import type { RanHistory } from './History'

const Trade = lazy(() => import('./Trade').then((m) => ({ default: m.Trade })))
const Power = lazy(() => import('./Power').then((m) => ({ default: m.Power })))
const Futures = lazy(() => import('./Futures').then((m) => ({ default: m.Futures })))
const History = lazy(() => import('./History').then((m) => ({ default: m.History })))
const Timeline = lazy(() => import('./History').then((m) => ({ default: m.Timeline })))
const Worlds = lazy(() => import('./Worlds').then((m) => ({ default: m.Worlds })))
const Lab = lazy(() => import('./Lab').then((m) => ({ default: m.Lab })))

/* eslint-disable @typescript-eslint/no-explicit-any */
const PAGES = [['explore', 'Explore'], ['develop', 'Development'], ['trade', 'Trade'], ['tech', 'Technology'], ['resources', 'Resources'], ['disasters', 'Disasters'], ['power', 'Power index'], ['futures', 'Futures'], ['history', 'Alt. history'], ['timeline', 'Timeline'], ['worlds', 'World builder'], ['lab', 'Lab']] as const
type PageId = (typeof PAGES)[number][0] | 'result'
const LONG: [string, string, string, number, number][] = [['long:gdppc', 'Income per person since 1500 (Maddison)', 'intl $', 1500, 2022], ['long:pop', 'Population 1500 to 2100 (UN projection from 2024)', 'people', 1500, 2100]]

export function WorldSimulator() {
  const [status, setStatus] = useState<any>(null)
  const [page, setPage] = useState<PageId>('explore')
  const [metric, setMetric] = useState('gdpPc')
  const [year, setYear] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [values, setValues] = useState<Map<string, { v: number; year: number }>>(new Map())
  const [mode, setMode] = useState<'3d' | '2d'>('3d')
  const [sel, setSel] = useState<string | null>(null)
  const [right, setRight] = useState<'build' | 'results' | 'saved' | 'compare'>('build')
  const [spec, setSpec] = useState<ScenarioSpec>(PRESETS[0].spec)
  const [result, setResult] = useState<Ran | null>(null)
  const [ran, setRan] = useState<Partial<Record<PageId, Ran | null>>>({})
  const [future, setFuture] = useState<RanFuture | null>(null)
  const [hist, setHist] = useState<RanHistory | null>(null)
  const [histStart, setHistStart] = useState<HistoryInput | null>(null)
  const [worldId, setWorldId] = useState<number | null>(null)
  const [cmp, setCmp] = useState<number[]>([])
  const [countries, setCountries] = useState<CountryMeta[]>([])
  const [cmd, setCmd] = useState('')
  const [busy, setBusy] = useState(false)
  const loadStatus = () => void call('wsim.status').then(setStatus, (e) => toast(errText(e), 'error'))
  useEffect(() => {
    loadStatus()
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'worldsim' && loadStatus())
    const t = setInterval(() => status?.refreshing && loadStatus(), 1500)
    return () => (off(), clearInterval(t))
  }, [status?.refreshing]) // eslint-disable-line react-hooks/exhaustive-deps
  const long = LONG.find((l) => l[0] === metric)
  const [y0, y1] = long ? [long[3], long[4]] : [2000, new Date().getFullYear() - 1]
  useEffect(() => {
    if (!status?.countries) return
    let live = true
    void call('wsim.map', metric, year ?? (long ? 2020 : undefined)).then((r) => live && setValues(new Map(r.map((x) => [x.iso3, { v: x.v, year: x.year }]))), () => undefined)
    return () => { live = false }
  }, [metric, year, status?.countries, status?.fetchedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (status?.countries) void call('wsim.countries').then(setCountries, () => undefined) }, [status?.countries, status?.fetchedAt])
  useEffect(() => {
    if (!playing) return
    const step = long ? 10 : 1
    const t = setInterval(() => setYear((y) => { const n = (y ?? y0) + step; if (n > y1) { setPlaying(false); return y1 } return n }), 700)
    return () => clearInterval(t)
  }, [playing, y0, y1, long])
  const names = useMemo(() => new Map(countries.map((c) => [c.iso3, { name: c.name, lat: c.lat, lon: c.lon }])), [countries])
  const ind = INDICATORS.find((i) => i.key === metric) ?? { label: long![1], unit: long![2], code: 'long' }
  const color = useMemo(() => scale([...values.values()].map((x) => x.v)), [values])
  /** Opens any saved simulation on the page that understands it. */
  const openSaved = async (id: number) => {
    try {
      const g = await call('wsim.get', id)
      if (!g.result) return toast('That scenario has no result.', 'warn')
      if (g.kind === 'future') (setFuture({ id, results: g.result as any, summary: g.summary }), setPage('futures'))
      else if (g.kind === 'history') (setHist({ id, result: g.result as any, summary: g.summary }), setHistStart(null), setPage('history'))
      else (setResult({ id, result: g.result, summary: g.summary }), setPage('result'))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const runSpec = async (s: ScenarioSpec) => {
    setBusy(true)
    try {
      setResult(await call('wsim.run', s, true))
      setPage('result')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const ask = async () => {
    setBusy(true)
    try {
      const r = await call('wlab.command', cmd)
      if (r.kind === 'world') (setWorldId(r.ids[0]), setPage('worlds'))
      else if (r.kind === 'compare') (setCmp(r.ids), setPage('lab'))
      else await openSaved(r.ids[0])
      setCmd('')
    } catch (e) {
      toast(errText(e), 'warn')
    } finally {
      setBusy(false)
    }
  }
  if (!status) return <p className="flex items-center gap-2 p-5 text-[13px] text-muted"><Loader2 size={14} className="animate-spin" /> Loading the World Simulator…</p>
  const mod = page === 'develop' || page === 'tech' || page === 'disasters' || page === 'resources' ? page : null
  return (
    <Names.Provider value={names}>
    <div className="flex min-h-0 flex-1 flex-col" data-testid="world-sim">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/10 px-3 py-1.5">
        <nav className="flex min-w-0 flex-wrap gap-x-0.5 text-[11.5px]" aria-label="World Simulator sections">
          {PAGES.map(([id, l]) => <button key={id} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined} data-testid={`wsim-nav-${id}`} className={`rounded px-2 py-1 ${page === id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}>{l}</button>)}
          {page === 'result' && <span className="rounded bg-accent/15 px-2 py-1 text-accent">Result</span>}
        </nav>
        <form className="ml-auto flex min-w-[220px] flex-1 gap-1 sm:max-w-[420px]" onSubmit={(e) => (e.preventDefault(), cmd.trim().length > 2 && !busy && void ask())}>
          <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="Ask: compare three energy policies for Germany" className="hud-input min-w-0 flex-1 !py-1 !text-[12px]" aria-label="Ask the World Simulator" data-testid="wsim-command" />
          <button className="hud-btn !px-2 !py-0" disabled={busy || cmd.trim().length < 3} aria-label="Run" data-testid="wsim-command-run">{busy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}</button>
        </form>
      </div>
      {(page === 'explore' || !status.countries) && (
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5">
        <div className="seg" role="group" aria-label="View">
          <button data-active={mode === '3d'} onClick={() => setMode('3d')} data-testid="wsim-3d">
            <Box size={12} className="mr-1 inline" /> Globe
          </button>
          <button data-active={mode === '2d'} onClick={() => setMode('2d')} data-testid="wsim-2d">
            <MapIcon size={12} className="mr-1 inline" /> Map
          </button>
        </div>
        <select value={metric} onChange={(e) => (setMetric(e.target.value), setYear(null), setPlaying(false))} className="hud-input !h-7 !w-56 !py-0 text-[11.5px]" data-testid="wsim-metric" aria-label="Map indicator">
          <optgroup label="history and projections">
            {LONG.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </optgroup>
          {['economy', 'trade', 'technology', 'development', 'demography', 'geography', 'resources', 'environment', 'governance'].map((g) => (
            <optgroup key={g} label={g}>
              {INDICATORS.filter((i) => i.group === g).map((i) => (
                <option key={i.key} value={i.key}>
                  {i.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button className="hud-btn !px-1.5 !py-0.5" onClick={() => (!playing && (year === null || year >= y1) && setYear(y0), setPlaying(!playing))} aria-label={playing ? 'Pause' : 'Play through time'} data-testid="wsim-play">{playing ? <Pause size={11} /> : <Play size={11} />}</button>
        <input type="range" min={y0} max={y1} value={year ?? (long ? 2020 : y1)} onChange={(e) => (setPlaying(false), setYear(Number(e.target.value)))} className="w-36" aria-label="Year" data-testid="wsim-year" />
        <button className="w-14 text-left text-[11.5px] tabular-nums text-ink" title="Back to the latest value of each country" onClick={() => (setYear(null), setPlaying(false))}>{year ?? (long ? 2020 : 'latest')}</button>
        <span className="ml-auto text-[11px] text-faint" data-testid="wsim-status">
          {status.refreshing ? `Fetching data… ${status.progress.done}/${status.progress.total} (${status.progress.label})` : status.countries ? `${status.countries} economies · data fetched ${status.fetchedAt ? new Date(status.fetchedAt).toLocaleDateString() : '—'}` : 'No data yet'}
        </span>
        <button className="hud-btn flex items-center gap-1 !py-0.5 text-[11px]" disabled={status.refreshing} onClick={async () => { setTimeout(loadStatus, 300); try { const r = await call('wsim.refresh'); toast(r.failed.length ? `Some sources failed: ${r.failed.join('; ')}` : 'Data refreshed.', r.failed.length ? 'warn' : 'info') } catch (e) { toast(errText(e), 'error') } loadStatus() }} data-testid="wsim-refresh">
          <RefreshCw size={11} className={status.refreshing ? 'animate-spin' : ''} /> Refresh data
        </button>
      </div>
      )}
      {!status.countries ? (
        <div className="m-auto max-w-md p-6 text-center text-[13px] text-muted">
          <Globe2 size={32} className="mx-auto mb-2 text-accent" />
          {status.refreshing ? 'Downloading public data for every country (about a minute)…' : 'Press “Refresh data” to download public data for every country (free: World Bank, IMF, UN projections, trade and history).'}
        </div>
      ) : page !== 'explore' ? (
        <Suspense fallback={<p className="p-4 text-[12px] text-muted">Loading…</p>}>
          {mod && <Modules key={mod} page={mod} countries={countries} ran={ran[mod] ?? null} setRan={(r) => setRan((x) => ({ ...x, [mod]: r }))} setCompare={(ids) => (setCmp(ids), setPage('lab'))} />}
          {page === 'trade' && <Trade countries={countries} ran={ran.trade ?? null} setRan={(r) => setRan((x) => ({ ...x, trade: r }))} />}
          {page === 'power' && <Power />}
          {page === 'futures' && <Futures key={future?.id ?? 0} ran={future} setRan={setFuture} />}
          {page === 'history' && <History countries={countries} ran={hist} setRan={setHist} start={histStart} />}
          {page === 'timeline' && <Timeline onHistory={(h) => (setHist(null), setHistStart(h), setPage('history'))} onScenario={(s) => void runSpec(s)} />}
          {page === 'worlds' && <Worlds openId={worldId} ran={ran.worlds ?? null} setRan={(r) => setRan((x) => ({ ...x, worlds: r }))} />}
          {page === 'lab' && <Lab countries={countries} open={(id) => void openSaved(id)} edit={(s) => (setSpec(s), setRight('build'), setPage('explore'))} runSpec={(s) => void runSpec(s)} cmp={cmp} setCmp={setCmp} />}
          {page === 'result' && result && <div className="min-h-0 flex-1"><ResultView r={result} setR={setResult} fictional={/^X\d\d$/.test(result.result.countries[0] ?? '')} /></div>}
        </Suspense>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_400px]">
          <div className="min-h-0 overflow-y-auto border-r border-white/10 scroll-thin">
            {sel ? <CountryPanel iso3={sel} onClose={() => setSel(null)} addToScenario={(c) => setSpec((s) => ({ ...s, focus: [...new Set([...s.focus, c])] }))} /> : <CountryList countries={countries} values={values} unit={ind.unit} onPick={setSel} />}
          </div>
          <div className="relative min-h-[360px]">
            {mode === '3d' ? <Globe values={values} color={color} sel={sel} onPick={setSel} highlight={result?.result.countries ?? []} /> : <Map2D values={values} color={color} sel={sel} onPick={setSel} unit={ind.unit} />}
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-2 py-1 text-[10.5px] text-muted">
              {ind.label} ({ind.unit}) · {year ?? (long ? 2020 : 'latest year per country')}{metric === 'long:pop' && (year ?? 2020) >= 2024 ? ' (UN projection)' : ''} · {long ? 'Our World in Data' : status.sources.find((x: any) => x.indicator === metric)?.source ?? 'World Bank'} · grey: no data
              <div className="mt-0.5 flex gap-px">{RAMP.map((c) => <span key={c} className="h-1.5 w-5" style={{ background: c }} />)}</div>
            </div>
          </div>
          <div className="flex min-h-0 flex-col border-l border-white/10">
            <div className="flex border-b border-white/10 text-[11px]">
              {([['build', 'Scenario builder'], ['results', 'Results'], ['saved', 'Saved'], ['compare', 'Compare']] as const).map(([id, l]) => (
                <button key={id} onClick={() => setRight(id)} data-testid={`wsim-tab-${id}`} className={`flex-1 py-1.5 ${right === id ? 'border-b border-accent text-accent' : 'text-muted hover:text-ink'}`}>
                  {l}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin">
              {right === 'build' && <Builder spec={spec} setSpec={setSpec} countries={countries} onResult={(r) => (setResult(r), setRight('results'))} />}
              {right === 'results' && (result ? <><button className="hud-btn mb-2 w-full !py-0.5 text-[11.5px]" onClick={() => setPage('result')} data-testid="wsim-full-result">Open full view: domino effect, map and analysis</button><Results r={result} /></> : <p className="text-[12.5px] text-muted">Run a scenario to see results.</p>)}
              {right === 'saved' && <Saved open={(id) => void openSaved(id)} cmp={cmp} setCmp={setCmp} goCompare={() => setRight('compare')} />}
              {right === 'compare' && <Compare ids={cmp} countries={countries} />}
            </div>
          </div>
        </div>
      )}
    </div>
    </Names.Provider>
  )
}

// ---------------------------------------------------------------- countries
function CountryList({ countries, values, unit, onPick }: { countries: CountryMeta[]; values: Map<string, { v: number; year: number }>; unit: string; onPick: (iso3: string) => void }) {
  const [q, setQ] = useState('')
  const rows = countries.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (values.get(b.iso3)?.v ?? -Infinity) - (values.get(a.iso3)?.v ?? -Infinity))
  return (
    <div className="p-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search countries" className="hud-input mb-2 !py-1 text-[12px]" data-testid="wsim-country-search" />
      {rows.map((c, i) => (
        <button key={c.iso3} onClick={() => onPick(c.iso3)} className="flex w-full items-baseline gap-2 rounded px-1.5 py-[3px] text-left text-[12px] hover:bg-white/5" data-testid={`wsim-country-${c.iso3}`}>
          <span className="w-6 text-right text-[10.5px] text-faint">{i + 1}</span>
          <span className="truncate text-ink/90">{c.name}</span>
          <span className="ml-auto shrink-0 tabular-nums text-muted">{fmt(values.get(c.iso3)?.v, unit)}</span>
        </button>
      ))}
    </div>
  )
}

function Spark({ pts }: { pts: { year: number; v: number }[] }) {
  if (pts.length < 2) return null
  const xs = pts.map((p) => p.year)
  const ys = pts.map((p) => p.v)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${((p.year - x0) / (x1 - x0 || 1)) * 60},${16 - ((p.v - y0) / (y1 - y0 || 1)) * 14}`).join('')
  return (
    <svg viewBox="0 0 60 18" className="h-4 w-14 shrink-0">
      <path d={d} fill="none" stroke="#45a0d2" strokeWidth={1.2} />
    </svg>
  )
}

function CountryPanel({ iso3, onClose, addToScenario }: { iso3: string; onClose: () => void; addToScenario: (iso3: string) => void }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => {
    setD(null)
    void call('wsim.country', iso3).then(setD, (e) => toast(errText(e), 'warn'))
  }, [iso3])
  if (!d) return <p className="p-3 text-[12px] text-muted">Loading…</p>
  const groups = ['economy', 'trade', 'technology', 'development', 'demography', 'geography', 'resources', 'environment', 'governance']
  return (
    <div className="p-3 text-[12px]" data-testid="wsim-country">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-display text-[16px] text-ink">{d.meta.name}</div>
          <div className="text-muted">
            {d.meta.region} · {d.meta.income}
            {d.meta.capital ? ` · capital ${d.meta.capital}` : ''}
          </div>
        </div>
        <button onClick={onClose} className="text-faint hover:text-ink" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <div className="mt-1 text-[11px] text-muted">
        Rank: GDP #{d.ranks.gdp.rank} · population #{d.ranks.population.rank} · GDP per person #{d.ranks.gdpPc.rank} of {d.ranks.gdp.of}
      </div>
      <button className="hud-btn mt-2 !py-0.5 text-[11px]" onClick={() => (addToScenario(iso3), toast(`${d.meta.name} added to the scenario’s report.`))} data-testid="wsim-add-focus">
        <Plus size={11} className="mr-1 inline" /> Add to scenario
      </button>
      {d.organizations.length > 0 && <div className="mt-2 text-[11.5px]"><span className="text-faint">Member of:</span> {d.organizations.map((o: any) => o.name).join(', ')}</div>}
      {d.chokepoints.length > 0 && <div className="text-[11.5px]"><span className="text-faint">Exposed to shipping routes:</span> {d.chokepoints.map((c: any) => c.name).join(', ')}</div>}
      {groups.map((g) => (
        <div key={g} className="mt-2">
          <div className="text-[10px] tracking-[0.18em] text-accent uppercase">{g}</div>
          {d.indicators.filter((i: any) => i.group === g).map((i: any) => (
            <div key={i.key} className="flex items-center gap-2 border-t border-white/5 py-[3px]" title={`${i.source} (${i.code}), fetched ${i.fetchedAt ? new Date(i.fetchedAt).toLocaleDateString() : '—'}`}>
              <span className="min-w-0 flex-1 truncate text-muted">{i.label}</span>
              <Spark pts={i.history.slice(-20)} />
              <span className="w-24 text-right tabular-nums text-ink">{fmt(i.value, i.unit)}</span>
              <span className="w-9 text-right text-[10px] text-faint">{i.year ?? ''}</span>
            </div>
          ))}
        </div>
      ))}
      <p className="mt-2 text-[10.5px] text-faint">Real data: World Bank, and energy reserves via Our World in Data. Hover a row for its source code and fetch date. Membership lists are a JARVIS reference compiled from the organisations’ pages.</p>
    </div>
  )
}

// ---------------------------------------------------------------- scenario builder
const NEW: Record<Exclude<ShockType, 'module'>, () => Shock> = {
  growth: () => ({ type: 'growth', countries: [], delta: 1, years: 5 }),
  commodity: () => ({ type: 'commodity', commodity: 'oil', change: -20, years: 3 }),
  fta: () => ({ type: 'fta', a: [], b: [] }),
  sanctions: () => ({ type: 'sanctions', a: [], b: [], severity: 0.8 }),
  birthRate: () => ({ type: 'birthRate', countries: 'world', change: -10 }),
  chokepoint: () => ({ type: 'chokepoint', route: 'suez', years: 1 }),
  rate: () => ({ type: 'rate', countries: [], delta: 1, years: 2 }),
  currency: () => ({ type: 'currency', countries: [], change: 10 }),
  fiscal: () => ({ type: 'fiscal', countries: [], delta: 1, years: 3 }),
  migration: () => ({ type: 'migration', countries: [], delta: 100000 }),
  stability: () => ({ type: 'stability', countries: [], delta: -0.5 })
}

function ShockEditor({ s, set, remove, countries }: { s: Shock; set: (s: Shock) => void; remove: () => void; countries: CountryMeta[] }) {
  return (
    <div className="space-y-1 rounded border border-white/10 bg-black/20 p-2" data-testid="wsim-shock">
      <div className="flex items-center text-[12px] text-ink">
        {s.type === 'module' ? <span title="Set on its own page; you can combine it with other changes here.">{moduleTitle(s, (x) => countries.find((c) => c.iso3 === x)?.name ?? x)}</span> : SHOCK_LABEL[s.type]}
        <button className="ml-auto text-faint hover:text-crimson" onClick={remove} aria-label="Remove change">
          <Trash2 size={12} />
        </button>
      </div>
      {'countries' in s && s.type !== 'birthRate' && <CountryPicker value={s.countries as string[]} onChange={(v) => set({ ...s, countries: v } as Shock)} countries={countries} label="Countries" />}
      {s.type === 'birthRate' && (
        <>
          <label className="flex items-center gap-1 text-[11.5px] text-muted">
            <input type="checkbox" checked={s.countries === 'world'} onChange={(e) => set({ ...s, countries: e.target.checked ? 'world' : [] })} /> Every country
          </label>
          {s.countries !== 'world' && <CountryPicker value={s.countries} onChange={(v) => set({ ...s, countries: v })} countries={countries} label="Countries" />}
          <Num label="Birth-rate change" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-80} max={100} unit="%" />
        </>
      )}
      {(s.type === 'fta' || s.type === 'sanctions') && (
        <>
          <CountryPicker value={s.a} onChange={(v) => set({ ...s, a: v })} countries={countries} label="Side A" />
          <CountryPicker value={s.b} onChange={(v) => set({ ...s, b: v })} countries={countries} label="Side B" />
          {s.type === 'sanctions' && <Num label="Severity" value={Math.round(s.severity * 100)} onChange={(v) => set({ ...s, severity: v / 100 })} min={10} max={100} step={5} unit="%" />}
        </>
      )}
      {s.type === 'growth' && <Num label="Extra GDP growth" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.1} unit="pp/yr" />}
      {s.type === 'commodity' && (
        <>
          <select value={s.commodity} onChange={(e) => set({ ...s, commodity: e.target.value as never })} className="hud-input !py-0.5 text-[11.5px]">
            {COMMODITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <Num label="Price change" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-90} max={300} step={5} unit="%" />
        </>
      )}
      {s.type === 'chokepoint' && (
        <select value={s.route} onChange={(e) => set({ ...s, route: e.target.value })} className="hud-input !py-0.5 text-[11.5px]">
          {CHOKEPOINTS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      {s.type === 'rate' && <Num label="Policy-rate change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.25} unit="pp" />}
      {s.type === 'currency' && <Num label="Depreciation (− = appreciation)" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-50} max={100} unit="%" />}
      {s.type === 'fiscal' && <Num label="Spending change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.5} unit="% GDP/yr" />}
      {s.type === 'migration' && <Num label="Extra net migration" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-2000000} max={2000000} step={10000} unit="people/yr" />}
      {s.type === 'stability' && <Num label="Political stability change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-2.5} max={2.5} step={0.1} unit="WGI" />}
      {'years' in s && <Num label="Lasts" value={s.years} onChange={(v) => set({ ...s, years: v } as Shock)} min={1} max={s.type === 'chokepoint' ? 10 : 30} unit="years" />}
    </div>
  )
}

function Builder({ spec, setSpec, countries, onResult }: { spec: ScenarioSpec; setSpec: (s: ScenarioSpec) => void; countries: CountryMeta[]; onResult: (r: { id: number | null; result: SimResult; summary: string }) => void }) {
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [add, setAdd] = useState<Exclude<ShockType, 'module'>>('growth')
  const run = async () => {
    setBusy(true)
    try {
      onResult(await call('wsim.run', spec, true))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const plan = async () => {
    setBusy(true)
    try {
      setSpec(await call('wsim.plan', text))
      toast('Scenario drafted — check the changes, then run it.')
    } catch (e) {
      toast(errText(e), 'warn')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 text-[12px]" data-testid="wsim-builder">
      <div className="flex gap-1">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && void plan()} placeholder="Describe a what-if…" className="hud-input !py-1 text-[12px]" data-testid="wsim-plan-text" />
        <button className="hud-btn !py-0.5" disabled={busy || text.trim().length < 3} onClick={() => void plan()} title="Draft the scenario from your words" data-testid="wsim-plan">
          <Wand2 size={12} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button key={p.id} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-accent/40 hover:text-ink" onClick={() => setSpec(p.spec)} data-testid={`wsim-preset-${p.id}`}>
            {p.title}
          </button>
        ))}
      </div>
      <input value={spec.name} onChange={(e) => setSpec({ ...spec, name: e.target.value })} className="hud-input !py-1 text-[12.5px]" aria-label="Scenario name" data-testid="wsim-name" />
      {spec.shocks.map((s, i) => (
        <ShockEditor key={i} s={s} countries={countries} set={(n) => setSpec({ ...spec, shocks: spec.shocks.map((x, j) => (j === i ? n : x)) })} remove={() => setSpec({ ...spec, shocks: spec.shocks.filter((_, j) => j !== i) })} />
      ))}
      <div className="flex gap-1">
        <select value={add} onChange={(e) => setAdd(e.target.value as 'growth')} className="hud-input !py-0.5 text-[11.5px]" data-testid="wsim-add-type">
          {(Object.keys(SHOCK_LABEL) as ShockType[]).filter((t) => t !== 'module').map((t) => (
            <option key={t} value={t}>
              {SHOCK_LABEL[t]}
            </option>
          ))}
        </select>
        <button className="hud-btn !py-0.5 text-[11px]" onClick={() => setSpec({ ...spec, shocks: [...spec.shocks, NEW[add]()] })} data-testid="wsim-add-shock">
          <Plus size={11} className="mr-0.5 inline" /> Add change
        </button>
      </div>
      <Num label="Simulation length" value={spec.horizon} onChange={(v) => setSpec({ ...spec, horizon: v })} min={1} max={30} unit="years" />
      <CountryPicker value={spec.focus} onChange={(v) => setSpec({ ...spec, focus: v })} countries={countries} label="Countries to report in detail (all are simulated)" />
      <button className="hud-btn primary w-full !py-1.5" disabled={busy || !spec.shocks.length} onClick={() => void run()} data-testid="wsim-run">
        {busy ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : <Play size={12} className="mr-1 inline" />} Run simulation ({spec.runs} runs)
      </button>
      <p className="text-[10.5px] text-faint">Every economy is simulated; changes spread through trade links. Results are hypothetical model projections with uncertainty ranges — not forecasts.</p>
    </div>
  )
}

function Saved({ open, cmp, setCmp, goCompare }: { open: (id: number) => void; cmp: number[]; setCmp: (f: (c: number[]) => number[]) => void; goCompare: () => void }) {
  const [list, setList] = useState<{ id: number; name: string; summary: string; createdAt: string; kind: string }[]>([])
  const load = () => void call('wsim.list').then(setList, () => undefined)
  useEffect(load, [])
  return (
    <div className="space-y-1 text-[12px]" data-testid="wsim-saved">
      {cmp.length >= 2 && (
        <button className="hud-btn primary w-full !py-1" onClick={goCompare} data-testid="wsim-compare-go">
          <GitCompare size={12} className="mr-1 inline" /> Compare {cmp.length} scenarios
        </button>
      )}
      {list.slice(0, 200).map((s) => (
        <div key={s.id} className="flex items-start gap-2 border-t border-white/5 py-1">
          <input type="checkbox" disabled={s.kind !== 'scenario' && s.kind !== 'world'} checked={cmp.includes(s.id)} onChange={(e) => setCmp((c) => (e.target.checked ? [...c, s.id].slice(-6) : c.filter((x) => x !== s.id)))} aria-label={`Compare ${s.name}`} className="mt-1" />
          <button className="min-w-0 flex-1 text-left" onClick={() => open(s.id)}>
            <span className="text-ink">{s.name}</span>
            <span className="block text-[11px] text-muted">{s.summary}</span>
            <span className="text-[10px] text-faint">{new Date(s.createdAt).toLocaleString()}</span>
          </button>
          <button className="text-faint hover:text-crimson" onClick={async () => (window.confirm(`Delete “${s.name}”?`) && (await call('wsim.delete', s.id)), load())} aria-label="Delete">
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      {!list.length && <p className="text-muted">No saved scenarios yet — every run is saved here.</p>}
    </div>
  )
}

