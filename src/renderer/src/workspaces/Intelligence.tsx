import { UsageWidget } from '../devusage/DevAnalytics'
// Intelligence: what JARVIS is doing on its own. Engine status and autonomy controls, the Task Center
// (every job by state, with approve / run / retry / cancel), each job's history, and the activity timeline.
import { useEffect, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import { AlarmClock, Bot, Clapperboard, CheckCircle2, Code2, Radar, Workflow, CircleSlash, Clock, Hourglass, Loader2, Pause, Play, RefreshCw, ShieldCheck, Sunrise, XCircle, Dna, Network , Users , CandlestickChart , Trophy } from 'lucide-react'
import { describeRule, type Job, type JobEvent, type JobStatus } from '@shared/jobs'
import { call, errText } from '../lib/rpc'
import { toast, updateSettings, useStore } from '../state/store'
import { WsHeader } from '../components/WsHeader'

const GROUPS: { title: string; statuses: JobStatus[] }[] = [
  { title: 'Waiting for you', statuses: ['awaiting_approval'] },
  { title: 'Running', statuses: ['running', 'queued'] },
  { title: 'Waiting for the Mac or a service', statuses: ['waiting_mac', 'waiting_external'] },
  { title: 'Upcoming', statuses: ['scheduled', 'planned', 'created'] },
  { title: 'Failed', statuses: ['failed'] },
  { title: 'Completed', statuses: ['completed', 'cancelled'] }
]
const LEVELS = [
  { level: 1, label: 'Observe', hint: 'Background jobs only read: research, your calendar, tasks and notes. They change nothing.' },
  { level: 2, label: 'Recommend', hint: 'Also drafts: may create notes and add tasks or memories for you to review.' },
  { level: 3, label: 'Approved execution', hint: 'Also updates JARVIS’s own records (tasks, notes, projects) and does approved research workflows.' },
  { level: 4, label: 'Advanced workflows', hint: 'Also schedules follow-up jobs itself, within the daily limit. Sending, deleting and operating the computer always need you.' }
] as const
const KIND_ICON: Record<Job['kind'], ReactNode> = { agent: <Bot size={14} />, reminder: <AlarmClock size={14} />, briefing: <Sunrise size={14} />, system: <RefreshCw size={14} />, studio: <Clapperboard size={14} />, engineering: <Code2 size={14} />, discovery: <Radar size={14} />, workflow: <Workflow size={14} />, improvement: <Dna size={14} />, knowledge: <Network size={14} />, mission: <Users size={14} />, trading: <CandlestickChart size={14} />, hockey: <Trophy size={14} /> }
const statusIcon = (s: JobStatus) =>
  s === 'completed' ? <CheckCircle2 size={13} className="text-ok" /> : s === 'failed' ? <XCircle size={13} className="text-crimson" /> : s === 'cancelled' ? <CircleSlash size={13} className="text-faint" /> : s === 'running' || s === 'queued' ? <Loader2 size={13} className="animate-spin text-accent" /> : s === 'awaiting_approval' ? <ShieldCheck size={13} className="text-amber" /> : s.startsWith('waiting') ? <Hourglass size={13} className="text-amber" /> : <Clock size={13} className="text-muted" />
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

export function Intelligence() {
  const settings = useStore((s) => s.settings)
  const [jobs, setJobs] = useState<Job[]>([])
  const [status, setStatus] = useState<{ running: number; paused: boolean; agentRunsToday: number; breakers: { kind: string; openUntil: string }[] } | null>(null)
  const [timeline, setTimeline] = useState<(JobEvent & { title: string; kind: string })[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [tab, setTab] = useState<'tasks' | 'timeline'>('tasks')
  const refresh = () => {
    void call('jobs.list').then(setJobs, () => undefined)
    void call('jobs.status').then(setStatus, () => undefined)
    void call('jobs.timeline', 150).then(setTimeline, () => undefined)
  }
  useEffect(() => {
    refresh()
    const off = window.jarvis.on((e) => e.type === 'jobs-changed' && refresh())
    const t = setInterval(refresh, 15_000)
    return () => (off(), clearInterval(t))
  }, [])
  if (!settings) return null
  const a = settings.autonomy
  const setA = (patch: Partial<typeof a>) => updateSettings({ autonomy: { ...a, ...patch } })
  const act = (f: () => Promise<unknown>) => f().then(refresh, (e) => toast(errText(e), 'error'))

  return (
    <>
      <WsHeader
        title="Intelligence"
        sub="Everything JARVIS does on its own: scheduled work, background research, reminders and the morning briefing. Each job’s state is stored, so nothing is lost if JARVIS restarts."
        right={
          <button className={`hud-btn flex items-center gap-1.5 ${a.paused ? 'primary' : ''}`} onClick={() => void setA({ paused: !a.paused })}>
            {a.paused ? <Play size={12} /> : <Pause size={12} />} {a.paused ? 'Resume background work' : 'Pause background work'}
          </button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <UsageWidget />
        <div className="grid gap-3 lg:grid-cols-3">
          <Card title="Engine">
            <Row k="Status" v={a.paused ? <span className="text-amber">Paused</span> : status?.running ? `${status.running} running` : 'Idle, watching the schedule'} />
            <Row k="Runs on" v="This Mac (cloud runtime: not deployed yet)" />
            <Row k="AI jobs today" v={`${status?.agentRunsToday ?? 0} of ${a.dailyAgentRuns}`} />
            {status?.breakers.map((b) => <Row key={b.kind} k="Cooling down" v={<span className="text-amber">{b.kind} jobs until {new Date(b.openUntil).toLocaleTimeString()} after repeated failures</span>} />)}
          </Card>
          <Card title="Autonomy">
            <div className="flex flex-wrap gap-1">
              {LEVELS.map((l) => (
                <button key={l.level} className={`hud-btn !px-2 text-[11px] ${a.level === l.level ? 'primary' : ''}`} onClick={() => void setA({ level: l.level })}>
                  {l.level}. {l.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12.5px] text-muted">{LEVELS[a.level - 1].hint}</p>
          </Card>
          <Card title="Limits">
            <label className="flex items-center justify-between gap-2 text-[13px]">
              AI jobs per day
              <input type="number" min={0} max={200} className="hud-input !w-20 !py-1" defaultValue={a.dailyAgentRuns} onBlur={(e) => void setA({ dailyAgentRuns: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })} />
            </label>
            <label className="mt-1.5 flex items-center justify-between gap-2 text-[13px]">
              At the same time
              <input type="number" min={1} max={5} className="hud-input !w-20 !py-1" defaultValue={a.concurrency} onBlur={(e) => void setA({ concurrency: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} />
            </label>
            <p className="mt-2 text-[12px] text-faint">Each job: up to 3 attempts with growing delays, 10-minute limit; a kind of job that keeps failing pauses for 30 minutes.</p>
          </Card>
        </div>

        <nav className="mt-5 mb-2 flex gap-1">
          {(['tasks', 'timeline'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.16em] uppercase ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t === 'tasks' ? 'Task Center' : 'Activity timeline'}
            </button>
          ))}
          <button className="ml-auto text-muted hover:text-accent" onClick={refresh} title="Refresh">
            <RefreshCw size={13} />
          </button>
        </nav>

        {tab === 'tasks' && (
          <>
            {!jobs.length && <p className="text-[13.5px] text-muted">No jobs yet. Ask JARVIS, for example: “Research the market for my app overnight and have a report ready by morning”, or “Every Monday at 8, review my projects and tell me what’s slipping”.</p>}
            {GROUPS.map((g) => {
              const list = jobs.filter((j) => g.statuses.includes(j.status))
              if (!list.length) return null
              return (
                <section key={g.title} className="mb-4">
                  <div className="hud-label mb-1.5">
                    {g.title} · {list.length}
                  </div>
                  {list.slice(0, g.title === 'Completed' ? 25 : 100).map((j) => (
                    <JobRow key={j.id} j={j} open={open === j.id} onToggle={() => setOpen(open === j.id ? null : j.id)} act={act} />
                  ))}
                </section>
              )
            })}
          </>
        )}

        {tab === 'timeline' && (
          <div className="space-y-1">
            {!timeline.length && <p className="text-[13.5px] text-muted">Nothing has happened yet.</p>}
            {timeline.map((e) => (
              <div key={e.id} className="flex gap-3 text-[13px]">
                <span className="data w-36 shrink-0 text-[11.5px] text-faint">{when(e.at)}</span>
                <span className="mt-0.5 shrink-0">{e.status === 'note' ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-white/30" /> : statusIcon(e.status as JobStatus)}</span>
                <span className="min-w-0">
                  <span className="text-ink">{e.title}</span> <span className="text-muted">— {e.message.slice(0, 240)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

function JobRow({ j, open, onToggle, act }: { j: Job; open: boolean; onToggle: () => void; act: (f: () => Promise<unknown>) => void }) {
  const [events, setEvents] = useState<JobEvent[]>([])
  useEffect(() => {
    if (open) void call('jobs.get', j.id).then((r) => setEvents(r.events), () => undefined)
  }, [open, j.updatedAt])
  const finished = ['completed', 'failed', 'cancelled'].includes(j.status)
  return (
    <div className="mb-1 rounded-sm border border-white/5 bg-white/[0.02]">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <span className="text-accent">{KIND_ICON[j.kind]}</span>
        <button className="min-w-0 flex-1 truncate text-left text-[13.5px] hover:text-accent" onClick={onToggle}>
          {j.title}
          <span className="ml-2 text-[12px] text-faint">
            {describeRule(j.recur)}
            {!finished && j.runAt ? ` · ${j.status === 'scheduled' ? 'next' : 'due'} ${when(j.runAt)}` : ''}
            {finished && j.completedAt ? ` · ${when(j.completedAt)}` : ''}
          </span>
        </button>
        <span className="flex items-center gap-1 text-[11.5px] text-muted">
          {statusIcon(j.status)} {j.status.replace('_', ' ')}
        </span>
        {j.status === 'awaiting_approval' && (
          <button className="hud-btn primary !px-2 !py-0.5 text-[11px]" onClick={() => act(() => call('jobs.approve', j.id))}>
            Approve
          </button>
        )}
        {(j.status === 'scheduled' || j.status === 'failed') && (
          <button className="hud-btn !px-2 !py-0.5 text-[11px]" onClick={() => act(() => call('jobs.runNow', j.id))}>
            {j.status === 'failed' ? 'Retry' : 'Run now'}
          </button>
        )}
        {!finished && (
          <button className="text-[11.5px] text-muted hover:text-crimson" onClick={() => confirm(`Cancel “${j.title}”?`) && act(() => call('jobs.cancel', j.id))}>
            Cancel
          </button>
        )}
      </div>
      {open && (
        <div className="border-t border-white/5 px-3 py-2 text-[13px]">
          {j.objective && <p className="text-muted">{j.objective}</p>}
          {j.lastError && <p className="mt-1 text-crimson">Last error: {j.lastError}</p>}
          {j.result && (
            <div className="mt-2">
              <div className="hud-label mb-1">Result {j.verified === true ? '· verified' : j.verified === false ? '· check failed' : j.kind === 'agent' ? '· written by JARVIS (not machine-verified)' : ''}</div>
              <div className="max-h-72 overflow-y-auto text-[13px] leading-relaxed scroll-thin">
                <ReactMarkdown>{j.result}</ReactMarkdown>
              </div>
            </div>
          )}
          <div className="hud-label mt-2 mb-1">History</div>
          {events.map((e) => (
            <div key={e.id} className="flex gap-2 text-[12px]">
              <span className="data w-32 shrink-0 text-faint">{when(e.at)}</span>
              <span className="text-muted">{e.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-sm border border-white/8 bg-white/[0.02] p-3.5">
      <h3 className="mb-2 font-display text-[11px] tracking-[0.18em] text-accent uppercase">{title}</h3>
      <div className="space-y-1 text-[13.5px]">{children}</div>
    </section>
  )
}
const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex gap-3">
    <span className="w-28 shrink-0 text-muted">{k}</span>
    <span className="min-w-0 flex-1">{v}</span>
  </div>
)
