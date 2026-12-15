// Branches: JARVIS's intelligence systems. Home-screen grid (live state from real health checks) and
// the detail workspace (overview, capabilities, activity, connections, settings, logs, performance).
import { useEffect, useState, type ReactNode } from 'react'
import { AudioLines, AudioWaveform, Box, BrainCircuit, Cpu, Database, GraduationCap, LineChart, Link2, Zap, Images, Clapperboard, FolderTree, Target, Telescope, Wrench, Code2, Compass, Dna, Trophy, Users } from 'lucide-react'
import type { BranchDetail, BranchEvent, BranchId, BranchState, BranchSummary } from '@shared/branches'
import { BRANCH_IDS } from '@shared/branches'
import { SYSTEMS } from '@shared/systems'
import type { PermissionMode } from '@shared/types'
import { Panel } from '../components/Panel'
import { call, errText } from '../lib/rpc'
import { openSettings, toast, useStore } from '../state/store'
import { WsHeader } from '../workspaces/Workspaces'
import { openMemoryUniverse } from '../memory/MemoryUniverse'

export const BRANCH_ICON: Record<BranchId, (size: number) => ReactNode> = {
  brain: (s) => <BrainCircuit size={s} />,
  finance: (s) => <LineChart size={s} />,
  voice: (s) => <AudioLines size={s} />,
  intelligence: (s) => <Cpu size={s} />,
  memory: (s) => <Database size={s} />,
  spatial: (s) => <Box size={s} />,
  automation: (s) => <Zap size={s} />,
  integrations: (s) => <Link2 size={s} />,
  learn: (s) => <GraduationCap size={s} />,
  science: (s) => <Telescope size={s} />,
  archive: (s) => <Images size={s} />,
  studio: (s) => <Wrench size={s} />,
  documents: (s) => <FolderTree size={s} />,
  performance: (s) => <Target size={s} />,
  engineering: (s) => <Code2 size={s} />,
  strategy: (s) => <Compass size={s} />,
  evolution: (s) => <Dna size={s} />,
  workforce: (s) => <Users size={s} />,
  hockey: (s) => <Trophy size={s} />,
  sonic: (s) => <AudioWaveform size={s} />
}

/** State colour + text label (never colour alone). */
export const STATE: Record<BranchState, { label: string; color: string }> = {
  online: { label: 'Online', color: '#3ddc84' },
  idle: { label: 'Idle', color: 'var(--color-faint)' },
  processing: { label: 'Processing', color: 'var(--color-amber)' },
  degraded: { label: 'Degraded', color: '#ff9f43' },
  offline: { label: 'Offline', color: 'var(--color-crimson)' },
  attention: { label: 'Needs attention', color: 'var(--color-crimson)' }
}

export function StateBadge({ state }: { state: BranchState }) {
  const s = STATE[state]
  return (
    <span className="flex shrink-0 items-center gap-1 font-display text-[8.5px] tracking-[0.16em] uppercase" style={{ color: s.color }}>
      <span className={`h-1.5 w-1.5 rounded-full ${state === 'processing' ? 'animate-pulse' : ''}`} style={{ background: s.color }} />
      {s.label}
    </span>
  )
}

const ago = (iso: string | null) => {
  if (!iso) return 'no activity yet'
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** Live branch summaries: refreshed on change events (turn start/end, data changes) and every 20 s. */
export function useBranches(): BranchSummary[] | null {
  const [list, setList] = useState<BranchSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    let pending: ReturnType<typeof setTimeout> | null = null
    const load = () => void call('branches.list').then((l) => alive && setList(l), () => undefined)
    const soon = () => {
      if (pending) return
      pending = setTimeout(() => ((pending = null), load()), 400)
    }
    load()
    const t = setInterval(load, 20_000)
    const off = window.jarvis.on((e) => {
      if (e.type === 'data-changed' || e.type === 'voice-status' || e.type === 'provider-status' || e.type === 'vision-open' || e.type === 'vision-close') soon()
    })
    return () => {
      alive = false
      clearInterval(t)
      off()
      if (pending) clearTimeout(pending)
    }
  }, [])
  return list
}

