// Conversation Timeline: decisions, saved information, finished work, research and conversations,
// newest first, with deadlines ahead. Search reaches into what was said in conversations.
import { useEffect, useMemo, useState } from 'react'
import { BookMarked, CalendarClock, CheckCircle2, FileText, FolderKanban, Lightbulb, Loader2, MessageSquare, Search, Star, StickyNote } from 'lucide-react'
import type { TimelineItem, TimelineKind } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { WsHeader } from '../components/WsHeader'
import { openRef } from './Workspaces'

const KINDS: { id: TimelineKind; label: string; icon: React.ReactNode }[] = [
  { id: 'conversation', label: 'Conversations', icon: <MessageSquare size={13} /> },
  { id: 'decision', label: 'Decisions & goals', icon: <Lightbulb size={13} /> },
  { id: 'saved', label: 'Saved', icon: <BookMarked size={13} /> },
  { id: 'task-done', label: 'Completed', icon: <CheckCircle2 size={13} /> },
  { id: 'project', label: 'Projects', icon: <FolderKanban size={13} /> },
  { id: 'research', label: 'Research', icon: <FileText size={13} /> },
  { id: 'note', label: 'Notes', icon: <StickyNote size={13} /> }
]
const ICON = Object.fromEntries([...KINDS.map((k) => [k.id, k.icon]), ['deadline', <CalendarClock key="d" size={13} />]]) as Record<TimelineKind, React.ReactNode>

const dayLabel = (iso: string) => {
  const d = new Date(iso)
  const today = new Date()
  const y = new Date(Date.now() - 86400000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

export function Timeline() {
  const projects = useStore((s) => s.projects)
  const [q, setQ] = useState('')
  const [kinds, setKinds] = useState<TimelineKind[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [marked, setMarked] = useState(false)
  const [data, setData] = useState<{ items: TimelineItem[]; upcoming: TimelineItem[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setBusy(true)
    try {
      setData(await call('timeline.list', { q: q || undefined, kinds, projectId, from: from || null, to: to || null, bookmarkedOnly: marked }))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0)
    return () => clearTimeout(t)
  }, [q, kinds, projectId, from, to, marked])

  const groups = useMemo(() => {
    const g: [string, TimelineItem[]][] = []
    for (const it of data?.items ?? []) {
      const label = dayLabel(it.at)
      if (g.at(-1)?.[0] === label) g.at(-1)![1].push(it)
      else g.push([label, [it]])
    }
    return g
  }, [data])

  const bookmark = async (it: TimelineItem) => {
    await call('chat.bookmark', it.ref.id, !it.bookmarked).catch((e) => toast(errText(e), 'error'))
    void load()
  }
  const toggle = (k: TimelineKind) => setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k])

  return (
    <>
      <WsHeader title="Timeline" sub="Your history with JARVIS: what was decided, saved, finished and researched. Search reaches inside past conversations." right={busy ? <Loader2 size={15} className="animate-spin text-accent" /> : null} />
      <div className="space-y-2 border-b border-[rgba(var(--accent-rgb),0.08)] px-5 py-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search size={13} className="absolute top-2.5 left-2.5 text-faint" />
            <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search everything, including what was said…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="hud-input !w-auto !py-1.5" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : null)} aria-label="Project">
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input type="date" className="hud-input !w-auto !py-1.5" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <input type="date" className="hud-input !w-auto !py-1.5" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button key={k.id} onClick={() => toggle(k.id)} className={`flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[12px] ${kinds.includes(k.id) ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:text-ink'}`}>
              {k.icon}
              {k.label}
            </button>
          ))}
          <button onClick={() => setMarked(!marked)} className={`flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[12px] ${marked ? 'border-amber/60 bg-amber/10 text-amber' : 'border-white/10 text-muted hover:text-ink'}`}>
            <Star size={12} /> Bookmarked
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scroll-thin">
        {!!data?.upcoming.length && !q && !marked && (
          <section className="mb-6">
            <div className="hud-label mb-2">Ahead</div>
            <div className="flex gap-2 overflow-x-auto pb-1 scroll-thin">
              {data.upcoming.map((u) => (
                <button key={u.key} onClick={() => void openRef(u.ref)} className={`min-w-[190px] rounded-sm border px-3 py-2 text-left ${u.detail === 'Overdue' ? 'border-amber/50' : 'border-white/10'} bg-black/20 hover:border-[rgba(var(--accent-rgb),0.4)]`}>
                  <div className={`text-[11px] ${u.detail === 'Overdue' ? 'text-amber' : 'text-muted'}`}>
                    {u.detail === 'Overdue' ? 'Overdue · ' : ''}
                    {new Date(u.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </div>
                  <div className="truncate text-[13.5px] text-ink">{u.title}</div>
                </button>
              ))}
            </div>
          </section>
        )}
        {data && !data.items.length && <p className="text-[14px] text-muted">{q || kinds.length || projectId || marked || from || to ? 'Nothing matches those filters.' : 'Your timeline fills in as you work with JARVIS: conversations, decisions, completed tasks and research all appear here.'}</p>}
        {groups.map(([day, items]) => (
          <section key={day} className="relative mb-5 pl-5">
            <div className="absolute top-2 bottom-0 left-[5px] w-px bg-[rgba(var(--accent-rgb),0.18)]" />
            <div className="hud-label relative mb-2 -ml-5 flex items-center gap-2">
              <span className="h-[11px] w-[11px] rounded-full border border-accent bg-black" />
              {day}
            </div>
            <div className="space-y-1.5">
              {items.map((it) => (
                <div key={it.key} className="group flex items-start gap-2.5 rounded-sm border border-transparent px-2 py-1.5 hover:border-white/10 hover:bg-white/[0.02]">
                  <span className={`mt-0.5 ${it.kind === 'decision' ? 'text-amber' : 'text-accent'}`}>{ICON[it.kind]}</span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => void openRef(it.ref)}>
                    <div className="text-[14px] leading-snug text-ink">{it.title}</div>
                    {it.snippet ? <div className="text-[12.5px] text-muted italic">{it.snippet}</div> : it.detail && <div className="line-clamp-2 text-[12.5px] text-muted">{it.detail}</div>}
                    <div className="data mt-0.5 text-[10.5px] text-faint">
                      {new Date(it.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      {it.projectId ? ` · ${projects.find((p) => p.id === it.projectId)?.name ?? ''}` : ''}
                    </div>
                  </button>
                  {it.kind === 'conversation' && (
                    <button className={`mt-0.5 ${it.bookmarked ? 'text-amber' : 'text-faint opacity-0 group-hover:opacity-100'} hover:text-amber`} title={it.bookmarked ? 'Remove bookmark' : 'Bookmark this conversation'} onClick={() => void bookmark(it)}>
                      <Star size={14} fill={it.bookmarked ? 'currentColor' : 'none'} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}
