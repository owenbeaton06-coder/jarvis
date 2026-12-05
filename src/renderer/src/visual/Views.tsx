// The center of the workspace: picks the renderer for a document and keeps it in sync with the shared
// state. 3D and graph engines are created once per document and disposed when it changes or closes.
import { useEffect, useMemo, useRef, useState } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import type { VisualDoc, VisualState } from '@shared/visual/doc'
import { ThreeStage, webglAvailable, type Model3D } from './stage'
import { Graph2D } from './graph2d'
import { blackHoleModel } from './models/blackHole'
import { neutronStarModel } from './models/neutronStar'
import { solarSystemModel } from './models/solarSystem'
import { sceneModel } from './models/scene'
import { globeModel } from './models/globe'

/** Engine handle the workspace uses for playback and live readouts. */
export interface EngineHandle {
  time(): number
  restart(): void
  live(): { label: string; value: string }[]
}

function buildModel(doc: VisualDoc, state: VisualState): Model3D | null {
  if (doc.template === 'black-hole') return blackHoleModel(state)
  if (doc.template === 'neutron-star') return neutronStarModel(state)
  if (doc.template === 'solar-system') return solarSystemModel(state)
  if (doc.spec?.format === 'scene') return sceneModel(doc.spec, state)
  if (doc.spec?.format === 'globe') return globeModel(doc.spec, state)
  return null
}

declare global {
  interface Window {
    __visualStats?: { frames: number; totalMs: number; worstMs: number }
  }
}

