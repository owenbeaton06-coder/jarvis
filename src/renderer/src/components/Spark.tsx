// Lightweight SVG history chart (area + line), scaled to its container width.
export function Spark(props: { values: number[]; max?: number; height?: number; color?: string; label?: string }) {
  const h = props.height ?? 34
  const vals = props.values.length ? props.values : [0]
  const max = props.max ?? Math.max(1, ...vals) * 1.15
  const n = Math.max(2, vals.length)
  const pts = vals.map((v, i) => [(i / (n - 1)) * 100, h - (Math.min(v, max) / max) * (h - 2) - 1] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  const area = `${line} L${pts.at(-1)![0]},${h} L0,${h} Z`
  const color = props.color ?? 'var(--accent)'
  const id = `g${Math.random().toString(36).slice(2, 8)}`
  return (
    <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="block w-full" style={{ height: h }} aria-label={props.label}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2="100" y1={h * f} y2={h * f} stroke="rgba(var(--accent-rgb),0.07)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}
