// Knowledge Graph: projects, tasks, notes, conversations, memories, people and research, joined only
// by explicit evidence. Drag to pan, scroll to zoom, click a node to see and open its connections.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import type { GraphEdge, GraphNode, GraphNodeType } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { WsHeader } from '../components/WsHeader'
import { openRef } from './Workspaces'

const TYPES: { id: GraphNodeType; label: string; color: string }[] = [
  { id: 'project', label: 'Projects', color: '#3fe6ff' },
  { id: 'task', label: 'Tasks', color: '#7cf0b0' },
  { id: 'note', label: 'Notes', color: '#b7a3ff' },
  { id: 'conversation', label: 'Conversations', color: '#6ea0ff' },
  { id: 'memory', label: 'Memories', color: '#ffb547' },
  { id: 'person', label: 'People', color: '#ff7fae' },
  { id: 'research', label: 'Research', color: '#e6f36b' }
]
const COLOR = Object.fromEntries(TYPES.map((t) => [t.id, t.color])) as Record<GraphNodeType, string>
const EDGE_LABEL: Record<GraphEdge['kind'], string> = { belongs: 'belongs to', 'learned-in': 'learned in', from: 'produced in', mentions: 'mentions by name' }

interface Sim extends GraphNode {
  x: number
  y: number
  vx: number
  vy: number
  deg: number
}

