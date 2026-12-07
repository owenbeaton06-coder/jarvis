// TOOLS — JARVIS's creation environment (top-level). The dashboard lists every registered tool (planned
// ones are shown without a launch button), recent and saved projects, favourites, recommendations and
// activity; tools open in their own workspace. The Video Creation Studio is JARVIS's existing Video
// Creation Centre, opened in place.
import { lazy, Suspense, useEffect, useState } from 'react'
import { Archive, ArrowLeft, Box, Building2, Clapperboard, Copy, FileText, FolderOpen, Image as ImageIcon, Package, Palette, PenLine, Plus, Presentation, Search, Sparkles, Star, Trash2, Wrench } from 'lucide-react'
import { TOOL, type ToolDef, type ToolId, type ToolsDashboard } from '@shared/tools/registry'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

const LooksIntelligence = lazy(() => import('../looks/LooksIntelligence').then((m) => ({ default: m.LooksIntelligence })))
const Studio3D = lazy(() => import('./design/Studio3D').then((m) => ({ default: m.Studio3D })))
const Studio = lazy(() => import('../studio/Studio').then((m) => ({ default: m.Studio })))
const ICON = { Box, Clapperboard, Sparkles, Palette, Package, Building2, Presentation, FileText }

export function ToolsView() {
  const focus = useStore((s) => s.toolsFocus)
  const [open, setOpen] = useState<{ tool: ToolId; projectId?: number } | null>(null)
  useEffect(() => {
    if (!focus) return
    const [t, id] = focus.split(':')
    if (TOOL[t as ToolId]?.status === 'available') setOpen({ tool: t as ToolId, projectId: id ? Number(id) : undefined })
    useStore.setState({ toolsFocus: null })
  }, [focus])
  const back = () => setOpen(null)
  if (open?.tool === 'design3d' && open.projectId)
    return (
      <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading 3D Design Studio…</div>}>
        <Studio3D key={open.projectId} projectId={open.projectId} onBack={back} />
      </Suspense>
    )
  if (open?.tool === 'looks')
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 py-1.5">
          <button className="hud-btn flex items-center gap-1 !px-2" onClick={back}><ArrowLeft size={13} /> Tools</button>
          <Sparkles size={14} className="text-accent" />
          <span className="font-display text-[11px] tracking-[0.16em] text-accent uppercase">Looksmaxxing Intelligence</span>
        </div>
        <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading…</div>}>
          <LooksIntelligence />
        </Suspense>
      </div>
    )
  if (open?.tool === 'video')
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.06] px-3 py-1.5">
          <button className="hud-btn flex items-center gap-1 !px-2" onClick={back}><ArrowLeft size={13} /> Tools</button>
          <Clapperboard size={14} className="text-accent" />
          <span className="font-display text-[11px] tracking-[0.16em] text-accent uppercase">Video Creation Studio</span>
        </div>
        <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading…</div>}>
          <Studio />
        </Suspense>
      </div>
    )
  return <Dashboard openTool={(tool, projectId) => setOpen({ tool, projectId })} />
}

