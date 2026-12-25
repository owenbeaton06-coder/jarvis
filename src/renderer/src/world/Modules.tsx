// Country development, technology, disasters and resource discoveries: each page sets the inputs of one module
// and shows the engine's result beside them.
import { useEffect, useState, type ReactNode } from 'react'
import { Loader2, Play } from 'lucide-react'
import type { CountryMeta, ScenarioSpec, Shock, SimResult } from '@shared/wsim/core'
import { ADOPTION, HAZARDS, LEVERS, RESOURCES, TECHS, type LeverId } from '@shared/wsim/modules'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { CountryPicker, Num, Pick, useName } from './parts'
import { ResultView } from './Results'

export type Ran = { id: number | null; result: SimResult; summary: string }
export const opts = (cs: CountryMeta[]) => cs.map((c) => [c.iso3, c.name] as const)

/** Inputs on the left, result on the right. */
export function Page({ title, intro, children, side, testid }: { title: string; intro: string; side: ReactNode; children: ReactNode; testid: string }) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[340px_minmax(0,1fr)] lg:overflow-hidden" data-testid={testid}>
      <div className="min-h-0 space-y-2.5 border-white/10 p-3 text-[12px] scroll-thin lg:overflow-y-auto lg:border-r">
        <div className="font-display text-[15px] text-ink">{title}</div>
        <p className="text-[11.5px] text-muted">{intro}</p>
        {side}
      </div>
      <div className="flex min-h-0 flex-col">{children}</div>
    </div>
  )
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="m-auto max-w-md p-6 text-center text-[12.5px] text-muted">{children}</p>
export function RunButton({ busy, onClick, label = 'Run simulation', disabled, testid }: { busy: boolean; onClick: () => void; label?: string; disabled?: boolean; testid: string }) {
  return (
    <button className="hud-btn primary w-full !py-1.5" disabled={busy || disabled} onClick={onClick} data-testid={testid}>
      {busy ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : <Play size={12} className="mr-1 inline" />} {label}
    </button>
  )
}
export function useRun<T>(f: () => Promise<T>): [boolean, () => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false)
  return [busy, async () => {
    setBusy(true)
    try {
      return await f()
    } catch (e) {
      toast(errText(e), 'error')
      return undefined
    } finally {
      setBusy(false)
    }
  }]
}

function Where({ value, onChange, countries }: { value: string[] | 'world'; onChange: (v: string[] | 'world') => void; countries: CountryMeta[] }) {
  return (
    <div>
      <label className="flex items-center gap-1 text-[11.5px] text-muted">
        <input type="checkbox" checked={value === 'world'} onChange={(e) => onChange(e.target.checked ? 'world' : [])} data-testid="wsim-worldwide" /> Worldwide
      </label>
      {value !== 'world' && <CountryPicker value={value} onChange={onChange} countries={countries} label="Countries" />}
    </div>
  )
}

const MIXES: { label: string; levers: Partial<Record<LeverId, number>> }[] = [
  { label: 'Invest in people', levers: { education: 1, healthcare: 1 } },
  { label: 'Build and research', levers: { infrastructure: 1.5, rnd: 0.5 } },
  { label: 'Lower taxes', levers: { tax: -2 } },
  { label: 'Pay down debt', levers: { tax: 1, spending: -1 } },
  { label: 'Open up', levers: { trade: 10, immigration: 3 } }
]

