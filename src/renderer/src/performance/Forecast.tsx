// PREDICTIVE PERFORMANCE INTELLIGENCE — the Forecasts area: predicted completion dates, deadline
// probability (only when the data supports it), remaining effort vs calendar time, weekly workload vs
// capacity, availability, a what-if simulator (never changes records) and estimation accuracy.
// Every number comes from the deterministic engine in the main process; the AI only explains, and its
// text is labelled. Measured data, calculated estimates and assumptions are marked as such.
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, BrainCircuit, FlaskConical, Info, Loader2, Minus, Plus, RefreshCw, TrendingDown, TrendingUp, X } from 'lucide-react'
import { PRIORITIES, type Priority } from '@shared/performance'
import type { ForecastStatus, ScenarioChange, ServedForecast, ServedGoalForecast, Simulation } from '@shared/forecasting'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { act, fmtD, hrs, Panel, pct, Stat, usePerf } from './Performance'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const STATUS: Record<ForecastStatus, { label: string; tone: string; dot: string }> = {
  ahead: { label: 'Ahead of schedule', tone: 'text-ok', dot: 'var(--color-ok)' },
  on_track: { label: 'On track', tone: 'text-accent', dot: 'var(--accent)' },
  behind: { label: 'Behind schedule', tone: 'text-crimson', dot: 'var(--color-crimson)' },
  no_deadline: { label: 'No deadline', tone: 'text-muted', dot: 'rgba(255,255,255,0.55)' },
  unknown: { label: 'No forecast', tone: 'text-faint', dot: 'rgba(255,255,255,0.3)' },
  done: { label: 'Completed', tone: 'text-ok', dot: 'var(--color-ok)' },
  paused: { label: 'Paused', tone: 'text-faint', dot: 'rgba(255,255,255,0.3)' }
}
const h1 = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 10) / 10} h`)
const mins = (m: number | null | undefined) => (m === null || m === undefined ? '—' : hrs(Math.round(m)))
const diffText = (d: number | null) => (d === null ? '' : d === 0 ? 'on the target day' : d > 0 ? `${d} day${d === 1 ? '' : 's'} late` : `${-d} day${d === -1 ? '' : 's'} early`)
const KIND = { measured: 'Measured', calculated: 'Calculated', assumption: 'Assumption' } as const

export function StatusChip({ s }: { s: ForecastStatus }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] ${STATUS[s].tone}`}>
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: STATUS[s].dot }} />
      {STATUS[s].label}
    </span>
  )
}
export function Probability({ f }: { f: Pick<ServedGoalForecast, 'probability' | 'confidence' | 'probabilityNote'> }) {
  if (f.probability === null) return <span className="text-[11px] text-faint" title={f.probabilityNote}>not enough data</span>
  return (
    <span title={f.probabilityNote}>
      <span className="data text-ink">{Math.round(f.probability * 100)}%</span> <span className="text-[10.5px] text-faint">{f.confidence} confidence</span>
    </span>
  )
}

/** Compact forecast block for a goal's detail page. */
export function GoalForecastBlock({ f, onDetails }: { f: ServedGoalForecast | undefined; onDetails: () => void }) {
  if (!f) return null
  return (
    <div className="mt-2 rounded-[2px] border border-white/8 bg-black/20 p-2 text-[11.5px]">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-[10.5px] tracking-[0.12em] text-faint uppercase">Forecast</span>
        <span className="rounded-full border border-white/12 px-1.5 text-[9.5px] text-faint uppercase">calculated</span>
        <span className="flex-1" />
        <StatusChip s={f.status} />
      </div>
      {f.method === 'paused' || f.method === 'done' ? (
        <div className="text-muted">{f.methodNote}</div>
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-muted">
          <span>Predicted finish</span>
          <span className="text-ink">{f.predicted ? fmtD(f.predicted) : '—'} {f.diffDays !== null && <span className={f.diffDays > 0 ? 'text-crimson' : 'text-faint'}>({diffText(f.diffDays)})</span>}</span>
          <span>Deadline probability</span>
          <span><Probability f={f} /></span>
          <span>Remaining effort</span>
          <span className="text-ink">{mins(f.effort.remainingMin)} <span className="text-faint">work · {f.calendarDaysRemaining ?? '—'} calendar days</span></span>
          <span>Needed per week</span>
          <span className="text-ink">{h1(f.requiredWeeklyH)} <span className="text-faint">(gets {h1(f.allocatedWeeklyH)})</span></span>
        </div>
      )}
      <button className="mt-1 text-[11px] text-accent hover:underline" onClick={onDetails}>Forecast details & what-if →</button>
    </div>
  )
}

