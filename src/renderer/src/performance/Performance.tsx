// PERFORMANCE INTELLIGENCE: goals, milestones and tasks (on JARVIS Tasks), habits, time, the AI coach,
// reports and a timeline. Every number shown is calculated by the engine from stored records; estimates
// and AI hypotheses are labelled.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, BrainCircuit, CalendarClock, Check, ChevronDown, ChevronRight, CircleDot, Copy, Flag, Gauge, GitBranch, Goal as GoalIcon, History, ListChecks, Loader2, Pause, Play, Plus, Repeat, Square, Telescope, Timer, Trash2, TrendingUp, X } from 'lucide-react'
import { MODE_LABEL, PRIORITIES, STATUS_LABEL, type Category, type GoalStatus, type GoalView, type Habit, type PerformanceReport, type Priority, type ProgressMode, type Recommendation, type TimeEntry } from '@shared/performance'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { ForecastTab, GoalForecastBlock, StatusChip } from './Forecast'
import type { ServedForecast } from '@shared/forecasting'

type Tab = 'overview' | 'goals' | 'work' | 'forecast' | 'coach' | 'reports' | 'timeline'
type Overview = Awaited<ReturnType<typeof window.jarvis.call<'performance.overview'>>>
export const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`)
export const hrs = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`)
export const fmtD = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.slice(0, 4) !== String(new Date().getFullYear()) ? 'numeric' : undefined }) : '—')
const RISK_TONE = { none: 'text-ok', watch: 'text-amber', at_risk: 'text-crimson', overdue: 'text-crimson' } as const

export async function act<T>(p: Promise<T>, ok?: string | ((v: T) => string | null)): Promise<T | null> {
  try {
    const v = await p
    const m = typeof ok === 'function' ? ok(v) : ok
    if (m) toast(m)
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export function usePerf() {
  const [tick, setTick] = useState(0)
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && (e.entity === 'performance' || e.entity === 'tasks') && setTick((t) => t + 1)), [])
  return tick
}

export function Performance() {
  const focus = useStore((s) => s.performanceFocus)
  const [tab, setTab] = useState<Tab>('overview')
  const [openGoal, setOpenGoal] = useState<number | null>(null)
  const [reportId, setReportId] = useState<number | null>(null)
  const [fcGoal, setFcGoal] = useState<number | null>(null)
  useEffect(() => {
    if (!focus) return
    if (focus.startsWith('goal:')) (setTab('goals'), setOpenGoal(Number(focus.slice(5))))
    else if (focus.startsWith('forecast:')) (setTab('forecast'), setFcGoal(Number(focus.slice(9))))
    else if (focus.startsWith('report:')) (setTab('reports'), setReportId(Number(focus.slice(7))))
    else if (['overview', 'goals', 'work', 'forecast', 'coach', 'reports', 'timeline'].includes(focus)) setTab(focus as Tab)
    useStore.setState({ performanceFocus: null })
  }, [focus])
  const nav = (id: Tab, label: string, icon: ReactNode) => (
    <button key={id} onClick={() => setTab(id)} data-active={tab === id} className="arc-nav-item">
      {icon}
      <span className="flex-1">{label}</span>
    </button>
  )
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[200px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] px-2 py-3" aria-label="Performance Intelligence">
        <div className="px-2 pb-3">
          <div className="font-display text-[11px] tracking-[0.24em] text-accent uppercase">Performance</div>
          <div className="text-[10.5px] text-faint">Intelligence</div>
        </div>
        {nav('overview', 'Overview', <Gauge size={15} />)}
        {nav('goals', 'Goals', <GoalIcon size={15} />)}
        {nav('work', 'Milestones & Tasks', <ListChecks size={15} />)}
        {nav('forecast', 'Forecasts', <Telescope size={15} />)}
        {nav('coach', 'AI Performance Coach', <BrainCircuit size={15} />)}
        {nav('reports', 'Reports', <TrendingUp size={15} />)}
        {nav('timeline', 'Timeline', <CalendarClock size={15} />)}
        <TimerBox />
      </nav>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {tab === 'overview' && <OverviewTab onGoal={(id) => (setTab('goals'), setOpenGoal(id))} />}
        {tab === 'goals' && <GoalsTab open={openGoal} setOpen={setOpenGoal} />}
        {tab === 'work' && <WorkTab />}
        {tab === 'forecast' && <ForecastTab focus={fcGoal} onOpenGoal={(id) => (setTab('goals'), setOpenGoal(id))} />}
        {tab === 'coach' && <CoachTab />}
        {tab === 'reports' && <ReportsTab openId={reportId} />}
        {tab === 'timeline' && <TimelineTab />}
      </div>
    </div>
  )
}

export function Panel({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`mb-3 rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] ${className}`}>
      <header className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <h3 className="hud-label flex-1 !text-[10px]">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}
export const inp = 'hud-input w-full !py-1.5 !text-[13px]'
export function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10.5px] tracking-[0.12em] text-faint uppercase">{label}</span>
      {children}
    </label>
  )
}
export function Stat({ label, value, sub, tone = 'text-ink' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="arc-stat">
      <div className="hud-label !text-[9.5px]">{label}</div>
      <div className={`data mt-0.5 text-[18px] leading-tight ${tone}`}>{value}</div>
      {sub && <div className="text-[10.5px] text-faint">{sub}</div>}
    </div>
  )
}
function Bar({ value, tone = 'var(--accent)' }: { value: number; tone?: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <motion.div className="h-full rounded-full" style={{ background: tone }} initial={{ width: 0 }} animate={{ width: `${Math.max(0, Math.min(100, value))}%` }} transition={{ duration: 0.6 }} />
    </div>
  )
}

