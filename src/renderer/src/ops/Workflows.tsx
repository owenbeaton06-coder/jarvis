// WORKFLOWS: a list, a builder where you draw the steps, and the history of every run.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { blankGraph, NODES, PORT_LABEL, portsOf, TEMPLATES, triggerOf, type FlowGraph, type FlowNode, type FlowRun, type NodeType, type Port, type Problem, type StepState } from '@shared/ops/flow'
import { EVENTS, type EventType } from '@shared/ops/events'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { doIt, Small } from '../security/ui'
import { Box, input, Nothing, State, useOps } from './ui'
import { Questions } from './Operations'
import { go } from './nav'

const W = 176, H = 64
const TONE: Record<string, string> = { Start: '#4cc3ff', Logic: '#b79cf5', Data: '#4fd1a5', Actions: '#e0a83a' }
const RUN = { running: ['ok', 'Running'], waiting: ['warn', 'Waiting'], done: ['ok', 'Finished'], failed: ['bad', 'Failed'], cancelled: ['off', 'Stopped'] } as const
const STEP: Record<StepState['status'], string> = { pending: 'not yet', running: 'running', waiting: 'waiting', retrying: 'trying again', done: 'done', failed: 'failed', skipped: 'not needed' }
const STEP_TONE: Record<StepState['status'], string> = { pending: '#3d5560', running: '#4cc3ff', waiting: '#e0a83a', retrying: '#e0a83a', done: '#4fd1a5', failed: '#f0525f', skipped: '#3d5560' }
export const startText = (g: FlowGraph): string => { const t = triggerOf(g); return t.on === 'manual' ? 'Starts when you press Run' : t.on === 'schedule' ? `Runs on a schedule: ${t.schedule}` : `Starts when: ${EVENTS[t.on as EventType]?.label ?? t.on}` }
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** What a step does, in its own words, so a drawing can be read without opening every step. */
const gist = (n: FlowNode): string => { const c = n.config; const t = n.type === 'trigger' ? (c.on === 'manual' ? 'when I press Run' : c.on === 'schedule' ? c.schedule : EVENTS[c.on as EventType]?.label) : n.type === 'delay' ? `${c.amount ?? '?'} ${c.unit ?? ''}` : c.title || c.question || c.prompt || c.objective || c.tool?.replace(/_/g, ' ') || c.rules?.replace(/\s*\|\s*/g, ' ') || c.text || c.path || c.name || c.input; return t?.trim() || (NODES[n.type].fields.some((f) => f.required) ? 'not filled in' : NODES[n.type].label) }
type Page = { p: 'list' } | { p: 'edit'; id: number | null } | { p: 'run'; id: number }
export function Workflows({ open }: { open: string | null }) {
  const [page, setPage] = useState<Page>({ p: 'list' })
  useEffect(() => { if (open?.startsWith('run:')) setPage({ p: 'run', id: Number(open.slice(4)) }); else if (open && Number(open)) setPage({ p: 'edit', id: Number(open) }) }, [open])
  const back = () => setPage({ p: 'list' })
  return page.p === 'edit' ? <Builder key={page.id ?? 'new'} id={page.id} back={back} saved={(id) => setPage({ p: 'edit', id })} run={(id) => setPage({ p: 'run', id })} /> : page.p === 'run' ? <Run id={page.id} back={back} open={(id) => setPage({ p: 'run', id })} /> : <List go={setPage} />
}

