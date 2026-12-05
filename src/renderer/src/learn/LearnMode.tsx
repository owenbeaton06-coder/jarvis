// Learn Mode (the Learn branch): ask to learn anything and JARVIS builds an interactive lesson on the
// Visual Intelligence Engine. Saved lessons and the history of lessons JARVIS has built (from the
// activity log, where each lesson's full spec is recorded) can be reopened exactly as they were.
import { useEffect, useMemo, useState } from 'react'
import { BookmarkCheck, Copy, FolderOpen, GraduationCap, History, RotateCcw, Search, Sparkles, Trash2 } from 'lucide-react'
import type { VisualLessonSummary } from '@shared/visual/doc'
import { TEMPLATES } from '@shared/visual/spec'
import { TEMPLATE_DEFS } from '@shared/visual/templates'
import { call, errText } from '../lib/rpc'
import { send, toast, useStore } from '../state/store'
import { BLURB } from '../visual/Gallery'

type Hist = Awaited<ReturnType<typeof window.jarvis.call<'visual.history'>>>
const LEVELS = ['beginner', 'intermediate', 'advanced'] as const
const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function LearnMode() {
  const session = useStore((s) => s.visualSession)
  const [topic, setTopic] = useState('')
  const [level, setLevel] = useState<(typeof LEVELS)[number]>('intermediate')
  const [lessons, setLessons] = useState<VisualLessonSummary[]>([])
  const [hist, setHist] = useState<Hist>([])
  const [q, setQ] = useState('')
  const refresh = () => {
    void call('visual.lessons').then(setLessons, () => undefined)
    void call('visual.history').then(setHist, () => undefined)
  }
  useEffect(refresh, [session?.id])
  const open = (p: Promise<unknown>) => void p.catch((e) => toast(errText(e), 'error'))
  const teach = () => {
    const t = topic.trim()
    if (!t) return
    void send(`Teach me about ${t} at ${level} level, with an interactive visual I can explore.`)
    setTopic('')
  }
  const match = (s: string) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())
  const saved = lessons.filter((l) => match(l.title))
  const sessions = useMemo(() => hist.filter((h) => match(h.title)), [hist, q])

  return (
    <div className="space-y-4 p-4">
      <section className="hud-panel p-4">
        <div className="mb-2 flex items-center gap-2 font-display text-[12px] tracking-[0.18em] text-accent uppercase">
          <GraduationCap size={16} /> What do you want to learn?
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            teach()
          }}
        >
          <input className="hud-input min-w-64 flex-1" placeholder="e.g. how black holes bend light, projectile motion, the solar system…" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic" />
          <div className="flex rounded-sm border border-white/10" role="radiogroup" aria-label="Level">
            {LEVELS.map((l) => (
              <button type="button" key={l} role="radio" aria-checked={level === l} onClick={() => setLevel(l)} className={`px-2.5 py-1 text-[12px] capitalize ${level === l ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
          <button className="hud-btn primary flex items-center gap-1.5" disabled={!topic.trim()}>
            <Sparkles size={13} /> Teach me
          </button>
        </form>
        <p className="mt-1.5 text-[11.5px] text-faint">JARVIS builds the lesson in the chat and opens it here as an interactive model. Built-in models work offline; new topics use your AI provider.</p>
        {session && (
          <p className="mt-2 text-[12.5px] text-ink">
            Open now: <b>{session.doc.title}</b> {session.lessonId ? <span className="text-[#3ddc84]">· saved</span> : <span className="text-muted">· not saved yet (use “Save lesson”)</span>}
          </p>
        )}
      </section>

      <div className="flex items-center gap-2">
        <div className="relative w-72">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search lessons and sessions…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <span className="text-[12px] text-faint">
          {lessons.length} saved · {hist.length} session(s) in history
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="hud-panel p-3.5">
          <h3 className="mb-2 flex items-center gap-2 font-display text-[11px] tracking-[0.18em] text-accent uppercase">
            <BookmarkCheck size={14} /> Saved lessons
          </h3>
          {!saved.length && <p className="text-[13px] text-muted">{lessons.length ? 'No saved lesson matches.' : 'None yet. Use “Save lesson” in an open lesson, or ask JARVIS to save it.'}</p>}
          {saved.map((l) => (
            <div key={l.id} className="flex items-center gap-2 border-b border-white/5 py-2 text-[13.5px]">
              <button className="min-w-0 flex-1 text-left hover:text-accent" onClick={() => open(call('visual.open', l.id))}>
                <span className="block truncate">{l.title}</span>
                <span className="text-[11.5px] text-faint">
                  {l.kind} · saved {when(l.updatedAt)}
                </span>
              </button>
              <button title="Open" aria-label="Open" onClick={() => open(call('visual.open', l.id))} className="text-muted hover:text-accent">
                <FolderOpen size={14} />
              </button>
              <button title="Duplicate" aria-label="Duplicate" onClick={() => open(call('visual.duplicate', l.id).then(refresh))} className="text-muted hover:text-accent">
                <Copy size={14} />
              </button>
              <button title="Delete" aria-label="Delete" onClick={() => confirm(`Delete the lesson “${l.title}”?`) && open(call('visual.delete', l.id).then(refresh))} className="text-muted hover:text-crimson">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </section>

        <section className="hud-panel p-3.5">
          <h3 className="mb-2 flex items-center gap-2 font-display text-[11px] tracking-[0.18em] text-accent uppercase">
            <History size={14} /> Session history
          </h3>
          {!sessions.length && <p className="text-[13px] text-muted">{hist.length ? 'No session matches.' : 'Lessons JARVIS builds for you appear here, newest first.'}</p>}
          {sessions.map((h) => (
            <div key={h.id} className="flex items-center gap-2 border-b border-white/5 py-2 text-[13.5px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{h.title}</span>
                <span className="text-[11.5px] text-faint">
                  {h.kind === 'compare' ? 'comparison' : 'lesson'}
                  {h.level ? ` · ${h.level}` : ''} · {when(h.at)}
                </span>
              </span>
              {h.spec ? (
                <button className="flex items-center gap-1 text-[12px] text-muted hover:text-accent" onClick={() => open(call('visual.create', h.spec))} title="Reopen exactly as it was built">
                  <RotateCcw size={13} /> Reopen
                </button>
              ) : (
                <span className="text-[11px] text-faint" title={h.kind === 'compare' ? 'Comparisons are opened from a lesson' : 'Too large to reopen from history'}>
                  —
                </span>
              )}
            </div>
          ))}
        </section>
      </div>

      <section>
        <h3 className="hud-label mb-2">Built-in models</h3>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {TEMPLATES.map((t) => (
            <button key={t} onClick={() => open(call('visual.create', { format: 'template', template: t }))} className="hud-panel p-3.5 text-left hover:border-[rgba(var(--accent-rgb),0.45)]">
              <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">{TEMPLATE_DEFS[t].title}</div>
              <div className="mt-1 text-[13px] text-muted">{BLURB[t]}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
