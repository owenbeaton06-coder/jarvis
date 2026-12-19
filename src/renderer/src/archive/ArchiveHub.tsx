import { useEffect, useState, type ReactNode } from 'react'
import { ARC_CATEGORIES, type ArcAnswer, type ArcCategory, type ArcFilter, type ArcFinding, type ArcOverview, type ArcRecord, type ArcRecovery } from '@shared/archiveIntel'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { ArchiveCentre } from './ArchiveCentre'

const TABS = ['Overview', 'Ask', 'Timeline', 'Health', 'Recovery', 'Media'] as const
type Tab = (typeof TABS)[number]
const COLOR: Record<string, string> = { Memory: '#7fd4ff', Project: '#4ade9a', Activity: '#ffcf5f', Media: '#e24d8b', Research: '#b79cff', System: '#8a99ab' }
const fail = (e: unknown) => toast(errText(e), 'warn')
const when = (t: string) => new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
const H = ({ children }: { children: ReactNode }) => <h4 className="mb-2 font-display text-[10px] tracking-[0.22em] text-accent uppercase">{children}</h4>

function Row({ r, open }: { r: ArcRecord; open: (id: number) => void }) {
  return (
    <button onClick={() => open(r.id)} className="block w-full border-b border-white/[0.06] px-2 py-2 text-left hover:bg-white/[0.04]" data-testid="arc-row">
      <div className="flex items-baseline gap-2">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: COLOR[r.category] }} />
        <span className="truncate text-[13px] text-ink">{r.title}</span>
        <span className="ml-auto shrink-0 text-[10.5px] text-faint">{r.source}{r.project ? ` · ${r.project}` : ''} · {when(r.ts)}</span>
      </div>
      {r.excerpt && <div className="mt-0.5 truncate pl-4 text-[11.5px] text-muted">{r.excerpt}</div>}
    </button>
  )
}

