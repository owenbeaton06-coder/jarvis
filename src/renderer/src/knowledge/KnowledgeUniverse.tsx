// NEXUS KNOWLEDGE UNIVERSE: the knowledge graph, explorable. Centre: the graph in 3D or 2D (the most
// important / connected knowledge first; "load more" and "expand" fetch the rest on demand). Left:
// Explorer (browse and search every node), Relationships (the selected node's connections, with
// evidence, and linking), Discoveries (accept / dismiss), Timeline (how knowledge changed), Ask (what
// JARVIS would retrieve for a question). Right: the node panel and Source Inspector (where it came
// from, trust, confidence, validity, history; confirm, mark wrong, undo a merge). Every number and line
// comes from the graph; nothing is simulated.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Check, Crosshair, ExternalLink, GitMerge, Layers, Link2, Loader2, Minus, Plus, RefreshCw, Search, Sparkles, Square, X } from 'lucide-react'
import type { ContextFact, Discovery, GraphSlice, KFullStatus, KNode, KNodeDetail, KTimelineRow, Trust } from '@shared/knowledge'
import { CLUSTERABLE, EDGE_LABEL, EDGE_TYPES, NODE_TYPES, TRUST_LABEL } from '@shared/knowledge'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { webglAvailable } from '../memory/universeScene'
import { KnowledgeScene, typeColor, type ViewMode } from './knowledgeScene'
import { Analytics, CreateNode, Curate, Integrity, TimeTravel } from './KnowledgeExtras'

