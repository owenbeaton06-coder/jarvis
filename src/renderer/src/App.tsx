import { lazy, Suspense, useEffect, useState } from 'react'
import { Boundary } from './components/Boundary'
import { Palette } from './ops/Palette'
import { ContextPanel } from './ops/ContextPanel'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { TopBar } from './home/TopBar'
// The Development Centre (Monaco, xterm) loads only when you open it.
const DevCentre = lazy(() => import('./devcentre/DevCentre').then((m) => ({ default: m.DevCentre })))
import { Toasts } from './components/Toasts'
import { ClockWeather } from './panels/ClockWeather'
import { Diagnostics } from './panels/Diagnostics'
import { Agenda } from './panels/Agenda'
import { CenterStage } from './panels/CenterStage'
import { CommandConsole } from './panels/CommandConsole'
import { Comms } from './panels/Comms'
import { BriefingPanel } from './panels/BriefingPanel'
import { MailPanel } from './panels/MailPanel'
import { Settings } from './settings/Settings'
import { Workspaces } from './workspaces/Workspaces'
import { SystemNav } from './systems/Systems'
import { BRANCH_IDS, type BranchId } from '@shared/branches'
import { FinanceOverlay, openFinance } from './finance/FinanceCard'
import { openSystem } from './home/HomeTiles'
import { HomeDeck } from './home/HomeDeck'
import { SystemStatus } from './home/SystemStatus'
import { CenterView } from './home/CenterView'
import { MemoryUniverse } from './memory/MemoryUniverse'
import { VisionPanel } from './panels/VisionPanel'
import { VisualWorkspace } from './visual/VisualWorkspace'
import { handleEvent, load, openSettings, toast, useStore } from './state/store'
import { call, errText } from './lib/rpc'
import { startCapture, stopCapture } from './audio/capture'
import { onPlaybackChange, setCaptionListener } from './audio/player'
import { levels } from './audio/levels'
import { useAppearance } from './lib/appearance'
import { Nexus } from './nexus/Nexus'
import { FeatureHub } from './features/FeatureHub'

