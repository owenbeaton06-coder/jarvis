// Camera & Visual Analysis: guided capture with live, on-device guidance. The camera only starts when
// the user presses Start, never records video, and stops the moment the user stops it or leaves.
// Photos are taken only when the user presses Capture; each is checked and can be retaken.
import { useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Check, CircleAlert, Loader2, RefreshCcw, Sparkles, Upload, X } from 'lucide-react'
import { guidance, type CaptureStep, type Guidance } from '@shared/looks/quality'
import type { FaceShapeResult, LooksImage } from '@shared/looks/types'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { ACCEPT, fileToJpeg, videoFrame, videoStats } from './imageUtils'
import { useCloud } from './consent'

const STEPS: { id: CaptureStep; label: string; hint: string }[] = [
  { id: 'front', label: 'Front', hint: 'Face the camera, chin level, hair visible.' },
  { id: 'left', label: 'Left profile', hint: 'Turn your head to show your left side.' },
  { id: 'right', label: 'Right profile', hint: 'Turn your head to show your right side.' },
  { id: 'reference', label: 'Extra reference', hint: 'Optional: back of the head, a product, an outfit…' }
]

type Shot = { image: LooksImage; data: string; issues: string[] }

export function CameraStudio({ onFaceShape }: { onFaceShape: (r: FaceShapeResult) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [state, setState] = useState<'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'error'>('off')
  const [why, setWhy] = useState<string | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [device, setDevice] = useState('')
  const [step, setStep] = useState<CaptureStep>('front')
  const [guide, setGuide] = useState<Guidance | null>(null)
  const [shots, setShots] = useState<Partial<Record<CaptureStep, Shot>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const faces = useRef<{ box: [number, number, number, number]; roll: number; yaw: number; pitch: number }[] | null>(null)
  const cloud = useCloud()

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    faces.current = null
    setGuide(null)
    setState((s) => (s === 'on' || s === 'starting' ? 'off' : s))
  }
  // Leaving the workspace always turns the camera off.
  useEffect(() => stop, [])

  const start = async (id = device) => {
    setWhy(null)
    setState('starting')
    try {
      let perm = (await call('vision.status')).permission
      if (perm === 'not-determined') perm = await call('vision.requestPermission')
      if (perm === 'denied' || perm === 'restricted') {
        setState('denied')
        return
      }
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
      if (!all.length) {
        setState('unavailable')
        return
      }
      stop()
      const s = await navigator.mediaDevices.getUserMedia({ video: { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      stream.current = s
      const track = s.getVideoTracks()[0]
      track.onended = () => {
        stop()
        setWhy('The camera was disconnected.')
      }
      if (video.current) {
        video.current.srcObject = s
        await video.current.play().catch(() => undefined)
      }
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'))
      setDevice(track.getSettings().deviceId ?? id)
      setState('on')
    } catch (e) {
      const name = (e as { name?: string }).name
      setState(name === 'NotAllowedError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'unavailable' : 'error')
      setWhy(errText(e))
    }
  }

  // Live guidance: frame statistics every 400 ms, face position every ~1.2 s — both on this device; nothing is kept.
  useEffect(() => {
    if (state !== 'on') return
    let alive = true
    const t1 = setInterval(() => {
      const v = video.current
      const s = v && videoStats(v)
      if (s && v) setGuide(guidance(step, s, { width: v.videoWidth, height: v.videoHeight }, step === 'reference' ? null : faces.current))
    }, 400)
    let inflight = false
    const t2 = setInterval(() => {
      const v = video.current
      if (!v?.videoWidth || inflight || step === 'reference') return
      inflight = true
      const small = videoFrame(v, 480, 0.7)
      void call('looks.liveCheck', small)
        .then((r) => {
          if (!alive) return
          const k = v.videoWidth / r.width
          faces.current = r.faces.map((f) => ({ ...f, box: f.box.map((n) => n * k) as [number, number, number, number] }))
        })
        .catch(() => (faces.current = null))
        .finally(() => (inflight = false))
    }, 1200)
    return () => {
      alive = false
      clearInterval(t1)
      clearInterval(t2)
    }
  }, [state, step])

  const keepShot = async (data: string, issues: string[]) => {
    const image = await call('looks.addImage', data, step, { note: `${STEPS.find((s) => s.id === step)!.label} photo` })
    setShots((s) => ({ ...s, [step]: { image, data, issues } }))
    const next = STEPS.findIndex((s) => s.id === step) + 1
    if (next < 3) setStep(STEPS[next].id)
  }

  const capture = async () => {
    const v = video.current
    if (!v?.videoWidth) return
    setBusy('capture')
    try {
      await keepShot(videoFrame(v), guide?.issues.map((i) => i.text) ?? [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy('capture')
    try {
      await keepShot(await fileToJpeg(f), [])
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  const retake = async (s: CaptureStep) => {
    const shot = shots[s]
    if (shot) await call('looks.deleteImage', shot.image.id).catch(() => undefined)
    setShots((x) => ({ ...x, [s]: undefined }))
    setStep(s)
  }

  const analyzeFace = async () => {
    const f = shots.front
    if (!f) return
    setBusy('face')
    setResult(null)
    try {
      const r = await call('looks.faceShape', f.image.id)
      if (!r.ok) setResult(r.problem ?? 'Could not estimate.')
      else {
        setResult(`I have enough visual information. Estimated face shape: ${r.estimate!.shape} (${r.estimate!.confidence} confidence) — see Face Shape for details.`)
        onFaceShape(r)
      }
    } catch (e) {
      setResult(errText(e))
    } finally {
      setBusy(null)
    }
  }

  const describe = async (purpose: 'hair-analysis' | 'skin-observation') => {
    const f = shots.front ?? shots.left ?? shots.right
    if (!f) return
    setBusy(purpose)
    setResult(null)
    try {
      const r = await cloud.run(purpose, (once) => call('looks.cloudAnalysis', purpose, f.image.id, once))
      if (r && 'summary' in r) setResult(r.summary)
    } catch (e) {
      setResult(errText(e))
    } finally {
      setBusy(null)
    }
  }

  if (!agreed)
    return (
      <div className="mx-auto max-w-2xl p-6 text-[13.5px] text-ink/90">
        <h3 className="font-display text-[13px] tracking-[0.2em] text-accent uppercase">Camera analysis</h3>
        <p className="mt-3">JARVIS can guide you through a front photo and left and right profile photos, then:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>
            <span className="text-ink">On this Mac:</span> check lighting, focus and positioning live, and estimate your face shape from the outline of your face — for hairstyle and eyewear suggestions only.
          </li>
          <li>
            <span className="text-ink">Only if you ask, and only after you agree:</span> send a cropped copy (no metadata) to your AI provider to describe your hair or general skin characteristics.
          </li>
        </ul>
        <p className="mt-3 text-muted">The camera starts only when you press Start, stops when you leave or press Stop, and never records video. Photos are taken only when you press Capture, are encrypted on this Mac and deleted automatically after your retention period unless you save them. JARVIS never scores or rates appearance.</p>
        <p className="mt-2 text-muted">You don’t need photos for any other part of Looksmaxxing Intelligence.</p>
        <button className="hud-btn primary mt-4" onClick={() => setAgreed(true)}>
          Continue to the camera
        </button>
      </div>
    )

  const ready = guide?.ok
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 lg:flex-row">
      <section className="flex min-h-0 flex-col lg:w-[58%]">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-sm border border-[rgba(var(--accent-rgb),0.25)] bg-black/70">
          <video ref={video} className={`h-full w-full object-cover ${state === 'on' ? '' : 'opacity-0'}`} style={{ transform: 'scaleX(-1)' }} muted playsInline />
          {state === 'on' && step !== 'reference' && (
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 75" preserveAspectRatio="none" aria-hidden="true">
              {step === 'front' ? <ellipse cx="50" cy="38" rx="17" ry="25" fill="none" stroke={ready ? 'rgba(74,222,128,.8)' : 'rgba(0,229,255,.6)'} strokeWidth="0.4" strokeDasharray="1.5 1" /> : <path d={step === 'left' ? 'M44 14 Q62 16 60 40 Q58 60 46 63' : 'M56 14 Q38 16 40 40 Q42 60 54 63'} fill="none" stroke={ready ? 'rgba(74,222,128,.8)' : 'rgba(0,229,255,.6)'} strokeWidth="0.4" strokeDasharray="1.5 1" />}
              <line x1="0" y1="37.5" x2="100" y2="37.5" stroke="rgba(0,229,255,.15)" strokeWidth="0.15" />
            </svg>
          )}
          {state !== 'on' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-[13px] text-muted">
              {state === 'starting' && <Loader2 className="animate-spin text-accent" />}
              {state === 'off' && 'Camera is off.'}
              {state === 'denied' && 'Camera access is not allowed. Allow JARVIS in System Settings → Privacy & Security → Camera, then try again. You can upload photos instead.'}
              {state === 'unavailable' && 'No camera was found. Connect one, or upload photos instead.'}
              {state === 'error' && `The camera could not start${why ? `: ${why}` : '.'}`}
              {why && state === 'off' && <span className="text-amber">{why}</span>}
            </div>
          )}
          {state === 'on' && <div className="absolute top-2 left-2 flex items-center gap-1.5 rounded-sm bg-black/60 px-2 py-0.5 text-[11px] text-green-400"><span className="h-1.5 w-1.5 rounded-full bg-green-400" /> Camera on — preview only, nothing recorded</div>}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {state === 'on' ? (
            <>
              <button className="hud-btn primary flex items-center gap-1.5" onClick={() => void capture()} disabled={busy === 'capture'}>
                <Camera size={13} /> Capture {STEPS.find((s) => s.id === step)!.label.toLowerCase()}
              </button>
              <button className="hud-btn flex items-center gap-1.5" onClick={stop}>
                <CameraOff size={13} /> Stop camera
              </button>
              {devices.length > 1 && (
                <select className="hud-input !py-1 text-[12px]" value={device} onChange={(e) => void start(e.target.value)} aria-label="Camera">
                  {devices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </>
          ) : (
            <button className="hud-btn primary flex items-center gap-1.5" onClick={() => void start()} disabled={state === 'starting'}>
              <Camera size={13} /> Start camera
            </button>
          )}
          <label className="hud-btn flex cursor-pointer items-center gap-1.5">
            <Upload size={13} /> Upload {STEPS.find((s) => s.id === step)!.label.toLowerCase()}
            <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
        </div>
      </section>
      <aside className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-sm border border-white/10 p-3 scroll-thin">
        <div className="hud-label mb-2">Guided capture</div>
        <ol className="space-y-1.5">
          {STEPS.map((s, i) => {
            const shot = shots[s.id]
            return (
              <li key={s.id} className={`flex items-center gap-2 rounded-sm px-2 py-1.5 ${step === s.id ? 'bg-accent-soft' : ''}`}>
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setStep(s.id)}>
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10.5px] ${shot ? 'border-green-400 text-green-400' : 'border-white/20 text-muted'}`}>{shot ? <Check size={11} /> : i + 1}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] text-ink">{s.label}</span>
                    <span className="block text-[11.5px] text-faint">{s.hint}</span>
                  </span>
                </button>
                {shot && (
                  <>
                    <img src={`data:image/jpeg;base64,${shot.data}`} className="h-10 w-10 rounded-sm object-cover" alt={`${s.label} photo`} />
                    <button className="text-muted hover:text-accent" onClick={() => void retake(s.id)} title="Retake" aria-label={`Retake ${s.label}`}>
                      <RefreshCcw size={13} />
                    </button>
                  </>
                )}
              </li>
            )
          })}
        </ol>
        <div className="hud-label mt-4 mb-1.5">JARVIS</div>
        <div className="min-h-[72px] space-y-1 text-[12.5px]" aria-live="polite">
          {state !== 'on' && !Object.keys(shots).length && <p className="text-muted">Start the camera or upload a photo for the {STEPS.find((s) => s.id === step)!.label.toLowerCase()} step.</p>}
          {state === 'on' && !guide && <p className="text-muted">Checking the image…</p>}
          {guide?.issues.slice(0, 3).map((x, i) => (
            <p key={i} className="flex gap-1.5 text-amber">
              <CircleAlert size={13} className="mt-0.5 shrink-0" />
              {x.text}
            </p>
          ))}
          {guide?.ready && (
            <p className="flex gap-1.5 text-green-400">
              <Check size={13} className="mt-0.5 shrink-0" />
              {guide.ready}
            </p>
          )}
          {Object.entries(shots).map(([k, s]) =>
            s && s.issues.length ? (
              <p key={k} className="text-[11.5px] text-faint">
                The {k} photo was taken while: {s.issues[0].toLowerCase()} You can retake it.
              </p>
            ) : null
          )}
        </div>
        {shots.front && (
          <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
            <div className="hud-label">Analyse</div>
            <div className="flex flex-wrap gap-1.5">
              <button className="hud-btn primary flex items-center gap-1" onClick={() => void analyzeFace()} disabled={!!busy}>
                {busy === 'face' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Face shape (on this Mac)
              </button>
              <button className="hud-btn" onClick={() => void describe('hair-analysis')} disabled={!!busy}>
                {busy === 'hair-analysis' ? 'Describing…' : 'Describe my hair (cloud)'}
              </button>
              <button className="hud-btn" onClick={() => void describe('skin-observation')} disabled={!!busy}>
                {busy === 'skin-observation' ? 'Observing…' : 'Skin observation (cloud)'}
              </button>
            </div>
            {result && (
              <div className="relative rounded-sm border border-white/10 p-2.5 pr-7 text-[12.5px] whitespace-pre-wrap text-ink/90">
                {result}
                <button className="absolute top-1.5 right-1.5 text-faint hover:text-ink" onClick={() => setResult(null)} aria-label="Dismiss">
                  <X size={12} />
                </button>
              </div>
            )}
            <p className="text-[11px] text-faint">Would you like to compare another hairstyle? Open Hair → Preview to try one on this photo.</p>
          </div>
        )}
      </aside>
      {cloud.dialog}
    </div>
  )
}