function List({ go: to }: { go: (p: Page) => void }) {
  const [flows, load, err] = useOps(() => call('ops.flows'))
  const [runs] = useOps(() => call('ops.runs'), [], 10_000)
  const [qs, loadQ] = useOps(() => call('ops.questions'), [], 10_000)
  const [rules] = useOps(() => call('auto.rules').catch(() => null))
  const [sure, setSure] = useState<number | null>(null)
  const start = async (id: number, test: boolean) => { try { to({ p: 'run', id: await call('ops.runFlow', id, test) }) } catch (e) { toast(errText(e), 'error') } }
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scroll-thin" data-testid="flows-page">
      <Questions qs={qs ?? []} done={loadQ} />
      <Box title="Your workflows" right={<Small testid="flow-new" onClick={() => to({ p: 'edit', id: null })}><Plus size={12} className="mr-1 inline" />New</Small>}>
        {err ? <Nothing>{err}</Nothing> : !flows ? <Nothing>Reading…</Nothing> : !flows.length ? <Nothing>None yet. Start from a ready-made one below, or draw your own.</Nothing> : (
          <ul className="divide-y divide-white/10">{flows.map((f) => {
            const stop = f.problems.filter((p) => !p.warn)
            return <li key={f.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="flow-row">
              <div className="min-w-[240px] flex-1"><button className="text-left text-[13.5px] text-ink hover:text-accent" onClick={() => to({ p: 'edit', id: f.id })}>{f.name}</button>
                <p className="text-[12px] text-muted">{startText(f.graph)}. {f.graph.nodes.length - 1} step{f.graph.nodes.length === 2 ? '' : 's'}, {f.runs} run{f.runs === 1 ? '' : 's'}{f.failures ? `, ${f.failures} failed` : ''}{f.nextAt ? `, next ${when(f.nextAt)}` : ''}</p>
                {f.paused && <p className="text-[12px] text-[#e0a83a]">{f.paused}</p>}{stop.length > 0 && <p className="text-[12px] text-[#e0a83a]">To fix first: {stop[0].text}</p>}</div>
              <State s={f.paused ? 'warn' : f.enabled ? 'ok' : 'off'} label={f.paused ? 'Stopped itself' : f.enabled ? 'On' : 'Off'} />
              <Small testid="flow-toggle" onClick={() => void doIt(call('ops.enableFlow', f.id, !f.enabled).then((x) => (x.enabled ? 'Switched on.' : 'Switched off.'))).then(load)}>{f.enabled ? 'Switch off' : 'Switch on'}</Small>
              <Small testid="flow-test" onClick={() => void start(f.id, true)}>Test</Small>
              <Small testid="flow-run" onClick={() => void start(f.id, false)}>Run now</Small>
              {sure === f.id ? <Small danger testid="flow-delete-sure" onClick={() => void doIt(call('ops.removeFlow', f.id), 'Deleted.').then(() => (setSure(null), load()))}>Delete it and its history</Small> : <button className="p-1 text-muted hover:text-ink" aria-label={`Delete ${f.name}`} onClick={() => setSure(f.id)}><Trash2 size={13} /></button>}
            </li>
          })}</ul>
        )}
      </Box>
      <Box title="Ready-made" testid="flow-templates"><ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">{TEMPLATES.map((t) => <li key={t.id} className="flex items-start gap-3 text-[13px]"><div className="min-w-0 flex-1"><p className="text-ink">{t.name}</p><p className="text-[12px] text-muted">{t.description}</p></div><Small testid={`tpl-${t.id}`} onClick={() => void call('ops.useTemplate', t.id).then((f) => to({ p: 'edit', id: f.id }), (e) => toast(errText(e), 'error'))}>Add</Small></li>)}</ul></Box>
      <Box title="Recent runs" testid="flow-runs">{!runs?.length ? <Nothing>No runs yet.</Nothing> : <ul className="divide-y divide-white/5">{runs.slice(0, 25).map((r) => <li key={r.id} className="flex items-center gap-3 py-1.5 text-[13px]"><button className="min-w-0 flex-1 truncate text-left text-ink hover:text-accent" onClick={() => to({ p: 'run', id: r.id })}>{r.name}{r.test ? ' (test)' : ''}{r.error ? <span className="text-muted">: {r.error}</span> : ''}</button><span className="text-[12px] text-muted">{when(r.startedAt)}</span><State s={RUN[r.status][0]} label={RUN[r.status][1]} /></li>)}</ul>}</Box>
      <Box title="Other automations"><p className="text-[12.5px] text-muted">{rules ? `${rules.length} simple rule${rules.length === 1 ? '' : 's'} in Strategic Intelligence. ` : ''}Scheduled jobs and anomaly responses keep their own pages.</p><div className="mt-2 flex flex-wrap gap-2"><Small onClick={() => go({ deck: 'automations' })}>Scheduled jobs</Small><Small onClick={() => go({ view: 'strategy' })}>Simple rules</Small><Small onClick={() => go({ view: 'anomaly' })}>Anomaly responses</Small></div></Box>
    </div>
  )
}

