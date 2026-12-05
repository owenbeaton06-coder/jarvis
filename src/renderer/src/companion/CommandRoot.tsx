// The command center: the same conversation, tools, approvals and voice as the main window, in a
// compact floating panel. Opening it never starts anything; every action goes through the shared JARVIS.
import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, AppWindow, BrainCircuit, CalendarDays, CalendarSearch, Check, CircleSlash, Cpu, Eye, ListTodo, Loader2, Mail, Maximize2, Mic, MicOff, Minus, Plus, ScanEye, Sparkles, VolumeX, Wallet, X } from 'lucide-react'
import type { QuickActionId } from '@shared/types'
import { toolLabel } from '@shared/toolLabels'
import { handleEvent, load, send, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { useAppearance } from '../lib/appearance'
import { Comms } from '../panels/Comms'
import { Approvals } from '../panels/Approvals'
import { Toasts } from '../components/Toasts'
import { Orb } from './Orb'
import { bootCompanion, useAwarenessSignals, useLiveLevels, useVisual, VISUAL_LABEL } from './visual'

type Tab = 'chat' | 'activity' | 'actions'

export const QUICK_ACTIONS: Record<QuickActionId, { label: string; icon: ReactNode; hint: string }> = {
  schedule: { label: 'Check schedule', icon: <CalendarSearch size={15} />, hint: "Asks JARVIS what's on today" },
  'open-calendar': { label: 'Open Calendar', icon: <CalendarDays size={15} />, hint: 'Opens the Calendar app' },
  gmail: { label: 'Search Gmail', icon: <Mail size={15} />, hint: 'Starts a Gmail search' },
  'open-app': { label: 'Open an app', icon: <AppWindow size={15} />, hint: 'Type the app to open' },
  finance: { label: 'Finance', icon: <Wallet size={15} />, hint: 'Opens Finance in JARVIS' },
  system: { label: 'System controls', icon: <Cpu size={15} />, hint: 'Opens the System dashboard' },
  'new-chat': { label: 'New conversation', icon: <Plus size={15} />, hint: 'Starts a fresh session' },
  memory: { label: 'Memory', icon: <BrainCircuit size={15} />, hint: 'Opens Memory in JARVIS' },
  tasks: { label: 'Active tasks', icon: <ListTodo size={15} />, hint: 'Asks JARVIS for open tasks' },
  look: { label: 'Look at my screen', icon: <ScanEye size={15} />, hint: 'Needs Screen awareness' }
}

export function CommandRoot() {
  const settings = useStore((s) => s.settings)
  const voice = useStore((s) => s.voice)
  const playback = useStore((s) => s.playback)
  const visual = useVisual()
  const { suggestion, captured } = useAwarenessSignals()
  const [tab, setTab] = useState<Tab>('chat')
  useAppearance(settings)
  useLiveLevels()

  useEffect(() => {
    document.documentElement.dataset.surface = 'command'
    const off = window.jarvis.on(handleEvent)
    void bootCompanion([load.chat, load.conversations, load.activity, load.tasks])
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && void call('companion.expand', false)
    window.addEventListener('keydown', esc)
    return () => (off(), window.removeEventListener('keydown', esc))
  }, [])
  // A new approval pulls attention to the activity tab (where it can be answered).
  const pending = useStore((s) => s.approvals.length)
  useEffect(() => {
    if (pending && tab === 'actions') setTab('activity')
  }, [pending])

  if (!settings) return <Loader2 className="m-6 animate-spin text-accent" />

  const quick = async (id: QuickActionId) => {
    try {
      if (id === 'schedule') await send("What's on my schedule today?")
      else if (id === 'tasks') await send('What are my active tasks?')
      else if (id === 'look') await send('Look at my screen and tell me what I am working on.')
      else if (id === 'gmail') useStore.setState({ draft: 'Search my Gmail for ' })
      else if (id === 'open-app') useStore.setState({ draft: 'Open ' })
      else if (id === 'new-chat') {
        const { conversationId } = await call('chat.new')
        useStore.setState({ conversationId, messages: [] })
        void load.conversations()
      } else await call('companion.action', id)
      if (['schedule', 'tasks', 'look', 'gmail', 'open-app', 'new-chat'].includes(id)) setTab('chat')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const mic = () => void call(voice.micOn ? 'voice.stop' : 'voice.start').catch((e) => toast(errText(e), 'error'))

  return (
    <div className="command-root surface-command flex h-full flex-col">
      <header className="drag flex items-center gap-2.5 border-b border-[rgba(var(--accent-rgb),0.12)] py-2 pr-2 pl-3">
        <div className="no-drag shrink-0" style={{ width: 30, height: 30 }}>
          <Orb visual={visual} style="minimal" size={26} screenAware={false} badge={false} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-display text-[11px] tracking-[0.22em] text-accent">J.A.R.V.I.S.</div>
          <div className="truncate text-[12px] text-muted">
            {VISUAL_LABEL[visual]}
            {settings.awareness.mode === 'screen' && (
              <span className="ml-2 inline-flex items-center gap-1 text-amber">
                <Eye size={11} /> Screen aware
              </span>
            )}
          </div>
        </div>
        <div className="no-drag flex items-center gap-0.5">
          <IconBtn title={voice.micOn ? 'Turn the microphone off' : 'Turn the microphone on'} onClick={mic} active={voice.micOn}>
            {voice.micOn ? <Mic size={15} /> : <MicOff size={15} />}
          </IconBtn>
          {playback.playing && (
            <IconBtn title="Stop speaking" onClick={() => void call('voice.stopSpeaking')}>
              <VolumeX size={15} />
            </IconBtn>
          )}
          <IconBtn title="Open the full JARVIS window" onClick={() => void call('companion.action', 'main')}>
            <Maximize2 size={14} />
          </IconBtn>
          <IconBtn title="Collapse (Esc)" onClick={() => void call('companion.expand', false)}>
            <Minus size={15} />
          </IconBtn>
        </div>
      </header>

      {captured && (
        <div className="flex items-center gap-2 border-b border-amber/30 bg-amber/10 px-3 py-1.5 text-[12px] text-amber">
          <Eye size={12} /> Screen captured: {captured}
        </div>
      )}
      {suggestion && (
        <div className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.12)] px-3 py-2 text-[13px]">
          <Sparkles size={13} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate">
            {suggestion.text} <span className="text-faint">· {suggestion.app}</span>
          </span>
          <button className="hud-btn primary !px-2 !py-0.5 text-[11px]" onClick={() => (void send(suggestion.prompt), setTab('chat'), void call('companion.dismissSuggestion'))}>
            Ask
          </button>
          <button className="text-muted hover:text-accent" title="Dismiss" onClick={() => void call('companion.dismissSuggestion')}>
            <X size={13} />
          </button>
        </div>
      )}

      <nav className="flex gap-1 px-2 pt-2" role="tablist">
        {(['chat', 'activity', 'actions'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.16em] uppercase ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {t}
            {t === 'activity' && pending > 0 && <span className="ml-1 rounded-full bg-amber px-1 text-[9px] text-black">{pending}</span>}
          </button>
        ))}
      </nav>

      <div className="min-h-0 flex-1 p-2">
        {tab === 'chat' && <Comms />}
        {tab === 'activity' && <Activity />}
        {tab === 'actions' && (
          <div className="grid grid-cols-2 gap-2 overflow-y-auto">
            {settings.companion.quickActions.map((id) => (
              <button key={id} onClick={() => void quick(id)} className="hud-panel flex items-center gap-2.5 px-3 py-3 text-left text-[13.5px] hover:border-[rgba(var(--accent-rgb),0.4)]" title={QUICK_ACTIONS[id].hint}>
                <span className="text-accent">{QUICK_ACTIONS[id].icon}</span>
                {QUICK_ACTIONS[id].label}
              </button>
            ))}
            <button onClick={() => void call('companion.action', 'appearance')} className="col-span-2 mt-1 text-[12px] text-muted hover:text-accent">
              Customize quick actions in Settings → Companion
            </button>
          </div>
        )}
      </div>
      <Toasts />
    </div>
  )
}

