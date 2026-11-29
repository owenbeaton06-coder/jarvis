import { Pause, Play, SkipForward, Square, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useState } from 'react'
import { getVolume, pausePlayback, resumePlayback, setVolume, skipSentence } from '../audio/player'
import { useStore } from '../state/store'
import { call } from '../lib/rpc'

/** Shown while JARVIS speaks: pause/resume, skip sentence, stop, volume. */
export function PlaybackBar() {
  const playback = useStore((s) => s.playback)
  const assistant = useStore((s) => s.assistant)
  const [vol, setVol] = useState(getVolume())
  if (!playback.playing && assistant !== 'speaking') return null
  const VolIcon = vol === 0 ? VolumeX : vol < 0.5 ? Volume1 : Volume2
  const btn = 'rounded-sm p-1.5 text-muted transition hover:bg-white/5 hover:text-accent'
  return (
    <div className="flex items-center gap-1 rounded-sm border border-[rgba(var(--mode-rgb),0.25)] bg-black/40 px-2 py-0.5">
      {playback.paused ? (
        <button className={btn} title="Resume" onClick={resumePlayback}>
          <Play size={14} />
        </button>
      ) : (
        <button className={btn} title="Pause" onClick={pausePlayback}>
          <Pause size={14} />
        </button>
      )}
      <button className={btn} title="Skip sentence" onClick={skipSentence}>
        <SkipForward size={14} />
      </button>
      <button className={btn} title="Stop speaking" onClick={() => call('voice.stopSpeaking')}>
        <Square size={13} />
      </button>
      <VolIcon size={14} className="ml-1 text-muted" />
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={vol}
        onChange={(e) => {
          const v = Number(e.target.value)
          setVol(v)
          setVolume(v)
        }}
        className="w-20 accent-[var(--accent)]"
        title="Voice volume"
      />
    </div>
  )
}
