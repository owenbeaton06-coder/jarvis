// Video Creation Centre → Overview: new project, recent projects, continue editing, generation and
// render queues, recently generated media, storage, providers and production activity.
import { useEffect, useState } from 'react'
import { Clapperboard, Film, Loader2, Plus, Sparkles, X } from 'lucide-react'
import { formatBytes, type MediaItem } from '@shared/archive'
import { ASPECTS, CATEGORIES, CATEGORY_LABEL, RESOLUTIONS, STATUS_LABEL, type Aspect, type Project, type ProjectSummary, type Resolution, type StudioJob, type VideoCategory } from '@shared/studio'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { thumbSrc } from '../archive/shared'
import { act, Field, input, Modal, Panel, useProviders } from './ui'
import type { Section } from './Studio'

export function Overview({ current, onOpen }: { current: Project | null; onOpen: (id: number, s?: Section) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [jobs, setJobs] = useState<StudioJob[]>([])
  const [ov, setOv] = useState<{ bytes: number; assets: number; generated: MediaItem[]; activity: { at: string; text: string; projectId: number }[] } | null>(null)
  const [creating, setCreating] = useState(false)
  const { list: providers } = useProviders()
  const refresh = () => {
    void call('studio.list').then(setProjects, () => setProjects([]))
    void call('studio.jobs').then(setJobs, () => undefined)
    void call('studio.overview').then(setOv, () => undefined)
  }
  useEffect(refresh, [])
  useEffect(() => window.jarvis.on((e) => (e.type === 'studio-changed' || e.type === 'studio-job') && refresh()), [])
  const active = jobs.filter((j) => j.kind !== 'render' && ['queued', 'submitting', 'running', 'downloading'].includes(j.status))
  const renders = jobs.filter((j) => j.kind === 'render').slice(0, 6)
  const last = projects?.[0]
  const name = (id: number) => projects?.find((p) => p.id === id)?.name ?? `Project #${id}`

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-display text-[15px] tracking-[0.28em] text-accent uppercase">Video Creation Centre</h1>
          <p className="mt-0.5 text-[12.5px] text-muted">Describe an idea; JARVIS develops the script and storyboard, coordinates generation and assembles the cut. You approve each stage.</p>
        </div>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={() => setCreating(true)}>
          <Plus size={13} /> Create new project
        </button>
      </div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          {(last || current) && (
            <Panel title="Continue editing">
              {(() => {
                const p = projects?.find((x) => x.id === (current?.id ?? last?.id)) ?? last
                if (!p) return null
                return (
                  <div className="flex items-center gap-3">
                    <div className="h-16 w-28 shrink-0 overflow-hidden rounded-[2px] bg-black/40">{p.thumbId ? <img src={thumbSrc({ id: p.thumbId, hash: '' })} alt="" className="h-full w-full object-cover" /> : <Clapperboard className="m-auto mt-5 text-faint" size={20} />}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] text-ink">{p.name}</div>
                      <div className="text-[11.5px] text-muted">
                        {CATEGORY_LABEL[p.category]} · {STATUS_LABEL[p.status]} · {(p.durationMs / 1000).toFixed(1)}s cut · edited {new Date(p.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    <button className="hud-btn" onClick={() => onOpen(p.id, 'storyboard')}>
                      Storyboard
                    </button>
                    <button className="hud-btn primary" onClick={() => onOpen(p.id, 'editor')}>
                      Open editor
                    </button>
                  </div>
                )
              })()}
            </Panel>
          )}
          <Panel title="Recent projects" right={<span className="text-[11px] text-faint">{projects?.length ?? 0}</span>}>
            {!projects ? (
              <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map((i) => <div key={i} className="arc-skeleton h-36" />)}</div>
            ) : !projects.length ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <Sparkles size={22} className="text-accent" />
                <div className="text-[14px] text-ink">No productions yet</div>
                <div className="max-w-sm text-[12.5px] text-muted">Start with an idea — “a 30-second hype reel for my hockey team” — or ask JARVIS in chat to make a video.</div>
                <button className="hud-btn primary mt-1" onClick={() => setCreating(true)}>
                  Create your first project
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5">
                {projects.map((p) => (
                  <button key={p.id} onClick={() => onOpen(p.id, p.status === 'editing' || p.status === 'complete' ? 'editor' : 'storyboard')} className="arc-collection group text-left !min-h-0">
                    <div className="relative h-[100px] overflow-hidden bg-black/40">
                      {p.thumbId ? <img src={thumbSrc({ id: p.thumbId, hash: '' })} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" /> : <Clapperboard size={22} className="absolute inset-0 m-auto text-faint" />}
                      <span className="absolute top-1.5 left-1.5 rounded-sm bg-black/60 px-1.5 py-px text-[9.5px] tracking-[0.1em] text-ink/80 uppercase">{STATUS_LABEL[p.status]}</span>
                      {p.activeJobs > 0 && (
                        <span className="absolute top-1.5 right-1.5 flex items-center gap-1 rounded-sm bg-black/60 px-1.5 py-px text-[10px] text-accent">
                          <Loader2 size={9} className="animate-spin" /> {p.activeJobs}
                        </span>
                      )}
                    </div>
                    <div className="px-2.5 py-1.5">
                      <div className="truncate text-[13px] text-ink">{p.name}</div>
                      <div className="truncate text-[11px] text-faint">
                        {CATEGORY_LABEL[p.category]} · {p.aspect} · {p.assets} asset{p.assets === 1 ? '' : 's'}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Recently generated">
            {ov?.generated.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-1.5">
                {ov.generated.map((m) => (
                  <button key={m.id} onClick={() => useStore.setState({ centerView: 'archive', archiveFocus: { id: m.id, at: Date.now() } })} title={`${m.name}${m.provenance?.provider ? ` · ${m.provenance.provider}` : ''}`} className="relative aspect-video overflow-hidden rounded-[2px] border border-white/8 bg-black/40 hover:border-[rgba(var(--accent-rgb),0.5)]">
                    {m.hasThumb ? <img src={thumbSrc(m)} alt="" className="h-full w-full object-cover" loading="lazy" /> : <span className="text-[10px] text-faint">{m.kind}</span>}
                    {m.kind === 'video' && <Film size={10} className="absolute right-1 bottom-1 text-white/80" />}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[12px] text-faint">Generated footage, images, voiceovers and renders appear here (and in the Archive).</div>
            )}
          </Panel>
        </div>

        <div className="space-y-3">
          <Panel title="Active generation jobs" right={<span className="text-[11px] text-faint">{active.length}</span>}>
            {active.length ? active.map((j) => <JobRow key={j.id} j={j} name={name(j.projectId)} />) : <div className="text-[12px] text-faint">Nothing generating.</div>}
          </Panel>
          <Panel title="Rendering queue">{renders.length ? renders.map((j) => <JobRow key={j.id} j={j} name={name(j.projectId)} />) : <div className="text-[12px] text-faint">No renders yet.</div>}</Panel>
          <Panel title="Storage">
            <div className="data text-[18px] text-ink">{ov ? formatBytes(ov.bytes) : '…'}</div>
            <div className="text-[11.5px] text-faint">{ov?.assets ?? 0} assets, stored in the Archive on this Mac</div>
          </Panel>
          <Panel title="Connected providers">
            <div className="space-y-1">
              {providers.map((p) => (
                <div key={p.id} className="flex items-center gap-2 text-[12.5px]">
                  <span className={`h-1.5 w-1.5 rounded-full ${p.configured && p.enabled ? 'bg-ok' : 'bg-white/20'}`} />
                  <span className="flex-1 text-ink/90">{p.name}</span>
                  <span className="text-[11px] text-faint">{p.configured ? (p.enabled ? (p.local ? 'free' : 'ready') : 'off') : 'needs key'}</span>
                </div>
              ))}
            </div>
            <button className="mt-2 text-[11.5px] text-muted underline decoration-dotted hover:text-accent" onClick={() => useStore.setState({ settingsOpen: true, settingsSection: 'plugins' })}>
              Manage keys in Plugins & Integrations
            </button>
          </Panel>
          <Panel title="Production activity">
            {ov?.activity.length ? (
              <div className="max-h-56 space-y-1 overflow-y-auto text-[12px] scroll-thin">
                {ov.activity.map((a, i) => (
                  <button key={i} className="block w-full truncate text-left text-muted hover:text-accent" onClick={() => onOpen(a.projectId)} title={a.text}>
                    <span className="text-faint">{new Date(a.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> {a.text}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[12px] text-faint">No activity yet.</div>
            )}
          </Panel>
        </div>
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(id) => onOpen(id, 'storyboard')} />}
    </div>
  )
}

function JobRow({ j, name }: { j: StudioJob; name: string }) {
  const running = ['queued', 'submitting', 'running', 'downloading'].includes(j.status)
  return (
    <div className="border-b border-white/5 py-1.5 last:border-0">
      <div className="flex items-center gap-2 text-[12px]">
        {running ? <Loader2 size={11} className="shrink-0 animate-spin text-accent" /> : <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${j.status === 'succeeded' ? 'bg-ok' : j.status === 'failed' ? 'bg-crimson' : 'bg-white/30'}`} />}
        <span className="min-w-0 flex-1 truncate text-ink/90">
          {j.kind === 'render' ? `Render (${String(j.request.quality)})` : `${j.kind} · ${j.provider}`} — {name}
        </span>
        <span className="text-[11px] text-faint">{j.status.replace('_', ' ')}</span>
        {running && (
          <button className="text-faint hover:text-crimson" title="Cancel" aria-label="Cancel job" onClick={() => void act(call('studio.cancelJob', j.id), 'Cancelled.')}>
            <X size={12} />
          </button>
        )}
      </div>
      {running && j.progress !== null && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(j.progress * 100)}%` }} />
        </div>
      )}
      {j.status === 'failed' && j.error && <div className="mt-0.5 text-[11px] text-crimson/90">{j.error}</div>}
    </div>
  )
}

function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState('')
  const [idea, setIdea] = useState('')
  const [category, setCategory] = useState<VideoCategory>('youtube')
  const [aspect, setAspect] = useState<Aspect>('16:9')
  const [resolution, setResolution] = useState<Resolution>('1080p')
  const [fps, setFps] = useState(30)
  const [develop, setDevelop] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (category === 'tiktok' || category === 'reels') setAspect('9:16')
  }, [category])
  const create = async () => {
    setBusy(true)
    const p = await act(call('studio.create', { name: name.trim() || 'Untitled production', category, aspect, resolution, fps, idea }))
    if (p && develop && idea.trim()) await act(call('studio.develop', p.id, idea.trim()), 'Concept drafted. Review and approve it.')
    setBusy(false)
    if (p) {
      onCreated(p.id)
      onClose()
    }
  }
  return (
    <Modal title="New video project" onClose={onClose} wide>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name">
          <input className={input} autoFocus value={name} placeholder="Leave blank to let JARVIS title it" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Category">
          <select className={input} value={category} onChange={(e) => setCategory(e.target.value as VideoCategory)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        <div className="md:col-span-2">
          <Field label="Your idea" hint="As rough as you like: JARVIS develops it into a concept you can edit and approve.">
            <textarea className={`${input} min-h-[90px]`} value={idea} placeholder="e.g. A 40-second cinematic short: a lighthouse keeper's last night, ending on the light going out" onChange={(e) => setIdea(e.target.value)} />
          </Field>
        </div>
        <Field label="Aspect ratio">
          <select className={input} value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)}>
            {Object.entries(ASPECTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Resolution">
            <select className={input} value={resolution} onChange={(e) => setResolution(e.target.value as Resolution)}>
              {Object.keys(RESOLUTIONS).map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="Frame rate">
            <select className={input} value={fps} onChange={(e) => setFps(Number(e.target.value))}>
              {[24, 25, 30, 50, 60].map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[12.5px] text-muted">
        <input type="checkbox" checked={develop} onChange={(e) => setDevelop(e.target.checked)} /> Have JARVIS draft the concept now (uses your AI provider)
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <button className="hud-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={() => void create()} disabled={busy}>
          {busy && <Loader2 size={12} className="animate-spin" />} {busy && develop && idea ? 'Developing…' : 'Create project'}
        </button>
      </div>
    </Modal>
  )
}
