// Shared pieces of the Intelligence Centre: loading that follows real changes (no polling), links, and the graphs.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, CirclePause, Loader2, XCircle } from 'lucide-react'
import { layers, type GNode } from '@shared/centre/graph'
import type { HealthPart, Where } from '@shared/centre/views'
import type { Pace } from '@shared/centre/objective'
import { errText } from '../lib/rpc'
import { useStore } from '../state/store'
import { go } from '../ops/nav'

export type Page = 'command' | 'workforce' | 'tasks' | 'objectives' | 'strategy' | 'improve' | 'research' | 'history' | 'diagnostics'
export const toPage = (page: Page, id?: string): void => useStore.setState({ centerView: 'centre', workspace: null, financeOverlay: false, featureHub: false, palette: false, centreFocus: { page, id, at: Date.now() } })
export function openWhere(w: Where): void {
  if ('page' in w) return toPage(w.page, w.id)
  if (w.view === 'memory') return go({ deck: 'memory' })
  go(w)
}
const MINE = new Set(['centre', 'workforce', 'performance', 'research', 'evolution', 'reports', 'ops'])
/** Loads again when something relevant changed, at most once a second. */
export function useCentre<T>(fn: () => Promise<T>, deps: unknown[] = []): [T | null, () => void, string | null] {
  const [v, setV] = useState<T | null>(null), [err, setErr] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => void fn().then((x) => (setV(x), setErr(null)), (e) => setErr(errText(e))), deps)
  useEffect(() => {
    load()
    let t: ReturnType<typeof setTimeout> | null = null
    const off = window.jarvis.on((e) => { if (!t && ((e.type === 'data-changed' && MINE.has(e.entity)) || e.type === 'jobs-changed')) t = setTimeout(() => { t = null; if (document.visibilityState === 'visible') load() }, 1000) })
    const seen = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', seen)
    return () => { off(); if (t) clearTimeout(t); document.removeEventListener('visibilitychange', seen) }
  }, [load])
  return [v, load, err]
}
export const GOOD = '#4fd1a5', WARN = '#e0a83a', BAD = '#f0525f', QUIET = '#7d97a3'
export const PART: Record<HealthPart['state'], [string, string]> = { ok: [GOOD, 'Working'], warn: [WARN, 'Needs attention'], bad: [BAD, 'Broken'], off: [QUIET, 'Off'] }
export const PACE: Record<Pace, string> = { done: GOOD, paused: QUIET, overdue: BAD, behind: BAD, slipping: WARN, 'on track': GOOD, 'not started': QUIET, 'no deadline': QUIET }
export const Dot = ({ color, live }: { color: string; live?: boolean }) => <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`} style={{ background: color }} aria-hidden />
export const PaceTag = ({ pace }: { pace: Pace }) => <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-muted"><Dot color={PACE[pace]} />{pace[0].toUpperCase() + pace.slice(1)}</span>
export function Bar({ value, expected, label }: { value: number; expected?: number | null; label: string }) {
  return (
    <div className="relative h-1.5 w-full rounded-full bg-white/10" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label} title={expected === null || expected === undefined ? `${value}%` : `${value}% done, ${expected}% of the time has passed`}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(value ? 2 : 0, value)}%` }} />
      {expected !== null && expected !== undefined && <span className="absolute -top-1 h-3.5 w-0.5 bg-ink/70" style={{ left: `${Math.min(99, expected)}%` }} aria-hidden />}
    </div>
  )
}
export const ago = (iso: string): string => { const m = Math.round((Date.now() - Date.parse(iso)) / 60_000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) }
export const day = (iso: string): string => new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })
export const lasts = (ms: number | null): string => (ms === null ? 'not known' : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`)
export const words = (s: string): string => { const t = s.replace(/_/g, ' '); return t[0]?.toUpperCase() + t.slice(1) }
export function save(text: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export const Tabs = <T extends string>({ value, options, set, label }: { value: T; options: [T, string][]; set: (v: T) => void; label: string }) => <div className="flex flex-wrap gap-1" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} className={`rounded px-2 py-1 text-[12.5px] ${value === k ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`} aria-pressed={value === k} onClick={() => set(k)}>{l}</button>)}</div>
export const Load = ({ err }: { err: string | null }) => <p className="p-4 text-[13px] text-muted">{err ?? 'Reading…'}</p>
export const Text = ({ children }: { children: ReactNode }) => <p className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{children}</p>

const LOOK = { done: [CheckCircle2, GOOD, 'Finished'], running: [Loader2, '#5fe3ff', 'Running'], ready: [CircleDashed, '#9fc3d4', 'Ready'], waiting: [CirclePause, QUIET, 'Waits for others'], blocked: [AlertTriangle, WARN, 'Blocked'], failed: [XCircle, BAD, 'Failed'] } as const
export const NODE_STATES = Object.keys(LOOK) as GNode['state'][]
/** What depends on what, left to right. The chain that decides the end date has a brighter line. */
export function Graph({ nodes, critical, onOpen, label, testid }: { nodes: GNode[]; critical: string[]; onOpen?: (id: string) => void; label: string; testid?: string }) {
  const W = 196, H = 58, GX = 54, GY = 14
  const { pos, w, h } = useMemo(() => { const l = layers(nodes); return { pos: new Map(l.map((x) => [x.id, { x: 6 + x.col * (W + GX), y: 6 + x.row * (H + GY) }])), w: Math.max(...l.map((x) => x.col), 0) * (W + GX) + W + 12, h: Math.max(...l.map((x) => x.row), 0) * (H + GY) + H + 12 } }, [nodes])
  const main = new Set(critical.slice(1).map((id, i) => `${critical[i]}>${id}`))
  const states = [...new Set(nodes.map((n) => n.state))]
  return (
    <div data-testid={testid}>
      <div className="max-h-[440px] overflow-auto scroll-thin">
        <div className="relative" style={{ width: w, height: h }}>
          <svg width={w} height={h} className="absolute inset-0" role="img" aria-label={label}>
            {nodes.flatMap((n) => n.needs.map((f) => { const a = pos.get(f), b = pos.get(n.id); if (!a || !b) return null; const on = main.has(`${f}>${n.id}`); return <path key={`${f}>${n.id}`} d={`M${a.x + W},${a.y + H / 2} C${a.x + W + 28},${a.y + H / 2} ${b.x - 28},${b.y + H / 2} ${b.x},${b.y + H / 2}`} fill="none" stroke={on ? '#5fe3ff' : 'rgba(150,190,210,0.35)'} strokeWidth={on ? 2 : 1.25} strokeDasharray={n.state === 'running' ? '5 4' : undefined} className={n.state === 'running' ? 'wf-flow' : undefined} /> }))}
          </svg>
          {nodes.map((n) => { const p = pos.get(n.id)!, [Icon, color, word] = LOOK[n.state]; return (
            <button key={n.id} onClick={() => onOpen?.(n.id)} disabled={!onOpen} title={`${n.title}. ${word}. ${n.sub}`} className="absolute flex flex-col justify-center gap-0.5 rounded border bg-[#081521] px-2.5 text-left enabled:hover:border-accent" style={{ left: p.x, top: p.y, width: W, height: H, borderColor: n.state === 'running' ? '#5fe3ff' : 'rgba(255,255,255,0.14)' }}>
              <span className="truncate text-[12.5px] text-ink">{n.title}</span>
              <span className="flex items-center gap-1 truncate text-[11.5px] text-muted"><Icon size={12} style={{ color }} className={n.state === 'running' ? 'animate-spin' : ''} aria-hidden />{word}, {n.sub}</span>
            </button>) })}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">{states.map((s) => { const [Icon, color, word] = LOOK[s]; return <span key={s} className="inline-flex items-center gap-1"><Icon size={12} style={{ color }} aria-hidden />{word}</span> })}{main.size > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 bg-[#5fe3ff]" aria-hidden />The chain that decides when it ends</span>}</p>
    </div>
  )
}
