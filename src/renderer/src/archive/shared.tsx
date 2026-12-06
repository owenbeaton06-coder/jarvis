// ARCHIVE CENTRE: shared pieces for the library, the viewer and Settings (data hooks, tiles, tags).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Film, Image as ImageIcon, MonitorPlay, Play, ScanLine, Star, X } from 'lucide-react'
import { formatDuration, mediaUrl, type ArchiveStats, type MediaCollection, type MediaItem } from '@shared/archive'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

export const thumbSrc = (it: Pick<MediaItem, 'id' | 'hash'>) => mediaUrl(it.id, 'thumb', it.hash.slice(0, 10))
export const displaySrc = (it: Pick<MediaItem, 'id' | 'hash'>) => mediaUrl(it.id, 'display', it.hash.slice(0, 10))
export const originalSrc = (it: Pick<MediaItem, 'id' | 'hash'>) => mediaUrl(it.id, 'original', it.hash.slice(0, 10))

export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Library-wide data (stats, collections) that refreshes when the archive changes anywhere. */
export function useArchiveData() {
  const [stats, setStats] = useState<ArchiveStats | null>(null)
  const [collections, setCollections] = useState<MediaCollection[]>([])
  const [progress, setProgress] = useState<{ pending: number; analysing: number } | null>(null)
  const [tick, setTick] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const refresh = () => {
    call('archive.stats').then((s) => (setStats(s), setError(null)), (e) => setError(errText(e)))
    call('archive.collections').then(setCollections, () => undefined)
  }
  useEffect(refresh, [])
  useEffect(
    () =>
      window.jarvis.on((e) => {
        if (e.type === 'archive-changed') {
          refresh()
          setTick((t) => t + 1)
        }
        if (e.type === 'archive-progress') setProgress({ pending: e.pending, analysing: e.analysing })
      }),
    []
  )
  return { stats, collections, progress: progress ?? (stats ? { pending: stats.pending, analysing: stats.analysing } : null), tick, error, refresh }
}

export function KindBadge({ it }: { it: MediaItem }) {
  const icon = it.kind === 'audio' ? <AudioLines size={10} /> : it.kind === 'video' ? it.source === 'recording' ? <MonitorPlay size={10} /> : <Film size={10} /> : it.source === 'screenshot' ? <ScanLine size={10} /> : <ImageIcon size={10} />
  return (
    <span className="arc-badge">
      {icon}
      {it.ext.toUpperCase()}
    </span>
  )
}

