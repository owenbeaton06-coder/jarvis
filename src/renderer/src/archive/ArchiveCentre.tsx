// ARCHIVE CENTRE: JARVIS's media library. Navigation (All Media … Trash), the dashboard header, the
// plain-language search, filters, sorting, four gallery views (grid, compact, list, timeline),
// multi-select with bulk actions and a context menu, collections, drag-and-drop import and the viewer.
// Everything shown is a real stored item; nothing here is sample data.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive,
  CalendarClock,
  Clock3,
  Download,
  Film,
  FolderInput,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  LayoutGrid,
  Library,
  List,
  Loader2,
  MonitorPlay,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Upload,
  X,
  Grid3x3,
  Rows3
} from 'lucide-react'
import {
  categoryLabel,
  formatBytes,
  formatDuration,
  MEDIA_SOURCES,
  SMART_CATEGORIES,
  SORTS,
  type ArchiveView,
  type MediaCollection,
  type MediaItem,
  type MediaKind,
  type MediaQuery,
  type MediaSource,
  type SortKey
} from '@shared/archive'
import { call } from '../lib/rpc'
import { openSettings, toast, useStore } from '../state/store'
import { fmtDate, importSummary, run, Stat, Tile, thumbSrc, useArchiveData, KindBadge } from './shared'
import { Viewer } from './Viewer'

type Layout = 'grid' | 'compact' | 'list' | 'timeline'
interface Filters {
  kinds: MediaKind[]
  createdFrom: string
  createdTo: string
  addedFrom: string
  addedTo: string
  exts: string[]
  minSizeMb: string
  maxSizeMb: string
  minLongEdge: number | null
  minDurMin: string
  maxDurMin: string
  sources: MediaSource[]
  tags: string[]
  categories: string[]
  favourite: boolean
}
const NO_FILTERS: Filters = { kinds: [], createdFrom: '', createdTo: '', addedFrom: '', addedTo: '', exts: [], minSizeMb: '', maxSizeMb: '', minLongEdge: null, minDurMin: '', maxDurMin: '', sources: [], tags: [], categories: [], favourite: false }
const countFilters = (f: Filters) =>
  [f.kinds.length, f.createdFrom || f.createdTo, f.addedFrom || f.addedTo, f.exts.length, f.minSizeMb || f.maxSizeMb, f.minLongEdge, f.minDurMin || f.maxDurMin, f.sources.length, f.tags.length, f.categories.length, f.favourite].filter(Boolean).length

const NAV: { id: ArchiveView; label: string; icon: ReactNode; count?: (s: NonNullable<ReturnType<typeof useArchiveData>['stats']>) => number }[] = [
  { id: 'all', label: 'All Media', icon: <Library size={15} />, count: (s) => s.total },
  { id: 'photos', label: 'Photos', icon: <ImageIcon size={15} />, count: (s) => s.photos },
  { id: 'videos', label: 'Videos', icon: <Film size={15} />, count: (s) => s.videos },
  { id: 'screenshots', label: 'Screenshots', icon: <ScanLine size={15} />, count: (s) => s.screenshots },
  { id: 'recordings', label: 'Recordings', icon: <MonitorPlay size={15} />, count: (s) => s.recordings },
  { id: 'collections', label: 'Collections', icon: <Archive size={15} /> },
  { id: 'favourites', label: 'Favourites', icon: <Star size={15} />, count: (s) => s.favourites },
  { id: 'recent', label: 'Recently Added', icon: <Clock3 size={15} /> },
  { id: 'trash', label: 'Trash', icon: <Trash2 size={15} />, count: (s) => s.trash }
]
const RESOLUTIONS = [
  { v: null, label: 'Any' },
  { v: 720, label: '720p+' },
  { v: 1080, label: '1080p+' },
  { v: 2160, label: '4K+' }
]
const PAGE = 240

