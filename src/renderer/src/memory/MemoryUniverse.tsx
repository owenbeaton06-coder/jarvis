// 3D Memory Universe: the Memory branch as an explorable space. Every node is a real record and every
// line a real association (with its evidence). Search uses the memory backend; edits and deletions go
// through the same memory workflows as the Memory tab. Falls back to a list when WebGL is unavailable.
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Box, Check, Crosshair, List, Minus, PanelRightClose, PanelRightOpen, Plus, Search, Trash2, X } from 'lucide-react'
import type { UniverseData, UniverseGroup, UniverseNode } from '@shared/memoryUniverse'
import { EDGE_LABEL, GROUP_INFO, UNIVERSE_GROUPS } from '@shared/memoryUniverse'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { GROUP_COLOR, UniverseScene, webglAvailable } from './universeScene'

export const openMemoryUniverse = () => useStore.setState({ memoryUniverse: true, workspace: null })

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

export function MemoryUniverse() {
  const open = useStore((s) => s.memoryUniverse)
  if (!open) return null
  return <UniverseView />
}

function UniverseView() {
  const reduced = useStore((s) => !!s.settings?.appearance.reduceMotion) || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<UniverseScene | null>(null)
  const [data, setData] = useState<UniverseData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'3d' | 'list'>(() => (webglAvailable() ? '3d' : 'list'))
  const [groups, setGroups] = useState<Set<UniverseGroup>>(new Set(UNIVERSE_GROUPS))
  const [selected, setSelected] = useState<UniverseNode | null>(null)
  const [hover, setHover] = useState<{ node: UniverseNode; x: number; y: number } | null>(null)
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<string[] | null>(null)
  const [panel, setPanel] = useState(true)
  const close = () => useStore.setState({ memoryUniverse: false })

  const load = () =>
    void call('memory.universe').then(
      (d) => (setData(d), setError(null)),
      (e) => setError(errText(e))
    )
  useEffect(load, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'memories' && load()), [])

  // Scene lifecycle (3D mode only).
  useEffect(() => {
    if (mode !== '3d' || !host.current) return
    try {
      const s = new UniverseScene(host.current, { hover: (node, x, y) => setHover(node ? { node, x, y } : null), select: (node) => setSelected(node) }, { reducedMotion: reduced })
      scene.current = s
    } catch (e) {
      toast(`3D view unavailable (${errText(e)}); showing the list instead.`, 'warn')
      setMode('list')
    }
    return () => {
      scene.current?.dispose()
      scene.current = null
    }
  }, [mode, reduced])
  useEffect(() => {
    if (data && scene.current) {
      scene.current.setData(data)
      scene.current.setVisibleGroups(groups)
      if (matches) scene.current.highlight(matches, false)
      if (selected) scene.current.select(selected.id, false)
    }
  }, [data, mode])
  useEffect(() => scene.current?.setVisibleGroups(groups), [groups])
  // A search requested when opening (navigation), run once the graph is loaded.
  const pendingQuery = useStore((s) => s.universeQuery)
  useEffect(() => {
    if (!pendingQuery || !data) return
    useStore.setState({ universeQuery: null })
    setQ(pendingQuery)
    void search(pendingQuery)
  }, [pendingQuery, data])
  useEffect(() => scene.current?.select(selected?.id ?? null), [selected?.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (selected) setSelected(null)
      else close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selected])

  const byId = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data])
  const counts = useMemo(() => {
    const c = Object.fromEntries(UNIVERSE_GROUPS.map((g) => [g, 0])) as Record<UniverseGroup, number>
    for (const n of data?.nodes ?? []) c[n.group]++
    return c
  }, [data])

  /** Search the real memory backend (hybrid keyword + meaning), then highlight and fly to the matches. */
  const search = async (override?: string) => {
    const text = (override ?? q).trim()
    if (!text) return clearSearch()
    try {
      const found = await call('memory.search', text)
      const ids = found.map((m) => `memory:${m.id}`).filter((id) => byId.has(id))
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
    scene.current?.highlight([], false)
  }
  const toggle = (g: UniverseGroup) =>
    setGroups((s) => {
      const n = new Set(s)
      if (n.has(g)) n.delete(g)
      else n.add(g)
      return n
    })

  return (
    <motion.div className="memory-universe flex min-h-0 flex-1 flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : 0.25 }} role="dialog" aria-label="Memory Universe">
      <header className="drag flex shrink-0 flex-wrap items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.14)] py-2 pr-3 pl-[88px]">
        <button className="no-drag hud-btn flex items-center gap-1.5" onClick={close} title="Back (Esc)">
          <ArrowLeft size={13} /> Back
        </button>
        <span className="font-display text-[11px] tracking-[0.22em] text-accent uppercase">Memory Universe</span>
        {data && (
          <span className="text-[11px] text-faint">
            {data.stats.memories} memories · {data.stats.conversations} conversations · {data.stats.projects} projects · {data.edges.length} links
          </span>
        )}
        <form
          className="no-drag ml-auto flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            void search()
          }}
        >
          <div className="relative">
            <Search size={12} className="absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
            <input className="hud-input !w-60 !py-1 !pl-7" placeholder="Search memories…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search memories" />
          </div>
          {matches && (
            <button type="button" className="text-[11.5px] text-muted hover:text-accent" onClick={clearSearch}>
              {matches.length} found · clear
            </button>
          )}
        </form>
        <div className="no-drag flex items-center gap-1">
          {mode === '3d' && (
            <>
              <button className="hud-btn !px-1.5" onClick={() => scene.current?.zoom(0.75)} title="Zoom in" aria-label="Zoom in">
                <Plus size={13} />
              </button>
              <button className="hud-btn !px-1.5" onClick={() => scene.current?.zoom(1.33)} title="Zoom out" aria-label="Zoom out">
                <Minus size={13} />
              </button>
              <button className="hud-btn flex items-center gap-1" onClick={() => (setSelected(null), scene.current?.recenter())} title="Return to centre">
                <Crosshair size={13} /> Centre
              </button>
            </>
          )}
          <button className="hud-btn flex items-center gap-1" onClick={() => setMode(mode === '3d' ? 'list' : '3d')} disabled={mode === 'list' && !webglAvailable()} title={mode === '3d' ? 'List view' : '3D view'}>
            {mode === '3d' ? <List size={13} /> : <Box size={13} />} {mode === '3d' ? 'List' : '3D'}
          </button>
          <button className="hud-btn !px-1.5" onClick={() => setPanel((p) => !p)} title={panel ? 'Hide details' : 'Show details'} aria-label="Toggle detail panel">
            {panel ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
          </button>
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-3 py-1.5">
        {UNIVERSE_GROUPS.map((g) => (
          <button key={g} onClick={() => toggle(g)} aria-pressed={groups.has(g)} title={GROUP_INFO[g].describe} className={`flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[11.5px] transition ${groups.has(g) ? 'border-white/15 text-ink' : 'border-white/5 text-faint line-through'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: GROUP_COLOR[g], opacity: groups.has(g) ? 1 : 0.3 }} />
            {GROUP_INFO[g].label} <span className="text-faint">{counts[g]}</span>
          </button>
        ))}
        <span className="ml-auto text-[10.5px] text-faint">Lines are real links (project, conversation, replacement, conflict, or similar meaning ≥ {data?.stats.similarThreshold ?? 0.6}); closeness alone means nothing.</span>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {error && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-crimson">{error}</div>}
          {!data && !error && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">Building your memory universe…</div>}
          {data && data.nodes.length === 0 && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">No memories yet. Tell JARVIS something to remember.</div>}
          {mode === '3d' ? <div ref={host} className="absolute inset-0" /> : data && <ListView data={data} groups={groups} matches={matches} onSelect={setSelected} selected={selected} />}
          {hover && mode === '3d' && (
            <div className="pointer-events-none fixed z-50 max-w-72 rounded-sm border border-white/15 bg-[rgba(4,12,20,0.92)] px-2 py-1 text-[12px]" style={{ left: hover.x + 14, top: hover.y + 10 }}>
              <div className="text-ink">{hover.node.label}</div>
              <div className="text-[10.5px] text-muted">
                {GROUP_INFO[hover.node.group].label} · {hover.node.kind === 'memory' ? hover.node.category : hover.node.kind}
              </div>
            </div>
          )}
        </div>
        {panel && (
          <aside className="hud-panel m-2 ml-0 flex w-[360px] shrink-0 flex-col overflow-y-auto p-3 scroll-thin">
            {selected && data ? (
              <Detail node={selected} data={data} byId={byId} onSelect={(n) => setSelected(n)} onClose={() => setSelected(null)} />
            ) : (
              <Legend data={data} />
            )}
          </aside>
        )}
      </div>
    </motion.div>
  )
}

function Legend({ data }: { data: UniverseData | null }) {
  return (
    <div className="space-y-2 text-[12.5px] text-muted">
      <h3 className="font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">How to read it</h3>
      <p>Each point is one of your memories, a remembered conversation, or a project. Clusters are categories; larger points are more important. Points pulse when used or learned in the last two days. Paler points are unconfirmed suggestions waiting for review.</p>
      <p>Drag to rotate, scroll to zoom, right-drag (or two fingers) to pan. Click a point for its details, links and actions.</p>
      {data && data.stats.sensitiveHidden > 0 && <p className="text-amber">{data.stats.sensitiveHidden} sensitive memor{data.stats.sensitiveHidden === 1 ? 'y is' : 'ies are'} shown without text.</p>}
      {data && !data.stats.semantic && <p>On-device meaning analysis is unavailable, so “similar meaning” links are not shown.</p>}
    </div>
  )
}

export function Detail({ node, data, byId, onSelect, onClose, colors = GROUP_COLOR }: { node: UniverseNode; data: UniverseData; byId: Map<string, UniverseNode>; onSelect: (n: UniverseNode) => void; onClose: () => void; colors?: Record<UniverseGroup, string> }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(node.content ?? '')
  useEffect(() => (setEditing(false), setText(node.content ?? '')), [node.id])
  const links = data.edges.filter((e) => e.source === node.id || e.target === node.id).map((e) => ({ e, other: byId.get(e.source === node.id ? e.target : e.source) })).filter((x): x is { e: (typeof data.edges)[number]; other: UniverseNode } => !!x.other)
  const memId = node.kind === 'memory' ? Number(node.id.split(':')[1]) : null
  const act = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f()
      toast(ok)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="space-y-2.5 text-[12.5px]">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colors[node.group] }} />
        <h3 className="min-w-0 flex-1 text-[14px] leading-snug text-ink">{node.label}</h3>
        <button className="text-muted hover:text-accent" onClick={onClose} aria-label="Close details">
          <X size={14} />
        </button>
      </div>
      <dl className="grid grid-cols-[96px_1fr] gap-y-0.5">
        <dt className="text-muted">Category</dt>
        <dd>
          {GROUP_INFO[node.group].label} · {node.kind === 'memory' ? node.category : node.kind}
        </dd>
        <dt className="text-muted">Source</dt>
        <dd>{node.source}</dd>
        <dt className="text-muted">Created</dt>
        <dd>{fmtDate(node.createdAt)}</dd>
        {node.updatedAt && node.updatedAt.slice(0, 16) !== node.createdAt.slice(0, 16) && (
          <>
            <dt className="text-muted">Last updated</dt>
            <dd>{fmtDate(node.updatedAt)}</dd>
          </>
        )}
        {node.kind === 'memory' && (
          <>
            <dt className="text-muted">Last used</dt>
            <dd>{node.lastUsedAt ? `${fmtDate(node.lastUsedAt)} · ${node.useCount}×` : 'not recalled yet'}</dd>
            <dt className="text-muted">Status</dt>
            <dd>
              {node.status === 'pending' ? 'waiting for your review' : node.verified ? 'confirmed by you' : 'unconfirmed (inferred)'}
              {node.confidence !== null ? ` · confidence ${Math.round(node.confidence * 100)}%` : ''}
            </dd>
          </>
        )}
        {node.conversationId && byId.get(`conversation:${node.conversationId}`) && node.kind !== 'conversation' && (
          <>
            <dt className="text-muted">Learned in</dt>
            <dd>
              <button className="text-left text-accent hover:underline" onClick={() => onSelect(byId.get(`conversation:${node.conversationId}`)!)}>
                {byId.get(`conversation:${node.conversationId}`)!.label}
              </button>
            </dd>
          </>
        )}
      </dl>
      {node.sensitive ? (
        <p className="rounded-sm border border-amber/30 bg-amber/5 px-2 py-1.5 text-amber">Sensitive memory: its text is not shown here. Review it in Memory → Review, or delete it below.</p>
      ) : editing ? (
        <div className="space-y-1.5">
          <textarea className="hud-input min-h-24 w-full" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-1.5">
            <button className="hud-btn primary" disabled={!text.trim()} onClick={() => memId && void act(() => call('memory.update', memId, { content: text.trim() }).then(() => setEditing(false)), 'Memory corrected')}>
              Save correction
            </button>
            <button className="hud-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        node.content && <p className="leading-relaxed whitespace-pre-wrap text-ink/90">{node.content}</p>
      )}
      {node.kind === 'video' && node.videoId && (
        <button className="hud-btn flex items-center gap-1" onClick={() => useStore.setState({ centerView: 'videos', videoFocus: node.videoId!, workspace: null, memoryUniverse: false })}>
          Open in Video Library
        </button>
      )}
      {memId !== null && !editing && (
        <div className="flex flex-wrap gap-1.5">
          {!node.sensitive && (
            <button className="hud-btn" onClick={() => setEditing(true)}>
              Correct
            </button>
          )}
          {node.status === 'pending' ? (
            <>
              {data.edges.some((e) => e.source === node.id && e.kind === 'conflict') && (
                <button className="hud-btn flex items-center gap-1" onClick={() => void act(() => call('memory.approve', memId, 'replace'), 'Approved; the older memory is kept as history')}>
                  <Check size={12} /> Approve, replace old
                </button>
              )}
              <button className="hud-btn flex items-center gap-1" onClick={() => void act(() => call('memory.approve', memId, 'keep'), 'Approved')}>
                <Check size={12} /> {data.edges.some((e) => e.source === node.id && e.kind === 'conflict') ? 'Keep both' : 'Approve'}
              </button>
            </>
          ) : (
            !node.verified && (
              <button className="hud-btn flex items-center gap-1" onClick={() => void act(() => call('memory.approve', memId, 'keep'), 'Confirmed')} title="Mark this inferred memory as correct">
                <Check size={12} /> Confirm
              </button>
            )
          )}
          <button className="hud-btn danger flex items-center gap-1" onClick={() => confirm('Delete this memory? JARVIS will forget it.') && void act(() => call('memory.delete', memId).then(onClose), 'Memory deleted')}>
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}
      <div>
        <h4 className="mb-1 font-display text-[10px] tracking-[0.18em] text-accent uppercase">Related ({links.length})</h4>
        {links.length === 0 && <p className="text-muted">No recorded links.</p>}
        {links.map(({ e, other }) => (
          <button key={`${e.kind}-${other.id}`} className="mb-1 block w-full rounded-sm border border-white/5 px-2 py-1 text-left hover:border-[rgba(var(--accent-rgb),0.3)]" onClick={() => onSelect(other)}>
            <span className="block truncate text-ink">{other.label}</span>
            <span className="text-[11px] text-faint">
              {EDGE_LABEL[e.kind]} — {e.evidence}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Fallback (and accessible alternative): the same records and links as a grouped list. */
export function ListView({ data, groups, matches, onSelect, selected, colors = GROUP_COLOR }: { data: UniverseData; groups: Set<UniverseGroup>; matches: string[] | null; onSelect: (n: UniverseNode) => void; selected: UniverseNode | null; colors?: Record<UniverseGroup, string> }) {
  const set = matches ? new Set(matches) : null
  return (
    <div className="absolute inset-0 overflow-y-auto px-4 py-2 scroll-thin">
      {UNIVERSE_GROUPS.filter((g) => groups.has(g)).map((g) => {
        const list = data.nodes.filter((n) => n.group === g && (!set || set.has(n.id)))
        if (!list.length) return null
        return (
          <section key={g} className="mb-3">
            <h3 className="mb-1 flex items-center gap-2 font-display text-[10.5px] tracking-[0.18em] uppercase" style={{ color: colors[g] }}>
              {GROUP_INFO[g].label} <span className="text-faint">{list.length}</span>
            </h3>
            {list.map((n) => (
              <button key={n.id} onClick={() => onSelect(n)} className={`block w-full truncate rounded-sm px-2 py-1 text-left text-[13px] ${selected?.id === n.id ? 'bg-accent-soft text-accent' : 'text-ink/90 hover:bg-white/5'}`}>
                {n.label}
                <span className="ml-2 text-[11px] text-faint">{n.kind === 'memory' ? n.category : n.kind}</span>
              </button>
            ))}
          </section>
        )
      })}
    </div>
  )
}
