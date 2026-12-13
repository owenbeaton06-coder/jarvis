// NEXUS Memory: clicking the Memory node turns NEXUS into the inside of JARVIS's memory. The JARVIS orb
// stays at the centre (HoloCore, drawn by NEXUS underneath); this transparent 3D layer places every real
// memory record around it, with the real associations between them (shared project, same conversation,
// replacement, conflict, similar meaning) and a connection from each to the orb. Search hits the memory
// backend; edits and deletions go through the memory system's own workflows (via the shared Detail panel).

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Clock, Crosshair, Minus, Plus, Search, X } from 'lucide-react'
import type { UniverseData, UniverseGroup, UniverseNode } from '@shared/memoryUniverse'
import { GROUP_INFO, UNIVERSE_GROUPS } from '@shared/memoryUniverse'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { Detail, ListView } from '../memory/MemoryUniverse'
import { NEXUS_GROUP_COLOR, UniverseScene, webglAvailable } from '../memory/universeScene'

const RECENT_DAYS = 7

export function NexusMemory({ reduced, centerOffset, onScale, onExit }: { reduced: boolean; centerOffset: number; onScale: (s: number) => void; onExit: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const scene = useRef<UniverseScene | null>(null)
  const [data, setData] = useState<UniverseData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [gl] = useState(() => webglAvailable())
  const [groups, setGroups] = useState<Set<UniverseGroup>>(new Set(UNIVERSE_GROUPS))
  const [selected, setSelected] = useState<UniverseNode | null>(null)
  const [hover, setHover] = useState<{ node: UniverseNode; x: number; y: number } | null>(null)
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<string[] | null>(null)
  const [recentOn, setRecentOn] = useState(false)
  const onScaleRef = useRef(onScale)
  onScaleRef.current = onScale

  const load = () =>
    void call('memory.universe').then(
      (d) => (setData(d), setError(null)),
      (e) => setError(errText(e))
    )
  useEffect(load, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'memories' && load()), [])

  useEffect(() => {
    if (!gl || !host.current || !labels.current) return
    let s: UniverseScene
    try {
      s = new UniverseScene(
        host.current,
        { hover: (node, x, y) => setHover(node ? { node, x, y } : null), select: (node) => setSelected(node) },
        { reducedMotion: reduced, nexus: { labels: labels.current, onScale: (k) => onScaleRef.current(k) } }
      )
    } catch (e) {
      setError(`3D view unavailable: ${errText(e)}`)
      return
    }
    scene.current = s
    return () => {
      s.dispose()
      scene.current = null
      onScaleRef.current(1)
    }
  }, [gl, reduced])

  // First load runs the entrance (memories appear from the orb); later reloads keep the view.
  const loaded = useRef(false)
  useEffect(() => {
    if (!data || !scene.current) return
    scene.current.setData(data)
    scene.current.setVisibleGroups(groups)
    if (loaded.current) {
      if (matches) scene.current.highlight(matches, false)
      if (selected) scene.current.select(selected.id, false)
    }
    loaded.current = true
  }, [data])
  useEffect(() => scene.current?.setVisibleGroups(groups), [groups])
  useEffect(() => scene.current?.select(selected?.id ?? null), [selected?.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      if (selected) setSelected(null)
      else if (matches) clearSearch()
      else onExit()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selected, matches])

  const byId = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data])
  const counts = useMemo(() => {
    const c = Object.fromEntries(UNIVERSE_GROUPS.map((g) => [g, 0])) as Record<UniverseGroup, number>
    for (const n of data?.nodes ?? []) c[n.group]++
    return c
  }, [data])
  const recentIds = useMemo(() => {
    const since = Date.now() - RECENT_DAYS * 86_400_000
    return (data?.nodes ?? [])
      .filter((n) => n.kind === 'memory' && Date.parse(n.updatedAt ?? n.createdAt) >= since)
      .sort((a, b) => Date.parse(b.updatedAt ?? b.createdAt) - Date.parse(a.updatedAt ?? a.createdAt))
      .map((n) => n.id)
  }, [data])

  /** Search the real memory backend (hybrid keyword + meaning), then highlight and swing to the matches. */
  const search = async () => {
    const text = q.trim()
    if (!text) return clearSearch()
    try {
      const found = await call('memory.search', text)
      const ids = found.map((m) => `memory:${m.id}`).filter((id) => byId.has(id))
      setRecentOn(false)
      setMatches(ids)
      scene.current?.highlight(ids)
      if (ids.length) setSelected(byId.get(ids[0]) ?? null)
      else toast('No memories match that.', 'info')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const clearSearch = () => {
    setQ('')
    setMatches(null)
    setRecentOn(false)
    scene.current?.highlight([], false)
  }
  const toggleRecent = () => {
    if (recentOn) return clearSearch()
    setQ('')
    setRecentOn(true)
    setMatches(recentIds)
    scene.current?.highlight(recentIds)
    if (!recentIds.length) toast(`No memories created or updated in the last ${RECENT_DAYS} days.`, 'info')
  }
  const toggle = (g: UniverseGroup) =>
    setGroups((s) => {
      const n = new Set(s)
      if (n.has(g)) n.delete(g)
      else n.add(g)
      return n
    })

  return (
    <div className="nexus-memory absolute inset-0 z-10" data-testid="nexus-memory">
      {/* The 3D layer is centred on the orb (HoloCore draws its sphere slightly above its box centre). */}
      <div className="absolute inset-x-0" style={{ top: -centerOffset, height: '100%' }}>
        {gl && !error && <div ref={host} className="absolute inset-0" />}
        <div ref={labels} className="nexus-mem-labels pointer-events-none absolute inset-0 overflow-hidden" />
      </div>
      {(!gl || error) && data && (
        <div className="absolute inset-x-4 top-28 bottom-4 overflow-hidden rounded-sm border border-white/10 bg-[rgba(2,8,20,0.85)]">
          <ListView data={data} groups={groups} matches={matches} onSelect={setSelected} selected={selected} colors={NEXUS_GROUP_COLOR} />
        </div>
      )}
      {!data && !error && <div className="pointer-events-none absolute inset-x-0 bottom-24 text-center font-display text-[11px] tracking-[0.3em] text-muted uppercase">Opening memory core…</div>}
      {data && data.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 text-center text-[13px] text-muted">No memories yet. Tell JARVIS something to remember.</div>
      )}
      {error && <div className="absolute inset-x-0 bottom-24 text-center text-[12.5px] text-crimson">{error}</div>}

      {/* HUD */}
      <div className="absolute top-3 left-4 flex max-w-[calc(100%-120px)] flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button className="hud-btn flex items-center gap-1.5 !py-1" onClick={onExit} title="Back to the NEXUS network (Esc)">
            <ArrowLeft size={12} /> Nexus
          </button>
          <span className="font-display text-[11px] tracking-[0.3em] text-accent uppercase">Memory core</span>
          <button className="hud-btn flex items-center gap-1.5 !py-1" onClick={() => useStore.setState({ centerView: 'knowledge', workspace: null })} title="Everything JARVIS knows across all branches and how it connects">
            Knowledge Universe
          </button>
          {data && (
            <span className="text-[11px] text-muted">
              {data.stats.memories} memories · {data.stats.conversations} conversations · {data.stats.projects} projects · {data.edges.length} links
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <div className="relative">
              <Search size={12} className="absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
              <input className="hud-input !w-56 !py-1 !pl-7" placeholder="Search memories…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search memories" />
            </div>
          </form>
          <button
            className={`hud-btn flex items-center gap-1 !py-1 ${recentOn ? 'primary' : ''}`}
            aria-pressed={recentOn}
            onClick={toggleRecent}
            title={`Memories created or updated in the last ${RECENT_DAYS} days`}
          >
            <Clock size={12} /> Recent {data ? <span className="text-faint">{recentIds.length}</span> : null}
          </button>
          {matches && (
            <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={clearSearch}>
              <X size={11} /> {matches.length} {recentOn ? 'recent' : 'found'} · clear
            </button>
          )}
          {gl && (
            <span className="ml-1 flex items-center gap-1">
              <button className="hud-btn !px-1.5 !py-1" onClick={() => scene.current?.zoom(0.8)} title="Zoom in" aria-label="Zoom in">
                <Plus size={12} />
              </button>
              <button className="hud-btn !px-1.5 !py-1" onClick={() => scene.current?.zoom(1.25)} title="Zoom out" aria-label="Zoom out">
                <Minus size={12} />
              </button>
              <button className="hud-btn !px-1.5 !py-1" onClick={() => (setSelected(null), scene.current?.recenter())} title="Return to the core" aria-label="Return to the core">
                <Crosshair size={12} />
              </button>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1" aria-label="Filter by category">
          {UNIVERSE_GROUPS.map((g) => (
            <button
              key={g}
              onClick={() => toggle(g)}
              aria-pressed={groups.has(g)}
              title={GROUP_INFO[g].describe}
              className={`flex items-center gap-1.5 rounded-sm border bg-[rgba(2,8,20,0.6)] px-2 py-0.5 text-[11px] transition ${groups.has(g) ? 'border-white/15 text-ink' : 'border-white/5 text-faint line-through'}`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: NEXUS_GROUP_COLOR[g], opacity: groups.has(g) ? 1 : 0.3, boxShadow: groups.has(g) ? `0 0 6px ${NEXUS_GROUP_COLOR[g]}` : undefined }}
              />
              {GROUP_INFO[g].label} <span className="text-faint">{counts[g]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-4 max-w-[46%] text-[10.5px] leading-4 text-faint">
        Drag to rotate · scroll to zoom · click a memory. Lines are recorded links (project, conversation, replacement, conflict, similar meaning ≥ {data?.stats.similarThreshold ?? 0.6}); position
        alone means nothing.
        {data && data.stats.sensitiveHidden > 0 && (
          <span className="text-amber">
            {' '}
            {data.stats.sensitiveHidden} sensitive memor{data.stats.sensitiveHidden === 1 ? 'y is' : 'ies are'} shown without text.
          </span>
        )}
      </div>

      {hover && (
        <div className="pointer-events-none fixed z-50 max-w-72 rounded-sm border border-white/15 bg-[rgba(4,12,24,0.94)] px-2 py-1 text-[12px]" style={{ left: hover.x + 14, top: hover.y + 10 }}>
          <div className="text-ink">{hover.node.sensitive ? 'Sensitive memory' : hover.node.label}</div>
          <div className="text-[10.5px] text-muted">
            {GROUP_INFO[hover.node.group].label} · {hover.node.kind === 'memory' ? hover.node.category : hover.node.kind}
          </div>
        </div>
      )}

      {selected && data && (
        <div className="absolute top-[84px] right-3 bottom-3 z-20 flex w-[min(370px,42%)]">
          <aside className="hud-panel flex min-h-0 w-full flex-col overflow-y-auto p-3 scroll-thin" aria-label="Memory details" data-testid="nexus-memory-detail">
            <Detail node={selected} data={data} byId={byId} onSelect={setSelected} onClose={() => setSelected(null)} colors={NEXUS_GROUP_COLOR} />
          </aside>
        </div>
      )}
    </div>
  )
}
