// Personalized AI Profile: how JARVIS addresses you and what it has learned, each item with its
// evidence (saved by you, or learned from a conversation). Everything is editable or removable.
import { useEffect, useState } from 'react'
import { Loader2, RotateCcw, Trash2 } from 'lucide-react'
import { toolLabel } from '@shared/toolLabels'
import type { MemoryCategory, ProfileView } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { load, toast, updateSettings } from '../state/store'
import { WsHeader } from '../components/WsHeader'
import { openRef } from './Workspaces'

export function Profile() {
  const [p, setP] = useState<ProfileView | null>(null)
  const refresh = () => call('profile.get').then(setP, (e) => toast(errText(e), 'error'))
  useEffect(() => void refresh(), [])
  if (!p) return <Loader2 className="m-6 animate-spin text-accent" />

  const remove = async (id: number) => {
    await call('memory.delete', id)
    await Promise.all([refresh(), load.memories()])
  }
  const edit = async (id: number, content: string) => {
    await call('memory.update', id, { content }).catch((e) => toast(errText(e), 'error'))
    await refresh()
  }
  const reset = async (cats: MemoryCategory[], label: string) => {
    if (!confirm(`Forget everything JARVIS learned under “${label}”? This cannot be undone.`)) return
    const n = await call('profile.reset', cats)
    toast(`Forgot ${n} item${n === 1 ? '' : 's'}.`)
    await Promise.all([refresh(), load.memories()])
  }
  const all = p.learned.map((g) => g.category)
  const total = p.learned.reduce((n, g) => n + g.items.length, 0)

  return (
    <>
      <WsHeader
        title="Your profile"
        sub="What JARVIS knows about how you like to work. It learns only from what you tell it and how you use it — every item shows where it came from."
        right={
          total > 0 && (
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => void reset(all, 'all personalization')}>
              <RotateCcw size={13} /> Reset personalization
            </button>
          )
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        <Identity p={p} onSaved={refresh} />
        <div className="grid gap-4 xl:grid-cols-2">
          {p.learned.map((g) => (
            <section key={g.category} className="rounded-sm border border-white/10 p-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="hud-label flex-1">{g.label}</span>
                <span className="data text-[11px] text-faint">{g.items.length}</span>
                {g.items.length > 0 && (
                  <button className="text-faint hover:text-crimson" title={`Forget all “${g.label}”`} onClick={() => void reset([g.category], g.label)}>
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>
              {!g.items.length && <p className="text-[12.5px] text-faint">Nothing yet.</p>}
              <ul className="space-y-1.5">
                {g.items.slice(0, 30).map((m) => (
                  <li key={m.id} className="group flex items-start gap-2">
                    <EditableText value={m.content} onSave={(v) => void edit(m.id, v)} />
                    <span className="shrink-0 pt-0.5 text-[10.5px] text-faint" title={new Date(m.createdAt).toLocaleString()}>
                      {m.source === 'extracted' ? 'learned' : 'you said'} · {new Date(m.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                      {m.conversationId ? (
                        <button className="ml-1 underline hover:text-accent" onClick={() => void openRef({ type: 'conversation', id: m.conversationId! })}>
                          source
                        </button>
                      ) : null}
                    </span>
                    <button className="shrink-0 pt-0.5 text-faint opacity-0 group-hover:opacity-100 hover:text-crimson" onClick={() => void remove(m.id)} aria-label="Forget">
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Tools you use most (last 90 days)</div>
            {!p.toolsUsed.length && <p className="text-[12.5px] text-faint">Not enough activity yet.</p>}
            {p.toolsUsed.map((t) => (
              <div key={t.tool} className="mb-1 flex items-center gap-2 text-[13px]">
                <span className="w-40 truncate text-ink/90">{toolLabel(t.tool)}</span>
                <div className="h-1.5 flex-1 rounded-full bg-white/5">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${(t.count / p.toolsUsed[0].count) * 100}%` }} />
                </div>
                <span className="data w-8 text-right text-[11px] text-muted">{t.count}</span>
              </div>
            ))}
          </section>
          <section className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Recent topics</div>
            {!p.recentTopics.length && <p className="text-[12.5px] text-faint">Topics appear after conversations are summarized.</p>}
            {p.recentTopics.map((t) => (
              <button key={t.conversationId} className="block w-full truncate py-0.5 text-left text-[13px] text-ink/90 hover:text-accent" onClick={() => void openRef({ type: 'conversation', id: t.conversationId })}>
                {t.title} <span className="text-[11px] text-faint">· {new Date(t.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
              </button>
            ))}
          </section>
        </div>
      </div>
    </>
  )
}

function Identity({ p, onSaved }: { p: ProfileView; onSaved: () => void }) {
  const [name, setName] = useState(p.name)
  const [about, setAbout] = useState(p.profile.about)
  const save = async (patch: Parameters<typeof updateSettings>[0]) => {
    await updateSettings(patch)
    onSaved()
  }
  return (
    <section className="mb-5 grid gap-3 rounded-sm border border-[rgba(var(--accent-rgb),0.2)] p-4 md:grid-cols-[1fr_1fr]">
      <label className="block">
        <span className="hud-label mb-1 block">What JARVIS calls you</span>
        <input className="hud-input w-full" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== p.name && void save({ userName: name.trim() })} />
      </label>
      <label className="block">
        <span className="hud-label mb-1 block">Honorific</span>
        <select className="hud-input w-full" value={p.profile.honorific} onChange={(e) => void save({ profile: { ...p.profile, honorific: e.target.value } })}>
          <option value="">None</option>
          <option value="sir">Sir</option>
          <option value="ma'am">Ma'am</option>
        </select>
      </label>
      <label className="block">
        <span className="hud-label mb-1 block">Answer style</span>
        <select className="hud-input w-full" value={p.profile.responseStyle} onChange={(e) => void save({ profile: { ...p.profile, responseStyle: e.target.value as typeof p.profile.responseStyle } })}>
          <option value="concise">Concise</option>
          <option value="balanced">Balanced</option>
          <option value="detailed">Detailed</option>
        </select>
      </label>
      <label className="block">
        <span className="hud-label mb-1 block">Units</span>
        <select className="hud-input w-full" value={p.profile.units} onChange={(e) => void save({ profile: { ...p.profile, units: e.target.value as typeof p.profile.units } })}>
          <option value="metric">Metric</option>
          <option value="imperial">Imperial</option>
        </select>
      </label>
      <label className="block md:col-span-2">
        <span className="hud-label mb-1 block">About you (in your words; JARVIS reads this every time)</span>
        <textarea className="hud-input min-h-[60px] w-full" value={about} onChange={(e) => setAbout(e.target.value)} onBlur={() => about !== p.profile.about && void save({ profile: { ...p.profile, about } })} placeholder="e.g. Founder of Tickr; prefer bullet points; mornings are for deep work." />
      </label>
    </section>
  )
}

function EditableText({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const [editing, setEditing] = useState(false)
  if (!editing)
    return (
      <button className="min-w-0 flex-1 text-left text-[13.5px] text-ink/90 hover:text-ink" onClick={() => setEditing(true)} title="Click to edit">
        {value}
      </button>
    )
  return (
    <input
      autoFocus
      className="hud-input min-w-0 flex-1 !py-0.5 text-[13.5px]"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => (setEditing(false), v.trim() && v !== value && onSave(v.trim()))}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}
