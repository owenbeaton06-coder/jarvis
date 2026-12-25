// Trade and supply chains: observed goods trade by partner and product, what a country depends on, animated
// flows on the map, and what happens when a supplier cuts back.
import { useEffect, useMemo, useState } from 'react'
import type { CountryMeta } from '@shared/wsim/core'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Empty, Page, RunButton, opts, useRun, type Ran } from './Modules'
import { Globe, Map2D, Num, Pick, Section, fmt, useName } from './parts'
import { ResultView } from './Results'

/* eslint-disable @typescript-eslint/no-explicit-any */
const NONE = () => '#2a5f86'
export function Trade({ countries, ran, setRan }: { countries: CountryMeta[]; ran: Ran | null; setRan: (r: Ran | null) => void }) {
  const name = useName()
  const [iso3, setIso] = useState('CAN')
  const [product, setProduct] = useState('Total')
  const [products, setProducts] = useState<Record<string, string>>({ Total: 'All goods' })
  const [d, setD] = useState<any>(null)
  const [flows, setFlows] = useState<{ from: string; to: string; usd: number; year: number }[]>([])
  const [scope, setScope] = useState<'country' | 'world'>('country')
  const [view, setView] = useState<'2d' | '3d'>('2d')
  const [cut, setCut] = useState({ supplier: 'USA', product: 'Fuels', loss: 50, years: 1 })
  useEffect(() => void call('wlab.defaults').then((x) => setProducts(x.products), () => undefined), [])
  useEffect(() => {
    void call('wlab.trade', iso3).then((x: any) => {
      setD(x)
      const top = x.dependencies[0]
      if (top) setCut((c) => ({ ...c, supplier: top.supplier.iso3, product: top.product }))
    }, (e) => toast(errText(e), 'warn'))
  }, [iso3])
  useEffect(() => void call('wlab.flows', product, scope === 'country' ? iso3 : undefined).then(setFlows, () => undefined), [product, scope, iso3])
  const arcs = useMemo(() => flows.map((f) => ({ from: f.from, to: f.to, w: f.usd, color: scope === 'world' ? '#ffb547' : f.from === iso3 ? '#3987e5' : '#d95926', label: `${name(f.from)} → ${name(f.to)}: $${fmt(f.usd)} (${f.year})` })), [flows]) // eslint-disable-line react-hooks/exhaustive-deps
  const shade = useMemo(() => new Map(flows.map((f) => [f.from === iso3 ? f.to : f.from, { v: f.usd }])), [flows]) // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, run] = useRun(async () => setRan(await call('wlab.supply', cut.supplier, cut.product, cut.loss / 100, cut.years)))
  const table = (rows: any[], title: string) => {
    const g = rows?.find((x) => x.product === product)
    return (
      <Section title={title}>
        {!g ? <p className="text-muted">No record.</p> : (
          <>
            <div className="text-muted">${fmt(g.usd)}{g.pctGdp ? ` (${g.pctGdp.toFixed(1)}% of GDP)` : ''} · concentration {g.hhi} ({g.hhi > 2500 ? 'high' : g.hhi > 1500 ? 'moderate' : 'diversified'})</div>
            {g.partners.slice(0, 8).map((p: any) => (
              <div key={p.iso3} className="flex items-center gap-2">
                <button className="min-w-0 flex-1 truncate text-left text-ink/90 hover:underline" onClick={() => setIso(p.iso3)}>{p.name}</button>
                <span className="h-1.5 rounded bg-[#3987e5]" style={{ width: `${p.share * 90}px` }} />
                <span className="w-10 text-right tabular-nums">{(p.share * 100).toFixed(0)}%</span>
              </div>
            ))}
          </>
        )}
      </Section>
    )
  }
  return (
    <Page
      testid="wsim-page-trade"
      title="Trade and supply chains"
      intro="Observed goods trade between countries (UN Comtrade via WITS). Choose a country to see who it depends on."
      side={
        <>
          <Pick label="Country" value={iso3} onChange={setIso} options={opts(countries)} testid="wsim-trade-country" />
          <Pick label="Product" value={product} onChange={setProduct} options={Object.entries(products)} testid="wsim-trade-product" />
          {d && !d.year && <p className="text-amber">No observed trade for {d.name}.</p>}
          {d?.mirror && d.year && <p className="text-[11px] text-amber">{d.name} does not report its trade, so this is what its partners reported.</p>}
          {d?.year && (
            <>
              <Section title={`What ${d.name} depends on (${d.year})`}>
                <div data-testid="wsim-dependencies">
                  {d.dependencies.map((x: any) => (
                    <div key={x.product} className="mb-1">
                      <span className={`mr-1 rounded-sm border px-1 text-[10px] uppercase ${x.level === 'high' ? 'border-crimson/60 text-crimson' : x.level === 'medium' ? 'border-amber/60 text-amber' : 'border-white/20 text-muted'}`}>{x.level}</span>
                      <span className="text-ink/90">{x.label}</span> <span className="text-muted">{(x.supplier.share * 100).toFixed(0)}% from {x.supplier.name}{x.pctGdp ? `; all imports ${x.pctGdp.toFixed(1)}% of GDP` : ''}</span>
                    </div>
                  ))}
                </div>
              </Section>
              <Section title="Energy and routes">
                {d.energy.netImports && <div className="text-muted">Net energy imports: {d.energy.netImports.v.toFixed(0)}% of use ({d.energy.netImports.year}){d.energy.netImports.v < 0 ? ', so it exports energy' : ''}</div>}
                {d.energy.renewables && <div className="text-muted">Renewables: {d.energy.renewables.v.toFixed(0)}% of energy ({d.energy.renewables.year})</div>}
                {d.routes.map((r: any) => <div key={r.id} className="text-muted" title={r.note}>{r.name}: exposure {Math.round(r.exposure * 100)}% <span className="text-faint">(regional estimate)</span></div>)}
              </Section>
              {table(d.imports, `Buys from: ${products[product] ?? ''}`)}
              {table(d.exports, `Sells to: ${products[product] ?? ''}`)}
            </>
          )}
          <Section title="Cut a supply link">
            <div className="space-y-1.5">
              <Pick label="Supplier" value={cut.supplier} onChange={(v) => setCut({ ...cut, supplier: v })} options={opts(countries)} testid="wsim-cut-supplier" />
              <Pick label="Product" value={cut.product} onChange={(v) => setCut({ ...cut, product: v })} options={Object.entries(products).filter(([k]) => k !== 'Total')} />
              <Num label="Supply lost" value={cut.loss} onChange={(v) => setCut({ ...cut, loss: v })} min={5} max={100} step={5} unit="%" />
              <Num label="Lasts" value={cut.years} onChange={(v) => setCut({ ...cut, years: v })} min={1} max={10} unit="years" />
              <RunButton busy={busy} onClick={() => void run()} label="See what breaks" testid="wsim-cut-run" />
            </div>
          </Section>
        </>
      }
    >
      {ran ? (
        <>
          <button className="border-b border-white/10 px-3 py-1 text-left text-[11.5px] text-accent" onClick={() => setRan(null)}>← Back to the trade map</button>
          <div className="min-h-0 flex-1"><ResultView r={ran} setR={setRan} /></div>
        </>
      ) : d ? (
        <div className="relative min-h-[420px] flex-1">
          {view === '2d' ? <Map2D values={shade} color={NONE} sel={scope === 'country' ? iso3 : null} onPick={setIso} unit="US$" arcs={arcs} /> : <Globe values={shade} color={NONE} sel={scope === 'country' ? iso3 : null} onPick={setIso} highlight={[]} arcs={arcs} />}
          <div className="absolute top-2 left-2 flex gap-2">
            <div className="seg"><button data-active={scope === 'country'} onClick={() => setScope('country')}>{name(iso3)}</button><button data-active={scope === 'world'} onClick={() => setScope('world')} data-testid="wsim-trade-world">World’s biggest flows</button></div>
            <div className="seg"><button data-active={view === '2d'} onClick={() => setView('2d')}>Map</button><button data-active={view === '3d'} onClick={() => setView('3d')}>Globe</button></div>
          </div>
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[10.5px] text-muted">{scope === 'country' ? <><span className="text-[#6da7ec]">Blue: exports.</span> <span className="text-[#eb8a63]">Orange: imports.</span></> : 'The 90 largest flows in the world.'} Thicker is bigger. Lines join capitals; they are not ship tracks. Yellow dots: shipping chokepoints.</div>
        </div>
      ) : <Empty>Loading trade…</Empty>}
    </Page>
  )
}
