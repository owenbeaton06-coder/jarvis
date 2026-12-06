// 2D floor plan, drawn from the same model as the 3D scene (so dimensions always agree): rooms with
// names, dimensions and areas, walls with door and window openings, furniture footprints, stairs, a scale
// bar, a measuring tool and room drawing (floor-plan-based creation). Conceptual, not construction-ready.
import { useMemo, useRef, useState } from 'react'
import { OBJECT } from '@shared/design/catalog'
import { roomArea, walls, type DesignDoc } from '@shared/design/model'

export type PlanTool = 'select' | 'measure' | 'draw'
export function Plan2D({ doc, floor, selection, tool, onSelect, onDrawRoom, onMoveRoom, svgRef }: { doc: DesignDoc; floor: number; selection: string[]; tool: PlanTool; onSelect: (id: string | null, add: boolean) => void; onDrawRoom: (r: { x: number; z: number; w: number; d: number }) => void; onMoveRoom: (id: string, x: number, z: number) => void; svgRef?: React.RefObject<SVGSVGElement | null> }) {
  const f = doc.floors[floor]
  const ws = useMemo(() => walls(doc, floor), [doc, floor])
  const [drag, setDrag] = useState<{ x0: number; z0: number; x1: number; z1: number } | null>(null)
  const [measure, setMeasure] = useState<{ a: [number, number]; b: [number, number] | null } | null>(null)
  const [moving, setMoving] = useState<{ id: string; dx: number; dz: number; x: number; z: number } | null>(null)
  const local = useRef<SVGSVGElement>(null)
  const ref = svgRef ?? local
  const rs = f?.rooms ?? []
  const objs = doc.objects.filter((o) => o.floor === floor)
  const xs = [...rs.flatMap((r) => [r.x, r.x + r.w]), ...objs.map((o) => o.x), 0]
  const zs = [...rs.flatMap((r) => [r.z, r.z + r.d]), ...objs.map((o) => o.z), 0]
  const pad = 3
  const minX = Math.min(...xs) - pad
  const minZ = Math.min(...zs) - pad
  const W = Math.max(...xs) + pad - minX
  const D = Math.max(...zs) + pad - minZ
  const snap = (v: number) => Math.round(v * 10) / 10
  const toWorld = (e: React.PointerEvent): [number, number] => {
    const svg = ref.current!
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse())
    return [snap(p.x), snap(p.y)]
  }
  const down = (e: React.PointerEvent) => {
    const [x, z] = toWorld(e)
    if (tool === 'draw') setDrag({ x0: x, z0: z, x1: x, z1: z })
    if (tool === 'measure') setMeasure((m) => (!m || m.b ? { a: [x, z], b: null } : { ...m, b: [x, z] }))
  }
  const move = (e: React.PointerEvent) => {
    const [x, z] = toWorld(e)
    if (drag) setDrag({ ...drag, x1: x, z1: z })
    if (moving) setMoving({ ...moving, x: snap(x - moving.dx), z: snap(z - moving.dz) })
  }
  const up = () => {
    if (drag) {
      const r = { x: Math.min(drag.x0, drag.x1), z: Math.min(drag.z0, drag.z1), w: Math.abs(drag.x1 - drag.x0), d: Math.abs(drag.z1 - drag.z0) }
      if (r.w >= 1 && r.d >= 1) onDrawRoom(r)
      setDrag(null)
    }
    if (moving) {
      onMoveRoom(moving.id, moving.x, moving.z)
      setMoving(null)
    }
  }
  const fmt = (v: number) => `${v.toFixed(2)} m`
  return (
    <svg ref={ref} viewBox={`${minX} ${minZ} ${W} ${D}`} className="h-full w-full select-none" style={{ background: '#0b1219', cursor: tool === 'select' ? 'default' : 'crosshair' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} role="img" aria-label={`Floor plan of ${f?.name ?? 'floor'}`}>
      <defs>
        <pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#17232e" strokeWidth="0.02" />
        </pattern>
      </defs>
      <rect x={minX} y={minZ} width={W} height={D} fill="url(#grid)" />
      {rs.map((r) => {
        const sel = selection.includes(r.id)
        const mv = moving?.id === r.id ? moving : null
        const x = mv ? mv.x : r.x
        const z = mv ? mv.z : r.z
        return (
          <g key={r.id} onPointerDown={(e) => {
            if (tool !== 'select') return
            e.stopPropagation()
            onSelect(r.id, e.shiftKey || e.metaKey)
            const [px, pz] = toWorld(e)
            setMoving({ id: r.id, dx: px - r.x, dz: pz - r.z, x: r.x, z: r.z })
          }} style={{ cursor: tool === 'select' ? 'move' : undefined }}>
            <rect x={x} y={z} width={r.w} height={r.d} fill={sel ? 'rgba(56,225,255,0.16)' : r.type === 'hallway' ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)'} stroke={sel ? '#38e1ff' : 'none'} strokeWidth={0.06} />
            <text x={x + r.w / 2} y={z + r.d / 2 - 0.25} fontSize={Math.min(0.55, r.w / 8)} fill="#dbe7f0" textAnchor="middle">{r.name}</text>
            <text x={x + r.w / 2} y={z + r.d / 2 + 0.35} fontSize={Math.min(0.38, r.w / 10)} fill="#7d93a6" textAnchor="middle">{r.w.toFixed(2)} × {r.d.toFixed(2)} m · {roomArea(r).toFixed(1)} m²</text>
          </g>
        )
      })}
      {!moving &&
        ws.map((w, i) => {
          const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1)
          const ux = (w.x2 - w.x1) / len
          const uz = (w.z2 - w.z1) / len
          const holes = [...w.holes].sort((a, b) => a.at - b.at)
          const segs: [number, number][] = []
          let cur = 0
          for (const h of holes) {
            segs.push([cur, h.at - h.width / 2])
            cur = h.at + h.width / 2
          }
          segs.push([cur, len])
          return (
            <g key={i}>
              {segs.filter(([a, b]) => b > a).map(([a, b], k) => <line key={k} x1={w.x1 + ux * a} y1={w.z1 + uz * a} x2={w.x1 + ux * b} y2={w.z1 + uz * b} stroke="#e6eef5" strokeWidth={w.exterior ? 0.25 : 0.12} strokeLinecap="square" />)}
              {holes.map((h, k) => {
                const ax = w.x1 + ux * (h.at - h.width / 2)
                const az = w.z1 + uz * (h.at - h.width / 2)
                const bx = w.x1 + ux * (h.at + h.width / 2)
                const bz = w.z1 + uz * (h.at + h.width / 2)
                if (h.kind === 'window') return <line key={k} x1={ax} y1={az} x2={bx} y2={bz} stroke="#5ab0ff" strokeWidth={0.1} />
                if (h.kind === 'garage_door') return <line key={k} x1={ax} y1={az} x2={bx} y2={bz} stroke="#ffd24d" strokeWidth={0.08} strokeDasharray="0.2 0.12" />
                // Door swing arc
                const r = h.width
                const nx = -uz
                const nz = ux
                return <path key={k} d={`M ${ax} ${az} L ${ax + nx * r} ${az + nz * r} A ${r} ${r} 0 0 1 ${bx} ${bz}`} fill="none" stroke="#9fb3c2" strokeWidth={0.04} />
              })}
            </g>
          )
        })}
      {f?.stairs.map((s) => (
        <g key={s.id}>
          <rect x={s.x} y={s.z} width={s.w} height={s.d} fill="none" stroke="#9fb3c2" strokeWidth={0.04} />
          {Array.from({ length: 12 }, (_, k) => <line key={k} x1={s.x} x2={s.x + s.w} y1={s.z + ((k + 1) * s.d) / 13} y2={s.z + ((k + 1) * s.d) / 13} stroke="#9fb3c2" strokeWidth={0.02} />)}
        </g>
      ))}
      {!moving &&
        objs.map((o) => {
          const def = OBJECT[o.catalog]
          const sel = selection.includes(o.id)
          return (
            <g key={o.id} transform={`translate(${o.x} ${o.z}) rotate(${(-o.rotY * 180) / Math.PI})`} onPointerDown={(e) => tool === 'select' && (e.stopPropagation(), onSelect(o.id, e.shiftKey || e.metaKey))} style={{ cursor: 'pointer' }}>
              <rect x={-o.w / 2} y={-o.d / 2} width={o.w} height={o.d} fill={def?.category === 'Outdoor' ? 'rgba(93,138,63,0.25)' : 'rgba(197,140,255,0.14)'} stroke={sel ? '#38e1ff' : '#8a7bb0'} strokeWidth={sel ? 0.06 : 0.02} />
              {o.w > 0.9 && o.d > 0.5 && <text y={0.1} fontSize={Math.min(0.28, o.w / 7)} fill="#b7a8dc" textAnchor="middle">{o.name}</text>}
            </g>
          )
        })}
      {drag && (
        <g>
          <rect x={Math.min(drag.x0, drag.x1)} y={Math.min(drag.z0, drag.z1)} width={Math.abs(drag.x1 - drag.x0)} height={Math.abs(drag.z1 - drag.z0)} fill="rgba(56,225,255,0.12)" stroke="#38e1ff" strokeWidth={0.05} strokeDasharray="0.2 0.1" />
          <text x={(drag.x0 + drag.x1) / 2} y={(drag.z0 + drag.z1) / 2} fontSize={0.45} fill="#38e1ff" textAnchor="middle">{fmt(Math.abs(drag.x1 - drag.x0))} × {fmt(Math.abs(drag.z1 - drag.z0))}</text>
        </g>
      )}
      {measure && (
        <g>
          <circle cx={measure.a[0]} cy={measure.a[1]} r={0.1} fill="#ffd24d" />
          {measure.b && (
            <>
              <line x1={measure.a[0]} y1={measure.a[1]} x2={measure.b[0]} y2={measure.b[1]} stroke="#ffd24d" strokeWidth={0.05} />
              <circle cx={measure.b[0]} cy={measure.b[1]} r={0.1} fill="#ffd24d" />
              <text x={(measure.a[0] + measure.b[0]) / 2} y={(measure.a[1] + measure.b[1]) / 2 - 0.2} fontSize={0.45} fill="#ffd24d" textAnchor="middle">{fmt(Math.hypot(measure.b[0] - measure.a[0], measure.b[1] - measure.a[1]))}</text>
            </>
          )}
        </g>
      )}
      {/* Scale bar (5 m) and north arrow */}
      <g transform={`translate(${minX + 1} ${minZ + D - 1})`}>
        <rect x={0} y={-0.12} width={5} height={0.12} fill="#e6eef5" />
        <rect x={0} y={-0.12} width={1} height={0.12} fill="#0b1219" />
        <rect x={2} y={-0.12} width={1} height={0.12} fill="#0b1219" />
        <text x={2.5} y={-0.3} fontSize={0.35} fill="#9fb3c2" textAnchor="middle">5 m</text>
      </g>
      <g transform={`translate(${minX + W - 1.2} ${minZ + 1.4})`}>
        <path d="M 0 -0.8 L 0.3 0.2 L 0 0 L -0.3 0.2 Z" fill="#e6eef5" />
        <text y={0.65} fontSize={0.38} fill="#9fb3c2" textAnchor="middle">N</text>
      </g>
    </svg>
  )
}