export function Graph() {
  const [data, setData] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null)
  const [types, setTypes] = useState<Set<GraphNodeType>>(new Set(['project', 'task', 'note', 'conversation', 'memory', 'person', 'research']))
  const [loose, setLoose] = useState(false)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ x: 0, y: 0, k: 1 })
  const sim = useRef<{ nodes: Sim[]; edges: GraphEdge[]; byId: Map<string, Sim> }>({ nodes: [], edges: [], byId: new Map() })

  useEffect(() => void call('graph.get').then(setData, (e) => toast(errText(e), 'error')), [])

  // Build the visible graph and lay it out (force-directed).
  const visible = useMemo(() => {
    if (!data) return null
    const deg = new Map<string, number>()
    const shownEdges = data.edges.filter((e) => {
      const s = data.nodes.find((n) => n.id === e.source)
      const t = data.nodes.find((n) => n.id === e.target)
      return s && t && types.has(s.type) && types.has(t.type)
    })
    for (const e of shownEdges) for (const id of [e.source, e.target]) deg.set(id, (deg.get(id) ?? 0) + 1)
    const nodes = data.nodes.filter((n) => types.has(n.type) && (loose || deg.has(n.id))).slice(0, 600)
    const ids = new Set(nodes.map((n) => n.id))
    return { nodes, edges: shownEdges.filter((e) => ids.has(e.source) && ids.has(e.target)), deg }
  }, [data, types, loose])

  useEffect(() => {
    if (!visible) return
    const prev = sim.current.byId
    const nodes: Sim[] = visible.nodes.map((n, i) => {
      const p = prev.get(n.id)
      const a = (i / Math.max(1, visible.nodes.length)) * Math.PI * 2
      return { ...n, x: p?.x ?? Math.cos(a) * 260 + Math.random() * 20, y: p?.y ?? Math.sin(a) * 260 + Math.random() * 20, vx: 0, vy: 0, deg: visible.deg.get(n.id) ?? 0 }
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    sim.current = { nodes, edges: visible.edges, byId }
    let alpha = 1
    let raf = 0
    const step = () => {
      const N = nodes.length
      for (let i = 0; i < N; i++) {
        const a = nodes[i]
        for (let j = i + 1; j < N; j++) {
          const b = nodes[j]
          let dx = a.x - b.x
          let dy = a.y - b.y
          let d2 = dx * dx + dy * dy
          if (d2 < 0.01) ((dx = Math.random() - 0.5), (dy = Math.random() - 0.5), (d2 = 0.5))
          if (d2 > 160000) continue
          const f = (900 / d2) * alpha
          a.vx += dx * f
          a.vy += dy * f
          b.vx -= dx * f
          b.vy -= dy * f
        }
      }
      for (const e of visible.edges) {
        const s = byId.get(e.source)!
        const t = byId.get(e.target)!
        const dx = t.x - s.x
        const dy = t.y - s.y
        const d = Math.sqrt(dx * dx + dy * dy) || 1
        const f = ((d - 70) / d) * 0.04 * alpha
        s.vx += dx * f
        s.vy += dy * f
        t.vx -= dx * f
        t.vy -= dy * f
      }
      for (const n of nodes) {
        n.vx -= n.x * 0.004 * alpha
        n.vy -= n.y * 0.004 * alpha
        n.x += (n.vx *= 0.82)
        n.y += (n.vy *= 0.82)
      }
      alpha = Math.max(0.02, alpha * 0.985)
      draw()
      if (alpha > 0.021) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [visible])

  const match = q.trim().toLowerCase()
  const draw = () => {
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    const h = c.clientHeight
    if (c.width !== w * dpr) ((c.width = w * dpr), (c.height = h * dpr))
    const ctx = c.getContext('2d')!
    const { x, y, k } = view.current
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.translate(w / 2 + x, h / 2 + y)
    ctx.scale(k, k)
    const { nodes, edges, byId } = sim.current
    const near = new Set<string>()
    if (sel) for (const e of edges) if (e.source === sel || e.target === sel) (near.add(e.source), near.add(e.target))
    for (const e of edges) {
      const s = byId.get(e.source)!
      const t = byId.get(e.target)!
      const hot = sel && (e.source === sel || e.target === sel)
      ctx.strokeStyle = hot ? 'rgba(63,230,255,0.75)' : e.kind === 'mentions' ? 'rgba(140,180,200,0.12)' : 'rgba(63,230,255,0.18)'
      ctx.setLineDash(e.kind === 'mentions' ? [3, 3] : [])
      ctx.lineWidth = (hot ? 1.6 : 1) / k
      ctx.beginPath()
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(t.x, t.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    for (const n of nodes) {
      const r = (n.type === 'project' ? 9 : 4.5) + Math.min(6, n.deg * 0.6)
      const dim = (sel && !near.has(n.id) && n.id !== sel) || (match && !n.label.toLowerCase().includes(match))
      ctx.globalAlpha = dim ? 0.18 : 1
      ctx.fillStyle = COLOR[n.type]
      ctx.beginPath()
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2)
      ctx.fill()
      if (n.id === sel) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 2 / k
        ctx.stroke()
      }
      if (!dim && (n.type === 'project' || n.id === sel || near.has(n.id) || k > 1.6 || (match && n.label.toLowerCase().includes(match)))) {
        ctx.fillStyle = 'rgba(213,245,255,0.9)'
        ctx.font = `${12 / k}px Rajdhani, sans-serif`
        ctx.fillText(n.label.length > 40 ? n.label.slice(0, 39) + '…' : n.label, n.x + r + 3 / k, n.y + 4 / k)
      }
    }
    ctx.globalAlpha = 1
  }
  useEffect(draw, [sel, match])

  // Pan, zoom and pick.
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const pick = (ev: React.MouseEvent) => {
    const c = canvas.current!
    const rect = c.getBoundingClientRect()
    const { x, y, k } = view.current
    const px = (ev.clientX - rect.left - rect.width / 2 - x) / k
    const py = (ev.clientY - rect.top - rect.height / 2 - y) / k
    let best: Sim | null = null
    let bd = 14 / k
    for (const n of sim.current.nodes) {
      const d = Math.hypot(n.x - px, n.y - py)
      if (d < bd) ((bd = d), (best = n))
    }
    return best
  }
  const selected = sel ? sim.current.byId.get(sel) : null
  const links = selected ? sim.current.edges.filter((e) => e.source === sel || e.target === sel).map((e) => ({ e, other: sim.current.byId.get(e.source === sel ? e.target : e.source)! })) : []

  return (
    <>
      <WsHeader title="Knowledge graph" sub="How your projects, work, conversations and memories connect. Lines come only from evidence: assignment, where something was learned or produced, or an explicit mention (dotted)." />
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] px-5 py-2.5">
        <div className="relative min-w-[180px] flex-1">
          <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Find in the graph…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {TYPES.map((t) => (
          <button key={t.id} onClick={() => setTypes((s) => (s.has(t.id) ? new Set([...s].filter((x) => x !== t.id)) : new Set([...s, t.id])))} className={`flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[12px] ${types.has(t.id) ? 'border-white/20 text-ink' : 'border-white/5 text-faint'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: t.color, opacity: types.has(t.id) ? 1 : 0.3 }} />
            {t.label}
          </button>
        ))}
        <label className="ml-1 flex items-center gap-1 text-[12px] text-muted">
          <input type="checkbox" checked={loose} onChange={(e) => setLoose(e.target.checked)} /> show unconnected
        </label>
      </div>
      <div className="relative min-h-0 flex-1">
        {!data && <Loader2 className="m-6 animate-spin text-accent" />}
        {visible && !visible.nodes.length && <p className="p-6 text-[14px] text-muted">No connections yet. They appear as you assign tasks and notes to projects, and as JARVIS learns things in conversations.</p>}
        <canvas
          ref={canvas}
          className="h-full w-full cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => (drag.current = { x: e.clientX, y: e.clientY, moved: false })}
          onMouseMove={(e) => {
            if (!drag.current) return
            const dx = e.clientX - drag.current.x
            const dy = e.clientY - drag.current.y
            if (Math.abs(dx) + Math.abs(dy) > 2) drag.current.moved = true
            view.current.x += dx
            view.current.y += dy
            drag.current.x = e.clientX
            drag.current.y = e.clientY
            draw()
          }}
          onMouseUp={(e) => {
            if (drag.current && !drag.current.moved) setSel(pick(e)?.id ?? null)
            drag.current = null
          }}
          onMouseLeave={() => (drag.current = null)}
          onWheel={(e) => {
            view.current.k = Math.min(4, Math.max(0.25, view.current.k * (e.deltaY < 0 ? 1.12 : 0.89)))
            draw()
          }}
        />
        {selected && (
          <div className="absolute top-3 right-3 w-[min(340px,90%)] rounded-sm border border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(2,8,14,0.92)] p-3">
            <div className="mb-1 flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR[selected.type] }} />
              <span className="text-[11px] tracking-wider text-muted uppercase">{selected.type}</span>
            </div>
            <div className="mb-1 text-[14.5px] text-ink">{selected.label}</div>
            {selected.detail && <div className="mb-2 line-clamp-4 text-[12.5px] text-muted">{selected.detail}</div>}
            <button className="hud-btn primary mb-2 !py-1 text-[12px]" onClick={() => void openRef(selected.ref)}>
              Open
            </button>
            <div className="max-h-56 space-y-1 overflow-y-auto scroll-thin">
              {links.map(({ e, other }) => (
                <button key={e.source + e.target + e.kind} className="block w-full truncate text-left text-[12.5px] text-ink/85 hover:text-accent" onClick={() => setSel(other.id)}>
                  <span className="text-faint">{e.source === sel ? EDGE_LABEL[e.kind] : `← ${EDGE_LABEL[e.kind]}`} · </span>
                  {other.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
