// ANOMALY DETECTION CENTRE. Everything here is read from the engine; a monitor that is not working says
// why instead of showing a number. Severity (how serious) and confidence (how sure) are always shown apart.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AlertOctagon, AlertTriangle, Check, CircleDot, Info, Loader2, RefreshCw, ShieldAlert } from 'lucide-react'
import { CATEGORY_LABEL, SEVERITIES, bytes, type Anomaly, type Category, type Report, type Severity } from '@shared/anomaly'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Agent, HealthHistory, HealthParts, PredictionCard, Predictions, Processes, Reports, Timeline, Workflows, healthColor } from './Insight'
import { RelationMap } from './RelationMap'
import { AnomalySettingsView } from './AnomalySettings'

/* eslint-disable @typescript-eslint/no-explicit-any */
const PAGES = [['overview', 'Overview'], ['predict', 'Predictions'], ['live', 'Live and processes'], ['security', 'Security'], ['finance', 'Financial'], ['cases', 'Investigations'], ['timeline', 'Timeline'], ['map', 'Relationship map'], ['workflows', 'Workflows'], ['history', 'History and reports'], ['settings', 'Settings']] as const
type Page = (typeof PAGES)[number][0]
export const SEV: Record<Severity, { color: string; icon: ReactNode }> = {
  info: { color: '#7fa6b8', icon: <Info size={11} /> },
  low: { color: '#5b9bd5', icon: <CircleDot size={11} /> },
  medium: { color: '#e0a83a', icon: <AlertTriangle size={11} /> },
  high: { color: '#ef7d3c', icon: <ShieldAlert size={11} /> },
  critical: { color: '#f0525f', icon: <AlertOctagon size={11} /> }
}
export const Sev = ({ s }: { s: Severity }) => <span className="inline-flex shrink-0 items-center gap-1 rounded-sm border px-1.5 text-[10.5px] uppercase" style={{ borderColor: `${SEV[s].color}80`, color: SEV[s].color }}>{SEV[s].icon}{s}</span>
export const when = (t: number | null) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet')
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const STATUS: Record<string, string> = { open: 'Open', investigating: 'Looking into it', confirmed: 'Confirmed problem', resolved: 'Resolved', false_positive: 'Marked normal', merged: 'Merged' }
export const Panel = ({ title, right, children, className = '', testid }: { title: string; right?: ReactNode; children: ReactNode; className?: string; testid?: string }) => (
  <section className={`rounded border border-white/10 bg-black/20 p-3 ${className}`} data-testid={testid}>
    <h3 className="mb-2 flex items-center gap-2 font-display text-[11px] tracking-[0.14em] text-accent uppercase">{title}<span className="ml-auto text-[11px] tracking-normal text-muted normal-case">{right}</span></h3>
    {children}
  </section>
)
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-2 text-[12.5px] text-muted">{children}</p>

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[], every = 0, also = ''): [T | null, () => void, string | null] {
  const [d, setD] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => void fn().then((x) => (setD(x), setErr(null)), (e) => setErr(errText(e))), deps)
  useEffect(() => {
    load()
    const off = window.jarvis.on((e) => e.type === 'data-changed' && (e.entity === 'anomaly' || e.entity === also) && load())
    const t = every ? setInterval(() => document.visibilityState === 'visible' && load(), every) : null
    return () => (off(), t ? clearInterval(t) : undefined)
  }, [load, every, also])
  return [d, load, err]
}

