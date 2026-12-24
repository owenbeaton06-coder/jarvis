// STRATEGIC INTELLIGENCE — Autonomous Opportunity Discovery. A dashboard of the opportunities the
// discovery engine found (from real public sources), their per-dimension evaluation and eight-section
// report, comparison, the opportunity → project pipeline, scan history, source configuration and the
// workflow rules. Scores are ranking aids with stated reasons; estimates are labelled as estimates.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Archive, Bookmark, Check, ExternalLink, FlaskConical, GitCompare, Loader2, Play, Plus, Radar, Rocket, Search, Sparkles, Trash2, X } from 'lucide-react'
import { CATEGORIES, DIMENSIONS, type DiscoveryConfig, type Opportunity, type OppStatus, type ScanRecord, type SourceInfo } from '@shared/strategy/types'
import type { WorkflowAction, WorkflowRule, WorkflowTrigger } from '@shared/autonomy'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

type Tab = 'dashboard' | 'rankings' | 'compare' | 'pipeline' | 'activity' | 'config' | 'workflows'
const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Opportunities' },
  { id: 'rankings', label: 'Rankings' },
  { id: 'compare', label: 'Compare' },
  { id: 'pipeline', label: 'Project pipeline' },
  { id: 'activity', label: 'Research activity' },
  { id: 'config', label: 'Scanning' },
  { id: 'workflows', label: 'Workflows' }
]
const STATUS: { id: OppStatus; label: string }[] = [
  { id: 'priority', label: 'High priority' },
  { id: 'new', label: 'New' },
  { id: 'investigating', label: 'Investigating' },
  { id: 'needs-research', label: 'Needs research' },
  { id: 'saved', label: 'Saved' },
  { id: 'approved', label: 'Approved' },
  { id: 'project', label: 'Converted to projects' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'archived', label: 'Archived' }
]
const catLabel = (c: string) => CATEGORIES.find((x) => x.id === c)?.label ?? c
const run = <T,>(p: Promise<T>, ok?: string) => p.then((v) => (ok && toast(ok, 'info'), v)).catch((e) => (toast(errText(e), 'error'), undefined))
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-sm border border-white/10 bg-white/[0.02] p-3 ${className}`}>{children}</div>
const H = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="mb-2 flex items-center gap-2">
    <span className="hud-label">{children}</span>
    <span className="ml-auto">{right}</span>
  </div>
)
const score = (s: number | null) => (s === null ? '—' : s.toFixed(1))

export function StrategicIntelligence() {
  const focus = useStore((s) => s.stratFocus)
  const tick = useStore((s) => s.stratTick)
  const [tab, setTab] = useState<Tab>('dashboard')
  const [opps, setOpps] = useState<Opportunity[] | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [cmp, setCmp] = useState<number[]>([])
  const [status, setStatus] = useState<OppStatus | 'open'>('open')
  const [category, setCategory] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'priority' | 'recent' | 'evidence'>('priority')
  const load = () =>
    void call('strat.opportunities', { status: status === 'open' ? undefined : [status], includeClosed: status !== 'open', category: category || undefined, q: q || undefined, sort }).then(setOpps, (e) => toast(errText(e), 'error'))
  useEffect(load, [tick, status, category, sort])
  useEffect(() => {
    if (!focus) return
    const [t, id] = focus.split(':')
    if (TABS.some((x) => x.id === t)) setTab(t as Tab)
    if (id) setSel(Number(id))
    useStore.setState({ stratFocus: null })
  }, [focus])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.1)] px-3 py-2">
        <Radar size={14} className="text-accent" />
        <nav className="flex flex-wrap gap-1" aria-label="Strategic Intelligence">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`rounded-sm px-2 py-1 font-display text-[10.5px] tracking-[0.12em] uppercase ${tab === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
              {t.label}
              {t.id === 'compare' && cmp.length > 0 && ` (${cmp.length})`}
            </button>
          ))}
        </nav>
        <button className="hud-btn ml-auto flex items-center gap-1 !py-1" onClick={() => void run(call('strat.scan', true), 'Discovery scan queued — sources are checked in the background.')}>
          <Play size={12} /> Scan now
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {tab === 'dashboard' ? (
          <div className="flex min-h-0" style={{ height: 'calc(100vh - 170px)' }}>
            <aside className="flex w-[380px] shrink-0 flex-col border-r border-white/10">
              <div className="flex flex-wrap gap-1 p-2">
                <select className="hud-input !py-1 text-[12px]" value={status} onChange={(e) => setStatus(e.target.value as OppStatus | 'open')} aria-label="Status">
                  <option value="open">All open</option>
                  {STATUS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <select className="hud-input !py-1 text-[12px]" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
                  <option value="">All categories</option>
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select className="hud-input !py-1 text-[12px]" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
                  <option value="priority">Priority</option>
                  <option value="recent">Most recent</option>
                  <option value="evidence">Most evidence</option>
                </select>
                <form
                  className="flex w-full gap-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    load()
                  }}
                >
                  <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="Search opportunities" value={q} onChange={(e) => setQ(e.target.value)} />
                  <button className="hud-btn !px-1.5 !py-1" aria-label="Search">
                    <Search size={12} />
                  </button>
                </form>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 scroll-thin">
                {!opps ? (
                  <Loader2 className="m-4 animate-spin text-accent" />
                ) : !opps.length ? (
                  <p className="p-2 text-[12.5px] text-muted">Nothing here yet. Press “Scan now” to check the enabled sources (Hacker News, GitHub, arXiv and your own JARVIS usage); an opportunity appears once enough independent evidence points to the same need.</p>
                ) : (
                  opps.map((o) => (
                    <div key={o.id} className={`mb-1 flex gap-2 rounded-sm p-2 ${sel === o.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
                      <input type="checkbox" className="mt-1" checked={cmp.includes(o.id)} onChange={(e) => setCmp((c) => (e.target.checked ? [...c, o.id].slice(-4) : c.filter((x) => x !== o.id)))} aria-label={`Compare ${o.title}`} />
                      <button className="min-w-0 flex-1 text-left" onClick={() => setSel(o.id)}>
                        <div className="line-clamp-2 text-[12.5px] text-ink">{o.title}</div>
                        <div className="text-[10.5px] text-faint">
                          {catLabel(o.category)} · {o.status} · {o.evidence.length} source item(s) · rank {o.priority.toFixed(1)}
                        </div>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </aside>
            <section className="min-w-0 flex-1 overflow-y-auto p-3 scroll-thin">{sel ? <Detail id={sel} onChange={load} /> : <p className="text-[12.5px] text-muted">Select an opportunity to see its evaluation, evidence and report.</p>}</section>
          </div>
        ) : tab === 'rankings' ? (
          <Rankings opps={opps ?? []} open={(id) => (setSel(id), setTab('dashboard'))} />
        ) : tab === 'compare' ? (
          <Compare ids={cmp} clear={() => setCmp([])} />
        ) : tab === 'pipeline' ? (
          <Pipeline open={(id) => (setSel(id), setTab('dashboard'))} />
        ) : tab === 'activity' ? (
          <Activity />
        ) : tab === 'config' ? (
          <Config />
        ) : (
          <Workflows />
        )}
      </div>
    </div>
  )
}

// ================================ DETAIL ================================

function Detail({ id, onChange }: { id: number; onChange: () => void }) {
  const tick = useStore((s) => s.stratTick)
  const [o, setO] = useState<Opportunity | null>(null)
  const [busy, setBusy] = useState('')
  useEffect(() => void call('strat.opportunity', id).then(setO, (e) => toast(errText(e), 'error')), [id, tick])
  if (!o) return <Loader2 className="animate-spin text-accent" />
  const act = async (label: string, p: Promise<Opportunity | undefined | unknown>, ok?: string) => {
    setBusy(label)
    const r = await run(p, ok)
    setBusy('')
    if (r && typeof r === 'object' && 'id' in r && 'dims' in r) setO(r as Opportunity)
    onChange()
  }
  const status = (s: OppStatus, ok: string) => act(s, call('strat.setStatus', o.id, s), ok)
  return (
    <div>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] text-ink">{o.title}</div>
          <div className="text-[11.5px] text-faint">
            {catLabel(o.category)} · {o.status} · first seen {new Date(o.firstSeen).toLocaleDateString()} · ranking aid {o.priority.toFixed(1)}/5
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {o.status !== 'approved' && o.status !== 'project' && (
          <button className="hud-btn primary flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => status('approved', 'Approved.')}>
            <Check size={11} /> Approve
          </button>
        )}
        {o.status !== 'rejected' && (
          <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => status('rejected', 'Rejected.')}>
            <X size={11} /> Reject
          </button>
        )}
        {o.status !== 'saved' && (
          <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => status('saved', 'Saved for later.')}>
            <Bookmark size={11} /> Save
          </button>
        )}
        <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => act('research', call('strat.research', o.id), 'Deeper research started in Web Intelligence.')}>
          {busy === 'research' ? <Loader2 size={11} className="animate-spin" /> : <FlaskConical size={11} />} Research further
        </button>
        <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => act('report', call('strat.aiReport', o.id), 'Report rewritten from the evidence.')}>
          {busy === 'report' ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} Write report with AI
        </button>
        {o.status === 'approved' && (
          <>
            <button className="hud-btn primary flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => act('project', call('strat.toProject', o.id, false), 'Project created with PRD, architecture and roadmap.')}>
              {busy === 'project' ? <Loader2 size={11} className="animate-spin" /> : <Rocket size={11} />} Convert to project
            </button>
            <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => act('project', call('strat.toProject', o.id, true), 'Project created; a prototype task was started on a JARVIS branch.')}>
              <Rocket size={11} /> …and start a prototype
            </button>
          </>
        )}
        {o.status !== 'archived' && (
          <button className="hud-btn flex items-center gap-1 !py-0.5" disabled={!!busy} onClick={() => status('archived', 'Archived.')}>
            <Archive size={11} /> Archive
          </button>
        )}
        {o.engProjectId && (
          <button className="hud-btn !py-0.5" onClick={() => useStore.setState({ centerView: 'engineering', engFocus: `overview:${o.engProjectId}` })}>
            Open in Software Engineering
          </button>
        )}
        {o.researchTaskIds.length > 0 && (
          <button className="hud-btn !py-0.5" onClick={() => useStore.setState({ centerView: 'web', webFocus: 'operator', webTask: o.researchTaskIds[o.researchTaskIds.length - 1] })}>
            View research ({o.researchTaskIds.length})
          </button>
        )}
      </div>
      {o.status !== 'approved' && o.status !== 'project' && <p className="mt-1 text-[11px] text-faint">Approve an opportunity before converting it into a project.</p>}
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        <Card>
          <H>Evaluation</H>
          {DIMENSIONS.map((d) => {
            const v = o.dims[d.key]
            return (
              <div key={d.key} className="mb-1.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="w-40 shrink-0 text-ink/90">{d.label}</span>
                  <div className="h-1.5 flex-1 rounded-full bg-white/10" aria-hidden>
                    {v.score !== null && <div className="h-1.5 rounded-full bg-accent" style={{ width: `${(v.score / 5) * 100}%` }} />}
                  </div>
                  <span className="w-8 text-right text-ink">{score(v.score)}</span>
                  <span className="w-14 text-[10.5px] text-faint">{v.confidence} conf.</span>
                </div>
                <div className="text-[11px] text-muted">
                  {v.estimate && <span className="mr-1 rounded-sm bg-amber/15 px-1 text-[9.5px] text-amber uppercase">estimate</span>}
                  {v.reason}
                  {!d.higherIsBetter && <span className="text-faint"> (higher = more)</span>}
                </div>
              </div>
            )
          })}
        </Card>
        <Card>
          <H>Evidence ({o.evidence.length})</H>
          <div className="max-h-[420px] overflow-y-auto scroll-thin">
            {o.evidence.map((e) => (
              <div key={e.id} className="mb-2 text-[12px]">
                {e.url.startsWith('http') ? (
                  <a href={e.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    {e.title} <ExternalLink size={10} className="inline" />
                  </a>
                ) : (
                  <span className="text-ink">{e.title}</span>
                )}
                <div className="text-[10.5px] text-faint">
                  {e.source} · {e.publishedAt ? new Date(e.publishedAt).toLocaleDateString() : 'date unknown'} · engagement {e.engagement} · credibility {e.credibility}
                </div>
                {e.needs.length > 0 && <div className="text-[11px] text-muted">“{e.needs[0]}”</div>}
              </div>
            ))}
          </div>
        </Card>
      </div>
      {o.report && (
        <Card className="mt-3">
          <H right={<span className="text-[10.5px] text-faint">{o.reportBy === 'ai' ? 'written by AI from the evidence above' : 'assembled by JARVIS from the evidence above'}</span>}>Report</H>
          <div className="prose-hud text-[12.5px]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{o.report}</ReactMarkdown>
          </div>
        </Card>
      )}
      <Card className="mt-3">
        <H>History</H>
        {o.history.map((h, i) => (
          <div key={i} className="text-[11.5px] text-muted">
            <span className="text-faint">{new Date(h.at).toLocaleString()}</span> {h.what}
          </div>
        ))}
      </Card>
    </div>
  )
}

// ================================ RANKINGS / COMPARE ================================

function Rankings({ opps, open }: { opps: Opportunity[]; open: (id: number) => void }) {
  const [dim, setDim] = useState<string>('priority')
  const sorted = useMemo(() => [...opps].sort((a, b) => (dim === 'priority' ? b.priority - a.priority : (b.dims[dim as keyof Opportunity['dims']].score ?? -1) - (a.dims[dim as keyof Opportunity['dims']].score ?? -1))), [opps, dim])
  return (
    <div className="p-4">
      <div className="mb-2 flex items-center gap-2 text-[12.5px] text-muted">
        Rank by
        <select className="hud-input !py-1 text-[12px]" value={dim} onChange={(e) => setDim(e.target.value)}>
          <option value="priority">Overall ranking aid</option>
          {DIMENSIONS.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </select>
        <span className="text-[11px] text-faint">Scores are JARVIS’s judgements from the evidence, each with a stated reason — not objective measurements.</span>
      </div>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[10.5px] text-faint uppercase">
            <th className="py-1">#</th>
            <th>Opportunity</th>
            <th>Category</th>
            <th className="text-right">Rank aid</th>
            {DIMENSIONS.slice(0, 5).map((d) => (
              <th key={d.key} className="text-right">
                {d.label.split(' ').pop()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((o, i) => (
            <tr key={o.id} className="cursor-pointer border-t border-white/5 hover:bg-white/5" onClick={() => open(o.id)}>
              <td className="py-1 text-faint">{i + 1}</td>
              <td className="max-w-[420px] truncate text-ink">{o.title}</td>
              <td className="text-muted">{catLabel(o.category)}</td>
              <td className="text-right text-ink">{o.priority.toFixed(1)}</td>
              {DIMENSIONS.slice(0, 5).map((d) => (
                <td key={d.key} className="text-right text-muted">
                  {score(o.dims[d.key].score)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!opps.length && <p className="text-[12.5px] text-muted">No open opportunities yet.</p>}
    </div>
  )
}

function Compare({ ids, clear }: { ids: number[]; clear: () => void }) {
  const [list, setList] = useState<Opportunity[]>([])
  useEffect(() => {
    if (ids.length >= 2) void call('strat.compare', ids).then(setList, (e) => toast(errText(e), 'error'))
    else setList([])
  }, [ids.join(',')])
  if (ids.length < 2) return <p className="p-4 text-[12.5px] text-muted">Tick two to four opportunities in the Opportunities list to compare them side by side.</p>
  return (
    <div className="overflow-x-auto p-4">
      <div className="mb-2 flex items-center gap-2">
        <GitCompare size={14} className="text-accent" />
        <span className="text-[12.5px] text-muted">Comparing {list.length}</span>
        <button className="ml-auto text-[11px] text-faint hover:text-ink" onClick={clear}>
          clear selection
        </button>
      </div>
      <table className="w-full text-[12px]">
        <thead>
          <tr>
            <th />
            {list.map((o) => (
              <th key={o.id} className="max-w-[240px] p-1 text-left align-top font-normal text-ink">
                {o.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-white/5">
            <td className="py-1 text-faint">Category</td>
            {list.map((o) => (
              <td key={o.id} className="p-1 text-muted">
                {catLabel(o.category)}
              </td>
            ))}
          </tr>
          <tr className="border-t border-white/5">
            <td className="py-1 text-faint">Evidence items</td>
            {list.map((o) => (
              <td key={o.id} className="p-1 text-muted">
                {o.evidence.length}
              </td>
            ))}
          </tr>
          {DIMENSIONS.map((d) => (
            <tr key={d.key} className="border-t border-white/5 align-top">
              <td className="py-1 text-faint">{d.label}</td>
              {list.map((o) => (
                <td key={o.id} className="p-1">
                  <span className="text-ink">{score(o.dims[d.key].score)}</span> <span className="text-[10.5px] text-faint">({o.dims[d.key].confidence})</span>
                  <div className="text-[10.5px] text-muted">{o.dims[d.key].reason}</div>
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-white/5">
            <td className="py-1 text-faint">Ranking aid</td>
            {list.map((o) => (
              <td key={o.id} className="p-1 text-ink">
                {o.priority.toFixed(1)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

// ================================ PIPELINE ================================

function Pipeline({ open }: { open: (id: number) => void }) {
  const tick = useStore((s) => s.stratTick)
  const [opps, setOpps] = useState<Opportunity[]>([])
  useEffect(() => void call('strat.opportunities', { status: ['approved', 'project'], includeClosed: true, sort: 'recent' }).then(setOpps), [tick])
  const cols: { id: OppStatus; label: string }[] = [
    { id: 'approved', label: 'Approved — ready to convert' },
    { id: 'project', label: 'Converted to projects' }
  ]
  return (
    <div className="grid gap-3 p-4 md:grid-cols-2">
      {cols.map((c) => (
        <Card key={c.id}>
          <H>{c.label}</H>
          {opps
            .filter((o) => o.status === c.id)
            .map((o) => (
              <div key={o.id} className="mb-2 rounded-sm border border-white/5 p-2 text-[12px]">
                <button className="text-left text-ink hover:text-accent" onClick={() => open(o.id)}>
                  {o.title}
                </button>
                <div className="text-[10.5px] text-faint">{catLabel(o.category)}</div>
                {o.projectId && (
                  <div className="mt-1 flex gap-2">
                    <button className="text-[11px] text-accent hover:underline" onClick={() => useStore.setState({ centerView: null, workspace: 'projects', workspaceProject: o.projectId })}>
                      Project #{o.projectId}
                    </button>
                    {o.engProjectId && (
                      <button className="text-[11px] text-accent hover:underline" onClick={() => useStore.setState({ centerView: 'engineering', engFocus: `overview:${o.engProjectId}` })}>
                        Repository
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          {!opps.some((o) => o.status === c.id) && <p className="text-[12px] text-muted">None.</p>}
        </Card>
      ))}
      <p className="text-[11.5px] text-faint md:col-span-2">Converting creates a JARVIS project with a PRD, architecture, roadmap and the opportunity report, and a new git repository JARVIS can develop in. A prototype runs only on a JARVIS branch; merging always needs your approval.</p>
    </div>
  )
}

// ================================ ACTIVITY ================================

function Activity() {
  const tick = useStore((s) => s.stratTick)
  const [scans, setScans] = useState<ScanRecord[]>([])
  const [agents, setAgents] = useState<{ id: string; name: string; does: string }[]>([])
  useEffect(() => void call('strat.scans').then(setScans), [tick])
  useEffect(() => void call('strat.agents').then(setAgents), [])
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <H>Scan history</H>
        {scans.map((s) => (
          <div key={s.id} className="mb-2 border-b border-white/5 pb-1.5 text-[12px]">
            <div className="flex gap-2">
              <span className="text-ink">{new Date(s.at).toLocaleString()}</span>
              <span className={s.status === 'done' ? 'text-green-400' : s.status === 'failed' ? 'text-red-400' : 'text-accent'}>
                {s.status === 'running' && <Loader2 size={10} className="mr-1 inline animate-spin" />}
                {s.status}
              </span>
              <span className="ml-auto text-muted">
                +{s.newEvidence} evidence · +{s.newOpportunities} new · {s.updatedOpportunities} updated
              </span>
            </div>
            <div className="text-[11px] text-faint">
              {s.sources.map((x) => (
                <span key={x.id} className={`mr-2 ${x.error ? 'text-red-400' : ''}`}>
                  {x.id}: {x.error ? x.error : `${x.fetched !== undefined ? `${x.fetched} fetched, ` : ''}${x.items} new`}
                </span>
              ))}
            </div>
            {s.note && <div className="text-[11px] text-muted">{s.note}</div>}
          </div>
        ))}
        {!scans.length && <p className="text-[12px] text-muted">No scans yet.</p>}
      </Card>
      <Card>
        <H>Discovery agents</H>
        {agents.map((a) => (
          <div key={a.id} className="mb-1.5 text-[12px]">
            <span className="text-ink">{a.name}</span> <span className="text-muted">— {a.does}</span>
          </div>
        ))}
      </Card>
    </div>
  )
}

// ================================ CONFIG ================================

function Config() {
  const [cfg, setCfg] = useState<DiscoveryConfig | null>(null)
  const [sources, setSources] = useState<SourceInfo[]>([])
  useEffect(() => {
    void call('strat.config').then(setCfg)
    void call('strat.sources').then(setSources)
  }, [])
  const save = (patch: Partial<DiscoveryConfig>) => void run(call('strat.setConfig', patch)).then((c) => c && setCfg(c))
  if (!cfg) return <Loader2 className="m-4 animate-spin text-accent" />
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-2">
      <Card>
        <H>Discovery</H>
        <label className="flex items-center gap-2 text-[12.5px] text-ink">
          <input type="checkbox" checked={cfg.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Discovery enabled
        </label>
        <p className="mt-1 text-[11px] text-faint">Scheduled scans are set in Workflows (“Scan discovery sources…”). “Scan now” always works.</p>
        <H>Categories</H>
        <div className="flex flex-wrap gap-3">
          {CATEGORIES.map((c) => (
            <label key={c.id} className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <input type="checkbox" checked={cfg.categories.includes(c.id)} onChange={(e) => save({ categories: e.target.checked ? [...cfg.categories, c.id] : cfg.categories.filter((x) => x !== c.id) })} /> {c.label}
            </label>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2 text-[12px] text-muted">
          <label>
            Items per source
            <input type="number" min={5} max={100} className="hud-input mt-1 w-full !py-1" defaultValue={cfg.maxItemsPerSource} onBlur={(e) => save({ maxItemsPerSource: Number(e.target.value) })} />
          </label>
          <label>
            Min. evidence
            <input type="number" min={1} max={10} className="hud-input mt-1 w-full !py-1" defaultValue={cfg.minEvidence} onBlur={(e) => save({ minEvidence: Number(e.target.value) })} />
          </label>
          <label title="Research JARVIS may start on its own per day (0 = never). Your own requests are not limited.">
            Auto research / day
            <input type="number" min={0} max={20} className="hud-input mt-1 w-full !py-1" defaultValue={cfg.maxAutoResearchPerDay} onBlur={(e) => save({ maxAutoResearchPerDay: Number(e.target.value) })} />
          </label>
          <label>
            Notify at rank ≥
            <input type="number" min={0} max={5} step={0.5} className="hud-input mt-1 w-full !py-1" defaultValue={cfg.notifyMinPriority} onBlur={(e) => save({ notifyMinPriority: Number(e.target.value) })} />
          </label>
        </div>
      </Card>
      <Card>
        <H>Sources</H>
        {sources.map((s) => (
          <div key={s.id} className="mb-2 text-[12px]">
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={s.enabled} disabled={!!s.needs} onChange={(e) => void run(call('strat.setSource', s.id, { enabled: e.target.checked })).then((x) => x && setSources(x))} aria-label={`Enable ${s.name}`} />
              <span className="text-ink">{s.name}</span>
              <span className="ml-auto flex items-center gap-1 text-[11px] text-faint">
                at most every
                <input type="number" min={60} className="hud-input w-16 !py-0" defaultValue={s.minIntervalMin} onBlur={(e) => void run(call('strat.setSource', s.id, { minIntervalMin: Number(e.target.value) })).then((x) => x && setSources(x))} /> min
              </span>
            </div>
            <div className="pl-5 text-[11px] text-faint">
              {s.categories.map(catLabel).join(', ')}
              {s.needs && <span className="text-amber"> · needs {s.needs}</span>}
              {s.lastRunAt && ` · last ${new Date(s.lastRunAt).toLocaleString()} (${s.lastCount})`}
              {s.lastError && <span className="text-red-400"> · {s.lastError}</span>}
            </div>
          </div>
        ))}
        <p className="text-[11px] text-faint">Only public APIs are used, at most once per interval, with an identifying user agent. Nothing is scraped behind logins.</p>
      </Card>
    </div>
  )
}

// ================================ WORKFLOWS ================================

const TRIGGERS: { id: WorkflowTrigger; label: string }[] = [
  { id: 'opportunity.discovered', label: 'When an opportunity is discovered' },
  { id: 'repo.changed', label: 'When a watched repository changes' },
  { id: 'security.finding', label: 'When a review finds a security issue' },
  { id: 'anomaly.detected', label: 'When Anomaly Detection finds something serious' },
  { id: 'security.alert', label: 'When the Cybersecurity Centre finds something' },
  { id: 'notion.changed', label: 'When something changes in Notion' },
  { id: 'schedule', label: 'On a schedule' }
]
const ACTIONS: { id: WorkflowAction; label: string }[] = [
  { id: 'investigate-opportunity', label: 'Research it further' },
  { id: 'run-relevant-tests', label: 'Run the affected tests' },
  { id: 'review-changes', label: 'Review the changes' },
  { id: 'notify', label: 'Notify me' },
  { id: 'weekly-summary', label: 'Send a summary' },
  { id: 'discovery-scan', label: 'Run a discovery scan' }
]

function Workflows() {
  const tick = useStore((s) => s.autonomyTick)
  const [rules, setRules] = useState<WorkflowRule[]>([])
  const [runs, setRuns] = useState<{ id: number; ruleId: number; at: string; ok: boolean; detail: string }[]>([])
  const [draft, setDraft] = useState<{ name: string; trigger: WorkflowTrigger; action: WorkflowAction; schedule: string; cond: string }>({ name: '', trigger: 'opportunity.discovered', action: 'notify', schedule: 'daily@09:00', cond: '' })
  const load = () => {
    void call('auto.rules').then(setRules)
    void call('auto.ruleRuns', null).then(setRuns)
  }
  useEffect(load, [tick])
  const save = (r: WorkflowRule) => void run(call('auto.saveRule', { id: r.id, name: r.name, trigger: r.trigger, schedule: r.schedule, action: r.action, conditions: r.conditions, enabled: r.enabled })).then(load)
  const conditions = (s: string): Record<string, unknown> | null => {
    if (!s.trim()) return {}
    try {
      const v = JSON.parse(s)
      return v && typeof v === 'object' && !Array.isArray(v) ? v : null
    } catch {
      return null
    }
  }
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <H>Rules</H>
        {rules.map((r) => (
          <div key={r.id} className="mb-2 rounded-sm border border-white/5 p-2 text-[12px]">
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={r.enabled} onChange={(e) => save({ ...r, enabled: e.target.checked })} aria-label={`Enable ${r.name}`} />
              <span className="min-w-0 flex-1 text-ink">{r.name}</span>
              <button className="hud-btn !py-0" onClick={() => void run(call('auto.runRule', r.id)).then((m) => (m && toast(String(m), 'info'), load()))}>
                Run now
              </button>
              <button className="text-faint hover:text-red-400" onClick={() => confirm(`Delete “${r.name}”?`) && void run(call('auto.deleteRule', r.id)).then(load)} aria-label="Delete rule">
                <Trash2 size={12} />
              </button>
            </div>
            <div className="pl-5 text-[11px] text-faint">
              {TRIGGERS.find((t) => t.id === r.trigger)?.label}
              {r.schedule ? ` (${r.schedule})` : ''} → {ACTIONS.find((a) => a.id === r.action)?.label}
              {Object.keys(r.conditions).length ? ` · if ${JSON.stringify(r.conditions)}` : ''} · ran {r.runs}× ({r.failures} failed){r.lastRunAt ? ` · last ${new Date(r.lastRunAt).toLocaleString()}` : ''}
            </div>
          </div>
        ))}
        <H>New rule</H>
        <div className="grid gap-2 text-[12px] md:grid-cols-2">
          <input className="hud-input !py-1 md:col-span-2" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <select className="hud-input !py-1" value={draft.trigger} onChange={(e) => setDraft({ ...draft, trigger: e.target.value as WorkflowTrigger })}>
            {TRIGGERS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <select className="hud-input !py-1" value={draft.action} onChange={(e) => setDraft({ ...draft, action: e.target.value as WorkflowAction })}>
            {ACTIONS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          {draft.trigger === 'schedule' ? (
            <input className="hud-input !py-1" placeholder="daily@09:00 · weekly:mon@09:00 · every:6h" value={draft.schedule} onChange={(e) => setDraft({ ...draft, schedule: e.target.value })} />
          ) : (
            <input className="hud-input !py-1" placeholder='Conditions (JSON), e.g. {"minPriority":3} or {"severity":"high"}' value={draft.cond} onChange={(e) => setDraft({ ...draft, cond: e.target.value })} />
          )}
          <button
            className="hud-btn primary flex items-center justify-center gap-1"
            disabled={draft.name.trim().length < 3}
            onClick={() => {
              const c = conditions(draft.cond)
              if (!c) return toast('Conditions must be a JSON object.', 'error')
              void run(call('auto.saveRule', { name: draft.name.trim(), trigger: draft.trigger, action: draft.action, schedule: draft.trigger === 'schedule' ? draft.schedule : null, conditions: c, enabled: true }), 'Rule saved.').then(() => (setDraft({ ...draft, name: '', cond: '' }), load()))
            }}
          >
            <Plus size={12} /> Add rule
          </button>
        </div>
        <p className="mt-2 text-[11px] text-faint">Rules run on the job engine. Actions still go through the risk layer: anything high-risk (such as merging) always asks you first, whatever triggered it.</p>
      </Card>
      <Card>
        <H>Recent runs</H>
        {runs.slice(0, 40).map((r) => (
          <div key={r.id} className="mb-1 text-[11.5px]">
            <span className="text-faint">{new Date(r.at).toLocaleString()}</span> <span className={r.ok ? 'text-green-400' : 'text-red-400'}>{r.ok ? 'ok' : 'failed'}</span> <span className="text-muted">{rules.find((x) => x.id === r.ruleId)?.name ?? `rule ${r.ruleId}`}</span>
            <div className="text-ink/80">{r.detail}</div>
          </div>
        ))}
        {!runs.length && <p className="text-[12px] text-muted">No runs yet.</p>}
      </Card>
    </div>
  )
}
