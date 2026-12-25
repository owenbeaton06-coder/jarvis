// Project Intelligence: progress, deadlines, milestones, blockers, missing information, and
// everything connected to a project — decisions, conversations, notes and research.
import { useEffect, useState } from 'react'
import { AlertTriangle, CheckSquare, Flag, Loader2, MessageSquare, Plus, Sparkles, Trash2 } from 'lucide-react'
import type { Milestone, ProjectOverview } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { load, send, toast, useStore } from '../state/store'
import { WsHeader } from '../components/WsHeader'
import { openRef } from './Workspaces'

export function ProjectsWorkspace() {
  const projects = useStore((s) => s.projects)
  const selected = useStore((s) => s.workspaceProject)
  const [o, setO] = useState<ProjectOverview | null>(null)
  const [busy, setBusy] = useState(false)
  const active = projects.filter((p) => p.status !== 'archived')
  const id = selected ?? active[0]?.id ?? null

  const refresh = async () => {
    if (!id) return setO(null)
    setBusy(true)
    try {
      setO(await call('projects.overview', id))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => void refresh(), [id, projects])

  const update = async (patch: { dueAt?: string | null; milestones?: Milestone[]; description?: string }) => {
    if (!id) return
    await call('projects.update', id, patch).catch((e) => toast(errText(e), 'error'))
    await load.projects()
  }
  const ask = (q: string) => {
    if (!o) return
    void send(`${q} (Project: ${o.project.name} — use project_overview.)`)
    useStore.setState({ workspace: null })
  }

  return (
    <>
      <WsHeader title="Project intelligence" sub="Progress, deadlines and everything connected to each project." right={busy ? <Loader2 size={15} className="animate-spin text-accent" /> : null} />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/5 p-2 md:block md:w-56 md:overflow-y-auto md:border-r md:border-b-0 scroll-thin">
          {!active.length && <p className="p-2 text-[13px] text-muted">No projects yet. Create one in the Intelligence centre (Projects tab), or ask JARVIS to group tasks into a project.</p>}
          {active.map((p) => (
            <button key={p.id} onClick={() => useStore.setState({ workspaceProject: p.id })} className={`mb-1 block shrink-0 rounded-sm px-2.5 py-2 text-left md:w-full ${p.id === id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
              <div className="truncate text-[14px]">{p.name}</div>
              <div className="text-[11.5px] text-muted">
                {p.openTasks} open · {p.doneTasks} done{p.overdueTasks ? <span className="text-amber"> · {p.overdueTasks} overdue</span> : null}
              </div>
            </button>
          ))}
        </div>
        {o && (
          <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
            <div className="mb-1 flex flex-wrap items-baseline gap-3">
              <h3 className="text-[20px] font-semibold text-ink">{o.project.name}</h3>
              <span className="text-[12.5px] text-muted">{o.project.status}</span>
            </div>
            <Description key={o.project.id} value={o.project.description} onSave={(description) => update({ description })} />
            <div className="mb-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-sm border border-white/10 p-3">
                <div className="hud-label mb-1">Progress</div>
                <div className="data text-[22px] text-accent">{o.progress.percent === null ? '—' : `${o.progress.percent}%`}</div>
                <div className="mt-1 h-1.5 rounded-full bg-white/5">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${o.progress.percent ?? 0}%` }} />
                </div>
                <div className="mt-1 text-[12px] text-muted">
                  {o.progress.done} done · {o.progress.open} open
                </div>
              </div>
              <div className="rounded-sm border border-white/10 p-3">
                <div className="hud-label mb-1">Deadline</div>
                <input type="date" className="hud-input !py-1" value={o.project.dueAt?.slice(0, 10) ?? ''} onChange={(e) => void update({ dueAt: e.target.value || null })} />
              </div>
              <div className="rounded-sm border border-white/10 p-3">
                <div className="hud-label mb-1">Ask JARVIS</div>
                <div className="flex flex-wrap gap-1.5">
                  <button className="hud-btn !py-1 text-[12px]" onClick={() => ask('What should I work on next?')}>
                    <Sparkles size={11} className="mr-1 inline" /> What next?
                  </button>
                  <button className="hud-btn !py-1 text-[12px]" onClick={() => ask("Summarize the progress we've made.")}>
                    Progress summary
                  </button>
                  <button className="hud-btn !py-1 text-[12px]" onClick={() => ask('What is left to finish in this project?')}>
                    What's left?
                  </button>
                </div>
              </div>
            </div>
            <Milestones key={`m${o.project.id}`} list={o.project.milestones} onChange={(milestones) => update({ milestones })} />
            {(o.blockers.length > 0 || o.missing.length > 0) && (
              <div className="mb-5 grid gap-3 md:grid-cols-2">
                {o.blockers.length > 0 && (
                  <Block title="Possible blockers" tone="amber">
                    {o.blockers.map((b) => (
                      <li key={b.title + b.reason}>
                        <span className="text-ink">{b.title}</span> <span className="text-muted">— {b.reason}</span>
                      </li>
                    ))}
                  </Block>
                )}
                {o.missing.length > 0 && (
                  <Block title="Missing information">
                    {o.missing.map((m) => (
                      <li key={m} className="text-muted">
                        {m}
                      </li>
                    ))}
                  </Block>
                )}
              </div>
            )}
            <div className="grid gap-5 md:grid-cols-2">
              <Block title={`Open tasks (${o.open.length})`}>
                {o.open.length ? o.open.map((t) => <li key={t.id} className={t.dueAt && o.overdue.some((x) => x.id === t.id) ? 'text-amber' : 'text-ink/90'}>{t.title}{t.dueAt ? <span className="text-muted"> · {new Date(t.dueAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span> : null}</li>) : <li className="text-muted">None — add tasks in the Intelligence centre.</li>}
              </Block>
              <Block title="Coming up">
                {o.upcoming.length ? o.upcoming.map((u) => <li key={u.kind + u.title + u.dueAt} className="text-ink/90">{new Date(u.dueAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {u.title} <span className="text-faint">({u.kind})</span></li>) : <li className="text-muted">No dated work ahead.</li>}
              </Block>
              <Block title="Recently completed">
                {o.recentlyDone.length ? o.recentlyDone.map((t) => <li key={t.id} className="text-muted"><CheckSquare size={11} className="mr-1 inline text-accent" />{t.title}</li>) : <li className="text-muted">Nothing completed yet.</li>}
              </Block>
              <Block title="Decisions and context from memory">
                {o.decisions.length ? o.decisions.slice(0, 8).map((d) => <li key={d.id} className="text-ink/90">{d.content}</li>) : <li className="text-muted">Nothing in memory mentions “{o.project.name}” yet.</li>}
              </Block>
              <Block title="Related conversations">
                {o.conversations.length ? o.conversations.map((c) => <li key={c.id}><button className="text-left text-ink/90 hover:text-accent" onClick={() => void openRef({ type: 'conversation', id: c.id })}><MessageSquare size={11} className="mr-1 inline text-accent" />{c.title}</button></li>) : <li className="text-muted">No summarized conversation mentions it.</li>}
              </Block>
              <Block title="Notes and research">
                {[...o.notes.map((n) => ({ k: `n${n.id}`, t: n.title, ref: { type: 'note', id: n.id } })), ...o.research.map((r) => ({ k: `r${r.id}`, t: r.title, ref: { type: 'report', id: r.id } }))].map((x) => <li key={x.k}><button className="text-left text-ink/90 hover:text-accent" onClick={() => void openRef(x.ref)}>{x.t}</button></li>)}
                {!o.notes.length && !o.research.length && <li className="text-muted">None linked yet.</li>}
              </Block>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function Block({ title, tone, children }: { title: string; tone?: 'amber'; children: React.ReactNode }) {
  return (
    <div className={`rounded-sm border p-3 ${tone === 'amber' ? 'border-amber/35' : 'border-white/10'}`}>
      <div className={`hud-label mb-2 flex items-center gap-1.5 ${tone === 'amber' ? '!text-amber' : ''}`}>
        {tone === 'amber' && <AlertTriangle size={12} />}
        {title}
      </div>
      <ul className="space-y-1 text-[13.5px]">{children}</ul>
    </div>
  )
}

function Description({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  return <textarea className="hud-input mb-4 min-h-[52px] w-full text-[13.5px]" placeholder="What is this project for?" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} />
}

function Milestones({ list, onChange }: { list: Milestone[]; onChange: (m: Milestone[]) => void }) {
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  return (
    <div className="mb-5 rounded-sm border border-white/10 p-3">
      <div className="hud-label mb-2 flex items-center gap-1.5">
        <Flag size={12} /> Milestones
      </div>
      {list.map((m, i) => (
        <div key={i} className="mb-1 flex items-center gap-2 text-[13.5px]">
          <input type="checkbox" checked={m.done} onChange={() => onChange(list.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))} aria-label={`Done: ${m.title}`} />
          <span className={`flex-1 ${m.done ? 'text-muted line-through' : 'text-ink'}`}>{m.title}</span>
          {m.dueAt && <span className="text-[12px] text-muted">{new Date(m.dueAt + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>}
          <button className="text-faint hover:text-crimson" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label="Remove milestone">
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      <form
        className="mt-2 flex flex-wrap gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          onChange([...list, { title: title.trim(), dueAt: due || null, done: false }])
          setTitle('')
          setDue('')
        }}
      >
        <input className="hud-input min-w-[180px] flex-1 !py-1" placeholder="Add a milestone…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input type="date" className="hud-input !w-auto !py-1" value={due} onChange={(e) => setDue(e.target.value)} />
        <button className="hud-btn !py-1" aria-label="Add milestone">
          <Plus size={13} />
        </button>
      </form>
    </div>
  )
}
