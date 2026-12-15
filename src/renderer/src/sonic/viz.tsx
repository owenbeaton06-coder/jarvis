// Sonic Intelligence visualisations: interactive waveform (seek, hover readout, markers), frequency
// spectrum (log axis, hover note/frequency/level, partial markers, filter curves), spectrogram (one-hue
// magnitude ramp, hover time/frequency/level), pitch track, multitrack timeline and an editable piano roll.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clock, freqNote, hz, noteName, ramp, trackColor } from './audio'

const AXIS = 'rgba(255,255,255,0.08)'
const TEXT = '#9c9c9c'
const INK = '#efefef'

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const paint = () => {
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      const h = c.clientHeight
      if (!w || !h) return
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
      const ctx = c.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      draw(ctx, w, h)
    }
    paint()
    const ro = new ResizeObserver(paint)
    ro.observe(c)
    return () => ro.disconnect()
  }, deps)
  return ref
}

const Tip = ({ x, y, children }: { x: number; y: number; children: ReactNode }) => (
  <div className="pointer-events-none absolute z-10 rounded-sm border border-white/15 bg-[#0b1220]/95 px-2 py-1 text-[10.5px] whitespace-nowrap text-ink shadow-lg tabular-nums" style={{ left: x + 12, top: Math.max(0, y - 30) }}>
    {children}
  </div>
)