export function App() {
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const micOn = useStore((s) => s.voice.micOn)
  const micDevice = useStore((s) => s.settings?.voice.micDeviceId ?? '')
  const [dragging, setDragging] = useState(false)
  const mode = settings?.mode ?? 'standby'
  const centerView = useStore((s) => s.centerView)
  // TickR is a full-width trading terminal: Finance gets the whole stage while it is open.
  const tickrWide = useStore((s) => s.centerView === 'finance' && s.financeTab === 'tickr')
  const studioChat = useStore((s) => s.studioChat)
  const cosmosChat = useStore((s) => s.cosmosChat)
  const contextPanel = useStore((s) => s.contextPanel)
  // Today keeps the conversation beside it; the other Command Centre pages use the whole width.
  const opsWide = useStore((s) => !!s.commandFocus && !s.commandFocus.tab.startsWith('today'))
  const memoryUniverse = useStore((s) => s.memoryUniverse)
  const deckExpanded = useStore((s) => s.deckExpanded)
  const chatView = useStore((s) => s.chatView)

  // boot
  useEffect(() => {
    const off = window.jarvis.on(handleEvent)
    setCaptionListener((t) => useStore.setState({ caption: t }))
    onPlaybackChange((playback) => useStore.setState({ playback }))
    void (async () => {
      try {
        await load.settings()
      } catch (e) {
        toast(`Could not load settings: ${errText(e)}`, 'error')
      }
      // Once per visit: the website starts this screen again when it changes from the phone layout.
      const first = !useStore.getState().ready
      useStore.setState({ ready: true })
      const st = useStore.getState()
      if (first && st.provider?.state === 'unconfigured') openSettings('providers')
      await load.google().catch(() => undefined) // calendar source depends on it
      const loaders = { chat: load.chat, conversations: load.conversations, tasks: load.tasks, notes: load.notes, memories: load.memories, activity: load.activity, reports: load.reports, projects: load.projects, notifications: load.notifications, account: load.account, system: load.system, weather: load.weather, news: load.news, calendar: load.calendar }
      await Promise.all(Object.entries(loaders).map(([name, f]) => f().catch((e) => toast(`${name} failed to load: ${errText(e)}`, 'warn'))))
      useStore.setState({ voice: await call('voice.status'), visualSession: await call('visual.session').catch(() => null) })
      if (useStore.getState().settings?.micOnLaunch) call('voice.start').catch((e) => toast(`Voice unavailable: ${errText(e)}`, 'warn'))
    })()
    const timers = [setInterval(load.google, 5 * 60 * 1000), setInterval(load.weather, 10 * 60 * 1000), setInterval(load.news, 15 * 60 * 1000), setInterval(load.calendar, 2 * 60 * 1000)]
    return () => {
      off()
      timers.forEach(clearInterval)
    }
  }, [])

  // The microphone follows the main process's voice state (and the chosen input device).
  useEffect(() => {
    let cancelled = false
    void (async () => {
      await stopCapture()
      if (!micOn || cancelled) return
      try {
        await startCapture(micDevice)
      } catch (e) {
        toast(`Microphone error: ${errText(e)}`, 'error')
        await call('voice.stop')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [micOn, micDevice])

  useAppearance(settings)
  useEffect(() => {
    document.documentElement.dataset.mode = mode
  }, [mode])

  // Requests from the companion ("show me my tasks", "system controls") open the right place here.
  useEffect(
    () =>
      window.jarvis.on((e) => {
        if (e.type === 'studio-open') useStore.setState({ centerView: 'studio', workspace: null, financeOverlay: false, studioFocus: { projectId: e.projectId, section: e.section, at: Date.now() } })
        if (e.type === 'archive-open') useStore.setState({ centerView: 'archive', workspace: null, financeOverlay: false, archiveFocus: { id: e.id, ids: e.ids, query: e.query, at: Date.now() } })
        if (e.type !== 'navigate') return
        if (e.target === 'workspace:system') useStore.setState({ workspace: 'system' })
        else if (e.target === 'home') useStore.setState({ workspace: null, centerView: null, financeOverlay: false })
        else if (e.target === 'workspace:finance' || e.target === 'view:finance') openFinance(e.tab)
        else if (e.target === 'overlay:finance') useStore.setState({ financeOverlay: true })
        else if (e.target === 'view:system') openSystem()
        else if (e.target === 'view:videos') useStore.setState({ centerView: 'videos', workspace: null, financeOverlay: false })
        else if (e.target === 'view:sonic') useStore.setState({ centerView: 'sonic', workspace: null, financeOverlay: false, sonicFocus: { tab: e.tab ?? undefined, at: Date.now() } })
        else if (e.target === 'view:hockey') useStore.setState({ centerView: 'hockey', workspace: null, financeOverlay: false, hockeyFocus: { tab: e.tab ?? undefined, at: Date.now() } })
        else if (e.target === 'view:workforce') useStore.setState({ centerView: 'workforce', workspace: null, financeOverlay: false, workforceFocus: e.tab ? (e.tab.startsWith('mission:') ? { missionId: e.tab.slice(8), at: Date.now() } : { section: e.tab, at: Date.now() }) : null })
        else if (e.target === 'view:knowledge') useStore.setState({ centerView: 'knowledge', workspace: null, financeOverlay: false, knowledgeFocus: e.tab ? { id: Number(e.tab), at: Date.now() } : null })
        else if (e.target === 'view:learn') useStore.setState({ centerView: 'learn', workspace: null, financeOverlay: false, ...(e.tab?.startsWith('chess') ? { learnActivity: 'chess' as const, chessFocus: e.tab.slice(6) || 'overview' } : {}) })
        else if (e.target === 'view:looks') useStore.setState({ centerView: 'tools', workspace: null, financeOverlay: false, toolsFocus: 'looks', looksFocus: e.tab ?? 'dashboard' })
        else if (e.target === 'view:web') useStore.setState({ centerView: 'web', workspace: null, financeOverlay: false, webFocus: e.tab ?? 'operator' })
        else if (e.target === 'view:tools') useStore.setState({ centerView: 'tools', workspace: null, financeOverlay: false, toolsFocus: e.tab ?? null })
        else if (e.target === 'view:centre') { const [page, id] = (e.tab ?? 'command').split(':'); useStore.setState({ centerView: 'centre', workspace: null, financeOverlay: false, centreFocus: { page: page as never, id, at: Date.now() } }) }
        else if (e.target === 'view:research') useStore.setState({ centerView: 'research', workspace: null, financeOverlay: false, researchFocus: e.tab ? { id: Number(e.tab), at: Date.now() } : null })
        else if (e.target === 'view:command') useStore.setState({ centerView: 'command', workspace: null, financeOverlay: false, commandFocus: { tab: e.tab ?? 'today', at: Date.now() } })
        else if (e.target === 'view:security') useStore.setState({ centerView: 'security', workspace: null, financeOverlay: false })
        else if (e.target === 'view:notion') useStore.setState({ centerView: 'notion', workspace: null, financeOverlay: false })
        else if (e.target === 'view:files') useStore.setState({ centerView: 'files', workspace: null, financeOverlay: false })
        else if (e.target === 'view:anomaly') useStore.setState({ centerView: 'anomaly', workspace: null, financeOverlay: false })
        else if (e.target === 'view:world') useStore.setState({ centerView: 'world', workspace: null, financeOverlay: false })
        else if (e.target === 'view:dev') useStore.setState({ centerView: 'dev', workspace: null, financeOverlay: false })
        else if (e.target === 'view:engineering') useStore.setState({ centerView: 'engineering', workspace: null, financeOverlay: false, engFocus: e.tab ?? null })
        else if (e.target === 'view:strategy') useStore.setState({ centerView: 'strategy', workspace: null, financeOverlay: false, stratFocus: e.tab ?? null })
        else if (e.target === 'view:science') useStore.setState({ centerView: 'science', workspace: null, financeOverlay: false, scienceFocus: e.tab ?? null })
        else if (e.target === 'view:performance') useStore.setState({ centerView: 'performance', workspace: null, financeOverlay: false, performanceFocus: e.tab ?? null })
        else if (e.target === 'view:documents') useStore.setState({ centerView: 'documents', workspace: null, financeOverlay: false, documentsFocus: e.tab ? Number(e.tab) : null })
        else if (e.target === 'view:archive') useStore.setState({ centerView: 'archive', workspace: null, financeOverlay: false })
        else if (e.target === 'memory-universe') useStore.setState({ memoryUniverse: true, workspace: null, universeQuery: e.tab ?? null })
        else if (e.target === 'workspace:branches') useStore.setState({ workspace: 'branches', ...(e.tab && (BRANCH_IDS as readonly string[]).includes(e.tab) ? { workspaceBranch: e.tab as BranchId } : {}) })
        else if (e.target === 'deck:memory') useStore.setState({ workspace: null, deckTab: 'memory' })
        else if (e.target === 'deck:tasks') useStore.setState({ workspace: null, deckTab: 'tasks' })
        else if (e.target === 'settings:appearance') openSettings('appearance')
        else if (e.target === 'settings:plugins') openSettings('plugins')
      }),
    []
  )

  // The orb moves with JARVIS's voice: relay the speech level (only while speaking, ~15 times a second).
  const speaking = useStore((s) => s.playback.playing)
  useEffect(() => {
    if (!speaking) return
    const t = setInterval(() => void call('companion.level', levels.tts).catch(() => undefined), 66)
    return () => {
      clearInterval(t)
      void call('companion.level', 0).catch(() => undefined)
    }
  }, [speaking])

  // Intelligence mode opens the Intel workspace.
  useEffect(() => {
    if (mode === 'intelligence') useStore.setState({ deckTab: 'intel' })
  }, [mode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ',' && e.metaKey) {
        e.preventDefault()
        openSettings('providers')
      }
      if (e.key === 'j' && e.metaKey && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        useStore.setState({ centerView: 'command', workspace: null, financeOverlay: false, featureHub: false, palette: false, commandFocus: null })
      }
      // ⌘K: search and commands. ⇧⌘K: every feature. The website has no commands, so there ⌘K opens the features.
      if (e.key.toLowerCase() === 'k' && e.metaKey && !e.altKey) {
        e.preventDefault()
        if (e.shiftKey || window.jarvis.platform === 'web') useStore.setState((s) => ({ featureHub: !s.featureHub, palette: false }))
        else useStore.setState((s) => ({ palette: !s.palette, featureHub: false }))
      }
      if (e.key === 'Escape') {
        const st = useStore.getState()
        if (st.featureHub || st.palette) return // they close themselves
        if (st.contextPanel) return useStore.setState({ contextPanel: false })
        if (st.memoryUniverse) return // the Memory Universe handles Esc itself (detail panel first)
        if (st.visualSession) void call('visual.close')
        else if (st.visionOpen) useStore.setState({ visionOpen: false })
        else if (st.workspace) useStore.setState({ workspace: null })
        else if (st.financeOverlay) useStore.setState({ financeOverlay: false })
        else if (st.centerView) useStore.setState({ centerView: null })
        else if (st.settingsOpen) useStore.setState({ settingsOpen: false })
        else if (st.briefingOpen) useStore.setState({ briefingOpen: false })
        else if (st.mailOpen) useStore.setState({ mailOpen: false })
        else void call('chat.cancel')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files.length) window.dispatchEvent(new CustomEvent('jarvis-attach', { detail: Array.from(e.dataTransfer.files) }))
  }

  const layouts: Record<string, React.ReactNode> = {
    standby: (
      <>
        <aside className="flex min-h-0 flex-col gap-3">
          <ClockWeather />
          <SystemNav className="min-h-0 flex-1" />
        </aside>
        <section className="flex min-h-0 flex-col gap-3">
          {!deckExpanded && <CenterStage holo />}
          <HomeDeck className={deckExpanded ? 'min-h-0 flex-1' : 'h-[min(470px,45vh)] shrink-0'} />
        </section>
        <aside className="flex min-h-0 flex-col gap-3">
          {chatView !== 'max' && <SystemStatus className={chatView === 'min' ? 'min-h-0 flex-1' : 'shrink-0'} />}
          <div className={chatView === 'min' ? 'shrink-0' : 'min-h-0 flex-1'}>
            <Comms controls />
          </div>
        </aside>
      </>
    ),
    voice: (
      <section className="col-span-2 flex min-h-0 flex-col gap-3">
        <CenterStage />
      </section>
    ),
    intelligence: (
      <>
        <aside className="flex min-h-0 flex-col gap-3">
          <ClockWeather />
          <Agenda />
        </aside>
        <section className="flex min-h-0 flex-col gap-3">
          <div className="flex h-[38%] min-h-[240px] shrink-0">
            <CenterStage compact />
          </div>
          <HomeDeck className="min-h-0 flex-1" />
        </section>
      </>
    ),
    nexus: (
      <section className="col-span-3 flex min-h-0 flex-col">
        <Nexus />
      </section>
    ),
    command: (
      <>
        <aside className="flex min-h-0 flex-col gap-3">
          <Diagnostics expanded />
        </aside>
        <section className="flex min-h-0 flex-col gap-3">
          <CenterStage />
          <CommandConsole className="h-[min(340px,38vh)] shrink-0" />
        </section>
      </>
    )
  }

  return (
    // Lighter animations: page transitions become instant.
    <MotionConfig reducedMotion={settings?.appearance.lite ? 'always' : 'user'}>
    <div
      className="backdrop flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={onDrop}
    >
      {memoryUniverse ? (
        <MemoryUniverse />
      ) : (
        <>
      <TopBar />
      <AnimatePresence mode="wait">
        {centerView === 'dev' ? (
          <main key="view-dev" className="flex min-h-0 flex-1 px-3 pb-3">
            <Suspense fallback={<div className="m-auto text-[13px] text-faint">Loading Development Centre…</div>}>
              <DevCentre />
            </Suspense>
          </main>
        ) : (
        <motion.main
          key={centerView ? `view-${centerView}` : mode}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: ready ? 1 : 0, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          style={contextPanel ? { paddingRight: 350 } : undefined}
          className="grid min-h-0 flex-1 grid-cols-[minmax(270px,300px)_minmax(0,1fr)_minmax(380px,430px)] gap-3 px-3 pb-3 2xl:grid-cols-[330px_minmax(0,1fr)_470px]"
        >
          {centerView ? <Boundary key={centerView} place={centerView} className="col-span-3"><CenterView view={centerView} wide={(centerView === 'studio' && !studioChat) || centerView === 'performance' || centerView === 'notion' || centerView === 'security' || centerView === 'research' || centerView === 'centre' || (centerView === 'command' && opsWide) || centerView === 'science' || centerView === 'engineering' || centerView === 'strategy' || centerView === 'tools' || centerView === 'web' || centerView === 'looks' || centerView === 'evolution' || centerView === 'videos' || centerView === 'knowledge' || centerView === 'workforce' || centerView === 'hockey' || centerView === 'sonic' || centerView === 'hub' || centerView === 'comms' || centerView === 'world' || centerView === 'anomaly' || centerView === 'files' || (centerView === 'cosmos' && !cosmosChat) || tickrWide} /></Boundary> : layouts[mode]}
          {(centerView || (mode !== 'standby' && mode !== 'nexus')) && !(centerView === 'studio' && !studioChat) && centerView !== 'performance' && centerView !== 'notion' && centerView !== 'security' && centerView !== 'research' && centerView !== 'centre' && !(centerView === 'command' && opsWide) && centerView !== 'science' && centerView !== 'engineering' && centerView !== 'strategy' && centerView !== 'tools' && centerView !== 'web' && centerView !== 'looks' && centerView !== 'evolution' && centerView !== 'videos' && centerView !== 'knowledge' && centerView !== 'workforce' && centerView !== 'hockey' && centerView !== 'sonic' && centerView !== 'hub' && centerView !== 'comms' && centerView !== 'world' && centerView !== 'anomaly' && centerView !== 'files' && !(centerView === 'cosmos' && !cosmosChat) && !tickrWide && (
            <aside className="min-h-0">
              <Comms />
            </aside>
          )}
        </motion.main>
        )}
      </AnimatePresence>
        </>
      )}
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-30 flex items-center justify-center rounded border-2 border-dashed border-accent bg-black/50">
          <span className="font-display tracking-[0.3em] text-accent uppercase">Drop to attach to Comms</span>
        </div>
      )}
      <BriefingPanel />
      <MailPanel />
      <FinanceOverlay />
      <Workspaces />
      <VisionPanel />
      <VisualWorkspace />
      <Settings />
      <FeatureHub />
      <Palette />
      <ContextPanel />
      <Toasts />
    </div>
    </MotionConfig>
  )
}
