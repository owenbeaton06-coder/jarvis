// SYSTEM INTELLIGENCE MAP: what is connected to what, in columns so it stays readable. Click a box to
// see only what it touches; click an anomaly again to open its investigation.
import { useMemo, useState, type ReactNode } from 'react'
import type { Severity } from '@shared/anomaly'
import { call } from '../lib/rpc'
import { Empty, SEV, useLoad } from './AnomalyCentre'

const COLS: { types: string[]; label: string }[] = [
  { types: ['anomaly', 'prediction'], label: 'Anomalies and predictions' },
  { types: ['event', 'file', 'account'], label: 'Events, files and accounts' },
  { types: ['app'], label: 'Apps' },
  { types: ['process'], label: 'Processes' },
  { types: ['connection'], label: 'Connections' }
]
const COLOR: Record<string, string> = { prediction: '#e08bb0', event: '#b08be0', file: '#4fd1a5', account: '#e08bb0', app: '#5b9bd5', process: '#7fa6b8', connection: '#e0a83a' }
const W = 210
const GAP = 60
const ROW = 40

interface MapData { nodes: { id: string; type: string; label: string; severity: Severity | null; ref: number | null }[]; edges: { a: string; b: string; why: string }[] }
/** Other modules can bring their own data, columns and colours. */
export interface MapLook { load: () => Promise<MapData>; cols: { types: string[]; label: string }[]; color: Record<string, string>; opens: string[]; also: string; below?: (sel: string | null, m: MapData) => ReactNode }
const OWN: MapLook = { load: () => call('anom.map') as Promise<MapData>, cols: COLS, color: COLOR, opens: ['anomaly'], also: '' }
export function RelationMap({ show, look = OWN }: { show: (i: number | null) => void; look?: MapLook }) {
  const { cols, color } = look
  const [m] = useLoad(look.load, [], 60_000, look.also)
  const [sel, setSel] = useState<string | null>(null)
  const g = useMemo(() => {
    if (!m) return null
    const pos = new Map<string, { x: number; y: number }>()
    const y = new Map<string, number>()
    let h = 0
    cols.forEach((c, i) => {
      // Order each column by where its neighbours already are, so lines cross less.
      const ns = m.nodes.filter((n) => c.types.includes(n.type)).map((n) => {
        const near = m.edges.flatMap((e) => (e.a === n.id ? [y.get(e.b)] : e.b === n.id ? [y.get(e.a)] : [])).filter((v): v is number => v !== undefined)
        return { n, k: near.length ? near.reduce((a, b) => a + b, 0) / near.length : 1e6 }
      }).sort((a, b) => a.k - b.k)
      ns.forEach(({ n }, r) => (pos.set(n.id, { x: i * (W + GAP), y: 30 + r * ROW }), y.set(n.id, r)))
      h = Math.max(h, 30 + ns.length * ROW)
    })
    return { pos, h, w: cols.length * (W + GAP) - GAP }
  }, [m, cols])
  if (!m || !g) return <Empty>Reading…</Empty>
  const near = sel ? new Set([sel, ...m.edges.flatMap((e) => (e.a === sel ? [e.b] : e.b === sel ? [e.a] : []))]) : null
  if (near) for (const e of m.edges) if ([...near].some((x) => x.startsWith('app:') && (e.a === x || e.b === x)) && sel?.startsWith('n:')) (near.add(e.a), near.add(e.b))
  const s = m.nodes.find((n) => n.id === sel)
  return (
    <div data-testid="anom-map">
      <p className="mb-2 text-[12.5px] text-muted">{s ? <>{s.label}: {((n) => `${n} direct ${n === 1 ? 'link' : 'links'}`)(m.edges.filter((e) => e.a === sel || e.b === sel).length)}. {look.opens.includes(s.type) && s.ref && <button className="text-accent underline" onClick={() => show(s.ref)}>Open the investigation</button>} <button className="ml-2 text-muted underline" onClick={() => setSel(null)}>Show everything</button></> : 'Click a box to see what it is connected to. Lines show a recorded link, not a proven cause. Only the busiest apps are drawn.'}</p>
      <div className="overflow-auto rounded border border-white/10 bg-black/20 p-3 scroll-thin">
        <svg width={g.w} height={g.h} style={{ minWidth: g.w }} role="group" aria-label="Relationship map">
          {cols.map((c, i) => <text key={c.label} x={i * (W + GAP)} y={14} fontSize="12" fill="#8fb4c4">{c.label}</text>)}
          {m.edges.map((e) => {
            let [a, b] = [g.pos.get(e.a), g.pos.get(e.b)]
            if (!a || !b) return null
            if (a.x > b.x) [a, b] = [b, a]
            const on = !near || (near.has(e.a) && near.has(e.b))
            const x1 = a.x + W
            return <path key={e.a + e.b} d={`M${x1},${a.y + 14} C${x1 + 30},${a.y + 14} ${b.x - 30},${b.y + 14} ${b.x},${b.y + 14}`} fill="none" stroke={e.a.startsWith('n:') || e.a.startsWith('threat:') || e.a.startsWith('incident:') ? '#ef7d3c' : '#5b9bd5'} strokeOpacity={on ? 0.6 : 0.07} strokeWidth={1.3}><title>{e.why}</title></path>
          })}
          {m.nodes.map((n) => {
            const p = g.pos.get(n.id)
            if (!p) return null
            const c = n.severity ? SEV[n.severity].color : color[n.type]
            return (
              <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={!near || near.has(n.id) ? 1 : 0.25} className="cursor-pointer" tabIndex={0} role="button" aria-label={`${n.type}: ${n.label}`} onClick={() => (n.type === 'anomaly' && sel === n.id ? show(n.ref) : setSel(n.id))} onKeyDown={(e) => e.key === 'Enter' && setSel(n.id)} data-testid={`anom-node-${n.type}`}>
                <title>{n.label}</title>
                <rect width={W} height={28} rx={4} fill="#08141d" stroke={c} strokeOpacity={sel === n.id ? 1 : 0.55} strokeWidth={sel === n.id ? 2 : 1} />
                <circle cx={12} cy={14} r={3.5} fill={c} />
                <text x={22} y={18} fontSize="12" fill="#d5f5ff">{n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label}</text>
              </g>
            )
          })}
        </svg>
      </div>
      {look.below?.(sel, m)}
    </div>
  )
}
