// The website's shell around the same panels as the Mac app. Mac-only parts (microphone and
// wake word, system monitor, macOS calendar, command mode) are not shown. Wide screens get the
// HUD layout; phones get one panel at a time with a tab bar.
import { useEffect, useState } from 'react'
import { BookOpen, Brain, Cloud, CloudOff, CircleDot, LayoutDashboard, LayoutGrid, MessageSquare, Newspaper, Settings as Gear } from 'lucide-react'
import { Toasts } from './components/Toasts'
import { ClockWeather } from './panels/ClockWeather'
import { IntelCentre } from './panels/IntelCentre'
import { Comms } from './panels/Comms'
import { BriefingPanel } from './panels/BriefingPanel'
import { Settings } from './settings/Settings'
import { Workspaces } from './workspaces/Workspaces'
import { handleEvent, load, openSettings, openWorkspace, toast, useStore } from './state/store'
import { errText } from './lib/rpc'
import { providerChip } from './lib/status'
import { WebCore } from './panels/WebCore'
import { startWebVoice } from './audio/webVoice'

type Tab = 'core' | 'chat' | 'intel' | 'today'

export function WebApp() {
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const [tab, setTab] = useState<Tab>('core')

  useEffect(() => {
    const off = window.jarvis.on(handleEvent)
    const offVoice = startWebVoice()
    void (async () => {
      try {
        await load.settings()
      } catch (e) {
        toast(`Could not load settings: ${errText(e)}`, 'error')
      }
      useStore.setState({ ready: true })
      if (useStore.getState().provider?.state === 'unconfigured') openSettings('providers')
      const loaders = { chat: load.chat, conversations: load.conversations, tasks: load.tasks, notes: load.notes, memories: load.memories, activity: load.activity, reports: load.reports, projects: load.projects, notifications: load.notifications, account: load.account, weather: load.weather, news: load.news }
      await Promise.all(Object.entries(loaders).map(([name, f]) => f().catch((e) => toast(`${name} failed to load: ${errText(e)}`, 'warn'))))
    })()
    const timers = [setInterval(load.weather, 10 * 60 * 1000), setInterval(load.news, 15 * 60 * 1000)]
    return () => {
      off()
      offVoice()
      timers.forEach(clearInterval)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.accent = settings?.appearance.accent ?? 'cyan'
    root.dataset.theme = settings?.appearance.theme ?? 'arc'
    root.dataset.mode = 'standby'
  }, [settings?.appearance.accent, settings?.appearance.theme])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const st = useStore.getState()
        if (st.workspace) useStore.setState({ workspace: null })
        else if (st.settingsOpen) useStore.setState({ settingsOpen: false })
        else if (st.briefingOpen) useStore.setState({ briefingOpen: false })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="backdrop flex h-[100dvh] flex-col">
      <WebTopBar />
      <main className={`min-h-0 flex-1 gap-3 px-2 pb-2 transition-opacity md:grid md:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] md:px-3 md:pb-3 xl:grid-cols-[300px_minmax(0,1fr)_460px] ${ready ? 'opacity-100' : 'opacity-0'}`}>
        <aside className={`min-h-0 flex-col gap-3 ${tab === 'today' ? 'flex h-full' : 'hidden'} md:hidden xl:flex`}>
          <ClockWeather />
          <TodayCard />
        </aside>
        <section className={`min-h-0 flex-col gap-3 ${tab === 'core' || tab === 'intel' ? 'flex h-full' : 'hidden'} md:flex`}>
          <div className={`min-h-0 flex-1 flex-col ${tab === 'core' ? 'flex' : 'hidden'} md:flex`}>
            <WebCore />
          </div>
          <IntelCentre className={`min-h-0 ${tab === 'intel' ? 'flex-1' : 'hidden'} md:block md:h-[min(320px,36vh)] md:flex-none md:shrink-0`} />
        </section>
        <aside className={`min-h-0 ${tab === 'chat' ? 'block h-full' : 'hidden'} md:block`}>
          <Comms />
        </aside>
      </main>
      <nav className="grid shrink-0 grid-cols-4 border-t border-[rgba(var(--accent-rgb),0.15)] bg-black/60 pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Sections">
        {(
          [
            ['core', 'JARVIS', <CircleDot key="j" size={18} />],
            ['chat', 'Comms', <MessageSquare key="c" size={18} />],
            ['intel', 'Intel', <LayoutGrid key="i" size={18} />],
            ['today', 'Today', <Newspaper key="t" size={18} />]
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} className={`flex flex-col items-center gap-0.5 py-2 font-display text-[9px] tracking-[0.16em] uppercase ${tab === id ? 'text-accent' : 'text-muted'}`}>
            {icon}
            {label}
          </button>
        ))}
      </nav>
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

function WebTopBar() {
  const provider = useStore((s) => s.provider)
  const account = useStore((s) => s.account)
  const ai = providerChip(provider)
  const connected = account?.sync.state === 'idle'
  const color = (tone: string) => (tone === 'ok' ? 'var(--accent)' : tone === 'bad' ? 'var(--color-crimson)' : tone === 'off' ? 'var(--color-faint)' : 'var(--color-amber)')
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-3 px-3 pt-[env(safe-area-inset-top)] md:px-4">
      <h1 className="font-display text-[15px] font-bold tracking-[0.36em] text-accent glow-text md:text-[16px]">J.A.R.V.I.S.</h1>
      <div className="ml-auto flex items-center gap-1.5">
        <button onClick={() => openSettings('providers')} title={ai.title} className="flex h-7 max-w-[160px] items-center gap-1.5 rounded-sm border px-2 font-display text-[9px] tracking-[0.16em] uppercase" style={{ color: color(ai.tone), borderColor: `color-mix(in srgb, ${color(ai.tone)} 38%, transparent)` }}>
          <Brain size={12} />
          <span className="hidden truncate sm:inline">{ai.label}</span>
        </button>
        <button onClick={() => openSettings('account')} title={connected ? `Connected · ${account?.email}` : 'Reconnecting…'} className="flex h-7 items-center gap-1.5 rounded-sm border px-2 font-display text-[9px] tracking-[0.16em] uppercase" style={{ color: connected ? 'var(--accent)' : 'var(--color-amber)', borderColor: connected ? 'rgba(var(--accent-rgb),0.38)' : 'rgba(255,181,71,0.4)' }}>
          {connected ? <Cloud size={12} /> : <CloudOff size={12} />}
          <span className="hidden max-w-[180px] truncate sm:inline">{account?.name || account?.email || 'Account'}</span>
        </button>
        <button onClick={() => openWorkspace('timeline')} className="rounded-sm p-1.5 text-muted transition hover:bg-white/5 hover:text-accent" title="Workspaces: timeline, projects, profile, knowledge graph" aria-label="Workspaces">
          <LayoutDashboard size={16} />
        </button>
        <button onClick={() => openSettings('account')} className="rounded-sm p-1.5 text-muted transition hover:bg-white/5 hover:text-accent" title="Settings">
          <Gear size={16} />
        </button>
      </div>
    </header>
  )
}
