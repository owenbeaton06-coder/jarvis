// Projects: group tasks and notes; synced with the account like everything else.
import { useMemo, useState } from 'react'
import { Check, ChevronDown, FolderKanban, Plus, Trash2 } from 'lucide-react'
import type { Project, ProjectStatus } from '@shared/types'
import { Empty } from '../components/Panel'
import { load, openWorkspace, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'

const STATUS: { id: ProjectStatus; label: string; tone: string }[] = [
  { id: 'active', label: 'Active', tone: 'text-accent border-[rgba(var(--accent-rgb),0.45)]' },
  { id: 'paused', label: 'Paused', tone: 'text-amber border-amber/50' },
  { id: 'done', label: 'Done', tone: 'text-muted border-faint' },
  { id: 'archived', label: 'Archived', tone: 'text-faint border-faint' }
]

const act = async (fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (e) {
    toast(errText(e), 'error')
  }
}

export function Projects() {
  const projects = useStore((s) => s.projects)
  const [name, setName] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const add = () =>
    name.trim() &&
    act(async () => {
      const p = await call('projects.add', { name })
      setName('')
      setOpen(p.id)
      await load.projects()
    })
  const shown = projects.filter((p) => showArchived || p.status !== 'archived')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[rgba(var(--accent-rgb),0.08)] p-2.5">
        <input className="hud-input min-w-0 flex-1 !py-1.5" placeholder="New project…" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="hud-btn primary !py-1" disabled={!name.trim()} onClick={add}>
          <Plus size={13} />
        </button>
        {projects.some((p) => p.status === 'archived') && (
          <button className="text-[11.5px] text-muted hover:text-ink" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide archived' : 'Show archived'}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
        {!shown.length && <Empty>No projects yet. Create one, or ask JARVIS to group tasks into a project.</Empty>}
        {shown.map((p) => (
          <ProjectRow key={p.id} p={p} open={open === p.id} toggle={() => setOpen(open === p.id ? null : p.id)} />
        ))}
      </div>
    </div>
  )
}

function ProjectRow({ p, open, toggle }: { p: Project; open: boolean; toggle: () => void }) {
  const open_ = useStore((s) => s.tasks)
  const done = useStore((s) => s.doneTasks)
  const allNotes = useStore((s) => s.notes)
  const tasks = useMemo(() => [...open_, ...done].filter((t) => t.projectId === p.id), [open_, done, p.id])
  const notes = useMemo(() => allNotes.filter((n) => n.projectId === p.id), [allNotes, p.id])
  const [desc, setDesc] = useState(p.description)
  const [task, setTask] = useState('')
  const st = STATUS.find((x) => x.id === p.status)!
  const update = (patch: Parameters<typeof call<'projects.update'>>[2]) => act(async () => (await call('projects.update', p.id, patch), await load.projects()))
  return (
    <div className="mb-1.5 rounded-sm border border-white/5 bg-black/20">
      <button className="flex w-full items-center gap-2 px-2.5 py-2 text-left" onClick={toggle}>
        <FolderKanban size={14} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{p.name}</span>
        <span className="data text-[11px] text-muted">
          {p.openTasks} open · {p.notes} note{p.notes === 1 ? '' : 's'}
        </span>
        <span className={`rounded-sm border px-1.5 text-[10.5px] ${st.tone}`}>{st.label}</span>
        <ChevronDown size={13} className={`text-muted transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-2 border-t border-white/5 p-2.5">
          <textarea className="hud-input min-h-[60px] w-full text-[13px]" placeholder="What is this project about?" value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== p.description && update({ description: desc })} />
          <div className="flex flex-wrap gap-1.5">
            {STATUS.map((x) => (
              <button key={x.id} className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${p.status === x.id ? x.tone + ' bg-accent-soft' : 'border-white/10 text-muted hover:text-ink'}`} onClick={() => update({ status: x.id })}>
                {x.label}
              </button>
            ))}
            <button className="ml-auto text-[11.5px] text-accent hover:underline" onClick={() => openWorkspace('projects', p.id)}>
              Full overview →
            </button>
            <button
              className="text-muted hover:text-crimson"
              title="Delete project (its tasks and notes are kept)"
              onClick={() => confirm(`Delete “${p.name}”? Its tasks and notes are kept, just unassigned.`) && act(async () => (await call('projects.delete', p.id), await load.projects()))}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="flex gap-1.5">
            <input className="hud-input min-w-0 flex-1 !py-1 text-[13px]" placeholder="Add a task to this project…" value={task} onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && task.trim() && act(async () => (await call('tasks.add', { title: task, projectId: p.id }), setTask(''), await Promise.all([load.tasks(), load.projects()])))} />
          </div>
          {tasks.map((t) => (
            <div key={t.id} className="flex items-center gap-2 text-[13px]">
              <button className={`flex h-4 w-4 items-center justify-center rounded-sm border ${t.completedAt ? 'border-accent bg-accent-soft text-accent' : 'border-faint'}`} onClick={() => act(async () => (await call('tasks.complete', t.id, !t.completedAt), await Promise.all([load.tasks(), load.projects()])))}>
                {t.completedAt && <Check size={11} />}
              </button>
              <span className={t.completedAt ? 'text-muted line-through' : 'text-ink/90'}>{t.title}</span>
            </div>
          ))}
          {notes.map((n) => (
            <div key={n.id} className="truncate text-[12.5px] text-muted">
              ▸ {n.title}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
