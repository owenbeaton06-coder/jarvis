// JARVIS Vision: the live camera, under the user's control. The camera runs only while this panel
// is open and started; a frame leaves the Mac only when you ask (or turn live narration on), to the
// vision model shown; nothing is recorded or kept unless you save a snapshot.
import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Camera, CameraOff, Download, Loader2, Pause, Play, Send, Settings2, X, Images } from 'lucide-react'
import type { MainEvent, VisionAnswer, VisionFrame, VisionStatus } from '@shared/types'
import { call, errText } from '../lib/rpc'
import { toast, updateSettings, useStore } from '../state/store'

const MAX_SIDE = 1024

function grab(video: HTMLVideoElement, label: string, max = MAX_SIDE): VisionFrame | null {
  if (!video.videoWidth) return null
  const k = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(video.videoWidth * k)
  c.height = Math.round(video.videoHeight * k)
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height)
  return { data: c.toDataURL('image/jpeg', 0.82).split(',')[1], mediaType: 'image/jpeg', label }
}

/** A 32×24 grayscale signature for cheap change detection (live narration skips unchanged scenes). */
function signature(video: HTMLVideoElement): Uint8ClampedArray | null {
  if (!video.videoWidth) return null
  const c = document.createElement('canvas')
  c.width = 32
  c.height = 24
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(video, 0, 0, 32, 24)
  const d = ctx.getImageData(0, 0, 32, 24).data
  const g = new Uint8ClampedArray(32 * 24)
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3
  return g
}
const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length

