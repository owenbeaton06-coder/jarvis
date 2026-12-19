import { DevAnalytics } from '../devusage/DevAnalytics'
// SOFTWARE ENGINEERING INTELLIGENCE workspace: projects, repository explorer (knowledge graph), the
// architecture, live development activity (real stages, files, terminal output and diffs), testing,
// code review, issues and history. Everything shown comes from the engineering service — nothing is
// simulated: terminal lines are the actual sandboxed process output.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Bug as BugIcon, Check, ChevronRight, CircleAlert, FileCode2, FolderGit2, GitBranch, GitMerge, History, LayoutDashboard, Loader2, Network, Play, Plus, Search, ShieldCheck, Terminal, TestTube2, Undo2, X } from 'lucide-react'
import type { Bug, EngEvent, EngProject, EngTask, FileNode } from '@shared/engineering/types'
import type { AuditEntry } from '@shared/autonomy'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

type Tab = 'analytics' | 'overview' | 'explorer' | 'architecture' | 'activity' | 'testing' | 'review' | 'issues' | 'history'
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={13} /> },
  { id: 'explorer', label: 'Repository Explorer', icon: <FileCode2 size={13} /> },
  { id: 'architecture', label: 'Architecture', icon: <Network size={13} /> },
  { id: 'activity', label: 'Development Activity', icon: <Terminal size={13} /> },
  { id: 'testing', label: 'Testing', icon: <TestTube2 size={13} /> },
  { id: 'review', label: 'Code Review', icon: <ShieldCheck size={13} /> },
  { id: 'issues', label: 'Issues', icon: <BugIcon size={13} /> },
  { id: 'history', label: 'History', icon: <History size={13} /> },
  { id: 'analytics', label: 'Development Analytics', icon: <History size={13} /> }
]
const DONE = ['completed', 'failed', 'cancelled']
const run = (p: Promise<unknown>, ok?: string) => void p.then(() => ok && toast(ok, 'info'), (e) => toast(errText(e), 'error'))
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-sm border border-white/10 bg-white/[0.02] p-3 ${className}`}>{children}</div>
const H = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="mb-2 flex items-center gap-2">
    <span className="hud-label">{children}</span>
    <span className="ml-auto">{right}</span>
  </div>
)
const stageColor = (s: string) => (s === 'completed' ? 'text-green-400' : s === 'failed' ? 'text-red-400' : s === 'awaiting-approval' ? 'text-amber' : s === 'cancelled' ? 'text-faint' : 'text-accent')
const sev = (s: string) => (s === 'critical' ? 'bg-red-500/20 text-red-300' : s === 'high' ? 'bg-red-500/10 text-red-400' : s === 'medium' ? 'bg-amber/15 text-amber' : s === 'low' ? 'bg-white/5 text-muted' : 'bg-white/5 text-faint')

function useEng() {
  const tick = useStore((s) => s.engTick)
  const [projects, setProjects] = useState<EngProject[] | null>(null)
  const [tasks, setTasks] = useState<EngTask[]>([])
  const refresh = () => {
    void call('eng.projects').then(setProjects, (e) => toast(errText(e), 'error'))
    void call('eng.tasks', null).then(setTasks, () => undefined)
  }
  useEffect(refresh, [tick])
  useEffect(() => {
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [])
  return { projects, tasks, refresh }
}

export function SoftwareEngineering() {
  const web = window.jarvis.platform === 'web'
  const focus = useStore((s) => s.engFocus)
  const [tab, setTab] = useState<Tab>('overview')
  const [pid, setPid] = useState<number | null>(null)
  const [taskId, setTaskId] = useState<number | null>(null)
  const { projects, tasks, refresh } = useEng()
  useEffect(() => {
    if (!focus) return
    const [t, id] = focus.split(':')
    if (TABS.some((x) => x.id === t)) setTab(t as Tab)
    if (id && t === 'activity') setTaskId(Number(id))
    else if (id) setPid(Number(id))
    useStore.setState({ engFocus: null })
  }, [focus])
  useEffect(() => {
    if (!pid && projects?.length) setPid(projects[0].id)
  }, [projects])
  if (web) return <p className="p-6 text-[14px] text-muted">Software Engineering Intelligence works on repositories on your Mac, so it runs in the JARVIS Mac app.</p>
  const project = projects?.find((p) => p.id === pid) ?? null
  const projTasks = tasks.filter((t) => !pid || t.projectId === pid)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.1)] px-3 py-2">
        <FolderGit2 size={14} className="text-accent" />
        <select className="hud-input !py-1 text-[12.5px]" value={pid ?? ''} onChange={(e) => setPid(Number(e.target.value) || null)} aria-label="Project">
          {!projects?.length && <option value="">No repositories</option>}
          {projects?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="hud-btn flex items-center gap-1 !py-1" onClick={() => run(call('eng.pickRepo').then((p) => p && (setPid(p.id), refresh())), 'Connected; analysing…')}>
          <Plus size={12} /> Connect repository
        </button>
        <nav className="ml-2 flex flex-wrap gap-1" aria-label="Software Engineering Intelligence">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-sm px-2 py-1 font-display text-[10.5px] tracking-[0.12em] uppercase ${tab === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t.icon} {t.label}
              {t.id === 'activity' && tasks.some((x) => !DONE.includes(x.stage) && x.stage !== 'awaiting-approval') && <Loader2 size={10} className="animate-spin" />}
            </button>
          ))}
        </nav>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {tab === 'analytics' ? (
          <DevAnalytics />
        ) : !projects ? (
          <Loader2 className="m-6 animate-spin text-accent" />
        ) : !project && tab !== 'history' ? (
          <Empty />
        ) : tab === 'overview' ? (
          <Overview p={project!} tasks={projTasks} open={(id) => (setTaskId(id), setTab('activity'))} refresh={refresh} />
        ) : tab === 'explorer' ? (
          <Explorer p={project!} />
        ) : tab === 'architecture' ? (
          <Architecture p={project!} />
        ) : tab === 'activity' ? (
          <Activity tasks={projTasks} selected={taskId} select={setTaskId} />
        ) : tab === 'testing' ? (
          <TaskList p={project!} tasks={projTasks.filter((t) => t.kind === 'test' || t.tests)} kind="test" open={(id) => (setTaskId(id), setTab('activity'))} />
        ) : tab === 'review' ? (
          <TaskList p={project!} tasks={projTasks.filter((t) => t.kind === 'review' || t.findings.length)} kind="review" open={(id) => (setTaskId(id), setTab('activity'))} />
        ) : tab === 'issues' ? (
          <Issues p={project!} open={(id) => (setTaskId(id), setTab('activity'))} />
        ) : (
          <HistoryView tasks={tasks} projects={projects} open={(id) => (setTaskId(id), setTab('activity'))} />
        )}
      </div>
    </div>
  )
}

function Empty() {
  return (
    <div className="mx-auto max-w-xl p-8 text-[13px] text-muted">
      <p className="text-ink">Connect a git repository to begin.</p>
      <p className="mt-2">JARVIS reads it to build a knowledge graph (files, imports, symbols, tables, endpoints, integrations), explains the architecture and answers questions about it. Development happens only on JARVIS’s own branch in a separate worktree; your working copy is never edited. Tests and builds run in a macOS sandbox without network access or access to your credentials. Merging into your branch always needs your approval.</p>
    </div>
  )
}

// ================================ OVERVIEW ================================

function Overview({ p, tasks, open, refresh }: { p: EngProject; tasks: EngTask[]; open: (id: number) => void; refresh: () => void }) {
  const [objective, setObjective] = useState('')
  const [q, setQ] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [agents, setAgents] = useState<{ id: string; name: string; does: string }[]>([])
  useEffect(() => void call('eng.agents').then(setAgents), [])
  const s = p.summary
  const start = (kind: string, objective: string, input: Record<string, unknown> = {}) => run(call('eng.createTask', p.id, kind, objective, input).then((t) => (refresh(), open(t.id))))
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <H right={<span className="text-[11px] text-faint">{p.root}</span>}>{p.name}</H>
        {s ? (
          <div className="grid grid-cols-2 gap-2 text-[12.5px] sm:grid-cols-4">
            {[
              ['Files', s.files.toLocaleString()],
              ['Lines', s.lines.toLocaleString()],
              ['Import edges', s.edges.toLocaleString()],
              ['Symbols', s.symbols.toLocaleString()],
              ['Endpoints', String(s.endpoints.length)],
              ['Tables', String(s.tables.length)],
              ['Integrations', String(s.integrations.length)],
              ['Unfinished', String(s.markers.length)]
            ].map(([k, v]) => (
              <div key={k} className="rounded-sm bg-white/[0.03] p-2">
                <div className="text-[10.5px] text-faint uppercase">{k}</div>
                <div className="text-[16px] text-ink">{v}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">Not analysed yet.</p>
        )}
        {s && (
          <p className="mt-2 text-[12px] text-muted">
            {s.frameworks.join(' · ') || 'No frameworks detected'} · tests: {s.testRunner ?? 'none detected'} · branch {p.branch ?? '?'} · analysed {p.analyzedAt ? new Date(p.analyzedAt).toLocaleString() : 'never'}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button className="hud-btn !py-0.5" onClick={() => start('analyze', `Analyse ${p.name}`)}>
            Re-analyse
          </button>
          <button className="hud-btn !py-0.5" onClick={() => start('test', 'Run the test suite')} disabled={!s?.checks.some((c) => c.kind === 'test')}>
            Run tests
          </button>
          <button className="hud-btn !py-0.5" onClick={() => start('review', 'Review uncommitted changes', { scope: 'working' })}>
            Review my changes
          </button>
          <button className="hud-btn !py-0.5" onClick={() => start('review', 'Review the last commit', { scope: 'last-commit' })}>
            Review last commit
          </button>
          <label className="ml-auto flex items-center gap-1.5 text-[12px] text-muted">
            <input type="checkbox" checked={p.watching} onChange={(e) => run(call('eng.setWatching', p.id, e.target.checked).then(refresh))} /> Watch for changes
          </label>
          <button className="text-[11px] text-faint hover:text-red-400" onClick={() => confirm(`Disconnect ${p.name}? JARVIS forgets its analysis; your files are not touched.`) && run(call('eng.disconnect', p.id).then(refresh))}>
            disconnect
          </button>
        </div>
      </Card>
      <Card>
        <H>Ask about this codebase</H>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            run(call('eng.answer', p.id, q).then(setAnswer))
          }}
        >
          <input className="hud-input min-w-0 flex-1 !py-1 text-[12.5px]" placeholder="What could break if I change the vault?" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="hud-btn !py-1">Ask</button>
        </form>
        {answer && <pre className="mt-2 max-h-60 overflow-auto text-[11.5px] whitespace-pre-wrap text-ink/85 scroll-thin">{answer}</pre>}
        <p className="mt-2 text-[11px] text-faint">Dependencies, impact, locations and unfinished work are answered from the knowledge graph. Ask JARVIS in chat for anything else.</p>
      </Card>
      <Card className="xl:col-span-2">
        <H>Develop</H>
        <textarea className="hud-input h-20 w-full text-[12.5px]" placeholder="Describe a feature or fix. JARVIS plans it, implements it on its own branch, tests it in the sandbox, reviews it, and asks you before merging." value={objective} onChange={(e) => setObjective(e.target.value)} />
        <div className="mt-2 flex gap-2">
          <button className="hud-btn primary flex items-center gap-1" disabled={objective.trim().length < 5} onClick={() => (start('develop', objective.trim()), setObjective(''))}>
            <Play size={12} /> Start development
          </button>
          <span className="self-center text-[11px] text-faint">Needs an AI provider. Analysis, tests, review and debugging work without one.</span>
        </div>
        <H>Recent tasks</H>
        {tasks.slice(0, 8).map((t) => (
          <button key={t.id} className="flex w-full items-center gap-2 rounded-sm px-1 py-1 text-left text-[12.5px] hover:bg-white/5" onClick={() => open(t.id)}>
            <span className="w-16 shrink-0 text-[10.5px] text-faint uppercase">{t.kind}</span>
            <span className="min-w-0 flex-1 truncate text-ink/90">{t.objective.split('\n')[0]}</span>
            <span className={`shrink-0 text-[11px] ${stageColor(t.stage)}`}>{t.stage}</span>
          </button>
        ))}
        {!tasks.length && <p className="text-[12.5px] text-muted">No tasks yet.</p>}
      </Card>
      <Card>
        <H>Agents</H>
        {agents.map((a) => (
          <div key={a.id} className="mb-1.5 text-[12px]">
            <span className="text-ink">{a.name}</span> <span className="text-muted">— {a.does}</span>
          </div>
        ))}
      </Card>
      {s && s.weaknesses.length > 0 && (
        <Card className="xl:col-span-3">
          <H>Architectural weaknesses</H>
          {s.weaknesses.map((w, i) => (
            <p key={i} className="flex gap-1.5 text-[12.5px] text-amber">
              <CircleAlert size={13} className="mt-0.5 shrink-0" />
              {w}
            </p>
          ))}
        </Card>
      )}
    </div>
  )
}

// ================================ EXPLORER ================================

function Explorer({ p }: { p: EngProject }) {
  const [files, setFiles] = useState<{ path: string; lang: string; lines: number }[]>([])
  const [filter, setFilter] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const [node, setNode] = useState<FileNode | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [impact, setImpact] = useState<{ direct: string[]; transitive: string[]; tests: string[] } | null>(null)
  const [hits, setHits] = useState<{ file: string; line: number; text: string; kind: string }[]>([])
  const tick = useStore((s) => s.engTick)
  useEffect(() => void call('eng.tree', p.id).then(setFiles, () => setFiles([])), [p.id, tick])
  useEffect(() => {
    if (!sel) return
    setNode(null)
    setSrc(null)
    setImpact(null)
    void call('eng.file', p.id, sel).then(setNode, (e) => toast(errText(e), 'error'))
    void call('eng.source', p.id, sel).then(setSrc, () => setSrc(null))
    void call('eng.impact', p.id, [sel]).then(setImpact)
  }, [sel])
  const shown = useMemo(() => files.filter((f) => !filter || f.path.toLowerCase().includes(filter.toLowerCase())).slice(0, 600), [files, filter])
  return (
    <div className="flex min-h-0 flex-1 gap-0" style={{ height: 'calc(100vh - 170px)' }}>
      <aside className="flex w-80 shrink-0 flex-col border-r border-white/10">
        <div className="flex gap-1 p-2">
          <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button
            className="hud-btn !px-1.5 !py-1"
            title="Search symbols and text"
            onClick={() => filter.trim().length > 1 && run(call('eng.search', p.id, filter).then(setHits))}
            aria-label="Search code"
          >
            <Search size={12} />
          </button>
        </div>
        {hits.length > 0 && (
          <div className="max-h-48 overflow-y-auto border-y border-white/10 px-2 py-1 scroll-thin">
            {hits.map((h, i) => (
              <button key={i} className="block w-full truncate text-left text-[11.5px] text-muted hover:text-ink" onClick={() => setSel(h.file)}>
                <span className="text-accent">{h.kind}</span> {h.file}:{h.line} {h.text}
              </button>
            ))}
            <button className="text-[10.5px] text-faint" onClick={() => setHits([])}>
              clear
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 scroll-thin">
          {shown.map((f) => (
            <button key={f.path} onClick={() => setSel(f.path)} className={`block w-full truncate rounded-sm px-1.5 py-0.5 text-left text-[11.5px] ${sel === f.path ? 'bg-accent-soft text-accent' : 'text-ink/80 hover:bg-white/5'}`} title={f.path}>
              {f.path}
            </button>
          ))}
          {files.length > 600 && !filter && <p className="p-1 text-[11px] text-faint">Showing 600 of {files.length}; filter to narrow.</p>}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto p-3 scroll-thin">
        {!sel ? (
          <p className="text-[12.5px] text-muted">Select a file to see what it imports, what depends on it, its symbols and what could break if it changes.</p>
        ) : (
          <>
            <div className="text-[13px] text-ink">{sel}</div>
            {node && (
              <div className="mt-2 grid gap-2 lg:grid-cols-3">
                <Card>
                  <H>Imports ({node.imports.length})</H>
                  {node.imports.map((x) => (
                    <button key={x} className="block truncate text-left text-[11.5px] text-accent hover:underline" onClick={() => setSel(x)}>
                      {x}
                    </button>
                  ))}
                  {node.external.length > 0 && <p className="mt-1 text-[11px] text-faint">Packages: {node.external.join(', ')}</p>}
                </Card>
                <Card>
                  <H>Used by ({node.importedBy.length})</H>
                  {node.importedBy.map((x) => (
                    <button key={x} className="block truncate text-left text-[11.5px] text-accent hover:underline" onClick={() => setSel(x)}>
                      {x}
                    </button>
                  ))}
                </Card>
                <Card>
                  <H>If it changes</H>
                  {impact && (
                    <p className="text-[12px] text-muted">
                      {impact.direct.length} direct and {impact.transitive.length} indirect dependents · {impact.tests.length ? `${impact.tests.length} test file(s) cover it: ${impact.tests.join(', ')}` : 'no tests cover it'}
                    </p>
                  )}
                  <H>Symbols</H>
                  {node.symbols.slice(0, 40).map((s) => (
                    <div key={`${s.name}${s.line}`} className="text-[11.5px] text-muted">
                      {s.exported ? '⬈ ' : ''}
                      <span className="text-ink/90">{s.name}</span> {s.kind} :{s.line}
                    </div>
                  ))}
                </Card>
              </div>
            )}
            {src !== null && (
              <pre className="mt-3 max-h-[60vh] overflow-auto rounded-sm bg-black/40 p-2 text-[11px] leading-relaxed text-ink/85 scroll-thin">
                {src.split('\n').map((l, i) => `${String(i + 1).padStart(4)}  ${l}`).join('\n')}
              </pre>
            )}
          </>
        )}
      </section>
    </div>
  )
}

// ================================ ARCHITECTURE ================================

function Architecture({ p }: { p: EngProject }) {
  const s = p.summary
  if (!s) return <p className="p-4 text-[12.5px] text-muted">Not analysed yet.</p>
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-2">
      <Card className="xl:col-span-2">
        <H>Modules and dependencies</H>
        <div className="grid gap-1.5 md:grid-cols-2">
          {s.modules.slice(0, 30).map((m) => (
            <div key={m.dir} className="rounded-sm border border-white/5 p-2 text-[12px]">
              <div className="text-ink">
                {m.dir} <span className="text-[10.5px] text-faint">{m.files} files</span>
              </div>
              {m.dependsOn.length > 0 && (
                <div className="mt-0.5 text-muted">
                  <ChevronRight size={11} className="inline" /> uses {m.dependsOn.join(', ')}
                </div>
              )}
              {m.dependedOnBy.length > 0 && <div className="text-faint">used by {m.dependedOnBy.join(', ')}</div>}
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <H>Entry points</H>
        {s.entryPoints.map((e) => (
          <div key={e} className="text-[12px] text-ink/85">
            {e}
          </div>
        ))}
        <H>Checks JARVIS may run (sandboxed)</H>
        {s.checks.map((c) => (
          <div key={c.id} className="text-[12px] text-muted">
            <span className="text-ink/85">{c.label}</span> — <code className="text-[11px]">{c.argv.join(' ')}</code>
          </div>
        ))}
        {!s.checks.length && <p className="text-[12px] text-muted">No test, typecheck, lint or build command detected.</p>}
      </Card>
      <Card>
        <H>External integrations</H>
        {s.integrations.slice(0, 30).map((i) => (
          <div key={i.host} className="text-[12px]">
            <span className="text-ink/85">{i.host}</span> <span className="text-faint">{i.files.slice(0, 3).join(', ')}</span>
          </div>
        ))}
        {!s.integrations.length && <p className="text-[12px] text-muted">None found.</p>}
      </Card>
      <Card>
        <H>Database tables ({s.tables.length})</H>
        <p className="text-[12px] text-ink/85">{s.tables.map((t) => t.name).join(', ') || 'None found.'}</p>
      </Card>
      <Card>
        <H>API surface ({s.endpoints.length})</H>
        <div className="max-h-64 overflow-y-auto scroll-thin">
          {s.endpoints.slice(0, 300).map((e, i) => (
            <div key={i} className="text-[11.5px] text-muted">
              <span className="text-ink/85">{e.name}</span> {e.file}:{e.line}
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

// ================================ ACTIVITY ================================

function DiffView({ patch }: { patch: string }) {
  if (!patch.trim()) return <p className="text-[12px] text-muted">No changes.</p>
  return (
    <pre className="max-h-[50vh] overflow-auto rounded-sm bg-black/40 p-2 text-[11px] leading-relaxed scroll-thin">
      {patch.split('\n').map((l, i) => (
        <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'bg-green-500/10 text-green-300' : l.startsWith('-') && !l.startsWith('---') ? 'bg-red-500/10 text-red-300' : l.startsWith('@@') ? 'text-accent' : l.startsWith('diff --git') ? 'mt-2 font-semibold text-ink' : 'text-ink/70'}>
          {l || ' '}
        </div>
      ))}
    </pre>
  )
}

function Activity({ tasks, selected, select }: { tasks: EngTask[]; selected: number | null; select: (id: number) => void }) {
  const t = tasks.find((x) => x.id === selected) ?? tasks[0] ?? null
  const [events, setEvents] = useState<EngEvent[]>([])
  const [live, setLive] = useState<string[]>([])
  const [patch, setPatch] = useState<{ patch: string; files: { status: string; path: string }[] } | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setEvents([])
    setLive([])
    setPatch(null)
    if (!t) return
    void call('eng.events', t.id, 0).then(setEvents)
    if (t.branch) void call('eng.diff', t.id).then(setPatch)
    return window.jarvis.on((e) => {
      if (e.type === 'eng-event' && e.event.taskId === t.id) setEvents((xs) => (xs.some((x) => x.id === e.event.id) ? xs : [...xs, e.event]))
      if (e.type === 'eng-terminal' && e.taskId === t.id) setLive((xs) => [...xs.slice(-400), e.line])
    })
  }, [t?.id])
  useEffect(() => {
    if (t?.branch && (t.stage === 'awaiting-approval' || t.stage === 'reviewing' || t.stage === 'testing')) void call('eng.diff', t.id).then(setPatch)
  }, [t?.stage])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [live.length])
  const files = events.filter((e) => e.file)
  return (
    <div className="flex min-h-0" style={{ height: 'calc(100vh - 170px)' }}>
      <aside className="w-72 shrink-0 overflow-y-auto border-r border-white/10 p-2 scroll-thin">
        {tasks.map((x) => (
          <button key={x.id} onClick={() => select(x.id)} className={`mb-0.5 block w-full rounded-sm px-2 py-1.5 text-left ${t?.id === x.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
            <div className="line-clamp-2 text-[12px] text-ink/90">
              <span className="text-[10px] text-faint uppercase">{x.kind} </span>
              {x.objective.split('\n')[0]}
            </div>
            <div className={`text-[10.5px] ${stageColor(x.stage)}`}>
              {!DONE.includes(x.stage) && x.stage !== 'awaiting-approval' && <Loader2 size={9} className="mr-1 inline animate-spin" />}
              {x.stage}
              {x.agent ? ` · ${x.agent}` : ''}
            </div>
          </button>
        ))}
        {!tasks.length && <p className="p-2 text-[12px] text-faint">No tasks yet.</p>}
      </aside>
      {t ? (
        <section className="min-w-0 flex-1 overflow-y-auto p-3 scroll-thin">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] text-ink">{t.objective.split('\n')[0]}</span>
            <span className={`text-[12px] ${stageColor(t.stage)}`}>{t.stage}</span>
            {t.branch && (
              <span className="flex items-center gap-1 text-[11.5px] text-muted">
                <GitBranch size={11} /> {t.branch}
              </span>
            )}
            <span className="ml-auto flex gap-1.5">
              {!DONE.includes(t.stage) && t.stage !== 'awaiting-approval' && (
                <button className="hud-btn danger !py-0.5" onClick={() => run(call('eng.cancel', t.id))}>
                  <X size={11} className="inline" /> Stop
                </button>
              )}
              {t.stage === 'awaiting-approval' && (
                <button className="hud-btn primary flex items-center gap-1 !py-0.5" onClick={() => run(call('eng.createTask', t.projectId, 'merge', `Merge ${t.branch}`, { taskRef: t.id }), 'You will be asked to approve the merge.')}>
                  <GitMerge size={11} /> Merge into my branch…
                </button>
              )}
              {t.rollbackAvailable && (
                <button className="hud-btn flex items-center gap-1 !py-0.5" onClick={() => confirm(`Discard ${t.branch}? This deletes JARVIS’s branch and worktree; your branches are not touched.`) && run(call('eng.createTask', t.projectId, 'rollback', `Discard ${t.branch}`, { taskRef: t.id }), 'Rolling back…')}>
                  <Undo2 size={11} /> Discard (rollback)
                </button>
              )}
            </span>
          </div>
          {t.error && <p className="mt-2 text-[12.5px] text-red-400">{t.error}</p>}
          <div className="mt-3 grid gap-3 xl:grid-cols-2">
            <Card>
              <H>Timeline</H>
              <div className="max-h-80 overflow-y-auto scroll-thin">
                {events
                  .filter((e) => e.kind !== 'terminal')
                  .map((e) => (
                    <div key={e.id} className="border-l border-white/10 py-0.5 pl-2 text-[11.5px]">
                      <span className="data text-[10px] text-faint">{new Date(e.at).toLocaleTimeString()}</span> <span className={e.kind === 'error' ? 'text-red-400' : e.kind === 'stage' ? 'text-accent' : 'text-muted'}>{e.kind}</span>
                      {e.agent && <span className="text-faint"> · {e.agent}</span>}
                      <div className="whitespace-pre-wrap text-ink/85">{e.text.slice(0, 1500)}</div>
                    </div>
                  ))}
              </div>
            </Card>
            <Card>
              <H>Terminal (sandboxed, live)</H>
              <pre className="max-h-80 overflow-auto rounded-sm bg-black/50 p-2 text-[10.5px] leading-snug text-green-200/90 scroll-thin">
                {[...events.filter((e) => e.kind === 'terminal').map((e) => e.text), ...live].join('\n').slice(-30000) || '(no terminal activity)'}
                <div ref={end} />
              </pre>
            </Card>
          </div>
          {files.length > 0 && (
            <Card className="mt-3">
              <H>Files inspected and modified</H>
              <div className="flex flex-wrap gap-1">
                {[...new Map(files.map((f) => [`${f.kind}${f.file}`, f])).values()].map((f) => (
                  <span key={f.id} className={`rounded-sm px-1.5 py-0.5 text-[11px] ${f.kind === 'write' ? 'bg-amber/15 text-amber' : 'bg-white/5 text-muted'}`}>
                    {f.kind === 'write' ? '✎ ' : ''}
                    {f.file}
                  </span>
                ))}
              </div>
            </Card>
          )}
          {t.tests && (
            <Card className="mt-3">
              <H>Tests</H>
              <p className={`text-[13px] ${t.tests.ok ? 'text-green-400' : 'text-red-400'}`}>
                {t.tests.ok ? <Check size={13} className="inline" /> : <X size={13} className="inline" />} {t.tests.runner === 'unknown' ? 'The test command failed before reporting results' : `${t.tests.passed} passed · ${t.tests.failed} failed · ${t.tests.skipped} skipped (${t.tests.runner})`}
              </p>
              {t.tests.failures.slice(0, 8).map((f, i) => (
                <p key={i} className="text-[11.5px] text-red-300">
                  {f.name}: {f.message}
                </p>
              ))}
            </Card>
          )}
          {t.findings.length > 0 && <Findings findings={t.findings} />}
          {patch && (
            <Card className="mt-3">
              <H>Changes on {t.branch} ({patch.files.length} file(s))</H>
              <DiffView patch={patch.patch} />
            </Card>
          )}
          {t.report && (
            <Card className="mt-3">
              <H>Report</H>
              <div className="prose-hud text-[12.5px]">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{t.report}</ReactMarkdown>
              </div>
            </Card>
          )}
        </section>
      ) : (
        <p className="p-4 text-[12.5px] text-muted">No tasks yet.</p>
      )}
    </div>
  )
}