/** A thin single-series line chart with a hover readout. */
function LineChart({ points, height = 120, unit = '%' }: { points: { x: string; y: number }[]; height?: number; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null)
  if (points.length < 2) return <div className="py-6 text-center text-[12px] text-faint">Not enough history yet: the chart fills in as progress is recorded.</div>
  const W = 600
  const max = Math.max(100, ...points.map((p) => p.y))
  const xs = (i: number) => (i / (points.length - 1)) * W
  const ys = (v: number) => height - 8 - (v / max) * (height - 16)
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(p.y).toFixed(1)}`).join(' ')
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none" onMouseLeave={() => setHover(null)} onMouseMove={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
        setHover(Math.round(((e.clientX - r.left) / r.width) * (points.length - 1)))
      }}>
        {[25, 50, 75, 100].map((g) => <line key={g} x1={0} x2={W} y1={ys(g)} y2={ys(g)} stroke="rgba(255,255,255,0.06)" strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        <path d={d} fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {hover !== null && points[hover] && <circle cx={xs(hover)} cy={ys(points[hover].y)} r={4} fill="var(--accent)" stroke="#05080c" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover !== null && points[hover] && (
        <div className="data pointer-events-none absolute top-0 rounded-sm border border-white/15 bg-black/85 px-1.5 py-0.5 text-[11px] text-ink" style={{ left: `calc(${(hover / (points.length - 1)) * 100}% - 40px)` }}>
          {fmtD(points[hover].x)} · {points[hover].y}
          {unit}
        </div>
      )}
      <div className="mt-1 flex justify-between text-[10px] text-faint">
        <span>{fmtD(points[0].x)}</span>
        <span>{fmtD(points[points.length - 1].x)}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- timer

function TimerBox() {
  const tick = usePerf()
  const [running, setRunning] = useState<TimeEntry | null>(null)
  const [goals, setGoals] = useState<GoalView[]>([])
  const [goal, setGoal] = useState<number | ''>('')
  const [, setNow] = useState(0)
  useEffect(() => {
    void call('performance.timer').then(setRunning, () => undefined)
    void call('performance.views').then((g) => setGoals(g.filter((x) => x.status !== 'completed' && x.status !== 'archived')), () => undefined)
  }, [tick])
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow((n) => n + 1), 15000)
    return () => clearInterval(t)
  }, [running])
  const mins = running ? Math.round((Date.now() - new Date(running.startedAt).getTime()) / 60000) : 0
  return (
    <div className="mt-auto rounded-[3px] border border-white/8 bg-black/25 p-2 text-[11.5px]">
      <div className="mb-1 flex items-center gap-1.5 text-faint">
        <Timer size={11} /> Time tracking
      </div>
      {running ? (
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-crimson" />
          <span className="flex-1 truncate text-ink">{goals.find((g) => g.id === running.goalId)?.name ?? 'Timer'} · {hrs(mins)}</span>
          <button className="text-crimson" onClick={() => void act(call('performance.stopTimer'), (e) => (e ? `Logged ${hrs(e.minutes)}.` : null))} aria-label="Stop timer" title="Stop">
            <Square size={12} fill="currentColor" />
          </button>
        </div>
      ) : (
        <div className="flex gap-1">
          <select className="hud-input !w-full !py-0.5 !text-[11.5px]" value={goal} onChange={(e) => setGoal(e.target.value ? Number(e.target.value) : '')} aria-label="Goal to time">
            <option value="">Goal…</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button className="text-accent disabled:opacity-30" disabled={!goal} onClick={() => void act(call('performance.startTimer', { goalId: Number(goal) }), 'Timer started.')} aria-label="Start timer" title="Start">
            <Play size={13} fill="currentColor" />
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- overview

function OverviewTab({ onGoal }: { onGoal: (id: number) => void }) {
  const tick = usePerf()
  const [o, setO] = useState<Overview | null>(null)
  const [cats, setCats] = useState<Category[]>([])
  const [f, setF] = useState<{ category: number | null; priority: Priority | null; kind: 'long' | 'short' | null; status: GoalStatus | null; from: string; to: string }>({ category: null, priority: null, kind: null, status: null, from: '', to: '' })
  const [creating, setCreating] = useState(false)
  useEffect(() => void call('performance.overview', { ...f, from: f.from || undefined, to: f.to || undefined }).then(setO, (e) => toast(errText(e), 'error')), [tick, JSON.stringify(f)])
  useEffect(() => void call('performance.categories').then(setCats, () => undefined), [tick])
  if (!o) return <Loader2 className="m-auto mt-20 animate-spin text-accent" />
  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-display text-[15px] tracking-[0.28em] text-accent uppercase">Performance Intelligence</h1>
          <p className="mt-0.5 text-[12.5px] text-muted">Goals, progress, habits and time — measured from your records; JARVIS analyses and recommends, you approve changes.</p>
        </div>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={() => setCreating(true)}>
          <Plus size={13} /> New goal
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={f.category ?? ''} onChange={(e) => setF({ ...f, category: e.target.value ? Number(e.target.value) : null })} aria-label="Category">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={f.priority ?? ''} onChange={(e) => setF({ ...f, priority: (e.target.value || null) as Priority | null })} aria-label="Priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={f.kind ?? ''} onChange={(e) => setF({ ...f, kind: (e.target.value || null) as 'long' | null })} aria-label="Goal type">
          <option value="">Long & short term</option>
          <option value="long">Long-term</option>
          <option value="short">Short-term</option>
        </select>
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={f.status ?? ''} onChange={(e) => setF({ ...f, status: (e.target.value || null) as GoalStatus | null })} aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input type="date" className="hud-input !w-auto !py-1 !text-[12px]" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
        <span className="text-faint">to</span>
        <input type="date" className="hud-input !w-auto !py-1 !text-[12px]" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
      </div>
      {!o.counts.total ? (
        <div className="rounded-sm border border-dashed border-white/12 p-10 text-center">
          <Flag size={22} className="mx-auto text-accent" />
          <div className="mt-2 text-[14px] text-ink">No goals yet</div>
          <div className="mx-auto mt-1 max-w-md text-[12.5px] text-muted">Create a goal here, or tell JARVIS: “I want to raise my math grade to 90% by June” — it can set up milestones and tasks with you.</div>
          <button className="hud-btn primary mt-3" onClick={() => setCreating(true)}>Create a goal</button>
        </div>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2 xl:grid-cols-6">
            <Stat label="Active goals" value={o.counts.active} sub={`${o.counts.completed} completed`} />
            <Stat label="At risk" value={o.counts.atRisk} tone={o.counts.atRisk ? 'text-crimson' : 'text-ink'} sub={`incl. forecast late · ${o.overdue.length} overdue milestone(s)`} />
            <Stat label="Overall progress" value={o.overallProgress === null ? '—' : `${o.overallProgress}%`} sub="priority-weighted" />
            <Stat label="On-time this week" value={pct(o.weeklyCompletion)} sub={`30 days: ${pct(o.monthlyCompletion)}`} />
            <Stat label="Habit consistency" value={pct(o.habitConsistency)} sub="this week" />
            <Stat label="Time invested" value={hrs(o.minutes.total)} sub="selected range" />
          </div>
          <ForecastSummary fc={o.forecast} />
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div>
              <Panel title="Performance trend · average goal progress">
                <LineChart points={o.trend.map((t) => ({ x: t.day, y: t.progress }))} />
              </Panel>
              <Panel title="Goals">
                <div className="grid gap-2 md:grid-cols-2">
                  {o.goals.filter((g) => g.status !== 'archived').map((g) => (
                    <button key={g.id} onClick={() => onGoal(g.id)} className="rounded-[3px] border border-white/[0.07] bg-black/20 p-2.5 text-left transition hover:border-[rgba(var(--accent-rgb),0.4)]">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{g.name}</span>
                        <span className={`text-[10.5px] ${RISK_TONE[g.risk.level]}`}>{g.status === 'completed' ? 'done' : g.risk.level === 'none' ? STATUS_LABEL[g.status] : g.risk.level.replace('_', ' ')}</span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1"><Bar value={g.progress} tone={g.risk.level === 'at_risk' || g.risk.level === 'overdue' ? 'var(--color-crimson)' : undefined} /></div>
                        <span className="data w-10 text-right text-[11.5px] text-ink">{Math.round(g.progress)}%</span>
                      </div>
                      <div className="mt-1 truncate text-[10.5px] text-faint">{g.category ?? 'No category'} · {g.kind === 'long' ? 'long-term' : 'short-term'} · {g.targetDate ? `target ${fmtD(g.targetDate)}` : 'no deadline'}</div>
                    </button>
                  ))}
                </div>
              </Panel>
              <Panel title="By category">
                <div className="space-y-1.5">
                  {o.byCategory.map((c) => (
                    <div key={c.category} className="grid grid-cols-[160px_1fr_60px] items-center gap-2 text-[12px]">
                      <span className="truncate text-muted">{c.category}</span>
                      <Bar value={c.progress} />
                      <span className="data text-right text-ink">{c.goals} · {c.progress}%</span>
                    </div>
                  ))}
                  {o.minutes.byCategory.length > 0 && <div className="pt-1 text-[11px] text-faint">Time: {o.minutes.byCategory.map((c) => `${c.category} ${hrs(c.minutes)}`).join(' · ')}</div>}
                </div>
              </Panel>
            </div>
            <div>
              <Panel title="Today’s priorities" right={<span className="text-[10.5px] text-faint">ranked by deadline, priority, risk</span>}>
                {o.priorities.length ? (
                  <ol className="space-y-1.5">
                    {o.priorities.map((p, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12.5px]">
                        <span className="data mt-px w-4 text-faint">{i + 1}</span>
                        {p.taskId && (
                          <button className="mt-0.5 text-faint hover:text-ok" title="Mark done" aria-label="Mark done" onClick={() => void act(call('performance.updateTask', p.taskId!, { completed: true }), 'Done.')}>
                            <CircleDot size={13} />
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-ink/90">{p.title}</div>
                          <div className="text-[11px] text-faint">{p.goal} · {p.why}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="text-[12px] text-faint">Nothing urgent.</div>
                )}
              </Panel>
              <Panel title="Upcoming deadlines">
                {o.upcoming.length ? o.upcoming.map((u, i) => (
                  <div key={i} className="flex items-center gap-2 py-0.5 text-[12px]">
                    <span className="data w-14 text-faint">{fmtD(u.date)}</span>
                    <span className="text-[10px] tracking-[0.1em] text-faint uppercase">{u.type}</span>
                    <span className="min-w-0 flex-1 truncate text-ink/90">{u.name}</span>
                  </div>
                )) : <div className="text-[12px] text-faint">No upcoming deadlines.</div>}
                {o.overdue.length > 0 && (
                  <div className="mt-2 border-t border-white/6 pt-2">
                    {o.overdue.map((m) => (
                      <div key={m.id} className="flex items-center gap-2 py-0.5 text-[12px] text-crimson">
                        <AlertTriangle size={11} /> {m.name} <span className="text-faint">({m.goal}, due {fmtD(m.deadline)})</span>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
              <Panel title="Recent achievements">
                {o.achievements.length ? o.achievements.map((a, i) => <div key={i} className="py-0.5 text-[12px] text-ink/85"><Check size={11} className="mr-1 inline text-ok" />{a.text}</div>) : <div className="text-[12px] text-faint">None in the last 30 days yet.</div>}
              </Panel>
              <Habits />
              <TimeLog />
            </div>
          </div>
        </>
      )}
      {creating && <GoalForm cats={cats} onClose={() => setCreating(false)} />}
    </div>
  )
}

function Habits() {
  const tick = usePerf()
  const [rows, setRows] = useState<Awaited<ReturnType<typeof window.jarvis.call<'performance.habits'>>>>([])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [freq, setFreq] = useState<Habit['frequency']>('daily')
  const [target, setTarget] = useState(3)
  const [minutes, setMinutes] = useState('')
  useEffect(() => void call('performance.habits').then(setRows, () => undefined), [tick])
  const today = new Date()
  const days = Array.from({ length: 7 }, (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i))
  const ymdL = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return (
    <Panel title="Habits" right={<button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => setAdding((x) => !x)}><Plus size={11} /> Habit</button>}>
      {adding && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          <input className="hud-input !w-40 !py-1 !text-[12px]" value={name} placeholder="Read 20 minutes" onChange={(e) => setName(e.target.value)} />
          <select className="hud-input !w-auto !py-1 !text-[12px]" value={freq} onChange={(e) => setFreq(e.target.value as Habit['frequency'])}>
            <option value="daily">Daily</option>
            <option value="weekly">Times per week</option>
          </select>
          {freq === 'weekly' && <input className="hud-input !w-14 !py-1 !text-[12px]" type="number" min={1} max={7} value={target} onChange={(e) => setTarget(Number(e.target.value))} />}
          <input className="hud-input !w-20 !py-1 !text-[12px]" type="number" min={0} placeholder="min" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-label="Minutes each time" title="Minutes each time (optional): reserved from your weekly capacity in forecasts" />
          <button className="hud-btn !text-[11px]" disabled={!name.trim()} onClick={() => void act(call('performance.addHabit', { name, frequency: freq, target, minutes: Number(minutes) > 0 ? Number(minutes) : null }), 'Habit added.').then(() => (setName(''), setMinutes(''), setAdding(false)))}>Add</button>
        </div>
      )}
      {!rows.length && !adding && <div className="text-[12px] text-faint">No habits yet. Consistency is measured as completions ÷ scheduled days, not just streaks.</div>}
      {rows.map(({ habit: h, week, month }) => (
        <div key={h.id} className="mb-2">
          <div className="flex items-center gap-2 text-[12.5px]">
            <Repeat size={11} className="text-faint" />
            <span className={`flex-1 truncate ${h.pausedAt ? 'text-faint' : 'text-ink/90'}`}>{h.name}{h.pausedAt ? ' (paused)' : ''}</span>
            <span className="data text-[11px] text-faint" title="This week · last 30 days · current streak">{pct(week.rate)} · {pct(month.rate)} · {week.streak}{h.frequency === 'weekly' ? 'w' : 'd'}</span>
            <button className="text-faint hover:text-accent" title={h.pausedAt ? 'Resume' : 'Pause (history kept)'} aria-label="Pause or resume" onClick={() => void act(call('performance.setHabitState', h.id, h.pausedAt ? 'resume' : 'pause'))}>{h.pausedAt ? <Play size={11} /> : <Pause size={11} />}</button>
          </div>
          <div className="mt-1 flex gap-1">
            {days.map((d) => {
              const k = ymdL(d)
              const done = week.days.includes(k)
              return (
                <button key={k} disabled={!!h.pausedAt} onClick={() => void act(call('performance.checkHabit', h.id, k, !done))} title={`${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${done ? 'done' : 'not done'}`} aria-pressed={done} className={`h-5 flex-1 rounded-[2px] border text-[9px] ${done ? 'border-[rgba(var(--accent-rgb),0.7)] bg-[rgba(var(--accent-rgb),0.35)] text-ink' : 'border-white/10 text-faint hover:border-white/25'}`}>
                  {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </Panel>
  )
}

function TimeLog() {
  const tick = usePerf()
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [goals, setGoals] = useState<GoalView[]>([])
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ goalId: '', minutes: '30', start: '' })
  useEffect(() => {
    void call('performance.timeEntries').then((e) => setEntries(e.slice(0, 8)), () => undefined)
    void call('performance.views').then(setGoals, () => undefined)
  }, [tick])
  const add = async (allowOverlap = false) => {
    const r = await call('performance.addTime', { goalId: Number(form.goalId), minutes: Number(form.minutes), start: form.start ? new Date(form.start).toISOString() : new Date(Date.now() - Number(form.minutes) * 60000).toISOString(), allowOverlap }).catch((e) => errText(e))
    if (typeof r === 'string') {
      if (/overlaps/.test(r) && window.confirm(`${r}\n\nLog it anyway as separate work?`)) return add(true)
      return toast(r, 'error')
    }
    toast('Time logged.')
    setAdding(false)
  }
  return (
    <Panel title="Time log" right={<button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => setAdding((x) => !x)}><Plus size={11} /> Add time</button>}>
      {adding && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          <select className="hud-input !w-36 !py-1 !text-[12px]" value={form.goalId} onChange={(e) => setForm({ ...form, goalId: e.target.value })}>
            <option value="">Goal…</option>
            {goals.filter((g) => g.status !== 'archived').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <input className="hud-input !w-16 !py-1 !text-[12px]" type="number" min={1} max={1440} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} aria-label="Minutes" />
          <input className="hud-input !w-44 !py-1 !text-[12px]" type="datetime-local" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} aria-label="Started at (default: just now)" />
          <button className="hud-btn !text-[11px]" disabled={!form.goalId} onClick={() => void add()}>Log</button>
        </div>
      )}
      {!entries.length && <div className="text-[12px] text-faint">No time logged. Use the timer (bottom left) or add time. Only what you record is counted.</div>}
      {entries.map((e) => (
        <div key={e.id} className="flex items-center gap-2 py-0.5 text-[12px]">
          <span className="data w-14 text-ink">{e.endedAt ? hrs(e.minutes) : 'running'}</span>
          <span className="min-w-0 flex-1 truncate text-muted">{goals.find((g) => g.id === e.goalId)?.name ?? '—'}{e.note ? ` · ${e.note}` : ''}</span>
          <span className="text-[10.5px] text-faint">{new Date(e.startedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          {e.endedAt && (
            <button className="text-faint hover:text-crimson" aria-label="Delete entry" onClick={() => window.confirm('Delete this time entry?') && void act(call('performance.deleteTime', e.id))}>
              <X size={11} />
            </button>
          )}
        </div>
      ))}
    </Panel>
  )
}

// ---------------------------------------------------------------- goals

function GoalForm({ cats, onClose, parentId }: { cats: Category[]; onClose: () => void; parentId?: number }) {
  const [g, setG] = useState({ name: '', description: '', category: '', kind: '' as '' | 'long' | 'short', startDate: '', targetDate: '', priority: 'medium' as Priority, progressMode: 'tasks' as ProgressMode, metricTarget: '', metricStart: '0', metricUnit: '', newCat: '', estimateH: '' })
  const save = async () => {
    const r = await act(call('performance.createGoal', { name: g.name, description: g.description, category: g.newCat.trim() || (g.category ? Number(g.category) : null), kind: g.kind || undefined, startDate: g.startDate || null, targetDate: g.targetDate || null, priority: g.priority, progressMode: g.progressMode, parentId: parentId ?? null, metric: g.progressMode === 'metric' && g.metricTarget ? { target: Number(g.metricTarget), start: Number(g.metricStart) || 0, unit: g.metricUnit } : null, estimateMin: Number(g.estimateH) > 0 ? Math.round(Number(g.estimateH) * 60) : null }), 'Goal created.')
    if (r) onClose()
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="hud-panel w-[min(720px,94vw)] p-5" role="dialog" aria-label="New goal">
        <h3 className="mb-3 font-display text-[12px] tracking-[0.22em] text-accent uppercase">{parentId ? 'New sub-goal' : 'New goal'}</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2"><F label="Goal"><input className={inp} autoFocus value={g.name} placeholder="e.g. Raise my math grade to 90%" onChange={(e) => setG({ ...g, name: e.target.value })} /></F></div>
          <div className="md:col-span-2"><F label="Description"><textarea className={`${inp} min-h-[56px]`} value={g.description} onChange={(e) => setG({ ...g, description: e.target.value })} /></F></div>
          <F label="Category">
            <select className={inp} value={g.category} onChange={(e) => setG({ ...g, category: e.target.value })}>
              <option value="">None</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </F>
          <F label="Or a new category"><input className={inp} value={g.newCat} placeholder="e.g. Music" onChange={(e) => setG({ ...g, newCat: e.target.value })} /></F>
          <F label="Start"><input type="date" className={inp} value={g.startDate} onChange={(e) => setG({ ...g, startDate: e.target.value })} /></F>
          <F label="Target completion"><input type="date" className={inp} value={g.targetDate} onChange={(e) => setG({ ...g, targetDate: e.target.value })} /></F>
          <F label="Priority">
            <select className={inp} value={g.priority} onChange={(e) => setG({ ...g, priority: e.target.value as Priority })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
          </F>
          <F label="Type">
            <select className={inp} value={g.kind} onChange={(e) => setG({ ...g, kind: e.target.value as 'long' })}>
              <option value="">Decide from the dates</option>
              <option value="long">Long-term (months or years)</option>
              <option value="short">Short-term (hours to weeks)</option>
            </select>
          </F>
          <F label="Progress from">
            <select className={inp} value={g.progressMode} onChange={(e) => setG({ ...g, progressMode: e.target.value as ProgressMode })}>{Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </F>
          <F label="Estimated total effort (hours, optional)"><input className={inp} type="number" min={0} step={0.5} value={g.estimateH} placeholder="used for forecasts until tasks have estimates" onChange={(e) => setG({ ...g, estimateH: e.target.value })} /></F>
          {g.progressMode === 'metric' && (
            <div className="grid grid-cols-3 gap-2">
              <F label="Start value"><input className={inp} type="number" value={g.metricStart} onChange={(e) => setG({ ...g, metricStart: e.target.value })} /></F>
              <F label="Target"><input className={inp} type="number" value={g.metricTarget} onChange={(e) => setG({ ...g, metricTarget: e.target.value })} /></F>
              <F label="Unit"><input className={inp} value={g.metricUnit} placeholder="%, km, $" onChange={(e) => setG({ ...g, metricUnit: e.target.value })} /></F>
            </div>
          )}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="hud-btn" onClick={onClose}>Cancel</button>
          <button className="hud-btn primary" disabled={!g.name.trim() || (g.progressMode === 'metric' && !g.metricTarget)} onClick={() => void save()}>Create goal</button>
        </div>
      </motion.div>
    </div>
  )
}

function GoalsTab({ open, setOpen }: { open: number | null; setOpen: (id: number | null) => void }) {
  const tick = usePerf()
  const [list, setList] = useState<GoalView[] | null>(null)
  const [cats, setCats] = useState<Category[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [creating, setCreating] = useState<number | 'top' | null>(null)
  const [fc, setFc] = useState<ServedForecast | null>(null)
  useEffect(() => void call('performance.views', { includeArchived: showArchived }).then(setList, (e) => toast(errText(e), 'error')), [tick, showArchived])
  useEffect(() => void call('performance.forecast').then(setFc, () => undefined), [tick])
  useEffect(() => void call('performance.categories').then(setCats, () => undefined), [tick])
  if (!list) return <Loader2 className="m-auto mt-20 animate-spin text-accent" />
  const top = list.filter((g) => !g.parentId || !list.some((p) => p.id === g.parentId))
  const render = (g: GoalView, depth: number): ReactNode => (
    <div key={g.id} style={{ marginLeft: depth * 18 }}>
      <GoalCard g={g} cats={cats} all={list} open={open === g.id} toggle={() => setOpen(open === g.id ? null : g.id)} onSub={() => setCreating(g.id)} fc={fc?.goals.find((x) => x.goalId === g.id)} />
      {list.filter((c) => c.parentId === g.id).map((c) => render(c, depth + 1))}
    </div>
  )
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="font-display flex-1 text-[13px] tracking-[0.24em] text-accent uppercase">Goals</h2>
        <label className="flex items-center gap-1.5 text-[12px] text-muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={() => setCreating('top')}><Plus size={13} /> New goal</button>
      </div>
      {!list.length && <div className="rounded-sm border border-dashed border-white/12 p-8 text-center text-[13px] text-muted">No goals yet.</div>}
      <div className="space-y-2">{top.map((g) => render(g, 0))}</div>
      {creating && <GoalForm cats={cats} parentId={creating === 'top' ? undefined : creating} onClose={() => setCreating(null)} />}
    </div>
  )
}

function GoalCard({ g, cats, all, open, toggle, onSub, fc }: { g: GoalView; cats: Category[]; all: GoalView[]; open: boolean; toggle: () => void; onSub: () => void; fc?: ServedForecast['goals'][number] }) {
  const [edit, setEdit] = useState(false)
  const [d, setD] = useState({ name: g.name, description: g.description, category: g.categoryId ?? '', startDate: g.startDate ?? '', targetDate: g.targetDate ?? '', priority: g.priority, progressMode: g.progressMode, manual: g.manualProgress, metricCurrent: g.metric?.current ?? 0, metricTarget: g.metric?.target ?? 0, metricStart: g.metric?.start ?? 0, metricUnit: g.metric?.unit ?? '', notes: g.notes, tags: g.tags.join(', '), estimateH: g.estimateMin ? String(Math.round((g.estimateMin / 60) * 10) / 10) : '' })
  useEffect(() => setD({ name: g.name, description: g.description, category: g.categoryId ?? '', startDate: g.startDate ?? '', targetDate: g.targetDate ?? '', priority: g.priority, progressMode: g.progressMode, manual: g.manualProgress, metricCurrent: g.metric?.current ?? 0, metricTarget: g.metric?.target ?? 0, metricStart: g.metric?.start ?? 0, metricUnit: g.metric?.unit ?? '', notes: g.notes, tags: g.tags.join(', '), estimateH: g.estimateMin ? String(Math.round((g.estimateMin / 60) * 10) / 10) : '' }), [g.updatedAt])
  const save = () => void act(call('performance.updateGoal', g.id, { name: d.name, description: d.description, category: d.category === '' ? null : Number(d.category), startDate: d.startDate || null, targetDate: d.targetDate || null, priority: d.priority, progressMode: d.progressMode, ...(d.progressMode === 'manual' ? { manualProgress: Number(d.manual) } : {}), ...(d.progressMode === 'metric' ? { metric: { start: Number(d.metricStart), target: Number(d.metricTarget), current: Number(d.metricCurrent), unit: d.metricUnit } } : {}), notes: d.notes, tags: d.tags.split(',').map((t) => t.trim()).filter(Boolean), estimateMin: Number(d.estimateH) > 0 ? Math.round(Number(d.estimateH) * 60) : null }), 'Saved.').then((r) => r && setEdit(false))
  const tone = g.risk.level === 'at_risk' || g.risk.level === 'overdue' ? 'var(--color-crimson)' : g.risk.level === 'watch' ? 'var(--color-amber)' : undefined
  return (
    <div className={`rounded-[3px] border bg-[rgba(6,12,19,0.72)] ${open ? 'border-[rgba(var(--accent-rgb),0.35)]' : 'border-white/[0.07]'}`}>
      <button className="flex w-full items-center gap-3 p-3 text-left" onClick={toggle} aria-expanded={open}>
        {open ? <ChevronDown size={14} className="text-faint" /> : <ChevronRight size={14} className="text-faint" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] text-ink">{g.name}</span>
            <span className="rounded-full border border-white/12 px-1.5 text-[9.5px] tracking-[0.1em] text-muted uppercase">{g.kind === 'long' ? 'long-term' : 'short-term'}</span>
            <span className="text-[10.5px] text-faint">{g.category ?? ''}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="max-w-md flex-1"><Bar value={g.progress} tone={tone} /></div>
            <span className="data text-[12px] text-ink">{Math.round(g.progress)}%</span>
            <span className="truncate text-[11px] text-faint">{g.progressSource}</span>
          </div>
        </div>
        <div className="text-right text-[11px]">
          <div className={RISK_TONE[g.risk.level]}>{g.status === 'completed' ? 'Completed' : g.status === 'paused' ? 'Paused' : g.risk.level === 'none' ? STATUS_LABEL[g.status] : g.risk.level === 'watch' ? 'Watch' : g.risk.level === 'overdue' ? 'Overdue' : 'At risk'}</div>
          <div className="text-faint">{g.priority} · {g.targetDate ? fmtD(g.targetDate) : 'no deadline'}</div>
        </div>
      </button>
      {open && (
        <div className="border-t border-white/6 p-3">
          <div className="mb-3 flex flex-wrap gap-1.5">
            <button className="hud-btn !text-[11px]" onClick={() => setEdit((x) => !x)}>{edit ? 'Close editor' : 'Edit'}</button>
            {g.status === 'paused' ? <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.setStatus', g.id, 'active'), 'Resumed.')}>Resume</button> : g.status !== 'completed' && g.status !== 'archived' && <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.setStatus', g.id, 'paused'), 'Paused.')}>Pause</button>}
            {g.status !== 'completed' && <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.setStatus', g.id, 'completed'), 'Completed — well done.')}>Complete</button>}
            {g.status === 'completed' && <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.setStatus', g.id, 'active'), 'Reopened.')}>Reopen</button>}
            <button className="hud-btn !text-[11px]" onClick={onSub}>Add sub-goal</button>
            <button className="hud-btn !text-[11px] flex items-center gap-1" onClick={() => void act(call('performance.duplicateGoal', g.id), 'Duplicated.')}><Copy size={10} /> Duplicate</button>
            {g.status !== 'archived' ? <button className="hud-btn !text-[11px]" onClick={() => window.confirm('Archive this goal? Its history is kept and you can restore it.') && void act(call('performance.setStatus', g.id, 'archived'), 'Archived.')}>Archive</button> : <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.setStatus', g.id, 'active'), 'Restored.')}>Restore</button>}
          </div>
          {edit && (
            <div className="mb-3 grid gap-2 rounded-sm border border-white/8 bg-black/20 p-3 md:grid-cols-3">
              <div className="md:col-span-3"><F label="Name"><input className={inp} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></F></div>
              <div className="md:col-span-3"><F label="Description"><textarea className={`${inp} min-h-[50px]`} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></F></div>
              <F label="Category"><select className={inp} value={d.category} onChange={(e) => setD({ ...d, category: e.target.value ? Number(e.target.value) : '' })}><option value="">None</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></F>
              <F label="Start"><input type="date" className={inp} value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} /></F>
              <F label="Target"><input type="date" className={inp} value={d.targetDate} onChange={(e) => setD({ ...d, targetDate: e.target.value })} /></F>
              <F label="Priority"><select className={inp} value={d.priority} onChange={(e) => setD({ ...d, priority: e.target.value as Priority })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></F>
              <F label="Progress from"><select className={inp} value={d.progressMode} onChange={(e) => setD({ ...d, progressMode: e.target.value as ProgressMode })}>{Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
              <F label="Total effort estimate (h)"><input className={inp} type="number" min={0} step={0.5} value={d.estimateH} onChange={(e) => setD({ ...d, estimateH: e.target.value })} title="Revisions are recorded; the original estimate is kept" /></F>
              {d.progressMode === 'manual' && <F label={`Progress: ${d.manual}%`}><input type="range" min={0} max={100} value={d.manual} onChange={(e) => setD({ ...d, manual: Number(e.target.value) })} className="w-full accent-[var(--accent)]" /></F>}
              {d.progressMode === 'metric' && (
                <div className="grid grid-cols-4 gap-1.5 md:col-span-3">
                  <F label="Start"><input className={inp} type="number" value={d.metricStart} onChange={(e) => setD({ ...d, metricStart: Number(e.target.value) })} /></F>
                  <F label="Current"><input className={inp} type="number" value={d.metricCurrent} onChange={(e) => setD({ ...d, metricCurrent: Number(e.target.value) })} /></F>
                  <F label="Target"><input className={inp} type="number" value={d.metricTarget} onChange={(e) => setD({ ...d, metricTarget: Number(e.target.value) })} /></F>
                  <F label="Unit"><input className={inp} value={d.metricUnit} onChange={(e) => setD({ ...d, metricUnit: e.target.value })} /></F>
                </div>
              )}
              <div className="md:col-span-3"><F label="Notes"><textarea className={`${inp} min-h-[44px]`} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></F></div>
              <div className="md:col-span-2"><F label="Tags (comma-separated)"><input className={inp} value={d.tags} onChange={(e) => setD({ ...d, tags: e.target.value })} /></F></div>
              <div className="flex items-end justify-end"><button className="hud-btn primary" onClick={save}>Save changes</button></div>
            </div>
          )}
          <div className="grid gap-3 xl:grid-cols-2">
            <div>
              <div className="mb-1 text-[10.5px] tracking-[0.12em] text-faint uppercase">Progress history</div>
              <LineChart points={g.history.map((h) => ({ x: h.at, y: h.progress }))} height={90} />
              <div className="mt-1 text-[11.5px] text-muted"><span className="text-faint">Estimate:</span> {g.forecast.note}{g.forecast.projected ? ` Projected finish ${fmtD(g.forecast.projected)}.` : ''}</div>
              {g.risk.reasons.length > 0 && <div className="mt-1 text-[11.5px] text-amber">{g.risk.reasons.join(' ')}</div>}
              {g.blockedBy.length > 0 && <div className="mt-1 text-[11.5px] text-crimson">Blocked: {g.blockedBy.map((b) => `${b.name} — ${b.reason}`).join('; ')}</div>}
              <div className="mt-1 text-[11.5px] text-faint">Time invested: {hrs(g.minutes)}{g.children.length ? ` · ${g.children.length} sub-goal(s)` : ''}{g.estimateMin ? ` · estimate ${hrs(g.estimateMin)}` : ''}</div>
              <GoalForecastBlock f={fc} onDetails={() => useStore.setState({ performanceFocus: `forecast:${g.id}` })} />
              {g.description && <p className="mt-2 text-[12.5px] text-muted">{g.description}</p>}
            </div>
            <GoalWork g={g} all={all} />
          </div>
        </div>
      )}
    </div>
  )
}

/** Milestones, tasks (JARVIS tasks), subtasks and dependencies for one goal. */
function GoalWork({ g, all }: { g: GoalView; all: GoalView[] }) {
  const [ms, setMs] = useState('')
  const [msDate, setMsDate] = useState('')
  const [msEst, setMsEst] = useState('')
  const [task, setTask] = useState({ title: '', milestoneId: '', due: '', estimate: '', weight: '1', parent: '' })
  const [dep, setDep] = useState('')
  const [deps, setDeps] = useState<Awaited<ReturnType<typeof window.jarvis.call<'performance.dependencies'>>>>([])
  const tick = usePerf()
  useEffect(() => void call('performance.dependencies').then(setDeps, () => undefined), [tick])
  const mine = deps.filter((x) => x.fromType === 'goal' && x.fromId === g.id)
  const top = g.tasks.filter((t) => !t.parentTaskId)
  return (
    <div>
      <div className="mb-1 text-[10.5px] tracking-[0.12em] text-faint uppercase">Milestones</div>
      {g.milestones.map((m) => (
        <div key={m.id} className="mb-1 rounded-[2px] border border-white/6 bg-black/20 px-2 py-1.5">
          <div className="flex items-center gap-2 text-[12.5px]">
            <button className={m.status === 'completed' ? 'text-ok' : 'text-faint hover:text-ok'} aria-label={m.status === 'completed' ? 'Reopen milestone' : 'Complete milestone'} onClick={() => void act(call('performance.updateMilestone', m.id, { status: m.status === 'completed' ? 'active' : 'completed' }))}>{m.status === 'completed' ? <Check size={13} /> : <CircleDot size={13} />}</button>
            <span className={`flex-1 truncate ${m.status === 'completed' ? 'text-faint line-through' : 'text-ink/90'}`}>{m.name}</span>
            <span className="data text-[11px] text-muted">{m.progress}%</span>
            <span className={`text-[11px] ${m.deadline && m.status !== 'completed' && m.deadline < new Date().toISOString().slice(0, 10) ? 'text-crimson' : 'text-faint'}`}>{m.deadline ? fmtD(m.deadline) : ''}</span>
            {!m.taskCount && <EstEdit value={m.estimateMin} onSave={(v) => call('performance.updateMilestone', m.id, { estimateMin: v })} />}
            <span className="text-[10.5px] text-faint" title="Weight in the goal's progress">×{m.weight}</span>
            <button className="text-faint hover:text-crimson" aria-label="Remove milestone" onClick={() => window.confirm(`Remove the milestone “${m.name}”? Its tasks stay with the goal.`) && void act(call('performance.deleteMilestone', m.id))}><Trash2 size={11} /></button>
          </div>
          <div className="mt-1"><Bar value={m.progress} /></div>
          <div className="mt-0.5 text-[10.5px] text-faint">{m.taskCount ? `${m.doneTasks}/${m.taskCount} tasks` : 'no tasks: set % in the milestone'}</div>
        </div>
      ))}
      <div className="mb-3 flex gap-1.5">
        <input className="hud-input !py-1 !text-[12px]" value={ms} placeholder="New milestone" onChange={(e) => setMs(e.target.value)} />
        <input type="date" className="hud-input !w-36 !py-1 !text-[12px]" value={msDate} onChange={(e) => setMsDate(e.target.value)} aria-label="Milestone deadline" />
        <input type="number" min={0} className="hud-input !w-20 !py-1 !text-[12px]" placeholder="min" value={msEst} onChange={(e) => setMsEst(e.target.value)} aria-label="Milestone estimate (minutes)" title="Estimated effort, used when the milestone has no tasks" />
        <button className="hud-btn !text-[11px]" disabled={!ms.trim()} onClick={() => void act(call('performance.addMilestone', g.id, { name: ms, deadline: msDate || null, estimateMin: Number(msEst) > 0 ? Number(msEst) : null })).then(() => (setMs(''), setMsDate(''), setMsEst('')))}>Add</button>
      </div>
      <div className="mb-1 text-[10.5px] tracking-[0.12em] text-faint uppercase">Tasks (shared with JARVIS Tasks)</div>
      {top.map((t) => (
        <div key={t.id}>
          <TaskLine t={t} g={g} />
          {g.tasks.filter((s) => s.parentTaskId === t.id).map((s) => <div key={s.id} className="ml-5"><TaskLine t={s} g={g} /></div>)}
        </div>
      ))}
      <div className="mt-1 grid grid-cols-[1fr_110px] gap-1.5">
        <input className="hud-input !py-1 !text-[12px]" value={task.title} placeholder="New task" onChange={(e) => setTask({ ...task, title: e.target.value })} />
        <input type="date" className="hud-input !py-1 !text-[12px]" value={task.due} onChange={(e) => setTask({ ...task, due: e.target.value })} aria-label="Due" />
        <div className="col-span-2 flex flex-wrap gap-1.5">
          <select className="hud-input !w-auto !py-1 !text-[12px]" value={task.milestoneId} onChange={(e) => setTask({ ...task, milestoneId: e.target.value })} aria-label="Milestone"><option value="">No milestone</option>{g.milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          <select className="hud-input !w-auto !py-1 !text-[12px]" value={task.parent} onChange={(e) => setTask({ ...task, parent: e.target.value })} aria-label="Parent task"><option value="">Top-level task</option>{top.map((t) => <option key={t.id} value={t.id}>Subtask of: {t.title}</option>)}</select>
          <input className="hud-input !w-20 !py-1 !text-[12px]" type="number" min={1} placeholder="min" value={task.estimate} onChange={(e) => setTask({ ...task, estimate: e.target.value })} aria-label="Estimated minutes" />
          <input className="hud-input !w-16 !py-1 !text-[12px]" type="number" min={0.1} step={0.5} value={task.weight} onChange={(e) => setTask({ ...task, weight: e.target.value })} aria-label="Weight" title="Weight: how much this task counts toward progress" />
          <button className="hud-btn !text-[11px]" disabled={!task.title.trim()} onClick={() => void act(call('performance.createTask', { goalId: g.id, title: task.title, dueAt: task.due || null, milestoneId: task.milestoneId ? Number(task.milestoneId) : null, parentTaskId: task.parent ? Number(task.parent) : null, estimateMin: task.estimate ? Number(task.estimate) : null, weight: Number(task.weight) || 1 })).then((r) => r && setTask({ title: '', milestoneId: '', due: '', estimate: '', weight: '1', parent: '' }))}>Add task</button>
        </div>
      </div>
      <div className="mt-3 mb-1 flex items-center gap-1.5 text-[10.5px] tracking-[0.12em] text-faint uppercase"><GitBranch size={10} /> Depends on</div>
      {mine.map((x) => (
        <div key={x.id} className="flex items-center gap-2 text-[12px] text-muted">
          <span className="flex-1">{x.toType} · {x.toType === 'goal' ? all.find((o) => o.id === x.toId)?.name ?? `#${x.toId}` : x.toType === 'milestone' ? all.flatMap((o) => o.milestones).find((m) => m.id === x.toId)?.name ?? `#${x.toId}` : all.flatMap((o) => o.tasks).find((t) => t.id === x.toId)?.title ?? `#${x.toId}`}</span>
          <button className="text-faint hover:text-crimson" aria-label="Remove dependency" onClick={() => void act(call('performance.removeDependency', x.id))}><X size={11} /></button>
        </div>
      ))}
      <div className="mt-1 flex gap-1.5">
        <select className="hud-input !py-1 !text-[12px]" value={dep} onChange={(e) => setDep(e.target.value)} aria-label="Prerequisite">
          <option value="">Add a prerequisite…</option>
          {all.filter((o) => o.id !== g.id).map((o) => <option key={`g${o.id}`} value={`goal:${o.id}`}>Goal: {o.name}</option>)}
          {all.flatMap((o) => o.milestones.map((m) => <option key={`m${m.id}`} value={`milestone:${m.id}`}>Milestone: {m.name} ({o.name})</option>))}
        </select>
        <button className="hud-btn !text-[11px]" disabled={!dep} onClick={() => { const [t, id] = dep.split(':'); void act(call('performance.addDependency', { type: 'goal', id: g.id }, { type: t as 'goal', id: Number(id) })).then(() => setDep('')) }}>Add</button>
      </div>
    </div>
  )
}

