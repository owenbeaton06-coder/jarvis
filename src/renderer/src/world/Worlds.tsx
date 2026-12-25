// World builder: paint invented countries onto a map, set their economies, and simulate them with the same
// engine. Everything here is fictional and labelled as such.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Eraser, Plus, Save, Trash2 } from 'lucide-react'
import type { ScenarioSpec, Shock } from '@shared/wsim/core'
import { GRID, blankCountry, potential, sampleWorld, type FictionalCountry, type World } from '@shared/wsim/worlds'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Empty, RunButton, useRun, type Ran } from './Modules'
import { Names, Num, Pick, Section, fmt } from './parts'
import { ResultView } from './Results'

export function Flag({ f, w = 24 }: { f: FictionalCountry['flag']; w?: number }) {
  return (
    <svg viewBox="0 0 30 20" width={w} height={(w * 2) / 3} className="shrink-0 rounded-[2px]" aria-hidden>
      {f.style === 'horizontal' && [f.a, f.b, f.c].map((c, i) => <rect key={i} y={(i * 20) / 3} width={30} height={6.8} fill={c} />)}
      {f.style === 'vertical' && [f.a, f.b, f.c].map((c, i) => <rect key={i} x={i * 10} width={10.2} height={20} fill={c} />)}
      {f.style === 'cross' && <><rect width={30} height={20} fill={f.a} /><rect x={9} width={4} height={20} fill={f.b} /><rect y={8} width={30} height={4} fill={f.b} /></>}
      {f.style === 'disc' && <><rect width={30} height={20} fill={f.a} /><circle cx={15} cy={10} r={6} fill={f.b} /></>}
    </svg>
  )
}

const EVENTS: [string, (id: string, all: string[]) => Shock][] = [
  ['It discovers a large oil field', (c) => ({ type: 'module', module: 'resource', input: { resource: 'oil', country: c, size: 5, price: 75, lead: 5, life: 30 } })],
  ['It invests in education and infrastructure', (c) => ({ type: 'module', module: 'policy', input: { country: c, years: 15, levers: { education: 1, infrastructure: 1 } } })],
  ['It suffers a severe storm', (c) => ({ type: 'module', module: 'disaster', input: { hazard: 'storm', severity: 0.9, countries: [c], start: 0, years: 1 } })],
  ['It falls into recession', (c) => ({ type: 'growth', countries: [c], delta: -5, years: 2 })],
  ['It trades freely with everyone', (c, all) => ({ type: 'fta', a: [c], b: all.filter((x) => x !== c) })],
  ['Everyone sanctions it', (c, all) => ({ type: 'sanctions', a: [c], b: all.filter((x) => x !== c), severity: 0.8 })]
]

