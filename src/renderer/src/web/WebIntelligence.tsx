// WEB INTELLIGENCE: JARVIS's own browser, research, monitoring and task history in one workspace.
// Operator is a three-panel layout — sessions, tasks, tabs and monitors on the left; the live page in
// the centre; the current objective, timeline, extracted information, approvals and controls on the
// right — with collapsible, resizable side panels. Everything shown comes from the live operator.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Activity, AlertTriangle, BookOpen, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleDot, Eye, ExternalLink, FileSearch, Globe, Hand, History, Layers, Loader2, Pause, Play, Plus, Radar, RefreshCw, Save, ShieldAlert, Square, Trash2, XCircle } from 'lucide-react'
import type { WebMonitor, WebMonitorChange, WebSession, WebState, WebTask, WebTaskEvent, WebTaskStatus } from '@shared/web/types'
import type { BrowserMode, Report } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { toast, updateSettings, useStore } from '../state/store'
import { LiveBrowser } from './LiveBrowser'
import { Browser as SafariDashboard } from '../workspaces/Browser'

type Tab = 'operator' | 'research' | 'monitoring' | 'activity' | 'sessions' | 'safari'
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'operator', label: 'Browser Operator', icon: <Globe size={13} /> },
  { id: 'research', label: 'Research', icon: <FileSearch size={13} /> },
  { id: 'monitoring', label: 'Monitoring', icon: <Radar size={13} /> },
  { id: 'activity', label: 'Activity', icon: <Activity size={13} /> },
  { id: 'sessions', label: 'Sessions', icon: <Layers size={13} /> },
  { id: 'safari', label: 'Your Safari', icon: <Eye size={13} /> }
]

const STATUS_STYLE: Record<WebTaskStatus, string> = {
  initializing: 'text-muted',
  navigating: 'text-accent',
  observing: 'text-accent',
  analyzing: 'text-accent',
  executing: 'text-accent',
  waiting: 'text-amber',
  requires_approval: 'text-amber',
  paused: 'text-amber',
  completed: 'text-green-400',
  failed: 'text-red-400',
  cancelled: 'text-muted'
}
const LABEL: Record<WebTaskStatus, string> = { initializing: 'Initializing', navigating: 'Navigating', observing: 'Observing', analyzing: 'Analyzing', executing: 'Executing', waiting: 'Waiting', requires_approval: 'Requires approval', paused: 'Paused', completed: 'Completed', failed: 'Failed', cancelled: 'Stopped' }
const ACTIVE: WebTaskStatus[] = ['initializing', 'navigating', 'observing', 'analyzing', 'executing', 'waiting', 'requires_approval', 'paused']
const MODES: { id: BrowserMode; label: string; hint: string }[] = [
  { id: 'observe', label: 'Observe only', hint: 'JARVIS reads pages but never clicks, types or navigates.' },
  { id: 'ask', label: 'Ask every time', hint: 'Every browser action asks you first.' },
  { id: 'routine', label: 'Routine', hint: 'Browsing, reading, searching and ordinary clicks run; form submissions and downloads ask.' },
  { id: 'autonomous', label: 'Autonomous', hint: 'Runs multi-step tasks on its own, except the always-ask actions.' }
]

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return u
  }
}

function useWebState(): [WebState | null, () => void] {
  const [st, setSt] = useState<WebState | null>(null)
  const tick = useStore((s) => s.webTick)
  const refresh = () => void call('web.state').then(setSt, () => undefined)
  useEffect(refresh, [tick])
  useEffect(() => {
    const t = setInterval(refresh, 4000)
    return () => clearInterval(t)
  }, [])
  return [st, refresh]
}

export function WebIntelligence() {
  const web = window.jarvis.platform === 'web'
  const focus = useStore((s) => s.webFocus)
  const [tab, setTab] = useState<Tab>((focus as Tab) || 'operator')
  useEffect(() => {
    if (focus) setTab(focus as Tab)
  }, [focus])
  const [st, refresh] = useWebState()
  if (web) return <p className="p-6 text-[14px] text-muted">Web Intelligence’s browser runs in the JARVIS Mac app.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.1)] px-3 py-2">
        <nav className="flex flex-wrap items-center gap-1" aria-label="Web Intelligence">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-sm px-2 py-1 font-display text-[10.5px] tracking-[0.12em] uppercase ${tab === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t.icon} {t.label}
              {t.id === 'monitoring' && !!st?.unreadChanges && <span className="ml-0.5 text-amber">{st.unreadChanges}</span>}
            </button>
          ))}
        </nav>
        <NewTask onStarted={refresh} />
      </div>
      {!st ? (
        <Loader2 className="m-6 animate-spin text-accent" />
      ) : tab === 'operator' ? (
        <Operator st={st} refresh={refresh} />
      ) : tab === 'research' ? (
        <ResearchView st={st} />
      ) : tab === 'monitoring' ? (
        <MonitoringView st={st} refresh={refresh} />
      ) : tab === 'activity' ? (
        <ActivityView st={st} />
      ) : tab === 'sessions' ? (
        <SessionsView st={st} refresh={refresh} openOperator={() => setTab('operator')} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          <SafariDashboard />
        </div>
      )}
    </div>
  )
}

