// Planet Discovery — the research workstation: overview, candidates, astronomical analysis, research
// library, activity and settings. Everything shown comes from stored records; empty states say what
// has not happened yet rather than inventing data.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Activity, BookOpen, CircleAlert, Cpu, Database, ExternalLink, FileText, Gauge, LineChart, ListChecks, Pause, Play, RefreshCw, Search, Settings2, Sparkles, Telescope, Trash2, X } from 'lucide-react'
import type { AnalysisRunView, CandidateStatus, CandidateView, DocumentView, ScienceSettings, TaskView } from '@shared/science/types'
import { STATUS_LABEL, STATUSES } from '@shared/science/types'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

type Overview = Awaited<ReturnType<typeof window.jarvis.call<'science.overview'>>>
type Cand = Awaited<ReturnType<typeof window.jarvis.call<'science.candidate'>>>
type Sec = 'overview' | 'candidates' | 'analysis' | 'library' | 'activity' | 'settings'

function useSci<T>(load: () => Promise<T>, deps: unknown[] = [], poll = 0): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => void load().then(setV, (e) => toast(errText(e), 'error')), deps)
  useEffect(reload, [reload])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'science' && reload()), [reload])
  useEffect(() => {
    if (!poll) return
    const t = setInterval(reload, poll)
    return () => clearInterval(t)
  }, [reload, poll])
  return [v, reload]
}
const act = async <T,>(p: Promise<T>, ok?: string) => {
  try {
    const v = await p
    if (ok) toast(ok, 'info')
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}
const fmtN = (n: number) => n.toLocaleString()
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

export function PlanetDiscovery() {
  const focus = useStore((s) => s.scienceFocus)
  const [sec, setSec] = useState<Sec>('overview')
  const [cand, setCand] = useState<number | null>(null)
  const [runId, setRunId] = useState<number | null>(null)
  useEffect(() => {
    if (!focus) return
    const [s, id] = focus.split(':')
    if (s === 'candidate' && id) (setSec('candidates'), setCand(Number(id)))
    else if (s === 'run' && id) (setSec('analysis'), setRunId(Number(id)))
    else if (['overview', 'candidates', 'analysis', 'library', 'activity', 'settings'].includes(s)) setSec(s as Sec)
    useStore.setState({ scienceFocus: null })
  }, [focus])
  const nav = (id: Sec, label: string, icon: ReactNode) => (
    <button key={id} onClick={() => (setSec(id), setCand(null))} data-active={sec === id} className="arc-nav-item" aria-current={sec === id ? 'page' : undefined}>
      {icon}
      <span className="flex-1">{label}</span>
    </button>
  )
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[196px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] px-2 py-3" aria-label="Planet Discovery">
        <div className="flex items-center gap-2 px-2 pb-3">
          <Telescope size={18} className="text-accent" />
          <div>
            <div className="font-display text-[11px] tracking-[0.2em] text-accent uppercase">Planet</div>
            <div className="text-[10.5px] text-faint">Discovery</div>
          </div>
        </div>
        {nav('overview', 'Research Overview', <Gauge size={15} />)}
        {nav('candidates', 'Candidate Discoveries', <Sparkles size={15} />)}
        {nav('analysis', 'Astronomical Analysis', <LineChart size={15} />)}
        {nav('library', 'Research Library', <BookOpen size={15} />)}
        {nav('activity', 'Research Activity', <Activity size={15} />)}
        {nav('settings', 'Research Settings', <Settings2 size={15} />)}
        <EngineChip />
      </nav>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 scroll-thin" key={`${sec}:${cand ?? ''}`} style={{ animation: 'fadeIn .18s ease-out' }}>
        {sec === 'overview' && <OverviewSec go={setSec} openCand={(id) => (setSec('candidates'), setCand(id))} />}
        {sec === 'candidates' && (cand ? <CandidateDetail id={cand} onClose={() => setCand(null)} openRun={(id) => (setSec('analysis'), setRunId(id))} /> : <Candidates open={setCand} />)}
        {sec === 'analysis' && <AnalysisSec runId={runId} setRunId={setRunId} />}
        {sec === 'library' && <LibrarySec />}
        {sec === 'activity' && <ActivitySec />}
        {sec === 'settings' && <SettingsSec />}
      </div>
    </div>
  )
}

function EngineChip() {
  const [o] = useSci(() => call('science.overview'), [], 15000)
  if (!o) return null
  const on = o.settings.enabled
  return (
    <div className="mt-auto px-1 pt-2">
      <div className={`rounded-sm border px-2 py-1.5 text-[11px] ${on && !o.pausedReason ? 'border-[#3ddc84]/30 text-[#3ddc84]' : on ? 'border-amber/30 text-amber' : 'border-white/15 text-muted'}`} title={o.pausedReason ?? ''}>
        <div className="flex items-center gap-1.5">
          <Cpu size={12} /> {on ? (o.pausedReason ? 'Paused' : o.current ? 'Working' : 'Idle — waiting') : 'Engine off'}
        </div>
        {o.current && <div className="mt-0.5 truncate text-[10px] text-faint">{o.current.kind.replace(/_/g, ' ')} · {o.current.key}</div>}
      </div>
    </div>
  )
}

