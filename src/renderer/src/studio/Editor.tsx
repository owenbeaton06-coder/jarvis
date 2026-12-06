// Video Creation Centre → Video Editor: a real multitrack editor on the project timeline. The preview
// composites the actual project media live (same layer maths as the native renderer: fit, crop,
// transform, colour, opacity, keyframes, fades, transitions, text); the timeline edits the saved
// project state (autosaved, undoable). Renders run in the background and land in the Archive.
//
// Keys: Space play/pause · S split · ⌫ delete · D duplicate · ←/→ frame (⇧ 1 s) · +/− zoom · Home start.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Captions, Eye, EyeOff, Film, Lock, LockOpen, Pause, Play, Plus, Scissors, SkipBack, Trash2, Type, Volume2, VolumeX } from 'lucide-react'
import type { MediaItem } from '@shared/archive'
import { audioGainAt, clipDuration, clipEnd, frameSize, newClip, propAt, splitClip, timelineDuration, uid, type Clip, type Decision, type Keyframe, type StageId, type Timeline, type Track, type TrackKind, type TransitionType } from '@shared/studio'
import { call } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { originalSrc, thumbSrc, displaySrc } from '../archive/shared'
import type { ProjectState } from './useProject'
import { act, fmtSec } from './ui'

type Asset = MediaItem & { role: string }
const TRANSITIONS: TransitionType[] = ['crossfade', 'fade-black', 'slide-left', 'slide-up', 'wipe-left', 'zoom']

