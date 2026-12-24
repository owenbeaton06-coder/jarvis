// COMMAND PALETTE (⌘K): search everything, open anything, or type what you want done. A command that changes
// something shows exactly what it will do and waits for your yes.
import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, Search } from 'lucide-react'
import { KIND_LABEL, suggestFor, type Hit, type Reply } from '@shared/ops/intent'
import { allFeatures, searchFeatures } from '@shared/features'
import { call, errText } from '../lib/rpc'
import { send, toast, useStore } from '../state/store'
import { featureIcon, openFeature } from '../features/FeatureHub'
import { go, openByName } from './nav'
import { Line } from './ui'

interface Item { id: string; title: string; sub?: string; tag: string; icon?: string; run: () => void }
export function Palette() { const on = useStore((s) => s.palette); return on ? <Open /> : null }
/** What is open now, so “create a task from this” knows what “this” is. */
const here = () => { const s = useStore.getState(); return { view: s.centerView, subject: s.subject } }

function Open() {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [past, setPast] = useState<{ text: string }[]>([])
  const [reply, setReply] = useState<Reply | null>(null)
  const [busy, setBusy] = useState(false)
  const [i, setI] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  const before = useRef(document.activeElement as HTMLElement | null)
  const close = () => { useStore.setState({ palette: false }); before.current?.focus?.() }
  const h = useMemo(here, [])
  useEffect(() => { box.current?.focus(); void call('ops.commands').then(setPast, () => undefined) }, [])
  useEffect(() => { setI(0); setReply(null); setErr(null); if (q.trim().length < 2) return setHits([]); let on = true; const t = setTimeout(() => void call('ops.search', q.trim()).then((x) => on && setHits(x), (e) => on && setErr(errText(e))), 140); return () => { on = false; clearTimeout(t) } }, [q])
  const features = useMemo(() => allFeatures().filter((f) => f.status === 'live'), [])
  const run = async (text: string) => {
    setBusy(true); setErr(null)
    try {
      const r = (await call('ops.command', text, h)).reply
      if (r.kind === 'open') { const n = openByName(r.what); if (n) return close(); setReply({ kind: 'text', title: 'Open', lines: [`Nothing in JARVIS is called “${r.what}”.`] }) } else setReply(r)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const items: Item[] = useMemo(() => {
    const t = q.trim()
    if (!t) return [...past.slice(0, 5).map((p) => ({ id: `p:${p.text}`, title: p.text, tag: 'Recent', run: () => setQ(p.text) })), ...suggestFor(h.view, !!h.subject).filter((s) => !past.slice(0, 5).some((p) => p.text === s)).map((s) => ({ id: `s:${s}`, title: s, tag: 'Try', run: () => (setQ(s), void run(s)) }))]
    return [
      { id: 'do', title: t, sub: 'Do this, or look for the answer', tag: 'Command', run: () => void run(t) },
      ...searchFeatures(features, t).slice(0, 4).map((f) => ({ id: `f:${f.id}`, title: f.name, sub: f.description, tag: 'Open', icon: f.icon, run: () => { close(); openFeature(f) } })),
      ...hits.slice(0, 14).map((x) => ({ id: `${x.kind}:${x.id}`, title: x.title, sub: x.sub, tag: KIND_LABEL[x.kind], run: () => { close(); go(x.open) } }))
    ]
  }, [q, past, hits, features, h]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }) }, [i])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (reply) { setReply(null); box.current?.focus() } else close() }
    else if (e.key === 'Tab') { // stays inside while it is open
      const f = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input,button:not(:disabled)')].filter((x) => x.tabIndex >= 0); const a = document.activeElement
      if (e.shiftKey && a === f[0]) (e.preventDefault(), f.at(-1)?.focus()); else if (!e.shiftKey && a === f.at(-1)) (e.preventDefault(), f[0]?.focus())
    } else if (e.target === box.current && !reply) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)) }
      else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (e.metaKey && q.trim()) void run(q.trim()); else items[i]?.run() }
    }
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/60 px-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="Search or command" onKeyDown={key} data-testid="palette" className="flex max-h-[70vh] w-full max-w-[680px] flex-col overflow-hidden rounded-lg border border-[rgba(var(--accent-rgb),0.35)] bg-[#06121b] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-white/10 px-4"><Search size={16} className="text-muted" aria-hidden />
          <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} maxLength={1000} className="min-w-0 flex-1 bg-transparent py-3.5 text-[15px] text-ink outline-none placeholder:text-faint" placeholder="Search everything, or say what you want done" aria-label="Search everything, or say what you want done" role="combobox" aria-expanded={!reply} aria-controls="palette-list" aria-activedescendant={reply ? undefined : `pi-${i}`} data-testid="palette-input" />
        </div>
        {err && <p className="px-4 py-2 text-[13px] text-[#f0525f]">{err}</p>}
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto scroll-thin" >
          {busy ? <p className="px-4 py-3 text-[13px] text-muted">Working…</p> : reply ? <Answer r={reply} close={close} back={() => (setReply(null), box.current?.focus())} /> : (
            <ul id="palette-list" role="listbox" aria-label="Results" className="py-1">{items.map((x, n) => { const Icon = x.icon ? featureIcon(x.icon) : null; return <li key={x.id} id={`pi-${n}`} data-i={n} role="option" aria-selected={n === i} data-testid="palette-item" onMouseMove={() => i !== n && setI(n)} onClick={x.run} className={`flex cursor-pointer items-center gap-3 px-4 py-2 ${n === i ? 'bg-accent/10' : ''}`}>{Icon && <Icon size={14} className="shrink-0 text-accent" />}<span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] text-ink">{x.title}</span>{x.sub && <span className="block truncate text-[12px] text-muted">{x.sub}</span>}</span><span className="shrink-0 text-[12px] text-muted">{x.tag}</span>{n === i && <CornerDownLeft size={12} className="shrink-0 text-muted" aria-hidden />}</li> })}</ul>
          )}
        </div>
        {!q && past.length > 0 && !reply && <div className="border-t border-white/10 px-4 py-2"><button className="text-[12px] text-muted hover:text-ink" onClick={() => void call('ops.clearCommands').then(() => setPast([]))}>Clear recent commands</button></div>}
      </div>
    </div>
  )
}
function Answer({ r, close, back }: { r: Reply; close: () => void; back: () => void }) {
  const [busy, setBusy] = useState(false)
  const yes = useRef<HTMLButtonElement>(null)
  useEffect(() => yes.current?.focus(), [r])
  const Back = () => <button className="hud-btn text-[12.5px]" onClick={back}>Back</button>
  if (r.kind === 'confirm') return <div className="space-y-3 p-4" data-testid="palette-confirm"><p className="text-[14px] text-ink">{r.title}</p><p className="whitespace-pre-wrap text-[13px] text-muted [overflow-wrap:anywhere]">{r.detail}</p><div className="flex gap-2"><button ref={yes} className="hud-btn primary text-[12.5px]" disabled={busy} data-testid="palette-yes" onClick={() => { setBusy(true); void call('ops.confirm', r.id).then((t) => (toast(t), close()), (e) => (toast(errText(e), 'error'), setBusy(false))) }}>{r.button}</button><Back /></div></div>
  if (r.kind === 'ask') return <div className="space-y-3 p-4"><p className="text-[14px] text-ink">{r.text}</p><p className="text-[13px] text-muted">{r.why}</p><div className="flex gap-2"><button ref={yes} className="hud-btn primary text-[12.5px]" onClick={() => { close(); void send(r.text) }}>Ask JARVIS</button><Back /></div></div>
  if (r.kind === 'open') return null
  return (
    <div className="space-y-2 p-4" data-testid="palette-answer">
      <p className="text-[14px] text-ink">{r.title}</p>
      {r.kind === 'text' ? <ul className="space-y-1 text-[13px] text-muted">{r.lines.map((l, n) => <li key={n} className="[overflow-wrap:anywhere]">{l}</li>)}</ul>
        : r.kind === 'timeline' ? <ul className="divide-y divide-white/5">{r.entries.map((e) => <Line key={e.id} e={e} day />)}</ul>
        : <>{r.note && <p className="text-[13px] text-muted">{r.note}</p>}<ul>{r.hits.map((x) => <li key={x.kind + x.id}><button className="w-full rounded px-1 py-1.5 text-left hover:bg-white/5" onClick={() => { close(); go(x.open) }}><span className="block truncate text-[13.5px] text-ink">{x.title}</span><span className="block truncate text-[12px] text-muted">{KIND_LABEL[x.kind]}. {x.sub}</span></button></li>)}</ul></>}
      <div className="flex gap-2 pt-1"><Back />{r.kind === 'text' && r.open && <button ref={yes} className="hud-btn text-[12.5px]" onClick={() => { close(); go(r.open!) }}>Open</button>}</div>
    </div>
  )
}
