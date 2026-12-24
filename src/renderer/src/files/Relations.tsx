// How files relate. Every line has a reason, shown when you point at it and listed below the map.
import { useMemo, useState } from 'react'
import { LINK_LABEL, type LinkKind } from '@shared/fileintel'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { Picker } from './DocIntel'
import type { Go } from './FileCentre'
import { Chip, run, TYPE, TypeIcon, useFiles } from './ui'

const COLOR: Record<LinkKind, string> = { version: '#e0a83a', copy: '#ef7d3c', subject: '#4fc3d9', people: '#b48ae0', data: '#46b58a', project: '#5b9bd5', mention: '#e07aa8' }
const W = 1000, H = 440

export function Relations({ focus, setFocus, go }: { focus: number | null; setFocus: (id: number | null) => void; go: Go }) {
  const [hide, setHide] = useState<LinkKind[]>([])
  const [over, setOver] = useState<number | null>(null)
  const [d] = useFiles(() => call('fi.map', focus ?? undefined), [focus])
  const links = useMemo(() => d?.links.filter((l) => !hide.includes(l.kind)) ?? [], [d, hide])
  const files = useMemo(() => new Map(d?.files.map((f) => [f.id, f])), [d])
  const pos = useMemo(() => layout([...new Set([...(focus ? [focus] : []), ...links.flatMap((l) => [l.a, l.b])])], links, focus), [links, focus])
  if (!d) return <Empty>Loading…</Empty>
  // Several reasons for the same two files are drawn side by side.
  const lane = new Map<string, number>()
  const near = new Set(over ? links.filter((l) => l.a === over || l.b === over).flatMap((l) => [l.a, l.b]) : [])
  const name = (id: number) => files.get(id)?.name ?? ''
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="w-72"><Picker label="Show one file’s relationships" onPick={(f) => setFocus(f.id)} /></div>
        {focus && <button className="hud-btn !py-0.5 text-[12px]" onClick={() => setFocus(null)}>Show all</button>}
        {(Object.keys(LINK_LABEL) as LinkKind[]).filter((k) => d.links.some((l) => l.kind === k)).map((k) => <Chip key={k} on={!hide.includes(k)} onClick={() => setHide((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))}><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: COLOR[k] }} />{LINK_LABEL[k]}</Chip>)}
        <button className="hud-btn ml-auto !py-0.5 text-[12px]" onClick={() => void run(call('kg.syncNow')).then(() => useStore.setState({ centerView: 'knowledge', workspace: null, financeOverlay: false }))} data-testid="fi-kg">Open in Knowledge Graph</button>
      </div>
      {links.length ? (
        <>
          <Panel title={focus ? name(focus) : 'Strongest relationships'} right={`${pos.size} files, ${links.length} links`} testid="fi-map">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="group" aria-label="Map of related files">
              {links.map((l) => { const a = pos.get(l.a)!, b = pos.get(l.b)!; const pk = `${l.a}-${l.b}`; const n = lane.get(pk) ?? 0; lane.set(pk, n + 1); const d2 = Math.hypot(b.x - a.x, b.y - a.y) || 1; const o = (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 4; const ox = (-(b.y - a.y) / d2) * o, oy = ((b.x - a.x) / d2) * o; return <line key={`${l.a}-${l.b}-${l.kind}`} x1={a.x + ox} y1={a.y + oy} x2={b.x + ox} y2={b.y + oy} stroke={COLOR[l.kind]} strokeWidth={1 + l.strength * 1.5} opacity={over ? (l.a === over || l.b === over ? 0.95 : 0.08) : 0.5}><title>{`${LINK_LABEL[l.kind]}: ${name(l.a)} and ${name(l.b)}. ${l.why}.`}</title></line> })}
              {[...pos].map(([id, p]) => { const f = files.get(id); if (!f) return null; const dim = over && !near.has(id) && over !== id; const show = pos.size <= 26 || over === id || near.has(id); return (
                <g key={id} opacity={dim ? 0.25 : 1} className="cursor-pointer" tabIndex={0} role="button" aria-label={f.name} onMouseEnter={() => setOver(id)} onMouseLeave={() => setOver(null)} onFocus={() => setOver(id)} onBlur={() => setOver(null)} onClick={() => setFocus(id)} onKeyDown={(e) => e.key === 'Enter' && setFocus(id)}>
                  <circle cx={p.x} cy={p.y} r="13" fill="transparent" />
                  <circle cx={p.x} cy={p.y} r={id === focus ? 9 : 6} fill={TYPE[f.type].color} stroke="#04121a" strokeWidth="2" />
                  <title>{f.path}</title>
                  {show && <text x={p.x} y={p.y + (id === focus ? 24 : 20)} textAnchor="middle" fontSize="11" fill="#bfe3ee" stroke="#04121a" strokeWidth="3" paintOrder="stroke">{f.name.length > 26 ? `${f.name.slice(0, 24)}…` : f.name}</text>}
                </g>) })}
            </svg>
          </Panel>
          <Panel title="Why they are linked" testid="fi-links">
            <div className="max-h-[300px] overflow-y-auto scroll-thin">{links.map((l) => <div key={`${l.a}-${l.b}-${l.kind}`} className="border-t border-white/5 py-1 text-[12.5px]"><p className="flex flex-wrap items-center gap-1 text-ink">{[l.a, l.b].map((id, i) => <span key={id} className="flex items-center gap-1">{i > 0 && <span className="text-muted">and</span>}{files.get(id) && <TypeIcon t={files.get(id)!.type} size={12} />}<button className="hover:text-accent" onClick={() => go.doc(id)}>{name(id)}</button></span>)}</p><p className="text-muted"><span style={{ color: COLOR[l.kind] }}>{LINK_LABEL[l.kind]}.</span> {l.why}.</p></div>)}</div>
          </Panel>
        </>
      ) : <Empty>{focus ? 'No relationships were found for this file.' : 'No relationships yet. They appear once a few documents have been read.'}</Empty>}
    </div>
  )
}