function Findings({ findings }: { findings: EngTask['findings'] }) {
  return (
    <Card className="mt-3">
      <H>Review findings ({findings.length})</H>
      {findings.map((f, i) => (
        <div key={i} className="mb-1 text-[12px]">
          <span className={`mr-1.5 rounded-sm px-1 text-[10px] uppercase ${sev(f.severity)}`}>{f.severity}</span>
          <span className="text-ink/90">
            {f.file}
            {f.line ? `:${f.line}` : ''}
          </span>{' '}
          <span className="text-muted">— {f.message}</span> <span className="text-faint">{f.recommendation}</span>
        </div>
      ))}
    </Card>
  )
}

function TaskList({ p, tasks, kind, open }: { p: EngProject; tasks: EngTask[]; kind: 'test' | 'review'; open: (id: number) => void }) {
  const [files, setFiles] = useState('')
  return (
    <div className="p-4">
      <Card>
        <H>{kind === 'test' ? 'Run tests in the sandbox' : 'Review code'}</H>
        {kind === 'test' ? (
          <div className="flex flex-wrap gap-2">
            <input className="hud-input min-w-[260px] flex-1 !py-1 text-[12.5px]" placeholder="Changed files (optional) — only the tests affected by them run" value={files} onChange={(e) => setFiles(e.target.value)} />
            <button className="hud-btn primary" onClick={() => run(call('eng.createTask', p.id, 'test', files.trim() ? `Tests affected by ${files.trim()}` : 'Run the test suite', { files: files.split(/[,\s]+/).filter(Boolean) }).then((t) => open(t.id)))}>
              Run
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button className="hud-btn" onClick={() => run(call('eng.createTask', p.id, 'review', 'Review uncommitted changes', { scope: 'working' }).then((t) => open(t.id)))}>
              Review my uncommitted changes
            </button>
            <button className="hud-btn" onClick={() => run(call('eng.createTask', p.id, 'review', 'Review the last commit', { scope: 'last-commit' }).then((t) => open(t.id)))}>
              Review the last commit
            </button>
          </div>
        )}
      </Card>
      <div className="mt-3 space-y-2">
        {tasks.map((t) => (
          <Card key={t.id}>
            <button className="flex w-full items-center gap-2 text-left" onClick={() => open(t.id)}>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{t.objective.split('\n')[0]}</span>
              <span className={`text-[11px] ${stageColor(t.stage)}`}>{t.stage}</span>
              <span className="text-[10.5px] text-faint">{new Date(t.createdAt).toLocaleString()}</span>
            </button>
            {t.tests && (
              <p className={`text-[12px] ${t.tests.ok ? 'text-green-400' : 'text-red-400'}`}>
                {t.tests.runner === 'unknown' ? 'No test summary could be read — see the terminal output' : `${t.tests.passed} passed · ${t.tests.failed} failed · ${t.tests.skipped} skipped`}
              </p>
            )}
            {kind === 'review' && t.findings.length > 0 && <p className="text-[12px] text-muted">{t.findings.length} finding(s): {t.findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length} serious</p>}
          </Card>
        ))}
        {!tasks.length && <p className="text-[12.5px] text-muted">None yet.</p>}
      </div>
    </div>
  )
}

