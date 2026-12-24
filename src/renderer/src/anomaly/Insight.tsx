// Anomaly Detection 2.0 screens: predictions, digital health, process details, timeline, workflows,
// reports, the investigation agent's work, and what JARVIS has learned. Estimates are always labelled as such.
import { useState, type ReactNode } from 'react'
import { Loader2, Trash2, X } from 'lucide-react'
import { CATEGORIES, CATEGORY_LABEL, SEVERITIES, bytes, type Category, type Severity } from '@shared/anomaly'
import { STEPS, STEP_LABEL, type Cause, type HealthPart, type SavedPrediction, type Workflow } from '@shared/anomaly2'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Empty, Panel, Sev, useLoad, when } from './AnomalyCentre'

/* eslint-disable @typescript-eslint/no-explicit-any */
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })
export const healthColor = (v: number | null) => (v === null ? '#6f97a6' : v >= 85 ? '#4fd1a5' : v >= 60 ? '#e0a83a' : '#f0525f')
const run = async (f: () => Promise<unknown>, ok?: string) => {
  try {
    await f()
    if (ok) toast(ok, 'info')
  } catch (e) {
    toast(errText(e), 'error')
  }
}

// ---------------------------------------------------------------- predictions
export function PredictionCard({ p }: { p: SavedPrediction }) {
  return (
    <article className="border-t border-white/10 py-2.5 first:border-0" data-testid="anom-prediction">
      <div className="flex flex-wrap items-baseline gap-x-3"><h4 className="text-[14.5px] text-ink">{p.title}</h4><span className="ml-auto text-[12px] text-muted">{Math.round(p.confidence * 100)}% confidence</span></div>
      <p className="text-[12.5px] text-amber">{p.eta ? `Estimate: between ${when(p.eta.from)} and ${when(p.eta.to)}` : 'Slow change: no date can be given'}</p>
      <div className="mt-1.5 grid gap-x-6 gap-y-1 text-[12.5px] md:grid-cols-3">
        <div><b className="font-normal text-accent">Why JARVIS thinks so</b><ul className="list-disc pl-4 text-ink/85">{p.evidence.map((x) => <li key={x}>{x}</li>)}</ul></div>
        <div><b className="font-normal text-accent">What it could mean</b><p className="text-ink/85">{p.consequences}</p></div>
        <div><b className="font-normal text-accent">How to prevent it</b><ul className="list-disc pl-4 text-ink/85">{p.prevention.map((x) => <li key={x}>{x}</li>)}</ul></div>
      </div>
    </article>
  )
}
const ENDED: Record<string, string> = { happened: 'Came true', missed: 'Did not happen', withdrawn: 'Trend stopped' }
export function Predictions() {
  const [v, , err] = useLoad<any>(() => call('anom.predictions'), [], 60_000)
  if (err) return <Empty>{err}</Empty>
  if (!v) return <Empty>Reading…</Empty>
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="What may be coming" className="lg:col-span-3" testid="anom-predictions" right="Estimates, not events">
        {v.active.length ? v.active.map((p: SavedPrediction) => <PredictionCard key={p.id} p={p} />) : <Empty>No trend points to a coming problem. JARVIS only predicts when a trend is steady and has already predicted its own recent past.</Empty>}
      </Panel>
      <Panel title="What it can predict yet" testid="anom-learning-progress">
        {v.learning.map((l: any) => <div key={l.label} className="py-1 text-[12.5px]"><div className="flex"><span className="text-ink/90">{l.label}</span><span className="ml-auto text-muted">{l.ready ? 'Ready' : l.need < 1 ? 'Needs an app open for 40 min' : `${l.have.toFixed(1)} of ${l.need} days`}</span></div><div className="mt-0.5 h-1 rounded-sm bg-white/5"><i className="block h-1 rounded-sm bg-accent/70" style={{ width: `${Math.min(100, (l.have / l.need) * 100)}%` }} /></div></div>)}
      </Panel>
      <Panel title="Were earlier predictions right?" className="lg:col-span-2" right={v.scored ? `${Math.round(v.cameTrue * 100)}% of ${v.scored} came true` : 'No score yet'}>
        {v.past.length ? v.past.slice(0, 12).map((p: SavedPrediction) => <p key={p.id} className="flex gap-3 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 text-ink">{p.title}</span><span className="text-muted">{ENDED[p.status]}</span><span className="text-muted">{when(p.closedAt)}</span></p>) : <Empty>Each prediction is checked when its time is up, and the result is shown here.</Empty>}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- digital health
export function HealthParts({ parts, coverage }: { parts: HealthPart[]; coverage: number }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Panel title="Digital health by area" className="lg:col-span-3" testid="anom-health-parts" right={`${Math.round(coverage * 100)}% of areas visible`}>
      <div className="grid gap-x-5 gap-y-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {parts.map((p) => (
          <button key={p.id} onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id} className="rounded p-1 text-left hover:bg-white/[0.03]">
            <span className="flex items-baseline text-[12.5px] text-ink/90">{p.label}<b className="data ml-auto text-[15px] font-normal" style={{ color: healthColor(p.score) }}>{p.score ?? '–'}</b></span>
            <span className="mt-1 block h-1 rounded-sm bg-white/5"><i className="block h-1 rounded-sm" style={{ width: `${p.score ?? 0}%`, background: healthColor(p.score) }} /></span>
            <span className="text-[11.5px] text-muted">{Math.round(p.coverage * 100)}% visible</span>
          </button>
        ))}
      </div>
      {open && <ul className="mt-2 list-disc border-t border-white/10 pt-2 pl-4 text-[12.5px] text-ink/90">{parts.find((p) => p.id === open)!.evidence.map((e) => <li key={e}>{e}</li>)}</ul>}
      <p className="mt-1.5 text-[12px] text-muted">Click an area for the reasons. What JARVIS can’t see lowers “visible”, never the score.</p>
    </Panel>
  )
}

