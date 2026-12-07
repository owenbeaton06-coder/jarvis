// LOOKSMAXXING INTELLIGENCE — personal presentation and care. Modules share one service: the camera
// workspace (on-device guidance), face-shape estimates for styling, hair, skin observation and
// ingredients, grooming routines (Performance habits), wardrobe and outfits, wellness, products,
// progress and privacy. Nothing here scores or judges appearance.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, Camera, Check, Droplets, Eye, Gauge, Glasses, LayoutDashboard, Loader2, Plus, Scissors, Shield, Shirt, ShoppingBag, Smile, Sparkles, Trash2, Upload } from 'lucide-react'
import { EYEWEAR, HAIR_TERMS, HAIRSTYLES, ROUTINE_TEMPLATES, WELLNESS_GUIDE, type RoutineArea } from '@shared/looks/catalog'
import type { FaceShapeResult, LooksDashboard, LooksImage, LooksProfile, ProductView, Routine, WardrobeView } from '@shared/looks/types'
import type { Harmony } from '@shared/looks/wardrobe'
import type { IngredientReport } from '@shared/looks/ingredients'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { CameraStudio } from './CameraStudio'
import { useCloud } from './consent'
import { ACCEPT, dominantColors, faceMask, fileToJpeg } from './imageUtils'

type Mod = 'dashboard' | 'camera' | 'face' | 'hair' | 'skin' | 'grooming' | 'style' | 'wellness' | 'products' | 'progress' | 'privacy'
const MODS: { id: Mod; label: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={13} /> },
  { id: 'camera', label: 'Camera Analysis', icon: <Camera size={13} /> },
  { id: 'face', label: 'Face Shape', icon: <Smile size={13} /> },
  { id: 'hair', label: 'Hair', icon: <Scissors size={13} /> },
  { id: 'skin', label: 'Skin', icon: <Droplets size={13} /> },
  { id: 'grooming', label: 'Grooming', icon: <Sparkles size={13} /> },
  { id: 'style', label: 'Style & Wardrobe', icon: <Shirt size={13} /> },
  { id: 'wellness', label: 'Fitness & Wellness', icon: <Activity size={13} /> },
  { id: 'products', label: 'Products', icon: <ShoppingBag size={13} /> },
  { id: 'progress', label: 'Progress', icon: <Gauge size={13} /> },
  { id: 'privacy', label: 'Privacy', icon: <Shield size={13} /> }
]

