// AGENT WORKFORCE — the command centre. Six sections: Workforce Overview (with the live network: JARVIS at
// the centre, directors, specialists and current assignments), Departments, Agent Directory, Mission
// Control, Collaboration and Performance; plus the approval queue and settings. Everything is read from
// the wf.* RPCs and refreshed on real change events — no simulated activity or progress.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, BadgeCheck, Building2, Gauge, LayoutGrid, MessagesSquare, Network, Plus, Search, Settings2, ShieldCheck, Star, Undo2, Users } from 'lucide-react'
import type { ActionLevel, AgentProfileView, AgentState, AgentView, DepartmentView, ModelTier, WfOverview, WfToolInfo } from '@shared/workforce'
import { AGENT_STATE_LABEL, AGENT_STATES, JARVIS, LEVEL_LABEL } from '@shared/workforce'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { Btn, Card, Empty, Stat, day, pct, secs, useAct, useLive, when } from '../sii/ui'
import { ApprovalQueue, Collaboration, MissionControl, Performance, WorkforceSettingsPanel } from './missions'

export const SECTIONS = [
  { id: 'overview', label: 'Workforce Overview', icon: <LayoutGrid size={12} /> },
  { id: 'departments', label: 'Departments', icon: <Building2 size={12} /> },
  { id: 'directory', label: 'Agent Directory', icon: <Users size={12} /> },
  { id: 'missions', label: 'Mission Control', icon: <Network size={12} /> },
  { id: 'collaboration', label: 'Collaboration', icon: <MessagesSquare size={12} /> },
  { id: 'performance', label: 'Performance', icon: <Gauge size={12} /> }
] as const
export type Section = (typeof SECTIONS)[number]['id'] | 'settings' | 'approvals'

/** Status colours (with a text label everywhere they appear: never colour alone). */
export const STATE_COLOR: Record<AgentState, string> = {
  idle: 'rgba(170,200,230,0.45)',
  thinking: '#5fe3ff',
  researching: '#40b8ff',
  executing: '#ffd36b',
  collaborating: '#b49cff',
  reviewing: '#7cf3d0',
  awaiting_approval: '#ff9f43',
  paused: 'rgba(170,200,230,0.3)',
  failed: '#ff5470',
  completed: '#4dffb8'
}
const ACTIVE: AgentState[] = ['thinking', 'researching', 'executing', 'collaborating', 'reviewing']

export function StateDot({ s, label = true }: { s: AgentState; label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 font-display text-[8.5px] tracking-[0.14em] uppercase" style={{ color: STATE_COLOR[s] }} data-state={s}>
      <span className={`h-1.5 w-1.5 rounded-full ${ACTIVE.includes(s) ? 'animate-pulse' : ''}`} style={{ background: STATE_COLOR[s] }} />
      {label && AGENT_STATE_LABEL[s]}
    </span>
  )
}

export function Avatar({ a, size = 30 }: { a: Pick<AgentView, 'avatar' | 'state' | 'kind' | 'name'>; size?: number }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center rounded-full font-display" title={a.name} style={{ width: size, height: size, fontSize: size * 0.34, color: `hsl(${a.avatar.hue} 90% 78%)`, background: `radial-gradient(circle at 35% 30%, hsl(${a.avatar.hue} 70% 32% / 0.9), hsl(${a.avatar.hue} 60% 12% / 0.9))`, boxShadow: `0 0 0 1px hsl(${a.avatar.hue} 80% 60% / ${a.kind === 'director' ? 0.8 : 0.35})${ACTIVE.includes(a.state) ? `, 0 0 10px ${STATE_COLOR[a.state]}` : ''}` }}>
      {a.avatar.initials}
      <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-1 ring-black" style={{ background: STATE_COLOR[a.state] }} />
    </span>
  )
}

export const Chip = ({ children, tone }: { children: ReactNode; tone?: 'warn' | 'bad' | 'ok' | 'ai' }) => <span className={`inline-flex shrink-0 items-center rounded-sm border px-1.5 py-px font-display text-[8.5px] tracking-[0.14em] uppercase ${tone === 'warn' ? 'border-amber/40 text-amber' : tone === 'bad' ? 'border-crimson/40 text-crimson' : tone === 'ok' ? 'border-[#3ddc84]/40 text-[#3ddc84]' : tone === 'ai' ? 'border-[#b49cff]/40 text-[#b49cff]' : 'border-white/15 text-muted'}`}>{children}</span>
export const LevelChip = ({ l }: { l: ActionLevel }) => <Chip tone={l === 'restricted' ? 'bad' : l === 'supervised' ? 'warn' : undefined}>{LEVEL_LABEL[l]}</Chip>

