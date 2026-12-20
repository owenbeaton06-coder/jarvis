import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, ChevronDown, Download, ExternalLink, FileText, Loader2, NotebookPen, Pencil, Play, Plus, Save, Search, Square, Trash2, X } from 'lucide-react'
import type { DeckTab } from '../state/store'
import type { Episode, Memory, MemoryRevision, Note, Priority, Report, ReportKind, Task } from '@shared/types'
import { Empty, Panel } from '../components/Panel'
import { load, send, toast, useStore } from '../state/store'
import { exportReportPdf } from '../lib/exportPdf'
import { call, errText } from '../lib/rpc'
import { fmtDay, fmtTime, relDue } from '../lib/format'
import { Projects } from './Projects'
import type { VideoCard } from '@shared/video'
import { fmtTime as fmtClock } from '@shared/video'
import { Notifications } from './Notifications'

/** `only` limits it to some tabs (the phone app splits them between its sections). */
export function IntelCentre({ className = '', only, title = 'Intelligence centre' }: { className?: string; only?: DeckTab[]; title?: string }) {
  const picked = useStore((s) => s.deckTab)
  // A tab this panel doesn't have (e.g. one the Mac's home deck uses) falls back to the first one.
  const has = only ?? (['tasks', 'notes', 'projects', 'memory', 'intel', 'alerts', 'activity'] as DeckTab[])
  const tab = has.includes(picked) ? picked : has[0]
  const nTasks = useStore((s) => s.tasks.length)
  const nNotes = useStore((s) => s.notes.length)
  const nMem = useStore((s) => s.memStats.memories)
  const memPending = useStore((s) => s.memPending)
  const running = useStore((s) => s.reports.some((r) => r.status === 'running'))
  const nProjects = useStore((s) => s.projects.filter((p) => p.status === 'active').length)
  const unread = useStore((s) => s.notifications.filter((n) => !n.readAt).length)
  const tabs: { id: DeckTab; label: string; n?: number | string }[] = [
    { id: 'tasks', label: 'Tasks', n: nTasks || undefined },
    { id: 'notes', label: 'Notes', n: nNotes || undefined },
    { id: 'projects', label: 'Projects', n: nProjects || undefined },
    { id: 'memory', label: 'Memory', n: memPending ? `${memPending}?` : nMem || undefined },
    { id: 'intel', label: 'Intel', n: running ? '●' : undefined },
    { id: 'alerts', label: 'Alerts', n: unread ? `${unread}!` : undefined },
    { id: 'activity', label: 'Activity' }
  ]
  return (
    <Panel
      title={title}
      code="04"
      className={`${className ?? ''} ${tab === 'alerts' ? 'surface-notifications' : ''}`}
      bodyClass="min-h-0 flex flex-col"
      right={
        <nav className="flex min-w-0 gap-0.5 overflow-x-auto scroll-thin">
          {tabs.filter((t) => !only || only.includes(t.id)).map((t) => (
            <button key={t.id} onClick={() => useStore.setState({ deckTab: t.id })} className={`shrink-0 rounded-sm px-2 py-0.5 font-display text-[9.5px] tracking-[0.16em] uppercase transition ${tab === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t.label}
              {t.n !== undefined && (
                <span className={`data ml-1 text-[9px] ${t.n === '●' ? 'animate-pulse text-amber' : String(t.n).endsWith('?') || String(t.n).endsWith('!') ? 'text-amber' : 'opacity-70'}`} title={String(t.n).endsWith('?') ? 'Memories awaiting your review' : undefined}>
                  {t.n}
                </span>
              )}
            </button>
          ))}
        </nav>
      }
    >
      {tab === 'tasks' && <Tasks />}
      {tab === 'notes' && <Notes />}
      {tab === 'memory' && <Memories />}
      {tab === 'projects' && <Projects />}
      {tab === 'intel' && <Intel />}
      {tab === 'alerts' && <Notifications />}
      {tab === 'activity' && <ActivityLog />}
    </Panel>
  )
}

const SearchBox = (p: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) => (
  <div className={`relative ${p.className ?? 'flex-1'}`}>
    <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
    <input className="hud-input w-full !py-1.5 !pl-8" placeholder={p.placeholder} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  </div>
)

const Toolbar = (p: { children: React.ReactNode }) => <div className="flex flex-wrap items-center gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">{p.children}</div>

const FilterChip = (p: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button onClick={p.onClick} className={`rounded-sm border px-2 py-0.5 text-[11.5px] transition ${p.active ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>
    {p.children}
  </button>
)

// ------------------------------- TASKS -------------------------------

const PRIO_COLOR: Record<Priority, string> = { critical: 'text-crimson border-crimson/50', high: 'text-amber border-amber/50', medium: 'text-accent border-[rgba(var(--accent-rgb),0.4)]', low: 'text-muted border-faint' }

function Tasks() {
  const tasks = useStore((s) => s.tasks)
  const done = useStore((s) => s.doneTasks)
  const lists = useStore((s) => s.taskLists)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [due, setDue] = useState('')
  const [list, setList] = useState('Inbox')
  const [filter, setFilter] = useState<'open' | 'today' | 'overdue' | 'done'>('open')
  const [listFilter, setListFilter] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Task[] | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)

  useEffect(() => {
    if (!q.trim()) return setResults(null)
    const t = setTimeout(() => call('tasks.search', q).then(setResults), 180)
    return () => clearTimeout(t)
  }, [q, tasks, done])

  const add = async () => {
    if (!title.trim()) return
    try {
      await call('tasks.add', { title, priority, dueAt: due || null, list: list || 'Inbox' })
      setTitle('')
      setDue('')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const endOfDay = new Date()
  endOfDay.setHours(23, 59, 59, 999)
  let shown: Task[] = results ?? (filter === 'done' ? done : tasks)
  if (!results && filter === 'today') shown = shown.filter((t) => t.dueAt && Date.parse(t.dueAt) <= endOfDay.getTime())
  if (!results && filter === 'overdue') shown = shown.filter((t) => t.dueAt && Date.parse(t.dueAt) < Date.now())
  if (listFilter) shown = shown.filter((t) => t.list === listFilter)
  const groups = useMemo(() => {
    const m = new Map<string, Task[]>()
    for (const t of shown) m.set(t.list, [...(m.get(t.list) ?? []), t])
    return [...m.entries()]
  }, [shown])
  const allLists = [...new Set(['Inbox', ...lists])]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar>
        <input className="hud-input min-w-[160px] flex-1 !py-1.5" placeholder="New task…  (or tell JARVIS)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <select className="hud-input !py-1.5 text-sm" value={priority} onChange={(e) => setPriority(e.target.value as Priority)} title="Priority">
          {(['low', 'medium', 'high', 'critical'] as Priority[]).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <input className="hud-input w-24 !py-1.5 text-sm" list="task-lists" value={list} onChange={(e) => setList(e.target.value)} placeholder="List" title="List / project" />
        <datalist id="task-lists">{allLists.map((l) => <option key={l} value={l} />)}</datalist>
        <input type="datetime-local" className="hud-input data !py-1.5 text-[12px]" value={due} onChange={(e) => setDue(e.target.value)} title="Deadline" />
        <button className="hud-btn primary" onClick={add} title="Add task">
          <Plus size={14} />
        </button>
      </Toolbar>
      <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-2">
        {(['open', 'today', 'overdue', 'done'] as const).map((f) => (
          <FilterChip key={f} active={filter === f && !results} onClick={() => (setFilter(f), setQ(''))}>
            {f === 'open' ? 'Open' : f === 'today' ? 'Due today' : f === 'overdue' ? 'Overdue' : 'Completed'}
          </FilterChip>
        ))}
        <span className="mx-1 h-4 w-px bg-white/10" />
        {allLists.length > 1 &&
          allLists.map((l) => (
            <FilterChip key={l} active={listFilter === l} onClick={() => setListFilter(listFilter === l ? null : l)}>
              {l}
            </FilterChip>
          ))}
        <SearchBox value={q} onChange={setQ} placeholder="Search tasks…" className="ml-auto w-44" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {shown.length === 0 && <Empty>{q ? 'No tasks match.' : filter === 'done' ? 'Nothing completed yet.' : filter === 'open' ? 'Task list is clear. Suspiciously so.' : 'Nothing here.'}</Empty>}
        {groups.map(([g, items]) => (
          <div key={g} className="mb-1.5">
            {(groups.length > 1 || g !== 'Inbox') && <div className="hud-label-sm mt-1.5 mb-0.5">{g}</div>}
            {items.map((t) =>
              editing?.id === t.id ? (
                <div key={t.id} className="flex flex-wrap gap-1.5 py-1.5">
                  <input className="hud-input flex-1 !py-1" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} autoFocus />
                  <select className="hud-input !py-1 text-sm" value={editing.priority} onChange={(e) => setEditing({ ...editing, priority: e.target.value as Priority })}>
                    {(['low', 'medium', 'high', 'critical'] as Priority[]).map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  <input className="hud-input w-24 !py-1 text-sm" list="task-lists" value={editing.list} onChange={(e) => setEditing({ ...editing, list: e.target.value })} />
                  <input type="datetime-local" className="hud-input data !py-1 text-[12px]" value={editing.dueAt?.slice(0, 16) ?? ''} onChange={(e) => setEditing({ ...editing, dueAt: e.target.value || null })} />
                  <button className="hud-btn primary !px-2" onClick={async () => (await call('tasks.update', t.id, { title: editing.title, priority: editing.priority, list: editing.list || 'Inbox', dueAt: editing.dueAt }), setEditing(null))}>
                    <Save size={13} />
                  </button>
                  <button className="hud-btn !px-2" onClick={() => setEditing(null)}>
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <TaskRow key={t.id} t={t} onEdit={() => setEditing(t)} />
              )
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function TaskRow({ t, onEdit }: { t: Task; onEdit: () => void }) {
  const d = relDue(t.dueAt)
  return (
    <div className="group flex items-center gap-2.5 border-b border-white/[0.03] py-1.5">
      <button onClick={() => call('tasks.complete', t.id, !t.completedAt)} className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border ${t.completedAt ? 'border-ok bg-ok/20 text-ok' : 'border-[rgba(var(--accent-rgb),0.5)] hover:bg-accent-soft'}`} title={t.completedAt ? 'Reopen' : 'Complete'}>
        {t.completedAt && <Check size={11} />}
      </button>
      <span className={`flex-1 truncate text-[14px] ${t.completedAt ? 'text-muted line-through' : 'text-ink'}`} title={t.notes ?? t.title}>
        {t.title}
      </span>
      {d && !t.completedAt && <span className={`data text-[11px] ${d.overdue ? 'text-crimson' : 'text-muted'}`}>{d.label}</span>}
      <span className={`rounded-sm border px-1 font-display text-[8.5px] tracking-[0.14em] uppercase ${PRIO_COLOR[t.priority]}`}>{t.priority}</span>
      <button className="msg-actions text-faint hover:text-accent" onClick={onEdit} title="Edit">
        <Pencil size={12} />
      </button>
      <button className="msg-actions text-faint hover:text-crimson" onClick={() => call('tasks.delete', t.id)} title="Delete">
        <Trash2 size={12} />
      </button>
    </div>
  )
}

// ------------------------------- NOTES -------------------------------

function Notes() {
  const notes = useStore((s) => s.notes)
  const categories = useStore((s) => s.noteCategories)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string | null>(null)
  const [results, setResults] = useState<Note[] | null>(null)
  const [edit, setEdit] = useState<{ id: number | null; title: string; body: string; tags: string; category: string } | null>(null)
  const [preview, setPreview] = useState<Note | null>(null)
  useEffect(() => {
    if (!q.trim()) return setResults(null)
    const t = setTimeout(() => call('notes.search', q).then(setResults), 180)
    return () => clearTimeout(t)
  }, [q, notes])
  const save = async () => {
    if (!edit || !edit.title.trim()) return
    const tags = edit.tags.split(',').map((t) => t.trim()).filter(Boolean)
    try {
      if (edit.id) await call('notes.update', edit.id, { title: edit.title, body: edit.body, tags, category: edit.category || 'General' })
      else await call('notes.add', { title: edit.title, body: edit.body, tags, category: edit.category || 'General' })
      setEdit(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  if (edit)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2.5">
        <div className="flex gap-1.5">
          <input className="hud-input flex-1 !py-1.5" placeholder="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} autoFocus />
          <input className="hud-input w-32 !py-1.5 text-sm" list="note-cats" placeholder="Category" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} />
          <datalist id="note-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          <input className="hud-input w-36 !py-1.5 text-sm" placeholder="tags, comma separated" value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} />
          <button className="hud-btn primary" onClick={save} title="Save">
            <Save size={14} />
          </button>
          <button className="hud-btn" onClick={() => setEdit(null)} title="Cancel">
            <X size={14} />
          </button>
        </div>
        <textarea className="hud-input data min-h-0 flex-1 resize-none text-[13px] scroll-thin" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder="Markdown…" />
      </div>
    )
  if (preview)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <Toolbar>
          <button className="hud-btn !px-2" onClick={() => setPreview(null)}>
            <X size={13} />
          </button>
          <span className="flex-1 truncate text-[14px] text-ink">{preview.title}</span>
          <span className="chip text-accent">{preview.category}</span>
          <button className="hud-btn" onClick={() => (setEdit({ id: preview.id, title: preview.title, body: preview.body, tags: preview.tags.join(', '), category: preview.category }), setPreview(null))}>
            <Pencil size={12} className="mr-1 inline" /> Edit
          </button>
          <button className="hud-btn" onClick={() => (useStore.setState({ draft: `Summarize my note #${preview.id} "${preview.title}".` }), setPreview(null))}>
            Summarize
          </button>
        </Toolbar>
        <div className="md selectable min-h-0 flex-1 overflow-y-auto p-3.5 text-[14px] scroll-thin">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
            {preview.body}
          </ReactMarkdown>
        </div>
      </div>
    )
  let list = results ?? notes
  if (cat) list = list.filter((n) => n.category === cat)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar>
        <SearchBox value={q} onChange={setQ} placeholder="Search notes…" />
        <button className="hud-btn primary" onClick={() => setEdit({ id: null, title: '', body: '', tags: '', category: cat ?? 'General' })} title="New note">
          <Plus size={14} />
        </button>
      </Toolbar>
      {categories.length > 1 && (
        <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
          <FilterChip active={!cat} onClick={() => setCat(null)}>
            All
          </FilterChip>
          {categories.map((c) => (
            <FilterChip key={c} active={cat === c} onClick={() => setCat(cat === c ? null : c)}>
              {c}
            </FilterChip>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {list.length === 0 && <Empty>{q ? 'No notes match.' : 'No notes yet. Ask JARVIS to take one, save a reply from Comms, or add your own.'}</Empty>}
        {list.map((n) => (
          <div key={n.id} className="group cursor-pointer border-b border-white/[0.03] py-1.5" onClick={() => setPreview(n)}>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate text-[14px] text-ink">{n.title}</span>
              <span className="text-[10.5px] text-accent/80">{n.category}</span>
              {n.tags.slice(0, 3).map((t) => (
                <span key={t} className="rounded-sm bg-accent-soft px-1 text-[10px] text-accent">
                  {t}
                </span>
              ))}
              <span className="data text-[10px] text-faint">{fmtDay(n.updatedAt)}</span>
              <button
                className="msg-actions text-faint hover:text-crimson"
                onClick={(e) => {
                  e.stopPropagation()
                  if (confirm(`Delete note “${n.title}”?`)) void call('notes.delete', n.id)
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
            <div className="truncate text-[12px] text-muted">{n.body.replace(/\s+/g, ' ').slice(0, 180)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ------------------------------- MEMORY -------------------------------

const MEM_CATS = ['preference', 'habit', 'person', 'project', 'decision', 'objective', 'workflow', 'instruction', 'fact', 'general']
const catLabel = (c: string) => (c === 'preference' ? 'Preferences' : c === 'general' ? 'General' : c[0].toUpperCase() + c.slice(1) + 's')
const IMPORTANCE = ['', 'Minor', 'Normal', 'Important']

function ImportanceDots({ m }: { m: Memory }) {
  const next = ((m.importance % 3) + 1) as 1 | 2 | 3
  return (
    <button className="flex shrink-0 gap-[2px] px-0.5" onClick={() => call('memory.update', m.id, { importance: next })} title={`Importance: ${IMPORTANCE[m.importance]} (click to change)`} aria-label={`Importance ${IMPORTANCE[m.importance]}`}>
      {[1, 2, 3].map((i) => (
        <span key={i} className={`h-[5px] w-[5px] rounded-full ${i <= m.importance ? (m.importance === 3 ? 'bg-amber' : 'bg-accent/80') : 'bg-white/10'}`} />
      ))}
    </button>
  )
}

function ProjectBadge({ id }: { id: number }) {
  const name = useStore((s) => s.projects.find((p) => p.id === id)?.name)
  return name ? (
    <span className="shrink-0 rounded-sm border border-[rgba(var(--accent-rgb),0.3)] px-1 text-[9.5px] text-accent/90" title="Linked project">
      {name}
    </span>
  ) : null
}

const REVISION_LABEL: Record<MemoryRevision['kind'], string> = { created: 'Learned', corrected: 'Corrected', confirmed: 'Confirmed', superseded: 'Replaced', conflict: 'Contradicted', approved: 'Approved', linked: 'Linked' }

/** One memory's history: when it was learned, confirmed, corrected or replaced, and from what. */
function MemoryHistory({ id }: { id: number }) {
  const [revs, setRevs] = useState<MemoryRevision[] | null>(null)
  useEffect(() => void call('memory.history', id).then((r) => setRevs(r.revisions), () => setRevs([])), [id])
  if (!revs) return <Loader2 size={12} className="m-2 animate-spin text-accent" />
  return (
    <div className="mb-1.5 ml-[84px] border-l border-[rgba(var(--accent-rgb),0.2)] pl-2.5">
      {revs.map((r) => (
        <div key={r.id} className="text-[11.5px] leading-snug">
          <span className="data text-faint">{fmtDay(r.at)} {fmtTime(r.at)}</span> <span className="text-accent/90">{REVISION_LABEL[r.kind]}</span>
          <span className="text-muted">
            {r.source ? ` · ${r.source === 'extracted' ? 'inferred from a conversation' : r.source === 'user' ? 'from you' : r.source}` : ''}
            {r.reason ? ` · ${r.reason}` : ''}
          </span>
          {r.before && r.kind !== 'created' && <div className="text-faint line-through">{r.before}</div>}
          {r.after && r.kind !== 'created' && r.after !== r.before && <div className="text-ink/80">{r.after}</div>}
        </div>
      ))}
    </div>
  )
}

/** What JARVIS learned, corrected and replaced over time (optionally for one project). */
function MemoryTimeline() {
  const projects = useStore((s) => s.projects)
  const [project, setProject] = useState<number | null>(null)
  const [rows, setRows] = useState<Awaited<ReturnType<typeof window.jarvis.call<'memory.timeline'>>>>([])
  const memories = useStore((s) => s.memories)
  useEffect(() => void call('memory.timeline', project ? { projectId: project } : undefined).then(setRows, () => undefined), [project, memories])
  const days = new Map<string, typeof rows>()
  for (const r of rows) days.set(r.at.slice(0, 10), [...(days.get(r.at.slice(0, 10)) ?? []), r])
  return (
    <>
      <div className="flex items-center gap-2 py-1.5 text-[11.5px] text-muted">
        What JARVIS learned and changed, newest first.
        <select className="hud-input ml-auto !w-auto !py-0.5 text-[12px]" value={project ?? ''} onChange={(e) => setProject(e.target.value ? Number(e.target.value) : null)} aria-label="Project">
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {!rows.length && <Empty>Nothing recorded yet.</Empty>}
      {[...days.entries()].map(([day, list]) => (
        <div key={day} className="mb-2">
          <div className="data mb-0.5 text-[10.5px] text-faint">{fmtDay(list[0].at)}</div>
          {list.map((r) => (
            <div key={r.id} className="flex gap-2 py-0.5 text-[12.5px]">
              <span className="data w-12 shrink-0 text-[10.5px] text-faint">{fmtTime(r.at)}</span>
              <span className={`w-20 shrink-0 ${r.kind === 'superseded' || r.kind === 'conflict' ? 'text-amber' : r.kind === 'corrected' ? 'text-accent' : 'text-ok/90'}`}>{REVISION_LABEL[r.kind]}</span>
              <span className="min-w-0 flex-1">
                <span className={r.status === 'superseded' ? 'text-faint line-through' : 'text-ink'}>{r.after ?? r.before}</span>
                {r.reason && <span className="text-muted"> · {r.reason}</span>}
                {r.projectId && (
                  <span className="ml-1">
                    <ProjectBadge id={r.projectId} />
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      ))}
    </>
  )
}

function MemoryBadges({ m }: { m: Memory }) {
  return (
    <>
      {m.expiresAt && (
        <span className="shrink-0 rounded-sm border border-amber/30 px-1 text-[9.5px] text-amber" title={`Temporary: forgotten after ${fmtDay(m.expiresAt)} ${fmtTime(m.expiresAt)}`}>
          temporary
        </span>
      )}
      {m.sensitive && (
        <span className="shrink-0 rounded-sm border border-white/10 px-1 text-[9.5px] text-muted" title="Contains personal details; approved by you">
          sensitive
        </span>
      )}
      {m.projectId && <ProjectBadge id={m.projectId} />}
      {m.verified ? (
        <span className="shrink-0 rounded-sm border border-ok/30 px-1 text-[9.5px] text-ok/90" title="You stated, added, approved or corrected this">
          confirmed
        </span>
      ) : (
        <span className="shrink-0 rounded-sm border border-amber/30 px-1 text-[9.5px] text-amber/90" title={`Inferred by JARVIS from a conversation (confidence ${Math.round(m.confidence * 100)}%). Edit or approve it to confirm.`}>
          unconfirmed
        </span>
      )}
    </>
  )
}

function Memories() {
  const memories = useStore((s) => s.memories)
  const stats = useStore((s) => s.memStats)
  const memPending = useStore((s) => s.memPending)
  const q = useStore((s) => s.memoryQuery)
  const [view, setView] = useState<'memories' | 'review' | 'episodes' | 'timeline' | 'videos'>('memories')
  const [videos, setVideos] = useState<VideoCard[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [cat, setCat] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: number; content: string; category: string } | null>(null)
  const [adding, setAdding] = useState('')
  const [addCat, setAddCat] = useState('preference')
  const [addTemp, setAddTemp] = useState(false)
  const [pending, setPending] = useState<Memory[]>([])
  const [episodes, setEpisodes] = useState<Episode[]>([])
  const [engine, setEngine] = useState<{ semantic: boolean; error: string | null; episodes: number } | null>(null)
  useEffect(() => {
    const t = setTimeout(() => void load.memories(), 180)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    void call('memory.pending').then(setPending)
    void call('memory.episodes').then(setEpisodes)
    void call('memory.engine').then(setEngine)
    void call('video.list').then(setVideos, () => setVideos([]))
  }, [memories, memPending])
  const save = async (m: Memory) => {
    if (!editing) return
    await call('memory.update', m.id, { content: editing.content, category: editing.category })
    setEditing(null)
  }
  const add = async () => {
    if (!adding.trim()) return
    const r = await call('memory.add', adding, addCat, { expires: addTemp ? 'today' : null })
    if (r.status === 'rejected') return toast(r.reason ?? 'Not saved.', 'warn')
    if (r.status === 'duplicate') toast('Already remembered.', 'info')
    setAdding('')
    setAddTemp(false)
  }
  // Replaced memories are history, not knowledge: they appear in the timeline and a memory's history.
  const current = memories.filter((m) => m.status !== 'superseded')
  const shown = cat ? current.filter((m) => m.category === cat) : current
  const present = new Set(memories.map((m) => m.category))
  const epShown = q.trim() ? episodes.filter((e) => `${e.title} ${e.summary}`.toLowerCase().includes(q.trim().toLowerCase())) : episodes
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar>
        <SearchBox value={q} onChange={(v) => useStore.setState({ memoryQuery: v })} placeholder={view === 'episodes' ? 'Filter past conversations…' : `Search ${stats.memories} memories by meaning…`} />
        <select className="hud-input !py-1.5 text-sm" value={addCat} onChange={(e) => setAddCat(e.target.value)} title="Category for a new memory">
          {MEM_CATS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input className="hud-input w-56 !py-1.5" placeholder="Add a memory or preference…" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
        <label className="flex items-center gap-1 text-[11px] text-muted" title="Forget it at the end of today">
          <input type="checkbox" checked={addTemp} onChange={(e) => setAddTemp(e.target.checked)} />
          today only
        </label>
      </Toolbar>
      <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
        <FilterChip active={view === 'memories' && !cat} onClick={() => (setView('memories'), setCat(null))}>
          All
        </FilterChip>
        {view === 'memories' &&
          MEM_CATS.filter((c) => present.has(c)).map((c) => (
            <FilterChip key={c} active={cat === c} onClick={() => setCat(cat === c ? null : c)}>
              {catLabel(c)}
            </FilterChip>
          ))}
        <span className="mx-1 w-px bg-white/10" />
        <FilterChip active={view === 'review'} onClick={() => setView(view === 'review' ? 'memories' : 'review')}>
          <span className={pending.length ? 'text-amber' : ''}>Review{pending.length ? ` (${pending.length})` : ''}</span>
        </FilterChip>
        <FilterChip active={view === 'episodes'} onClick={() => setView(view === 'episodes' ? 'memories' : 'episodes')}>
          Past conversations{episodes.length ? ` (${episodes.length})` : ''}
        </FilterChip>
        <FilterChip active={view === 'timeline'} onClick={() => setView(view === 'timeline' ? 'memories' : 'timeline')}>
          Timeline
        </FilterChip>
        <FilterChip active={false} onClick={() => useStore.setState({ centerView: 'knowledge', workspace: null })}>
          Knowledge Universe
        </FilterChip>
        <FilterChip active={view === 'videos'} onClick={() => setView(view === 'videos' ? 'memories' : 'videos')}>
          Videos{videos?.filter((v) => v.status === 'ready').length ? ` (${videos.filter((v) => v.status === 'ready').length})` : ''}
        </FilterChip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin" data-testid={`memory-${view}`}>
        {view === 'videos' && <MemoryVideos videos={videos} q={q} />}
        {view === 'review' && (
          <>
            <p className="py-1.5 text-[11.5px] text-muted">JARVIS will not use these until you decide: personal details (health, finances, contact information…), and things it inferred that contradict what it already knows.</p>
            {pending.length === 0 && <Empty>Nothing waiting for review.</Empty>}
            {pending.map((m) => {
              const other = m.conflictWith ? memories.find((x) => x.id === m.conflictWith) : null
              return (
                <div key={m.id} className="border-b border-white/[0.03] py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-[76px] shrink-0 font-display text-[8.5px] tracking-[0.14em] text-amber/80 uppercase">{m.conflictWith ? 'conflict' : m.category}</span>
                    <span className="flex-1 text-[13.5px] text-ink">{m.content}</span>
                    {m.conflictWith ? (
                      <>
                        <button className="hud-btn primary !px-2 !py-0.5 text-[11px]" onClick={() => call('memory.approve', m.id, 'replace')} title="This is right: replace the old memory (kept in its history)">
                          <Check size={12} /> Replace old
                        </button>
                        <button className="hud-btn !px-2 !py-0.5 text-[11px]" onClick={() => call('memory.approve', m.id, 'keep')} title="Both are true">
                          Keep both
                        </button>
                      </>
                    ) : (
                      <button className="hud-btn primary !px-2 !py-0.5 text-[11px]" onClick={() => call('memory.approve', m.id)}>
                        <Check size={12} /> Keep
                      </button>
                    )}
                    <button className="hud-btn !px-2 !py-0.5 text-[11px]" onClick={() => call('memory.delete', m.id)}>
                      <X size={12} /> Discard
                    </button>
                  </div>
                  {m.conflictWith && (
                    <div className="ml-[84px] text-[12px] text-muted">
                      Contradicts what JARVIS knows: <span className="text-ink/80">“{other?.content ?? `memory #${m.conflictWith}`}”</span>
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
        {view === 'episodes' && (
          <>
            {epShown.length === 0 && <Empty>{episodes.length ? 'No conversations match.' : 'No conversation summaries yet. JARVIS records one after each conversation of three or more exchanges.'}</Empty>}
            {epShown.map((e) => (
              <div key={e.id} className="border-b border-white/[0.03] py-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-[13px] font-medium text-ink">{e.title}</span>
                  <span className="data text-[10px] text-faint">{fmtDay(e.startedAt)}</span>
                </div>
                <p className="mt-0.5 text-[12.5px] leading-snug text-muted">{e.summary}</p>
              </div>
            ))}
          </>
        )}
        {view === 'timeline' && <MemoryTimeline />}
        {view === 'memories' && (
          <>
            {shown.length === 0 && <Empty>{q ? 'No memories match.' : 'No long-term memories yet. Tell JARVIS “remember that…”, or add one above.'}</Empty>}
            {shown.map((m) =>
              editing?.id === m.id ? (
                <div key={m.id} className="flex gap-1.5 py-1.5">
                  <input className="hud-input flex-1 !py-1" value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save(m)} autoFocus />
                  <select className="hud-input !py-1 text-sm" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                    {MEM_CATS.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <button className="hud-btn primary !px-2" onClick={() => save(m)}>
                    <Save size={13} />
                  </button>
                  <button className="hud-btn !px-2" onClick={() => setEditing(null)}>
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <div key={m.id} className="border-b border-white/[0.03]">
                <div className="group flex items-center gap-2 py-1.5">
                  <span className="w-[76px] shrink-0 font-display text-[8.5px] tracking-[0.14em] text-accent/80 uppercase">{m.category}</span>
                  <ImportanceDots m={m} />
                  <button className="flex-1 text-left text-[13.5px] text-ink hover:text-accent" onClick={() => setOpen(open === m.id ? null : m.id)} title="Show its history">
                    {m.content}
                  </button>
                  <MemoryBadges m={m} />
                  <span className="text-[10px] text-faint" title={`Source: ${m.source} · ${fmtDay(m.updatedAt)}${m.useCount ? ` · recalled ${m.useCount}×` : ''}`}>
                    {m.source === 'extracted' ? 'learned' : m.source === 'user' ? 'told' : 'manual'}
                  </span>
                  <button className="msg-actions text-faint hover:text-accent" onClick={() => setEditing({ id: m.id, content: m.content, category: m.category })} title="Edit">
                    <Pencil size={12} />
                  </button>
                  <button className="msg-actions text-faint hover:text-crimson" onClick={() => call('memory.delete', m.id)} title="Forget">
                    <Trash2 size={12} />
                  </button>
                </div>
                {open === m.id && <MemoryHistory id={m.id} />}
                </div>
              )
            )}
          </>
        )}
      </div>
      <div className="data flex gap-1 border-t border-[rgba(var(--accent-rgb),0.08)] px-2.5 py-1 text-[10.5px] text-faint">
        <span>
          {stats.memories} memories · {engine?.episodes ?? 0} conversation summaries · {stats.messages} messages · stored locally
        </span>
        <span className="ml-auto" title={engine?.error ?? 'On-device embedding model (multi-qa MiniLM-L6)'}>
          {engine ? (engine.semantic ? 'semantic search on-device' : 'keyword search only') : ''}
        </span>
      </div>
    </div>
  )
}

// ------------------------------- INTEL -------------------------------

const KINDS: { id: ReportKind; label: string; placeholder: string }[] = [
  { id: 'web', label: 'Research', placeholder: 'What should I research? e.g. “State of solid-state batteries in 2026”' },
  { id: 'company', label: 'Company', placeholder: 'Company name, e.g. “Anthropic”' },
  { id: 'news', label: 'News', placeholder: 'Topic, e.g. “AI regulation in Canada”' },
  { id: 'compare', label: 'Compare', placeholder: 'e.g. “MacBook Pro M4 vs Dell XPS 16 for software development”' },
  { id: 'document', label: 'Document', placeholder: 'Optional focus, e.g. “obligations and deadlines”' }
]

function Intel() {
  const reports = useStore((s) => s.reports)
  const progress = useStore((s) => s.intelProgress)
  const requested = useStore((s) => s.intelKindRequest)
  const [kind, setKind] = useState<ReportKind>('web')
  const [query, setQuery] = useState('')
  const [doc, setDoc] = useState<string | null>(null)
  const [open, setOpen] = useState<Report | null>(null)
  const [followUp, setFollowUp] = useState('')
  const reportBody = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (requested) {
      setKind(requested)
      useStore.setState({ intelKindRequest: null })
    }
  }, [requested])
  useEffect(() => {
    if (open) setOpen(reports.find((r) => r.id === open.id) ?? null)
  }, [reports])
  const running = reports.find((r) => r.status === 'running')
  const k = KINDS.find((x) => x.id === kind)!

  const runIt = async () => {
    if (kind !== 'document' && !query.trim()) return
    if (kind === 'document' && !doc) return toast('Choose a document first.', 'warn')
    try {
      const r = await call('intel.run', { kind, query: query.trim(), path: doc ?? undefined })
      setQuery('')
      setDoc(null)
      setOpen(r)
      void load.reports()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  if (open)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <Toolbar>
          <button className="hud-btn !px-2" onClick={() => setOpen(null)} title="Back">
            <X size={13} />
          </button>
          <span className="chip text-accent">{open.kind}</span>
          <span className="flex-1 truncate text-[14px] text-ink">{open.title}</span>
          {open.status === 'done' && (
            <>
              <button className="hud-btn" onClick={async () => (await call('intel.toNote', open.id), toast('Saved to Notes (Research).'))}>
                <NotebookPen size={12} className="mr-1 inline" /> Save to notes
              </button>
              <button className="hud-btn" onClick={() => (navigator.clipboard.writeText(open.body), toast('Copied.'))}>
                Copy
              </button>
              <button
                className="hud-btn"
                onClick={async () => {
                  try {
                    const path = await exportReportPdf(open, reportBody.current)
                    if (path) toast(`Saved ${path.split('/').pop()}`)
                  } catch (e) {
                    toast(errText(e), 'error')
                  }
                }}
              >
                <Download size={12} className="mr-1 inline" /> PDF
              </button>
            </>
          )}
        </Toolbar>
        <div className="selectable min-h-0 flex-1 overflow-y-auto p-3.5 scroll-thin">
          {open.status === 'running' && (
            <div className="flex items-center gap-2 text-[13px] text-muted">
              <Loader2 size={14} className="animate-spin text-accent" />
              {progress?.reportId === open.id ? progress.text : 'Researching…'}
              <button className="hud-btn danger ml-auto !py-1" onClick={() => call('intel.cancel')}>
                <Square size={11} className="mr-1 inline" /> Stop
              </button>
            </div>
          )}
          {open.status === 'error' && <div className="banner critical rounded-sm px-3 py-2 text-[13px]">{open.error}</div>}
          {open.status === 'done' && (
            <>
              <div ref={reportBody} className="md text-[14px] leading-relaxed">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
                  {open.body.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (open.citations[Number(n) - 1] ? `[[${n}]](${open.citations[Number(n) - 1].url})` : m))}
                </ReactMarkdown>
              </div>
              {open.citations.length > 0 && (
                <div className="mt-4 border-t border-white/5 pt-2">
                  <div className="hud-label-sm mb-1">Sources</div>
                  {open.citations.map((c, i) => (
                    <a key={c.url} href={c.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 py-0.5 text-[12px] text-muted hover:text-accent">
                      <span className="data w-5 text-accent">{i + 1}</span>
                      <span className="truncate">{c.title}</span>
                      <ExternalLink size={10} className="shrink-0" />
                    </a>
                  ))}
                </div>
              )}
              <form
                className="mt-4 flex gap-1.5 border-t border-white/5 pt-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  const q = followUp.trim()
                  if (!q) return
                  // Follow-ups go to the main conversation with the report as context.
                  void send(`About my research report “${open.title}”:\n\n${open.body.slice(0, 6000)}\n\nFollow-up question: ${q}`)
                  setFollowUp('')
                  toast('Asked in Comms.')
                }}
              >
                <input className="hud-input flex-1 !py-1.5" placeholder="Ask a follow-up about this report…" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
                <button className="hud-btn primary">Ask</button>
              </form>
            </>
          )}
        </div>
      </div>
    )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((x) => (
            <FilterChip key={x.id} active={kind === x.id} onClick={() => setKind(x.id)}>
              {x.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex gap-1.5">
          {kind === 'document' && (
            <button className="hud-btn flex max-w-[220px] items-center gap-1.5 truncate" onClick={async () => setDoc(await call('app.pickFile'))} title={doc ?? 'Choose a document'}>
              <FileText size={13} /> {doc ? doc.split('/').pop() : 'Choose document'}
            </button>
          )}
          <input className="hud-input flex-1 !py-1.5" placeholder={k.placeholder} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && runIt()} />
          <button className="hud-btn primary flex items-center gap-1.5" onClick={runIt} disabled={!!running}>
            {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run
          </button>
        </div>
        {running && (
          <div className="flex items-center gap-2 text-[12px] text-muted">
            <div className="activity-bar w-24" />
            {progress?.text ?? 'Researching'} — {running.title}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {reports.length === 0 && <Empty>Reports you run here are saved with their sources. Research runs in the background and never interrupts the conversation.</Empty>}
        {reports.map((r) => (
          <div key={r.id} className="group flex cursor-pointer items-center gap-2 border-b border-white/[0.03] py-1.5" onClick={() => setOpen(r)}>
            <span className="w-16 shrink-0 font-display text-[8.5px] tracking-[0.14em] text-accent/80 uppercase">{r.kind}</span>
            <span className="flex-1 truncate text-[13.5px] text-ink">{r.title}</span>
            {r.status === 'running' ? <Loader2 size={12} className="animate-spin text-accent" /> : r.status === 'error' ? <span className="text-[11px] text-crimson">failed</span> : <span className="data text-[10.5px] text-faint">{r.citations.length} src</span>}
            <span className="data text-[10px] text-faint">{fmtDay(r.createdAt)}</span>
            <button
              className="msg-actions text-faint hover:text-crimson"
              onClick={(e) => {
                e.stopPropagation()
                void call('intel.delete', r.id)
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

// ------------------------------- ACTIVITY -------------------------------

function ActivityLog() {
  const entries = useStore((s) => s.log)
  const [status, setStatus] = useState<'all' | 'ok' | 'error' | 'denied' | 'pending'>('all')
  const [q, setQ] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)
  const shown = entries.filter((e) => (status === 'all' || e.status === status) && (!q || `${e.tool} ${e.args} ${e.result}`.toLowerCase().includes(q.toLowerCase())))
  const tone = { ok: 'text-ok', error: 'text-crimson', denied: 'text-amber', pending: 'text-accent' }
  const exportCsv = () => {
    const esc = (s: string | null) => `"${(s ?? '').replace(/"/g, '""')}"`
    const csv = ['time,tool,status,approved_by,args,result', ...entries.map((e) => [e.createdAt, e.tool, e.status, e.approvedBy ?? '', esc(e.args), esc(e.result)].join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `jarvis-activity-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Toolbar>
        {(['all', 'ok', 'error', 'denied', 'pending'] as const).map((s) => (
          <FilterChip key={s} active={status === s} onClick={() => setStatus(s)}>
            {s === 'all' ? `All (${entries.length})` : s === 'ok' ? 'Completed' : s === 'error' ? `Errors (${entries.filter((e) => e.status === 'error').length})` : s === 'denied' ? 'Denied' : 'Pending'}
          </FilterChip>
        ))}
        <SearchBox value={q} onChange={setQ} placeholder="Filter…" className="ml-auto w-40" />
        <button className="hud-btn !px-2" onClick={exportCsv} title="Export audit trail (CSV)">
          <Download size={13} />
        </button>
      </Toolbar>
      <div className="selectable min-h-0 flex-1 overflow-y-auto px-2.5 py-1 scroll-thin">
        {shown.length === 0 && <Empty>No actions recorded{status !== 'all' ? ' with this status' : ''}. Every tool JARVIS uses is logged here.</Empty>}
        {shown.map((e) => (
          <div key={e.id} className="border-b border-white/[0.03]">
            <button className="flex w-full items-baseline gap-2 py-1 text-left text-[12.5px]" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
              <span className="data w-[92px] shrink-0 text-[10.5px] text-faint">
                {fmtDay(e.createdAt).split(',')[0]} {fmtTime(e.createdAt)}
              </span>
              <span className="data w-[150px] shrink-0 truncate text-ink">{e.tool}</span>
              <span className={`w-14 shrink-0 font-display text-[8.5px] tracking-[0.14em] uppercase ${tone[e.status]}`}>{e.status}</span>
              <span className="w-12 shrink-0 text-[10px] text-faint">{e.approvedBy === 'user' ? 'by you' : e.approvedBy === 'auto' ? 'auto' : ''}</span>
              <span className="flex-1 truncate text-muted">{e.result ?? e.args}</span>
              <ChevronDown size={11} className={`shrink-0 text-faint transition ${expanded === e.id ? 'rotate-180' : ''}`} />
            </button>
            {expanded === e.id && (
              <div className="mb-1.5 grid gap-1 rounded-sm bg-black/30 p-2 text-[11.5px]">
                <div>
                  <span className="hud-label-sm mr-2">Input</span>
                  <code className="data break-all text-ink/85">{e.args}</code>
                </div>
                {e.result && (
                  <div>
                    <span className="hud-label-sm mr-2">Result</span>
                    <span className="break-words whitespace-pre-wrap text-ink/85">{e.result}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Memory → Videos: what JARVIS learned from videos it watched (opens them in the Video Library). */
function MemoryVideos({ videos, q }: { videos: VideoCard[] | null; q: string }) {
  if (!videos) return <Empty>Loading…</Empty>
  const needle = q.trim().toLowerCase()
  const list = videos.filter((v) => v.status === 'ready' && (!needle || `${v.title} ${v.channel ?? ''} ${v.subject} ${v.topics.join(' ')} ${v.summary}`.toLowerCase().includes(needle)))
  if (!list.length) return <Empty>{needle ? 'No watched video matches.' : 'No videos yet. Ask JARVIS to watch one — what it learns is kept here, in Notes and in the Video Library.'}</Empty>
  return (
    <div className="space-y-1.5 py-1">
      <p className="text-[11.5px] text-muted">What JARVIS learned from videos it watched. Open one for its key points and how to apply it.</p>
      {list.map((v) => (
        <button key={v.id} className="flex w-full gap-2.5 rounded-sm border border-white/[0.06] p-1.5 text-left hover:border-[rgba(var(--accent-rgb),0.4)]" onClick={() => useStore.setState({ centerView: 'videos', videoFocus: v.id, workspace: null })} data-testid={`memory-video-${v.id}`}>
          <div className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-sm bg-black/60">
            {v.thumb && <img src={v.thumb} alt="" className="h-full w-full object-cover" />}
            <span className="absolute right-0.5 bottom-0.5 rounded-sm bg-black/75 px-1 font-mono text-[9px] text-white">{fmtClock(v.durationSec)}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] text-ink">{v.title}</div>
            <div className="text-[10.5px] text-faint">{v.subject}{v.channel ? ` · ${v.channel}` : ''} · watched {new Date(v.createdAt).toLocaleDateString()}</div>
            <div className="line-clamp-2 text-[11.5px] text-muted">{v.summary}</div>
          </div>
        </button>
      ))}
    </div>
  )
}

export { Tasks, Notes, Memories, Intel, ActivityLog }
