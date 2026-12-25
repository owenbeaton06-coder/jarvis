import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MessageSquare, Search, X } from 'lucide-react'
import { send, useStore } from '../state/store'
import { BASIS, OBJECTS, SOURCES, TIMELINE, UNCERTAINTY, type Obj, type Scale } from './data'
import { CASES, TOPICS, type Tag } from './library'
import { createScene, type Mode, type Options } from './scene'
import { shortName } from '@shared/weather'
import { usePlaces, viewPlace } from '../components/places'
import { EarthWeather } from './EarthWeather'
import './cosmos.css'

type View = 'universe' | 'galaxy' | 'solar' | 'explore' | 'learning' | 'investigations' | 'missions' | 'map' | 'timeline' | 'weather'
const NAV: [View, string][] = [['universe', 'Universe'], ['galaxy', 'Milky Way'], ['solar', 'Solar System'], ['weather', 'Earth Weather'], ['explore', 'Explore'], ['learning', 'Learning'], ['investigations', 'Investigations'], ['missions', 'Missions'], ['map', 'Knowledge Map'], ['timeline', 'Timeline']]
const byId = new Map(OBJECTS.map((o) => [o.id, o]))
const TAG: Record<Tag, string> = { Verified: '#4ade9a', Supported: '#5fb8ff', Unconfirmed: '#ffcf5f', Speculation: '#b79cff', False: '#ff6b6b' }
const stored = <T,>(k: string, d: T): T => {
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }
  } catch {
    return d
  }
}
const ask = (context: string, q: string) => {
  useStore.setState({ cosmosChat: true, cosmosContext: null })
  void send(`In COSMOS I am looking at ${context}. ${q} Separate what is measured from what is uncertain.`)
}

const H = ({ children }: { children: ReactNode }) => <h4 className="mt-4 mb-1 font-display text-[10px] tracking-[0.22em] text-[#7fd4ff] uppercase">{children}</h4>