export function ForecastTab({ focus, onOpenGoal }: { focus: number | null; onOpenGoal: (id: number) => void }) {
  const tick = usePerf()
  const [fc, setFc] = useState<ServedForecast | null>(null)
  const [sel, setSel] = useState<number | null>(focus)
  const [busy, setBusy] = useState(false)
  const load = (refreshCalendar = false) => {
    setBusy(true)
    return call('performance.forecast', { refreshCalendar }).then(setFc, (e) => toast(errText(e), 'error')).finally(() => setBusy(false))
  }
  useEffect(() => void load(), [tick])
  useEffect(() => setSel(focus), [focus])
  if (!fc) return <Loader2 className="m-auto mt-20 animate-spin text-accent" />
  const live = fc.goals.filter((g) => g.method !== 'done')
  const onTime = live.filter((g) => g.status === 'ahead' || g.status === 'on_track')
  const late = live.filter((g) => g.status === 'behind')
  const remaining = live.reduce((t, g) => t + (g.effort.remainingMin ?? 0), 0)
  const selected = fc.goals.find((g) => g.goalId === sel) ?? null
  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-display text-[15px] tracking-[0.28em] text-accent uppercase">Forecasts</h1>
          <p className="mt-0.5 text-[12.5px] text-muted">Calculated by a deterministic model from your estimates, logged time, history, calendar and availability. Estimates, not guarantees.</p>
        </div>
        <button className="hud-btn flex items-center gap-1.5" disabled={busy} onClick={() => void load(true)}>
          <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> Recalculate
        </button>
      </div>
      {fc.dataQuality.length > 0 && (
        <div className="mb-3 rounded-sm border border-amber/25 bg-amber/[0.05] p-2.5 text-[12px] text-amber">
          <div className="mb-1 flex items-center gap-1.5 font-medium"><Info size={13} /> Limits of this forecast</div>
          <ul className="list-disc space-y-0.5 pl-5 text-amber/90">{fc.dataQuality.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </div>
      )}
      {!live.length ? (
        <div className="rounded-sm border border-dashed border-white/12 p-10 text-center text-[13px] text-muted">No active goals to forecast. Add effort estimates to a goal’s tasks (or to the goal itself) to get completion dates.</div>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Predicted on time" value={onTime.length} sub={`of ${live.filter((g) => g.target).length} with a deadline`} tone="text-ok" />
            <Stat label="Predicted late" value={late.length} tone={late.length ? 'text-crimson' : 'text-ink'} sub={late.length ? late.map((g) => g.name).slice(0, 2).join(', ') : 'none'} />
            <Stat label="Remaining effort" value={hrs(Math.round(remaining))} sub="working time, all goals" />
            <Stat label="Needed this week" value={h1(fc.workload.requiredH)} tone={fc.workload.overloaded ? 'text-crimson' : 'text-ink'} sub="to meet deadlines" />
            <Stat label="Available this week" value={h1(fc.workload.capacityH)} sub={`${h1(fc.workload.plannedH)} planned${fc.model.utilization !== null ? ` × ${Math.round(fc.model.usedUtilization * 100)}% used` : ''} − calendar − habits`} />
            <Stat label="Estimate correction" value={`×${fc.model.biasFactor}`} sub={fc.model.ratios ? `from ${fc.model.ratios} finished task(s)` : 'default +20% (no history yet)'} />
          </div>
          <div className="grid gap-3 xl:grid-cols-[1.6fr_1fr]">
            <div>
              <Panel title="Goals · predicted vs target" right={<span className="text-[10.5px] text-faint">click a goal for details</span>}>
                <ScheduleChart goals={live} today={fc.today} selected={sel} onSelect={setSel} />
                <table className="mt-3 w-full text-left text-[12px]">
                  <thead className="text-[10px] tracking-[0.1em] text-faint uppercase">
                    <tr><th className="py-1 font-normal">Goal</th><th className="font-normal">Target</th><th className="font-normal">Predicted</th><th className="font-normal">Status</th><th className="font-normal">Probability</th><th className="text-right font-normal">Remaining</th><th className="text-right font-normal">Need / gets per wk</th></tr>
                  </thead>
                  <tbody>
                    {live.map((g) => (
                      <tr key={g.goalId} className={`cursor-pointer border-t border-white/5 hover:bg-white/[0.03] ${sel === g.goalId ? 'bg-[rgba(var(--accent-rgb),0.06)]' : ''}`} onClick={() => setSel(g.goalId)}>
                        <td className="max-w-[220px] truncate py-1.5 text-ink/90">{g.name}<span className="ml-1 text-[10px] text-faint">{g.priority}</span></td>
                        <td className="text-muted">{fmtD(g.target)}</td>
                        <td className="text-ink">{g.predicted ? fmtD(g.predicted) : '—'}{g.diffDays !== null && <div className={`text-[10.5px] ${g.diffDays > 0 ? 'text-crimson' : 'text-faint'}`}>{diffText(g.diffDays)}</div>}</td>
                        <td><StatusChip s={g.status} /></td>
                        <td><Probability f={g} /></td>
                        <td className="data text-right text-ink/90">{mins(g.effort.remainingMin)}</td>
                        <td className="data text-right text-muted">{h1(g.requiredWeeklyH)} / {h1(g.allocatedWeeklyH)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
              {selected && <GoalDetail f={selected} onClose={() => setSel(null)} onOpenGoal={onOpenGoal} />}
              <WhatIf fc={fc} />
            </div>
            <div>
              <Workload fc={fc} />
              <Availability fc={fc} />
              <Accuracy />
              <Panel title="How this is calculated">
                <ol className="list-decimal space-y-1 pl-4 text-[11.5px] text-muted">
                  <li>Remaining <b className="text-ink/80">working hours</b> = open task / milestone / goal estimates minus time already logged on them, multiplied by your estimate correction (×{fc.model.biasFactor}). Progress % is not used to guess what is left.</li>
                  <li>Each day’s capacity = hours you plan that weekday{fc.model.utilization !== null ? ` × the ${Math.round(fc.model.utilization * 100)}% of planned hours you actually logged` : ''}, limited by your work window after calendar commitments and habit time.</li>
                  <li>Capacity is shared day by day between active goals by priority and deadline urgency; a goal never finishes before the goals it waits for. That gives the <b className="text-ink/80">calendar date</b>.</li>
                  <li>Probability (when shown) treats the real effort as uncertain, with the spread measured from your past estimate errors, and is clamped to 5–95%.</li>
                </ol>
              </Panel>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/** Today → predicted finish for each goal, with the target marked. Status is in text too, not colour alone. */
function ScheduleChart({ goals, today, selected, onSelect }: { goals: ServedGoalForecast[]; today: string; selected: number | null; onSelect: (id: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const t0 = new Date(`${today}T12:00:00`).getTime()
  const ends = goals.flatMap((g) => [g.predicted, g.target]).filter((d): d is string => !!d).map((d) => new Date(`${d}T12:00:00`).getTime())
  const t1 = Math.max(t0 + 14 * 86400e3, ...ends) + 3 * 86400e3
  const x = (d: string) => Math.max(0, Math.min(100, ((new Date(`${d}T12:00:00`).getTime() - t0) / (t1 - t0)) * 100))
  const ticks = useMemo(() => {
    const out: { label: string; pos: number }[] = []
    const span = (t1 - t0) / 86400e3
    const step = span > 400 ? 90 : span > 120 ? 30 : span > 45 ? 14 : 7
    for (let d = 0; d <= span; d += step) {
      const dt = new Date(t0 + d * 86400e3)
      out.push({ label: dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), pos: (d / span) * 100 })
    }
    return out
  }, [t0, t1])
  return (
    <div className="relative">
      <div className="relative ml-[170px] h-4 text-[10px] text-faint">
        {ticks.map((t, i) => <span key={i} className="absolute -translate-x-1/2" style={{ left: `${t.pos}%` }}>{t.label}</span>)}
      </div>
      {goals.map((g) => (
        <div key={g.goalId} className={`flex h-7 cursor-pointer items-center ${selected === g.goalId ? 'bg-[rgba(var(--accent-rgb),0.06)]' : ''}`} onClick={() => onSelect(g.goalId)} onMouseEnter={() => setHover(g.goalId)} onMouseLeave={() => setHover(null)}>
          <div className="w-[170px] shrink-0 truncate pr-2 text-[12px] text-ink/85">{g.name}</div>
          <div className="relative h-full flex-1 border-l border-white/10">
            <div className="absolute top-1/2 h-px w-full bg-white/[0.06]" />
            {g.predicted && <div className="absolute top-1/2 h-[2px] -translate-y-1/2 rounded-full" style={{ left: 0, width: `${x(g.predicted)}%`, background: STATUS[g.status].dot, opacity: 0.75 }} />}
            {g.predicted && <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#060c13]" style={{ left: `${x(g.predicted)}%`, background: STATUS[g.status].dot }} />}
            {g.target && <div className="absolute top-1 bottom-1 w-[2px] -translate-x-1/2 bg-white/70" style={{ left: `${x(g.target)}%` }} title={`Target ${g.target}`} />}
            {hover === g.goalId && (
              <div className="pointer-events-none absolute top-full z-10 mt-1 w-64 rounded-sm border border-white/12 bg-[#08111b] p-2 text-[11px] text-muted shadow-lg" style={{ left: `${Math.min(70, g.predicted ? x(g.predicted) : 0)}%` }}>
                <div className="text-ink">{g.name}</div>
                <div>Target {fmtD(g.target)} · predicted {g.predicted ? fmtD(g.predicted) : '—'}</div>
                <div>{STATUS[g.status].label}{g.diffDays !== null ? ` · ${diffText(g.diffDays)}` : ''}</div>
                <div>Remaining {mins(g.effort.remainingMin)} of work</div>
              </div>
            )}
          </div>
        </div>
      ))}
      <div className="mt-1 ml-[170px] flex gap-4 text-[10.5px] text-faint">
        <span className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-full bg-white/60" /> predicted finish (colour = status)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-[2px] bg-white/70" /> target date</span>
      </div>
    </div>
  )
}

function GoalDetail({ f, onClose, onOpenGoal }: { f: ServedGoalForecast; onClose: () => void; onOpenGoal: (id: number) => void }) {
  const tick = usePerf()
  const [log, setLog] = useState<Awaited<ReturnType<typeof window.jarvis.call<'performance.forecastLog'>>>>([])
  const [explain, setExplain] = useState<{ text: string; source: 'ai' | 'rules' } | null>(null)
  const [explaining, setExplaining] = useState(false)
  useEffect(() => void call('performance.forecastLog', f.goalId).then(setLog, () => undefined), [f.goalId, tick])
  useEffect(() => setExplain(null), [f.goalId])
  const row = (label: string, value: React.ReactNode, kind: keyof typeof KIND) => (
    <div className="flex items-baseline gap-2 border-b border-white/[0.04] py-1 text-[12px]">
      <span className="w-44 shrink-0 text-muted">{label}</span>
      <span className="flex-1 text-ink/90">{value}</span>
      <span className="text-[9.5px] tracking-[0.08em] text-faint uppercase">{KIND[kind]}</span>
    </div>
  )
  return (
    <Panel title={`Forecast · ${f.name}`} right={<span className="flex items-center gap-2"><button className="text-[11px] text-accent hover:underline" onClick={() => onOpenGoal(f.goalId)}>Open goal</button><button className="text-faint hover:text-ink" aria-label="Close" onClick={onClose}><X size={13} /></button></span>}>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <StatusChip s={f.status} />
        <span className="text-[12px] text-muted">{f.methodNote}</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          {row('Original estimate', f.effort.originalMin ? mins(f.effort.originalMin) : 'none given', 'measured')}
          {row('Time invested', mins(f.effort.actualMin), 'measured')}
          {row('Items estimated', f.effort.estimatedItems + f.effort.unestimatedItems ? `${f.effort.estimatedItems} of ${f.effort.estimatedItems + f.effort.unestimatedItems} remaining` : '—', 'measured')}
          {row('Remaining (as estimated)', mins(f.effort.rawRemainingMin), 'calculated')}
          {row('Remaining (after your history)', mins(f.effort.remainingMin), 'calculated')}
          {row('Target date', fmtD(f.target), 'measured')}
          {row('Predicted completion', <>{f.predicted ? fmtD(f.predicted) : '—'} {f.diffDays !== null && <span className={f.diffDays > 0 ? 'text-crimson' : 'text-faint'}>({diffText(f.diffDays)})</span>}</>, 'calculated')}
          {row('Calendar days remaining', f.calendarDaysRemaining ?? '—', 'calculated')}
          {row('Needed per week', h1(f.requiredWeeklyH), 'calculated')}
          {row('Scheduled per week', h1(f.allocatedWeeklyH), 'calculated')}
          {row('Deadline probability', <><Probability f={f} /><div className="text-[10.5px] text-faint">{f.probabilityNote}</div></>, 'calculated')}
          {f.publishedAt && <div className="mt-1 text-[10.5px] text-faint">Published {new Date(f.publishedAt).toLocaleString()}. {f.latest ? `Latest calculation: ${f.latest.predicted ? fmtD(f.latest.predicted) : '—'}${f.latest.probability !== null ? `, ${Math.round(f.latest.probability * 100)}%` : ''} — too small a change to update the forecast.` : ''}</div>}
        </div>
        <div>
          <div className="mb-1 text-[10.5px] tracking-[0.12em] text-faint uppercase">What drives it</div>
          <ul className="space-y-1">
            {f.factors.map((x, i) => (
              <li key={i} className="flex gap-2 text-[12px]">
                {x.effect === 'hurts' ? <TrendingDown size={13} className="mt-0.5 shrink-0 text-crimson" aria-label="works against" /> : x.effect === 'helps' ? <TrendingUp size={13} className="mt-0.5 shrink-0 text-ok" aria-label="helps" /> : <Minus size={13} className="mt-0.5 shrink-0 text-faint" aria-label="neutral" />}
                <span className="flex-1 text-muted">{x.text}</span>
                <span className="text-[9.5px] tracking-[0.08em] text-faint uppercase">{KIND[x.kind]}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <button className="hud-btn flex items-center gap-1.5 !text-[11px]" disabled={explaining} onClick={() => { setExplaining(true); void call('performance.explainForecast', f.goalId).then(setExplain, (e) => toast(errText(e), 'error')).finally(() => setExplaining(false)) }}>
              {explaining ? <Loader2 size={11} className="animate-spin" /> : <BrainCircuit size={11} />} Explain in plain language
            </button>
            {explain && (
              <div className="mt-2 rounded-sm border border-white/10 bg-black/25 p-2 text-[12px] text-muted">
                <div className="mb-1 text-[9.5px] tracking-[0.1em] text-faint uppercase">{explain.source === 'ai' ? 'AI explanation (of the calculated numbers above)' : 'Summary (AI unavailable)'}</div>
                {explain.text}
              </div>
            )}
          </div>
          {log.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10.5px] tracking-[0.12em] text-faint uppercase">Forecast history</div>
              <div className="max-h-32 overflow-y-auto scroll-thin text-[11px]">
                {[...log].reverse().map((l, i) => (
                  <div key={i} className="flex gap-2 text-muted">
                    <span className="w-28 text-faint">{new Date(l.at).toLocaleDateString()}</span>
                    <span className="flex-1">{l.predicted ? fmtD(l.predicted) : 'no date'}</span>
                    <span>{l.probability !== null ? `${Math.round(l.probability * 100)}%` : ''}</span>
                    <span className="w-24 text-right">{STATUS[l.status as ForecastStatus]?.label ?? l.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}

function Workload({ fc }: { fc: ServedForecast }) {
  const w = fc.workload
  const max = Math.max(w.requiredH, w.capacityH, w.plannedH, 1)
  const bar = (label: string, v: number, tone: string) => (
    <div className="flex items-center gap-2 text-[12px]">
      <span className="w-32 shrink-0 text-muted">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full" style={{ width: `${(v / max) * 100}%`, background: tone }} /></div>
      <span className="data w-14 text-right text-ink">{h1(v)}</span>
    </div>
  )
  return (
    <Panel title="Workload · next 7 days">
      <div className="space-y-1.5">
        {bar('Planned for goals', w.plannedH, 'rgba(255,255,255,0.35)')}
        {bar('Available', w.capacityH, 'var(--accent)')}
        {bar('Needed for deadlines', w.requiredH, w.overloaded ? 'var(--color-crimson)' : 'var(--color-ok)')}
      </div>
      <div className="mt-1.5 text-[11px] text-faint">Calendar takes {h1(w.calendarH)} of your work window, habits {h1(w.habitH)}.</div>
      <div className={`mt-2 flex gap-1.5 text-[12px] ${w.overloaded ? 'text-crimson' : 'text-muted'}`}>{w.overloaded && <AlertTriangle size={13} className="mt-0.5 shrink-0" />}{w.note}</div>
      {w.competing.length > 0 && <div className="mt-1 text-[12px] text-amber">Competing priorities behind schedule: {w.competing.map((c) => `${c.name} (${c.priority})`).join(', ')}. The AI Coach can propose adjustments for your approval.</div>}
      {w.perGoal.length > 0 && (
        <div className="mt-2 space-y-0.5 text-[11.5px]">
          {w.perGoal.map((g) => (
            <div key={g.goalId} className="flex gap-2 text-muted">
              <span className="flex-1 truncate">{g.name} <span className="text-faint">{g.priority}</span></span>
              <span className="data">{h1(g.requiredWeeklyH)}/wk needed</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}

function Availability({ fc }: { fc: ServedForecast }) {
  const settings = useStore((s) => s.settings)
  const saved = settings?.performance?.weeklyHours ?? [3, 2, 2, 2, 2, 2, 3]
  const [v, setV] = useState<number[]>(saved)
  useEffect(() => setV(saved), [saved.join(',')])
  const dirty = v.join(',') !== saved.join(',')
  const total = v.reduce((a, b) => a + b, 0)
  return (
    <Panel title="Your availability for goals">
      <div className="grid grid-cols-7 gap-1">
        {DAYS.map((d, i) => (
          <label key={d} className="text-center">
            <span className="block text-[10px] text-faint">{d}</span>
            <input type="number" min={0} max={24} step={0.5} className="hud-input !px-1 !py-1 text-center !text-[12px]" value={v[i]} onChange={(e) => setV(v.map((x, j) => (j === i ? Math.max(0, Math.min(24, Number(e.target.value) || 0)) : x)))} aria-label={`${d} hours`} />
          </label>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11.5px] text-muted">
        <span className="flex-1">{total} h/week planned{fc.model.utilization !== null ? ` · you logged ${Math.round(fc.model.utilization * 100)}% of planned hours over 28 days` : ' · log time to measure how much you really use'}. Work window {settings?.performance?.workHours ? `${settings.performance.workHours.start}:00–${settings.performance.workHours.end}:00` : ''}.</span>
        <button className="hud-btn primary !text-[11px]" disabled={!dirty} onClick={() => void act(call('performance.setAvailability', v), 'Availability saved; forecasts updated.')}>Save</button>
      </div>
    </Panel>
  )
}

type Row = { kind: ScenarioChange['type']; goalId: string; value: string }
function WhatIf({ fc }: { fc: ServedForecast }) {
  const [rows, setRows] = useState<Row[]>([{ kind: 'weeklyHours', goalId: '', value: '5' }])
  const [sim, setSim] = useState<Simulation | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tasks, setTasks] = useState<{ id: number; title: string; goalId: number; estimateMin: number | null }[]>([])
  const tick = usePerf()
  useEffect(() => void call('performance.forecastInput').then((i) => setTasks(i.goals.flatMap((g) => g.tasks.filter((t) => !t.done).map((t) => ({ id: t.id, title: t.title, goalId: g.id, estimateMin: t.estimateMin })))), () => undefined), [tick])
  const goals = fc.goals.filter((g) => g.method !== 'done')
  const changes = useMemo((): ScenarioChange[] | null => {
    try {
      return rows.map((r): ScenarioChange => {
        const gid = Number(r.goalId)
        switch (r.kind) {
          case 'weeklyHours':
            if (!Number.isFinite(Number(r.value))) throw new Error('hours')
            return { type: 'weeklyHours', deltaH: Number(r.value) }
          case 'deadline':
            if (!gid || !/^\d{4}-\d{2}-\d{2}$/.test(r.value)) throw new Error('deadline')
            return { type: 'deadline', goalId: gid, date: r.value }
          case 'pause':
            if (!gid) throw new Error('goal')
            return { type: 'pause', goalId: gid }
          case 'priority':
            if (!gid || !PRIORITIES.includes(r.value as Priority)) throw new Error('priority')
            return { type: 'priority', goalId: gid, priority: r.value as Priority }
          case 'complete':
            if (!r.value) throw new Error('task')
            return { type: 'complete', taskIds: [Number(r.value)] }
          case 'estimate': {
            const [id, m] = r.value.split('|')
            if (!id || !(Number(m) >= 0)) throw new Error('estimate')
            return { type: 'estimate', taskId: Number(id), minutes: Number(m) }
          }
        }
      })
    } catch {
      return null
    }
  }, [JSON.stringify(rows)])
  useEffect(() => {
    if (!changes?.length) return setSim(null)
    const t = setTimeout(() => void call('performance.simulate', changes).then((s) => (setSim(s), setErr(null)), (e) => setErr(errText(e))), 250)
    return () => clearTimeout(t)
  }, [JSON.stringify(changes), tick])
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const p = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`)
  return (
    <Panel title="What-if simulator" right={<span className="flex items-center gap-1 text-[10.5px] text-faint"><FlaskConical size={11} /> simulation only — nothing is changed</span>}>
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <select className="hud-input !w-auto !py-1 !text-[12px]" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row['kind'], value: e.target.value === 'weeklyHours' ? '5' : e.target.value === 'priority' ? 'high' : '' })} aria-label="Change">
              <option value="weeklyHours">Change weekly hours by…</option>
              <option value="deadline">Move a deadline</option>
              <option value="pause">Pause a goal</option>
              <option value="priority">Change a priority</option>
              <option value="complete">Complete a task</option>
              <option value="estimate">Change a task estimate</option>
            </select>
            {(r.kind === 'deadline' || r.kind === 'pause' || r.kind === 'priority') && (
              <select className="hud-input !w-auto !py-1 !text-[12px]" value={r.goalId} onChange={(e) => set(i, { goalId: e.target.value })} aria-label="Goal">
                <option value="">Goal…</option>
                {goals.map((g) => <option key={g.goalId} value={g.goalId}>{g.name}</option>)}
              </select>
            )}
            {r.kind === 'weeklyHours' && <><input type="number" step={0.5} className="hud-input !w-20 !py-1 !text-[12px]" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label="Hours per week" /><span className="text-faint">h/week (negative = fewer)</span></>}
            {r.kind === 'deadline' && <input type="date" className="hud-input !w-auto !py-1 !text-[12px]" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label="New deadline" />}
            {r.kind === 'priority' && <select className="hud-input !w-auto !py-1 !text-[12px]" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label="Priority">{PRIORITIES.map((x) => <option key={x}>{x}</option>)}</select>}
            {r.kind === 'complete' && (
              <select className="hud-input !w-auto !max-w-[280px] !py-1 !text-[12px]" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label="Task">
                <option value="">Task…</option>
                {tasks.map((t) => <option key={t.id} value={t.id}>{t.title} ({goals.find((g) => g.goalId === t.goalId)?.name})</option>)}
              </select>
            )}
            {r.kind === 'estimate' && (
              <>
                <select className="hud-input !w-auto !max-w-[240px] !py-1 !text-[12px]" value={r.value.split('|')[0] ?? ''} onChange={(e) => set(i, { value: `${e.target.value}|${r.value.split('|')[1] ?? ''}` })} aria-label="Task">
                  <option value="">Task…</option>
                  {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}{t.estimateMin ? ` (now ${t.estimateMin} min)` : ''}</option>)}
                </select>
                <input type="number" min={0} className="hud-input !w-20 !py-1 !text-[12px]" placeholder="min" value={r.value.split('|')[1] ?? ''} onChange={(e) => set(i, { value: `${r.value.split('|')[0] ?? ''}|${e.target.value}` })} aria-label="New estimate (minutes)" />
              </>
            )}
            <button className="text-faint hover:text-crimson" aria-label="Remove change" onClick={() => setRows(rows.filter((_, j) => j !== i))}><X size={12} /></button>
          </div>
        ))}
        <button className="flex items-center gap-1 text-[11.5px] text-accent hover:underline" onClick={() => setRows([...rows, { kind: 'pause', goalId: '', value: '' }])}><Plus size={11} /> Add a change</button>
      </div>
      {err && <div className="mt-2 text-[12px] text-crimson">{err}</div>}
      {!changes && <div className="mt-2 text-[12px] text-faint">Finish filling in the changes to see the result.</div>}
      {sim && changes && (
        <div className="mt-3">
          <table className="w-full text-left text-[12px]">
            <thead className="text-[10px] tracking-[0.1em] text-faint uppercase">
              <tr><th className="py-1 font-normal">Goal</th><th className="font-normal">Predicted finish</th><th className="font-normal">Status</th><th className="font-normal">Probability</th><th className="text-right font-normal">h/week scheduled</th></tr>
            </thead>
            <tbody>
              {sim.goals.filter((g) => g.before.status !== 'done').map((g) => {
                const moved = g.before.predicted !== g.after.predicted || g.before.status !== g.after.status || g.before.probability !== g.after.probability
                return (
                  <tr key={g.goalId} className={`border-t border-white/5 ${moved ? '' : 'opacity-50'}`}>
                    <td className="py-1.5 text-ink/90">{g.name}{g.dependent && <span className="ml-1 text-[10px] text-amber">depends on a changed goal</span>}</td>
                    <td>{g.before.predicted ? fmtD(g.before.predicted) : '—'} <ArrowRight size={10} className="inline text-faint" /> <span className="text-ink">{g.after.predicted ? fmtD(g.after.predicted) : '—'}</span>{g.shiftDays ? <span className={`ml-1 text-[10.5px] ${g.shiftDays > 0 ? 'text-crimson' : 'text-ok'}`}>{g.shiftDays > 0 ? '+' : ''}{g.shiftDays}d</span> : null}</td>
                    <td><span className={STATUS[g.before.status].tone}>{STATUS[g.before.status].label}</span>{g.before.status !== g.after.status && <> <ArrowRight size={10} className="inline text-faint" /> <span className={STATUS[g.after.status].tone}>{STATUS[g.after.status].label}</span></>}</td>
                    <td className="data">{p(g.before.probability)} <ArrowRight size={10} className="inline text-faint" /> {p(g.after.probability)}</td>
                    <td className="data text-right">{h1(g.before.allocatedWeeklyH)} → {h1(g.after.allocatedWeeklyH)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="mt-2 text-[12px] text-muted">Weekly workload: deadlines need {h1(sim.workload.before.requiredH)} → <span className="text-ink">{h1(sim.workload.after.requiredH)}</span>; available {h1(sim.workload.before.capacityH)} → <span className="text-ink">{h1(sim.workload.after.capacityH)}</span>{sim.workload.after.overloaded ? <span className="text-crimson"> (overloaded)</span> : sim.workload.before.overloaded ? <span className="text-ok"> (no longer overloaded)</span> : ''}.</div>
          <div className="mt-1 text-[11px] text-faint">To make a change for real, edit the goal (or approve a Coach proposal). Simulations never modify goals, tasks or calendar events.</div>
        </div>
      )}
    </Panel>
  )
}

function Accuracy() {
  const tick = usePerf()
  const [a, setA] = useState<Awaited<ReturnType<typeof window.jarvis.call<'performance.accuracy'>>> | null>(null)
  useEffect(() => void call('performance.accuracy').then(setA, () => undefined), [tick])
  if (!a) return null
  return (
    <Panel title="Estimation accuracy">
      <div className="mb-2 grid grid-cols-3 gap-2">
        <Stat label="Actual ÷ estimate" value={a.tasks.medianRatio === null ? '—' : `×${a.tasks.medianRatio}`} sub="median, finished tasks" />
        <Stat label="Within ±25%" value={pct(a.tasks.within25)} sub={`${a.tasks.n} task(s)`} />
        <Stat label="Revisions" value={a.revisions} sub="originals kept" />
      </div>
      <div className="text-[11.5px] text-faint">{a.note}</div>
      {a.tasks.recent.length > 0 && (
        <div className="mt-2 max-h-40 overflow-y-auto scroll-thin text-[11.5px]">
          {a.tasks.recent.map((t) => (
            <div key={t.id} className="flex gap-2 text-muted">
              <span className="flex-1 truncate">{t.title}</span>
              <span className="data">{t.originalMin}m{t.latestMin !== null && t.latestMin !== t.originalMin ? `→${t.latestMin}m` : ''} est · {t.actualMin}m actual</span>
              <span className={`data w-12 text-right ${t.ratio > 1.25 ? 'text-crimson' : t.ratio < 0.75 ? 'text-amber' : 'text-ok'}`}>×{t.ratio}</span>
            </div>
          ))}
        </div>
      )}
      {a.goals.some((g) => g.errorDays !== null) && (
        <div className="mt-2 text-[11.5px] text-muted">
          <div className="mb-0.5 text-[10px] tracking-[0.1em] text-faint uppercase">Completed goals: forecast vs actual</div>
          {a.goals.filter((g) => g.errorDays !== null).map((g) => <div key={g.goalId}>{g.name}: forecast {fmtD(g.lastPredicted)}, finished {fmtD(g.completed)} ({g.errorDays! > 0 ? `${g.errorDays} days later` : g.errorDays! < 0 ? `${-g.errorDays!} days earlier` : 'exactly'})</div>)}
        </div>
      )}
    </Panel>
  )
}
