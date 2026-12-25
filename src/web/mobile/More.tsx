import { useEffect, useState } from 'react'
import { Bell, BookOpen, Clock, CreditCard, Download, FolderKanban, Laptop, LogOut, Settings as Gear, Share, SquarePlus, UserRound } from 'lucide-react'
import { PUSH_CATEGORIES, PUSH_INFO, type MacStatus, type PushCategory } from '@shared/mobile'
import { Notifications } from '@renderer/panels/Notifications'
import { load, openSettings, openWorkspace, toast, useStore } from '@renderer/state/store'
import { call, errText } from '@renderer/lib/rpc'
import { isIOS, usePwa, type Push, type PushState } from '../app/pwa'
import { RowButton, Sheet } from './ui'

export type MorePage = 'alerts' | 'push' | 'mac' | 'install' | null
const H = ({ children }: { children: string }) => <h3 className="mt-5 mb-2 px-1 font-display text-[10px] tracking-[0.2em] text-muted uppercase">{children}</h3>

export function useMac(): MacStatus | null {
  const [m, setM] = useState<MacStatus | null>(null)
  useEffect(() => {
    const get = () => void call('mac.status').then(setM, () => undefined)
    get()
    return window.jarvis.on((e) => (e.type === 'mac-status' ? setM(e.status) : e.type === 'account-status' && e.status.sync.state === 'idle' && get()))
  }, [])
  return m
}
export const macLine = (m: MacStatus | null) => (!m ? 'Checking…' : !m.online ? 'Offline. Mac-only requests will not run.' : m.access === 'off' ? 'Online, but remote requests are turned off' : m.access === 'view' ? 'Online · look only' : 'Online · can look and act')

function PushPage({ push, onBack, onInstall }: { push: Push; onBack: () => void; onInstall: () => void }) {
  const [s, setS] = useState<{ state: PushState; categories: PushCategory[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => push.status().then(setS, (e) => toast(errText(e), 'warn'))
  useEffect(() => void refresh(), [])
  const run = (f: () => Promise<unknown>) => {
    setBusy(true)
    void f().catch((e) => toast(errText(e), 'warn')).finally(() => void refresh().finally(() => setBusy(false)))
  }
  const on = s?.state === 'on'
  return (
    <Sheet title="Notifications" onBack={onBack}>
      <div data-testid="m-push">
        {s?.state === 'install-first' && (
          <div className="m-card p-4 text-[14.5px] text-ink/90">
            iPhone only delivers notifications to apps on your Home Screen. Add JARVIS there first, open it from its icon, then turn notifications on here.
            <button className="hud-btn primary mt-3 w-full" onClick={onInstall}>Show me how</button>
          </div>
        )}
        {s?.state === 'unsupported' && <div className="m-card p-4 text-[14.5px] text-muted">This browser does not support notifications.</div>}
        {s?.state === 'blocked' && <div className="m-card p-4 text-[14.5px] text-ink/90">Notifications are blocked for JARVIS. {isIOS() ? 'Turn them on in iPhone Settings → Notifications → JARVIS.' : 'Allow them in this browser’s site settings.'}</div>}
        {(s?.state === 'off' || on) && (
          <>
            <div className="m-card">
              <button className="m-row" role="switch" aria-checked={on} disabled={busy} onClick={() => run(() => (on ? push.disable() : push.enable(s!.categories)))}>
                <span className="flex-1 text-[15.5px] text-ink">Notifications on this device</span>
                <span className="m-switch" data-on={on || undefined} />
              </button>
            </div>
            {on && (
              <>
                <H>Tell me about</H>
                <div className="m-card">
                  {PUSH_CATEGORIES.map((c) => {
                    const active = s!.categories.includes(c)
                    return (
                      <button key={c} className="m-row" role="switch" aria-checked={active} disabled={busy} onClick={() => run(() => push.setCategories(active ? s!.categories.filter((x) => x !== c) : [...s!.categories, c]))}>
                        <span className="flex-1"><span className="block text-[15px] text-ink">{PUSH_INFO[c].label}</span><span className="block text-[12.5px] text-muted">{PUSH_INFO[c].hint}</span></span>
                        <span className="m-switch" data-on={active || undefined} />
                      </button>
                    )
                  })}
                </div>
                <button className="hud-btn mt-4 w-full" disabled={busy} onClick={() => run(async () => toast((await push.test()) ? 'Test sent. It should appear in a moment.' : 'The push service did not accept it. Turn notifications off and on again.', 'info'))}>Send a test</button>
              </>
            )}
            <p className="mt-4 px-1 text-[12.5px] text-faint">Alerts can show on your lock screen, including the start of a reply. Hide previews in your phone’s notification settings if you prefer.</p>
          </>
        )}
      </div>
    </Sheet>
  )
}

function MacPage({ mac, onBack }: { mac: MacStatus | null; onBack: () => void }) {
  const [out, setOut] = useState<{ title: string; text: string } | null>(null)
  const [busy, setBusy] = useState('')
  const view = (tool: string, title: string) => {
    setBusy(tool)
    void call('mac.view', tool).then((text) => setOut({ title, text }), (e) => setOut({ title: 'Not available', text: errText(e) })).finally(() => setBusy(''))
  }
  return (
    <Sheet title="My Mac" onBack={onBack}>
      <div className="m-card p-4" data-testid="m-mac">
        <div className="flex items-center gap-2 text-[16px] text-ink"><span className={`h-2.5 w-2.5 rounded-full ${mac?.online ? 'bg-ok' : 'bg-faint'}`} />{mac?.name ?? 'Your Mac'}</div>
        <div className="mt-1 text-[13.5px] text-muted">{macLine(mac)}</div>
        {mac?.online && mac.access === 'off' && <p className="mt-3 text-[13.5px] text-ink/85">To use it from here, open JARVIS on the Mac: Settings → Account → Your other devices.</p>}
        {!mac?.online && <p className="mt-3 text-[13.5px] text-ink/85">JARVIS must be open on the Mac, signed in to this account, with the Mac awake and online.</p>}
      </div>
      {mac?.online && mac.access !== 'off' && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[['system_status', 'Status'], ['calendar_list', 'Calendar'], ['reminders_list', 'Reminders']].map(([t, l]) => <button key={t} className="hud-btn !px-1" disabled={!!busy} onClick={() => view(t, l)}>{busy === t ? 'Asking…' : l}</button>)}
        </div>
      )}
      {out && <div className="m-card selectable mt-3 p-4" data-testid="m-mac-out"><div className="mb-1 font-display text-[10px] tracking-[0.18em] text-accent uppercase">{out.title}</div><div className="text-[14px] whitespace-pre-wrap text-ink/90">{out.text}</div></div>}
      <H>What works where</H>
      <div className="m-card p-4 text-[13.5px] leading-relaxed text-ink/85">
        <p><b className="text-accent">Anywhere:</b> chat, voice, memory, tasks, notes, projects, web research, news, weather, briefings.</p>
        <p className="mt-2"><b className="text-accent">Through your Mac:</b> Mac status, its calendar and reminders, searching its documents. If you allow it, also opening apps and websites, music, and your saved scripts. Ask in chat; each action needs your OK.</p>
        <p className="mt-2"><b className="text-accent">Only at the Mac:</b> Finder and file changes, the shell, Gmail, iMessage and calls, the camera view, and the larger workspaces such as TickR, Hockey, COSMOS, Sonic and Video.</p>
      </div>
    </Sheet>
  )
}