function Dashboard({ openTool }: { openTool: (t: ToolId, projectId?: number) => void }) {
  const [d, setD] = useState<ToolsDashboard | null>(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [creating, setCreating] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof window.jarvis.call<'tools.projects'>>>>([])
  const load = () => {
    void call('tools.dashboard').then(setD, (e) => toast(errText(e), 'error'))
    void call('tools.projects', { includeArchived: showArchived, q }).then(setProjects)
  }
  useEffect(load, [q, showArchived])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'tools' && load()), [q, showArchived])
  if (!d) return <div className="p-6 text-[13px] text-faint">Loading Tools…</div>
  const tools = d.tools.filter((t) => (!cat || t.category === cat) && (!q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase())))
  const fav = d.tools.filter((t) => t.favorite)
  const recentTools = [...d.tools].filter((t) => t.lastUsed).sort((a, b) => (b.lastUsed ?? '').localeCompare(a.lastUsed ?? '')).slice(0, 4)
  const launch = (t: ToolDef) => (t.id === 'video' || t.id === 'looks' ? openTool(t.id) : setCreating(true))
  const openProject = (p: { tool: ToolId; id: number }) => (p.tool === 'video' ? (useStore.setState({ studioFocus: { projectId: p.id, section: 'overview', at: Date.now() } }), openTool('video')) : openTool(p.tool, p.id))
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-3">
          <Wrench size={26} className="text-accent" />
          <div>
            <h1 className="font-display text-[20px] tracking-[0.22em] text-accent uppercase">Tools</h1>
            <p className="text-[12px] text-muted">Create, design, build and produce — powered by JARVIS.</p>
          </div>
        </div>
        <div className="relative ml-auto w-72">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="hud-input w-full !py-1.5 !pl-8" placeholder="Search tools and projects…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tools and projects" />
        </div>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={() => setCreating(true)}><Plus size={14} /> New project</button>
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(id) => (setCreating(false), openTool('design3d', id))} openVideo={() => (setCreating(false), openTool('video'))} />}
      {(fav.length > 0 || recentTools.length > 0) && (
        <div className="mb-4 flex flex-wrap gap-2 text-[12px]">
          {fav.map((t) => <button key={t.id} className="flex items-center gap-1 rounded-sm border border-amber/30 px-2 py-1 text-amber hover:bg-amber/[0.06]" onClick={() => t.status === 'available' && (t.id === 'video' || t.id === 'looks' ? openTool(t.id) : setCreating(true))}><Star size={11} /> {t.name}</button>)}
          {recentTools.filter((t) => !t.favorite).map((t) => <span key={t.id} className="rounded-sm border border-white/10 px-2 py-1 text-muted">Recently used: {t.name}</span>)}
        </div>
      )}
      <div className="mb-2 flex items-center gap-1" role="tablist" aria-label="Categories">
        {['', ...new Set(d.tools.map((t) => t.category))].map((c) => <button key={c || 'all'} role="tab" aria-selected={cat === c} onClick={() => setCat(c)} className={`rounded-sm px-2.5 py-1 text-[11.5px] ${cat === c ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{c || 'All tools'}</button>)}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {tools.map((t) => {
          const Icon = ICON[t.icon]
          const ok = t.status === 'available'
          return (
            <div key={t.id} className={`group relative flex flex-col rounded-[3px] border p-4 transition ${ok ? 'border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(var(--accent-rgb),0.04)] hover:border-[rgba(var(--accent-rgb),0.6)]' : 'border-white/[0.07] bg-white/[0.015]'}`}>
              <button className={`absolute top-2 right-2 ${t.favorite ? 'text-amber' : 'text-faint opacity-0 group-hover:opacity-100'}`} onClick={() => call('tools.setFavorite', t.id, !t.favorite).then(load)} aria-label={t.favorite ? 'Unfavourite' : 'Favourite'} title={t.favorite ? 'Remove from favourites' : 'Add to favourites'}><Star size={13} fill={t.favorite ? 'currentColor' : 'none'} /></button>
              <Icon size={28} className={ok ? 'text-accent drop-shadow-[0_0_8px_rgba(var(--accent-rgb),0.5)]' : 'text-faint'} />
              <div className="mt-2 text-[14px] text-ink">{t.name}</div>
              <div className="mt-1 flex-1 text-[12px] text-muted">{t.description}</div>
              {ok ? (
                <>
                  <div className="mt-2 text-[10.5px] text-faint">Exports: {t.exports.join(', ')}</div>
                  <button className="hud-btn primary mt-3 self-start !text-[11px]" onClick={() => launch(t)}>{t.id === 'video' ? 'Open studio' : t.id === 'looks' ? 'Open' : 'New design'}</button>
                </>
              ) : (
                <div className="mt-3 text-[11px] text-faint">
                  <span className="rounded-sm border border-white/10 px-1.5 py-[1px] text-[10px] tracking-wider uppercase">Planned</span>
                  <div className="mt-1.5">{t.roadmap?.join(' · ')}</div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="mt-5 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <section>
          <div className="mb-2 flex items-center gap-2">
            <h2 className="hud-label flex-1">Projects</h2>
            <label className="flex items-center gap-1 text-[11px] text-muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
          </div>
          {!projects.length ? (
            <p className="rounded-sm border border-white/[0.07] p-4 text-[12.5px] text-muted">No projects yet. Start with <b className="text-ink">New project</b> — describe a house and walk through it, or open the Video Creation Studio.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {projects.slice(0, 30).map((p) => (
                <div key={`${p.tool}-${p.id}`} className={`group overflow-hidden rounded-sm border border-white/[0.07] bg-black/20 ${p.archived ? 'opacity-60' : ''}`}>
                  <button className="block w-full text-left" onClick={() => openProject(p)}>
                    <div className="flex h-24 items-center justify-center bg-[#0b1219]">{p.thumbnail ? <img src={p.thumbnail} alt="" className="h-full w-full object-cover" /> : p.tool === 'video' ? <Clapperboard size={22} className="text-faint" /> : <Box size={22} className="text-faint" />}</div>
                    <div className="px-2 py-1.5">
                      <div className="truncate text-[12.5px] text-ink">{p.name}</div>
                      <div className="text-[10.5px] text-faint">{TOOL[p.tool].name} · {new Date(p.updatedAt).toLocaleDateString()}</div>
                    </div>
                  </button>
                  {p.tool === 'design3d' && (
                    <div className="flex gap-2 border-t border-white/5 px-2 py-1 text-[10.5px] text-muted opacity-0 group-hover:opacity-100">
                      <button className="flex items-center gap-0.5 hover:text-accent" onClick={() => call('tools.duplicateProject', p.id).then(load)}><Copy size={10} /> Duplicate</button>
                      <button className="flex items-center gap-0.5 hover:text-accent" onClick={() => call('tools.archiveProject', p.id, !p.archived).then(load)}><Archive size={10} /> {p.archived ? 'Unarchive' : 'Archive'}</button>
                      <button className="ml-auto flex items-center gap-0.5 hover:text-crimson" onClick={() => confirm(`Delete “${p.name}” and its version history?`) && call('tools.deleteProject', p.id).then(load)}><Trash2 size={10} /> Delete</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="space-y-4">
          {d.recommended.length > 0 && (
            <div>
              <h2 className="hud-label mb-2">Recommended</h2>
              {d.recommended.map((r, i) => <button key={i} className="mb-1 block w-full rounded-sm border border-white/[0.07] px-3 py-2 text-left text-[12px] hover:border-[rgba(var(--accent-rgb),0.4)]" onClick={() => (r.tool === 'video' || r.tool === 'looks' ? openTool(r.tool) : setCreating(true))}><span className="text-accent">{TOOL[r.tool].name}</span> — <span className="text-muted">{r.why}</span></button>)}
            </div>
          )}
          <div>
            <h2 className="hud-label mb-2">Activity</h2>
            {!d.activity.length && <p className="text-[12px] text-muted">Nothing yet.</p>}
            {d.activity.slice(0, 14).map((a, i) => (
              <div key={i} className="flex gap-2 border-b border-white/5 py-1 text-[11.5px]">
                <span className="w-24 shrink-0 text-faint">{new Date(a.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="text-muted">{TOOL[a.tool]?.name}: {a.kind}{a.detail ? ` — ${a.detail}` : ''}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

function NewProject({ onClose, onCreated, openVideo }: { onClose: () => void; onCreated: (id: number) => void; openVideo: () => void }) {
  const [mode, setMode] = useState<'describe' | 'image' | 'plan' | 'blank'>('describe')
  const [text, setText] = useState('')
  const [image, setImage] = useState<{ base64: string; mediaType: 'image/jpeg' | 'image/png'; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const go = async () => {
    setBusy(true)
    try {
      if (mode === 'describe' || mode === 'image') {
        const r = await call('tools.generate', text, { image: mode === 'image' && image ? { base64: image.base64, mediaType: image.mediaType } : null })
        if (r.note) toast(r.note, 'info')
        onCreated(r.project.id)
      } else {
        const p = await call('tools.createProject', { tool: 'design3d', name: name || (mode === 'plan' ? 'Floor plan design' : 'Untitled design') })
        onCreated(p.id)
      }
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mb-5 rounded-[3px] border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(6,12,19,0.9)] p-4">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles size={15} className="text-accent" />
        <span className="flex-1 font-display text-[12px] tracking-[0.16em] text-accent uppercase">New 3D design</span>
        <button className="text-[11.5px] text-muted hover:text-accent" onClick={openVideo}>Or open the Video Creation Studio →</button>
        <button className="text-[11.5px] text-muted hover:text-ink" onClick={onClose}>Cancel</button>
      </div>
      <div className="mb-3 flex flex-wrap gap-1">
        {(
          [
            ['describe', 'Describe it', <PenLine key="d" size={12} />],
            ['image', 'From a reference image', <ImageIcon key="i" size={12} />],
            ['plan', 'Draw a floor plan', <Building2 key="p" size={12} />],
            ['blank', 'Start from scratch', <Box key="b" size={12} />]
          ] as const
        ).map(([m, l, i]) => <button key={m} onClick={() => setMode(m)} className={`flex items-center gap-1 rounded-sm px-2.5 py-1 text-[12px] ${mode === m ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{i}{l}</button>)}
        <button className="flex items-center gap-1 rounded-sm px-2.5 py-1 text-[12px] text-muted hover:text-ink" onClick={async () => {
          const p = await call('tools.openProjectFile').catch((e) => (toast(errText(e), 'error'), null))
          if (p) onCreated(p.id)
        }}><FolderOpen size={12} /> Open project file</button>
      </div>
      {(mode === 'describe' || mode === 'image') && (
        <textarea className="hud-input h-24 w-full !text-[13px]" placeholder="e.g. A modern two-storey luxury house with five bedrooms, a large kitchen, a home cinema, an indoor basketball court, a swimming pool and a three-car garage." value={text} onChange={(e) => setText(e.target.value)} />
      )}
      {mode === 'image' && (
        <div className="mt-2 flex items-center gap-2 text-[12px]">
          <input type="file" accept="image/png,image/jpeg" onChange={(e) => {
            const f = e.target.files?.[0]
            if (!f) return
            const r = new FileReader()
            r.onload = () => setImage({ base64: String(r.result).split(',')[1], mediaType: f.type === 'image/png' ? 'image/png' : 'image/jpeg', name: f.name })
            r.readAsDataURL(f)
          }} />
          {image && <span className="text-muted">{image.name}</span>}
          <span className="text-faint">The image is described by your vision-capable AI provider, then built as a design.</span>
        </div>
      )}
      {(mode === 'plan' || mode === 'blank') && <input className="hud-input w-full !text-[13px]" placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} />}
      <p className="mt-2 text-[11px] text-faint">{mode === 'describe' ? 'JARVIS turns the description into a design specification (with your AI provider, or its built-in reading without one), lays out a floor plan, and builds real editable 3D geometry with furniture and materials.' : mode === 'plan' ? 'Opens an empty design; switch to Floor plan → Draw room to sketch rooms by dragging. Walls, doors and windows are added from your rooms.' : mode === 'blank' ? 'An empty scene — place objects from the library or import your own models.' : ''}</p>
      <button className="hud-btn primary mt-3 flex items-center gap-1.5" disabled={busy || ((mode === 'describe') && text.trim().length < 3) || (mode === 'image' && !image)} onClick={go}><Sparkles size={13} /> {busy ? 'Building…' : mode === 'describe' || mode === 'image' ? 'Build it' : 'Create'}</button>
    </div>
  )
}
