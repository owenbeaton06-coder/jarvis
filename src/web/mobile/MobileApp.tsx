// JARVIS on a phone: five sections, a central talk button, and the same panels, store and account as
// everywhere else. Only what a section needs is mounted.
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Bell, Brain, ChevronRight, House, Laptop, LayoutGrid, Menu, MessageSquare, Mic, Square } from 'lucide-react'
import { Core } from '@renderer/hud/Core'
import { BriefingPanel } from '@renderer/panels/BriefingPanel'
import { ClockWeather } from '@renderer/panels/ClockWeather'
import { Comms } from '@renderer/panels/Comms'
import { IntelCentre } from '@renderer/panels/IntelCentre'
import { HomeDeck } from '@renderer/home/HomeDeck'
import { SystemStatus } from '@renderer/home/SystemStatus'
import { CenterView } from '@renderer/home/CenterView'
import { SystemNav } from '@renderer/systems/Systems'
import { MemoryUniverse } from '@renderer/memory/MemoryUniverse'
import { ChevronLeft } from 'lucide-react'
import { Settings } from '@renderer/settings/Settings'
import { Workspaces } from '@renderer/workspaces/Workspaces'
import { Toasts } from '@renderer/components/Toasts'
import { relDue } from '@renderer/lib/format'
import { useWebBoot } from '@renderer/webapp/webBoot'
import { send, useStore } from '@renderer/state/store'
import { stopSpeaking, tapCore } from '@renderer/webapp/webVoice'
import { call } from '@renderer/lib/rpc'
import { usePwa, type Push } from '../app/pwa'
import { macLine, More, useMac, type MorePage } from './More'
import { Voice } from './Voice'
import { FeatureHub, openFeatureHub } from '@renderer/features/FeatureHub'
import { Nexus } from '@renderer/nexus/Nexus'
import { setMode } from '@renderer/state/store'
import './mobile.css'

type Tab = 'home' | 'intelligence' | 'voice' | 'memory' | 'more'
const TITLE: Record<Tab, string> = { home: 'J.A.R.V.I.S.', intelligence: 'Intelligence', voice: 'Voice', memory: 'Memory', more: 'More' }

/** Follow the visible area, so nothing hides under the iPhone keyboard (which iOS draws over the page). */
function useKeyboard(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    root.dataset.mobile = ''
    const vv = window.visualViewport
    const fit = () => {
      if (!vv || vv.scale > 1.05) return
      const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')
      const up = typing && window.screen.height - vv.height > 200 && window.innerHeight - vv.height > 100
      root.style.setProperty('--vvh', up ? `${vv.height}px` : '100dvh')
      root.style.setProperty('--vvt', up ? `${vv.offsetTop}px` : '0px')
      setOpen(up)
    }
    fit()
    vv?.addEventListener('resize', fit)
    vv?.addEventListener('scroll', fit)
    return () => {
      vv?.removeEventListener('resize', fit)
      vv?.removeEventListener('scroll', fit)
      delete root.dataset.mobile
      root.style.removeProperty('--vvh')
      root.style.removeProperty('--vvt')
    }
  }, [])
  return open
}