function TaskLine({ t, g }: { t: GoalView['tasks'][number]; g: GoalView }) {
  const overdue = !t.completedAt && t.dueAt && t.dueAt.slice(0, 10) < new Date().toISOString().slice(0, 10)
  return (
    <div className="group flex items-center gap-2 py-0.5 text-[12.5px]">
      <button className={t.completedAt ? 'text-ok' : 'text-faint hover:text-ok'} aria-label={t.completedAt ? 'Reopen task' : 'Complete task'} onClick={() => void act(call('performance.updateTask', t.id, { completed: !t.completedAt }))}>{t.completedAt ? <Check size={13} /> : <Square size={12} />}</button>
      <span className={`flex-1 truncate ${t.completedAt ? 'text-faint line-through' : 'text-ink/90'}`}>{t.title}</span>
      {t.milestoneId && <span className="truncate text-[10.5px] text-faint">{g.milestones.find((m) => m.id === t.milestoneId)?.name}</span>}
      {t.actualMin > 0 && <span className="text-[10.5px] text-faint" title="Time logged on this task">{t.actualMin}m logged</span>}
      {!t.completedAt && !g.tasks.some((x) => x.parentTaskId === t.id) ? <EstEdit value={t.estimateMin} original={t.originalEstimateMin} onSave={(v) => call('performance.updateTask', t.id, { estimateMin: v })} /> : t.estimateMin ? <span className="text-[10.5px] text-faint">est {t.estimateMin}m</span> : null}
      {t.weight !== 1 && <span className="text-[10.5px] text-faint">×{t.weight}</span>}
      <span className={`text-[11px] ${overdue ? 'text-crimson' : 'text-faint'}`}>{t.dueAt ? fmtD(t.dueAt) : ''}</span>
      <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" title="Unlink from goal (the task stays in Tasks)" aria-label="Unlink task" onClick={() => void act(call('performance.unlinkTask', t.id), 'Unlinked; the task is still in JARVIS Tasks.')}><X size={11} /></button>
    </div>
  )
}