function Panel({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] ${className}`}>
      <header className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <h3 className="hud-label flex-1 !text-[10px]">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}
function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] p-3">
      <div className="text-[10px] tracking-[0.1em] text-faint uppercase">{label}</div>
      <div className="data mt-1 text-[20px] text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-faint">{sub}</div>}
    </div>
  )
}
const STATUS_TONE: Record<CandidateStatus, string> = { new_signal: 'text-muted border-white/15', potential_candidate: 'text-accent border-[rgba(var(--accent-rgb),0.4)]', needs_investigation: 'text-amber border-amber/40', independently_supported: 'text-[#3ddc84] border-[#3ddc84]/40', externally_reported: 'text-[#c58cff] border-[#c58cff]/40', confirmed_planet: 'text-[#ffd24d] border-[#ffd24d]/40', rejected: 'text-faint border-white/10' }
function StatusChip({ s }: { s: CandidateStatus }) {
  return <span className={`inline-block rounded-sm border px-1.5 py-[1px] text-[10.5px] ${STATUS_TONE[s]}`} title={STATUS_LABEL[s]}>{STATUS_LABEL[s].replace(' (NASA Exoplanet Archive)', '').replace(' (JARVIS assessment)', '')}</span>
}

// ---------------------------------------------------------------- A. overview

function OverviewSec({ go, openCand }: { go: (s: Sec) => void; openCand: (id: number) => void }) {
  const [o, reload] = useSci<Overview>(() => call('science.overview'), [], 10000)
  const [top] = useSci(() => call('science.candidates', { status: 'own', sort: 'priority' }))
  if (!o) return <div className="text-[13px] text-faint">Loading…</div>
  const own = o.candidates.potential_candidate + o.candidates.needs_investigation + o.candidates.independently_supported
  return (
    <div className="space-y-3">
      <div className={`flex flex-wrap items-center gap-3 rounded-[3px] border p-4 ${o.settings.enabled ? 'border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(var(--accent-rgb),0.05)]' : 'border-white/10 bg-white/[0.02]'}`}>
        <Telescope size={24} className="text-accent" />
        <div className="min-w-0 flex-1">
          <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">{o.settings.enabled ? (o.pausedReason ? 'Research engine paused' : 'Research engine running') : 'Research engine off'}</div>
          <div className="mt-0.5 text-[12.5px] text-muted">
            {o.settings.enabled ? o.pausedReason ?? (o.current ? `Now: ${o.current.kind.replace(/_/g, ' ')} (${o.current.key}).` : 'Waiting for the next scheduled task.') : 'When started, JARVIS works on its own within your limits: catalogue snapshots, the literature for the last ' + o.settings.windowYears + ' years, and transit searches of public TESS light curves. It only runs while JARVIS is open on this Mac.'}
          </div>
        </div>
        {o.settings.enabled ? (
          <>
            <button className="hud-btn flex items-center gap-1" onClick={() => act(call('science.runNow'), 'Ran pending tasks.').then(reload)}><RefreshCw size={13} /> Run pending now</button>
            <button className="hud-btn flex items-center gap-1" onClick={() => act(call('science.setSettings', { enabled: false })).then(reload)}><Pause size={13} /> Pause</button>
          </>
        ) : (
          <button className="hud-btn primary flex items-center gap-1.5" onClick={() => act(call('science.setSettings', { enabled: true }), 'Research engine started.').then(reload)}><Play size={13} /> Start research</button>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <Tile label="Historical literature" value={`${o.history.monthsDone}/${o.history.monthsTotal}`} sub={`months processed (${o.history.windowStart} → ${o.history.windowEnd})`} />
        <Tile label="Papers indexed" value={fmtN(o.history.papersIndexed)} sub={`${fmtN(o.history.papersDiscovered)} discovered · ${fmtN(o.history.reportsIndexed)} NASA reports`} />
        <Tile label="Light curves analysed" value={fmtN(o.observations.analysed)} sub={`${fmtN(o.observations.targetsListed)} listed · ${fmtN(o.observations.downloaded)} downloaded · ${o.observations.failed} failed`} />
        <Tile label="JARVIS candidates" value={own} sub={`${o.candidates.new_signal} new signals · ${o.candidates.rejected} likely false positives`} />
      </div>
      <div className="h-1.5 rounded-full bg-white/10" title="Historical literature progress"><div className="h-1.5 rounded-full bg-accent transition-all" style={{ width: `${o.history.monthsTotal ? (o.history.monthsDone / o.history.monthsTotal) * 100 : 0}%` }} /></div>
      <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
        <Panel title="Candidates by status" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => go('candidates')}>All candidates</button>}>
          <div className="grid grid-cols-2 gap-1.5 text-[12.5px]">
            {STATUSES.map((s) => (
              <div key={s} className="flex items-center justify-between gap-2"><StatusChip s={s} /><span className="data">{o.candidates[s]}</span></div>
            ))}
          </div>
          <p className="mt-2 text-[10.5px] text-faint">The first five statuses are JARVIS’s internal assessment. “Externally reported” and “confirmed” come only from the NASA Exoplanet Archive catalogues.</p>
          {top && top.length > 0 && (
            <div className="mt-3">
              <div className="hud-label mb-1 !text-[9.5px]">Highest priority</div>
              {top.slice(0, 4).map((c) => (
                <button key={c.id} onClick={() => openCand(c.id)} className="flex w-full items-center gap-2 py-1 text-left text-[12.5px] hover:text-accent">
                  <span className="font-mono">{c.code}</span><StatusChip s={c.status} /><span className="ml-auto text-faint">P {c.period.value.toFixed(2)} d · SNR {c.snr.toFixed(1)}</span>
                </button>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Catalogues & calibration">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div><div className="data text-[17px]">{fmtN(o.catalog.confirmed)}</div><div className="text-[10.5px] text-faint">confirmed planets</div></div>
            <div><div className="data text-[17px]">{fmtN(o.catalog.toi)}</div><div className="text-[10.5px] text-faint">TESS TOIs</div></div>
            <div><div className="data text-[17px]">{fmtN(o.catalog.koi)}</div><div className="text-[10.5px] text-faint">Kepler KOIs</div></div>
          </div>
          <p className="mt-2 text-[11px] text-faint">Last snapshot: {o.catalog.lastSync ? when(o.catalog.lastSync) : 'not yet'}.</p>
          <p className="mt-2 text-[12px] text-muted">Pipeline calibration on known planets: <b className="text-ink">{o.calibration.recovered}</b> recovered of <b className="text-ink">{o.calibration.attempted}</b> attempted{o.calibration.attempted ? ` (${Math.round((o.calibration.recovered / o.calibration.attempted) * 100)}%)` : ''}. Single sectors miss shallow and long-period planets, so this is expected to be below 100%.</p>
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Latest research activity" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => go('activity')}>All activity</button>}>
          {!o.recent.length && <p className="text-[12.5px] text-muted">Nothing yet — start the research engine.</p>}
          {o.recent.map((e, i) => (
            <div key={i} className="flex gap-2 border-b border-white/5 py-1 text-[12px] last:border-0">
              <span className="w-24 shrink-0 text-faint">{when(e.at)}</span>
              <span className={e.severity === 'error' ? 'text-crimson' : e.severity === 'important' ? 'text-amber' : e.severity === 'notable' ? 'text-ink' : 'text-muted'}>{e.text}</span>
            </div>
          ))}
        </Panel>
        <Panel title="Data sources">
          {o.sources.map((s) => (
            <div key={s.id} className="flex items-start gap-2 border-b border-white/5 py-1.5 text-[12px] last:border-0">
              <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${s.status === 'ok' ? 'bg-[#3ddc84]' : s.status === 'error' ? 'bg-crimson' : s.status === 'unconfigured' ? 'bg-amber' : 'bg-white/20'}`} />
              <span className="min-w-0 flex-1"><span className="text-ink">{s.name}</span><span className="block text-[11px] text-faint">{s.detail}</span></span>
            </div>
          ))}
          <p className="mt-2 text-[11px] text-faint">Resources: load {o.resources.loadPerCore}/core (limit {o.settings.maxLoadPerCore}) · {o.resources.analysesLastHour}/{o.settings.maxAnalysesPerHour} analyses and {o.resources.downloadsLastHour}/{o.settings.maxDownloadsPerHour} downloads in the last hour · cache {o.resources.cacheMb} MB / {o.settings.cacheLimitMb} MB.</p>
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- B. candidates

