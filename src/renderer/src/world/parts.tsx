// Shared pieces of the World Simulator: number formats, colour scales, the globe and the map (with animated
// trade arcs), country pickers and sliders.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { geoContains, geoEquirectangular, geoInterpolate, geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo'
import { feature } from 'topojson-client'
import countries50 from 'world-atlas/countries-50m.json'
import isoCountries from 'i18n-iso-countries'
import { Plus, X } from 'lucide-react'
import { CHOKEPOINTS, type CountryMeta } from '@shared/wsim/core'
import { isLite } from '../lib/perf'

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Feature = { type: 'Feature'; id: string; properties: { name: string }; geometry: any }
export const FEATURES: Feature[] = (feature(countries50 as any, (countries50 as any).objects.countries) as any).features
export const iso3Of = (f: Feature) => isoCountries.numericToAlpha3(String(f.id).padStart(3, '0')) ?? null
export const fmt = (v: number | null | undefined, unit = '') => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const s = a >= 1e12 ? `${(v / 1e12).toFixed(2)} T` : a >= 1e9 ? `${(v / 1e9).toFixed(2)} B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)} M` : a >= 1e3 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)
  return unit && !unit.startsWith('%') && unit !== 'US$' ? `${s} ${unit}` : unit === 'US$' ? `$${s}` : unit.startsWith('%') ? `${s}%` : s
}
/** Sequential colour (one hue, light→dark) for magnitude; quantile breaks so outliers don't wash the map out. */
/** Series colours in fixed order; every chart also names its series. */
export const LINES = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181']
export const RAMP = ['#0d2a3f', '#123d5c', '#18527a', '#1f6a99', '#2a84b8', '#45a0d2', '#72bde4', '#a9daf2']
export function scale(vals: number[]) {
  const s = [...vals].sort((a, b) => a - b)
  const q = RAMP.map((_, i) => s[Math.floor((i / RAMP.length) * (s.length - 1))])
  return (v: number) => RAMP[Math.max(0, q.filter((x) => v >= x).length - 1)]
}

/** Two hues with a neutral middle, for gains (blue) and losses (red). lim = the value that gets full colour. */
export function diverging(lim: number) {
  const mix = (a: number[], b: number[], k: number) => `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(',')})`
  return (v: number) => mix([56, 56, 53], v >= 0 ? [57, 135, 229] : [230, 103, 103], Math.min(1, Math.sqrt(Math.abs(v) / (lim || 1))))
}
/** ISO3 → name (and place). Fictional worlds pass their own. */
export const Names = createContext<Map<string, { name: string; lat: number | null; lon: number | null }>>(new Map())
export const useName = () => {
  const m = useContext(Names)
  return (iso3: string) => m.get(iso3)?.name ?? iso3
}
export interface Arc { from: string; to: string; w: number; color?: string; label?: string }
const PLACE = new Map(FEATURES.map((f) => [iso3Of(f), f] as const))
/** Where an arc starts: the capital from the World Bank, else the middle of the country's shape. */
function usePlaces() {
  const names = useContext(Names)
  return (iso3: string): [number, number] | null => {
    const n = names.get(iso3)
    if (n && n.lat !== null && n.lon !== null) return [n.lon, n.lat]
    const f = PLACE.get(iso3)
    if (!f) return null
    const [[x0, y0], [x1, y1]] = geoPath().bounds(f as any)
    return [(x0 + x1) / 2, (y0 + y1) / 2]
  }
}

