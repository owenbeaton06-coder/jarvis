import { CheckCircle2, CircleSlash, Clock, Play, ShieldAlert, Terminal, XCircle } from 'lucide-react'
import { Panel } from '../components/Panel'
import { openSettings, send, useStore } from '../state/store'
import { call } from '../lib/rpc'
import { fmtTime } from '../lib/format'

/** COMMAND mode: pending authorizations, a live operations feed and registered scripts. */
export function CommandConsole({ className = '' }: { className?: string }) {
  const approvals = useStore((s) => s.approvals)
  const log = useStore((s) => s.log)
  const scripts = useStore((s) => s.settings?.scripts ?? [])
  const tools = useStore((s) => s.tools)
  const desktop = tools.filter((t) => ['desktop', 'files'].includes(t.category))
  const icon = { ok: <CheckCircle2 size={12} className="text-ok" />, error: <XCircle size={12} className="text-crimson" />, denied: <CircleSlash size={12} className="text-amber" />, pending: <Clock size={12} className="text-accent" /> }
  return (
    <Panel title="Command console" code="CMD" className={className} bodyClass="min-h-0 grid grid-cols-[1.25fr_1fr] gap-0">
      <div className="flex min-h-0 flex-col border-r border-[rgba(var(--mode-rgb),0.12)]">
        <div className="hud-label-sm px-3 pt-2.5 pb-1.5">Operations feed</div>
        <div className="selectable min-h-0 flex-1 overflow-y-auto px-3 pb-2 scroll-thin">
          {log.length === 0 && <div className="py-4 text-[13px] text-muted">No operations yet. Ask JARVIS to do something on your Mac.</div>}
          {log.slice(0, 60).map((e) => (
            <div key={e.id} className="flex items-center gap-2 py-0.5 text-[12.5px]" title={`${e.args}\n${e.result ?? ''}`}>
              {icon[e.status]}
              <span className="data w-12 text-[10.5px] text-faint">{fmtTime(e.createdAt)}</span>
              <span className="data w-36 truncate text-ink">{e.tool}</span>
              <span className="flex-1 truncate text-muted">{e.result ?? ''}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto p-3 scroll-thin">
        <div className="hud-label-sm mb-1.5 flex items-center gap-1.5">
          <ShieldAlert size={11} /> Awaiting authorization ({approvals.length})
        </div>
        {approvals.length === 0 ? (
          <div className="mb-3 text-[12.5px] text-muted">Nothing pending. Sensitive actions appear here and in Comms.</div>
        ) : (
          approvals.map((a) => (
            <div key={a.id} className={`mb-2 rounded-sm border p-2 text-[12.5px] ${a.danger ? 'border-crimson/50 bg-crimson/10' : 'border-amber/40 bg-amber/5'}`}>
              <div className="text-ink">{a.title}</div>
              <pre className="data mt-1 max-h-20 overflow-auto text-[11px] whitespace-pre-wrap text-muted">{a.detail}</pre>
              <div className="mt-1.5 flex gap-1.5">
                <button className={`hud-btn !py-1 ${a.danger ? 'danger' : 'primary'}`} onClick={() => call('approval.respond', a.id, true)}>
                  Authorize
                </button>
                <button className="hud-btn !py-1" onClick={() => call('approval.respond', a.id, false)}>
                  Deny
                </button>
              </div>
            </div>
          ))
        )}
        <div className="hud-label-sm mt-1 mb-1.5 flex items-center gap-1.5">
          <Terminal size={11} /> Registered scripts
        </div>
        {scripts.length === 0 ? (
          <button className="text-left text-[12.5px] text-muted underline" onClick={() => openSettings('system')}>
            Register scripts JARVIS may run →
          </button>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {scripts.map((s) => (
              <button key={s.name} className="hud-btn flex items-center gap-1 !py-1" title={s.command} onClick={() => void send(`Run my "${s.name}" script.`)}>
                <Play size={11} /> {s.name}
              </button>
            ))}
          </div>
        )}
        <div className="hud-label-sm mt-3 mb-1">Capabilities</div>
        <div className="flex flex-wrap gap-1">
          {desktop.map((t) => (
            <span key={t.name} className={`rounded-sm border px-1.5 py-0.5 text-[10.5px] ${t.mode === 'deny' ? 'border-white/5 text-faint line-through' : t.mode === 'ask' ? 'border-amber/30 text-amber/90' : 'border-[rgba(var(--accent-rgb),0.25)] text-ink/80'}`} title={`${t.description} — ${t.mode === 'auto' ? 'allowed' : t.mode === 'ask' ? 'asks first' : 'disabled'}`}>
              {t.name}
            </span>
          ))}
        </div>
      </div>
    </Panel>
  )
}
