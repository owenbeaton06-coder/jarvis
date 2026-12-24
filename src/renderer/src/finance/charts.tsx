// Finance charts (SVG): one shared line chart with a crosshair readout and a table view, and a
// horizontal bar list. Series colours are the validated reference palette's first three dark slots
// (checked against the JARVIS panel surface); text always uses text inks, never series colours.
import { useMemo, useRef, useState } from 'react'

export const SERIES = ['#338ced', '#e76624', '#00a888'] as const

export interface Series {
  id: string
  label: string
  color: string
  points: { x: number; y: number }[]
}

export function LineChart({ series, height = 220, formatX, formatY, title, zeroBase = true }: { series: Series[]; height?: number; formatX: (x: number) => string; formatY: (y: number) => string; title: string; /** Amounts start at zero; a price line fits its own range. */ zeroBase?: boolean }) {
  const box = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const W = 640
  const H = height
  const pad = { l: 64, r: series.length > 1 ? 96 : 16, t: 12, b: 26 }
  const all = series.flatMap((s) => s.points)
  const xs = all.map((p) => p.x)
  const ys = all.map((p) => p.y)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const lo = Math.min(...ys)
  const hi = Math.max(...ys)
  const padY = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1
  const yMin = zeroBase ? Math.min(0, ...ys) : lo - padY
  const yMax = zeroBase ? Math.max(...ys, 1) : hi + padY
  const sx = (x: number) => pad.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - pad.l - pad.r)
  const sy = (y: number) => H - pad.b - ((y - yMin) / Math.max(1e-9, yMax - yMin)) * (H - pad.t - pad.b)
  const ticks = useMemo(() => [0, 0.25, 0.5, 0.75, 1].map((k) => yMin + k * (yMax - yMin)), [yMin, yMax])
  const xValues = [...new Set(xs)].sort((a, b) => a - b)
  if (!all.length) return null
  // End labels: keep at least one line of space between them so close lines stay readable.
  const labelY = new Map<string, number>()
  if (series.length > 1) {
    const ends = series.filter((s) => s.points.length).map((s) => ({ id: s.id, y: sy(s.points[s.points.length - 1].y) + 4 })).sort((a, b) => a.y - b.y)
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 12)
    const over = (ends[ends.length - 1]?.y ?? 0) - (H - pad.b + 4)
    if (over > 0) for (let i = ends.length - 1, max = H - pad.b + 4; i >= 0; i--, max -= 12) ends[i].y = Math.min(ends[i].y, max)
    for (const e of ends) labelY.set(e.id, e.y)
  }
  const near = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    const x = x0 + (((clientX - r.left) / r.width) * W - pad.l) / ((W - pad.l - pad.r) / Math.max(1, x1 - x0))
    return xValues.reduce((b, v) => (Math.abs(v - x) < Math.abs(b - x) ? v : b), xValues[0])
  }
  return (
    <figure className="m-0">
      <div className="mb-1 flex items-center gap-3">
        <figcaption className="text-[12.5px] text-muted">{title}</figcaption>
        {series.length > 1 && (
          <div className="flex gap-3 text-[12px] text-ink/85" aria-label="Legend">
            {series.map((s) => (
              <span key={s.id} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 rounded" style={{ background: s.color }} />
                {s.label}
              </span>
            ))}
          </div>
        )}
        <button className="ml-auto text-[11.5px] text-muted hover:text-accent" onClick={() => setTable(!table)}>
          {table ? 'Chart' : 'Table'}
        </button>
      </div>
      {table ? (
        <div className="max-h-[260px] overflow-auto scroll-thin">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-muted">
                <th className="py-1 font-normal">{''}</th>
                {series.map((s) => (
                  <th key={s.id} className="py-1 text-right font-normal">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {xValues.map((x) => (
                <tr key={x} className="border-t border-white/5">
                  <td className="py-0.5 text-muted">{formatX(x)}</td>
                  {series.map((s) => (
                    <td key={s.id} className="data py-0.5 text-right">
                      {formatY(s.points.find((p) => p.x === x)?.y ?? NaN)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg ref={box} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title} onPointerMove={(e) => setHover(near(e.clientX))} onPointerLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} stroke="rgba(213,245,255,0.07)" />
                <text x={pad.l - 6} y={sy(t) + 4} textAnchor="end" fontSize="10.5" fill="#6f97a6">
                  {formatY(t)}
                </text>
              </g>
            ))}
            {[xValues[0], xValues[Math.floor(xValues.length / 2)], xValues[xValues.length - 1]].map((x, i) => (
              <text key={i} x={sx(x)} y={H - 8} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} fontSize="10.5" fill="#6f97a6">
                {formatX(x)}
              </text>
            ))}
            {series.map((s) => (
              <g key={s.id}>
                <path d={s.points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {series.length > 1 && (
                  <text x={sx(s.points[s.points.length - 1].x) + 6} y={labelY.get(s.id)} fontSize="11" fill="#d5f5ff">
                    {s.label}
                  </text>
                )}
              </g>
            ))}
            {hover !== null && (
              <g>
                <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={H - pad.b} stroke="rgba(213,245,255,0.35)" />
                {series.map((s) => {
                  const p = s.points.find((q) => q.x === hover)
                  return p ? <circle key={s.id} cx={sx(p.x)} cy={sy(p.y)} r={4.5} fill={s.color} stroke="#06121c" strokeWidth={2} /> : null
                })}
              </g>
            )}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute top-1 rounded-sm border border-white/10 bg-black/85 px-2 py-1 text-[12px]" style={{ left: `${Math.min(78, (sx(hover) / W) * 100)}%` }}>
              <div className="text-muted">{formatX(hover)}</div>
              {series.map((s) => {
                const p = s.points.find((q) => q.x === hover)
                return p ? (
                  <div key={s.id} className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
                    <b className="data font-normal text-ink">{formatY(p.y)}</b>
                    {series.length > 1 && <span className="text-muted">{s.label}</span>}
                  </div>
                ) : null
              })}
            </div>
          )}
        </div>
      )}
    </figure>
  )
}

/** Magnitudes by category: one hue, values as text labels, largest first. */
export function BarList({ rows, format }: { rows: { label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[120px_1fr_90px] items-center gap-2 text-[12.5px]" title={`${r.label}: ${format(r.value)}`}>
          <span className="truncate text-ink/90">{r.label}</span>
          <span className="h-2 rounded-sm bg-white/[0.04]">
            <span className="block h-2 rounded-r" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: SERIES[0] }} />
          </span>
          <span className="data text-right text-ink/85">{format(r.value)}</span>
        </div>
      ))}
    </div>
  )
}
