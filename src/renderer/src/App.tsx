import { useEffect, useState } from 'react'
import { TopBar } from './components/TopBar'
import { Toasts } from './components/Toasts'
import { ClockWeather } from './panels/ClockWeather'
import { SystemMonitor } from './panels/SystemMonitor'
import { Agenda } from './panels/Agenda'
import { CenterStage } from './panels/CenterStage'
import { DataDeck } from './panels/DataDeck'
import { Conversation } from './panels/Conversation'
import { Settings } from './settings/Settings'
import { handleEvent, load, openSettings, toast, useStore } from './state/store'
import { call, errText } from './lib/rpc'
import { startCapture, stopCapture } from './audio/capture'
import { setCaptionListener } from './audio/player'

export function App() {
  const ready = useStore((s) => s.ready)
  const settings = useStore((s) => s.settings)
  const secrets = useStore((s) => s.secrets)
  const micOn = useStore((s) => s.voice.micOn)
  const [dragging, setDragging] = useState(false)

  // boot
  useEffect(() => {
    const off = window.jarvis.on(handleEvent)
    setCaptionListener((t) => useStore.setState({ caption: t }))
    void (async () => {
      try {
        await load.settings()
      } catch (e) {
        toast(`Could not load settings: ${errText(e)}`, 'error')
      }
      // Show the HUD immediately; each panel fills in as its data arrives and fails independently.
      useStore.setState({ ready: true })
      {
        const st = useStore.getState()
        const hasKey = st.settings?.provider === 'openai-compatible' || st.secrets.find((x) => x.name === 'anthropic')?.configured
        if (!hasKey) openSettings('ai')
      }
      const loaders = { chat: load.chat, tasks: load.tasks, notes: load.notes, memories: load.memories, activity: load.activity, system: load.system, weather: load.weather, news: load.news, calendar: load.calendar }
      await Promise.all(
        Object.entries(loaders).map(([name, f]) =>
          f().catch((e) => {
            console.error(`load ${name} failed`, e)
            toast(`${name} failed to load: ${errText(e)}`, 'warn')
          })
        )
      )
      useStore.setState({ voice: await call('voice.status') })
      const s = useStore.getState()
      if (s.settings?.micOnLaunch) call('voice.start').catch((e) => toast(`Voice unavailable: ${errText(e)}`, 'warn'))
    })()
    const timers = [
      setInterval(load.system, 3000),
      setInterval(load.weather, 10 * 60 * 1000),
      setInterval(load.news, 15 * 60 * 1000),
      setInterval(load.calendar, 2 * 60 * 1000)
    ]
    return () => {
      off()
      timers.forEach(clearInterval)
    }
  }, [])

  // microphone follows the main process's voice state
  useEffect(() => {
    if (micOn)
      startCapture().catch(async (e) => {
        toast(`Microphone error: ${errText(e)}`, 'error')
        await call('voice.stop')
      })
    else void stopCapture()
  }, [micOn])

  useEffect(() => {
    document.documentElement.dataset.accent = settings?.appearance.accent ?? 'cyan'
  }, [settings?.appearance.accent])

  // keyboard: Esc stops speech / cancels; ⌘, opens settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ',' && e.metaKey) {
        e.preventDefault()
        openSettings('general')
      }
      if (e.key === 'Escape') {
        if (useStore.getState().settingsOpen) useStore.setState({ settingsOpen: false })
        else void call('chat.cancel')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (!f) return
    const path = await call('app.grantPath', window.jarvis.pathForFile(f))
    useStore.setState({ draft: `Summarize this document: ${path}` })
  }

  void secrets
  return (
    <div
      className="backdrop flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={onDrop}
    >
      <TopBar />
      <main className={`grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)_420px] gap-3 px-3 pb-3 transition-opacity duration-500 2xl:grid-cols-[330px_minmax(0,1fr)_460px] ${ready ? 'opacity-100' : 'opacity-0'}`}>
        <aside className="flex min-h-0 flex-col gap-3">
          <ClockWeather />
          <SystemMonitor />
          <Agenda />
        </aside>
        <section className="flex min-h-0 flex-col gap-3">
          <CenterStage />
          <DataDeck />
        </section>
        <aside className="min-h-0">
          <Conversation />
        </aside>
      </main>
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-30 flex items-center justify-center rounded border-2 border-dashed border-accent bg-black/50">
          <span className="font-display tracking-[0.3em] text-accent uppercase">Drop to hand this file to JARVIS</span>
        </div>
      )}
      <Settings />
      <Toasts />
    </div>
  )
}