/** Where an exit sits on a step's right edge. */
const portY = (n: FlowNode, p: Port) => { const ps = portsOf(n); return ((ps.indexOf(p) + 1) * H) / (ps.length + 1) }
const curve = (x1: number, y1: number, x2: number, y2: number) => { const d = Math.max(36, Math.abs(x2 - x1) / 2); return `M${x1},${y1} C${x1 + d},${y1} ${x2 - d},${y2} ${x2},${y2}` }

function Canvas({ g, sel, pick, change, from, connect, steps, problems }: { g: FlowGraph; sel: string | null; pick: (id: string | null) => void; change?: (g: FlowGraph, done: boolean) => void; from?: { id: string; port: Port } | null; connect?: (id: string, port?: Port) => void; steps?: Map<string, StepState>; problems?: Problem[] }) {
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const w = Math.max(900, ...g.nodes.map((n) => n.x + W + 120)), h = Math.max(360, ...g.nodes.map((n) => n.y + H + 80))
  const at = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top } }
  const by = new Map(g.nodes.map((n) => [n.id, n]))
  const put = (id: string, x: number, y: number, done: boolean) => change?.({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, x: Math.max(0, Math.round(x / 10) * 10), y: Math.max(0, Math.round(y / 10) * 10) } : n)) }, done)
  return (
    <div className="min-h-[300px] flex-1 overflow-auto rounded border border-white/10 bg-black/25 scroll-thin" data-testid="flow-canvas">
      <div ref={box} className="relative" style={{ width: w, height: h, minWidth: '100%', minHeight: '100%', backgroundImage: 'radial-gradient(rgba(140,180,200,0.12) 1px, transparent 1px)', backgroundSize: '20px 20px' }}
        onPointerDown={(e) => e.target === e.currentTarget && pick(null)}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const p = at(e); d.moved = true; put(d.id, p.x - d.dx, p.y - d.dy, false) }}
        onPointerUp={() => { const d = drag.current; drag.current = null; if (d?.moved) { const n = by.get(d.id)!; put(d.id, n.x, n.y, true) } }}>
        <svg className="pointer-events-none absolute inset-0" width={w} height={h} aria-hidden>
          <defs><marker id="fa" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#8fb4c4" /></marker></defs>
          {g.edges.map((e) => { const a = by.get(e.from), b = by.get(e.to); if (!a || !b) return null; const y = a.y + portY(a, e.port); const took = steps?.get(e.from)?.port === e.port; return <g key={`${e.from}${e.port}${e.to}`} opacity={steps && !took ? 0.35 : 1}><path d={curve(a.x + W, y, b.x - 2, b.y + H / 2)} fill="none" stroke={took ? '#4fd1a5' : e.port === 'error' ? '#f0525f' : '#8fb4c4'} strokeWidth="1.5" strokeDasharray={e.port === 'error' ? '4 3' : undefined} markerEnd="url(#fa)" />{e.port !== 'out' && <text x={a.x + W + 13} y={y + 4} fontSize="11" fill="#c4d9e2" stroke="#07131b" strokeWidth="5" paintOrder="stroke">{PORT_LABEL[e.port]}</text>}</g> })}
        </svg>
        {g.nodes.map((n) => {
          const s = steps?.get(n.id), bad = problems?.some((p) => p.node === n.id && !p.warn), tone = steps ? STEP_TONE[s?.status ?? 'pending'] : TONE[NODES[n.type].group]
          return <div key={n.id} className="absolute" style={{ left: n.x, top: n.y, width: W, height: H }}>
            <button data-testid={`node-${n.id}`} aria-pressed={sel === n.id} aria-label={`${n.name}, ${NODES[n.type].label}${s ? `, ${STEP[s.status]}` : ''}`}
              className={`absolute inset-0 touch-none overflow-hidden rounded border bg-[#0a1822] px-3 text-left ${sel === n.id ? 'border-accent' : bad ? 'border-[#e0a83a]' : 'border-white/20'} ${from && from.id !== n.id && n.type !== 'trigger' ? 'cursor-pointer ring-1 ring-accent/50' : change ? 'cursor-grab' : ''}`}
              style={{ boxShadow: `inset 3px 0 0 ${tone}` }}
              onPointerDown={(e) => { if (from || !change) return; const p = at(e); drag.current = { id: n.id, dx: p.x - n.x, dy: p.y - n.y, moved: false }; pick(n.id) }}
              onClick={() => (from && connect ? connect(n.id) : pick(n.id))}
              onKeyDown={(e) => { const d = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key]; if (d && change) { e.preventDefault(); put(n.id, n.x + d[0], n.y + d[1], true) } }}>
              <span className="block truncate text-[12.5px] text-ink">{n.name}</span><span className="block truncate text-[11.5px] text-muted">{s ? STEP[s.status] : gist(n)}</span>
            </button>
            {connect && portsOf(n).map((p) => <button key={p} data-testid={`port-${n.id}-${p}`} title={`Draw an arrow: ${PORT_LABEL[p]}`} aria-label={`Draw an arrow from ${n.name}, ${PORT_LABEL[p]}`} aria-pressed={from?.id === n.id && from.port === p} onClick={() => connect(n.id, p)} className="group absolute flex h-[18px] w-[18px] items-center justify-center" style={{ left: W - 9, top: portY(n, p) - 9 }}><span className={`h-2.5 w-2.5 rounded-full border-2 ${from?.id === n.id && from.port === p ? 'border-accent bg-accent' : p === 'error' ? 'border-[#f0525f] bg-[#0a1822]' : 'border-[#8fb4c4] bg-[#0a1822]'} group-hover:bg-accent`} /></button>)}
          </div>
        })}
      </div>
    </div>
  )
}

