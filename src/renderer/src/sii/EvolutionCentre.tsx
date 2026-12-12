// EVOLUTION CENTRE: Self-Improvement Intelligence. JARVIS Evolution (overview, timeline, diagnostics,
// capabilities, research, experiments, development, history, settings) and Human Development (in
// HumanCentre.tsx). Everything shown is read from the database through the sii.* / hd.* RPCs; empty
// states say what is missing instead of inventing numbers.
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, ExternalLink, FlaskConical, PauseCircle, PlayCircle, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import type { BranchId } from '@shared/branches'
import { BRANCHES } from '@shared/branches'
import type { Activity, Capability, Criterion, Level, Proposal, ProposalKind, ProposalStatus, SiiSettings } from '@shared/sii'
import { LEVEL_LABEL, PROPOSAL_STATUSES, STATUS_LABEL } from '@shared/sii'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { LineChart } from '../finance/charts'
import { Btn, Card, Empty, EvolutionOrb, LevelBadge, ORB, OriginBadge, Stat, StatusBadge, day, download, pct, secs, useAct, useLive, when } from './ui'
import { GoalsTab, HumanTab, InsightsTab } from './HumanCentre'

const TABS = ['Overview', 'Evolution', 'Diagnostics', 'Capabilities', 'Research', 'Experiments', 'Development', 'Human Development', 'Goals', 'Insights', 'History', 'Settings'] as const
type Tab = (typeof TABS)[number]

export function EvolutionCentre() {
  const [tab, setTab] = useState<Tab>('Overview')
  const [focus, setFocus] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const ov = useLive(() => call('sii.overview'))
  const open = (id: string) => (setFocus(id), setTab('Development'))
  const a = ov.data?.activity
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="evolution-centre">
      <div className="relative flex shrink-0 items-center gap-3 border-b border-[rgba(var(--accent-rgb),0.1)] px-4 py-2.5">
        <EvolutionOrb state={a?.state ?? 'off'} onClick={() => setPanel((p) => !p)} size={46} />
        <div className="min-w-0">
          <div className="font-display text-[12px] tracking-[0.26em] text-ink uppercase">Evolution Centre</div>
          <div className="truncate text-[11.5px]" style={{ color: a ? ORB[a.state].color : undefined }}>
            {a ? `${ORB[a.state].label} — ${a.operation}${a.objective ? `: ${a.objective}` : ''}` : 'Loading…'}
          </div>
        </div>
        {ov.data && (
          <div className="ml-auto flex items-center gap-3 text-[11px] text-muted">
            {ov.data.counts.approvalsPending > 0 && (
              <button className="flex items-center gap-1 text-amber hover:underline" onClick={() => setTab('Development')}>
                <ShieldCheck size={12} /> {ov.data.counts.approvalsPending} approval(s) waiting
              </button>
            )}
            <span>Last monitoring {when(ov.data.lastMonitor)}</span>
          </div>
        )}
        {panel && a && <ActivityPanel a={a} onClose={() => setPanel(false)} />}
      </div>
      <nav className="flex shrink-0 flex-wrap gap-0.5 border-b border-white/[0.06] px-3 py-1.5" aria-label="Evolution Centre">
        {TABS.map((t, i) => (
          <button key={t} onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined} className={`rounded-sm px-2.5 py-1 font-display text-[10px] tracking-[0.13em] uppercase ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'} ${i === 7 ? 'ml-2 border-l border-white/10 pl-3' : ''}`}>
            {t}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 scroll-thin">
        {ov.error && <Empty>{ov.error}</Empty>}
        {tab === 'Overview' && ov.data && <OverviewTab ov={ov.data} reload={ov.reload} open={open} go={setTab} />}
        {tab === 'Evolution' && <EvolutionTab open={open} />}
        {tab === 'Diagnostics' && <DiagnosticsTab />}
        {tab === 'Capabilities' && <CapabilitiesTab open={open} />}
        {tab === 'Research' && <ResearchTab open={open} settings={ov.data?.settings ?? null} />}
        {tab === 'Experiments' && <ExperimentsTab open={open} />}
        {tab === 'Development' && <DevelopmentTab focus={focus} setFocus={setFocus} />}
        {tab === 'Human Development' && <HumanTab />}
        {tab === 'Goals' && <GoalsTab />}
        {tab === 'Insights' && <InsightsTab />}
        {tab === 'History' && <HistoryTab open={open} />}
        {tab === 'Settings' && ov.data && <SettingsTab s={ov.data.settings} />}
      </div>
    </div>
  )
}

function ActivityPanel({ a, onClose }: { a: Activity; onClose: () => void }) {
  return (
    <div className="hud-panel absolute top-[62px] left-3 z-30 w-[380px] p-3.5 text-[12px]" role="dialog" aria-label="Evolution activity" data-testid="evolution-activity">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: ORB[a.state].color, boxShadow: `0 0 8px ${ORB[a.state].color}` }} />
        <span className="font-display text-[11px] tracking-[0.2em] uppercase" style={{ color: ORB[a.state].color }}>
          {ORB[a.state].label}
        </span>
        <button className="ml-auto text-muted hover:text-ink" onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1">
        <dt className="text-faint">Current operation</dt>
        <dd className="text-ink">{a.operation}</dd>
        <dt className="text-faint">Objective</dt>
        <dd>{a.objective || '—'}</dd>
        <dt className="text-faint">Why</dt>
        <dd>{a.why || '—'}</dd>
        <dt className="text-faint">Stage</dt>
        <dd>{a.stage}</dd>
        <dt className="text-faint">Evidence</dt>
        <dd>{a.evidence.length ? a.evidence.map((e, i) => <div key={i}>• {e}</div>) : '—'}</dd>
        <dt className="text-faint">Next</dt>
        <dd>{a.next || '—'}</dd>
        <dt className="text-faint">Approval</dt>
        <dd className={a.approvalRequired ? 'text-amber' : ''}>{a.approvalRequired ? 'Required — see Development' : 'Not required'}</dd>
        <dt className="text-faint">Since</dt>
        <dd>{when(a.since)}</dd>
      </dl>
    </div>
  )
}