function InstallPage({ onBack }: { onBack: () => void }) {
  const pwa = usePwa()
  return (
    <Sheet title="Add to Home Screen" onBack={onBack}>
      <div className="m-card p-4 text-[15px] leading-relaxed text-ink/90" data-testid="m-install">
        {pwa.installed ? 'JARVIS is installed and running as an app.' : isIOS() ? (
          <ol className="space-y-3">
            <li className="flex gap-3"><Share size={20} className="mt-0.5 shrink-0 text-accent" /><span>In Safari, tap <b>Share</b>. On newer iPhones it may be inside the <b>···</b> menu.</span></li>
            <li className="flex gap-3"><SquarePlus size={20} className="mt-0.5 shrink-0 text-accent" /><span>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</span></li>
            <li className="flex gap-3"><Download size={20} className="mt-0.5 shrink-0 text-accent" /><span>Open JARVIS from its new icon and sign in once.</span></li>
          </ol>
        ) : pwa.install ? <button className="hud-btn primary w-full" onClick={() => void pwa.install!.prompt()}>Install JARVIS</button> : 'Use your browser’s menu and choose “Install” or “Add to Home Screen”.'}
      </div>
    </Sheet>
  )
}

export function More({ page, setPage, push }: { page: MorePage; setPage: (p: MorePage) => void; push: Push }) {
  const unread = useStore((s) => s.notifications.filter((n) => !n.readAt).length)
  const account = useStore((s) => s.account)
  const mac = useMac()
  const pwa = usePwa()
  const back = () => setPage(null)
  return (
    <div className="relative h-full">
      <div className="m-scroll" data-testid="m-more">
        <div className="m-card mt-1">
          <RowButton icon={<Bell size={19} />} title="Alerts" hint={unread ? `${unread} unread` : 'Nothing new'} onClick={() => setPage('alerts')} />
          <RowButton icon={<BookOpen size={19} />} title="Daily briefing" onClick={() => void load.briefing()} />
          <RowButton icon={<Clock size={19} />} title="Timeline" hint="Your history with JARVIS" onClick={() => openWorkspace('timeline')} />
          <RowButton icon={<FolderKanban size={19} />} title="Project workspaces" onClick={() => openWorkspace('projects')} />
          <RowButton icon={<UserRound size={19} />} title="Profile" hint="What JARVIS knows about you" onClick={() => openWorkspace('profile')} />
        </div>
        <H>Devices</H>
        <div className="m-card">
          <RowButton icon={<Laptop size={19} />} title="My Mac" hint={macLine(mac)} onClick={() => setPage('mac')} />
          <RowButton icon={<Bell size={19} />} title="Notifications" hint="Choose what reaches this device" onClick={() => setPage('push')} />
          {!pwa.installed && <RowButton icon={<SquarePlus size={19} />} title="Add to Home Screen" hint="Opens full screen, like an app" onClick={() => setPage('install')} />}
        </div>
        <H>Account</H>
        <div className="m-card">
          <RowButton icon={<CreditCard size={19} />} title="Account and subscription" hint={account?.email ?? undefined} onClick={() => openSettings('account')} />
          <RowButton icon={<Gear size={19} />} title="Settings" hint="AI, memory, appearance" onClick={() => openSettings('appearance')} />
          <RowButton icon={<LogOut size={19} />} title="Sign out" hint="On this device only" right={<span />} onClick={() => window.confirm('Sign out of JARVIS on this device?') && void push.disable().catch(() => undefined).then(() => call('account.signOut'))} />
        </div>
      </div>
      {page === 'alerts' && <Sheet title="Alerts" onBack={back}><Notifications /></Sheet>}
      {page === 'push' && <PushPage push={push} onBack={back} onInstall={() => setPage('install')} />}
      {page === 'mac' && <MacPage mac={mac} onBack={back} />}
      {page === 'install' && <InstallPage onBack={back} />}
    </div>
  )
}