function IconBtn(p: { title: string; onClick: () => void; active?: boolean; children: ReactNode }) {
  return (
    <button title={p.title} aria-label={p.title} onClick={p.onClick} className={`grid h-7 w-7 place-items-center rounded-sm transition hover:bg-white/5 ${p.active ? 'text-accent' : 'text-muted hover:text-ink'}`}>
      {p.children}
    </button>
  )
}

/** What JARVIS is doing: the live step, running tools, pending confirmations, recent results and errors. */
function Activity() {
  const activity = useStore((s) => s.activity)
  const assistant = useStore((s) => s.assistant)
  const messages = useStore((s) => s.messages)
  const log = useStore((s) => s.log)
  const approvals = useStore((s) => s.approvals)
  const last = [...messages].reverse().find((m) => m.role === 'assistant')
  const running = last?.tools.filter((t) => t.status === 'running') ?? []
  useEffect(() => {
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'activity' && void load.activity())
    return off
  }, [])
  const errors = log.filter((l) => l.status === 'error').slice(0, 5)
  return (
    <div className="h-full space-y-3 overflow-y-auto pr-1 scroll-thin">
      <section>
        <div className="hud-label mb-1.5">Now</div>
        <div className="flex items-center gap-2 text-[13.5px]">
          {assistant === 'idle' ? <Check size={13} className="text-accent" /> : <Loader2 size={13} className="animate-spin text-accent" />}
          {activity ?? (assistant === 'idle' ? 'Idle' : assistant)}
        </div>
        {running.map((t) => (
          <div key={t.id} className="mt-1 flex items-center gap-2 pl-5 text-[12.5px] text-muted">
            <Loader2 size={11} className="animate-spin" /> {toolLabel(t.name)}
          </div>
        ))}
      </section>
      {approvals.length > 0 && (
        <section>
          <div className="hud-label mb-1.5 !text-amber">Waiting for you</div>
          <div className="-mx-3">
            <Approvals />
          </div>
        </section>
      )}
      {errors.length > 0 && (
        <section>
          <div className="hud-label mb-1.5 !text-crimson">Needs attention</div>
          {errors.map((l) => (
            <div key={l.id} className="mb-1 flex gap-2 text-[12.5px]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-crimson" />
              <span>
                {toolLabel(l.tool)}: <span className="text-muted">{l.result?.slice(0, 160)}</span>
              </span>
            </div>
          ))}
        </section>
      )}
      <section>
        <div className="hud-label mb-1.5">Recent actions</div>
        {log.slice(0, 15).map((l) => (
          <div key={l.id} className="mb-1 flex items-center gap-2 text-[12.5px]">
            {l.status === 'ok' ? <Check size={11} className="text-accent" /> : l.status === 'denied' ? <CircleSlash size={11} className="text-amber" /> : l.status === 'error' ? <AlertTriangle size={11} className="text-crimson" /> : <Loader2 size={11} className="animate-spin" />}
            <span className="min-w-0 flex-1 truncate">{toolLabel(l.tool)}</span>
            <span className="text-[11px] text-faint">{new Date(l.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
          </div>
        ))}
        {!log.length && <div className="text-[12.5px] text-muted">Nothing yet.</div>}
      </section>
    </div>
  )
}