function Candidates({ open }: { open: (id: number) => void }) {
  const [status, setStatus] = useState<CandidateStatus | 'own' | 'all'>('own')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'priority' | 'recent' | 'snr' | 'period'>('priority')
  const [list] = useSci(() => call('science.candidates', { status, q, sort }), [status, q, sort])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-64">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Code or TIC number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search candidates" />
        </div>
        <select className="hud-input !py-1 !text-[12px]" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status filter">
          <option value="own">JARVIS’s own candidates</option>
          <option value="all">All, including known planets and rejected</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select className="hud-input !py-1 !text-[12px]" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
          <option value="priority">Research priority</option>
          <option value="recent">Recently updated</option>
          <option value="snr">Signal-to-noise</option>
          <option value="period">Period</option>
        </select>
        <span className="text-[11.5px] text-faint">{list?.length ?? 0} shown</span>
      </div>
      <Panel title="Candidate discoveries">
        {!list?.length ? (
          <p className="py-6 text-center text-[12.5px] text-muted">No candidates {status === 'own' ? 'of JARVIS’s own ' : ''}yet. Candidates appear only when a transit search of real TESS data finds a signal that passes detection (SDE ≥ 9, SNR ≥ 7.1, ≥ 3 transits).</p>
        ) : (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[10.5px] text-faint"><th className="font-normal">Candidate</th><th className="font-normal">Status</th><th className="font-normal">Period</th><th className="font-normal">Depth</th><th className="font-normal">Radius (est.)</th><th className="font-normal">SNR</th><th className="font-normal">Checks</th><th className="font-normal">Updated</th></tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} onClick={() => open(c.id)} className="cursor-pointer border-t border-white/5 hover:bg-white/[0.03]">
                  <td className="py-1.5"><span className="font-mono text-ink">{c.code}</span><span className="block text-[10.5px] text-faint">TIC {c.tic}</span></td>
                  <td><StatusChip s={c.status} /></td>
                  <td className="data">{c.period.value.toFixed(3)} d</td>
                  <td className="data">{Math.round(c.depthPpm.value)} ppm</td>
                  <td className="data">{c.radiusEarth.value ? `${c.radiusEarth.value.value.toFixed(1)} R⊕` : '—'}</td>
                  <td className="data">{c.snr.toFixed(1)}</td>
                  <td className="text-[11px]"><Checks c={c} /></td>
                  <td className="text-[11px] text-faint">{when(c.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  )
}
function Checks({ c }: { c: CandidateView }) {
  const n = (r: string) => c.assessment.checks.filter((x) => x.result === r).length
  return <span title={c.assessment.confidenceWhy}><span className="text-[#3ddc84]">{n('pass')}✓</span> <span className="text-amber">{n('warn')}!</span> <span className="text-crimson">{n('fail')}✗</span></span>
}

function CandidateDetail({ id, onClose, openRun }: { id: number; onClose: () => void; openRun: (id: number) => void }) {
  const [c] = useSci<Cand>(() => call('science.candidate', id), [id])
  const [run, setRun] = useState<AnalysisRunView | null>(null)
  const [report, setReport] = useState<{ markdown: string; aiSummary: string | null; svg: string | null } | null>(null)
  const [datasets] = useSci(() => (c ? call('science.datasets', c.tic) : Promise.resolve([])), [c?.tic])
  useEffect(() => {
    if (c?.runs[0]) void call('science.run', c.runs[0].id).then(setRun, () => undefined)
  }, [c?.runs[0]?.id])
  if (!c) return <div className="text-[13px] text-faint">Loading candidate…</div>
  const m = (label: string, v: string, kind: string, note?: string) => (
    <div className="grid grid-cols-[9rem_1fr_6rem] gap-2 border-b border-white/5 py-1 text-[12.5px] last:border-0" title={note}>
      <span className="text-faint">{label}</span>
      <span className="data text-ink">{v}</span>
      <span className={`text-right text-[10.5px] ${kind === 'measured' ? 'text-[#3ddc84]' : kind === 'estimated' ? 'text-amber' : kind === 'catalogue' ? 'text-[#c58cff]' : 'text-faint'}`}>{kind}</span>
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn" onClick={onClose}>← Candidates</button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="font-mono text-[15px] text-ink">{c.code}</span><StatusChip s={c.status} /><span className="text-[11px] text-faint">priority {c.priority}</span></div>
          <div className="text-[11.5px] text-faint">{c.starName} · TIC {c.tic}{c.ra !== null ? ` · RA ${c.ra.toFixed(4)}°, Dec ${c.dec!.toFixed(4)}°` : ''} · sectors {c.sectors.join(', ') || '—'}{c.observedFrom ? ` · observed ${c.observedFrom} → ${c.observedTo}` : ''}</div>
        </div>
        <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => act(call('science.investigate', c.tic), 'Queued all sectors of this star.')}><RefreshCw size={12} /> Re-investigate</button>
        <button className="hud-btn primary flex items-center gap-1 !text-[11px]" onClick={async () => setReport(await act(call('science.report', c.id, false)))}><FileText size={12} /> Report</button>
      </div>
      <div className={`rounded-sm border px-3 py-2 text-[12px] ${c.statusSource === 'jarvis' ? 'border-amber/30 bg-amber/[0.04] text-amber' : 'border-[#c58cff]/30 text-[#c58cff]'}`}>
        {c.statusSource === 'jarvis' ? 'JARVIS’s internal assessment of public TESS data. This is not a scientific discovery or confirmation — it has not been reviewed by astronomers or verified with follow-up observations.' : 'This status comes from the NASA Exoplanet Archive catalogues, not from JARVIS’s own analysis.'}
      </div>
      <div className="grid gap-3 xl:grid-cols-[1.2fr_1fr]">
        <Panel title="Transit (phase-folded, from the best run)" right={run && <button className="text-[11px] text-muted hover:text-accent" onClick={() => openRun(run.id)}>Run #{run.id}</button>}>
          {run?.plot?.folded[0] ? <FoldedPlot f={run.plot.folded[0]} /> : <p className="text-[12px] text-faint">No plot data.</p>}
        </Panel>
        <Panel title="Measurements">
          {m('Orbital period', `${c.period.value.toFixed(5)} d`, c.period.kind, c.period.note)}
          {m('Transit depth', `${Math.round(c.depthPpm.value)} ppm ${c.depthPpm.note ?? ''}`, c.depthPpm.kind)}
          {m('Duration', `${c.durationHours.value.toFixed(2)} h`, c.durationHours.kind, c.durationHours.note)}
          {m('Mid-transit (BTJD)', c.t0.value.toFixed(4), c.t0.kind, c.t0.note)}
          {m('Radius', c.radiusEarth.value ? `${c.radiusEarth.value.value.toFixed(2)} R⊕ (${c.radiusEarth.value.low.toFixed(2)}–${c.radiusEarth.value.high.toFixed(2)})` : 'unknown', c.radiusEarth.kind, c.radiusEarth.note)}
          {m('Mass', c.massEarth.kind === 'catalogue' ? c.massEarth.note ?? '' : 'unknown', c.massEarth.kind, c.massEarth.note)}
          {m('Equilibrium temp.', c.eqTempK.value ? `${Math.round(c.eqTempK.value)} K` : 'unknown', c.eqTempK.kind, c.eqTempK.note)}
          {m('Signal (SDE / SNR)', `${c.sde.toFixed(1)} / ${c.snr.toFixed(1)}`, 'measured')}
          {m('Transits observed', String(c.nTransits), 'measured')}
          {m('Star (Tmag, Teff, R*)', `${c.tmag?.toFixed(2) ?? '—'}, ${c.teff ? Math.round(c.teff) + ' K' : '—'}, ${c.rStar?.toFixed(2) ?? '—'} R☉`, 'catalogue', 'TESS Input Catalog values from the file header')}
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={`Verification checks · confidence ${c.assessment.confidence}`}>
          <p className="mb-2 text-[11.5px] text-faint">{c.assessment.confidenceWhy}</p>
          {c.assessment.checks.map((x) => (
            <div key={x.id} className="flex gap-2 border-b border-white/5 py-1 text-[12px] last:border-0" title={x.why}>
              <span className={`w-10 shrink-0 text-[10.5px] uppercase ${x.result === 'pass' ? 'text-[#3ddc84]' : x.result === 'warn' ? 'text-amber' : x.result === 'fail' ? 'text-crimson' : 'text-faint'}`}>{x.result}</span>
              <span className="flex-1 text-ink/90">{x.label}<span className="block text-[11px] text-faint">{x.why}</span></span>
              <span className="data text-right text-[11.5px] text-muted">{x.value}</span>
            </div>
          ))}
        </Panel>
        <div className="space-y-3">
          <Panel title="Alternative explanations">
            <ul className="list-disc space-y-1 pl-4 text-[12.5px] text-ink/90">{c.assessment.alternatives.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </Panel>
          <Panel title="Recommended next steps">
            <ul className="list-disc space-y-1 pl-4 text-[12.5px] text-ink/90">{c.assessment.nextSteps.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </Panel>
          <Panel title="Catalogue matches">
            {!c.matches.length && <p className="text-[12.5px] text-muted">No entry for this star in the confirmed-planet, TOI or KOI tables at the last snapshot.</p>}
            {c.matches.map((x, i) => (
              <a key={i} href={x.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-0.5 text-[12.5px] hover:text-accent">
                <span>{x.name}</span><span className="text-faint">{x.kind.toUpperCase()}{x.disposition ? ` · ${x.disposition}` : ''} · {x.relation.replace(/_/g, ' ')}{x.period ? ` · P ${x.period} d` : ''}</span><ExternalLink size={11} />
              </a>
            ))}
          </Panel>
        </div>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Evidence">
          {c.evidence.map((e, i) => (
            <div key={i} className="border-b border-white/5 py-1 text-[12px] last:border-0">
              <span className={`mr-1.5 text-[10.5px] uppercase ${e.stance === 'supports' ? 'text-[#3ddc84]' : e.stance === 'conflicts' ? 'text-crimson' : 'text-faint'}`}>{e.stance}</span>
              <span className="text-ink/90">{e.summary}</span>
              <span className="ml-1 text-[10.5px] text-faint">({e.kind}, {when(e.at)})</span>
            </div>
          ))}
        </Panel>
        <div className="space-y-3">
          <Panel title="Analysis history (status changes)">
            {c.events.map((e, i) => (
              <div key={i} className="border-b border-white/5 py-1 text-[12px] last:border-0">
                <span className="text-faint">{when(e.at)}</span> {e.from ? `${STATUS_LABEL[e.from as CandidateStatus]} → ` : ''}<b className="text-ink">{STATUS_LABEL[e.to as CandidateStatus]}</b>
                <div className="text-[11.5px] text-muted">{e.reason}</div>
              </div>
            ))}
          </Panel>
          <Panel title="Observations and publications">
            {(datasets ?? []).map((d) => (
              <div key={d.id} className="text-[11.5px] text-muted">
                <a className="hover:text-accent" href={d.url} target="_blank" rel="noreferrer">TESS sector {d.sector}</a> · {d.status}{d.sha256 ? ` · sha256 ${d.sha256.slice(0, 12)}…` : ''}
              </div>
            ))}
            <div className="mt-2">
              {c.papers.map((p) => (
                <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="block py-0.5 text-[12px] hover:text-accent">{p.title} <span className="text-faint">({p.relation})</span></a>
              ))}
              {!c.papers.length && <p className="text-[12px] text-faint">No indexed publication mentions this star yet.</p>}
            </div>
          </Panel>
        </div>
      </div>
      {report && <ReportView r={report} code={c.code} id={c.id} onClose={() => setReport(null)} onAi={async () => setReport(await act(call('science.report', c.id, true)))} />}
    </div>
  )
}

function ReportView({ r, code, onClose, onAi }: { r: { markdown: string; aiSummary: string | null; svg: string | null }; code: string; id: number; onClose: () => void; onAi: () => void }) {
  const html = useMemo(() => mdToHtml(r.markdown, r.svg), [r])
  const exportPdf = () => act(call('app.exportPdf', `<html><head><meta charset="utf-8"><style>body{font-family:-apple-system,Helvetica,sans-serif;max-width:760px;margin:24px auto;color:#111;line-height:1.5}h1{font-size:22px}h2{font-size:15px;margin-top:18px}svg{max-width:100%}</style></head><body>${r.aiSummary ? `<p><i>Plain-language summary (AI-written from the report):</i> ${esc(r.aiSummary)}</p>` : ''}${html}</body></html>`, `${code}-report.pdf`), 'Report exported.')
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" role="dialog" aria-label="Candidate report">
      <div className="hud-panel flex max-h-full w-full max-w-4xl flex-col">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2">
          <FileText size={14} className="text-accent" />
          <span className="flex-1 font-display text-[12px] tracking-[0.14em] text-accent uppercase">Report · {code}</span>
          {!r.aiSummary && <button className="hud-btn !text-[11px]" onClick={onAi}>Add plain-language summary (AI)</button>}
          <button className="hud-btn !text-[11px]" onClick={exportPdf}>Export PDF</button>
          <button className="p-1 text-muted hover:text-ink" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 scroll-thin">
          {r.aiSummary && <div className="mb-4 rounded-sm border border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(var(--accent-rgb),0.05)] p-3 text-[13px] text-ink/90"><div className="hud-label mb-1 !text-[9.5px]">Plain-language summary — written by the AI from this report</div>{r.aiSummary}</div>}
          <div className="sci-report text-[13px] leading-relaxed text-ink/90" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>
    </div>
  )
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Minimal markdown → HTML for the report (all text escaped; only the report's own SVG is inserted). */
function mdToHtml(md: string, svg: string | null): string {
  const out: string[] = []
  let list = false
  for (const raw of md.split('\n')) {
    const line = esc(raw).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s)]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>')
    if (/^- /.test(raw)) {
      if (!list) (out.push('<ul>'), (list = true))
      out.push(`<li>${line.slice(2)}</li>`)
      continue
    }
    if (list) (out.push('</ul>'), (list = false))
    if (raw.startsWith('# ')) out.push(`<h1 style="font-size:20px;margin:0 0 8px">${line.slice(2)}</h1>`)
    else if (raw.startsWith('## ')) {
      out.push(`<h2 style="font-size:14px;margin:16px 0 4px;letter-spacing:.04em">${line.slice(3)}</h2>`)
      if (raw.startsWith('## 3.') && svg && /^<svg[\s>]/.test(svg)) out.push(`<div style="margin:6px 0">${svg}</div>`)
    } else if (raw.trim()) out.push(`<p style="margin:4px 0">${line}</p>`)
  }
  if (list) out.push('</ul>')
  return out.join('\n')
}

// ---------------------------------------------------------------- C. analysis

function AnalysisSec({ runId, setRunId }: { runId: number | null; setRunId: (id: number | null) => void }) {
  const [runs] = useSci(() => call('science.runs', 150))
  const [run, setRun] = useState<AnalysisRunView | null>(null)
  const [tic, setTic] = useState('')
  useEffect(() => {
    const id = runId ?? runs?.find((r) => r.status === 'done')?.id
    if (id) void call('science.run', id).then(setRun, (e) => toast(errText(e), 'error'))
  }, [runId, runs])
  return (
    <div className="grid gap-3 xl:grid-cols-[300px_1fr]">
      <div className="space-y-3">
        <Panel title="Investigate a star">
          <form className="flex gap-1.5" onSubmit={(e) => (e.preventDefault(), void act(call('science.investigate', Number(tic.replace(/\D/g, ''))), undefined).then((r) => r && toast(r.text, 'info')))}>
            <input className="hud-input w-full !py-1 !text-[12px]" placeholder="TIC number, e.g. 283722336" value={tic} onChange={(e) => setTic(e.target.value)} aria-label="TIC number" />
            <button className="hud-btn !text-[11px]" disabled={!/\d{3,}/.test(tic)}>Queue</button>
          </form>
          <p className="mt-1 text-[10.5px] text-faint">Downloads its public TESS 2-minute light curves from MAST and runs the transit search.</p>
        </Panel>
        <Panel title={`Analysis runs (${runs?.length ?? 0})`}>
          <div className="max-h-[60vh] overflow-y-auto scroll-thin">
            {!runs?.length && <p className="text-[12px] text-muted">No analyses yet.</p>}
            {runs?.map((r) => (
              <button key={r.id} onClick={() => setRunId(r.id)} className={`block w-full border-b border-white/5 py-1.5 text-left text-[12px] ${run?.id === r.id ? 'text-accent' : 'hover:text-accent'}`}>
                <span className="font-mono">#{r.id}</span> TIC {r.tic}{r.sector ? ` · s${r.sector}` : ' · multi'} {r.detected > 0 && <span className="text-[#3ddc84]">· {r.detected} signal{r.detected > 1 ? 's' : ''}</span>} {r.status === 'failed' && <span className="text-crimson">· failed</span>}
                <span className="block text-[10.5px] text-faint">{when(r.at)}</span>
              </button>
            ))}
          </div>
        </Panel>
      </div>
      <div className="space-y-3">
        {!run ? (
          <Panel title="Astronomical analysis"><p className="text-[12.5px] text-muted">Select an analysis run. Runs appear after the engine (or “Investigate a star”) has analysed real TESS light curves.</p></Panel>
        ) : (
          <>
            <Panel title={`Run #${run.id} · TIC ${run.tic}`} right={<span className="text-[10.5px] text-faint">{run.algorithm}</span>}>
              <p className="text-[12.5px] text-ink/90">{run.summary || run.error}</p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px] text-muted md:grid-cols-5">
                <span>Points: <b className="text-ink">{fmtN(run.quality.points)}</b></span>
                <span>Quality-flagged removed: <b className="text-ink">{fmtN(run.quality.dropped)}</b></span>
                <span>Cadence: <b className="text-ink">{run.quality.cadenceMin} min</b></span>
                <span>Baseline: <b className="text-ink">{run.quality.baselineDays} d</b></span>
                <span>Noise (10-min): <b className="text-ink">{run.quality.noisePpm} ppm</b></span>
              </div>
            </Panel>
            {run.plot && (
              <Panel title="Stellar brightness (PDCSAP, normalised) with detrending model">
                <LightCurvePlot time={run.plot.time} flux={run.plot.flux} trend={run.plot.trend} transits={run.signals.filter((s) => s.detected).map((s) => s.fit)} />
              </Panel>
            )}
            {run.signals.map((s, i) => (
              <Panel key={i} title={`Signal ${i + 1}: ${s.detected ? 'passed detection' : 'below detection thresholds'}`} right={s.candidateId ? <button className="text-[11px] text-muted hover:text-accent" onClick={() => useStore.setState({ scienceFocus: `candidate:${s.candidateId}` })}>Candidate #{s.candidateId}</button> : undefined}>
                <div className="grid gap-3 lg:grid-cols-[1fr_1fr]">
                  {run.plot?.folded[i] ? <FoldedPlot f={run.plot.folded[i]} /> : <div />}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                    <span className="text-faint">Period</span><span className="data">{s.fit.period.toFixed(5)} d</span>
                    <span className="text-faint">Depth</span><span className="data">{Math.round(s.fit.depth * 1e6)} ± {Math.round(s.fit.depthErr * 1e6)} ppm</span>
                    <span className="text-faint">Duration</span><span className="data">{(s.fit.duration * 24).toFixed(2)} h</span>
                    <span className="text-faint">SDE / SNR</span><span className="data">{s.fit.sde.toFixed(1)} / {s.fit.snr.toFixed(1)}</span>
                    <span className="text-faint">Transits</span><span className="data">{s.fit.nTransits}</span>
                    <span className="text-faint">Odd/even</span><span className="data">{s.vetting.oddEven ? `${s.vetting.oddEven.sigma.toFixed(1)}σ` : '—'}</span>
                    <span className="text-faint">Secondary</span><span className="data">{s.vetting.secondary ? `${s.vetting.secondary.sigma.toFixed(1)}σ` : '—'}</span>
                    <span className="text-faint">Centroid shift</span><span className="data">{s.vetting.centroid ? `${s.vetting.centroid.shiftSigma.toFixed(1)}σ` : '—'}</span>
                    <span className="text-faint">Variability</span><span className="data">{s.vetting.variability && Number.isFinite(s.vetting.variability.period) ? `${s.vetting.variability.period.toFixed(2)} d${s.vetting.variability.alias ? ' (alias!)' : ''}` : '—'}</span>
                    <span className="text-faint">Implied size</span><span className="data">{s.vetting.impliedRadiusEarth ? `${s.vetting.impliedRadiusEarth.value.toFixed(1)} R⊕ (est.)` : '—'}</span>
                  </div>
                </div>
              </Panel>
            ))}
            <p className="text-[10.5px] text-faint">Reproducible: parameters {JSON.stringify(run.params)} on datasets #{run.datasetIds.join(', #')}.</p>
          </>
        )}
      </div>
    </div>
  )
}

function LightCurvePlot({ time, flux, trend, transits }: { time: number[]; flux: number[]; trend: number[]; transits: { period: number; t0: number }[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv || !time.length) return
    const dpr = window.devicePixelRatio || 1
    const W = cv.clientWidth
    const H = 200
    cv.width = W * dpr
    cv.height = H * dpr
    const g = cv.getContext('2d')!
    g.scale(dpr, dpr)
    g.clearRect(0, 0, W, H)
    const sorted = [...flux].sort((a, b) => a - b)
    const lo = sorted[Math.floor(sorted.length * 0.005)]
    const hi = sorted[Math.floor(sorted.length * 0.995)]
    const t0 = time[0]
    const t1 = time[time.length - 1]
    const X = (t: number) => 40 + ((t - t0) / (t1 - t0 || 1)) * (W - 50)
    const Y = (f: number) => 10 + ((hi - f) / (hi - lo || 1)) * (H - 30)
    g.fillStyle = 'rgba(255,255,255,0.4)'
    g.font = '10px ui-monospace'
    g.fillText(`${((hi - 1) * 1e3).toFixed(1)}‰`, 2, 14)
    g.fillText(`${((lo - 1) * 1e3).toFixed(1)}‰`, 2, H - 22)
    g.fillText(`BTJD ${t0.toFixed(1)}`, 40, H - 4)
    g.fillText(`${t1.toFixed(1)}`, W - 40, H - 4)
    for (const tr of transits) {
      g.fillStyle = 'rgba(255,210,77,0.12)'
      for (let k = Math.ceil((t0 - tr.t0) / tr.period); tr.t0 + k * tr.period <= t1; k++) g.fillRect(X(tr.t0 + k * tr.period) - 1, 10, 2, H - 30)
    }
    g.fillStyle = 'rgba(90,176,255,0.7)'
    for (let i = 0; i < time.length; i++) g.fillRect(X(time[i]), Y(flux[i]), 1.3, 1.3)
    g.strokeStyle = 'rgba(255,159,67,0.9)'
    g.lineWidth = 1.2
    g.beginPath()
    for (let i = 0; i < time.length; i++) {
      if (i && time[i] - time[i - 1] > 0.5) g.moveTo(X(time[i]), Y(trend[i]))
      else g[i ? 'lineTo' : 'moveTo'](X(time[i]), Y(trend[i]))
    }
    g.stroke()
  }, [time, flux, trend, transits])
  return (
    <div>
      <canvas ref={ref} className="h-[200px] w-full" role="img" aria-label="Light curve" />
      <div className="mt-1 flex gap-3 text-[10.5px] text-faint"><span className="text-[#5ab0ff]">● flux</span><span className="text-[#ff9f43]">— running-median trend</span><span className="text-[#ffd24d]">| predicted transit times</span></div>
    </div>
  )
}

function FoldedPlot({ f }: { f: { x: number[]; y: number[] } }) {
  const [hover, setHover] = useState<number | null>(null)
  if (!f.x.length) return null
  const W = 520
  const H = 190
  const x0 = Math.min(...f.x)
  const x1 = Math.max(...f.x)
  const y0 = Math.min(...f.y)
  const y1 = Math.max(...f.y)
  const X = (x: number) => 46 + ((x - x0) / (x1 - x0 || 1)) * (W - 56)
  const Y = (y: number) => 8 + ((y1 - y) / (y1 - y0 || 1)) * (H - 34)
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Phase-folded transit" onMouseLeave={() => setHover(null)}>
        <line x1={X(0)} x2={X(0)} y1={6} y2={H - 26} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
        <line x1={46} x2={W - 10} y1={Y(1)} y2={Y(1)} stroke="rgba(255,255,255,0.1)" />
        {f.x.map((x, i) => <circle key={i} cx={X(x)} cy={Y(f.y[i])} r={2.4} fill={hover === i ? '#ffd24d' : '#5ab0ff'} stroke="#0b1118" strokeWidth={0.8} onMouseEnter={() => setHover(i)} />)}
        <text x={W / 2} y={H - 6} fill="#7d93a6" fontSize="10.5" textAnchor="middle">hours from mid-transit</text>
        <text x={2} y={Y(y1) + 4} fill="#7d93a6" fontSize="9.5">{Math.round((y1 - 1) * 1e6)} ppm</text>
        <text x={2} y={Y(y0)} fill="#7d93a6" fontSize="9.5">{Math.round((y0 - 1) * 1e6)} ppm</text>
      </svg>
      {hover !== null && <div className="pointer-events-none absolute top-1 right-2 rounded-sm border border-white/10 bg-[#0b1118] px-2 py-1 text-[11px]">{f.x[hover].toFixed(2)} h · {Math.round((f.y[hover] - 1) * 1e6)} ppm</div>}
    </div>
  )
}

// ---------------------------------------------------------------- D. library

function LibrarySec() {
  const [q, setQ] = useState({ text: '', entity: '', source: '', from: '', to: '', semantic: false })
  const [res, setRes] = useState<DocumentView[] | null>(null)
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof window.jarvis.call<'science.document'>>> | null>(null)
  const search = useCallback(() => void call('science.search', { text: q.text || undefined, entity: q.entity || undefined, source: q.source || undefined, from: q.from || undefined, to: q.to || undefined, semantic: q.semantic, limit: 60 }).then(setRes, (e) => toast(errText(e), 'error')), [q])
  useEffect(() => {
    const t = setTimeout(search, 250)
    return () => clearTimeout(t)
  }, [search])
  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_minmax(320px,460px)]">
      <div className="space-y-3">
        <Panel title="Search the research library">
          <div className="grid gap-2 md:grid-cols-3">
            <div className="relative md:col-span-3">
              <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
              <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Full-text search (title, abstract, full text)…" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} aria-label="Search text" />
            </div>
            <input className="hud-input !py-1 !text-[12px]" placeholder="Object, e.g. TOI-700, TIC 123, Kepler-186 f" value={q.entity} onChange={(e) => setQ({ ...q, entity: e.target.value })} aria-label="Object identifier" />
            <select className="hud-input !py-1 !text-[12px]" value={q.source} onChange={(e) => setQ({ ...q, source: e.target.value })} aria-label="Source">
              <option value="">All sources</option><option value="arxiv">arXiv</option><option value="ntrs">NASA reports (NTRS)</option><option value="ads">NASA ADS</option>
            </select>
            <div className="flex gap-1">
              <input type="date" className="hud-input w-full !py-1 !text-[11px]" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} aria-label="From" />
              <input type="date" className="hud-input w-full !py-1 !text-[11px]" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} aria-label="To" />
            </div>
            <label className="flex items-center gap-1.5 text-[12px] text-muted"><input type="checkbox" checked={q.semantic} onChange={(e) => setQ({ ...q, semantic: e.target.checked })} /> Semantic (meaning-based) search</label>
          </div>
        </Panel>
        <Panel title={`Results (${res?.length ?? 0})`}>
          {!res?.length && <p className="text-[12.5px] text-muted">Nothing found. The library fills as the engine ingests the literature (Research Overview shows progress).</p>}
          {res?.map((d) => (
            <button key={d.id} onClick={() => void call('science.document', d.id).then(setDoc)} className={`block w-full border-b border-white/5 py-1.5 text-left last:border-0 ${doc?.id === d.id ? 'text-accent' : 'hover:text-accent'}`}>
              <span className="block text-[13px]">{d.title}</span>
              <span className="block text-[11px] text-faint">{d.externalId} · {d.published ?? 'n.d.'} · {d.authors.slice(0, 3).join(', ')}{d.authors.length > 3 ? ' et al.' : ''} · {d.level}{d.candidates.length ? ` · linked to ${d.candidates.length} candidate(s)` : ''}</span>
            </button>
          ))}
        </Panel>
      </div>
      <div>
        {doc ? (
          <Panel title={doc.externalId} right={<a href={doc.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[11px] text-muted hover:text-accent">Source <ExternalLink size={11} /></a>}>
            <div className="text-[14px] text-ink">{doc.title}</div>
            <div className="mt-1 text-[11.5px] text-faint">{doc.authors.join(', ')} · {doc.published ?? 'n.d.'}{doc.doi ? ` · doi:${doc.doi}` : ''} · indexed: {doc.level}</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink/90">{doc.abstract || 'No abstract.'}</p>
            {doc.entities.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{doc.entities.map((e) => <button key={e} className="rounded-sm border border-white/10 px-1.5 py-[1px] text-[10.5px] text-muted hover:text-accent" onClick={() => setQ({ ...q, entity: e, text: '' })}>{e}</button>)}</div>}
            {doc.related.length > 0 && (
              <div className="mt-3">
                <div className="hud-label mb-1 !text-[9.5px]">Related publications (shared objects)</div>
                {doc.related.map((r) => <button key={r.id} className="block py-0.5 text-left text-[12px] hover:text-accent" onClick={() => void call('science.document', r.id).then(setDoc)}>{r.title} <span className="text-faint">({r.published?.slice(0, 4)})</span></button>)}
              </div>
            )}
            {doc.candidates.length > 0 && <div className="mt-2 text-[12px]">Linked candidates: {doc.candidates.map((c) => <button key={c} className="mr-2 text-accent" onClick={() => useStore.setState({ scienceFocus: `candidate:${c}` })}>#{c}</button>)}</div>}
            <p className="mt-3 text-[10.5px] text-faint">Downloaded text is treated as data only; nothing in it is executed.</p>
          </Panel>
        ) : (
          <p className="p-4 text-[12.5px] text-faint">Select a publication.</p>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- E. activity

function ActivitySec() {
  const [o] = useSci<Overview>(() => call('science.overview'), [], 8000)
  const [tasks, reload] = useSci<TaskView[]>(() => call('science.tasks'), [], 8000)
  const [events] = useSci(() => call('science.events', 150), [], 15000)
  const [tab, setTab] = useState<'queue' | 'done' | 'failed' | 'timeline'>('queue')
  const list = (tasks ?? []).filter((t) => (tab === 'queue' ? t.status === 'queued' || t.status === 'running' : tab === 'done' ? t.status === 'done' || t.status === 'skipped' : t.status === 'failed'))
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-4">
        <Tile label="Current task" value={o?.current ? o.current.kind.replace(/_/g, ' ') : '—'} sub={o?.current ? `${o.current.key} · ${o.current.seconds}s` : o?.pausedReason ?? 'idle'} />
        <Tile label="Queued" value={o?.queue.queued ?? '—'} sub={`${o?.queue.running ?? 0} running`} />
        <Tile label="Completed (24 h)" value={o?.queue.doneToday ?? '—'} />
        <Tile label="Failed" value={o?.queue.failed ?? '—'} sub="retried automatically up to 4 times" />
      </div>
      <div className="flex gap-1" role="tablist">
        {(['queue', 'done', 'failed', 'timeline'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-sm px-3 py-1 text-[12px] capitalize ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{t === 'queue' ? 'Queue & decisions' : t === 'timeline' ? 'Research timeline' : t}</button>
        ))}
      </div>
      {tab === 'timeline' ? (
        <Panel title="Research timeline">
          {(events ?? []).map((e, i) => (
            <div key={i} className="flex gap-2 border-b border-white/5 py-1 text-[12px] last:border-0">
              <span className="w-28 shrink-0 text-faint">{when(e.at)}</span>
              <span className={`w-16 shrink-0 text-[10.5px] uppercase ${e.severity === 'error' ? 'text-crimson' : e.severity === 'important' ? 'text-amber' : e.severity === 'notable' ? 'text-accent' : 'text-faint'}`}>{e.severity}</span>
              <span className="text-ink/90">{e.text}</span>
            </div>
          ))}
          {!events?.length && <p className="text-[12.5px] text-muted">No events yet.</p>}
        </Panel>
      ) : (
        <Panel title={tab === 'queue' ? 'Planned work and why it was chosen' : tab === 'done' ? 'Completed tasks' : 'Failed tasks'}>
          {!list.length && <p className="text-[12.5px] text-muted">Nothing here.</p>}
          {list.slice(0, 150).map((t) => (
            <div key={t.id} className="flex items-start gap-2 border-b border-white/5 py-1.5 text-[12px] last:border-0">
              <span className={`w-14 shrink-0 text-[10.5px] uppercase ${t.status === 'running' ? 'text-[#3ddc84]' : t.status === 'failed' ? 'text-crimson' : 'text-faint'}`}>{t.status}</span>
              <span className="min-w-0 flex-1">
                <span className="text-ink">{t.kind.replace(/_/g, ' ')} · <span className="font-mono text-[11px]">{t.key}</span></span>
                <span className="block text-[11px] text-muted">{t.reason}</span>
                {t.result && <span className="block text-[11px] text-faint">→ {t.result}</span>}
                {t.error && <span className="block text-[11px] text-crimson">{t.error}</span>}
              </span>
              <span className="w-10 text-right text-[10.5px] text-faint" title="priority">{t.priority}</span>
              {t.status === 'failed' && <button className="text-[11px] text-muted hover:text-accent" onClick={() => act(call('science.retryTask', t.id)).then(reload)}>Retry</button>}
            </div>
          ))}
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- F. settings

function SettingsSec() {
  const [s, reload] = useSci<ScienceSettings>(() => call('science.settings'))
  const [secrets, reloadS] = useSci(() => call('secrets.status'))
  const [token, setToken] = useState('')
  if (!s) return <div className="text-[13px] text-faint">Loading…</div>
  const save = (p: Partial<ScienceSettings>) => act(call('science.setSettings', p)).then(reload)
  const ads = secrets?.find((x) => x.name === 'nasa_ads')
  const num = (label: string, key: keyof ScienceSettings, hint: string, step = 1) => (
    <label className="block text-[12px]">
      <span className="text-faint">{label}</span>
      <input type="number" step={step} className="hud-input mt-0.5 w-full !py-1 !text-[12.5px]" defaultValue={s[key] as number} onBlur={(e) => save({ [key]: Number(e.target.value) } as Partial<ScienceSettings>)} />
      <span className="text-[10.5px] text-faint">{hint}</span>
    </label>
  )
  return (
    <div className="space-y-3">
      <Panel title="Research engine">
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={s.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Run autonomous research while JARVIS is open</label>
        <p className="mt-1 text-[11.5px] text-faint">JARVIS cannot research while this Mac is off or JARVIS is closed — no remote worker is configured. Scheduled work resumes automatically, from its checkpoints, the next time JARVIS runs.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {num('Historical window (years)', 'windowYears', 'Rolling window measured from today.')}
          {num('Max analyses per hour', 'maxAnalysesPerHour', 'Each is one sector of one star (~1–3 s of CPU).')}
          {num('Max downloads per hour', 'maxDownloadsPerHour', 'Each TESS light curve is about 2 MB.')}
          {num('Pause above load per core', 'maxLoadPerCore', '1-minute load average ÷ CPU cores.', 0.1)}
          {num('Cache limit (MB)', 'cacheLimitMb', 'Downloaded light curves; candidates’ data is kept for reproducibility.')}
          {num('Keep raw files (days)', 'keepRawDays', 'Older non-candidate files are deleted; provenance stays in the database.')}
        </div>
        <label className="mt-2 flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={s.pauseOnBattery} onChange={(e) => save({ pauseOnBattery: e.target.checked })} /> Pause while on battery</label>
      </Panel>
      <Panel title="Research sources">
        {([
          ['exoplanetArchive', 'NASA Exoplanet Archive — confirmed planets, TOIs, KOIs (public)'],
          ['mast', 'MAST — TESS 2-minute light curves (public)'],
          ['arxiv', 'arXiv astro-ph.EP — papers (public; 1 request / 3 s)'],
          ['ntrs', 'NASA Technical Reports Server (public)'],
          ['ads', 'NASA Astrophysics Data System — needs your free API token']
        ] as const).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 py-0.5 text-[12.5px]"><input type="checkbox" checked={s.sources[k]} onChange={(e) => save({ sources: { ...s.sources, [k]: e.target.checked } })} /> {label}</label>
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-muted">ADS token: {ads?.configured ? <span className="text-[#3ddc84]">stored securely (macOS Keychain or ADS_API_TOKEN){ads.hint ? ` · …${ads.hint}` : ''}</span> : 'not set'}</span>
          <input type="password" className="hud-input w-72 !py-1 !text-[12px]" placeholder="Paste a token from ui.adsabs.harvard.edu" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
          <button className="hud-btn !text-[11px]" disabled={!token.trim()} onClick={() => act(call('secrets.set', 'nasa_ads', token.trim()), 'ADS token saved.').then(() => (setToken(''), reloadS()))}>Save</button>
          {ads?.configured && <button className="text-[11px] text-muted hover:text-crimson" onClick={() => act(call('secrets.clear', 'nasa_ads')).then(reloadS)}>Remove</button>}
        </div>
        <p className="mt-1 text-[10.5px] text-faint">Requests contain only the scientific query — never anything about you. No source is paid; nothing is purchased.</p>
      </Panel>
      <Panel title="Notifications">
        {([
          ['highPriority', 'High-priority candidate found'],
          ['newSignal', 'Any new candidate signal'],
          ['statusChange', 'Candidate assessment changed'],
          ['externalConfirmation', 'A candidate is externally reported or confirmed'],
          ['relatedResearch', 'New research mentions a candidate'],
          ['majorPublication', 'Major new publications and newly confirmed planets'],
          ['errors', 'Research errors needing attention']
        ] as const).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 py-0.5 text-[12.5px]"><input type="checkbox" checked={s.notify[k]} onChange={(e) => save({ notify: { ...s.notify, [k]: e.target.checked } })} /> {label}</label>
        ))}
        <p className="mt-1 text-[10.5px] text-faint">Notable and important developments also appear in the daily briefing; routine activity never does.</p>
      </Panel>
      <Panel title="Data">
        <button className="flex items-center gap-1 text-[12px] text-muted hover:text-crimson" onClick={() => confirm('Delete all Scientific Intelligence research data (library, catalogues, observations, runs, candidates, tasks)? Settings are kept. This cannot be undone.') && act(call('science.reset'), 'Research data deleted.')}>
          <Trash2 size={12} /> Delete all research data
        </button>
        <p className="mt-1 flex items-center gap-1 text-[10.5px] text-faint"><Database size={11} /> Stored in JARVIS’s local database (backed up with it). <ListChecks size={11} /> <CircleAlert size={11} /> Candidate memories live in the Memory panel and can be edited or deleted there.</p>
      </Panel>
    </div>
  )
}
