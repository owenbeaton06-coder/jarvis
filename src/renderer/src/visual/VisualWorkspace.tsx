// The Visual workspace: explanation (left), the live visualization (center, side by side when
// comparing), model controls (right) and playback (bottom). Every change goes through the main
// process as a validated command, so JARVIS (by voice or chat) and the user drive the same state.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import { BookmarkPlus, ChevronLeft, ChevronRight, Eye, EyeOff, Maximize2, Minimize2, Pause, Play, RotateCcw, RotateCw, Send, Sparkles, Star, Tag, X, ZoomIn, ZoomOut, ArrowUp, ArrowDown, ExternalLink } from 'lucide-react'
import type { Level } from '@shared/visual/spec'
import { derivedFor, type Mode, type VisualCommand, type VisualDoc, type VisualState } from '@shared/visual/doc'
import { call, errText } from '../lib/rpc'
import { send, toast, useStore } from '../state/store'
import { Equation, FlowchartView, GraphView, TableView, ThreeView, TimelineView, type EngineHandle } from './Views'

const ACCURACY: Record<VisualDoc['accuracy'], { label: string; cls: string; hint: string }> = {
  simulation: { label: 'Scientific model', cls: 'border-ok/50 text-ok', hint: 'Computed from the stated equations; see assumptions and limitations.' },
  mathematical: { label: 'Mathematical', cls: 'border-ok/50 text-ok', hint: 'Exact mathematics of the expressions shown.' },
  data: { label: 'Data', cls: 'border-accent/50 text-accent', hint: 'Values from the listed sources.' },
  'educational-approximation': { label: 'Educational approximation', cls: 'border-amber/50 text-amber', hint: 'Simplified to teach the idea; not a precise simulation.' },
  conceptual: { label: 'Conceptual illustration', cls: 'border-amber/50 text-amber', hint: 'An illustration of the idea, not a physical simulation or to scale.' }
}
const MODES: { id: Mode; label: string }[] = [
  { id: 'explore', label: 'Explore' },
  { id: 'guided', label: 'Guided' },
  { id: 'experiment', label: 'Experiment' },
  { id: 'math', label: 'Maths' },
  { id: 'quiz', label: 'Quiz' }
]
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced', 'university']
/** Scrub range (seconds of model time) for analytic animations. */
const DURATION: Record<string, number> = { 'black-hole': 60, 'neutron-star': 30 }

const command = (cmd: VisualCommand, target: 'main' | 'compare' = 'main') => call('visual.command', cmd, target).catch((e) => toast(errText(e), 'error'))

export function VisualWorkspace() {
  const session = useStore((s) => s.visualSession)
  const [full, setFull] = useState(false)
  const engines = useRef<{ main: EngineHandle | null; compare: EngineHandle | null }>({ main: null, compare: null })
  if (!session) return null
  const { doc, state } = session
  const close = () => void call('visual.close')
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="hud-panel flex h-[100dvh] w-full flex-col md:h-[min(900px,94vh)] md:w-[min(1500px,97vw)]">
        <header className="flex flex-wrap items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.12)] px-4 py-2.5">
          <h2 className="font-display text-[14px] tracking-[0.2em] text-accent uppercase">{doc.title}</h2>
          <span className={`rounded-sm border px-1.5 py-0.5 text-[10.5px] ${ACCURACY[doc.accuracy].cls}`} title={ACCURACY[doc.accuracy].hint}>
            {ACCURACY[doc.accuracy].label}
          </span>
          {session.compare && <span className="text-[12.5px] text-muted">vs {session.compare.doc.title}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <select className="hud-input !w-auto !py-1 text-[12.5px]" value={state.level} onChange={(e) => void command({ kind: 'level', level: e.target.value as Level })} aria-label="Explanation level">
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l[0].toUpperCase() + l.slice(1)}
                </option>
              ))}
            </select>
            <button className="hud-btn flex items-center gap-1.5" onClick={() => void call('visual.save').then((l) => toast(`Saved lesson “${l.title}”`), (e) => toast(errText(e), 'error'))} title="Save this lesson (topic, model, parameters, explanation)">
              <BookmarkPlus size={13} /> {session.lessonId ? 'Save' : 'Save lesson'}
            </button>
            {session.compare && (
              <button className="hud-btn" onClick={() => void call('visual.closeCompare')}>
                End comparison
              </button>
            )}
            <button className="hud-btn" onClick={() => setFull(!full)} title={full ? 'Show panels' : 'Visualization only'}>
              {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button className="text-muted hover:text-accent" onClick={close} aria-label="Close the Visual workspace">
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {!full && <ExplanationPanel doc={doc} state={state} engines={engines} since={session.createdAt} />}
          <div className="relative flex min-h-[300px] min-w-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1">
              <Stage doc={doc} state={state} target="main" onEngine={(e) => (engines.current.main = e)} />
              {session.compare && (
                <div className="flex min-w-0 flex-1 flex-col border-l border-[rgba(var(--accent-rgb),0.15)]">
                  <div className="px-3 py-1.5 text-[12px] text-muted">{session.compare.doc.title}</div>
                  <Stage doc={session.compare.doc} state={session.compare.state} target="compare" onEngine={(e) => (engines.current.compare = e)} />
                </div>
              )}
            </div>
            <Playback doc={doc} state={state} engines={engines} />
          </div>
          {!full && <ControlsPanel doc={doc} state={state} engines={engines} compare={session.compare} />}
        </div>
      </div>
    </div>
  )
}