export const pctOf = (s: number, b: number) => (b ? (s / b - 1) * 100 : 0)
export const sign = (x: number, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`
export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <div className="mb-1 text-[10px] tracking-[0.18em] text-accent uppercase">{title}</div>
    {children}
  </div>
)


// ---------------------------------------------------------------- globe (three.js, choropleth texture from d3-geo)
export function Globe({ values, color, sel, onPick, highlight, arcs }: { arcs?: Arc[]; values: Map<string, { v: number }>; color: (v: number) => string; sel: string | null; onPick: (iso3: string) => void; highlight: string[] }) {
  const host = useRef<HTMLDivElement>(null)
  const tex = useRef<{ canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } | null>(null)
  const focus = useRef<((lat: number, lon: number) => void) | null>(null)
  const routes = useRef<THREE.Group | null>(null)
  const place = usePlaces()
  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isLite() ? 1 : 2))
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100)
    camera.position.set(0, 0.6, 3.6)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.minDistance = 1.6
    controls.maxDistance = 6
    controls.autoRotate = !isLite()
    controls.autoRotateSpeed = 0.35
    const canvas = document.createElement('canvas')
    canvas.width = 4096
    canvas.height = 2048
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    tex.current = { canvas, texture }
    const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshPhongMaterial({ map: texture, shininess: 6, specular: new THREE.Color('#0a2a44') }))
    scene.add(globe)
    // Atmosphere glow.
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.06, 64, 48), new THREE.MeshBasicMaterial({ color: '#3aa8ff', transparent: true, opacity: 0.07, side: THREE.BackSide })))
    scene.add(new THREE.AmbientLight('#9cc9ff', 1.1))
    const sun = new THREE.DirectionalLight('#ffffff', 1.1)
    sun.position.set(3, 2, 4)
    scene.add(sun)
    // Chokepoints as glowing markers.
    const ll = (lat: number, lon: number, r = 1.005) => {
      const phi = ((90 - lat) * Math.PI) / 180
      const th = ((lon + 180) * Math.PI) / 180
      return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th))
    }
    for (const c of CHOKEPOINTS) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffb547' }))
      m.position.copy(ll(c.lat, c.lon, 1.01))
      m.userData.name = c.name
      scene.add(m)
    }
    const group = new THREE.Group()
    scene.add(group)
    routes.current = group
    focus.current = (lat, lon) => {
      const p = ll(lat, lon, camera.position.length())
      camera.position.copy(p)
      controls.autoRotate = false
    }
    const resize = () => {
      const w = el.clientWidth || 1
      const h = el.clientHeight || 1
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    // Click → lat/lon → country.
    const ray = new THREE.Raycaster()
    let down = { x: 0, y: 0 }
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
      const r = renderer.domElement.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
      const hit = ray.intersectObject(globe)[0]
      if (!hit) return
      const p = hit.point.clone().normalize()
      const lat = 90 - (Math.acos(p.y) * 180) / Math.PI
      let lon = (Math.atan2(p.z, -p.x) * 180) / Math.PI - 180
      if (lon < -180) lon += 360
      const f = FEATURES.find((x) => geoContains(x as any, [lon, lat]))
      const iso = f ? iso3Of(f) : null
      if (iso) onPick(iso)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    let raf = 0
    let last = 0
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop)
      if (document.hidden || (isLite() && t - last < 41)) return
      last = t
      controls.autoRotate = controls.autoRotate && !isLite()
      if (!isLite()) for (const o of group.children) if (o.userData.pts) { const pts = o.userData.pts as THREE.Vector3[]; o.position.copy(pts[Math.floor(((t / 3500 + o.userData.phase) % 1) * (pts.length - 1))]) }
      controls.update()
      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      controls.dispose()
      texture.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [onPick])
  // Repaint the choropleth texture whenever data, selection or highlight change.
  useEffect(() => {
    const t = tex.current
    if (!t) return
    const g = t.canvas.getContext('2d')!
    const proj = geoEquirectangular().scale(t.canvas.width / (2 * Math.PI)).translate([t.canvas.width / 2, t.canvas.height / 2])
    const path = geoPath(proj, g)
    g.fillStyle = '#041321'
    g.fillRect(0, 0, t.canvas.width, t.canvas.height)
    g.strokeStyle = 'rgba(120,180,230,0.12)'
    g.lineWidth = 1
    g.beginPath()
    path(geoGraticule10())
    g.stroke()
    const hl = new Set(highlight)
    for (const f of FEATURES) {
      const iso = iso3Of(f)
      const v = iso ? values.get(iso) : undefined
      g.beginPath()
      path(f as any)
      g.fillStyle = iso && iso === sel ? '#ffd36b' : v ? color(v.v) : '#1b2733'
      g.fill()
      g.strokeStyle = hl.has(iso ?? '') ? '#b68cff' : 'rgba(170,215,255,0.45)'
      g.lineWidth = hl.has(iso ?? '') ? 3 : 1.1
      g.stroke()
    }
    t.texture.needsUpdate = true
  }, [values, color, sel, highlight])
  // Trade arcs: lifted great circles (not ship tracks), with a dot moving from seller to buyer.
  useEffect(() => {
    const g = routes.current
    if (!g) return
    for (const o of [...g.children]) {
      g.remove(o)
      ;(o as THREE.Mesh).geometry?.dispose()
      ;((o as THREE.Mesh).material as THREE.Material)?.dispose()
    }
    const max = Math.max(1e-9, ...(arcs ?? []).map((a) => a.w))
    ;(arcs ?? []).slice(0, 90).forEach((a, i) => {
      const p = place(a.from)
      const q = place(a.to)
      if (!p || !q) return
      const f = geoInterpolate(p, q)
      const pts = Array.from({ length: 41 }, (_, k) => {
        const [lon, lat] = f(k / 40)
        const r = 1.005 + 0.16 * Math.sin((Math.PI * k) / 40)
        const phi = ((90 - lat) * Math.PI) / 180
        const th = ((lon + 180) * Math.PI) / 180
        return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th))
      })
      const color = a.color ?? '#ffb547'
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.2 + 0.6 * (a.w / max) })))
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006 + 0.008 * Math.sqrt(a.w / max), 8, 6), new THREE.MeshBasicMaterial({ color }))
      dot.position.copy(pts[20])
      dot.userData = { pts, phase: (i * 0.37) % 1 }
      g.add(dot)
    })
  }, [arcs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!sel || !focus.current) return
    const f = FEATURES.find((x) => iso3Of(x) === sel)
    if (!f) return
    const [[x0, y0], [x1, y1]] = geoPath().bounds(f as any)
    focus.current((y0 + y1) / 2, (x0 + x1) / 2)
  }, [sel])
  return <div ref={host} className="absolute inset-0 cursor-grab" data-testid="wsim-globe" />
}

// ---------------------------------------------------------------- 2D map (SVG)
export function Map2D({ values, color, sel, onPick, unit, arcs, routes = true }: { arcs?: Arc[]; routes?: boolean; values: Map<string, { v: number; year?: number }>; color: (v: number) => string; sel: string | null; onPick: (iso3: string) => void; unit: string }) {
  const [hover, setHover] = useState<{ name: string; v?: { v: number; year?: number }; x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 })
  const place = usePlaces()
  const maxW = Math.max(1e-9, ...(arcs ?? []).map((a) => a.w))
  const proj = useMemo(() => geoNaturalEarth1().fitSize([960, 500], { type: 'Sphere' } as any), [])
  const path = useMemo(() => geoPath(proj), [proj])
  const paths = useMemo(() => FEATURES.map((f) => ({ f, d: path(f as any) ?? '', iso: iso3Of(f) })), [path])
  return (
    <div className="absolute inset-0" onMouseLeave={() => setHover(null)} data-testid="wsim-map">
      <svg viewBox="0 0 960 500" className="h-full w-full" onWheel={(e) => setZoom((z) => ({ ...z, k: Math.max(1, Math.min(8, z.k * (e.deltaY < 0 ? 1.15 : 0.87))) }))}>
        <g transform={`translate(${480 - 480 * zoom.k + zoom.x} ${250 - 250 * zoom.k + zoom.y}) scale(${zoom.k})`}>
          <path d={path({ type: 'Sphere' } as any) ?? ''} fill="#041321" stroke="rgba(120,180,230,0.25)" strokeWidth={0.6 / zoom.k} />
          <path d={path(geoGraticule10()) ?? ''} fill="none" stroke="rgba(120,180,230,0.08)" strokeWidth={0.4 / zoom.k} />
          {paths.map(({ f, d, iso }) => {
            const v = iso ? values.get(iso) : undefined
            return (
              <path key={String(f.id) + f.properties.name} d={d} fill={iso && iso === sel ? '#ffd36b' : v ? color(v.v) : '#1b2733'} stroke="rgba(170,215,255,0.5)" strokeWidth={0.35 / zoom.k} className="cursor-pointer transition-[fill] duration-300 hover:brightness-125" onClick={() => iso && onPick(iso)} onMouseMove={(e) => setHover({ name: f.properties.name, v, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY })} />
            )
          })}
          {(arcs ?? []).slice(0, 120).map((a, i) => {
            const p = place(a.from)
            const q = place(a.to)
            const d = p && q ? path({ type: 'LineString', coordinates: [p, q] } as any) : null
            if (!d) return null
            const w = (0.4 + 2.6 * Math.sqrt(a.w / maxW)) / Math.sqrt(zoom.k)
            return (
              <g key={`${a.from}${a.to}${i}`}>
                <path d={d} fill="none" stroke={a.color ?? '#ffb547'} strokeOpacity={0.3} strokeWidth={w} />
                <path d={d} fill="none" stroke={a.color ?? '#ffb547'} strokeOpacity={0.9} strokeWidth={w} strokeDasharray="3 14" strokeLinecap="round" className="wsim-flow">
                  <title>{a.label ?? `${a.from} → ${a.to}`}</title>
                </path>
              </g>
            )
          })}
          {routes && CHOKEPOINTS.map((c) => {
            const p = proj([c.lon, c.lat])
            return p ? <circle key={c.id} cx={p[0]} cy={p[1]} r={3 / zoom.k} fill="#ffb547"><title>{c.name}: {c.note}</title></circle> : null
          })}
        </g>
      </svg>
      <div className="absolute top-2 right-2 flex flex-col gap-1">
        <button className="hud-btn !p-1" aria-label="Zoom in" onClick={() => setZoom((z) => ({ ...z, k: Math.min(8, z.k * 1.4) }))}>
          <Plus size={13} />
        </button>
        <button className="hud-btn !p-1" aria-label="Reset zoom" onClick={() => setZoom({ k: 1, x: 0, y: 0 })}>
          <X size={13} />
        </button>
      </div>
      {hover && (
        <div className="pointer-events-none absolute rounded border border-white/15 bg-[#06121f]/95 px-2 py-1 text-[11px]" style={{ left: hover.x + 12, top: hover.y + 12 }}>
          <div className="text-ink">{hover.name}</div>
          <div className="text-muted">{hover.v ? `${fmt(hover.v.v, unit)}${hover.v.year ? ` (${hover.v.year})` : ''}` : 'no data'}</div>
        </div>
      )}
    </div>
  )
}

export function CountryPicker({ value, onChange, countries, label }: { value: string[]; onChange: (v: string[]) => void; countries: CountryMeta[]; label: string }) {
  const [q, setQ] = useState('')
  const hits = q.length >= 2 ? countries.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()) && !value.includes(c.iso3)).slice(0, 6) : []
  return (
    <div>
      <div className="text-[10.5px] text-faint">{label}</div>
      <div className="flex flex-wrap gap-1">
        {value.map((c) => (
          <span key={c} className="flex items-center gap-1 rounded-sm bg-accent/15 px-1.5 text-[11px] text-ink">
            {countries.find((x) => x.iso3 === c)?.name ?? c}
            <button onClick={() => onChange(value.filter((x) => x !== c))} aria-label={`Remove ${c}`}>
              <X size={10} />
            </button>
          </span>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="+ country" className="w-28 bg-transparent text-[11.5px] text-ink outline-none" data-testid="wsim-picker" />
      </div>
      {hits.map((h) => (
        <button key={h.iso3} onClick={() => (onChange([...value, h.iso3]), setQ(''))} className="block w-full px-1 text-left text-[11.5px] text-muted hover:bg-white/5 hover:text-ink">
          {h.name}
        </button>
      ))}
    </div>
  )
}

export function Num({ label, value, onChange, min, max, step = 1, unit }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit: string }) {
  return (
    <label className="block text-[11.5px]">
      <span className="flex text-muted">
        {label}
        <input type="number" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className="ml-auto w-20 rounded border border-white/10 bg-black/40 px-1 text-right text-ink" />
        <span className="ml-1 w-14 text-faint">{unit}</span>
      </span>
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </label>
  )
}


export function Pick({ value, onChange, options, label, testid }: { value: string; onChange: (v: string) => void; options: (readonly [string, string])[]; label: string; testid?: string }) {
  return (
    <label className="block text-[11.5px] text-muted">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="hud-input mt-0.5 !py-0.5 text-[12px]" data-testid={testid}>
        {options.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
}
