// Video Creation Centre → AI Studio: prompt, direction and references → a provider that supports it →
// optional prompt enhancement (shown for approval, original kept) → explicit cost confirmation → a real
// background job, tracked here until its output is validated and in the Archive.
import { useEffect, useMemo, useState } from 'react'
import { Film, Image as ImageIcon, Loader2, Plus, Sparkles, X } from 'lucide-react'
import type { MediaItem } from '@shared/archive'
import { screenPrompt, type Aspect, type Capability, type StudioJob } from '@shared/studio'
import { call } from '../lib/rpc'
import { thumbSrc } from '../archive/shared'
import type { ProjectState } from './useProject'
import { takePendingShot } from './Storyboard'
import { act, AssetPicker, CostConfirm, Field, input, modelsFor, Panel, ProviderSelect, useProviders } from './ui'

type Mode = 'text-to-video' | 'image-to-video' | 'text-to-image' | 'video-to-video'
const MODES: { id: Mode; label: string; caps: Capability[]; kind: 'video' | 'image' }[] = [
  { id: 'text-to-video', label: 'Text to video', caps: ['text-to-video'], kind: 'video' },
  { id: 'image-to-video', label: 'Image to video', caps: ['image-to-video'], kind: 'video' },
  { id: 'text-to-image', label: 'Image / storyboard frame', caps: ['text-to-image'], kind: 'image' },
  { id: 'video-to-video', label: 'Video to video', caps: ['video-to-video'], kind: 'video' }
]