function Stage({ doc, state, target, onEngine }: { doc: VisualDoc; state: VisualState; target: 'main' | 'compare'; onEngine: (e: EngineHandle | null) => void }) {
  const onPick = (id: string | null) => void command({ kind: 'select', component: id }, target)
  const view =
    doc.renderer === 'three' ? (
      <ThreeView doc={doc} state={state} onPick={onPick} onEngine={onEngine} />
    ) : doc.renderer === 'graph2d' ? (
      <GraphView doc={doc} state={state} onPick={onPick} onEngine={onEngine} />
    ) : doc.spec?.format === 'timeline' ? (
      <TimelineView doc={doc} state={state} onPick={onPick} />
    ) : doc.spec?.format === 'flowchart' ? (
      <FlowchartView doc={doc} state={state} onPick={onPick} />
    ) : (
      <TableView doc={doc} />
    )
  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      {view}
      {doc.renderer !== 'dom' && <CameraBar target={target} three={doc.renderer === 'three'} labels={state.labels} />}
    </div>
  )
}

function CameraBar({ target, three, labels }: { target: 'main' | 'compare'; three: boolean; labels: boolean }) {
  const cam = (action: Extract<VisualCommand, { kind: 'camera' }>['action']) => void command({ kind: 'camera', action }, target)
  const B = (p: { title: string; onClick: () => void; children: ReactNode }) => (
    <button title={p.title} aria-label={p.title} onClick={p.onClick} className="grid h-7 min-w-7 place-items-center rounded-sm px-1.5 text-[11px] text-muted hover:bg-white/10 hover:text-accent">
      {p.children}
    </button>
  )
  return (
    <div className="absolute top-2 right-2 flex flex-wrap items-center gap-0.5 rounded-sm border border-white/10 bg-black/50 p-0.5 backdrop-blur">
      {three && (['front', 'top', 'side', 'close', 'wide'] as const).map((v) => <B key={v} title={`${v} view`} onClick={() => cam(v)}>{v}</B>)}
      <B title="Zoom in" onClick={() => cam('zoom-in')}>
        <ZoomIn size={13} />
      </B>
      <B title="Zoom out" onClick={() => cam('zoom-out')}>
        <ZoomOut size={13} />
      </B>
      {three && (
        <>
          <B title="Rotate left" onClick={() => cam('rotate-left')}>
            <RotateCcw size={13} />
          </B>
          <B title="Rotate right" onClick={() => cam('rotate-right')}>
            <RotateCw size={13} />
          </B>
          <B title="Tilt up" onClick={() => cam('rotate-up')}>
            <ArrowUp size={13} />
          </B>
          <B title="Tilt down" onClick={() => cam('rotate-down')}>
            <ArrowDown size={13} />
          </B>
        </>
      )}
      <B title="Reset view" onClick={() => cam('reset')}>
        reset
      </B>
      <B title={labels ? 'Hide labels' : 'Show labels'} onClick={() => void command({ kind: 'labels', on: !labels }, target)}>
        <Tag size={13} className={labels ? 'text-accent' : ''} />
      </B>
    </div>
  )
}