export function ArchiveCentre() {
  const data = useArchiveData()
  const { stats, collections } = data
  const focus = useStore((s) => s.archiveFocus)
  const [view, setView] = useState<ArchiveView>('all')
  const [collectionId, setCollectionId] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [onlyIds, setOnlyIds] = useState<number[] | null>(null)
  const [sort, setSort] = useState<SortKey | ''>('')
  const [layout, setLayout] = useState<Layout>('grid')
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [showFilters, setShowFilters] = useState(false)
  const [items, setItems] = useState<MediaItem[]>([])
  const [total, setTotal] = useState(0)
  const [understood, setUnderstood] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [viewer, setViewer] = useState<{ id: number; list?: MediaItem[] } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; ids: number[] } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState<string | null>(null)
  const [dialog, setDialog] = useState<null | { kind: 'tag'; ids: number[] } | { kind: 'collection'; c?: MediaCollection }>(null)
  const sentinel = useRef<HTMLDivElement>(null)

  // Debounced search: the box takes plain language.
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 220)
    return () => clearTimeout(t)
  }, [text])

  // Requests from chat ("show me the image I uploaded earlier").
  useEffect(() => {
    if (!focus) return
    setCollectionId(null)
    setFilters(NO_FILTERS)
    setView('all')
    if (focus.ids?.length || focus.id) {
      setOnlyIds(focus.ids?.length ? focus.ids : [focus.id!])
      setText('')
      setQ('')
    } else {
      setOnlyIds(null)
      setText(focus.query ?? '')
      setQ(focus.query ?? '')
    }
    if (focus.id) void call('archive.get', focus.id).then((it) => it && setViewer({ id: it.id, list: [it] }))
    useStore.setState({ archiveFocus: null })
  }, [focus?.at])

  const query = useMemo<MediaQuery>(() => {
    const n = (s: string) => (s.trim() === '' ? null : Number(s))
    return {
      view: view === 'collections' ? 'all' : view,
      collectionId,
      text: q,
      sort: sort || undefined,
      kinds: filters.kinds,
      createdFrom: filters.createdFrom || null,
      createdTo: filters.createdTo || null,
      addedFrom: filters.addedFrom || null,
      addedTo: filters.addedTo || null,
      exts: filters.exts,
      minSize: n(filters.minSizeMb) !== null ? Math.round(n(filters.minSizeMb)! * 1048576) : null,
      maxSize: n(filters.maxSizeMb) !== null ? Math.round(n(filters.maxSizeMb)! * 1048576) : null,
      minLongEdge: filters.minLongEdge,
      minDurationMs: n(filters.minDurMin) !== null ? Math.round(n(filters.minDurMin)! * 60000) : null,
      maxDurationMs: n(filters.maxDurMin) !== null ? Math.round(n(filters.maxDurMin)! * 60000) : null,
      sources: filters.sources,
      tags: filters.tags,
      categories: filters.categories,
      favourite: filters.favourite || undefined,
      limit: onlyIds ? 2000 : limit
    }
  }, [view, collectionId, q, sort, filters, limit, onlyIds])

  const showingCollections = view === 'collections' && !collectionId
  const load = () => {
    if (showingCollections) return setLoading(false)
    call('archive.query', query).then(
      (p) => {
        const list = onlyIds ? p.items.filter((i) => onlyIds.includes(i.id)) : p.items
        setItems(list)
        setTotal(onlyIds ? list.length : p.total)
        setUnderstood(p.understood)
        setError(null)
        setLoading(false)
      },
      (e) => (setError(String(e?.message ?? e)), setLoading(false))
    )
  }
  useEffect(() => {
    setLoading(true)
    load()
  }, [query, showingCollections])
  useEffect(() => {
    if (data.tick) load()
  }, [data.tick])
  useEffect(() => {
    setSelected(new Set())
    setLimit(PAGE)
  }, [view, collectionId, q, filters, sort])

  // Infinite scroll.
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver((es) => es[0].isIntersecting && items.length < total && setLimit((l) => l + PAGE), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [items.length, total])

  // Gallery keys: ⌘A select all, Esc clear selection, ⌫ move to Trash, Enter open.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (viewer !== null || dialog || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
        e.preventDefault()
        setSelected(new Set(items.map((i) => i.id)))
      } else if (e.key === 'Escape' && (selected.size || menu)) {
        e.stopImmediatePropagation()
        setSelected(new Set())
        setMenu(null)
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && selected.size && view !== 'trash') {
        e.preventDefault()
        void trash([...selected])
      } else if (e.key === 'Enter' && selected.size === 1) {
        setViewer({ id: [...selected][0] })
      }
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [items, selected, viewer, menu, dialog, view])

  const select = (id: number, e: React.MouseEvent) => {
    setSelected((s) => {
      const n = new Set(s)
      if (e.shiftKey && anchor !== null) {
        const a = items.findIndex((i) => i.id === anchor)
        const b = items.findIndex((i) => i.id === id)
        if (a >= 0 && b >= 0) for (const it of items.slice(Math.min(a, b), Math.max(a, b) + 1)) n.add(it.id)
      } else if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
    setAnchor(id)
  }
  const context = (it: MediaItem, e: React.MouseEvent) => setMenu({ x: e.clientX, y: e.clientY, ids: selected.has(it.id) ? [...selected] : [it.id] })

  const doImport = async (p: Promise<Parameters<typeof importSummary>[0]>, label: string) => {
    setImporting(label)
    const r = await run(p)
    setImporting(null)
    const msg = importSummary(r)
    if (msg) toast(msg, r && !r.added.length && r.skipped.length ? 'error' : 'info')
    data.refresh()
  }
  const trash = async (ids: number[]) => {
    const n = await run(call('archive.trash', ids))
    if (n) {
      setSelected(new Set())
      toast(`Moved ${n} item${n === 1 ? '' : 's'} to the Archive Trash.`)
    }
  }
  const clearAll = () => {
    setFilters(NO_FILTERS)
    setText('')
    setQ('')
    setOnlyIds(null)
    setSort('')
  }
  const go = (v: ArchiveView) => {
    setView(v)
    setCollectionId(null)
    setOnlyIds(null)
  }

  const nFilters = countFilters(filters)
  const coll = collectionId ? collections.find((c) => c.id === collectionId) : null
  const allTags = stats?.tags.map((t) => t.tag) ?? []
  const viewerList = viewer?.list ?? items
  const viewerIndex = viewer === null ? -1 : viewerList.findIndex((i) => i.id === viewer.id)
  const sel = [...selected]
  const searching = !!q.trim() || nFilters > 0 || !!onlyIds
  const title = coll ? coll.name : onlyIds ? 'Shown by JARVIS' : NAV.find((n) => n.id === view)!.label

  return (
    <div
      className="relative flex min-h-0 flex-1"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        const paths = [...e.dataTransfer.files].map((f) => window.jarvis.pathForFile(f)).filter(Boolean)
        if (paths.length) void doImport(call('archive.import', paths), `Importing ${paths.length} file${paths.length === 1 ? '' : 's'}…`)
      }}
    >
      {/* Navigation */}
      <nav className="flex w-[188px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] py-3" aria-label="Archive">
        <div className="min-h-0 flex-1 overflow-y-auto px-2 scroll-thin">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => go(n.id)} data-active={view === n.id && !collectionId} className="arc-nav-item">
              {n.icon}
              <span className="flex-1 truncate">{n.label}</span>
              {stats && n.count && <span className="data text-[11px] text-faint">{n.count(stats)}</span>}
            </button>
          ))}
          {stats && stats.categories.length > 0 && (
            <>
              <div className="hud-label mt-4 mb-1 px-2 !text-[9.5px]">Smart collections</div>
              {stats.categories.map((c) => (
                <button
                  key={c.id}
                  className="arc-nav-item !py-1 !text-[12.5px]"
                  data-active={filters.categories.length === 1 && filters.categories[0] === c.id}
                  onClick={() => {
                    go('all')
                    setFilters({ ...NO_FILTERS, categories: [c.id] })
                  }}
                >
                  <span className="flex-1 truncate">{categoryLabel(c.id)}</span>
                  <span className="data text-[11px] text-faint">{c.count}</span>
                </button>
              ))}
            </>
          )}
          <div className="mt-4 mb-1 flex items-center px-2">
            <span className="hud-label flex-1 !text-[9.5px]">Your collections</span>
            <button className="text-faint hover:text-accent" aria-label="New collection" title="New collection" onClick={() => setDialog({ kind: 'collection' })}>
              <Plus size={13} />
            </button>
          </div>
          {collections.map((c) => (
            <button key={c.id} className="arc-nav-item !py-1 !text-[12.5px]" data-active={collectionId === c.id} onClick={() => (setView('collections'), setCollectionId(c.id), setOnlyIds(null))}>
              <span className="flex-1 truncate">{c.name}</span>
              <span className="data text-[11px] text-faint">{c.count}</span>
            </button>
          ))}
          {!collections.length && <div className="px-2 text-[11.5px] text-faint">None yet</div>}
        </div>
        <div className="mt-2 border-t border-white/6 px-3 pt-2.5 text-[11px] text-faint">
          {data.progress && data.progress.pending + data.progress.analysing > 0 ? (
            <div className="mb-1.5 flex items-center gap-1.5 text-muted" role="status">
              <Loader2 size={11} className="animate-spin" />
              {data.progress.pending ? `Reading ${data.progress.pending}…` : `Analysing ${data.progress.analysing} on this Mac…`}
            </div>
          ) : (
            <div className="mb-1.5">Index up to date</div>
          )}
          <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openSettings('archive')}>
            <Settings2 size={11} /> Archive settings
          </button>
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="shrink-0 border-b border-[rgba(var(--accent-rgb),0.1)] px-4 pt-3 pb-3">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-[15px] tracking-[0.28em] text-accent uppercase">Archive Centre</h1>
              <p className="mt-0.5 text-[12px] text-muted">Centralized Visual Intelligence &amp; Media Storage</p>
            </div>
            <div className="flex gap-2">
              <button className="hud-btn flex items-center gap-1.5" onClick={() => void doImport(call('archive.pickFiles'), 'Importing…')} disabled={!!importing}>
                <Upload size={13} /> Upload
              </button>
              <button className="hud-btn flex items-center gap-1.5" title="Import photos and videos from a folder you choose" onClick={() => void doImport(call('archive.addFolder', false).then((r) => r?.result ?? null), 'Importing folder…')} disabled={!!importing}>
                <FolderInput size={13} /> Import folder
              </button>
            </div>
          </div>
          {stats && (
            <div className="mt-3 grid grid-cols-4 gap-2">
              <Stat label="Media items" value={stats.total.toLocaleString()} sub={stats.recent ? `${stats.recent} added this week` : 'none added this week'} />
              <Stat label="Storage used" value={formatBytes(stats.bytes)} sub={stats.trash ? `incl. ${stats.trash} in Trash` : 'on this Mac'} />
              <Stat label="Photos" value={stats.photos.toLocaleString()} sub={`${stats.screenshots} screenshot${stats.screenshots === 1 ? '' : 's'}`} />
              <Stat label="Videos" value={stats.videos.toLocaleString()} sub={`${stats.recordings} recording${stats.recordings === 1 ? '' : 's'}`} />
            </div>
          )}
          {view === 'all' && !searching && !collectionId && <RecentStrip tick={data.tick} onOpen={(it, list) => setViewer({ id: it.id, list })} />}
        </header>

        {/* Toolbar */}
        {!showingCollections && (
          <div className="shrink-0 border-b border-white/6 px-4 py-2">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
                <input
                  className="hud-input w-full !py-1.5 !pl-8 !text-[13.5px]"
                  placeholder={coll ? `Search in ${coll.name}…` : 'Search in plain language: “screenshot I saved yesterday”, “hockey photos”, “videos longer than five minutes”'}
                  value={text}
                  onChange={(e) => (setText(e.target.value), setOnlyIds(null))}
                  aria-label="Search the Archive"
                />
                {text && (
                  <button className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-accent" aria-label="Clear search" onClick={() => (setText(''), setQ(''))}>
                    <X size={13} />
                  </button>
                )}
              </div>
              <button className={`hud-btn flex items-center gap-1.5 ${showFilters || nFilters ? 'primary' : ''}`} onClick={() => setShowFilters((x) => !x)} aria-expanded={showFilters}>
                <SlidersHorizontal size={13} /> Filters{nFilters ? ` (${nFilters})` : ''}
              </button>
              <select className="hud-input !w-auto !py-1.5 !text-[12.5px]" value={sort} onChange={(e) => setSort(e.target.value as SortKey | '')} aria-label="Sort">
                <option value="">{q.trim() ? 'Best match' : view === 'recent' ? 'Recently added' : 'Newest first'}</option>
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <div className="flex rounded-sm border border-white/10" role="group" aria-label="Layout">
                {(
                  [
                    ['grid', <LayoutGrid key="g" size={14} />, 'Grid'],
                    ['compact', <Grid3x3 key="c" size={14} />, 'Compact grid'],
                    ['list', <List key="l" size={14} />, 'List'],
                    ['timeline', <Rows3 key="t" size={14} />, 'Timeline']
                  ] as const
                ).map(([id, icon, label]) => (
                  <button key={id} title={label} aria-label={label} aria-pressed={layout === id} onClick={() => setLayout(id)} className={`flex h-[30px] w-8 items-center justify-center transition ${layout === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                    {icon}
                  </button>
                ))}
              </div>
            </div>
            {(understood.length > 0 || nFilters > 0 || onlyIds) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                {understood.map((u) => (
                  <span key={u} className="arc-chip !text-[11px]">
                    {u}
                  </span>
                ))}
                {onlyIds && <span className="arc-chip !text-[11px]">{onlyIds.length} item(s) JARVIS found</span>}
                <button className="ml-1 text-faint underline decoration-dotted hover:text-accent" onClick={clearAll}>
                  Clear all
                </button>
              </div>
            )}
            <AnimatePresence initial={false}>{showFilters && <FilterPanel f={filters} set={setFilters} stats={stats} onClear={() => setFilters(NO_FILTERS)} />}</AnimatePresence>
          </div>
        )}

        {/* Collection header / selection bar */}
        {coll && (
          <div className="flex shrink-0 items-center gap-3 border-b border-white/6 px-4 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] text-ink">{coll.name}</div>
              {coll.description && <div className="truncate text-[12px] text-muted">{coll.description}</div>}
            </div>
            <button className="hud-btn flex items-center gap-1.5 !text-[11px]" onClick={() => setDialog({ kind: 'collection', c: coll })}>
              <Pencil size={11} /> Edit
            </button>
          </div>
        )}
        <AnimatePresence>
          {sel.length > 0 && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="shrink-0 overflow-hidden border-b border-[rgba(var(--accent-rgb),0.25)] bg-accent-soft">
              <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-[12.5px]">
                <span className="text-accent">{sel.length} selected</span>
                <button className="text-muted underline decoration-dotted hover:text-accent" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
                  Select all {items.length}
                </button>
                <div className="ml-auto flex flex-wrap gap-1.5">
                  {view === 'trash' ? (
                    <>
                      <button className="hud-btn flex items-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.restore', sel), (n) => `Restored ${n}.`).then(() => setSelected(new Set()))}>
                        <RotateCcw size={11} /> Restore
                      </button>
                      <button className="hud-btn danger flex items-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.purge', sel), (n) => (n ? `Permanently deleted ${n}.` : null)).then(() => setSelected(new Set()))}>
                        <Trash2 size={11} /> Delete permanently
                      </button>
                    </>
                  ) : (
                    <BulkActions ids={sel} collections={collections} collectionId={collectionId} onTag={() => setDialog({ kind: 'tag', ids: sel })} onTrash={() => void trash(sel)} onDone={() => setSelected(new Set())} />
                  )}
                  <button className="hud-btn !text-[11px]" onClick={() => setSelected(new Set())} aria-label="Clear selection">
                    <X size={11} />
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Content */}
        <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-3 scroll-thin" onClick={(e) => e.target === e.currentTarget && setSelected(new Set())}>
          {showingCollections ? (
            <CollectionsGrid collections={collections} onOpen={(id) => setCollectionId(id)} onNew={() => setDialog({ kind: 'collection' })} />
          ) : error ? (
            <Empty icon={<X size={26} />} title="The Archive could not be loaded" body={error} />
          ) : loading && !items.length ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2.5" aria-busy="true">
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className="arc-skeleton aspect-[4/3]" />
              ))}
            </div>
          ) : !items.length ? (
            <EmptyState view={view} searching={searching} total={stats?.total ?? 0} coll={coll ?? null} onUpload={() => void doImport(call('archive.pickFiles'), 'Importing…')} onClear={clearAll} />
          ) : (
            <>
              <div className="mb-2 flex items-center text-[11.5px] text-faint">
                <span>
                  {title} · {total.toLocaleString()} item{total === 1 ? '' : 's'}
                </span>
                {view === 'trash' && (
                  <button className="ml-auto flex items-center gap-1 text-muted hover:text-crimson" onClick={() => void run(call('archive.emptyTrash'), (n) => (n ? `Permanently deleted ${n} item(s).` : null))}>
                    <Trash2 size={11} /> Empty Trash
                  </button>
                )}
                {view === 'trash' && <span className="ml-3">Items stay here until you delete them permanently.</span>}
              </div>
              <Gallery layout={layout} items={items} selected={selected} onOpen={(id) => setViewer({ id })} onSelect={select} onContext={context} sortKey={sort || 'newest'} />
              <div ref={sentinel} className="h-8" />
              {items.length < total && <div className="py-3 text-center text-[11.5px] text-faint">Loading more…</div>}
            </>
          )}
        </div>
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded border-2 border-dashed border-accent bg-black/60 backdrop-blur-sm">
          <Upload size={28} className="text-accent" />
          <span className="font-display tracking-[0.3em] text-accent uppercase">Drop to add to the Archive</span>
          <span className="text-[12px] text-muted">Copied into JARVIS’s storage; your originals stay where they are.</span>
        </div>
      )}
      {importing && (
        <div className="absolute right-4 bottom-4 z-30 flex items-center gap-2 rounded-sm border border-[rgba(var(--accent-rgb),0.4)] bg-black/80 px-3 py-2 text-[12.5px] text-ink" role="status">
          <Loader2 size={13} className="animate-spin text-accent" /> {importing}
        </div>
      )}
      {menu && (
        <ContextMenu
          menu={menu}
          trashView={view === 'trash'}
          collections={collections}
          items={items}
          onClose={() => setMenu(null)}
          onOpen={(id) => setViewer({ id })}
          onTag={(ids) => setDialog({ kind: 'tag', ids })}
          onTrash={(ids) => void trash(ids)}
        />
      )}
      {dialog?.kind === 'tag' && <TagDialog ids={dialog.ids} allTags={allTags} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'collection' && (
        <CollectionDialog
          c={dialog.c}
          items={coll ? items : []}
          onClose={() => setDialog(null)}
          onSaved={(c) => (setView('collections'), setCollectionId(c.id))}
          onDeleted={() => (setCollectionId(null), setView('collections'))}
        />
      )}
      {viewer !== null && viewerIndex >= 0 && <Viewer items={viewerList} index={viewerIndex} onIndex={(i) => setViewer({ id: viewerList[i].id, list: viewer.list })} onClose={() => setViewer(null)} collections={collections} allTags={allTags} />}
    </div>
  )
}

function RecentStrip({ tick, onOpen }: { tick: number; onOpen: (it: MediaItem, list: MediaItem[]) => void }) {
  const [list, setList] = useState<MediaItem[]>([])
  useEffect(() => void call('archive.recent', 10).then(setList, () => undefined), [tick])
  if (!list.length) return null
  return (
    <div className="mt-3">
      <div className="hud-label mb-1.5 !text-[9.5px]">Recently added</div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 scroll-thin">
        {list.map((it) => (
          <button key={it.id} onClick={() => onOpen(it, list)} title={`${it.name} · added ${fmtDate(it.addedAt)}`} className="relative h-14 w-20 shrink-0 overflow-hidden rounded-sm border border-white/10 bg-black/30 transition hover:border-[rgba(var(--accent-rgb),0.6)]">
            {it.hasThumb ? <img src={thumbSrc(it)} alt={it.name} className="h-full w-full object-cover" loading="lazy" /> : <ImageIcon size={16} className="m-auto text-faint" />}
            {it.kind === 'video' && <span className="arc-duration !text-[9px]">{formatDuration(it.durationMs)}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

function Gallery({ layout, items, selected, onOpen, onSelect, onContext, sortKey }: { layout: Layout; items: MediaItem[]; selected: Set<number>; onOpen: (id: number) => void; onSelect: (id: number, e: React.MouseEvent) => void; onContext: (it: MediaItem, e: React.MouseEvent) => void; sortKey: SortKey }) {
  const tile = (it: MediaItem, compact = false) => <Tile key={it.id} it={it} compact={compact} selected={selected.has(it.id)} onOpen={() => onOpen(it.id)} onSelect={(e) => onSelect(it.id, e)} onContext={(e) => onContext(it, e)} />
  if (layout === 'list') {
    return (
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-[10.5px] tracking-[0.14em] text-faint uppercase">
            <th className="w-10 pb-1.5 font-normal" />
            <th className="pb-1.5 font-normal">Name</th>
            <th className="pb-1.5 font-normal">Type</th>
            <th className="pb-1.5 font-normal">Created</th>
            <th className="pb-1.5 font-normal">Resolution</th>
            <th className="pb-1.5 text-right font-normal">Size</th>
            <th className="pb-1.5 font-normal pl-3">Category</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr
              key={it.id}
              data-selected={selected.has(it.id)}
              className="arc-row cursor-pointer"
              onClick={(e) => (e.metaKey || e.shiftKey || e.ctrlKey ? onSelect(it.id, e) : onOpen(it.id))}
              onContextMenu={(e) => (e.preventDefault(), onContext(it, e))}
            >
              <td className="py-1 pr-2">
                <div className="h-8 w-10 overflow-hidden rounded-[2px] bg-black/40">{it.hasThumb && <img src={thumbSrc(it)} alt="" loading="lazy" className="h-full w-full object-cover" />}</div>
              </td>
              <td className="max-w-[260px] truncate py-1 text-ink">
                {it.favourite && <Star size={10} className="mr-1 inline fill-amber text-amber" />}
                {it.name}
              </td>
              <td className="py-1 text-muted">
                {it.ext.toUpperCase()}
                {it.kind === 'video' ? ` · ${formatDuration(it.durationMs)}` : ''}
              </td>
              <td className="py-1 text-muted">{fmtDate(it.createdAt)}</td>
              <td className="data py-1 text-muted">{it.width && it.height ? `${it.width}×${it.height}` : '—'}</td>
              <td className="data py-1 text-right text-muted">{formatBytes(it.size)}</td>
              <td className="py-1 pl-3 text-muted">{categoryLabel(it.category)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (layout === 'timeline') {
    const groups: { key: string; label: string; items: MediaItem[] }[] = []
    const byAdded = sortKey === 'modified'
    for (const it of items) {
      const d = new Date(byAdded ? it.modifiedAt : it.createdAt)
      const key = `${d.getFullYear()}-${d.getMonth()}`
      const g = groups.at(-1)
      if (g?.key === key) g.items.push(it)
      else groups.push({ key, label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), items: [it] })
    }
    return (
      <div className="relative pl-5">
        <div className="absolute top-2 bottom-2 left-[5px] w-px bg-gradient-to-b from-[rgba(var(--accent-rgb),0.5)] to-transparent" />
        {groups.map((g) => (
          <section key={g.key} className="mb-5">
            <div className="sticky top-[-12px] z-10 -ml-5 mb-2 flex items-center gap-2 bg-[rgba(3,8,13,0.92)] py-1.5 backdrop-blur">
              <span className="h-[11px] w-[11px] rounded-full border-2 border-[var(--accent)] bg-[var(--color-bg)] shadow-[0_0_8px_rgba(var(--accent-rgb),0.7)]" />
              <span className="font-display text-[11.5px] tracking-[0.2em] text-ink uppercase">{g.label}</span>
              <span className="text-[11px] text-faint">{g.items.length}</span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1.5">{g.items.map((it) => tile(it, true))}</div>
          </section>
        ))}
      </div>
    )
  }
  if (layout === 'compact') return <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-1.5">{items.map((it) => tile(it, true))}</div>
  // Adaptive masonry: columns, each tile keeps its own aspect ratio.
  return <div className="arc-masonry">{items.map((it) => tile(it))}</div>
}

function FilterPanel({ f, set, stats, onClear }: { f: Filters; set: (f: Filters) => void; stats: ReturnType<typeof useArchiveData>['stats']; onClear: () => void }) {
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])
  const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
    <button onClick={onClick} aria-pressed={on} className={`arc-chip !cursor-pointer ${on ? 'on' : ''}`}>
      {children}
    </button>
  )
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
      <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 rounded-sm border border-white/8 bg-black/25 p-3 text-[12px] xl:grid-cols-3">
        <Group label="Media type">
          <Chip on={f.kinds.includes('photo')} onClick={() => set({ ...f, kinds: toggle(f.kinds, 'photo') })}>
            Photos
          </Chip>
          <Chip on={f.kinds.includes('video')} onClick={() => set({ ...f, kinds: toggle(f.kinds, 'video') })}>
            Videos
          </Chip>
          <Chip on={f.kinds.includes('audio')} onClick={() => set({ ...f, kinds: toggle(f.kinds, 'audio') })}>
            Audio
          </Chip>
          <Chip on={f.favourite} onClick={() => set({ ...f, favourite: !f.favourite })}>
            <Heart size={10} /> Favourites
          </Chip>
        </Group>
        <Group label="Date created">
          <input type="date" className="hud-input !w-[136px] !py-1 !text-[12px]" value={f.createdFrom} onChange={(e) => set({ ...f, createdFrom: e.target.value })} aria-label="Created from" />
          <span className="text-faint">to</span>
          <input type="date" className="hud-input !w-[136px] !py-1 !text-[12px]" value={f.createdTo} onChange={(e) => set({ ...f, createdTo: e.target.value })} aria-label="Created to" />
        </Group>
        <Group label="Date added">
          <input type="date" className="hud-input !w-[136px] !py-1 !text-[12px]" value={f.addedFrom} onChange={(e) => set({ ...f, addedFrom: e.target.value })} aria-label="Added from" />
          <span className="text-faint">to</span>
          <input type="date" className="hud-input !w-[136px] !py-1 !text-[12px]" value={f.addedTo} onChange={(e) => set({ ...f, addedTo: e.target.value })} aria-label="Added to" />
        </Group>
        <Group label="File size (MB)">
          <input className="hud-input !w-20 !py-1 !text-[12px]" inputMode="decimal" placeholder="min" value={f.minSizeMb} onChange={(e) => set({ ...f, minSizeMb: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Minimum size in MB" />
          <span className="text-faint">–</span>
          <input className="hud-input !w-20 !py-1 !text-[12px]" inputMode="decimal" placeholder="max" value={f.maxSizeMb} onChange={(e) => set({ ...f, maxSizeMb: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Maximum size in MB" />
        </Group>
        <Group label="Resolution">
          {RESOLUTIONS.map((r) => (
            <Chip key={r.label} on={f.minLongEdge === r.v} onClick={() => set({ ...f, minLongEdge: r.v })}>
              {r.label}
            </Chip>
          ))}
        </Group>
        <Group label="Duration (minutes)">
          <input className="hud-input !w-20 !py-1 !text-[12px]" inputMode="decimal" placeholder="min" value={f.minDurMin} onChange={(e) => set({ ...f, minDurMin: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Minimum duration in minutes" />
          <span className="text-faint">–</span>
          <input className="hud-input !w-20 !py-1 !text-[12px]" inputMode="decimal" placeholder="max" value={f.maxDurMin} onChange={(e) => set({ ...f, maxDurMin: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Maximum duration in minutes" />
        </Group>
        <Group label="Source">
          {MEDIA_SOURCES.map((s) => (
            <Chip key={s.id} on={f.sources.includes(s.id)} onClick={() => set({ ...f, sources: toggle(f.sources, s.id) })}>
              {s.label}
            </Chip>
          ))}
        </Group>
        <Group label="Category">
          {SMART_CATEGORIES.map((c) => (
            <Chip key={c.id} on={f.categories.includes(c.id)} onClick={() => set({ ...f, categories: toggle(f.categories, c.id) })}>
              {c.label}
            </Chip>
          ))}
        </Group>
        <Group label="File type">
          {(stats?.exts ?? []).map((e) => (
            <Chip key={e} on={f.exts.includes(e)} onClick={() => set({ ...f, exts: toggle(f.exts, e) })}>
              .{e}
            </Chip>
          ))}
          {!stats?.exts.length && <span className="text-faint">—</span>}
        </Group>
        <Group label="Tags" wide>
          {(stats?.tags ?? []).map((t) => (
            <Chip key={t.tag} on={f.tags.includes(t.tag)} onClick={() => set({ ...f, tags: toggle(f.tags, t.tag) })}>
              <Tag size={9} /> {t.tag} <span className="text-faint">{t.count}</span>
            </Chip>
          ))}
          {!stats?.tags.length && <span className="text-faint">No tags yet</span>}
        </Group>
        <div className="col-span-full flex justify-end">
          <button className="text-[11.5px] text-muted underline decoration-dotted hover:text-accent" onClick={onClear}>
            Clear all filters
          </button>
        </div>
      </div>
    </motion.div>
  )
}

function Group({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-full' : ''}>
      <div className="mb-1 text-[10.5px] tracking-[0.14em] text-faint uppercase">{label}</div>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  )
}

function BulkActions({ ids, collections, collectionId, onTag, onTrash, onDone }: { ids: number[]; collections: MediaCollection[]; collectionId: number | null; onTag: () => void; onTrash: () => void; onDone: () => void }) {
  return (
    <>
      <button className="hud-btn flex items-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.bulk', ids, { favourite: true }), (n) => `Favourited ${n}.`)}>
        <Star size={11} /> Favourite
      </button>
      <button className="hud-btn flex items-center gap-1.5 !text-[11px]" onClick={onTag}>
        <Tag size={11} /> Tag
      </button>
      <select
        className="hud-input !w-auto !py-1 !text-[11.5px]"
        value=""
        aria-label="Add to collection"
        onChange={(e) => {
          const v = Number(e.target.value)
          if (v) void run(call('archive.addToCollection', v, ids), (n) => `Added ${n} to ${collections.find((c) => c.id === v)?.name}.`)
        }}
      >
        <option value="">Add to collection…</option>
        {collections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {collectionId && (
        <button className="hud-btn !text-[11px]" onClick={() => void run(call('archive.removeFromCollection', collectionId, ids), (n) => `Removed ${n} from this collection.`).then(onDone)}>
          Remove from collection
        </button>
      )}
      <button className="hud-btn flex items-center gap-1.5 !text-[11px]" onClick={() => void run(call('archive.export', ids), (r) => (r ? `Saved ${r.saved} original(s) to ${r.dir}` : null))}>
        <Download size={11} /> Download
      </button>
      <button className="hud-btn danger flex items-center gap-1.5 !text-[11px]" onClick={onTrash}>
        <Trash2 size={11} /> Trash
      </button>
    </>
  )
}

function ContextMenu({ menu, trashView, collections, items, onClose, onOpen, onTag, onTrash }: { menu: { x: number; y: number; ids: number[] }; trashView: boolean; collections: MediaCollection[]; items: MediaItem[]; onClose: () => void; onOpen: (id: number) => void; onTag: (ids: number[]) => void; onTrash: (ids: number[]) => void }) {
  const { ids } = menu
  const one = ids.length === 1 ? items.find((i) => i.id === ids[0]) : null
  const [sub, setSub] = useState(false)
  const act = (f: () => void) => () => (f(), onClose())
  const x = Math.min(menu.x, window.innerWidth - 230)
  const y = Math.min(menu.y, window.innerHeight - 320)
  const Item = ({ onClick, children, danger }: { onClick: () => void; children: ReactNode; danger?: boolean }) => (
    <button role="menuitem" onClick={onClick} className={`flex w-full items-center gap-2 rounded-[2px] px-2.5 py-1.5 text-left text-[12.5px] ${danger ? 'text-crimson hover:bg-crimson/15' : 'text-ink/90 hover:bg-accent-soft hover:text-accent'}`}>
      {children}
    </button>
  )
  return (
    <>
      <div className="fixed inset-0 z-40" onMouseDown={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div role="menu" className="fixed z-50 w-[220px] rounded-sm border border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(4,10,17,0.97)] p-1 shadow-[0_12px_40px_-8px_rgba(0,0,0,0.9)] backdrop-blur" style={{ left: x, top: y }}>
        <div className="px-2.5 pt-1 pb-1.5 text-[10.5px] tracking-[0.12em] text-faint uppercase">{one ? one.name : `${ids.length} items`}</div>
        {trashView ? (
          <>
            <Item onClick={act(() => void run(call('archive.restore', ids), (n) => `Restored ${n}.`))}>
              <RotateCcw size={13} /> Restore
            </Item>
            <Item danger onClick={act(() => void run(call('archive.purge', ids), (n) => (n ? `Permanently deleted ${n}.` : null)))}>
              <Trash2 size={13} /> Delete permanently…
            </Item>
          </>
        ) : (
          <>
            {one && (
              <Item onClick={act(() => onOpen(one.id))}>
                <ImageIcon size={13} /> Open
              </Item>
            )}
            <Item onClick={act(() => void run(call('archive.bulk', ids, { favourite: !(one?.favourite ?? false) })))}>
              <Star size={13} /> {one?.favourite ? 'Remove from favourites' : 'Favourite'}
            </Item>
            <Item onClick={act(() => onTag(ids))}>
              <Tag size={13} /> Add tags…
            </Item>
            <div onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)} className="relative">
              <Item onClick={() => setSub((s) => !s)}>
                <Archive size={13} /> Add to collection ›
              </Item>
              {sub && (
                <div className="absolute top-0 left-full ml-0.5 max-h-64 w-48 overflow-y-auto rounded-sm border border-[rgba(var(--accent-rgb),0.3)] bg-[rgba(4,10,17,0.97)] p-1 scroll-thin">
                  {collections.map((c) => (
                    <Item key={c.id} onClick={act(() => void run(call('archive.addToCollection', c.id, ids), (n) => (n ? `Added to ${c.name}.` : `Already in ${c.name}.`)))}>
                      {c.name}
                    </Item>
                  ))}
                  {!collections.length && <div className="px-2.5 py-1.5 text-[12px] text-faint">No collections yet</div>}
                </div>
              )}
            </div>
            {one && (
              <Item onClick={act(() => void run(call('archive.reveal', one.id)))}>
                <FolderOpen size={13} /> Show in Finder
              </Item>
            )}
            <Item onClick={act(() => void run(call('archive.export', ids), (r) => (r ? `Saved ${r.saved} original(s) to ${r.dir}` : null)))}>
              <Download size={13} /> Download original{ids.length > 1 ? 's' : ''}…
            </Item>
            <Item onClick={act(() => void run(call('archive.reanalyse', ids), (n) => `Re-analysing ${n} on this Mac.`))}>
              <CalendarClock size={13} /> Re-analyse on this Mac
            </Item>
            <div className="my-1 border-t border-white/8" />
            <Item danger onClick={act(() => onTrash(ids))}>
              <Trash2 size={13} /> Move to Trash
            </Item>
          </>
        )}
      </div>
    </>
  )
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="hud-panel w-[min(440px,92vw)] p-5" role="dialog" aria-label={title}>
        <h3 className="mb-3 font-display text-[12px] tracking-[0.22em] text-accent uppercase">{title}</h3>
        {children}
      </motion.div>
    </div>
  )
}

function TagDialog({ ids, allTags, onClose }: { ids: number[]; allTags: string[]; onClose: () => void }) {
  const [v, setV] = useState('')
  const tags = v.split(',').map((t) => t.trim()).filter(Boolean)
  const save = async () => {
    if (!tags.length) return onClose()
    await run(call('archive.bulk', ids, { addTags: tags }), (n) => `Tagged ${n} item(s).`)
    onClose()
  }
  return (
    <Modal title={`Tag ${ids.length} item${ids.length === 1 ? '' : 's'}`} onClose={onClose}>
      <input autoFocus className="hud-input w-full" placeholder="hockey, team, 2026" list="arc-tags-all" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      <datalist id="arc-tags-all">
        {allTags.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <p className="mt-1.5 text-[11.5px] text-faint">Separate tags with commas.</p>
      <div className="mt-4 flex justify-end gap-2">
        <button className="hud-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="hud-btn primary" onClick={() => void save()} disabled={!tags.length}>
          Add tags
        </button>
      </div>
    </Modal>
  )
}

function CollectionDialog({ c, items, onClose, onSaved, onDeleted }: { c?: MediaCollection; items: MediaItem[]; onClose: () => void; onSaved: (c: MediaCollection) => void; onDeleted: () => void }) {
  const [name, setName] = useState(c?.name ?? '')
  const [desc, setDesc] = useState(c?.description ?? '')
  const [cover, setCover] = useState<number | null>(c?.coverId ?? null)
  const save = async () => {
    const r = await run(call('archive.saveCollection', { id: c?.id, name, description: desc, coverId: cover }), () => (c ? 'Collection saved.' : 'Collection created.'))
    if (r) {
      onSaved(r)
      onClose()
    }
  }
  return (
    <Modal title={c ? 'Edit collection' : 'New collection'} onClose={onClose}>
      <label className="mb-1 block text-[11.5px] text-muted">Name</label>
      <input autoFocus className="hud-input w-full" value={name} placeholder="Hockey, School, JARVIS Designs…" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
      <label className="mt-3 mb-1 block text-[11.5px] text-muted">Description</label>
      <textarea className="hud-input w-full min-h-[60px] !text-[13px]" value={desc} onChange={(e) => setDesc(e.target.value)} />
      {c && items.length > 0 && (
        <>
          <label className="mt-3 mb-1 block text-[11.5px] text-muted">Cover</label>
          <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto scroll-thin">
            <button onClick={() => setCover(null)} className={`h-12 w-16 rounded-[2px] border text-[10px] ${cover === null ? 'border-accent text-accent' : 'border-white/10 text-faint'}`}>
              Newest
            </button>
            {items
              .filter((i) => i.hasThumb)
              .slice(0, 40)
              .map((i) => (
                <button key={i.id} onClick={() => setCover(i.id)} className={`h-12 w-16 overflow-hidden rounded-[2px] border-2 ${cover === i.id ? 'border-accent' : 'border-transparent'}`} aria-label={`Use ${i.name} as cover`}>
                  <img src={thumbSrc(i)} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
          </div>
        </>
      )}
      <div className="mt-4 flex items-center gap-2">
        {c && (
          <button
            className="hud-btn danger !text-[11px]"
            onClick={async () => {
              if (!window.confirm(`Delete the collection “${c.name}”? Its photos and videos stay in the Archive.`)) return
              await run(call('archive.deleteCollection', c.id), () => 'Collection deleted. Its media is still in the Archive.')
              onDeleted()
              onClose()
            }}
          >
            Delete collection
          </button>
        )}
        <div className="ml-auto flex gap-2">
          <button className="hud-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="hud-btn primary" onClick={() => void save()} disabled={!name.trim()}>
            {c ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function CollectionsGrid({ collections, onOpen, onNew }: { collections: MediaCollection[]; onOpen: (id: number) => void; onNew: () => void }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
      <button onClick={onNew} className="arc-collection flex flex-col items-center justify-center gap-2 border-dashed text-muted hover:text-accent">
        <Plus size={22} />
        <span className="text-[13px]">New collection</span>
      </button>
      {collections.map((c) => (
        <button key={c.id} onClick={() => onOpen(c.id)} className="arc-collection group text-left">
          <div className="relative h-[120px] overflow-hidden bg-black/40">
            {c.coverShown ? <img src={`jarvis-media://item/${c.coverShown}/thumb`} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" /> : <Archive size={26} className="absolute inset-0 m-auto text-faint" />}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
            <span className="data absolute right-2 bottom-1.5 text-[11px] text-ink/80">{c.count}</span>
          </div>
          <div className="px-3 py-2">
            <div className="truncate text-[13.5px] text-ink">{c.name}</div>
            <div className="truncate text-[11.5px] text-faint">{c.description || `${c.count} item${c.count === 1 ? '' : 's'}`}</div>
          </div>
        </button>
      ))}
    </div>
  )
}

function Empty({ icon, title, body, children }: { icon: ReactNode; title: string; body: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-center">
      <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb),0.3)] text-accent shadow-[0_0_30px_-10px_rgba(var(--accent-rgb),0.8)]">{icon}</div>
      <div className="text-[14px] text-ink">{title}</div>
      <div className="max-w-[420px] text-[12.5px] text-muted">{body}</div>
      {children && <div className="mt-2 flex gap-2">{children}</div>}
    </div>
  )
}