function Home({ onChat, go }: { onChat: (focus?: boolean) => void; go: (t: Tab, page?: MorePage) => void }) {
  const state = useStore((s) => s.assistant)
  const settings = useStore((s) => s.settings)
  const account = useStore((s) => s.account)
  const tasks = useStore((s) => s.tasks)
  const alert = useStore((s) => s.notifications.find((n) => !n.readAt))
  const mac = useMac()
  const hour = new Date().getHours()
  const name = (settings?.userName || account?.name || '').split(' ')[0]
  const next = [...tasks].filter((t) => !t.completedAt).sort((a, b) => (a.dueAt ?? '9') .localeCompare(b.dueAt ?? '9')).slice(0, 3)
  const ask = (q: string) => (onChat(), void send(q))
  return (
    <div className="m-scroll" data-testid="m-home">
      <div className="relative mx-auto h-[min(38vh,300px)] w-full">
        <Core state={state} mode="standby" cpu={null} mem={null} battery={null} micOn={false} wakeFlash={0} intensity={settings?.appearance.intensity ?? 'medium'} reduceMotion={!!settings?.appearance.reduceMotion} onClick={() => go('voice')} gauges={false} />
      </div>
      <p className="text-center text-[19px] text-ink">{hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}{name && `, ${name}`}.</p>
      <button className="m-card mt-4 flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[16px] text-muted" onClick={() => onChat(true)} data-testid="m-ask"><MessageSquare size={18} className="text-accent" /> Ask JARVIS anything</button>
      <div className="-mx-3.5 mt-3 flex gap-2 overflow-x-auto px-3.5 pb-1 [scrollbar-width:none]">
        {['Brief me', 'What are my open tasks?', 'What’s happening in the world?', 'What’s the weather?'].map((q) => <button key={q} className="min-h-10 shrink-0 rounded-full border border-[rgba(var(--accent-rgb),0.25)] px-4 text-[14px] text-ink/90" onClick={() => ask(q)}>{q}</button>)}
      </div>
      {alert && (
        <button className="m-card m-row mt-3" onClick={() => go('more', 'alerts')}><Bell size={18} className="text-amber" /><span className="min-w-0 flex-1"><span className="block truncate text-[15px] text-ink">{alert.title}</span><span className="block truncate text-[12.5px] text-muted">{alert.body}</span></span><ChevronRight size={16} className="text-faint" /></button>
      )}
      <div className="mt-3"><ClockWeather weatherOnly /></div>
      {/* The Mac app's panels: the ten systems (every feature opens from here) and System Status. */}
      <button className="m-row mt-3" onClick={() => useStore.setState({ centerView: 'command' })} data-testid="m-command"><span className="flex-1 font-display text-[10.5px] tracking-[0.18em] text-accent uppercase">Command Centre</span><ChevronRight size={16} className="text-faint" /></button><button className="m-row mt-1.5" onClick={() => useStore.setState({ centerView: 'contacts' })} data-testid="m-contacts"><span className="flex-1 font-display text-[10.5px] tracking-[0.18em] text-accent uppercase">Contacts</span><ChevronRight size={16} className="text-faint" /></button>
      <div className="mt-3" data-testid="m-systems"><SystemNav /></div>
      <div className="mt-3"><SystemStatus /></div>
      <div className="m-card mt-3">
        <button className="m-row" onClick={() => (useStore.setState({ deckTab: 'tasks' }), go('intelligence'))}><span className="flex-1 font-display text-[10.5px] tracking-[0.18em] text-accent uppercase">Next up</span><ChevronRight size={16} className="text-faint" /></button>
        {next.map((t) => <div key={t.id} className="flex items-center gap-3 border-t border-white/5 px-4 py-2.5 text-[15px] text-ink/90"><span className="min-w-0 flex-1 truncate">{t.title}</span>{relDue(t.dueAt) && <span className={`shrink-0 text-[12px] ${relDue(t.dueAt)!.overdue ? 'text-amber' : 'text-muted'}`}>{relDue(t.dueAt)!.label}</span>}</div>)}
        {!next.length && <div className="border-t border-white/5 px-4 py-3 text-[14px] text-muted">No open tasks.</div>}
      </div>
      <button className="m-card m-row mt-3" onClick={() => go('more', 'mac')}><Laptop size={18} className={mac?.online ? 'text-ok' : 'text-faint'} /><span className="min-w-0 flex-1"><span className="block text-[15px] text-ink">{mac?.name ?? 'My Mac'}</span><span className="block truncate text-[12.5px] text-muted">{macLine(mac)}</span></span><ChevronRight size={16} className="text-faint" /></button>
    </div>
  )
}