const H = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="mb-2 flex items-center gap-2">
    <span className="hud-label">{children}</span>
    <span className="ml-auto">{right}</span>
  </div>
)
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-sm border border-white/10 bg-white/[0.02] p-3 ${className}`}>{children}</div>
const run = (p: Promise<unknown>, ok?: string) => void p.then(() => ok && toast(ok, 'info'), (e) => toast(errText(e), 'error'))

function useDash(): [LooksDashboard | null, () => void] {
  const [d, setD] = useState<LooksDashboard | null>(null)
  const tick = useStore((s) => s.looksTick)
  const refresh = () => void call('looks.dashboard').then(setD, (e) => toast(errText(e), 'error'))
  useEffect(refresh, [tick])
  return [d, refresh]
}

export function LooksIntelligence() {
  const web = window.jarvis.platform === 'web'
  const focus = useStore((s) => s.looksFocus)
  const [mod, setMod] = useState<Mod>((focus as Mod) || 'dashboard')
  useEffect(() => {
    if (focus) setMod(focus as Mod)
  }, [focus])
  const [d, refresh] = useDash()
  const [face, setFace] = useState<FaceShapeResult | null>(null)
  if (web) return <p className="p-6 text-[14px] text-muted">Looksmaxxing Intelligence uses your Mac’s camera and on-device vision, so it runs in the JARVIS Mac app.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <nav className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-[rgba(var(--accent-rgb),0.1)] p-2 md:w-48 md:flex-col md:overflow-visible md:border-r md:border-b-0 scroll-thin" aria-label="Looksmaxxing Intelligence">
        {MODS.map((m) => (
          <button key={m.id} onClick={() => setMod(m.id)} aria-current={mod === m.id ? 'page' : undefined} className={`flex shrink-0 items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap ${mod === m.id ? 'bg-accent-soft text-accent' : 'text-ink/80 hover:bg-white/5'}`}>
            {m.icon} {m.label}
          </button>
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
        {!d ? (
          <Loader2 className="m-6 animate-spin text-accent" />
        ) : mod === 'camera' ? (
          <CameraStudio
            onFaceShape={(r) => {
              setFace(r)
              refresh()
            }}
          />
        ) : (
          <div className="p-4">
            {mod === 'dashboard' && <Dashboard d={d} go={setMod} refresh={refresh} />}
            {mod === 'face' && <FaceModule d={d} face={face} setFace={setFace} refresh={refresh} go={setMod} />}
            {mod === 'hair' && <HairModule d={d} refresh={refresh} />}
            {mod === 'skin' && <SkinModule d={d} refresh={refresh} />}
            {mod === 'grooming' && <RoutinesModule d={d} refresh={refresh} areas={['grooming', 'oral', 'nails', 'fragrance', 'hair', 'skin']} title="Grooming routines" />}
            {mod === 'style' && <StyleModule refresh={refresh} />}
            {mod === 'wellness' && <WellnessModule d={d} refresh={refresh} />}
            {mod === 'products' && <ProductsModule d={d} refresh={refresh} />}
            {mod === 'progress' && <ProgressModule d={d} />}
            {mod === 'privacy' && <PrivacyModule d={d} refresh={refresh} />}
          </div>
        )}
      </div>
    </div>
  )
}

// ================================ DASHBOARD ================================

function Dashboard({ d, go, refresh }: { d: LooksDashboard; go: (m: Mod) => void; refresh: () => void }) {
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <H>Today’s personal-care briefing</H>
        {d.briefing.length ? d.briefing.map((b, i) => <p key={i} className="text-[13px] text-ink/90">{b}</p>) : <p className="text-[13px] text-muted">No routines yet. Add a skincare, grooming or wellness routine to get reminders and a daily briefing.</p>}
        <div className="mt-3 space-y-1.5">
          {d.routines.map((r) => (
            <RoutineRow key={r.id} r={r} refresh={refresh} />
          ))}
        </div>
        <button className="hud-btn mt-3 flex items-center gap-1" onClick={() => go('grooming')}>
          <Plus size={12} /> Add a routine
        </button>
      </Card>
      <Card>
        <H>Insights</H>
        {d.insights.length ? d.insights.map((x, i) => <p key={i} className="mb-1.5 text-[12.5px] text-ink/85">{x}</p>) : <p className="text-[12.5px] text-muted">Insights appear as you add routines, products and wardrobe items.</p>}
        <div className="mt-3 text-[11.5px] text-faint">
          On-device analysis: on · Cloud vision: {d.ai.vision ? 'available (asks first)' : 'not configured'} · Hairstyle previews: {d.ai.imageEdit ? 'available (asks first)' : 'not configured'}
        </div>
      </Card>
      <Card>
        <H right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('hair')}>all</button>}>Hairstyle ideas</H>
        <HairIdeas compact />
      </Card>
      <Card>
        <H right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('camera')}>open camera</button>}>Recent photos</H>
        <Thumbs images={d.recentImages.slice(0, 6)} refresh={refresh} />
        {!d.recentImages.length && <p className="text-[12.5px] text-muted">No photos. Camera Analysis guides you through a front and profile capture.</p>}
      </Card>
      <Card>
        <H right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('products')}>manage</button>}>Products</H>
        {d.products.filter((p) => p.inUse).slice(0, 5).map((p) => (
          <div key={p.id} className="text-[12.5px] text-ink/85">
            {p.name} <span className="text-faint">{p.category}</span>
          </div>
        ))}
        {!d.products.length && <p className="text-[12.5px] text-muted">Add products you use to check their ingredients against your sensitivities.</p>}
        <div className="mt-2 text-[11.5px] text-faint">Wardrobe: {d.wardrobeCount} items · {d.outfitCount} outfits · {d.hairstyles.length} saved hairstyles</div>
      </Card>
      <Card className="lg:col-span-3">
        <H>Recent analyses</H>
        {d.analyses.length ? (
          d.analyses.slice(0, 6).map((a) => (
            <div key={a.id} className="mb-1.5 text-[12.5px]">
              <span className="mr-1.5 rounded-sm bg-white/5 px-1 text-[10px] text-faint uppercase">{a.kind} · {a.processing === 'local' ? 'on this Mac' : a.provider}</span>
              <span className="text-ink/85">{a.summary.slice(0, 240)}</span>
            </div>
          ))
        ) : (
          <p className="text-[12.5px] text-muted">None yet.</p>
        )}
      </Card>
    </div>
  )
}

function Thumbs({ images, refresh }: { images: LooksImage[]; refresh: () => void }) {
  const [data, setData] = useState<Record<number, string>>({})
  useEffect(() => {
    for (const im of images) if (!data[im.id]) void call('looks.imageData', im.id).then((b) => setData((x) => ({ ...x, [im.id]: b })), () => undefined)
  }, [images.map((i) => i.id).join()])
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((im) => (
        <div key={im.id} className="group relative h-20 w-20 overflow-hidden rounded-sm border border-white/10">
          {data[im.id] && <img src={`data:image/jpeg;base64,${data[im.id]}`} className="h-full w-full object-cover" alt={im.note || im.kind} />}
          <div className="absolute inset-x-0 bottom-0 bg-black/70 px-1 text-[9.5px] text-muted">{im.kind}{im.kept ? ' · saved' : ''}</div>
          <button className="absolute top-0.5 right-0.5 hidden rounded-sm bg-black/70 p-0.5 text-red-400 group-hover:block" onClick={() => run(call('looks.deleteImage', im.id).then(refresh), 'Photo deleted.')} aria-label="Delete photo">
            <Trash2 size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}

function RoutineRow({ r, refresh }: { r: Routine; refresh: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-sm px-1 py-1 hover:bg-white/5">
      <button className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border ${r.doneToday ? 'border-green-400 bg-green-500/20 text-green-400' : 'border-white/20 text-transparent hover:text-muted'}`} onClick={() => run(call('looks.completeRoutine', r.id, !r.doneToday).then(refresh))} aria-label={r.doneToday ? `Unmark ${r.name}` : `Mark ${r.name} done`}>
        <Check size={12} />
      </button>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-[13px] ${r.doneToday ? 'text-muted line-through' : 'text-ink'}`}>{r.name}</div>
        <div className="truncate text-[11px] text-faint">
          {r.frequency}
          {r.reminder ? ` · ${r.reminder}` : ''}
          {r.streak > 1 ? ` · ${r.streak}-day streak` : ''}
          {r.rate30 !== null ? ` · ${Math.round(r.rate30 * 100)}% in 30 days` : ''}
        </div>
      </div>
    </div>
  )
}

// ================================ FACE ================================

function FaceModule({ d, face, setFace, refresh, go }: { d: LooksDashboard; face: FaceShapeResult | null; setFace: (r: FaceShapeResult) => void; refresh: () => void; go: (m: Mod) => void }) {
  const [busy, setBusy] = useState(false)
  const fronts = d.recentImages.filter((i) => i.kind === 'front')
  const analyse = async (id: number) => {
    setBusy(true)
    try {
      setFace(await call('looks.faceShape', id))
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const upload = async (f?: File) => {
    if (!f) return
    try {
      const im = await call('looks.addImage', await fileToJpeg(f), 'front', { note: 'Front photo (uploaded)' })
      await analyse(im.id)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const e = face?.estimate
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <H>Face-shape estimate</H>
        <p className="text-[12.5px] text-muted">An estimate of a broad styling category (oval, round, square, oblong, heart or diamond) from the outline of your face in a front photo, worked out on this Mac. It’s a guide for hairstyle and eyewear choices — not a measurement, score or judgement.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {fronts.slice(0, 3).map((f) => (
            <button key={f.id} className="hud-btn" onClick={() => void analyse(f.id)} disabled={busy}>
              Use front photo #{f.id}
            </button>
          ))}
          <label className="hud-btn flex cursor-pointer items-center gap-1">
            <Upload size={12} /> Upload a front photo
            <input type="file" accept={ACCEPT} className="hidden" onChange={(ev) => void upload(ev.target.files?.[0])} />
          </label>
          <button className="hud-btn" onClick={() => go('camera')}>
            Take one with the camera
          </button>
        </div>
        {busy && <Loader2 className="mt-3 animate-spin text-accent" size={16} />}
        {face && !face.ok && <p className="mt-3 text-[12.5px] text-amber">{face.problem}</p>}
        {e && (
          <div className="mt-3 text-[13px]">
            <div className="text-[18px] text-accent capitalize">{e.shape}</div>
            <div className="text-[12px] text-muted">
              Estimate · {e.confidence} confidence{e.alternatives.length ? ` · also possible: ${e.alternatives.map((a) => a.shape).join(', ')}` : ''}
            </div>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[12.5px] text-ink/85">
              {e.observations.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
            <details className="mt-2 text-[11.5px] text-faint">
              <summary className="cursor-pointer">Proportions used (relative, shown once, not stored)</summary>
              length ÷ width {e.ratios.lengthToWidth} · jaw ÷ cheekbones {e.ratios.jawToCheek} · brow line ÷ cheekbones {e.ratios.foreheadToCheek}
            </details>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="hud-btn primary" onClick={() => run(call('looks.keepFaceShape', e.shape).then(refresh), 'Kept for future suggestions.')}>
                Use this for suggestions
              </button>
              {d.profile.faceShape && (
                <button className="hud-btn" onClick={() => run(call('looks.keepFaceShape', null).then(refresh), 'Cleared.')}>
                  Forget my face shape
                </button>
              )}
            </div>
          </div>
        )}
        {!e && d.profile.faceShape && <p className="mt-3 text-[12.5px] text-muted">Kept estimate: <span className="text-ink capitalize">{d.profile.faceShape}</span>.</p>}
      </Card>
      <Card>
        <H>
          <span className="flex items-center gap-1">
            <Glasses size={12} /> Eyewear
          </span>
        </H>
        {(e?.shape ?? d.profile.faceShape) ? (
          (() => {
            const ey = EYEWEAR[(e?.shape ?? d.profile.faceShape)!]
            return (
              <div className="text-[13px]">
                <p className="text-ink/90">{ey.frames.join(' · ')}</p>
                <p className="mt-1 text-[12.5px] text-muted">{ey.why}</p>
              </div>
            )
          })()
        ) : (
          <p className="text-[12.5px] text-muted">Get an estimate to see frame suggestions — or browse them all:</p>
        )}
        <div className="mt-3 space-y-1 text-[11.5px] text-faint">
          {Object.entries(EYEWEAR).map(([k, v]) => (
            <div key={k}>
              <span className="text-muted capitalize">{k}:</span> {v.frames.join(', ')}
            </div>
          ))}
        </div>
        {face?.hairstyles && (
          <>
            <H>Hairstyles to consider</H>
            {face.hairstyles.map((h) => (
              <div key={h.key} className="text-[12.5px]">
                <span className="text-ink">{h.name}</span> <span className="text-faint">{h.reasons.join('; ')}</span>
              </div>
            ))}
          </>
        )}
      </Card>
    </div>
  )
}

// ================================ HAIR ================================

function ProfilePicker<K extends keyof LooksProfile>({ k, options, label }: { k: K; options: string[]; label: string }) {
  const [p, setP] = useState<LooksProfile | null>(null)
  const tick = useStore((s) => s.looksTick)
  useEffect(() => void call('looks.dashboard').then((d) => setP(d.profile)), [tick])
  if (!p) return null
  return (
    <label className="text-[12px] text-muted">
      {label}
      <select className="hud-input mt-1 block !py-1 text-[12.5px]" value={(p[k] as string | null) ?? ''} onChange={(e) => run(call('looks.setProfile', { [k]: e.target.value || null } as Partial<LooksProfile>))}>
        <option value="">Not set</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}

function HairIdeas({ compact }: { compact?: boolean }) {
  const [recs, setRecs] = useState<Awaited<ReturnType<typeof call<'looks.recommendations'>>>>([])
  const tick = useStore((s) => s.looksTick)
  useEffect(() => void call('looks.recommendations').then(setRecs, () => undefined), [tick])
  return (
    <div className="space-y-2">
      {recs.slice(0, compact ? 3 : 8).map((h) => (
        <div key={h.key} className={compact ? 'text-[12.5px]' : 'rounded-sm border border-white/10 p-2.5 text-[12.5px]'}>
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-ink">{h.name}</span>
            <span className="text-[10.5px] text-faint">{h.length} · {h.maintenance} maintenance</span>
            {!compact && (
              <button className="ml-auto text-[11px] text-accent hover:underline" onClick={() => run(call('looks.saveHairstyle', { catalogKey: h.key }), 'Saved to your references.')}>
                save
              </button>
            )}
          </div>
          {h.reasons.length > 0 && <div className="text-[11px] text-faint">{h.reasons.join(' · ')}</div>}
          {!compact && (
            <>
              <p className="mt-1 text-muted">{h.description}</p>
              <p className="mt-1">
                <span className="text-faint">Tell your barber: </span>
                <span className="text-ink/90">{h.barber}</span>
              </p>
              <p className="mt-0.5 text-faint">Styling: {h.styling}</p>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

function HairModule({ d, refresh }: { d: LooksDashboard; refresh: () => void }) {
  const cloud = useCloud()
  const [photo, setPhoto] = useState<number | null>(null)
  const [style, setStyle] = useState(HAIRSTYLES[0].key)
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [cmp, setCmp] = useState<{ before: string; after: string; label: string; previewId: number } | null>(null)
  const [refText, setRefText] = useState<string | null>(null)
  const photos = d.recentImages.filter((i) => i.kind === 'front' || i.kind === 'left' || i.kind === 'right')
  const preview = async () => {
    if (!photo) return
    setBusy('preview')
    try {
      const before = await call('looks.imageData', photo)
      // Protect the face: find it on this Mac and mask it so only the hair can change.
      const live = await call('looks.liveCheck', before)
      if (live.faces.length !== 1) throw new Error(live.faces.length ? 'Use a photo with only one face.' : 'No face was found in that photo.')
      const mask = await faceMask(before, live.faces[0].box, { width: live.width, height: live.height })
      const label = custom.trim() || HAIRSTYLES.find((h) => h.key === style)!.name
      const r = await cloud.run('hairstyle-preview', (once) => call('looks.preview', photo, custom.trim() || style, mask, once))
      if (r && 'image' in r) setCmp({ before, after: await call('looks.imageData', r.image.id), label, previewId: r.image.id })
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const uploadRef = async (f?: File) => {
    if (!f) return
    setBusy('ref')
    try {
      const im = await call('looks.addImage', await fileToJpeg(f), 'hairstyle', { note: f.name })
      const name = prompt('Name this hairstyle reference', f.name.replace(/\.[a-z]+$/i, '')) ?? 'Hairstyle reference'
      await call('looks.saveHairstyle', { name, imageId: im.id })
      if (d.ai.vision) {
        const a = await cloud.run('hairstyle-reference', (once) => call('looks.cloudAnalysis', 'hairstyle-reference', im.id, once))
        if (a && 'summary' in a) setRefText(a.summary)
      }
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card>
        <H>Your hair (only what you choose to tell JARVIS)</H>
        <div className="flex flex-wrap gap-3">
          <ProfilePicker k="hairTexture" label="Texture" options={['straight', 'wavy', 'curly', 'coily']} />
          <ProfilePicker k="hairLength" label="Preferred length" options={['short', 'medium', 'long']} />
          <ProfilePicker k="maintenance" label="Maintenance" options={['low', 'medium', 'high']} />
        </div>
        {d.profile.faceShape && <p className="mt-2 text-[11.5px] text-faint">Also using your kept face-shape estimate ({d.profile.faceShape}).</p>}
        <H>Recommended styles</H>
        <HairIdeas />
      </Card>
      <div className="space-y-3">
        <Card>
          <H>Hairstyle preview (simulation)</H>
          <p className="text-[12px] text-muted">Try a style on one of your photos. Your face is masked so only the hair can change. Previews are AI simulations, not predictions of exact results.</p>
          {!d.ai.imageEdit && <p className="mt-2 text-[12px] text-amber">Needs an image-editing service: {d.ai.why ?? 'add an OpenAI API key in Settings → Providers.'}</p>}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-[12px] text-muted">
              Photo
              <select className="hud-input mt-1 block !py-1 text-[12.5px]" value={photo ?? ''} onChange={(e) => setPhoto(Number(e.target.value) || null)}>
                <option value="">Choose…</option>
                {photos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.kind} #{p.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[12px] text-muted">
              Style
              <select className="hud-input mt-1 block !py-1 text-[12.5px]" value={style} onChange={(e) => setStyle(e.target.value)}>
                {HAIRSTYLES.map((h) => (
                  <option key={h.key} value={h.key}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>
            <input className="hud-input min-w-[160px] flex-1 !py-1 text-[12.5px]" placeholder="…or describe one" value={custom} onChange={(e) => setCustom(e.target.value)} />
            <button className="hud-btn primary" disabled={!photo || !d.ai.imageEdit || !!busy} onClick={() => void preview()}>
              {busy === 'preview' ? 'Generating…' : 'Generate preview'}
            </button>
          </div>
          {!photos.length && <p className="mt-2 text-[11.5px] text-faint">Take or upload a front photo in Camera Analysis first.</p>}
          {cmp && (
            <div className="mt-3">
              <div className="grid grid-cols-2 gap-2">
                <figure>
                  <img src={`data:image/jpeg;base64,${cmp.before}`} className="w-full rounded-sm" alt="Original" />
                  <figcaption className="mt-1 text-center text-[11px] text-faint">Original</figcaption>
                </figure>
                <figure>
                  <img src={`data:image/png;base64,${cmp.after}`} className="w-full rounded-sm ring-1 ring-amber/40" alt={`Simulated ${cmp.label}`} />
                  <figcaption className="mt-1 text-center text-[11px] text-amber">Simulation: {cmp.label}</figcaption>
                </figure>
              </div>
              <div className="mt-2 flex gap-2">
                <button className="hud-btn" onClick={() => run(call('looks.saveHairstyle', { name: cmp.label, imageId: cmp.previewId, notes: 'Simulated preview' }).then(refresh), 'Saved.')}>
                  Save this reference
                </button>
                <button className="hud-btn" onClick={() => setCmp(null)}>
                  Close
                </button>
              </div>
            </div>
          )}
        </Card>
        <Card>
          <H
            right={
              <label className="flex cursor-pointer items-center gap-1 text-[11px] text-accent hover:underline">
                <Upload size={11} /> add inspiration photo
                <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => void uploadRef(e.target.files?.[0])} />
              </label>
            }
          >
            Saved hairstyle references
          </H>
          {refText && <p className="mb-2 rounded-sm border border-white/10 p-2 text-[12px] whitespace-pre-wrap text-ink/85">{refText}</p>}
          {d.hairstyles.map((h) => (
            <div key={h.id} className="flex items-center gap-2 py-1 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-ink">{h.name}</span>
              {h.url && (
                <a className="text-[11px] text-accent" href={h.url} target="_blank" rel="noreferrer">
                  link
                </a>
              )}
              <span className="text-[10.5px] text-faint">{h.catalogKey ? 'catalogue' : h.imageId ? 'photo' : 'note'}</span>
              <button className="text-muted hover:text-red-400" onClick={() => run(call('looks.deleteHairstyle', h.id).then(refresh))} aria-label={`Delete ${h.name}`}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {!d.hairstyles.length && <p className="text-[12.5px] text-muted">Save styles from the recommendations, a preview, or an inspiration photo.</p>}
        </Card>
        <Card>
          <H>Haircut terms</H>
          {HAIR_TERMS.map((t) => (
            <p key={t.term} className="mb-1 text-[12px]">
              <span className="text-ink">{t.term}</span> <span className="text-muted">— {t.meaning}</span>
            </p>
          ))}
        </Card>
      </div>
      {cloud.dialog}
    </div>
  )
}

// ================================ SKIN ================================

function IngredientResult({ r }: { r: IngredientReport }) {
  return (
    <div className="mt-2 text-[12.5px]">
      <p className="text-ink/90">{r.placement}</p>
      <p className="text-[11.5px] text-faint">
        {r.ingredients.length} ingredients, {r.recognised} recognised
      </p>
      {r.considerations.map((c, i) => (
        <p key={i} className="mt-1 text-amber">
          {c}
        </p>
      ))}
      <details className="mt-2">
        <summary className="cursor-pointer text-[12px] text-accent">Ingredient by ingredient</summary>
        {r.ingredients.map((x) => (
          <div key={x.position} className="mt-1 text-[12px]">
            <span className="text-ink">{x.position}. {x.name}</span> <span className="text-muted">{x.info ? `— ${x.info.does}${x.info.note ? ` ${x.info.note}` : ''}` : '— not in JARVIS’s reference list'}</span>
          </div>
        ))}
      </details>
      <p className="mt-2 text-[11px] text-faint">General information, not medical advice. For reactions or persistent skin problems, see a pharmacist, doctor or dermatologist.</p>
    </div>
  )
}

function IngredientChecker({ onSave }: { onSave?: (text: string) => void }) {
  const [text, setText] = useState('')
  const [rep, setRep] = useState<IngredientReport | null>(null)
  const [busy, setBusy] = useState(false)
  const fromPhoto = async (f?: File) => {
    if (!f) return
    setBusy(true)
    try {
      const im = await call('looks.addImage', await fileToJpeg(f, 2400), 'label', { note: 'Product label' })
      const r = await call('looks.readLabel', im.id)
      setText(r.text)
      setRep(r.report)
      await call('looks.deleteImage', im.id)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <textarea className="hud-input h-28 w-full text-[12.5px]" placeholder="Paste an ingredient list (INCI), or read it from a label photo…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="hud-btn primary" disabled={text.trim().length < 3} onClick={() => run(call('looks.analyzeText', text).then(setRep))}>
          Analyse ingredients
        </button>
        <label className="hud-btn flex cursor-pointer items-center gap-1">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />} Read a label photo (on this Mac)
          <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => void fromPhoto(e.target.files?.[0])} />
        </label>
        {onSave && rep && (
          <button className="hud-btn" onClick={() => onSave(text)}>
            Save as a product
          </button>
        )}
      </div>
      {rep && <IngredientResult r={rep} />}
    </div>
  )
}

function SkinModule({ d, refresh }: { d: LooksDashboard; refresh: () => void }) {
  const cloud = useCloud()
  const [obs, setObs] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fronts = d.recentImages.filter((i) => i.kind === 'front')
  const observe = async (id: number) => {
    setBusy(true)
    try {
      const r = await cloud.run('skin-observation', (once) => call('looks.cloudAnalysis', 'skin-observation', id, once))
      if (r && 'summary' in r) setObs(r.summary)
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card>
        <H>Skin observation</H>
        <p className="text-[12px] text-muted">Describes general visible characteristics (such as dryness, shine or uneven texture) in a front photo. It never diagnoses or names conditions — for anything persistent, painful or changing, see a pharmacist, doctor or dermatologist.</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <ProfilePicker k="skinType" label="Your skin type (self-described)" options={['dry', 'oily', 'combination', 'normal', 'sensitive']} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {fronts.slice(0, 3).map((f) => (
            <button key={f.id} className="hud-btn" disabled={busy || !d.ai.vision} onClick={() => void observe(f.id)}>
              Observe front photo #{f.id}
            </button>
          ))}
          {!fronts.length && <p className="text-[12px] text-faint">Take a front photo in Camera Analysis first.</p>}
        </div>
        {!d.ai.vision && <p className="mt-2 text-[12px] text-amber">Needs a vision-capable AI provider (Settings → Providers).</p>}
        {busy && <Loader2 className="mt-2 animate-spin text-accent" size={16} />}
        {obs && <p className="mt-3 rounded-sm border border-white/10 p-2.5 text-[12.5px] whitespace-pre-wrap text-ink/90">{obs}</p>}
        <H>Skincare routines</H>
        <RoutinesModule d={d} refresh={refresh} areas={['skin']} title="" compact />
      </Card>
      <Card>
        <H>Ingredient analysis</H>
        <IngredientChecker onSave={(text) => run(call('looks.saveProduct', { name: prompt('Product name') || 'Unnamed product', ingredients: text, category: 'skincare' }).then(refresh), 'Saved to Products.')} />
      </Card>
      {cloud.dialog}
    </div>
  )
}

// ================================ ROUTINES ================================

function RoutinesModule({ d, refresh, areas, title, compact }: { d: LooksDashboard; refresh: () => void; areas: RoutineArea[]; title: string; compact?: boolean }) {
  const mine = d.routines.filter((r) => areas.includes(r.area))
  const templates = ROUTINE_TEMPLATES.filter((t) => areas.includes(t.area) && !d.routines.some((r) => r.name === t.name))
  const [form, setForm] = useState<{ name: string; steps: string; frequency: 'daily' | 'weekly' | 'weekdays'; target: number; reminder: string; area: RoutineArea } | null>(null)
  return (
    <div className={compact ? '' : 'grid gap-3 xl:grid-cols-2'}>
      <div>
        {title && <H>{title}</H>}
        {mine.map((r) => (
          <div key={r.id} className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <RoutineRow r={r} refresh={refresh} />
              {!compact && <div className="pl-8 text-[11.5px] text-faint">{r.steps.join(' → ')}</div>}
            </div>
            <button className="mt-1.5 text-muted hover:text-red-400" title="Archive (history is kept)" onClick={() => confirm(`Archive “${r.name}”? Its history is kept.`) && run(call('looks.archiveRoutine', r.id).then(refresh))} aria-label={`Archive ${r.name}`}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
        {!mine.length && <p className="text-[12.5px] text-muted">No routines here yet.</p>}
        <p className="mt-2 text-[11px] text-faint">Routines are tracked (with reminders) in Performance Intelligence and appear in your daily briefing when due.</p>
      </div>
      <div>
        {!compact && <H>Add a routine</H>}
        <div className="flex flex-wrap gap-1.5">
          {templates.map((t) => (
            <button key={t.key} className="hud-btn !py-0.5 text-[11.5px]" onClick={() => run(call('looks.createRoutine', { template: t.key }).then(refresh), `Added “${t.name}”.`)} title={t.steps.join(' → ')}>
              + {t.name}
            </button>
          ))}
          <button className="hud-btn !py-0.5 text-[11.5px]" onClick={() => setForm({ name: '', steps: '', frequency: 'daily', target: 1, reminder: '', area: areas[0] })}>
            + Custom
          </button>
        </div>
        {form && (
          <div className="mt-3 space-y-2 rounded-sm border border-white/10 p-3 text-[12px]">
            <input className="hud-input w-full" placeholder="Name (e.g. Evening beard care)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <textarea className="hud-input h-20 w-full" placeholder="Steps, one per line" value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} />
            <div className="flex flex-wrap gap-2">
              <select className="hud-input !py-1" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value as RoutineArea })}>
                {(['skin', 'hair', 'grooming', 'oral', 'nails', 'fragrance', 'wellness'] as RoutineArea[]).map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
              <select className="hud-input !py-1" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value as 'daily' | 'weekly' })}>
                <option value="daily">daily</option>
                <option value="weekly">times per week</option>
              </select>
              {form.frequency === 'weekly' && <input type="number" min={1} max={7} className="hud-input w-16 !py-1" value={form.target} onChange={(e) => setForm({ ...form, target: Number(e.target.value) })} />}
              <input type="time" className="hud-input !py-1" value={form.reminder} onChange={(e) => setForm({ ...form, reminder: e.target.value })} aria-label="Reminder time" />
            </div>
            <div className="flex gap-2">
              <button className="hud-btn primary" disabled={!form.name.trim()} onClick={() => run(call('looks.createRoutine', { name: form.name, area: form.area, steps: form.steps.split('\n'), frequency: form.frequency, target: form.target, reminder: form.reminder || null }).then(() => (setForm(null), refresh())), 'Routine created.')}>
                Create
              </button>
              <button className="hud-btn" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ================================ STYLE & WARDROBE ================================

const OCCASIONS = ['everyday', 'work', 'interview', 'date', 'party', 'formal-event', 'gym', 'outdoors'] as const

function StyleModule({ refresh }: { refresh: () => void }) {
  const [items, setItems] = useState<WardrobeView[]>([])
  const [outfits, setOutfits] = useState<Awaited<ReturnType<typeof call<'looks.outfits'>>>>([])
  const [sel, setSel] = useState<number[]>([])
  const [harm, setHarm] = useState<Harmony | null>(null)
  const [occasion, setOccasion] = useState<(typeof OCCASIONS)[number]>('everyday')
  const [ideas, setIdeas] = useState<Awaited<ReturnType<typeof call<'looks.outfitIdeas'>>>>([])
  const [adding, setAdding] = useState<{ data: string; colors: string[]; name: string; category: WardrobeView['category']; formality: WardrobeView['formality']; season: WardrobeView['season']; pattern: WardrobeView['pattern'] } | null>(null)
  const [thumbs, setThumbs] = useState<Record<number, string>>({})
  const tick = useStore((s) => s.looksTick)
  const load = () => {
    void call('looks.wardrobe').then(setItems)
    void call('looks.outfits').then(setOutfits)
  }
  useEffect(load, [tick])
  useEffect(() => {
    for (const it of items) if (it.imageId && !thumbs[it.imageId]) void call('looks.imageData', it.imageId).then((b) => setThumbs((x) => ({ ...x, [it.imageId!]: b })), () => undefined)
  }, [items])
  useEffect(() => {
    if (sel.length >= 2) void call('looks.checkCombination', sel).then((r) => setHarm(r.harmony))
    else setHarm(null)
  }, [sel.join()])
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const pick = async (f?: File) => {
    if (!f) return
    try {
      const data = await fileToJpeg(f, 1200)
      setAdding({ data, colors: await dominantColors(data), name: f.name.replace(/\.[a-z]+$/i, ''), category: 'top', formality: 'casual', season: 'all', pattern: 'solid' })
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const save = async () => {
    if (!adding) return
    try {
      const im = await call('looks.addImage', adding.data, 'wardrobe', { note: adding.name, keep: true })
      await call('looks.addWardrobeItem', { name: adding.name, category: adding.category, colors: adding.colors, formality: adding.formality, season: adding.season, pattern: adding.pattern, imageId: im.id })
      setAdding(null)
      load()
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
      <Card>
        <H
          right={
            <label className="flex cursor-pointer items-center gap-1 text-[11px] text-accent hover:underline">
              <Upload size={11} /> add clothing photo
              <input type="file" accept={ACCEPT} className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
          }
        >
          Digital wardrobe — select items to build an outfit
        </H>
        {adding && (
          <div className="mb-3 flex gap-3 rounded-sm border border-accent/30 p-2.5 text-[12px]">
            <img src={`data:image/jpeg;base64,${adding.data}`} className="h-28 w-28 rounded-sm object-cover" alt="New item" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <input className="hud-input w-full !py-1" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} aria-label="Item name" />
              <div className="flex flex-wrap gap-1.5">
                <select className="hud-input !py-0.5" value={adding.category} onChange={(e) => setAdding({ ...adding, category: e.target.value as WardrobeView['category'] })}>
                  {['top', 'outerwear', 'bottom', 'dress', 'shoes', 'accessory'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="hud-input !py-0.5" value={adding.formality} onChange={(e) => setAdding({ ...adding, formality: e.target.value as WardrobeView['formality'] })}>
                  {['casual', 'smart-casual', 'business', 'formal', 'athletic'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="hud-input !py-0.5" value={adding.season} onChange={(e) => setAdding({ ...adding, season: e.target.value as WardrobeView['season'] })}>
                  {['all', 'warm', 'cold'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="hud-input !py-0.5" value={adding.pattern} onChange={(e) => setAdding({ ...adding, pattern: e.target.value as WardrobeView['pattern'] })}>
                  {['solid', 'striped', 'checked', 'printed', 'other'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                Colours (found on this Mac):
                {adding.colors.map((c, i) => (
                  <input key={i} type="color" value={c} onChange={(e) => setAdding({ ...adding, colors: adding.colors.map((x, j) => (j === i ? e.target.value : x)) })} className="h-5 w-6" aria-label={`Colour ${i + 1}`} />
                ))}
              </div>
              <div className="flex gap-2">
                <button className="hud-btn primary !py-0.5" onClick={() => void save()}>
                  Add to wardrobe
                </button>
                <button className="hud-btn !py-0.5" onClick={() => setAdding(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {items.map((i) => (
            <button key={i.id} onClick={() => setSel((s) => (s.includes(i.id) ? s.filter((x) => x !== i.id) : [...s, i.id]))} className={`group relative overflow-hidden rounded-sm border text-left ${sel.includes(i.id) ? 'border-accent ring-1 ring-accent' : 'border-white/10'}`}>
              {i.imageId && thumbs[i.imageId] ? <img src={`data:image/jpeg;base64,${thumbs[i.imageId]}`} className="aspect-square w-full object-cover" alt={i.name} /> : <div className="aspect-square w-full" style={{ background: i.colors[0] }} />}
              <div className="p-1">
                <div className="truncate text-[11.5px] text-ink">{i.name}</div>
                <div className="flex items-center gap-0.5">
                  {i.colors.map((c) => (
                    <span key={c} className="h-2 w-2 rounded-full" style={{ background: c }} />
                  ))}
                  <span className="ml-1 truncate text-[10px] text-faint">{i.category}</span>
                </div>
              </div>
              <span className="absolute top-0.5 right-0.5 hidden rounded-sm bg-black/70 p-0.5 text-red-400 group-hover:block" onClick={(e) => (e.stopPropagation(), confirm(`Remove “${i.name}” and its photo?`) && run(call('looks.deleteWardrobeItem', i.id).then(load)))} role="button" aria-label={`Remove ${i.name}`}>
                <Trash2 size={11} />
              </span>
            </button>
          ))}
        </div>
        {!items.length && <p className="text-[12.5px] text-muted">Add clothing photos to build your wardrobe. Colours are detected on this Mac; you choose the category.</p>}
      </Card>
      <div className="space-y-3">
        <Card>
          <H>Outfit builder</H>
          {sel.length < 2 ? (
            <p className="text-[12.5px] text-muted">Select two or more items.</p>
          ) : (
            <div className="text-[12.5px]">
              <div className="flex flex-wrap gap-1">
                {sel.map((s) => (
                  <span key={s} className="rounded-sm bg-white/5 px-1.5 py-0.5 text-[11.5px]">
                    {byId.get(s)?.name}
                  </span>
                ))}
              </div>
              {harm && (
                <p className={`mt-2 ${harm.rating === 'clashing' ? 'text-amber' : 'text-ink/90'}`}>
                  <span className="text-accent capitalize">{harm.rating}</span> · {harm.scheme} — {harm.notes.join(' ')}
                </p>
              )}
              <button className="hud-btn mt-2" onClick={() => run(call('looks.saveOutfit', { name: prompt('Outfit name') || 'Outfit', itemIds: sel, occasion }).then(() => (setSel([]), load(), refresh())), 'Outfit saved.')}>
                Save outfit
              </button>
            </div>
          )}
        </Card>
        <Card>
          <H>Outfit ideas from your wardrobe</H>
          <div className="flex gap-2">
            <select className="hud-input !py-1 text-[12.5px]" value={occasion} onChange={(e) => setOccasion(e.target.value as (typeof OCCASIONS)[number])}>
              {OCCASIONS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
            <button className="hud-btn" onClick={() => run(call('looks.outfitIdeas', occasion, 'any').then(setIdeas))}>
              Suggest
            </button>
          </div>
          {ideas.map((o, n) => (
            <button key={n} className="mt-2 block w-full rounded-sm border border-white/10 p-2 text-left text-[12px] hover:border-accent/40" onClick={() => setSel(o.itemIds)}>
              <div className="text-ink">{o.names.join(' + ')}</div>
              <div className="text-faint">{o.why.join(' ')}</div>
            </button>
          ))}
        </Card>
        <Card>
          <H>Saved outfits</H>
          {outfits.map((o) => (
            <div key={o.id} className="flex items-center gap-2 py-1 text-[12.5px]">
              <button className="min-w-0 flex-1 truncate text-left text-ink hover:text-accent" onClick={() => setSel(o.itemIds)}>
                {o.name} <span className="text-faint">· {o.occasion} · {o.itemIds.map((x) => byId.get(x)?.name).filter(Boolean).join(', ')}</span>
              </button>
              <button className="text-muted hover:text-red-400" onClick={() => run(call('looks.deleteOutfit', o.id).then(load))} aria-label={`Delete ${o.name}`}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {!outfits.length && <p className="text-[12.5px] text-muted">None saved yet.</p>}
        </Card>
      </div>
    </div>
  )
}

// ================================ WELLNESS ================================

function WellnessModule({ d, refresh }: { d: LooksDashboard; refresh: () => void }) {
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card>
        <H>Healthy habits</H>
        <RoutinesModule d={d} refresh={refresh} areas={['wellness']} title="" compact />
      </Card>
      <Card>
        <H>Guidance</H>
        {WELLNESS_GUIDE.map((g) => (
          <div key={g.topic} className="mb-2">
            <div className="text-[13px] text-ink">{g.topic}</div>
            {g.points.map((p, i) => (
              <p key={i} className="text-[12px] text-muted">
                {p}
              </p>
            ))}
          </div>
        ))}
        <p className="mt-2 text-[11px] text-faint">JARVIS focuses on sustainable health and wellbeing: no weight-loss targets, restrictive diets, body-fat goals or excessive training. Speak to a doctor before starting something new if you have a health condition.</p>
      </Card>
    </div>
  )
}

// ================================ PRODUCTS ================================

function ProductsModule({ d, refresh }: { d: LooksDashboard; refresh: () => void }) {
  const [edit, setEdit] = useState<Partial<ProductView> | null>(null)
  const [q, setQ] = useState('')
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card>
        <H right={<button className="text-[11px] text-accent hover:underline" onClick={() => setEdit({ name: '', category: 'skincare', ingredients: '', inUse: true })}>+ add product</button>}>Your products</H>
        {d.products.map((p) => (
          <details key={p.id} className="mb-2 rounded-sm border border-white/10 p-2 text-[12.5px]">
            <summary className="flex cursor-pointer items-center gap-2">
              <span className="text-ink">{p.name}</span>
              <span className="text-[11px] text-faint">{[p.brand, p.category].filter(Boolean).join(' · ')}</span>
              {p.inUse && <span className="rounded-sm bg-green-500/15 px-1 text-[10px] text-green-400">in use</span>}
              {!!p.report?.sensitivityMatches.length && <span className="rounded-sm bg-amber/15 px-1 text-[10px] text-amber">sensitivity match</span>}
            </summary>
            {p.report ? <IngredientResult r={p.report} /> : <p className="mt-1 text-muted">No ingredient list saved.</p>}
            <div className="mt-2 flex gap-2">
              <button className="hud-btn !py-0.5" onClick={() => setEdit(p)}>
                Edit
              </button>
              <button className="hud-btn !py-0.5" onClick={() => run(call('looks.deleteProduct', p.id).then(refresh))}>
                Delete
              </button>
            </div>
          </details>
        ))}
        {!d.products.length && <p className="text-[12.5px] text-muted">No products yet.</p>}
        {edit && (
          <div className="mt-3 space-y-1.5 rounded-sm border border-accent/30 p-2.5 text-[12px]">
            <input className="hud-input w-full !py-1" placeholder="Name" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <div className="flex gap-1.5">
              <input className="hud-input flex-1 !py-1" placeholder="Brand" value={edit.brand ?? ''} onChange={(e) => setEdit({ ...edit, brand: e.target.value })} />
              <select className="hud-input !py-1" value={edit.category ?? 'skincare'} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                {['skincare', 'haircare', 'grooming', 'fragrance', 'oral care', 'body', 'clothing'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <textarea className="hud-input h-24 w-full" placeholder="Ingredients (optional)" value={edit.ingredients ?? ''} onChange={(e) => setEdit({ ...edit, ingredients: e.target.value })} />
            <label className="flex items-center gap-1.5 text-muted">
              <input type="checkbox" checked={!!edit.inUse} onChange={(e) => setEdit({ ...edit, inUse: e.target.checked })} /> I use this
            </label>
            <div className="flex gap-2">
              <button className="hud-btn primary !py-0.5" onClick={() => run(call('looks.saveProduct', { id: edit.id, name: edit.name ?? '', brand: edit.brand, category: edit.category, ingredients: edit.ingredients, inUse: edit.inUse, notes: edit.notes, url: edit.url ?? null }).then(() => (setEdit(null), refresh())))}>
                Save
              </button>
              <button className="hud-btn !py-0.5" onClick={() => setEdit(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </Card>
      <div className="space-y-3">
        <Card>
          <H>Research a product</H>
          <p className="text-[12px] text-muted">JARVIS researches objectively with Web Intelligence — ingredients or materials, price range and retailers, independent reviews and who it suits — and cites its sources. It never promises a product will change how you look.</p>
          <div className="mt-2 flex gap-2">
            <input className="hud-input flex-1 !py-1 text-[12.5px]" placeholder="e.g. a fragrance-free moisturiser for dry skin" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="hud-btn primary" disabled={q.trim().length < 3} onClick={() => run(call('looks.researchProduct', q).then((r) => useStore.setState({ centerView: 'web', webFocus: 'operator', webTask: r.taskId })), 'Research started in Web Intelligence.')}>
              Research
            </button>
          </div>
        </Card>
        <Card>
          <H>Check an ingredient list</H>
          <IngredientChecker />
        </Card>
        <Card>
          <H>Sensitivities you want flagged</H>
          <Sensitivities d={d} />
        </Card>
      </div>
    </div>
  )
}

function Sensitivities({ d }: { d: LooksDashboard }) {
  const [v, setV] = useState(d.profile.sensitivities.join(', '))
  return (
    <div className="text-[12px]">
      <input className="hud-input w-full !py-1" placeholder="e.g. fragrance, lanolin, coconut oil" value={v} onChange={(e) => setV(e.target.value)} />
      <button className="hud-btn mt-2 !py-0.5" onClick={() => run(call('looks.setProfile', { sensitivities: v.split(',') }), 'Saved.')}>
        Save
      </button>
      <p className="mt-1 text-[11px] text-faint">Only what you enter here is used; JARVIS never infers allergies.</p>
    </div>
  )
}

// ================================ PROGRESS ================================

function ProgressModule({ d }: { d: LooksDashboard }) {
  const [period, setPeriod] = useState<'week' | 'month'>('week')
  const [rep, setRep] = useState<Awaited<ReturnType<typeof call<'looks.report'>>> | null>(null)
  useEffect(() => void call('looks.report', period).then(setRep), [period, d])
  return (
    <Card>
      <H
        right={
          <div className="flex gap-1">
            {(['week', 'month'] as const).map((p) => (
              <button key={p} className={`rounded-sm px-2 py-0.5 text-[11px] ${period === p ? 'bg-accent-soft text-accent' : 'text-muted'}`} onClick={() => setPeriod(p)}>
                {p === 'week' ? 'Weekly' : 'Monthly'}
              </button>
            ))}
          </div>
        }
      >
        Personal-care progress
      </H>
      {rep?.routines.map((r) => (
        <div key={r.name} className="mb-2">
          <div className="flex text-[12.5px]">
            <span className="text-ink">{r.name}</span>
            <span className="ml-auto text-faint">{r.done} done{r.rate !== null ? ` · ${Math.round(r.rate * 100)}%` : ''}</span>
          </div>
          <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/5">
            <div className="h-full bg-accent" style={{ width: `${Math.round((r.rate ?? 0) * 100)}%` }} />
          </div>
        </div>
      ))}
      <pre className="mt-3 text-[12.5px] whitespace-pre-wrap text-ink/85">{rep?.text}</pre>
      <p className="mt-2 text-[11px] text-faint">Progress is about your habits and preferences — never about appearance, measurements or photo comparisons.</p>
    </Card>
  )
}

// ================================ PRIVACY ================================

function PrivacyModule({ d, refresh }: { d: LooksDashboard; refresh: () => void }) {
  const [images, setImages] = useState<LooksImage[]>([])
  const [prefs, setPrefs] = useState<{ id: number; content: string }[]>([])
  const [newPref, setNewPref] = useState('')
  const load = () => {
    void call('looks.images').then(setImages)
    void call('looks.preferences').then(setPrefs)
  }
  useEffect(load, [d])
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card>
        <H>How your photos are handled</H>
        <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-muted">
          <li>The camera starts only when you press Start; nothing is recorded. Photos are taken only when you press Capture.</li>
          <li>Photos are encrypted on this Mac (key protected by the macOS Keychain) and deleted automatically after the retention below unless you save them.</li>
          <li>Live guidance, face-shape estimates and label reading run on this Mac. Face geometry is never stored, and there is no face recognition or identification.</li>
          <li>Cloud processing (hair/skin descriptions, previews) happens only after you agree, with a cropped, metadata-free copy.</li>
          <li>Photos are never used to train anything and never go into long-term memory.</li>
        </ul>
        <label className="mt-3 block text-[12.5px] text-muted">
          Delete unsaved photos after
          <select className="hud-input ml-2 !py-0.5" value={d.profile.photoRetentionMin} onChange={(e) => run(call('looks.setProfile', { photoRetentionMin: Number(e.target.value) }).then(refresh))}>
            {[15, 60, 360, 1440, 10080].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : m < 1440 ? `${m / 60} hour${m === 60 ? '' : 's'}` : m === 1440 ? '1 day' : '7 days'}
              </option>
            ))}
          </select>
        </label>
        <H right={<button className="text-[11px] text-red-400 hover:underline" onClick={() => confirm('Delete every Looksmaxxing photo and analysis now? This cannot be undone.') && run(call('looks.deleteAllPhotos').then(() => (load(), refresh())), 'All photos deleted.')}>delete all</button>}>Photos</H>
        {images.map((im) => (
          <div key={im.id} className="flex items-center gap-2 py-0.5 text-[12px]">
            <Eye size={11} className="text-faint" />
            <span className="min-w-0 flex-1 truncate text-ink/85">
              #{im.id} {im.kind} {im.note && `· ${im.note}`}
            </span>
            <span className="text-[10.5px] text-faint">{im.kept ? 'saved' : im.expiresAt ? `deletes ${new Date(im.expiresAt).toLocaleString()}` : ''}</span>
            {!im.kept && (
              <button className="text-[11px] text-accent hover:underline" onClick={() => confirm('Save this photo for your personal reference? It stays encrypted on this Mac until you delete it.') && run(call('looks.keepImage', im.id, true).then(load))}>
                save
              </button>
            )}
            <button className="text-muted hover:text-red-400" onClick={() => run(call('looks.deleteImage', im.id).then(() => (load(), refresh())))} aria-label={`Delete photo ${im.id}`}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
        {!images.length && <p className="text-[12.5px] text-muted">No photos are stored.</p>}
      </Card>
      <div className="space-y-3">
        <Card>
          <H>Cloud consents</H>
          {d.consents.filter((c) => c.scope === 'always' && !c.revokedAt).map((c) => (
            <div key={c.id} className="flex items-center gap-2 py-0.5 text-[12px]">
              <span className="min-w-0 flex-1 text-ink/85">
                {c.purpose} → {c.provider}
              </span>
              <button className="text-[11px] text-red-400 hover:underline" onClick={() => run(call('looks.revokeConsent', c.id).then(refresh), 'Revoked.')}>
                revoke
              </button>
            </div>
          ))}
          {!d.consents.some((c) => c.scope === 'always' && !c.revokedAt) && <p className="text-[12.5px] text-muted">No standing consents — JARVIS asks every time.</p>}
          <details className="mt-2 text-[11.5px] text-faint">
            <summary className="cursor-pointer">Consent history</summary>
            {d.consents.map((c) => (
              <div key={c.id}>
                {new Date(c.grantedAt).toLocaleString()} · {c.purpose} · {c.scope} · {c.provider}
                {c.revokedAt ? ` · revoked ${new Date(c.revokedAt).toLocaleString()}` : ''}
              </div>
            ))}
          </details>
        </Card>
        <Card>
          <H>Remembered preferences (long-term memory)</H>
          {prefs.map((p) => (
            <div key={p.id} className="flex items-start gap-2 py-0.5 text-[12.5px]">
              <span className="min-w-0 flex-1 text-ink/85">{p.content}</span>
              <button className="text-muted hover:text-red-400" onClick={() => run(call('looks.forgetPreference', p.id).then(load))} aria-label="Forget this preference">
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {!prefs.length && <p className="text-[12.5px] text-muted">Nothing remembered yet.</p>}
          <div className="mt-2 flex gap-2">
            <input className="hud-input flex-1 !py-1 text-[12.5px]" placeholder="e.g. I prefer fragrance-free products" value={newPref} onChange={(e) => setNewPref(e.target.value)} />
            <button className="hud-btn" disabled={newPref.trim().length < 3} onClick={() => run(call('looks.rememberPreference', newPref).then((m) => (setNewPref(''), toast(m, 'info'), load())))}>
              Remember
            </button>
          </div>
          <p className="mt-1 text-[11px] text-faint">Also editable in Memory. Photos and face data are never stored in memory.</p>
        </Card>
      </div>
    </div>
  )
}