export function AgentWorkforce() {
  const focus = useStore((s) => s.workforceFocus)
  const [section, setSection] = useState<Section>('overview')
  const [mission, setMission] = useState<string | null>(null)
  const [agent, setAgent] = useState<string | null>(null)
  const [dept, setDept] = useState<string | null>(null)
  const ov = useLive(() => call('wf.overview'), [], ['workforce'])
  useEffect(() => {
    if (!focus) return
    if (focus.missionId) (setMission(focus.missionId), setSection('missions'))
    else if (focus.section) setSection(focus.section as Section)
  }, [focus?.at])
  const openAgent = (id: string) => (id !== JARVIS ? (setAgent(id), setSection('directory')) : undefined)
  const openDept = (id: string) => (setDept(id), setSection('departments'))
  const openMission = (id: string) => (setMission(id), setSection('missions'))
  const o = ov.data
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="agent-workforce">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[rgba(var(--accent-rgb),0.1)] px-4 py-2.5">
        <JarvisCore o={o} />
        <div className="min-w-0">
          <div className="font-display text-[12px] tracking-[0.26em] text-ink uppercase">Agent Workforce</div>
          <div className="truncate text-[11.5px] text-muted" data-testid="wf-headline">
            {!o ? 'Loading…' : !o.settings.enabled ? 'Switched off' : o.paused ? 'All background work is paused (Autonomy)' : o.jarvis.state !== 'idle' ? `JARVIS is ${o.jarvis.state} — ${o.jarvis.detail}` : o.counts.active ? `${o.counts.active} agent${o.counts.active === 1 ? '' : 's'} working on ${o.counts.missionsActive} mission${o.counts.missionsActive === 1 ? '' : 's'}` : o.counts.missionsActive ? `${o.counts.missionsActive} mission${o.counts.missionsActive === 1 ? '' : 's'} in progress, no agent working right now` : `${o.counts.agents} agents standing by`}
          </div>
        </div>
        {o && (
          <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
            {o.counts.approvalsPending > 0 && (
              <button className="flex items-center gap-1 rounded-sm border border-amber/40 px-2 py-1 text-amber hover:bg-amber/10" onClick={() => setSection('approvals')} data-testid="wf-approvals-badge">
                <ShieldCheck size={12} /> {o.counts.approvalsPending} approval{o.counts.approvalsPending === 1 ? '' : 's'} waiting
              </button>
            )}
            <span title="Tokens used by the workforce today, of the daily budget">
              {o.resources.tokensToday.toLocaleString()} / {o.resources.dailyTokens.toLocaleString()} tokens today
            </span>
            <button className={`rounded-sm p-1.5 ${section === 'settings' ? 'text-accent' : 'hover:text-accent'}`} onClick={() => setSection('settings')} aria-label="Workforce settings" title="Settings and background missions">
              <Settings2 size={14} />
            </button>
          </div>
        )}
      </div>
      <nav className="flex shrink-0 flex-wrap gap-0.5 border-b border-white/[0.06] px-3 py-1.5" aria-label="Agent Workforce">
        {SECTIONS.map((t) => (
          <button key={t.id} onClick={() => setSection(t.id)} aria-current={section === t.id ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.13em] uppercase ${section === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 scroll-thin">
        {ov.error && <Empty>{ov.error}</Empty>}
        {section === 'overview' && o && <Overview o={o} openAgent={openAgent} openDept={openDept} openMission={openMission} go={setSection} />}
        {section === 'departments' && <Departments focus={dept} setFocus={setDept} openAgent={openAgent} openMission={openMission} />}
        {section === 'directory' && <Directory focus={agent} setFocus={setAgent} openMission={openMission} />}
        {section === 'missions' && <MissionControl focus={mission} setFocus={setMission} openAgent={openAgent} />}
        {section === 'collaboration' && <Collaboration openMission={openMission} openAgent={openAgent} />}
        {section === 'performance' && <Performance openAgent={openAgent} />}
        {section === 'approvals' && <ApprovalQueue openMission={openMission} />}
        {section === 'settings' && <WorkforceSettingsPanel />}
      </div>
    </div>
  )
}

/** JARVIS at the centre of the command header: its real state (planning, synthesising, reviewing, idle). */
function JarvisCore({ o }: { o: WfOverview | null }) {
  const busy = !!o && (o.jarvis.state !== 'idle' || o.counts.active > 0)
  return (
    <div className="relative flex h-10 w-10 items-center justify-center" title={o ? `JARVIS: ${o.jarvis.state}` : ''}>
      <span className={`absolute inset-0 rounded-full border border-[rgba(var(--accent-rgb),0.5)] ${busy ? 'animate-[spin_6s_linear_infinite] border-dashed' : ''}`} />
      <span className="absolute inset-[7px] rounded-full bg-[radial-gradient(circle,rgba(95,227,255,0.85),rgba(20,80,140,0.4))]" style={{ boxShadow: busy ? '0 0 16px rgba(95,227,255,0.7)' : '0 0 6px rgba(95,227,255,0.35)' }} />
    </div>
  )
}

// ================================================================ OVERVIEW
function Overview({ o, openAgent, openDept, openMission, go }: { o: WfOverview; openAgent: (id: string) => void; openDept: (id: string) => void; openMission: (id: string) => void; go: (s: Section) => void }) {
  const c = o.counts
  const r = o.resources
  return (
    <div className="space-y-3" data-testid="wf-overview">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Registered agents" value={c.agents} sub={c.temporary ? `${c.temporary} temporary` : 'permanent'} />
        <Stat label="Active" value={c.active} tone={c.active ? 'ok' : undefined} sub={`${c.tasksRunning} task(s) running`} />
        <Stat label="Idle" value={c.idle} />
        <Stat label="Awaiting approval" value={c.awaitingApproval} tone={c.awaitingApproval ? 'warn' : undefined} sub={`${c.approvalsPending} request(s)`} />
        <Stat label="Active missions" value={c.missionsActive} sub={`${c.tasksQueued} task(s) queued`} />
        <Stat label="Completed" value={c.missionsCompleted} />
        <Stat label="Failed" value={c.missionsFailed} tone={c.missionsFailed ? 'bad' : undefined} />
        <Stat label="Resources today" value={`${Math.round((r.tokensToday / Math.max(1, r.dailyTokens)) * 100)}%`} sub={`${r.tokensToday.toLocaleString()} tokens · ${r.callsToday} calls${r.usdToday !== null && !r.unpricedCalls ? ` · $${r.usdToday.toFixed(2)}` : r.callsToday ? ' · cost: set prices in Settings' : ''}`} tone={r.tokensToday >= r.dailyTokens ? 'bad' : undefined} />
      </div>
      <div className="grid gap-3 xl:grid-cols-[1fr_340px]">
        <Card title="Workforce network" right={<span className="text-[10.5px] text-faint">Click a department or an agent · lines light up for live assignments</span>}>
          <WorkforceNetwork o={o} openAgent={openAgent} openDept={openDept} />
        </Card>
        <div className="space-y-3">
          <Card title="Current workload">
            {o.workload.map((w) => (
              <button key={w.id} className="mb-1.5 grid w-full grid-cols-[1fr_auto] items-center gap-2 text-left text-[12px] hover:text-accent" onClick={() => openDept(w.id)}>
                <span className="truncate">{w.name}</span>
                <span className="text-muted">
                  {w.running} running · {w.queued} queued{w.waiting ? ` · ${w.waiting} waiting` : ''}
                </span>
                <span className="col-span-2 flex h-1.5 overflow-hidden rounded-sm bg-white/[0.05]">
                  <span style={{ width: `${(w.running / Math.max(1, w.agents)) * 100}%`, background: '#5fe3ff' }} />
                  <span style={{ width: `${(w.queued / Math.max(1, w.agents)) * 100}%`, background: 'rgba(95,227,255,0.35)' }} />
                  <span style={{ width: `${(w.waiting / Math.max(1, w.agents)) * 100}%`, background: '#ff9f43' }} />
                </span>
              </button>
            ))}
            <div className="mt-1 text-[10.5px] text-faint">
              Concurrency: {o.resources.concurrency.active} of {o.resources.concurrency.max} agent slots in use
            </div>
          </Card>
          <Card title="Missions" right={<Btn small onClick={() => go('missions')}>Mission Control</Btn>}>
            {o.missions.length ? (
              o.missions.map((m) => (
                <button key={m.id} className="mb-1.5 block w-full text-left text-[12px] hover:text-accent" onClick={() => openMission(m.id)}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{m.title}</span>
                    <MissionStatus s={m.status} />
                  </div>
                  <div className="mt-0.5 h-1 rounded-sm bg-white/[0.05]">
                    <div className="h-1 rounded-sm bg-accent" style={{ width: `${m.progress * 100}%` }} />
                  </div>
                </button>
              ))
            ) : (
              <Empty>No missions yet. Give the workforce an objective in Mission Control.</Empty>
            )}
          </Card>
          <Card title="Live assignments">
            {o.assignments.length ? (
              o.assignments.slice(0, 10).map((a) => (
                <button key={a.taskId} className="mb-1 block w-full truncate text-left text-[12px] hover:text-accent" onClick={() => openMission(a.missionId)}>
                  <span className="text-accent">{o.agents.find((x) => x.id === a.agentId)?.name ?? 'JARVIS'}</span> · {a.title} <span className="text-faint">({a.status.replace('_', ' ')})</span>
                </button>
              ))
            ) : (
              <div className="text-[12px] text-faint">No agent is working right now.</div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

export function MissionStatus({ s }: { s: string }) {
  const tone = s === 'completed' ? 'ok' : s === 'failed' ? 'bad' : s === 'paused' || s === 'awaiting_approval' ? 'warn' : s === 'cancelled' ? undefined : 'ai'
  return <Chip tone={tone}>{s.replace('_', ' ')}</Chip>
}

/** JARVIS at the centre; directors on a ring; each department's agents fanned outside it. */
function WorkforceNetwork({ o, openAgent, openDept }: { o: WfOverview; openAgent: (id: string) => void; openDept: (id: string) => void }) {
  const W = 760
  const H = 470
  const cx = W / 2
  const cy = H / 2
  const layout = useMemo(() => {
    const depts = o.departments
    const pos = new Map<string, { x: number; y: number }>()
    const deptPos = new Map<string, { x: number; y: number; angle: number }>()
    depts.forEach((d, i) => {
      const angle = (i / depts.length) * Math.PI * 2 - Math.PI / 2
      deptPos.set(d.id, { x: cx + Math.cos(angle) * 125, y: cy + Math.sin(angle) * 118, angle })
    })
    for (const d of depts) {
      const dp = deptPos.get(d.id)!
      if (d.directorId) pos.set(d.directorId, { x: dp.x, y: dp.y })
      const members = o.agents.filter((a) => a.departmentId === d.id && a.id !== d.directorId)
      const spread = Math.min(1.15, 0.2 * members.length)
      members.forEach((a, j) => {
        const t = members.length === 1 ? 0 : j / (members.length - 1) - 0.5
        const ang = dp.angle + t * spread
        const rr = 215 + (j % 2) * 14
        pos.set(a.id, { x: cx + Math.cos(ang) * rr * 1.45, y: cy + Math.sin(ang) * rr * 0.92 })
      })
    }
    return { pos, deptPos }
  }, [o.departments, o.agents])
  const busy = new Set(o.assignments.filter((a) => a.status === 'running' || a.status === 'review').map((a) => a.agentId))
  const waiting = new Set(o.assignments.filter((a) => a.status === 'awaiting_approval').map((a) => a.agentId))
  const [hover, setHover] = useState<AgentView | null>(null)
  return (
    <div className="relative" data-testid="wf-network">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Workforce network: JARVIS, departments and agents">
        {/* reporting lines */}
        {o.departments.map((d) => {
          const p = layout.deptPos.get(d.id)!
          const live = o.agents.some((a) => a.departmentId === d.id && busy.has(a.id))
          return <line key={`j-${d.id}`} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke={live ? '#5fe3ff' : 'rgba(95,227,255,0.22)'} strokeWidth={live ? 1.6 : 1} strokeDasharray={live ? '4 4' : undefined} className={live ? 'wf-flow' : undefined} />
        })}
        {o.agents
          .filter((a) => a.kind !== 'director')
          .map((a) => {
            const p = layout.pos.get(a.id)
            const s = a.supervisorId ? layout.pos.get(a.supervisorId) : null
            if (!p || !s) return null
            const live = busy.has(a.id) || waiting.has(a.id)
            return <line key={`l-${a.id}`} x1={s.x} y1={s.y} x2={p.x} y2={p.y} stroke={live ? STATE_COLOR[a.state] : 'rgba(170,200,230,0.12)'} strokeWidth={live ? 1.4 : 0.8} strokeDasharray={live ? '3 3' : undefined} className={live ? 'wf-flow' : undefined} />
          })}
        {/* JARVIS */}
        <g>
          <circle cx={cx} cy={cy} r={26} fill="rgba(10,40,70,0.9)" stroke="#5fe3ff" strokeWidth={1.4} />
          <circle cx={cx} cy={cy} r={14} fill="url(#wfcore)" />
          <text x={cx} y={cy + 42} textAnchor="middle" className="fill-[#cfefff] font-display" fontSize={10} letterSpacing={2.5}>
            JARVIS
          </text>
          <text x={cx} y={cy + 55} textAnchor="middle" fill="rgba(200,220,240,0.6)" fontSize={9}>
            {o.jarvis.state}
          </text>
        </g>
        <defs>
          <radialGradient id="wfcore">
            <stop offset="0%" stopColor="#bff6ff" />
            <stop offset="100%" stopColor="#1b6fb0" />
          </radialGradient>
        </defs>
        {/* departments (directors) */}
        {o.departments.map((d) => {
          const p = layout.deptPos.get(d.id)!
          const dir = o.agents.find((a) => a.id === d.directorId)
          return (
            <g key={d.id} className="cursor-pointer" onClick={() => openDept(d.id)} role="button" aria-label={`Department ${d.name}`}>
              <circle cx={p.x} cy={p.y} r={17} fill={`hsl(${dir?.avatar.hue ?? 200} 60% 14%)`} stroke={`hsl(${dir?.avatar.hue ?? 200} 85% 62%)`} strokeWidth={1.3} />
              <text x={p.x} y={p.y + 3.5} textAnchor="middle" fontSize={10} fill={`hsl(${dir?.avatar.hue ?? 200} 90% 80%)`} className="font-display">
                {dir?.avatar.initials ?? '—'}
              </text>
              <text x={p.x} y={p.y - 23} textAnchor="middle" fontSize={9.5} fill="rgba(220,235,250,0.9)" className="font-display" letterSpacing={1}>
                {d.name.replace(' Intelligence', '').toUpperCase()}
              </text>
              {dir && <circle cx={p.x + 12} cy={p.y + 12} r={3.5} fill={STATE_COLOR[dir.state]} />}
            </g>
          )
        })}
        {/* agents */}
        {o.agents
          .filter((a) => a.kind !== 'director')
          .map((a) => {
            const p = layout.pos.get(a.id)
            if (!p) return null
            return (
              <g key={a.id} className="cursor-pointer" onClick={() => openAgent(a.id)} onMouseEnter={() => setHover(a)} onMouseLeave={() => setHover(null)} role="button" aria-label={`${a.name}: ${AGENT_STATE_LABEL[a.state]}`} data-testid={`wf-node-${a.id}`}>
                <circle cx={p.x} cy={p.y} r={a.kind === 'temporary' ? 8 : 9.5} fill={`hsl(${a.avatar.hue} 55% 13%)`} stroke={ACTIVE.includes(a.state) || a.state === 'awaiting_approval' ? STATE_COLOR[a.state] : `hsl(${a.avatar.hue} 70% 55% / 0.6)`} strokeWidth={ACTIVE.includes(a.state) ? 2 : 1} strokeDasharray={a.kind === 'temporary' ? '2 2' : undefined} />
                <text x={p.x} y={p.y + 3} textAnchor="middle" fontSize={7.5} fill={`hsl(${a.avatar.hue} 90% 82%)`}>
                  {a.avatar.initials}
                </text>
                {ACTIVE.includes(a.state) && <circle cx={p.x} cy={p.y} r={13} fill="none" stroke={STATE_COLOR[a.state]} strokeOpacity={0.5} className="animate-ping" style={{ transformOrigin: `${p.x}px ${p.y}px` }} />}
              </g>
            )
          })}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute top-2 left-2 rounded-sm border border-white/10 bg-black/80 px-2.5 py-1.5 text-[11.5px]">
          <div className="text-ink">{hover.name}</div>
          <div className="text-muted">
            {hover.departmentName} · {hover.role}
          </div>
          <StateDot s={hover.state} /> {hover.stateDetail && <span className="text-faint">— {hover.stateDetail}</span>}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-2.5 text-[10px] text-faint">
        {(['thinking', 'researching', 'executing', 'collaborating', 'reviewing', 'awaiting_approval', 'idle'] as AgentState[]).map((s) => (
          <StateDot key={s} s={s} />
        ))}
        <span>· dashed ring = temporary specialist</span>
      </div>
    </div>
  )
}

// ================================================================ DEPARTMENTS
function Departments({ focus, setFocus, openAgent, openMission }: { focus: string | null; setFocus: (id: string | null) => void; openAgent: (id: string) => void; openMission: (id: string) => void }) {
  const ov = useLive(() => call('wf.overview'), [], ['workforce'])
  const [creating, setCreating] = useState(false)
  const depts = ov.data?.departments ?? []
  const current = focus ?? depts[0]?.id ?? null
  return (
    <div className="grid gap-3 lg:grid-cols-[240px_1fr]" data-testid="wf-departments">
      <div className="space-y-1">
        {depts.map((d) => {
          const w = ov.data!.workload.find((x) => x.id === d.id)
          return (
            <button key={d.id} onClick={() => (setFocus(d.id), setCreating(false))} className={`block w-full rounded-sm border px-2.5 py-2 text-left ${current === d.id && !creating ? 'border-[rgba(var(--accent-rgb),0.4)] bg-accent-soft' : 'border-white/[0.06] hover:bg-white/[0.03]'}`}>
              <div className="text-[12.5px] text-ink">{d.name}</div>
              <div className="text-[10.5px] text-muted">
                {w?.agents ?? 0} agents · {w?.running ?? 0} running · {w?.queued ?? 0} queued
              </div>
            </button>
          )
        })}
        <Btn small onClick={() => setCreating(true)}>
          <Plus size={11} /> New department
        </Btn>
      </div>
      {creating ? <DepartmentForm onDone={(id) => (setCreating(false), id && setFocus(id))} /> : current ? <DepartmentDetail id={current} openAgent={openAgent} openMission={openMission} /> : <Empty>No departments.</Empty>}
    </div>
  )
}

function DepartmentForm({ onDone, existing }: { onDone: (id: string | null) => void; existing?: DepartmentView }) {
  const [name, setName] = useState(existing?.department.name ?? '')
  const [objective, setObjective] = useState(existing?.department.objective ?? '')
  const [branch, setBranch] = useState(existing?.department.kgBranch ?? 'intelligence')
  const [director, setDirector] = useState(existing?.department.directorId ?? '')
  const [act, busy] = useAct()
  return (
    <Card title={existing ? `Edit ${existing.department.name}` : 'New department'}>
      <div className="grid gap-2 text-[12px] md:grid-cols-2">
        <label className="space-y-1">
          <span className="text-muted">Name</span>
          <input className="hud-input w-full" value={name} onChange={(e) => setName(e.target.value)} aria-label="Department name" />
        </label>
        <label className="space-y-1">
          <span className="text-muted">Knowledge access (which knowledge-graph permissions its agents use)</span>
          <select className="hud-input w-full" value={branch} onChange={(e) => setBranch(e.target.value)}>
            {['intelligence', 'engineering', 'finance', 'strategy', 'performance', 'science', 'documents', 'evolution'].map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 md:col-span-2">
          <span className="text-muted">Objective</span>
          <textarea className="hud-input h-20 w-full" value={objective} onChange={(e) => setObjective(e.target.value)} aria-label="Department objective" />
        </label>
        {existing && (
          <label className="space-y-1">
            <span className="text-muted">Director</span>
            <select className="hud-input w-full" value={director} onChange={(e) => setDirector(e.target.value)}>
              {existing.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="mt-2 flex gap-2">
        <Btn primary busy={busy === 'save'} disabled={name.trim().length < 2 || objective.trim().length < 5} onClick={() => void act('save', async () => onDone((await call('wf.saveDepartment', { id: existing?.department.id, name, objective, kgBranch: branch, ...(existing && director ? { directorId: director } : {}) })).id), existing ? 'Department updated' : 'Department created')}>
          Save
        </Btn>
        <Btn onClick={() => onDone(null)}>Cancel</Btn>
      </div>
      {!existing && <p className="mt-2 text-[11px] text-faint">Add agents to it from the Agent Directory, then choose its director here.</p>}
    </Card>
  )
}

function DepartmentDetail({ id, openAgent, openMission }: { id: string; openAgent: (id: string) => void; openMission: (id: string) => void }) {
  const d = useLive(() => call('wf.department', id), [id], ['workforce'])
  const [edit, setEdit] = useState(false)
  const [act, busy] = useAct()
  if (d.error) return <Empty>{d.error}</Empty>
  if (!d.data) return null
  const v = d.data
  if (edit) return <DepartmentForm existing={v} onDone={() => setEdit(false)} />
  return (
    <div className="space-y-3" data-testid={`wf-department-${id}`}>
      <Card
        title={v.department.name}
        right={
          <>
            <Btn small onClick={() => setEdit(true)}>
              Edit
            </Btn>
            {!v.department.builtin && (
              <Btn small danger busy={busy === 'arch'} onClick={() => void act('arch', () => call('wf.saveDepartment', { id, name: v.department.name, objective: v.department.objective, status: 'archived' }), 'Department archived')}>
                <Archive size={11} /> Archive
              </Btn>
            )}
          </>
        }
      >
        <p className="text-[12.5px] text-ink/90">{v.department.objective}</p>
        <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-5">
          <Stat label="Director" value={<span className="text-[13px]">{v.director?.name ?? '—'}</span>} />
          <Stat label="Agents" value={v.agents.length} />
          <Stat label="Tasks finished" value={v.totals.finished} sub={`${v.totals.completed} completed · ${v.totals.failed} failed`} />
          <Stat label="Reliability" value={pct(v.reliability.score)} sub={<span title={v.reliability.explain}>how it’s calculated ⓘ</span>} />
          <Stat label="Tokens used" value={v.totals.tokens.toLocaleString()} />
        </div>
      </Card>
      <Card title="Agents">
        <div className="grid gap-1.5 md:grid-cols-2">
          {v.agents.map((a) => (
            <button key={a.id} className="flex items-center gap-2.5 rounded-sm border border-white/[0.06] px-2.5 py-2 text-left hover:bg-white/[0.03]" onClick={() => openAgent(a.id)}>
              <Avatar a={a} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[12.5px] text-ink">
                  {a.name}
                  {a.kind === 'director' && <Star size={10} className="text-amber" />}
                  {a.kind === 'temporary' && <Chip tone="ai">temporary</Chip>}
                </span>
                <span className="block truncate text-[11px] text-muted">{a.stateDetail || a.specialization}</span>
              </span>
              <span className="text-right text-[10.5px] text-faint">
                <StateDot s={a.state} />
                <br />
                {a.stats.completed}/{a.stats.finished} tasks
              </span>
            </button>
          ))}
        </div>
        {v.archived.length > 0 && <div className="mt-2 text-[11px] text-faint">Archived: {v.archived.map((a) => a.name).join(', ')}</div>}
      </Card>
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="Current missions">
          {v.current.length ? v.current.map((m) => <MissionLink key={m.id} m={m} open={openMission} />) : <div className="text-[12px] text-faint">None.</div>}
        </Card>
        <Card title="Completed projects">
          {v.completed.length ? v.completed.map((m) => <MissionLink key={m.id} m={m} open={openMission} />) : <div className="text-[12px] text-faint">None yet.</div>}
        </Card>
      </div>
      <Card title="Department memory">
        <MemoryList items={v.memory} />
      </Card>
    </div>
  )
}

function MissionLink({ m, open }: { m: { id: string; title: string; status: string; updatedAt: string }; open: (id: string) => void }) {
  return (
    <button className="mb-1 flex w-full items-center gap-2 text-left text-[12px] hover:text-accent" onClick={() => open(m.id)}>
      <span className="min-w-0 flex-1 truncate">{m.title}</span>
      <MissionStatus s={m.status} />
      <span className="text-faint">{day(m.updatedAt)}</span>
    </button>
  )
}

export function MemoryList({ items, correctable = false }: { items: import('@shared/workforce').WfMemory[]; correctable?: boolean }) {
  const [editing, setEditing] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [why, setWhy] = useState('')
  const [act, busy] = useAct()
  if (!items.length) return <div className="text-[12px] text-faint">Nothing learned yet.</div>
  return (
    <div className="space-y-1.5 text-[12px]">
      {items.map((m) => (
        <div key={m.id} className={`rounded-sm border border-white/[0.06] px-2.5 py-1.5 ${m.supersededBy ? 'opacity-50' : ''}`}>
          <div className="flex items-center gap-1.5 text-[10px] text-faint">
            <Chip>{m.kind}</Chip>
            {m.verified ? <Chip tone="ok">verified</Chip> : <Chip>unverified</Chip>}
            {m.supersededBy && <Chip>corrected</Chip>}
            <span>{when(m.createdAt)}</span>
            {correctable && !m.supersededBy && (
              <button className="ml-auto text-muted hover:text-accent" onClick={() => (setEditing(m.id), setText(m.content), setWhy(''))}>
                Correct
              </button>
            )}
          </div>
          <div className="mt-0.5 text-ink/90">{m.content}</div>
          {m.correction && <div className="text-[11px] text-amber">Correction: {m.correction}</div>}
          {editing === m.id && (
            <div className="mt-1.5 space-y-1">
              <textarea className="hud-input h-16 w-full" value={text} onChange={(e) => setText(e.target.value)} aria-label="Corrected memory" />
              <input className="hud-input w-full" placeholder="Why it was wrong" value={why} onChange={(e) => setWhy(e.target.value)} />
              <div className="flex gap-1.5">
                <Btn small primary busy={busy === 'c'} disabled={text.trim().length < 3 || why.trim().length < 3} onClick={() => void act('c', () => call('wf.correctMemory', m.id, text, why), 'Corrected (the original is kept in history)').then((ok) => ok && setEditing(null))}>
                  Save correction
                </Btn>
                <Btn small onClick={() => setEditing(null)}>
                  Cancel
                </Btn>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ================================================================ AGENT DIRECTORY
function Directory({ focus, setFocus, openMission }: { focus: string | null; setFocus: (id: string | null) => void; openMission: (id: string) => void }) {
  const [archived, setArchived] = useState(false)
  const [templates, setTemplates] = useState(false)
  const list = useLive(() => call('wf.agents', { includeArchived: archived, templates }), [archived, templates], ['workforce'])
  const ov = useLive(() => call('wf.overview'), [], ['workforce'])
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const [state, setState] = useState('')
  const [creating, setCreating] = useState(false)
  const shown = (list.data ?? []).filter((a) => (!dept || a.departmentId === dept) && (!state || a.state === state) && (!q || `${a.name} ${a.role} ${a.specialization} ${a.capabilities.join(' ')}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(320px,420px)_1fr]" data-testid="wf-directory">
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={12} className="absolute top-2 left-2 text-faint" />
            <input className="hud-input w-full !pl-6" placeholder="Search name, role, specialisation…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search agents" />
          </div>
          <Btn small onClick={() => (setCreating(true), setFocus(null))}>
            <Plus size={11} /> Agent
          </Btn>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <select className="hud-input !h-7 !py-0 text-[11px]" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Filter by department">
            <option value="">All departments</option>
            {ov.data?.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select className="hud-input !h-7 !py-0 text-[11px]" value={state} onChange={(e) => setState(e.target.value)} aria-label="Filter by status">
            <option value="">Any status</option>
            {AGENT_STATES.map((s) => (
              <option key={s} value={s}>
                {AGENT_STATE_LABEL[s]}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-muted">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> archived
          </label>
          <label className="flex items-center gap-1 text-muted">
            <input type="checkbox" checked={templates} onChange={(e) => setTemplates(e.target.checked)} /> templates
          </label>
        </div>
        <div className="text-[10.5px] text-faint">{shown.length} agent(s)</div>
        <div className="space-y-1">
          {shown.map((a) => (
            <button key={a.id} className={`flex w-full items-center gap-2.5 rounded-sm border px-2.5 py-2 text-left ${focus === a.id ? 'border-[rgba(var(--accent-rgb),0.4)] bg-accent-soft' : 'border-white/[0.06] hover:bg-white/[0.03]'} ${a.lifecycle === 'archived' ? 'opacity-55' : ''}`} onClick={() => (setFocus(a.id), setCreating(false))} data-testid={`wf-agent-${a.id}`}>
              <Avatar a={a} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[12.5px] text-ink">
                  <span className="truncate">{a.name}</span>
                  {a.kind === 'director' && <Star size={10} className="shrink-0 text-amber" />}
                  {a.kind === 'temporary' && <Chip tone="ai">temp</Chip>}
                  {a.isTemplate && <Chip>template</Chip>}
                </span>
                <span className="block truncate text-[11px] text-muted">
                  {a.departmentName} · {a.specialization}
                </span>
              </span>
              <StateDot s={a.state} />
            </button>
          ))}
        </div>
      </div>
      {creating ? <AgentForm onDone={(id) => (setCreating(false), id && setFocus(id))} /> : focus ? <AgentProfile id={focus} openMission={openMission} /> : <Empty>Select an agent to see its profile.</Empty>}
    </div>
  )
}

function useTools(): WfToolInfo[] {
  const t = useLive(() => call('wf.tools'), [], ['settings'])
  return t.data ?? []
}

function ToolPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const tools = useTools()
  const [q, setQ] = useState('')
  const shown = tools.filter((t) => !q || t.name.includes(q.toLowerCase()) || t.description.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="rounded-sm border border-white/[0.07] p-2">
      <input className="hud-input mb-1.5 w-full" placeholder="Filter tools…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-52 space-y-0.5 overflow-y-auto scroll-thin">
        {shown.map((t) => (
          <label key={t.name} className="flex items-center gap-2 text-[11.5px]" title={t.description}>
            <input type="checkbox" checked={value.includes(t.name)} onChange={(e) => onChange(e.target.checked ? [...value, t.name] : value.filter((x) => x !== t.name))} />
            <span className="font-mono text-ink/90">{t.name}</span>
            {t.level !== 'unavailable' && <LevelChip l={t.level} />}
            <span className="truncate text-faint">{t.description.split('.')[0]}</span>
          </label>
        ))}
      </div>
      <div className="mt-1 text-[10.5px] text-faint">Tools that operate the computer, apps, the visible browser, camera or screen are never available to agents. Supervised and restricted tools can only be requested; you approve each use.</div>
    </div>
  )
}

function AgentForm({ onDone, existing }: { onDone: (id: string | null) => void; existing?: AgentView }) {
  const ov = useLive(() => call('wf.overview'), [], ['workforce'])
  const [f, setF] = useState({ name: existing?.name ?? '', departmentId: existing?.departmentId ?? 'research', role: existing?.role ?? '', specialization: existing?.specialization ?? '', capabilities: existing?.capabilities.join(', ') ?? '', tools: existing?.tools ?? ['web_search', 'web_read'], maxLevel: existing?.maxLevel ?? ('independent' as ActionLevel), modelTier: existing?.modelTier ?? ('standard' as ModelTier), instructions: existing?.instructions ?? '', memory: existing?.memory ?? { agent: true, department: true, global: true } })
  const [act, busy] = useAct()
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }))
  const caps = f.capabilities.split(',').map((x) => x.trim()).filter(Boolean)
  const save = () =>
    act(
      'save',
      async () => {
        if (existing) await call('wf.updateAgent', existing.id, { name: f.name, role: f.role, specialization: f.specialization, capabilities: caps, tools: f.tools, maxLevel: f.maxLevel, modelTier: f.modelTier, memory: f.memory, ...(f.instructions.trim().length >= 10 ? { instructions: f.instructions } : {}) })
        else onDone((await call('wf.createAgent', { name: f.name, departmentId: f.departmentId, role: f.role, specialization: f.specialization, capabilities: caps, tools: f.tools, maxLevel: f.maxLevel, modelTier: f.modelTier })).id)
        if (existing) onDone(existing.id)
      },
      existing ? 'Agent updated (previous version kept in its history)' : 'Agent created'
    )
  return (
    <Card title={existing ? `Edit ${existing.name}` : 'New agent'}>
      <div className="grid gap-2 text-[12px] md:grid-cols-2">
        <label className="space-y-1">
          <span className="text-muted">Name</span>
          <input className="hud-input w-full" value={f.name} onChange={(e) => set('name', e.target.value)} aria-label="Agent name" />
        </label>
        {!existing && (
          <label className="space-y-1">
            <span className="text-muted">Department</span>
            <select className="hud-input w-full" value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
              {ov.data?.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="space-y-1">
          <span className="text-muted">Role</span>
          <input className="hud-input w-full" value={f.role} onChange={(e) => set('role', e.target.value)} aria-label="Agent role" />
        </label>
        <label className="space-y-1">
          <span className="text-muted">Specialisation</span>
          <input className="hud-input w-full" value={f.specialization} onChange={(e) => set('specialization', e.target.value)} aria-label="Agent specialisation" />
        </label>
        <label className="space-y-1 md:col-span-2">
          <span className="text-muted">Capabilities (comma-separated)</span>
          <input className="hud-input w-full" value={f.capabilities} onChange={(e) => set('capabilities', e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-muted">Highest action it may request</span>
          <select className="hud-input w-full" value={f.maxLevel} onChange={(e) => set('maxLevel', e.target.value as ActionLevel)}>
            <option value="independent">Independent only (never requests changes)</option>
            <option value="supervised">Supervised (may request changes)</option>
            <option value="restricted">Restricted (may request sending, deleting…)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-muted">Model tier</span>
          <select className="hud-input w-full" value={f.modelTier} onChange={(e) => set('modelTier', e.target.value as ModelTier)}>
            <option value="light">Light (routine work, cheapest)</option>
            <option value="standard">Standard</option>
            <option value="deep">Deep (complex reasoning)</option>
          </select>
        </label>
        {existing && (
          <label className="space-y-1 md:col-span-2">
            <span className="text-muted">System instructions</span>
            <textarea className="hud-input h-24 w-full" value={f.instructions} onChange={(e) => set('instructions', e.target.value)} />
          </label>
        )}
        <div className="space-y-1 md:col-span-2">
          <span className="text-muted">Memory it may read</span>
          <div className="flex gap-3">
            {(['agent', 'department', 'global'] as const).map((k) => (
              <label key={k} className="flex items-center gap-1">
                <input type="checkbox" checked={f.memory[k]} onChange={(e) => set('memory', { ...f.memory, [k]: e.target.checked })} /> {k === 'agent' ? 'its own' : k === 'department' ? 'its department’s' : 'the workforce’s'}
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-1 md:col-span-2">
          <span className="text-muted">Tool permissions</span>
          <ToolPicker value={f.tools} onChange={(v) => set('tools', v)} />
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        <Btn primary busy={busy === 'save'} disabled={f.name.trim().length < 2 || f.role.trim().length < 2} onClick={() => void save()}>
          Save
        </Btn>
        <Btn onClick={() => onDone(existing?.id ?? null)}>Cancel</Btn>
      </div>
    </Card>
  )
}

function AgentProfile({ id, openMission }: { id: string; openMission: (id: string) => void }) {
  const p = useLive(() => call('wf.agent', id), [id], ['workforce'])
  const [edit, setEdit] = useState(false)
  const [act, busy] = useAct()
  if (p.error) return <Empty>{p.error}</Empty>
  if (!p.data) return null
  const v: AgentProfileView = p.data
  const a = v.agent
  if (edit) return <AgentForm existing={a} onDone={() => setEdit(false)} />
  const life = (action: 'archive' | 'restore' | 'promote' | 'template', ok: string) => void act(action, () => call('wf.agentLifecycle', a.id, action), ok)
  return (
    <div className="space-y-3" data-testid="wf-agent-profile">
      <Card
        title="Agent profile"
        right={
          <>
            <Btn small onClick={() => setEdit(true)}>
              Edit
            </Btn>
            {a.kind === 'temporary' && a.lifecycle === 'active' && (
              <Btn small busy={busy === 'promote'} onClick={() => life('promote', 'Made permanent')}>
                <BadgeCheck size={11} /> Make permanent
              </Btn>
            )}
            {!a.isTemplate && (
              <Btn small busy={busy === 'template'} onClick={() => life('template', 'Saved as a reusable template')}>
                Save as template
              </Btn>
            )}
            {a.lifecycle === 'active' ? (
              <Btn small danger busy={busy === 'archive'} onClick={() => life('archive', 'Archived')}>
                <Archive size={11} /> Archive
              </Btn>
            ) : (
              <Btn small busy={busy === 'restore'} onClick={() => life('restore', 'Restored')}>
                <ArchiveRestore size={11} /> Restore
              </Btn>
            )}
          </>
        }
      >
        <div className="flex items-start gap-3">
          <Avatar a={a} size={52} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[15px] text-ink" data-testid="wf-agent-name">
              {a.name} <StateDot s={a.state} />
              {a.kind === 'director' && <Chip tone="warn">director</Chip>}
              {a.kind === 'temporary' && <Chip tone="ai">temporary</Chip>}
              {a.lifecycle === 'archived' && <Chip>archived</Chip>}
              <span className="text-[10.5px] text-faint">v{a.version}</span>
            </div>
            <div className="text-[12px] text-muted">
              {a.departmentName} · {a.role} · reports to {a.supervisorName}
            </div>
            <div className="mt-1 text-[12.5px] text-ink/90">{a.specialization}</div>
            {a.stateDetail && <div className="mt-0.5 text-[11.5px] text-faint">Now: {a.stateDetail}</div>}
            <div className="mt-1.5 flex flex-wrap gap-1">
              {a.capabilities.map((c) => (
                <Chip key={c}>{c}</Chip>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2 md:grid-cols-5">
          <Stat label="Reliability" value={pct(v.reliability.score)} sub={<span title={v.reliability.explain}>{v.reliability.score === null ? 'not enough data' : 'how it’s calculated ⓘ'}</span>} />
          <Stat label="Tasks" value={v.stats.finished} sub={`${v.stats.completed} done · ${v.stats.failed} failed`} />
          <Stat label="Verified" value={`${v.stats.verifiedPassed}/${v.stats.verifiedPassed + v.stats.verifiedFailed}`} sub={`${v.stats.unverifiable} not checkable`} />
          <Stat label="Avg time" value={secs(v.stats.avgMs)} sub={`${v.stats.retries} retries · ${v.stats.revisions} revisions`} />
          <Stat label="Tokens" value={v.stats.tokens.toLocaleString()} sub={`model tier: ${a.modelTier}`} />
        </div>
      </Card>
      {v.current && (
        <Card title="Current assignment">
          <button className="text-left text-[12.5px] hover:text-accent" onClick={() => openMission(v.current!.missionId)}>
            {v.current.title} <span className="text-faint">— {v.current.missionTitle}</span>
            <div className="text-[11.5px] text-muted">{v.current.stage}</div>
          </button>
        </Card>
      )}
      <Card title="Tool permissions" right={<span className="text-[10.5px] text-faint">highest request level: {LEVEL_LABEL[a.maxLevel]}</span>}>
        <div className="space-y-1">
          {v.tools.map((t) => (
            <div key={t.name} className="grid grid-cols-[150px_auto_1fr] items-center gap-2 text-[11.5px]">
              <span className="truncate font-mono text-ink/90">{t.name}</span>
              <span className="flex gap-1">{t.direct ? <Chip tone="ok">runs</Chip> : t.requestable ? <Chip tone="warn">asks you</Chip> : <Chip tone="bad">blocked</Chip>}</span>
              <span className="truncate text-faint" title={t.why}>
                {t.description} — {t.why}
              </span>
            </div>
          ))}
        </div>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Performance history">
          {v.tasks.length ? (
            v.tasks.map((t) => (
              <button key={t.id} className="mb-1 flex w-full items-center gap-2 text-left text-[11.5px] hover:text-accent" onClick={() => openMission(t.missionId)}>
                <span className="min-w-0 flex-1 truncate">
                  {t.title} <span className="text-faint">· {t.missionTitle}</span>
                </span>
                <MissionStatus s={t.status} />
                {t.verification && <Chip tone={t.verification.passed ? 'ok' : t.verification.passed === false ? 'bad' : undefined}>{t.verification.passed === null ? 'n/a' : t.verification.passed ? 'verified' : 'unverified'}</Chip>}
                {t.review && <span className="text-faint">{t.review.score}/5</span>}
              </button>
            ))
          ) : (
            <div className="text-[12px] text-faint">No tasks yet.</div>
          )}
        </Card>
        <Card title="Recent activity">
          {v.messages.length ? (
            v.messages.slice(0, 12).map((m) => (
              <div key={m.id} className="mb-1 text-[11.5px]">
                <span className="text-faint">{when(m.createdAt)}</span> <Chip>{m.type}</Chip> {m.senderName} → {m.recipientName}: <span className="text-ink/90">{m.subject}</span>
              </div>
            ))
          ) : (
            <div className="text-[12px] text-faint">No messages yet.</div>
          )}
        </Card>
      </div>
      <Card title="Memory" right={<span className="text-[10.5px] text-faint">reads: {(['agent', 'department', 'global'] as const).filter((k) => a.memory[k]).join(', ') || 'nothing'}</span>}>
        <MemoryList items={v.memory} correctable />
      </Card>
      <Card title="Instructions">
        <p className="text-[12px] whitespace-pre-wrap text-ink/85">{a.instructions}</p>
      </Card>
      <Card title="Version history">
        {v.history.length ? (
          v.history.map((h) => (
            <div key={h.id} className="mb-1 flex items-center gap-2 text-[11.5px]">
              <span className="text-faint">{when(h.at)}</span>
              <span>
                {h.action} by {h.actor}
                {h.reason ? ` — ${h.reason}` : ''}
              </span>
              {h.before !== null && h.action !== 'create' && (
                <button className="ml-auto flex items-center gap-1 text-muted hover:text-accent" onClick={() => void act(`rb${h.id}`, () => call('wf.rollback', h.id), 'Rolled back')}>
                  <Undo2 size={11} /> Undo
                </button>
              )}
            </div>
          ))
        ) : (
          <div className="text-[12px] text-faint">No changes.</div>
        )}
      </Card>
    </div>
  )
}