function Builder({ id, back, saved, run }: { id: number | null; back: () => void; saved: (id: number) => void; run: (id: number) => void }) {
  const [g, setG] = useState<FlowGraph>(blankGraph)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [sel, setSel] = useState<string | null>(id === null ? 'start' : null)
  const [from, setFrom] = useState<{ id: string; port: Port } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [past, setPast] = useState<FlowGraph[]>([])
  const [problems, setProblems] = useState<Problem[]>([])
  const [info, setInfo] = useState<{ enabled: boolean; version: number; versions: { version: number; at: string; steps: number }[] } | null>(null)
  const [tools] = useOps(() => call('ops.flowTools'))
  const base = useRef<FlowGraph>(g)
  const load = useCallback(async () => { if (id === null) return; try { const f = await call('ops.flow', id); setG(f.graph); base.current = f.graph; setName(f.name); setDesc(f.description); setInfo(f); setDirty(false); setPast([]) } catch (e) { toast(errText(e), 'error'); back() } }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [load])
  useEffect(() => { const t = setTimeout(() => void call('ops.checkFlow', g).then(setProblems, () => undefined), 300); return () => clearTimeout(t) }, [g])
  // Moving something is one step back, not one per pixel.
  const change = (n: FlowGraph, done = true) => { setG(n); setDirty(true); if (done) { setPast((p) => [...p.slice(-40), base.current]); base.current = n } }
  const undo = () => { const p = past.at(-1); if (!p) return; setPast(past.slice(0, -1)); base.current = p; setG(p); setFrom(null) }
  const add = (type: NodeType) => {
    let i = 1; while (g.nodes.some((n) => n.id === `${type}${i}`)) i++
    const last = g.nodes.find((n) => n.id === sel) ?? g.nodes.at(-1)
    const free = last && portsOf(last).find((p) => p !== 'error' && !g.edges.some((e) => e.from === last.id && e.port === p))
    let y = last?.y ?? 140; const x = (last?.x ?? 40) + W + 70
    while (g.nodes.some((n) => Math.abs(n.x - x) < W && Math.abs(n.y - y) < H + 10)) y += H + 30
    const node: FlowNode = { id: `${type}${i}`, type, name: NODES[type].label, x, y, config: Object.fromEntries(NODES[type].fields.filter((f) => f.kind === 'choice' && f.options?.length).map((f) => [f.key, f.options![0].value])) }
    change({ nodes: [...g.nodes, node], edges: last && free ? [...g.edges, { from: last.id, port: free, to: node.id }] : g.edges }); setSel(node.id)
  }
  const connect = (n: string, port?: Port) => {
    if (port) return setFrom(from?.id === n && from.port === port ? null : { id: n, port })
    if (!from) return
    if (from.id !== n && !g.edges.some((e) => e.from === from.id && e.port === from.port && e.to === n)) change({ ...g, edges: [...g.edges, { ...{ from: from.id, port: from.port }, to: n }] })
    setFrom(null)
  }
  const node = g.nodes.find((n) => n.id === sel) ?? null
  const save = async (): Promise<number | null> => { try { const f = await call('ops.saveFlow', { ...(id === null ? {} : { id }), name: name.trim() || 'My workflow', description: desc, graph: g }); setDirty(false); toast(f.enabled || !info?.enabled ? 'Saved.' : 'Saved, and switched off because something needs fixing.'); if (id === null) saved(f.id); else await load(); return f.id } catch (e) { toast(errText(e), 'error'); return null } }
  const test = async () => { const x = dirty || id === null ? await save() : id; if (x) try { run(await call('ops.runFlow', x, true)) } catch (e) { toast(errText(e), 'error') } }
  const stops = problems.filter((p) => !p.warn)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-testid="flow-builder" onKeyDown={(e) => { if (e.key === 'Escape' && from) { e.stopPropagation(); setFrom(null) } }}>
      <div className="flex flex-wrap items-center gap-2">
        <Small onClick={back} testid="flow-back"><ArrowLeft size={12} className="mr-1 inline" />All workflows</Small>
        <input className={`${input} !w-[240px]`} placeholder="Name" aria-label="Workflow name" value={name} onChange={(e) => (setName(e.target.value), setDirty(true))} data-testid="flow-name" />
        <input className={`${input} min-w-[160px] !w-auto flex-1`} placeholder="What it is for" aria-label="What it is for" value={desc} onChange={(e) => (setDesc(e.target.value), setDirty(true))} />
        <Small onClick={undo} disabled={!past.length}>Undo</Small>
        {info && info.versions.length > 1 && <select className={`${input} !w-auto`} aria-label="Earlier versions" value="" onChange={(e) => e.target.value && void doIt(call('ops.restoreFlow', id!, Number(e.target.value)), 'That version is back.').then(load)}><option value="">Version {info.version}</option>{info.versions.filter((v) => v.version !== info.version).map((v) => <option key={v.version} value={v.version}>Bring back {v.version}, {when(v.at)}</option>)}</select>}
        <Small onClick={() => void test()} testid="flow-try">Test</Small>
        <button className="hud-btn primary !py-0.5 text-[12px]" disabled={!dirty && id !== null} onClick={() => void save()} data-testid="flow-save">Save</button>
      </div>
      <p className="text-[12px] text-muted" role="status">{from ? `Click the step that comes ${PORT_LABEL[from.port] === 'then' ? 'next' : `next “${PORT_LABEL[from.port]}”`}. Esc to stop.` : stops.length ? `To fix before it can run: ${stops[0].text}${stops.length > 1 ? ` (and ${stops.length - 1} more)` : ''}` : problems.length ? problems[0].text : 'Drag steps to move them. Click a round exit, then a step, to draw an arrow. A test does nothing for real.'}</p>
      <div className="flex min-h-0 flex-1 gap-2">
        <aside className="w-[150px] shrink-0 space-y-2 overflow-y-auto pr-1 scroll-thin" aria-label="Steps to add">
          {(['Logic', 'Data', 'Actions'] as const).map((gr) => <div key={gr}><p className="mb-1 flex items-center gap-1.5 text-[12px] text-muted"><span className="h-2 w-2 rounded-sm" style={{ background: TONE[gr] }} />{gr}</p>{(Object.keys(NODES) as NodeType[]).filter((t) => NODES[t].group === gr).map((t) => <button key={t} title={NODES[t].what} onClick={() => add(t)} data-testid={`add-${t}`} className="block w-full rounded px-1.5 py-1 text-left text-[12.5px] text-muted hover:bg-white/5 hover:text-ink">{NODES[t].label}</button>)}</div>)}
        </aside>
        <Canvas g={g} sel={sel} pick={setSel} change={change} from={from} connect={connect} problems={problems} />
        <aside className="w-[290px] shrink-0 overflow-y-auto pl-1 scroll-thin" data-testid="flow-panel">
          {!node ? <Nothing>Choose a step to change it, or add one from the left.</Nothing> : <Settings key={node.id} g={g} node={node} tools={tools ?? []} problems={problems.filter((p) => p.node === node.id)} change={(n) => change({ ...g, nodes: g.nodes.map((x) => (x.id === n.id ? n : x)) })} unlink={(e) => change({ ...g, edges: g.edges.filter((x) => x !== e) })} remove={() => { change({ nodes: g.nodes.filter((n) => n.id !== node.id), edges: g.edges.filter((e) => e.from !== node.id && e.to !== node.id) }); setSel(null) }} />}
        </aside>
      </div>
    </div>
  )
}

