// Small shared pieces for Evolution Centre (consistent with the JARVIS HUD: glass panels, display type,
// cyan accents). Data hooks refresh on real change events only.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import type { Level, OrbState, ProposalStatus } from '@shared/sii'
import { LEVEL_LABEL, STATUS_LABEL } from '@shared/sii'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

/** Load data and reload it when SII, Performance or memory data change (and on `deps`). */
export function useLive<T>(load: () => Promise<T>, deps: unknown[] = [], entities: string[] = ['evolution', 'performance']): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef(load)
  ref.current = load
  const reload = useCallback(() => {
    void ref.current().then(
      (d) => (setData(d), setError(null)),
      (e) => setError(errText(e))
    )
  }, [])
  useEffect(() => {
    reload()
    let t: ReturnType<typeof setTimeout> | null = null
    const off = window.jarvis.on((e) => {
      if (e.type === 'data-changed' && entities.includes(e.entity)) {
        if (t) clearTimeout(t)
        t = setTimeout(reload, 250)
      }
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, deps)
  return { data, error, reload }
}

/** Run an action with a busy state; errors become a toast (never silent). */
export function useAct(): [(key: string, f: () => Promise<unknown>, ok?: string) => Promise<boolean>, string | null] {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(key)
    try {
      await f()
      if (ok) toast(ok, 'info')
      return true
    } catch (e) {
      toast(errText(e), 'error')
      return false
    } finally {
      setBusy(null)
    }
  }
  return [run, busy]
}

export const Card = ({ title, right, children, className = '', testid }: { title: string; right?: ReactNode; children: ReactNode; className?: string; testid?: string }) => (
  <section className={`rounded-sm border border-[rgba(var(--accent-rgb),0.12)] bg-[linear-gradient(160deg,rgba(10,30,52,0.55),rgba(3,10,20,0.45))] p-3.5 ${className}`} data-testid={testid}>
    <div className="mb-2.5 flex items-center gap-2">
      <h3 className="font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">{title}</h3>
      <div className="ml-auto flex items-center gap-1.5">{right}</div>
    </div>
    {children}
  </section>
)

export const Stat = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warn' | 'bad' | 'ok' }) => (
  <div className="rounded-sm border border-white/[0.07] bg-black/20 px-3 py-2">
    <div className="font-display text-[8.5px] tracking-[0.2em] text-faint uppercase">{label}</div>
    <div className={`mt-0.5 font-display text-[20px] ${tone === 'bad' ? 'text-crimson' : tone === 'warn' ? 'text-amber' : tone === 'ok' ? 'text-[#3ddc84]' : 'text-ink'}`}>{value}</div>
    {sub && <div className="text-[11px] text-muted">{sub}</div>}
  </div>
)

export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-sm border border-dashed border-white/10 px-3 py-4 text-center text-[12.5px] text-faint">{children}</div>

export const Btn = ({ children, onClick, busy, disabled, primary, danger, small, title, testid }: { children: ReactNode; onClick: () => void; busy?: boolean; disabled?: boolean; primary?: boolean; danger?: boolean; small?: boolean; title?: string; testid?: string }) => (
  <button className={`hud-btn inline-flex items-center gap-1.5 ${primary ? 'primary' : ''} ${danger ? 'danger' : ''} ${small ? '!px-2 !py-0.5 text-[10px]' : ''}`} onClick={onClick} disabled={busy || disabled} title={title} data-testid={testid}>
    {busy && <Loader2 size={11} className="animate-spin" />}
    {children}
  </button>
)

const STATUS_TONE: Partial<Record<ProposalStatus, string>> = {
  awaiting_approval: 'text-amber border-amber/40',
  approved: 'text-accent border-[rgba(var(--accent-rgb),0.4)]',
  experimenting: 'text-[#b49cff] border-[#b49cff]/40',
  testing: 'text-[#b49cff] border-[#b49cff]/40',
  ready_for_deployment: 'text-amber border-amber/40',
  deployed: 'text-accent border-[rgba(var(--accent-rgb),0.4)]',
  verified: 'text-[#3ddc84] border-[#3ddc84]/40',
  failed: 'text-crimson border-crimson/40',
  rolled_back: 'text-crimson border-crimson/40',
  rejected: 'text-faint border-white/10',
  archived: 'text-faint border-white/10'
}
export const StatusBadge = ({ s }: { s: ProposalStatus }) => <span className={`inline-flex shrink-0 items-center rounded-sm border px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] uppercase ${STATUS_TONE[s] ?? 'text-muted border-white/15'}`}>{STATUS_LABEL[s]}</span>
export const LevelBadge = ({ l }: { l: Level }) => <span className={`inline-flex shrink-0 items-center rounded-sm border px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] uppercase ${l >= 3 ? 'border-crimson/40 text-crimson' : l === 2 ? 'border-amber/40 text-amber' : 'border-white/15 text-muted'}`} title={LEVEL_LABEL[l]}>L{l} · {LEVEL_LABEL[l]}</span>
export const OriginBadge = ({ o }: { o: 'measured' | 'ai' | 'user' }) => <span className={`inline-flex shrink-0 items-center rounded-sm border px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] uppercase ${o === 'measured' ? 'border-[#3ddc84]/40 text-[#3ddc84]' : o === 'ai' ? 'border-[#b49cff]/40 text-[#b49cff]' : 'border-white/15 text-muted'}`} title={o === 'measured' ? 'Based on measurements JARVIS took' : o === 'ai' ? 'Generated by AI — check the sources' : 'Entered by you'}>{o === 'measured' ? 'Measured' : o === 'ai' ? 'AI-generated' : 'You'}</span>

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '—')
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`)
export const secs = (ms: number | null | undefined) => (ms === null || ms === undefined ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)

/** Save JSON as a file the user downloads (their data, from the real database). */
export function download(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// ---------------------------------------------------------------- the Evolution Orb
export const ORB: Record<OrbState, { label: string; color: string }> = {
  monitoring: { label: 'Monitoring', color: '#3a8bff' },
  researching: { label: 'Researching', color: '#40e0ff' },
  analyzing: { label: 'Analyzing', color: '#b07cff' },
  approval: { label: 'Approval required', color: '#ffb547' },
  success: { label: 'Improvement verified', color: '#3ddc84' },
  error: { label: 'Error', color: '#ff4d5e' },
  paused: { label: 'Paused', color: '#8a96a6' },
  off: { label: 'Off', color: '#5a6470' }
}

/** The orb's colour and motion come from the real activity state (no random animation). */
export function EvolutionOrb({ state, onClick, size = 64 }: { state: OrbState; onClick: () => void; size?: number }) {
  const o = ORB[state]
  const busy = state === 'researching' || state === 'analyzing'
  return (
    <button className={`evo-orb ${busy ? 'busy' : ''} ${state === 'approval' ? 'alert' : ''} ${state === 'off' || state === 'paused' ? 'still' : ''}`} style={{ ['--orb' as string]: o.color, width: size, height: size }} onClick={onClick} aria-label={`Evolution activity: ${o.label}`} title={`${o.label} — click for details`} data-testid="evolution-orb" data-state={state}>
      <span className="core" />
    </button>
  )
}
