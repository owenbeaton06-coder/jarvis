// Video Creation Centre → Audio Studio: voiceovers (free macOS voices, or ElevenLabs), sound effects
// and music (ElevenLabs), microphone recording, uploads, JARVIS's recommended placement from scene
// timing, and the project's audio assets. Generated audio can be placed on the timeline automatically.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Mic, Plus, Sparkles, Square, Upload } from 'lucide-react'
import type { MediaItem } from '@shared/archive'
import { formatDuration } from '@shared/archive'
import type { Capability } from '@shared/studio'
import { call } from '../lib/rpc'
import { toast } from '../state/store'
import { originalSrc } from '../archive/shared'
import type { ProjectState } from './useProject'
import { act, CostConfirm, Field, input, modelsFor, Panel, ProviderSelect, useProviders } from './ui'

type Asset = MediaItem & { role: string }
type Cue = { type: 'voice' | 'music' | 'sfx'; sceneId: string; startSec: number; durationSec: number; text: string }

export function AudioStudio({ ps }: { ps: ProjectState }) {
  const p = ps.project!
  const { list, spend } = useProviders()
  const [assets, setAssets] = useState<Asset[]>([])
  const load = () => void call('studio.assets', p.id).then((a) => setAssets(a.filter((x) => x.kind === 'audio')), () => undefined)
  useEffect(load, [p.id, ps.jobs.length])
  useEffect(() => window.jarvis.on((e) => e.type === 'studio-changed' && e.projectId === p.id && e.what === 'assets' && load()), [p.id])
  const [cues, setCues] = useState<Cue[] | null>(null)
  const [planning, setPlanning] = useState(false)
  const sceneStart = (id: string) => {
    let t = 0
    for (const s of p.storyboard.scenes) {
      if (s.id === id) return t
      t += s.shots.reduce((a, b) => a + b.sec, 0)
    }
    return 0
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(300px,1fr)] gap-3 overflow-hidden p-3">
      <div className="min-h-0 space-y-3 overflow-y-auto pr-1 scroll-thin">
        <Generator ps={ps} list={list} spend={spend} kind="voice" caps={['voice']} title="Voiceover" sceneStart={sceneStart} />
        <Generator ps={ps} list={list} spend={spend} kind="sfx" caps={['sfx']} title="Sound effect" sceneStart={sceneStart} />
        <Generator ps={ps} list={list} spend={spend} kind="music" caps={['music']} title="Music" sceneStart={sceneStart} />
        <Recorder projectId={p.id} onSaved={load} />
      </div>
      <div className="min-h-0 space-y-3 overflow-y-auto scroll-thin">
        <Panel
          title="JARVIS’s audio plan"
          right={
            <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent disabled:opacity-40" disabled={planning || !p.storyboard.scenes.length} onClick={async () => (setPlanning(true), setCues(await act(call('studio.audioPlan', p.id))), setPlanning(false))}>
              {planning ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} Recommend placement
            </button>
          }
        >
          {!p.storyboard.scenes.length && <div className="text-[12px] text-faint">Needs a storyboard: JARVIS places narration, music and effects from scene timing and content.</div>}
          {cues?.length === 0 && <div className="text-[12px] text-faint">No suggestions.</div>}
          <div className="space-y-1.5">
            {cues?.map((c, i) => (
              <div key={i} className="rounded-[2px] border border-white/6 bg-black/20 p-2 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] tracking-[0.12em] text-accent uppercase">{c.type}</span>
                  <span className="data text-faint">
                    {c.startSec}s · {c.durationSec}s
                  </span>
                  <span className="text-faint">{p.storyboard.scenes.find((s) => s.id === c.sceneId)?.name}</span>
                </div>
                <div className="mt-0.5 text-ink/85">{c.text}</div>
                <button className="mt-1 text-[11.5px] text-muted underline decoration-dotted hover:text-accent" onClick={() => window.dispatchEvent(new CustomEvent('jarvis-audio-cue', { detail: c }))}>
                  Use this
                </button>
              </div>
            ))}
          </div>
        </Panel>
        <Panel
          title="Project audio"
          right={
            <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('studio.importFiles', p.id, 'music'), (r) => (r ? `Added ${r.ids.length}. Licensing: make sure you may use it in this video.` : null)).then(load)}>
              <Upload size={11} /> Upload
            </button>
          }
        >
          {!assets.length && <div className="text-[12px] text-faint">Voiceovers, recordings, music and effects for this project appear here.</div>}
          <div className="space-y-2">
            {assets.map((a) => (
              <div key={a.id} className="rounded-[2px] border border-white/6 bg-black/20 p-2">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="min-w-0 flex-1 truncate text-ink/90" title={a.provenance?.prompt ?? a.name}>
                    {a.name}
                  </span>
                  <span className="text-[10.5px] text-faint">
                    {a.role} · {formatDuration(a.durationMs)}
                  </span>
                  <button className="flex items-center gap-0.5 text-[11px] text-muted hover:text-accent" onClick={() => void act(call('studio.append', p.id, [a.id]), 'Added to the timeline.')}>
                    <Plus size={10} /> Timeline
                  </button>
                </div>
                <audio src={originalSrc(a)} controls preload="none" className="mt-1 h-7 w-full" />
                {a.provenance?.generated && <div className="mt-0.5 text-[10.5px] text-faint">Generated with {a.provenance.provider} · {a.provenance.license}</div>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-faint">Volume, fades and ducking are set per clip in the Video Editor. Noise reduction is not available (macOS has no built-in API JARVIS can use for it).</p>
        </Panel>
      </div>
    </div>
  )
}

function Generator({ ps, list, spend, kind, caps, title, sceneStart }: { ps: ProjectState; list: ReturnType<typeof useProviders>['list']; spend: ReturnType<typeof useProviders>['spend']; kind: 'voice' | 'sfx' | 'music'; caps: Capability[]; title: string; sceneStart: (id: string) => number }) {
  const p = ps.project!
  const options = modelsFor(list, caps)
  const [pm, setPm] = useState('')
  const [text, setText] = useState('')
  const [voices, setVoices] = useState<{ id: string; name: string; detail?: string }[]>([])
  const [voice, setVoice] = useState(p.settings.voiceId)
  const [seconds, setSeconds] = useState(kind === 'music' ? 30 : 4)
  const [at, setAt] = useState<string>('')
  const [confirm, setConfirm] = useState(false)
  const [prov, model] = pm.split(':')
  const sel = options.find((o) => o.p.id === prov && o.m.id === model)
  useEffect(() => {
    if (!pm) {
      const def = kind === 'voice' ? p.settings.voice : ''
      const o = options.find((x) => `${x.p.id}:${x.m.id}` === def && x.p.configured) ?? options.find((x) => x.p.configured && x.p.enabled)
      if (o) setPm(`${o.p.id}:${o.m.id}`)
    }
  }, [options.length])
  useEffect(() => {
    if (kind !== 'voice' || !sel) return
    void call('studio.voices', sel.p.id).then((v) => {
      setVoices(v)
      if (!v.some((x) => x.id === voice)) setVoice(v.find((x) => /daniel|serena|ava|samantha/i.test(x.name))?.id ?? v[0]?.id ?? '')
    }, () => setVoices([]))
  }, [pm])
  // "Use this" from the audio plan.
  useEffect(() => {
    const h = (e: Event) => {
      const c = (e as CustomEvent<{ type: string; text: string; startSec: number; durationSec: number }>).detail
      if (c.type !== kind) return
      setText(c.text)
      setAt(String(c.startSec))
      if (kind !== 'voice') setSeconds(Math.round(c.durationSec))
    }
    window.addEventListener('jarvis-audio-cue', h)
    return () => window.removeEventListener('jarvis-audio-cue', h)
  }, [])
  const narration = p.storyboard.scenes.filter((s) => (kind === 'voice' ? s.narration : kind === 'sfx' ? s.sfx : s.music))
  const go = async () => {
    setConfirm(false)
    if (!sel) return
    const placeAt = at.trim() === '' ? null : Math.max(0, Number(at) * 1000)
    await act(call('studio.generate', { projectId: p.id, kind, provider: sel.p.id, model: sel.m.id, prompt: text, voice: kind === 'voice' ? voice : undefined, seconds: kind === 'voice' ? undefined : seconds, confirm: true, placeAt }), `${title} queued${placeAt !== null ? `; it will be placed at ${placeAt / 1000}s` : ''}.`)
  }
  return (
    <Panel title={title}>
      {!options.some((o) => o.p.configured) ? (
        <div className="text-[12px] text-faint">{kind === 'voice' ? 'No voice provider available.' : `Needs ElevenLabs (Settings → Plugins & Integrations). You can also upload ${kind === 'music' ? 'licensed music' : 'sound effects'}.`}</div>
      ) : (
        <div className="space-y-2">
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="Provider">
              <ProviderSelect options={options} value={pm} onChange={setPm} />
            </Field>
            {kind === 'voice' ? (
              <Field label="Voice">
                <select className={input} value={voice} onChange={(e) => setVoice(e.target.value)}>
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {v.detail ? ` — ${v.detail}` : ''}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="Length (seconds)">
                <input className={input} type="number" min={kind === 'music' ? 3 : 0.5} max={kind === 'music' ? 600 : 30} step={0.5} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
              </Field>
            )}
          </div>
          {narration.length > 0 && (
            <div className="flex flex-wrap gap-1">
              <span className="text-[11px] text-faint">From the storyboard:</span>
              {narration.map((s) => (
                <button key={s.id} className="arc-chip suggest !cursor-pointer" onClick={() => (setText(kind === 'voice' ? s.narration : kind === 'sfx' ? s.sfx : s.music), setAt(String(sceneStart(s.id))))}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
          <textarea className={`${input} min-h-[70px]`} value={text} placeholder={kind === 'voice' ? 'What should be said…' : kind === 'sfx' ? 'e.g. skates carving on ice, crowd roar' : 'e.g. driving synthwave, 120 bpm, building tension'} onChange={(e) => setText(e.target.value)} />
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[12px] text-muted">
              Place on the timeline at
              <input className="hud-input !w-16 !py-0.5 !text-[12px]" value={at} placeholder="—" onChange={(e) => setAt(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Start time in seconds" />s
            </label>
            <button className="hud-btn primary ml-auto" disabled={!sel || !text.trim() || (kind === 'voice' && !voice)} onClick={() => setConfirm(true)}>
              Generate {title.toLowerCase()}
            </button>
          </div>
        </div>
      )}
      {confirm && sel && <CostConfirm provider={sel.p} model={sel.m} what={title.toLowerCase()} seconds={kind === 'voice' ? undefined : seconds} chars={text.length} spend={spend} onClose={() => setConfirm(false)} onConfirm={() => void go()} />}
    </Panel>
  )
}

/** Microphone → WAV (decoded in the browser so AVFoundation can read it) → the project. */
function Recorder({ projectId, onSaved }: { projectId: number; onSaved: () => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null)
  const [secs, setSecs] = useState(0)
  const [name, setName] = useState('Dialogue take')
  const chunks = useRef<Blob[]>([])
  const timer = useRef<number | null>(null)
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
      const r = new MediaRecorder(stream)
      chunks.current = []
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        if (timer.current) clearInterval(timer.current)
        const blob = new Blob(chunks.current, { type: r.mimeType })
        try {
          const ctx = new AudioContext()
          const buf = await ctx.decodeAudioData(await blob.arrayBuffer())
          void ctx.close()
          const wav = toWav(buf)
          let bin = ''
          const bytes = new Uint8Array(wav)
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          await act(call('studio.saveRecording', projectId, btoa(bin), name), 'Recording saved to the project (and the Archive).')
          onSaved()
        } catch (e) {
          toast(`Could not save the recording: ${e instanceof Error ? e.message : String(e)}`, 'error')
        }
        setRec(null)
      }
      r.start()
      setRec(r)
      setSecs(0)
      timer.current = window.setInterval(() => setSecs((s) => s + 1), 1000)
    } catch {
      toast('Microphone access was denied. Allow JARVIS in System Settings → Privacy & Security → Microphone.', 'error')
    }
  }
  return (
    <Panel title="Record dialogue or narration">
      <div className="flex items-center gap-2">
        <input className={`${input} max-w-xs`} value={name} onChange={(e) => setName(e.target.value)} aria-label="Recording name" />
        {rec ? (
          <button className="hud-btn danger flex items-center gap-1.5" onClick={() => rec.stop()}>
            <Square size={11} fill="currentColor" /> Stop · {secs}s
          </button>
        ) : (
          <button className="hud-btn flex items-center gap-1.5" onClick={() => void start()}>
            <Mic size={12} /> Record
          </button>
        )}
        <span className="text-[11px] text-faint">Saved as WAV; only when you stop.</span>
      </div>
    </Panel>
  )
}

function toWav(buf: AudioBuffer): ArrayBuffer {
  const ch = Math.min(2, buf.numberOfChannels)
  const len = buf.length * ch * 2
  const out = new ArrayBuffer(44 + len)
  const v = new DataView(out)
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  w(0, 'RIFF')
  v.setUint32(4, 36 + len, true)
  w(8, 'WAVE')
  w(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, ch, true)
  v.setUint32(24, buf.sampleRate, true)
  v.setUint32(28, buf.sampleRate * ch * 2, true)
  v.setUint16(32, ch * 2, true)
  v.setUint16(34, 16, true)
  w(36, 'data')
  v.setUint32(40, len, true)
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c))
  let o = 44
  for (let i = 0; i < buf.length; i++)
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      o += 2
    }
  return out
}