function NewTask({ onStarted }: { onStarted: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (text.trim().length < 3) return
    setBusy(true)
    try {
      const r = await call('web.run', text.trim(), null)
      toast(`Started: ${r.plan.length} steps planned`, 'info')
      setText('')
      useStore.setState({ webFocus: 'operator', webTask: r.task.id })
      onStarted()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="ml-auto flex min-w-[280px] flex-1 items-center gap-1.5 md:max-w-[560px]"
      onSubmit={(e) => {
        e.preventDefault()
        void run()
      }}
    >
      <input className="hud-input min-w-0 flex-1 !py-1.5 text-[12.5px]" placeholder="Tell JARVIS what to do on the web — e.g. “find where Wikipedia discusses the Apollo 11 landing”" value={text} onChange={(e) => setText(e.target.value)} aria-label="Web objective" />
      <button className="hud-btn primary flex items-center gap-1" disabled={busy || text.trim().length < 3}>
        {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} Run
      </button>
    </form>
  )
}

// ================================ OPERATOR ================================

function Operator({ st, refresh }: { st: WebState; refresh: () => void }) {
  const [left, setLeft] = useState(250)
  const [right, setRight] = useState(340)
  const [showLeft, setShowLeft] = useState(true)
  const [showRight, setShowRight] = useState(true)
  const selTask = useStore((s) => s.webTask)
  const session = st.sessions.find((s) => s.id === st.focus) ?? st.sessions.find((s) => s.open) ?? null
  const task = st.tasks.find((t) => t.id === selTask) ?? (session ? st.tasks.find((t) => t.sessionId === session.id) : null) ?? st.tasks[0] ?? null
  const drag = (side: 'l' | 'r') => (e: React.MouseEvent) => {
    const x0 = e.clientX
    const w0 = side === 'l' ? left : right
    const move = (ev: MouseEvent) => (side === 'l' ? setLeft(Math.max(180, Math.min(420, w0 + ev.clientX - x0))) : setRight(Math.max(260, Math.min(560, w0 - (ev.clientX - x0)))))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div className="flex min-h-0 flex-1">
      {showLeft ? (
        <>
          <aside style={{ width: left }} className="flex min-h-0 shrink-0 flex-col overflow-y-auto border-r border-[rgba(var(--accent-rgb),0.1)] scroll-thin">
            <LeftPanel st={st} session={session} task={task} collapse={() => setShowLeft(false)} refresh={refresh} />
          </aside>
          <div className="w-1 shrink-0 cursor-col-resize hover:bg-accent-soft" onMouseDown={drag('l')} role="separator" aria-label="Resize left panel" />
        </>
      ) : (
        <button className="shrink-0 border-r border-[rgba(var(--accent-rgb),0.1)] px-1 text-muted hover:text-accent" onClick={() => setShowLeft(true)} aria-label="Show sessions panel">
          <ChevronRight size={14} />
        </button>
      )}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Controls session={session} task={task} st={st} refresh={refresh} />
        <div className="min-h-0 flex-1">
          <LiveBrowser session={session} />
        </div>
      </section>
      {showRight ? (
        <>
          <div className="w-1 shrink-0 cursor-col-resize hover:bg-accent-soft" onMouseDown={drag('r')} role="separator" aria-label="Resize right panel" />
          <aside style={{ width: right }} className="flex min-h-0 shrink-0 flex-col border-l border-[rgba(var(--accent-rgb),0.1)]">
            <RightPanel task={task} collapse={() => setShowRight(false)} />
          </aside>
        </>
      ) : (
        <button className="shrink-0 border-l border-[rgba(var(--accent-rgb),0.1)] px-1 text-muted hover:text-accent" onClick={() => setShowRight(true)} aria-label="Show activity panel">
          <ChevronLeft size={14} />
        </button>
      )}
    </div>
  )
}

const H = (p: { children: ReactNode; right?: ReactNode }) => (
  <div className="flex items-center gap-2 px-3 pt-3 pb-1.5">
    <span className="font-display text-[9.5px] tracking-[0.2em] text-faint uppercase">{p.children}</span>
    <span className="ml-auto">{p.right}</span>
  </div>
)

function LeftPanel({ st, session, task, collapse, refresh }: { st: WebState; session: WebSession | null; task: WebTask | null; collapse: () => void; refresh: () => void }) {
  const open = st.sessions.filter((s) => s.open)
  const recentTasks = st.tasks.slice(0, 12)
  return (
    <>
      <H
        right={
          <span className="flex items-center gap-1">
            <button className="text-muted hover:text-accent" title="New session" onClick={() => void call('web.createSession', 'Browser').then((s) => call('web.focus', s.id)).then(refresh, (e) => toast(errText(e), 'error'))}>
              <Plus size={13} />
            </button>
            <button className="text-muted hover:text-accent" onClick={collapse} aria-label="Hide panel">
              <ChevronLeft size={13} />
            </button>
          </span>
        }
      >
        Active sessions
      </H>
      <div className="px-2">
        {open.length ? (
          open.map((s) => (
            <button key={s.id} onClick={() => void call('web.focus', s.id).then(refresh)} className={`mb-0.5 flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12.5px] ${session?.id === s.id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
              <CircleDot size={10} className={s.controller === 'user' ? 'text-amber' : s.paused ? 'text-amber' : 'text-green-400'} />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="text-[10.5px] text-faint">{s.tabs.length} tab{s.tabs.length === 1 ? '' : 's'}</span>
            </button>
          ))
        ) : (
          <p className="px-2 py-1 text-[12px] text-faint">None open.</p>
        )}
      </div>
      {session && session.tabs.length > 0 && (
        <>
          <H>Tabs — {session.name}</H>
          <div className="px-2">
            {session.tabs.map((t) => (
              <button key={t.id} onClick={() => void call('web.tab', session.id, 'switch', t.id)} className={`mb-0.5 block w-full truncate rounded-sm px-2 py-1 text-left text-[12px] ${t.active ? 'text-accent' : 'text-muted hover:text-ink'}`} title={t.url}>
                {t.crashed ? '⚠ ' : ''}
                {t.title || host(t.url)}
              </button>
            ))}
          </div>
        </>
      )}
      <H>Tasks</H>
      <div className="px-2">
        {recentTasks.length ? (
          recentTasks.map((t) => (
            <button key={t.id} onClick={() => useStore.setState({ webTask: t.id })} className={`mb-0.5 block w-full rounded-sm px-2 py-1.5 text-left ${task?.id === t.id ? 'bg-white/5' : 'hover:bg-white/5'}`}>
              <div className="line-clamp-2 text-[12px] text-ink/90">{t.objective}</div>
              <div className={`mt-0.5 text-[10.5px] ${STATUS_STYLE[t.status]}`}>
                {LABEL[t.status]}
                {ACTIVE.includes(t.status) && t.current ? ` · ${t.current}` : ''}
              </div>
            </button>
          ))
        ) : (
          <p className="px-2 py-1 text-[12px] text-faint">No tasks yet.</p>
        )}
      </div>
      <H>Monitoring</H>
      <div className="px-2 pb-3">
        {st.monitors.length ? (
          st.monitors.slice(0, 8).map((m) => (
            <div key={m.id} className="mb-0.5 flex items-center gap-2 px-2 py-1 text-[12px]">
              <Radar size={11} className={m.lastError ? 'text-red-400' : m.active ? 'text-accent' : 'text-faint'} />
              <span className="min-w-0 flex-1 truncate text-muted" title={m.url}>
                {m.label}
              </span>
              {m.changes > 0 && <span className="text-[10.5px] text-amber">{m.changes}</span>}
            </div>
          ))
        ) : (
          <p className="px-2 py-1 text-[12px] text-faint">No pages monitored.</p>
        )}
      </div>
    </>
  )
}

function Controls({ session, task, st, refresh }: { session: WebSession | null; task: WebTask | null; st: WebState; refresh: () => void }) {
  const running = task && ACTIVE.includes(task.status) && task.sessionId === session?.id
  const act = (p: Promise<unknown>) => void p.then(refresh, (e) => toast(errText(e), 'error'))
  const mode = MODES.find((m) => m.id === st.mode)
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[rgba(var(--accent-rgb),0.1)] px-2 py-1.5 text-[11.5px]">
      {session ? (
        <>
          <span className="mr-1 max-w-[180px] truncate font-display text-[10.5px] tracking-[0.12em] text-accent uppercase">{session.name}</span>
          {session.paused ? (
            <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.pause', session.id, false))}>
              <Play size={11} /> Resume
            </button>
          ) : (
            <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.pause', session.id, true))} disabled={!session.open}>
              <Pause size={11} /> Pause
            </button>
          )}
          <button className="hud-btn danger flex items-center gap-1 !py-0.5" onClick={() => task && act(call('web.stop', task.id))} disabled={!running}>
            <Square size={10} /> Stop
          </button>
          {session.controller === 'user' ? (
            <button className="hud-btn primary flex items-center gap-1 !py-0.5" onClick={() => act(call('web.control', session.id, 'jarvis'))}>
              <RefreshCw size={11} /> Return control to JARVIS
            </button>
          ) : (
            <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.control', session.id, 'user'))} disabled={!session.open}>
              <Hand size={11} /> Take control
            </button>
          )}
          <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.restart', session.id))} title="Reopen this session’s tabs">
            <RotateIcon /> Restart
          </button>
          <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.popOut', session.id))} disabled={!session.open} title="Open the live browser in its own window">
            <ExternalLink size={11} /> Separate window
          </button>
          <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => act(call('web.closeSession', session.id))} disabled={!session.open}>
            <XCircle size={11} /> Close session
          </button>
        </>
      ) : (
        <span className="text-faint">No session selected.</span>
      )}
      <label className="ml-auto flex items-center gap-1.5 text-muted" title={mode?.hint}>
        <ShieldAlert size={12} />
        <select className="hud-input !py-0.5 text-[11.5px]" value={st.mode} onChange={(e) => void updateSettings({ browser: { mode: e.target.value as BrowserMode, browser: 'safari' } }).then(refresh)} aria-label="Automation level">
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <button className="hud-btn danger !py-0.5" onClick={() => act(call('web.stopAll'))} title="Stop every running web task now">
        Stop all
      </button>
    </div>
  )
}

const RotateIcon = () => <RefreshCw size={11} />

function RightPanel({ task, collapse }: { task: WebTask | null; collapse: () => void }) {
  const approvals = useStore((s) => s.approvals).filter((a) => a.tool === 'web_operator' || a.tool.startsWith('web_'))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <H
        right={
          <button className="text-muted hover:text-accent" onClick={collapse} aria-label="Hide panel">
            <ChevronRight size={13} />
          </button>
        }
      >
        Current objective
      </H>
      {approvals.length > 0 && (
        <div className="mx-3 mb-2 space-y-2">
          {approvals.map((a) => (
            <div key={a.id} className={`rounded-sm border p-2.5 ${a.danger ? 'border-red-400/60 bg-red-500/10' : 'border-amber/50 bg-amber/10'}`}>
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                <AlertTriangle size={13} className={a.danger ? 'text-red-400' : 'text-amber'} /> {a.title}
              </div>
              <div className="mt-1 text-[12px] whitespace-pre-wrap text-muted">{a.detail}</div>
              <div className="mt-2 flex gap-1.5">
                <button className={`hud-btn ${a.danger ? 'danger' : 'primary'} !py-0.5`} onClick={() => void call('approval.respond', a.id, true)}>
                  Approve
                </button>
                <button className="hud-btn !py-0.5" onClick={() => void call('approval.respond', a.id, false)}>
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {task ? <TaskDetail task={task} /> : <p className="px-3 text-[12.5px] text-faint">Give JARVIS a web task to see its plan and live activity here.</p>}
    </div>
  )
}

function useTimeline(taskId: number | null): WebTaskEvent[] {
  const [events, setEvents] = useState<WebTaskEvent[]>([])
  useEffect(() => {
    setEvents([])
    if (!taskId) return
    let alive = true
    void call('web.events', taskId, 0).then((ev) => alive && setEvents(ev))
    const off = window.jarvis.on((e) => {
      if (e.type === 'web-event' && e.event.taskId === taskId) setEvents((xs) => (xs.some((x) => x.id === e.event.id) ? xs : [...xs, e.event]))
    })
    return () => {
      alive = false
      off()
    }
  }, [taskId])
  return events
}

function TaskDetail({ task }: { task: WebTask }) {
  const events = useTimeline(task.id)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [events.length])
  const [shot, setShot] = useState<string | null>(null)
  const exp = (target: Parameters<typeof call<'web.export'>>[2]) => void call('web.export', task.id, target).then((m) => toast(m, 'info'), (e) => toast(errText(e), 'error'))
  const d = task.data
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pb-2">
        <div className="text-[13px] leading-snug text-ink">{task.objective}</div>
        <div className={`mt-1 flex items-center gap-1.5 text-[11.5px] ${STATUS_STYLE[task.status]}`}>
          {ACTIVE.includes(task.status) && task.status !== 'paused' && task.status !== 'requires_approval' ? <Loader2 size={11} className="animate-spin" /> : task.status === 'completed' ? <CheckCircle2 size={11} /> : task.status === 'failed' ? <XCircle size={11} /> : null}
          {LABEL[task.status]}
          {task.current && ACTIVE.includes(task.status) ? ` — ${task.current}` : ''}
          <span className="ml-auto text-faint">{d.planner === 'ai' ? 'AI operator' : 'built-in skill'}</span>
        </div>
        {task.progress !== null && (
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/5">
            <div className="h-full bg-accent transition-all" style={{ width: `${Math.round((task.progress ?? 0) * 100)}%` }} />
          </div>
        )}
        {d.plan && (
          <ol className="mt-2 space-y-0.5 text-[11.5px]">
            {d.plan.map((p, i) => (
              <li key={i} className={`flex gap-1.5 ${p.done ? 'text-muted line-through decoration-white/20' : 'text-ink/85'}`}>
                <span className="w-3 shrink-0 text-faint">{p.done ? <Check size={11} className="mt-0.5 text-green-400" /> : `${i + 1}`}</span>
                {p.step}
              </li>
            ))}
          </ol>
        )}
        {d.chess && (
          <div className="mt-2 rounded-sm border border-white/10 p-2 text-[11.5px] text-muted">
            JARVIS plays {d.chess.color} · {d.chess.engine}
            <div className="data mt-1 text-ink/85">{d.chess.moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ') || '—'}</div>
            {d.chess.result && <div className="mt-1 text-accent">{d.chess.result}</div>}
          </div>
        )}
        {d.extracted && d.extracted.length > 0 && (
          <div className="mt-2 space-y-1 text-[11.5px]">
            {d.extracted.map((x, i) => (
              <div key={i} className="rounded-sm border border-white/10 p-2 text-muted">
                <span className="text-faint">{x.label}: </span>
                {x.value}
              </div>
            ))}
          </div>
        )}
        {d.sources && d.sources.length > 0 && (
          <div className="mt-2 text-[11.5px]">
            {d.sources.map((s) => (
              <div key={s.n} className="flex items-center gap-1.5 truncate" title={s.url}>
                <span className="text-faint">[{s.n}]</span>
                <span className={s.status === 'read' ? 'text-ink/85' : s.status === 'reading' ? 'text-accent' : 'text-faint line-through'}>{s.domain}</span>
                <Cred level={s.credibility} />
                {s.status === 'reading' && <Loader2 size={10} className="animate-spin text-accent" />}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="border-t border-[rgba(var(--accent-rgb),0.08)] px-3 pt-2 pb-1 font-display text-[9.5px] tracking-[0.2em] text-faint uppercase">Activity timeline</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 scroll-thin" aria-live="polite">
        {events.map((e) => (
          <div key={e.id} className="border-l border-white/10 py-1 pl-2.5 text-[11.5px]">
            <div className="flex items-center gap-1.5">
              <span className="data text-[10px] text-faint">{time(e.at)}</span>
              <span className={`text-[10px] uppercase ${STATUS_STYLE[e.status]}`}>{LABEL[e.status]}</span>
              {e.shot && (
                <button className="text-[10px] text-accent hover:underline" onClick={() => void call('web.shot', e.shot!).then((b) => setShot(b))}>
                  view
                </button>
              )}
            </div>
            <div className="text-ink/90">{e.action}</div>
            {e.detail && <div className="line-clamp-3 text-muted">{e.detail}</div>}
            {e.url && <div className="truncate text-[10.5px] text-faint">{host(e.url)}</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
      {(task.result || task.error) && (
        <div className={`max-h-40 overflow-y-auto border-t border-[rgba(var(--accent-rgb),0.08)] px-3 py-2 text-[12px] scroll-thin ${task.error ? 'text-red-300' : 'text-ink/90'}`}>
          {task.error ?? <div className="prose-hud">{(task.result ?? '').split('\n\n#')[0]}</div>}
        </div>
      )}
      {task.status === 'completed' && (
        <div className="flex flex-wrap gap-1 border-t border-[rgba(var(--accent-rgb),0.08)] px-3 py-2">
          <span className="mr-1 flex items-center gap-1 text-[11px] text-faint">
            <Save size={11} /> Send to
          </span>
          {(['memory', 'second_brain', 'research', 'documents', 'learning'] as const).map((t) => (
            <button key={t} className="hud-btn !px-1.5 !py-0.5 text-[10.5px]" onClick={() => exp(t)}>
              {t.replace('_', ' ')}
            </button>
          ))}
          {d.chess && (
            <button className="hud-btn !px-1.5 !py-0.5 text-[10.5px]" onClick={() => exp('chess_academy')}>
              chess academy
            </button>
          )}
        </div>
      )}
      {shot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-8" onClick={() => setShot(null)}>
          <img src={`data:image/jpeg;base64,${shot}`} className="max-h-full max-w-full rounded-sm border border-white/10" alt="Screenshot from the timeline" />
        </div>
      )}
    </div>
  )
}

const Cred = ({ level }: { level: string }) => <span className={`rounded-sm px-1 text-[9.5px] uppercase ${level === 'high' ? 'bg-green-500/15 text-green-400' : level === 'medium' ? 'bg-accent-soft text-accent' : level === 'low' ? 'bg-red-500/15 text-red-400' : 'bg-white/5 text-faint'}`}>{level}</span>

// ================================ RESEARCH ================================

function ResearchView({ st }: { st: WebState }) {
  const research = st.tasks.filter((t) => t.kind === 'research')
  const [sel, setSel] = useState<number | null>(research[0]?.id ?? null)
  const t = research.find((x) => x.id === sel) ?? research[0] ?? null
  const reports = useStore((s) => s.reports)
  const report: Report | undefined = t?.data.reportId ? reports.find((r) => r.id === t.data.reportId) : undefined
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-64 shrink-0 overflow-y-auto border-r border-[rgba(var(--accent-rgb),0.1)] p-2 scroll-thin">
        {research.length ? (
          research.map((r) => (
            <button key={r.id} onClick={() => setSel(r.id)} className={`mb-0.5 block w-full rounded-sm px-2 py-1.5 text-left ${t?.id === r.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
              <div className="line-clamp-2 text-[12.5px] text-ink/90">{r.objective}</div>
              <div className={`text-[10.5px] ${STATUS_STYLE[r.status]}`}>
                {LABEL[r.status]} · {(r.data.sources ?? []).filter((s) => s.status === 'read').length} sources
              </div>
            </button>
          ))
        ) : (
          <p className="p-2 text-[12.5px] text-faint">No research yet. Try “Research the history of black holes using five reliable sources”.</p>
        )}
      </aside>
      {t ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
          <h3 className="text-[15px] text-ink">{t.objective}</h3>
          <div className={`mt-1 text-[12px] ${STATUS_STYLE[t.status]}`}>
            {LABEL[t.status]}
            {ACTIVE.includes(t.status) ? ` — ${t.current}` : ''}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section>
              <div className="hud-label mb-2">Sources</div>
              {(t.data.sources ?? []).map((s) => (
                <div key={s.n} className="mb-2 rounded-sm border border-white/10 p-2 text-[12px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-faint">[{s.n}]</span>
                    <a className="min-w-0 flex-1 truncate text-accent hover:underline" href={s.url} target="_blank" rel="noreferrer">
                      {s.title || s.domain}
                    </a>
                    <Cred level={s.credibility} />
                  </div>
                  <div className="text-[11px] text-faint">
                    {s.domain} · {s.status}
                    {s.error ? ` — ${s.error}` : ''} · {s.credibilityWhy}
                  </div>
                  {s.passages.slice(0, 3).map((p, i) => (
                    <p key={i} className="mt-1 text-[11.5px] text-muted">
                      “{p}”
                    </p>
                  ))}
                </div>
              ))}
            </section>
            <section>
              <div className="hud-label mb-2">Findings</div>
              {(t.data.findings ?? []).map((f, i) => (
                <div key={i} className="mb-1.5 text-[12px]">
                  <span className={`mr-1.5 rounded-sm px-1 text-[9.5px] uppercase ${f.kind === 'confirmed' ? 'bg-green-500/15 text-green-400' : f.kind === 'single-source' ? 'bg-white/5 text-muted' : 'bg-amber/15 text-amber'}`}>{f.kind}</span>
                  <span className="text-ink/90">{f.text}</span> <span className="text-faint">{f.sources.map((n) => `[${n}]`).join('')}</span>
                </div>
              ))}
              {!!t.data.conflicts?.length && (
                <>
                  <div className="hud-label mt-4 mb-2 text-amber">Conflicting information</div>
                  {t.data.conflicts.map((c, i) => (
                    <div key={i} className="mb-2 rounded-sm border border-amber/30 p-2 text-[11.5px]">
                      <div className="text-amber">{c.topic}</div>
                      {c.claims.map((cl, j) => (
                        <p key={j} className="mt-1 text-muted">
                          [{cl.source}] “{cl.text}”
                        </p>
                      ))}
                    </div>
                  ))}
                </>
              )}
            </section>
          </div>
          {report?.body && (
            <section className="mt-5">
              <div className="hud-label mb-2 flex items-center gap-1.5">
                <BookOpen size={12} /> Report (saved to Research #{report.id})
              </div>
              <div className="prose-hud text-[13px]">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{report.body}</ReactMarkdown>
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="flex-1" />
      )}
    </div>
  )
}

// ================================ MONITORING ================================

function MonitoringView({ st, refresh }: { st: WebState; refresh: () => void }) {
  const [url, setUrl] = useState('')
  const [interval, setInterval_] = useState(360)
  const [notify, setNotify] = useState<'all' | 'significant' | 'none'>('significant')
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<WebMonitorChange[]>([])
  const tick = useStore((s) => s.webTick)
  useEffect(() => void call('web.changes', null).then(setChanges, () => undefined), [tick])
  const add = async () => {
    setBusy(true)
    try {
      const r = await call('web.addMonitor', { url, intervalMin: interval, notify })
      toast(r.baseline, 'info')
      setUrl('')
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const byId = useMemo(() => new Map(st.monitors.map((m) => [m.id, m])), [st.monitors])
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <label className="min-w-[260px] flex-1 text-[11.5px] text-muted">
          Page to monitor
          <input className="hud-input mt-1 w-full" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="text-[11.5px] text-muted">
          Check every
          <select className="hud-input mt-1 block" value={interval} onChange={(e) => setInterval_(Number(e.target.value))}>
            {[15, 30, 60, 180, 360, 720, 1440, 10080].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : m < 1440 ? `${m / 60} h` : m === 1440 ? 'day' : 'week'}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11.5px] text-muted">
          Notify me
          <select className="hud-input mt-1 block" value={notify} onChange={(e) => setNotify(e.target.value as never)}>
            <option value="significant">Significant changes</option>
            <option value="all">Every change</option>
            <option value="none">Never (just record)</option>
          </select>
        </label>
        <button className="hud-btn primary" disabled={busy || url.length < 4}>
          {busy ? 'Recording…' : 'Monitor'}
        </button>
      </form>
      <p className="mt-2 text-[11.5px] text-faint">JARVIS checks only the pages listed here, at the interval you choose (at least every 15 minutes), respects each site’s robots.txt, and never checks one site more than once a minute.</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section>
          <div className="hud-label mb-2">Monitors</div>
          {st.monitors.map((m) => (
            <MonitorRow key={m.id} m={m} refresh={refresh} />
          ))}
          {!st.monitors.length && <p className="text-[12.5px] text-faint">Nothing is monitored.</p>}
        </section>
        <section>
          <div className="hud-label mb-2 flex items-center">
            Change history
            {changes.some((c) => !c.read) && (
              <button className="ml-auto text-[11px] text-accent hover:underline" onClick={() => void call('web.markChangesRead').then(refresh)}>
                mark all read
              </button>
            )}
          </div>
          {changes.map((c) => (
            <div key={c.id} className={`mb-2 rounded-sm border p-2 text-[12px] ${c.read ? 'border-white/10' : 'border-amber/40'}`}>
              <div className="flex items-center gap-1.5 text-[11px] text-faint">
                {new Date(c.at).toLocaleString()} · {byId.get(c.monitorId)?.label ?? `#${c.monitorId}`}
                {!c.significant && <span>(minor)</span>}
              </div>
              <div className="mt-0.5 text-ink/90">{c.summary}</div>
              {c.added.slice(0, 3).map((a, i) => (
                <div key={i} className="mt-0.5 text-[11.5px] text-green-400/90">+ {a.slice(0, 200)}</div>
              ))}
              {c.removed.slice(0, 2).map((a, i) => (
                <div key={i} className="mt-0.5 text-[11.5px] text-red-400/80">− {a.slice(0, 200)}</div>
              ))}
            </div>
          ))}
          {!changes.length && <p className="text-[12.5px] text-faint">No changes detected yet.</p>}
        </section>
      </div>
    </div>
  )
}

function MonitorRow({ m, refresh }: { m: WebMonitor; refresh: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="mb-2 rounded-sm border border-white/10 p-2 text-[12px]">
      <div className="flex items-center gap-2">
        <Radar size={12} className={m.active ? 'text-accent' : 'text-faint'} />
        <span className="min-w-0 flex-1 truncate text-ink/90" title={m.url}>
          {m.label}
        </span>
        <button
          className="text-[11px] text-accent hover:underline disabled:opacity-50"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void call('web.checkMonitor', m.id)
              .then((r) => toast(r.changed ? `Changed: ${r.summary}` : r.summary, 'info'), (e) => toast(errText(e), 'error'))
              .finally(() => {
                setBusy(false)
                refresh()
              })
          }}
        >
          {busy ? 'checking…' : 'check now'}
        </button>
        <button className="text-[11px] text-muted hover:text-ink" onClick={() => void call('web.updateMonitor', m.id, { active: !m.active }).then(refresh)}>
          {m.active ? 'pause' : 'resume'}
        </button>
        <button className="text-muted hover:text-red-400" onClick={() => confirm(`Stop monitoring ${m.url}? Its change history is removed.`) && void call('web.removeMonitor', m.id).then(refresh)} aria-label="Remove monitor">
          <Trash2 size={12} />
        </button>
      </div>
      <div className="mt-0.5 text-[11px] text-faint">
        every {m.intervalMin < 60 ? `${m.intervalMin} min` : `${m.intervalMin / 60} h`} · notify {m.notify} · last checked {m.lastCheckedAt ? new Date(m.lastCheckedAt).toLocaleString() : 'never'} · {m.changes} change{m.changes === 1 ? '' : 's'}
      </div>
      {m.lastError && <div className="mt-0.5 text-[11px] text-red-400">{m.lastError}</div>}
    </div>
  )
}

// ================================ ACTIVITY ================================

function ActivityView({ st }: { st: WebState }) {
  const [sel, setSel] = useState<number | null>(st.tasks[0]?.id ?? null)
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof call<'web.audit'>>>>([])
  useEffect(() => void call('web.audit').then(setAudit, () => undefined), [st])
  const t = st.tasks.find((x) => x.id === sel) ?? null
  const active = st.tasks.filter((x) => ACTIVE.includes(x.status))
  const done = st.tasks.filter((x) => !ACTIVE.includes(x.status))
  const row = (x: WebTask) => (
    <button key={x.id} onClick={() => setSel(x.id)} className={`mb-0.5 block w-full rounded-sm px-2 py-1.5 text-left ${sel === x.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
      <div className="line-clamp-2 text-[12px] text-ink/90">{x.objective}</div>
      <div className={`text-[10.5px] ${STATUS_STYLE[x.status]}`}>
        {LABEL[x.status]} · {new Date(x.createdAt).toLocaleString()}
      </div>
    </button>
  )
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-72 shrink-0 overflow-y-auto border-r border-[rgba(var(--accent-rgb),0.1)] p-2 scroll-thin">
        <div className="hud-label px-2 py-1">Running</div>
        {active.length ? active.map(row) : <p className="px-2 text-[12px] text-faint">Nothing running.</p>}
        <div className="hud-label px-2 pt-3 pb-1">History</div>
        {done.map(row)}
        <div className="hud-label px-2 pt-4 pb-1 flex items-center gap-1">
          <History size={11} /> Audit trail
        </div>
        {audit.slice(0, 30).map((a, i) => (
          <div key={i} className="px-2 py-1 text-[11px]">
            <span className={a.decision === 'approved' ? 'text-green-400' : a.decision === 'declined' ? 'text-red-400' : 'text-muted'}>{a.decision}</span> <span className="text-ink/80">{a.action}</span>
            <div className="truncate text-faint">{a.detail}</div>
          </div>
        ))}
      </aside>
      <div className="flex min-h-0 flex-1 flex-col">{t ? <TaskDetail task={t} /> : <p className="p-4 text-[12.5px] text-faint">Select a task.</p>}</div>
    </div>
  )
}

// ================================ SESSIONS ================================

function SessionsView({ st, refresh, openOperator }: { st: WebState; refresh: () => void; openOperator: () => void }) {
  const act = (p: Promise<unknown>) => void p.then(refresh, (e) => toast(errText(e), 'error'))
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
      <p className="mb-3 text-[12.5px] text-muted">Each session is an isolated browser profile: its cookies and sign-ins stay inside it and never mix with other sessions or your own browsers. JARVIS never sees your passwords; sign in yourself (take control), then authorize the session if you want JARVIS to act while signed in.</p>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {st.sessions.map((s) => (
          <div key={s.id} className="rounded-sm border border-white/10 p-3 text-[12px]">
            <div className="flex items-center gap-2">
              <CircleDot size={10} className={s.open ? (s.controller === 'user' ? 'text-amber' : 'text-green-400') : 'text-faint'} />
              <input className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none" defaultValue={s.name} onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && act(call('web.renameSession', s.id, e.target.value))} aria-label="Session name" />
              <span className="text-[10.5px] text-faint">{s.open ? 'open' : s.status}</span>
            </div>
            <div className="mt-1 text-[11px] text-faint">
              {s.tabs.length} tab{s.tabs.length === 1 ? '' : 's'} · updated {new Date(s.updatedAt).toLocaleString()}
            </div>
            {s.tabs.slice(0, 3).map((t) => (
              <div key={t.id} className="truncate text-[11.5px] text-muted" title={t.url}>
                {t.title || t.url}
              </div>
            ))}
            <label className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted">
              <input type="checkbox" checked={s.authorized} onChange={(e) => act(call('web.authorizeSession', s.id, e.target.checked))} />
              I signed in here and authorize JARVIS to act in this session
            </label>
            <div className="mt-2 flex flex-wrap gap-1">
              {s.open ? (
                <button className="hud-btn !py-0.5" onClick={() => act(call('web.focus', s.id).then(openOperator))}>
                  Show
                </button>
              ) : (
                <button className="hud-btn primary !py-0.5" onClick={() => act(call('web.restoreSession', s.id).then(openOperator))}>
                  Restore
                </button>
              )}
              {s.open && (
                <button className="hud-btn !py-0.5" onClick={() => act(call('web.closeSession', s.id))}>
                  Close
                </button>
              )}
              <button className="hud-btn danger !py-0.5" onClick={() => confirm(`Delete “${s.name}” and its browsing data (cookies, sign-ins)? Task history is kept.`) && act(call('web.deleteSession', s.id))}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
      {!st.sessions.length && <p className="text-[12.5px] text-faint">No sessions yet.</p>}
    </div>
  )
}

/** The pop-out window: one session's live browser filling the window. */
export function WebLiveWindow({ sessionId }: { sessionId: number }) {
  const [st] = useWebState()
  const s = st?.sessions.find((x) => x.id === sessionId) ?? null
  return (
    <div className="backdrop flex h-full flex-col p-2" data-mode="standby">
      <section className="hud-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <LiveBrowser session={s} popout />
      </section>
    </div>
  )
}
