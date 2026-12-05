import { AnimatePresence, motion } from 'framer-motion'
import { Activity, Camera, Mail, Brain, Building2, CalendarDays, Code2, FileSearch, FileText, Globe, Mic, MicOff, Newspaper, Scale, Search, Square, Terminal, Volume2 } from 'lucide-react'
import { Core } from '../hud/Core'
import { HoloCore } from '../hud/HoloCore'
import { PlaybackBar } from '../components/PlaybackBar'
import { load, send, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import type { ReportKind } from '@shared/types'

const STATE_TEXT = { idle: 'Standby', listening: 'Listening', processing: 'Processing', speaking: 'Speaking', executing: 'Executing', error: 'Attention' } as const

export function CenterStage({ compact = false, holo = false }: { compact?: boolean; holo?: boolean }) {
  const assistant = useStore((s) => s.assistant)
  const system = useStore((s) => s.system)
  const voice = useStore((s) => s.voice)
  const wakeFlash = useStore((s) => s.wakeFlash)
  const transcript = useStore((s) => s.transcript)
  const caption = useStore((s) => s.caption)
  const activity = useStore((s) => s.activity)
  const settings = useStore((s) => s.settings)
  const blocked = useStore((s) => s.blocked)
  const generating = useStore((s) => s.ttsGenerating)
  const mode = settings?.mode ?? 'standby'

  const memPct = system ? (system.memUsed / system.memTotal) * 100 : null
  const wakeReady = voice.micOn && voice.wakeWord === 'ready' && settings?.voice.wakeWordEnabled
  const sub =
    assistant === 'error'
      ? blocked ?? 'Something went wrong — see Comms'
      : assistant === 'idle'
        ? voice.micOn
          ? wakeReady
            ? 'Say “Hey JARVIS”'
            : 'Click the core to talk'
          : 'Microphone off · type, or click the core to talk'
        : assistant === 'listening'
          ? 'Go ahead…'
          : assistant === 'speaking'
            ? 'Say “Hey JARVIS” or click the core to interrupt'
            : (activity ?? 'Working')

  const talk = async () => {
    try {
      if (assistant === 'speaking') return void call('voice.stopSpeaking')
      if (!voice.micOn) await call('voice.start')
      await call('voice.pushToTalk', true)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const toggleMic = async () => {
    try {
      await call(voice.micOn ? 'voice.stop' : 'voice.start')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const intel = (kind: ReportKind) => useStore.setState({ deckTab: 'intel', intelKindRequest: kind })

  const actions: Record<string, { icon: React.ReactNode; label: string; run: () => void }[]> = {
    standby: [
      { icon: <Newspaper size={14} />, label: 'Brief me', run: () => void send('Brief me.') },
      { icon: <FileText size={14} />, label: 'Briefing', run: () => void load.briefing() },
      { icon: <CalendarDays size={14} />, label: 'Schedule', run: () => void send("What's on my schedule today?") },
      { icon: <Globe size={14} />, label: 'World', run: () => void send("What's happening in the world today?") },
      { icon: <Activity size={14} />, label: 'System', run: () => void send("What's happening with my system?") },
      { icon: <Mail size={14} />, label: 'Email', run: () => void send('Check my emails. Anything important?') },
      { icon: <Camera size={14} />, label: 'Vision', run: () => useStore.setState({ visionOpen: true }) }
    ],
    voice: [
      { icon: <Newspaper size={14} />, label: 'Brief me', run: () => void send('Brief me.', { voice: true }) },
      { icon: <Volume2 size={14} />, label: 'Test voice', run: () => void call('voice.speak', 'Voice systems online. I can hear you perfectly well, though I make no promises about my opinions.') }
    ],
    intelligence: [
      { icon: <Search size={14} />, label: 'Research', run: () => intel('web') },
      { icon: <Building2 size={14} />, label: 'Company', run: () => intel('company') },
      { icon: <Newspaper size={14} />, label: 'News', run: () => intel('news') },
      { icon: <Scale size={14} />, label: 'Compare', run: () => intel('compare') },
      { icon: <FileText size={14} />, label: 'Document', run: () => intel('document') }
    ],
    command: [
      { icon: <Code2 size={14} />, label: 'Dev env', run: () => void send('Open my development environment.') },
      { icon: <FileSearch size={14} />, label: 'Find file', run: () => useStore.setState({ draft: 'Find the file ' }) },
      { icon: <Terminal size={14} />, label: 'Scripts', run: () => void send('Which scripts can you run for me?') },
      { icon: <Brain size={14} />, label: 'Running apps', run: () => void send('Which applications are open right now?') }
    ]
  }

  if (holo)
    return (
      <div className="relative flex min-h-0 flex-1 flex-col items-center">
        <div className="relative min-h-0 w-full flex-1">
          <HoloCore state={assistant} mode={mode} reduceMotion={!!settings?.appearance.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches} onActivate={talk} />
          <div className="pointer-events-none absolute inset-x-0 bottom-[2%] flex flex-col items-center gap-0.5">
            <div className="font-display text-[clamp(18px,2vw,30px)] font-bold tracking-[0.32em] text-[#dff6ff] glow-text">J.A.R.V.I.S.</div>
            <motion.div key={assistant} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`font-display text-[12px] tracking-[0.32em] uppercase ${assistant === 'error' ? 'text-crimson' : assistant === 'executing' ? 'text-amber' : 'text-ink/85'}`}>
              {assistant === 'idle' ? (blocked ? 'Attention needed' : 'Systems online') : STATE_TEXT[assistant]}
            </motion.div>
            <div className="h-[2px] w-48">{(assistant === 'processing' || assistant === 'executing') && <div className="activity-bar" />}</div>
            <div className="max-w-[70%] truncate text-center text-[12px] text-muted">{generating && assistant !== 'speaking' ? 'Generating voice…' : sub}</div>
            <div className="h-6 max-w-[80%] truncate text-center text-[14px] text-ink/90">
              <AnimatePresence mode="wait">
                {(caption || transcript) && (
                  <motion.span key={caption || transcript} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    {caption ? caption : `“${transcript}”`}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </div>
          {(assistant === 'speaking' || assistant === 'processing' || assistant === 'executing') && (
            <button className="hud-btn danger absolute right-3 bottom-3 flex items-center gap-1.5" onClick={() => call('chat.cancel')}>
              <Square size={12} /> Stop
            </button>
          )}
        </div>
      </div>
    )

  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center">
      <div className="relative min-h-0 w-full flex-1">
        <Core
          state={assistant}
          mode={mode}
          cpu={system?.cpuLoad ?? null}
          mem={memPct}
          battery={system?.battery?.percent ?? null}
          micOn={voice.micOn}
          generating={generating}
          wakeFlash={wakeFlash}
          intensity={settings?.appearance.intensity ?? 'medium'}
          reduceMotion={!!settings?.appearance.reduceMotion}
          onClick={talk}
        />
      </div>
      <div className="flex w-full flex-col items-center gap-1.5 pb-1">
        <motion.div key={assistant} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={`font-display text-[13px] tracking-[0.55em] uppercase glow-text ${assistant === 'error' ? 'text-crimson' : assistant === 'executing' ? 'text-amber' : ''}`} style={assistant === 'error' || assistant === 'executing' ? undefined : { color: 'rgb(var(--mode-rgb))' }}>
          {STATE_TEXT[assistant]}
        </motion.div>
        <div className="h-[2px] w-56">{(assistant === 'processing' || assistant === 'executing') && <div className="activity-bar" />}</div>
        <div className="max-w-[80%] truncate text-center text-[12.5px] tracking-wide text-muted">{generating && assistant !== 'speaking' ? 'Generating voice…' : sub}</div>
        <PlaybackBar />
        {!compact && (
          <div className={`h-6 max-w-[85%] truncate text-center ${mode === 'voice' ? 'text-[17px]' : 'text-[14px]'} text-ink/90`}>
            <AnimatePresence mode="wait">
              {(caption || transcript) && (
                <motion.span key={caption || transcript} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  {caption ? caption : `“${transcript}”`}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        )}
        <div className={`mt-0.5 flex flex-wrap items-center justify-center gap-1.5 ${compact ? 'scale-[0.92]' : ''}`}>
          <button className={`hud-btn flex items-center gap-1.5 ${voice.micOn ? 'primary' : ''}`} onClick={toggleMic} title={voice.micOn ? 'Turn microphone off' : 'Turn microphone on'}>
            {voice.micOn ? <Mic size={14} /> : <MicOff size={14} />}
            {voice.micOn ? 'Mic on' : 'Mic off'}
          </button>
          {(assistant === 'speaking' || assistant === 'processing' || assistant === 'executing') && (
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => call('chat.cancel')}>
              <Square size={12} /> Stop
            </button>
          )}
          {(actions[mode] ?? []).map((a) => (
            <button key={a.label} className="hud-btn flex items-center gap-1.5" onClick={a.run}>
              {a.icon}
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
