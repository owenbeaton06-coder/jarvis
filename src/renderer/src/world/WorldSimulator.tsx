// WORLD SIMULATOR — globe / map of real World Bank data, country intelligence, a scenario builder, results
// (baseline vs scenario with uncertainty bands), saved scenarios and side-by-side comparison. Real data is
// labelled with its year and source; projections are labelled as model projections.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { geoContains, geoEquirectangular, geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo'
import { feature } from 'topojson-client'
import countries50 from 'world-atlas/countries-50m.json'
import isoCountries from 'i18n-iso-countries'
import { Box, GitCompare, Globe2, Loader2, Map as MapIcon, Play, Plus, RefreshCw, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { CHOKEPOINTS, COMMODITIES, INDICATORS, METRIC_LABEL, PRESETS, SHOCK_LABEL, type CountryMeta, type Metric, type ScenarioSpec, type Shock, type ShockType, type SimResult } from '@shared/worldsim'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { isLite } from '../lib/perf'
import { toast } from '../state/store'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Feature = { type: 'Feature'; id: string; properties: { name: string }; geometry: any }
const FEATURES: Feature[] = (feature(countries50 as any, (countries50 as any).objects.countries) as any).features
const iso3Of = (f: Feature) => isoCountries.numericToAlpha3(String(f.id).padStart(3, '0')) ?? null
const fmt = (v: number | null | undefined, unit = '') => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const s = a >= 1e12 ? `${(v / 1e12).toFixed(2)} T` : a >= 1e9 ? `${(v / 1e9).toFixed(2)} B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)} M` : a >= 1e3 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2)
  return unit && !unit.startsWith('%') && unit !== 'US$' ? `${s} ${unit}` : unit === 'US$' ? `$${s}` : unit.startsWith('%') ? `${s}%` : s
}
/** Sequential colour (one hue, light→dark) for magnitude; quantile breaks so outliers don't wash the map out. */
const RAMP = ['#0d2a3f', '#123d5c', '#18527a', '#1f6a99', '#2a84b8', '#45a0d2', '#72bde4', '#a9daf2']
function scale(vals: number[]) {
  const s = [...vals].sort((a, b) => a - b)
  const q = RAMP.map((_, i) => s[Math.floor((i / RAMP.length) * (s.length - 1))])
  return (v: number) => RAMP[Math.max(0, q.filter((x) => v >= x).length - 1)]
}

