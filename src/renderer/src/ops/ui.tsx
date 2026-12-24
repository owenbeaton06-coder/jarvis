import { useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleSlash, XCircle } from 'lucide-react'
import type { Check } from '@shared/ops/arch'
import type { Entry } from '@shared/ops/timeline'
import { useLoad } from '../anomaly/AnomalyCentre'
import { go } from './nav'

export const useOps = <T,>(fn: () => Promise<T>, deps: unknown[] = [], every = 0) => useLoad(fn, deps, every, 'ops')
const LOOK = { ok: [CheckCircle2, '#4fd1a5', 'Working'], warn: [AlertTriangle, '#e0a83a', 'Needs attention'], bad: [XCircle, '#f0525f', 'Broken'], off: [CircleSlash, '#7d97a3', 'Off'] } as const
/** A state is always an icon with a word, never a colour alone. */
export function State({ s, label }: { s: Check['state']; label?: string }) {
  const [Icon, color, word] = LOOK[s]
  return <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted"><Icon size={13} style={{ color }} aria-hidden />{label ?? word}</span>
}
export const Box = ({ title, right, children, testid, className = '' }: { title: string; right?: ReactNode; children: ReactNode; testid?: string; className?: string }) => (
  <section className={`min-w-0 rounded border border-white/10 bg-black/20 p-3 ${className}`} data-testid={testid}>
    <div className="mb-2 flex items-center gap-2"><h3 className="text-[13px] font-medium text-ink">{title}</h3><span className="ml-auto flex items-center gap-1.5">{right}</span></div>
    {children}
  </section>
)
export const Nothing = ({ children }: { children: ReactNode }) => <p className="text-[12.5px] text-faint">{children}</p>
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
export const dayOf = (iso: string) => { const d = new Date(iso), t = new Date(); const k = (x: Date) => x.toDateString(); const y = new Date(t); y.setDate(t.getDate() - 1); return k(d) === k(t) ? 'Today' : k(d) === k(y) ? 'Yesterday' : d.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() === t.getFullYear() ? {} : { year: 'numeric' }) }) }
export function Line({ e, day }: { e: Entry; day?: boolean }) {
  const [more, setMore] = useState(false)
  return (
    <li className="flex gap-3 py-1.5" data-testid="ops-entry">
      <time className="w-[74px] shrink-0 pt-px text-[12px] tabular-nums text-faint" dateTime={e.at}>{day ? new Date(e.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : clock(e.at)}</time>
      <div className="min-w-0 flex-1">
        <button className="block max-w-full text-left text-[13px] text-ink [overflow-wrap:anywhere] hover:text-accent" onClick={() => (e.open ? go(e.open) : setMore(!more))}>{e.title}</button>
        {e.detail && <p className={`text-[12px] text-muted [overflow-wrap:anywhere] ${more ? '' : 'line-clamp-2'}`}>{e.detail}</p>}
        <p className="text-[11.5px] text-faint">{e.source}{e.project ? `, project ${e.project}` : ''}</p>
      </div>
      {e.ok === false && <State s="bad" label="Failed" />}
    </li>
  )
}
export const input = 'w-full rounded border border-white/15 bg-black/30 px-2 py-1.5 text-[13px] text-ink outline-none placeholder:text-faint focus:border-accent'