// ---------------------------------------------------------------- processes
export function Processes({ show }: { show: (i: number | null) => void }) {
  const [list, , err] = useLoad<any[]>(() => call('sysi.processes'), [], 60_000)
  const [q, setQ] = useState('')
  const [odd, setOdd] = useState(false)
  const [pid, setPid] = useState<number | null>(null)
  const unknown = (p: any) => !p.signer || p.signer === 'ad-hoc' || p.signer === 'unsigned'
  const rows = (list ?? []).filter((p) => (!odd || unknown(p)) && `${p.name} ${p.path}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.cpu - a.cpu)
  return (
    <Panel title="Processes" className="lg:col-span-2" testid="anom-processes" right={list ? `${rows.length} of ${list.length}` : ''}>
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[12.5px]"><input className="hud-input !w-56 !py-0.5 text-[12.5px]" placeholder="Search processes" aria-label="Search processes" value={q} onChange={(e) => setQ(e.target.value)} /><label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={odd} onChange={(e) => setOdd(e.target.checked)} /> Only programs without a verified maker</label></div>
      {err && <Empty>{err}</Empty>}
      <div className={`grid gap-4 ${pid ? 'lg:grid-cols-[1fr_1.1fr]' : ''}`}>
        <div className="max-h-[420px] overflow-y-auto scroll-thin">
          <table className="w-full text-[12.5px]"><thead className="text-left text-[11.5px] text-muted"><tr><th className="font-normal">Name</th><th className="text-right font-normal">CPU</th><th className="text-right font-normal">Memory</th><th className="pl-4 font-normal">Maker</th></tr></thead>
            <tbody>{rows.slice(0, 150).map((p) => <tr key={p.pid} onClick={() => setPid(p.pid)} onKeyDown={(e) => e.key === 'Enter' && setPid(p.pid)} tabIndex={0} className={`cursor-pointer border-t border-white/5 ${pid === p.pid ? 'bg-accent/10' : 'hover:bg-white/[0.03]'}`} data-testid="anom-process-row"><td className="max-w-[230px] truncate py-1 text-ink">{p.name} <span className="text-muted">{p.pid}</span></td><td className="data text-right">{Math.round(p.cpu)}%</td><td className="data text-right">{bytes(p.memBytes)}</td><td className="max-w-[170px] truncate pl-4 text-muted">{p.signer === 'ad-hoc' ? 'Self-signed' : p.signer === 'unsigned' ? 'Not signed' : (p.signer ?? 'Unknown')}</td></tr>)}</tbody></table>
          {!list && !err && <Empty>Reading… The first time takes about ten seconds, while macOS checks who made each program.</Empty>}
        </div>
        {pid && <Process key={pid} pid={pid} close={() => setPid(null)} show={show} />}
      </div>
    </Panel>
  )
}
function Process({ pid, close, show }: { pid: number; close: () => void; show: (i: number | null) => void }) {
  const [p, , err] = useLoad<any>(() => call('anom.process', pid), [pid], 30_000)
  const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="flex gap-3 border-t border-white/5 py-1 text-[12.5px] first:border-0"><dt className="w-28 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words text-ink/90">{children}</dd></div>
  return (
    <div className="min-w-0 rounded border border-white/10 p-3" data-testid="anom-process">
      <button className="float-right text-muted hover:text-ink" aria-label="Close" onClick={close}><X size={14} /></button>
      {err ? <Empty>{err}</Empty> : !p ? <Empty>Reading…</Empty> : <>
        <h4 className="text-[15px] text-ink">{p.name}</h4>
        <p className={`mb-2 text-[12.5px] ${p.verdict.level === 'harmful' ? 'text-crimson' : p.verdict.level === 'unfamiliar' ? 'text-amber' : 'text-muted'}`}>{p.verdict.text}</p>
        <dl>
          <Row k="Location">{p.path}</Row>
          <Row k="Belongs to">{p.app}{p.parent ? `, started by ${p.parent.name}` : ''}</Row>
          <Row k="Running since">{when(p.startedAt)} (process {p.pid}, user {p.user})</Row>
          <Row k="Processor">{Math.round(p.cpu)}% of a core. {p.normal ? `${p.app} normally uses ${Math.round(p.normal.mean)}%.` : 'Its normal is still being learned.'}</Row>
          <Row k="Memory">{bytes(p.mem)}{p.growth > 50 * 1048576 ? `, growing ${bytes(p.growth)} an hour` : ''}</Row>
          <Row k="Disk">{p.disk ? `${bytes(p.disk.read)} read, ${bytes(p.disk.written)} written since it opened` : 'macOS doesn’t share this for system processes'}</Row>
          <Row k="Network">{p.connections.filter((c: any) => c.remote).length ? [...new Set(p.connections.filter((c: any) => c.remote).map((c: any) => c.remote))].slice(0, 6).join(', ') : 'No open connections seen'}</Row>
          <Row k="First seen">{p.firstSeen ? when(p.firstSeen) : 'Part of macOS, or not recorded yet'}</Row>
          {p.anomalies.length > 0 && <Row k="Open findings">{p.anomalies.map((a: any) => <button key={a.id} className="block text-left text-accent underline" onClick={() => show(a.incidentId)}>{a.title}</button>)}</Row>}
        </dl>
        {p.trend.length > 2 && <div className="mt-2"><LineChart title="Processor use since JARVIS started watching" height={130} series={[{ id: 'c', label: 'CPU', color: SERIES[0], points: p.trend.map((x: any) => ({ x: x.t, y: x.cpu })) }]} formatX={clock} formatY={(y) => `${Math.round(y)}%`} /></div>}
        {p.days.length > 2 && <div className="mt-2"><LineChart title={`${p.app}, daily average`} height={120} series={[{ id: 'd', label: 'CPU', color: SERIES[1], points: p.days.map((x: any) => ({ x: x.day, y: x.cpu })) }]} formatX={day} formatY={(y) => `${Math.round(y)}%`} /></div>}
      </>}
    </div>
  )
}

// ---------------------------------------------------------------- timeline
const KIND: Record<string, { t: string; c: string }> = { found: { t: 'Found', c: '#e0a83a' }, ended: { t: 'Ended', c: '#4fd1a5' }, step: { t: 'JARVIS', c: '#5b9bd5' }, decision: { t: 'You', c: '#d5f5ff' }, action: { t: 'Action', c: '#b08be0' }, prediction: { t: 'Prediction', c: '#e08bb0' }, event: { t: 'Event', c: '#6f97a6' } }
export function Timeline({ show }: { show: (i: number | null) => void }) {
  const [f, setF] = useState<{ category?: Category; severity?: Severity; days: number; resource?: string }>({ days: 7 })
  const [xs, , err] = useLoad<any[]>(() => call('anom.timeline', f), [JSON.stringify(f)], 60_000)
  let last = ''
  return (
    <Panel title="Timeline" testid="anom-global-timeline" right={xs ? `${xs.length} entries` : ''}>
      <div className="mb-2 flex flex-wrap gap-2 text-[12.5px]">
        <select className="hud-input !w-36 !py-0.5 text-[12.5px]" aria-label="Category" value={f.category ?? ''} onChange={(e) => setF({ ...f, category: (e.target.value || undefined) as Category })}><option value="">All areas</option>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>
        <select className="hud-input !w-40 !py-0.5 text-[12.5px]" aria-label="Severity" value={f.severity ?? ''} onChange={(e) => setF({ ...f, severity: (e.target.value || undefined) as Severity })}><option value="">Any severity</option>{SEVERITIES.slice(1).map((s) => <option key={s} value={s}>{s} and up</option>)}</select>
        <select className="hud-input !w-32 !py-0.5 text-[12.5px]" aria-label="Period" value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })}>{[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? '24 hours' : `${d} days`}</option>)}</select>
        <input className="hud-input !w-56 !py-0.5 text-[12.5px]" placeholder="App, file or word" aria-label="Affected resource" value={f.resource ?? ''} onChange={(e) => setF({ ...f, resource: e.target.value || undefined })} data-testid="anom-timeline-search" />
      </div>
      {err ? <Empty>{err}</Empty> : !xs ? <Empty>Reading…</Empty> : !xs.length ? <Empty>Nothing matches in this period.</Empty> : (
        <ol className="border-l border-white/15 pl-4">{xs.map((x, i) => {
          const d = new Date(x.at).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
          const head = d !== last
          last = d
          return (
            <li key={i}>
              {head && <h4 className="-ml-4 py-1.5 pl-4 text-[12px] text-accent">{d}</h4>}
              <div className="relative flex gap-3 py-1 text-[12.5px]"><i className="absolute top-2 -left-[19.5px] h-1.5 w-1.5 rounded-full" style={{ background: KIND[x.kind].c }} /><span className="data w-16 shrink-0 text-muted">{clock(x.at)}</span><span className="w-20 shrink-0" style={{ color: KIND[x.kind].c }}>{KIND[x.kind].t}</span><span className="min-w-0 flex-1"><span className="text-ink">{x.title}</span>{x.detail && <span className="block break-words text-muted">{x.detail}</span>}</span>{x.severity && <Sev s={x.severity} />}{x.incidentId && <button className="shrink-0 text-accent underline" onClick={() => show(x.incidentId)}>Open</button>}</div>
            </li>
          )
        })}</ol>
      )}
    </Panel>
  )
}

// ---------------------------------------------------------------- workflows
const WHAT: { id: string; label: string; detectors: string[]; categories: Category[] }[] = [
  { id: 'any', label: 'anything unusual', detectors: [], categories: [] },
  { id: 'slow', label: 'a slowdown', detectors: ['cpu', 'mem', 'gpu', 'app-cpu', 'leak', 'thermal'], categories: ['system'] },
  { id: 'crash', label: 'a crash', detectors: ['crash', 'crash-mac'], categories: [] },
  { id: 'disk', label: 'low storage', detectors: ['disk', 'disk-drop'], categories: [] },
  ...CATEGORIES.filter((c) => c !== 'system').map((c) => ({ id: c, label: `a ${CATEGORY_LABEL[c].toLowerCase().replace(/s$/, '')} finding`, detectors: [], categories: [c] }))
]
export function Workflows({ show }: { show: (i: number | null) => void }) {
  const [v, load, err] = useLoad(() => call('anom.workflows'), [])
  const [n, setN] = useState({ name: '', what: 'any', minSeverity: 'medium' as Severity, repeats: 1, days: 7, steps: ['notify'] as Workflow['steps'] })
  if (err) return <Empty>{err}</Empty>
  if (!v) return <Empty>Reading…</Empty>
  const go = (f: () => Promise<unknown>, ok?: string) => void run(f, ok).then(load)
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="Waiting for your approval" className="lg:col-span-2" testid="anom-approvals">
        {v.approvals.length ? v.approvals.map((a: any) => <div key={a.id} className="flex flex-wrap items-center gap-2 border-t border-white/5 py-1.5 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 text-ink">{a.label} <span className="text-muted">because: {a.title}</span></span><button className="hud-btn text-[12px]" onClick={() => show(a.incident_id)}>Review</button><button className="hud-btn text-[12px]" onClick={() => go(() => call('anom.decline', a.anomaly_id, a.action_id), 'Declined. Nothing was changed.')}>Decline</button></div>) : <Empty>Nothing is waiting. JARVIS never ends a program or moves a file without asking here first.</Empty>}
      </Panel>
      <Panel title="Workflows" testid="anom-workflows">
        {v.workflows.map((w) => <div key={w.id} className="border-t border-white/5 py-1.5 text-[12.5px] first:border-0"><label className="flex items-center gap-2 text-ink"><input type="checkbox" checked={w.enabled} onChange={(e) => go(() => call('anom.saveWorkflow', { ...w, enabled: e.target.checked }))} />{w.name}<button aria-label={`Delete ${w.name}`} className="ml-auto text-muted hover:text-crimson" onClick={() => window.confirm(`Delete the workflow “${w.name}”?`) && go(() => call('anom.deleteWorkflow', w.id))}><Trash2 size={13} /></button></label><p className="pl-5 text-muted">From {w.minSeverity} severity{w.repeats > 1 ? `, after ${w.repeats} times in ${w.days} days` : ''}: {w.steps.map((s) => STEP_LABEL[s].toLowerCase()).join(', then ')}.</p></div>)}
        <form className="mt-3 space-y-2 border-t border-white/10 pt-3 text-[12.5px] text-muted" onSubmit={(e) => { e.preventDefault(); const w = WHAT.find((x) => x.id === n.what)!; go(() => call('anom.saveWorkflow', { name: n.name.trim() || `After ${w.label}`, enabled: true, categories: w.categories, detectors: w.detectors, minSeverity: n.minSeverity, repeats: n.repeats, days: n.days, steps: n.steps }), 'Workflow added.') }}>
          <input className="hud-input !py-0.5 text-[12.5px]" placeholder="Name (optional)" aria-label="Workflow name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} data-testid="anom-workflow-name" />
          <div className="flex flex-wrap items-center gap-2">After<select className="hud-input !w-40 !py-0.5 text-[12.5px]" aria-label="What happened" value={n.what} onChange={(e) => setN({ ...n, what: e.target.value })}>{WHAT.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}</select>of at least<select className="hud-input !w-28 !py-0.5 text-[12.5px]" aria-label="Least severity" value={n.minSeverity} onChange={(e) => setN({ ...n, minSeverity: e.target.value as Severity })}>{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</select>severity,<input type="number" min={1} max={50} className="hud-input !w-16 !py-0.5 text-[12.5px]" aria-label="Times" value={n.repeats} onChange={(e) => setN({ ...n, repeats: Number(e.target.value) })} />time(s) in<input type="number" min={1} max={30} className="hud-input !w-16 !py-0.5 text-[12.5px]" aria-label="Days" value={n.days} onChange={(e) => setN({ ...n, days: Number(e.target.value) })} />days:</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{STEPS.map((s) => <label key={s} className="flex items-center gap-1.5 text-ink/90"><input type="checkbox" checked={n.steps.includes(s)} onChange={(e) => setN({ ...n, steps: STEPS.filter((x) => (x === s ? e.target.checked : n.steps.includes(x))) })} />{STEP_LABEL[s]}</label>)}</div>
          <button className="hud-btn primary text-[12px]" disabled={!n.steps.length} data-testid="anom-workflow-add">Add workflow</button>
        </form>
      </Panel>
      <Panel title="What they did" testid="anom-workflow-runs">
        {v.runs.length ? v.runs.slice(0, 20).map((r: any) => <div key={r.id} className="border-t border-white/5 py-1.5 text-[12.5px] first:border-0"><span className="text-ink">{r.name}</span> <span className="text-muted">{when(r.at)}{r.ok ? '' : ', with a problem'}</span><p className="whitespace-pre-line text-muted">{r.result}</p></div>) : <Empty>No workflow has run yet.</Empty>}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- reports
const KINDS = [['daily', 'Today'], ['weekly', 'This week'], ['security', 'Security, 30 days'], ['recurring', 'Recurring problems'], ['predictions', 'What may be coming'], ['investigations', 'Investigations'], ['optimization', 'Speed and storage']] as const
export function Reports({ saved }: { saved: { id: number; title: string; at: number; body: string }[] }) {
  const [r, setR] = useState<{ title: string; body: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const make = async (k: (typeof KINDS)[number][0]) => {
    setBusy(k)
    await run(async () => {
      if (k === 'optimization') await call('anom.storage')
      setR(await call('anom.report', k))
    })
    setBusy(null)
  }
  const shown = r ?? saved[0] ?? null
  return (
    <Panel title="Reports" className="lg:col-span-2" testid="anom-reports">
      <div className="flex flex-wrap gap-1.5">{KINDS.map(([k, l]) => <button key={k} className="hud-btn !py-0.5 text-[12px]" disabled={!!busy} onClick={() => void make(k)} data-testid={`anom-report-${k}`}>{busy === k ? <Loader2 size={12} className="animate-spin" /> : l}</button>)}</div>
      {shown ? <article className="mt-3" data-testid="anom-report-body"><h4 className="text-[14.5px] text-ink">{shown.title}</h4><p className="mt-1 max-w-[90ch] text-[13px] leading-relaxed whitespace-pre-line text-ink/85">{shown.body}</p></article> : <Empty>Choose a report. Daily and weekly ones are also written by themselves in the evening.</Empty>}
      {saved.length > 1 && <details className="mt-3 text-[12.5px] text-muted"><summary className="cursor-pointer">Earlier reports</summary>{saved.slice(0, 20).map((x) => <button key={x.id} className="block py-0.5 text-left hover:text-accent" onClick={() => setR(x)}>{when(x.at)}: {x.title}</button>)}</details>}
    </Panel>
  )
}
export function HealthHistory() {
  const [h] = useLoad(() => call('anom.healthHistory', 30), [])
  const s = [['health', 'Overall'], ['health:performance', 'Performance'], ['health:security', 'Security'], ['health:storage', 'Storage']].map(([id, label], i) => ({ id, label, color: SERIES[i], points: (h ?? []).filter((x) => x.metric === id).map((x) => ({ x: x.t, y: x.v })) })).filter((x) => x.points.length > 1)
  return <Panel title="Health over time">{s.length ? <LineChart title="Score out of 100, hourly" height={170} series={s} formatX={when} formatY={(y) => String(Math.round(y))} /> : <Empty>The trend appears after a few hours.</Empty>}</Panel>
}

// ---------------------------------------------------------------- the investigation agent
export function Agent({ id, agent, reload }: { id: number; agent: any; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const go = () => { setBusy(true); void run(() => call('anom.investigate', id)).then(() => (setBusy(false), reload())) }
  const again = <button className="hud-btn !py-0 text-[12px]" disabled={busy} onClick={go} data-testid="anom-investigate">{busy ? <Loader2 size={12} className="animate-spin" /> : agent ? 'Investigate again' : 'Investigate'}</button>
  return (
    <Panel title="JARVIS’s investigation" right={again} testid="anom-agent">
      {!agent ? <Empty>JARVIS investigates medium and more serious findings by itself. You can start this one now.</Empty> : <>
        <p className="text-[13px] text-ink">{agent.summary}</p>
        <p className="mt-0.5 text-[12px] text-muted">{agent.state === 'watching' ? `Still watching. Next check ${when(agent.nextCheck)}.` : 'Finished.'}</p>
        {agent.causes.length > 0 && <ol className="mt-2 space-y-1.5" data-testid="anom-causes">{agent.causes.slice(0, 5).map((c: Cause, i: number) => <li key={c.id} className="border-t border-white/5 pt-1.5 text-[12.5px]"><span className="text-ink">{i + 1}. {c.title}</span> <span className="text-muted">({c.support} support)</span><ul className="pl-4 text-muted">{c.for.map((x) => <li key={x}>For: {x}</li>)}{c.against.map((x) => <li key={x}>Against: {x}</li>)}</ul></li>)}</ol>}
        <details className="mt-2 text-[12.5px]"><summary className="cursor-pointer text-accent">Every step ({agent.steps.length})</summary><ol className="mt-1 space-y-1">{agent.steps.map((s: any, i: number) => <li key={i}><span className="text-ink">{s.title}</span> <span className="break-words text-muted">{s.result}</span></li>)}</ol></details>
      </>}
    </Panel>
  )
}

// ---------------------------------------------------------------- learning (Settings)
export function Learning() {
  const [l, load] = useLoad<any>(() => call('anom.learning'), [])
  if (!l) return null
  const go = (f: () => Promise<unknown>, ok?: string) => void run(f, ok).then(load)
  return (
    <>
      <Panel title="What is normal for your apps" testid="anom-baselines">
        <div className="max-h-52 overflow-y-auto scroll-thin">{l.baselines.length ? l.baselines.map((b: any) => <div key={b.key} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 truncate text-ink">{b.app}</span><span className="text-muted">{b.ready ? `about ${Math.round(b.mean)}% of a core, ±${Math.round(b.sd)}` : `learning (${b.minutes} of 200 min)`}</span><button className="text-muted underline hover:text-accent" onClick={() => go(() => call('anom.resetBaseline', b.key), 'JARVIS starts learning this app again.')}>Reset</button></div>) : <Empty>Nothing learned yet.</Empty>}</div>
        {l.tuned.length > 0 && <p className="mt-2 text-[12px] text-muted">After your false-alarm reviews, JARVIS is slightly stricter for: {l.tuned.map((x: any) => x.detector).join(', ')}. This never applies to serious levels.</p>}
      </Panel>
      <Panel title="Blind spots and suggested rules" testid="anom-blind">
        {l.suggestions.map((s: any) => <div key={s.rule.name} className="flex items-center gap-2 border-t border-white/5 py-1.5 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 text-ink">{s.rule.name}<span className="block text-muted">{s.why}</span></span><button className="hud-btn text-[12px]" onClick={() => go(() => call('anom.saveRule', s.rule), 'Rule added.')}>Add rule</button></div>)}
        {l.blind.map((b: any) => <p key={b.label} className="border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="text-ink">{b.label}:</span> <span className="text-muted">{b.fix ?? b.why}</span></p>)}
      </Panel>
      <Panel title="Did the fixes work?" testid="anom-fixes">{l.fixes.length ? l.fixes.slice(0, 12).map((f: any) => <p key={f.id} className="flex gap-3 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 text-ink">{f.what} <span className="text-muted">for: {f.title}</span></span><span className="text-muted">{f.result === 'worked' ? 'Worked' : f.result === 'came back' ? 'Came back' : 'Watching for a week'}</span></p>) : <Empty>After you fix something, JARVIS watches for a week and shows whether it stayed fixed.</Empty>}</Panel>
    </>
  )
}
