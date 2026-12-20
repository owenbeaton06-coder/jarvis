// Start-up shared by the website's desktop and phone layouts.
import { useEffect } from 'react'
import { startWebVoice } from '../audio/webVoice'
import { handleEvent, load, openSettings, toast, useStore } from '../state/store'
import { errText } from './rpc'

export function useWebBoot(): void {
  const settings = useStore((s) => s.settings)
  useEffect(() => {
    const off = window.jarvis.on(handleEvent)
    const offVoice = startWebVoice()
    void (async () => {
      try {
        await load.settings()
      } catch (e) {
        toast(`Could not load settings: ${errText(e)}`, 'error')
      }
      // Once per visit, not again when the window changes between the desktop and phone layouts.
      const first = !useStore.getState().ready
      useStore.setState({ ready: true })
      if (first && useStore.getState().provider?.state === 'unconfigured') openSettings('providers')
      const loaders = { chat: load.chat, conversations: load.conversations, tasks: load.tasks, notes: load.notes, memories: load.memories, activity: load.activity, reports: load.reports, projects: load.projects, notifications: load.notifications, account: load.account, weather: load.weather, news: load.news }
      // Offline, one line says it all (the layouts show it); otherwise name what failed.
      await Promise.all(Object.entries(loaders).map(([name, f]) => f().catch((e) => navigator.onLine && toast(`${name} failed to load: ${errText(e)}`, 'warn'))))
    })()
    const visible = (f: () => Promise<unknown>) => () => void (!document.hidden && f())
    const timers = [setInterval(visible(load.weather), 10 * 60 * 1000), setInterval(visible(load.news), 15 * 60 * 1000)]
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
      if (e.key !== 'Escape') return
      const st = useStore.getState()
      if (st.workspace) useStore.setState({ workspace: null })
      else if (st.settingsOpen) useStore.setState({ settingsOpen: false })
      else if (st.briefingOpen) useStore.setState({ briefingOpen: false })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
