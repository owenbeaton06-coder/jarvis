// The website's shell around the same panels as the Mac app. Mac-only parts (microphone and
// wake word, system monitor, macOS calendar, command mode) are not shown. Wide screens get the
// HUD layout; phones get their own interface (src/web/mobile).
import { useEffect, useState } from 'react'
import { BookOpen, Brain, Cloud, CloudOff, LayoutDashboard, Newspaper, Settings as Gear } from 'lucide-react'
import { Toasts } from './components/Toasts'
import { ClockWeather } from './panels/ClockWeather'
import { IntelCentre } from './panels/IntelCentre'
import { Comms } from './panels/Comms'
import { BriefingPanel } from './panels/BriefingPanel'
import { Settings } from './settings/Settings'
import { Workspaces } from './workspaces/Workspaces'
import { openSettings, openWorkspace, useStore } from './state/store'
import { useWebBoot } from './lib/webBoot'
import { call } from './lib/rpc'
import { providerChip } from './lib/status'
import { WebCore } from './panels/WebCore'
import { HomeDeck } from './home/HomeDeck'
import { SystemStatus } from './home/SystemStatus'
import { SystemNav } from './systems/Systems'
import { load, toast } from './state/store'
import { BrandMark } from './components/TopBar'

export function WebApp() {
  const ready = useStore((s) => s.ready)
  // Standby or Voice, as in the Mac app. Kept on this device; the Mac's own mode is not changed.
  const [mode, setMode] = useState<'standby' | 'voice'>(() => (localStorage.getItem('jarvis.web.mode') === 'voice' ? 'voice' : 'standby'))
  useEffect(() => localStorage.setItem('jarvis.web.mode', mode), [mode])
  useWebBoot()
  // The Mac's panels: its last copy, refreshed when it publishes; System Status shows when that was.
  const [from, setFrom] = useState<string | null>(null)
  useEffect(() => {
    const get = () => (void call('mirror.at').then(setFrom, () => undefined), void load.system())
    get()
    const t = setInterval(get, 60_000)
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && get())
    return () => (clearInterval(t), off())
  }, [])
  // Workspaces that only exist in the Mac app.
  const centerView = useStore((s) => s.centerView)
  useEffect(() => {
    if (!centerView) return
    toast('That opens in the JARVIS Mac app.', 'info')
    useStore.setState({ centerView: null })
  }, [centerView])

  return (
    <div className="backdrop flex h-[100dvh] flex-col">
      <WebTopBar mode={mode} setMode={setMode} />
      <main className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(360px,430px)] gap-3 px-3 pb-3 transition-opacity xl:grid-cols-[minmax(270px,300px)_minmax(0,1fr)_minmax(380px,430px)] 2xl:grid-cols-[330px_minmax(0,1fr)_470px] ${ready ? 'opacity-100' : 'opacity-0'}`}>
        {mode === 'standby' && (
          <aside className="hidden min-h-0 flex-col gap-3 xl:flex">
            <ClockWeather />
            <SystemNav className="min-h-0 flex-1" />
          </aside>
        )}
        <section className={`flex min-h-0 flex-col gap-3 ${mode === 'voice' ? 'xl:col-span-2' : ''}`}>
          <WebCore voiceMode={mode === 'voice'} />
          {mode === 'standby' && <HomeDeck className="h-[min(470px,45vh)] shrink-0" />}
        </section>
        <aside className="flex min-h-0 flex-col gap-3">
          {mode === 'standby' && <SystemStatus className="shrink-0" from={from} />}
          <div className="min-h-0 flex-1">
            <Comms />
          </div>
        </aside>
      </main>
      <BriefingPanel />
      <Workspaces />
      <Settings />
      <Toasts />
    </div>
  )
}

function TodayCard({ compact }: { compact?: boolean }) {
  const news = useStore((s) => s.news)
  return (
    <div className={`hud-panel ${compact ? 'flex items-center gap-3 p-2.5' : 'flex min-h-0 flex-1 flex-col p-3'}`}>
      <button className="hud-btn primary flex w-fit items-center gap-2" onClick={() => useStore.setState({ briefingOpen: true })}>
        <BookOpen size={14} /> Daily briefing
      </button>
      {!compact && (
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto scroll-thin">
          <div className="hud-label mb-2">Headlines</div>
          {news.slice(0, 12).map((n) => (
            <a key={n.link} href={n.link} target="_blank" rel="noreferrer noopener" className="mb-2 block text-[13.5px] leading-snug text-ink/85 hover:text-accent">
              {n.title}
              <span className="ml-1 text-[11px] text-faint">{n.source}</span>
            </a>
          ))}
          <p className="mt-4 text-[12px] text-muted">Calendar, reminders, voice and system controls live in the JARVIS Mac app. Everything else here is your same JARVIS.</p>
        </div>
      )}
      {compact && <span className="text-[12.5px] text-muted">Calendar, voice and system controls are in the Mac app.</span>}
    </div>
  )
}

function WebTopBar({ mode, setMode }: { mode: 'standby' | 'voice'; setMode: (m: 'standby' | 'voice') => void }) {
  const provider = useStore((s) => s.provider)
  const account = useStore((s) => s.account)
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(t)
  }, [])
  const ai = providerChip(provider)
  const connected = account?.sync.state === 'idle'
  const chip = 'flex h-8 w-8 items-center justify-center rounded-md border border-white/10 text-muted transition hover:border-[rgba(var(--accent-rgb),0.5)] hover:text-accent'
  return (
    <header className="topbar relative flex h-[58px] shrink-0 items-center justify-between gap-4 px-5">
      <div className="flex min-w-0 items-center gap-3 pr-6">
        <BrandMark />
        <h1 className="font-display text-[18px] font-bold tracking-[0.42em] whitespace-nowrap text-[#e6f7ff] glow-text max-[760px]:hidden">J.A.R.V.I.S.</h1>
      </div>
      <nav className="seg topbar-modes absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" aria-label="Operating mode">
        {(['standby', 'voice'] as const).map((m) => (
          <button key={m} data-active={mode === m} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 items-center justify-end gap-1.5">
        {ai.tone !== 'ok' && (
          <button onClick={() => openSettings('providers')} title={ai.title} className="flex h-8 items-center gap-1.5 rounded-md border border-crimson/50 px-2 font-display text-[10px] tracking-[0.14em] text-crimson uppercase">
            <Brain size={14} /> {ai.label}
          </button>
        )}
        <button onClick={() => openSettings('account')} title={connected ? `Connected · ${account?.email}` : 'Reconnecting…'} className={`flex h-8 items-center gap-1.5 rounded-md border px-2 font-display text-[10px] tracking-[0.14em] uppercase ${connected ? 'border-[#3ddc84]/40 text-[#3ddc84]' : 'border-amber/50 text-amber'}`}>
          {connected ? <Cloud size={14} /> : <CloudOff size={14} />}
          <span className="max-w-[160px] truncate">{account?.name || account?.email || 'Account'}</span>
        </button>
        <span className="data mx-1.5 shrink-0 text-[16px] text-ink/90">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>
        <button className={chip} title="Daily briefing" onClick={() => useStore.setState({ briefingOpen: true })}><Newspaper size={15} /></button>
        <button className={chip} title="Workspaces: timeline, projects, profile" aria-label="Workspaces" onClick={() => openWorkspace('timeline')}><LayoutDashboard size={15} /></button>
        <button className={chip} title="Settings" aria-label="Settings" onClick={() => openSettings('account')}><Gear size={16} /></button>
      </div>
    </header>
  )
}
