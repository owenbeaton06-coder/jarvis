// ARCHIVE CENTRE viewer: large photo view (zoom, pan, full screen) or a proper video player (play,
// volume, scrubbing, speed, full screen), previous/next, and the item's details, tags, collections and
// actions. Keyboard: ←/→ previous/next · F full screen · S favourite · I details · +/−/0 zoom ·
// Space play/pause · J/L back/forward 10 s · M mute · Esc close.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { BrainCircuit, ChevronLeft, ChevronRight, Download, ExternalLink, FolderOpen, Info, Maximize2, Minimize2, Minus, Pause, Play, Plus, RotateCcw, Sparkles, Star, Trash2, Volume2, VolumeX, X } from 'lucide-react'
import { categoryLabel, formatBytes, formatDuration, MEDIA_SOURCES, PLAYABLE_VIDEO_EXT, SMART_CATEGORIES, type MediaCollection, type MediaItem } from '@shared/archive'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { displaySrc, fmtDateTime, originalSrc, run, TagEditor, thumbSrc } from './shared'

type Detail = MediaItem & { suggestedCollections: MediaCollection[] }

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

export function Viewer({ items, index, onIndex, onClose, collections, allTags }: { items: MediaItem[]; index: number; onIndex: (i: number) => void; onClose: () => void; collections: MediaCollection[]; allTags: string[] }) {
  const base = items[index]
  const [d, setD] = useState<Detail | null>(null)
  const [info, setInfo] = useState(true)
  const [full, setFull] = useState(false)
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const box = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const cloud = useStore((s) => s.settings?.archive?.analysis.cloud ?? 'off')

  const load = () => base && void call('archive.get', base.id).then(setD, () => setD(null))
  useEffect(() => {
    setD(null)
    setZoom({ s: 1, x: 0, y: 0 })
    load()
  }, [base?.id])
  useEffect(
    () =>
      window.jarvis.on((e) => {
        if (e.type === 'archive-changed' && base && (e.ids.includes(base.id) || !e.ids.length)) load()
      }),
    [base?.id]
  )
  useEffect(() => {
    const f = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])

  const it: MediaItem | Detail = d ?? base
  const go = (n: number) => items.length && onIndex((index + n + items.length) % items.length)
  const toggleFull = () => (document.fullscreenElement ? void document.exitFullscreen() : void box.current?.requestFullscreen())
  const fav = () => void run(call('archive.update', it.id, { favourite: !it.favourite }))
  const zoomBy = (f: number) => setZoom((z) => ({ ...z, s: Math.min(8, Math.max(1, z.s * f)), ...(z.s * f <= 1 ? { x: 0, y: 0 } : {}) }))

  // Capture phase: the viewer's keys win over the home screen's (Esc must close only the viewer).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (typing(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }
      const v = video.current
      const k = e.key
      let handled = true
      if (k === 'Escape') document.fullscreenElement ? void document.exitFullscreen() : onClose()
      else if (k === 'ArrowLeft' && !(v && e.shiftKey)) go(-1)
      else if (k === 'ArrowRight' && !(v && e.shiftKey)) go(1)
      else if (k === 'f' || k === 'F') toggleFull()
      else if (k === 's' || k === 'S') fav()
      else if (k === 'i' || k === 'I') setInfo((x) => !x)
      else if ((k === '+' || k === '=') && it.kind === 'photo') zoomBy(1.4)
      else if (k === '-' && it.kind === 'photo') zoomBy(1 / 1.4)
      else if (k === '0' && it.kind === 'photo') setZoom({ s: 1, x: 0, y: 0 })
      else if (k === ' ' && v) v.paused ? void v.play() : v.pause()
      else if ((k === 'j' || k === 'J') && v) v.currentTime = Math.max(0, v.currentTime - 10)
      else if ((k === 'l' || k === 'L') && v) v.currentTime = Math.min(v.duration || 0, v.currentTime + 10)
      else if ((k === 'm' || k === 'M') && v) v.muted = !v.muted
      else handled = false
      if (handled) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [index, items.length, it.id, it.favourite, it.kind])

  if (!base) return null
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-50 flex bg-[rgba(1,4,8,0.94)] backdrop-blur-md" role="dialog" aria-label={`Viewing ${it.name}`}>
      <div ref={box} className="relative flex min-w-0 flex-1 flex-col bg-black/40">
        <div className="z-10 flex shrink-0 items-center gap-3 border-b border-white/8 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] text-ink">{it.name}</div>
            <div className="text-[11.5px] text-faint">
              {index + 1} of {items.length} · {it.kind === 'video' ? `${formatDuration(it.durationMs)} · ` : ''}
              {it.width && it.height ? `${it.width}×${it.height} · ` : ''}
              {formatBytes(it.size)}
            </div>
          </div>
          {it.kind === 'photo' && (
            <div className="flex items-center gap-1">
              <IconBtn label="Zoom out (−)" onClick={() => zoomBy(1 / 1.4)} disabled={zoom.s <= 1}>
                <Minus size={15} />
              </IconBtn>
              <span className="data w-12 text-center text-[11.5px] text-muted">{Math.round(zoom.s * 100)}%</span>
              <IconBtn label="Zoom in (+)" onClick={() => zoomBy(1.4)}>
                <Plus size={15} />
              </IconBtn>
              <IconBtn label="Fit (0)" onClick={() => setZoom({ s: 1, x: 0, y: 0 })}>
                <RotateCcw size={14} />
              </IconBtn>
            </div>
          )}
          <IconBtn label={it.favourite ? 'Unfavourite (S)' : 'Favourite (S)'} onClick={fav} active={it.favourite}>
            <Star size={15} className={it.favourite ? 'fill-amber text-amber' : ''} />
          </IconBtn>
          <IconBtn label={full ? 'Exit full screen (F)' : 'Full screen (F)'} onClick={toggleFull}>
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </IconBtn>
          <IconBtn label="Details (I)" onClick={() => setInfo((x) => !x)} active={info}>
            <Info size={15} />
          </IconBtn>
          <IconBtn label="Close (Esc)" onClick={onClose}>
            <X size={17} />
          </IconBtn>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {it.kind === 'photo' ? <PhotoStage it={it} zoom={zoom} setZoom={setZoom} /> : it.kind === 'audio' ? <AudioStage key={it.id} it={it} ref_={video as unknown as React.RefObject<HTMLAudioElement | null>} /> : <Player key={it.id} it={it} ref_={video} />}
          {items.length > 1 && (
            <>
              <button className="arc-nav left-3" onClick={() => go(-1)} aria-label="Previous (←)" title="Previous (←)">
                <ChevronLeft size={22} />
              </button>
              <button className="arc-nav right-3" onClick={() => go(1)} aria-label="Next (→)" title="Next (→)">
                <ChevronRight size={22} />
              </button>
            </>
          )}
        </div>
      </div>
      {info && !full && <Details it={it} detail={d} collections={collections} allTags={allTags} cloud={cloud} onClose={onClose} />}
    </motion.div>
  )
}