export function AnomalyCentre() {
  const [page, setPage] = useState<Page>('overview')
  const [open, setOpen] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const show = (incident: number | null) => { if (incident) (setOpen(incident), setPage('cases')) }
  const scan = async () => {
    setBusy(true)
    try {
      const r = await call('anom.scan')
      toast(r.ran ? `Checked with ${r.ran} monitors.` : 'A check is already running.', 'info')
    } catch (e) {
      toast(errText(e), 'error')
    }
    setBusy(false)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="anomaly-centre">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5">
        <nav className="flex min-w-0 flex-wrap gap-x-0.5 text-[12px]" aria-label="Anomaly Detection sections">
          {PAGES.map(([id, l]) => <button key={id} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined} data-testid={`anom-nav-${id}`} className={`rounded px-2 py-1 ${page === id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}>{l}</button>)}
        </nav>
        <button className="hud-btn ml-auto flex items-center gap-1.5 !py-0.5 text-[12px]" onClick={() => void scan()} disabled={busy} data-testid="anom-scan">{busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Check now</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid={`anom-page-${page}`}>
        {page === 'overview' && <Overview show={show} go={setPage} />}
        {page === 'predict' && <Predictions />}
        {page === 'live' && <Live show={show} />}
        {page === 'timeline' && <Timeline show={show} />}
        {page === 'workflows' && <Workflows show={show} />}
        {page === 'security' && <Area cats={['security', 'network', 'file', 'account']} show={show} note="Unusual is not the same as dangerous. Each item says how sure JARVIS is and what else could explain it." />}
        {page === 'finance' && <Area cats={['finance']} show={show} note="JARVIS checks only what you saved or imported. No bank is connected, and nothing here is investment advice." />}
        {page === 'cases' && <Cases open={open} setOpen={setOpen} />}
        {page === 'map' && <RelationMap show={show} />}
        {page === 'history' && <History show={show} />}
        {page === 'settings' && <AnomalySettingsView />}
      </div>
    </div>
  )
}

function Ring({ v }: { v: number | null }) {
  const c = healthColor(v)
  const r = 42
  return (
    <svg viewBox="0 0 110 110" className="h-[124px] w-[124px] shrink-0" role="img" aria-label={v === null ? 'Health not checked yet' : `Health ${v} out of 100`}>
      <circle cx="55" cy="55" r={r} fill="none" stroke="rgba(170,215,255,0.1)" strokeWidth="6" />
      <circle cx="55" cy="55" r={r} fill="none" stroke={c} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${((v ?? 0) / 100) * 2 * Math.PI * r} 999`} transform="rotate(-90 55 55)" />
      <circle cx="55" cy="55" r="50" fill="none" stroke="rgba(var(--accent-rgb),0.35)" strokeWidth="1" strokeDasharray="3 9" className="anom-sweep" />
      <text x="55" y="60" textAnchor="middle" fontSize="26" fill="#d5f5ff" className="font-display">{v ?? '–'}</text>
      <text x="55" y="75" textAnchor="middle" fontSize="8" fill="#6f97a6">HEALTH</text>
    </svg>
  )
}
const Row = ({ a, show }: { a: Anomaly; show: (i: number | null) => void }) => (
  <button onClick={() => show(a.incidentId)} className="flex w-full items-start gap-2 border-t border-white/5 py-1.5 text-left hover:bg-white/[0.03]" data-testid="anom-row">
    <Sev s={a.severity} />
    <span className="min-w-0 flex-1">
      <span className="block text-[13px] text-ink">{a.title}{a.count > 1 && !a.endedAt ? '' : a.count > 1 ? ` (${a.count}×)` : ''}</span>
      <span className="block text-[12px] text-muted">{a.observed}. Normal: {a.expected}.</span>
    </span>
    <span className="shrink-0 text-right text-[11.5px] text-muted">{Math.round(a.confidence * 100)}% sure<br />{when(a.detectedAt)}</span>
  </button>
)
const MODE: Record<string, string> = { live: 'Live, every minute', periodic: 'Regular checks', history: 'From saved records', unavailable: 'Not possible' }
const STATE: Record<string, { t: string; c: string }> = { on: { t: 'Working', c: '#4fd1a5' }, starting: { t: 'Starting', c: '#7fa6b8' }, waiting: { t: 'Waiting', c: '#e0a83a' }, off: { t: 'Off', c: '#6f7f88' }, error: { t: 'Problem', c: '#ef7d3c' }, unavailable: { t: 'Unavailable', c: '#6f7f88' } }

function Overview({ show, go }: { show: (i: number | null) => void; go: (p: Page) => void }) {
  const [o, , err] = useLoad<any>(() => call('anom.overview'), [], 30_000)
  if (err) return <Empty>{err}</Empty>
  if (!o) return <Empty>Reading…</Empty>
  const max = Math.max(1, ...SEVERITIES.map((s) => o.bySeverity[s]))
  const days = o.learning.minutes / 1440
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="System health" testid="anom-health" right={o.running ? <span className="flex items-center gap-1.5"><i className="anom-pulse inline-block h-1.5 w-1.5 rounded-full bg-[#4fd1a5]" />Watching</span> : 'Paused'}>
        <div className="flex items-center gap-4">
          <Ring v={o.covered || o.active.length ? o.health.score : null} />
          <div className="space-y-1.5 text-[12.5px] text-muted">
            <p className="text-[14px] text-ink">{o.active.length ? `${o.active.length} thing${o.active.length > 1 ? 's' : ''} to look at` : o.covered ? 'Nothing unusual right now' : 'Not checked yet'}</p>
            <p>{o.covered} of {o.coverable} monitors working</p>
            <p>{!o.learning.ready ? 'Learning what is normal. Usage comparisons start after about 2 hours of data.' : days < 7 ? `Learned from ${days < 1 ? `${Math.round(o.learning.minutes / 60)} hours` : `${days.toFixed(1)} days`} so far. It gets more accurate over the first week.` : `Learned from ${Math.round(days)} days of history.`}</p>
          </div>
        </div>
      </Panel>
      <Panel title="By severity" testid="anom-severity">
        {SEVERITIES.slice().reverse().map((s) => (
          <div key={s} className="flex items-center gap-2 py-[3px] text-[12px]">
            <span className="w-20"><Sev s={s} /></span>
            <span className="h-2 flex-1 rounded-sm bg-white/5"><i className="block h-2 rounded-sm" style={{ width: `${(o.bySeverity[s] / max) * 100}%`, background: SEV[s].color }} /></span>
            <span className="data w-6 text-right text-ink">{o.bySeverity[s]}</span>
          </div>
        ))}
      </Panel>
      <Panel title="Recent investigations" right={<button className="hover:text-accent" onClick={() => go('cases')}>All</button>}>
        {o.incidents.length ? o.incidents.slice(0, 5).map((i: any) => <button key={i.id} onClick={() => show(i.id)} className="flex w-full items-center gap-2 border-t border-white/5 py-1.5 text-left text-[12.5px] first:border-0 hover:text-accent"><Sev s={i.severity} /><span className="min-w-0 flex-1 truncate text-ink">{i.title}</span><span className="text-[11.5px] text-muted">{STATUS[i.status]}</span></button>) : <Empty>No investigations yet.</Empty>}
      </Panel>
      <HealthParts parts={o.health.parts} coverage={o.health.coverage} />
      {o.approvals.length > 0 && <Panel title="Waiting for your approval" className="lg:col-span-3" right={<button className="hover:text-accent" onClick={() => go('workflows')}>Open</button>}>{o.approvals.slice(0, 4).map((a: any) => <p key={a.id} className="py-0.5 text-[12.5px] text-ink">{a.label} <span className="text-muted">because: {a.title}</span></p>)}</Panel>}
      {o.predictions.length > 0 && <Panel title="What may be coming" className="lg:col-span-3" right={<button className="hover:text-accent" onClick={() => go('predict')}>All, with reliability</button>}>{o.predictions.slice(0, 2).map((p: any) => <PredictionCard key={p.id} p={p} />)}</Panel>}
      <Panel title="Active anomalies" className="lg:col-span-3" testid="anom-active">
        {o.active.length ? o.active.slice(0, 12).map((a: Anomaly) => <Row key={a.id} a={a} show={show} />) : <Empty>{o.covered ? 'Nothing unusual is open. JARVIS keeps checking in the background.' : 'The first check has not finished yet.'}</Empty>}
      </Panel>
      <Panel title="What is being monitored" className="lg:col-span-3" testid="anom-coverage">
        <div className="grid gap-x-6 md:grid-cols-2 xl:grid-cols-3">
          {o.coverage.map((c: any) => (
            <div key={c.id} className="border-t border-white/5 py-1.5 text-[12px]">
              <div className="flex items-center gap-2"><i className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATE[c.state].c }} /><span className="text-[12.5px] text-ink">{c.label}</span><span className="ml-auto text-[11px] text-muted">{c.state === 'on' ? MODE[c.mode] : STATE[c.state].t}</span></div>
              <p className="pl-3.5 text-muted">{c.what}{c.why ? <span className={c.state === 'error' ? 'text-amber' : 'text-muted'}> {c.why}</span> : ''}</p>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}

function Live({ show }: { show: (i: number | null) => void }) {
  const [l] = useLoad<any>(() => call('anom.live'), [], 15_000)
  if (!l) return <Empty>Reading…</Empty>
  const chart = (keys: [string, string][], title: string, f: (y: number) => string) => {
    const s = keys.map(([k, label], i) => ({ id: k, label, color: SERIES[i], points: (l.series[k] ?? []).map((p: any) => ({ x: p.t, y: p.v })) })).filter((x) => x.points.length > 1)
    return s.length ? <LineChart title={title} height={170} series={s} formatX={clock} formatY={f} /> : <Empty>{title}: no readings in the last hour yet.</Empty>
  }
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="Resources, last hour" testid="anom-resources" right={l.at ? `Read ${clock(l.at)}` : 'Waiting for the tracker'}>
        {chart([['cpu', 'CPU'], ['mem', 'Memory'], ['gpu', 'GPU']], 'Use in %', (y) => `${Math.round(y)}%`)}
        <p className="mt-1 text-[12px] text-muted">{l.normal.cpu === null ? 'Normal levels are still being learned.' : `Normal for this Mac: CPU ${Math.round(l.normal.cpu)}%, memory ${Math.round(l.normal.mem ?? 0)}%, GPU ${l.normal.gpu === null ? 'unknown' : `${Math.round(l.normal.gpu)}%`}.`}</p>
      </Panel>
      <Panel title="Network speed, last hour">{chart([['rx', 'Download'], ['tx', 'Upload']], 'Per second', (y) => bytes(y))}</Panel>
      <Panel title="Apps" testid="anom-apps">
        <table className="w-full text-[12.5px]"><thead className="text-left text-[11px] text-muted"><tr><th className="font-normal">App</th><th className="text-right font-normal">CPU</th><th className="text-right font-normal">Its normal</th><th className="text-right font-normal">Memory</th></tr></thead>
          <tbody>{l.apps.map((a: any) => <tr key={a.app} className="border-t border-white/5"><td className="max-w-[220px] truncate py-1 text-ink">{a.app}{a.n > 1 ? <span className="text-muted"> · {a.n} processes</span> : ''}</td><td className="data text-right">{Math.round(a.cpu)}%</td><td className="data text-right text-muted">{a.normal === null ? 'learning' : `${Math.round(a.normal)}%`}</td><td className="data text-right">{bytes(a.mem)}</td></tr>)}</tbody></table>
        {!l.apps.length && <Empty>Waiting for the first reading (up to a minute).</Empty>}
        <p className="mt-1 text-[11.5px] text-muted">CPU is a share of one core, so busy apps can pass 100%.</p>
      </Panel>
      <Panel title="Network activity" testid="anom-network">
        {l.network.length ? l.network.map((n: any) => <div key={n.app} className="flex gap-3 border-t border-white/5 py-1 text-[12.5px]"><span className="w-40 shrink-0 truncate text-ink">{n.app}</span><span className="min-w-0 flex-1 truncate text-muted">{n.remotes.join(', ') || 'Waiting for connections'}</span><span className="data shrink-0 text-muted">{n.total}</span></div>) : <Empty>No connections read yet. This runs every 5 minutes, or press “Check now”.</Empty>}
        <p className="mt-1 text-[11.5px] text-muted">Your own apps only. macOS hides the connections of its system services.</p>
      </Panel>
      <Processes show={show} />
      <Panel title="Event feed" className="lg:col-span-2" testid="anom-events">
        <div className="max-h-[300px] overflow-y-auto scroll-thin">{l.events.length ? l.events.map((e: any) => <div key={e.id} className="flex gap-3 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="data w-32 shrink-0 text-muted">{when(e.at)}</span><span className="w-20 shrink-0 text-accent">{e.source}</span><span className="min-w-0 text-ink">{e.resource} <span className="text-muted">{e.detail || e.kind}</span></span></div>) : <Empty>No events yet. New programs, first connections, file changes and sign-ins appear here.</Empty>}</div>
      </Panel>
    </div>
  )
}

function Area({ cats, show, note }: { cats: Category[]; show: (i: number | null) => void; note: string }) {
  const [xs] = useLoad(() => call('anom.list', { days: 90 }), [], 60_000)
  const [o] = useLoad<any>(() => call('anom.overview'), [], 60_000)
  if (!xs || !o) return <Empty>Reading…</Empty>
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">{note}</p>
      <div className={`grid gap-3 ${cats.length > 1 ? 'lg:grid-cols-2' : ''}`}>
        {cats.map((c) => {
          const mine = xs.filter((x) => x.category === c)
          const mon = o.coverage.filter((m: any) => m.category === c)
          const active = mine.filter((x) => ['open', 'investigating', 'confirmed'].includes(x.status))
          const past = mine.filter((x) => !active.includes(x))
          return (
            <Panel key={c} title={CATEGORY_LABEL[c]} right={`${active.length} open`} testid={`anom-area-${c}`}>
              {active.length ? active.slice(0, 15).map((a) => <Row key={a.id} a={a} show={show} />) : <Empty>Nothing unusual is open.</Empty>}
              {past.length > 0 && <p className="mt-1 text-[12px] text-muted">{past.length} earlier item{past.length > 1 ? 's' : ''} in the last 90 days (see History).</p>}
              <div className="mt-2 space-y-0.5 border-t border-white/10 pt-2 text-[12px]">{mon.map((m: any) => <p key={m.id} className="text-muted"><i className="mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: STATE[m.state].c }} /><span className="text-ink/85">{m.label}:</span> {m.state === 'on' ? `last checked ${when(m.lastAt)}` : (m.why ?? STATE[m.state].t)}</p>)}</div>
            </Panel>
          )
        })}
      </div>
    </div>
  )
}

function Cases({ open, setOpen }: { open: number | null; setOpen: (i: number | null) => void }) {
  const [only, setOnly] = useState(true)
  const [xs] = useLoad(() => call('anom.incidents', only), [only], 60_000)
  const id = open ?? xs?.[0]?.id ?? null
  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <Panel title="Investigations" right={<label className="flex items-center gap-1"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Open only</label>} testid="anom-cases">
        {xs?.length ? xs.map((i) => <button key={i.id} onClick={() => setOpen(i.id)} className={`block w-full border-t border-white/5 px-1 py-1.5 text-left first:border-0 ${i.id === id ? 'bg-accent/10' : 'hover:bg-white/[0.03]'}`}><span className="flex items-center gap-2"><Sev s={i.severity} /><span className="ml-auto text-[11.5px] text-muted">{when(i.openedAt)}</span></span><span className="mt-0.5 block text-[12.5px] text-ink">{i.title}</span><span className="text-[11.5px] text-muted">{i.signals} signal{i.signals > 1 ? 's' : ''} · {STATUS[i.status]}</span></button>) : <Empty>{only ? 'No open investigations.' : 'No investigations yet.'}</Empty>}
      </Panel>
      {id ? <Case key={id} id={id} /> : <Empty>When JARVIS finds something unusual, the full report appears here.</Empty>}
    </div>
  )
}

export function Case({ id }: { id: number }) {
  const [c, load, err] = useLoad<any>(() => call('anom.incident', id), [id])
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<{ a: number; act: string; label: string; effect: string; undo: string } | null>(null)
  if (err) return <Empty>{err}</Empty>
  if (!c) return <Empty>Reading…</Empty>
  const r = c.report as Report
  const go = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try {
      const x = await f()
      if (ok || typeof x === 'string') toast(ok ?? (x as string).slice(0, 160), 'info')
      load()
    } catch (e) {
      toast(errText(e), 'error')
    }
    setBusy(false)
  }
  const acts = c.anomalies.flatMap((a: Anomaly) => a.actions.filter((x) => x.permission === 'approval').map((x) => ({ a: a.id, ...x })))
  const tips = [...new Set(c.anomalies.flatMap((a: Anomaly) => a.actions.filter((x) => x.permission === 'recommend').map((x) => x.label)))] as string[]
  const live = ['open', 'investigating', 'confirmed'].includes(c.status)
  const Q = ({ q, children }: { q: string; children: ReactNode }) => <div className="border-t border-white/5 py-2 first:border-0"><dt className="text-[12px] text-accent">{q}</dt><dd className="mt-0.5 space-y-0.5 text-[13px] text-ink/90">{children}</dd></div>
  return (
    <div className="min-w-0 space-y-3" data-testid="anom-case">
      <div className="rounded border border-white/10 bg-black/20 p-3">
        <div className="flex flex-wrap items-center gap-2"><Sev s={c.severity} /><span className="text-[12px] text-muted">{Math.round(c.confidence * 100)}% sure this is unusual</span><span className="text-[12px] text-muted">{c.uid} · {STATUS[c.status]}</span></div>
        <h2 className="mt-1.5 text-[17px] text-ink">{c.title}</h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {live ? <>
            <button className="hud-btn text-[12px]" disabled={busy} onClick={() => void go(() => call('anom.decideIncident', id, 'false_positive'), 'Marked as normal. JARVIS stays quiet unless it gets worse.')} data-testid="anom-normal">This is normal</button>
            <button className="hud-btn text-[12px]" disabled={busy} onClick={() => void go(() => call('anom.decideIncident', id, 'confirmed'), 'Confirmed, and saved to memory.')} data-testid="anom-confirm">It’s a real problem</button>
            <button className="hud-btn text-[12px]" disabled={busy} onClick={() => void go(() => call('anom.decideIncident', id, 'resolved'), 'Resolved.')} data-testid="anom-resolve"><Check size={12} className="mr-1 inline" />Resolved</button>
          </> : <button className="hud-btn text-[12px]" disabled={busy} onClick={() => void go(async () => { for (const a of c.anomalies) await call('anom.decide', a.id, 'open'); await call('anom.decideIncident', id, 'open') }, 'Reopened.')}>Reopen</button>}
          <button className="hud-btn text-[12px]" disabled={busy} onClick={() => void go(() => call('anom.ai', id), 'JARVIS wrote its reading below.')}>{busy ? <Loader2 size={12} className="animate-spin" /> : 'Ask JARVIS to explain'}</button>
        </div>
      </div>
      <Agent id={id} agent={c.agent} reload={load} />
      <div className="grid gap-3 xl:grid-cols-[1.25fr_1fr]">
        <Panel title="What JARVIS found" testid="anom-report">
          <dl>
            <Q q="What happened?">{r.what}</Q>
            <Q q="When did it begin?">{r.when}</Q>
            <Q q="Who or what is involved?">{r.who.join(', ')}</Q>
            <Q q="What is different from normal?">{r.changed.map((x) => <p key={x}>{x}</p>)}</Q>
            <Q q="Is it related to anything else?">{r.related.length ? r.related.map((x, i) => <p key={i}>{x}</p>) : 'No related signals.'}</Q>
            <Q q="Is it expected?">{r.expected}</Q>
            <Q q="What supports this?"><ul className="list-disc pl-4">{r.evidence.map((x) => <li key={x}>{x}</li>)}</ul></Q>
          </dl>
          <p className="mt-2 border-t border-white/10 pt-2 text-[12px] text-muted">{r.certainty}</p>
        </Panel>
        <div className="space-y-3">
          <Panel title="What to do" testid="anom-actions">
            <ul className="space-y-1 text-[13px] text-ink/90">{tips.map((t) => <li key={t}>{t}</li>)}</ul>
            {acts.length > 0 && <div className="mt-2 space-y-1.5"><p className="text-[12px] text-muted">JARVIS can do these for you. It always asks first.</p>{acts.map((x: any) => <button key={`${x.a}${x.id}`} className="hud-btn block text-[12px]" data-testid={`anom-act-${x.id}`} onClick={() => void call('anom.preview', x.a, x.id).then((p) => setPlan({ a: x.a, act: x.id, ...p }), (e) => toast(errText(e), 'error'))}>{x.label}…</button>)}</div>}
            {plan && <div className="mt-2 rounded border border-amber/40 bg-amber/5 p-2 text-[12.5px]" role="alertdialog" aria-label="Approve this action" data-testid="anom-approve"><p className="text-ink">{plan.label}?</p><p className="mt-1 text-muted">{plan.effect}</p><p className="mt-1 text-muted">Undo: {plan.undo}</p><div className="mt-2 flex gap-1.5"><button className="hud-btn primary text-[12px]" disabled={busy} data-testid="anom-approve-yes" onClick={() => void go(() => call('anom.act', plan.a, plan.act, true)).then(() => setPlan(null))}>Approve</button><button className="hud-btn text-[12px]" onClick={() => setPlan(null)}>Cancel</button></div></div>}
          </Panel>
          <Panel title="Possible explanations"><ul className="list-disc space-y-0.5 pl-4 text-[13px] text-ink/90">{[...new Set(c.anomalies.flatMap((a: Anomaly) => a.explanations) as string[])].slice(0, 8).map((x) => <li key={x}>{x}</li>)}</ul><p className="mt-1.5 text-[12px] text-muted">Possibilities, not conclusions.</p></Panel>
          {c.ai && <Panel title="JARVIS’s reading"><p className="text-[13px] whitespace-pre-wrap text-ink/90">{c.ai}</p><p className="mt-1 text-[12px] text-muted">Written by AI from the facts on this page.</p></Panel>}
          <Panel title="Timeline" testid="anom-timeline"><ol className="space-y-1.5 border-l border-white/15 pl-3">{c.timeline.map((t: any, i: number) => <li key={i} className="relative text-[12.5px]"><i className="absolute top-1.5 -left-[15.5px] h-1.5 w-1.5 rounded-full" style={{ background: t.severity ? SEV[t.severity as Severity].color : '#7fa6b8' }} /><span className="data mr-2 text-muted">{when(t.at)}</span><span className="text-ink/90">{t.text}</span></li>)}</ol></Panel>
        </div>
      </div>
    </div>
  )
}

function History({ show }: { show: (i: number | null) => void }) {
  const [days, setDays] = useState(30)
  const [a] = useLoad<any>(() => call('anom.analytics', days), [days])
  if (!a) return <Empty>Reading…</Empty>
  const max = Math.max(1, ...a.perDay.map((d: any) => d.n))
  const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`)
  const Stat = ({ k, v, n }: { k: string; v: string; n: string }) => <div className="rounded border border-white/10 bg-black/20 p-3"><div className="text-[12px] text-muted">{k}</div><div className="font-display text-[22px] text-ink">{v}</div><div className="text-[12px] text-muted">{n}</div></div>
  return (
    <div className="space-y-3">
      <div className="seg w-fit" role="group" aria-label="Period">{[7, 30, 90].map((d) => <button key={d} aria-pressed={days === d} data-active={days === d} onClick={() => setDays(d)}>{d} days</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat k="Anomalies" v={String(a.total)} n={`in ${days} days`} />
        <Stat k="Accuracy" v={pct(a.precision)} n={a.reviewed ? `real problems among ${a.reviewed} you reviewed` : 'needs your reviews first'} />
        <Stat k="False alarms" v={pct(a.falsePositiveRate)} n={a.reviewed ? 'you marked as normal' : 'needs your reviews first'} />
        <Stat k="Usual length" v={a.medianMinutes === null ? '–' : `${Math.round(a.medianMinutes)} min`} n="for things that ended" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Anomalies per day" testid="anom-perday">
          <div className="flex h-32 items-end gap-[2px]" role="img" aria-label={`Anomalies per day, highest ${max}`}>{a.perDay.map((d: any) => <div key={d.t} className="flex h-full flex-1 items-end" title={`${new Date(d.t).toLocaleDateString()}: ${d.n}`}><i className="block w-full rounded-t-[3px]" style={{ height: `${d.n ? Math.max(4, (d.n / max) * 100) : 1}%`, background: d.n ? SERIES[0] : 'rgba(255,255,255,0.12)' }} /></div>)}</div>
          <div className="mt-1 flex justify-between text-[11.5px] text-muted"><span>{new Date(a.perDay[0].t).toLocaleDateString()}</span><span>Most in a day: {Math.max(...a.perDay.map((d: any) => d.n))}</span><span>Today</span></div>
          <div className="mt-2 flex flex-wrap gap-x-4 text-[12px] text-muted">{a.byCategory.map((c: any) => <span key={c.category}>{CATEGORY_LABEL[c.category as Category]} <b className="data font-normal text-ink">{c.n}</b></span>)}</div>
        </Panel>
        <HealthHistory />
        <Panel title="Keeps coming back">{a.recurring.length ? a.recurring.map((r: any) => <p key={r.title} className="flex gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 text-ink">{r.title}</span><span className="data text-muted">{r.n}×</span><span className="text-muted">{when(r.last)}</span></p>) : <Empty>Nothing has repeated.</Empty>}</Panel>
        <Reports saved={a.reports} />
      </div>
      <Panel title="All anomalies" testid="anom-history">{a.history.length ? a.history.map((x: Anomaly) => <div key={x.id}><Row a={x} show={show} /><p className="pb-1 pl-2 text-[11.5px] text-muted">{STATUS[x.status]}{x.note ? `: ${x.note}` : ''}</p></div>) : <Empty>Nothing recorded in this period.</Empty>}</Panel>
    </div>
  )
}