export function WorldSimulator() {
  const [status, setStatus] = useState<any>(null)
  const [metric, setMetric] = useState('gdpPc')
  const [values, setValues] = useState<Map<string, { v: number; year: number }>>(new Map())
  const [mode, setMode] = useState<'3d' | '2d'>('3d')
  const [sel, setSel] = useState<string | null>(null)
  const [right, setRight] = useState<'build' | 'results' | 'saved' | 'compare'>('build')
  const [spec, setSpec] = useState<ScenarioSpec>(PRESETS[0].spec)
  const [result, setResult] = useState<{ id: number | null; result: SimResult; summary: string } | null>(null)
  const [cmp, setCmp] = useState<number[]>([])
  const [countries, setCountries] = useState<CountryMeta[]>([])
  const loadStatus = () => void call('wsim.status').then(setStatus, (e) => toast(errText(e), 'error'))
  useEffect(() => {
    loadStatus()
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'worldsim' && loadStatus())
    const t = setInterval(() => status?.refreshing && loadStatus(), 1500)
    return () => (off(), clearInterval(t))
  }, [status?.refreshing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!status?.countries) return
    void call('wsim.map', metric).then((r) => setValues(new Map(r.map((x) => [x.iso3, { v: x.v, year: x.year }]))), () => undefined)
    void call('wsim.countries').then(setCountries, () => undefined)
  }, [metric, status?.countries, status?.fetchedAt])
  const ind = INDICATORS.find((i) => i.key === metric)!
  const color = useMemo(() => scale([...values.values()].map((x) => x.v)), [values])
  if (!status) return <p className="flex items-center gap-2 p-5 text-[13px] text-muted"><Loader2 size={14} className="animate-spin" /> Loading the World Simulator…</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="world-sim">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5">
        <div className="seg" role="group" aria-label="View">
          <button data-active={mode === '3d'} onClick={() => setMode('3d')} data-testid="wsim-3d">
            <Box size={12} className="mr-1 inline" /> Globe
          </button>
          <button data-active={mode === '2d'} onClick={() => setMode('2d')} data-testid="wsim-2d">
            <MapIcon size={12} className="mr-1 inline" /> Map
          </button>
        </div>
        <select value={metric} onChange={(e) => setMetric(e.target.value)} className="hud-input !h-7 !w-56 !py-0 text-[11.5px]" data-testid="wsim-metric" aria-label="Map indicator">
          {['economy', 'trade', 'demography', 'geography', 'governance'].map((g) => (
            <optgroup key={g} label={g}>
              {INDICATORS.filter((i) => i.group === g).map((i) => (
                <option key={i.key} value={i.key}>
                  {i.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <span className="ml-auto text-[11px] text-faint" data-testid="wsim-status">
          {status.refreshing ? `Fetching World Bank data… ${status.progress.done}/${status.progress.total} (${status.progress.label})` : status.countries ? `${status.countries} economies · World Bank data fetched ${status.fetchedAt ? new Date(status.fetchedAt).toLocaleDateString() : '—'}` : 'No data yet'}
        </span>
        <button className="hud-btn flex items-center gap-1 !py-0.5 text-[11px]" disabled={status.refreshing} onClick={async () => { try { const r = await call('wsim.refresh'); toast(r.failed.length ? `Some sources failed: ${r.failed.join('; ')}` : 'Data refreshed.', r.failed.length ? 'warn' : 'info') } catch (e) { toast(errText(e), 'error') } loadStatus() }} data-testid="wsim-refresh">
          <RefreshCw size={11} className={status.refreshing ? 'animate-spin' : ''} /> Refresh data
        </button>
      </div>
      {!status.countries ? (
        <div className="m-auto max-w-md p-6 text-center text-[13px] text-muted">
          <Globe2 size={32} className="mx-auto mb-2 text-accent" />
          {status.refreshing ? 'Fetching World Bank indicators for every country (about 10–30 seconds)…' : 'Press “Refresh data” to download World Bank indicators for every country (free, public data).'}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_400px]">
          <div className="min-h-0 overflow-y-auto border-r border-white/10 scroll-thin">
            {sel ? <CountryPanel iso3={sel} onClose={() => setSel(null)} addToScenario={(c) => setSpec((s) => ({ ...s, focus: [...new Set([...s.focus, c])] }))} /> : <CountryList countries={countries} values={values} unit={ind.unit} onPick={setSel} />}
          </div>
          <div className="relative min-h-[360px]">
            {mode === '3d' ? <Globe values={values} color={color} sel={sel} onPick={setSel} highlight={result?.result.countries ?? []} /> : <Map2D values={values} color={color} sel={sel} onPick={setSel} unit={ind.unit} />}
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-2 py-1 text-[10.5px] text-muted">
              {ind.label} ({ind.unit}) · latest year per country · {INDICATORS.find((i) => i.key === metric)?.code.startsWith('GOV') ? 'World Bank WGI' : 'World Bank WDI'} · grey: no data
              <div className="mt-0.5 flex gap-px">{RAMP.map((c) => <span key={c} className="h-1.5 w-5" style={{ background: c }} />)}</div>
            </div>
          </div>
          <div className="flex min-h-0 flex-col border-l border-white/10">
            <div className="flex border-b border-white/10 text-[11px]">
              {([['build', 'Scenario builder'], ['results', 'Results'], ['saved', 'Saved'], ['compare', 'Compare']] as const).map(([id, l]) => (
                <button key={id} onClick={() => setRight(id)} data-testid={`wsim-tab-${id}`} className={`flex-1 py-1.5 ${right === id ? 'border-b border-accent text-accent' : 'text-muted hover:text-ink'}`}>
                  {l}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin">
              {right === 'build' && <Builder spec={spec} setSpec={setSpec} countries={countries} onResult={(r) => (setResult(r), setRight('results'))} />}
              {right === 'results' && (result ? <Results r={result} /> : <p className="text-[12.5px] text-muted">Run a scenario to see results.</p>)}
              {right === 'saved' && <Saved open={(r) => (setResult(r), setRight('results'))} cmp={cmp} setCmp={setCmp} goCompare={() => setRight('compare')} />}
              {right === 'compare' && <Compare ids={cmp} countries={countries} />}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- globe (three.js, choropleth texture from d3-geo)
function Globe({ values, color, sel, onPick, highlight }: { values: Map<string, { v: number }>; color: (v: number) => string; sel: string | null; onPick: (iso3: string) => void; highlight: string[] }) {
  const host = useRef<HTMLDivElement>(null)
  const tex = useRef<{ canvas: HTMLCanvasElement; texture: THREE.CanvasTexture } | null>(null)
  const focus = useRef<((lat: number, lon: number) => void) | null>(null)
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
      g.fillStyle = iso === sel ? '#ffd36b' : v ? color(v.v) : '#1b2733'
      g.fill()
      g.strokeStyle = hl.has(iso ?? '') ? '#b68cff' : 'rgba(170,215,255,0.45)'
      g.lineWidth = hl.has(iso ?? '') ? 3 : 1.1
      g.stroke()
    }
    t.texture.needsUpdate = true
  }, [values, color, sel, highlight])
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
function Map2D({ values, color, sel, onPick, unit }: { values: Map<string, { v: number; year: number }>; color: (v: number) => string; sel: string | null; onPick: (iso3: string) => void; unit: string }) {
  const [hover, setHover] = useState<{ name: string; v?: { v: number; year: number }; x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState({ k: 1, x: 0, y: 0 })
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
              <path key={String(f.id) + f.properties.name} d={d} fill={iso === sel ? '#ffd36b' : v ? color(v.v) : '#1b2733'} stroke="rgba(170,215,255,0.5)" strokeWidth={0.35 / zoom.k} className="cursor-pointer transition-[fill] duration-300 hover:brightness-125" onClick={() => iso && onPick(iso)} onMouseMove={(e) => setHover({ name: f.properties.name, v, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY })} />
            )
          })}
          {CHOKEPOINTS.map((c) => {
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
          <div className="text-muted">{hover.v ? `${fmt(hover.v.v, unit)} (${hover.v.year})` : 'no data'}</div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- countries
function CountryList({ countries, values, unit, onPick }: { countries: CountryMeta[]; values: Map<string, { v: number; year: number }>; unit: string; onPick: (iso3: string) => void }) {
  const [q, setQ] = useState('')
  const rows = countries.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => (values.get(b.iso3)?.v ?? -Infinity) - (values.get(a.iso3)?.v ?? -Infinity))
  return (
    <div className="p-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search countries" className="hud-input mb-2 !py-1 text-[12px]" data-testid="wsim-country-search" />
      {rows.map((c, i) => (
        <button key={c.iso3} onClick={() => onPick(c.iso3)} className="flex w-full items-baseline gap-2 rounded px-1.5 py-[3px] text-left text-[12px] hover:bg-white/5" data-testid={`wsim-country-${c.iso3}`}>
          <span className="w-6 text-right text-[10.5px] text-faint">{i + 1}</span>
          <span className="truncate text-ink/90">{c.name}</span>
          <span className="ml-auto shrink-0 tabular-nums text-muted">{fmt(values.get(c.iso3)?.v, unit)}</span>
        </button>
      ))}
    </div>
  )
}

function Spark({ pts }: { pts: { year: number; v: number }[] }) {
  if (pts.length < 2) return null
  const xs = pts.map((p) => p.year)
  const ys = pts.map((p) => p.v)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${((p.year - x0) / (x1 - x0 || 1)) * 60},${16 - ((p.v - y0) / (y1 - y0 || 1)) * 14}`).join('')
  return (
    <svg viewBox="0 0 60 18" className="h-4 w-14 shrink-0">
      <path d={d} fill="none" stroke="#45a0d2" strokeWidth={1.2} />
    </svg>
  )
}

function CountryPanel({ iso3, onClose, addToScenario }: { iso3: string; onClose: () => void; addToScenario: (iso3: string) => void }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => {
    setD(null)
    void call('wsim.country', iso3).then(setD, (e) => toast(errText(e), 'warn'))
  }, [iso3])
  if (!d) return <p className="p-3 text-[12px] text-muted">Loading…</p>
  const groups = ['economy', 'trade', 'demography', 'geography', 'governance']
  return (
    <div className="p-3 text-[12px]" data-testid="wsim-country">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-display text-[16px] text-ink">{d.meta.name}</div>
          <div className="text-muted">
            {d.meta.region} · {d.meta.income}
            {d.meta.capital ? ` · capital ${d.meta.capital}` : ''}
          </div>
        </div>
        <button onClick={onClose} className="text-faint hover:text-ink" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <div className="mt-1 text-[11px] text-muted">
        Rank: GDP #{d.ranks.gdp.rank} · population #{d.ranks.population.rank} · GDP per person #{d.ranks.gdpPc.rank} of {d.ranks.gdp.of}
      </div>
      <button className="hud-btn mt-2 !py-0.5 text-[11px]" onClick={() => (addToScenario(iso3), toast(`${d.meta.name} added to the scenario’s report.`))} data-testid="wsim-add-focus">
        <Plus size={11} className="mr-1 inline" /> Add to scenario
      </button>
      {d.organizations.length > 0 && <div className="mt-2 text-[11.5px]"><span className="text-faint">Member of:</span> {d.organizations.map((o: any) => o.name).join(', ')}</div>}
      {d.chokepoints.length > 0 && <div className="text-[11.5px]"><span className="text-faint">Exposed to shipping routes:</span> {d.chokepoints.map((c: any) => c.name).join(', ')}</div>}
      {groups.map((g) => (
        <div key={g} className="mt-2">
          <div className="text-[10px] tracking-[0.18em] text-accent uppercase">{g}</div>
          {d.indicators.filter((i: any) => i.group === g).map((i: any) => (
            <div key={i.key} className="flex items-center gap-2 border-t border-white/5 py-[3px]" title={`${i.source} (${i.code}), fetched ${i.fetchedAt ? new Date(i.fetchedAt).toLocaleDateString() : '—'}`}>
              <span className="min-w-0 flex-1 truncate text-muted">{i.label}</span>
              <Spark pts={i.history.slice(-20)} />
              <span className="w-24 text-right tabular-nums text-ink">{fmt(i.value, i.unit)}</span>
              <span className="w-9 text-right text-[10px] text-faint">{i.year ?? ''}</span>
            </div>
          ))}
        </div>
      ))}
      <p className="mt-2 text-[10.5px] text-faint">Real data: World Bank (WDI, WGI). Hover a row for its source code and fetch date. Membership lists are a JARVIS reference compiled from the organisations’ pages.</p>
    </div>
  )
}

// ---------------------------------------------------------------- scenario builder
const NEW: Record<ShockType, () => Shock> = {
  growth: () => ({ type: 'growth', countries: [], delta: 1, years: 5 }),
  commodity: () => ({ type: 'commodity', commodity: 'oil', change: -20, years: 3 }),
  fta: () => ({ type: 'fta', a: [], b: [] }),
  sanctions: () => ({ type: 'sanctions', a: [], b: [], severity: 0.8 }),
  birthRate: () => ({ type: 'birthRate', countries: 'world', change: -10 }),
  chokepoint: () => ({ type: 'chokepoint', route: 'suez', years: 1 }),
  rate: () => ({ type: 'rate', countries: [], delta: 1, years: 2 }),
  currency: () => ({ type: 'currency', countries: [], change: 10 }),
  fiscal: () => ({ type: 'fiscal', countries: [], delta: 1, years: 3 }),
  migration: () => ({ type: 'migration', countries: [], delta: 100000 }),
  stability: () => ({ type: 'stability', countries: [], delta: -0.5 })
}

function CountryPicker({ value, onChange, countries, label }: { value: string[]; onChange: (v: string[]) => void; countries: CountryMeta[]; label: string }) {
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

function Num({ label, value, onChange, min, max, step = 1, unit }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit: string }) {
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

function ShockEditor({ s, set, remove, countries }: { s: Shock; set: (s: Shock) => void; remove: () => void; countries: CountryMeta[] }) {
  return (
    <div className="space-y-1 rounded border border-white/10 bg-black/20 p-2" data-testid="wsim-shock">
      <div className="flex items-center text-[12px] text-ink">
        {SHOCK_LABEL[s.type]}
        <button className="ml-auto text-faint hover:text-crimson" onClick={remove} aria-label="Remove change">
          <Trash2 size={12} />
        </button>
      </div>
      {'countries' in s && s.type !== 'birthRate' && <CountryPicker value={s.countries as string[]} onChange={(v) => set({ ...s, countries: v } as Shock)} countries={countries} label="Countries" />}
      {s.type === 'birthRate' && (
        <>
          <label className="flex items-center gap-1 text-[11.5px] text-muted">
            <input type="checkbox" checked={s.countries === 'world'} onChange={(e) => set({ ...s, countries: e.target.checked ? 'world' : [] })} /> Every country
          </label>
          {s.countries !== 'world' && <CountryPicker value={s.countries} onChange={(v) => set({ ...s, countries: v })} countries={countries} label="Countries" />}
          <Num label="Birth-rate change" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-80} max={100} unit="%" />
        </>
      )}
      {(s.type === 'fta' || s.type === 'sanctions') && (
        <>
          <CountryPicker value={s.a} onChange={(v) => set({ ...s, a: v })} countries={countries} label="Side A" />
          <CountryPicker value={s.b} onChange={(v) => set({ ...s, b: v })} countries={countries} label="Side B" />
          {s.type === 'sanctions' && <Num label="Severity" value={Math.round(s.severity * 100)} onChange={(v) => set({ ...s, severity: v / 100 })} min={10} max={100} step={5} unit="%" />}
        </>
      )}
      {s.type === 'growth' && <Num label="Extra GDP growth" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.1} unit="pp/yr" />}
      {s.type === 'commodity' && (
        <>
          <select value={s.commodity} onChange={(e) => set({ ...s, commodity: e.target.value as never })} className="hud-input !py-0.5 text-[11.5px]">
            {COMMODITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <Num label="Price change" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-90} max={300} step={5} unit="%" />
        </>
      )}
      {s.type === 'chokepoint' && (
        <select value={s.route} onChange={(e) => set({ ...s, route: e.target.value })} className="hud-input !py-0.5 text-[11.5px]">
          {CHOKEPOINTS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      {s.type === 'rate' && <Num label="Policy-rate change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.25} unit="pp" />}
      {s.type === 'currency' && <Num label="Depreciation (− = appreciation)" value={s.change} onChange={(v) => set({ ...s, change: v })} min={-50} max={100} unit="%" />}
      {s.type === 'fiscal' && <Num label="Spending change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-10} max={10} step={0.5} unit="% GDP/yr" />}
      {s.type === 'migration' && <Num label="Extra net migration" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-2000000} max={2000000} step={10000} unit="people/yr" />}
      {s.type === 'stability' && <Num label="Political stability change" value={s.delta} onChange={(v) => set({ ...s, delta: v })} min={-2.5} max={2.5} step={0.1} unit="WGI" />}
      {'years' in s && <Num label="Lasts" value={s.years} onChange={(v) => set({ ...s, years: v } as Shock)} min={1} max={s.type === 'chokepoint' ? 10 : 30} unit="years" />}
    </div>
  )
}

function Builder({ spec, setSpec, countries, onResult }: { spec: ScenarioSpec; setSpec: (s: ScenarioSpec) => void; countries: CountryMeta[]; onResult: (r: { id: number | null; result: SimResult; summary: string }) => void }) {
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [add, setAdd] = useState<ShockType>('growth')
  const run = async () => {
    setBusy(true)
    try {
      onResult(await call('wsim.run', spec, true))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const plan = async () => {
    setBusy(true)
    try {
      setSpec(await call('wsim.plan', text))
      toast('Scenario drafted — check the changes, then run it.')
    } catch (e) {
      toast(errText(e), 'warn')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 text-[12px]" data-testid="wsim-builder">
      <div className="flex gap-1">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim() && void plan()} placeholder="Describe a what-if…" className="hud-input !py-1 text-[12px]" data-testid="wsim-plan-text" />
        <button className="hud-btn !py-0.5" disabled={busy || text.trim().length < 3} onClick={() => void plan()} title="Draft the scenario from your words" data-testid="wsim-plan">
          <Wand2 size={12} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button key={p.id} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-accent/40 hover:text-ink" onClick={() => setSpec(p.spec)} data-testid={`wsim-preset-${p.id}`}>
            {p.title}
          </button>
        ))}
      </div>
      <input value={spec.name} onChange={(e) => setSpec({ ...spec, name: e.target.value })} className="hud-input !py-1 text-[12.5px]" aria-label="Scenario name" data-testid="wsim-name" />
      {spec.shocks.map((s, i) => (
        <ShockEditor key={i} s={s} countries={countries} set={(n) => setSpec({ ...spec, shocks: spec.shocks.map((x, j) => (j === i ? n : x)) })} remove={() => setSpec({ ...spec, shocks: spec.shocks.filter((_, j) => j !== i) })} />
      ))}
      <div className="flex gap-1">
        <select value={add} onChange={(e) => setAdd(e.target.value as ShockType)} className="hud-input !py-0.5 text-[11.5px]" data-testid="wsim-add-type">
          {(Object.keys(SHOCK_LABEL) as ShockType[]).map((t) => (
            <option key={t} value={t}>
              {SHOCK_LABEL[t]}
            </option>
          ))}
        </select>
        <button className="hud-btn !py-0.5 text-[11px]" onClick={() => setSpec({ ...spec, shocks: [...spec.shocks, NEW[add]()] })} data-testid="wsim-add-shock">
          <Plus size={11} className="mr-0.5 inline" /> Add change
        </button>
      </div>
      <Num label="Simulation length" value={spec.horizon} onChange={(v) => setSpec({ ...spec, horizon: v })} min={1} max={30} unit="years" />
      <CountryPicker value={spec.focus} onChange={(v) => setSpec({ ...spec, focus: v })} countries={countries} label="Countries to report in detail (all are simulated)" />
      <button className="hud-btn primary w-full !py-1.5" disabled={busy || !spec.shocks.length} onClick={() => void run()} data-testid="wsim-run">
        {busy ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : <Play size={12} className="mr-1 inline" />} Run simulation ({spec.runs} runs)
      </button>
      <p className="text-[10.5px] text-faint">Every economy is simulated; changes spread through trade links. Results are hypothetical model projections with uncertainty ranges — not forecasts.</p>
    </div>
  )
}

// ---------------------------------------------------------------- results
const pctOf = (s: number, b: number) => (b ? (s / b - 1) * 100 : 0)
const sign = (x: number, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`
function Results({ r: { id, result: r, summary } }: { r: { id: number | null; result: SimResult; summary: string } }) {
  const [c, setC] = useState(r.countries[0] ?? '')
  const [m, setM] = useState<Metric>('gdp')
  const [impl, setImpl] = useState<string[]>([])
  const [explain, setExplain] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const H = r.years.length - 1
  useEffect(() => {
    setC(r.countries[0] ?? '')
    if (id) void call('wsim.implications', id).then(setImpl, () => undefined)
  }, [id, r])
  const base = r.baseline[c]?.[m] ?? []
  const sc = r.scenario[c]?.[m] ?? []
  const pts = (ys: number[]) => r.years.map((x, i) => ({ x, y: ys[i] }))
  const ask = async () => {
    if (!id) return
    try {
      const e = await call('wsim.explain', id, q || undefined)
      setExplain(e.text)
    } catch (err) {
      toast(errText(err), 'error')
    }
  }
  return (
    <div className="space-y-3 text-[12px]" data-testid="wsim-results">
      <div>
        <div className="font-display text-[14px] text-ink">{r.spec.name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
          <span className={`rounded-sm border px-1.5 uppercase ${r.confidence === 'low' ? 'border-amber/50 text-amber' : 'border-accent/50 text-accent'}`}>{r.confidence} confidence</span>
          <span className="text-faint">
            {r.years[0]}–{r.years[H]} · {r.spec.runs} runs · {r.ms} ms
          </span>
        </div>
        <p className="mt-1 text-muted">{summary}</p>
      </div>
      <div className="rounded border border-white/10 p-2">
        <div className="flex flex-wrap gap-1">
          <select value={c} onChange={(e) => setC(e.target.value)} className="hud-input !w-32 !py-0.5 text-[11.5px]" data-testid="wsim-result-country">
            {r.countries.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select value={m} onChange={(e) => setM(e.target.value as Metric)} className="hud-input !w-44 !py-0.5 text-[11.5px]">
            {(Object.keys(METRIC_LABEL) as Metric[]).map((k) => (
              <option key={k} value={k}>
                {METRIC_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        {base.length > 1 ? (
          <LineChart title={`${c}: ${METRIC_LABEL[m]}`} height={170} zeroBase={false} series={[{ id: 'b', label: 'Baseline', color: '#8899aa', points: pts(base) }, { id: 'p50', label: 'Scenario (median)', color: SERIES[0], points: pts(sc.map((x) => x.p50)) }, { id: 'p10', label: '10th pct', color: '#2a5f86', points: pts(sc.map((x) => x.p10)) }, { id: 'p90', label: '90th pct', color: '#2a5f86', points: pts(sc.map((x) => x.p90)) }]} formatX={(x) => String(x)} formatY={(y) => fmt(y)} />
        ) : (
          <p className="text-faint">One-year horizon: see the table.</p>
        )}
      </div>
      <table className="w-full text-[11.5px]" data-testid="wsim-result-table">
        <thead className="text-left text-[10px] text-faint uppercase">
          <tr>
            <th>Country</th>
            <th className="text-right">GDP vs base</th>
            <th className="text-right">Range</th>
            <th className="text-right">Infl. Δ</th>
            <th className="text-right">Unemp. Δ</th>
            <th className="text-right">Pop. Δ</th>
          </tr>
        </thead>
        <tbody>
          {r.countries.map((x) => (
            <tr key={x} className="border-t border-white/5">
              <td className="text-ink">{x}</td>
              <td className="text-right tabular-nums">{sign(pctOf(r.scenario[x].gdp[H].p50, r.baseline[x].gdp[H]))}%</td>
              <td className="text-right tabular-nums text-faint">
                {sign(pctOf(r.scenario[x].gdp[H].p10, r.baseline[x].gdp[H]), 1)}…{sign(pctOf(r.scenario[x].gdp[H].p90, r.baseline[x].gdp[H]), 1)}
              </td>
              <td className="text-right tabular-nums">{sign(r.scenario[x].inflation.reduce((a, b) => a + b.p50, 0) / r.years.length - r.baseline[x].inflation.reduce((a, b) => a + b, 0) / r.years.length)} pp</td>
              <td className="text-right tabular-nums">{sign(r.scenario[x].unemployment[H].p50 - r.baseline[x].unemployment[H], 1)} pp</td>
              <td className="text-right tabular-nums">{sign(pctOf(r.scenario[x].population[H].p50, r.baseline[x].population[H]), 2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Section title="Short, medium and long term (world GDP vs baseline)">
        <div className="flex gap-3">
          {[0, Math.min(4, H), H].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
            <div key={t} className="rounded border border-white/10 px-2 py-1">
              <div className="text-[10px] text-faint">{r.years[t]}</div>
              <div className="tabular-nums text-ink">{sign(pctOf(r.world.gdp[t].p50, r.world.gdpBaseline[t]))}%</div>
              <div className="text-[10px] tabular-nums text-faint">
                {sign(pctOf(r.world.gdp[t].p10, r.world.gdpBaseline[t]))}…{sign(pctOf(r.world.gdp[t].p90, r.world.gdpBaseline[t]))}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Regional effects (by end)">
        {Object.entries(r.regions)
          .map(([k, v]) => [k, pctOf(v.scenario[H].p50, v.baseline[H])] as const)
          .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
          .map(([k, v]) => (
            <div key={k} className="flex">
              <span className="text-muted">{k}</span>
              <span className="ml-auto tabular-nums">{sign(v)}%</span>
            </div>
          ))}
      </Section>
      <Section title="Largest effects worldwide">
        {r.effects.slice(0, 12).map((e) => (
          <div key={e.iso3} className="flex">
            <span className="text-muted">{e.name}</span>
            <span className="ml-auto tabular-nums">
              {sign(e.gdpPct.p50)}% <span className="text-faint">({sign(e.gdpPct.p10, 1)}…{sign(e.gdpPct.p90, 1)})</span>
            </span>
          </div>
        ))}
      </Section>
      {impl.length > 0 && (
        <Section title="Geopolitical and structural implications">
          {impl.map((x) => (
            <div key={x} className="text-muted">
              • {x}
            </div>
          ))}
        </Section>
      )}
      <Section title="Assumptions (what drives these numbers)">
        {r.assumptions.map((a, i) => (
          <div key={i} className="mb-1">
            <span className={`mr-1 text-[10px] uppercase ${a.kind === 'data' ? 'text-ok' : a.kind === 'parameter' ? 'text-accent' : 'text-amber'}`}>{a.kind}</span>
            <span className="text-ink/90">{a.label}.</span> <span className="text-muted">{a.detail}</span>
          </div>
        ))}
      </Section>
      {id && (
        <Section title="Ask JARVIS about this scenario">
          <div className="flex gap-1">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Why does Germany lose more than Italy?" className="hud-input !py-0.5 text-[12px]" data-testid="wsim-ask" />
            <button className="hud-btn !py-0.5" onClick={() => void ask()} data-testid="wsim-explain">
              <Sparkles size={12} />
            </button>
          </div>
          {explain && <p className="mt-1 whitespace-pre-wrap text-muted" data-testid="wsim-explanation">{explain}</p>}
        </Section>
      )}
    </div>
  )
}
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <div className="mb-1 text-[10px] tracking-[0.18em] text-accent uppercase">{title}</div>
    {children}
  </div>
)

function Saved({ open, cmp, setCmp, goCompare }: { open: (r: { id: number; result: SimResult; summary: string }) => void; cmp: number[]; setCmp: (f: (c: number[]) => number[]) => void; goCompare: () => void }) {
  const [list, setList] = useState<{ id: number; name: string; summary: string; createdAt: string }[]>([])
  const load = () => void call('wsim.list').then(setList, () => undefined)
  useEffect(load, [])
  return (
    <div className="space-y-1 text-[12px]" data-testid="wsim-saved">
      {cmp.length >= 2 && (
        <button className="hud-btn primary w-full !py-1" onClick={goCompare} data-testid="wsim-compare-go">
          <GitCompare size={12} className="mr-1 inline" /> Compare {cmp.length} scenarios
        </button>
      )}
      {list.map((s) => (
        <div key={s.id} className="flex items-start gap-2 border-t border-white/5 py-1">
          <input type="checkbox" checked={cmp.includes(s.id)} onChange={(e) => setCmp((c) => (e.target.checked ? [...c, s.id].slice(-4) : c.filter((x) => x !== s.id)))} aria-label={`Compare ${s.name}`} className="mt-1" />
          <button className="min-w-0 flex-1 text-left" onClick={async () => { const g = await call('wsim.get', s.id); if (g.result) open({ id: g.id, result: g.result, summary: g.summary }) }}>
            <span className="text-ink">{s.name}</span>
            <span className="block text-[11px] text-muted">{s.summary}</span>
            <span className="text-[10px] text-faint">{new Date(s.createdAt).toLocaleString()}</span>
          </button>
          <button className="text-faint hover:text-crimson" onClick={async () => (window.confirm(`Delete “${s.name}”?`) && (await call('wsim.delete', s.id)), load())} aria-label="Delete">
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      {!list.length && <p className="text-muted">No saved scenarios yet — every run is saved here.</p>}
    </div>
  )
}

function Compare({ ids, countries }: { ids: number[]; countries: CountryMeta[] }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => {
    if (ids.length >= 2) void call('wsim.compare', ids).then(setD, (e) => toast(errText(e), 'error'))
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  if (ids.length < 2) return <p className="text-[12px] text-muted">Tick two to four saved scenarios in “Saved”.</p>
  if (!d) return <p className="text-[12px] text-muted">Comparing…</p>
  const name = (c: string) => countries.find((x) => x.iso3 === c)?.name ?? c
  const regions = Object.keys(d.scenarios[0]?.regions ?? {})
  return (
    <div className="overflow-x-auto text-[11.5px]" data-testid="wsim-compare">
      <table className="w-full">
        <thead>
          <tr className="text-left">
            <th />
            {d.scenarios.map((s: any) => (
              <th key={s.id} className="px-1 align-bottom text-ink">
                {s.name}
                <div className="text-[10px] font-normal text-faint">by {s.horizonYear} · {s.confidence}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-white/10">
            <td className="py-0.5 text-faint">World GDP</td>
            {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.worldGdpPct.p50)}% <span className="text-faint">({sign(s.worldGdpPct.p10, 1)}…{sign(s.worldGdpPct.p90, 1)})</span></td>)}
          </tr>
          <tr className="border-t border-white/5">
            <td className="py-0.5 text-faint">World population</td>
            {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.worldPopPct)}%</td>)}
          </tr>
          {regions.map((rg) => (
            <tr key={rg} className="border-t border-white/5">
              <td className="py-0.5 text-faint">{rg}</td>
              {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{sign(s.regions[rg] ?? 0)}%</td>)}
            </tr>
          ))}
          {d.countries.map((c: string) => (
            <tr key={c} className="border-t border-white/5">
              <td className="py-0.5 text-ink/90">{name(c)} GDP</td>
              {d.scenarios.map((s: any) => <td key={s.id} className="px-1 tabular-nums">{s.countries[c] ? `${sign(s.countries[c].gdpPct)}%` : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[10.5px] text-faint">Each scenario is compared with its own baseline at its end year. Model projections, not forecasts.</p>
    </div>
  )
}