function Settings({ g, node, tools, problems, change, unlink, remove }: { g: FlowGraph; node: FlowNode; tools: { name: string; what: string; asks: boolean }[]; problems: Problem[]; change: (n: FlowNode) => void; unlink: (e: FlowGraph['edges'][number]) => void; remove: () => void }) {
  const spec = NODES[node.type]
  const last = useRef<{ key: string; el: HTMLInputElement | HTMLTextAreaElement } | null>(null)
  const set = (k: string, v: string) => change({ ...node, config: { ...node.config, [k]: v } })
  // Values that earlier steps hand over; a click puts one in the box you were typing in.
  const vars = useMemo(() => {
    const before = new Set<string>(); const q = [node.id]
    while (q.length) { const t = q.pop()!; for (const e of g.edges) if (e.to === t && !before.has(e.from)) { before.add(e.from); q.push(e.from) } }
    const on = triggerOf(g).on
    const ev = on !== 'manual' && on !== 'schedule' && EVENTS[on] ? Object.keys(EVENTS[on].fields).map((f) => ({ v: `event.${f.replace('?', '')}`, l: `Event: ${f.replace('?', '')}` })) : []
    return [...ev, ...g.nodes.filter((n) => before.has(n.id)).flatMap((n) => NODES[n.type].gives.map((k) => ({ v: `${n.id}.${k}`, l: `${n.name}: ${k}` }))), { v: 'today', l: 'Today’s date' }]
  }, [g, node.id])
  const put = (v: string) => { const f = spec.fields.find((x) => x.key === last.current?.key) ?? spec.fields.find((x) => x.kind === 'long' || x.kind === 'text'); if (!f) return; const cur = node.config[f.key] ?? '', el = last.current?.key === f.key ? last.current.el : null, i = el?.selectionStart ?? cur.length; set(f.key, `${cur.slice(0, i)}{{${v}}}${cur.slice(el?.selectionEnd ?? i)}`) }
  const tool = tools.find((t) => t.name === node.config.tool)
  return (
    <div className="space-y-2.5 text-[12.5px]">
      <p className="text-muted">{spec.what}</p>
      <label className="block"><span className="text-muted">Name</span><input className={input} value={node.name} onChange={(e) => change({ ...node, name: e.target.value.slice(0, 80) })} /></label>
      {spec.fields.filter((f) => !(node.type === 'trigger' && f.key === 'schedule' && node.config.on !== 'schedule')).map((f) => <label key={f.key} className="block"><span className="text-muted">{f.label}{f.required ? '' : ' (optional)'}</span>
        {node.type === 'tool' && f.key === 'tool' ? <select className={input} value={node.config.tool ?? ''} onChange={(e) => set('tool', e.target.value)}><option value="">Choose</option>{tools.map((t) => <option key={t.name} value={t.name}>{t.name.replace(/_/g, ' ')}{t.asks ? ' (asks you)' : ''}</option>)}</select>
          : f.kind === 'choice' ? <select className={input} data-testid={`field-${f.key}`} value={node.config[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          : f.kind === 'long' ? <textarea rows={3} className={input} data-testid={`field-${f.key}`} value={node.config[f.key] ?? ''} placeholder={f.hint} onSelect={(e) => (last.current = { key: f.key, el: e.currentTarget })} onChange={(e) => set(f.key, e.target.value)} />
          : <input className={input} data-testid={`field-${f.key}`} type={f.kind === 'number' ? 'number' : 'text'} value={node.config[f.key] ?? ''} placeholder={f.hint} onSelect={(e) => (last.current = { key: f.key, el: e.currentTarget })} onChange={(e) => set(f.key, e.target.value)} />}
        {f.hint && f.kind !== 'number' && node.config[f.key] && <span className="block text-[11.5px] text-muted">{f.hint}</span>}</label>)}
      {tool && <p className="text-muted">{tool.what.slice(0, 220)}{tool.asks ? ' This asks you every time.' : ''}</p>}
      {spec.fields.some((f) => f.kind === 'long' || f.kind === 'text') && node.type !== 'trigger' && <div><p className="mb-1 text-muted">Values you can use</p><div className="flex flex-wrap gap-1">{vars.slice(0, 24).map((v) => <button key={v.v} className="rounded border border-white/15 px-1.5 py-0.5 text-[11.5px] text-muted hover:border-accent hover:text-accent" onClick={() => put(v.v)} title={`{{${v.v}}}`}>{v.l}</button>)}</div></div>}
      {node.type !== 'trigger' && node.type !== 'condition' && node.type !== 'approval' && node.type !== 'delay' && <label className="block"><span className="text-muted">If it fails, try again</span><select className={input} value={node.retries ?? 0} onChange={(e) => change({ ...node, retries: Number(e.target.value) })}><option value={0}>never</option><option value={1}>once</option><option value={2}>twice</option><option value={3}>3 times</option></select></label>}
      {problems.map((p) => <p key={p.text} className="text-[#e0a83a]">{p.text}</p>)}
      {g.edges.filter((e) => e.from === node.id).map((e) => <p key={e.port + e.to} className="flex items-center gap-2 text-muted"><span className="min-w-0 flex-1 truncate">{PORT_LABEL[e.port]}: {g.nodes.find((n) => n.id === e.to)?.name}</span><button className="text-muted hover:text-ink" onClick={() => unlink(e)}>Remove arrow</button></p>)}
      {node.type !== 'trigger' && <Small danger onClick={remove} testid="node-remove">Remove this step</Small>}
    </div>
  )
}

function Run({ id, back, open }: { id: number; back: () => void; open: (id: number) => void }) {
  const [r, load, err] = useOps<FlowRun & { steps: StepState[] }>(() => call('ops.run', id), [id], 2500)
  const [sel, setSel] = useState<string | null>(null)
  if (err) return <div className="p-3"><Nothing>{err}</Nothing></div>
  if (!r) return <div className="p-3"><Nothing>Reading…</Nothing></div>
  const steps = new Map(r.steps.map((s) => [s.node, s]))
  const s = sel ? steps.get(sel) : null, live = r.status === 'running' || r.status === 'waiting'
  const asks = r.steps.filter((x) => x.status === 'waiting' && x.ask).map((x) => ({ runId: r.id, node: x.node, flow: r.name, title: x.ask!.title, detail: x.ask!.detail }))
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 scroll-thin" data-testid="flow-run-page">
      <div className="flex flex-wrap items-center gap-2"><Small onClick={back}><ArrowLeft size={12} className="mr-1 inline" />All workflows</Small><h3 className="text-[14px] text-ink">{r.name}{r.test ? ' (test)' : ''}</h3><span data-testid="run-status"><State s={RUN[r.status][0]} label={RUN[r.status][1]} /></span><span className="text-[12px] text-muted">Started {when(r.startedAt)}{r.finishedAt ? `, took ${Math.max(1, Math.round((+new Date(r.finishedAt) - +new Date(r.startedAt)) / 1000))} s` : ''}</span>
        <span className="ml-auto flex gap-2">{live && <Small danger onClick={() => void doIt(call('ops.cancelRun', id), 'Stopped.').then(load)}>Stop</Small>}{r.status === 'failed' && <Small testid="run-retry" onClick={() => void doIt(call('ops.retryRun', id), 'Trying again from where it failed.').then(load)}>Try again from where it failed</Small>}{!live && <Small onClick={() => void call('ops.runFlow', r.flowId, r.test).then(open, (e) => toast(errText(e), 'error'))}>Run again</Small>}</span></div>
      {r.test && <p className="text-[12.5px] text-muted">A test uses example values and only says what each step would do. Nothing was sent, saved or changed.</p>}
      {r.error && <p className="text-[13px] text-[#f0525f]">{r.error}</p>}
      <Questions qs={asks} done={load} />
      <Canvas g={r.graph} sel={sel} pick={setSel} steps={steps} />
      <Box title={s ? r.graph.nodes.find((n) => n.id === sel)!.name : 'Steps'} testid="run-steps">
        {s ? <div className="space-y-1.5 text-[12.5px]"><p className="text-muted">{STEP[s.status]}{s.attempts > 1 ? `, ${s.attempts} tries` : ''}{s.wakeAt ? `, continues ${when(s.wakeAt)}` : ''}</p>{s.input && <pre className="whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{s.input}</pre>}{s.output && Object.entries(s.output).map(([k, v]) => <p key={k} className="text-ink [overflow-wrap:anywhere]"><span className="text-muted">{k}: </span>{String(v)}</p>)}{s.error && <p className="text-[#f0525f]">{s.error}</p>}</div>
          : <ol className="divide-y divide-white/5">{r.graph.nodes.map((n) => { const x = steps.get(n.id); return <li key={n.id} className="flex gap-3 py-1 text-[13px]"><button className="min-w-0 flex-1 truncate text-left text-ink hover:text-accent" onClick={() => setSel(n.id)}>{n.name}{x?.error ? <span className="text-muted">: {x.error}</span> : r.test && x?.output?.text ? <span className="text-muted">: {String(x.output.text).replace('Test run: ', '')}</span> : ''}</button><span className="text-[12px] text-muted">{STEP[x?.status ?? 'pending']}</span></li> })}</ol>}
      </Box>
    </div>
  )
}
