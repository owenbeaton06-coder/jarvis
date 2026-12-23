// EXOPLANET RESEARCH LABORATORY — Overview, Discovery Feed, Candidate Laboratory, Habitability Index,
// Research Missions, Most Interesting Candidate, Confirmed Discoveries and the Research Archive, on real
// NASA Exoplanet Archive data and JARVIS's own TESS transit candidates. Values are labelled measured /
// estimated / unknown; "Confirmed" only ever comes from authoritative records.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Bookmark, BookmarkCheck, CheckCircle2, ExternalLink, FileDown, FlaskConical, Loader2, Orbit, RefreshCw, Rocket, Search, Sparkles, Star, Telescope, Trash2 } from 'lucide-react'
import { DEFAULT_WEIGHTS, HAB_COMPONENTS, HAB_LABEL, STAGE_LABEL, STAGES, type Stage, type TargetKind, type Weights } from '@shared/science/lab'
import { call, errText } from '../lib/rpc'
import { exportReportPdf } from '../lib/exportPdf'
import { toast, useStore } from '../state/store'
import { PlanetDiscovery } from './PlanetDiscovery'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'overview' | 'feed' | 'lab' | 'habitability' | 'missions' | 'interesting' | 'confirmed' | 'archive' | 'pipeline'
const TABS: [Tab, string][] = [
  ['overview', 'Overview'],
  ['feed', 'Discovery Feed'],
  ['lab', 'Candidate Laboratory'],
  ['habitability', 'Habitability Index'],
  ['missions', 'Research Missions'],
  ['interesting', 'Most Interesting'],
  ['confirmed', 'Confirmed Discoveries'],
  ['archive', 'Research Archive'],
  ['pipeline', 'JARVIS Transit Search']
]
const STAGE_TONE: Record<Stage, string> = { new: 'text-muted border-white/20', investigating: 'text-accent border-accent/40', promising: 'text-[#b68cff] border-[#b68cff]/50', follow_up: 'text-amber border-amber/50', false_positive: 'text-crimson border-crimson/40', confirmed: 'text-ok border-ok/50' }
const BASIS_TONE: Record<string, string> = { measured: 'text-ok', estimated: 'text-amber', unknown: 'text-faint' }
const f = (v: number | null | undefined, d = 2, unit = '') => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(d)}${unit}`)
const ly = (pc: number | null) => (pc === null ? '—' : `${pc.toFixed(1)} pc · ${(pc * 3.2616).toFixed(0)} ly`)

/** Re-renders when Planet Discovery / the laboratory change data. */
function useScienceTick(): number {
  const [n, setN] = useState(0)
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'science' && setN((x) => x + 1)), [])
  return n
}
function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): [T | null, () => void, boolean] {
  const [d, setD] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const run = () => {
    setBusy(true)
    void fn()
      .then(setD, (e) => toast(errText(e), 'error'))
      .finally(() => setBusy(false))
  }
  useEffect(run, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return [d, run, busy]
}
const Panel = ({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`hud-panel p-3 ${className}`}>
    <div className="mb-2 flex items-center gap-2">
      <h3 className="font-display text-[10.5px] tracking-[0.22em] text-[#9fd8ff] uppercase">{title}</h3>
      <span className="ml-auto flex items-center gap-1.5">{right}</span>
    </div>
    {children}
  </section>
)
const StageBadge = ({ s, src }: { s: Stage; src?: string }) => (
  <span className={`rounded-sm border px-1.5 py-[1px] text-[10px] tracking-wide uppercase ${STAGE_TONE[s]}`} title={src ? `Source: ${src}` : undefined}>
    {STAGE_LABEL[s]}
  </span>
)
const Tile = ({ label, value, tone = 'text-ink', onClick }: { label: string; value: ReactNode; tone?: string; onClick?: () => void }) => (
  <button onClick={onClick} disabled={!onClick} className="rounded border border-white/10 bg-black/25 px-3 py-2 text-left transition enabled:hover:border-accent/40">
    <div className={`font-display text-[22px] leading-none ${tone}`}>{value}</div>
    <div className="mt-1 text-[10px] tracking-[0.18em] text-faint uppercase">{label}</div>
  </button>
)
const Md = ({ text }: { text: string }) => (
  <div className="prose-lab text-[12.5px] leading-relaxed text-ink/90 [&_h1]:font-display [&_h1]:text-[15px] [&_h1]:text-accent [&_h2]:mt-3 [&_h2]:font-display [&_h2]:text-[11px] [&_h2]:tracking-[0.2em] [&_h2]:text-[#9fd8ff] [&_h2]:uppercase [&_table]:my-2 [&_table]:text-[12px] [&_td]:border [&_td]:border-white/10 [&_td]:px-2 [&_th]:border [&_th]:border-white/10 [&_th]:px-2 [&_li]:ml-4 [&_li]:list-disc">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" className="text-accent underline" /> }}>
      {text}
    </ReactMarkdown>
  </div>
)
async function pdf(title: string, body: string, el: HTMLElement | null) {
  try {
    const p = await exportReportPdf({ id: 0, title, kind: 'research' as never, query: '', body, citations: [], status: 'done', error: null, conversationId: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, el)
    if (p) toast(`Saved ${p}`)
  } catch (e) {
    toast(errText(e), 'error')
  }
}

export function PlanetLab() {
  const [tab, setTab] = useState<Tab>('overview')
  const [key, setKey] = useState<string | null>(null)
  const tick = useScienceTick()
  const open = (k: string) => (setKey(k), setTab('lab'))
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="planet-lab">
      <nav className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[rgba(var(--accent-rgb),0.12)] bg-gradient-to-r from-[#0a1830]/60 via-transparent to-[#1a0f33]/40 px-3 py-1.5" aria-label="Exoplanet Research Laboratory">
        <span className="mr-2 flex items-center gap-1.5 font-display text-[10.5px] tracking-[0.25em] text-[#9fd8ff] uppercase">
          <Telescope size={14} className="text-[#b68cff]" /> Exoplanet Research Laboratory
        </span>
        {TABS.map(([id, label]) => (
          <button key={id} data-testid={`lab-tab-${id}`} onClick={() => setTab(id)} className={`rounded-sm px-2.5 py-1 text-[11.5px] ${tab === id ? 'bg-accent-soft text-ink shadow-[inset_0_-2px_0_rgba(var(--accent-rgb),0.8)]' : 'text-muted hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {tab === 'overview' && <Overview open={open} go={setTab} tick={tick} />}
        {tab === 'feed' && <Feed open={open} />}
        {tab === 'lab' && (key ? <Laboratory k={key} open={open} /> : <Pick open={open} />)}
        {tab === 'habitability' && <HabIndex open={open} />}
        {tab === 'missions' && <Missions open={open} />}
        {tab === 'interesting' && <Interesting open={open} />}
        {tab === 'confirmed' && <Feed open={open} preset={{ kinds: ['confirmed'], sort: 'recent' }} title="Confirmed discoveries (NASA Exoplanet Archive)" />}
        {tab === 'archive' && <Archive open={open} />}
        {tab === 'pipeline' && <PlanetDiscovery />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- overview
function Overview({ open, go, tick }: { open: (k: string) => void; go: (t: Tab) => void; tick: number }) {
  const [o, reload, busy] = useLoad(() => call('lab.overview'), [tick])
  const [sugg] = useLoad(() => call('lab.suggest'), [tick])
  const refresh = async () => {
    try {
      const r = await call('lab.refresh')
      toast(r.errors.length ? `Refreshed with problems: ${r.errors.join('; ')}` : `Refreshed: ${r.results.join(' · ')}`, r.errors.length ? 'warn' : 'info')
      reload()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  if (!o) return <p className="flex items-center gap-2 p-5 text-[13px] text-muted"><Loader2 size={14} className="animate-spin" /> Loading the laboratory…</p>
  const s = o.stages
  return (
    <div className="space-y-3 p-4" data-testid="lab-overview">
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
        <Tile label="Objects tracked" value={o.total.toLocaleString()} onClick={() => go('feed')} />
        <Tile label="New candidates" value={s.new.toLocaleString()} />
        <Tile label="Under investigation" value={s.investigating} tone="text-accent" />
        <Tile label="Promising" value={s.promising} tone="text-[#b68cff]" />
        <Tile label="Need follow-up" value={s.follow_up} tone="text-amber" />
        <Tile label="Confirmed planets" value={s.confirmed.toLocaleString()} tone="text-ok" onClick={() => go('confirmed')} />
        <Tile label="Active missions" value={o.missionsActive} onClick={() => go('missions')} />
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Panel title="Most interesting candidate this week" right={<button className="text-[11px] text-accent hover:underline" onClick={() => go('interesting')}>Full report →</button>}>
          {o.weekly ? (
            <button className="block w-full text-left" onClick={() => open(o.weekly.key)} data-testid="lab-weekly">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-[#b68cff]" />
                <span className="font-display text-[18px] text-ink">{o.weekly.name}</span>
                <span className="text-[11px] text-faint">{o.weekly.week}</span>
              </div>
              <ul className="mt-1 space-y-0.5 text-[12.5px] text-muted">{o.weekly.reasons.map((r: string) => <li key={r}>• {r}</li>)}</ul>
            </button>
          ) : (
            <p className="text-[12.5px] text-muted">Not enough catalogue data yet — refresh the catalogues.</p>
          )}
        </Panel>
        <Panel title="Data sources" right={<button className="hud-btn flex items-center gap-1 !py-0.5 text-[11px]" onClick={() => void refresh()} disabled={busy || o.refreshing} data-testid="lab-refresh"><RefreshCw size={11} className={o.refreshing ? 'animate-spin' : ''} /> {o.refreshing ? 'Refreshing…' : 'Refresh from NASA'}</button>}>
          <div className="space-y-1 text-[12px]">
            {o.catalogues.map((c: any) => (
              <div key={c.kind} className="flex">
                <span className="text-ink/90">{c.kind === 'confirmed' ? 'Confirmed planets (pscomppars)' : c.kind === 'toi' ? 'TESS Objects of Interest' : 'Kepler KOIs (cumulative)'}</span>
                <span className="ml-auto text-faint">{c.rows.toLocaleString()} rows · {new Date(c.retrieved_at).toLocaleDateString()}</span>
              </div>
            ))}
            <div className="flex">
              <span className="text-ink/90">Atmospheric spectroscopy</span>
              <span className="ml-auto text-faint">{o.spectraAt ? new Date(o.spectraAt).toLocaleDateString() : 'not yet retrieved'}</span>
            </div>
            <div className="flex">
              <span className="text-ink/90">JARVIS transit signals (TESS)</span>
              <span className="ml-auto text-faint">{o.byKind.jarvis}</span>
            </div>
            <p className="pt-1 text-[11px] text-faint">
              NASA Exoplanet Archive (Caltech/IPAC), MAST. {o.enriched.toLocaleString()} rows have the extended columns. {o.confirmedDuplicates.toLocaleString()} TESS/Kepler entries are the same objects as confirmed planets and are counted once.
            </p>
          </div>
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Recently updated research">
          {o.recent.length ? (
            o.recent.map((r: any, i: number) => (
              <button key={i} onClick={() => open(r.key)} className="block w-full truncate py-0.5 text-left text-[12px] text-muted hover:text-ink">
                <span className="text-faint">{new Date(r.at).toLocaleDateString()}</span> {r.key.split(':').slice(1).join(':')} → <span className="text-ink">{STAGE_LABEL[r.toStage as Stage]}</span> <span className="text-faint">({r.actor})</span>
              </button>
            ))
          ) : (
            <p className="text-[12px] text-muted">No status changes yet. Open a candidate to start investigating.</p>
          )}
        </Panel>
        <Panel title="Suggested missions">
          {(sugg ?? []).map((x) => (
            <div key={x.title} className="flex items-start gap-2 border-t border-white/5 py-1 text-[12px] first:border-0">
              <Rocket size={12} className="mt-0.5 shrink-0 text-[#b68cff]" />
              <div className="min-w-0 flex-1">
                <div className="text-ink">{x.title}</div>
                <div className="text-muted">{x.why}</div>
              </div>
              <button className="hud-btn shrink-0 !py-0.5 text-[10.5px]" onClick={async () => (await call('lab.createMission', x.template ? { template: x.template } : { text: x.text }), toast('Mission started.'), go('missions'))}>
                Start
              </button>
            </div>
          ))}
        </Panel>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- feed
function Feed({ open, preset, title = 'Discovery feed' }: { open: (k: string) => void; preset?: { kinds?: TargetKind[]; sort?: any }; title?: string }) {
  const [q, setQ] = useState('')
  const [kinds, setKinds] = useState<TargetKind[]>(preset?.kinds ?? ['confirmed', 'toi', 'koi', 'jarvis'])
  const [stage, setStage] = useState<Stage | ''>('')
  const [dist, setDist] = useState('')
  const [rMin, setRMin] = useState('')
  const [rMax, setRMax] = useState('')
  const [pMin, setPMin] = useState('')
  const [pMax, setPMax] = useState('')
  const [sort, setSort] = useState<string>(preset?.sort ?? 'significance')
  const [saved, setSaved] = useState(false)
  const [page, setPage] = useState(0)
  const [cmp, setCmp] = useState<string[]>([])
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s))
  const query = useMemo(() => ({ q: q || undefined, kinds, stages: stage ? [stage] : undefined, distMax: num(dist), radiusMin: num(rMin), radiusMax: num(rMax), periodMin: num(pMin), periodMax: num(pMax), sort: sort as any, collection: saved || undefined, offset: page * 100, limit: 100 }), [q, kinds, stage, dist, rMin, rMax, pMin, pMax, sort, saved, page])
  const [data, reload, busy] = useLoad(() => call('lab.feed', query), [JSON.stringify(query)])
  const toggleSave = async (k: string, on: boolean) => (await call('lab.save', k, on), reload())
  const inp = (v: string, set: (s: string) => void, ph: string, w = '!w-20') => <input value={v} onChange={(e) => (set(e.target.value), setPage(0))} placeholder={ph} className={`hud-input ${w} !py-0.5 text-[12px]`} />
  return (
    <div className="space-y-3 p-4">
      <Panel title={title} right={<span className="text-[11px] text-faint">{busy ? <Loader2 size={12} className="animate-spin" /> : data ? `${data.total.toLocaleString()} objects` : ''}</span>}>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]" data-testid="lab-filters">
          <div className="relative">
            <Search size={12} className="absolute top-1.5 left-2 text-faint" />
            <input value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} placeholder="Name, host star, TIC/KIC" className="hud-input !w-56 !py-0.5 !pl-6 text-[12px]" data-testid="lab-search" />
          </div>
          {!preset?.kinds &&
            (['confirmed', 'toi', 'koi', 'jarvis'] as TargetKind[]).map((k) => (
              <label key={k} className="flex items-center gap-1 text-muted">
                <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => (setKinds((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k))), setPage(0))} /> {k === 'confirmed' ? 'Confirmed' : k === 'toi' ? 'TESS' : k === 'koi' ? 'Kepler' : 'JARVIS'}
              </label>
            ))}
          <select value={stage} onChange={(e) => (setStage(e.target.value as Stage | ''), setPage(0))} className="hud-input !w-40 !py-0.5 text-[12px]" data-testid="lab-stage-filter">
            <option value="">All statuses</option>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]}
              </option>
            ))}
          </select>
          {inp(dist, setDist, 'Max pc')}
          {inp(rMin, setRMin, 'R⊕ min')}
          {inp(rMax, setRMax, 'R⊕ max')}
          {inp(pMin, setPMin, 'P min d')}
          {inp(pMax, setPMax, 'P max d')}
          <select value={sort} onChange={(e) => setSort(e.target.value)} className="hud-input !w-40 !py-0.5 text-[12px]" data-testid="lab-sort">
            <option value="significance">Scientific significance</option>
            <option value="habitability">Habitability index</option>
            <option value="distance">Nearest first</option>
            <option value="recent">Newest first</option>
            <option value="radius">Smallest first</option>
            <option value="period">Shortest period</option>
          </select>
          <label className="flex items-center gap-1 text-muted">
            <input type="checkbox" checked={saved} onChange={(e) => (setSaved(e.target.checked), setPage(0))} /> My collection
          </label>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-[12px]" data-testid="lab-feed">
            <thead className="text-left text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <th className="w-6" />
                <th className="w-6" title="Compare" />
                <th>Object</th>
                <th>Host star</th>
                <th>Status</th>
                <th className="text-right">Distance</th>
                <th className="text-right">Radius</th>
                <th className="text-right">Period</th>
                <th>Discovery</th>
                <th className="text-right" title="Habitability-research index (confidence-weighted)">Hab.</th>
                <th className="text-right" title="Scientific significance">Sig.</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((r: any) => (
                <tr key={r.key} className="cursor-pointer border-t border-white/5 hover:bg-white/5" onClick={() => open(r.key)}>
                  <td onClick={(e) => (e.stopPropagation(), void toggleSave(r.key, !r.saved))} title={r.saved ? 'Remove from your collection' : 'Save to your collection'}>
                    {r.saved ? <BookmarkCheck size={13} className="text-[#b68cff]" /> : <Bookmark size={13} className="text-faint" />}
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={cmp.includes(r.key)} onChange={(e) => setCmp((c) => (e.target.checked ? [...c, r.key].slice(-6) : c.filter((x) => x !== r.key)))} aria-label={`Compare ${r.name}`} />
                  </td>
                  <td className="py-[3px] text-ink">
                    {r.name} <span className="text-[10px] text-faint">{r.kind === 'confirmed' ? '' : r.kind.toUpperCase()}</span>
                  </td>
                  <td className="max-w-[140px] truncate text-muted" title={r.host ?? ''}>
                    {r.host ?? '—'} {r.spectype ? <span className="text-faint">{r.spectype}</span> : null}
                  </td>
                  <td>
                    <StageBadge s={r.stage} src={r.stageSource} />
                  </td>
                  <td className="text-right tabular-nums text-muted">{r.distPc !== null ? `${r.distPc.toFixed(1)} pc` : '—'}</td>
                  <td className="text-right tabular-nums">{f(r.radius, 2, ' R⊕')}</td>
                  <td className="text-right tabular-nums text-muted">{f(r.period, r.period !== null && r.period < 10 ? 2 : 0, ' d')}</td>
                  <td className="max-w-[150px] truncate text-[11px] text-faint" title={`${r.method ?? ''} · ${r.facility ?? ''} · ${r.source}`}>
                    {r.method ?? '—'}
                    {r.discovered ? ` · ${String(r.discovered).slice(0, 4)}` : ''}
                  </td>
                  <td className="text-right tabular-nums" title={`confidence ${Math.round(r.habConfidence * 100)}%`}>
                    <span className={r.inHz ? 'text-ok' : ''}>{r.habitability ?? '—'}</span>
                  </td>
                  <td className="text-right tabular-nums text-accent">{r.significance}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.rows.length && <p className="p-3 text-[12px] text-muted">Nothing matches these filters.</p>}
        </div>
        {data && data.total > 100 && (
          <div className="mt-2 flex items-center gap-2 text-[12px] text-muted">
            <button className="hud-btn !py-0.5" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              ← Previous
            </button>
            {page * 100 + 1}–{Math.min(data.total, (page + 1) * 100)} of {data.total.toLocaleString()}
            <button className="hud-btn !py-0.5" disabled={(page + 1) * 100 >= data.total} onClick={() => setPage((p) => p + 1)}>
              Next →
            </button>
          </div>
        )}
      </Panel>
      {cmp.length >= 2 && <Compare keys={cmp} open={open} clear={() => setCmp([])} />}
    </div>
  )
}