// ---------------------------------------------------------------- waveform
export function Waveform({
  peaks,
  duration,
  color = '#338ced',
  height = 96,
  playhead = null,
  onSeek,
  markers = [],
  regions = [],
  label,
  testid
}: {
  peaks: [number, number][]
  duration: number
  color?: string
  height?: number
  playhead?: number | null
  onSeek?: (t: number) => void
  markers?: { t: number; label?: string }[]
  regions?: { start: number; end: number; label: string }[]
  label?: string
  testid?: string
}) {
  const [hover, setHover] = useState<{ x: number; y: number; t: number; amp: [number, number] } | null>(null)
  const ref = useCanvas(
    (ctx, w, h) => {
      const mid = h / 2
      ctx.strokeStyle = AXIS
      ctx.beginPath()
      ctx.moveTo(0, mid)
      ctx.lineTo(w, mid)
      ctx.stroke()
      regions.forEach((r, i) => {
        ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)'
        ctx.fillRect((r.start / duration) * w, 0, ((r.end - r.start) / duration) * w, h)
        ctx.fillStyle = TEXT
        ctx.font = '9px ui-sans-serif, system-ui'
        ctx.fillText(r.label, (r.start / duration) * w + 3, 10)
      })
      ctx.fillStyle = color
      const n = peaks.length || 1
      for (let x = 0; x < w; x++) {
        const i0 = Math.floor((x / w) * n)
        const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * n))
        let lo = 0
        let hi = 0
        for (let i = i0; i < i1 && i < peaks.length; i++) {
          lo = Math.min(lo, peaks[i][0])
          hi = Math.max(hi, peaks[i][1])
        }
        const y0 = mid - hi * (mid - 2)
        const y1 = mid - lo * (mid - 2)
        ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0))
      }
      ctx.strokeStyle = 'rgba(239,239,239,0.35)'
      for (const m of markers) {
        const x = (m.t / duration) * w
        ctx.beginPath()
        ctx.setLineDash([2, 3])
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }
      ctx.setLineDash([])
    },
    [peaks, duration, color, markers.length, regions.length]
  )
  const box = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={box}
      className={`relative w-full select-none ${onSeek ? 'cursor-pointer' : ''}`}
      style={{ height }}
      data-testid={testid}
      role="img"
      aria-label={label ?? `Waveform, ${duration.toFixed(2)} seconds`}
      onMouseMove={(e) => {
        const r = box.current!.getBoundingClientRect()
        const f = (e.clientX - r.left) / r.width
        const i = Math.min(peaks.length - 1, Math.max(0, Math.floor(f * peaks.length)))
        setHover({ x: e.clientX - r.left, y: e.clientY - r.top, t: f * duration, amp: peaks[i] ?? [0, 0] })
      }}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => {
        if (!onSeek) return
        const r = box.current!.getBoundingClientRect()
        onSeek(((e.clientX - r.left) / r.width) * duration)
      }}
    >
      <canvas ref={ref} className="h-full w-full" />
      {playhead !== null && <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#efefef]" style={{ left: `${Math.min(100, (playhead / Math.max(duration, 1e-9)) * 100)}%` }} />}
      {hover && (
        <>
          <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/30" style={{ left: hover.x }} />
          <Tip x={hover.x} y={hover.y}>
            {clock(hover.t)} · peak {Math.max(Math.abs(hover.amp[0]), Math.abs(hover.amp[1])) > 0 ? `${(20 * Math.log10(Math.max(Math.abs(hover.amp[0]), Math.abs(hover.amp[1])))).toFixed(1)} dBFS` : 'silence'}
          </Tip>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- spectrum
const logX = (f: number, w: number, fmax: number) => (Math.log10(Math.max(20, f) / 20) / Math.log10(fmax / 20)) * w
export function SpectrumPlot({
  data,
  partials = [],
  curve,
  compare,
  height = 150,
  testid
}: {
  data: { f: number; db: number }[]
  partials?: { freq: number; db: number; note?: string }[]
  curve?: { f: number; db: number }[]
  compare?: { f: number; db: number }[]
  height?: number
  testid?: string
}) {
  const [hover, setHover] = useState<{ x: number; y: number; f: number } | null>(null)
  const W = 600
  const H = height
  const pad = { l: 30, r: 6, t: 8, b: 18 }
  const fmax = Math.max(1000, ...data.map((d) => d.f), ...(curve ?? []).map((d) => d.f))
  const lo = curve ? -36 : -90
  const hi = curve ? 18 : 0
  const X = (f: number) => pad.l + logX(f, W - pad.l - pad.r, fmax)
  const Y = (db: number) => pad.t + ((hi - Math.max(lo, Math.min(hi, db))) / (hi - lo)) * (H - pad.t - pad.b)
  const path = (d: { f: number; db: number }[]) => d.map((p, i) => `${i ? 'L' : 'M'}${X(p.f).toFixed(1)},${Y(p.db).toFixed(1)}`).join('')
  const ticks = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter((f) => f < fmax)
  const near = (arr: { f: number; db: number }[], f: number) => arr.reduce((b, p) => (Math.abs(Math.log(p.f / f)) < Math.abs(Math.log(b.f / f)) ? p : b), arr[0])
  const at = hover ? (curve ? near(curve, hover.f) : data.length ? near(data, hover.f) : null) : null
  return (
    <div className="relative" data-testid={testid}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={curve ? 'Filter magnitude response' : 'Frequency spectrum'}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          const f = 20 * Math.pow(fmax / 20, Math.max(0, px - pad.l) / (W - pad.l - pad.r))
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top, f })
        }}
        onMouseLeave={() => setHover(null)}
      >
        {[lo, (lo + hi) / 2, hi].map((d) => (
          <g key={d}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(d)} y2={Y(d)} stroke={AXIS} />
            <text x={pad.l - 4} y={Y(d) + 3} fontSize="9" fill={TEXT} textAnchor="end">
              {d}
            </text>
          </g>
        ))}
        {ticks.map((f) => (
          <text key={f} x={X(f)} y={H - 5} fontSize="9" fill={TEXT} textAnchor="middle">
            {f >= 1000 ? `${f / 1000}k` : f}
          </text>
        ))}
        {compare && <path d={path(compare)} fill="none" stroke="#e76624" strokeWidth="1.5" strokeOpacity="0.85" />}
        {!curve && <path d={path(data)} fill="none" stroke="#338ced" strokeWidth="2" />}
        {curve && <path d={path(curve)} fill="none" stroke="#338ced" strokeWidth="2" />}
        {partials.slice(0, 12).map((p, i) => (
          <g key={i}>
            <circle cx={X(p.freq)} cy={Y(p.db)} r="4" fill="#efefef" stroke="#060b12" strokeWidth="2" />
            {i < 4 && (
              <text x={X(p.freq) + 5} y={Y(p.db) - 5} fontSize="9" fill={INK}>
                {p.note ?? hz(p.freq)}
              </text>
            )}
          </g>
        ))}
        {hover && <line x1={X(hover.f)} x2={X(hover.f)} y1={pad.t} y2={H - pad.b} stroke="rgba(255,255,255,0.3)" />}
      </svg>
      {hover && at && (
        <Tip x={hover.x} y={hover.y}>
          {hz(hover.f)} ({freqNote(hover.f)}) · {at.db.toFixed(1)} dB
        </Tip>
      )}
      {compare && (
        <div className="mt-1 flex gap-3 text-[10px] text-faint">
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 bg-[#338ced]" /> final
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 bg-[#e76624]" /> original
          </span>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- spectrogram
export function Spectrogram({ db, times, freqs, height = 150, testid }: { db: number[][]; times: number[]; freqs: number[]; height?: number; testid?: string }) {
  const [hover, setHover] = useState<{ x: number; y: number; i: number; j: number } | null>(null)
  const range = useMemo(() => {
    let mx = -Infinity
    for (const col of db) for (const v of col) if (v > mx) mx = v
    return { hi: mx, lo: mx - 80 }
  }, [db])
  const ref = useCanvas(
    (ctx, w, h) => {
      const nt = db.length
      const nf = db[0]?.length ?? 0
      if (!nt || !nf) return
      const img = ctx.createImageData(nt, nf)
      for (let i = 0; i < nt; i++)
        for (let j = 0; j < nf; j++) {
          const [r, g, b] = ramp((db[i][j] - range.lo) / (range.hi - range.lo))
          const o = ((nf - 1 - j) * nt + i) * 4
          img.data[o] = r
          img.data[o + 1] = g
          img.data[o + 2] = b
          img.data[o + 3] = 255
        }
      const off = document.createElement('canvas')
      off.width = nt
      off.height = nf
      off.getContext('2d')!.putImageData(img, 0, 0)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(off, 0, 0, w, h)
    },
    [db, range.hi]
  )
  const box = useRef<HTMLDivElement>(null)
  const v = hover ? db[hover.i]?.[hover.j] : null
  return (
    <div className="relative">
      <div
        ref={box}
        className="relative w-full overflow-hidden rounded-sm"
        style={{ height }}
        data-testid={testid}
        role="img"
        aria-label={`Spectrogram, ${times.at(-1)?.toFixed(1) ?? 0} seconds, ${hz(freqs[0] ?? 0)} to ${hz(freqs.at(-1) ?? 0)}`}
        onMouseMove={(e) => {
          const r = box.current!.getBoundingClientRect()
          const i = Math.min(db.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * db.length)))
          const j = Math.min(freqs.length - 1, Math.max(0, Math.floor((1 - (e.clientY - r.top) / r.height) * freqs.length)))
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top, i, j })
        }}
        onMouseLeave={() => setHover(null)}
      >
        <canvas ref={ref} className="h-full w-full" />
        {hover && v !== null && v !== undefined && (
          <Tip x={hover.x} y={hover.y}>
            {clock(times[hover.i] ?? 0)} · {hz(freqs[hover.j] ?? 0)} ({freqNote(freqs[hover.j] ?? 0)}) · {(v - range.hi).toFixed(0)} dB
          </Tip>
        )}
      </div>
      <div className="mt-1 flex items-center gap-2 text-[10px] text-faint">
        <span>quiet</span>
        <span className="h-1.5 w-24 rounded-full" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${ramp(t).join(',')})`).join(',')})` }} />
        <span>loud (relative to the loudest point; 80 dB range)</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- pitch track
