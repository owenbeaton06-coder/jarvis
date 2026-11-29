import { useEffect, useState } from 'react'
import { Check, Pencil, Plus, Save, Search, Trash2, X } from 'lucide-react'
import type { Memory, Note, Priority, Task } from '@shared/types'
import { Empty, Panel } from '../components/Panel'
import { load, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { fmtDay, fmtTime, relDue } from '../lib/format'

type Tab = 'tasks' | 'notes' | 'memory' | 'news' | 'activity'

export function DataDeck() {
  const [tab, setTab] = useState<Tab>('tasks')
  const counts = { tasks: useStore((s) => s.tasks.length), notes: useStore((s) => s.notes.length), memory: useStore((s) => s.memStats.memories) }
  const tabs: { id: Tab; label: string; n?: number }[] = [
    { id: 'tasks', label: 'Tasks', n: counts.tasks },
    { id: 'notes', label: 'Notes', n: counts.notes },
    { id: 'memory', label: 'Memory', n: counts.memory },
    { id: 'news', label: 'Intel' },
    { id: 'activity', label: 'Activity' }
  ]
  return (
    <Panel
      title="Operations"
      code="04"
      className="h-[min(340px,38vh)] shrink-0"
      bodyClass="min-h-0 flex flex-col"
      right={
        <nav className="flex gap-0.5">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} className={`rounded-sm px-2 py-0.5 font-display text-[9.5px] tracking-[0.16em] uppercase transition ${tab === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t.label}
              {t.n ? <span className="data ml-1 text-[9px] opacity-70">{t.n}</span> : null}
            </button>
          ))}
        </nav>
      }
    >
      {tab === 'tasks' && <Tasks />}
      {tab === 'notes' && <Notes />}
      {tab === 'memory' && <Memories />}
      {tab === 'news' && <News />}
      {tab === 'activity' && <Activity />}
    </Panel>
  )
}

const PRIO_COLOR: Record<Priority, string> = { critical: 'text-crimson border-crimson/50', high: 'text-amber border-amber/50', medium: 'text-accent border-[rgba(var(--accent-rgb),0.4)]', low: 'text-muted border-faint' }

function Tasks() {
  const tasks = useStore((s) => s.tasks)
  const done = useStore((s) => s.doneTasks)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [due, setDue] = useState('')
  const [showDone, setShowDone] = useState(false)
  const add = async () => {
    if (!title.trim()) return
    try {
      await call('tasks.add', { title, priority, dueAt: due || null })
      setTitle('')
      setDue('')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const list: Task[] = showDone ? done : tasks
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">
        <input className="hud-input flex-1 !py-1.5" placeholder="New task…" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <select className="hud-input !py-1.5 text-sm" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
          {(['low', 'medium', 'high', 'critical'] as Priority[]).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <input type="datetime-local" className="hud-input data !py-1.5 text-[12px]" value={due} onChange={(e) => setDue(e.target.value)} />
        <button className="hud-btn primary" onClick={add} title="Add task">
          <Plus size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {list.length === 0 && <Empty>{showDone ? 'No completed tasks yet.' : 'Task list is clear. Suspiciously so.'}</Empty>}
        {list.map((t) => {
          const d = relDue(t.dueAt)
          return (
            <div key={t.id} className="group flex items-center gap-2.5 border-b border-white/[0.03] py-1.5">
              <button onClick={() => call('tasks.complete', t.id, !t.completedAt)} className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border ${t.completedAt ? 'border-ok bg-ok/20 text-ok' : 'border-[rgba(var(--accent-rgb),0.5)] hover:bg-accent-soft'}`} title={t.completedAt ? 'Reopen' : 'Complete'}>
                {t.completedAt && <Check size={11} />}
              </button>
              <span className={`flex-1 truncate text-[14px] ${t.completedAt ? 'text-muted line-through' : 'text-ink'}`} title={t.notes ?? t.title}>{t.title}</span>
              {d && !t.completedAt && <span className={`data text-[11px] ${d.overdue ? 'text-crimson' : 'text-muted'}`}>{d.label}</span>}
              <span className={`rounded-sm border px-1 font-display text-[8.5px] tracking-[0.14em] uppercase ${PRIO_COLOR[t.priority]}`}>{t.priority}</span>
              <button className="text-faint opacity-0 transition group-hover:opacity-100 hover:text-crimson" onClick={() => call('tasks.delete', t.id)} title="Delete">
                <Trash2 size={13} />
              </button>
            </div>
          )
        })}
      </div>
      <button className="border-t border-[rgba(var(--accent-rgb),0.08)] py-1 text-[11px] tracking-wider text-muted uppercase hover:text-accent" onClick={() => setShowDone(!showDone)}>
        {showDone ? 'Show open tasks' : `Show completed (${done.length})`}
      </button>
    </div>
  )
}