function IconBtn({ label, onClick, children, active, disabled }: { label: string; onClick: () => void; children: ReactNode; active?: boolean; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} title={label} aria-label={label} className={`flex h-8 w-8 items-center justify-center rounded-sm border transition disabled:opacity-30 ${active ? 'border-[rgba(var(--accent-rgb),0.6)] bg-accent-soft text-accent' : 'border-white/10 text-muted hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-accent'}`}>
      {children}
    </button>
  )
}

function PhotoStage({ it, zoom, setZoom }: { it: MediaItem; zoom: { s: number; x: number; y: number }; setZoom: (f: (z: { s: number; x: number; y: number }) => { s: number; x: number; y: number }) => void }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  useEffect(() => {
    setLoaded(false)
    setFailed(false)
  }, [it.id])
  return (
    <div
      className={`absolute inset-0 flex items-center justify-center ${zoom.s > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
      onWheel={(e) => {
        const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))
        setZoom((z) => {
          const s = Math.min(8, Math.max(1, z.s * f))
          return s === 1 ? { s, x: 0, y: 0 } : { ...z, s }
        })
      }}
      onDoubleClick={() => setZoom((z) => (z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }))}
      onPointerDown={(e) => {
        if (zoom.s <= 1) return
        ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY, ox: zoom.x, oy: zoom.y }
      }}
      onPointerMove={(e) => {
        const g = drag.current
        if (g) setZoom((z) => ({ ...z, x: g.ox + e.clientX - g.x, y: g.oy + e.clientY - g.y }))
      }}
      onPointerUp={() => (drag.current = null)}
    >
      {!loaded && !failed && it.hasThumb && <img src={thumbSrc(it)} alt="" className="absolute max-h-full max-w-full object-contain opacity-60 blur-[1px]" />}
      {failed ? (
        <div className="text-center text-[13px] text-muted">This image can’t be shown here. Use “Open original” to view it in its own app.</div>
      ) : (
        <img
          src={displaySrc(it)}
          alt={it.description || it.name}
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className="relative max-h-full max-w-full object-contain transition-transform duration-75 ease-out select-none"
          style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`, opacity: loaded ? 1 : 0 }}
        />
      )}
    </div>
  )
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