// ---------------------------------------------------------------- Overview
function OverviewTab({ ov, reload, open, go }: { ov: import('@shared/sii').Overview; reload: () => void; open: (id: string) => void; go: (t: Tab) => void }) {
  const [act, busy] = useAct()
  const insights = useLive(() => call('hd.insights', 'open'))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <Btn busy={busy === 'mon'} onClick={() => void act('mon', () => call('sii.monitor'), 'Monitoring pass recorded.').then(reload)} testid="sii-monitor">
          <RefreshCw size={12} /> Run monitoring now
        </Btn>
        <Btn busy={busy === 'an'} onClick={() => void act('an', async () => {
          const r = await call('sii.analyze')
          return r
        }, 'Assessment and gap analysis finished.').then(reload)} testid="sii-analyze">
          <Search size={12} /> Assess &amp; find weaknesses
        </Btn>
        {!ov.settings.governance.enabled && <span className="self-center text-[12px] text-amber">Self-Improvement is off (Settings).</span>}
        {ov.settings.governance.paused && <span className="self-center text-[12px] text-amber">Emergency pause is on.</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Active proposals" value={ov.counts.proposalsActive} sub={`${ov.counts.verified} verified so far`} />
        <Stat label="Pending approvals" value={ov.counts.approvalsPending} tone={ov.counts.approvalsPending ? 'warn' : undefined} sub="decided only by you" />
        <Stat label="Experiments running" value={ov.counts.experimentsRunning} sub="isolated from production" />
        <Stat label="Capabilities assessed" value={`${ov.counts.assessed}/${ov.counts.capabilities}`} sub={ov.lastAnalysis ? `analysis ${when(ov.lastAnalysis)}` : 'no analysis yet'} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="System performance (measured)">
          {ov.llm || ov.system.at ? (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Model calls · 7 days" value={ov.llm?.calls ?? 0} sub={ov.llm ? `${ov.llm.errors} failed` : 'none measured yet'} tone={ov.llm && ov.llm.errors / Math.max(1, ov.llm.calls) > 0.05 ? 'warn' : undefined} />
              <Stat label="Median model latency" value={secs(ov.llm?.p50)} sub={ov.llm ? `p95 ${secs(ov.llm.p95)}` : ''} />
              <Stat label="Tokens · 7 days" value={ov.llm ? (ov.llm.inputTokens + ov.llm.outputTokens).toLocaleString() : '—'} sub={ov.llm?.costUsd !== null && ov.llm?.costUsd !== undefined ? `≈ $${ov.llm.costUsd.toFixed(2)} at your prices` : 'cost: set prices in Settings'} />
              <Stat label="JARVIS app" value={ov.system.appMemMb !== null ? `${Math.round(ov.system.appMemMb)} MB` : '—'} sub={ov.system.appCpu !== null ? `${ov.system.appCpu}% CPU · Mac ${ov.system.cpu !== null ? `${Math.round(ov.system.cpu)}% CPU` : ''}` : 'measured each monitoring pass'} />
            </div>
          ) : (
            <Empty>No measurements yet. They are recorded by each monitoring pass and every model call from now on.</Empty>
          )}
        </Card>
        <Card title="Important recommendations" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => go('Development')}>All →</button>}>
          {ov.topProposals.length ? (
            <ul className="space-y-1">
              {ov.topProposals.map((p) => (
                <li key={p.id}>
                  <button className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left hover:bg-white/5" onClick={() => open(p.id)}>
                    <span className="font-mono text-[10.5px] text-faint">{p.id}</span>
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink/90">{p.title}</span>
                    <OriginBadge o={p.origin} />
                    <StatusBadge s={p.status} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No open proposals. Run “Assess &amp; find weaknesses” to look for some.</Empty>
          )}
        </Card>
        <Card title="Recent successful improvements">
          {ov.recentImprovements.length ? ov.recentImprovements.map((r) => (
            <button key={r.id} className="flex w-full items-center gap-2 py-0.5 text-left text-[12.5px] hover:text-accent" onClick={() => open(r.id)}>
              <CheckCircle2 size={13} className="text-[#3ddc84]" /> {r.title} <span className="ml-auto text-[11px] text-faint">{day(r.at)}</span>
            </button>
          )) : <Empty>None verified yet. An improvement counts only after its success criteria are measured after deployment.</Empty>}
        </Card>
        <Card title="Human development" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => go('Human Development')}>Open →</button>}>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Active goals" value={ov.human.activeGoals} sub={`${ov.human.goals} in total`} />
            <Stat label="Skills" value={ov.human.skills} />
            <Stat label="Open insights" value={ov.human.openInsights} sub={ov.human.lastReview ? `review ${day(ov.human.lastReview)}` : 'no review yet'} />
          </div>
          {insights.data && insights.data.filter((i) => i.relevance === 'high').slice(0, 3).map((i) => (
            <div key={i.id} className="mt-2 text-[12px]">
              <span className="text-amber">●</span> {i.title}
            </div>
          ))}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Evolution (timeline)
function EvolutionTab({ open }: { open: (id: string) => void }) {
  const hist = useLive(() => call('sii.history', 'evolution'))
  const props = useLive(() => call('sii.proposals'))
  const disc = useLive(() => call('sii.discoveries'))
  const audit = useLive(() => call('sii.audit'))
  const active = (props.data ?? []).filter((p) => ['approved', 'experimenting', 'testing', 'ready_for_deployment', 'deployed'].includes(p.status))
  const stages: ProposalStatus[] = ['proposed', 'awaiting_approval', 'approved', 'experimenting', 'testing', 'ready_for_deployment', 'deployed', 'verified']
  return (
    <div className="grid gap-3 lg:grid-cols-[1.3fr_1fr]">
      <Card title="Evolution timeline">
        {hist.data?.length ? (
          <ol className="relative ml-2 border-l border-[rgba(var(--accent-rgb),0.25)]">
            {hist.data.slice(0, 80).map((h) => (
              <li key={h.id} className="mb-2 ml-3">
                <span className="absolute -left-[4.5px] mt-1.5 h-2 w-2 rounded-full bg-accent" />
                <div className="text-[11px] text-faint">{when(h.at)} · {h.kind.replace(/_/g, ' ')}</div>
                <button className="text-left text-[12.5px] text-ink/90 hover:text-accent" onClick={() => h.ref?.startsWith('IMP-') && open(h.ref)}>
                  {h.title}
                </button>
                {h.detail && <div className="text-[11.5px] text-muted">{h.detail.slice(0, 220)}</div>}
              </li>
            ))}
          </ol>
        ) : (
          <Empty>Nothing has happened yet. The timeline records every opportunity, approval, experiment, deployment and rollback.</Empty>
        )}
      </Card>
      <div className="space-y-3">
        <Card title="Improvement progress">
          {props.data?.length ? (
            <div className="space-y-1">
              {stages.map((st) => {
                const n = props.data!.filter((p) => p.status === st).length
                return (
                  <div key={st} className="flex items-center gap-2 text-[12px]">
                    <span className="w-36 text-muted">{STATUS_LABEL[st]}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                      <div className="h-full bg-accent" style={{ width: `${(n / props.data!.length) * 100}%` }} />
                    </div>
                    <span className="w-6 text-right font-mono text-[11px]">{n}</span>
                  </div>
                )
              })}
            </div>
          ) : <Empty>No proposals yet.</Empty>}
        </Card>
        <Card title="Active development initiatives">
          {active.length ? active.map((p) => (
            <button key={p.id} className="flex w-full items-center gap-2 py-0.5 text-left text-[12.5px] hover:text-accent" onClick={() => open(p.id)}>
              <span className="font-mono text-[10.5px] text-faint">{p.id}</span> <span className="min-w-0 flex-1 truncate">{p.title}</span> <StatusBadge s={p.status} />
            </button>
          )) : <Empty>None in progress.</Empty>}
        </Card>
        <Card title="Recent discoveries">
          {disc.data?.length ? disc.data.slice(0, 4).map((d) => (
            <div key={d.id} className="py-0.5 text-[12.5px]">
              {d.title} <span className="text-[11px] text-faint">· {d.recommendation} · {day(d.at)}</span>
            </div>
          )) : <Empty>No research yet.</Empty>}
        </Card>
        <Card title="Autonomous activity">
          {audit.data?.filter((x) => x.actor !== 'user').length ? (
            <ul className="space-y-0.5 text-[11.5px]">
              {audit.data.filter((x) => x.actor !== 'user').slice(0, 14).map((x) => (
                <li key={x.id} className="flex gap-2">
                  <span className="w-24 shrink-0 text-faint">{when(x.at)}</span>
                  <span className={x.allowed ? 'text-ink/85' : 'text-amber'}>{x.allowed ? '' : 'Blocked: '}{x.action} (L{x.level}) {x.target ?? ''}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>JARVIS has not acted on its own yet.</Empty>}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Diagnostics
const CHARTS: { key: string; label: string; fmt: (v: number) => string }[] = [
  { key: 'llm.latency_p50', label: 'Model latency (median)', fmt: (v) => secs(v) },
  { key: 'llm.error_rate', label: 'Model error rate', fmt: (v) => pct(v) },
  { key: 'system.cpu', label: 'Mac CPU', fmt: (v) => `${Math.round(v)}%` },
  { key: 'system.mem', label: 'Mac memory', fmt: (v) => `${Math.round(v)}%` },
  { key: 'app.cpu', label: 'JARVIS CPU', fmt: (v) => `${v.toFixed(1)}%` },
  { key: 'app.mem', label: 'JARVIS memory', fmt: (v) => `${Math.round(v)} MB` },
  { key: 'brain.error_rate', label: 'Failed turns', fmt: (v) => pct(v) },
  { key: 'tools.error_rate', label: 'Tool failures', fmt: (v) => pct(v) },
  { key: 'jobs.success_rate', label: 'Background job success', fmt: (v) => pct(v) },
  { key: 'memory.recall_ms_p95', label: 'Memory recall time (p95)', fmt: (v) => secs(v) },
  { key: 'llm.tokens', label: 'Tokens per monitoring window', fmt: (v) => Math.round(v).toLocaleString() },
  { key: 'memory.corrections', label: 'Memory corrections', fmt: (v) => String(Math.round(v)) }
]
function DiagnosticsTab() {
  const [days, setDays] = useState(7)
  const m = useLive(() => call('sii.metrics', CHARTS.map((c) => c.key), days), [days])
  const llm = useLive(() => call('sii.llm', days), [days])
  const br = useLive(() => call('branches.list'), [], ['branches', 'evolution'])
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <span className="text-[11.5px] text-muted">Range</span>
        {[1, 7, 30, 90].map((d) => (
          <button key={d} className={`rounded-sm px-2 py-0.5 text-[11.5px] ${days === d ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setDays(d)} aria-pressed={days === d}>
            {d === 1 ? '24 h' : `${d} days`}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-faint">Real telemetry only: values appear after monitoring passes and model calls.</span>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        {CHARTS.map((c) => {
          const s = m.data?.find((x) => x.key === c.key)
          const pts = (s?.points ?? []).map((p) => ({ x: Date.parse(p.at), y: p.value }))
          return (
            <Card key={c.key} title={c.label} testid={`chart-${c.key}`}>
              {pts.length >= 2 ? <LineChart title={c.label} series={[{ id: c.key, label: c.label, color: '#3fe6ff', points: pts }]} height={150} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric', hour: days <= 1 ? '2-digit' : undefined })} formatY={c.fmt} zeroBase={c.key.includes('rate')} /> : <Empty>{pts.length === 1 ? `One measurement so far: ${c.fmt(pts[0].y)}` : 'No measurements in this range yet.'}</Empty>}
            </Card>
          )
        })}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="API usage by model">
          {llm.data?.byModel.length ? (
            <table className="w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint">
                <tr><th className="font-normal">Model</th><th className="text-right font-normal">Calls</th><th className="text-right font-normal">Failed</th><th className="text-right font-normal">Median</th><th className="text-right font-normal">Tokens in/out</th></tr>
              </thead>
              <tbody>
                {llm.data.byModel.map((r) => (
                  <tr key={r.model} className="border-t border-white/5"><td className="py-1">{r.model}</td><td className="text-right">{r.calls}</td><td className="text-right">{r.errors}</td><td className="text-right">{secs(r.p50)}</td><td className="text-right">{r.input ? `${r.input.toLocaleString()} / ${r.output.toLocaleString()}` : 'not reported'}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>No model calls measured in this range.</Empty>}
          {llm.data && llm.data.topErrors.length > 0 && (
            <div className="mt-2 text-[11.5px]">
              <div className="text-faint">Most common errors</div>
              {llm.data.topErrors.map((e) => <div key={e.error} className="text-amber">{e.count}× {e.error}</div>)}
            </div>
          )}
        </Card>
        <Card title="Module health (live)">
          {br.data ? (
            <ul className="grid grid-cols-1 gap-1 text-[12px] sm:grid-cols-2">
              {br.data.map((b) => (
                <li key={b.id} className="flex items-center gap-2" title={b.activity}>
                  <span className={`h-2 w-2 rounded-full ${b.state === 'online' ? 'bg-[#3ddc84]' : b.state === 'offline' || b.state === 'attention' ? 'bg-crimson' : b.state === 'degraded' || b.state === 'processing' ? 'bg-amber' : 'bg-white/30'}`} />
                  <span className="min-w-0 flex-1 truncate">{b.name}</span>
                  <span className="text-[10.5px] text-faint">{b.state}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>Reading module health…</Empty>}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Capabilities (tree)
const TREE: { group: string; ids: BranchId[] }[] = [
  { group: 'Core', ids: ['brain', 'memory', 'voice', 'spatial'] },
  { group: 'Intelligence', ids: ['intelligence', 'finance', 'strategy', 'science', 'engineering', 'performance', 'evolution'] },
  { group: 'Knowledge & media', ids: ['documents', 'archive', 'learn', 'studio'] },
  { group: 'Action', ids: ['automation', 'integrations'] }
]
function CapabilitiesTab({ open }: { open: (id: string) => void }) {
  const caps = useLive(() => call('sii.capabilities'))
  const [sel, setSel] = useState<BranchId>('brain')
  const [act, busy] = useAct()
  const byId = useMemo(() => new Map((caps.data ?? []).map((c) => [c.id, c])), [caps.data])
  const c = byId.get(sel)
  return (
    <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
      <Card title="Capability tree" right={<Btn small busy={busy === 'a'} onClick={() => void act('a', () => call('sii.assess'), 'Capabilities assessed from measurements.').then(caps.reload)} testid="sii-assess">Assess now</Btn>}>
        <div className="space-y-2" role="tree">
          <div className="flex items-center gap-2 text-[12px] text-ink"><span className="h-2 w-2 rotate-45 bg-accent" /> J.A.R.V.I.S.</div>
          {TREE.map((g) => (
            <div key={g.group} className="ml-2 border-l border-white/10 pl-3" role="group" aria-label={g.group}>
              <div className="mb-0.5 font-display text-[9px] tracking-[0.2em] text-faint uppercase">{g.group}</div>
              {g.ids.map((id) => {
                const x = byId.get(id)
                const score = x?.assessment?.score ?? null
                return (
                  <button key={id} role="treeitem" aria-selected={sel === id} onClick={() => setSel(id)} className={`flex w-full items-center gap-2 rounded-sm px-1.5 py-0.5 text-left text-[12.5px] ${sel === id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
                    <span className="min-w-0 flex-1 truncate">{BRANCHES[id].name}</span>
                    <span className="font-mono text-[10.5px] text-faint">{score === null ? (x?.assessment ? 'n/e' : '—') : Math.round(score)}</span>
                  </button>
                )
              })}
            </div>
          ))}
          <div className="text-[10.5px] text-faint">Score 0–100 from measured criteria; “n/e” = not enough evidence to score.</div>
        </div>
      </Card>
      {c ? <CapabilityDetail c={c} open={open} /> : <Empty>{caps.data ? 'Not in the registry yet — run an assessment.' : 'Loading…'}</Empty>}
    </div>
  )
}
function CapabilityDetail({ c, open }: { c: Capability; open: (id: string) => void }) {
  const hist = useLive(() => call('sii.capabilityHistory', c.id as BranchId), [c.id])
  const pts = (hist.data ?? []).filter((h) => h.score !== null).map((h) => ({ x: Date.parse(h.at), y: h.score as number }))
  return (
    <div className="space-y-3" data-testid="capability-detail">
      <Card title={c.name} right={<span className="text-[11px] text-faint">{c.lastAssessedAt ? `assessed ${when(c.lastAssessedAt)}` : 'never assessed'}</span>}>
        <p className="text-[12.5px] text-muted">{c.description}</p>
        <div className="mt-2 grid gap-3 md:grid-cols-3">
          <div><div className="text-[10.5px] text-faint uppercase">Functionality</div>{c.functionality.map((f) => <div key={f} className="text-[12px]">• {f}</div>)}</div>
          <div><div className="text-[10.5px] text-faint uppercase">Dependencies</div>{c.dependencies.length ? c.dependencies.map((f) => <div key={f} className="text-[12px]">• {f}</div>) : <div className="text-[12px] text-faint">None</div>}</div>
          <div><div className="text-[10.5px] text-faint uppercase">Known limitations</div>{c.limitations.length ? c.limitations.map((f) => <div key={f} className="text-[12px] text-amber">• {f}</div>) : <div className="text-[12px] text-faint">None found at the last assessment</div>}</div>
        </div>
      </Card>
      <Card title="Assessment (explicit criteria)">
        {c.assessment ? (
          <>
            <div className="mb-2 text-[13px]">Score: <b className="font-display text-[16px] text-ink">{c.assessment.score === null ? 'not enough evidence' : Math.round(c.assessment.score)}</b> <span className="text-[11.5px] text-muted">— {c.assessment.note}</span></div>
            <table className="w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint"><tr><th className="font-normal">Criterion</th><th className="font-normal">Weight</th><th className="font-normal">Score</th><th className="font-normal">Evidence</th></tr></thead>
              <tbody>
                {c.assessment.criteria.map((x) => (
                  <tr key={x.id} className="border-t border-white/5 align-top"><td className="py-1 pr-2">{x.label}</td><td className="pr-2">{Math.round(x.weight * 100)}%</td><td className="pr-2">{x.score === null ? <span className="text-faint">—</span> : pct(x.score)}</td><td className="text-muted">{x.evidence}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        ) : <Empty>Not assessed yet.</Empty>}
      </Card>
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="Benchmarks">
          {c.benchmarks.length ? c.benchmarks.map((b) => <div key={b.key} className="text-[12.5px]">{b.label}: <b>{b.unit === 'ratio' ? pct(b.value) : `${b.value} ${b.unit}`}</b> <span className="text-[11px] text-faint">({day(b.at)})</span></div>) : <Empty>No benchmark for this capability.</Empty>}
        </Card>
        <Card title="Score history">
          {pts.length >= 2 ? <LineChart title={`${c.name} score`} series={[{ id: 's', label: 'Score', color: '#3fe6ff', points: pts }]} height={130} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => String(Math.round(y))} zeroBase /> : <Empty>Needs two scored assessments.</Empty>}
        </Card>
      </div>
      <Card title="Proposed improvements and history">
        {c.proposals.length ? c.proposals.map((p) => (
          <button key={p.id} className="flex w-full items-center gap-2 py-0.5 text-left text-[12.5px] hover:text-accent" onClick={() => open(p.id)}>
            <span className="font-mono text-[10.5px] text-faint">{p.id}</span><span className="min-w-0 flex-1 truncate">{p.title}</span><StatusBadge s={p.status} />
          </button>
        )) : <Empty>No proposals for this capability.</Empty>}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- Research
function ResearchTab({ open, settings }: { open: (id: string) => void; settings: SiiSettings | null }) {
  const d = useLive(() => call('sii.discoveries'))
  const [act, busy] = useAct()
  const [topic, setTopic] = useState('')
  const [show, setShow] = useState<'new' | 'all'>('new')
  const list = (d.data ?? []).filter((x) => show === 'all' || x.status === 'new')
  return (
    <div className="space-y-3">
      <Card title="Technology discovery" right={<span className="text-[11px] text-faint">Sources are search results; evaluations are AI-generated.</span>}>
        <div className="flex flex-wrap items-center gap-1.5">
          <input className="hud-input min-w-0 flex-1" placeholder={settings ? `Topic (default: ${settings.researchTopics.slice(0, 2).join('; ')}…)` : 'Topic'} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Research topic" />
          <Btn primary busy={busy === 'r'} onClick={() => void act('r', async () => {
            const n = await call('sii.research', topic.trim() ? [topic.trim()] : undefined)
            return n
          }, 'Research finished.').then(d.reload)} testid="sii-research">
            <Search size={12} /> Research
          </Btn>
          <div className="ml-2 flex gap-1 text-[11.5px]">
            {(['new', 'all'] as const).map((s) => <button key={s} className={show === s ? 'text-accent' : 'text-muted hover:text-ink'} onClick={() => setShow(s)}>{s === 'new' ? 'New' : 'All'}</button>)}
          </div>
        </div>
      </Card>
      {list.length ? list.map((x) => (
        <Card key={x.id} title={x.title} right={<><OriginBadge o="ai" /><span className={`text-[11px] ${x.recommendation === 'trial' ? 'text-[#3ddc84]' : x.recommendation === 'ignore' ? 'text-faint' : 'text-amber'}`}>{x.recommendation === 'trial' ? 'Worth a trial' : x.recommendation === 'watch' ? 'Watch' : 'Not useful now'}</span></>}>
          <p className="text-[12.5px] text-ink/90">{x.summary}</p>
          <dl className="mt-2 grid gap-x-3 gap-y-1 text-[12px] md:grid-cols-2">
            {([['What it does', x.evaluation.what], ['Versus JARVIS today', x.evaluation.comparison], ['Advantages', x.evaluation.advantages], ['Limitations', x.evaluation.limitations], ['Cost', x.evaluation.cost], ['Security', x.evaluation.security], ['Integration complexity', x.evaluation.complexity], ['Measurable value', x.evaluation.value]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-[10.5px] text-faint uppercase">{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <div className="mt-2 text-[11.5px]">
            <span className="text-faint">Sources: </span>
            {x.sources.map((s, i) => (
              <button key={i} className="mr-2 inline-flex items-center gap-1 text-accent hover:underline" onClick={() => void call('app.openExternal', s.url)}>
                <ExternalLink size={10} /> {s.title.slice(0, 60)}{s.published ? ` (${s.published.slice(0, 10)})` : ''}
              </button>
            ))}
            <span className="text-faint">· found {day(x.at)} · topic “{x.topic}”</span>
          </div>
          <div className="mt-2 flex gap-1.5">
            {x.status !== 'proposed' && <Btn small onClick={() => void act(`p${x.id}`, async () => open((await call('sii.proposeFromDiscovery', x.id)).id))}>Create proposal</Btn>}
            {x.status === 'new' && <Btn small onClick={() => void act(`d${x.id}`, () => call('sii.discoveryStatus', x.id, 'dismissed')).then(d.reload)}>Dismiss</Btn>}
          </div>
        </Card>
      )) : <Empty>{d.data ? 'No discoveries. Research runs on its schedule (Settings) or when you start it; it needs a Tavily key and an AI provider.' : 'Loading…'}</Empty>}
    </div>
  )
}

// ---------------------------------------------------------------- Experiments
function ExperimentsTab({ open }: { open: (id: string) => void }) {
  const ex = useLive(() => call('sii.experiments'))
  const props = useLive(() => call('sii.proposals'))
  const title = (id: string) => props.data?.find((p) => p.id === id)?.title ?? id
  return (
    <div className="space-y-3">
      <div className="text-[12px] text-muted">Experiments never change production: model benchmarks call a candidate model without touching your settings; code changes are built and tested on JARVIS’s own branch. A passing experiment still needs your approval to deploy.</div>
      {ex.data?.length ? ex.data.map((e) => (
        <Card key={e.id} title={`Experiment #${e.id} · ${e.kind.replace('-', ' ')}`} right={<span className={`text-[11px] ${e.status === 'passed' ? 'text-[#3ddc84]' : e.status === 'failed' ? 'text-crimson' : 'text-amber'}`}>{e.status}</span>} testid={`experiment-${e.id}`}>
          <button className="text-[12.5px] text-accent hover:underline" onClick={() => open(e.proposalId)}>{e.proposalId}: {title(e.proposalId)}</button>
          <div className="text-[11px] text-faint">Started {when(e.startedAt)} · finished {when(e.finishedAt)}{e.kind === 'model-benchmark' ? ` · ${String(e.config.baselineModel)} vs ${String(e.config.candidateModel)}` : ''}{e.engTaskId ? ` · Engineering task #${e.engTaskId}` : ''}</div>
          {e.evaluation && (
            <table className="mt-2 w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint"><tr><th className="font-normal">Success criterion</th><th className="text-right font-normal">Baseline</th><th className="text-right font-normal">Candidate</th><th className="text-right font-normal">Result</th></tr></thead>
              <tbody>
                {e.evaluation.results.map((r, i) => (
                  <tr key={i} className="border-t border-white/5"><td className="py-1">{r.criterion.describe}</td><td className="text-right">{fmtVal(r.criterion.metric, r.baseline)}</td><td className="text-right">{fmtVal(r.criterion.metric, r.value)}</td><td className={`text-right ${r.met ? 'text-[#3ddc84]' : r.met === false ? 'text-crimson' : 'text-faint'}`}>{r.met === null ? 'not measured' : r.met ? 'met' : 'not met'}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {e.kind === 'model-benchmark' && e.results.some((r) => r.metric.startsWith('task:')) && (
            <details className="mt-1.5 text-[11.5px]">
              <summary className="cursor-pointer text-muted">Per-task results ({e.results.filter((r) => r.metric.startsWith('task:')).length})</summary>
              {e.results.filter((r) => r.metric.startsWith('task:')).map((r, i) => (
                <div key={i} className={r.value ? 'text-ink/80' : 'text-crimson'}>{r.arm} · {r.metric.slice(5)} · {r.value ? 'pass' : 'fail'} · {String(r.detail?.ms)} ms · “{String(r.detail?.output ?? '').slice(0, 60)}”</div>
              ))}
            </details>
          )}
          {e.error && <div className="mt-1 text-[12px] text-crimson"><AlertTriangle size={12} className="mr-1 inline" />{e.error}</div>}
        </Card>
      )) : <Empty>No experiments yet. Approve a proposal in Development, then start its experiment.</Empty>}
    </div>
  )
}
function fmtVal(metric: string, v: number | null): string {
  if (v === null) return '—'
  if (metric.includes('latency') || metric.endsWith('_ms')) return secs(v)
  if (metric.includes('rate') || metric.includes('recall_at') || metric.includes('availability') || metric.includes('reliability')) return pct(v)
  return String(Math.round(v * 1000) / 1000)
}

// ---------------------------------------------------------------- Development (proposals, approvals, deployment)
function DevelopmentTab({ focus, setFocus }: { focus: string | null; setFocus: (id: string | null) => void }) {
  const [filter, setFilter] = useState<'active' | 'all' | ProposalStatus>('active')
  const props = useLive(() => call('sii.proposals'))
  const approvals = useLive(() => call('sii.approvals', 'pending'))
  const dev = useLive(() => call('sii.devTasks'))
  const [act, busy] = useAct()
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)
  const list = (props.data ?? []).filter((p) => (filter === 'all' ? true : filter === 'active' ? !['rejected', 'archived', 'verified', 'rolled_back'].includes(p.status) : p.status === filter))
  return (
    <div className="space-y-3">
      <Card title={`Pending approvals (${approvals.data?.length ?? 0})`} testid="sii-approvals">
        {approvals.data?.length ? approvals.data.map((a) => (
          <div key={a.id} className="mb-2 rounded-sm border border-amber/25 bg-amber/[0.04] p-2.5" data-testid={`approval-${a.id}`}>
            <div className="flex items-center gap-2"><LevelBadge l={a.level} /><span className="text-[12.5px] text-ink">{a.title}</span><span className="ml-auto text-[11px] text-faint">{when(a.requestedAt)}</span></div>
            <div className="mt-1 text-[12px] text-muted">{a.risk}</div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Approval note" />
              <Btn small primary busy={busy === `ok${a.id}`} onClick={() => void act(`ok${a.id}`, () => call('sii.decide', a.id, 'approve', note || null), 'Approved.').then(() => (setNote(''), approvals.reload(), props.reload()))}>Approve</Btn>
              <Btn small danger busy={busy === `no${a.id}`} onClick={() => void act(`no${a.id}`, () => call('sii.decide', a.id, 'reject', note || null), 'Rejected.').then(() => (setNote(''), approvals.reload(), props.reload()))}>Reject</Btn>
            </div>
          </div>
        )) : <Empty>Nothing waiting for you. Level 2 and 3 actions always stop here first.</Empty>}
      </Card>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card title="Improvement proposals" right={<Btn small onClick={() => setCreating((c) => !c)}>{creating ? 'Close' : 'New proposal'}</Btn>}>
          {creating && <NewProposal done={(id) => (setCreating(false), props.reload(), setFocus(id))} />}
          <div className="mb-2 flex flex-wrap gap-1 text-[11px]">
            {(['active', 'all', ...PROPOSAL_STATUSES] as const).map((s) => (
              <button key={s} className={`rounded-sm px-1.5 py-0.5 ${filter === s ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setFilter(s)}>{s === 'active' ? 'Active' : s === 'all' ? 'All' : STATUS_LABEL[s]}</button>
            ))}
          </div>
          {list.length ? list.map((p) => (
            <button key={p.id} onClick={() => setFocus(p.id)} className={`mb-1 flex w-full items-center gap-2 rounded-sm border px-2 py-1.5 text-left ${focus === p.id ? 'border-[rgba(var(--accent-rgb),0.45)] bg-accent-soft' : 'border-white/[0.06] hover:border-white/15'}`} data-testid={`proposal-${p.id}`}>
              <span className="font-mono text-[10.5px] text-faint">{p.id}</span>
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{p.title}</span>
              <OriginBadge o={p.origin} />
              <StatusBadge s={p.status} />
            </button>
          )) : <Empty>No proposals in this view.</Empty>}
        </Card>
        {focus ? <ProposalDetail id={focus} onChanged={() => (props.reload(), approvals.reload(), dev.reload())} /> : <Empty>Select a proposal to see its evidence, criteria, approvals, experiments and deployment.</Empty>}
      </div>
      <Card title="Development tasks and rollbacks">
        {dev.data?.length ? (
          <table className="w-full text-[12px]">
            <thead className="text-left text-[10.5px] text-faint"><tr><th className="font-normal">When</th><th className="font-normal">Proposal</th><th className="font-normal">Kind</th><th className="font-normal">Status</th><th className="font-normal">Detail</th></tr></thead>
            <tbody>{dev.data.map((t) => <tr key={t.id} className="border-t border-white/5"><td className="py-1 pr-2 text-faint">{when(t.createdAt)}</td><td className="pr-2">{t.proposalId}</td><td className="pr-2">{t.kind}</td><td className="pr-2">{t.status}</td><td className="text-muted">{t.detail}</td></tr>)}</tbody>
          </table>
        ) : <Empty>No development, deployment or rollback tasks yet.</Empty>}
      </Card>
    </div>
  )
}

function NewProposal({ done }: { done: (id: string) => void }) {
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [kind, setKind] = useState<ProposalKind>('investigate')
  const [level, setLevel] = useState<Level>(0)
  const [act, busy] = useAct()
  return (
    <div className="mb-3 space-y-1.5 rounded-sm border border-white/10 p-2.5" data-testid="new-proposal">
      <input className="hud-input w-full" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Proposal title" />
      <textarea className="hud-input min-h-16 w-full" placeholder="What should change, and why?" value={desc} onChange={(e) => setDesc(e.target.value)} aria-label="Proposal description" />
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        <select className="hud-input !w-auto" value={kind} onChange={(e) => setKind(e.target.value as ProposalKind)} aria-label="Kind">
          <option value="investigate">Investigate</option><option value="code">Code change</option><option value="model">Model change</option><option value="config">Configuration</option><option value="research">Research</option>
        </select>
        <select className="hud-input !w-auto" value={level} onChange={(e) => setLevel(Number(e.target.value) as Level)} aria-label="Risk level">
          {([0, 1, 2, 3] as Level[]).map((l) => <option key={l} value={l}>L{l} · {LEVEL_LABEL[l]}</option>)}
        </select>
        <Btn primary busy={busy === 'c'} disabled={title.trim().length < 3 || desc.trim().length < 3} onClick={() => void act('c', async () => done((await call('sii.propose', { title: title.trim(), description: desc.trim(), kind, level })).id), 'Proposal created.')}>Create</Btn>
      </div>
    </div>
  )
}

function ProposalDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useLive(() => call('sii.trace', id), [id])
  const models = useLive(() => call('sii.models'))
  const [act, busy] = useAct()
  const [cand, setCand] = useState('')
  const p = t.data?.proposal
  if (!p) return <Empty>{t.error ?? 'Loading…'}</Empty>
  const go = (key: string, f: () => Promise<unknown>, ok: string) => void act(key, f, ok).then(() => (t.reload(), onChanged()))
  return (
    <Card title={`${p.id} · ${p.title}`} right={<><OriginBadge o={p.origin} /><LevelBadge l={p.level} /><StatusBadge s={p.status} /></>} testid="proposal-detail">
      <p className="text-[12.5px] whitespace-pre-wrap text-ink/90">{p.description}</p>
      <dl className="mt-2 grid grid-cols-[120px_1fr] gap-x-2 gap-y-1 text-[12px]">
        <dt className="text-faint">Problem</dt><dd>{p.problem}</dd>
        <dt className="text-faint">Expected benefit</dt><dd>{p.benefit || '—'}</dd>
        <dt className="text-faint">Complexity / cost</dt><dd>{p.complexity} · {p.cost || '—'}</dd>
        <dt className="text-faint">Permissions</dt><dd>{p.permissions.join(' · ') || LEVEL_LABEL[p.level]}</dd>
        <dt className="text-faint">Dependencies</dt><dd>{p.dependencies.join(' · ') || 'None'}</dd>
        <dt className="text-faint">Created</dt><dd>{when(p.createdAt)} · priority {p.priority}</dd>
        {p.deployment && (<><dt className="text-faint">Deployment</dt><dd>{p.deployment.what} ({when(p.deployment.at)})</dd></>)}
      </dl>
      <Section title="Supporting evidence">
        {p.evidence.length ? p.evidence.map((e, i) => <div key={i} className="text-[12px]"><span className={e.measured ? 'text-[#3ddc84]' : 'text-[#b49cff]'}>{e.measured ? '▲ measured' : '◆ claim'}</span> {e.summary} <span className="text-faint">({e.ref}{e.at ? ` · ${day(e.at)}` : ''})</span></div>) : <div className="text-[12px] text-faint">None</div>}
      </Section>
      <Section title="Success criteria">
        {p.successCriteria.length ? p.successCriteria.map((c: Criterion, i) => <div key={i} className="text-[12px]">• {c.describe} <span className="text-faint">({c.metric} {c.op} {c.relative ? `${c.target}× baseline` : c.target})</span></div>) : <div className="text-[12px] text-faint">{p.kind === 'research' ? 'Research only: adopting it would be a separate, measurable proposal.' : 'None defined.'}</div>}
      </Section>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {p.status === 'proposed' && <Btn primary busy={busy === 's'} onClick={() => go('s', () => call('sii.submit', p.id), 'Sent for your approval.')} testid="submit-proposal">Request approval</Btn>}
        {(p.status === 'approved' || p.status === 'failed') && p.kind === 'model' && (
          <>
            <select className="hud-input !w-auto text-[12px]" value={cand} onChange={(e) => setCand(e.target.value)} aria-label="Candidate model">
              <option value="">Candidate model…</option>
              {(models.data?.models ?? []).filter((m) => m !== models.data?.current.model).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <Btn primary disabled={!cand} busy={busy === 'e'} onClick={() => go('e', () => call('sii.startExperiment', p.id, { candidateModel: cand }), 'Experiment started (background).')}><FlaskConical size={12} /> Run benchmark</Btn>
          </>
        )}
        {(p.status === 'approved' || p.status === 'failed') && p.kind !== 'model' && p.kind !== 'research' && <Btn primary busy={busy === 'e'} onClick={() => go('e', () => call('sii.startExperiment', p.id), 'Experiment started (background).')} testid="start-experiment"><FlaskConical size={12} /> {p.kind === 'code' ? 'Develop in isolation' : 'Run check'}</Btn>}
        {p.status === 'ready_for_deployment' && <Btn primary busy={busy === 'd'} onClick={() => go('d', () => call('sii.deploy', p.id), 'Deployed.')} testid="deploy">Deploy</Btn>}
        {p.status === 'deployed' && <Btn busy={busy === 'v'} onClick={() => go('v', () => call('sii.verify', p.id), 'Verification recorded.')} testid="verify">Verify now</Btn>}
        {(['deployed', 'verified', 'failed', 'ready_for_deployment'] as ProposalStatus[]).includes(p.status) && (p.deployment || p.kind === 'code') && <Btn danger busy={busy === 'rb'} onClick={() => go('rb', () => call('sii.requestRollback', p.id), 'Rollback requested.')}>Roll back</Btn>}
        {(['identified', 'under_analysis', 'proposed', 'awaiting_approval'] as ProposalStatus[]).includes(p.status) && <Btn danger busy={busy === 'r'} onClick={() => go('r', () => call('sii.reject', p.id, ''), 'Rejected.')}>Reject</Btn>}
        {(['rejected', 'failed', 'rolled_back'] as ProposalStatus[]).includes(p.status) && <Btn busy={busy === 'o'} onClick={() => go('o', () => call('sii.reopen', p.id), 'Reopened.')}>Reopen</Btn>}
        {!['archived', 'experimenting', 'testing', 'deployed', 'awaiting_approval'].includes(p.status) && <Btn busy={busy === 'a'} onClick={() => go('a', () => call('sii.archive', p.id), 'Archived.')}>Archive</Btn>}
      </div>
      {t.data!.experiments.length > 0 && (
        <Section title="Experiments">
          {t.data!.experiments.map((e) => <div key={e.id} className="text-[12px]">#{e.id} {e.kind} — <span className={e.status === 'passed' ? 'text-[#3ddc84]' : e.status === 'failed' ? 'text-crimson' : 'text-amber'}>{e.status}</span>{e.evaluation ? ` · ${e.evaluation.results.filter((r) => r.met).length}/${e.evaluation.results.length} criteria met` : ''}{e.error ? ` · ${e.error}` : ''}</div>)}
        </Section>
      )}
      <Section title="Approval history">
        {t.data!.approvals.length ? t.data!.approvals.map((a) => <div key={a.id} className="text-[12px]">{when(a.requestedAt)} · {a.title} — <span className={a.status === 'approved' ? 'text-[#3ddc84]' : a.status === 'rejected' ? 'text-crimson' : 'text-amber'}>{a.status}</span>{a.decidedAt ? ` (${when(a.decidedAt)})` : ''}{a.note ? ` · “${a.note}”` : ''}</div>) : <div className="text-[12px] text-faint">None yet</div>}
      </Section>
      <Section title="Trace">
        {t.data!.history.map((h) => <div key={h.id} className="text-[11.5px]"><span className="text-faint">{when(h.at)}</span> {h.title}{h.detail ? <span className="text-muted"> — {h.detail.slice(0, 160)}</span> : null}</div>)}
      </Section>
    </Card>
  )
}
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mt-2.5">
    <div className="mb-0.5 font-display text-[9px] tracking-[0.2em] text-accent/80 uppercase">{title}</div>
    {children}
  </div>
)

// ---------------------------------------------------------------- History
function HistoryTab({ open }: { open: (id: string) => void }) {
  const [domain, setDomain] = useState<'all' | 'evolution' | 'human'>('all')
  const [kind, setKind] = useState('all')
  const [audit, setAudit] = useState(false)
  const h = useLive(() => call('sii.history', domain === 'all' ? undefined : domain), [domain])
  const a = useLive(() => call('sii.audit'))
  const kinds = [...new Set((h.data ?? []).map((x) => x.kind))]
  const list = (h.data ?? []).filter((x) => kind === 'all' || x.kind === kind)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        {(['all', 'evolution', 'human'] as const).map((d) => <button key={d} className={`rounded-sm px-2 py-0.5 ${domain === d ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setDomain(d)}>{d === 'all' ? 'Everything' : d === 'evolution' ? 'JARVIS evolution' : 'Personal development'}</button>)}
        <select className="hud-input !w-auto !py-0.5 text-[12px]" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Event type">
          <option value="all">All events</option>
          {kinds.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
        </select>
        <label className="ml-auto flex items-center gap-1.5 text-muted"><input type="checkbox" checked={audit} onChange={(e) => setAudit(e.target.checked)} /> Governance audit log</label>
      </div>
      {audit ? (
        <Card title="Governance audit log (append-only)">
          {a.data?.length ? (
            <table className="w-full text-[12px]">
              <thead className="text-left text-[10.5px] text-faint"><tr><th className="font-normal">When</th><th className="font-normal">Actor</th><th className="font-normal">Action</th><th className="font-normal">Level</th><th className="font-normal">Allowed</th><th className="font-normal">Detail</th></tr></thead>
              <tbody>{a.data.map((x) => <tr key={x.id} className="border-t border-white/5 align-top"><td className="py-1 pr-2 text-faint">{when(x.at)}</td><td className="pr-2">{x.actor}</td><td className="pr-2">{x.action}</td><td className="pr-2">L{x.level}</td><td className={`pr-2 ${x.allowed ? '' : 'text-amber'}`}>{x.allowed ? 'yes' : 'blocked'}</td><td className="text-muted">{x.target ? `${x.target} · ` : ''}{x.detail}</td></tr>)}</tbody>
            </table>
          ) : <Empty>No governed actions yet.</Empty>}
        </Card>
      ) : (
        <Card title="Chronological record">
          {list.length ? list.map((x) => (
            <div key={x.id} className="flex gap-3 border-t border-white/5 py-1 text-[12px] first:border-t-0">
              <span className="w-28 shrink-0 text-faint">{when(x.at)}</span>
              <span className={`w-20 shrink-0 text-[10.5px] uppercase ${x.domain === 'human' ? 'text-[#b49cff]' : 'text-accent/80'}`}>{x.kind.replace(/_/g, ' ')}</span>
              <button className="min-w-0 flex-1 text-left hover:text-accent" onClick={() => x.ref?.startsWith('IMP-') && open(x.ref)}>{x.title}{x.detail ? <span className="text-muted"> — {x.detail.slice(0, 200)}</span> : null}</button>
            </div>
          )) : <Empty>Nothing recorded yet.</Empty>}
        </Card>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Settings
function SettingsTab({ s }: { s: SiiSettings }) {
  const [act, busy] = useAct()
  const repos = useLive(() => call('sii.repoProjects'))
  const llm = useLive(() => call('sii.llm', 30))
  const [topics, setTopics] = useState(s.researchTopics.join('\n'))
  const save = (patch: Partial<SiiSettings>, key = 'save') => void act(key, () => call('sii.updateSettings', patch), 'Saved.')
  const g = s.governance
  const Toggle = ({ label, on, onChange, hint, testid }: { label: string; on: boolean; onChange: (v: boolean) => void; hint: string; testid?: string }) => (
    <label className="flex items-start gap-2 py-1 text-[12.5px]"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="mt-0.5" data-testid={testid} /><span><span className="text-ink">{label}</span><span className="block text-[11.5px] text-muted">{hint}</span></span></label>
  )
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Card title="Autonomy and governance" right={g.paused ? <Btn primary busy={busy === 'pause'} onClick={() => save({ governance: { ...g, paused: false } }, 'pause')} testid="sii-resume"><PlayCircle size={12} /> Resume</Btn> : <Btn danger busy={busy === 'pause'} onClick={() => save({ governance: { ...g, paused: true } }, 'pause')} testid="sii-pause"><PauseCircle size={12} /> Emergency pause</Btn>}>
        <Toggle label="Self-Improvement Intelligence" on={g.enabled} onChange={(v) => save({ governance: { ...g, enabled: v } })} hint="Off stops all monitoring, analysis and research." testid="sii-enabled" />
        <Toggle label="Autonomous operations" on={g.autonomous} onChange={(v) => save({ governance: { ...g, autonomous: v } })} hint="Scheduled analysis, research and reports. Off: only passive monitoring continues; you can still start anything yourself." />
        <Toggle label="Level 1 on its own" on={g.level1Autonomous} onChange={(v) => save({ governance: { ...g, level1Autonomous: v } })} hint="Isolated experiments, tests and diagnostics may start without you." />
        <div className="mt-1.5 rounded-sm border border-white/[0.06] p-2 text-[11.5px] text-muted">
          <ShieldCheck size={12} className="mr-1 inline text-accent" />
          Level 2 (code, dependencies, schema, external configuration) and Level 3 (security, permissions, destructive, authentication, core architecture) <b className="text-ink">always</b> need your explicit approval — Level 3 twice. This is enforced in JARVIS’s main process and cannot be turned off, and JARVIS cannot change these settings itself.
        </div>
      </Card>
      <Card title="Schedules and notifications">
        <label className="flex items-center gap-2 py-1 text-[12.5px]">Monitoring every <input type="number" min={5} max={720} defaultValue={s.monitorEveryMin} className="hud-input !w-20 !py-0.5" onBlur={(e) => save({ monitorEveryMin: Number(e.target.value) })} aria-label="Monitoring interval" /> minutes</label>
        <label className="flex items-center gap-2 py-1 text-[12.5px]">Technology research every <input type="number" min={1} max={60} defaultValue={s.researchEveryDays} className="hud-input !w-20 !py-0.5" onBlur={(e) => save({ researchEveryDays: Number(e.target.value) })} aria-label="Research interval" /> days</label>
        <div className="py-1 text-[12.5px]">Research topics (one per line)</div>
        <textarea className="hud-input min-h-20 w-full text-[12px]" value={topics} onChange={(e) => setTopics(e.target.value)} onBlur={() => save({ researchTopics: topics.split('\n').map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 10) })} aria-label="Research topics" />
        <Toggle label="Notify me about approvals" on={s.notify.approvals} onChange={(v) => save({ notify: { ...s.notify, approvals: v } })} hint="When something waits for your decision." />
        <Toggle label="Weekly reports" on={s.notify.reports} onChange={(v) => save({ notify: { ...s.notify, reports: v } })} hint="Monday summary of JARVIS’s evolution." />
        <Toggle label="Development insights" on={s.notify.insights} onChange={(v) => save({ notify: { ...s.notify, insights: v } })} hint="After the weekly personal review." />
      </Card>
      <Card title="Resource limits">
        <label className="flex items-center gap-2 py-1 text-[12.5px]">AI calls per day (research, suggestions) <input type="number" min={0} max={500} defaultValue={s.budgets.maxAiCallsPerDay} className="hud-input !w-20 !py-0.5" onBlur={(e) => save({ budgets: { ...s.budgets, maxAiCallsPerDay: Number(e.target.value) } })} aria-label="AI calls per day" /></label>
        <label className="flex items-center gap-2 py-1 text-[12.5px]">Research queries per run <input type="number" min={1} max={10} defaultValue={s.budgets.maxResearchQueriesPerRun} className="hud-input !w-20 !py-0.5" onBlur={(e) => save({ budgets: { ...s.budgets, maxResearchQueriesPerRun: Number(e.target.value) } })} aria-label="Research queries per run" /></label>
        <label className="flex items-center gap-2 py-1 text-[12.5px]">Model benchmark calls <input type="number" min={12} max={120} defaultValue={s.budgets.maxBenchmarkCalls} className="hud-input !w-20 !py-0.5" onBlur={(e) => save({ budgets: { ...s.budgets, maxBenchmarkCalls: Number(e.target.value) } })} aria-label="Benchmark calls" /></label>
        <label className="flex items-center gap-2 py-1 text-[12.5px]">Latency target (median) <input type="number" min={500} max={120000} step={500} defaultValue={s.latencyTargetMs} className="hud-input !w-24 !py-0.5" onBlur={(e) => save({ latencyTargetMs: Number(e.target.value) })} aria-label="Latency target" /> ms</label>
        <div className="mt-2 text-[12.5px]">Prices for cost tracking (USD per million tokens)</div>
        {(llm.data?.byModel ?? []).length ? llm.data!.byModel.map((m) => (
          <div key={m.model} className="flex items-center gap-2 py-0.5 text-[12px]">
            <span className="min-w-0 flex-1 truncate">{m.model}</span>
            <input type="number" min={0} step={0.01} placeholder="in" defaultValue={s.prices[m.model]?.input ?? ''} className="hud-input !w-20 !py-0.5" onBlur={(e) => { const out = (e.currentTarget.nextElementSibling as HTMLInputElement).value; save({ prices: { [m.model]: e.target.value === '' ? null : { input: Number(e.target.value), output: Number(out || 0) } } }) }} aria-label={`${m.model} input price`} />
            <input type="number" min={0} step={0.01} placeholder="out" defaultValue={s.prices[m.model]?.output ?? ''} className="hud-input !w-20 !py-0.5" onBlur={(e) => { const inp = (e.currentTarget.previousElementSibling as HTMLInputElement).value; save({ prices: { [m.model]: inp === '' ? null : { input: Number(inp), output: Number(e.target.value || 0) } } }) }} aria-label={`${m.model} output price`} />
          </div>
        )) : <div className="text-[11.5px] text-faint">Models appear here once JARVIS has used them.</div>}
      </Card>
      <Card title="Code improvements (Software Engineering Intelligence)">
        <div className="text-[12px] text-muted">Code proposals are developed in an isolated branch of the repository you choose, then merged only with your approval.</div>
        <select className="hud-input mt-1.5 w-full" value={s.repoProjectId ?? ''} onChange={(e) => save({ repoProjectId: e.target.value ? Number(e.target.value) : null })} aria-label="JARVIS repository">
          <option value="">Not connected</option>
          {(repos.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name} — {r.root}</option>)}
        </select>
        {!repos.data?.length && <button className="mt-1 text-[11.5px] text-accent hover:underline" onClick={() => useStore.setState({ centerView: 'engineering' })}>Connect a repository in Software Engineering Intelligence →</button>}
      </Card>
      <Card title="Human Development and privacy">
        <Toggle label="Human Development" on={s.human.enabled} onChange={(v) => save({ human: { ...s.human, enabled: v } })} hint="Your skills, plans, insights and reviews (kept separate from JARVIS’s evolution data)." />
        <Toggle label="Weekly personal review" on={s.human.weeklyReview} onChange={(v) => save({ human: { ...s.human, weeklyReview: v } })} hint="Sunday evening, from your recorded data." />
        <Toggle label="AI suggestions" on={s.human.aiSuggestions} onChange={(v) => save({ human: { ...s.human, aiSuggestions: v } })} hint="Drafted plans, milestones, exercises and evaluations (always labelled)." />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Btn small onClick={() => void act('ex1', async () => download(`jarvis-evolution-${new Date().toISOString().slice(0, 10)}.json`, await call('sii.export')))}>Export evolution data</Btn>
          <Btn small onClick={() => void act('ex2', async () => download(`jarvis-development-${new Date().toISOString().slice(0, 10)}.json`, await call('hd.export')))}>Export my development data</Btn>
          <Btn small danger onClick={() => confirm('Delete all your Human Development data (profile, skills, assessments, plans, insights, reviews)? Your goals stay in Performance Intelligence.') && void act('del', () => call('hd.deleteAll'), 'Development data deleted.')}>Delete my development data</Btn>
        </div>
      </Card>
    </div>
  )
}