type Tab = 'explore' | 'relations' | 'discoveries' | 'timeline' | 'ask' | 'analytics' | 'travel' | 'integrity' | 'add'
const PAGE = 400
const SINCE = [
  { id: 'all', label: 'All time', days: 0 },
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: '365', label: 'Last year', days: 365 }
] as const
const TRUSTS: Trust[] = ['user', 'verified', 'inferred', 'unverified']
const ago = (iso: string | null) => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export function KnowledgeUniverse() {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const scene = useRef<KnowledgeScene | null>(null)
  const reduced = useStore((s) => !!s.settings?.appearance.reduceMotion) || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const focus = useStore((s) => s.knowledgeFocus)
  const [gl] = useState(() => webglAvailable())
  const [mode, setMode] = useState<ViewMode>('3d')
  const [slice, setSlice] = useState<GraphSlice | null>(null)
  const [status, setStatus] = useState<KFullStatus | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [types, setTypes] = useState<Set<string>>(new Set(NODE_TYPES))
  const [trust, setTrust] = useState<Set<Trust>>(new Set(TRUSTS))
  const [since, setSince] = useState<(typeof SINCE)[number]['id']>('all')
  const [expired, setExpired] = useState(false)
  const [relFilter, setRelFilter] = useState('')
  const [srcFilter, setSrcFilter] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [rels, setRels] = useState<{ type: string; n: number }[]>([])
  const [srcs, setSrcs] = useState<{ source: string; n: number }[]>([])
  // Large homogeneous sources (149 science candidates) start as one cluster so they don't crowd the view.
  const [grouped, setGrouped] = useState<Set<string>>(new Set(Object.keys(CLUSTERABLE)))
  const [tab, setTab] = useState<Tab>('explore')
  const [selected, setSelected] = useState<number | null>(null)
  const [hover, setHover] = useState<{ node: KNode; x: number; y: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Nodes in the scene (the slice plus anything expanded), read after the scene is updated.
  const [shown, setShown] = useState(0)

  const query = useMemo(() => {
    const d = SINCE.find((s) => s.id === since)!.days
    return { limit, trust: trust.size === TRUSTS.length ? undefined : [...trust], since: d ? new Date(Date.now() - d * 86400000).toISOString() : undefined, includeExpired: expired, group: [...grouped], edgeTypes: relFilter ? [relFilter] : undefined, sources: srcFilter ? [srcFilter] : undefined, tag: tagFilter.trim() || undefined }
  }, [limit, trust, since, expired, grouped, relFilter, srcFilter, tagFilter])
  const ungroup = (sourceType: string) => setGrouped((g) => new Set([...g].filter((x) => x !== sourceType)))

  const loadSlice = () =>
    void call('kg.slice', query).then(
      (s) => (setSlice(s), setError(null)),
      (e) => setError(errText(e))
    )
  const loadStatus = () => void call('kg.status').then(setStatus, () => undefined)
  useEffect(loadSlice, [query])
  useEffect(loadStatus, [])
  useEffect(() => {
    void call('kg.relations').then(setRels, () => undefined)
    void call('kg.sources').then(setSrcs, () => undefined)
  }, [status])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'knowledge' && (loadSlice(), loadStatus())), [query])

  useEffect(() => {
    if (!gl || !host.current || !labels.current) return
    let s: KnowledgeScene
    try {
      // Selecting a cluster opens it: its members load individually.
      s = new KnowledgeScene(host.current, labels.current, { hover: (node, x, y) => setHover(node ? { node, x, y } : null), select: (n) => (n && n.sourceType === 'cluster' && n.sourceId ? ungroup(n.sourceId) : setSelected(n?.id ?? null)) }, { reducedMotion: reduced })
    } catch (e) {
      setError(`3D view unavailable: ${errText(e)}`)
      return
    }
    scene.current = s
    return () => {
      s.dispose()
      scene.current = null
    }
  }, [gl, reduced])
  useEffect(() => {
    if (!slice || !scene.current) return
    scene.current.setData(slice)
    setShown(scene.current.size)
    scene.current.setVisibleTypes(types)
    if (selected !== null) scene.current.select(selected, false)
  }, [slice])
  useEffect(() => scene.current?.setMode(mode), [mode])
  useEffect(() => scene.current?.setVisibleTypes(types), [types])
  useEffect(() => {
    if (selected === null) return void scene.current?.select(null)
    // Lazy loading: a node outside the loaded slice is fetched with its neighbourhood.
    if (scene.current && !scene.current.has(selected)) void expand(selected).then(() => scene.current?.select(selected))
    else scene.current?.select(selected)
  }, [selected])
  // Opened on a node (from chat, a tool, or elsewhere in JARVIS).
  useEffect(() => {
    if (focus?.id) setSelected(focus.id)
  }, [focus?.at])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selected !== null) {
        e.stopImmediatePropagation()
        setSelected(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [selected])

  const expand = async (id: number) => {
    try {
      const s = await call('kg.expand', id, 1)
      scene.current?.setData(s, true)
      if (scene.current) setShown(scene.current.size)
      scene.current?.setVisibleTypes(types)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const maintain = async () => {
    setBusy(true)
    try {
      const r = await call('kg.maintain')
      toast(`Knowledge Graph updated: ${r.changed} source(s) changed, ${r.embedded} embedded, ${r.discoveries} new discover${r.discoveries === 1 ? 'y' : 'ies'}${r.errors.length ? ` · ${r.errors.length} issue(s)` : ''}.`, r.errors.length ? 'warn' : 'info')
      loadSlice()
      loadStatus()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const byType = useMemo(() => {
    const c: Record<string, number> = {}
    for (const n of slice?.nodes ?? []) c[n.type] = (c[n.type] ?? 0) + 1
    return c
  }, [slice])
  const toggleType = (t: string) => setTypes((s) => (s.has(t) ? new Set([...s].filter((x) => x !== t)) : new Set([...s, t])))
  const toggleTrust = (t: Trust) => setTrust((s) => (s.has(t) ? new Set([...s].filter((x) => x !== t)) : new Set([...s, t])))
  const presentTypes = NODE_TYPES.filter((t) => (status?.byType[t] ?? 0) > 0 || byType[t])

  return (
    <div className="relative flex h-full min-h-0 flex-col" data-testid="knowledge-universe">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/8 px-3 py-2">
        <div className="seg" role="group" aria-label="View">
          <button data-active={mode === '3d'} onClick={() => setMode('3d')} aria-pressed={mode === '3d'}>
            <Box size={12} className="mr-1 inline" />
            3D
          </button>
          <button data-active={mode === '2d'} onClick={() => setMode('2d')} aria-pressed={mode === '2d'}>
            <Square size={12} className="mr-1 inline" />
            2D
          </button>
        </div>
        <select className="hud-input !h-7 !py-0 text-[11px]" aria-label="Time range" value={since} onChange={(e) => setSince(e.target.value as typeof since)}>
          {SINCE.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-[11px] text-muted">
          <input type="checkbox" checked={expired} onChange={(e) => setExpired(e.target.checked)} /> Show no-longer-current
        </label>
        <select className="hud-input !h-7 !w-36 !py-0 text-[11px]" aria-label="Relationship type" value={relFilter} onChange={(e) => setRelFilter(e.target.value)} data-testid="kg-rel-filter">
          <option value="">All relationships</option>
          {rels.map((r) => (
            <option key={r.type} value={r.type}>
              {EDGE_LABEL[r.type] ?? r.type.replace(/_/g, ' ')} ({r.n})
            </option>
          ))}
        </select>
        <select className="hud-input !h-7 !w-32 !py-0 text-[11px]" aria-label="Source" value={srcFilter} onChange={(e) => setSrcFilter(e.target.value)} data-testid="kg-src-filter">
          <option value="">All sources</option>
          {srcs.map((r) => (
            <option key={r.source} value={r.source}>
              {r.source} ({r.n})
            </option>
          ))}
        </select>
        <input className="hud-input !h-7 !w-24 !py-0 text-[11px]" placeholder="#tag" aria-label="Tag" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} />
        {Object.entries(CLUSTERABLE).map(([k, label]) => (
          <label key={k} className="flex items-center gap-1 text-[11px] text-muted" title={`Show all ${label.toLowerCase()} as one node`}>
            <input type="checkbox" checked={grouped.has(k)} onChange={(e) => setGrouped((g) => (e.target.checked ? new Set([...g, k]) : new Set([...g].filter((x) => x !== k))))} /> Group {label.toLowerCase()}
          </label>
        ))}
        <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
          {slice && (
            <span data-testid="kg-count">
              Showing {(shown || slice.nodes.length) - (slice.clusters?.length ?? 0) + (slice.clusters ?? []).reduce((s, c) => s + c.count, 0)} of {slice.total.nodes} · {slice.total.edges} relationships
              {slice.clusters?.length ? ` · ${slice.clusters.map((c) => `${c.count} ${c.label.toLowerCase()} grouped`).join(', ')}` : ''}
            </span>
          )}
          {slice?.truncated && (
            <button className="hud-btn" onClick={() => setLimit((l) => l + PAGE)}>
              Load more
            </button>
          )}
          <button className="hud-btn flex items-center gap-1" onClick={() => void maintain()} disabled={busy} title="Ingest new records, extract, link, discover and evaluate now (also runs every 30 minutes)">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Update
          </button>
        </div>
      </div>
      {/* Legend / type filter + trust filter */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/5 px-3 py-1.5" role="group" aria-label="Node types">
        {presentTypes.map((t) => (
          <button key={t} onClick={() => toggleType(t)} aria-pressed={types.has(t)} className={`flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10.5px] ${types.has(t) ? 'border-white/15 text-ink' : 'border-white/5 text-faint'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: typeColor(t), opacity: types.has(t) ? 1 : 0.3 }} />
            {t} <span className="text-faint">{status?.byType[t] ?? 0}</span>
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/10" />
        {TRUSTS.map((t) => (
          <button key={t} onClick={() => toggleTrust(t)} aria-pressed={trust.has(t)} className={`rounded-sm border px-1.5 py-0.5 text-[10.5px] ${trust.has(t) ? 'border-white/15 text-ink' : 'border-white/5 text-faint'}`} title={`Show ${TRUST_LABEL[t].toLowerCase()}`}>
            {TRUST_LABEL[t]} <span className="text-faint">{status?.byTrust[t] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Left: explorers */}
        <div className="flex w-[300px] shrink-0 flex-col border-r border-white/8">
          <div className="flex flex-wrap border-b border-white/8 text-[10.5px]" role="tablist">
            {(
              [
                ['explore', 'Explorer'],
                ['relations', 'Relations'],
                ['discoveries', `Discoveries${status?.discoveriesNew ? ` (${status.discoveriesNew})` : ''}`],
                ['timeline', 'Timeline'],
                ['ask', 'Ask'],
                ['analytics', 'Analytics'],
                ['travel', 'Time travel'],
                ['integrity', 'Integrity'],
                ['add', '+ Add']
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <button key={id} role="tab" data-testid={`kg-tab-${id}`} aria-selected={tab === id} onClick={() => setTab(id)} className={`basis-1/5 grow px-1 py-1.5 ${tab === id ? 'border-b border-accent text-accent' : 'text-muted hover:text-ink'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin">
            {tab === 'explore' && <Explorer onPick={setSelected} highlight={(ids) => scene.current?.highlight(ids)} />}
            {tab === 'relations' && <Relations id={selected} onPick={setSelected} />}
            {tab === 'discoveries' && <Discoveries onPick={setSelected} onChanged={loadStatus} />}
            {tab === 'timeline' && <Timeline onPick={setSelected} />}
            {tab === 'ask' && <Ask onPick={setSelected} highlight={(ids) => scene.current?.highlight(ids)} />}
            {tab === 'analytics' && <Analytics onPick={setSelected} />}
            {tab === 'travel' && <TimeTravel selected={selected} onPick={setSelected} />}
            {tab === 'integrity' && <Integrity onChanged={() => (loadSlice(), loadStatus())} />}
            {tab === 'add' && <CreateNode onCreated={(id) => (setSelected(id), loadSlice(), loadStatus())} />}
          </div>
          <StatusFooter status={status} />
        </div>

        {/* Centre: the graph */}
        <div className="relative min-w-0 flex-1">
          {gl && !error && <div ref={host} className="absolute inset-0" data-testid="kg-canvas" />}
          <div ref={labels} className="nexus-mem-labels pointer-events-none absolute inset-0 overflow-hidden" />
          {!gl && <div className="p-6 text-[12px] text-muted">3D graphics are unavailable here; use the Explorer on the left.</div>}
          {error && <div className="p-6 text-[12px] text-crimson">{error}</div>}
          {slice && !slice.nodes.length && !error && (
            <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-[12px] text-muted">The knowledge graph is empty. Press Update to build it from your memories, projects, goals, tasks, notes, videos and more.</div>
          )}
          <div className="absolute right-2 bottom-2 flex flex-col gap-1">
            <button className="hud-btn !p-1" aria-label="Zoom in" onClick={() => scene.current?.zoom(0.8)}>
              <Plus size={13} />
            </button>
            <button className="hud-btn !p-1" aria-label="Zoom out" onClick={() => scene.current?.zoom(1.25)}>
              <Minus size={13} />
            </button>
            <button className="hud-btn !p-1" aria-label="Recenter" onClick={() => scene.current?.recenter()}>
              <Crosshair size={13} />
            </button>
          </div>
          <div className="pointer-events-none absolute bottom-2 left-2 text-[10px] text-faint">Solid line: from your records · dashed: AI-inferred · dim: AI inference or no longer current</div>
          {hover && (
            <div className="pointer-events-none fixed z-50 max-w-[280px] rounded-sm border border-white/15 bg-[#06121f]/95 px-2 py-1 text-[11px]" style={{ left: hover.x + 12, top: hover.y + 12 }}>
              <div className="text-ink">{hover.node.name}</div>
              <div className="text-faint">
                {hover.node.type} · {TRUST_LABEL[hover.node.trust]} · {Math.round(hover.node.confidence * 100)}%
              </div>
            </div>
          )}
        </div>

        {/* Right: node panel + source inspector */}
        {selected !== null && (
          <div className="w-[340px] shrink-0 overflow-y-auto border-l border-white/8 p-3 scroll-thin" data-testid="kg-node">
            <NodePanel id={selected} onPick={setSelected} onClose={() => setSelected(null)} onExpand={(id) => void expand(id)} onShowRelations={() => setTab('relations')} onTravel={() => setTab('travel')} onCurated={() => (loadSlice(), loadStatus())} />
          </div>
        )}
      </div>
    </div>
  )
}

function useNode(id: number | null): [KNodeDetail | null, () => void] {
  const [d, setD] = useState<KNodeDetail | null>(null)
  const load = () => (id === null ? setD(null) : void call('kg.node', id).then(setD, (e) => toast(errText(e), 'error')))
  useEffect(load, [id])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'knowledge' && load()), [id])
  return [d, load]
}

const TrustBadge = ({ t }: { t: Trust }) => <span className={`rounded-sm border px-1 text-[9.5px] ${t === 'user' ? 'border-accent/50 text-accent' : t === 'verified' ? 'border-emerald-400/40 text-emerald-300' : t === 'inferred' ? 'border-amber/50 text-amber' : 'border-white/20 text-faint'}`}>{TRUST_LABEL[t]}</span>

function NodePanel({ id, onPick, onClose, onExpand, onShowRelations, onTravel, onCurated }: { id: number; onPick: (id: number) => void; onClose: () => void; onExpand: (id: number) => void; onShowRelations: () => void; onTravel: () => void; onCurated: () => void }) {
  const [d, reload] = useNode(id)
  if (!d) return <div className="text-[11px] text-muted">Loading…</div>
  const n = d.node
  const act = async (p: Promise<{ ok: boolean; message: string } | boolean>) => {
    try {
      const r = await p
      toast(typeof r === 'boolean' ? (r ? 'Done.' : 'Nothing to do.') : r.message, typeof r === 'boolean' || r.ok ? 'info' : 'warn')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const open = () => {
    const o = d.source.open
    if (!o) return
    const s = useStore.setState
    if (o.view === 'video') s({ centerView: 'videos', videoFocus: Number(o.id) })
    else if (o.view === 'workforce') s({ centerView: 'workforce', workforceFocus: { missionId: String(o.id), at: Date.now() } })
    else if (o.view === 'sonic') s({ centerView: 'sonic', sonicFocus: { tab: String(o.id ?? 'overview'), at: Date.now() } })
    else if (o.view === 'hockey') s({ centerView: 'hockey', hockeyFocus: { tab: String(o.id ?? 'dashboard'), at: Date.now() } })
    else if (['performance', 'science', 'engineering', 'strategy', 'documents', 'finance', 'evolution', 'contacts', 'dev'].includes(o.view)) s({ centerView: o.view as 'performance' })
    else s({ centerView: null })
  }
  const current = d.edges.filter((e) => !e.validTo)
  return (
    <div className="flex flex-col gap-2.5 text-[11.5px]">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: typeColor(n.type) }} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-ink" data-testid="kg-node-name">
            {n.name}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-faint">
            <span>{n.type}</span>
            <TrustBadge t={n.trust} />
            <span>{Math.round(n.confidence * 100)}% confidence</span>
          </div>
        </div>
        <button aria-label="Close" onClick={onClose} className="text-muted hover:text-ink">
          <X size={14} />
        </button>
      </div>
      {n.validTo && <div className="rounded-sm border border-amber/40 px-2 py-1 text-amber">No longer current since {n.validTo.slice(0, 10)}{d.mergedInto ? ' (merged into another node)' : ''}.</div>}
      {n.description && n.description !== n.name && <div className="whitespace-pre-wrap text-muted">{n.description.slice(0, 1200)}</div>}
      <Curate d={d} onPick={onPick} onTravel={onTravel} onDone={() => (reload(), onCurated())} />

      <section className="rounded-sm border border-white/8 p-2" data-testid="kg-source">
        <div className="mb-1 font-display text-[9px] tracking-[0.18em] text-accent uppercase">Source inspector</div>
        <div>
          From: <span className="text-ink">{d.source.label}</span>
          {n.sourceId ? <span className="text-faint"> #{n.sourceId}</span> : null}
        </div>
        <div className="text-faint">
          Known since {(n.validFrom ?? n.createdAt).slice(0, 10)} · last changed {n.updatedAt.slice(0, 10)}
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {d.source.open && (
            <button className="hud-btn !text-[10.5px]" onClick={open}>
              Open source
            </button>
          )}
          {d.source.url && (
            <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={() => void call('app.openExternal', d.source.url!)}>
              <ExternalLink size={11} /> Link
            </button>
          )}
        </div>
      </section>

      <div className="flex flex-wrap gap-1.5">
        <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={() => onExpand(n.id)} title="Load everything connected to this">
          <Layers size={11} /> Expand
        </button>
        <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={onShowRelations}>
          <Link2 size={11} /> Relationships ({current.length})
        </button>
        {n.trust !== 'user' && (
          <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={() => void act(call('kg.confirm', n.id))} title="Mark as confirmed by you">
            <Check size={11} /> Confirm
          </button>
        )}
        {n.trust !== 'user' && !n.validTo && (
          <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={() => void act(call('kg.reject', n.id))} title="This AI inference is wrong (kept in history)">
            <X size={11} /> Wrong
          </button>
        )}
        {d.mergedInto && (
          <button className="hud-btn flex items-center gap-1 !text-[10.5px]" onClick={() => void act(call('kg.unmerge', n.id))}>
            <GitMerge size={11} /> Undo merge
          </button>
        )}
      </div>

      <section>
        <div className="mb-1 font-display text-[9px] tracking-[0.18em] text-accent uppercase">Connections</div>
        {current.slice(0, 12).map((e) => (
          <button key={e.id} onClick={() => onPick(e.other.id)} className="block w-full truncate py-0.5 text-left text-muted hover:text-ink" title={e.sources[0]?.evidence}>
            <span className="text-faint">{e.src === n.id ? EDGE_LABEL[e.type] ?? e.type : `← ${EDGE_LABEL[e.type] ?? e.type}`}</span> {e.other.name} {!e.explicit && <span className="text-amber">· inferred {Math.round(e.confidence * 100)}%</span>}
          </button>
        ))}
        {current.length > 12 && <div className="text-faint">…and {current.length - 12} more (Relations tab)</div>}
        {!current.length && <div className="text-faint">No connections yet.</div>}
      </section>

      <section data-testid="kg-history">
        <div className="mb-1 font-display text-[9px] tracking-[0.18em] text-accent uppercase">History</div>
        {d.history
          .slice()
          .reverse()
          .slice(0, 12)
          .map((h) => (
            <div key={h.id} className="py-0.5 text-faint">
              <span className="text-muted">{h.at.slice(0, 16).replace('T', ' ')}</span> {h.action}
              {h.actor === 'user' ? ' by you' : ''}
              {h.reason ? ` — ${h.reason}` : ''}
              {h.action === 'update' && h.before && (
                <div className="pl-2 text-[10.5px]">
                  {Object.keys(h.after ?? {})
                    .slice(0, 3)
                    .map((k) => `${k}: ${String(h.before?.[k] ?? '—').slice(0, 40)} → ${String(h.after?.[k] ?? '—').slice(0, 40)}`)
                    .join(' · ')}
                </div>
              )}
            </div>
          ))}
      </section>
    </div>
  )
}

function Explorer({ onPick, highlight }: { onPick: (id: number) => void; highlight: (ids: number[]) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<KNode[] | null>(null)
  const search = async () => {
    if (!q.trim()) return (setRes(null), highlight([]))
    try {
      const r = await call('kg.search', q.trim())
      setRes(r)
      highlight(r.map((n) => n.id))
      if (!r.length) toast('Nothing in the knowledge graph matches that.', 'info')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const [top, setTop] = useState<GraphSlice | null>(null)
  useEffect(() => void call('kg.slice', { limit: 60 }).then(setTop, () => undefined), [])
  const list = res ?? top?.nodes ?? []
  return (
    <div className="flex flex-col gap-2">
      <form onSubmit={(e) => (e.preventDefault(), void search())} className="flex gap-1">
        <input className="hud-input min-w-0 flex-1 !text-[11.5px]" placeholder="Search everything JARVIS knows" aria-label="Search knowledge" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="hud-btn !p-1.5" aria-label="Search">
          <Search size={12} />
        </button>
      </form>
      <div className="text-[10px] text-faint">{res ? `${res.length} match(es)` : 'Most important and connected'}</div>
      {list.map((n) => (
        <button key={n.id} onClick={() => onPick(n.id)} className="flex w-full items-start gap-1.5 rounded-sm px-1 py-1 text-left hover:bg-white/[0.04]" data-testid={`kg-item-${n.id}`}>
          <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: typeColor(n.type) }} />
          <span className="min-w-0">
            <span className="block truncate text-[11.5px] text-ink">{n.name}</span>
            <span className="text-[10px] text-faint">
              {n.type} · {TRUST_LABEL[n.trust]}
              {n.degree !== undefined ? ` · ${n.degree} links` : ''}
            </span>
          </span>
        </button>
      ))}
    </div>
  )
}

function Relations({ id, onPick }: { id: number | null; onPick: (id: number) => void }) {
  const [d] = useNode(id)
  const [target, setTarget] = useState('')
  const [found, setFound] = useState<KNode[]>([])
  const [type, setType] = useState<string>('related_to')
  if (id === null) return <div className="text-[11px] text-muted">Select a node in the graph (or in the Explorer) to see how it connects.</div>
  if (!d) return <div className="text-[11px] text-muted">Loading…</div>
  const groups = new Map<string, KNodeDetail['edges']>()
  for (const e of d.edges) groups.set(e.type, [...(groups.get(e.type) ?? []), e])
  const reject = async (eid: number) => {
    try {
      const r = await call('kg.rejectEdge', eid)
      toast(r.message, r.ok ? 'info' : 'warn')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="flex flex-col gap-2 text-[11px]" data-testid="kg-relations">
      <div className="text-ink">{d.node.name}</div>
      {[...groups].map(([t, es]) => (
        <div key={t}>
          <div className="font-display text-[9px] tracking-[0.18em] text-accent uppercase">
            {EDGE_LABEL[t] ?? t} ({es.length})
          </div>
          {es.map((e) => (
            <div key={e.id} className={`mt-1 rounded-sm border border-white/6 p-1.5 ${e.validTo ? 'opacity-50' : ''}`}>
              <button className="text-left text-ink hover:text-accent" onClick={() => onPick(e.other.id)}>
                {e.src === d.node.id ? '→' : '←'} {e.other.name}
              </button>
              <div className="text-faint">
                {e.explicit ? 'From your records' : `AI-inferred · ${Math.round(e.confidence * 100)}% confidence`}
                {e.validTo ? ` · ended ${e.validTo.slice(0, 10)}` : ''}
              </div>
              {e.sources.slice(0, 2).map((s, i) => (
                <div key={i} className="text-[10.5px] text-muted">
                  “{s.evidence.slice(0, 160)}” <span className="text-faint">({s.sourceType})</span>
                </div>
              ))}
              {!e.explicit && !e.validTo && (
                <button className="mt-0.5 text-[10px] text-faint hover:text-crimson" onClick={() => void reject(e.id)}>
                  This connection is wrong
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
      {!d.edges.length && <div className="text-faint">No relationships yet.</div>}
      <div className="mt-2 rounded-sm border border-white/8 p-2">
        <div className="mb-1 font-display text-[9px] tracking-[0.18em] text-accent uppercase">Link to…</div>
        <select className="hud-input mb-1 w-full !text-[11px]" aria-label="Relationship type" value={type} onChange={(e) => setType(e.target.value)}>
          {EDGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {EDGE_LABEL[t]}
            </option>
          ))}
        </select>
        <form onSubmit={(e) => (e.preventDefault(), void call('kg.search', target).then(setFound))} className="flex gap-1">
          <input className="hud-input min-w-0 flex-1 !text-[11px]" placeholder="Find what to link to" aria-label="Link target" value={target} onChange={(e) => setTarget(e.target.value)} />
          <button className="hud-btn !p-1.5" aria-label="Find">
            <Search size={12} />
          </button>
        </form>
        {found
          .filter((n) => n.id !== d.node.id)
          .slice(0, 6)
          .map((n) => (
            <button key={n.id} className="mt-1 block w-full truncate text-left text-muted hover:text-accent" onClick={() => void call('kg.link', d.node.id, n.id, type).then((r) => (toast(r.message, r.ok ? 'info' : 'warn'), setFound([])))}>
              + {EDGE_LABEL[type]} {n.name}
            </button>
          ))}
      </div>
    </div>
  )
}

function Discoveries({ onPick, onChanged }: { onPick: (id: number) => void; onChanged: () => void }) {
  const [status, setStatus] = useState<'new' | 'all'>('new')
  const [list, setList] = useState<Discovery[] | null>(null)
  const load = () => void call('kg.discoveries', status).then(setList, (e) => toast(errText(e), 'error'))
  useEffect(load, [status])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'knowledge' && load()), [status])
  const resolve = async (id: number, accept: boolean) => {
    try {
      const r = await call('kg.resolve', id, accept)
      toast(r.message, r.ok ? 'info' : 'warn')
      load()
      onChanged()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="flex flex-col gap-2 text-[11px]" data-testid="kg-discoveries">
      <div className="flex gap-1">
        {(['new', 'all'] as const).map((s) => (
          <button key={s} className={`rounded-sm border px-1.5 py-0.5 text-[10.5px] ${status === s ? 'border-accent/50 text-accent' : 'border-white/10 text-muted'}`} onClick={() => setStatus(s)}>
            {s === 'new' ? 'To review' : 'All'}
          </button>
        ))}
      </div>
      {list?.length === 0 && <div className="text-faint">Nothing to review. Discoveries appear as the graph finds hidden connections, recurring themes, contradictions, gaps, stale work and duplicates.</div>}
      {list?.map((d) => (
        <div key={d.id} className="rounded-sm border border-white/8 p-2" data-testid={`kg-discovery-${d.id}`}>
          <div className="flex items-center gap-1.5">
            <Sparkles size={11} className="text-accent" />
            <span className="font-display text-[9px] tracking-[0.16em] text-accent uppercase">{d.kind}</span>
            <span className="ml-auto text-faint">{Math.round(d.confidence * 100)}%</span>
          </div>
          <div className="mt-1 text-ink">{d.title}</div>
          <div className="mt-0.5 text-muted">{d.why}</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {d.nodeIds.slice(0, 4).map((id) => (
              <button key={id} className="text-[10px] text-faint underline decoration-dotted hover:text-accent" onClick={() => onPick(id)}>
                show #{id}
              </button>
            ))}
          </div>
          {d.status === 'new' ? (
            <div className="mt-1.5 flex gap-1.5">
              {['relationship', 'duplicate'].includes(d.kind) && (
                <button className="hud-btn !text-[10.5px]" onClick={() => void resolve(d.id, true)}>
                  {d.kind === 'duplicate' ? 'Merge' : 'Link them'}
                </button>
              )}
              {!['relationship', 'duplicate'].includes(d.kind) && (
                <button className="hud-btn !text-[10.5px]" onClick={() => void resolve(d.id, true)}>
                  Handled
                </button>
              )}
              <button className="hud-btn !text-[10.5px]" onClick={() => void resolve(d.id, false)}>
                Dismiss
              </button>
            </div>
          ) : (
            <div className="mt-1 text-[10px] text-faint">{d.status}</div>
          )}
        </div>
      ))}
    </div>
  )
}

function Timeline({ onPick }: { onPick: (id: number) => void }) {
  const [rows, setRows] = useState<KTimelineRow[] | null>(null)
  const [only, setOnly] = useState<string>('')
  const load = (before?: string) =>
    void call('kg.timeline', { limit: 80, before, types: only ? [only] : undefined }).then(
      (r) => setRows((prev) => (before ? [...(prev ?? []), ...r] : r)),
      (e) => toast(errText(e), 'error')
    )
  useEffect(() => load(), [only])
  const ACTION: Record<string, string> = { create: 'added', update: 'changed', expire: 'no longer current', merge: 'merged', unmerge: 'merge undone' }
  return (
    <div className="flex flex-col gap-1 text-[11px]" data-testid="kg-timeline">
      <select className="hud-input mb-1 !text-[11px]" aria-label="Timeline type" value={only} onChange={(e) => setOnly(e.target.value)}>
        <option value="">Everything</option>
        {NODE_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
        <option value="relationship">relationships</option>
      </select>
      {rows?.map((h) => (
        <button key={h.id} className="flex gap-1.5 rounded-sm px-1 py-0.5 text-left hover:bg-white/[0.04]" onClick={() => h.entity === 'node' && onPick(h.entityId)}>
          <span className="w-[74px] shrink-0 text-faint">{h.at.slice(0, 10)}</span>
          <span className="min-w-0">
            <span className="text-muted">{ACTION[h.action] ?? h.action}</span> <span className="text-ink">{h.name}</span>
            <span className="text-faint"> · {h.type}</span>
          </span>
        </button>
      ))}
      {rows && rows.length >= 80 && (
        <button className="hud-btn mt-1" onClick={() => load(rows.at(-1)!.at)}>
          Older
        </button>
      )}
      {rows?.length === 0 && <div className="text-faint">No changes recorded yet.</div>}
    </div>
  )
}

function Ask({ onPick, highlight }: { onPick: (id: number) => void; highlight: (ids: number[]) => void }) {
  const [q, setQ] = useState('')
  const [facts, setFacts] = useState<ContextFact[] | null>(null)
  const [busy, setBusy] = useState(false)
  const ask = async () => {
    if (!q.trim()) return
    setBusy(true)
    try {
      const r = await call('kg.ask', q.trim())
      setFacts(r)
      highlight(r.map((f) => f.node.id))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2 text-[11px]" data-testid="kg-ask">
      <div className="text-faint">What JARVIS would bring into a conversation about this — direct matches and what they connect to, ranked by meaning, connection, recency, importance and trust.</div>
      <form onSubmit={(e) => (e.preventDefault(), void ask())} className="flex gap-1">
        <input className="hud-input min-w-0 flex-1 !text-[11.5px]" placeholder="e.g. What should I do next on TaxPilot?" aria-label="Ask the knowledge graph" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="hud-btn !p-1.5" aria-label="Ask" disabled={busy}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
        </button>
      </form>
      {facts?.length === 0 && <div className="text-faint">Nothing relevant found.</div>}
      {facts?.map((f) => (
        <button key={f.node.id} className="rounded-sm border border-white/6 p-1.5 text-left hover:border-accent/40" onClick={() => onPick(f.node.id)}>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: typeColor(f.node.type) }} />
            <span className="truncate text-ink">{f.node.name}</span>
            <span className="ml-auto text-faint">{f.score.toFixed(2)}</span>
          </div>
          <div className="text-faint">
            {f.node.type} · {TRUST_LABEL[f.node.trust]} · {f.via}
          </div>
        </button>
      ))}
    </div>
  )
}

function StatusFooter({ status }: { status: KFullStatus | null }) {
  const calls = useStore((s) => s.settings?.memory.graphAiCalls ?? 4)
  if (!status) return null
  return (
    <div className="border-t border-white/8 px-2 py-1.5 text-[10px] text-faint" data-testid="kg-status">
      <div>
        {status.nodes} nodes · {status.edges} relationships · updated {ago(status.lastMaintenance)}
      </div>
      <div>
        Retrieval@5: {status.retrievalAt5 === null ? 'not measured yet' : `${Math.round(status.retrievalAt5 * 100)}%`}
        {status.retrievalBaseline !== null && status.retrievalAt5 !== null ? ` (similarity alone ${Math.round(status.retrievalBaseline * 100)}%)` : ''}
        {' · '}
        {status.semantic ? 'on-device meaning search' : 'keyword only (embedding model missing)'}
      </div>
      {status.pendingExtraction > 0 && <div>{status.pendingExtraction} record(s) awaiting AI entity extraction ({calls ? `${calls} AI call${calls === 1 ? '' : 's'} of up to 6 records per update` : 'off'} · Settings → Memory)</div>}
      {status.errors.length > 0 && <div className="text-amber">Last update: {status.errors.length} issue(s) — {status.errors[0]}</div>}
      <div>Notion export: {status.notion.enabled ? `on (${status.notion.pages} page${status.notion.pages === 1 ? '' : 's'}${status.notion.lastError ? `; ${status.notion.lastError}` : ''})` : 'off'}</div>
    </div>
  )
}
