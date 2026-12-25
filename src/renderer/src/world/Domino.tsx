// The domino effect: event → direct consequences → knock-on effects at home → trade partners → their partners.
// Built from the engine's own stages (at the most likely parameters); ranges come from the Monte Carlo runs.
import { useMemo, useState } from 'react'
import { SHOCK_LABEL, type SimResult } from '@shared/wsim/core'
import { moduleTitle } from '@shared/wsim/modules'
import { sign, useName } from './parts'

interface Node { id: string; col: number; label: string; v: number; unit: string; detail: string; iso3?: string; sure: 'medium' | 'low' | 'very low' }
interface Edge { from: string; to: string; v: number; why: string }
const COLS = ['Initial event', 'Direct', 'Knock-on at home', 'Trade partners', 'Partners of partners']
const UP = '#3987e5'
const DOWN = '#e66767'

export function dominoGraph(r: SimResult, name: (c: string) => string): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = []
  const edges: Edge[] = []
  const s = r.spread
  if (!s) return { nodes, edges }
  const T = r.years.length
  const by = (o: Record<string, number>, n: number) => Object.entries(o).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, n)
  const band = (c: string) => r.effects.find((e) => e.iso3 === c)?.gdpPct
  const range = (c: string) => { const b = band(c); return b ? ` Final GDP by ${r.years[T - 1]}: ${sign(b.p50)}% (range ${sign(b.p10)} to ${sign(b.p90)}%), all stages together.` : '' }
  const sure = r.confidence === 'low' ? 'low' : 'medium'
  r.spec.shocks.slice(0, 5).forEach((x, i) => nodes.push({ id: `e${i}`, col: 0, label: x.type === 'module' ? moduleTitle(x, name) : SHOCK_LABEL[x.type], v: 0, unit: '', detail: 'The change you made.', sure: 'medium' }))
  const direct = by(s.direct, 7)
  for (const [c, v] of direct) {
    nodes.push({ id: `d${c}`, col: 1, iso3: c, label: name(c), v, unit: 'pp growth', detail: `Growth added up over ${T} years, before anything spreads.${range(c)}`, sure })
    r.spec.shocks.slice(0, 5).forEach((x, i) => {
      const inIt = x.type === 'module' ? (x.module === 'policy' || x.module === 'resource' ? x.input.country === c : x.module === 'supply' ? true : x.input.countries === 'world' || x.input.countries.includes(c)) : 'a' in x ? [...x.a, ...x.b].includes(c) : 'countries' in x ? x.countries === 'world' || x.countries.includes(c) || x.type === 'rate' : true
      if (inIt) edges.push({ from: `e${i}`, to: `d${c}`, v, why: 'Direct effect of the change' })
    })
  }
  // Knock-on effects inside the most affected reported countries (medians over the runs).
  for (const c of r.countries.filter((x) => s.direct[x] !== undefined).slice(0, 3)) {
    const B = r.baseline[c]
    const S = r.scenario[c]
    const avg = (m: 'inflation') => S[m].reduce((a, b) => a + b.p50, 0) / T - B[m].reduce((a, b) => a + b, 0) / T
    const xs: [string, number, string, string][] = [
      ['Inflation', avg('inflation'), 'pp a year', 'Average over the period, from demand and prices.'],
      ['Unemployment', S.unemployment[T - 1].p50 - B.unemployment[T - 1], 'pp', 'At the end of the period.'],
      ['Debt', S.debt[T - 1].p50 - B.debt[T - 1], 'pp of GDP', 'At the end of the period.'],
      ['Population', (S.population[T - 1].p50 / B.population[T - 1] - 1) * 100, '%', 'At the end of the period.']
    ]
    for (const [l, v, unit, detail] of xs.filter((x) => Math.abs(x[1]) > 0.05).slice(0, 3)) {
      nodes.push({ id: `k${c}${l}`, col: 2, iso3: c, label: `${l}, ${name(c)}`, v, unit, detail, sure })
      if (nodes.some((n) => n.id === `d${c}`)) edges.push({ from: `d${c}`, to: `k${c}${l}`, v, why: `${l} reacts to the change in growth, prices and the budget` })
    }
  }
  const first = by(s.first, 8)
  for (const [c, v] of first) nodes.push({ id: `f${c}`, col: 3, iso3: c, label: name(c), v, unit: 'pp growth', detail: `Arrives through ${s.observedTrade ? 'observed' : 'estimated'} exports to the affected economies.${range(c)}`, sure: 'low' })
  for (const [c, v] of by(s.second, 6)) nodes.push({ id: `s${c}`, col: 4, iso3: c, label: name(c), v, unit: 'pp growth', detail: `Second round: their partners slow down or speed up too.${range(c)}`, sure: 'very low' })
  for (const l of s.links) {
    if (nodes.some((n) => n.id === `d${l.from}`) && nodes.some((n) => n.id === `f${l.to}`)) edges.push({ from: `d${l.from}`, to: `f${l.to}`, v: l.pp, why: `${name(l.to)} sells to ${name(l.from)}` })
    if (nodes.some((n) => n.id === `f${l.from}`) && nodes.some((n) => n.id === `s${l.to}`)) edges.push({ from: `f${l.from}`, to: `s${l.to}`, v: l.pp, why: `${name(l.to)} sells to ${name(l.from)}` })
  }
  return { nodes, edges }
}

