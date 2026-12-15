// NEXUS mode: a live map of JARVIS. The existing holographic core sits in the centre (it is the
// Brain's face and reflects the real assistant state); every branch is a node around it, and the
// links between them light up from real main-process events (see @shared/nexus). Nothing animates
// unless something actually happened — idle links stay still.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, MessageSquare, Network, Orbit, Settings as Gear, X } from 'lucide-react'
import { BRANCH_IDS, type BranchDetail, type BranchId, type BranchSummary } from '@shared/branches'
import { EMPTY_FLOW, applyEvent, branchOfJob, decay, linkState, type LinkState, type NexusFlow, type NexusOp } from '@shared/nexus'
import type { Memory } from '@shared/types'
import { CenterStage } from '../panels/CenterStage'
import { Comms } from '../panels/Comms'
import { NexusMemory } from './NexusMemory'
import { BRANCH_ICON, STATE, StateBadge, openBranch, useBranches } from '../branches/Branches'
import { openMemoryUniverse } from '../memory/MemoryUniverse'
import { SYSTEM, SYSTEM_IDS, systemOf, type SystemId } from '@shared/systems'
import { openModule, openSystem, useSystems } from '../systems/Systems'
import { openSettings, useStore, type SettingsSection } from '../state/store'
import { call, errText } from '../lib/rpc'

/** Ring order: related systems sit next to each other. The Brain is the core itself. */
/** Ring order: the nine systems around BRAIN (the core itself). Each node aggregates its branches. */
const RING: SystemId[] = ['memory', 'voice', 'intelligence', 'spatial', 'automation', 'evolution', 'science', 'integrations', 'workforce']

/** Short node captions (the full branch name is in the tooltip and panel). */
const SHORT: Record<BranchId, string> = {
  brain: 'Brain',
  finance: 'Finance',
  voice: 'Voice',
  intelligence: 'Intelligence',
  memory: 'Memory',
  spatial: 'Spatial',
  automation: 'Automation',
  integrations: 'Tools',
  learn: 'Learning',
  science: 'Scientific',
  engineering: 'Engineering',
  strategy: 'Strategy',
  archive: 'Archive',
  studio: 'Creative',
  documents: 'Documents',
  performance: 'Performance',
  evolution: 'Self Improvement',
  workforce: 'Agent',
  hockey: 'Hockey',
  sonic: 'Sonic'
}

export const LINK: Record<LinkState, { label: string; color: string }> = {
  active: { label: 'Active', color: '#5fe3ff' },
  processing: { label: 'Processing', color: '#ffd36b' },
  completed: { label: 'Completed', color: '#3ddc84' },
  error: { label: 'Error', color: 'var(--color-crimson)' },
  idle: { label: 'Idle', color: 'rgba(125, 215, 255, 0.95)' },
  offline: { label: 'Offline', color: 'rgba(160, 170, 185, 0.7)' }
}

const reduced = () => !!useStore.getState().settings?.appearance.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface Geo {
  w: number
  h: number
  cx: number
  cy: number
  orb: number
  inner: number
  nodes: Record<string, { x: number; y: number; path: string }>
}