export function ThreeView({ doc, state, onPick, onEngine }: { doc: VisualDoc; state: VisualState; onPick: (id: string | null) => void; onEngine: (e: EngineHandle | null) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<ThreeStage | null>(null)
  const prev = useRef<VisualState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pick = useRef(onPick)
  pick.current = onPick

  useEffect(() => {
    if (!webglAvailable()) return setError('3D needs WebGL, which is not available on this Mac or GPU. The explanation, equations and values still work.')
    try {
      const s = new ThreeStage(host.current!)
      s.onPick = (id) => pick.current(id)
      const m = buildModel(doc, state)
      if (!m) throw new Error('No 3D model for this visualization.')
      s.setModel(m, state, new Map(doc.components.map((c) => [c.id, c.label])))
      s.sync(state, null)
      stage.current = s
      prev.current = state
      window.__visualStats = s.stats
      onEngine({ time: () => s.time, restart: () => s.restartTime(), live: () => s.live() })
      return () => {
        onEngine(null)
        s.dispose()
        stage.current = null
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [doc])

  useEffect(() => {
    stage.current?.sync(state, prev.current)
    prev.current = state
  }, [state])

  return (
    <div ref={host} className="relative h-full w-full overflow-hidden">
      {error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] text-amber">{error}</div>}
    </div>
  )
}

export function GraphView({ doc, state, onPick, onEngine }: { doc: VisualDoc; state: VisualState; onPick: (id: string | null) => void; onEngine: (e: EngineHandle | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const g = useRef<Graph2D | null>(null)
  const prev = useRef<VisualState | null>(null)
  const pick = useRef(onPick)
  pick.current = onPick
  useEffect(() => {
    const gr = new Graph2D(canvas.current!, doc, state)
    gr.onPick = (id) => pick.current(id)
    g.current = gr
    prev.current = state
    onEngine({ time: () => gr.time, restart: () => gr.restartTime(), live: () => [] })
    return () => {
      onEngine(null)
      gr.dispose()
    }
  }, [doc])
  useEffect(() => {
    g.current?.setState(state, prev.current)
    prev.current = state
  }, [state])
  return (
    <div className="relative h-full w-full">
      <canvas ref={canvas} className="absolute inset-0 cursor-crosshair" />
    </div>
  )
}

export function Equation({ latex, block = true }: { latex: string; block?: boolean }) {
  // KaTeX renders LaTeX to markup without executing anything (trust: false, no macros from input).
  const html = useMemo(() => katex.renderToString(latex, { displayMode: block, throwOnError: false, trust: false, strict: 'ignore', output: 'html' }), [latex, block])
  return <span className="katex-host" dangerouslySetInnerHTML={{ __html: html }} />
}

export function TimelineView({ doc, state, onPick }: { doc: VisualDoc; state: VisualState; onPick: (id: string | null) => void }) {
  if (doc.spec?.format !== 'timeline') return null
  const ev = [...doc.spec.events].sort((a, b) => a.year - b.year)
  const lo = ev[0].year
  const hi = ev[ev.length - 1].year
  // Deep time (millions of years) reads better on a logarithmic "years before the latest event" scale.
  const deep = hi - lo > 20000
  const pos = (y: number) => (hi === lo ? 50 : deep ? 100 - (Math.log10(hi - y + 1) / Math.log10(hi - lo + 1)) * 100 : ((y - lo) / (hi - lo)) * 100)
  const fmtYear = (y: number) => (Math.abs(y) >= 1e6 ? `${(y / 1e6).toFixed(Math.abs(y) >= 1e9 ? 0 : 1)} Myr` : y < 0 ? `${-y} BCE` : String(y))
  return (
    <div className="flex h-full flex-col justify-center overflow-x-auto px-8 scroll-thin">
      <div className="relative mx-4 h-64 min-w-[700px]">
        <div className="absolute top-1/2 right-0 left-0 h-px bg-[rgba(var(--accent-rgb),0.5)]" />
        {ev.map((e, i) => {
          const lit = state.selected === e.id || state.highlighted.includes(e.id)
          if (state.hidden.includes(e.id)) return null
          return (
            <button key={e.id} onClick={() => onPick(e.id)} className="absolute -translate-x-1/2 text-center" style={{ left: `${pos(e.year)}%`, top: i % 2 ? '54%' : 'auto', bottom: i % 2 ? 'auto' : '54%' }}>
              <div className={`mx-auto mb-1 h-3 w-3 rotate-45 ${lit ? 'bg-accent shadow-[0_0_10px_var(--accent)]' : 'bg-amber'}`} />
              <div className={`w-36 text-[12px] leading-tight ${lit ? 'text-accent' : 'text-ink'}`}>{state.labels ? e.label : ''}</div>
              <div className="data text-[10.5px] text-muted">{e.date || fmtYear(e.year)}</div>
            </button>
          )
        })}
      </div>
      {deep && <div className="mt-2 text-center text-[11px] text-faint">Logarithmic scale (years before the latest event)</div>}
    </div>
  )
}

export function FlowchartView({ doc, state, onPick }: { doc: VisualDoc; state: VisualState; onPick: (id: string | null) => void }) {
  if (doc.spec?.format !== 'flowchart') return null
  const { nodes, edges } = doc.spec
  // Layered layout: each node one level below its deepest parent (cycles are broken by visit order).
  const level = new Map<string, number>()
  const incoming = new Map(nodes.map((n) => [n.id, edges.filter((e) => e.to === n.id).map((e) => e.from)]))
  const visit = (id: string, stack: Set<string>): number => {
    if (level.has(id)) return level.get(id)!
    if (stack.has(id)) return 0
    stack.add(id)
    const l = Math.max(-1, ...(incoming.get(id) ?? []).map((p) => visit(p, stack))) + 1
    level.set(id, l)
    return l
  }
  nodes.forEach((n) => visit(n.id, new Set()))
  const rows = new Map<number, string[]>()
  for (const n of nodes) rows.set(level.get(n.id)!, [...(rows.get(level.get(n.id)!) ?? []), n.id])
  const W = 180
  const H = 56
  const GX = 40
  const GY = 70
  const maxRow = Math.max(...[...rows.values()].map((r) => r.length))
  const width = maxRow * (W + GX) + GX
  const at = new Map<string, { x: number; y: number }>()
  for (const [l, ids] of rows) ids.forEach((id, i) => at.set(id, { x: (width - ids.length * (W + GX) + GX) / 2 + i * (W + GX), y: 20 + l * (H + GY) }))
  const height = 40 + (Math.max(...rows.keys()) + 1) * (H + GY)
  return (
    <div className="h-full overflow-auto scroll-thin">
      <svg width={width} height={height} className="mx-auto block">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="rgba(63,230,255,0.7)" />
          </marker>
        </defs>
        {edges.map((e, i) => {
          const a = at.get(e.from)!
          const b = at.get(e.to)!
          const x1 = a.x + W / 2
          const y1 = a.y + H
          const x2 = b.x + W / 2
          const y2 = b.y
          const back = y2 <= y1
          const d = back ? `M${a.x + W},${a.y + H / 2} C${a.x + W + 60},${a.y + H / 2} ${b.x + W + 60},${b.y + H / 2} ${b.x + W},${b.y + H / 2}` : `M${x1},${y1} C${x1},${y1 + 35} ${x2},${y2 - 35} ${x2},${y2}`
          return (
            <g key={i}>
              <path d={d} fill="none" stroke="rgba(63,230,255,0.5)" strokeWidth={1.5} markerEnd="url(#arr)" />
              {e.label && (
                <text x={(x1 + x2) / 2 + 6} y={(y1 + y2) / 2} fill="#ffd27a" fontSize="12">
                  {e.label}
                </text>
              )}
            </g>
          )
        })}
        {nodes.map((n) => {
          const p = at.get(n.id)!
          const lit = state.selected === n.id || state.highlighted.includes(n.id)
          if (state.hidden.includes(n.id)) return null
          const stroke = lit ? '#3fe6ff' : n.kind === 'decision' ? '#ffd27a' : n.kind === 'start' || n.kind === 'end' ? '#4dffb8' : 'rgba(63,230,255,0.45)'
          return (
            <g key={n.id} onClick={() => onPick(n.id)} className="cursor-pointer">
              {n.kind === 'decision' ? (
                <polygon points={`${p.x + W / 2},${p.y} ${p.x + W},${p.y + H / 2} ${p.x + W / 2},${p.y + H} ${p.x},${p.y + H / 2}`} fill="rgba(10,30,44,0.85)" stroke={stroke} strokeWidth={lit ? 2.5 : 1.5} />
              ) : (
                <rect x={p.x} y={p.y} width={W} height={H} rx={n.kind === 'start' || n.kind === 'end' ? H / 2 : 6} fill="rgba(10,30,44,0.85)" stroke={stroke} strokeWidth={lit ? 2.5 : 1.5} />
              )}
              <text x={p.x + W / 2} y={p.y + H / 2 + 4} textAnchor="middle" fill="#d5f5ff" fontSize="13">
                {n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function TableView({ doc }: { doc: VisualDoc }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  if (doc.spec?.format !== 'table') return null
  const { columns, rows } = doc.spec
  const sorted = sort ? [...rows].sort((a, b) => (a[sort.col] > b[sort.col] ? 1 : a[sort.col] < b[sort.col] ? -1 : 0) * sort.dir) : rows
  return (
    <div className="h-full overflow-auto p-4 scroll-thin">
      <table className="w-full border-collapse text-[13.5px]">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} className="cursor-pointer border-b border-[rgba(var(--accent-rgb),0.3)] px-3 py-2 text-left font-display text-[10.5px] tracking-[0.14em] text-accent uppercase" onClick={() => setSort({ col: i, dir: sort?.col === i && sort.dir === 1 ? -1 : 1 })}>
                {c} {sort?.col === i ? (sort.dir === 1 ? '▲' : '▼') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={i} className="hover:bg-white/[0.03]">
              {r.map((v, j) => (
                <td key={j} className={`border-b border-white/5 px-3 py-1.5 ${typeof v === 'number' ? 'data text-right' : ''}`}>
                  {typeof v === 'number' ? v.toLocaleString('en-CA') : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
