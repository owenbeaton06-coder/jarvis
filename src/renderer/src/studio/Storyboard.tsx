// Video Creation Centre → Storyboard Studio: Concept → Script → Storyboard → Continuity, each drafted
// by the Creative Director on request and fully editable, with the matching approval gate.
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, ImagePlus, Loader2, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react'
import type { MediaItem } from '@shared/archive'
import { newScene, newShot, storyboardSec, uid, type ContinuityItem, type Decision, type Project, type Scene, type ScriptBlock, type Shot, type StageId } from '@shared/studio'
import { call } from '../lib/rpc'
import { toast } from '../state/store'
import { thumbSrc } from '../archive/shared'
import type { ProjectState } from './useProject'
import { act, AssetPicker, Field, input, Modal, Panel } from './ui'

type Tab = 'concept' | 'script' | 'storyboard' | 'continuity'
const BLOCK_TYPES: ScriptBlock['type'][] = ['heading', 'action', 'dialogue', 'narration', 'sound', 'music', 'note']

/** Shot handed to the AI Studio when the user clicks Generate on a shot. */
let pendingShot: { sceneId: string; shotId: string; kind: 'video' | 'image' } | null = null
export function takePendingShot() {
  const s = pendingShot
  pendingShot = null
  return s
}

export function StoryboardStudio({ ps, gates, onStage, onGenerate }: { ps: ProjectState; gates: Record<StageId, Decision | null> | null; onStage: (s: StageId) => void; onGenerate: () => void }) {
  const p = ps.project!
  const [tab, setTab] = useState<Tab>(() => (p.storyboard.scenes.length ? 'storyboard' : p.script.blocks.length ? 'script' : 'concept'))
  const [busy, setBusy] = useState<string | null>(null)
  const draft = async (what: 'develop' | 'script' | 'storyboard', f: () => Promise<unknown>) => {
    await ps.flush()
    setBusy(what)
    const r = await act(f())
    setBusy(null)
    if (r) await ps.reload()
    return r
  }
  const gate = (s: StageId) => gates?.[s]
  const approved = (s: StageId) => gate(s) === 'approved' || gate(s) === 'skipped'

  const tabBtn = (id: Tab, label: string, n?: number) => (
    <button onClick={() => setTab(id)} data-active={tab === id} className="arc-chip !cursor-pointer data-[active=true]:!border-[rgba(var(--accent-rgb),0.85)] data-[active=true]:!bg-[rgba(var(--accent-rgb),0.2)]">
      {label}
      {n !== undefined && <span className="text-faint">{n}</span>}
    </button>
  )
  const GateBar = ({ stage, label, children }: { stage: StageId; label: string; children?: ReactNode }) => (
    <div className="flex flex-wrap items-center gap-2 rounded-sm border border-white/8 bg-black/20 px-3 py-2 text-[12.5px]">
      <span className="text-muted">{label}:</span>
      <span className={approved(stage) ? 'text-ok' : gate(stage) === 'rejected' ? 'text-crimson' : gate(stage) === 'changes' ? 'text-amber' : 'text-faint'}>{gate(stage) ?? 'waiting for your approval'}</span>
      <div className="ml-auto flex gap-2">
        {children}
        <button className="hud-btn primary !text-[11px]" onClick={() => onStage(stage)}>
          Review & decide
        </button>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-white/6 px-4 py-2">
        {tabBtn('concept', 'Concept')}
        {tabBtn('script', 'Script', p.script.blocks.length)}
        {tabBtn('storyboard', 'Storyboard', p.storyboard.scenes.length)}
        {tabBtn('continuity', 'Continuity', p.continuity.items.length)}
        {busy && (
          <span className="ml-auto flex items-center gap-1.5 text-[12px] text-accent">
            <Loader2 size={12} className="animate-spin" /> The Creative Director is working…
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {tab === 'concept' && <ConceptTab ps={ps} busy={!!busy} develop={(idea) => draft('develop', () => call('studio.develop', p.id, idea))} GateBar={GateBar} />}
        {tab === 'script' && (
          <ScriptTab
            ps={ps}
            busy={!!busy}
            canDraft={approved('concept')}
            write={() => draft('script', () => call('studio.writeScript', p.id))}
            GateBar={GateBar}
          />
        )}
        {tab === 'storyboard' && (
          <BoardTab
            ps={ps}
            busy={!!busy}
            canDraft={approved('plan')}
            build={() => draft('storyboard', () => call('studio.buildStoryboard', p.id))}
            GateBar={GateBar}
            onGenerate={(sceneId, shotId, kind) => {
              if (!approved('storyboard')) return toast('Approve the storyboard first (Storyboard stage).', 'error')
              pendingShot = { sceneId, shotId, kind }
              onGenerate()
            }}
          />
        )}
        {tab === 'continuity' && <ContinuityTab ps={ps} />}
      </div>
    </div>
  )
}

type GateBarT = (p: { stage: StageId; label: string; children?: ReactNode }) => ReactNode

function ConceptTab({ ps, busy, develop, GateBar }: { ps: ProjectState; busy: boolean; develop: (idea: string) => Promise<unknown>; GateBar: GateBarT }) {
  const p = ps.project!
  const c = p.concept
  const set = (patch: Partial<Project['concept']>) => ps.update((x) => ({ concept: { ...x.concept, ...patch } }))
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <Panel title="Idea">
        <textarea className={`${input} min-h-[90px]`} value={c.idea} placeholder="Describe what you want to make…" onChange={(e) => set({ idea: e.target.value })} />
        <div className="mt-2 flex justify-end">
          <button className="hud-btn primary flex items-center gap-1.5" disabled={busy || !c.idea.trim()} onClick={() => void develop(c.idea)}>
            <Sparkles size={12} /> {c.logline ? 'Redevelop concept' : 'Develop with JARVIS'}
          </button>
        </div>
      </Panel>
      <Panel title="Concept">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label="Logline">
              <input className={input} value={c.logline} onChange={(e) => set({ logline: e.target.value })} />
            </Field>
          </div>
          <Field label="Audience">
            <input className={input} value={c.audience} onChange={(e) => set({ audience: e.target.value })} />
          </Field>
          <Field label="Tone">
            <input className={input} value={c.tone} onChange={(e) => set({ tone: e.target.value })} />
          </Field>
          <Field label="Format">
            <input className={input} value={c.format} onChange={(e) => set({ format: e.target.value })} />
          </Field>
          <Field label="Target length (seconds)">
            <input className={input} type="number" min={5} max={3600} value={c.targetSec} onChange={(e) => set({ targetSec: Number(e.target.value) || 60 })} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Notes and open questions">
              <textarea className={`${input} min-h-[70px]`} value={c.notes} onChange={(e) => set({ notes: e.target.value })} />
            </Field>
          </div>
        </div>
      </Panel>
      <GateBar stage="concept" label="Concept approval" />
    </div>
  )
}

function ScriptTab({ ps, busy, canDraft, write, GateBar }: { ps: ProjectState; busy: boolean; canDraft: boolean; write: () => Promise<unknown>; GateBar: GateBarT }) {
  const p = ps.project!
  const blocks = p.script.blocks
  const setBlocks = (b: ScriptBlock[]) => ps.update((x) => ({ script: { ...x.script, blocks: b, updatedAt: new Date().toISOString() } }))
  const total = blocks.reduce((t, b) => t + (b.sec ?? 0), 0)
  const move = (i: number, d: number) => {
    const b = [...blocks]
    const [x] = b.splice(i, 1)
    b.splice(Math.max(0, Math.min(b.length, i + d)), 0, x)
    setBlocks(b)
  }
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} max-w-md !text-[15px]`} value={p.script.title} aria-label="Script title" onChange={(e) => ps.update((x) => ({ script: { ...x.script, title: e.target.value } }))} />
        <span className="text-[12px] text-faint">~{Math.round(total)}s estimated</span>
        <button className="hud-btn ml-auto flex items-center gap-1.5" disabled={busy || !canDraft} title={canDraft ? '' : 'Approve the concept first'} onClick={() => blocks.length && !window.confirm('Replace the current script with a new draft? (You can undo.)') ? undefined : void write()}>
          <Sparkles size={12} /> {blocks.length ? 'Rewrite with JARVIS' : 'Write script with JARVIS'}
        </button>
      </div>
      {!canDraft && !blocks.length && <div className="text-[12.5px] text-muted">Approve the concept first, or write the script yourself below.</div>}
      <div className="rounded-sm border border-white/8 bg-[rgba(4,9,14,0.6)] p-3 font-mono">
        {blocks.map((b, i) => (
          <div key={b.id} className="group flex items-start gap-2 py-1">
            <select value={b.type} aria-label="Block type" onChange={(e) => setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, type: e.target.value as ScriptBlock['type'] } : x)))} className="w-[96px] shrink-0 bg-transparent text-[10.5px] tracking-[0.1em] text-faint uppercase outline-none">
              {BLOCK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div className="min-w-0 flex-1">
              {b.type === 'dialogue' && <input className="mb-0.5 w-40 bg-transparent text-center text-[12px] text-accent uppercase outline-none" placeholder="CHARACTER" value={b.character ?? ''} onChange={(e) => setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, character: e.target.value } : x)))} />}
              <textarea
                rows={Math.max(1, Math.ceil(b.text.length / 80))}
                className={`w-full resize-none bg-transparent text-[13px] outline-none ${b.type === 'heading' ? 'font-bold text-ink uppercase' : b.type === 'dialogue' ? 'px-10 text-ink' : b.type === 'narration' ? 'text-ink italic' : b.type === 'note' ? 'text-faint' : 'text-ink/85'}`}
                value={b.text}
                onChange={(e) => setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, text: e.target.value } : x)))}
              />
            </div>
            <input className="w-12 bg-transparent text-right text-[11px] text-faint outline-none" type="number" min={0} step={0.5} value={b.sec ?? ''} placeholder="sec" aria-label="Seconds" onChange={(e) => setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, sec: e.target.value ? Number(e.target.value) : undefined } : x)))} />
            <div className="flex shrink-0 gap-0.5 opacity-0 transition group-hover:opacity-100">
              <button className="text-faint hover:text-accent" onClick={() => move(i, -1)} aria-label="Move up">
                <ArrowUp size={12} />
              </button>
              <button className="text-faint hover:text-accent" onClick={() => move(i, 1)} aria-label="Move down">
                <ArrowDown size={12} />
              </button>
              <button className="text-faint hover:text-crimson" onClick={() => setBlocks(blocks.filter((x) => x.id !== b.id))} aria-label="Delete block">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
        <div className="mt-2 flex flex-wrap gap-1 font-sans">
          {BLOCK_TYPES.map((t) => (
            <button key={t} className="arc-chip suggest !cursor-pointer" onClick={() => setBlocks([...blocks, { id: uid('b'), type: t, text: '' }])}>
              + {t}
            </button>
          ))}
        </div>
      </div>
      <GateBar stage="plan" label="Production plan approval" />
    </div>
  )
}

function BoardTab({ ps, busy, canDraft, build, GateBar, onGenerate }: { ps: ProjectState; busy: boolean; canDraft: boolean; build: () => Promise<unknown>; GateBar: GateBarT; onGenerate: (sceneId: string, shotId: string, kind: 'video' | 'image') => void }) {
  const p = ps.project!
  const scenes = p.storyboard.scenes
  const setScenes = (s: Scene[]) => ps.update((x) => ({ storyboard: { scenes: s, updatedAt: new Date().toISOString() } }))
  const setScene = (id: string, patch: Partial<Scene>) => setScenes(scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const setShot = (sid: string, hid: string, patch: Partial<Shot>) => setScenes(scenes.map((s) => (s.id === sid ? { ...s, shots: s.shots.map((h) => (h.id === hid ? { ...h, ...patch } : h)) } : s)))
  const [drag, setDrag] = useState<string | null>(null)
  const move = (from: number, to: number) => {
    const s = [...scenes]
    const [x] = s.splice(from, 1)
    s.splice(Math.max(0, Math.min(s.length, to)), 0, x)
    setScenes(s)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] text-muted">
          {scenes.length} scene{scenes.length === 1 ? '' : 's'} · {scenes.reduce((t, s) => t + s.shots.length, 0)} shots · ~{Math.round(storyboardSec(p.storyboard))}s
        </span>
        <div className="ml-auto flex gap-2">
          <button className="hud-btn flex items-center gap-1.5" onClick={() => setScenes([...scenes, newScene({ name: `Scene ${scenes.length + 1}` })])}>
            <Plus size={12} /> Scene
          </button>
          <button className="hud-btn primary flex items-center gap-1.5" disabled={busy || !canDraft} title={canDraft ? '' : 'Approve the production plan (script) first'} onClick={() => (scenes.length && !window.confirm('Replace the storyboard with a new draft? (You can undo.)') ? undefined : void build())}>
            <Sparkles size={12} /> {scenes.length ? 'Rebuild with JARVIS' : 'Build storyboard with JARVIS'}
          </button>
        </div>
      </div>
      {!scenes.length && <div className="rounded-sm border border-dashed border-white/12 p-8 text-center text-[13px] text-muted">{canDraft ? 'Build the storyboard from your script, or add scenes yourself.' : 'Approve the production plan (script) first, or add scenes yourself.'}</div>}
      {scenes.map((s, i) => (
        <div
          key={s.id}
          draggable
          onDragStart={() => setDrag(s.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (drag && drag !== s.id) move(scenes.findIndex((x) => x.id === drag), i)
            setDrag(null)
          }}
          className={`rounded-[3px] border bg-[rgba(6,12,19,0.72)] ${drag === s.id ? 'border-accent/60 opacity-60' : 'border-white/[0.07]'}`}
        >
          <div className="flex items-start gap-3 border-b border-white/6 p-3">
            <div className="flex h-[68px] w-[120px] shrink-0 cursor-grab items-center justify-center overflow-hidden rounded-[2px] bg-black/50" title="Drag to reorder">
              {s.thumbId ? <img src={thumbSrc({ id: s.thumbId, hash: '' })} alt="" className="h-full w-full object-cover" /> : <span className="font-display text-[20px] text-faint">{i + 1}</span>}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="data text-[11px] text-faint">SCENE {i + 1}</span>
                <input className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none" value={s.name} aria-label="Scene name" onChange={(e) => setScene(s.id, { name: e.target.value })} />
                <span className="text-[11px] text-faint">{s.shots.reduce((t, h) => t + h.sec, 0)}s</span>
                <span className={`text-[10.5px] ${s.approved ? 'text-ok' : 'text-faint'}`}>{s.approved ? 'approved' : 'draft'}</span>
              </div>
              <textarea className="w-full resize-none bg-transparent text-[12.5px] text-muted outline-none" rows={2} placeholder="Description" value={s.description} onChange={(e) => setScene(s.id, { description: e.target.value })} />
              <div className="grid gap-1.5 text-[11.5px] md:grid-cols-2">
                <Mini label="Narration" value={s.narration} onChange={(v) => setScene(s.id, { narration: v })} />
                <Mini label="Dialogue" value={s.dialogue} onChange={(v) => setScene(s.id, { dialogue: v })} />
                <Mini label="Sound effects" value={s.sfx} onChange={(v) => setScene(s.id, { sfx: v })} />
                <Mini label="Music" value={s.music} onChange={(v) => setScene(s.id, { music: v })} />
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-1">
              <button className="text-faint hover:text-accent" onClick={() => move(i, i - 1)} aria-label="Move scene up" title="Move up">
                <ArrowUp size={13} />
              </button>
              <button className="text-faint hover:text-accent" onClick={() => move(i, i + 1)} aria-label="Move scene down" title="Move down">
                <ArrowDown size={13} />
              </button>
              <button className="text-faint hover:text-accent" title="Duplicate scene" aria-label="Duplicate scene" onClick={() => setScenes([...scenes.slice(0, i + 1), { ...structuredClone(s), id: uid('sc'), name: `${s.name} (copy)`, approved: false, shots: s.shots.map((h) => ({ ...h, id: uid('s'), mediaIds: [], status: 'none' as const })) }, ...scenes.slice(i + 1)])}>
                <Copy size={13} />
              </button>
              <button className="text-faint hover:text-crimson" title="Delete scene" aria-label="Delete scene" onClick={() => setScenes(scenes.filter((x) => x.id !== s.id))}>
                <Trash2 size={13} />
              </button>
            </div>
          </div>
          <div className="space-y-1.5 p-3">
            {s.shots.map((h, j) => (
              <ShotRow key={h.id} n={`${i + 1}.${j + 1}`} shot={h} continuity={p.continuity.items} onChange={(patch) => setShot(s.id, h.id, patch)} onDelete={() => setScene(s.id, { shots: s.shots.filter((x) => x.id !== h.id) })} onGenerate={(k) => onGenerate(s.id, h.id, k)} />
            ))}
            <button className="arc-chip suggest !cursor-pointer" onClick={() => setScene(s.id, { shots: [...s.shots, newShot()] })}>
              + shot
            </button>
          </div>
        </div>
      ))}
      <GateBar stage="storyboard" label="Storyboard approval" />
    </div>
  )
}

function Mini({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex gap-1.5">
      <span className="w-[86px] shrink-0 text-faint">{label}</span>
      <input className="min-w-0 flex-1 border-b border-white/8 bg-transparent text-ink/85 outline-none focus:border-[rgba(var(--accent-rgb),0.6)]" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function ShotRow({ n, shot, continuity, onChange, onDelete, onGenerate }: { n: string; shot: Shot; continuity: ContinuityItem[]; onChange: (p: Partial<Shot>) => void; onDelete: () => void; onGenerate: (k: 'video' | 'image') => void }) {
  const [open, setOpen] = useState(false)
  const chars = continuity.filter((c) => c.kind === 'character')
  return (
    <div className="rounded-[2px] border border-white/6 bg-black/20">
      <div className="flex items-center gap-2 px-2 py-1.5">
        <span className="data w-9 text-[11px] text-faint">{n}</span>
        {shot.mediaIds.length > 0 && <img src={thumbSrc({ id: shot.mediaIds[shot.mediaIds.length - 1], hash: '' })} alt="" className="h-8 w-14 rounded-[2px] object-cover" />}
        <input className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none" placeholder="What we see" value={shot.description} onChange={(e) => onChange({ description: e.target.value })} />
        <span className={`text-[10.5px] ${shot.status === 'ready' ? 'text-ok' : shot.status === 'failed' ? 'text-crimson' : shot.status === 'none' ? 'text-faint' : 'text-accent'}`}>{shot.status === 'none' ? '' : shot.status}</span>
        <input className="w-10 bg-transparent text-right text-[11.5px] text-muted outline-none" type="number" min={1} max={20} value={shot.sec} aria-label="Seconds" onChange={(e) => onChange({ sec: Number(e.target.value) || 1 })} />
        <span className="text-[11px] text-faint">s</span>
        <button className="text-faint hover:text-accent" title="Generate a reference image" aria-label="Generate image" onClick={() => onGenerate('image')}>
          <ImagePlus size={13} />
        </button>
        <button className="text-faint hover:text-accent" title="Generate footage" aria-label="Generate footage" onClick={() => onGenerate('video')}>
          <Wand2 size={13} />
        </button>
        <button className="text-[11px] text-muted hover:text-accent" onClick={() => setOpen((x) => !x)}>
          {open ? 'Less' : 'More'}
        </button>
        <button className="text-faint hover:text-crimson" onClick={onDelete} aria-label="Delete shot">
          <Trash2 size={12} />
        </button>
      </div>
      {open && (
        <div className="grid gap-2 border-t border-white/6 p-2 md:grid-cols-2">
          <Field label="Camera angle">
            <input className={input} value={shot.camera} onChange={(e) => onChange({ camera: e.target.value })} />
          </Field>
          <Field label="Camera movement">
            <input className={input} value={shot.movement} onChange={(e) => onChange({ movement: e.target.value })} />
          </Field>
          <Field label="Lighting">
            <input className={input} value={shot.lighting} onChange={(e) => onChange({ lighting: e.target.value })} />
          </Field>
          <Field label="Environment">
            <input className={input} value={shot.environment} onChange={(e) => onChange({ environment: e.target.value })} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Generation prompt">
              <textarea className={`${input} min-h-[56px]`} value={shot.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
            </Field>
          </div>
          <Field label="Negative prompt">
            <input className={input} value={shot.negativePrompt} onChange={(e) => onChange({ negativePrompt: e.target.value })} />
          </Field>
          <Field label="Characters">
            <div className="flex flex-wrap gap-1">
              {chars.map((c) => (
                <button key={c.id} onClick={() => onChange({ characters: shot.characters.includes(c.id) ? shot.characters.filter((x) => x !== c.id) : [...shot.characters, c.id] })} className={`arc-chip !cursor-pointer ${shot.characters.includes(c.id) ? 'on' : ''}`}>
                  {c.name}
                </button>
              ))}
              {!chars.length && <span className="text-[11.5px] text-faint">Add characters in Continuity</span>}
            </div>
          </Field>
        </div>
      )}
    </div>
  )
}

function ContinuityTab({ ps }: { ps: ProjectState }) {
  const p = ps.project!
  const c = p.continuity
  const [assets, setAssets] = useState<MediaItem[]>([])
  const [picking, setPicking] = useState<string | null>(null)
  useEffect(() => void call('studio.assets', p.id).then(setAssets, () => undefined), [p.id])
  const setItems = (items: ContinuityItem[]) => ps.update((x) => ({ continuity: { ...x.continuity, items } }))
  const setItem = (id: string, patch: Partial<ContinuityItem>) => setItems(c.items.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  const style = (k: keyof Project['continuity']['style'], v: string) => ps.update((x) => ({ continuity: { ...x.continuity, style: { ...x.continuity.style, [k]: v } } }))
  const pickingItem = c.items.find((i) => i.id === picking)
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <Panel title="Visual style (applied to every generation prompt)">
        <div className="grid gap-2 md:grid-cols-2">
          {(['visual', 'palette', 'lighting', 'camera', 'grade'] as const).map((k) => (
            <Field key={k} label={k === 'visual' ? 'Visual style' : k === 'grade' ? 'Colour grade' : k}>
              <input className={input} value={c.style[k]} onChange={(e) => style(k, e.target.value)} />
            </Field>
          ))}
        </div>
      </Panel>
      <Panel
        title="Characters, environments and props"
        right={
          <div className="flex gap-1">
            {(['character', 'environment', 'prop'] as const).map((k) => (
              <button key={k} className="arc-chip suggest !cursor-pointer" onClick={() => setItems([...c.items, { id: uid('ci'), kind: k, name: `New ${k}`, description: '', referenceIds: [], consent: 'fictional' }])}>
                + {k}
              </button>
            ))}
          </div>
        }
      >
        <p className="mb-2 text-[11.5px] text-faint">Descriptions and approved reference images are reused in later prompts to keep things consistent. Consistency depends on the provider: Runway uses reference images; most text-to-video models can only follow the description.</p>
        {!c.items.length && <div className="text-[12px] text-faint">Nothing tracked yet. The storyboard draft fills this in.</div>}
        <div className="space-y-2">
          {c.items.map((i) => (
            <div key={i.id} className="rounded-[2px] border border-white/6 bg-black/20 p-2">
              <div className="flex items-center gap-2">
                <span className="text-[10px] tracking-[0.12em] text-faint uppercase">{i.kind}</span>
                <input className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none" value={i.name} onChange={(e) => setItem(i.id, { name: e.target.value })} />
                {i.kind === 'character' && (
                  <select className="hud-input !w-auto !py-0.5 !text-[11.5px]" value={i.consent} onChange={(e) => setItem(i.id, { consent: e.target.value as ContinuityItem['consent'] })} aria-label="Who this is">
                    <option value="fictional">Fictional character</option>
                    <option value="consented">Real person — I have consent</option>
                    <option value="unconfirmed">Real person — consent not confirmed</option>
                  </select>
                )}
                <button className="text-faint hover:text-crimson" onClick={() => setItems(c.items.filter((x) => x.id !== i.id))} aria-label="Remove">
                  <Trash2 size={12} />
                </button>
              </div>
              <textarea className="mt-1 w-full resize-none bg-transparent text-[12.5px] text-muted outline-none" rows={2} placeholder="Appearance, clothing, look…" value={i.description} onChange={(e) => setItem(i.id, { description: e.target.value })} />
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {i.referenceIds.map((r) => (
                  <img key={r} src={thumbSrc({ id: r, hash: '' })} alt="" className="h-10 w-16 rounded-[2px] object-cover" />
                ))}
                <button className="arc-chip suggest !cursor-pointer" onClick={() => setPicking(i.id)}>
                  {i.referenceIds.length ? 'Change references' : '+ reference images'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>
      {pickingItem && (
        <Modal title={`References for ${pickingItem.name}`} onClose={() => setPicking(null)} wide>
          <AssetPicker items={assets} kinds={['photo']} selected={pickingItem.referenceIds} onToggle={(id) => setItem(pickingItem.id, { referenceIds: pickingItem.referenceIds.includes(id) ? pickingItem.referenceIds.filter((x) => x !== id) : [...pickingItem.referenceIds, id].slice(-3) })} empty="Add images to the project in the Media Library first (or generate storyboard images)." />
          <p className="mt-2 text-[11.5px] text-faint">Up to 3 images. Only use photos of real people with their consent.</p>
          <div className="mt-3 flex justify-end">
            <button className="hud-btn primary" onClick={() => setPicking(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