export function VisionPanel() {
  const open = useStore((s) => s.visionOpen)
  const settings = useStore((s) => s.settings)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const previous = useRef<{ frame: VisionFrame; at: Date } | null>(null)
  const lastSig = useRef<Uint8ClampedArray | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [device, setDevice] = useState<string>('')
  const [state, setState] = useState<'off' | 'starting' | 'on' | 'denied' | 'restricted' | 'none' | 'busy' | 'error'>('off')
  const [message, setMessage] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [status, setStatus] = useState<VisionStatus | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [answers, setAnswers] = useState<(VisionAnswer & { question: string; at: string })[]>([])
  const live = settings?.vision.liveSeconds ?? 0

  const report = (active: boolean, p = paused, dev: string | null = device || null) => void call('vision.session', { active, paused: p, device: dev }).catch(() => undefined)

  const stop = (why?: string | null) => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    previous.current = null
    setState((s) => (s === 'on' || s === 'starting' ? 'off' : s))
    useStore.setState({ visionActive: false })
    report(false)
    if (why) setMessage(`Camera turned off: ${why}.`)
  }

  const listDevices = async () => {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
    setDevices(all)
    return all
  }

  const start = async (deviceId = device) => {
    setMessage(null)
    setState('starting')
    try {
      // macOS's own permission prompt, the first time.
      let perm = (await call('vision.status')).permission
      if (perm === 'not-determined') perm = await call('vision.requestPermission')
      if (perm === 'denied') return setState('denied')
      if (perm === 'restricted') return setState('restricted')
      stream.current?.getTracks().forEach((t) => t.stop())
      const s = await navigator.mediaDevices.getUserMedia({ video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      stream.current = s
      const track = s.getVideoTracks()[0]
      track.onended = () => {
        stop('the camera was disconnected')
        setState('none')
        void listDevices()
      }
      if (video.current) {
        video.current.srcObject = s
        await video.current.play().catch(() => undefined)
      }
      const all = await listDevices()
      const id = track.getSettings().deviceId ?? deviceId
      setDevice(id ?? '')
      setState('on')
      useStore.setState({ visionActive: true })
      report(true, paused, all.find((d) => d.deviceId === id)?.label ?? null)
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError') setState('denied')
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') ((await listDevices()), setState('none'))
      else if (name === 'NotReadableError') setState('busy')
      else ((setState('error')), setMessage(errText(e)))
      useStore.setState({ visionActive: false })
      report(false)
    }
  }

  // Opening the panel starts the camera (that is the user's explicit action); closing always stops it.
  useEffect(() => {
    if (!open) return void stop()
    void call('vision.status').then(setStatus, () => undefined)
    void start()
    const onDevices = () => void listDevices()
    navigator.mediaDevices.addEventListener('devicechange', onDevices)
    return () => navigator.mediaDevices.removeEventListener('devicechange', onDevices)
  }, [open])

  // Frames for JARVIS's camera tools (voice and chat questions while the panel is open).
  useEffect(() => {
    return window.jarvis.on((e: MainEvent) => {
      if (e.type === 'vision-close') {
        stop(e.reason)
        useStore.setState({ visionOpen: false })
      }
      if (e.type === 'vision-capture') {
        const v = video.current
        const now = v && state !== 'off' ? grab(v, 'current frame (now)') : null
        if (!now || paused) return void call('vision.frame', e.id, null, paused ? 'Visual analysis is paused.' : 'The camera is not running.')
        const frames = e.pair && previous.current ? [{ ...previous.current.frame, label: `earlier frame (${previous.current.at.toLocaleTimeString()})` }, now] : [now]
        previous.current = { frame: now, at: new Date() }
        void call('vision.frame', e.id, frames)
      }
    })
  }, [state, paused])

  // Live narration: only when on, not paused, and the scene actually changed.
  useEffect(() => {
    if (!open || state !== 'on' || paused || !live) return
    const t = setInterval(() => {
      const v = video.current
      if (!v || busy) return
      const sig = signature(v)
      if (!sig || (lastSig.current && difference(sig, lastSig.current) < 12)) return
      lastSig.current = sig
      void ask('Briefly, what is in view now, and what changed?', true)
    }, live * 1000)
    return () => clearInterval(t)
  }, [open, state, paused, live, busy])

  const ask = async (question: string, compare = /\b(chang|differen|moved|since)/i.test(question)) => {
    const v = video.current
    if (!v || state !== 'on') return toast('Start the camera first.', 'warn')
    const now = grab(v, 'current frame (now)')
    if (!now) return
    const frames = compare && previous.current ? [{ ...previous.current.frame, label: `earlier frame (${previous.current.at.toLocaleTimeString()})` }, now] : [now]
    previous.current = { frame: now, at: new Date() }
    setBusy(true)
    try {
      const a = await call('vision.ask', question, frames)
      setAnswers((xs) => [{ ...a, question, at: new Date().toISOString() }, ...xs].slice(0, 30))
      void call('vision.status').then(setStatus, () => undefined)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const snapshot = async () => {
    const f = video.current && grab(video.current, 'snapshot', 4096)
    if (!f) return
    const path = await call('vision.saveSnapshot', f.data).catch((e) => (toast(errText(e), 'error'), null))
    if (path) toast(`Saved ${path.split('/').pop()}`)
  }

  const toArchive = async () => {
    const f = video.current && grab(video.current, 'snapshot', 4096)
    if (!f) return
    const r = await call('archive.saveSnapshot', f.data).catch((e) => (toast(errText(e), 'error'), null))
    if (r) toast(r.duplicate ? 'Already in the Archive.' : 'Saved to the Archive.')
  }

  if (!open) return null
  const close = () => {
    stop()
    useStore.setState({ visionOpen: false })
  }
  const on = state === 'on'

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="hud-panel flex h-[100dvh] w-full flex-col md:h-[min(820px,92vh)] md:w-[min(1240px,96vw)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-[rgba(var(--accent-rgb),0.12)] px-4 py-3">
          <h2 className="font-display text-[14px] tracking-[0.22em] text-accent uppercase">JARVIS Vision</h2>
          {on && (
            <span className="flex items-center gap-1.5 rounded-sm border border-crimson/60 px-2 py-0.5 font-display text-[10px] tracking-[0.16em] text-crimson uppercase">
              <span className="h-2 w-2 animate-pulse rounded-full bg-crimson" /> Camera on
            </span>
          )}
          {paused && on && <span className="text-[12px] text-amber">Analysis paused</span>}
          <select className="hud-input ml-auto !w-auto max-w-[240px] !py-1 text-[13px]" value={device} onChange={(e) => (setDevice(e.target.value), void start(e.target.value))} aria-label="Camera">
            {!devices.length && <option value="">No camera found</option>}
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
          {on ? (
            <button className="hud-btn danger flex items-center gap-1.5" onClick={() => stop()}>
              <CameraOff size={13} /> Stop camera
            </button>
          ) : (
            <button className="hud-btn primary flex items-center gap-1.5" onClick={() => void start()}>
              <Camera size={13} /> Start camera
            </button>
          )}
          <button className="text-muted hover:text-accent" onClick={close} aria-label="Close Vision" title="Close (turns the camera off)">
            <X size={18} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="relative flex min-h-[240px] flex-1 items-center justify-center bg-black">
            <video ref={video} className={`max-h-full max-w-full ${on ? '' : 'hidden'}`} muted playsInline />
            {on && <div className="pointer-events-none absolute inset-3 border border-[rgba(var(--accent-rgb),0.25)]" />}
            {!on && (
              <div className="max-w-md p-6 text-center text-[14px] text-muted">
                {state === 'starting' && <Loader2 className="mx-auto mb-2 animate-spin text-accent" />}
                {state === 'starting' && 'Starting the camera…'}
                {state === 'off' && (message ?? 'The camera is off.')}
                {state === 'denied' && (
                  <>
                    macOS is blocking the camera for JARVIS. Allow it in System Settings → Privacy & Security → Camera, then press Start camera.
                    <button className="hud-btn mx-auto mt-3 flex items-center gap-1.5" onClick={() => void call('app.openPrivacy', 'camera')}>
                      <Settings2 size={12} /> Open System Settings
                    </button>
                  </>
                )}
                {state === 'restricted' && 'Camera access is restricted on this Mac (Screen Time or a management profile). JARVIS cannot change that.'}
                {state === 'none' && (message ?? 'No camera is connected. Connect a webcam and press Start camera.')}
                {state === 'busy' && 'Another app is using the camera. Close it, then press Start camera.'}
                {state === 'error' && `The camera could not start: ${message}`}
              </div>
            )}
          </div>
          <div className="flex min-h-0 w-full flex-col border-t border-white/5 md:w-[400px] md:border-t-0 md:border-l">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-white/5 p-2.5">
              <button className="hud-btn flex items-center gap-1.5" disabled={!on} onClick={() => (setPaused(!paused), report(on, !paused))}>
                {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? 'Resume analysis' : 'Pause analysis'}
              </button>
              <button className="hud-btn flex items-center gap-1.5" disabled={!on} onClick={() => void snapshot()} title="Save the current picture (only if you choose)">
                <Download size={12} /> Snapshot
              </button>
              <button className="hud-btn flex items-center gap-1.5" disabled={!on} onClick={() => void toArchive()} title="Save the current picture into ARCHIVE CENTRE (only if you choose)">
                <Images size={12} /> To Archive
              </button>
              <label className="flex items-center gap-1 text-[12px] text-muted">
                Live
                <select className="hud-input !w-auto !py-0.5 text-[12px]" value={live} onChange={(e) => void updateSettings({ vision: { ...(settings?.vision ?? { model: '', liveSeconds: 0 }), liveSeconds: Number(e.target.value) } })}>
                  <option value={0}>off</option>
                  <option value={15}>every 15 s</option>
                  <option value={30}>every 30 s</option>
                  <option value={60}>every 60 s</option>
                </select>
              </label>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scroll-thin">
              {!answers.length && <p className="text-[13px] text-muted">Ask about what the camera sees: “What am I holding?”, “Read this document”, “Where is the notebook?”, “What changed?”. You can also just ask JARVIS by voice while Vision is open.</p>}
              {answers.map((a) => (
                <div key={a.at}>
                  <div className="text-[12.5px] text-accent">{a.question}</div>
                  <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink/90">{a.answer}</div>
                  <div className="text-[10.5px] text-faint">
                    {a.model} · {(a.ms / 1000).toFixed(1)} s · {a.frames} frame{a.frames > 1 ? 's' : ''}
                  </div>
                </div>
              ))}
            </div>
            <form className="flex gap-1.5 border-t border-white/5 p-2.5" onSubmit={(e) => (e.preventDefault(), q.trim() && (void ask(q.trim()), setQ('')))}>
              <input className="hud-input flex-1 !py-1.5" placeholder={on ? 'Ask about what you see…' : 'Start the camera to ask'} value={q} onChange={(e) => setQ(e.target.value)} disabled={!on || paused} />
              <button className="hud-btn primary" disabled={!on || paused || busy || !q.trim()} aria-label="Ask">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              </button>
            </form>
            <div className="border-t border-white/5 px-3 py-2 text-[11.5px] leading-snug text-faint">
              {status?.model ? (
                <>
                  Frames go to {status.provider} ({status.model}) only when you ask{live ? ' or live narration sees a change' : ''}. Nothing is recorded or stored unless you save a snapshot.
                  {status.framesSent > 0 && ` This session: ${status.framesSent} frame${status.framesSent === 1 ? '' : 's'}, ~${status.approxTokens.toLocaleString()} tokens.`}
                </>
              ) : status ? (
                <span className="text-amber">{status.reason}</span>
              ) : (
                'Checking which AI model can see…'
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