export const openBranch = (id: BranchId) =>
  id === 'memory' ? openMemoryUniverse() : id === 'learn' ? useStore.setState({ centerView: 'learn', workspace: null }) : id === 'archive' ? useStore.setState({ centerView: 'archive', workspace: null }) : id === 'studio' ? useStore.setState({ centerView: 'tools', workspace: null }) : id === 'documents' ? useStore.setState({ centerView: 'documents', workspace: null }) : id === 'performance' ? useStore.setState({ centerView: 'performance', workspace: null }) : id === 'science' ? useStore.setState({ centerView: 'science', workspace: null }) : id === 'engineering' ? useStore.setState({ centerView: 'engineering', workspace: null }) : id === 'strategy' ? useStore.setState({ centerView: 'strategy', workspace: null }) : id === 'evolution' ? useStore.setState({ centerView: 'evolution', workspace: null }) : id === 'workforce' ? useStore.setState({ centerView: 'workforce', workspace: null }) : id === 'hockey' ? useStore.setState({ centerView: 'hockey', workspace: null }) : id === 'sonic' ? useStore.setState({ centerView: 'sonic', workspace: null }) : id === 'intelligence' ? useStore.setState({ centerView: 'web', workspace: null, webFocus: 'operator' }) : useStore.setState({ workspace: 'branches', workspaceBranch: id })