function EmptyState({ view, searching, total, coll, onUpload, onClear }: { view: ArchiveView; searching: boolean; total: number; coll: MediaCollection | null; onUpload: () => void; onClear: () => void }) {
  if (!total && view !== 'trash')
    return (
      <Empty icon={<Library size={24} />} title="Your archive is empty" body="Add photos and videos with Upload, drop files anywhere here, or import a folder you choose. Files are copied into JARVIS’s storage on this Mac; your originals are never changed.">
        <button className="hud-btn primary flex items-center gap-1.5" onClick={onUpload}>
          <Upload size={13} /> Upload media
        </button>
      </Empty>
    )
  if (searching)
    return (
      <Empty icon={<Search size={22} />} title="Nothing matches" body="No stored media matches this search and these filters. Try fewer words or clear the filters.">
        <button className="hud-btn" onClick={onClear}>
          Clear search and filters
        </button>
      </Empty>
    )
  if (coll) return <Empty icon={<Archive size={22} />} title="This collection is empty" body="Select media anywhere in the Archive and choose Add to collection, or right-click an item." />
  const msg: Partial<Record<ArchiveView, [string, string]>> = {
    trash: ['Trash is empty', 'Items you move to the Trash stay here until you restore them or delete them permanently.'],
    favourites: ['No favourites yet', 'Press S in the viewer, or right-click an item and choose Favourite.'],
    screenshots: ['No screenshots yet', 'Screenshots are recognised automatically when you import them (macOS marks them), or import your Desktop folder.'],
    recordings: ['No screen recordings yet', 'Screen recordings are recognised by their name when imported.'],
    recent: ['Nothing added in the last 30 days', 'New uploads and imports appear here.']
  }
  const [t, b] = msg[view] ?? ['Nothing here yet', 'Upload or import media to fill this view.']
  return <Empty icon={<ImageIcon size={22} />} title={t} body={b} />
}

export { KindBadge }
