// PERSONAL COMMAND CENTRE — the executive overview: priorities (with BRAIN's reasons), projects, what
// changed, communications, recommendations and quick actions, all from real JARVIS data. Every button
// calls an existing JARVIS function; anything that changes a commitment asks first, and nothing is sent.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight, Bell, BrainCircuit, CalendarClock, CalendarPlus, Check, ChevronDown, Clock, ExternalLink, FolderPlus, History, Inbox, ListChecks,
  Loader2, Mail, MessageSquare, Plus, RefreshCw, Search, Sparkles, X, Zap
} from 'lucide-react'
import type { CommandAction, CommandOverview, Level, PrioritisedTask, Recommendation } from '@shared/command'
import { useStore, send, openWorkspace, openSettings, toast } from '../state/store'
import { call, errText } from '../lib/rpc'

const LEVEL: Record<Level, { label: string; color: string; ring: string }> = {
  critical: { label: 'CRITICAL', color: 'text-crimson', ring: 'border-crimson/50 bg-crimson/[0.06]' },
  high: { label: 'HIGH', color: 'text-amber', ring: 'border-amber/45 bg-amber/[0.05]' },
  normal: { label: 'NORMAL', color: 'text-accent', ring: 'border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(var(--accent-rgb),0.03)]' }
}
const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 0) return `in ${fmtIn(-s)}`
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`
}
const fmtIn = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`)
const dueLabel = (iso: string | null) => {
  if (!iso) return null
  const d = new Date(iso), now = new Date()
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000)
  return days < 0 ? { text: `${-days}d overdue`, cls: 'text-crimson' } : days === 0 ? { text: 'Today', cls: 'text-amber' } : days === 1 ? { text: 'Tomorrow', cls: 'text-ink' } : { text: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), cls: 'text-muted' }
}
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const person = (from: string) => from.replace(/<.*>/, '').replace(/"/g, '').trim() || from

function H({ icon, children, right, id }: { icon: React.ReactNode; children: React.ReactNode; right?: React.ReactNode; id?: string }) {
  return (
    <div className="mb-2.5 flex items-center gap-2" id={id}>
      <span className="text-accent">{icon}</span>
      <h2 className="font-display text-[11px] tracking-[0.24em] text-accent uppercase">{children}</h2>
      <span className="h-px flex-1 bg-gradient-to-r from-[rgba(var(--accent-rgb),0.25)] to-transparent" />
      {right}
    </div>
  )
}
const Section = ({ children, className = '', testid }: { children: React.ReactNode; className?: string; testid?: string }) => (
  <section data-testid={testid} className={`cc-section rounded-lg border border-[rgba(var(--accent-rgb),0.13)] bg-[linear-gradient(165deg,rgba(var(--accent-rgb),0.05),rgba(0,0,0,0.25)_60%)] p-3.5 backdrop-blur-sm ${className}`}>
    {children}
  </section>
)
const Unavailable = ({ reason, connect }: { reason: string; connect?: () => void }) => (
  <p className="flex items-start gap-2 text-[12px] text-faint">
    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-white/20" />
    <span>
      {reason}
      {connect && (
        <button className="ml-1.5 text-accent hover:underline" onClick={connect}>
          Connect
        </button>
      )}
    </span>
  </p>
)

export function CommandCentre() {
  const [data, setData] = useState<CommandOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<CommandOverview['changes']>([])
  const [now, setNow] = useState(new Date())
  const [focus, setFocus] = useState<number | null>(null)
  const tick = useStore((s) => s.commandTick)
  const web = window.jarvis.platform === 'web'

  const load = async (refresh = false) => {
    setBusy(true)
    try {
      const d = await call('command.overview', { refresh })
      setData(d)
      // Changes found during this visit accumulate (marking the visit seen must not erase what you're reading).
      setChanges((prev) => [...d.changes, ...prev.filter((c) => !d.changes.some((x) => x.id === c.id))].slice(0, 16))
      setError(null)
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load()
    const clock = setInterval(() => setNow(new Date()), 15_000)
    const poll = setInterval(() => void load(), 60_000)
    // This visit counts as "seen" after a few seconds, and when leaving.
    const seen = setTimeout(() => void call('command.seen').catch(() => undefined), 8000)
    return () => {
      clearInterval(clock)
      clearInterval(poll)
      clearTimeout(seen)
      void call('command.seen').catch(() => undefined)
    }
  }, [])
  useEffect(() => {
    if (tick) void load()
  }, [tick])

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn()
      if (ok) toast(ok, 'info')
      void load()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const ask = (text: string, note: string) => {
    useStore.setState({ chatView: 'normal' })
    void send(text).then((sent) => sent && void call('command.note', note).catch(() => undefined))
  }
  const taskById = (id: number) => data?.priorities.find((p) => p.task.id === id)?.task
  const run = (a: CommandAction) => {
    switch (a.kind) {
      case 'focus-task':
        setFocus(a.taskId)
        document.querySelector(`[data-task="${a.taskId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return
      case 'complete':
        return void act(() => call('command.complete', a.taskId), 'Marked done')
      case 'postpone': {
        const t = taskById(a.taskId)
        if (!confirm(`Move “${t?.title ?? 'this task'}” by ${a.days} day${a.days === 1 ? '' : 's'}?${t?.dueAt ? `\nCurrent deadline: ${new Date(t.dueAt).toLocaleString()}` : ''}`)) return
        return void act(() => call('command.postpone', a.taskId, a.days), 'Deadline moved')
      }
      case 'handle-task': {
        const p = data?.priorities.find((x) => x.task.id === a.taskId)
        if (!p) return
        return ask(
          `Help me get this task done now: “${p.task.title}”${p.project ? ` (project: ${p.project.name})` : ''}${p.task.dueAt ? `, due ${new Date(p.task.dueAt).toLocaleString()}` : ''}.${p.task.notes ? ` Notes: ${p.task.notes}` : ''} Break it into steps and do what you safely can. Ask me before sending anything, deleting anything or changing any deadline.`,
          `Asked JARVIS to handle “${p.task.title}”`
        )
      }
      case 'open-project':
        return openWorkspace('projects', a.projectId)
      case 'open-mail':
        return useStore.setState({ mailOpen: true, mailFocus: { messageId: a.messageId } })
      case 'draft-reply':
        return ask(`Draft a reply to the email from ${person(a.from)} with subject “${a.subject}” (message id ${a.messageId}). Read it first, then save a draft for me to review. Do not send it.`, `Asked JARVIS to draft a reply to ${person(a.from)}`)
      case 'prepare-event':
        return ask(`Prepare me for “${a.title}” at ${new Date(a.start).toLocaleString()}: a short brief with related notes, memories, tasks and anything I should bring or decide.`, `Asked JARVIS to prepare for “${a.title}”`)
      case 'resolve-clash':
        return ask(`My calendar events “${a.a}” and “${a.b}” overlap. Propose how to resolve it. Don't change or message anything without asking me.`, `Asked JARVIS about the clash between “${a.a}” and “${a.b}”`)
    }
  }

  if (!data)
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-[13px] text-faint" data-testid="command-centre">
        {error ? (
          <span className="text-crimson">Couldn’t load the Command Centre: {error}</span>
        ) : (
          <span className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Reading your day…
          </span>
        )}
      </div>
    )

  const c = data.counts
  const summary = [
    c.overdue && `${c.overdue} overdue`,
    c.dueToday && `${c.dueToday} due today`,
    data.priorities.filter((p) => p.level === 'critical').length && `${data.priorities.filter((p) => p.level === 'critical').length} critical`,
    c.importantMail && `${c.importantMail} important email${c.importantMail === 1 ? '' : 's'}`,
    c.meetingsToday && `${c.meetingsToday} meeting${c.meetingsToday === 1 ? '' : 's'} today`
  ].filter(Boolean)

  return (
    <div className="command-centre flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden scroll-thin" data-testid="command-centre">
      {/* Executive overview */}
      <header className="cc-head relative shrink-0 px-5 pt-4 pb-3">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_20%_0%,rgba(var(--accent-rgb),0.12),transparent_60%)]" />
        <div className="relative flex flex-wrap items-end gap-x-6 gap-y-2">
          <div className="min-w-0">
            <p className="font-display text-[10.5px] tracking-[0.3em] text-faint uppercase">
              {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
            </p>
            <h1 className="mt-1 font-display text-[24px] tracking-[0.12em] text-ink">{data.greeting}.</h1>
            <p className="mt-1 text-[13.5px] text-muted" data-testid="cc-summary">
              {summary.length ? summary.join(' · ') : 'Nothing urgent. A clear runway.'}
              {data.lastVisit && <span className="text-faint"> · last visit {ago(data.lastVisit)}</span>}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-4">
            {(
              [
                ['Open tasks', c.open],
                ['Projects', c.activeProjects],
                ['Unread', data.mailOverview?.unreadInbox ?? '—']
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="text-right">
                <div className="data text-[22px] leading-none text-ink">{v}</div>
                <div className="mt-1 text-[10px] tracking-[0.18em] text-faint uppercase">{k}</div>
              </div>
            ))}
            <button className="hud-btn !px-2" onClick={() => void load(true)} title="Refresh everything now (mail, calendar and Notion are otherwise cached for 5 minutes)" aria-label="Refresh">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            </button>
          </div>
        </div>
        <QuickActions data={data} ask={ask} reload={() => void load()} />
      </header>

      <div className="cc-grid grid min-h-0 gap-3 px-5 pb-6" style={{ gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)' }}>
        <div className="flex min-w-0 flex-col gap-3">
          <Recommendations recs={data.recommendations} run={run} reload={() => void load()} />
          <Priorities items={data.priorities} focus={focus} run={run} act={act} />
          <Projects data={data} />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <Changes changes={changes} lastVisit={data.lastVisit} run={run} />
          <Comms data={data} run={run} web={web} />
          <Schedule data={data} run={run} />
          <Activity data={data} />
        </div>
      </div>
    </div>
  )
}

// ---------------- Quick actions ----------------
type Quick = 'task' | 'project' | 'ask' | 'event' | 'research' | null
function QuickActions({ data, ask, reload }: { data: CommandOverview; ask: (t: string, note: string) => void; reload: () => void }) {
  const [mode, setMode] = useState<Quick>(null)
  const [text, setText] = useState('')
  const [level, setLevel] = useState<Level>('normal')
  const [due, setDue] = useState('')
  const [project, setProject] = useState<number | ''>('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (mode) setTimeout(() => input.current?.focus(), 30)
  }, [mode])
  const submit = async () => {
    const t = text.trim()
    if (!t) return
    try {
      if (mode === 'task') {
        await call('command.addTask', { title: t, level, dueAt: due ? new Date(`${due}T17:00`).toISOString() : null, projectId: project === '' ? null : project })
        toast('Task added', 'info')
        reload()
      } else if (mode === 'project') {
        const p = await call('command.addProject', t)
        toast(`Project “${p.name}” started`, 'info')
        openWorkspace('projects', p.id)
      } else if (mode === 'ask') ask(t, `Asked JARVIS: “${t.slice(0, 80)}”`)
      else if (mode === 'event') ask(`Add this to my calendar (ask me to confirm before creating it): ${t}`, `Asked JARVIS to schedule: “${t.slice(0, 80)}”`)
      else if (mode === 'research') ask(`Research this thoroughly and cite your sources: ${t}`, `Started research: “${t.slice(0, 80)}”`)
      setText('')
      setDue('')
      setMode(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const btns: [Quick | 'inbox' | 'priorities' | 'calendar', string, React.ReactNode][] = [
    ['task', 'Create task', <Plus key="1" size={13} />],
    ['project', 'Start project', <FolderPlus key="2" size={13} />],
    ['ask', 'Ask JARVIS', <MessageSquare key="3" size={13} />],
    ['event', 'Schedule event', <CalendarPlus key="4" size={13} />],
    ['inbox', 'Open inbox', <Inbox key="5" size={13} />],
    ['priorities', 'Review priorities', <ListChecks key="6" size={13} />],
    ['research', 'Start research', <Search key="7" size={13} />],
    ['calendar', 'View calendar', <CalendarClock key="8" size={13} />]
  ]
  const placeholder = { task: 'What needs doing?', project: 'Project name', ask: 'Ask JARVIS anything…', event: 'e.g. Dentist Friday 3pm for an hour', research: 'What should JARVIS research?' }
  return (
    <div className="relative mt-3">
      <div className="cc-actions flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="toolbar" aria-label="Quick actions">
        {btns.map(([k, label, icon]) => (
          <button
            key={label}
            className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] whitespace-nowrap transition-colors ${mode === k ? 'border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.14)] text-ink' : 'border-white/10 text-muted hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-ink'}`}
            onClick={() => {
              if (k === 'inbox') return useStore.setState({ mailOpen: true })
              if (k === 'priorities') return document.getElementById('cc-priorities')?.scrollIntoView({ behavior: 'smooth' })
              if (k === 'calendar') return document.getElementById('cc-schedule')?.scrollIntoView({ behavior: 'smooth' })
              setMode(mode === k ? null : (k as Quick))
            }}
          >
            <span className="text-accent">{icon}</span>
            {label}
          </button>
        ))}
      </div>
      <AnimatePresence>
        {mode && (
          <motion.form initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => (e.preventDefault(), void submit())} data-testid="cc-quick-form">
            <input ref={input} className="hud-input min-w-[220px] flex-1" placeholder={placeholder[mode]} value={text} onChange={(e) => setText(e.target.value)} aria-label={placeholder[mode]} />
            {mode === 'task' && (
              <>
                <select className="hud-input !w-auto" value={level} onChange={(e) => setLevel(e.target.value as Level)} aria-label="Priority">
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
                <input className="hud-input !w-auto" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
                <select className="hud-input !w-auto max-w-[180px]" value={project} onChange={(e) => setProject(e.target.value ? Number(e.target.value) : '')} aria-label="Project">
                  <option value="">No project</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <button className="hud-btn primary" type="submit">
              {mode === 'task' ? 'Add' : mode === 'project' ? 'Start' : 'Send to JARVIS'}
            </button>
            <button type="button" className="text-faint hover:text-ink" onClick={() => setMode(null)} aria-label="Cancel">
              <X size={14} />
            </button>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  )
}

// ---------------- Recommendations ----------------
function Recommendations({ recs, run, reload }: { recs: Recommendation[]; run: (a: CommandAction) => void; reload: () => void }) {
  const hide = (id: string, a: 'dismiss' | 'snooze') => void call('command.recommendation', id, a, 3).then(reload, (e) => toast(errText(e), 'error'))
  return (
    <Section testid="cc-recommendations">
      <H icon={<BrainCircuit size={13} />} right={<span className="text-[10.5px] text-faint">Suggestions — nothing here has been done yet</span>}>
        JARVIS recommends
      </H>
      {recs.length ? (
        <div className="flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {recs.slice(0, 5).map((r) => (
              <motion.div key={r.id} layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className={`relative overflow-hidden rounded-md border px-3 py-2.5 ${LEVEL[r.level].ring}`} data-testid="cc-rec">
                <div className="flex items-start gap-2.5">
                  <Sparkles size={13} className={`mt-0.5 shrink-0 ${LEVEL[r.level].color}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] text-ink">{r.title}</p>
                    <p className="mt-0.5 text-[12px] leading-snug text-muted">{r.why}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button className="hud-btn primary !py-1 !text-[11px]" onClick={() => run(r.execute.action)}>
                        <Zap size={11} className="mr-1 inline" />
                        {r.execute.label}
                      </button>
                      {r.details && (
                        <button className="hud-btn !py-1 !text-[11px]" onClick={() => run(r.details!)}>
                          View details
                        </button>
                      )}
                      <button className="hud-btn !py-1 !text-[11px]" onClick={() => hide(r.id, 'snooze')} title="Hide for 3 hours">
                        Remind me later
                      </button>
                      <button className="text-[11px] text-faint hover:text-ink" onClick={() => hide(r.id, 'dismiss')}>
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      ) : (
        <p className="text-[12.5px] text-faint">No recommendations right now — your priorities, projects and inbox look under control.</p>
      )}
    </Section>
  )
}

// ---------------- Priority engine ----------------
function Priorities({ items, focus, run, act }: { items: PrioritisedTask[]; focus: number | null; run: (a: CommandAction) => void; act: (fn: () => Promise<unknown>, ok?: string) => Promise<void> }) {
  const [all, setAll] = useState<Record<Level, boolean>>({ critical: true, high: false, normal: false })
  const groups = useMemo(() => Object.fromEntries((['critical', 'high', 'normal'] as Level[]).map((l) => [l, items.filter((i) => i.level === l)])) as Record<Level, PrioritisedTask[]>, [items])
  return (
    <Section testid="cc-priorities">
      <H id="cc-priorities" icon={<ListChecks size={13} />} right={<span className="text-[10.5px] text-faint">Ranked by BRAIN · urgency, importance, deadlines, projects, blockers</span>}>
        Priorities
      </H>
      {!items.length && <p className="text-[12.5px] text-faint">No open tasks. Add one with “Create task” above.</p>}
      {(['critical', 'high', 'normal'] as Level[]).map((l) =>
        groups[l].length ? (
          <div key={l} className="mb-2.5 last:mb-0" data-testid={`cc-level-${l}`}>
            <div className={`mb-1 flex items-center gap-2 font-display text-[10px] tracking-[0.22em] ${LEVEL[l].color}`}>
              {LEVEL[l].label} <span className="text-faint">{groups[l].length}</span>
            </div>
            <div className="flex flex-col">
              {(all[l] ? groups[l] : groups[l].slice(0, 4)).map((p) => (
                <TaskRow key={p.task.id} p={p} focused={focus === p.task.id} run={run} act={act} />
              ))}
            </div>
            {groups[l].length > 4 && !all[l] && (
              <button className="mt-1 text-[11.5px] text-accent hover:underline" onClick={() => setAll({ ...all, [l]: true })}>
                Show all {groups[l].length}
              </button>
            )}
          </div>
        ) : null
      )}
    </Section>
  )
}
function TaskRow({ p, focused, run, act }: { p: PrioritisedTask; focused: boolean; run: (a: CommandAction) => void; act: (fn: () => Promise<unknown>, ok?: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const due = dueLabel(p.task.dueAt)
  return (
    <div data-task={p.task.id} data-testid="cc-task" className={`group rounded-md border px-2 py-1.5 transition-colors ${focused ? 'border-[rgba(var(--accent-rgb),0.6)] bg-[rgba(var(--accent-rgb),0.07)]' : 'border-transparent hover:bg-white/[0.025]'}`}>
      <div className="flex items-start gap-2.5">
        <button className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-white/25 text-transparent hover:border-[#3ddc84] hover:text-[#3ddc84]" onClick={() => run({ kind: 'complete', taskId: p.task.id })} aria-label={`Complete ${p.task.title}`} title="Mark done">
          <Check size={11} />
        </button>
        <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="block truncate text-[13px] text-ink">{p.task.title}</span>
          <span className="block truncate text-[11.5px] text-faint" data-testid="cc-why">
            {p.reasons.slice(0, 2).join(' · ')}
          </span>
        </button>
        {p.project && <span className="hidden max-w-[120px] shrink-0 truncate rounded-sm border border-white/10 px-1.5 text-[10.5px] text-muted sm:block">{p.project.name}</span>}
        {due && <span className={`shrink-0 text-[11.5px] ${due.cls}`}>{due.text}</span>}
        <ChevronDown size={13} className={`mt-0.5 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>
      {open && (
        <div className="mt-2 ml-6.5 flex flex-col gap-2 border-l border-white/10 pl-3">
          <ul className="text-[11.5px] text-muted">
            {p.reasons.map((r) => (
              <li key={r}>· {r}</li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-1.5">
            <button className="hud-btn !py-1 !text-[11px]" onClick={() => run({ kind: 'postpone', taskId: p.task.id, days: 1 })}>
              <Clock size={11} className="mr-1 inline" />
              Postpone a day
            </button>
            <button className="hud-btn !py-1 !text-[11px]" onClick={() => run({ kind: 'postpone', taskId: p.task.id, days: 7 })}>
              Next week
            </button>
            <select className="hud-input !w-auto !py-0.5 !text-[11px]" value={p.level} aria-label="Change priority" onChange={(e) => void act(() => call('command.setLevel', p.task.id, e.target.value as Level), 'Priority changed')}>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
            </select>
            {p.project && (
              <button className="hud-btn !py-1 !text-[11px]" onClick={() => run({ kind: 'open-project', projectId: p.project!.id })}>
                Open project
              </button>
            )}
            <button className="hud-btn primary !py-1 !text-[11px]" onClick={() => run({ kind: 'handle-task', taskId: p.task.id })}>
              Ask JARVIS to handle
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------- Projects ----------------
function Projects({ data }: { data: CommandOverview }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <Section testid="cc-projects">
      <H icon={<FolderPlus size={13} />}>Projects</H>
      {!data.projects.length && <p className="text-[12.5px] text-faint">No active projects. Start one with “Start project”.</p>}
      <div className="flex flex-col gap-1">
        {data.projects.map((p) => {
          const next = p.nextMilestone ? dueLabel(p.nextMilestone.dueAt) : null
          return (
            <div key={p.id} className="rounded-md border border-white/[0.06] bg-black/20" data-testid="cc-project">
              <button className="flex w-full items-center gap-3 px-3 py-2 text-left" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>
                <span className={`h-2 w-2 shrink-0 rounded-full ${p.blockers.length ? 'bg-crimson' : p.overdueTasks ? 'bg-amber' : p.status === 'active' ? 'bg-[#3ddc84]' : 'bg-white/30'}`} title={p.blockers.length ? 'Blocked' : p.overdueTasks ? 'Behind' : p.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{p.name}</span>
                  <span className="block truncate text-[11px] text-faint">
                    {p.blockers.length ? <span className="text-crimson">Blocked: {p.blockers[0]}</span> : p.lastUpdate ? `${p.lastUpdate.what} · ${ago(p.lastUpdate.at)}` : `${p.status}`}
                  </span>
                </span>
                {p.percent !== null && (
                  <span className="flex w-24 shrink-0 items-center gap-2">
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${p.percent}%` }} />
                    </span>
                    <span className="data text-[11px] text-muted">{p.percent}%</span>
                  </span>
                )}
                <span className="w-16 shrink-0 text-right text-[11px] text-muted">{p.openTasks} open</span>
                <ChevronDown size={13} className={`shrink-0 text-faint transition-transform ${open === p.id ? 'rotate-180' : ''}`} />
              </button>
              {open === p.id && (
                <div className="border-t border-white/[0.06] px-3 py-2 text-[12px]">
                  <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    <p className="text-muted">
                      Next milestone: {p.nextMilestone ? <span className="text-ink">{p.nextMilestone.title}</span> : '—'} {next && <span className={next.cls}>· {next.text}</span>}
                    </p>
                    <p className="text-muted">Deadline: {p.dueAt ? <span className="text-ink">{new Date(p.dueAt).toLocaleDateString()}</span> : '—'}</p>
                    <p className="text-muted">Overdue tasks: {p.overdueTasks}</p>
                    <p className="text-muted">Blockers: {p.blockers.length ? p.blockers.join('; ') : 'none'}</p>
                  </div>
                  {!!p.open.length && (
                    <ul className="mt-2 space-y-0.5">
                      {p.open.map((t) => (
                        <li key={t.id} className="flex gap-2 text-muted">
                          <span className="text-faint">·</span>
                          <span className="min-w-0 flex-1 truncate">{t.title}</span>
                          {dueLabel(t.dueAt) && <span className={dueLabel(t.dueAt)!.cls}>{dueLabel(t.dueAt)!.text}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <button className="hud-btn mt-2 !py-1 !text-[11px]" onClick={() => openWorkspace('projects', p.id)}>
                    Open project <ArrowRight size={11} className="ml-1 inline" />
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="mt-3">
        <p className="mb-1 font-display text-[10px] tracking-[0.22em] text-faint uppercase">From Notion</p>
        {data.sources.notion.ok ? (
          data.notion.length ? (
            data.notion.slice(0, 6).map((n) => (
              <button key={n.url} className="flex w-full items-center gap-2 py-0.5 text-left text-[12px] text-muted hover:text-ink" onClick={() => void call('app.openExternal', n.url)}>
                <ExternalLink size={11} className="shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">{n.title || 'Untitled'}</span>
                <span className="text-[11px] text-faint">{ago(n.lastEdited)}</span>
              </button>
            ))
          ) : (
            <p className="text-[12px] text-faint">No recently edited Notion pages.</p>
          )
        ) : (
          <Unavailable reason={data.sources.notion.reason} connect={() => openSettings('plugins')} />
        )}
      </div>
    </Section>
  )
}

// ---------------- What changed ----------------
function Changes({ changes, lastVisit, run }: { changes: CommandOverview['changes']; lastVisit: string | null; run: (a: CommandAction) => void }) {
  return (
    <Section testid="cc-changes">
      <H icon={<History size={13} />} right={<span className="flex items-center gap-1.5 text-[10.5px] text-faint"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#3ddc84]" />Live</span>}>
        What changed
      </H>
      <p className="mb-2 text-[11px] text-faint">{lastVisit ? `Since your last visit ${ago(lastVisit)}` : 'First visit — showing the last 24 hours. From now on, only what’s new since you last looked.'}</p>
      {changes.length ? (
        <ul className="flex flex-col gap-2">
          {changes.map((c) => (
            <li key={c.id} className="border-l-2 border-[rgba(var(--accent-rgb),0.35)] pl-2.5" data-testid="cc-change">
              <p className="text-[12.5px] text-ink">{c.what}</p>
              <p className="text-[11.5px] text-muted">
                {c.why} <span className="text-faint">· {ago(c.when)}</span>
              </p>
              {c.action && (
                <button className="mt-0.5 text-[11.5px] text-accent hover:underline" onClick={() => run(c.action!)}>
                  {c.action.kind === 'open-mail' ? 'Open email' : c.action.kind === 'open-project' ? 'Open project' : c.action.kind === 'prepare-event' ? 'Prepare' : 'Show task'} →
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-faint">Nothing significant has changed.</p>
      )}
    </Section>
  )
}

// ---------------- Communications ----------------
function Comms({ data, run, web }: { data: CommandOverview; run: (a: CommandAction) => void; web: boolean }) {
  return (
    <Section testid="cc-comms">
      <H icon={<Mail size={13} />} right={data.mailOverview ? <span className="text-[10.5px] text-faint">{data.mailOverview.unreadInbox} unread · {data.mailOverview.drafts} drafts</span> : undefined}>
        Messages
      </H>
      {!data.sources.mail.ok ? (
        <Unavailable reason={data.sources.mail.reason} connect={web ? undefined : () => openSettings('plugins')} />
      ) : data.mail.length ? (
        <ul className="flex flex-col gap-1.5">
          {data.mail.map((m) => (
            <li key={m.id} className="rounded-md px-1.5 py-1 hover:bg-white/[0.025]" data-testid="cc-mail">
              <div className="flex items-center gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${m.level === 'high' ? 'bg-amber' : 'bg-accent'}`} />
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{person(m.from)}</span>
                <span className="shrink-0 text-[11px] text-faint">{ago(m.date)}</span>
              </div>
              <p className="ml-3.5 truncate text-[12px] text-muted">{m.subject}</p>
              <p className="ml-3.5 truncate text-[11px] text-faint">{m.reasons.join(' · ')}</p>
              <div className="mt-1 ml-3.5 flex gap-2">
                <button className="text-[11.5px] text-accent hover:underline" onClick={() => run({ kind: 'open-mail', messageId: m.id })}>
                  Open
                </button>
                <button className="text-[11.5px] text-accent hover:underline" onClick={() => run({ kind: 'draft-reply', messageId: m.id, subject: m.subject, from: m.from })}>
                  Prepare reply
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-faint">No important unread email.</p>
      )}
    </Section>
  )
}
function Schedule({ data, run }: { data: CommandOverview; run: (a: CommandAction) => void }) {
  return (
    <Section testid="cc-schedule">
      <H id="cc-schedule" icon={<CalendarClock size={13} />}>
        Schedule
      </H>
      {!data.sources.calendar.ok ? (
        <Unavailable reason={data.sources.calendar.reason} />
      ) : data.events.length ? (
        <ul className="flex flex-col gap-1">
          {data.events.map((e) => (
            <li key={e.id} className="flex items-center gap-2.5 text-[12.5px]">
              <span className="data w-16 shrink-0 text-[11.5px] text-accent">{e.allDay ? 'All day' : time(e.start)}</span>
              <span className="min-w-0 flex-1 truncate text-ink">{e.title}</span>
              <span className="shrink-0 text-[11px] text-faint">{dueLabel(e.start)?.text}</span>
              {!e.allDay && new Date(e.start) > new Date() && (
                <button className="shrink-0 text-[11px] text-accent hover:underline" onClick={() => run({ kind: 'prepare-event', eventId: e.id, title: e.title, start: e.start })}>
                  Prepare
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-faint">Nothing scheduled today or tomorrow.</p>
      )}
      {data.sources.reminders.ok && data.reminders.length > 0 && (
        <div className="mt-2.5">
          <p className="mb-1 font-display text-[10px] tracking-[0.22em] text-faint uppercase">Reminders</p>
          {data.reminders.map((r, i) => (
            <p key={i} className="flex gap-2 text-[12px] text-muted">
              <Bell size={11} className="mt-0.5 shrink-0 text-faint" />
              <span className="min-w-0 flex-1 truncate">{r.title}</span>
              {dueLabel(r.dueAt) && <span className={dueLabel(r.dueAt)!.cls}>{dueLabel(r.dueAt)!.text}</span>}
            </p>
          ))}
        </div>
      )}
    </Section>
  )
}

// ---------------- Activity log ----------------
function Activity({ data }: { data: CommandOverview }) {
  return (
    <Section testid="cc-activity">
      <H icon={<Clock size={13} />}>Activity</H>
      {data.activity.length ? (
        <ul className="flex flex-col gap-1">
          {data.activity.slice(0, 12).map((a, i) => (
            <li key={i} className="flex items-baseline gap-2 text-[12px]">
              <span className={`w-14 shrink-0 font-display text-[9.5px] tracking-[0.16em] uppercase ${a.by === 'you' ? 'text-accent' : 'text-[#3ddc84]'}`}>{a.by === 'you' ? 'You' : 'JARVIS'}</span>
              <span className="min-w-0 flex-1 truncate text-muted">{a.what}</span>
              <span className={`shrink-0 text-[11px] ${a.status.includes('waiting') ? 'text-amber' : a.status === 'error' || a.status === 'denied' ? 'text-crimson' : 'text-faint'}`}>{a.status === 'done' ? ago(a.at) : a.status}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12.5px] text-faint">No activity yet.</p>
      )}
    </Section>
  )
}