function geometry(w: number, h: number): Geo {
  const cx = w / 2
  const cy = h / 2
  // The core is the centrepiece: as large as the ring of nodes allows (its box includes the caption).
  const orb = Math.max(220, Math.min(w * 0.5, h * 0.72))
  const inner = orb * 0.24
  const rx = Math.max(orb * 0.66, w / 2 - 100)
  const ry = Math.max(orb * 0.58, h / 2 - 74)
  const nodes: Geo['nodes'] = {}
  RING.forEach((id, i) => {
    const a = -Math.PI / 2 + (i / RING.length) * Math.PI * 2
    const x = cx + Math.cos(a) * rx
    const y = cy + Math.sin(a) * ry
    // Stop at the node's outer ring so the conduit plugs into it rather than running under it.
    const len = Math.hypot(x - cx, y - cy)
    const ex = x - ((x - cx) / len) * 40
    const ey = y - ((y - cy) / len) * 40
    const sx = cx + Math.cos(a) * inner
    const sy = cy + Math.sin(a) * inner
    // A slight curve (perpendicular offset) reads as a holographic conduit rather than a spoke.
    const mx = (sx + x) / 2 - Math.sin(a) * 18
    const my = (sy + y) / 2 + Math.cos(a) * 18
    nodes[id] = {
      x,
      y,
      path: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`
    }
  })
  return { w, h, cx, cy, orb, inner, nodes }
}

/** Live flow from real events: chat tools, assistant state, background work, data changes. */
function useFlow(): NexusFlow {
  const [flow, setFlow] = useState<NexusFlow>(EMPTY_FLOW)
  const tools = useStore((s) => s.tools)
  const cats = useRef(new Map<string, string>())
  useEffect(() => {
    cats.current = new Map(tools.map((t) => [t.name, t.category]))
  }, [tools])
  useEffect(() => {
    const off = window.jarvis.on((e) => setFlow((f) => applyEvent(f, e, (n) => cats.current.get(n), Date.now())))
    const t = setInterval(() => setFlow((f) => decay(f, Date.now())), 1000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [])
  return flow
}

/** Running background jobs per branch (refreshed when jobs change). */
function useJobs(): Partial<Record<BranchId, string[]>> {
  const [jobs, setJobs] = useState<Partial<Record<BranchId, string[]>>>({})
  useEffect(() => {
    let alive = true
    const load = () =>
      void call('jobs.list', ['running'])
        .then((list) => {
          if (!alive) return
          const by: Partial<Record<BranchId, string[]>> = {}
          for (const j of list) (by[branchOfJob(j.kind)] ??= []).push(j.title)
          setJobs(by)
        })
        .catch(() => undefined)
    load()
    const t = setInterval(load, 20_000)
    const off = window.jarvis.on((e) => e.type === 'jobs-changed' && load())
    return () => {
      alive = false
      clearInterval(t)
      off()
    }
  }, [])
  return jobs
}

/**
 * NEXUS: the map fills the screen. Chat lives behind a small orb in the top-right corner; it stays
 * mounted while closed (drafts, attachments and approval cards keep working) and opens by itself when
 * something needs the user: an approval, the focus-chat hotkey, a dropped file or a blocked message.
 */
export function Nexus() {
  const [chat, setChat] = useState(false)
  const [unread, setUnread] = useState(false)
  const chatRef = useRef(chat)
  chatRef.current = chat
  const approvals = useStore((s) => s.approvals.length)
  useEffect(() => {
    if (approvals > 0) setChat(true)
  }, [approvals])
  useEffect(() => {
    const off = window.jarvis.on((e) => {
      if (e.type === 'focus-input' || e.type === 'chat-blocked') setChat(true)
      else if ((e.type === 'chat-done' || e.type === 'chat-error') && !chatRef.current) setUnread(true)
    })
    const onAttach = () => setChat(true)
    window.addEventListener('jarvis-attach', onAttach)
    return () => {
      off()
      window.removeEventListener('jarvis-attach', onAttach)
    }
  }, [])
  const toggle = () => {
    setChat((c) => !c)
    setUnread(false)
  }
  return (
    <div className="flex min-h-0 flex-1">
      <NexusMap chatOpen={chat} unread={unread} onToggleChat={toggle} />
      <aside
        className={`min-h-0 shrink-0 overflow-hidden transition-[width,margin,opacity] duration-300 ease-out ${chat ? 'ml-3 w-[min(430px,38%)] opacity-100' : 'pointer-events-none ml-0 w-0 opacity-0'}`}
        aria-hidden={!chat}
        inert={!chat}
        data-testid="nexus-chat"
      >
        <div className="h-full w-[min(430px,38vw)] min-w-[340px]">
          <Comms />
        </div>
      </aside>
    </div>
  )
}

/** The small orb that opens and closes chat; it carries the assistant's state and an unread mark. */
function ChatOrb({ open, unread, onClick }: { open: boolean; unread: boolean; onClick: () => void }) {
  const assistant = useStore((s) => s.assistant)
  const color =
    assistant === 'error' ? 'var(--color-crimson)' : assistant === 'processing' || assistant === 'executing' ? '#ffd36b' : assistant === 'listening' || assistant === 'speaking' ? '#5fe3ff' : '#40c4ff'
  return (
    <button
      className="no-drag group absolute top-3 right-4 z-20 flex flex-col items-center gap-1"
      onClick={onClick}
      aria-label={open ? 'Close chat' : 'Open chat'}
      aria-expanded={open}
      title={open ? 'Close chat' : 'Open chat'}
      data-testid="nexus-chat-orb"
    >
      <span className={`nexus-chat-orb ${assistant !== 'idle' ? 'busy' : ''} ${open ? 'open' : ''}`} style={{ ['--orb' as string]: color }}>
        {open ? <X size={15} /> : <MessageSquare size={14} />}
        {unread && !open && <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-black/70 bg-amber" aria-label="New reply" />}
      </span>
      <span className="font-display text-[8.5px] tracking-[0.24em] text-muted uppercase group-hover:text-accent">{open ? 'Close' : 'Chat'}</span>
    </button>
  )
}

function NexusMap({ chatOpen, unread, onToggleChat }: { chatOpen: boolean; unread: boolean; onToggleChat: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const branches = useBranches()
  const flow = useFlow()
  const jobs = useJobs()
  const assistant = useStore((s) => s.assistant)
  const [hover, setHover] = useState<BranchId | null>(null)
  const [open, setOpen] = useState<BranchId | null>(null)
  // Memory is not a side panel: it turns NEXUS into the inside of the memory core.
  const [memory, setMemory] = useState(false)
  const orbRef = useRef<HTMLDivElement>(null)
  const openNode = (id: BranchId) => {
    if (id !== 'memory') return setOpen(id)
    setOpen(null)
    setHover(null)
    setMemory(true)
  }
  const motion = !reduced()

  useEffect(() => {
    const el = host.current
    if (!el) return
    const ro = new ResizeObserver(([e]) =>
      setSize({
        w: Math.round(e.contentRect.width),
        h: Math.round(e.contentRect.height)
      })
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Esc closes the panel before anything else (the app's own Esc handler would cancel the reply).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      setOpen(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  const geo = useMemo(() => (size.w && size.h ? geometry(size.w, size.h) : null), [size.w, size.h])
  const systems = useSystems()
  const branchById = useMemo(() => new Map((branches ?? []).map((b) => [b.id, b])), [branches])
  // A node is a system: its summary, link state, label and jobs aggregate its branches.
  const byId = useMemo(() => {
    const out = new Map<BranchId, BranchSummary>()
    for (const sys of systems ?? []) {
      const own = branchById.get(sys.id)
      out.set(sys.id, { id: sys.id, name: SYSTEM[sys.id].name, description: sys.description, state: sys.state, activity: sys.activity, lastActivity: sys.lastActivity, connections: own?.connections ?? { ok: 0, total: 0 } })
    }
    return out
  }, [systems, branchById])
  const sysJobs = useMemo(() => {
    const out: Partial<Record<BranchId, string[]>> = {}
    for (const id of SYSTEM_IDS) out[id] = SYSTEM[id].branches.flatMap((b) => jobs[b] ?? [])
    return out
  }, [jobs])
  const sysLabel = (id: SystemId) => SYSTEM[id].branches.map((b) => flow.links[b]?.label).find(Boolean) ?? null
  const states = useMemo(() => {
    const rank: Record<LinkState, number> = { active: 5, processing: 4, error: 3, completed: 2, idle: 1, offline: 0 }
    const out = {} as Record<BranchId, LinkState>
    for (const id of BRANCH_IDS) out[id] = linkState(id, flow, branchById.get(id)?.state, jobs[id]?.length ?? 0)
    for (const id of SYSTEM_IDS) {
      const own = out[id]
      const best = SYSTEM[id].branches.map((b) => out[b]).sort((a, z) => rank[z] - rank[a])[0]
      out[id] = own === 'offline' && rank[best] <= rank.idle ? 'offline' : rank[best] > rank[own] ? best : own
    }
    return out
  }, [flow, branchById, jobs])

  const online = systems?.filter((b) => b.state !== 'offline').length ?? 0
  const live = SYSTEM_IDS.filter((id) => states[id] === 'active' || states[id] === 'processing').length

  return (
    <div ref={host} className={`nexus relative min-h-0 flex-1 overflow-hidden rounded-sm ${memory ? 'memory-mode' : ''}`} data-testid="nexus">
      <ChatOrb open={chatOpen} unread={unread} onClick={onToggleChat} />
      <Particles busy={live > 0 || assistant !== 'idle'} enabled={motion && !memory} />
      {geo && (
        <>
          <svg className="nexus-fadeable pointer-events-none absolute inset-0" width={geo.w} height={geo.h} aria-hidden>
            <defs>
              <radialGradient id="nexus-halo">
                <stop offset="0%" stopColor="rgba(64,196,255,0.16)" />
                <stop offset="100%" stopColor="rgba(64,196,255,0)" />
              </radialGradient>
              <filter id="nexus-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="3" />
              </filter>
              {/* Keep the conduits from running through text: the core's caption and the node labels. */}
              <mask id="nexus-text-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={geo.w} height={geo.h}>
                <rect x="0" y="0" width={geo.w} height={geo.h} fill="white" />
                <rect x={geo.cx - geo.orb * 0.34} y={geo.cy + geo.orb * 0.24} width={geo.orb * 0.68} height={geo.orb * 0.22} rx="14" fill="black" />
                {RING.map((id) => {
                  const n = geo.nodes[id]
                  const lw = SHORT[id].length * 11 + 14
                  return <rect key={id} x={n.x - lw / 2} y={n.y + 34} width={lw} height={34} rx="6" fill="black" />
                })}
              </mask>
            </defs>
            <circle cx={geo.cx} cy={geo.cy} r={geo.orb * 0.62} fill="url(#nexus-halo)" />
            <ellipse cx={geo.cx} cy={geo.cy} rx={geo.w / 2 - 100} ry={geo.h / 2 - 74} fill="none" stroke="rgba(64,196,255,0.07)" strokeDasharray="2 6" />
            <g mask="url(#nexus-text-mask)">
              {RING.map((id) => {
                const st = states[id]
                const hot = hover === id || open === id
                const live = st !== 'idle' && st !== 'offline'
                const flowing = motion && (st === 'active' || st === 'processing')
                const dim = hover && !hot ? 0.35 : 1
                return (
                  <g key={id}>
                    {/* Glow: a wide, blurred copy of the conduit (static, so it costs nothing per frame). */}
                    <path
                      d={geo.nodes[id].path}
                      fill="none"
                      stroke={LINK[st].color}
                      strokeWidth={hot ? 10 : live ? 8 : 5}
                      strokeOpacity={(hot ? 0.6 : live ? 0.45 : st === 'offline' ? 0.08 : 0.24) * dim}
                      strokeLinecap="round"
                      filter="url(#nexus-glow)"
                    />
                    <path
                      d={geo.nodes[id].path}
                      fill="none"
                      stroke={LINK[st].color}
                      strokeWidth={hot ? 3 : live ? 2.2 : st === 'offline' ? 1.1 : 1.5}
                      strokeOpacity={(st === 'idle' ? 0.8 : st === 'offline' ? 0.6 : 1) * dim}
                      strokeDasharray={st === 'offline' ? '1 5' : st === 'idle' ? '4 5' : flowing ? '8 7' : undefined}
                      strokeLinecap="round"
                      className={flowing ? (st === 'active' ? 'nexus-flow' : 'nexus-flow slow') : st === 'completed' || st === 'error' ? 'nexus-fade' : undefined}
                      style={live || hot ? { filter: `drop-shadow(0 0 5px ${LINK[st].color})` } : undefined}
                      data-link={id}
                      data-state={st}
                    />
                  </g>
                )
              })}
            </g>
          </svg>

          {/* Packets: a dot travelling along the real path, e.g. Intelligence → Brain → Finance. */}
          {motion &&
            !memory &&
            flow.transfers.map((t) =>
              [
                t.from !== 'brain' && geo.nodes[systemOf(t.from)] && systemOf(t.from) !== 'brain'
                  ? {
                      key: `${t.id}a`,
                      path: geo.nodes[systemOf(t.from)].path,
                      reverse: true,
                      delay: 0
                    }
                  : null,
                t.to !== 'brain' && geo.nodes[systemOf(t.to)] && systemOf(t.to) !== 'brain'
                  ? {
                      key: `${t.id}b`,
                      path: geo.nodes[systemOf(t.to)].path,
                      reverse: false,
                      delay: t.from !== 'brain' ? 0.7 : 0
                    }
                  : null
              ]
                .filter((x) => !!x)
                .map((p) => (
                  <span
                    key={p!.key}
                    className="nexus-packet"
                    style={{
                      offsetPath: `path('${p!.path}')`,
                      animationDirection: p!.reverse ? 'reverse' : 'normal',
                      animationDelay: `${p!.delay}s`
                    }}
                  />
                ))
            )}

          {/* The existing JARVIS core: real assistant state, click to talk. */}
          <div
            ref={orbRef}
            className="nexus-orb absolute flex flex-col"
            style={{
              left: geo.cx - geo.orb / 2,
              top: geo.cy - geo.orb / 2,
              width: geo.orb,
              height: geo.orb,
              transform: memory ? 'scale(var(--orb-k, 1.1))' : 'scale(1)'
            }}
          >
            <CenterStage holo />
          </div>
          <button
            className="nexus-fadeable no-drag absolute -translate-x-1/2 font-display text-[9px] tracking-[0.3em] uppercase transition hover:text-accent"
            style={{
              left: geo.cx,
              top: Math.max(4, geo.cy - geo.orb * 0.4),
              color: states.brain === 'idle' ? 'var(--color-muted)' : LINK[states.brain].color
            }}
            onClick={() => setOpen('brain')}
            onMouseEnter={() => setHover('brain')}
            onMouseLeave={() => setHover(null)}
            aria-label="Brain"
            data-node="brain"
          >
            ◆ Brain · {LINK[states.brain].label}
          </button>

          <div className="nexus-fadeable">
            {RING.map((id) => (
              <Node
                key={id}
                id={id}
                geo={geo}
                b={byId.get(id)}
                st={states[id]}
                label={sysLabel(id)}
                jobs={sysJobs[id]}
                hot={hover === id || open === id}
                onHover={setHover}
                onOpen={openNode}
              />
            ))}
          </div>

          {hover && hover !== open && !memory && <Tooltip id={hover} geo={geo} b={byId.get(hover)} st={states[hover]} label={sysLabel(hover as SystemId)} jobs={sysJobs[hover]} />}
        </>
      )}

      {/* HUD readouts */}
      <div className="nexus-fadeable pointer-events-none absolute top-3 left-4 flex items-center gap-2 font-display text-[10px] tracking-[0.28em] uppercase text-muted">
        <Network size={13} className="text-accent" />
        <span className="text-ink/90">Nexus</span>
        <span>·</span>
        <span>{systems ? `${online}/${systems.length} systems online` : 'Reading systems…'}</span>
        <span>·</span>
        <span style={{ color: live ? LINK.active.color : undefined }}>{live ? `${live} active` : 'Quiet'}</span>
      </div>
      <div className="nexus-fadeable">
        <OpsFeed ops={flow.ops} onOpen={(b) => openNode(systemOf(b))} />
      </div>
      <div
        className="nexus-fadeable pointer-events-none absolute right-4 bottom-3 flex flex-col items-end gap-1 font-display text-[8.5px] tracking-[0.18em] uppercase text-muted"
        aria-label="Link states"
      >
        {(Object.keys(LINK) as LinkState[]).map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="inline-block h-[2px] w-3.5" style={{ background: LINK[k].color }} />
            {LINK[k].label}
          </span>
        ))}
      </div>

      {memory && geo && (
        <NexusMemory
          reduced={!motion}
          centerOffset={geo.orb * 0.11}
          onScale={(k) => orbRef.current?.style.setProperty('--orb-k', String(Math.min(2.2, Math.max(0.55, k * 1.1))))}
          onExit={() => setMemory(false)}
        />
      )}
      {open && <NodePanel id={open} summary={byId.get(open)} st={states[open]} flow={flow} jobs={sysJobs[open]} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Node(props: {
  id: BranchId
  geo: Geo
  b: BranchSummary | undefined
  st: LinkState
  label: string | null
  jobs?: string[]
  hot: boolean
  onHover: (id: BranchId | null) => void
  onOpen: (id: BranchId) => void
}) {
  const { id, geo, b, st, hot } = props
  const p = geo.nodes[id]
  const color = LINK[st].color
  const busy = st === 'active' || st === 'processing'
  const name = b?.name ?? id
  return (
    <button
      className="no-drag group absolute flex w-[150px] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1.5 outline-none"
      style={{ left: p.x, top: p.y }}
      onMouseEnter={() => props.onHover(id)}
      onMouseLeave={() => props.onHover(null)}
      onFocus={() => props.onHover(id)}
      onBlur={() => props.onHover(null)}
      onClick={() => props.onOpen(id)}
      aria-label={`${name}: ${b ? STATE[b.state].label : 'loading'}; link ${LINK[st].label}`}
      data-node={id}
      data-state={st}
    >
      <span
        className={`nexus-node relative flex h-16 w-16 items-center justify-center ${busy ? 'busy' : ''} ${hot ? 'hot' : ''}`}
        style={{
          color: st === 'offline' ? 'var(--color-faint)' : st === 'idle' ? 'var(--color-ink)' : color,
          ['--node' as string]: color
        }}
      >
        {BRANCH_ICON[id](26)}
        {b && <span className="absolute top-0.5 right-0.5 h-3 w-3 rounded-full border-2 border-[#030912]" style={{ background: STATE[b.state].color }} />}
      </span>
      <span className={`max-w-full truncate font-display text-[11.5px] tracking-[0.22em] uppercase ${hot ? 'text-accent' : 'text-ink/85'}`}>{SHORT[id]}</span>
      <span className="h-3.5 max-w-full truncate text-[11px] leading-[14px]" style={{ color: st === 'idle' ? 'var(--color-faint)' : color }}>
        {busy || st === 'completed' || st === 'error' ? (props.label ?? props.jobs?.[0] ?? LINK[st].label) : st === 'offline' ? 'Offline' : ''}
      </span>
    </button>
  )
}

function Tooltip({ id, geo, b, st, label, jobs }: { id: BranchId; geo: Geo; b: BranchSummary | undefined; st: LinkState; label: string | null; jobs?: string[] }) {
  const p = id === 'brain' ? { x: geo.cx, y: geo.cy - geo.orb * 0.4 + 18 } : geo.nodes[id]
  const right = p.x < geo.w / 2
  const below = p.y < geo.h * 0.3
  return (
    <div
      className="pointer-events-none absolute z-20 w-[250px]"
      style={{
        left: right ? p.x + 84 : p.x - 334,
        top: below ? p.y + 10 : p.y - 70
      }}
      role="tooltip"
    >
      <div className="hud-panel px-3 py-2 text-[11.5px]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display text-[10px] tracking-[0.22em] uppercase text-ink">{b?.name ?? id}</span>
          {b && <StateBadge state={b.state} />}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[10.5px]" style={{ color: LINK[st].color }}>
          <span className="inline-block h-[2px] w-3" style={{ background: LINK[st].color }} />
          Link {LINK[st].label.toLowerCase()}
          {label ? ` · ${label}` : ''}
        </div>
        <div className="mt-1 line-clamp-2 text-muted">{jobs?.length ? `Job: ${jobs[0]}` : (b?.activity ?? '…')}</div>
      </div>
    </div>
  )
}

function OpsFeed({ ops, onOpen }: { ops: NexusOp[]; onOpen: (id: BranchId) => void }) {
  const recent = ops.slice(0, 5)
  return (
    <div className="absolute bottom-3 left-4 z-10 w-[300px] max-w-[40%]" aria-label="Live operations">
      <div className="mb-1 font-display text-[8.5px] tracking-[0.24em] uppercase text-faint">Live operations</div>
      {recent.length === 0 ? (
        <div className="text-[11px] text-faint">Nothing has run since NEXUS opened.</div>
      ) : (
        recent.map((o) => (
          <button key={o.id} className="no-drag flex w-full items-baseline gap-2 text-left text-[11px] leading-[1.5] hover:text-accent" onClick={() => onOpen(o.branch)}>
            <span className="shrink-0 font-mono text-[10px] text-faint">
              {new Date(o.at).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })}
            </span>
            <span
              className="h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full"
              style={{
                background: o.tone === 'error' ? LINK.error.color : o.tone === 'ok' ? LINK.completed.color : o.tone === 'run' ? LINK.active.color : LINK.idle.color
              }}
            />
            <span className="truncate text-ink/80">{o.text}</span>
          </button>
        ))
      )}
    </div>
  )
}

const ago = (t: number | string) => {
  const s = Math.max(0, (Date.now() - (typeof t === 'number' ? t : Date.parse(t))) / 1000)
  return s < 60 ? `${Math.floor(s)} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}

function NodePanel({ id, summary, st, flow, jobs, onClose }: { id: BranchId; summary: BranchSummary | undefined; st: LinkState; flow: NexusFlow; jobs?: string[]; onClose: () => void }) {
  const [d, setD] = useState<BranchDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setD(null)
    setErr(null)
    const load = () =>
      void call('branches.detail', id).then(
        (x) => alive && setD(x),
        (e) => alive && setErr(errText(e))
      )
    load()
    const t = setInterval(load, 15_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [id])
  const s = d ?? summary
  const sys = SYSTEM[id as SystemId]
  const mods = useSystems()?.find((x) => x.id === id)?.modules ?? []
  const mine = flow.ops.filter((o) => (sys ? sys.branches.includes(o.branch) : o.branch === id)).slice(0, 8)
  const link = flow.links[id]
  return (
    <div className="absolute top-[72px] right-3 bottom-3 z-30 flex w-[min(380px,46%)]">
      <aside className="hud-panel flex min-h-0 w-full flex-col" aria-label={`${s?.name ?? id} details`} data-testid="nexus-panel">
        <header className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.12)] px-3.5 py-2.5">
          <span className="text-accent">{BRANCH_ICON[id](16)}</span>
          <span className="font-display text-[12px] tracking-[0.24em] uppercase text-ink">{sys?.name ?? s?.name ?? id}</span>
          {s && <StateBadge state={s.state} />}
          <button className="ml-auto text-muted hover:text-ink" onClick={onClose} aria-label="Close panel" title="Close (Esc)">
            <X size={15} />
          </button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3 text-[12px]">
          {sys ? <p className="text-muted">{sys.description}</p> : s && <p className="text-muted">{s.description}</p>}
          {sys && mods.length > 0 && (
            <Section title="Modules">
              {mods.map((x) => (
                <button key={x.id} className="flex w-full items-center gap-2 py-0.5 text-left hover:text-accent disabled:opacity-60" onClick={() => openModule(x, id as SystemId)} disabled={!!x.unavailable} title={x.unavailable ?? x.description}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: x.state ? STATE[x.state].color : 'var(--color-faint)' }} />
                  <span className="truncate text-ink/85">{x.name}</span>
                  <span className="ml-auto shrink-0 text-[10.5px] text-faint">{x.unavailable ? 'not built' : x.state ? STATE[x.state].label : ''}</span>
                </button>
              ))}
            </Section>
          )}

          <Section title="Status">
            <Row
              k="Link"
              v={
                <span style={{ color: LINK[st].color }}>
                  {LINK[st].label}
                  {link?.label ? ` · ${link.label}` : ''}
                </span>
              }
            />
            <Row k="Current activity" v={s?.activity ?? '…'} />
            <Row k="Last activity" v={s?.lastActivity ? ago(s.lastActivity) : 'None recorded'} />
            {s && s.connections.total > 0 && <Row k="Connections" v={`${s.connections.ok} of ${s.connections.total} working`} />}
            {jobs?.map((j) => (
              <Row key={j} k="Running job" v={j} />
            ))}
          </Section>

          {id === 'memory' && <MemoryInsight />}

          <Section title="This session">
            {mine.length === 0 ? (
              <div className="text-faint">No activity on this branch since NEXUS opened.</div>
            ) : (
              mine.map((o) => (
                <div key={o.id} className="flex gap-2">
                  <span className="w-16 shrink-0 text-faint">{ago(o.at)}</span>
                  <span className={o.tone === 'error' ? 'text-crimson' : 'text-ink/85'}>{o.text}</span>
                </div>
              ))
            )}
          </Section>

          <Section title="Recent operations">
            {!d && !err && <div className="text-faint">Loading…</div>}
            {err && <div className="text-crimson">{err}</div>}
            {d && d.activityLog.length === 0 && <div className="text-faint">No operations recorded yet.</div>}
            {d?.activityLog.slice(0, 8).map((e, i) => (
              <div key={i} className="flex gap-2">
                <span className="w-16 shrink-0 text-faint">{ago(e.at)}</span>
                <span className={e.status === 'error' || e.status === 'denied' ? 'text-crimson' : 'text-ink/85'}>
                  {e.title}
                  {e.detail ? <span className="text-muted"> — {e.detail}</span> : null}
                </span>
              </div>
            ))}
          </Section>

          {d && (d.facts.length > 0 || d.performance) && (
            <Section title="Information">
              {d.facts.map((f) => (
                <Row key={f.label} k={f.label} v={f.value} />
              ))}
              {d.performance && (
                <>
                  <Row k="Requests" v={`${d.performance.requests} since ${new Date(d.performance.since).toLocaleDateString()}`} />
                  {d.performance.successRate != null && <Row k="Success rate" v={`${Math.round(d.performance.successRate * 100)}%`} />}
                  {d.performance.avgMs != null && <Row k="Average time" v={`${(d.performance.avgMs / 1000).toFixed(1)} s`} />}
                </>
              )}
            </Section>
          )}

          {d && d.connectionList.length > 0 && (
            <Section title="Connections">
              {d.connectionList.map((c) => (
                <Row key={c.name} k={c.name} v={<span className={c.state === 'error' ? 'text-crimson' : c.state === 'connected' ? 'text-ink/85' : 'text-muted'}>{c.detail}</span>} />
              ))}
            </Section>
          )}
        </div>
        <footer className="flex flex-wrap gap-2 border-t border-[rgba(var(--accent-rgb),0.12)] px-3.5 py-2.5">
          {id === 'memory' ? (
            <button className="hud-btn flex items-center gap-1.5" onClick={openMemoryUniverse}>
              <Orbit size={13} /> Memory Universe
            </button>
          ) : (
            <button className="hud-btn flex items-center gap-1.5" onClick={() => openBranch(id)}>
              <ExternalLink size={13} /> Open {s?.name ?? id}
            </button>
          )}
          {sys && (
            <button className="hud-btn" onClick={() => openSystem(id as SystemId)}>
              {sys.name} overview
            </button>
          )}
          <button className="hud-btn" onClick={() => useStore.setState({ workspace: 'branches', workspaceBranch: id })}>
            Branch details
          </button>
          {d && d.settings[0] && (
            <button className="hud-btn flex items-center gap-1.5" onClick={() => openSettings(d.settings[0].section as SettingsSection)} title={d.settings[0].label}>
              <Gear size={13} /> Settings
            </button>
          )}
        </footer>
      </aside>
    </div>
  )
}

