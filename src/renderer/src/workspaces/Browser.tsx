// Browser dashboard: what JARVIS is doing in the browser, live — the page, the task, each action and
// its verified outcome, approvals, and the controls (automation level, pause, resume, stop).
import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Globe, Loader2, Pause, Play, Settings2, Square, XCircle } from 'lucide-react'
import type { BrowserMode, BrowserState } from '@shared/types'
import { toolLabel } from '@shared/toolLabels'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { WsHeader } from '../components/WsHeader'

const MODES: { id: BrowserMode; label: string; hint: string }[] = [
  { id: 'observe', label: 'Observe only', hint: 'JARVIS can read pages and tabs, but not click, type or navigate.' },
  { id: 'ask', label: 'Ask every time', hint: 'Every browser action shows you an approval card first.' },
  { id: 'routine', label: 'Routine actions', hint: 'Opening pages, reading, scrolling, typing and ordinary clicks run; form submissions and downloads ask.' },
  { id: 'autonomous', label: 'Autonomous', hint: 'Runs multi-step tasks on its own, except the always-ask actions.' }
]

export function Browser() {
  const web = window.jarvis.platform === 'web'
  const tick = useStore((s) => s.browserTick)
  const approvals = useStore((s) => s.approvals)
  const [st, setSt] = useState<BrowserState | null>(null)
  const refresh = () => call('browser.state').then(setSt, () => undefined)
  useEffect(() => {
    if (web) return
    void refresh()
    const t = setInterval(refresh, 3000)
    return () => clearInterval(t)
  }, [tick])
  if (web)
    return (
      <>
        <WsHeader title="Browser" />
        <p className="p-6 text-[14px] text-muted">Browser automation runs in the JARVIS Mac app, in Safari on your Mac.</p>
      </>
    )
  if (!st) return <Loader2 className="m-6 animate-spin text-accent" />
  const pending = approvals.filter((a) => a.tool.startsWith('browser_'))
  const act = (fn: () => Promise<BrowserState>) => fn().then(setSt, (e) => toast(errText(e), 'error'))

  return (
    <>
      <WsHeader
        title="Browser"
        sub={`JARVIS operates ${st.browser} on this Mac. It reads pages as untrusted data, verifies each action, and always asks before purchases, payments, sending or publishing, deleting, and security changes.`}
        right={
          <div className="flex gap-1.5">
            {st.paused ? (
              <button className="hud-btn primary flex items-center gap-1.5" onClick={() => act(() => call('browser.pause', false))}>
                <Play size={13} /> Resume
              </button>
            ) : (
              <button className="hud-btn flex items-center gap-1.5" onClick={() => act(() => call('browser.pause', true))} title="Stop JARVIS acting in the browser until you resume">
                <Pause size={13} /> Pause
              </button>
            )}
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => void call('chat.cancel')} title="Cancel the current task">
              <Square size={12} /> Stop task
            </button>
          </div>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
        {st.setup && (
          <div className="mb-4 rounded-sm border border-amber/40 bg-amber/5 p-3 text-[13px] text-ink/90">
            <div className="mb-1 flex items-center gap-1.5 text-amber">
              <AlertTriangle size={14} /> Setup needed
            </div>
            {st.setup.message}
            {(st.setup.kind === 'automation-permission' || st.setup.kind === 'screen-recording') && (
              <button className="hud-btn mt-2 flex items-center gap-1.5" onClick={() => void call('app.openPrivacy', st.setup!.kind === 'screen-recording' ? 'screen' : 'automation')}>
                <Settings2 size={12} /> Open System Settings
              </button>
            )}
          </div>
        )}
        {st.paused && <div className="mb-4 rounded-sm border border-amber/40 p-3 text-[13px] text-amber">Paused: JARVIS will not act in the browser until you resume.</div>}
        <section className="mb-5 grid gap-3 md:grid-cols-2">
          <div className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Automation level</div>
            <div className="grid gap-1.5">
              {MODES.map((m) => (
                <button key={m.id} onClick={() => act(() => call('browser.setMode', m.id))} className={`rounded-sm border px-2.5 py-1.5 text-left ${st.mode === m.id ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft' : 'border-white/10 hover:border-white/25'}`}>
                  <div className={`text-[13.5px] ${st.mode === m.id ? 'text-accent' : 'text-ink'}`}>{m.label}</div>
                  <div className="text-[11.5px] text-muted">{m.hint}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div className="rounded-sm border border-white/10 p-3">
              <div className="hud-label mb-1">Active page</div>
              {st.active ? (
                <>
                  <div className="truncate text-[14px] text-ink">{st.active.title || '(untitled)'}</div>
                  <div className="truncate text-[12px] text-muted">{st.active.url}</div>
                </>
              ) : (
                <div className="text-[13px] text-muted">{st.browser} is not open.</div>
              )}
              <div className="mt-2 text-[12px] text-faint">
                {st.tabs.length} tab{st.tabs.length === 1 ? '' : 's'} open
              </div>
            </div>
            <div className="rounded-sm border border-white/10 p-3">
              <div className="hud-label mb-1">Current task</div>
              <div className="text-[13.5px] text-ink/90">{st.task ?? 'None. Ask JARVIS to do something in the browser.'}</div>
            </div>
            {pending.length > 0 && (
              <div className="rounded-sm border border-amber/40 p-3">
                <div className="hud-label mb-1 !text-amber">Waiting for your approval</div>
                {pending.map((p) => (
                  <div key={p.id} className="text-[13px] text-ink">
                    {p.title} — approve or decline in Comms
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
        <section className="mb-5 grid gap-3 md:grid-cols-[1.4fr_1fr]">
          <div className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Actions (newest first)</div>
            {!st.log.length && <p className="text-[12.5px] text-faint">Nothing yet.</p>}
            <div className="space-y-1">
              {st.log.map((l, i) => (
                <div key={i} className="flex items-start gap-2 text-[12.5px]">
                  {l.ok ? <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-accent" /> : <XCircle size={12} className="mt-0.5 shrink-0 text-crimson" />}
                  <span className="data w-14 shrink-0 text-faint">{new Date(l.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span>
                  <span className="w-20 shrink-0 text-muted">{toolLabel(`browser_${l.action}`).replace(/^browser /, '')}</span>
                  <span className={l.ok ? 'text-ink/85' : 'text-crimson/90'}>{l.detail}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-sm border border-white/10 p-3">
            <div className="hud-label mb-2">Pages visited</div>
            {!st.visited.length && <p className="text-[12.5px] text-faint">None yet.</p>}
            {st.visited.map((v, i) => (
              <div key={i} className="mb-1 text-[12.5px]">
                <div className="flex items-center gap-1.5 truncate text-ink/90">
                  <Globe size={11} className="shrink-0 text-accent" />
                  {v.title || v.url}
                </div>
                <div className="truncate pl-4 text-[11px] text-faint">{v.url}</div>
              </div>
            ))}
          </div>
        </section>
        <p className="text-[12px] text-faint">The full history is in the Intelligence centre’s Activity tab. JARVIS never types passwords, never bypasses logins, CAPTCHAs or paywalls, and uses your signed-in Safari sessions only when you ask it to work on those sites.</p>
      </div>
    </>
  )
}
