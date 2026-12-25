import { useEffect, useRef, useState } from 'react'
import { MessageSquare, Volume2, VolumeX, X } from 'lucide-react'
import { Core } from '@renderer/hud/Core'
import { Approvals } from '@renderer/panels/Approvals'
import { useStore } from '@renderer/state/store'
import { cancelListening, meter, setSpeakReplies, speakRepliesEnabled, tapCore } from '@renderer/webapp/webVoice'

/** Red dot, elapsed time and live level: never any doubt about whether the microphone is on. */
function Recording() {
  const bar = useRef<HTMLDivElement>(null)
  const [sec, setSec] = useState(0)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.02, meter.level)})`
      setSec(meter.since ? Math.floor((Date.now() - meter.since) / 1000) : 0)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="flex items-center gap-2.5 text-[13px] text-crimson" role="status" data-testid="m-recording">
      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-crimson" /> Recording {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
      <span className="h-1 w-20 overflow-hidden rounded-full bg-white/10"><span ref={bar} className="block h-full origin-left rounded-full bg-crimson" /></span>
    </div>
  )
}

export function Voice({ onChat }: { onChat: () => void }) {
  const state = useStore((s) => s.assistant)
  const micOn = useStore((s) => s.voice.micOn)
  const transcript = useStore((s) => s.transcript)
  const caption = useStore((s) => s.caption)
  const activity = useStore((s) => s.activity)
  const blocked = useStore((s) => s.blocked)
  const settings = useStore((s) => s.settings)
  const messages = useStore((s) => s.messages)
  const [aloud, setAloud] = useState(speakRepliesEnabled())
  const end = useRef<HTMLDivElement>(null)
  const recent = messages.filter((m) => m.text).slice(-6)
  useEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [recent.length, recent.at(-1)?.text.length])
  const line = state === 'listening' ? 'Speak naturally. I’ll answer when you pause.' : state === 'processing' || state === 'executing' ? `${activity ?? 'Thinking'}…` : state === 'speaking' ? (caption || 'Speaking') : state === 'error' ? (blocked ?? 'Something went wrong.') : 'Tap the button or the orb to talk'
  return (
    <div className="m-voice flex h-full flex-col" data-testid="m-voice">
      <div className="relative min-h-[180px] flex-[1.15]">
        <Core state={state} mode="standby" cpu={null} mem={null} battery={null} micOn={micOn} wakeFlash={0} intensity={settings?.appearance.intensity ?? 'medium'} reduceMotion={!!settings?.appearance.reduceMotion} onClick={() => void tapCore()} gauges={false} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-[52px] flex-col items-center justify-center gap-1 px-6 text-center">
          {micOn ? <Recording /> : <p className="text-[15px] leading-snug text-ink/90" aria-live="polite">{line}</p>}
          {state === 'processing' && transcript && <p className="line-clamp-2 text-[13px] text-muted">“{transcript}”</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5" data-testid="m-voice-history">
          {recent.map((m) => (
            <p key={m.id} className={`mb-2 text-[14.5px] leading-snug ${m.role === 'user' ? 'text-right text-muted' : 'text-ink/90'}`}>{m.text.replace(/[#*_`]/g, '').slice(0, 600)}</p>
          ))}
          <div ref={end} />
        </div>
        <Approvals />
        <div className="flex items-center justify-between px-10 pt-2 pb-4">
          <button className="flex h-12 w-12 items-center justify-center rounded-full border border-white/10 text-muted" onClick={() => (micOn ? cancelListening() : (setSpeakReplies(!aloud), setAloud(!aloud)))} aria-label={micOn ? 'Discard recording' : aloud ? 'Stop reading typed replies aloud' : 'Read every reply aloud'} aria-pressed={micOn ? undefined : aloud}>
            {micOn ? <X size={19} /> : aloud ? <Volume2 size={19} className="text-accent" /> : <VolumeX size={19} />}
          </button>
          <button className="flex h-12 w-12 items-center justify-center rounded-full border border-white/10 text-muted" onClick={onChat} aria-label="Open chat"><MessageSquare size={19} /></button>
        </div>
      </div>
    </div>
  )
}