/** Memory node: real counts and the latest memories, with the way into the 3D Memory Universe. */
function MemoryInsight() {
  const [stats, setStats] = useState<{
    memories: number
    messages: number
    conversations: number
  } | null>(null)
  const [latest, setLatest] = useState<Memory[]>([])
  const [pending, setPending] = useState(0)
  useEffect(() => {
    let alive = true
    const load = () =>
      void Promise.all([call('memory.stats'), call('memory.list'), call('memory.pending')])
        .then(([s, list, p]) => {
          if (!alive) return
          setStats(s)
          setLatest(
            list
              .filter((m) => m.status === 'active')
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              .slice(0, 5)
          )
          setPending(p.length)
        })
        .catch(() => undefined)
    load()
    const off = window.jarvis.on((e) => ((e.type === 'data-changed' && e.entity === 'memories') || e.type === 'memory-pending' ? load() : undefined))
    return () => {
      alive = false
      off()
    }
  }, [])
  return (
    <Section title="Memory">
      <div className="grid grid-cols-3 gap-2">
        {[
          ['Memories', stats?.memories],
          ['Conversations', stats?.conversations],
          ['Messages', stats?.messages]
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-sm border border-[rgba(var(--accent-rgb),0.15)] px-2 py-1.5">
            <div className="font-display text-[15px] text-ink">{v == null ? '…' : (v as number).toLocaleString()}</div>
            <div className="font-display text-[8px] tracking-[0.18em] uppercase text-faint">{k}</div>
          </div>
        ))}
      </div>
      {pending > 0 && <Row k="Awaiting review" v={`${pending} suggested memor${pending === 1 ? 'y' : 'ies'}`} />}
      <div className="mt-1 font-display text-[8.5px] tracking-[0.2em] uppercase text-faint">Latest</div>
      {latest.length === 0 ? (
        <div className="text-faint">No memories saved yet.</div>
      ) : (
        latest.map((m) => (
          <div key={m.id} className="flex gap-2">
            <span className="w-16 shrink-0 text-faint">{ago(m.updatedAt)}</span>
            <span className="line-clamp-2 text-ink/85">{m.sensitive ? 'Sensitive memory (hidden)' : m.content}</span>
          </div>
        ))
      )}
    </Section>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="font-display text-[9px] tracking-[0.26em] uppercase text-accent/80">{title}</h3>
      {children}
    </section>
  )
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="w-28 shrink-0 text-faint">{k}</span>
      <span className="min-w-0 flex-1 break-words text-ink/85">{v}</span>
    </div>
  )
}

/** Faint drifting particles behind the map; 30 fps, paused when hidden or with reduced motion. */
function Particles({ busy, enabled }: { busy: boolean; enabled: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  useEffect(() => {
    const c = ref.current
    if (!c || !enabled) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio, 2)
    let w = 0
    let h = 0
    const resize = () => {
      w = c.clientWidth
      h = c.clientHeight
      c.width = w * dpr
      c.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(c)
    const pts = Array.from({ length: 70 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.00012,
      vy: (Math.random() - 0.5) * 0.00012,
      r: 0.5 + Math.random() * 1.2,
      a: 0.15 + Math.random() * 0.35
    }))
    let raf = 0
    let last = 0
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame)
      if (document.hidden || t - last < 33) return
      const dt = Math.min(100, t - last)
      last = t
      const speed = busyRef.current ? 2.2 : 1
      ctx.clearRect(0, 0, w, h)
      for (const p of pts) {
        p.x = (p.x + p.vx * dt * speed + 1) % 1
        p.y = (p.y + p.vy * dt * speed + 1) % 1
        ctx.beginPath()
        ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(120, 220, 255, ${p.a})`
        ctx.fill()
      }
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [enabled])
  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
}
