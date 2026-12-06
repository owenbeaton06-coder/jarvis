// Video Creation Centre → Media Library: everything in this project (footage, generated scenes,
// storyboard frames, audio, exports) — all stored in ARCHIVE CENTRE, linked to the project. Upload,
// drop, bring in from the Archive, add to the timeline, or remove from the project (the file stays in
// the Archive).
import { useEffect, useState } from 'react'
import { Archive, Film, Image as ImageIcon, Music, Plus, Search, Upload, X } from 'lucide-react'
import { formatBytes, formatDuration, type MediaItem } from '@shared/archive'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { thumbSrc } from '../archive/shared'
import type { ProjectState } from './useProject'
import { act, Modal } from './ui'

type Asset = MediaItem & { role: string; sceneId: string | null; shotId: string | null }
const ROLES = ['all', 'footage', 'generated', 'storyboard', 'voiceover', 'dialogue', 'music', 'sfx', 'preview', 'export', 'upload'] as const

export function MediaLibrary({ ps }: { ps: ProjectState }) {
  const p = ps.project!
  const [assets, setAssets] = useState<Asset[] | null>(null)
  const [role, setRole] = useState<(typeof ROLES)[number]>('all')
  const [kind, setKind] = useState<'all' | MediaItem['kind']>('all')
  const [drag, setDrag] = useState(false)
  const [picking, setPicking] = useState(false)
  const load = () => void call('studio.assets', p.id).then(setAssets, () => setAssets([]))
  useEffect(load, [p.id, ps.jobs.length])
  useEffect(() => window.jarvis.on((e) => e.type === 'studio-changed' && e.projectId === p.id && e.what === 'assets' && load()), [p.id])
  const list = (assets ?? []).filter((a) => (role === 'all' || a.role === role) && (kind === 'all' || a.kind === kind))
  const counts = new Map<string, number>()
  for (const a of assets ?? []) counts.set(a.role, (counts.get(a.role) ?? 0) + 1)
  const used = new Set(p.timeline.clips.map((c) => c.mediaId))

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setDrag(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setDrag(false)
        const paths = [...e.dataTransfer.files].map((f) => window.jarvis.pathForFile(f)).filter(Boolean)
        if (paths.length) void act(call('studio.importPaths', p.id, paths, 'footage'), (r) => `Added ${r.ids.length}${r.skipped.length ? `; skipped ${r.skipped.length} (${r.skipped[0].reason})` : ''}.`).then(load)
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-white/6 px-4 py-2">
        {ROLES.filter((r) => r === 'all' || counts.has(r)).map((r) => (
          <button key={r} onClick={() => setRole(r)} className={`arc-chip !cursor-pointer ${role === r ? 'on' : ''}`}>
            {r} <span className="text-faint">{r === 'all' ? assets?.length ?? 0 : counts.get(r)}</span>
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/10" />
        {(['all', 'video', 'photo', 'audio'] as const).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`arc-chip !cursor-pointer ${kind === k ? 'on' : ''}`}>
            {k === 'video' ? <Film size={10} /> : k === 'photo' ? <ImageIcon size={10} /> : k === 'audio' ? <Music size={10} /> : null} {k}
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          <button className="hud-btn flex items-center gap-1.5" onClick={() => setPicking(true)}>
            <Archive size={12} /> From Archive
          </button>
          <button className="hud-btn primary flex items-center gap-1.5" onClick={() => void act(call('studio.importFiles', p.id, 'footage'), (r) => (r ? `Added ${r.ids.length}.` : null)).then(load)}>
            <Upload size={12} /> Upload
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {assets === null ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="arc-skeleton h-40" />)}</div>
        ) : !list.length ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-center">
            <Upload size={22} className="text-accent" />
            <div className="text-[14px] text-ink">{assets.length ? 'Nothing in this filter' : 'No media in this project yet'}</div>
            <div className="max-w-md text-[12.5px] text-muted">Drop video, images or audio here, upload, bring items in from the Archive, or generate them in the AI and Audio Studios. Files are stored once, in the Archive.</div>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2.5">
            {list.map((a) => (
              <div key={a.id} className="arc-collection group !min-h-0">
                <div className="relative aspect-video overflow-hidden bg-black/50">
                  {a.hasThumb ? <img src={thumbSrc(a)} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Music size={22} className="absolute inset-0 m-auto text-accent" />}
                  <span className="absolute top-1.5 left-1.5 rounded-sm bg-black/65 px-1.5 py-px text-[9.5px] tracking-[0.1em] text-ink/85 uppercase">{a.role}</span>
                  {a.provenance?.generated && <span className="absolute top-1.5 right-1.5 rounded-sm bg-[rgba(var(--accent-rgb),0.3)] px-1.5 py-px text-[9.5px] text-ink">AI · {a.provenance.provider}</span>}
                  {used.has(a.id) && <span className="absolute bottom-1.5 left-1.5 rounded-sm bg-black/65 px-1.5 py-px text-[9.5px] text-ok">on timeline</span>}
                  <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/60 opacity-0 transition group-hover:opacity-100">
                    <button className="hud-btn !text-[10.5px]" onClick={() => void act(call('studio.append', p.id, [a.id]), 'Added to the timeline.')}>
                      <Plus size={10} className="inline" /> Timeline
                    </button>
                    <button className="hud-btn !text-[10.5px]" onClick={() => useStore.setState({ centerView: 'archive', archiveFocus: { id: a.id, at: Date.now() } })}>
                      Open
                    </button>
                  </div>
                </div>
                <div className="flex items-start gap-1 px-2 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-ink" title={a.provenance?.prompt ?? a.name}>
                      {a.name}
                    </div>
                    <div className="text-[10.5px] text-faint">
                      {a.kind === 'photo' ? `${a.width}×${a.height}` : formatDuration(a.durationMs)} · {formatBytes(a.size)}
                    </div>
                  </div>
                  <button className="text-faint hover:text-crimson" title="Remove from this project (stays in the Archive)" aria-label="Remove from project" onClick={() => void act(call('studio.unlink', p.id, [a.id]), 'Removed from the project; still in the Archive.').then(load)}>
                    <X size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {drag && (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded border-2 border-dashed border-accent bg-black/60">
          <span className="font-display tracking-[0.3em] text-accent uppercase">Drop to add to this project</span>
        </div>
      )}
      {picking && <ArchivePicker projectId={p.id} onClose={() => (setPicking(false), load())} />}
    </div>
  )
}

function ArchivePicker({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<MediaItem[]>([])
  const [sel, setSel] = useState<number[]>([])
  useEffect(() => {
    const t = setTimeout(() => void call('archive.query', { text: q, limit: 120 }).then((r) => setItems(r.items), () => undefined), 200)
    return () => clearTimeout(t)
  }, [q])
  return (
    <Modal title="Add from the Archive" onClose={onClose} wide>
      <div className="relative mb-2">
        <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
        <input className="hud-input w-full !py-1.5 !pl-8 !text-[13px]" autoFocus placeholder="Search in plain language…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="grid max-h-[50vh] grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1.5 overflow-y-auto scroll-thin">
        {items.map((i) => (
          <button key={i.id} onClick={() => setSel(sel.includes(i.id) ? sel.filter((x) => x !== i.id) : [...sel, i.id])} className={`relative aspect-video overflow-hidden rounded-[2px] border-2 bg-black/40 ${sel.includes(i.id) ? 'border-accent' : 'border-transparent'}`} title={i.name}>
            {i.hasThumb ? <img src={thumbSrc(i)} alt="" className="h-full w-full object-cover" loading="lazy" /> : <span className="text-[10px] text-faint">{i.kind}</span>}
          </button>
        ))}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button className="hud-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="hud-btn primary" disabled={!sel.length} onClick={() => void act(call('studio.link', projectId, sel, 'footage'), (n) => `Added ${n} to the project.`).then(onClose)}>
          Add {sel.length || ''}
        </button>
      </div>
    </Modal>
  )
}