export function Worlds({ openId, ran, setRan }: { openId: number | null; ran: Ran | null; setRan: (r: Ran | null) => void }) {
  const [list, setList] = useState<{ id: number; name: string; countries: string[] }[]>([])
  const [id, setId] = useState<number | null>(null)
  const [w, setW] = useState<World | null>(null)
  const [dirty, setDirty] = useState(false)
  const [sel, setSel] = useState(0)
  const [brush, setBrush] = useState<'paint' | 'sea' | 'pick'>('pick')
  const [ev, setEv] = useState(0)
  const [years, setYears] = useState(15)
  const canvas = useRef<HTMLCanvasElement>(null)
  const painting = useRef(false)
  const load = () => void call('wlab.worlds').then(setList, () => undefined)
  const open = (n: number) => void call('wlab.world', n).then((r) => (setId(r.id), setW(r.world), setSel(0), setDirty(false), setRan(null)), (e) => toast(errText(e), 'error'))
  useEffect(load, [])
  useEffect(() => { if (openId) (open(openId), load()) }, [openId]) // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (x: Partial<World>) => (setW((p) => (p ? { ...p, ...x } : p)), setDirty(true))
  const c = w?.countries[sel]
  const setC = (x: Partial<FictionalCountry>) => w && edit({ countries: w.countries.map((q, i) => (i === sel ? { ...q, ...x } : q)) })
  const save = async (): Promise<number | null> => {
    if (!w) return null
    try {
      const n = await call('wlab.saveWorld', w, id)
      setId(n)
      setDirty(false)
      load()
      return n
    } catch (e) {
      toast(errText(e), 'warn')
      return null
    }
  }
  const [busy, run] = useRun(async () => {
    if (!w || !c) return
    const n = await save()
    if (!n) return
    const spec: ScenarioSpec = { name: `${w.name}: ${c.name}. ${EVENTS[ev][0]}`, horizon: years, runs: 200, focus: w.countries.map((x) => x.id), shocks: [EVENTS[ev][1](c.id, w.countries.map((x) => x.id))] }
    setRan(await call('wlab.runWorld', n, spec))
  })
  useEffect(() => {
    const g = canvas.current?.getContext('2d')
    if (!g || !w) return
    const k = 20
    g.fillStyle = '#071a2b'
    g.fillRect(0, 0, GRID.w * k, GRID.h * k)
    w.cells.forEach((v, i) => {
      if (!v) return
      const x = (i % GRID.w) * k
      const y = Math.floor(i / GRID.w) * k
      g.fillStyle = w.countries[v - 1]?.color ?? '#555'
      g.globalAlpha = v - 1 === sel ? 1 : 0.65
      g.fillRect(x, y, k, k)
      g.globalAlpha = 1
      // Borders where the neighbour is someone else.
      g.strokeStyle = 'rgba(230,240,255,0.8)'
      g.lineWidth = 1.5
      for (const [dx, dy, a, b, p, q] of [[1, 0, k, 0, k, k], [-1, 0, 0, 0, 0, k], [0, 1, 0, k, k, k], [0, -1, 0, 0, k, 0]]) {
        const nx = (i % GRID.w) + dx
        const ny = Math.floor(i / GRID.w) + dy
        const o = nx < 0 || ny < 0 || nx >= GRID.w || ny >= GRID.h ? 0 : w.cells[ny * GRID.w + nx]
        if (o !== v) (g.beginPath(), g.moveTo(x + a, y + b), g.lineTo(x + p, y + q), g.stroke())
      }
    })
    const mid = (n: number) => { let sx = 0; let sy = 0; let t = 0; w.cells.forEach((v, i) => v === n + 1 && ((sx += i % GRID.w), (sy += Math.floor(i / GRID.w)), t++)); return t ? [(sx / t + 0.5) * k, (sy / t + 0.5) * k] : null }
    for (const t of w.trade) {
      const a = mid(w.countries.findIndex((x) => x.id === t.a))
      const b = mid(w.countries.findIndex((x) => x.id === t.b))
      if (!a || !b) continue
      g.strokeStyle = '#ffd36b'
      g.setLineDash([8, 6])
      g.lineWidth = 1 + t.strength
      g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo((a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 50, b[0], b[1]); g.stroke()
      g.setLineDash([])
    }
    g.textAlign = 'center'
    g.font = '600 15px system-ui'
    w.countries.forEach((x, n) => { const m = mid(n); if (m) { g.lineWidth = 4; g.strokeStyle = 'rgba(4,16,28,0.85)'; g.strokeText(x.name, m[0], m[1]); g.fillStyle = '#fff'; g.fillText(x.name, m[0], m[1]) } })
  }, [w, sel])
  const at = (e: React.PointerEvent) => {
    if (!w) return
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) / r.width) * GRID.w)
    const y = Math.floor(((e.clientY - r.top) / r.height) * GRID.h)
    const i = y * GRID.w + x
    if (x < 0 || y < 0 || x >= GRID.w || y >= GRID.h) return
    if (brush === 'pick') return void (w.cells[i] && setSel(w.cells[i] - 1))
    const v = brush === 'sea' ? 0 : sel + 1
    const cells = [...w.cells]
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (x + dx < GRID.w && y + dy < GRID.h) cells[(y + dy) * GRID.w + x + dx] = v
    edit({ cells })
  }
  const names = useMemo(() => new Map((w?.countries ?? []).map((x) => [x.id, { name: x.name, lat: null, lon: null }])), [w])
  const fresh = (x: World) => (setW(x), setId(null), setDirty(true), setSel(0), setRan(null))
  const addCountry = () => {
    if (!w || w.countries.length >= 12) return
    const used = new Set(w.countries.map((x) => x.id))
    let n = 1
    while (used.has(`X${String(n).padStart(2, '0')}`)) n++
    // A small patch of free sea, so the new country has land straight away.
    const free = w.cells.findIndex((_, i) => i % GRID.w < GRID.w - 3 && i < GRID.w * (GRID.h - 3) && [0, 1, 2].every((a) => [0, 1, 2].every((b) => w.cells[i + a + b * GRID.w] === 0)))
    const cells = [...w.cells]
    if (free >= 0) for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) cells[free + a + b * GRID.w] = w.countries.length + 1
    edit({ countries: [...w.countries, blankCountry(n)], cells })
    setSel(w.countries.length)
  }
  const removeCountry = () => {
    if (!w || !c || w.countries.length < 2 || !window.confirm(`Remove ${c.name}?`)) return
    edit({ countries: w.countries.filter((_, i) => i !== sel), cells: w.cells.map((v) => (v === sel + 1 ? 0 : v > sel + 1 ? v - 1 : v)), trade: w.trade.filter((t) => t.a !== c.id && t.b !== c.id), alliances: w.alliances.map((a) => ({ ...a, members: a.members.filter((m) => m !== c.id) })) })
    setSel(0)
  }
  return (
    <Names.Provider value={names}>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[330px_minmax(0,1fr)] lg:overflow-hidden" data-testid="wsim-page-worlds">
        <div className="min-h-0 space-y-2.5 border-white/10 p-3 text-[12px] scroll-thin lg:overflow-y-auto lg:border-r">
          <div className="font-display text-[15px] text-ink">World builder</div>
          <p className="text-[11.5px] text-muted">Invent countries and see how their world works. Every value here is fictional.</p>
          <div className="flex gap-1">
            <button className="hud-btn !py-0.5 text-[11px]" onClick={() => (!dirty || window.confirm('Discard unsaved changes?')) && fresh(sampleWorld('balanced'))} data-testid="wsim-world-new"><Plus size={11} className="mr-0.5 inline" />New world</button>
            <button className="hud-btn !py-0.5 text-[11px]" onClick={() => (!dirty || window.confirm('Discard unsaved changes?')) && fresh(sampleWorld('resource', 'Resource world'))}>Resource-rich start</button>
          </div>
          {list.map((x) => (
            <div key={x.id} className={`flex items-center gap-1 rounded border px-1.5 py-1 ${x.id === id ? 'border-accent/50' : 'border-white/10'}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => (!dirty || window.confirm('Discard unsaved changes?')) && open(x.id)}><span className="text-ink">{x.name}</span> <span className="block truncate text-[10.5px] text-faint">{x.countries.join(', ')}</span></button>
              <button className="text-faint hover:text-crimson" aria-label={`Delete ${x.name}`} onClick={async () => { if (window.confirm(`Delete the world “${x.name}”?`)) { await call('wlab.deleteWorld', x.id); if (x.id === id) (setW(null), setId(null)); load() } }}><Trash2 size={12} /></button>
            </div>
          ))}
          {w && c && (
            <>
              <input value={w.name} onChange={(e) => edit({ name: e.target.value })} className="hud-input w-full min-w-0 !py-0.5 text-[12.5px]" aria-label="World name" data-testid="wsim-world-name" />
              <div className="flex flex-wrap gap-1">
                {w.countries.map((x, i) => <button key={x.id} onClick={() => setSel(i)} className={`flex items-center gap-1 rounded-sm border px-1 py-0.5 text-[11px] ${i === sel ? 'border-accent text-ink' : 'border-white/10 text-muted'}`}><Flag f={x.flag} w={16} />{x.name}</button>)}
                {w.countries.length < 12 && <button className="hud-btn !px-1 !py-0 text-[11px]" onClick={addCountry} data-testid="wsim-world-add">+ Country</button>}
              </div>
              <div className="space-y-1.5 rounded border border-white/10 p-2">
                <div className="flex items-center gap-2"><Flag f={c.flag} w={36} /><input value={c.name} onChange={(e) => setC({ name: e.target.value })} className="hud-input w-full min-w-0 !py-0.5 text-[12.5px]" aria-label="Country name" data-testid="wsim-fc-name" /><button className="text-faint hover:text-crimson" onClick={removeCountry} aria-label="Remove country"><Trash2 size={12} /></button></div>
                <div className="flex items-center gap-1 text-[11px] text-muted">Flag {(['a', 'b', 'c'] as const).map((k) => <input key={k} type="color" value={c.flag[k]} onChange={(e) => setC({ flag: { ...c.flag, [k]: e.target.value }, ...(k === 'a' ? { color: e.target.value } : {}) })} className="h-5 w-7 bg-transparent" aria-label={`Flag colour ${k}`} />)}
                  <select value={c.flag.style} onChange={(e) => setC({ flag: { ...c.flag, style: e.target.value as 'cross' } })} className="hud-input !py-0 text-[11px]" aria-label="Flag style">{['horizontal', 'vertical', 'cross', 'disc'].map((s) => <option key={s}>{s}</option>)}</select></div>
                <Num label="Population" value={+(c.population / 1e6).toFixed(2)} onChange={(v) => setC({ population: Math.max(1000, v * 1e6) })} min={0.1} max={500} step={0.1} unit="million" />
                <Num label="GDP per person" value={c.gdpPc} onChange={(v) => setC({ gdpPc: v })} min={300} max={120000} step={100} unit="US$" />
                <p className="text-[10.5px] text-faint">GDP ${fmt(c.population * c.gdpPc)} · growth potential {potential(c).toFixed(1)}% a year (from income, institutions, education, infrastructure, tax and military)</p>
                <div className="flex gap-1"><label className="flex-1 text-[11.5px] text-muted">Currency<input value={c.currency} onChange={(e) => setC({ currency: e.target.value })} className="hud-input w-full min-w-0 !py-0.5 text-[12px]" /></label><div className="flex-1"><Pick label="Government" value={c.government} onChange={(v) => setC({ government: v as 'democracy' })} options={['democracy', 'federation', 'monarchy', 'one-party state', 'military rule', 'theocracy'].map((x) => [x, x])} /></div></div>
                {([['institutions', 'Strength of institutions', 0, 100, 1, '/100'], ['education', 'Education', 0, 100, 1, '/100'], ['infrastructure', 'Infrastructure', 0, 100, 1, '/100'], ['tax', 'Taxation', 0, 60, 1, '% GDP'], ['military', 'Military spending', 0, 20, 0.5, '% GDP'], ['debt', 'Government debt', 0, 250, 5, '% GDP'], ['birthRate', 'Birth rate', 5, 45, 1, '/1,000']] as const).map(([k, l, a, b, s, u]) => <Num key={k} label={l} value={c[k]} onChange={(v) => setC({ [k]: v })} min={a} max={b} step={s} unit={u} />)}
                {(['energy', 'minerals', 'farmland'] as const).map((k) => <Num key={k} label={`Resources: ${k}`} value={c.resources[k]} onChange={(v) => setC({ resources: { ...c.resources, [k]: v } })} min={0} max={100} unit="/100" />)}
              </div>
              <Section title="Trade links and alliances">
                {w.countries.filter((o) => o.id !== c.id).map((o) => {
                  const t = w.trade.find((x) => (x.a === c.id && x.b === o.id) || (x.b === c.id && x.a === o.id))
                  return <label key={o.id} className="flex items-center gap-2 text-[11.5px] text-muted"><Flag f={o.flag} w={16} /><span className="min-w-0 flex-1 truncate">{o.name}</span><select value={t?.strength ?? 1} onChange={(e) => edit({ trade: [...w.trade.filter((x) => x !== t), ...(Number(e.target.value) === 1 ? [] : [{ a: c.id, b: o.id, strength: Number(e.target.value) }])] })} className="hud-input !w-28 !py-0 text-[11px]">{[[0.2, 'Little trade'], [1, 'Normal trade'], [2, 'Close trade'], [4, 'Very close']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                })}
                {w.alliances.map((a, i) => (
                  <div key={i} className="mt-1 flex items-center gap-1 text-[11.5px]">
                    <input value={a.name} onChange={(e) => edit({ alliances: w.alliances.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} className="hud-input w-full min-w-0 !py-0 text-[11.5px]" aria-label="Alliance name" />
                    <label className="flex shrink-0 items-center gap-1 text-muted"><input type="checkbox" checked={a.members.includes(c.id)} onChange={(e) => edit({ alliances: w.alliances.map((x, j) => (j === i ? { ...x, members: e.target.checked ? [...x.members, c.id] : x.members.filter((m) => m !== c.id) } : x)) })} /> {c.name} is in</label>
                    <button className="text-faint hover:text-crimson" aria-label="Remove alliance" onClick={() => edit({ alliances: w.alliances.filter((_, j) => j !== i) })}><Trash2 size={11} /></button>
                  </div>
                ))}
                <button className="mt-1 text-[11px] text-accent" onClick={() => edit({ alliances: [...w.alliances, { name: 'New alliance', members: [c.id] }] })}>+ Alliance</button>
              </Section>
              <textarea value={w.notes} onChange={(e) => edit({ notes: e.target.value })} placeholder="Notes about this world" className="hud-input w-full min-w-0 text-[12px]" rows={2} />
              <button className="hud-btn w-full !py-1" onClick={() => void save().then((n) => n && toast('World saved.'))} data-testid="wsim-world-save"><Save size={12} className="mr-1 inline" />{dirty ? 'Save world' : 'Saved'}</button>
              <Section title={`Simulate: what happens if… (${c.name})`}>
                <div className="space-y-1.5">
                  <Pick label="Event" value={String(ev)} onChange={(v) => setEv(Number(v))} options={EVENTS.map(([l], i) => [String(i), l])} testid="wsim-world-event" />
                  <Num label="Simulation length" value={years} onChange={setYears} min={1} max={30} unit="years" />
                  <RunButton busy={busy} onClick={() => void run()} testid="wsim-world-run" />
                </div>
              </Section>
            </>
          )}
        </div>
        <div className="flex min-h-0 flex-col">
          {!w ? <Empty>Start a new world or open a saved one.</Empty> : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5 text-[11.5px]">
                <div className="seg">
                  <button data-active={brush === 'pick'} onClick={() => setBrush('pick')}>Select</button>
                  <button data-active={brush === 'paint'} onClick={() => setBrush('paint')} data-testid="wsim-paint">Paint {c?.name}</button>
                  <button data-active={brush === 'sea'} onClick={() => setBrush('sea')}><Eraser size={11} className="mr-1 inline" />Sea</button>
                </div>
                <span className="rounded-sm border border-amber/60 px-1 text-[10px] text-amber uppercase">fictional</span>
                <span className="text-faint">Dashed lines: closer or weaker trade links.</span>
                {id && <button className="ml-auto flex items-center gap-1 text-muted hover:text-ink" onClick={() => fresh({ ...w, name: `${w.name} (copy)` })}><Copy size={11} /> Duplicate</button>}
              </div>
              <div className={`p-3 ${ran ? 'shrink-0' : ''}`}>
                <canvas ref={canvas} width={GRID.w * 20} height={GRID.h * 20} className={`mx-auto w-full touch-none rounded border border-white/10 ${ran ? 'max-w-[480px]' : 'max-w-[1100px]'} ${brush === 'pick' ? 'cursor-pointer' : 'cursor-crosshair'}`} data-testid="wsim-world-map" onPointerDown={(e) => { painting.current = true; e.currentTarget.setPointerCapture(e.pointerId); at(e) }} onPointerMove={(e) => painting.current && brush !== 'pick' && at(e)} onPointerUp={() => (painting.current = false)} />
              </div>
              {ran && <div className="min-h-[320px] flex-1 border-t border-white/10"><ResultView r={ran} setR={setRan} fictional /></div>}
            </>
          )}
        </div>
      </div>
    </Names.Provider>
  )
}