// ================================ ISSUES ================================

function Issues({ p, open }: { p: EngProject; open: (id: number) => void }) {
  const [bugs, setBugs] = useState<Bug[]>([])
  const [err, setErr] = useState('')
  const [fix, setFix] = useState(false)
  const tick = useStore((s) => s.engTick)
  useEffect(() => void call('eng.bugs', p.id).then(setBugs), [p.id, tick])
  const s = p.summary
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-2">
      <Card>
        <H>Debug an error</H>
        <textarea className="hud-input h-28 w-full font-mono text-[11.5px]" placeholder="Paste an error message and stack trace" value={err} onChange={(e) => setErr(e.target.value)} />
        <div className="mt-2 flex items-center gap-3">
          <button className="hud-btn primary" disabled={err.trim().length < 5} onClick={() => run(call('eng.createTask', p.id, 'debug', `Debug: ${err.trim().split('\n')[0].slice(0, 120)}`, { error: err, fix }).then((t) => (setErr(''), open(t.id))))}>
            Investigate
          </button>
          <label className="flex items-center gap-1.5 text-[12px] text-muted">
            <input type="checkbox" checked={fix} onChange={(e) => setFix(e.target.checked)} /> then develop a fix (needs AI)
          </label>
        </div>
        <H>Bug history</H>
        {bugs.map((b) => (
          <div key={b.id} className="mb-2 rounded-sm border border-white/10 p-2 text-[12px]">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-ink">{b.title}</span>
              <select className="hud-input !py-0 text-[11px]" value={b.status} onChange={(e) => run(call('eng.updateBug', b.id, { status: e.target.value as Bug['status'] }))}>
                {['open', 'investigating', 'fixed', 'wont-fix'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </div>
            <div className="text-faint">{b.components.join(', ')}</div>
            {b.rootCause && <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-muted">{b.rootCause}</p>}
            {b.fix && <p className="text-green-400/80">Fix: {b.fix}</p>}
            {b.taskId && (
              <button className="text-[11px] text-accent hover:underline" onClick={() => open(b.taskId!)}>
                investigation
              </button>
            )}
          </div>
        ))}
        {!bugs.length && <p className="text-[12px] text-muted">No bugs recorded.</p>}
      </Card>
      <div className="space-y-3">
        <Card>
          <H>Unfinished work ({s?.markers.length ?? 0})</H>
          <div className="max-h-72 overflow-y-auto scroll-thin">
            {s?.markers.slice(0, 200).map((m, i) => (
              <div key={i} className="text-[11.5px]">
                <span className="text-amber">{m.kind}</span> <span className="text-ink/85">{m.file}:{m.line}</span> <span className="text-muted">{m.text}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <H>Duplicated code ({s?.duplicates.length ?? 0})</H>
          {s?.duplicates.slice(0, 20).map((d, i) => (
            <div key={i} className="text-[11.5px] text-muted">
              {d.lines} lines: {d.files.map((f) => `${f.file}:${f.line}`).join(' ≈ ')}
            </div>
          ))}
        </Card>
      </div>
    </div>
  )
}

// ================================ HISTORY ================================

function HistoryView({ tasks, projects, open }: { tasks: EngTask[]; projects: EngProject[]; open: (id: number) => void }) {
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const tick = useStore((s) => s.autonomyTick)
  useEffect(() => void call('auto.audit', null).then(setAudit), [tick])
  const name = (id: number) => projects.find((p) => p.id === id)?.name ?? `#${id}`
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-2">
      <Card>
        <H>Development history</H>
        {tasks.map((t) => (
          <button key={t.id} className="flex w-full items-center gap-2 py-0.5 text-left text-[12px] hover:bg-white/5" onClick={() => open(t.id)}>
            <span className="w-20 shrink-0 text-[10.5px] text-faint">{new Date(t.createdAt).toLocaleDateString()}</span>
            <span className="w-24 shrink-0 truncate text-muted">{name(t.projectId)}</span>
            <span className="min-w-0 flex-1 truncate text-ink/90">
              {t.kind}: {t.objective.split('\n')[0]}
            </span>
            <span className={`text-[11px] ${stageColor(t.stage)}`}>{t.stage}</span>
          </button>
        ))}
      </Card>
      <Card>
        <H>What JARVIS did on its own (audit trail)</H>
        <div className="max-h-[70vh] overflow-y-auto scroll-thin">
          {audit.map((a) => (
            <div key={a.id} className="border-b border-white/5 py-1 text-[11.5px]">
              <span className="text-faint">{new Date(a.at).toLocaleString()}</span> <span className={`rounded-sm px-1 text-[10px] uppercase ${a.level === 'low' ? 'bg-white/5 text-muted' : a.level === 'medium' ? 'bg-amber/15 text-amber' : 'bg-red-500/15 text-red-400'}`}>{a.level}</span> <span className={a.result === 'done' ? 'text-green-400' : a.result === 'running' ? 'text-accent' : 'text-red-400'}>{a.result}</span>
              <div className="text-ink/90">{a.what}</div>
              <div className="text-faint">
                Why: {a.why}
                {a.files.length ? ` · files: ${a.files.slice(0, 4).join(', ')}` : ''}
                {a.tests ? ` · tests: ${a.tests}` : ''}
                {a.rollback ? ` · undo: ${a.rollback}` : ''}
              </div>
            </div>
          ))}
          {!audit.length && <p className="text-[12px] text-muted">Nothing yet.</p>}
        </div>
      </Card>
    </div>
  )
}

