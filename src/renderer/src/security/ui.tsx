import type { ReactNode } from 'react'
import { BadgeCheck, CircleHelp, UserCheck } from 'lucide-react'
import type { Standing } from '@shared/security'
import { STANDING_LABEL } from '@shared/security'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { useLoad } from '../anomaly/AnomalyCentre'

export type SecPage = 'overview' | 'accounts' | 'credentials' | 'devices' | 'permissions' | 'network' | 'threats' | 'incidents' | 'map' | 'reports' | 'settings'
export type Go = (p: SecPage, incident?: number | null) => void
export const useSec = <T,>(fn: () => Promise<T>, deps: unknown[] = [], every = 0) => useLoad(fn, deps, every, 'security')
/** Runs something, says how it went, and answers whether it worked. */
export async function doIt(p: Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    const r = await p
    if (ok || typeof r === 'string') toast(ok ?? String(r).slice(0, 200), 'info')
    return true
  } catch (e) {
    toast(errText(e), 'error')
    return false
  }
}
export const openUrl = (u: string) => void doIt(call('sec.open', u))
export const Link = ({ url, children, testid }: { url: string; children: ReactNode; testid?: string }) => <button className="text-left text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent" onClick={() => openUrl(url)} data-testid={testid}>{children}</button>
/** Proven or only suspected: a word and an icon, never colour alone. */
export const Stand = ({ s }: { s: Standing }) => <span className={`inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 text-[11px] ${s === 'suspected' ? 'border border-dashed border-white/25 text-muted' : 'border border-white/15 text-ink'}`}>{s === 'suspected' ? <CircleHelp size={11} /> : s === 'confirmed' ? <UserCheck size={11} /> : <BadgeCheck size={11} />}{STANDING_LABEL[s]}</span>
export const Small = ({ onClick, children, testid, danger, disabled }: { onClick: () => void; children: ReactNode; testid?: string; danger?: boolean; disabled?: boolean }) => <button className={`hud-btn !px-2 !py-0.5 text-[12px] ${danger ? 'danger' : ''}`} onClick={onClick} data-testid={testid} disabled={disabled}>{children}</button>
export const propose = (kind: Parameters<typeof prop>[0], target: string, incident?: number | null) => void doIt(prop(kind, target, incident))
const prop = async (kind: 'reset-permission' | 'disable-startup' | 'revoke-session' | 'revoke-device' | 'signout-others' | 'gitignore', target: string, incident?: number | null): Promise<void> => { await call('sec.propose', kind, target, incident ?? null); document.querySelector('[data-testid="sec-scroll"]')?.scrollTo({ top: 0, behavior: 'smooth' }) }