function ExplanationPanel({ doc, state, engines, since }: { doc: VisualDoc; state: VisualState; engines: React.MutableRefObject<{ main: EngineHandle | null }>; since: string }) {
  const messages = useStore((s) => s.messages)
  const [q, setQ] = useState('')
  const selected = doc.components.find((c) => c.id === state.selected)
  const steps = [...doc.steps, ...state.notes.steps]
  const equations = [...doc.equations, ...state.notes.equations]
  const overview = state.notes.overview ?? doc.overviewByLevel?.[state.level] ?? doc.overview
  // Only JARVIS's replies since this lesson opened (not unrelated earlier conversation).
  const lastReply = [...messages].reverse().find((m) => m.role === 'assistant' && m.text && (m as { createdAt?: string }).createdAt! >= since)
  const ask = (text: string) => void send(text)
  void engines
  return (
    <aside className="flex max-h-[45vh] w-full shrink-0 flex-col overflow-y-auto border-b border-[rgba(var(--accent-rgb),0.12)] p-4 lg:max-h-none lg:w-[360px] lg:border-r lg:border-b-0 scroll-thin">
      <div className="mb-3 flex flex-wrap gap-1" role="tablist">
        {MODES.map((m) => (
          <button key={m.id} role="tab" aria-selected={state.mode === m.id} onClick={() => void command(m.id === 'guided' && steps.length ? { kind: 'step', index: state.step } : { kind: 'mode', mode: m.id })} className={`rounded-sm px-2 py-1 font-display text-[9.5px] tracking-[0.14em] uppercase ${state.mode === m.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {m.label}
          </button>
        ))}
      </div>
      {overview && <p className="mb-3 text-[14px] leading-relaxed text-ink/90">{overview}</p>}

      {state.mode === 'guided' && steps.length > 0 && (
        <Section title={`Step ${state.step + 1} of ${steps.length}`}>
          <div className="text-[13.5px] font-semibold text-accent">{steps[state.step]?.title}</div>
          <p className="mt-1 text-[13.5px] leading-relaxed">{steps[state.step]?.text}</p>
          <div className="mt-2 flex gap-1.5">
            <button className="hud-btn flex items-center gap-1" disabled={state.step === 0} onClick={() => void command({ kind: 'step', index: state.step - 1 })}>
              <ChevronLeft size={12} /> Back
            </button>
            <button className="hud-btn primary flex items-center gap-1" disabled={state.step >= steps.length - 1} onClick={() => void command({ kind: 'step', index: state.step + 1 })}>
              Next <ChevronRight size={12} />
            </button>
          </div>
        </Section>
      )}
      {state.mode === 'experiment' && (
        <Section title="Experiment">
          <p className="text-[13px] text-muted">Change a parameter on the right, watch what happens, then ask JARVIS to explain it.</p>
          <button className="hud-btn mt-2" onClick={() => ask(`I just changed the ${doc.title} parameters (${doc.params.map((p) => `${p.label} = ${state.params[p.id]} ${p.unit}`).join(', ')}). Explain what changed and why, at ${state.level} level.`)}>
            Explain what changed
          </button>
        </Section>
      )}
      {state.mode === 'quiz' && (
        <Section title="Knowledge check">
          <button className="hud-btn primary" onClick={() => ask(`Quiz me on the ${doc.title} at ${state.level} level: ask one question about what the visualization shows, wait for my answer, then tell me if I'm right and why.`)}>
            Quiz me
          </button>
        </Section>
      )}
      {(state.mode === 'math' || state.mode === 'explore') && equations.length > 0 && (
        <Section title="Equations">
          {equations.map((e, i) => (
            <div key={i} className="mb-2">
              <Equation latex={e.latex} />
              {e.meaning && <div className="text-[12px] text-muted">{e.meaning}</div>}
            </div>
          ))}
        </Section>
      )}

      {selected && (
        <Section title={selected.label}>
          <p className="text-[13.5px] leading-relaxed">{selected.description}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {[
              ['What is this?', `What is the ${selected.label} in this ${doc.title} visualization?`],
              ['Why?', `Why does the ${selected.label} behave the way it does?`],
              ['What if it changed?', `What would happen to the ${selected.label} if the parameters changed? Show me by changing the model.`],
              ['Simpler', `Explain the ${selected.label} more simply.`],
              ['The maths', `Show me the mathematics behind the ${selected.label}.`],
              ['Real example', `Give me a real-world example of the ${selected.label}.`]
            ].map(([label, text]) => (
              <button key={label} className="rounded-sm border border-white/10 px-2 py-0.5 text-[12px] text-muted hover:border-[rgba(var(--accent-rgb),0.5)] hover:text-accent" onClick={() => ask(text)}>
                {label}
              </button>
            ))}
          </div>
        </Section>
      )}

      {lastReply && (
        <Section title="JARVIS">
          <div className="prose-jarvis max-h-60 overflow-y-auto text-[13.5px] leading-relaxed scroll-thin">
            <ReactMarkdown>{lastReply.text}</ReactMarkdown>
          </div>
        </Section>
      )}
      <form className="mt-2 flex gap-1.5" onSubmit={(e) => (e.preventDefault(), q.trim() && (ask(q.trim()), setQ('')))}>
        <input className="hud-input flex-1 !py-1.5" placeholder={selected ? `Ask about the ${selected.label}…` : 'Ask about this…'} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="hud-btn primary" aria-label="Ask">
          <Send size={13} />
        </button>
      </form>

      {(doc.assumptions.length > 0 || doc.limitations.length > 0) && (
        <Section title="Assumptions & limits">
          {doc.assumptions.map((a, i) => (
            <div key={`a${i}`} className="text-[12.5px] text-muted">• {a}</div>
          ))}
          {doc.limitations.map((a, i) => (
            <div key={`l${i}`} className="text-[12.5px] text-amber/90">• {a}</div>
          ))}
        </Section>
      )}
      {doc.sources.length > 0 && (
        <Section title={doc.sourcesCurated ? 'Sources' : 'Sources (given by JARVIS — verify)'}>
          {doc.sources.map((s, i) => (
            <button key={i} onClick={() => void call('app.openExternal', s.url)} className="flex items-center gap-1 text-left text-[12.5px] text-accent hover:underline">
              <ExternalLink size={11} /> {s.title}
            </button>
          ))}
        </Section>
      )}
    </aside>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3 border-t border-white/5 pt-3">
      <div className="hud-label mb-1.5">{title}</div>
      {children}
    </section>
  )
}

function ControlsPanel({ doc, state, engines, compare }: { doc: VisualDoc; state: VisualState; engines: React.MutableRefObject<{ main: EngineHandle | null; compare: EngineHandle | null }>; compare: { doc: VisualDoc; state: VisualState } | null }) {
  const [live, setLive] = useState<{ label: string; value: string }[]>([])
  useEffect(() => {
    const t = setInterval(() => setLive(engines.current.main?.live() ?? []), 500)
    return () => clearInterval(t)
  }, [doc])
  const derived = useMemo(() => derivedFor(doc, state), [doc, state.params])
  return (
    <aside className="flex max-h-[45vh] w-full shrink-0 flex-col overflow-y-auto border-t border-[rgba(var(--accent-rgb),0.12)] p-4 lg:max-h-none lg:w-[310px] lg:border-t-0 lg:border-l scroll-thin">
      <Params doc={doc} state={state} target="main" />
      {(derived.length > 0 || live.length > 0) && (
        <Section title="Values">
          {[...derived, ...live].map((d) => (
            <div key={d.label} className="flex justify-between gap-3 text-[12.5px]">
              <span className="text-muted">{d.label}</span>
              <span className="data text-right">{d.value}</span>
            </div>
          ))}
        </Section>
      )}
      <Components doc={doc} state={state} target="main" />
      {compare && (
        <>
          <div className="mt-4 hud-label">{compare.doc.title}</div>
          <Params doc={compare.doc} state={compare.state} target="compare" />
          {derivedFor(compare.doc, compare.state).length > 0 && (
            <Section title="Values">
              {derivedFor(compare.doc, compare.state).map((d) => (
                <div key={d.label} className="flex justify-between gap-3 text-[12.5px]">
                  <span className="text-muted">{d.label}</span>
                  <span className="data text-right">{d.value}</span>
                </div>
              ))}
            </Section>
          )}
          <Components doc={compare.doc} state={compare.state} target="compare" />
        </>
      )}
    </aside>
  )
}

function Params({ doc, state, target }: { doc: VisualDoc; state: VisualState; target: 'main' | 'compare' }) {
  if (!doc.params.length) return null
  return (
    <Section title="Parameters">
      {doc.params.map((p) => (
        <ParamSlider key={p.id} p={p} value={state.params[p.id]} onCommit={(v) => void command({ kind: 'param', id: p.id, value: v }, target)} />
      ))}
    </Section>
  )
}

function ParamSlider({ p, value, onCommit }: { p: VisualDoc['params'][number]; value: number; onCommit: (v: number) => void }) {
  const [v, setV] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setV(value), [value])
  // Logarithmic sliders for quantities spanning many orders of magnitude (e.g. mass 1 … 10¹⁰ M☉).
  const toSlider = (x: number) => (p.log ? Math.log10(x) : x)
  const fromSlider = (s: number) => (p.log ? Number((10 ** s).toPrecision(3)) : Math.round(s / p.step) * p.step)
  const change = (s: number) => {
    const x = Math.min(p.max, Math.max(p.min, fromSlider(s)))
    setV(x)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => onCommit(x), 60)
  }
  return (
    <label className="mb-2 block">
      <div className="flex justify-between text-[12.5px]">
        <span>{p.label}</span>
        <span className="data text-accent">
          {v.toLocaleString('en-CA', { maximumSignificantDigits: 4 })} {p.unit}
        </span>
      </div>
      <input type="range" className="w-full accent-[var(--accent)]" min={toSlider(p.min)} max={toSlider(p.max)} step={p.log ? 0.01 : p.step} value={toSlider(v)} onChange={(e) => change(Number(e.target.value))} />
    </label>
  )
}