export function Domino({ r }: { r: SimResult }) {
  const name = useName()
  const { nodes, edges } = useMemo(() => dominoGraph(r, name), [r]) // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<string | null>(null)
  if (!r.spread) return <p className="text-[12px] text-muted">{r.spec.baseline ? 'Nothing was changed, so nothing spreads.' : 'This result was made with the first version of the simulator. Run it again to see how the effect spreads.'}</p>
  const W = 1100
  const rows = Math.max(...COLS.map((_, c) => nodes.filter((n) => n.col === c).length), 4)
  const Ht = rows * 46 + 40
  const pos = new Map(nodes.map((n) => { const col = nodes.filter((x) => x.col === n.col); return [n.id, { x: 10 + n.col * 220, y: 34 + ((col.indexOf(n) + 0.5) * (Ht - 40)) / col.length }] }))
  const near = new Set(sel ? [sel, ...edges.filter((e) => e.from === sel || e.to === sel).flatMap((e) => [e.from, e.to])] : [])
  const maxE = Math.max(1e-6, ...edges.map((e) => Math.abs(e.v)))
  const picked = nodes.find((n) => n.id === sel)
  return (
    <div data-testid="wsim-domino">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${Ht}`} className="w-full min-w-[820px]" role="img" aria-label="How the effect spreads">
          {COLS.map((c, i) => (
            <text key={c} x={10 + i * 220} y={14} fontSize={11} fill="#8fa6bb" letterSpacing={1}>{c.toUpperCase()}</text>
          ))}
          {edges.map((e, i) => {
            const a = pos.get(e.from)!
            const b = pos.get(e.to)!
            const on = !sel || e.from === sel || e.to === sel
            return (
              <path key={i} d={`M${a.x + 190},${a.y} C${a.x + 212},${a.y} ${b.x - 22},${b.y} ${b.x},${b.y}`} fill="none" stroke={e.v >= 0 ? UP : DOWN} strokeOpacity={on ? 0.65 : 0.08} strokeWidth={0.8 + 4 * Math.sqrt(Math.abs(e.v) / maxE)} strokeDasharray={on ? '6 5' : undefined} className={on ? 'wsim-flow' : ''}>
                <title>{e.why}</title>
              </path>
            )
          })}
          {nodes.map((n) => {
            const p = pos.get(n.id)!
            const on = !sel || near.has(n.id)
            return (
              <g key={n.id} transform={`translate(${p.x} ${p.y - 18})`} opacity={on ? 1 : 0.25} className="cursor-pointer" onClick={() => setSel(sel === n.id ? null : n.id)} data-testid={`wsim-node-${n.id}`}>
                <rect width={190} height={36} rx={5} fill="#0b1826" stroke={n.col === 0 ? '#c98500' : n.v >= 0 ? UP : DOWN} strokeOpacity={sel === n.id ? 1 : 0.6} strokeWidth={sel === n.id ? 2 : 1} />
                <text x={8} y={n.col === 0 ? 22 : 15} fontSize={11.5} fill="#e8f1fa">{n.label.length > 30 ? `${n.label.slice(0, 29)}…` : n.label}<title>{n.label}</title></text>
                {n.col > 0 && <text x={8} y={29} fontSize={11} fill="#a9bccd">{n.v >= 0 ? '▲' : '▼'} {sign(n.v)} {n.unit}</text>}
              </g>
            )
          })}
        </svg>
      </div>
      {picked ? (
        <div className="mt-2 rounded border border-white/10 p-2 text-[12px]" data-testid="wsim-node-detail">
          <div className="text-ink">{picked.label} {picked.col > 0 && <span className="tabular-nums">{sign(picked.v)} {picked.unit}</span>} <span className="ml-1 rounded-sm border border-white/20 px-1 text-[10px] text-muted uppercase">{picked.sure} confidence</span></div>
          <div className="text-muted">{picked.detail}</div>
          {edges.filter((e) => e.to === picked.id || e.from === picked.id).slice(0, 8).map((e, i) => (
            <div key={i} className="text-[11.5px] text-muted">{e.to === picked.id ? '←' : '→'} {nodes.find((n) => n.id === (e.to === picked.id ? e.from : e.to))?.label}: {e.why} ({sign(e.v)})</div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-muted">Click a box to see where its effect comes from and how sure the model is. Blue ▲ rises, red ▼ falls. Certainty drops with every step to the right. Trade links: {r.spread.observedTrade ? 'observed exports by partner' : 'estimated from size and distance'}.</p>
      )}
    </div>
  )
}