function Notes() {
  const notes = useStore((s) => s.notes)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Note[] | null>(null)
  const [edit, setEdit] = useState<{ id: number | null; title: string; body: string; tags: string } | null>(null)
  useEffect(() => {
    if (!q.trim()) return setResults(null)
    const t = setTimeout(() => call('notes.search', q).then(setResults), 200)
    return () => clearTimeout(t)
  }, [q, notes])
  const save = async () => {
    if (!edit || !edit.title.trim()) return
    const tags = edit.tags.split(',').map((t) => t.trim()).filter(Boolean)
    try {
      if (edit.id) await call('notes.update', edit.id, { title: edit.title, body: edit.body, tags })
      else await call('notes.add', { title: edit.title, body: edit.body, tags })
      setEdit(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  if (edit)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-2.5">
        <div className="flex gap-1.5">
          <input className="hud-input flex-1 !py-1.5" placeholder="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
          <input className="hud-input w-40 !py-1.5 text-sm" placeholder="tags, comma separated" value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} />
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
  const list = results ?? notes
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">
        <div className="relative flex-1">
          <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="hud-btn primary" onClick={() => setEdit({ id: null, title: '', body: '', tags: '' })} title="New note">
          <Plus size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {list.length === 0 && <Empty>{q ? 'No notes match.' : 'No notes yet. Ask JARVIS to take one, or add your own.'}</Empty>}
        {list.map((n) => (
          <div key={n.id} className="group border-b border-white/[0.03] py-1.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate text-[14px] text-ink">{n.title}</span>
              {n.tags.map((t) => (
                <span key={t} className="rounded-sm bg-accent-soft px-1 text-[10px] text-accent">{t}</span>
              ))}
              <span className="data text-[10px] text-faint">{fmtDay(n.updatedAt)}</span>
              <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-accent" onClick={() => setEdit({ id: n.id, title: n.title, body: n.body, tags: n.tags.join(', ') })}>
                <Pencil size={12} />
              </button>
              <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" onClick={() => confirm(`Delete note “${n.title}”?`) && call('notes.delete', n.id)}>
                <Trash2 size={12} />
              </button>
            </div>
            <div className="truncate text-[12px] text-muted">{n.body.replace(/\s+/g, ' ').slice(0, 160)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Memories() {
  const memories = useStore((s) => s.memories)
  const stats = useStore((s) => s.memStats)
  const q = useStore((s) => s.memoryQuery)
  const [editing, setEditing] = useState<{ id: number; content: string; category: string } | null>(null)
  const [adding, setAdding] = useState('')
  useEffect(() => {
    const t = setTimeout(() => void load.memories(), 200)
    return () => clearTimeout(t)
  }, [q])
  const save = async (m: Memory) => {
    if (!editing) return
    await call('memory.update', m.id, { content: editing.content, category: editing.category })
    setEditing(null)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">
        <div className="relative flex-1">
          <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder={`Search ${stats.memories} memories…`} value={q} onChange={(e) => useStore.setState({ memoryQuery: e.target.value })} />
        </div>
        <input className="hud-input w-56 !py-1.5" placeholder="Add a memory…" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={async (e) => {
          if (e.key === 'Enter' && adding.trim()) {
            await call('memory.add', adding)
            setAdding('')
          }
        }} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
        {memories.length === 0 && <Empty>{q ? 'No memories match.' : 'No long-term memories yet. Tell JARVIS to remember something.'}</Empty>}
        {memories.map((m) =>
          editing?.id === m.id ? (
            <div key={m.id} className="flex gap-1.5 py-1.5">
              <input className="hud-input flex-1 !py-1" value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save(m)} autoFocus />
              <select className="hud-input !py-1 text-sm" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                {['preference', 'person', 'project', 'routine', 'instruction', 'fact', 'general'].map((c) => (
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
            <div key={m.id} className="group flex items-center gap-2 border-b border-white/[0.03] py-1.5">
              <span className="w-[72px] shrink-0 font-display text-[8.5px] tracking-[0.14em] text-accent/80 uppercase">{m.category}</span>
              <span className="flex-1 text-[13.5px] text-ink">{m.content}</span>
              <span className="text-[10px] text-faint" title={`Source: ${m.source}`}>{m.source === 'extracted' ? 'auto' : m.source}</span>
              <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-accent" onClick={() => setEditing({ id: m.id, content: m.content, category: m.category })} title="Edit">
                <Pencil size={12} />
              </button>
              <button className="text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" onClick={() => call('memory.delete', m.id)} title="Forget">
                <Trash2 size={12} />
              </button>
            </div>
          )
        )}
      </div>
      <div className="data border-t border-[rgba(var(--accent-rgb),0.08)] px-2.5 py-1 text-[10.5px] text-faint">
        {stats.memories} memories · {stats.conversations} sessions · {stats.messages} messages stored locally
      </div>
    </div>
  )
}

function News() {
  const news = useStore((s) => s.news)
  const err = useStore((s) => s.newsError)
  if (err) return <Empty>Headlines unavailable: {err}</Empty>
  if (!news.length) return <Empty>Fetching headlines…</Empty>
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
      {news.slice(0, 30).map((n) => (
        <a key={n.link} href={n.link} target="_blank" rel="noreferrer" className="flex items-baseline gap-2 border-b border-white/[0.03] py-1.5 hover:text-accent">
          <span className="w-16 shrink-0 truncate font-display text-[8.5px] tracking-[0.12em] text-accent/80 uppercase">{n.source}</span>
          <span className="flex-1 text-[13.5px] text-ink/90">{n.title}</span>
          {n.publishedAt && <span className="data text-[10px] text-faint">{fmtTime(n.publishedAt)}</span>}
        </a>
      ))}
    </div>
  )
}

function Activity() {
  const entries = useStore((s) => s.activity)
  if (!entries.length) return <Empty>No actions yet. Every tool JARVIS uses is recorded here.</Empty>
  const tone = { ok: 'text-ok', error: 'text-crimson', denied: 'text-amber', pending: 'text-accent' }
  return (
    <div className="selectable min-h-0 flex-1 overflow-y-auto px-2.5 py-1.5 scroll-thin">
      {entries.map((e) => (
        <div key={e.id} className="flex items-baseline gap-2 border-b border-white/[0.03] py-1 text-[12.5px]" title={`${e.args}\n\n${e.result ?? ''}`}>
          <span className="data w-[88px] shrink-0 text-[10.5px] text-faint">{fmtDay(e.createdAt).split(',')[0]} {fmtTime(e.createdAt)}</span>
          <span className="data w-[150px] shrink-0 truncate text-ink">{e.tool}</span>
          <span className={`w-14 shrink-0 font-display text-[8.5px] tracking-[0.14em] uppercase ${tone[e.status]}`}>{e.status}</span>
          <span className="w-10 shrink-0 text-[10px] text-faint">{e.approvedBy === 'user' ? 'by you' : e.approvedBy === 'auto' ? 'auto' : ''}</span>
          <span className="flex-1 truncate text-muted">{e.result ?? e.args}</span>
        </div>
      ))}
    </div>
  )
}