/** Home screen: the eight branches with their real state. */
export function BranchGrid({ className = '' }: { className?: string }) {
  const list = useBranches()
  const attention = list?.filter((b) => b.state === 'attention' || b.state === 'offline' || b.state === 'degraded').length ?? 0
  return (
    <Panel
      title="Branches"
      className={className}
      bodyClass="p-2 overflow-y-auto scroll-thin"
      right={
        <button className="text-[10.5px] tracking-wider text-muted uppercase hover:text-accent" onClick={() => openBranch('brain')}>
          {attention ? `${attention} need a look` : 'Open'}
        </button>
      }
    >
      {!list ? (
        <div className="p-2 text-[12px] text-muted">Checking branches…</div>
      ) : (
        <div className="grid h-full min-h-0 auto-rows-fr grid-cols-2 gap-1.5">
          {list.map((b) => (
            <button key={b.id} onClick={() => openBranch(b.id)} title={`${b.description}\n\n${b.activity}`} className={`branch-card group flex min-w-0 items-center gap-2.5 rounded-sm border border-white/[0.07] bg-[rgba(var(--accent-rgb),0.025)] px-2.5 py-2 text-left transition hover:border-[rgba(var(--accent-rgb),0.4)]`}>
              <span className="shrink-0 text-accent drop-shadow-[0_0_6px_rgba(var(--accent-rgb),0.6)]">{BRANCH_ICON[b.id](24)}</span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-ink">{b.id === 'finance' ? 'Finance' : b.id === 'spatial' ? 'Spatial' : b.id === 'voice' ? 'Voice' : b.id === 'science' ? 'Science' : b.id === 'learn' ? 'Learning' : b.name}</span>
                <span className={`block font-display text-[10.5px] tracking-[0.08em] uppercase ${b.state === 'processing' ? 'animate-pulse' : ''}`} style={{ color: STATE[b.state].color }}>
                  {STATE[b.state].label}
                </span>
                <span className="block truncate text-[10px] text-faint">{b.activity}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}

type Tab = 'overview' | 'capabilities' | 'activity' | 'connections' | 'settings' | 'logs' | 'performance'
const TABS: Tab[] = ['overview', 'capabilities', 'activity', 'connections', 'settings', 'logs', 'performance']

/** Workspace: list of branches + the selected branch's detail. */
export function BranchesWorkspace() {
  const id = useStore((s) => s.workspaceBranch)
  const list = useBranches()
  const [d, setD] = useState<BranchDetail | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    void call('branches.detail', id).then((x) => alive && setD(x), (e) => toast(errText(e), 'error'))
    return () => {
      alive = false
    }
  }, [id, tick, list])
  return (
    <>
      <WsHeader title="System health" sub="The ten systems and the branches inside them. BRAIN plans each request, chooses systems, branches and tools, enforces permissions and combines the results. States come from live checks of the services behind each branch." />
      <div className="flex min-h-0 flex-1">
        <nav className="w-52 shrink-0 overflow-y-auto border-r border-white/5 p-2 scroll-thin">
          {SYSTEMS.map((sys) => (
            <div key={sys.id} className="mb-1.5">
              <div className="px-2.5 pt-1 pb-0.5 font-display text-[9px] tracking-[0.2em] text-faint uppercase">{sys.name}</div>
              {sys.branches.map((bid) => {
                const b = list?.find((x) => x.id === bid) ?? { id: bid, name: bid, state: 'idle' as BranchState }
                return (
                  <button key={b.id} onClick={() => useStore.setState({ workspaceBranch: b.id })} className={`mb-0.5 flex w-full flex-col gap-0.5 rounded-sm px-2.5 py-1.5 text-left ${id === b.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
                    <span className={`flex items-center gap-2 text-[13px] ${id === b.id ? 'text-accent' : 'text-ink/85'}`}>
                      {BRANCH_ICON[b.id](13)} {b.name}
                    </span>
                    <StateBadge state={b.state} />
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          {d && d.id === id ? (
            <>
              <div className="flex items-start gap-3 px-5 pt-4">
                <span className="mt-0.5 text-accent">{BRANCH_ICON[d.id](20)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-[14px] tracking-[0.16em] text-ink uppercase">{d.name}</h3>
                    <StateBadge state={d.state} />
                  </div>
                  <p className="text-[12.5px] text-muted">{d.activity} · {d.lastActivity ? `last activity ${ago(d.lastActivity)}` : 'no activity recorded yet'}</p>
                </div>
                {d.id === 'learn' && (
                  <button className="hud-btn primary text-[11px]" onClick={() => useStore.setState({ centerView: 'learn', workspace: null })}>
                    Open Learn Mode
                  </button>
                )}
                {d.id === 'memory' && (
                  <button className="hud-btn primary text-[11px]" onClick={openMemoryUniverse}>
                    Open Memory Universe
                  </button>
                )}
                <button className="hud-btn text-[11px]" onClick={() => setTick((t) => t + 1)}>
                  Re-check
                </button>
              </div>
              <nav className="flex gap-1 overflow-x-auto border-b border-white/5 px-4 py-1.5 scroll-thin" role="tablist">
                {TABS.map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`shrink-0 rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.14em] uppercase ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                    {t}
                    {t === 'logs' && d.logs.length ? ` (${d.logs.length})` : ''}
                  </button>
                ))}
              </nav>
              <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
                <BranchTab d={d} tab={tab} refresh={() => setTick((t) => t + 1)} />
              </div>
            </>
          ) : (
            <div className="p-5 text-[13px] text-muted">Loading…</div>
          )}
        </div>
      </div>
    </>
  )
}

const H = ({ children }: { children: ReactNode }) => <h4 className="mt-4 mb-1.5 font-display text-[10.5px] tracking-[0.18em] text-accent uppercase first:mt-0">{children}</h4>

function BranchTab({ d, tab, refresh }: { d: BranchDetail; tab: Tab; refresh: () => void }) {
  if (tab === 'overview')
    return (
      <div className="max-w-3xl text-[13.5px]">
        <p className="text-ink/90">{d.description}</p>
        <H>Responsibilities</H>
        <div className="flex flex-wrap gap-1.5">
          {d.responsibilities.map((r) => (
            <span key={r} className="rounded-sm border border-white/10 px-2 py-0.5 text-[12px] text-muted">
              {r}
            </span>
          ))}
        </div>
        {d.facts.length > 0 && (
          <>
            <H>State</H>
            <dl className="grid grid-cols-[180px_1fr] gap-y-1 text-[13px]">
              {d.facts.map((f) => (
                <FactRow key={f.label} label={f.label} value={f.value} />
              ))}
            </dl>
          </>
        )}
        <H>Depends on</H>
        <ul className="list-disc pl-5 text-muted">
          {d.dependencies.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        {d.id === 'brain' && (
          <>
            <H>How a request is handled</H>
            <ol className="list-decimal space-y-0.5 pl-5 text-muted">
              <li>Your request and relevant memories are combined with the conversation.</li>
              <li>The Brain picks the branches it needs (tool routing) and can add more mid-request.</li>
              <li>Branches it plans that are unavailable are flagged to the model so it says so instead of failing.</li>
              <li>Every tool runs through the one registry: permissions, approvals and the activity log apply to all branches.</li>
              <li>Results from all branches are combined into one answer; the turn is recorded below (Activity / Performance).</li>
            </ol>
          </>
        )}
      </div>
    )
  if (tab === 'capabilities')
    return d.capabilities.length ? (
      <table className="w-full text-[13px]">
        <tbody>
          {d.capabilities.map((c) => (
            <tr key={c.name} className="border-b border-white/5">
              <td className="w-52 py-1.5 text-ink">{c.label}</td>
              <td className="py-1.5 text-muted">{c.description}</td>
              <td className="w-36 py-1.5 text-right text-[11.5px] text-faint">
                {c.risk === 'safe' ? 'read-only' : c.risk === 'confirm' ? 'changes things' : 'always asks'} · {c.mode === 'auto' ? 'runs automatically' : c.mode === 'ask' ? 'asks first' : 'disabled'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="text-[13px] text-muted">{d.id === 'brain' ? 'The Brain has no tools of its own: it plans, routes and coordinates every other branch’s tools.' : d.id === 'voice' ? 'Voice works through the microphone, wake word, speech recognition and speech output rather than tools; see Connections.' : 'No tools.'}</p>
    )
  if (tab === 'activity') return <Events list={d.activityLog} empty="No activity recorded yet." />
  if (tab === 'logs') return <Events list={d.logs} empty="No errors recorded." />
  if (tab === 'connections')
    return (
      <div className="space-y-1.5">
        {d.connectionList.map((c) => (
          <div key={c.name} className="flex items-center gap-3 rounded-sm border border-white/5 px-3 py-2 text-[13px]">
            <span className="w-28 shrink-0 font-display text-[9px] tracking-[0.14em] uppercase" style={{ color: c.state === 'connected' ? 'var(--accent)' : c.state === 'error' ? 'var(--color-crimson)' : c.state === 'not-configured' ? 'var(--color-amber)' : 'var(--color-faint)' }}>
              {c.state.replace('-', ' ')}
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-ink">{c.name}</span> <span className="text-muted">· {c.detail}</span>
            </span>
            {c.settings && (
              <button className="text-[12px] text-muted hover:text-accent" onClick={() => openSettings(c.settings as never)}>
                Configure
              </button>
            )}
          </div>
        ))}
      </div>
    )
  if (tab === 'settings') return <BranchSettings d={d} refresh={refresh} />
  const p = d.performance
  if (!p) return <p className="text-[13px] text-muted">Not measured for this branch.</p>
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`)
  return (
    <div className="max-w-2xl">
      <p className="mb-3 text-[12.5px] text-muted">Measured from recorded runs over the last 7 days (since {p.since.slice(0, 10)}). {d.id === 'voice' ? 'Counts requests that came in by voice.' : d.id === 'brain' ? 'Each request is one turn.' : 'Each tool call is one request; time is the tool’s own run time, not waiting for approval.'}</p>
      {p.requests === 0 ? (
        <p className="text-[13px] text-muted">No runs recorded in this period yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Requests" value={String(p.requests)} />
          <Metric label="Average time" value={p.avgMs === null ? 'not timed' : p.avgMs >= 1000 ? `${(p.avgMs / 1000).toFixed(1)} s` : `${p.avgMs} ms`} />
          <Metric label="Success rate" value={pct(p.successRate)} />
          <Metric label="Error rate" value={pct(p.errorRate)} />
          {p.multiBranch !== undefined && d.id === 'brain' && <Metric label="Multi-branch requests" value={String(p.multiBranch)} />}
        </div>
      )}
    </div>
  )
}

const FactRow = ({ label, value }: { label: string; value: string }) => (
  <>
    <dt className="text-muted">{label}</dt>
    <dd className="text-ink">{value}</dd>
  </>
)

const Metric = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-sm border border-white/8 p-2.5">
    <div className="text-[11.5px] text-muted">{label}</div>
    <div className="data text-[18px] text-ink">{value}</div>
  </div>
)

function Events({ list, empty }: { list: BranchEvent[]; empty: string }) {
  if (!list.length) return <p className="text-[13px] text-muted">{empty}</p>
  const color = (s: BranchEvent['status']) => (s === 'ok' ? 'var(--accent)' : s === 'error' ? 'var(--color-crimson)' : s === 'denied' || s === 'cancelled' ? 'var(--color-amber)' : 'var(--color-faint)')
  return (
    <div className="space-y-1">
      {list.map((e, i) => (
        <div key={i} className="flex gap-3 border-b border-white/5 py-1 text-[12.5px]">
          <span className="data w-32 shrink-0 text-faint">{new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          <span className="w-16 shrink-0 text-[11px] uppercase" style={{ color: color(e.status) }}>
            {e.status}
          </span>
          <span className="min-w-0 flex-1">
            <span className="text-ink">{e.title}</span>
            {e.detail && <span className="block truncate text-muted">{e.detail}</span>}
          </span>
          <span className="data w-16 shrink-0 text-right text-faint">{e.ms === null ? '' : e.ms >= 1000 ? `${(e.ms / 1000).toFixed(1)} s` : `${e.ms} ms`}</span>
        </div>
      ))}
    </div>
  )
}

/** Per-branch settings: tool permissions (the same central settings the Brain enforces) and links. */
function BranchSettings({ d, refresh }: { d: BranchDetail; refresh: () => void }) {
  const settings = useStore((s) => s.settings)
  const setMode = async (tool: string, mode: PermissionMode) => {
    try {
      await call('settings.update', { permissions: { ...(settings?.permissions ?? {}), [tool]: mode } })
      refresh()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const autonomy = settings?.autonomy
  return (
    <div className="max-w-3xl space-y-3 text-[13px]">
      <div className="flex flex-wrap gap-1.5">
        {d.settings.map((s) => (
          <button key={s.label} className="hud-btn" onClick={() => openSettings(s.section as never)}>
            {s.label}
          </button>
        ))}
      </div>
      {(d.id === 'brain' || d.id === 'automation') && autonomy && (
        <div>
          <H>Autonomy (background work)</H>
          <div className="flex flex-wrap gap-1.5">
            {([1, 2, 3, 4] as const).map((l) => (
              <button key={l} className={`hud-btn ${autonomy.level === l ? 'primary' : ''}`} onClick={() => void call('settings.update', { autonomy: { ...autonomy, level: l } }).then(refresh, (e) => toast(errText(e), 'error'))}>
                {['Recommend', 'Approval required', 'Authorized automation', 'Authorized + follow-ups'][l - 1]}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[12px] text-muted">Applies to unattended work. Sending, deleting, purchases, money movement and operating apps always need you, at every level.</p>
        </div>
      )}
      {d.capabilities.some((c) => c.risk !== 'safe') && (
        <div>
          <H>Permissions</H>
          {d.capabilities
            .filter((c) => c.risk !== 'safe')
            .map((c) => (
              <div key={c.name} className="flex items-center gap-2 border-b border-white/5 py-1">
                <span className="flex-1">{c.label}</span>
                {(c.risk === 'always-confirm' ? (['ask', 'deny'] as const) : (['auto', 'ask', 'deny'] as const)).map((m) => (
                  <button key={m} className={`rounded-sm px-2 py-0.5 text-[11.5px] ${c.mode === m ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => void setMode(c.name, m)}>
                    {m === 'auto' ? 'Automatic' : m === 'ask' ? 'Ask me' : 'Off'}
                  </button>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  )
}