export function Modules({ page, countries, ran, setRan, setCompare }: { page: 'develop' | 'tech' | 'disasters' | 'resources'; countries: CountryMeta[]; ran: Ran | null; setRan: (r: Ran) => void; setCompare: (ids: number[]) => void }) {
  const name = useName()
  const [years, setYears] = useState(20)
  const [country, setCountry] = useState('CAN')
  const [levers, setLevers] = useState<Partial<Record<LeverId, number>>>({ infrastructure: 1 })
  const [tech, setTech] = useState({ tech: 'ai', adoption: 'central', start: 0, where: 'world' as string[] | 'world' })
  const [haz, setHaz] = useState({ hazard: 'drought', severity: 60, start: 0, years: 1, where: ['IND'] as string[] | 'world' })
  const [res, setRes] = useState({ resource: 'oil', country: 'CAN', size: 5, price: 75, lead: 7, life: 30 })
  const [prices, setPrices] = useState<Record<string, number>>({})
  useEffect(() => {
    void call('wlab.defaults').then((d) => (setPrices(d.prices), setRes((r) => ({ ...r, price: d.prices[r.resource] ?? r.price }))), () => undefined)
  }, [])
  const R = RESOURCES.find((x) => x.id === res.resource)!
  const H = HAZARDS.find((x) => x.id === haz.hazard)!
  const shock = (): [string, Shock, string[]] =>
    page === 'develop'
      ? [`${name(country)}: policy mix`, { type: 'module', module: 'policy', input: { country, years, levers: Object.fromEntries(Object.entries(levers).filter(([, v]) => v)) } }, [country]]
      : page === 'tech'
        ? [`${TECHS.find((t) => t.id === tech.tech)!.label}: ${ADOPTION[tech.adoption as 'slow'].label.toLowerCase()}`, { type: 'module', module: 'technology', input: { tech: tech.tech as 'ai', adoption: tech.adoption as 'slow', countries: tech.where, start: tech.start } }, tech.where === 'world' ? [] : tech.where]
        : page === 'disasters'
          ? [`${H.label}: ${haz.where === 'world' ? 'worldwide' : haz.where.map(name).slice(0, 3).join(', ')}`, { type: 'module', module: 'disaster', input: { hazard: H.id, severity: haz.severity / 100, countries: haz.where, start: haz.start, years: H.profile === 'hit' ? haz.years : Math.max(1, years - haz.start) } }, haz.where === 'world' ? [] : haz.where]
          : [`${name(res.country)} discovers ${R.label.toLowerCase()}`, { type: 'module', module: 'resource', input: { ...res } }, [res.country]]
  const spec = (): ScenarioSpec => { const [n, s, focus] = shock(); return { name: n, horizon: years, runs: 200, focus, shocks: [s] } }
  const [busy, run] = useRun(async () => setRan(await call('wsim.run', spec(), true)))
  const [busy2, runAll] = useRun(async () => {
    const base = spec()
    const ids: number[] = []
    const variants: [string, Shock][] =
      page === 'tech'
        ? (Object.keys(ADOPTION) as (keyof typeof ADOPTION)[]).map((a) => [`${TECHS.find((t) => t.id === tech.tech)!.label}: ${ADOPTION[a].label.toLowerCase()}`, { type: 'module', module: 'technology', input: { tech: tech.tech as 'ai', adoption: a, countries: tech.where, start: tech.start } }])
        : MIXES.map((m) => [`${name(country)}: ${m.label.toLowerCase()}`, { type: 'module', module: 'policy', input: { country, years, levers: m.levers } }])
    for (const [n, s] of variants) {
      const r = await call('wsim.run', { ...base, name: n, shocks: [s] }, true)
      if (r.id) ids.push(r.id)
    }
    setCompare(ids)
  })
  const info = { develop: ['Country development', 'Take charge of a country. Each slider changes the budget or rules every year, compared with leaving policy as it is.'], tech: ['Technology revolutions', 'How a technology could change the world economy. Effects depend on how ready each country is.'], disasters: ['Environment and disasters', 'Economic and human effects, scaled by each country’s real exposure.'], resources: ['Resource discovery', 'What a hypothetical find could do for a country, including the risks of depending on it.'] }[page]
  return (
    <Page
      title={info[0]}
      intro={info[1]}
      testid={`wsim-page-${page}`}
      side={
        <>
          {page === 'develop' && (
            <>
              <Pick label="Country" value={country} onChange={setCountry} options={opts(countries)} testid="wsim-dev-country" />
              <div className="flex flex-wrap gap-1">
                {MIXES.map((m) => (
                  <button key={m.label} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-accent/40 hover:text-ink" onClick={() => setLevers(m.levers)}>{m.label}</button>
                ))}
                <button className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:text-ink" onClick={() => setLevers({})}>Reset</button>
              </div>
              {LEVERS.map((l) => (
                <div key={l.id} title={l.trade}>
                  <Num label={l.label} value={levers[l.id] ?? 0} onChange={(v) => setLevers({ ...levers, [l.id]: v })} min={l.min} max={l.max} step={l.step} unit={l.id === 'immigration' ? '/1,000' : '% GDP'} />
                  {!!levers[l.id] && <p className="text-[10.5px] text-faint">{l.trade}</p>}
                </div>
              ))}
            </>
          )}
          {page === 'tech' && (
            <>
              <Pick label="Technology" value={tech.tech} onChange={(v) => setTech({ ...tech, tech: v })} options={TECHS.map((t) => [t.id, t.label])} testid="wsim-tech" />
              <Pick label="Adoption" value={tech.adoption} onChange={(v) => setTech({ ...tech, adoption: v })} options={Object.entries(ADOPTION).map(([k, a]) => [k, a.label])} />
              <Num label="Starts in" value={tech.start} onChange={(v) => setTech({ ...tech, start: v })} min={0} max={15} unit="years" />
              <Where value={tech.where} onChange={(v) => setTech({ ...tech, where: v })} countries={countries} />
              <p className="text-[10.5px] text-faint">{(() => { const t = TECHS.find((x) => x.id === tech.tech)!; return `Extra growth in a fully ready economy: ${t.range[0]} to ${t.range[2]} pp a year. ${t.basis}` })()}</p>
            </>
          )}
          {page === 'disasters' && (
            <>
              <Pick label="Hazard" value={haz.hazard} onChange={(v) => setHaz({ ...haz, hazard: v })} options={HAZARDS.map((t) => [t.id, t.label])} testid="wsim-hazard" />
              <Num label="Severity" value={haz.severity} onChange={(v) => setHaz({ ...haz, severity: v })} min={5} max={100} step={5} unit="%" />
              <Num label="Starts in" value={haz.start} onChange={(v) => setHaz({ ...haz, start: v })} min={0} max={15} unit="years" />
              <Where value={haz.where} onChange={(v) => setHaz({ ...haz, where: v })} countries={countries} />
              <p className="text-[10.5px] text-faint">{H.basis}</p>
            </>
          )}
          {page === 'resources' && (
            <>
              <Pick label="Resource" value={res.resource} onChange={(v) => { const n = RESOURCES.find((x) => x.id === v)!; setRes({ ...res, resource: v, size: n.size, price: prices[v] ?? n.price }) }} options={RESOURCES.map((t) => [t.id, t.label])} testid="wsim-resource" />
              <Pick label="Country" value={res.country} onChange={(v) => setRes({ ...res, country: v })} options={opts(countries)} testid="wsim-res-country" />
              <Num label={`Size (${R.unit})`} value={res.size} onChange={(v) => setRes({ ...res, size: v })} min={R.max / 100} max={R.max} step={R.max / 100} unit="" />
              <label className="flex text-[11.5px] text-muted">
                Price <input type="number" value={res.price} onChange={(e) => setRes({ ...res, price: Number(e.target.value) })} className="ml-auto w-24 rounded border border-white/10 bg-black/40 px-1 text-right text-ink" /> <span className="ml-1 text-faint">{R.priceUnit}</span>
              </label>
              <p className="text-[10.5px] text-faint">{R.commodity ? 'Starts from the latest market price.' : 'Default price is an assumption. Change it to test others.'}</p>
              <Num label="Years until production" value={res.lead} onChange={(v) => setRes({ ...res, lead: v })} min={1} max={20} unit="years" />
              {!R.annual && <Num label="Production lasts" value={res.life} onChange={(v) => setRes({ ...res, life: v })} min={5} max={100} unit="years" />}
            </>
          )}
          <Num label="Simulation length" value={years} onChange={setYears} min={1} max={30} unit="years" />
          <RunButton busy={busy} onClick={() => void run()} testid="wsim-module-run" disabled={busy2} />
          {(page === 'develop' || page === 'tech') && (
            <button className="hud-btn w-full !py-1 text-[11.5px]" disabled={busy || busy2} onClick={() => void runAll()} data-testid="wsim-module-compare">
              {busy2 ? 'Running all…' : page === 'tech' ? 'Compare all four adoption speeds' : 'Compare five typical policy mixes'}
            </button>
          )}
        </>
      }
    >
      {ran ? <ResultView r={ran} setR={setRan} /> : <Empty>Set the inputs and run the simulation. The result shows effects with ranges, how they spread, and what they depend on.</Empty>}
    </Page>
  )
}