export function PitchTrack({ track, duration, testid }: { track: { t: number; f: number | null; c: number }[]; duration: number; testid?: string }) {
  const [hover, setHover] = useState<{ x: number; y: number; p: { t: number; f: number | null; c: number } } | null>(null)
  const voiced = track.filter((p) => p.f && p.c > 0.6) as { t: number; f: number; c: number }[]
  const W = 600
  const H = 110
  const pad = { l: 34, r: 6, t: 6, b: 14 }
  const ms = voiced.map((p) => 69 + 12 * Math.log2(p.f / 440))
  const lo = Math.floor((Math.min(...ms, 60) - 2) / 12) * 12
  const hi = Math.ceil((Math.max(...ms, 72) + 2) / 12) * 12
  const X = (t: number) => pad.l + (t / Math.max(duration, 1e-9)) * (W - pad.l - pad.r)
  const Y = (m: number) => pad.t + ((hi - m) / (hi - lo)) * (H - pad.t - pad.b)
  if (!voiced.length) return <div className="py-6 text-center text-[11px] text-faint">No stable pitch in this sound.</div>
  return (
    <div className="relative" data-testid={testid}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label="Pitch over time"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const t = (((e.clientX - r.left) / r.width) * W - pad.l) / (W - pad.l - pad.r) * duration
          const p = track.reduce((b, q) => (Math.abs(q.t - t) < Math.abs(b.t - t) ? q : b), track[0])
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top, p })
        }}
        onMouseLeave={() => setHover(null)}
      >
        {Array.from({ length: (hi - lo) / 12 + 1 }, (_, i) => lo + i * 12).map((m) => (
          <g key={m}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(m)} y2={Y(m)} stroke={AXIS} />
            <text x={pad.l - 4} y={Y(m) + 3} fontSize="9" fill={TEXT} textAnchor="end">
              {noteName(m)}
            </text>
          </g>
        ))}
        {voiced.map((p, i) => (
          <circle key={i} cx={X(p.t)} cy={Y(69 + 12 * Math.log2(p.f / 440))} r="2.2" fill="#338ced" fillOpacity={0.4 + 0.6 * p.c} />
        ))}
      </svg>
      {hover && (
        <Tip x={hover.x} y={hover.y}>
          {clock(hover.p.t)} · {hover.p.f && hover.p.c > 0.6 ? `${hover.p.f.toFixed(1)} Hz (${freqNote(hover.p.f)}), confidence ${hover.p.c.toFixed(2)}` : 'unvoiced'}
        </Tip>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- multitrack timeline
export interface TlTrack {
  id: string
  name: string
  notes: { pitch: number; start: number; duration: number; velocity: number }[]
  muted: boolean
}
export function Timeline({
  tracks,
  sections,
  totalBeats,
  bpb,
  playheadBeat,
  selected,
  onSelect,
  onSection,
  loop,
  testid
}: {
  tracks: TlTrack[]
  sections: { id: string; name: string; startBar: number; bars: number }[]
  totalBeats: number
  bpb: number
  playheadBeat: number | null
  selected: string | null
  onSelect: (id: string) => void
  onSection: (id: string) => void
  loop: string | null
  testid?: string
}) {
  const pct = (b: number) => `${(b / Math.max(totalBeats, 1)) * 100}%`
  return (
    <div className="relative" data-testid={testid}>
      <div className="relative mb-1 h-5 rounded-sm bg-black/30 text-[9.5px]">
        {sections.map((s) => (
          <button
            key={s.id}
            onClick={() => onSection(s.id)}
            title={`Loop ${s.name}`}
            className={`absolute top-0 h-5 truncate border-l border-white/15 px-1 text-left ${loop === s.id ? 'bg-[#338ced]/30 text-ink' : 'text-faint hover:bg-white/[0.05] hover:text-ink'}`}
            style={{ left: pct(s.startBar * bpb), width: pct(s.bars * bpb) }}
          >
            {s.name}
          </button>
        ))}
      </div>
      <div className="space-y-1">
        {tracks.map((t) => {
          const ps = t.notes.map((n) => n.pitch)
          const lo = Math.min(...ps, 60)
          const hi = Math.max(...ps, lo + 12)
          return (
            <button
              key={t.id}
              onClick={() => onSelect(t.id)}
              className={`relative block h-9 w-full overflow-hidden rounded-sm border text-left ${selected === t.id ? 'border-white/40 bg-white/[0.05]' : 'border-white/[0.06] bg-black/25 hover:border-white/20'} ${t.muted ? 'opacity-40' : ''}`}
              aria-label={`${t.name}, ${t.notes.length} notes`}
              data-testid={`sonic-lane-${t.id}`}
            >
              {sections.map((s) => (
                <span key={s.id} className="absolute top-0 bottom-0 border-l border-white/[0.05]" style={{ left: pct(s.startBar * bpb) }} />
              ))}
              {t.notes.map((n, i) => (
                <span key={i} className="absolute h-[3px] rounded-[1px]" style={{ left: pct(n.start), width: `max(2px, ${pct(n.duration)})`, top: `${4 + (1 - (n.pitch - lo) / Math.max(1, hi - lo)) * 26}px`, background: trackColor(t.id) }} />
              ))}
            </button>
          )
        })}
      </div>
      {playheadBeat !== null && <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#efefef]" style={{ left: pct(playheadBeat) }} />}
    </div>
  )
}

// ---------------------------------------------------------------- piano roll
export interface RollNote {
  pitch: number
  start: number
  duration: number
  velocity: number
}
/** Editable piano roll: drag a note to move it (¼-beat grid), drag its right edge to resize, double-click
 *  the grid to add a note, select and press Delete to remove; out-of-key rows are shaded. */
export function PianoRoll({ notes, totalBeats, bpb, keyPcs, color, drums, onChange, testid }: { notes: RollNote[]; totalBeats: number; bpb: number; keyPcs: number[]; color: string; drums: boolean; onChange: (n: RollNote[]) => void; testid?: string }) {
  const [local, setLocal] = useState(notes)
  const [sel, setSel] = useState<number | null>(null)
  const [zoom, setZoom] = useState(16)
  useEffect(() => setLocal(notes), [notes])
  const ps = local.map((n) => n.pitch)
  const lo = Math.max(0, Math.min(...ps, drums ? 35 : 48) - 2)
  const hi = Math.min(127, Math.max(...ps, drums ? 59 : 84) + 2)
  const row = 10
  const W = Math.max(600, totalBeats * zoom)
  const H = (hi - lo + 1) * row
  const drag = useRef<{ i: number; mode: 'move' | 'size'; x0: number; y0: number; orig: RollNote } | null>(null)
  const q = (b: number) => Math.round(b * 4) / 4
  const svg = useRef<SVGSVGElement>(null)
  const commit = (n: RollNote[]) => {
    setLocal(n)
    onChange(n)
  }
  const pos = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { beat: ((e.clientX - r.left) / r.width) * (W / zoom), pitch: hi - Math.floor(((e.clientY - r.top) / r.height) * (hi - lo + 1)) }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sel === null || !(e.key === 'Delete' || e.key === 'Backspace')) return
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      e.preventDefault()
      commit(local.filter((_, i) => i !== sel))
      setSel(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [sel, local])
  return (
    <div data-testid={testid}>
      <div className="mb-1 flex items-center gap-2 text-[10.5px] text-faint">
        <span>Double-click to add · drag to move · drag the right edge to resize · Delete removes</span>
        <span className="ml-auto">Zoom</span>
        <input type="range" min={6} max={48} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Piano roll zoom" />
        {sel !== null && local[sel] && (
          <span className="text-ink tabular-nums" data-testid="sonic-roll-selected">
            {noteName(local[sel].pitch)} · beat {local[sel].start} · {local[sel].duration} beats · vel {local[sel].velocity}
          </span>
        )}
      </div>
      <div className="flex max-h-[300px] overflow-auto rounded-sm border border-white/[0.07] scroll-thin">
        <div className="sticky left-0 z-10 shrink-0 bg-[#060b12]" style={{ width: 34 }}>
          {Array.from({ length: hi - lo + 1 }, (_, k) => hi - k).map((m) => (
            <div key={m} className={`border-b border-white/[0.03] pr-1 text-right text-[8px] leading-[10px] ${m % 12 === 0 ? 'text-ink' : 'text-faint'}`} style={{ height: row }}>
              {m % 12 === 0 || drums ? noteName(m) : ''}
            </div>
          ))}
        </div>
        <svg
          ref={svg}
          width={W}
          height={H}
          className="shrink-0"
          onDoubleClick={(e) => {
            const p = pos(e)
            if (p.pitch < lo || p.pitch > hi) return
            commit([...local, { pitch: p.pitch, start: Math.max(0, Math.floor(p.beat * 4) / 4), duration: drums ? 0.25 : 1, velocity: 96 }].sort((a, b) => a.start - b.start))
          }}
          onMouseMove={(e) => {
            const d = drag.current
            if (!d) return
            const p = pos(e)
            const dx = (e.clientX - d.x0) / zoom
            setLocal((cur) => cur.map((n, i) => (i !== d.i ? n : d.mode === 'move' ? { ...n, start: Math.max(0, q(d.orig.start + dx)), pitch: Math.max(0, Math.min(127, p.pitch)) } : { ...n, duration: Math.max(0.25, q(d.orig.duration + dx)) })))
          }}
          onMouseUp={() => {
            if (drag.current) commit(local)
            drag.current = null
          }}
          onMouseLeave={() => {
            if (drag.current) commit(local)
            drag.current = null
          }}
        >
          {Array.from({ length: hi - lo + 1 }, (_, k) => hi - k).map((m, k) => (
            <rect key={m} x={0} y={k * row} width={W} height={row} fill={drums ? 'transparent' : keyPcs.includes(((m % 12) + 12) % 12) ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.35)'} />
          ))}
          {Array.from({ length: Math.ceil(totalBeats) + 1 }, (_, b) => (
            <line key={b} x1={b * zoom} x2={b * zoom} y1={0} y2={H} stroke={b % bpb === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.04)'} />
          ))}
          {local.map((n, i) => (
            <g key={i}>
              <rect
                x={n.start * zoom}
                y={(hi - n.pitch) * row + 1}
                width={Math.max(3, n.duration * zoom - 1)}
                height={row - 2}
                rx={2}
                fill={color}
                fillOpacity={0.35 + (0.65 * n.velocity) / 127}
                stroke={sel === i ? '#efefef' : 'none'}
                strokeWidth={1.5}
                className="cursor-move"
                onMouseDown={(e) => {
                  e.stopPropagation()
                  setSel(i)
                  drag.current = { i, mode: 'move', x0: e.clientX, y0: e.clientY, orig: n }
                }}
              />
              <rect
                x={n.start * zoom + Math.max(3, n.duration * zoom - 1) - 3}
                y={(hi - n.pitch) * row + 1}
                width={4}
                height={row - 2}
                fill="transparent"
                className="cursor-ew-resize"
                onMouseDown={(e) => {
                  e.stopPropagation()
                  setSel(i)
                  drag.current = { i, mode: 'size', x0: e.clientX, y0: e.clientY, orig: n }
                }}
              />
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

/** Gain automation lane: click to add a point, drag to move, double-click a point to remove it. */
export function AutomationLane({ points, totalBeats, onChange, testid }: { points: { beat: number; db: number }[]; totalBeats: number; onChange: (p: { beat: number; db: number }[]) => void; testid?: string }) {
  const W = 600
  const H = 60
  const lo = -30
  const hi = 6
  const [local, setLocal] = useState(points)
  useEffect(() => setLocal(points), [points])
  const drag = useRef<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const X = (b: number) => (b / Math.max(1, totalBeats)) * W
  const Y = (d: number) => ((hi - d) / (hi - lo)) * H
  const inv = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect()
    return { beat: Math.max(0, Math.min(totalBeats, Math.round((((e.clientX - r.left) / r.width) * totalBeats) * 4) / 4)), db: Math.round((hi - ((e.clientY - r.top) / r.height) * (hi - lo)) * 2) / 2 }
  }
  const sorted = [...local].sort((a, b) => a.beat - b.beat)
  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      className="w-full cursor-crosshair rounded-sm bg-black/30"
      data-testid={testid}
      role="img"
      aria-label={`Gain automation, ${local.length} points`}
      onClick={(e) => {
        if (drag.current !== null) return
        const p = inv(e)
        const n = [...local, p]
        setLocal(n)
        onChange(n)
      }}
      onMouseMove={(e) => {
        if (drag.current === null) return
        const p = inv(e)
        setLocal((c) => c.map((x, i) => (i === drag.current ? p : x)))
      }}
      onMouseUp={(e) => {
        if (drag.current === null) return
        e.stopPropagation()
        onChange(local)
        setTimeout(() => (drag.current = null), 0)
      }}
    >
      <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} stroke={AXIS} strokeDasharray="3 3" />
      <text x={3} y={Y(0) - 2} fontSize="8" fill={TEXT}>
        0 dB
      </text>
      {sorted.length > 0 && <path d={['M0', Y(sorted[0].db), ...sorted.flatMap((p) => ['L', X(p.beat), Y(p.db)]), 'L', W, Y(sorted.at(-1)!.db)].join(' ')} fill="none" stroke="#338ced" strokeWidth="2" />}
      {local.map((p, i) => (
        <circle
          key={i}
          cx={X(p.beat)}
          cy={Y(p.db)}
          r={5}
          fill="#efefef"
          stroke="#060b12"
          strokeWidth="2"
          className="cursor-move"
          onMouseDown={(e) => {
            e.stopPropagation()
            drag.current = i
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            const n = local.filter((_, k) => k !== i)
            setLocal(n)
            onChange(n)
          }}
        >
          <title>{`beat ${p.beat}: ${p.db} dB`}</title>
        </circle>
      ))}
    </svg>
  )
}