function Cutaway({ layers }: { layers: [string, number, string][] }) {
  return (
    <div className="flex items-center gap-3">
      <svg width="120" height="120" viewBox="-60 -60 120 120">
        {[...layers].reverse().map(([name, f, color]) => (
          <circle key={name} r={f * 58} fill={color} opacity={0.92} stroke="#01030a" strokeWidth={0.6} />
        ))}
        <path d="M0 0 L0 -60 A60 60 0 0 0 -60 0 Z" fill="rgba(1,3,10,0.35)" />
      </svg>
      <ul className="text-[11.5px]">
        {[...layers].reverse().map(([name, f, color]) => (
          <li key={name}>
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: color }} />
            {name} <span className="text-faint">to {Math.round(f * 100)}% of radius</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Profile({ o, onClose, onTopic, compare }: { o: Obj; onClose: () => void; onTopic: (id: string) => void; compare: (id: string) => void }) {
  const [tab, setTab] = useState<'Overview' | 'Structure' | 'Science' | 'Exploration'>('Overview')
  const [other, setOther] = useState('')
  const b = other ? byId.get(other) : null
  return (
    <aside className="cosmos-panel absolute top-3 right-3 bottom-3 z-20 flex w-[330px] flex-col" data-testid="cosmos-profile">
      <div className="flex items-start gap-2 px-4 pt-3">
        <div>
          <div className="font-display text-[17px] tracking-[0.12em] text-white uppercase">{o.name}</div>
          <div className="text-[11.5px] text-muted">{o.cls}</div>
        </div>
        <button className="ml-auto text-muted hover:text-white" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <div className="mx-4 mt-2 rounded border border-[#7fd4ff]/25 px-2 py-1 text-[10.5px] text-[#a9dcff]">{BASIS[o.basis]}{o.scale === 'solar' && o.r && !o.tex ? '. Surface drawn here is artistic.' : ''}</div>
      <nav className="mt-2 flex gap-1 border-b border-white/10 px-3">
        {(['Overview', 'Structure', 'Science', 'Exploration'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`px-1.5 pb-1.5 text-[11px] ${tab === t ? 'border-b border-[#7fd4ff] text-white' : 'text-muted'}`}>
            {t}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-[12.5px] leading-relaxed text-[#cfdbea] scroll-thin">
        {tab === 'Overview' && (
          <>
            <p className="mt-3">{o.simple}</p>
            <table className="mt-3 w-full text-[11.5px]">
              <tbody>
                {o.stats.map(([k, v]) => (
                  <tr key={k} className="border-b border-white/[0.06]">
                    <td className="py-1 pr-2 text-muted">{k}</td>
                    <td>{v}</td>
                  </tr>
                ))}
                {o.r && (
                  <tr>
                    <td className="py-1 pr-2 text-muted">Mean radius</td>
                    <td>{o.r.toLocaleString()} km</td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="mt-1 text-[10px] text-faint">≈ marks an estimate; other values are measurements.</div>
            {UNCERTAINTY[o.id] && (
              <>
                <H>With uncertainty</H>
                {UNCERTAINTY[o.id].map(([k, v]) => (
                  <div key={k} className="text-[11.5px]"><span className="text-muted">{k}:</span> {v}</div>
                ))}
              </>
            )}
            {o.r && (
              <>
                <H>Compare</H>
                <select className="hud-input !py-1 text-[12px]" value={other} onChange={(e) => (setOther(e.target.value), compare(e.target.value))}>
                  <option value="">Choose a body…</option>
                  {OBJECTS.filter((x) => x.r && x.id !== o.id).map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
                </select>
                {b?.r && (
                  <svg viewBox="0 0 280 130" className="mt-2 w-full" data-testid="cosmos-compare">
                    {[o, b].map((x, i) => {
                      const size = Math.max((x.r! / Math.max(o.r!, b.r!)) * 55, 0.7)
                      return (
                        <g key={i}>
                          <circle cx={i ? 210 : 70} cy={62} r={size} fill={x.color} />
                          <text x={i ? 210 : 70} y={126} textAnchor="middle" fill="#cfdbea" fontSize="10">{x.name}</text>
                        </g>
                      )
                    })}
                  </svg>
                )}
                {b?.r && (
                  <div className="mt-2 text-[11.5px]">
                    {o.name} is {o.r >= b.r ? `${(o.r / b.r).toFixed(1)}× wider than` : `${(b.r / o.r).toFixed(1)}× narrower than`} {b.name}, with {((o.r / b.r) ** 3).toPrecision(2)}× the volume.
                  </div>
                )}
              </>
            )}
          </>
        )}
        {tab === 'Structure' && (o.layers ? <div className="mt-3"><Cutaway layers={o.layers} /><div className="mt-2 text-[10px] text-faint">Conceptual cutaway from interior models.</div></div> : <p className="mt-3 text-muted">No interior model is stored for this object.</p>)}
        {tab === 'Science' && (
          <>
            <H>What we know</H>
            <p>{o.deep}</p>
            <H>What we do not know</H>
            <p>{o.open}</p>
            {o.history && (<><H>Discovery and history</H><p>{o.history}</p></>)}
            {o.topic && <button className="hud-btn mt-3 !text-[11px]" onClick={() => onTopic(o.topic!)}>Learn: {TOPICS.find((t) => t.id === o.topic)?.title}</button>}
            <H>Source</H>
            <a className="text-[#7fd4ff] hover:underline" href={SOURCES[o.src][1]} target="_blank" rel="noreferrer">{SOURCES[o.src][0]}</a>
          </>
        )}
        {tab === 'Exploration' && (o.missions ? <ul className="mt-3 space-y-2">{o.missions.map(([n, y, d]) => <li key={n}><span className="text-white">{n}</span> <span className="text-faint">{y}</span><div className="text-muted">{d}</div></li>)}</ul> : <p className="mt-3 text-muted">No dedicated mission is recorded here.</p>)}
      </div>
      <div className="flex flex-wrap gap-1 border-t border-white/10 p-2.5">
        {['How did this form?', 'What would happen if I approached it?', 'Explain it at an advanced level.', 'What remains unknown?'].map((q) => (
          <button key={q} className="hud-btn !py-0.5 !text-[10.5px]" onClick={() => ask(`${o.name} (${o.cls})`, q)}>
            <MessageSquare size={10} className="mr-1 inline" />
            {q.replace(' at an advanced level.', ' (advanced)')}
          </button>
        ))}
      </div>
    </aside>
  )
}

function Learning({ topic, setTopic }: { topic: string; setTopic: (t: string) => void }) {
  const [done, setDone] = useState(() => stored<Record<string, boolean>>('cosmos.progress', {}))
  const [level, setLevel] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const t = TOPICS.find((x) => x.id === topic) ?? TOPICS[0]
  const answer = (i: number) => {
    setPicked(i)
    if (i !== t.quiz[2]) return
    const n = { ...done, [t.id]: true }
    setDone(n)
    localStorage.setItem('cosmos.progress', JSON.stringify(n))
  }
  return (
    <div className="flex h-full min-h-0" data-testid="cosmos-learning">
      <ol className="w-56 shrink-0 overflow-y-auto border-r border-white/10 p-3 text-[12.5px] scroll-thin">
        <div className="mb-2 text-[10.5px] text-faint">{Object.keys(done).length} of {TOPICS.length} mastered</div>
        {TOPICS.map((x) => (
          <li key={x.id}>
            <button className={`w-full rounded px-2 py-1 text-left ${x.id === t.id ? 'bg-white/10 text-white' : 'text-muted'}`} onClick={() => (setTopic(x.id), setPicked(null))}>
              {done[x.id] ? '✓ ' : ''}{x.title}
            </button>
          </li>
        ))}
      </ol>
      <div className="min-w-0 flex-1 overflow-y-auto p-6 scroll-thin">
        <h3 className="font-display text-[22px] tracking-[0.1em] text-white uppercase">{t.title}</h3>
        <div className="mt-3 flex gap-1">
          {['Beginner', 'Intermediate', 'Advanced'].map((l, i) => (
            <button key={l} className={`hud-btn !py-1 !text-[11px] ${level === i ? 'primary' : ''}`} onClick={() => setLevel(i)}>{l}</button>
          ))}
        </div>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#dbe7f5]">{t.levels[level]}</p>
        <H>Knowledge check</H>
        <div className="text-[13px]">{t.quiz[0]}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {t.quiz[1].map((a, i) => (
            <button key={a} className="hud-btn !text-[12px]" style={picked === i ? { borderColor: i === t.quiz[2] ? '#4ade9a' : '#ff6b6b' } : undefined} onClick={() => answer(i)}>{a}</button>
          ))}
        </div>
        <H>Continue to</H>
        <div className="flex flex-wrap gap-2">
          {t.next.map((n) => (
            <button key={n} className="hud-btn !text-[12px]" onClick={() => (setTopic(n), setPicked(null))}>→ {TOPICS.find((x) => x.id === n)!.title}</button>
          ))}
          <button className="hud-btn !text-[12px]" onClick={() => ask(`the learning topic “${t.title}”`, 'Teach me this with an example.')}>Ask JARVIS</button>
        </div>
        <H>Objects to see</H>
        <div className="flex flex-wrap gap-2 text-[12px]">
          {OBJECTS.filter((o) => o.topic === t.id).map((o) => <span key={o.id} className="rounded border border-white/10 px-2 py-0.5">{o.name}</span>)}
        </div>
      </div>
    </div>
  )
}

function Investigations() {
  const [id, setId] = useState(CASES[0].id)
  const k = CASES.find((x) => x.id === id)!
  const Side = ({ title, items }: { title: string; items: [Tag, string][] }) => (
    <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
      <H>{title}</H>
      <ul className="space-y-2">
        {items.map(([tag, text]) => (
          <li key={text}>
            <span className="mr-2 rounded border px-1.5 text-[9.5px] uppercase" style={{ color: TAG[tag], borderColor: `${TAG[tag]}55` }}>{tag === 'False' ? 'Demonstrably false' : tag}</span>
            {text}
          </li>
        ))}
      </ul>
    </div>
  )
  return (
    <div className="flex h-full min-h-0" data-testid="cosmos-investigations">
      <ul className="w-56 shrink-0 overflow-y-auto border-r border-white/10 p-3 text-[12.5px] scroll-thin">
        {CASES.map((x) => (
          <li key={x.id}>
            <button className={`w-full rounded px-2 py-1 text-left ${x.id === id ? 'bg-white/10 text-white' : 'text-muted'}`} onClick={() => setId(x.id)}>{x.title}</button>
          </li>
        ))}
      </ul>
      <div className="min-w-0 flex-1 overflow-y-auto p-6 text-[12.5px] leading-relaxed text-[#cfdbea] scroll-thin">
        <h3 className="font-display text-[20px] tracking-[0.1em] text-white uppercase">{k.title}</h3>
        <p className="mt-1 text-[14px]">{k.claim}</p>
        <div className="mt-2 text-[12px] text-[#a9dcff]">Assessment: {k.verdict} · confidence: {k.confidence}</div>
        <H>Origin</H><p>{k.origin}</p>
        <H>Why people find it persuasive</H><p>{k.why}</p>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <Side title="Evidence for" items={k.pro} />
          <Side title="Evidence against" items={k.con} />
        </div>
        <H>What scientists think</H><p>{k.consensus}</p>
        <H>Still unknown</H><p>{k.unknown}</p>
        <H>What would establish it</H><p>{k.needed}</p>
        <H>Sources</H>
        <ul>{k.sources.map(([n, d, w]) => <li key={n}>{n} <span className="text-faint">({d}) — {w}</span></li>)}</ul>
        <button className="hud-btn mt-3 !text-[11px]" onClick={() => ask(`the investigation “${k.title}”`, 'Walk me through the evidence for and against it, and do not invent any.')}>Ask JARVIS about the evidence</button>
      </div>
    </div>
  )
}

export function Cosmos() {
  const [view, setView] = useState<View>('solar')
  const [scale, setScale] = useState<Scale>('solar')
  const [mode, setMode] = useState<Mode>('educational')
  const [options, setOptions] = useState<Options>(() => stored<Options>('cosmos.options', { orbits: true, labels: true, motion: true, quality: 'high' }))
  const [selected, setSelected] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [topic, setTopic] = useState(TOPICS[0].id)
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const scene = useRef<ReturnType<typeof createScene> | null>(null)
  const [failed, setFailed] = useState(false)
  const chat = useStore((s) => s.cosmosChat)
  const o = selected ? byId.get(selected) : null
  const show3d = view === 'solar' || view === 'galaxy' || view === 'universe' || view === 'weather'
  const { places, active } = usePlaces()
  const pins = useMemo(() => (view === 'weather' ? places.map((p) => ({ key: p.key, text: `${shortName(p.place)}${p.weather ? ` ${Math.round(p.weather.temperature)}°` : ''}`, lat: p.place.latitude, lon: p.place.longitude })) : []), [view, JSON.stringify(places.map((p) => [p.key, p.weather?.temperature]))])
  // Typed chat messages also carry what is selected.
  useEffect(() => {
    useStore.setState({ cosmosContext: o ? `${o.name} (${o.cls})` : null })
  }, [o])

  const select = (id: string) => {
    const obj = byId.get(id)
    if (!obj) return
    setScale(obj.scale)
    setView(obj.scale)
    setSelected(id)
    setQ('')
  }
  const selectRef = useRef(select)
  // Clicking the globe while reading the weather keeps the weather open.
  selectRef.current = (id) => (view === 'weather' && id === 'earth' ? undefined : select(id))
  useEffect(() => {
    try {
      scene.current = createScene(host.current!, labels.current!, (id) => selectRef.current(id), viewPlace)
    } catch {
      setFailed(true)
    }
    return () => {
      scene.current?.dispose()
      scene.current = null
      useStore.setState({ cosmosChat: false, cosmosContext: null })
    }
  }, [])
  useEffect(() => {
    scene.current?.set({ scale, mode, options, selected, pins, pin: active?.key ?? null })
    localStorage.setItem('cosmos.options', JSON.stringify(options))
  }, [scale, mode, options, selected, pins, active?.key])
  const found = useMemo(() => (q.trim() ? OBJECTS.filter((x) => `${x.name} ${x.cls}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []), [q])
  const missions = useMemo(() => OBJECTS.flatMap((x) => (x.missions ?? []).map((m) => ({ o: x, m }))).sort((a, b) => a.m[1].localeCompare(b.m[1])), [])
  const toggle = (k: 'orbits' | 'labels' | 'motion') => setOptions({ ...options, [k]: !options[k] })

  return (
    <div className="cosmos relative flex min-h-0 flex-1 flex-col bg-[#01030a]" data-testid="cosmos">
      <header className="z-30 flex flex-wrap items-center gap-1 border-b border-white/[0.07] px-3 py-2">
        <span className="mr-3 font-display text-[13px] tracking-[0.5em] text-white">COSMOS</span>
        {NAV.map(([id, name]) => (
          <button key={id} data-testid={`cosmos-nav-${id}`} onClick={() => { setView(id); if (id === 'solar' || id === 'galaxy' || id === 'universe') { setScale(id); setSelected(null) } if (id === 'weather') { setScale('solar'); setMode('educational'); setSelected('earth') } }} className={`rounded px-2 py-1 text-[11px] tracking-[0.08em] ${view === id ? 'bg-[#7fd4ff]/12 text-white' : 'text-muted hover:text-white'}`}>
            {name}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={12} className="absolute top-2 left-2 text-faint" />
          <input className="hud-input !w-48 !py-1 !pl-7 text-[12px]" placeholder="Search the cosmos" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && found[0] && select(found[0].id)} data-testid="cosmos-search" />
          {found.length > 0 && (
            <ul className="cosmos-panel absolute right-0 z-40 mt-1 w-64 p-1 text-[12px]">
              {found.map((x) => (
                <li key={x.id}><button className="w-full rounded px-2 py-1 text-left hover:bg-white/10" onClick={() => select(x.id)}>{x.name} <span className="text-faint">{x.cls}</span></button></li>
              ))}
            </ul>
          )}
        </div>
        <button className={`hud-btn !py-1 !text-[11px] ${chat ? 'primary' : ''}`} onClick={() => useStore.setState({ cosmosChat: !chat })}>JARVIS</button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={host} className="absolute inset-0" data-testid="cosmos-canvas" />
        <div ref={labels} className={`absolute inset-0 overflow-hidden ${show3d ? '' : 'hidden'}`} style={{ pointerEvents: 'none' }} />
        {failed && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">3D graphics are unavailable here; the library still works.</div>}
        {show3d && (
          <>
            <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-1">
              {view === 'solar' && (['educational', 'proportional', 'cinematic'] as const).map((m) => (
                <button key={m} className={`hud-btn !py-1 !text-[10.5px] ${mode === m ? 'primary' : ''}`} onClick={() => setMode(m)}>{m === 'proportional' ? 'To scale' : m}</button>
              ))}
              {(['orbits', 'labels', 'motion'] as const).map((k) => (
                <button key={k} className={`hud-btn !py-1 !text-[10.5px] ${options[k] ? '' : 'opacity-40'}`} onClick={() => toggle(k)}>{k}</button>
              ))}
              <button className="hud-btn !py-1 !text-[10.5px]" onClick={() => setOptions({ ...options, quality: options.quality === 'high' ? 'low' : 'high' })}>Quality: {options.quality}</button>
              {selected && view !== 'weather' && <button className="hud-btn !py-1 !text-[10.5px]" onClick={() => setSelected(null)}>Release view</button>}
            </div>
            <div className="pointer-events-none absolute top-2 left-3 z-10 max-w-[52%] text-[10.5px] text-[#8fb4d8]" data-testid="cosmos-notice">
              {view === 'weather' ? 'Live weather from Open-Meteo. Pins are at real positions; the light and clouds on this globe are not live.' : view === 'solar' ? (mode === 'proportional' ? 'Sizes and distances are to one scale, so planets are tiny: use the labels to travel. Orbits are simplified to circles; time is sped up.' : 'Not to scale: sizes and distances are compressed and time is sped up. Positions are approximate.') : view === 'galaxy' ? 'A model of the Milky Way. Star positions are statistical; marker positions are schematic.' : 'A statistical model of large-scale structure; not a map. Positions are schematic.'}
            </div>
            <div className="pointer-events-none absolute right-3 bottom-1 z-0 text-[9px] text-white/30">Textures: Solar System Scope, CC BY 4.0</div>
          </>
        )}
        {view === 'weather' && <EarthWeather />}
        {show3d && view !== 'weather' && o && <Profile o={o} key={o.id} onClose={() => setSelected(null)} onTopic={(t) => (setTopic(t), setView('learning'))} compare={() => undefined} />}
        {!show3d && (
          <div className="cosmos-sheet absolute inset-0 z-20 overflow-hidden">
            {view === 'learning' && <Learning topic={topic} setTopic={setTopic} />}
            {view === 'investigations' && <Investigations />}
            {view === 'explore' && (
              <div className="h-full overflow-y-auto p-5 scroll-thin" data-testid="cosmos-explore">
                {(['solar', 'galaxy', 'universe'] as const).map((s) => (
                  <div key={s} className="mb-4">
                    <H>{s === 'solar' ? 'Solar System' : s === 'galaxy' ? 'Milky Way' : 'Universe'}</H>
                    <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                      {OBJECTS.filter((x) => x.scale === s).map((x) => (
                        <button key={x.id} onClick={() => select(x.id)} className="flex items-center gap-2 rounded border border-white/[0.07] px-2.5 py-1.5 text-left text-[12px] hover:border-[#7fd4ff]/50">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: x.color, boxShadow: `0 0 8px ${x.color}` }} />
                          <span className="text-white">{x.name}</span> <span className="truncate text-faint">{x.cls}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {view === 'missions' && (
              <div className="h-full overflow-y-auto p-5 text-[12.5px] scroll-thin" data-testid="cosmos-missions">
                {missions.map(({ o: x, m }) => (
                  <button key={x.id + m[0]} onClick={() => select(x.id)} className="flex w-full gap-3 border-b border-white/[0.05] py-1.5 text-left hover:bg-white/[0.04]">
                    <span className="w-14 text-faint tabular-nums">{m[1]}</span><span className="w-56 text-white">{m[0]}</span><span className="w-28 text-[#7fd4ff]">{x.name}</span><span className="text-muted">{m[2]}</span>
                  </button>
                ))}
              </div>
            )}
            {view === 'timeline' && (
              <ol className="h-full overflow-y-auto p-8 scroll-thin" data-testid="cosmos-timeline">
                {TIMELINE.map(([when, what, how]) => (
                  <li key={what} className="relative ml-3 border-l border-[#7fd4ff]/30 pb-5 pl-6">
                    <span className="absolute top-1 -left-[5px] h-2.5 w-2.5 rounded-full bg-[#7fd4ff]" />
                    <div className="text-[10.5px] tracking-[0.14em] text-[#7fd4ff] uppercase">{when}</div>
                    <div className="text-[15px] text-white">{what}</div>
                    <div className="text-[11.5px] text-muted">{how}</div>
                  </li>
                ))}
              </ol>
            )}
            {view === 'map' && (
              <div className="h-full overflow-y-auto p-5 scroll-thin" data-testid="cosmos-map">
                <svg viewBox="0 0 800 560" className="mx-auto h-full max-h-[620px] w-full">
                  {TOPICS.flatMap((t, i) => t.next.map((n) => {
                    const at = (j: number) => [400 + Math.cos((j / TOPICS.length) * 2 * Math.PI) * 270, 280 + Math.sin((j / TOPICS.length) * 2 * Math.PI) * 220]
                    const [a, b] = [at(i), at(TOPICS.findIndex((x) => x.id === n))]
                    return <path key={t.id + n} d={`M${a} Q400,280 ${b}`} fill="none" stroke="#3b6f9f" strokeOpacity={0.6} />
                  }))}
                  {TOPICS.map((t, i) => {
                    const x = 400 + Math.cos((i / TOPICS.length) * 2 * Math.PI) * 270, y = 280 + Math.sin((i / TOPICS.length) * 2 * Math.PI) * 220
                    return (
                      <g key={t.id} className="cursor-pointer" onClick={() => (setTopic(t.id), setView('learning'))}>
                        <circle cx={x} cy={y} r={8} fill="#7fd4ff" />
                        <text x={x} y={y + 24} textAnchor="middle" fill="#dbe7f5" fontSize="12">{t.title}</text>
                      </g>
                    )
                  })}
                </svg>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