function Player({ it, ref_ }: { it: MediaItem; ref_: React.RefObject<HTMLVideoElement | null> }) {
  const [playing, setPlaying] = useState(false)
  const [t, setT] = useState(0)
  const [dur, setDur] = useState((it.durationMs ?? 0) / 1000)
  const [buffered, setBuffered] = useState(0)
  const [vol, setVol] = useState(1)
  const [muted, setMuted] = useState(false)
  const [rate, setRate] = useState(1)
  const [hoverT, setHoverT] = useState<{ x: number; t: number } | null>(null)
  const [error, setError] = useState<string | null>(PLAYABLE_VIDEO_EXT.has(it.ext) ? null : `.${it.ext.toUpperCase()} videos can’t play inside JARVIS.`)
  const [controls, setControls] = useState(true)
  const hide = useRef<number | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const v = ref_.current
  const poke = () => {
    setControls(true)
    if (hide.current) clearTimeout(hide.current)
    hide.current = window.setTimeout(() => setControls(false), 2500)
  }
  const seekAt = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect()
    if (!r || !dur) return 0
    return Math.min(dur, Math.max(0, ((clientX - r.left) / r.width) * dur))
  }
  const toggle = () => (ref_.current?.paused ? void ref_.current.play().catch(() => undefined) : ref_.current?.pause())
  return (
    <div className="absolute inset-0 flex items-center justify-center" onMouseMove={poke} onMouseLeave={() => playing && setControls(false)}>
      {error ? (
        <div className="flex flex-col items-center gap-3 text-center text-[13px] text-muted">
          {it.hasThumb && <img src={thumbSrc(it)} alt="" className="max-h-[50vh] rounded-sm opacity-70" />}
          <div>{error}</div>
          <button className="hud-btn flex items-center gap-1.5" onClick={() => void run(call('archive.openOriginal', it.id))}>
            <ExternalLink size={13} /> Open in its own app
          </button>
        </div>
      ) : (
        <>
          <video
            ref={ref_}
            src={originalSrc(it)}
            poster={it.hasThumb ? thumbSrc(it) : undefined}
            preload="metadata"
            playsInline
            className="max-h-full max-w-full"
            onClick={toggle}
            onPlay={() => (setPlaying(true), poke())}
            onPause={() => (setPlaying(false), setControls(true))}
            onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => isFinite(e.currentTarget.duration) && setDur(e.currentTarget.duration)}
            onProgress={(e) => {
              const b = e.currentTarget.buffered
              if (b.length) setBuffered(b.end(b.length - 1))
            }}
            onVolumeChange={(e) => (setVol(e.currentTarget.volume), setMuted(e.currentTarget.muted))}
            onError={() => setError('This video’s format or codec can’t play inside JARVIS.')}
          />
          {!playing && (
            <button onClick={toggle} aria-label="Play" className="absolute flex h-16 w-16 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.6)] bg-black/50 text-accent shadow-[0_0_30px_-6px_rgba(var(--accent-rgb),0.8)] backdrop-blur transition hover:scale-105">
              <Play size={26} fill="currentColor" className="ml-1" />
            </button>
          )}
          <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-4 pt-10 pb-3 transition-opacity duration-300 ${controls || !playing ? 'opacity-100' : 'opacity-0'}`}>
            <div
              ref={bar}
              className="group relative mb-2.5 h-4 cursor-pointer"
              role="slider"
              aria-label="Seek"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(t)}
              tabIndex={0}
              onPointerDown={(e) => {
                ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
                if (ref_.current) ref_.current.currentTime = seekAt(e.clientX)
              }}
              onPointerMove={(e) => {
                const r = bar.current!.getBoundingClientRect()
                setHoverT({ x: e.clientX - r.left, t: seekAt(e.clientX) })
                if (e.buttons === 1 && ref_.current) ref_.current.currentTime = seekAt(e.clientX)
              }}
              onPointerLeave={() => setHoverT(null)}
              onKeyDown={(e) => {
                if (!ref_.current) return
                if (e.key === 'ArrowLeft') ref_.current.currentTime -= 5
                if (e.key === 'ArrowRight') ref_.current.currentTime += 5
              }}
            >
              <div className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-white/15 transition-[height] group-hover:h-1.5">
                <div className="absolute inset-y-0 left-0 rounded-full bg-white/25" style={{ width: `${dur ? (buffered / dur) * 100 : 0}%` }} />
                <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)] shadow-[0_0_10px_rgba(var(--accent-rgb),0.7)]" style={{ width: `${dur ? (t / dur) * 100 : 0}%` }} />
              </div>
              <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--accent)] opacity-0 shadow-[0_0_8px_rgba(var(--accent-rgb),0.9)] transition group-hover:opacity-100" style={{ left: `${dur ? (t / dur) * 100 : 0}%` }} />
              {hoverT && (
                <div className="data pointer-events-none absolute -top-7 -translate-x-1/2 rounded-sm border border-white/15 bg-black/85 px-1.5 py-0.5 text-[11px] text-ink" style={{ left: hoverT.x }}>
                  {formatDuration(hoverT.t * 1000)}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3 text-ink">
              <button onClick={toggle} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'} title={playing ? 'Pause (Space)' : 'Play (Space)'} className="hover:text-accent">
                {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <span className="data text-[12px] text-muted">
                {formatDuration(t * 1000)} / {formatDuration(dur * 1000)}
              </span>
              <div className="ml-2 flex items-center gap-1.5">
                <button onClick={() => v && (v.muted = !v.muted)} aria-label={muted ? 'Unmute (M)' : 'Mute (M)'} title={it.hasAudio === false ? 'This video has no sound' : muted ? 'Unmute (M)' : 'Mute (M)'} className="hover:text-accent disabled:opacity-40" disabled={it.hasAudio === false}>
                  {muted || vol === 0 || it.hasAudio === false ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : vol}
                  disabled={it.hasAudio === false}
                  aria-label="Volume"
                  onChange={(e) => {
                    if (!v) return
                    v.volume = Number(e.target.value)
                    v.muted = v.volume === 0
                  }}
                  className="w-20 accent-[var(--accent)]"
                />
              </div>
              <div className="ml-auto flex items-center gap-2">
                <select
                  value={rate}
                  aria-label="Playback speed"
                  onChange={(e) => {
                    const r = Number(e.target.value)
                    setRate(r)
                    if (v) v.playbackRate = r
                  }}
                  className="hud-input !w-auto !px-1.5 !py-0.5 !text-[12px]"
                >
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <span className="data text-[11px] text-faint">
                  {it.width}×{it.height}
                  {it.codec ? ` · ${it.codec}` : ''}
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[92px_1fr] gap-2 py-1 text-[12.5px]">
      <span className="text-faint">{label}</span>
      <span className="min-w-0 break-words text-ink/90">{children}</span>
    </div>
  )
}

function Details({ it, detail, collections, allTags, cloud, onClose }: { it: MediaItem; detail: Detail | null; collections: MediaCollection[]; allTags: string[]; cloud: string; onClose: () => void }) {
  const [name, setName] = useState(it.name)
  const [desc, setDesc] = useState(it.description)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setName(it.name)
    setDesc(it.description)
  }, [it.id, it.name, it.description])
  const upd = (patch: Parameters<typeof call<'archive.update'>>[2]) => void run(call('archive.update', it.id, patch))
  const inCols = new Set(it.collections)
  return (
    <aside className="flex w-[340px] shrink-0 flex-col border-l border-white/8 bg-[rgba(3,9,15,0.85)]" aria-label="Details">
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
        <input className="hud-input w-full mb-1 !text-[14px]" value={name} aria-label="Name" onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== it.name && upd({ name })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <div className="mb-3 text-[11px] text-faint">Original file name: {it.originalName}</div>

        <div className="hud-label mb-1">Details</div>
        <Row label={it.createdFromMetadata ? 'Taken' : 'Created'}>{fmtDateTime(it.createdAt)}</Row>
        <Row label="Added">{fmtDateTime(it.addedAt)}</Row>
        {it.width && it.height && <Row label="Resolution">{`${it.width} × ${it.height} (${((it.width * it.height) / 1e6).toFixed(1)} MP)`}</Row>}
        {it.kind === 'video' && <Row label="Duration">{formatDuration(it.durationMs)}{it.hasAudio === false ? ' · no sound' : ''}</Row>}
        <Row label="Size">{formatBytes(it.size)} · {it.ext.toUpperCase()}</Row>
        {it.camera && <Row label="Camera">{it.camera}</Row>}
        <Row label="Source">{MEDIA_SOURCES.find((s) => s.id === it.source)?.label ?? it.source}</Row>
        {it.sourcePath && <Row label="Imported from"><span className="text-[11.5px] text-muted">{it.sourcePath}</span></Row>}
        <Row label="Stored">
          <button className="text-left text-[11.5px] text-muted underline decoration-dotted hover:text-accent" onClick={() => void run(call('archive.reveal', it.id))}>
            JARVIS Archive (show in Finder)
          </button>
        </Row>
        {it.status === 'error' && it.error && <div className="mt-1 text-[11.5px] text-amber">{it.error}</div>}

        <div className="hud-label mt-4 mb-1">Category</div>
        <select className="hud-input w-full !py-1.5 !text-[13px]" value={it.categoryManual ? it.category ?? '' : ''} onChange={(e) => upd({ category: e.target.value || null })} aria-label="Category">
          <option value="">Automatic{!it.categoryManual && it.category ? `: ${categoryLabel(it.category)}` : ''}</option>
          {SMART_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        {it.labels.length > 0 && <div className="mt-1.5 text-[11px] text-faint">Seen on this Mac: {it.labels.slice(0, 8).join(', ').replace(/_/g, ' ')}</div>}
        {it.analysis === 'queued' && <div className="mt-1.5 text-[11px] text-muted">Analysing on this Mac…</div>}

        <div className="hud-label mt-4 mb-1">Tags</div>
        <div className="rounded-sm border border-white/10 bg-black/25 px-2 py-1.5">
          <TagEditor tags={it.tags} suggested={it.suggested} all={allTags} onChange={(tags) => upd({ tags })} />
        </div>

        <div className="hud-label mt-4 mb-1">Description</div>
        <textarea className="hud-input w-full min-h-[64px] !text-[13px]" placeholder="What is this? (searchable)" value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== it.description && upd({ description: desc })} />
        <div className="mt-1 flex items-center gap-2 text-[11px] text-faint">
          {it.descriptionSource === 'ai' && <span className="flex items-center gap-1"><Sparkles size={10} /> Written by AI</span>}
          {cloud !== 'off' && it.kind === 'photo' && (
            <button
              className="ml-auto flex items-center gap-1 text-muted hover:text-accent disabled:opacity-40"
              disabled={busy}
              title="Sends this image (its thumbnail) to your AI provider"
              onClick={async () => {
                setBusy(true)
                await run(call('archive.describe', it.id), () => 'Description added.')
                setBusy(false)
              }}
            >
              <Sparkles size={11} /> {busy ? 'Describing…' : 'Describe with AI'}
            </button>
          )}
        </div>

        <div className="hud-label mt-4 mb-1">Collections</div>
        {collections.length ? (
          <div className="flex flex-col gap-0.5">
            {collections.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-[12.5px] text-ink/90">
                <input type="checkbox" checked={inCols.has(c.id)} onChange={(e) => void run(e.target.checked ? call('archive.addToCollection', c.id, [it.id]) : call('archive.removeFromCollection', c.id, [it.id]))} />
                {c.name}
                {detail?.suggestedCollections.some((s) => s.id === c.id) && <span className="text-[10.5px] text-accent">suggested</span>}
              </label>
            ))}
          </div>
        ) : (
          <div className="text-[12px] text-faint">No collections yet.</div>
        )}

        {detail?.text && (
          <details className="mt-4">
            <summary className="hud-label cursor-pointer">Text in this image</summary>
            <pre className="mt-1.5 max-h-48 overflow-y-auto rounded-sm border border-white/8 bg-black/30 p-2 text-[11.5px] whitespace-pre-wrap text-muted scroll-thin">{detail.text}</pre>
          </details>
        )}
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-1.5 border-t border-white/8 p-3">
        <button className="hud-btn flex items-center justify-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.openOriginal', it.id))}>
          <ExternalLink size={12} /> Open original
        </button>
        <button className="hud-btn flex items-center justify-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.export', [it.id]), (r) => (r ? `Saved to ${r.dir}` : null))}>
          <Download size={12} /> Download
        </button>
        <button className="hud-btn flex items-center justify-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.reveal', it.id))}>
          <FolderOpen size={12} /> Show in Finder
        </button>
        <button className="hud-btn flex items-center justify-center gap-1.5 !text-[11px]" title="Save a reference (not the file) in JARVIS’s memory" onClick={() => void run(call('archive.remember', it.id), (m) => m)}>
          <BrainCircuit size={12} /> Remember
        </button>
        {it.trashedAt ? (
          <button className="hud-btn col-span-2 flex items-center justify-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.restore', [it.id]), () => 'Restored.')}>
            <RotateCcw size={12} /> Restore from Trash
          </button>
        ) : (
          <button
            className="hud-btn danger col-span-2 flex items-center justify-center gap-1.5 !text-[11px]"
            onClick={async () => {
              if (await run(call('archive.trash', [it.id]), () => 'Moved to the Archive Trash.')) onClose()
            }}
          >
            <Trash2 size={12} /> Move to Trash
          </button>
        )}
      </div>
    </aside>
  )
}

/** Audio items (voiceovers, music, effects): a waveform-style stage with the native audio controls. */
function AudioStage({ it, ref_ }: { it: MediaItem; ref_: React.RefObject<HTMLAudioElement | null> }) {
  const [peaks, setPeaks] = useState<number[] | null>(null)
  useEffect(() => void call('studio.peaks', it.id).then(setPeaks, () => setPeaks(null)), [it.id])
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 p-10">
      <div className="flex h-40 w-full max-w-3xl items-center gap-[2px]" aria-hidden>
        {(peaks ?? Array.from({ length: 120 }, () => 0.08)).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 240)) === 0).map((v, i) => (
          <span key={i} className="flex-1 rounded-full bg-[var(--accent)] opacity-70" style={{ height: `${Math.max(3, v * 100)}%` }} />
        ))}
      </div>
      <audio ref={ref_} src={originalSrc(it)} controls preload="metadata" className="w-full max-w-3xl" />
      <div className="text-[12px] text-muted">
        {it.ext.toUpperCase()} · {formatDuration(it.durationMs)}
        {it.provenance?.prompt ? ` · “${it.provenance.prompt.slice(0, 120)}”` : ''}
      </div>
    </div>
  )
}