function Inspector({ id, open, close }: { id: number; open: (id: number) => void; close: () => void }) {
  const [r, setR] = useState<Awaited<ReturnType<typeof call<'arc.record'>>> | null>(null)
  const load = () => void call('arc.record', id).then(setR, (e) => (fail(e), close()))
  useEffect(load, [id])
  if (!r) return null
  return (
    <aside className="hud-panel flex w-[360px] shrink-0 flex-col overflow-y-auto p-4 scroll-thin" data-testid="arc-inspector">
      <div className="flex gap-2">
        <div className="min-w-0">
          <div className="text-[14px] text-ink">{r.title}</div>
          <div className="text-[10.5px] text-faint">{r.category} · {r.source} #{r.ref}{r.project ? ` · ${r.project}` : ''} · {new Date(r.ts).toLocaleString()}</div>
        </div>
        <button className="ml-auto text-muted" onClick={close} aria-label="Close">×</button>
      </div>
      <div className="mt-3 max-h-56 overflow-y-auto whitespace-pre-wrap text-[12px] text-muted scroll-thin">{r.body || 'No text.'}</div>
      {r.related.length > 0 && (
        <div className="mt-4">
          <H>Connections</H>
          <svg viewBox="-180 -130 360 260" className="w-full" data-testid="arc-graph">
            {r.related.map((x, i) => {
              const a = (i / r.related.length) * Math.PI * 2 - Math.PI / 2, px = Math.cos(a) * 120, py = Math.sin(a) * 92
              return (
                <g key={x.id} className="cursor-pointer" onClick={() => open(x.id)}>
                  <line x1={0} y1={0} x2={px} y2={py} stroke="#2f5f86" />
                  <circle cx={px} cy={py} r={7} fill={COLOR[x.category]} />
                  <text x={px} y={py + 18} textAnchor="middle" fontSize="9" fill="#cfdbea">{x.title.slice(0, 20)}</text>
                  <title>{x.title}</title>
                </g>
              )
            })}
            <circle r={12} fill={COLOR[r.category]} />
          </svg>
          <div className="text-[10px] text-faint">Related by wording and meaning, not a stated link.</div>
          <button className="hud-btn mt-2 !text-[11px]" onClick={() => useStore.setState({ centerView: 'knowledge' })}>Full knowledge graph</button>
        </div>
      )}
      {r.versions.length > 0 && (
        <div className="mt-4">
          <H>Version history</H>
          {r.versions.map((v) => (
            <div key={v.id} className="flex items-center gap-2 py-1 text-[11.5px]">
              <span className="truncate text-muted">{v.text}</span>
              <span className="ml-auto shrink-0 text-faint">{when(v.at)}</span>
              <button className="hud-btn !py-0.5 !text-[10px]" onClick={() => void call('arc.restore', v.id).then(() => (toast('Restored', 'info'), load()), fail)}>Restore</button>
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}

function Ask({ open }: { open: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [f, setF] = useState<ArcFilter>({})
  const [a, setA] = useState<ArcAnswer | null>(null)
  const [hits, setHits] = useState<ArcRecord[] | null>(null)
  const [busy, setBusy] = useState(false)
  const run = (ai: boolean) => {
    if (q.trim().length < 2) return
    setBusy(true)
    const p = ai ? call('arc.ask', q, f).then((x) => (setA(x), setHits(null))) : call('arc.search', q, f).then((x) => (setHits(x), setA(null)))
    void p.catch(fail).finally(() => setBusy(false))
  }
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <input className="hud-input !w-auto flex-1" placeholder="Ask the archive… e.g. what did we decide about the voice engine?" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run(true)} data-testid="arc-q" />
        <button className="hud-btn primary" disabled={busy} onClick={() => run(true)} data-testid="arc-ask">{busy ? 'Looking…' : 'Ask'}</button>
        <button className="hud-btn" disabled={busy} onClick={() => run(false)} data-testid="arc-search">Search only</button>
        <select className="hud-input !w-auto" value={f.category ?? ''} onChange={(e) => setF({ ...f, category: (e.target.value || null) as ArcCategory | null })}>
          <option value="">All categories</option>
          {ARC_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <input type="date" className="hud-input !w-auto" aria-label="From" onChange={(e) => setF({ ...f, from: e.target.value || null })} />
        <input type="date" className="hud-input !w-auto" aria-label="To" onChange={(e) => setF({ ...f, to: e.target.value || null })} />
      </div>
      {a && (
        <div className="mt-4" data-testid="arc-answer">
          {a.answer && (
            <div className="hud-panel mb-3 p-3">
              <div className="mb-1 text-[9.5px] tracking-[0.18em] text-amber uppercase">AI interpretation — check it against the records below</div>
              <div className="whitespace-pre-wrap text-[13px] text-ink">{a.answer}</div>
            </div>
          )}
          {a.note && <div className="mb-2 text-[12px] text-muted">{a.note}</div>}
          {a.sources.length > 0 && <H>Archived records</H>}
          {a.sources.map((r, i) => <div key={r.id} className="flex"><span className="pt-2 pr-1 text-[11px] text-faint">[{i + 1}]</span><div className="min-w-0 flex-1"><Row r={r} open={open} /></div></div>)}
        </div>
      )}
      {hits && <div className="mt-4">{hits.length ? hits.map((r) => <Row key={r.id} r={r} open={open} />) : <div className="text-[12px] text-muted">Nothing matches.</div>}</div>}
    </div>
  )
}

function Timeline({ open, initial }: { open: (id: number) => void; initial: ArcFilter }) {
  const [f, setF] = useState<ArcFilter>(initial)
  const [d, setD] = useState<{ total: number; items: ArcRecord[] } | null>(null)
  useEffect(() => {
    void call('arc.timeline', f).then(setD, fail)
  }, [f])
  const set = (patch: ArcFilter) => setF({ ...f, page: 0, ...patch })
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <input className="hud-input !w-64" placeholder="Follow a topic through time" onKeyDown={(e) => e.key === 'Enter' && set({ q: e.currentTarget.value })} data-testid="arc-topic" />
        <select className="hud-input !w-auto" value={f.category ?? ''} onChange={(e) => set({ category: (e.target.value || null) as ArcCategory | null })}>
          <option value="">All categories</option>
          {ARC_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <input className="hud-input !w-36" placeholder="Project" defaultValue={f.project ?? ''} onKeyDown={(e) => e.key === 'Enter' && set({ project: e.currentTarget.value || null })} />
        <button className={`hud-btn ${f.oldestFirst ? 'primary' : ''}`} onClick={() => set({ oldestFirst: !f.oldestFirst })}>{f.oldestFirst ? 'Oldest first' : 'Newest first'}</button>
        <span className="ml-auto self-center text-[11px] text-faint">{d?.total ?? 0} records{f.oldestFirst && f.q && d?.items[0] ? ` · first appears ${when(d.items[0].ts)}` : ''}</span>
      </div>
      <div className="mt-3 border-l border-accent/30 pl-3" data-testid="arc-timeline">
        {d?.items.map((r) => <Row key={r.id} r={r} open={open} />)}
      </div>
      {d && d.total > 40 && (
        <div className="mt-2 flex gap-2">
          <button className="hud-btn !text-[11px]" disabled={!f.page} onClick={() => setF({ ...f, page: (f.page ?? 0) - 1 })}>Previous</button>
          <button className="hud-btn !text-[11px]" disabled={((f.page ?? 0) + 1) * 40 >= d.total} onClick={() => setF({ ...f, page: (f.page ?? 0) + 1 })}>Next</button>
        </div>
      )}
    </div>
  )
}

function Recovery() {
  const [d, setD] = useState<ArcRecovery | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => void call('arc.recovery').then(setD, fail)
  useEffect(load, [])
  if (!d) return null
  const act = (p: Promise<unknown>) => (setBusy(true), void p.then(load, fail).finally(() => setBusy(false)))
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="hud-panel p-3">
        <H>Recycle bin and earlier versions (notes, memories, tasks)</H>
        <div className="mb-2 text-[11.5px] text-muted">
          Deleted items are kept
          <select className="hud-input mx-1 !w-auto !py-0.5" value={d.retentionDays} onChange={(e) => act(call('arc.retention', Number(e.target.value)))}>
            {[1, 7, 30, 90, 365].map((n) => <option key={n} value={n}>{n} days</option>)}
          </select>
          {d.mediaTrashed > 0 && `· ${d.mediaTrashed} item(s) in the Media bin (Media tab)`}
        </div>
        <div className="max-h-80 overflow-y-auto scroll-thin" data-testid="arc-bin">
          {d.bin.length === 0 && <div className="text-[12px] text-faint">Empty.</div>}
          {d.bin.map((v) => (
            <div key={v.id} className="flex items-center gap-2 border-b border-white/[0.06] py-1 text-[12px]">
              <span className={v.reason === 'deleted' ? 'text-amber' : 'text-faint'}>{v.reason} {v.kind}</span>
              <span className="truncate text-ink">{v.label}</span>
              <span className="ml-auto shrink-0 text-faint">{when(v.at)}</span>
              <button className="hud-btn !py-0.5 !text-[10px]" onClick={() => act(call('arc.restore', v.id))}>Restore</button>
              <button className="hud-btn !py-0.5 !text-[10px]" onClick={() => window.confirm(`Delete “${v.label}” from the bin forever?`) && act(call('arc.purge', v.id))}>Delete forever</button>
            </div>
          ))}
        </div>
      </div>
      <div className="hud-panel p-3">
        <H>Database backups (last 5, on this Mac)</H>
        <button className="hud-btn primary !text-[11px]" disabled={busy} onClick={() => act(call('arc.backup'))} data-testid="arc-backup">{busy ? 'Working…' : 'Back up now'}</button>
        <div className="mt-2" data-testid="arc-backups">
          {d.backups.map((b) => (
            <div key={b.name} className="flex items-center gap-2 py-1 text-[11.5px]">
              <span className="truncate text-ink">{new Date(b.at).toLocaleString()}</span>
              <span className="text-faint">{(b.bytes / 1e6).toFixed(1)} MB</span>
              <span className={b.ok ? 'text-ok' : 'text-amber'}>{b.ok === null ? 'unchecked' : b.ok ? 'verified' : 'FAILED CHECK'}</span>
              <button className="hud-btn ml-auto !py-0.5 !text-[10px]" onClick={() => act(call('arc.verify', b.name))}>Verify</button>
            </div>
          ))}
        </div>
        <div className="mt-2 text-[10.5px] text-faint">A backup copies the database (not media files). Restoring a whole backup is a manual step with JARVIS closed.</div>
        <div className="mt-4">
          <H>Recovery log</H>
          <div className="max-h-44 overflow-y-auto text-[11px] text-muted scroll-thin">
            {d.log.map((l, i) => <div key={i}>{new Date(l.at).toLocaleString()} · {l.action} · {l.detail}</div>)}
          </div>
        </div>
      </div>
    </div>
  )
}

export function ArchiveHub() {
  const focus = useStore((s) => s.archiveFocus)
  const [tab, setTab] = useState<Tab>(focus ? 'Media' : 'Overview')
  const [sel, setSel] = useState<number | null>(null)
  const [o, setO] = useState<ArcOverview | null>(null)
  const [health, setHealth] = useState<ArcFinding[] | null>(null)
  const [filter, setFilter] = useState<ArcFilter>({})
  useEffect(() => {
    if (focus) setTab('Media')
  }, [focus])
  useEffect(() => {
    if (tab === 'Overview') void call('arc.overview').then(setO, fail)
    if (tab === 'Health') (setHealth(null), void call('arc.health').then(setHealth, fail))
  }, [tab])
  const go = (f: ArcFilter) => (setFilter(f), setTab('Timeline'))
  const max = Math.max(1, ...(o?.months.map((m) => m[1]) ?? []))
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="archive-hub">
      <nav className="flex flex-wrap gap-1 border-b border-white/[0.07] px-3 py-2" aria-label="Archive Centre">
        {TABS.map((t) => (
          <button key={t} data-testid={`arc-tab-${t}`} onClick={() => (setTab(t), setSel(null))} className={`rounded-sm px-2.5 py-1 font-display text-[10.5px] tracking-[0.14em] uppercase ${tab === t ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>{t}</button>
        ))}
      </nav>
      {tab === 'Media' ? (
        <div className="flex min-h-0 flex-1 flex-col"><ArchiveCentre /></div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 p-3">
          <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
            {tab === 'Overview' && o && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                  {ARC_CATEGORIES.map((c) => (
                    <button key={c} className="hud-panel p-3 text-left" onClick={() => go({ category: c })} data-testid={`arc-cat-${c}`}>
                      <div className="text-[10px] tracking-[0.18em] uppercase" style={{ color: COLOR[c] }}>{c}</div>
                      <div className="font-display text-[24px] text-ink tabular-nums">{o.byCategory[c] ?? 0}</div>
                    </button>
                  ))}
                </div>
                <div className="grid gap-3 lg:grid-cols-2">
                  <div className="hud-panel p-3">
                    <H>{o.total} records by month</H>
                    <div className="flex h-24 items-end gap-1">
                      {o.months.map(([m, n]) => <div key={m} className="max-w-12 flex-1 rounded-t-sm bg-[#338ced]" style={{ height: `${(n / max) * 100}%` }} title={`${m}: ${n}`} />)}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {o.projects.map(([p, n]) => <button key={p} className="hud-btn !py-0.5 !text-[11px]" onClick={() => go({ project: p })}>{p} {n}</button>)}
                    </div>
                    <div className="mt-2 text-[10.5px] text-faint">{o.bySource.map(([s, n]) => `${s} ${n}`).join(' · ')}</div>
                  </div>
                  <div className="hud-panel p-3">
                    <H>Recently archived</H>
                    {o.recent.map((r) => <Row key={r.id} r={r} open={setSel} />)}
                  </div>
                </div>
              </div>
            )}
            {tab === 'Ask' && <Ask open={setSel} />}
            {tab === 'Timeline' && <Timeline key={JSON.stringify(filter)} initial={filter} open={setSel} />}
            {tab === 'Health' && (
              <div className="grid gap-3 lg:grid-cols-2" data-testid="arc-health">
                {!health && <div className="text-[12px] text-faint">Checking…</div>}
                {health?.map((h) => (
                  <div key={h.kind} className="hud-panel p-3">
                    <div className="flex items-baseline justify-between"><H>{h.title}</H><span className={h.items.length ? 'text-amber' : 'text-ok'}>{h.items.length || '✓'}</span></div>
                    {h.items.length > 0 && <div className="mb-1 text-[11px] text-muted">{h.advice}</div>}
                    {h.items.map((i, n) => <button key={n} disabled={i.id === null} className="block w-full truncate text-left text-[12px] text-ink hover:text-accent" onClick={() => setSel(i.id)}>{i.label}</button>)}
                  </div>
                ))}
              </div>
            )}
            {tab === 'Recovery' && <Recovery />}
          </div>
          {sel !== null && <Inspector id={sel} open={setSel} close={() => setSel(null)} />}
        </div>
      )}
    </div>
  )
}