export function AIStudio({ ps }: { ps: ProjectState }) {
  const p = ps.project!
  const { list, spend, refresh } = useProviders()
  const [mode, setMode] = useState<Mode>('text-to-video')
  const [prompt, setPrompt] = useState('')
  const [original, setOriginal] = useState<string | null>(null)
  const [negative, setNegative] = useState('')
  const [dir, setDir] = useState({ style: p.continuity.style.visual, camera: '', movement: '', lighting: p.continuity.style.lighting, environment: '' })
  const [chars, setChars] = useState<string[]>([])
  const [refs, setRefs] = useState<number[]>([])
  const [aspect, setAspect] = useState<Aspect>(p.aspect)
  const [pm, setPm] = useState(p.settings.video ?? '')
  const [seconds, setSeconds] = useState(4)
  const [audio, setAudio] = useState(false)
  const [shot, setShot] = useState<{ sceneId: string; shotId: string } | null>(null)
  const [enh, setEnh] = useState<{ prompt: string; negative: string; changes: string[]; missing: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [consent, setConsent] = useState(false)
  const [assets, setAssets] = useState<MediaItem[]>([])
  const m = MODES.find((x) => x.id === mode)!
  const options = useMemo(() => modelsFor(list, m.caps), [list, mode])
  const [provId, modelId] = pm.split(':')
  const sel = options.find((o) => o.p.id === provId && o.m.id === modelId)

  useEffect(() => void call('studio.assets', p.id).then(setAssets, () => undefined), [p.id, ps.jobs.length])
  // A shot handed over from the Storyboard: prefill everything from it.
  useEffect(() => {
    const ps0 = takePendingShot()
    if (!ps0) return
    const sc = p.storyboard.scenes.find((s) => s.id === ps0.sceneId)
    const sh = sc?.shots.find((h) => h.id === ps0.shotId)
    if (!sh) return
    setShot({ sceneId: ps0.sceneId, shotId: ps0.shotId })
    setMode(ps0.kind === 'image' ? 'text-to-image' : sh.referenceIds.length ? 'image-to-video' : 'text-to-video')
    setPrompt(sh.prompt || sh.description)
    setNegative(sh.negativePrompt)
    setDir((d) => ({ ...d, camera: sh.camera, movement: sh.movement, lighting: sh.lighting || d.lighting, environment: sh.environment }))
    setChars(sh.characters)
    setRefs(sh.referenceIds)
    setSeconds(Math.round(sh.sec))
  }, [])
  useEffect(() => {
    if (!sel) {
      const def = mode.includes('image') && mode === 'text-to-image' ? p.settings.image : p.settings.video
      const first = options.find((o) => `${o.p.id}:${o.m.id}` === def && o.p.configured) ?? options.find((o) => o.p.configured && o.p.enabled)
      if (first) setPm(`${first.p.id}:${first.m.id}`)
    }
  }, [options])
  useEffect(() => {
    if (sel?.m.durations && !sel.m.durations.includes(seconds)) setSeconds(sel.m.durations.reduce((a, b) => (Math.abs(b - seconds) < Math.abs(a - seconds) ? b : a)))
  }, [pm])

  const continuity = p.continuity.items.filter((i) => chars.includes(i.id))
  const full = [prompt.trim(), dir.style && `Style: ${dir.style}`, dir.camera && `Camera: ${dir.camera}`, dir.movement && `Movement: ${dir.movement}`, dir.lighting && `Lighting: ${dir.lighting}`, dir.environment && `Setting: ${dir.environment}`, ...continuity.map((c) => `${c.name}: ${c.description}`)].filter(Boolean).join('. ')
  const likeness = screenPrompt(full).likeness || continuity.some((c) => c.kind === 'character' && c.consent !== 'fictional')
  const blocked = screenPrompt(full).block
  const allRefs = [...new Set([...refs, ...continuity.flatMap((c) => c.referenceIds)])].slice(0, 3)
  const needsImage = mode === 'image-to-video' && !allRefs.length
  const unsupported = sel && sel.m.ratios && !sel.m.ratios[aspect]

  const enhance = async () => {
    setBusy(true)
    const r = await act(call('studio.enhance', full, { projectId: p.id, kind: m.kind, shotId: shot?.shotId }))
    setBusy(false)
    if (r) setEnh(r)
  }
  const generate = async () => {
    setConfirm(false)
    if (!sel) return
    const job = await act(
      call('studio.generate', { projectId: p.id, kind: m.kind, provider: sel.p.id, model: sel.m.id, prompt: full, negativePrompt: negative || undefined, seconds: m.kind === 'video' ? seconds : undefined, aspect, referenceIds: mode === 'text-to-video' ? [] : allRefs, sceneId: shot?.sceneId, shotId: shot?.shotId, audio: sel.m.audio ? audio : undefined, confirm: true, consent, originalPrompt: original ?? undefined }),
      'Queued. It runs in the background; you can keep working.'
    )
    if (job) refresh()
  }

  const jobs = ps.jobs.filter((j) => j.kind !== 'render')
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)] gap-3 overflow-hidden p-3">
      <div className="min-h-0 space-y-3 overflow-y-auto pr-1 scroll-thin">
        <div className="flex flex-wrap gap-1.5">
          {MODES.map((x) => {
            const avail = modelsFor(list, x.caps).length > 0
            return (
              <button key={x.id} disabled={!avail} title={avail ? '' : 'No connected provider supports this yet'} onClick={() => setMode(x.id)} className={`arc-chip !cursor-pointer disabled:opacity-40 ${mode === x.id ? 'on' : ''}`}>
                {x.kind === 'image' ? <ImageIcon size={11} /> : <Film size={11} />} {x.label}
              </button>
            )
          })}
          {shot && (
            <span className="arc-chip !text-[11px]">
              Shot from the storyboard
              <button onClick={() => setShot(null)} aria-label="Detach from shot">
                <X size={10} />
              </button>
            </span>
          )}
        </div>
        <Panel
          title="Prompt"
          right={
            <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent disabled:opacity-40" disabled={busy || !prompt.trim()} onClick={() => void enhance()}>
              {busy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} Enhance with JARVIS
            </button>
          }
        >
          <textarea className={`${input} min-h-[110px] !text-[14px]`} value={prompt} placeholder="What should we see? Subject, action, setting…" onChange={(e) => setPrompt(e.target.value)} />
          {original && (
            <div className="mt-1 text-[11px] text-faint">
              Original kept: “{original.slice(0, 140)}{original.length > 140 ? '…' : ''}”{' '}
              <button className="underline decoration-dotted hover:text-accent" onClick={() => (setPrompt(original), setOriginal(null))}>
                restore
              </button>
            </div>
          )}
          <div className="mt-2">
            <Field label="Negative prompt (what to avoid)">
              <input className={input} value={negative} disabled={!!sel && !sel.m.negativePrompt} placeholder={sel && !sel.m.negativePrompt ? `${sel.m.label} does not take a negative prompt` : 'blurry, text, watermark…'} onChange={(e) => setNegative(e.target.value)} />
            </Field>
          </div>
        </Panel>
        {enh && (
          <Panel title="JARVIS’s improved prompt (review before using)">
            <textarea className={`${input} min-h-[90px]`} value={enh.prompt} onChange={(e) => setEnh({ ...enh, prompt: e.target.value })} />
            {enh.changes.length > 0 && <ul className="mt-2 list-disc pl-5 text-[12px] text-muted">{enh.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}
            {enh.missing.length > 0 && (
              <div className="mt-2 text-[12px] text-amber">
                Missing information: <ul className="list-disc pl-5">{enh.missing.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </div>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <button className="hud-btn" onClick={() => setEnh(null)}>
                Keep mine
              </button>
              <button
                className="hud-btn primary"
                onClick={() => {
                  setOriginal(original ?? prompt)
                  setPrompt(enh.prompt)
                  if (enh.negative && !negative) setNegative(enh.negative)
                  setEnh(null)
                }}
              >
                Use improved prompt
              </button>
            </div>
          </Panel>
        )}
        <Panel title="Direction">
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="Visual style">
              <input className={input} value={dir.style} onChange={(e) => setDir({ ...dir, style: e.target.value })} />
            </Field>
            <Field label="Camera angle">
              <input className={input} value={dir.camera} placeholder="low angle, 35mm…" onChange={(e) => setDir({ ...dir, camera: e.target.value })} />
            </Field>
            <Field label="Camera movement">
              <input className={input} value={dir.movement} placeholder="slow push-in, orbit…" onChange={(e) => setDir({ ...dir, movement: e.target.value })} />
            </Field>
            <Field label="Lighting">
              <input className={input} value={dir.lighting} onChange={(e) => setDir({ ...dir, lighting: e.target.value })} />
            </Field>
            <div className="md:col-span-2">
              <Field label="Environment">
                <input className={input} value={dir.environment} onChange={(e) => setDir({ ...dir, environment: e.target.value })} />
              </Field>
            </div>
          </div>
          {p.continuity.items.length > 0 && (
            <div className="mt-2">
              <span className="mb-1 block text-[10.5px] tracking-[0.12em] text-faint uppercase">Characters & references (continuity)</span>
              <div className="flex flex-wrap gap-1">
                {p.continuity.items.map((c) => (
                  <button key={c.id} onClick={() => setChars(chars.includes(c.id) ? chars.filter((x) => x !== c.id) : [...chars, c.id])} className={`arc-chip !cursor-pointer ${chars.includes(c.id) ? 'on' : ''}`}>
                    {c.name}
                    {c.referenceIds.length ? ` · ${c.referenceIds.length} ref` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Panel>
        {mode !== 'text-to-video' && (
          <Panel title={mode === 'image-to-video' ? 'Start image (required)' : 'Reference images (optional, up to 3)'}>
            <AssetPicker items={assets} kinds={['photo']} selected={refs} onToggle={(id) => setRefs(refs.includes(id) ? refs.filter((x) => x !== id) : [...refs, id].slice(-3))} empty="Add images in the Media Library, or generate a storyboard frame first." />
          </Panel>
        )}
        <Panel title="Output">
          <div className="grid gap-2 md:grid-cols-2">
            <div className="md:col-span-2">
              <Field label="Provider and model" hint={sel ? sel.p.verified : options.some((o) => o.p.configured) ? undefined : 'No provider for this is connected: add a key in Settings → Plugins & Integrations.'}>
                <ProviderSelect options={options} value={pm} onChange={setPm} />
              </Field>
            </div>
            <Field label="Aspect ratio" hint={unsupported ? `${sel!.m.label} supports ${Object.keys(sel!.m.ratios!).join(', ')}` : undefined}>
              <select className={input} value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)}>
                {(sel?.m.ratios ? (Object.keys(sel.m.ratios) as Aspect[]) : (['16:9', '9:16', '1:1', '4:5', '21:9'] as Aspect[])).map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </Field>
            {m.kind === 'video' && (
              <Field label="Duration">
                <select className={input} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                  {(sel?.m.durations ?? [4]).map((d) => (
                    <option key={d} value={d}>
                      {d} seconds
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {sel?.m.audio && (
              <label className="flex items-center gap-2 text-[12.5px] text-muted">
                <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} /> Generate audio with the video (costs more)
              </label>
            )}
            <div className="text-[11.5px] text-faint md:col-span-2">Resolution and frame rate are set by the provider’s model; the editor conforms clips to the project ({p.resolution}, {p.fps} fps) when rendering.</div>
          </div>
          {blocked && <div className="mt-2 text-[12px] text-crimson">{blocked}</div>}
          <div className="mt-3 flex items-center justify-end gap-2">
            {needsImage && <span className="text-[12px] text-amber">Choose a start image.</span>}
            <button className="hud-btn primary flex items-center gap-1.5" disabled={!sel || !prompt.trim() || !!blocked || needsImage || !!unsupported || !sel.p.configured} onClick={() => setConfirm(true)}>
              <Sparkles size={12} /> Generate…
            </button>
          </div>
        </Panel>
      </div>

      <div className="min-h-0 overflow-y-auto scroll-thin">
        <Panel title="Generation jobs" right={<span className="text-[11px] text-faint">{jobs.filter((j) => ['queued', 'submitting', 'running', 'downloading'].includes(j.status)).length} running</span>}>
          {!jobs.length && <div className="text-[12px] text-faint">Nothing generated for this project yet. Jobs keep running in the background (and resume after a restart).</div>}
          <div className="space-y-2">
            {jobs.map((j) => (
              <JobCard key={j.id} j={j} projectId={p.id} />
            ))}
          </div>
        </Panel>
      </div>
      {confirm && sel && <CostConfirm provider={sel.p} model={sel.m} what={m.kind === 'video' ? 'video' : 'image'} seconds={m.kind === 'video' ? seconds : undefined} spend={spend} consent={{ needed: likeness, value: consent, set: setConsent }} onClose={() => setConfirm(false)} onConfirm={() => void generate()} />}
    </div>
  )
}

function JobCard({ j, projectId }: { j: StudioJob; projectId: number }) {
  const running = ['queued', 'submitting', 'running', 'downloading'].includes(j.status)
  return (
    <div className="rounded-[2px] border border-white/6 bg-black/20 p-2">
      <div className="flex items-center gap-2 text-[12px]">
        {running ? <Loader2 size={11} className="animate-spin text-accent" /> : <span className={`h-1.5 w-1.5 rounded-full ${j.status === 'succeeded' ? 'bg-ok' : j.status === 'failed' ? 'bg-crimson' : 'bg-white/30'}`} />}
        <span className="flex-1 truncate text-ink/90">
          {j.kind} · {j.provider} {j.model}
        </span>
        <span className="text-[11px] text-faint">{j.status.replace('_', ' ')}</span>
        {j.estimateUsd ? <span className="data text-[11px] text-faint">${j.estimateUsd.toFixed(2)}</span> : null}
        {running && (
          <button className="text-faint hover:text-crimson" aria-label="Cancel" title="Cancel (also cancels at the provider when it can)" onClick={() => void act(call('studio.cancelJob', j.id), 'Cancelled.')}>
            <X size={12} />
          </button>
        )}
      </div>
      <div className="mt-1 line-clamp-2 text-[11.5px] text-muted">{String(j.request.prompt ?? '')}</div>
      {running && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full bg-[var(--accent)] ${j.progress === null ? 'w-1/3 animate-pulse' : ''}`} style={j.progress !== null ? { width: `${Math.max(3, Math.round(j.progress * 100))}%` } : undefined} />
        </div>
      )}
      {j.status === 'failed' && <div className="mt-1 text-[11.5px] text-crimson">{j.error}</div>}
      {j.outputIds.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {j.outputIds.map((id) => (
            <div key={id} className="group relative">
              <img src={thumbSrc({ id, hash: '' })} alt="" className="h-14 w-24 rounded-[2px] object-cover" />
              <button className="absolute inset-0 flex items-center justify-center bg-black/60 text-[11px] text-ink opacity-0 transition group-hover:opacity-100" onClick={() => void act(call('studio.append', projectId, [id]), 'Added to the end of the timeline.')}>
                <Plus size={12} /> Timeline
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
