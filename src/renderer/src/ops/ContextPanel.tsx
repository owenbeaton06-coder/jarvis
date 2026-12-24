// What JARVIS knows that is relevant to what you have open, and why it thinks so. Nothing here is sent anywhere.
import { useState } from 'react'
import { X } from 'lucide-react'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { useOps, input, Line, Nothing } from './ui'
import { go } from './nav'
import { allFeatures } from '@shared/features'

export function ContextPanel() { const on = useStore((s) => s.contextPanel); return on ? <Body /> : null }
function Body() {
  const view = useStore((s) => s.centerView), subject = useStore((s) => s.subject)
  const [typed, setTyped] = useState('')
  const name = view ? allFeatures().find((f) => f.open.kind === 'view' && f.open.view === view && !f.open.focus)?.name ?? '' : ''
  const text = typed.trim() || subject?.title || name
  const [c, , err] = useOps(() => call('ops.context', { view, text, projectId: null }), [view, text])
  const close = () => useStore.setState({ contextPanel: false })
  const H = ({ children }: { children: string }) => <h3 className="mt-3 mb-1 text-[12.5px] font-medium text-ink">{children}</h3>
  return (
    <aside className="fixed top-14 right-3 bottom-3 z-40 flex w-[330px] flex-col rounded border border-[rgba(var(--accent-rgb),0.3)] bg-[#06121b] shadow-2xl" aria-label="Relevant here" data-testid="context-panel" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2"><h2 className="min-w-0 flex-1 truncate text-[13.5px] text-ink">Relevant here</h2><button aria-label="Close" className="text-muted hover:text-ink" onClick={close}><X size={15} /></button></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 scroll-thin">
        <input className={`${input} mt-2`} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={subject?.title ?? (name || 'What is it about?')} aria-label="What it is about" />
        {err ? <Nothing>{err}</Nothing> : !c ? <Nothing>Reading…</Nothing> : !c.query ? <p className="mt-3 text-[12.5px] text-muted">Open something, or type a subject.</p> : <>
          <H>Memories</H>{c.memories.length ? c.memories.map((m) => <button key={m.id} className="block w-full py-1.5 text-left text-[12.5px] hover:text-accent" onClick={() => go({ deck: 'memory' })}><span className="text-ink">{m.text}</span><span className="block text-[11.5px] text-muted">{m.source}, {new Date(m.created).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}. {m.verified ? 'Confirmed' : `Inferred, ${Math.round(m.confidence * 100)}% sure`}.</span><span className="block text-[11.5px] text-muted">Chosen because: {m.why}</span></button>) : <Nothing>None fit.</Nothing>}
          <H>Knowledge Graph</H>{c.facts.length ? c.facts.map((f) => <button key={f.id} className="block w-full py-1 text-left text-[12.5px] hover:text-accent" onClick={() => go({ view: 'knowledge', focus: String(f.id) })}><span className="text-ink">{f.name}</span><span className="block text-[11.5px] text-muted">{f.type}. {f.trust}. {f.why}</span></button>) : <Nothing>Nothing by that name.</Nothing>}
          <H>Tasks</H>{c.tasks.length ? c.tasks.map((t) => <button key={t.id} className="block w-full py-1 text-left text-[12.5px] text-ink hover:text-accent" onClick={() => go({ deck: 'tasks' })}>{t.title}{t.due ? <span className="text-muted">, due {t.due.slice(0, 10)}</span> : ''}</button>) : <Nothing>None.</Nothing>}
          <H>What happened</H>{c.recent.length ? <ul>{c.recent.map((e) => <Line key={e.id} e={e} day />)}</ul> : <Nothing>Nothing recorded.</Nothing>}
        </>}
      </div>
    </aside>
  )
}