/** One gallery tile: thumbnail, type, duration, favourite, selection; videos preview on hover. */
export function Tile({ it, selected, compact, onOpen, onSelect, onContext }: { it: MediaItem; selected: boolean; compact?: boolean; onOpen: () => void; onSelect: (e: React.MouseEvent) => void; onContext: (e: React.MouseEvent) => void }) {
  const [hover, setHover] = useState(false)
  const [broken, setBroken] = useState(false)
  const timer = useRef<number | null>(null)
  const previewable = it.kind === 'video' && ['mp4', 'mov', 'm4v', 'webm'].includes(it.ext)
  const aspect = it.width && it.height ? Math.min(Math.max(it.width / it.height, 0.56), 2.2) : 1.5
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${it.name}, ${it.kind}`}
      aria-pressed={selected}
      data-selected={selected}
      className={`arc-tile group ${compact ? 'compact' : ''}`}
      style={compact ? undefined : { aspectRatio: String(aspect) }}
      onClick={(e) => (e.metaKey || e.shiftKey || e.ctrlKey ? onSelect(e) : onOpen())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
        if (e.key === ' ') {
          e.preventDefault()
          onSelect(e as unknown as React.MouseEvent)
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onContext(e)
      }}
      onMouseEnter={() => {
        if (!previewable) return
        timer.current = window.setTimeout(() => setHover(true), 450)
      }}
      onMouseLeave={() => {
        if (timer.current) clearTimeout(timer.current)
        setHover(false)
      }}
    >
      {it.hasThumb && !broken ? (
        <img src={thumbSrc(it)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-faint">
          {it.kind === 'audio' ? <AudioLines size={22} className="text-accent" /> : it.kind === 'video' ? <Film size={22} /> : <ImageIcon size={22} />}
          <span className="text-[10.5px]">{it.status === 'pending' ? 'Processing…' : it.status === 'error' ? 'No preview' : ''}</span>
        </div>
      )}
      {hover && previewable && <video src={originalSrc(it)} muted autoPlay loop playsInline className="absolute inset-0 h-full w-full object-cover" />}
      <div className="arc-tile-shade" />
      {!compact && <KindBadge it={it} />}
      {(it.kind === 'video' || it.kind === 'audio') && (
        <span className="arc-duration">
          <Play size={9} fill="currentColor" /> {formatDuration(it.durationMs)}
        </span>
      )}
      {it.favourite && <Star size={13} className="absolute bottom-1.5 left-1.5 fill-amber text-amber drop-shadow" aria-label="Favourite" />}
      <button
        className="arc-check"
        aria-label={selected ? 'Deselect' : 'Select'}
        onClick={(e) => {
          e.stopPropagation()
          onSelect(e)
        }}
      >
        {selected && <span className="block h-2 w-2 rounded-[1px] bg-[var(--accent)]" />}
      </button>
      {!compact && <div className="arc-tile-name">{it.name}</div>}
    </div>
  )
}

/** Tags with add/remove and JARVIS's suggestions (click to accept). */
export function TagEditor({ tags, suggested = [], onChange, all = [] }: { tags: string[]; suggested?: string[]; onChange: (t: string[]) => void; all?: string[] }) {
  const [v, setV] = useState('')
  const add = (t: string) => {
    const x = t.trim().toLowerCase()
    if (x && !tags.includes(x)) onChange([...tags, x])
    setV('')
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1">
        {tags.map((t) => (
          <span key={t} className="arc-chip">
            {t}
            <button aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="text-faint hover:text-crimson">
              <X size={10} />
            </button>
          </span>
        ))}
        <input
          className="min-w-[90px] flex-1 bg-transparent px-1 py-0.5 text-[12.5px] text-ink outline-none placeholder:text-faint"
          placeholder="Add tag…"
          value={v}
          list="arc-tag-list"
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add(v)
            }
            if (e.key === 'Backspace' && !v && tags.length) onChange(tags.slice(0, -1))
          }}
          onBlur={() => v && add(v)}
        />
        <datalist id="arc-tag-list">
          {all.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      {suggested.filter((s) => !tags.includes(s)).length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-faint">
          Suggested:
          {suggested
            .filter((s) => !tags.includes(s))
            .map((s) => (
              <button key={s} className="arc-chip suggest" onClick={() => add(s)} title="Add this tag">
                + {s}
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="arc-stat">
      <div className="hud-label !text-[9.5px]">{label}</div>
      <div className="data mt-0.5 text-[17px] leading-tight text-ink">{value}</div>
      {sub && <div className="text-[10.5px] text-faint">{sub}</div>}
    </div>
  )
}

export const run = async <T,>(p: Promise<T>, ok?: (v: T) => string | null): Promise<T | null> => {
  try {
    const v = await p
    const msg = ok?.(v)
    if (msg) toast(msg)
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export function importSummary(r: { added: number[]; duplicates: { name: string; trashed: boolean }[]; skipped: { name: string; reason: string }[] } | null): string | null {
  if (!r) return null
  const parts = [r.added.length ? `Added ${r.added.length} item${r.added.length === 1 ? '' : 's'}` : 'Nothing new added']
  if (r.duplicates.length) parts.push(`${r.duplicates.length} already in the Archive${r.duplicates.some((d) => d.trashed) ? ' (some in Trash)' : ''}`)
  if (r.skipped.length) parts.push(`${r.skipped.length} skipped (${[...new Set(r.skipped.map((s) => s.reason))].slice(0, 2).join('; ')})`)
  return `${parts.join(' · ')}.`
}