function Components({ doc, state, target }: { doc: VisualDoc; state: VisualState; target: 'main' | 'compare' }) {
  if (!doc.components.length) return null
  return (
    <Section title="Components">
      {doc.components.map((c) => {
        const hidden = state.hidden.includes(c.id)
        const lit = state.highlighted.includes(c.id)
        return (
          <div key={c.id} className={`flex items-center gap-1.5 rounded-sm px-1 py-0.5 ${state.selected === c.id ? 'bg-accent-soft' : ''}`}>
            <button className={`min-w-0 flex-1 truncate text-left text-[13px] ${state.selected === c.id ? 'text-accent' : 'hover:text-accent'}`} onClick={() => void command({ kind: 'select', component: state.selected === c.id ? null : c.id }, target)} title={c.description}>
              {c.label}
            </button>
            <button title={lit ? 'Remove highlight' : 'Highlight'} onClick={() => void command({ kind: 'highlight', component: c.id, on: !lit }, target)} className={lit ? 'text-amber' : 'text-faint hover:text-amber'}>
              <Star size={12} />
            </button>
            <button title={hidden ? 'Show' : 'Hide'} onClick={() => void command({ kind: 'visibility', component: c.id, visible: hidden }, target)} className={hidden ? 'text-faint' : 'text-muted hover:text-accent'}>
              {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
          </div>
        )
      })}
    </Section>
  )
}

function Playback({ doc, state, engines }: { doc: VisualDoc; state: VisualState; engines: React.MutableRefObject<{ main: EngineHandle | null; compare: EngineHandle | null }> }) {
  const [t, setT] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setT(engines.current.main?.time() ?? 0), 200)
    return () => clearInterval(id)
  }, [])
  const steps = doc.steps.length + state.notes.steps.length
  if (!doc.animated && !steps) return null
  const duration = doc.template === 'projectile' ? 12 : (DURATION[doc.template ?? ''] ?? 60)
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[rgba(var(--accent-rgb),0.12)] px-3 py-2">
      {doc.animated && (
        <>
          <button className="hud-btn flex items-center gap-1" onClick={() => void command({ kind: state.playing ? 'pause' : 'play' })} aria-label={state.playing ? 'Pause' : 'Play'}>
            {state.playing ? <Pause size={12} /> : <Play size={12} />}
          </button>
          <button className="hud-btn" onClick={() => (engines.current.main?.restart(), engines.current.compare?.restart())} title="Restart from the beginning (keeps your parameters)">
            Restart
          </button>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={state.speed} onChange={(e) => void command({ kind: 'speed', value: Number(e.target.value) })} aria-label="Animation speed">
            {[0.25, 0.5, 1, 2, 4, 8].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          {doc.scrubbable ? (
            <input type="range" className="min-w-[120px] flex-1 accent-[var(--accent)]" min={0} max={duration} step={0.05} value={Math.min(duration, t)} onChange={(e) => void command({ kind: 'seek', t: Number(e.target.value) })} aria-label="Timeline" />
          ) : (
            <span className="flex-1 text-[11.5px] text-faint">Live simulation: restart to replay (time can’t be scrubbed backwards)</span>
          )}
          <span className="data w-16 text-right text-[11.5px] text-muted">{t.toFixed(1)} s</span>
        </>
      )}
      {steps > 0 && (
        <div className="ml-auto flex items-center gap-1">
          <button className="hud-btn !px-2" onClick={() => void command({ kind: 'step', index: Math.max(0, state.step - 1) })} title="Previous step">
            <ChevronLeft size={12} />
          </button>
          <span className="text-[12px] text-muted">
            <Sparkles size={11} className="mr-1 inline" />
            Step {state.step + 1}/{steps}
          </span>
          <button className="hud-btn !px-2" onClick={() => void command({ kind: 'step', index: state.step + 1 })} title="Next step">
            <ChevronRight size={12} />
          </button>
        </div>
      )}
    </div>
  )
}