export function MobileApp({ push, open }: { push: Push; open: { target: string | null; at: number } }) {
  useWebBoot()
  const keyboard = useKeyboard()
  const pwa = usePwa()
  const ready = useStore((s) => s.ready)
  const account = useStore((s) => s.account)
  const micOn = useStore((s) => s.voice.micOn)
  const state = useStore((s) => s.assistant)
  const unread = useStore((s) => s.notifications.filter((n) => !n.readAt).length)
  const [tab, setTab] = useState<Tab>('home')
  const centerView = useStore((s) => s.centerView)
  const universe = useStore((s) => s.memoryUniverse)
  const nexus = useStore((s) => s.settings?.mode === 'nexus')
  const [chat, setChat] = useState(false)
  const [page, setPage] = useState<MorePage>(null)
  const main = useRef<HTMLElement>(null)
  const go = (t: Tab, p: MorePage = null) => {
    setChat(false)
    setPage(p)
    setTab(t)
  }
  const openChat = (focus = false) => {
    flushSync(() => setChat(true))
    if (focus) main.current?.querySelector('textarea')?.focus() // inside the tap, so iOS shows the keyboard
  }
  // Opened from a notification or a Home Screen shortcut.
  useEffect(() => {
    if (open.target === 'alerts') go('more', 'alerts')
    else if (open.target === 'chat') (go('home'), setChat(true))
    else if (open.target === 'voice') go('voice')
  }, [open.at])
  // The one voice control: talk, finish, interrupt speech, or stop an answer in progress.
  const stop = micOn || (tab === 'voice' && !chat && (state === 'speaking' || state === 'processing' || state === 'executing'))
  const talk = () => {
    if (stop && state === 'speaking') return stopSpeaking()
    if (stop && !micOn) return void call('chat.cancel').catch(() => undefined)
    go('voice')
    void tapCore()
  }
  const connected = pwa.online && account?.sync.state === 'idle'
  const items: [Tab, string, React.ReactNode][] = [['home', 'Home', <House key="h" size={20} />], ['intelligence', 'Intelligence', <LayoutGrid key="i" size={20} />], ['voice', 'Voice', null], ['memory', 'Memory', <Brain key="m" size={20} />], ['more', 'More', <Menu key="o" size={20} />]]
  return (
    <>
      <div className={`m-root backdrop transition-opacity ${ready ? 'opacity-100' : 'opacity-0'}`} data-testid="mobile">
        <header className="m-head">
          <div className="flex h-12 items-center">
            <h1 className={`font-display font-bold text-accent glow-text ${tab === 'home' && !chat ? 'text-[15px] tracking-[0.3em]' : 'text-[13px] tracking-[0.2em] uppercase'}`}>{chat ? 'Chat' : TITLE[tab]}</h1>
            <span className="ml-auto" />
            <button className={`relative flex h-11 w-11 items-center justify-center ${unread ? 'text-amber' : 'text-muted'}`} onClick={() => go('more', 'alerts')} aria-label={unread ? `${unread} unread alerts` : 'Alerts'}><Bell size={19} />{unread > 0 && <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-amber" />}</button>
            <button className={`flex h-11 w-11 items-center justify-center ${chat ? 'text-accent' : 'text-muted'}`} onClick={() => (chat ? setChat(false) : openChat())} aria-label={chat ? 'Close chat' : 'Open chat'} aria-pressed={chat}><MessageSquare size={19} /></button>
            <button className="flex h-11 w-11 items-center justify-center text-accent" onClick={openFeatureHub} aria-label="All features" data-testid="all-features"><LayoutGrid size={19} /></button>
          </div>
          {account && !connected && <div className="mb-1 rounded-lg bg-amber/10 px-3 py-1.5 text-center text-[12.5px] text-amber" role="status" data-testid="m-offline">{pwa.online ? 'Reconnecting to JARVIS…' : 'You’re offline. JARVIS will reconnect by itself; new messages can’t be sent yet.'}</div>}
        </header>
        <main className="m-main" ref={main}>
          {chat ? <div className="m-fill h-full" data-testid="m-chat"><Comms /></div>
            : tab === 'home' ? <Home onChat={openChat} go={go} />
            : tab === 'intelligence' ? <div className="m-fill m-deck h-full"><HomeDeck className="h-full" /></div>
            : tab === 'voice' ? <Voice onChat={() => openChat()} />
            : tab === 'memory' ? <div className="m-fill m-intel h-full"><IntelCentre title="" only={['memory', 'activity']} /></div>
            : <More page={page} setPage={setPage} push={push} />}
        </main>
        <nav className={`m-nav ${keyboard ? '!hidden' : ''}`} aria-label="Sections">
          {items.map(([id, label, icon]) => id === 'voice' ? (
            <button key={id} className={`m-talk ${chat ? 'm-flat' : ''}`} data-live={stop || undefined} aria-current={tab === id && !chat ? 'page' : undefined} aria-label={micOn ? 'Finish speaking' : stop ? 'Stop' : 'Voice'} onClick={talk}><span>{stop ? <Square size={20} /> : <Mic size={24} />}</span>{label}</button>
          ) : (
            <button key={id} aria-current={tab === id && !chat ? 'page' : undefined} onClick={() => go(id)}>{icon}{label}</button>
          ))}
        </nav>
      </div>
      {/* Every Mac app view, full screen. */}
      {centerView && (
        <div className="fixed inset-0 z-30 flex flex-col bg-[#03070b]" style={{ paddingTop: 'env(safe-area-inset-top)' }} data-testid="m-view">
          <div className="flex h-12 shrink-0 items-center px-1">
            <button className="flex h-11 items-center gap-1 px-2 text-[15px] text-accent" onClick={() => useStore.setState({ centerView: null })}><ChevronLeft size={22} /> Back</button>
          </div>
          <div className="m-view min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{centerView === 'dev' ? <p className="p-6 text-[13px] text-muted">The Development Centre runs on the Mac app: it needs your Mac’s terminal, files and Claude Code.</p> : <CenterView view={centerView} wide />}</div>
        </div>
      )}
      {universe && (
        <div className="fixed inset-0 z-30 flex flex-col bg-[#03070b]" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
          <div className="flex h-12 shrink-0 items-center px-1">
            <button className="flex h-11 items-center gap-1 px-2 text-[15px] text-accent" onClick={() => useStore.setState({ memoryUniverse: false })}><ChevronLeft size={22} /> Back</button>
          </div>
          <div className="relative min-h-0 flex-1"><MemoryUniverse /></div>
        </div>
      )}
      {nexus && (
        <div className="fixed inset-0 z-30 flex flex-col bg-[#03070b]" style={{ paddingTop: 'env(safe-area-inset-top)' }} data-testid="m-nexus">
          <div className="flex h-12 shrink-0 items-center px-1">
            <button className="flex h-11 items-center gap-1 px-2 text-[15px] text-accent" onClick={() => void setMode('standby')}><ChevronLeft size={22} /> Back</button>
          </div>
          <div className="relative min-h-0 flex-1"><Nexus /></div>
        </div>
      )}
      <FeatureHub afterOpen={(f) => (setChat(false), f.open.kind === 'deck' && go('intelligence'))} />
      <BriefingPanel />
      <Workspaces />
      <Settings />
      <Toasts />
    </>
  )
}
