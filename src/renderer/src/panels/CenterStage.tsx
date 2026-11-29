import { motion, AnimatePresence } from 'framer-motion'
import { Brain, CalendarDays, Code2, FileText, Globe, Mic, MicOff, Newspaper, Square } from 'lucide-react'
import { ArcReactor } from '../hud/ArcReactor'
import { toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'

const STATE_TEXT = {
  idle: 'Standby',
  listening: 'Listening',
  processing: 'Processing',
  speaking: 'Speaking'
} as const

export function CenterStage() {
  const assistant = useStore((s) => s.assistant)
  const system = useStore((s) => s.system)
  const voice = useStore((s) => s.voice)
  const wakeFlash = useStore((s) => s.wakeFlash)
  const transcript = useStore((s) => s.transcript)
  const caption = useStore((s) => s.caption)
  const settings = useStore((s) => s.settings)

  const memPct = system ? (system.memUsed / system.memTotal) * 100 : null
  const sub =
    assistant === 'idle'
      ? voice.micOn
        ? voice.wakeWord === 'ready'
          ? 'Say “Hey JARVIS”'
          : 'Press the mic or the reactor to talk'
        : 'Microphone off · type or press the mic'
      : assistant === 'listening'
        ? 'Go ahead…'
        : assistant === 'processing'
          ? 'Working on it'
          : 'Say “Hey JARVIS” to interrupt'

  const send = (text: string) => call('chat.send', text).catch((e) => toast(errText(e), 'error'))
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
      if (voice.micOn) await call('voice.stop')
      else await call('voice.start')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const actions = [
    { icon: <Newspaper size={15} />, label: 'Briefing', run: () => send('Give me my daily briefing.') },
    { icon: <CalendarDays size={15} />, label: 'Schedule', run: () => send("What's on my schedule today?") },
    { icon: <Globe size={15} />, label: 'World', run: () => send("What's happening in the world today?") },
    { icon: <Code2 size={15} />, label: 'Dev env', run: () => send('Open my development environment.') },
    { icon: <FileText size={15} />, label: 'Summarize', run: () => send('Summarize a document for me — let me pick the file.') },
    { icon: <Brain size={15} />, label: 'Remember', run: () => useStore.setState({ draft: 'Remember that ' }) }
  ]

  return (
    <div className="relative flex min-h-0 flex-1 flex-col items-center">
      <div className="relative min-h-0 w-full flex-1">
        <ArcReactor state={assistant} cpu={system?.cpuLoad ?? null} mem={memPct} micOn={voice.micOn} wakeFlash={wakeFlash} reduceMotion={!!settings?.appearance.reduceMotion} onClick={talk} />
      </div>
      <div className="flex w-full flex-col items-center gap-1 pb-2">
        <motion.div key={assistant} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={`font-display text-[13px] tracking-[0.5em] uppercase glow-text ${assistant === 'processing' ? 'text-amber' : 'text-accent'}`}>
          {STATE_TEXT[assistant]}
        </motion.div>
        <div className="text-[12.5px] tracking-wide text-muted">{sub}</div>
        <div className="h-6 max-w-[80%] truncate text-center text-[14px] text-ink/85">
          <AnimatePresence mode="wait">
            {(caption || transcript) && (
              <motion.span key={caption || transcript} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {caption ? caption : `“${transcript}”`}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
          <button className={`hud-btn flex items-center gap-1.5 ${voice.micOn ? 'primary' : ''}`} onClick={toggleMic} title={voice.micOn ? 'Turn microphone off' : 'Turn microphone on'}>
            {voice.micOn ? <Mic size={15} /> : <MicOff size={15} />}
            {voice.micOn ? 'Mic on' : 'Mic off'}
          </button>
          {(assistant === 'speaking' || assistant === 'processing') && (
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => call('chat.cancel')}>
              <Square size={13} /> Stop
            </button>
          )}
          {actions.map((a) => (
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
