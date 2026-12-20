// The website's stand-in for the Mac app's System Status: your Mac as seen from here, through the JARVIS server.
import { useEffect, useState } from 'react'
import { Laptop } from 'lucide-react'
import type { MacStatus } from '@shared/mobile'
import { call, errText } from '../lib/rpc'
import { Panel } from '../components/Panel'

export function MacPanel({ className = '' }: { className?: string }) {
  const [m, setM] = useState<MacStatus | null>(null)
  const [out, setOut] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const get = () => void call('mac.status').then(setM, () => undefined)
    get()
    return window.jarvis.on((e) => (e.type === 'mac-status' ? setM(e.status) : e.type === 'account-status' && get()))
  }, [])
  const line = !m ? 'Checking…' : !m.online ? 'Offline: Mac-only requests will not run.' : m.access === 'off' ? 'Online · remote requests off (turn on in JARVIS on the Mac: Settings → Account)' : m.access === 'view' ? 'Online · look only' : 'Online · look and act'
  return (
    <Panel title="Your Mac" code="02" className={className} right={<span className={`h-2 w-2 rounded-full ${m?.online ? 'bg-ok' : 'bg-faint'}`} />}>
      <div className="flex items-start gap-3" data-testid="web-mac">
        <Laptop size={20} className={m?.online ? 'text-ok' : 'text-faint'} />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] text-ink">{m?.name ?? 'My Mac'}</div>
          <div className="text-[12px] text-muted">{line}</div>
        </div>
        {m?.online && m.access !== 'off' && (
          <button className="hud-btn !py-1 !text-[10px]" disabled={busy} onClick={() => (setBusy(true), void call('mac.view', 'system_status').then(setOut, (e) => setOut(errText(e))).finally(() => setBusy(false)))}>
            {busy ? 'Asking…' : 'Check'}
          </button>
        )}
      </div>
      {out && <p className="mt-2 max-h-28 overflow-y-auto text-[12px] leading-snug text-ink/85 scroll-thin">{out}</p>}
      <p className="mt-2 text-[11px] text-faint">TickR, Hockey, COSMOS, files and system controls run in the JARVIS Mac app.</p>
    </Panel>
  )
}