function Compare({ keys, open, clear }: { keys: string[]; open: (k: string) => void; clear: () => void }) {
  const [rows] = useLoad(() => call('lab.compare', keys), [keys.join('|')])
  const lines: [string, (x: any) => ReactNode][] = [
    ['Status', (x) => <StageBadge s={x.target.stage} />],
    ['Radius', (x) => f(x.target.radius, 2, ' R⊕')],
    ['Mass', (x) => f(x.target.mass, 2, ' M⊕')],
    ['Period', (x) => f(x.target.period, 2, ' d')],
    ['Insolation', (x) => <span className={BASIS_TONE[x.habitability.insol.basis]}>{f(x.habitability.insol.v, 2, ' S⊕')}</span>],
    ['Eq. temperature', (x) => <span className={BASIS_TONE[x.habitability.eqTemp.basis]}>{f(x.habitability.eqTemp.v, 0, ' K')}</span>],
    ['In habitable zone', (x) => (x.habitability.inHz === null ? '—' : x.habitability.inHz ? 'yes' : 'no')],
    ['Rocky', (x) => x.habitability.rocky],
    ['Host star', (x) => `${x.target.spectype ?? ''} ${f(x.target.teff, 0, ' K')}`],
    ['Distance', (x) => ly(x.target.distPc)],
    ['Habitability index', (x) => `${x.habitability.score ?? '—'} (${Math.round(x.habitability.confidence * 100)}%)`],
    ['Significance', (x) => x.significance.score],
    ['Missing', (x) => <span className="text-faint">{x.habitability.missing.join(', ') || 'nothing'}</span>]
  ]
  return (
    <Panel title={`Comparing ${keys.length} candidates`} right={<button className="text-[11px] text-faint hover:text-ink" onClick={clear}>Clear</button>}>
      <div className="overflow-x-auto" data-testid="lab-compare">
        <table className="w-full text-[12px]">
          <thead>
            <tr>
              <th />
              {(rows ?? []).map((x: any) => (
                <th key={x.target.key} className="px-2 text-left">
                  <button className="text-accent hover:underline" onClick={() => open(x.target.key)}>
                    {x.target.name}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map(([label, fn]) => (
              <tr key={label} className="border-t border-white/5">
                <td className="py-0.5 pr-2 text-faint">{label}</td>
                {(rows ?? []).map((x: any) => (
                  <td key={x.target.key} className="px-2">
                    {fn(x)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function Pick({ open }: { open: (k: string) => void }) {
  return (
    <div className="p-6 text-center text-[13px] text-muted">
      <FlaskConical size={30} className="mx-auto mb-2 text-[#b68cff]" />
      Open a candidate from the Discovery Feed, the Habitability Index or a mission to investigate it here.
      <div className="mt-3">
        <button className="hud-btn" onClick={() => void call('lab.weekly').then((w) => w && open(w.key))}>
          Open this week’s most interesting candidate
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- candidate laboratory
function Laboratory({ k, open }: { k: string; open: (k: string) => void }) {
  const tick = useScienceTick()
  const [d, reload] = useLoad(() => call('lab.detail', k), [k, tick])
  const [sub, setSub] = useState<'overview' | 'analysis' | 'habitability' | 'conclusions' | 'history'>('overview')
  if (!d) return <p className="flex items-center gap-2 p-5 text-[13px] text-muted"><Loader2 size={14} className="animate-spin" /> Opening the laboratory…</p>
  const t = d.target
  return (
    <div className="space-y-3 p-4" data-testid="lab-candidate">
      <div className="flex flex-wrap items-center gap-3">
        <Orbit size={22} className="text-[#b68cff]" />
        <div>
          <div className="font-display text-[20px] leading-tight text-ink" data-testid="lab-name">
            {t.name}
          </div>
          <div className="text-[12px] text-muted">
            {d.kindLabel}
            {t.host ? ` · ${t.host}` : ''}
            {t.confirmedAs ? ` · same object as ${t.confirmedAs}` : ''}
          </div>
        </div>
        <StageBadge s={t.stage} src={t.stageSource} />
        <span className="ml-auto flex gap-1.5">
          <button className="hud-btn flex items-center gap-1 !py-0.5 text-[11px]" onClick={async () => (await call('lab.save', k, !d.saved), reload())} data-testid="lab-save">
            {d.saved ? <BookmarkCheck size={12} /> : <Bookmark size={12} />} {d.saved ? 'In your collection' : 'Save'}
          </button>
          <a className="hud-btn flex items-center gap-1 !py-0.5 text-[11px]" href={d.sourceUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={12} /> Source
          </a>
        </span>
      </div>
      <div className="flex gap-1 border-b border-white/10 text-[12px]">
        {(['overview', 'analysis', 'habitability', 'conclusions', 'history'] as const).map((s) => (
          <button key={s} onClick={() => setSub(s)} data-testid={`lab-sub-${s}`} className={`px-3 py-1.5 capitalize ${sub === s ? 'border-b-2 border-accent text-ink' : 'text-muted hover:text-ink'}`}>
            {s === 'analysis' ? 'Scientific analysis' : s === 'conclusions' ? 'Research conclusions' : s === 'history' ? 'Classification history' : s}
          </button>
        ))}
      </div>
      {sub === 'overview' && <LabOverview d={d} open={open} />}
      {sub === 'analysis' && <LabAnalysis d={d} />}
      {sub === 'habitability' && <LabHabitability d={d} />}
      {sub === 'conclusions' && <LabConclusions d={d} reload={reload} />}
      {sub === 'history' && <LabHistory d={d} reload={reload} />}
    </div>
  )
}

const Row = ({ k, v, basis, note }: { k: string; v: ReactNode; basis?: string; note?: string }) => (
  <div className="flex items-baseline gap-2 border-t border-white/5 py-[3px] text-[12.5px]" title={note}>
    <span className="w-44 shrink-0 text-faint">{k}</span>
    <span className="text-ink">{v}</span>
    {basis && <span className={`ml-auto text-[10px] uppercase ${BASIS_TONE[basis]}`}>{basis}</span>}
  </div>
)
const mb = (v: unknown) => (v === null || v === undefined ? 'unknown' : 'measured')

function LabOverview({ d, open }: { d: any; open: (k: string) => void }) {
  const t = d.target
  const h = d.habitability
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-3">
        <Panel title="Candidate profile">
          <Row k="Identifier" v={t.name} basis="measured" />
          {t.tic && <Row k="TESS Input Catalog" v={`TIC ${t.tic}`} />}
          {t.kic && <Row k="Kepler Input Catalog" v={`KIC ${t.kic}`} />}
          <Row k="Archive disposition" v={t.disposition ?? '—'} />
          <Row k="Radius" v={f(t.radius, 2, ' R⊕') + (t.radiusErr ? ` (+${f(t.radiusErr[0])}/${f(t.radiusErr[1])})` : '')} basis={mb(t.radius)} />
          <Row k="Mass" v={f(t.mass, 2, ' M⊕') + (t.massProv ? ` (${t.massProv})` : '')} basis={mb(t.mass)} />
          <Row k="Bulk density" v={f(h.density.v, 2, ' g/cm³')} basis={h.density.basis} note={h.density.note} />
          <Row k="Equilibrium temperature" v={f(h.eqTemp.v, 0, ' K')} basis={h.eqTemp.basis} note={h.eqTemp.note} />
          <Row k="Source" v={<span className="text-[11.5px]">{d.source}</span>} />
        </Panel>
        <Panel title="Host star">
          <Row k="Name" v={t.host ?? '—'} />
          <Row k="Spectral type" v={t.spectype ?? '—'} basis={mb(t.spectype)} />
          <Row k="Temperature" v={f(t.teff, 0, ' K')} basis={mb(t.teff)} />
          <Row k="Radius" v={f(t.rStar, 2, ' R☉')} basis={mb(t.rStar)} />
          <Row k="Mass" v={f(t.mStar, 2, ' M☉')} basis={mb(t.mStar)} />
          <Row k="Luminosity" v={t.logLum !== null ? `${(10 ** t.logLum).toFixed(3)} L☉` : '—'} basis={mb(t.logLum)} />
          <Row k="Distance" v={ly(t.distPc)} basis={mb(t.distPc)} />
          {t.tmag !== null && <Row k="TESS magnitude" v={f(t.tmag, 2)} basis="measured" />}
          {t.nPlanets !== null && <Row k="Planets in the system" v={t.nPlanets} basis="measured" />}
        </Panel>
        <Panel title="Discovery history">
          <Row k="Method" v={t.method ?? '—'} />
          <Row k="Facility / mission" v={t.facility ?? '—'} />
          <Row k="Year / date" v={t.discovered ?? t.year ?? '—'} />
          {t.reference && <Row k="Reference" v={t.reference} />}
          {t.updated && <Row k="Last archive update" v={String(t.updated).slice(0, 10)} />}
        </Panel>
      </div>
      <div className="space-y-3">
        <Panel title="Star system">
          <SystemDiagram d={d} open={open} />
        </Panel>
        <Panel title="Orbit">
          <Row k="Orbital period" v={f(t.period, 4, ' days')} basis={mb(t.period)} />
          <Row k="Semi-major axis" v={f(t.a, 4, ' AU')} basis={mb(t.a)} />
          <Row k="Eccentricity" v={f(t.ecc, 3)} basis={mb(t.ecc)} />
          <Row k="Insolation" v={f(h.insol.v, 2, ' S⊕')} basis={h.insol.basis} note={h.insol.note} />
          {t.durationH !== null && <Row k="Transit duration" v={f(t.durationH, 2, ' h')} basis="measured" />}
          {t.depthPpm !== null && <Row k="Transit depth" v={f(t.depthPpm, 0, ' ppm')} basis="measured" />}
        </Panel>
        {d.siblings.length > 0 && (
          <Panel title="Other objects at this star">
            {d.siblings.map((s: any) => (
              <button key={s.key} className="flex w-full items-center gap-2 py-0.5 text-left text-[12px] hover:text-ink" onClick={() => open(s.key)}>
                <span className="text-ink/90">{s.name}</span>
                <span className="text-faint">{f(s.period, 2, ' d')}</span>
                <span className="ml-auto">
                  <StageBadge s={s.stage} />
                </span>
              </button>
            ))}
          </Panel>
        )}
      </div>
    </div>
  )
}

/** Top-down diagram of the system: star, conservative habitable zone (from luminosity), and orbits (to scale). */
function SystemDiagram({ d, open }: { d: any; open: (k: string) => void }) {
  const t = d.target
  const L = t.logLum !== null ? 10 ** t.logLum : t.rStar !== null && t.teff !== null ? t.rStar ** 2 * (t.teff / 5772) ** 4 : null
  const hz = d.habitability.hz
  const aOf = (x: any): number | null => x.a ?? (x.period && t.mStar ? Math.cbrt(t.mStar * (x.period / 365.25) ** 2) : null)
  const orbits = [{ key: t.key, name: t.name, a: aOf(t), self: true }, ...d.siblings.filter((s: any) => s.period).map((s: any) => ({ key: s.key, name: s.name, a: aOf(s), self: false }))].filter((o) => o.a !== null) as { key: string; name: string; a: number; self: boolean }[]
  const hzIn = L !== null && hz ? Math.sqrt(L / hz.inner) : null
  const hzOut = L !== null && hz ? Math.sqrt(L / hz.outer) : null
  const maxA = Math.max(...orbits.map((o) => o.a), hzOut ?? 0, 0.01) * 1.15
  if (!orbits.length && !hzOut) return <p className="text-[12px] text-muted">Orbit size unknown (needs the semi-major axis, or period and star mass).</p>
  const R = 120
  const sc = (a: number) => (a / maxA) * R
  return (
    <div>
      <svg viewBox="-130 -130 260 260" className="mx-auto w-full max-w-[300px]" data-testid="lab-system">
        <defs>
          <radialGradient id="star"><stop offset="0%" stopColor="#fff6d8" /><stop offset="100%" stopColor={t.teff && t.teff < 4000 ? '#ff8a4c' : t.teff && t.teff > 6500 ? '#9fc8ff' : '#ffd36b'} stopOpacity="0" /></radialGradient>
        </defs>
        {hzIn !== null && hzOut !== null && (
          <circle r={(sc(hzIn) + sc(hzOut)) / 2} fill="none" stroke="#2ee59d" strokeOpacity={0.18} strokeWidth={Math.max(1, sc(hzOut) - sc(hzIn))}>
            <title>Conservative habitable zone {hzIn.toFixed(3)}–{hzOut.toFixed(3)} AU (estimated)</title>
          </circle>
        )}
        <circle r={9} fill="url(#star)" />
        {orbits.map((o, i) => (
          <g key={o.key} className="cursor-pointer" onClick={() => !o.self && open(o.key)}>
            <circle r={sc(o.a)} fill="none" stroke={o.self ? '#b68cff' : '#5fa8d8'} strokeOpacity={o.self ? 0.9 : 0.35} strokeWidth={o.self ? 1.2 : 0.7} />
            <circle cx={sc(o.a) * Math.cos(i * 1.7)} cy={sc(o.a) * Math.sin(i * 1.7)} r={o.self ? 4 : 2.5} fill={o.self ? '#d9c2ff' : '#8fc7ef'}>
              <title>{o.name}: {o.a.toFixed(4)} AU</title>
            </circle>
          </g>
        ))}
      </svg>
      <p className="text-center text-[10.5px] text-faint">To scale · green band: conservative habitable zone (estimated from luminosity) · violet: this object</p>
    </div>
  )
}

function LabAnalysis({ d }: { d: any }) {
  const t = d.target
  const flags = t.fpFlags
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Observational evidence">
        <ul className="space-y-1 text-[12.5px]" data-testid="lab-evidence">
          {d.evidence.map((e: any) => (
            <li key={e.id} className="flex gap-2">
              <span className="shrink-0 font-mono text-[11px] text-accent">{e.id}</span>
              <span className="text-ink/90">
                {e.text} <span className="text-[11px] text-faint">— {e.url ? <a className="underline" href={e.url} target="_blank" rel="noreferrer">{e.source}</a> : e.source}</span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="space-y-3">
        <Panel title="False-positive indicators">
          {flags ? (
            <div className="text-[12.5px]">
              {[
                ['Not transit-like', flags.nt],
                ['Stellar eclipse (eclipsing binary)', flags.ss],
                ['Centroid offset (signal from another star)', flags.co],
                ['Ephemeris match (contamination)', flags.ec]
              ].map(([l, v]) => (
                <Row key={l as string} k={l as string} v={v ? <span className="text-crimson">flagged</span> : <span className="text-ok">clear</span>} basis="measured" />
              ))}
              {t.koiScore !== null && <Row k="Kepler disposition score" v={f(t.koiScore, 2)} basis="measured" />}
              {t.snr !== null && <Row k="Transit model SNR" v={f(t.snr, 1)} basis="measured" />}
            </div>
          ) : d.jarvis ? (
            <div className="space-y-1 text-[12px]">
              {d.jarvis.assessment.checks.map((c: any) => (
                <div key={c.id} className="flex gap-2 border-t border-white/5 py-0.5">
                  <span className={c.result === 'pass' ? 'text-ok' : c.result === 'fail' ? 'text-crimson' : c.result === 'warn' ? 'text-amber' : 'text-faint'}>{c.result}</span>
                  <span className="text-ink/90">{c.label}</span>
                  <span className="ml-auto text-faint">{c.value}</span>
                </div>
              ))}
              <p className="text-[11px] text-faint">From JARVIS’s own transit pipeline on TESS light curves ({d.jarvis.nTransits} transits, sectors {d.jarvis.sectors.join(', ')}). Open the JARVIS Transit Search tab for the light curve and folded transit.</p>
            </div>
          ) : (
            <p className="text-[12.5px] text-muted">{t.kind === 'confirmed' ? 'Confirmed planet: vetting is recorded in the discovery paper (see Source).' : t.kind === 'toi' ? `TESS Follow-up Observing Program disposition: “${t.disposition ?? 'none'}” (PC planet candidate, APC ambiguous, KP/CP known/confirmed planet, FP/FA false positive/alarm).` : 'No vetting data available.'}</p>
          )}
        </Panel>
        <Panel title="Data quality and uncertainty">
          <p className="text-[12.5px] text-muted">
            {d.habitability.missing.length ? `Not measured: ${d.habitability.missing.join(', ')}.` : 'All key properties have catalogue values.'} {t.radiusErr ? `Radius uncertainty +${f(t.radiusErr[0])}/${f(t.radiusErr[1])} R⊕.` : ''} Data confidence {Math.round(d.habitability.confidence * 100)}%.
          </p>
          <p className="mt-1 text-[11.5px] text-faint">Stellar activity: {t.teff !== null && t.teff < 3900 ? 'M dwarfs are often active (flares, starspots) — spots can mimic or distort transit depths.' : 'no activity indicators in the catalogue; check the discovery paper.'}</p>
        </Panel>
        <Panel title={`Independent observations and research (${d.literature.length})`}>
          {d.literature.length ? (
            d.literature.map((l: any) => (
              <a key={l.id} href={l.url} target="_blank" rel="noreferrer" className="block truncate py-0.5 text-[12px] text-ink/90 hover:text-accent">
                {l.title} <span className="text-faint">· {l.source} {l.published ? l.published.slice(0, 4) : ''}</span>
              </a>
            ))
          ) : (
            <p className="text-[12px] text-muted">No papers about this object in JARVIS’s literature index yet (it grows as Planet Discovery reads arXiv and NASA reports).</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

function LabHabitability({ d }: { d: any }) {
  const h = d.habitability
  return (
    <div className="grid gap-3 xl:grid-cols-[320px_minmax(0,1fr)]">
      <Panel title="Habitability-research index">
        <div className="text-center" data-testid="lab-hab-score">
          <div className={`font-display text-[44px] leading-none ${h.score === null ? 'text-faint' : h.score >= 70 ? 'text-ok' : h.score >= 45 ? 'text-amber' : 'text-muted'}`}>{h.score ?? '—'}</div>
          <div className="text-[11px] text-faint">of 100 · confidence {Math.round(h.confidence * 100)}%</div>
          <div className="mt-2 text-[12px] text-muted">
            Habitable zone: {h.inHz === null ? 'unknown' : h.inHz ? <span className="text-ok">inside (conservative)</span> : 'outside'} · rocky: {h.rocky}
          </div>
        </div>
        <p className="mt-3 rounded border border-amber/30 bg-amber/5 p-2 text-[11.5px] text-amber">{h.disclaimer}</p>
        {h.missing.length > 0 && <p className="mt-2 text-[11.5px] text-faint">Missing: {h.missing.join(', ')}</p>}
      </Panel>
      <Panel title="Components">
        {h.parts.map((p: any) => (
          <div key={p.id} className="border-t border-white/5 py-1.5 text-[12.5px]">
            <div className="flex items-center gap-2">
              <span className="w-52 text-ink">{HAB_LABEL[p.id as keyof typeof HAB_LABEL]}</span>
              <div className="h-1.5 flex-1 rounded bg-white/5">{p.score !== null && <div className="h-1.5 rounded bg-gradient-to-r from-accent to-[#b68cff]" style={{ width: `${p.score * 100}%` }} />}</div>
              <span className="w-10 text-right tabular-nums">{p.score === null ? '—' : Math.round(p.score * 100)}</span>
              <span className={`w-16 text-right text-[10px] uppercase ${BASIS_TONE[p.basis]}`}>{p.basis}</span>
            </div>
            <div className="text-[11.5px] text-muted">{p.detail}</div>
          </div>
        ))}
        <p className="mt-2 text-[11px] text-faint">Potential for liquid water depends on an atmosphere, which is rarely measured; equilibrium temperature ignores greenhouse warming. Composition from density requires both mass and radius.</p>
      </Panel>
    </div>
  )
}

function LabConclusions({ d, reload }: { d: any; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [rep, setRep] = useState<{ title: string; body: string; ai: boolean } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const aiReady = useStore((s) => s.provider?.state === 'online')
  const gen = async (ai: boolean) => {
    setBusy(true)
    try {
      const r = await call('lab.report', d.target.key, ai)
      setRep(r)
      reload()
      if (ai && !r.ai) toast('AI was not available; this is the evidence-based report.', 'warn')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (d.reports[0]) void call('lab.reportGet', d.reports[0].id).then((r) => r && setRep(r))
  }, [d.target.key]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn primary flex items-center gap-1" disabled={busy} onClick={() => void gen(false)} data-testid="lab-report">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <FileDown size={12} />} Generate evidence report
        </button>
        <button className="hud-btn flex items-center gap-1" disabled={busy || !aiReady} title={aiReady ? 'Uses your AI provider; every paragraph must cite the evidence' : 'Connect an AI provider in Settings'} onClick={() => void gen(true)}>
          <Sparkles size={12} /> AI research conclusions
        </button>
        {rep && (
          <button className="hud-btn flex items-center gap-1" onClick={() => void pdf(rep.title, rep.body, ref.current)} data-testid="lab-pdf">
            <FileDown size={12} /> Export PDF
          </button>
        )}
        <span className="text-[11px] text-faint">Every statement cites numbered evidence [E#] from Scientific analysis.</span>
      </div>
      {rep ? (
        <Panel title={rep.ai ? 'Research conclusions (AI-drafted from cited evidence)' : 'Research report (evidence-based)'}>
          <div ref={ref} data-testid="lab-report-body">
            <Md text={rep.body} />
          </div>
        </Panel>
      ) : (
        <p className="text-[12.5px] text-muted">No report yet for this candidate.</p>
      )}
    </div>
  )
}

function LabHistory({ d, reload }: { d: any; reload: () => void }) {
  const [to, setTo] = useState<Stage>(d.target.stage)
  const [reason, setReason] = useState('')
  const arch = d.archiveStage as Stage | null
  const allowed = STAGES.filter((s) => (s === 'confirmed' ? arch === 'confirmed' : arch !== 'confirmed'))
  const set = async () => {
    try {
      await call('lab.setStage', d.target.key, to, reason)
      setReason('')
      toast(`Status: ${STAGE_LABEL[to]}`)
      reload()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="grid gap-3 xl:grid-cols-[400px_minmax(0,1fr)]">
      <div className="space-y-3">
        {d.recommendation && (
          <Panel title="JARVIS recommends">
            <div className="text-[12.5px]" data-testid="lab-recommendation">
              <div>
                Move to <StageBadge s={d.recommendation.to} /> <span className="text-faint">({Math.round(d.recommendation.confidence * 100)}% confidence)</span>
              </div>
              <ul className="mt-1 text-muted">{d.recommendation.reasons.map((r: string) => <li key={r}>• {r}</li>)}</ul>
              <button className="hud-btn primary mt-2 !py-0.5" onClick={async () => (await call('lab.acceptRecommendation', d.target.key).catch((e) => toast(errText(e), 'error')), reload())} data-testid="lab-accept">
                <CheckCircle2 size={12} className="mr-1 inline" /> Accept recommendation
              </button>
            </div>
          </Panel>
        )}
        <Panel title="Set classification">
          {arch === 'confirmed' ? (
            <p className="text-[12.5px] text-ok">Confirmed in the NASA Exoplanet Archive{d.target.kind !== 'confirmed' ? ' (or by the TESS follow-up working group)' : ''}. Confirmation comes only from authoritative records.</p>
          ) : (
            <div className="space-y-1.5 text-[12.5px]">
              <select value={to} onChange={(e) => setTo(e.target.value as Stage)} className="hud-input !py-0.5" data-testid="lab-stage-select">
                {allowed.map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABEL[s]}
                  </option>
                ))}
              </select>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason / evidence (kept in history)" className="hud-input !py-0.5" data-testid="lab-stage-reason" />
              <button className="hud-btn !py-0.5" disabled={to === d.target.stage} onClick={() => void set()} data-testid="lab-stage-set">
                Set status
              </button>
              <p className="text-[11px] text-faint">“Confirmed Planet” is not available: JARVIS never confirms a planet itself.</p>
            </div>
          )}
        </Panel>
      </div>
      <Panel title="Classification history">
        {d.history.length ? (
          d.history.map((h: any, i: number) => (
            <div key={i} className="border-t border-white/5 py-1 text-[12.5px]">
              <span className="text-faint">{new Date(h.at).toLocaleString()}</span> · {h.fromStage ? STAGE_LABEL[h.fromStage as Stage] : '—'} → <span className="text-ink">{STAGE_LABEL[h.toStage as Stage]}</span> <span className="text-faint">by {h.actor}</span>
              {h.reason && <div className="text-muted">{h.reason}</div>}
            </div>
          ))
        ) : (
          <p className="text-[12.5px] text-muted">Status so far: {STAGE_LABEL[d.target.stage as Stage]} ({d.target.stageSource === 'archive' ? 'from the archive' : d.target.stageSource === 'jarvis-pipeline' ? 'from JARVIS’s transit pipeline' : 'default for new catalogue entries'}). Changes you make appear here.</p>
        )}
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- habitability index
function HabIndex({ open }: { open: (k: string) => void }) {
  const [w, setW] = useState<Weights | null>(null)
  const [minConf, setMinConf] = useState(0.5)
  const [data, reload] = useLoad(() => call('lab.habitability', { minConfidence: minConf, limit: 150 }), [minConf])
  useEffect(() => {
    void call('lab.weights').then(setW, () => undefined)
  }, [])
  const save = async (next: Weights) => {
    setW(next)
    await call('lab.setWeights', next)
    reload()
  }
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[300px_minmax(0,1fr)]">
      <Panel title="Weights (transparent model)">
        {w &&
          HAB_COMPONENTS.map((c) => (
            <label key={c} className="block py-1 text-[12px]">
              <span className="flex text-muted">
                {HAB_LABEL[c]} <span className="ml-auto tabular-nums text-ink">{w[c]}</span>
              </span>
              <input type="range" min={0} max={5} step={0.5} value={w[c]} onChange={(e) => void save({ ...w, [c]: Number(e.target.value) })} className="w-full" data-testid={`lab-weight-${c}`} />
            </label>
          ))}
        <button className="mt-1 text-[11px] text-accent hover:underline" onClick={() => void save(DEFAULT_WEIGHTS)}>
          Reset to defaults
        </button>
        <label className="mt-3 block text-[12px] text-muted">
          Minimum data confidence {Math.round(minConf * 100)}%
          <input type="range" min={0} max={0.9} step={0.05} value={minConf} onChange={(e) => setMinConf(Number(e.target.value))} className="w-full" />
        </label>
        <p className="mt-2 text-[11px] text-faint">Score = weighted average of the components that are known; unknown components are left out (never guessed) and lower the confidence. Habitable zone: Kopparapu et al. 2014.</p>
      </Panel>
      <Panel title="Habitability Index" right={<span className="text-[11px] text-amber">{data?.disclaimer}</span>}>
        <table className="w-full text-[12px]" data-testid="lab-hab-index">
          <thead className="text-left text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <th>#</th>
              <th>Object</th>
              <th>Status</th>
              <th className="text-right">Score</th>
              <th className="text-right">Confidence</th>
              <th className="text-right">Radius</th>
              <th className="text-right">Teq</th>
              <th>HZ</th>
              <th>Missing</th>
            </tr>
          </thead>
          <tbody>
            {(data?.rows ?? []).map((r: any, i: number) => (
              <tr key={r.key} className="cursor-pointer border-t border-white/5 hover:bg-white/5" onClick={() => open(r.key)}>
                <td className="text-faint">{i + 1}</td>
                <td className="text-ink">{r.name}</td>
                <td>
                  <StageBadge s={r.stage} />
                </td>
                <td className="text-right font-display text-[14px] text-ok">{r.score}</td>
                <td className="text-right tabular-nums text-muted">{Math.round(r.confidence * 100)}%</td>
                <td className="text-right tabular-nums">{f(r.radius, 2)}</td>
                <td className={`text-right tabular-nums ${BASIS_TONE[r.eqTemp.basis]}`}>{f(r.eqTemp.v, 0)}</td>
                <td>{r.inHz ? <span className="text-ok">●</span> : r.inHz === false ? '○' : '—'}</td>
                <td className="max-w-[200px] truncate text-[11px] text-faint">{r.missing.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- missions
function Missions({ open }: { open: (k: string) => void }) {
  const tick = useScienceTick()
  const [list, reload] = useLoad(() => call('lab.missions'), [tick])
  const [tpl] = useLoad(() => call('lab.templates'))
  const [sugg] = useLoad(() => call('lab.suggest'))
  const [text, setText] = useState('')
  const [sel, setSel] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const reportRef = useRef<HTMLDivElement>(null)
  const start = async (o: { template?: string; text?: string }) => {
    setBusy(true)
    try {
      const m = await call('lab.createMission', o)
      setSel(m.id)
      setText('')
      reload()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (list?.some((m: any) => m.status === 'running' || m.status === 'queued')) {
      const t = setTimeout(reload, 1500)
      return () => clearTimeout(t)
    }
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps
  const m = (list ?? []).find((x: any) => x.id === sel) ?? (list ?? [])[0]
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-3">
        <Panel title="New research mission">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="e.g. “Find rocky planets within 50 light-years that might have liquid water”" className="hud-input w-full text-[12.5px]" data-testid="lab-mission-text" />
          <button className="hud-btn primary mt-1 w-full" disabled={busy || text.trim().length < 5} onClick={() => void start({ text })} data-testid="lab-mission-start">
            {busy ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : <Rocket size={12} className="mr-1 inline" />} Plan and run
          </button>
          <div className="mt-2 text-[10px] tracking-[0.18em] text-faint uppercase">Templates</div>
          {(tpl ?? []).map((t: any) => (
            <button key={t.id} className="block w-full border-t border-white/5 py-1 text-left text-[12px] hover:text-ink" onClick={() => void start({ template: t.id })} data-testid={`lab-template-${t.id}`}>
              <span className="text-ink">{t.title}</span>
              <span className="block text-[11px] text-muted">{t.objective}</span>
            </button>
          ))}
          {(sugg ?? []).length > 0 && <div className="mt-2 text-[10px] tracking-[0.18em] text-faint uppercase">Suggested by JARVIS</div>}
          {(sugg ?? []).map((x) => (
            <button key={x.title} className="block w-full border-t border-white/5 py-1 text-left text-[12px] hover:text-ink" onClick={() => void start(x.template ? { template: x.template } : { text: x.text })}>
              <span className="text-[#b68cff]">{x.title}</span>
              <span className="block text-[11px] text-muted">{x.why}</span>
            </button>
          ))}
        </Panel>
        <Panel title="Missions">
          {(list ?? []).map((x: any) => (
            <button key={x.id} onClick={() => setSel(x.id)} className={`block w-full border-t border-white/5 px-1 py-1 text-left text-[12px] ${m?.id === x.id ? 'bg-accent-soft' : 'hover:bg-white/5'}`}>
              <span className="text-ink">{x.title}</span>
              <span className={`block text-[11px] ${x.status === 'failed' ? 'text-crimson' : x.status === 'done' ? 'text-ok' : 'text-accent'}`}>
                {x.status === 'running' || x.status === 'queued' ? `Running… ${Math.round(x.progress * 100)}%` : x.status === 'done' ? `${x.findings.length} findings · ${x.investigated.toLocaleString()} examined` : x.status}
              </span>
            </button>
          ))}
          {list && !list.length && <p className="text-[12px] text-muted">No missions yet.</p>}
        </Panel>
      </div>
      {m ? (
        <Panel
          title={m.title}
          right={
            <>
              {m.report && (
                <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void pdf(m.title, m.report, reportRef.current)}>
                  <FileDown size={11} className="mr-1 inline" /> PDF
                </button>
              )}
              <button className="hud-btn !py-0.5 text-[11px]" onClick={async () => (await call('lab.rerunMission', m.id), reload())}>
                <RefreshCw size={11} className="mr-1 inline" /> Re-run
              </button>
              <button className="hud-btn !py-0.5 text-[11px]" onClick={async () => window.confirm('Delete this mission?') && (await call('lab.deleteMission', m.id), setSel(null), reload())}>
                <Trash2 size={11} />
              </button>
            </>
          }
        >
          <div className="space-y-2 text-[12.5px]" data-testid="lab-mission">
            <div className="text-muted">
              <b className="text-ink">Objective.</b> {m.objective}
            </div>
            <div className="text-muted">
              <b className="text-ink">Methodology.</b> {m.method}
            </div>
            <div className="h-1.5 rounded bg-white/5">
              <div className="h-1.5 rounded bg-gradient-to-r from-accent to-[#b68cff] transition-all" style={{ width: `${m.progress * 100}%` }} />
            </div>
            {m.error && <p className="text-crimson">{m.error}</p>}
            {m.findings.map((x: any, i: number) => (
              <button key={x.key} onClick={() => open(x.key)} className="block w-full border-t border-white/5 py-1 text-left hover:bg-white/5">
                <span className="text-faint">{i + 1}.</span> <span className="text-ink">{x.name}</span> <span className="text-[11.5px] text-muted">— {x.why.join('; ')}</span>
              </button>
            ))}
            {m.report && (
              <details className="pt-1">
                <summary className="cursor-pointer text-accent">Final research report</summary>
                <div ref={reportRef}>
                  <Md text={m.report} />
                </div>
              </details>
            )}
          </div>
        </Panel>
      ) : (
        <Panel title="Mission">
          <p className="text-[12.5px] text-muted">Start a mission from a template, a suggestion, or your own words. Missions run locally over the catalogue — no paid services.</p>
        </Panel>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- most interesting
function Interesting({ open }: { open: (k: string) => void }) {
  const [w] = useLoad(() => call('lab.weekly'))
  const [arch] = useLoad(() => call('lab.weeklyArchive'))
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Panel
        title={w ? `Most interesting candidate · ${w.week}` : 'Most interesting candidate'}
        right={
          w && (
            <>
              <button className="hud-btn !py-0.5 text-[11px]" onClick={() => open(w.key)}>
                <FlaskConical size={11} className="mr-1 inline" /> Investigate
              </button>
              <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void pdf(`Most interesting candidate ${w.week}`, w.report, ref.current)}>
                <FileDown size={11} className="mr-1 inline" /> PDF
              </button>
            </>
          )
        }
      >
        {w ? (
          <div ref={ref} data-testid="lab-interesting">
            <Md text={w.report} />
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">No selection yet — refresh the catalogues first.</p>
        )}
      </Panel>
      <Panel title="Previous selections">
        {(arch ?? []).map((x: any) => (
          <button key={x.week} onClick={() => open(x.key)} className="block w-full border-t border-white/5 py-1 text-left text-[12px] hover:text-ink">
            <Star size={11} className="mr-1 inline text-[#b68cff]" />
            <span className="text-ink">{x.name}</span> <span className="text-faint">{x.week}</span>
            <span className="block text-[11px] text-muted">{x.reasons.slice(0, 2).join('; ')}</span>
          </button>
        ))}
        <p className="mt-2 text-[11px] text-faint">Chosen weekly from rarity, novelty, habitability-research value and evidence quality — never just the highest habitability score, and never the same object twice.</p>
      </Panel>
    </div>
  )
}

// ---------------------------------------------------------------- archive
function Archive({ open }: { open: (k: string) => void }) {
  const tick = useScienceTick()
  const [reports] = useLoad(() => call('lab.reports'), [tick])
  const [missions] = useLoad(() => call('lab.missions'), [tick])
  const [ov] = useLoad(() => call('lab.overview'), [tick])
  const [rep, setRep] = useState<any>(null)
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className="grid gap-3 p-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-3">
        <Panel title={`Reports (${reports?.length ?? 0})`}>
          {(reports ?? []).map((r: any) => (
            <button key={r.id} onClick={() => void call('lab.reportGet', r.id).then(setRep)} className="block w-full border-t border-white/5 py-1 text-left text-[12px] hover:text-ink" data-testid="lab-archive-report">
              <span className="text-ink">{r.title}</span>
              <span className="block text-[11px] text-faint">
                {new Date(r.at).toLocaleString()}
                {r.ai ? ' · AI-assisted' : ''}
              </span>
            </button>
          ))}
          {reports && !reports.length && <p className="text-[12px] text-muted">No reports yet.</p>}
        </Panel>
        <Panel title="Completed missions">
          {(missions ?? []).filter((m: any) => m.status === 'done').map((m: any) => (
            <div key={m.id} className="border-t border-white/5 py-1 text-[12px]">
              <span className="text-ink">{m.title}</span> <span className="text-faint">{m.findings.length} findings</span>
            </div>
          ))}
        </Panel>
        <Panel title="Classification changes">
          {(ov?.recent ?? []).map((r: any, i: number) => (
            <button key={i} onClick={() => open(r.key)} className="block w-full truncate py-0.5 text-left text-[12px] text-muted hover:text-ink">
              {new Date(r.at).toLocaleDateString()} {r.key.split(':').slice(1).join(':')} → {STAGE_LABEL[r.toStage as Stage]}
            </button>
          ))}
        </Panel>
      </div>
      <Panel title={rep?.title ?? 'Report'} right={rep && <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void pdf(rep.title, rep.body, ref.current)}><FileDown size={11} className="mr-1 inline" /> PDF</button>}>
        {rep ? (
          <div ref={ref}>
            <Md text={rep.body} />
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">Select a report.</p>
        )}
      </Panel>
    </div>
  )
}

