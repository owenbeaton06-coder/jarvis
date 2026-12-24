// THE TEN SYSTEMS in the window: the primary navigation (home panel with expandable modules), each
// system's dedicated screen (identity, live state, modules, status, recent activity, controls) and
// BRAIN's coordination view. States come from the branches' real health checks.
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ExternalLink, Sparkles } from 'lucide-react'
import type { BranchDetail, BranchState } from '@shared/branches'
import { SYSTEM, type ModuleTarget, type SystemId, type SystemModule, type SystemSummary , summarizeSystems } from '@shared/systems'
import { Panel } from '../components/Panel'
import { call, errText } from '../lib/rpc'
import { openSettings, toast, useStore, type DeckTab, type SettingsSection, type WorkspaceId } from '../state/store'
import { openMemoryUniverse } from '../memory/MemoryUniverse'
import { BRANCH_ICON, STATE, StateBadge } from '../branches/Branches'

export const SYSTEM_ICON = (id: SystemId, size: number) => BRANCH_ICON[id](size)

/** Live system summaries (refreshed like the branches: on change events and every 20 s). */
export function useSystems(): SystemSummary[] | null {
  const [list, setList] = useState<SystemSummary[] | null>(null)
  useEffect(() => {
    let alive = true
    let pending: ReturnType<typeof setTimeout> | null = null
    // Not reported yet (e.g. the website before the Mac has sent its status): still list every system and module.
    const load = () => void call('systems.list').then((l) => alive && setList(l), () => alive && setList((cur) => cur ?? summarizeSystems([])))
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

/** Open a system's dedicated screen. */
export const openSystem = (id: SystemId) => useStore.setState({ centerView: 'hub', hubSystem: id, workspace: null, financeOverlay: false })

/** Open a module where it lives. */
export function openModule(mod: SystemModule, system: SystemId) {
  const t: ModuleTarget = mod.open
  switch (t.kind) {
    case 'view': {
      const extra: Record<string, unknown> = {}
      if (t.view === 'web') extra.webFocus = t.focus ?? 'operator'
      if (t.view === 'tools' && t.focus) extra.toolsFocus = t.focus
      if (t.view === 'command') extra.commandFocus = { tab: t.focus ?? 'today', at: Date.now() }
      if (t.view === 'comms') extra.commsFocus = { tab: t.focus ?? 'messages', at: Date.now() }
      useStore.setState({ centerView: t.view as never, workspace: null, financeOverlay: false, ...extra })
      return
    }
    case 'workspace':
      return useStore.setState({ workspace: t.workspace as WorkspaceId, centerView: null })
    case 'settings':
      return openSettings(t.section as SettingsSection)
    case 'memory-universe':
      return openMemoryUniverse()
    case 'deck':
      return useStore.setState({ centerView: null, workspace: null, deckTab: t.tab as DeckTab })
    case 'vision':
      return useStore.setState({ visionOpen: true })
    case 'hub':
      return openSystem(system)
  }
}

const Dot = ({ state }: { state: BranchState | null }) => <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${state === 'processing' ? 'animate-pulse' : ''}`} style={{ background: state ? STATE[state].color : 'var(--color-faint)' }} aria-hidden />

/** Home screen: the ten systems, each expandable to its modules. */
export function SystemNav({ className = '' }: { className?: string }) {
  const list = useSystems()
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('systems.expanded') ?? '{}') as Record<string, boolean>
    } catch {
      return {}
    }
  })
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = { ...o, [id]: !o[id] }
      localStorage.setItem('systems.expanded', JSON.stringify(n))
      return n
    })
  const attention = list?.filter((s) => s.state === 'attention' || s.state === 'offline' || s.state === 'degraded').length ?? 0
  return (
    <Panel title="Systems" className={className} bodyClass="p-1.5 overflow-y-auto scroll-thin" right={<span className="text-[10.5px] tracking-wider text-muted uppercase">{attention ? `${attention} need a look` : list ? 'All ten' : ''}</span>}>
      {!list ? (
        <div className="p-2 text-[12px] text-muted">Checking systems…</div>
      ) : (
        <nav aria-label="Systems" className="space-y-0.5" data-testid="system-nav">
          {list.map((s) => (
            <div key={s.id}>
              <div className={`group flex items-center rounded-sm border ${open[s.id] ? 'border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(var(--accent-rgb),0.04)]' : 'border-transparent'} hover:border-[rgba(var(--accent-rgb),0.3)]`}>
                <button className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-left" onClick={() => openSystem(s.id)} title={`${s.description}\n\n${s.activity}`} data-testid={`system-${s.id}`}>
                  <span className="shrink-0 text-accent drop-shadow-[0_0_6px_rgba(var(--accent-rgb),0.6)]">{SYSTEM_ICON(s.id, 20)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display text-[11.5px] tracking-[0.16em] text-ink uppercase">{s.name}</span>
                    <span className="block truncate text-[10px] text-faint">{s.activity || s.tagline}</span>
                  </span>
                  <StateBadge state={s.state} />
                </button>
                <button className="px-1.5 py-2 text-muted hover:text-accent" onClick={() => toggle(s.id)} aria-expanded={!!open[s.id]} aria-label={`${open[s.id] ? 'Collapse' : 'Expand'} ${s.name}`} data-testid={`system-toggle-${s.id}`}>
                  {open[s.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
              </div>
              {open[s.id] && (
                <ul className="mt-0.5 mb-1 ml-7 space-y-px border-l border-white/[0.07] pl-2" data-testid={`system-modules-${s.id}`}>
                  {s.modules.map((m) => (
                    <li key={m.id}>
                      <button className={`flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left text-[11.5px] ${m.unavailable ? 'text-faint' : 'text-muted hover:bg-white/[0.04] hover:text-ink'}`} onClick={() => (m.unavailable ? toast(m.unavailable, 'info') : openModule(m, s.id))} title={m.unavailable ?? m.description}>
                        <Dot state={m.state} />
                        <span className="truncate">{m.name}</span>
                        {m.unavailable && <span className="ml-auto shrink-0 text-[9px] tracking-wider uppercase">not built</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </nav>
      )}
    </Panel>
  )
}

const ago = (iso: string | null) => {
  if (!iso) return 'no activity yet'
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
const H = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="mb-2 flex items-center gap-2">
    <h3 className="font-display text-[10.5px] tracking-[0.2em] text-accent uppercase">{children}</h3>
    {right && <div className="ml-auto text-[10.5px] text-faint">{right}</div>}
  </div>
)
const Card = ({ children, className = '', testid }: { children: ReactNode; className?: string; testid?: string }) => (
  <section className={`hud-panel p-3.5 ${className}`} data-testid={testid}>
    {children}
  </section>
)

/** A system's dedicated screen. */
export function SystemHub() {
  const id = useStore((s) => s.hubSystem) ?? 'brain'
  const list = useSystems()
  const s = list?.find((x) => x.id === id)
  const def = SYSTEM[id]
  const [details, setDetails] = useState<BranchDetail[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setDetails([])
    const load = () =>
      void Promise.all(def.branches.map((b) => call('branches.detail', b))).then(
        (d) => alive && (setDetails(d), setErr(null)),
        (e) => alive && setErr(errText(e))
      )
    load()
    const t = setInterval(load, 20_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [id])
  const own = details[0]
  const activity = details
    .flatMap((d) => d.activityLog.map((e) => ({ ...e, branch: d.name })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 12)
  const groups = [...new Set(def.modules.map((m) => m.group ?? ''))]
  return (
    <div className="flex min-h-0 flex-1">
      {/* The primary navigation stays on screen inside every system. */}
      <aside className="flex w-[250px] shrink-0 flex-col border-r border-white/[0.06] p-2">
        <SystemNav className="min-h-0 flex-1" />
      </aside>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 scroll-thin" data-testid={`hub-${id}`}>
      <header className="flex flex-wrap items-center gap-3">
        <span className="text-accent drop-shadow-[0_0_10px_rgba(var(--accent-rgb),0.7)]">{SYSTEM_ICON(id, 34)}</span>
        <div className="min-w-0">
          <h2 className="font-display text-[20px] tracking-[0.26em] text-ink uppercase">{def.name}</h2>
          <div className="text-[12px] text-muted">{def.tagline}</div>
        </div>
        {s && <StateBadge state={s.state} />}
      </header>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
        <Card testid="hub-overview">
          <H right={s ? `last activity ${ago(s.lastActivity)}` : undefined}>Overview</H>
          <p className="text-[12.5px] text-ink/90">{def.description}</p>
          {s?.activity && <p className="mt-1.5 text-[11.5px] text-muted">Now: {s.activity}</p>}
          <ul className="mt-2 grid gap-x-4 gap-y-0.5 text-[11.5px] text-muted sm:grid-cols-2">
            {def.responsibilities.map((r) => (
              <li key={r} className="flex gap-1.5">
                <span className="text-accent">▸</span>
                {r}
              </li>
            ))}
          </ul>
        </Card>
        <Card testid="hub-status">
          <H>Status</H>
          {err && <div className="text-[11.5px] text-crimson">{err}</div>}
          {!own && !err && <div className="text-[11.5px] text-faint">Checking…</div>}
          {own && (
            <div className="space-y-1 text-[11.5px]">
              <div className="text-muted">{own.activity}</div>
              {own.facts.slice(0, 6).map((f) => (
                <div key={f.label} className="flex justify-between gap-2">
                  <span className="text-faint">{f.label}</span>
                  <span className="text-ink tabular-nums">{f.value}</span>
                </div>
              ))}
              {details
                .flatMap((d) => d.connectionList)
                .slice(0, 8)
                .map((c) => (
                  <div key={c.name} className="flex justify-between gap-2">
                    <span className="truncate text-faint">{c.name}</span>
                    <span className={c.state === 'error' ? 'text-crimson' : c.state === 'connected' ? 'text-ink/85' : 'text-muted'}>{c.detail}</span>
                  </div>
                ))}
            </div>
          )}
        </Card>
      </div>
      <Card testid="hub-modules">
        <H right={`${def.modules.length} module${def.modules.length === 1 ? '' : 's'}`}>Modules</H>
        {groups.map((g) => (
          <div key={g} className="mb-2 last:mb-0">
            {g && <div className="mb-1 text-[9.5px] tracking-[0.18em] text-faint uppercase">{g}</div>}
            <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {(s?.modules ?? def.modules.map((x) => ({ ...x, state: null, activity: null })))
                .filter((x) => (x.group ?? '') === g)
                .map((x) => (
                  <button
                    key={x.id}
                    onClick={() => (x.unavailable ? toast(x.unavailable, 'info') : openModule(x, id))}
                    className={`flex flex-col gap-1 rounded-sm border px-3 py-2 text-left transition ${x.unavailable ? 'border-dashed border-white/10 opacity-70' : 'border-white/[0.07] bg-[rgba(var(--accent-rgb),0.025)] hover:border-[rgba(var(--accent-rgb),0.45)]'}`}
                    data-testid={`module-${x.id}`}
                  >
                    <span className="flex items-center gap-2">
                      <Dot state={x.state} />
                      <span className="text-[12.5px] text-ink">{x.name}</span>
                      {x.unavailable ? <span className="ml-auto text-[9px] tracking-wider text-faint uppercase">not built</span> : <ExternalLink size={11} className="ml-auto text-muted" />}
                    </span>
                    <span className="text-[11px] text-muted">{x.unavailable ?? x.description}</span>
                    {x.activity && !x.unavailable && <span className="truncate text-[10.5px] text-faint">{x.activity}</span>}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </Card>
      {id === 'brain' && <BrainPlanner />}
      {id === 'integrations' && <ToolRegistry />}
      <Card testid="hub-activity">
        <H>Recent activity</H>
        {activity.length === 0 ? (
          <div className="text-[11.5px] text-faint">No operations recorded yet.</div>
        ) : (
          <ul className="space-y-1 text-[11.5px]">
            {activity.map((e, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-20 shrink-0 text-faint">{ago(e.at)}</span>
                <span className="w-32 shrink-0 truncate text-muted">{e.branch}</span>
                <span className={e.status === 'error' || e.status === 'denied' ? 'text-crimson' : 'text-ink/85'}>
                  {e.title}
                  {e.detail ? <span className="text-muted"> — {e.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
    </div>
  )
}

/** BRAIN: how a request would be coordinated (the same router and tool registry the conversation uses). */
function BrainPlanner() {
  const [text, setText] = useState('Write a comprehensive hockey prospect report and keep monitoring them every week')
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof call<'brain.plan'>>> | null>(null)
  const run = () => void call('brain.plan', text).then(setPlan, (e) => toast(errText(e), 'warn'))
  useEffect(run, [])
  return (
    <Card testid="brain-planner">
      <H>Coordination</H>
      <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), run())}>
        <input className="hud-input flex-1 !py-1.5 !text-[12.5px]" value={text} onChange={(e) => setText(e.target.value)} aria-label="Request to plan" data-testid="brain-plan-input" />
        <button className="hud-btn primary inline-flex items-center gap-1.5 !text-[11px]" data-testid="brain-plan-go">
          <Sparkles size={11} /> Plan
        </button>
      </form>
      {plan && (
        <div className="mt-3 grid gap-3 lg:grid-cols-2" data-testid="brain-plan">
          <div>
            <div className="mb-1 text-[9.5px] tracking-[0.18em] text-faint uppercase">Steps</div>
            <ol className="list-decimal space-y-1 pl-4 text-[12px] text-ink/90">
              {plan.steps.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ol>
          </div>
          <div className="space-y-2 text-[11.5px]">
            <div>
              <div className="mb-1 text-[9.5px] tracking-[0.18em] text-faint uppercase">Systems</div>
              <div className="flex flex-wrap gap-1">
                {plan.systems.map((x) => (
                  <button key={x.id} onClick={() => openSystem(x.id)} className="inline-flex items-center gap-1 rounded-sm border border-white/10 px-1.5 py-0.5 text-[10.5px] text-ink hover:border-[rgba(var(--accent-rgb),0.45)]" title={x.role}>
                    {SYSTEM_ICON(x.id, 11)} {x.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-muted">
              <span className="text-ink">Agents:</span> {plan.agent.recommended ? 'yes' : 'no'} — {plan.agent.why}
            </div>
            <div className="text-muted">
              <span className="text-ink">Automation:</span> {plan.automation.possible ? 'yes' : 'no'} — {plan.automation.why}
            </div>
            <div className="text-muted">
              <span className="text-ink">Approval:</span> {plan.approval.required ? 'required' : 'not needed'} — {plan.approval.why}
            </div>
            <div className="text-muted">
              <span className="text-ink">Tools in scope:</span> {plan.tools.total} ({plan.tools.safe} read-only, {plan.tools.confirm} that act)
            </div>
            <div className="text-muted">
              <span className="text-ink">Evaluation:</span> {plan.evaluation.join(' ')}
            </div>
          </div>
        </div>
      )}
    </Card>
  )
}

/** TOOLS: the one registry every system and agent executes through. */
function ToolRegistry() {
  const tools = useStore((s) => s.tools)
  const [q, setQ] = useState('')
  const shown = tools.filter((t) => !q || `${t.name} ${t.description} ${t.category}`.toLowerCase().includes(q.toLowerCase()))
  const cats = [...new Set(shown.map((t) => t.category))].sort()
  return (
    <Card testid="tool-registry">
      <H right={`${tools.length} tools · ${cats.length} groups`}>Tool registry</H>
      <input className="hud-input mb-2 !py-1 !text-[12px]" placeholder="Filter tools" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tools" />
      <div className="max-h-[360px] overflow-y-auto scroll-thin">
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] text-faint">
            <tr>
              <th className="text-left font-normal">Tool</th>
              <th className="text-left font-normal">Group</th>
              <th className="text-left font-normal">Risk</th>
              <th className="text-left font-normal">Permission</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.name} className="border-b border-white/[0.04]">
                <td className="py-0.5 pr-2" title={t.description}>
                  <span className="font-mono text-ink">{t.name}</span>
                </td>
                <td className="pr-2 text-muted">{t.category}</td>
                <td className={`pr-2 ${t.risk === 'safe' ? 'text-muted' : 'text-amber'}`}>{t.risk}</td>
                <td className="text-muted">{t.mode}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10.5px] text-faint">Change permissions in Settings → Permissions. Keys live in the macOS Keychain and never reach this window.</p>
    </Card>
  )
}