// ---------------------------------------------------------------- milestones & tasks (all goals)

function WorkTab() {
  const tick = usePerf()
  const [list, setList] = useState<GoalView[]>([])
  const [open, setOpen] = useState<Awaited<ReturnType<typeof window.jarvis.call<'tasks.list'>>>>([])
  const [linkTo, setLinkTo] = useState<Record<number, string>>({})
  useEffect(() => {
    void call('performance.views').then(setList, () => undefined)
    void call('tasks.list', 'open').then(setOpen, () => undefined)
  }, [tick])
  const linked = new Set(list.flatMap((g) => g.tasks.map((t) => t.id)))
  const unlinked = open.filter((t) => !linked.has(t.id))
  const live = list.filter((g) => g.status !== 'archived')
  return (
    <div className="mx-auto max-w-6xl">
      <h2 className="font-display mb-3 text-[13px] tracking-[0.24em] text-accent uppercase">Milestones & Tasks</h2>
      {live.map((g) => (
        <Panel key={g.id} title={`${g.name} · ${Math.round(g.progress)}%`} right={<span className="text-[10.5px] text-faint">{g.progressSource}</span>}>
          <GoalWork g={g} all={list} />
        </Panel>
      ))}
      <Panel title={`JARVIS tasks not linked to a goal (${unlinked.length})`}>
        {!unlinked.length && <div className="text-[12px] text-faint">Every open task is linked to a goal.</div>}
        {unlinked.slice(0, 40).map((t) => (
          <div key={t.id} className="flex items-center gap-2 py-0.5 text-[12.5px]">
            <span className="flex-1 truncate text-ink/85">{t.title}</span>
            <span className="text-[11px] text-faint">{t.dueAt ? fmtD(t.dueAt) : ''}</span>
            <select className="hud-input !w-48 !py-0.5 !text-[11.5px]" value={linkTo[t.id] ?? ''} onChange={(e) => setLinkTo({ ...linkTo, [t.id]: e.target.value })} aria-label="Goal to link to">
              <option value="">Link to goal…</option>
              {live.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <button className="hud-btn !text-[10.5px]" disabled={!linkTo[t.id]} onClick={() => void act(call('performance.linkTask', t.id, Number(linkTo[t.id])), 'Linked.')}>Link</button>
          </div>
        ))}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- coach

function CoachTab() {
  const tick = usePerf()
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [hist, setHist] = useState<Recommendation[]>([])
  const [res, setRes] = useState<Awaited<ReturnType<typeof window.jarvis.call<'performance.coach'>>> | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call('performance.recommendations', 'open').then(setRecs, () => undefined)
    void call('performance.recommendations', 'all').then((h) => setHist(h.filter((x) => x.status !== 'open').slice(0, 20)), () => undefined)
  }, [tick])
  const run = async () => {
    setBusy(true)
    const r = await act(call('performance.coach'))
    setBusy(false)
    if (r) (setRes(r), setRecs(r.recommendations))
  }
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-3 flex items-end gap-3">
        <div className="flex-1">
          <h2 className="font-display text-[13px] tracking-[0.24em] text-accent uppercase">AI Performance Coach</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">JARVIS measures first (findings below are calculated), then interprets. Hypotheses are labelled. Nothing changes until you approve it.</p>
        </div>
        <button className="hud-btn primary flex items-center gap-1.5" disabled={busy} onClick={() => void run()}>{busy ? <Loader2 size={12} className="animate-spin" /> : <BrainCircuit size={12} />} Analyse now</button>
      </div>
      {res && (
        <Panel title={`Measured findings (${res.findings.length})`} right={<span className="text-[10.5px] text-faint">{res.source === 'ai' ? 'interpreted by AI' : 'rule-based'}</span>}>
          {res.note && <div className="mb-2 text-[12px] text-amber">{res.note}</div>}
          {!res.findings.length && <div className="text-[12px] text-faint">No bottlenecks in the stored data.</div>}
          {res.findings.map((f, i) => <div key={i} className="py-0.5 text-[12px] text-muted"><span className="mr-1.5 text-[10px] tracking-[0.1em] text-faint uppercase">{f.kind.replace('_', ' ')}</span>{f.facts.join(' ')}</div>)}
        </Panel>
      )}
      {!recs.length && !res && <div className="rounded-sm border border-dashed border-white/12 p-8 text-center text-[13px] text-muted">Press “Analyse now” for recommendations based on your goals, tasks, deadlines, habits, time and calendar.</div>}
      {recs.map((r) => (
        <div key={r.id} className="mb-2 rounded-[3px] border border-white/[0.08] bg-[rgba(6,12,19,0.72)] p-3">
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <div className="text-[14px] text-ink">{r.title}</div>
              <div className="mt-0.5 text-[10.5px] tracking-[0.08em] text-faint uppercase">{r.basis}{r.confidence ? ` · ${r.confidence} confidence` : ''} · {r.source === 'ai' ? 'AI' : 'rules'}</div>
            </div>
          </div>
          <dl className="mt-2 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[12.5px]">
            <dt className="text-faint">Observed</dt><dd className="text-ink/90">{r.observed}</dd>
            <dt className="text-faint">Why it matters</dt><dd className="text-ink/90">{r.why}</dd>
            {r.data.length > 0 && (<><dt className="text-faint">Data</dt><dd className="text-muted">{r.data.map((x, i) => <div key={i}>• {x}</div>)}</dd></>)}
            <dt className="text-faint">Suggested</dt><dd className="text-ink/90">{r.action}</dd>
            <dt className="text-faint">Benefit</dt><dd className="text-ink/90">{r.benefit}</dd>
          </dl>
          {r.change && (
            <div className="mt-2 rounded-sm border border-amber/30 bg-amber/[0.05] p-2 text-[12px]">
              <div className="mb-1 text-[10.5px] tracking-[0.1em] text-amber uppercase">Proposed change — needs your approval</div>
              <ChangeView c={r.change} />
            </div>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button className="hud-btn !text-[11px]" onClick={() => void act(call('performance.decide', r.id, 'reject'), 'Rejected.')}>Reject</button>
            <button className="hud-btn primary !text-[11px]" onClick={() => void act(call('performance.decide', r.id, 'approve'), r.change ? 'Approved and applied.' : 'Noted.')}>{r.change ? 'Approve & apply' : 'Accept advice'}</button>
          </div>
        </div>
      ))}
      {hist.length > 0 && (
        <Panel title="Decision history">
          {hist.map((r) => <div key={r.id} className="py-0.5 text-[12px] text-muted"><History size={10} className="mr-1 inline" />{r.title} — <span className={r.status === 'applied' || r.status === 'approved' ? 'text-ok' : r.status === 'failed' ? 'text-crimson' : 'text-faint'}>{r.status}</span> {r.decidedAt ? `· ${new Date(r.decidedAt).toLocaleDateString()}` : ''}</div>)}
        </Panel>
      )}
    </div>
  )
}

function ChangeView({ c }: { c: NonNullable<Recommendation['change']> }) {
  const row = (label: string, before: string, after: string) => (
    <div className="grid grid-cols-[90px_1fr_16px_1fr] items-center gap-2">
      <span className="text-faint">{label}</span>
      <span className="text-muted line-through">{before}</span>
      <span className="text-faint">→</span>
      <span className="text-ink">{after}</span>
    </div>
  )
  if (c.type === 'deadline') return row('Deadline', c.before ?? 'none', c.after)
  if (c.type === 'priority') return row('Priority', c.before, c.after)
  if (c.type === 'status') return row('Status', STATUS_LABEL[c.before], STATUS_LABEL[c.after])
  if (c.type === 'milestone_deadline') return row('Milestone', c.before ?? 'none', c.after)
  if (c.type === 'schedule') return <div>Add “{c.title}” to your calendar: {new Date(c.start).toLocaleString()} – {new Date(c.end).toLocaleTimeString()}</div>
  return <div>Create sub-goals: {c.children.map((x) => x.name).join(', ')}</div>
}

// ---------------------------------------------------------------- reports

function ReportsTab({ openId }: { openId: number | null }) {
  const tick = usePerf()
  const [list, setList] = useState<PerformanceReport[]>([])
  const [sel, setSel] = useState<number | null>(openId)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => void call('performance.reports').then((r) => (setList(r), setSel((s) => s ?? r[0]?.id ?? null)), () => undefined), [tick])
  const r = list.find((x) => x.id === sel)
  const gen = async (kind: 'weekly' | 'monthly') => {
    setBusy(kind)
    const x = await act(call('performance.generateReport', kind))
    setBusy(null)
    if (x) setSel(x.id)
  }
  return (
    <div className="mx-auto grid max-w-6xl gap-3 lg:grid-cols-[240px_1fr]">
      <div>
        <div className="mb-2 flex gap-1.5">
          <button className="hud-btn !text-[11px] flex-1" disabled={!!busy} onClick={() => void gen('weekly')}>{busy === 'weekly' ? '…' : 'Last week'}</button>
          <button className="hud-btn !text-[11px] flex-1" disabled={!!busy} onClick={() => void gen('monthly')}>{busy === 'monthly' ? '…' : 'Last month'}</button>
        </div>
        <div className="text-[11px] text-faint">Reports are made automatically each Monday and on the 1st. One per period.</div>
        <div className="mt-2 space-y-1">
          {list.map((x) => (
            <button key={x.id} onClick={() => setSel(x.id)} data-active={x.id === sel} className="arc-nav-item !text-[12.5px]">
              <span className="w-14 text-[10px] tracking-[0.1em] uppercase">{x.kind}</span>
              <span className="flex-1">{fmtD(x.periodStart)} – {fmtD(x.periodEnd)}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        {!r ? <div className="rounded-sm border border-dashed border-white/12 p-8 text-center text-[13px] text-muted">No reports yet.</div> : <ReportView r={r} />}
      </div>
    </div>
  )
}

function ReportView({ r }: { r: PerformanceReport }) {
  const d = r.data
  const [notionPage, setNotionPage] = useState('')
  const delta = (a: number, b: number | undefined | null) => (b === undefined || b === null ? '' : a > b ? ` (▲ from ${b})` : a < b ? ` (▼ from ${b})` : ' (same)')
  const maxCat = Math.max(1, ...d.minutesByCategory.map((c) => c.minutes))
  return (
    <div>
      <Panel title={`${r.kind} report · ${fmtD(r.periodStart)} – ${fmtD(r.periodEnd)} · ${d.timezone}`}>
        <p className="text-[13px] leading-relaxed text-ink/90">{r.summary}</p>
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat label="Tasks completed" value={d.tasksCompleted} sub={delta(d.tasksCompleted, d.previous?.tasksCompleted)} />
          <Stat label="On time" value={pct(d.onTimeRate)} sub={`${d.tasksDue} due`} />
          <Stat label="Time invested" value={hrs(d.minutes)} sub={delta(Math.round(d.minutes / 60), d.previous ? Math.round(d.previous.minutes / 60) : null).replace(/(\d+)\)/, '$1 h)')} />
          <Stat label="Habit consistency" value={pct(d.habitConsistency)} sub={d.previous?.habitConsistency !== undefined && d.previous?.habitConsistency !== null ? `previous ${pct(d.previous.habitConsistency)}` : ''} />
        </div>
      </Panel>
      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Goals">
          {d.goalsCompleted.length > 0 && <div className="mb-1 text-[12.5px] text-ok">Completed: {d.goalsCompleted.map((g) => g.name).join(', ')}</div>}
          {d.goalsProgressed.map((g) => <div key={g.id} className="text-[12.5px] text-ink/85">{g.name}: {Math.round(g.from)}% → {Math.round(g.to)}%</div>)}
          {d.goalsStalled.length > 0 && <div className="mt-1 text-[12px] text-amber">No progress: {d.goalsStalled.map((g) => g.name).join(', ')}</div>}
          {d.goalsAtRisk.length > 0 && <div className="mt-1 text-[12px] text-crimson">At risk: {d.goalsAtRisk.map((g) => g.name).join(', ')}</div>}
          {d.milestonesCompleted.length > 0 && <div className="mt-1 text-[12px] text-muted">Milestones done: {d.milestonesCompleted.map((m) => m.name).join(', ')}</div>}
        </Panel>
        <Panel title="Time by category">
          {!d.minutesByCategory.length && <div className="text-[12px] text-faint">No time recorded in this period.</div>}
          {d.minutesByCategory.map((c) => (
            <div key={c.category} className="grid grid-cols-[130px_1fr_56px] items-center gap-2 py-0.5 text-[12px]">
              <span className="truncate text-muted">{c.category}</span>
              <div className="h-2 rounded-[2px] bg-[var(--accent)]" style={{ width: `${(c.minutes / maxCat) * 100}%` }} />
              <span className="data text-right text-ink">{hrs(c.minutes)}</span>
            </div>
          ))}
        </Panel>
        <Panel title="Strongest area & bottleneck">
          <div className="text-[12.5px] text-ink/85"><span className="text-faint">Strongest:</span> {d.strongest ?? 'not enough data'}</div>
          <div className="mt-1 text-[12.5px] text-ink/85"><span className="text-faint">Biggest bottleneck:</span> {d.bottleneck ?? 'none identified'}</div>
          {d.achievements.length > 0 && <div className="mt-2 text-[12px] text-muted">Achievements: {d.achievements.join('; ')}</div>}
        </Panel>
        <Panel title="Recommended priorities">
          {d.priorities.length ? <ol className="list-decimal pl-4 text-[12.5px] text-ink/85">{d.priorities.map((p, i) => <li key={i}>{p}</li>)}</ol> : <div className="text-[12px] text-faint">None.</div>}
        </Panel>
        {(d.activities ?? []).map((a) => (
          <Panel key={a.name} title={a.name}>
            <ul className="space-y-0.5 text-[12.5px] text-ink/85">{a.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          </Panel>
        ))}
      </div>
      <div className="flex items-center gap-2 text-[12px] text-muted">
        {r.notionUrl ? (
          <button className="underline decoration-dotted hover:text-accent" onClick={() => void call('app.openExternal', r.notionUrl!)}>Open in Notion</button>
        ) : (
          <>
            <span>Copy to Notion (one-way):</span>
            <input className="hud-input !w-72 !py-1 !text-[12px]" value={notionPage} placeholder="Parent Notion page link or ID" onChange={(e) => setNotionPage(e.target.value)} />
            <button className="hud-btn !text-[11px]" disabled={!notionPage.trim()} onClick={() => void act(call('performance.exportReport', r.id, notionPage.trim()), 'Copied to Notion.')}>Copy</button>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- timeline

function TimelineTab() {
  const tick = usePerf()
  const [list, setList] = useState<GoalView[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [range, setRange] = useState<'week' | 'month' | 'quarter' | 'year'>('month')
  const [cat, setCat] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    void call('performance.views').then(setList, () => undefined)
    void call('performance.habits').then((h) => setHabits(h.map((x) => x.habit)), () => undefined)
  }, [tick])
  const days = { week: 7, month: 31, quarter: 92, year: 366 }[range]
  const start = useMemo(() => {
    const t = new Date()
    return new Date(t.getFullYear(), t.getMonth(), t.getDate() - Math.round(days * 0.15))
  }, [range])
  const end = new Date(start.getTime() + days * 86400000)
  const x = (iso: string) => ((new Date(`${iso.slice(0, 10)}T12:00:00`).getTime() - start.getTime()) / (end.getTime() - start.getTime())) * 100
  const today = x(new Date().toISOString())
  const goals = list.filter((g) => (!cat || g.category === cat) && (!status || g.status === status) && g.status !== 'archived')
  const ticks = Array.from({ length: range === 'week' ? 7 : range === 'month' ? 5 : range === 'quarter' ? 13 : 12 }, (_, i) => new Date(start.getTime() + ((i + 0.5) * (end.getTime() - start.getTime())) / (range === 'week' ? 7 : range === 'month' ? 5 : range === 'quarter' ? 13 : 12)))
  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="font-display flex-1 text-[13px] tracking-[0.24em] text-accent uppercase">Timeline</h2>
        {(['week', 'month', 'quarter', 'year'] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={`arc-chip !cursor-pointer ${range === r ? 'on' : ''}`}>{r === 'week' ? 'Week' : r === 'month' ? 'Month' : r === 'quarter' ? 'Quarter' : 'Year'}</button>)}
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{[...new Set(list.map((g) => g.category).filter(Boolean))].map((c) => <option key={c!}>{c}</option>)}</select>
        <select className="hud-input !w-auto !py-1 !text-[12px]" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <div className="rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] p-3">
        <div className="relative mb-2 ml-[220px] h-5 text-[10px] text-faint">
          {ticks.map((t, i) => <span key={i} className="absolute -translate-x-1/2" style={{ left: `${x(t.toISOString())}%` }}>{t.toLocaleDateString(undefined, range === 'year' ? { month: 'short' } : { month: 'short', day: 'numeric' })}</span>)}
        </div>
        {!goals.length && <div className="py-6 text-center text-[12.5px] text-faint">No goals in this view.</div>}
        {goals.map((g) => {
          const s = g.startDate ?? g.createdAt.slice(0, 10)
          const e = g.targetDate ?? g.forecast.projected ?? null
          const a = Math.max(0, x(s))
          const b = e ? Math.min(100, x(e)) : 100
          const late = g.risk.level === 'overdue' || g.risk.level === 'at_risk'
          return (
            <div key={g.id} className="relative flex h-9 items-center border-t border-white/[0.04]">
              <div className="w-[220px] shrink-0 truncate pr-2 text-[12.5px] text-ink/90" title={g.name}>{g.name}<span className="ml-1 text-[10px] text-faint">{g.kind === 'long' ? 'LT' : 'ST'}</span></div>
              <div className="relative h-full flex-1">
                {b > 0 && a < 100 && (
                  <div className={`absolute top-1/2 h-3 -translate-y-1/2 overflow-hidden rounded-[2px] border ${late ? 'border-crimson/60' : 'border-[rgba(var(--accent-rgb),0.5)]'} bg-white/[0.04]`} style={{ left: `${a}%`, width: `${Math.max(0.5, b - a)}%` }} title={`${g.name}: ${Math.round(g.progress)}% · ${s} → ${e ?? 'no target'}`}>
                    <div className={`h-full ${late ? 'bg-crimson/50' : 'bg-[rgba(var(--accent-rgb),0.45)]'}`} style={{ width: `${g.progress}%` }} />
                  </div>
                )}
                {g.milestones.filter((m) => m.deadline).map((m) => {
                  const p = x(m.deadline!)
                  if (p < 0 || p > 100) return null
                  const od = m.status !== 'completed' && m.deadline! < new Date().toISOString().slice(0, 10)
                  return <span key={m.id} className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${m.status === 'completed' ? 'border-ok bg-ok' : od ? 'border-crimson bg-crimson' : 'border-ink bg-[#0b1520]'}`} style={{ left: `${p}%` }} title={`${m.name} · ${m.deadline}${od ? ' · overdue' : ''}`} />
                })}
                {g.tasks.filter((t) => t.dueAt && !t.completedAt).map((t) => {
                  const p = x(t.dueAt!)
                  if (p < 0 || p > 100) return null
                  return <span key={t.id} className="absolute bottom-0.5 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-muted" style={{ left: `${p}%` }} title={`${t.title} · due ${t.dueAt!.slice(0, 10)}`} />
                })}
              </div>
            </div>
          )
        })}
        {habits.filter((h) => !h.archivedAt).map((h) => (
          <div key={h.id} className="relative flex h-6 items-center border-t border-white/[0.04]">
            <div className="w-[220px] shrink-0 truncate pr-2 text-[11.5px] text-muted"><Repeat size={10} className="mr-1 inline" />{h.name}</div>
            <div className="relative h-full flex-1">
              <div className="absolute top-1/2 h-px w-full bg-white/10" style={{ left: `${Math.max(0, x(h.startDate))}%`, width: `${100 - Math.max(0, x(h.startDate))}%` }} />
              <span className="absolute top-0 text-[10px] text-faint" style={{ left: `${Math.max(0, x(h.startDate))}%` }}>{h.frequency === 'daily' ? 'daily' : h.frequency === 'weekly' ? `${h.target}×/week` : 'set days'}{h.pausedAt ? ' · paused' : ''}</span>
            </div>
          </div>
        ))}
        <div className="pointer-events-none relative ml-[220px] h-0">
          <div className="absolute -top-[9999px] bottom-0 w-px bg-[var(--accent)]" style={{ left: `${today}%` }} />
        </div>
        <div className="mt-2 ml-[220px] flex gap-4 text-[10.5px] text-faint">
          <span>▬ goal span (fill = progress)</span><span>◆ milestone</span><span>• task due</span><span className="text-crimson">red = overdue / at risk</span>
        </div>
      </div>
    </div>
  )
}

/** Inline effort estimate (minutes). Changing it records a revision; the original is kept. */
function EstEdit({ value, original, onSave }: { value: number | null; original?: number | null; onSave: (v: number | null) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(value ? String(value) : '')
  useEffect(() => setV(value ? String(value) : ''), [value])
  if (!editing)
    return (
      <button className={`text-[10.5px] ${value ? 'text-faint hover:text-accent' : 'text-faint/60 hover:text-accent'}`} title={original && original !== value ? `Original estimate ${original} min (kept in history)` : 'Effort estimate — used for forecasts'} onClick={(e) => (e.stopPropagation(), setEditing(true))}>
        {value ? `est ${value}m${original && original !== value ? '*' : ''}` : '+ est'}
      </button>
    )
  const save = () => {
    setEditing(false)
    const n = v.trim() ? Math.round(Number(v)) : null
    if (n === value || (n !== null && !(n > 0))) return
    void act(onSave(n), 'Estimate saved (the original is kept).')
  }
  return <input autoFocus type="number" min={1} className="hud-input !w-16 !px-1 !py-0 !text-[11px]" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && setEditing(false))} aria-label="Estimate in minutes" />
}

/** The forecast area on the main dashboard: on time vs late, the next deadlines at risk, workload. */
function ForecastSummary({ fc }: { fc: ServedForecast }) {
  const live = fc.goals.filter((g) => g.method !== 'done' && g.method !== 'paused')
  if (!live.length) return null
  const late = live.filter((g) => g.status === 'behind')
  const onTime = live.filter((g) => g.status === 'ahead' || g.status === 'on_track')
  const open = (focus: string) => useStore.setState({ performanceFocus: focus })
  return (
    <Panel title="Forecast · calculated estimates" right={<button className="text-[11px] text-accent hover:underline" onClick={() => open('forecast')}>Forecasts & what-if →</button>}>
      <div className="grid gap-3 lg:grid-cols-[auto_1fr_auto]">
        <div className="flex gap-4">
          <div><div className="data text-[20px] text-ok">{onTime.length}</div><div className="text-[10px] tracking-[0.1em] text-faint uppercase">on time</div></div>
          <div><div className={`data text-[20px] ${late.length ? 'text-crimson' : 'text-ink'}`}>{late.length}</div><div className="text-[10px] tracking-[0.1em] text-faint uppercase">predicted late</div></div>
          <div><div className={`data text-[20px] ${fc.workload.overloaded ? 'text-crimson' : 'text-ink'}`}>{fc.workload.requiredH}/{fc.workload.capacityH}h</div><div className="text-[10px] tracking-[0.1em] text-faint uppercase">needed / available this week</div></div>
        </div>
        <div className="min-w-0 space-y-0.5 text-[12px]">
          {live.slice(0, 5).map((g) => (
            <button key={g.goalId} className="flex w-full items-center gap-2 text-left hover:text-accent" onClick={() => open(`forecast:${g.goalId}`)}>
              <span className="flex-1 truncate text-ink/90">{g.name}</span>
              <span className="text-faint">{g.predicted ? `→ ${fmtD(g.predicted)}` : 'no forecast'}</span>
              {g.probability !== null && <span className="data text-muted">{Math.round(g.probability * 100)}%</span>}
              <StatusChip s={g.status} />
            </button>
          ))}
        </div>
        {fc.dataQuality.length > 0 && <div className="max-w-[260px] text-[11px] text-amber/90" title={fc.dataQuality.join(' ')}>{fc.dataQuality.length} data limit(s) — see Forecasts.</div>}
      </div>
    </Panel>
  )
}
