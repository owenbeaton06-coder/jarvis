// The JARVIS core on the website: the same reactor as the Mac app. Tap it to talk; JARVIS answers
// aloud. Quick actions run real requests through your workspace.
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpen, Globe, ListTodo, Mic, Newspaper, Square, Volume2, VolumeX } from 'lucide-react'
import { HoloCore } from '../hud/HoloCore'
import { load, send, useStore } from '../state/store'
import { call } from '../lib/rpc'
import { setSpeakReplies, speakRepliesEnabled, stopSpeaking, tapCore } from '../audio/webVoice'

const STATE_TEXT = { idle: 'Standby', listening: 'Listening', processing: 'Processing', speaking: 'Speaking', executing: 'Executing', error: 'Attention' } as const

export function WebCore({ voiceMode = false }: { voiceMode?: boolean }) {
  const assistant = useStore((s) => s.assistant)
  const micOn = useStore((s) => s.voice.micOn)
  const transcript = useStore((s) => s.transcript)
  const caption = useStore((s) => s.caption)
  const activity = useStore((s) => s.activity)
  const blocked = useStore((s) => s.blocked)
  const settings = useStore((s) => s.settings)
  const [speakAll, setSpeakAll] = useState(speakRepliesEnabled())
  const [flash, setFlash] = useState(0)
  useEffect(() => {
    if (assistant === 'listening') setFlash(Date.now())
  }, [assistant])

  const sub =
    assistant === 'error'
      ? (blocked ?? 'Something went wrong — see Comms')
      : assistant === 'idle'
        ? 'Click the core to talk, or type in Chat'
        : assistant === 'listening'
          ? 'Go ahead… I’ll stop listening when you pause'
          : assistant === 'speaking'
            ? 'Click the core to interrupt'
            : (activity ?? 'Working')

  const actions = [
    { icon: <Newspaper size={14} />, label: 'Brief me', run: () => void send('Brief me.', { voice: false }) },
    { icon: <BookOpen size={14} />, label: 'Briefing', run: () => void load.briefing() },
    { icon: <ListTodo size={14} />, label: 'My tasks', run: () => void send('What are my open tasks, most important first?') },
    { icon: <Globe size={14} />, label: 'World', run: () => void send("What's happening in the world today?") }
  ]

  return (
    <div className="relative flex min-h-[340px] flex-1 flex-col items-center">
      <div className="relative min-h-[220px] w-full flex-1">
        <HoloCore state={assistant} mode={settings?.mode === 'voice' ? 'voice' : 'standby'} reduceMotion={!!settings?.appearance.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches} onActivate={() => void tapCore()} />
        <div className="pointer-events-none absolute inset-x-0 bottom-[2%] flex flex-col items-center">
          <div className="font-display text-[clamp(18px,2vw,30px)] font-bold tracking-[0.32em] text-[#dff6ff] glow-text">J.A.R.V.I.S.</div>
        </div>
      </div>
      <div className="flex w-full flex-col items-center gap-1.5 px-3 pb-3">
        <motion.div key={assistant} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={`font-display text-[13px] tracking-[0.55em] uppercase glow-text ${assistant === 'error' ? 'text-crimson' : ''}`} style={assistant === 'error' ? undefined : { color: 'rgb(var(--mode-rgb))' }}>
          {assistant === 'idle' ? (blocked ? 'Attention needed' : 'Systems online') : STATE_TEXT[assistant]}
        </motion.div>
        <div className="h-[2px] w-56">{(assistant === 'processing' || assistant === 'executing') && <div className="activity-bar" />}</div>
        <div className="max-w-[92%] text-center text-[12.5px] tracking-wide text-muted">{sub}</div>
        <div className="min-h-6 max-w-[92%] text-center text-[14.5px] text-ink/90">
          <AnimatePresence mode="wait">
            {(caption || transcript) && (
              <motion.span key={caption || transcript} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {caption ? caption : `“${transcript}”`}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className={`mt-0.5 flex-wrap items-center justify-center gap-1.5 ${settings?.mode === 'voice' || voiceMode ? 'flex' : 'hidden'}`}>
          <button className={`hud-btn flex items-center gap-1.5 ${micOn ? 'primary' : ''}`} onClick={() => void tapCore()} title="Talk to JARVIS (microphone is on only while listening)">
            <Mic size={14} /> {micOn ? 'Listening…' : 'Talk'}
          </button>
          {(assistant === 'speaking' || assistant === 'processing' || assistant === 'executing') && (
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => (stopSpeaking(), void call('chat.cancel'))}>
              <Square size={12} /> Stop
            </button>
          )}
          <button className={`hud-btn flex items-center gap-1.5 ${speakAll ? 'primary' : ''}`} title="Also speak replies to typed messages" onClick={() => (setSpeakReplies(!speakAll), setSpeakAll(!speakAll))}>
            {speakAll ? <Volume2 size={14} /> : <VolumeX size={14} />} {speakAll ? 'Speaking replies' : 'Silent replies'}
          </button>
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