export function Editor({ ps, gates, onStage }: { ps: ProjectState; gates: Record<StageId, Decision | null> | null; onStage: (s: StageId) => void }) {
  const p = ps.project!
  const tl = p.timeline
  const [assets, setAssets] = useState<Asset[]>([])
  // The playhead is remembered per project.
  const tKey = `jarvis.studio.t.${p.id}`
  const [t, setT] = useState(() => Number(localStorage.getItem(tKey)) || 0)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (playing) return
    const h = setTimeout(() => localStorage.setItem(tKey, String(Math.round(t))), 300)
    return () => clearTimeout(h)
  }, [t, playing])
  const [sel, setSel] = useState<string | null>(null)
  const [pps, setPps] = useState(60)
  const clock = useRef<{ wall: number; t: number } | null>(null)
  const dur = timelineDuration(tl)
  const size = frameSize(p.aspect, p.resolution)
  const media = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets])

  const loadAssets = () => void call('studio.assets', p.id).then(setAssets, () => undefined)
  useEffect(loadAssets, [p.id, ps.jobs.length])
  useEffect(() => window.jarvis.on((e) => e.type === 'studio-changed' && e.projectId === p.id && e.what === 'assets' && loadAssets()), [p.id])

  const setTl = useCallback((f: (t: Timeline) => Timeline, history = true) => ps.update((x) => ({ timeline: f(x.timeline) }), { history }), [ps])
  const setClip = (id: string, patch: Partial<Clip>, history = true) => setTl((x) => ({ ...x, clips: x.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), history)

  // Playback clock.
  useEffect(() => {
    if (!playing) return
    clock.current = { wall: performance.now(), t }
    let raf = 0
    const tick = () => {
      const c = clock.current!
      const nt = c.t + (performance.now() - c.wall)
      if (nt >= dur) {
        setT(dur)
        setPlaying(false)
        return
      }
      setT(nt)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])
  const seek = (ms: number) => {
    const v = Math.max(0, Math.min(dur, ms))
    setT(v)
    if (clock.current) clock.current = { wall: performance.now(), t: v }
  }

  const selected = tl.clips.find((c) => c.id === sel) ?? null
  const split = () => {
    const targets = selected ? [selected] : tl.clips.filter((c) => c.start < t && clipEnd(c) > t && !tl.tracks.find((x) => x.id === c.trackId)?.locked)
    let did = false
    setTl((x) => {
      let clips = x.clips
      for (const c of targets) {
        const r = splitClip(c, t)
        if (r) {
          did = true
          clips = clips.flatMap((y) => (y.id === c.id ? r : [y]))
        }
      }
      return { ...x, clips }
    })
    if (!did) toast('Put the playhead inside a clip to split it.', 'info')
  }
  const del = () => sel && (setTl((x) => ({ ...x, clips: x.clips.filter((c) => c.id !== sel) })), setSel(null))
  const dupe = () => selected && setTl((x) => ({ ...x, clips: [...x.clips, { ...structuredClone(selected), id: uid('c'), start: clipEnd(selected) }] }))

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el?.closest('input, textarea, select, [contenteditable]')) return
      const frame = 1000 / p.fps
      if (e.key === ' ') {
        e.preventDefault()
        setPlaying((x) => (t >= dur ? (seek(0), true) : !x))
      } else if (e.key === 's' || e.key === 'S') split()
      else if ((e.key === 'Backspace' || e.key === 'Delete') && sel) {
        e.preventDefault()
        del()
      } else if (e.key === 'd' || e.key === 'D') dupe()
      else if (e.key === 'ArrowLeft') seek(t - (e.shiftKey ? 1000 : frame))
      else if (e.key === 'ArrowRight') seek(t + (e.shiftKey ? 1000 : frame))
      else if (e.key === '+' || e.key === '=') setPps((z) => Math.min(600, z * 1.25))
      else if (e.key === '-') setPps((z) => Math.max(8, z / 1.25))
      else if (e.key === 'Home') seek(0)
      else return
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const addText = (subtitle: boolean) => {
    const track = tl.tracks.find((x) => x.kind === 'text') ?? null
    if (!track) return
    setTl((x) => ({ ...x, clips: [...x.clips, newClip({ trackId: track.id, start: t, out: 3000, label: subtitle ? 'Subtitle' : 'Title', text: { body: subtitle ? 'Subtitle' : 'Title', size: subtitle ? 44 : 96, color: '#ffffff', weight: subtitle ? 'regular' : 'bold', align: 'center', box: subtitle, subtitle }, fadeIn: subtitle ? 0 : 300, fadeOut: subtitle ? 0 : 300 })] }))
  }
  /** Subtitles from voiceovers: the narration text, split into sentences and timed across each voice clip. */
  const subtitlesFromVoice = () => {
    const track = tl.tracks.find((x) => x.kind === 'text')
    if (!track) return
    const voiceTracks = new Set(tl.tracks.filter((x) => x.kind === 'audio' && (x.role === 'voice' || x.role === 'dialogue')).map((x) => x.id))
    const out: Clip[] = []
    for (const c of tl.clips.filter((x) => voiceTracks.has(x.trackId) && x.mediaId)) {
      const text = media.get(c.mediaId!)?.provenance?.prompt
      if (!text) continue
      const parts = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text]
      const total = parts.reduce((s, x) => s + x.length, 0)
      let at = c.start
      for (const part of parts) {
        const d = (clipDuration(c) * part.length) / total
        out.push(newClip({ trackId: track.id, start: Math.round(at), out: Math.round(d), label: 'Subtitle', text: { body: part, size: 44, color: '#ffffff', weight: 'regular', align: 'center', box: true, subtitle: true } }))
        at += d
      }
    }
    if (!out.length) return toast('No generated voiceovers on the voice track to caption. (Recorded or uploaded speech has no text to use.)', 'info')
    setTl((x) => ({ ...x, clips: [...x.clips.filter((c) => !(c.trackId === track.id && c.text?.subtitle)), ...out] }))
  }

  const renders = ps.jobs.filter((j) => j.kind === 'render')
  const lastRender = renders[0]
  const rendering = lastRender && ['queued', 'running'].includes(lastRender.status)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-[1.2] grid-cols-[210px_minmax(0,1fr)_270px] border-b border-white/6">
        <MediaBin assets={assets} />
        <div className="flex min-h-0 min-w-0 flex-col bg-black/40">
          <Preview tl={tl} t={t} playing={playing} media={media} size={size} />
          <div className="flex shrink-0 items-center gap-2 border-t border-white/6 px-3 py-1.5">
            <button className="text-muted hover:text-accent" onClick={() => seek(0)} aria-label="To start (Home)" title="To start (Home)">
              <SkipBack size={15} />
            </button>
            <button className="flex h-7 w-7 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.5)] text-accent hover:bg-accent-soft" onClick={() => (t >= dur && seek(0), setPlaying((x) => !x))} aria-label={playing ? 'Pause' : 'Play'} title="Play/pause (Space)" disabled={!dur}>
              {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" className="ml-0.5" />}
            </button>
            <span className="data text-[12px] whitespace-nowrap text-ink">
              {fmtSec(t)} <span className="text-faint">/ {fmtSec(dur)}</span>
            </span>
            <span className="ml-2 hidden text-[11px] whitespace-nowrap text-faint 2xl:inline">
              {size.width}×{size.height} · {p.fps} fps
            </span>
            <div className="ml-auto flex items-center gap-1.5 whitespace-nowrap [&_.hud-btn]:!px-2.5 [&_.hud-btn]:!py-1">
              {lastRender && (
                <span className="text-[11.5px] text-muted">
                  {rendering ? `Rendering ${Math.round((lastRender.progress ?? 0) * 100)}%` : lastRender.status === 'succeeded' ? (
                    <button className="text-accent underline decoration-dotted" onClick={() => useStore.setState({ centerView: 'archive', archiveFocus: { id: lastRender.outputIds[0], at: Date.now() } })}>
                      Last render ready — play it
                    </button>
                  ) : lastRender.status === 'failed' ? (
                    <span className="text-crimson" title={lastRender.error ?? ''}>Render failed</span>
                  ) : (
                    lastRender.status
                  )}
                </span>
              )}
              <button className="hud-btn !text-[10.5px]" disabled={!dur || !!rendering} onClick={() => void act(ps.flush().then(() => call('studio.render', p.id, 'preview')), 'Rendering a 720p preview in the background.')}>
                Render preview
              </button>
              <button className="hud-btn !text-[10.5px]" onClick={() => onStage('rough-cut')} title="Approve the edit (optional stage)">
                Rough cut {gates?.['rough-cut'] === 'approved' ? '✓' : ''}
              </button>
              <button
                className="hud-btn primary !text-[10.5px]"
                disabled={!dur || !!rendering}
                onClick={() => (gates?.['final-render'] === 'approved' ? void act(ps.flush().then(() => call('studio.render', p.id, 'final')), `Rendering the final ${p.resolution} video in the background.`) : onStage('final-render'))}
                title={gates?.['final-render'] === 'approved' ? 'Render the final video' : 'Approve the final render first'}
              >
                Final render
              </button>
            </div>
          </div>
        </div>
        <Inspector clip={selected} tl={tl} media={media} t={t} ps={ps} setClip={setClip} />
      </div>
      <div className="flex shrink-0 items-center gap-2 border-b border-white/6 px-3 py-1">
        <ToolBtn label="Split at playhead (S)" onClick={split}>
          <Scissors size={13} />
        </ToolBtn>
        <ToolBtn label="Delete clip (⌫)" onClick={del} disabled={!sel}>
          <Trash2 size={13} />
        </ToolBtn>
        <ToolBtn label="Add title" onClick={() => addText(false)}>
          <Type size={13} />
        </ToolBtn>
        <ToolBtn label="Add subtitle" onClick={() => addText(true)}>
          <Captions size={13} />
        </ToolBtn>
        <button className="text-[11.5px] text-muted hover:text-accent" onClick={subtitlesFromVoice}>
          Subtitles from voiceovers
        </button>
        <span className="mx-1 h-4 w-px bg-white/10" />
        {(['video', 'audio', 'text'] as TrackKind[]).map((k) => (
          <button key={k} className="text-[11.5px] text-muted hover:text-accent" onClick={() => setTl((x) => ({ ...x, tracks: [...x.tracks, { id: uid('tr'), kind: k, name: `${k[0].toUpperCase()}${k.slice(1)} ${x.tracks.filter((y) => y.kind === k).length + 1}`, muted: false, hidden: false, locked: false, ...(k === 'audio' ? { role: 'sfx' as const } : {}) }] }))}>
            + {k} track
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1 text-[11.5px] text-muted" title="Lower music while voice or dialogue plays">
          Duck music
          <select className="hud-input !w-auto !py-0 !text-[11.5px]" value={tl.duckDb} onChange={(e) => setTl((x) => ({ ...x, duckDb: Number(e.target.value) }))}>
            {[0, 6, 10, 14, 20].map((d) => (
              <option key={d} value={d}>
                {d ? `−${d} dB` : 'off'}
              </option>
            ))}
          </select>
        </label>
        <label className="ml-auto flex items-center gap-1.5 text-[11px] text-faint">
          Zoom
          <input type="range" min={8} max={600} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-28 accent-[var(--accent)]" aria-label="Timeline zoom" />
        </label>
      </div>
      <TimelineView tl={tl} t={t} pps={pps} sel={sel} setSel={setSel} seek={seek} media={media} setTl={setTl} />
    </div>
  )
}

function ToolBtn({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} title={label} aria-label={label} className="flex h-7 w-7 items-center justify-center rounded-sm text-muted hover:bg-white/5 hover:text-accent disabled:opacity-30">
      {children}
    </button>
  )
}

// ---------------------------------------------------------------- media bin

function MediaBin({ assets }: { assets: Asset[] }) {
  return (
    <div className="flex min-h-0 flex-col border-r border-white/6">
      <div className="hud-label px-3 pt-2 pb-1 !text-[9.5px]">Project media</div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2 scroll-thin">
        {!assets.length && <div className="p-2 text-[11.5px] text-faint">Add media in the Media Library, generate it in the AI Studio, or record audio in the Audio Studio.</div>}
        {assets.map((a) => (
          <div key={a.id} draggable onDragStart={(e) => e.dataTransfer.setData('application/x-jarvis-media', String(a.id))} className="flex cursor-grab items-center gap-2 rounded-[2px] border border-transparent p-1 hover:border-white/10 hover:bg-white/[0.03]" title={`${a.name} — drag onto the timeline`}>
            <div className="flex h-9 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[2px] bg-black/50">{a.hasThumb ? <img src={thumbSrc(a)} alt="" className="h-full w-full object-cover" /> : a.kind === 'audio' ? <AudioLines size={14} className="text-accent" /> : <Film size={14} className="text-faint" />}</div>
            <div className="min-w-0">
              <div className="truncate text-[11.5px] text-ink/90">{a.name}</div>
              <div className="text-[10.5px] text-faint">
                {a.role} · {a.kind === 'photo' ? 'still' : fmtSec(a.durationMs ?? 0)}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- preview

/** Visual state of a clip at timeline time t (mirrors the native renderer). */
function layerState(c: Clip, t: number) {
  const local = t - c.start
  const d = clipDuration(c)
  let scale = propAt(c, 'scale', local)
  let x = propAt(c, 'x', local)
  let y = propAt(c, 'y', local)
  const rot = propAt(c, 'rotation', local)
  let alpha = propAt(c, 'opacity', local)
  if (c.fadeIn > 0 && local < c.fadeIn) alpha *= local / c.fadeIn
  if (c.fadeOut > 0 && d - local < c.fadeOut) alpha *= Math.max(0, (d - local) / c.fadeOut)
  let wipe: number | null = null
  if (c.transition && c.transition.ms > 0 && local < c.transition.ms) {
    const q = local / c.transition.ms
    const e = q * q * (3 - 2 * q)
    if (c.transition.type === 'slide-left') x += 1 - e
    else if (c.transition.type === 'slide-up') y += 1 - e
    else if (c.transition.type === 'wipe-left') wipe = e
    else if (c.transition.type === 'zoom') {
      scale *= 1.25 - 0.25 * e
      alpha *= e
    } else alpha *= e
  }
  return { scale, x, y, rot, alpha: Math.max(0, Math.min(1, alpha)), wipe, local }
}

const Preview = memo(function Preview({ tl, t, playing, media, size }: { tl: Timeline; t: number; playing: boolean; media: Map<number, Asset>; size: { width: number; height: number } }) {
  const box = useRef<HTMLDivElement>(null)
  const [cw, setCw] = useState(0)
  const els = useRef(new Map<string, HTMLMediaElement>())
  useEffect(() => {
    const ro = new ResizeObserver(() => setCw(box.current?.clientWidth ?? 0))
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const ch = cw * (size.height / size.width)
  const vTracks = tl.tracks.filter((x) => x.kind === 'video' && !x.hidden)
  const tTracks = tl.tracks.filter((x) => x.kind === 'text' && !x.hidden)
  const active = tl.clips.filter((c) => t >= c.start && t < clipEnd(c))
  // Only clips whose media is known (the asset list loads after the timeline).
  const visual = active.filter((c) => vTracks.some((x) => x.id === c.trackId) && c.mediaId && media.has(c.mediaId) && media.get(c.mediaId)!.kind !== 'audio').sort((a, b) => vTracks.findIndex((x) => x.id === a.trackId) - vTracks.findIndex((x) => x.id === b.trackId) || a.start - b.start)
  const texts = active.filter((c) => tTracks.some((x) => x.id === c.trackId) && c.text)
  const audios = active.filter((c) => tl.tracks.find((x) => x.id === c.trackId)?.kind === 'audio' && c.mediaId && media.has(c.mediaId))

  // Keep every playing element in sync with the timeline clock.
  useEffect(() => {
    for (const c of [...visual, ...audios]) {
      const el = els.current.get(c.id)
      if (!el) continue
      const want = (c.in + (t - c.start) * c.speed) / 1000
      const track = tl.tracks.find((x) => x.id === c.trackId)!
      el.playbackRate = c.speed
      el.muted = track.muted
      el.volume = Math.min(1, audioGainAt(tl, c, t))
      if (playing) {
        if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want
        if (el.paused) void el.play().catch(() => undefined)
      } else {
        if (!el.paused) el.pause()
        if (Math.abs(el.currentTime - want) > 0.04) el.currentTime = want
      }
    }
  })

  const ref = (id: string) => (el: HTMLMediaElement | null) => {
    if (el) els.current.set(id, el)
    else els.current.delete(id)
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-3">
      <div ref={box} className="relative w-full max-w-full overflow-hidden bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.06)]" style={{ aspectRatio: `${size.width} / ${size.height}`, maxHeight: '100%', width: `min(100%, calc((100vh - 420px) * ${size.width / size.height}))` }}>
        {cw > 0 &&
          visual.map((c) => {
            const it = media.get(c.mediaId!)!
            const s = layerState(c, t)
            const sw = it.width || 1920
            const sh = it.height || 1080
            const cropW = sw * Math.max(0.05, 1 - c.crop.l - c.crop.r)
            const cropH = sh * Math.max(0.05, 1 - c.crop.t - c.crop.b)
            const fit = Math.min(cw / cropW, ch / cropH) * s.scale
            const ew = sw * fit
            const eh = sh * fit
            const ox = (c.crop.l * sw + cropW / 2) * fit
            const oy = (c.crop.t * sh + cropH / 2) * fit
            const style: React.CSSProperties = {
              position: 'absolute',
              left: cw / 2 + s.x * cw - ox,
              top: ch / 2 + s.y * ch - oy,
              width: ew,
              height: eh,
              maxWidth: 'none',
              transformOrigin: `${ox}px ${oy}px`,
              transform: `rotate(${s.rot}deg)`,
              clipPath: `inset(${c.crop.t * 100}% ${c.crop.r * 100}% ${c.crop.b * 100}% ${c.crop.l * 100}%)`,
              opacity: s.alpha,
              filter: `brightness(${1 + c.brightness}) contrast(${c.contrast}) saturate(${c.saturation})`
            }
            return (
              <div key={c.id} className="absolute inset-0" style={s.wipe !== null ? { clipPath: `inset(0 0 0 ${(1 - s.wipe) * 100}%)` } : undefined}>
                {it.kind === 'video' ? <video ref={ref(c.id)} src={originalSrc(it)} style={style} preload="auto" playsInline muted={false} onLoadedMetadata={(e) => (e.currentTarget.currentTime = (c.in + (t - c.start) * c.speed) / 1000)} /> : <img src={displaySrc(it)} alt="" style={style} draggable={false} />}
              </div>
            )
          })}
        {cw > 0 &&
          texts.map((c) => {
            const s = layerState(c, t)
            const tx = c.text!
            const k = ch / 1080
            return (
              <div
                key={c.id}
                className="pointer-events-none absolute whitespace-pre-wrap"
                style={{
                  ...(tx.subtitle ? { left: '50%', bottom: `${9}%`, transform: 'translateX(-50%)' } : { left: cw / 2 + s.x * cw, top: ch / 2 + s.y * ch, transform: 'translate(-50%, -50%)' }),
                  maxWidth: '86%',
                  fontSize: tx.size * k,
                  fontWeight: tx.weight === 'bold' ? 700 : 500,
                  color: tx.color,
                  textAlign: tx.align,
                  opacity: s.alpha,
                  lineHeight: 1.2,
                  fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
                  ...(tx.box ? { background: 'rgba(0,0,0,0.6)', padding: `${10 * k}px ${18 * k}px`, borderRadius: 10 * k } : { textShadow: `0 ${1.5 * k}px ${4 * k}px rgba(0,0,0,0.75)` })
                }}
              >
                {tx.body}
              </div>
            )
          })}
        {audios.map((c) => (
          <audio key={c.id} ref={ref(c.id)} src={originalSrc(media.get(c.mediaId!)!)} preload="auto" />
        ))}
        {!tl.clips.length && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[13px] text-faint">Drag media from the left onto the timeline below.</div>}
      </div>
    </div>
  )
})

// ---------------------------------------------------------------- timeline

const HEAD = 148
function TimelineView({ tl, t, pps, sel, setSel, seek, media, setTl }: { tl: Timeline; t: number; pps: number; sel: string | null; setSel: (id: string | null) => void; seek: (ms: number) => void; media: Map<number, Asset>; setTl: (f: (t: Timeline) => Timeline, history?: boolean) => void }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'l' | 'r'; x0: number; orig: Clip; trackId: string } | null>(null)
  const [draft, setDraft] = useState<Clip | null>(null)
  const dur = Math.max(timelineDuration(tl), 10000)
  const width = (dur / 1000 + 8) * pps
  const msAt = (clientX: number) => {
    const r = scroller.current!.getBoundingClientRect()
    return Math.max(0, ((clientX - r.left - HEAD + scroller.current!.scrollLeft) / pps) * 1000)
  }
  const edges = useMemo(() => tl.clips.flatMap((c) => (c.id === drag?.id ? [] : [c.start, clipEnd(c)])), [tl.clips, drag?.id])
  const snap = (ms: number) => {
    const tol = (8 / pps) * 1000
    for (const e of [0, t, ...edges]) if (Math.abs(e - ms) < tol) return e
    return ms
  }
  const sourceMax = (c: Clip) => {
    const it = c.mediaId ? media.get(c.mediaId) : null
    return it && it.kind !== 'photo' && it.durationMs ? it.durationMs : Infinity
  }

  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => {
      const d = ((e.clientX - drag.x0) / pps) * 1000
      const o = drag.orig
      let c = { ...o }
      if (drag.mode === 'move') {
        const s = snap(Math.max(0, o.start + d))
        const end = snap(s + clipDuration(o))
        c.start = Math.abs(end - (o.start + d + clipDuration(o))) < Math.abs(s - (o.start + d)) ? end - clipDuration(o) : s
        // Vertical: move to another track of the same kind under the pointer.
        const lane = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-track]') as HTMLElement | null
        const tr = lane && tl.tracks.find((x) => x.id === lane.dataset.track)
        const kind = tl.tracks.find((x) => x.id === o.trackId)?.kind
        if (tr && tr.kind === kind && !tr.locked) c.trackId = tr.id
      } else if (drag.mode === 'l') {
        const ns = snap(Math.max(0, Math.min(o.start + d, clipEnd(o) - 100)))
        const din = (ns - o.start) * o.speed
        if (o.in + din < 0) c = { ...o, start: o.start - o.in / o.speed, in: 0 }
        else c = { ...o, start: ns, in: o.in + din }
      } else {
        const ne = snap(Math.max(o.start + 100, clipEnd(o) + d))
        c = { ...o, out: Math.min(sourceMax(o), o.in + (ne - o.start) * o.speed) }
      }
      setDraft(c)
    }
    const up = () => {
      setDrag(null)
      setDraft((d) => {
        if (d) setTl((x) => ({ ...x, clips: x.clips.map((c) => (c.id === d.id ? d : c)) }))
        return null
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [drag])

  const onDrop = (e: React.DragEvent, track: Track) => {
    const id = Number(e.dataTransfer.getData('application/x-jarvis-media'))
    const it = media.get(id)
    if (!it) return
    e.preventDefault()
    const want: TrackKind = it.kind === 'audio' ? 'audio' : 'video'
    const target = track.kind === want && !track.locked ? track : tl.tracks.find((x) => x.kind === want && !x.locked)
    if (!target) return
    const start = snap(msAt(e.clientX))
    const out = it.kind === 'photo' ? 4000 : it.durationMs ?? 4000
    setTl((x) => ({ ...x, clips: [...x.clips, newClip({ trackId: target.id, mediaId: id, start, out, label: it.name, source: it.kind === 'photo' ? 'image' : it.kind === 'audio' ? 'audio' : 'video', volume: it.kind === 'video' && target.kind === 'video' ? 1 : 1 })] }))
  }

  const ticks = []
  const step = pps > 120 ? 1 : pps > 40 ? 2 : pps > 15 ? 5 : 10
  for (let s = 0; s <= dur / 1000 + 8; s += step) ticks.push(s)

  return (
    <div ref={scroller} className="relative min-h-[190px] flex-1 overflow-auto bg-[rgba(3,7,11,0.85)] scroll-thin" onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}>
      <div style={{ width: width + HEAD }} className="relative">
        {/* Ruler */}
        <div className="sticky top-0 z-20 flex h-6 border-b border-white/8 bg-[rgba(5,10,16,0.97)]">
          <div className="sticky left-0 z-10 shrink-0 border-r border-white/8 bg-[rgba(5,10,16,0.97)]" style={{ width: HEAD }} />
          <div
            className="relative flex-1 cursor-col-resize"
            onPointerDown={(e) => {
              seek(msAt(e.clientX))
              const mv = (ev: PointerEvent) => seek(msAt(ev.clientX))
              window.addEventListener('pointermove', mv)
              window.addEventListener('pointerup', () => window.removeEventListener('pointermove', mv), { once: true })
            }}
          >
            {ticks.map((s) => (
              <div key={s} className="absolute top-0 h-full border-l border-white/12 pl-1 text-[9.5px] text-faint" style={{ left: s * pps }}>
                {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
              </div>
            ))}
          </div>
        </div>
        {tl.tracks.map((tr) => (
          <div key={tr.id} className="flex border-b border-white/[0.05]" style={{ height: tr.kind === 'text' ? 34 : 54 }}>
            <TrackHead tr={tr} setTl={setTl} canDelete={!tl.clips.some((c) => c.trackId === tr.id)} />
            <div data-track={tr.id} className={`relative flex-1 ${tr.locked ? 'bg-white/[0.015]' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, tr)}>
              {tl.clips
                .filter((c) => (draft?.id === c.id ? draft.trackId : c.trackId) === tr.id)
                .map((c0) => {
                  const c = draft?.id === c0.id ? draft : c0
                  const it = c.mediaId ? media.get(c.mediaId) : undefined
                  return (
                    <ClipBox
                      key={c.id}
                      c={c}
                      it={it}
                      kind={tr.kind}
                      pps={pps}
                      selected={sel === c.id}
                      muted={tr.muted || tr.hidden}
                      onDown={(e, mode) => {
                        if (tr.locked) return
                        e.stopPropagation()
                        setSel(c.id)
                        setDrag({ id: c.id, mode, x0: e.clientX, orig: c0, trackId: tr.id })
                      }}
                    />
                  )
                })}
            </div>
          </div>
        ))}
        <div className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-[var(--accent)] shadow-[0_0_6px_rgba(var(--accent-rgb),0.9)]" style={{ left: HEAD + (t / 1000) * pps }}>
          <div className="-ml-[5px] h-2.5 w-[11px] rounded-b-sm bg-[var(--accent)]" />
        </div>
      </div>
    </div>
  )
}

function TrackHead({ tr, setTl, canDelete }: { tr: Track; setTl: (f: (t: Timeline) => Timeline) => void; canDelete: boolean }) {
  const set = (patch: Partial<Track>) => setTl((x) => ({ ...x, tracks: x.tracks.map((y) => (y.id === tr.id ? { ...y, ...patch } : y)) }))
  return (
    <div className="sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-white/8 bg-[rgba(6,12,19,0.98)] px-2" style={{ width: HEAD }}>
      <span className="text-faint">{tr.kind === 'video' ? <Film size={11} /> : tr.kind === 'audio' ? <AudioLines size={11} /> : <Type size={11} />}</span>
      <input className="min-w-0 flex-1 bg-transparent text-[11.5px] text-ink/85 outline-none" value={tr.name} onChange={(e) => set({ name: e.target.value })} aria-label="Track name" />
      {tr.kind === 'audio' && (
        <select className="w-[46px] bg-transparent text-[9.5px] text-faint outline-none" value={tr.role ?? 'sfx'} onChange={(e) => set({ role: e.target.value as Track['role'] })} title="Track role (music ducks under voice)" aria-label="Track role">
          <option value="voice">voice</option>
          <option value="dialogue">dialog</option>
          <option value="music">music</option>
          <option value="sfx">sfx</option>
        </select>
      )}
      {tr.kind !== 'text' && (
        <button className={tr.muted ? 'text-amber' : 'text-faint hover:text-ink'} onClick={() => set({ muted: !tr.muted })} title={tr.muted ? 'Unmute' : 'Mute'} aria-label="Mute track">
          {tr.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
        </button>
      )}
      {tr.kind !== 'audio' && (
        <button className={tr.hidden ? 'text-amber' : 'text-faint hover:text-ink'} onClick={() => set({ hidden: !tr.hidden })} title={tr.hidden ? 'Show' : 'Hide'} aria-label="Hide track">
          {tr.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
        </button>
      )}
      <button className={tr.locked ? 'text-amber' : 'text-faint hover:text-ink'} onClick={() => set({ locked: !tr.locked })} title={tr.locked ? 'Unlock' : 'Lock'} aria-label="Lock track">
        {tr.locked ? <Lock size={11} /> : <LockOpen size={11} />}
      </button>
      {canDelete && (
        <button className="text-faint hover:text-crimson" onClick={() => setTl((x) => ({ ...x, tracks: x.tracks.filter((y) => y.id !== tr.id) }))} title="Delete empty track" aria-label="Delete track">
          <Trash2 size={10} />
        </button>
      )}
    </div>
  )
}

const peaksCache = new Map<number, Promise<number[] | null>>()
function usePeaks(id: number | null | undefined) {
  const [p, setP] = useState<number[] | null>(null)
  useEffect(() => {
    if (!id) return
    if (!peaksCache.has(id)) peaksCache.set(id, call('studio.peaks', id).catch(() => null))
    void peaksCache.get(id)!.then(setP)
  }, [id])
  return p
}

function ClipBox({ c, it, kind, pps, selected, muted, onDown }: { c: Clip; it?: Asset; kind: TrackKind; pps: number; selected: boolean; muted: boolean; onDown: (e: React.PointerEvent, mode: 'move' | 'l' | 'r') => void }) {
  const peaks = usePeaks(it && (it.kind === 'audio' || (it.kind === 'video' && it.hasAudio)) && kind === 'audio' ? it.id : null)
  const w = Math.max(6, (clipDuration(c) / 1000) * pps)
  const tone = kind === 'audio' ? 'bg-[rgba(0,168,136,0.22)] border-[rgba(0,168,136,0.55)]' : kind === 'text' ? 'bg-[rgba(231,102,36,0.2)] border-[rgba(231,102,36,0.55)]' : 'bg-[rgba(var(--accent-rgb),0.16)] border-[rgba(var(--accent-rgb),0.5)]'
  let wave: ReactNode = null
  if (peaks && it?.durationMs) {
    const n = peaks.length
    const a = Math.floor((c.in / it.durationMs) * n)
    const b = Math.max(a + 1, Math.ceil((c.out / it.durationMs) * n))
    const seg = peaks.slice(a, b)
    const pts = seg.map((v, i) => `${(i / Math.max(1, seg.length - 1)) * 100},${50 - v * 45} `).join('') + seg.map((v, i) => `${((seg.length - 1 - i) / Math.max(1, seg.length - 1)) * 100},${50 + seg[seg.length - 1 - i] * 45} `).join('')
    wave = (
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <polygon points={pts} fill="rgba(0,168,136,0.55)" />
      </svg>
    )
  }
  return (
    <div
      className={`group absolute top-1 bottom-1 cursor-grab overflow-hidden rounded-[3px] border ${tone} ${selected ? 'ring-2 ring-[var(--accent)]' : ''} ${muted ? 'opacity-40' : ''}`}
      style={{ left: (c.start / 1000) * pps, width: w, backgroundImage: kind === 'video' && it?.hasThumb ? `url(${thumbSrc(it)})` : undefined, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }}
      onPointerDown={(e) => onDown(e, 'move')}
      title={c.label}
    >
      {wave}
      {c.transition && <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-white/30 to-transparent" style={{ width: Math.min(w, (c.transition.ms / 1000) * pps) }} />}
      <div className="relative truncate bg-gradient-to-b from-black/70 to-transparent px-1.5 text-[10.5px] text-white/90">
        {kind === 'text' ? c.text?.body : c.label}
        {c.speed !== 1 ? ` · ${c.speed}×` : ''}
        {c.keyframes.length ? ' · ◆' : ''}
      </div>
      <div className="absolute top-0 left-0 h-full w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40" onPointerDown={(e) => onDown(e, 'l')} />
      <div className="absolute top-0 right-0 h-full w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40" onPointerDown={(e) => onDown(e, 'r')} />
    </div>
  )
}

// ---------------------------------------------------------------- inspector

function Inspector({ clip, tl, media, t, ps, setClip }: { clip: Clip | null; tl: Timeline; media: Map<number, Asset>; t: number; ps: ProjectState; setClip: (id: string, p: Partial<Clip>, history?: boolean) => void }) {
  if (!clip) return <div className="border-l border-white/6 p-3 text-[12px] text-faint">Select a clip to edit it. Drag clips to move, drag their edges to trim, S to split at the playhead.</div>
  const tr = tl.tracks.find((x) => x.id === clip.trackId)
  const it = clip.mediaId ? media.get(clip.mediaId) : undefined
  const visual = tr?.kind !== 'audio'
  const audible = tr?.kind === 'audio' || (tr?.kind === 'video' && it?.kind === 'video')
  const local = t - clip.start
  const num = (label: string, key: keyof Clip, min: number, max: number, step: number, fmt?: (v: number) => string) => (
    <Slider key={String(key)} label={label} value={clip[key] as number} min={min} max={max} step={step} fmt={fmt} onStart={ps.checkpoint} onChange={(v) => setClip(clip.id, { [key]: v } as Partial<Clip>, false)} />
  )
  const addKey = (prop: Keyframe['prop']) => {
    if (local < 0 || local > clipDuration(clip)) return toast('Move the playhead over this clip to add a keyframe there.', 'info')
    const v = propAt(clip, prop, local)
    setClip(clip.id, { keyframes: [...clip.keyframes.filter((k) => !(k.prop === prop && Math.abs(k.t - local) < 20)), { t: Math.round(local), prop, v }] })
  }
  return (
    <div className="min-h-0 space-y-3 overflow-y-auto border-l border-white/6 p-3 text-[12px] scroll-thin">
      <div>
        <div className="truncate text-[13px] text-ink">{clip.text ? 'Text' : clip.label}</div>
        <div className="text-[11px] text-faint">
          {tr?.name} · starts {fmtSec(clip.start)} · {fmtSec(clipDuration(clip))}
          {it?.provenance?.generated ? ` · generated with ${it.provenance.provider}` : ''}
        </div>
      </div>
      {clip.text && (
        <Group title="Text">
          <textarea className="hud-input w-full !py-1 !text-[12.5px]" rows={3} value={clip.text.body} onFocus={ps.checkpoint} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, body: e.target.value }, label: e.target.value.slice(0, 40) }, false)} />
          <Slider label="Size" value={clip.text.size} min={16} max={220} step={2} onStart={ps.checkpoint} onChange={(v) => setClip(clip.id, { text: { ...clip.text!, size: v } }, false)} />
          <div className="flex flex-wrap items-center gap-2">
            <input type="color" value={clip.text.color} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, color: e.target.value } })} aria-label="Text colour" />
            <select className="hud-input !w-auto !py-0.5 !text-[11.5px]" value={clip.text.weight} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, weight: e.target.value as 'bold' } })}>
              <option value="regular">Regular</option>
              <option value="bold">Bold</option>
            </select>
            <select className="hud-input !w-auto !py-0.5 !text-[11.5px]" value={clip.text.align} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, align: e.target.value as 'center' } })}>
              <option value="left">Left</option>
              <option value="center">Centre</option>
              <option value="right">Right</option>
            </select>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={clip.text.box} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, box: e.target.checked } })} /> Box
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={clip.text.subtitle} onChange={(e) => setClip(clip.id, { text: { ...clip.text!, subtitle: e.target.checked } })} /> Subtitle position
            </label>
          </div>
        </Group>
      )}
      {visual && (
        <Group title="Transform">
          {num('Position X', 'x', -1, 1, 0.01, (v) => v.toFixed(2))}
          {num('Position Y', 'y', -1, 1, 0.01, (v) => v.toFixed(2))}
          {num('Scale', 'scale', 0.1, 4, 0.01, (v) => `${Math.round(v * 100)}%`)}
          {num('Rotation', 'rotation', -180, 180, 1, (v) => `${v}°`)}
          {num('Opacity', 'opacity', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`)}
        </Group>
      )}
      {visual && !clip.text && (
        <>
          <Group title="Crop">
            {(['l', 't', 'r', 'b'] as const).map((k) => (
              <Slider key={k} label={{ l: 'Left', t: 'Top', r: 'Right', b: 'Bottom' }[k]} value={clip.crop[k]} min={0} max={0.45} step={0.005} fmt={(v) => `${Math.round(v * 100)}%`} onStart={ps.checkpoint} onChange={(v) => setClip(clip.id, { crop: { ...clip.crop, [k]: v } }, false)} />
            ))}
          </Group>
          <Group title="Colour">
            {num('Brightness', 'brightness', -0.5, 0.5, 0.01, (v) => v.toFixed(2))}
            {num('Contrast', 'contrast', 0.5, 2, 0.01, (v) => v.toFixed(2))}
            {num('Saturation', 'saturation', 0, 2, 0.01, (v) => v.toFixed(2))}
          </Group>
        </>
      )}
      {it && it.kind !== 'photo' && (
        <Group title="Speed">
          <Slider label="Speed" value={clip.speed} min={0.25} max={4} step={0.05} fmt={(v) => `${v.toFixed(2)}×`} onStart={ps.checkpoint} onChange={(v) => setClip(clip.id, { speed: v }, false)} />
        </Group>
      )}
      {audible && (
        <Group title="Audio">
          {num('Volume', 'volume', 0, 2, 0.01, (v) => `${Math.round(v * 100)}%`)}
        </Group>
      )}
      <Group title="Fades & transition">
        {num('Fade in', 'fadeIn', 0, 3000, 50, (v) => `${(v / 1000).toFixed(2)}s`)}
        {num('Fade out', 'fadeOut', 0, 3000, 50, (v) => `${(v / 1000).toFixed(2)}s`)}
        {visual && (
          <div className="flex items-center gap-2">
            <select className="hud-input !w-auto !py-0.5 !text-[11.5px]" value={clip.transition?.type ?? ''} onChange={(e) => setClip(clip.id, { transition: e.target.value ? { type: e.target.value as TransitionType, ms: clip.transition?.ms ?? 600 } : null })} aria-label="Transition in">
              <option value="">No transition in</option>
              {TRANSITIONS.map((x) => (
                <option key={x} value={x}>
                  {x.replace('-', ' ')}
                </option>
              ))}
            </select>
            {clip.transition && <input className="hud-input !w-20 !py-0.5 !text-[11.5px]" type="number" min={100} max={5000} step={100} value={clip.transition.ms} onChange={(e) => setClip(clip.id, { transition: { ...clip.transition!, ms: Number(e.target.value) || 600 } })} aria-label="Transition milliseconds" />}
          </div>
        )}
      </Group>
      <Group title="Keyframes">
        <div className="flex flex-wrap gap-1">
          {([...(visual ? ['opacity', 'scale', 'x', 'y', 'rotation'] : []), ...(audible ? ['volume'] : [])] as Keyframe['prop'][]).map((pr) => (
            <button key={pr} className="arc-chip suggest !cursor-pointer" onClick={() => addKey(pr)} title="Add a keyframe at the playhead with the current value">
              <Plus size={9} /> {pr}
            </button>
          ))}
        </div>
        {clip.keyframes.length > 0 && (
          <div className="mt-1 space-y-0.5">
            {[...clip.keyframes]
              .sort((a, b) => a.prop.localeCompare(b.prop) || a.t - b.t)
              .map((k, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[11.5px]">
                  <span className="w-14 text-faint">{k.prop}</span>
                  <span className="data w-12 text-muted">{fmtSec(k.t)}</span>
                  <input className="hud-input !w-16 !py-0 !text-[11.5px]" type="number" step={0.05} value={k.v} onChange={(e) => setClip(clip.id, { keyframes: clip.keyframes.map((x) => (x === k ? { ...x, v: Number(e.target.value) } : x)) })} aria-label={`${k.prop} value`} />
                  <button className="text-faint hover:text-crimson" onClick={() => setClip(clip.id, { keyframes: clip.keyframes.filter((x) => x !== k) })} aria-label="Remove keyframe">
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
          </div>
        )}
      </Group>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5 border-t border-white/6 pt-2">
      <div className="text-[10px] tracking-[0.14em] text-faint uppercase">{title}</div>
      {children}
    </div>
  )
}

function Slider({ label, value, min, max, step, fmt, onChange, onStart }: { label: string; value: number; min: number; max: number; step: number; fmt?: (v: number) => string; onChange: (v: number) => void; onStart: () => void }) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-[70px] shrink-0 text-faint">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onPointerDown={onStart} onKeyDown={onStart} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" aria-label={label} />
      <span className="data w-12 text-right text-[11px] text-muted">{fmt ? fmt(value) : value}</span>
    </label>
  )
}