/** A small spring layout, the same every time for the same files. */
function layout(ids: number[], links: { a: number; b: number; strength: number }[], focus: number | null): Map<number, { x: number; y: number }> {
  const p = ids.map((id, i) => ({ id, x: W / 2 + Math.cos(i * 2.4) * (30 + 16 * Math.sqrt(i) * 3), y: H / 2 + Math.sin(i * 2.4) * (20 + 9 * Math.sqrt(i) * 3) }))
  const at = new Map(p.map((n, i) => [n.id, i]))
  const k = Math.min(110, Math.sqrt((W * H) / Math.max(1, ids.length)) * 0.6)
  for (let s = 0; s < 260; s++) {
    const f = p.map(() => ({ x: 0, y: 0 }))
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      const dx = p[i].x - p[j].x || 0.1, dy = p[i].y - p[j].y || 0.1
      const d2 = Math.max(25, dx * dx + dy * dy)
      if (d2 > k * k * 6) continue // far apart already: separate groups must not push each other to the edges
      const r = (k * k) / d2
      f[i].x += dx * r; f[i].y += dy * r; f[j].x -= dx * r; f[j].y -= dy * r
    }
    for (const l of links) {
      const i = at.get(l.a)!, j = at.get(l.b)!
      const dx = p[i].x - p[j].x, dy = p[i].y - p[j].y, d = Math.hypot(dx, dy) || 1, r = (d / k) * (0.4 + l.strength)
      f[i].x -= dx * r * 0.5; f[i].y -= dy * r * 0.5; f[j].x += dx * r * 0.5; f[j].y += dy * r * 0.5
    }
    const t = 14 * (1 - s / 260) + 0.5
    p.forEach((n, i) => {
      if (n.id === focus) { n.x = W / 2; n.y = H / 2; return }
      f[i].x += (W / 2 - n.x) * 0.09; f[i].y += (H / 2 - n.y) * 0.2
      const m = Math.hypot(f[i].x, f[i].y) || 1
      n.x = Math.max(70, Math.min(W - 70, n.x + (f[i].x / m) * Math.min(t, m)))
      n.y = Math.max(20, Math.min(H - 32, n.y + (f[i].y / m) * Math.min(t, m)))
    })
  }
  return new Map(p.map((n) => [n.id, { x: n.x, y: n.y }]))
}
