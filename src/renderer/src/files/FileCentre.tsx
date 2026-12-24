// UNIVERSAL FILE INTELLIGENCE. Every number here is read from the index of the folders you chose.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Pause, Play, RefreshCw, Search as SearchIcon } from 'lucide-react'
import { bytes, FILE_TYPES, STATE_NOTE, TYPE_LABEL, type FiDashboard, type FiFilters, type FiProgress, type FiSearch, type FiSort, type FileType } from '@shared/fileintel'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { Duplicates } from './Duplicates'
import { DocIntel } from './DocIntel'
import { Organize } from './Organize'
import { Relations } from './Relations'
import { FileSettings } from './FileSettings'
import { base, Chip, FileLine, run, TYPE, TypeIcon, useFiles } from './ui'

const PAGES = [['overview', 'Overview'], ['search', 'Universal Search'], ['docs', 'Document Intelligence'], ['dups', 'Duplicate Detection'], ['organize', 'Organization Centre'], ['relations', 'File Relationships'], ['settings', 'Indexing and Storage Settings']] as const
type Page = (typeof PAGES)[number][0]
export interface Go { page: (p: Page) => void; doc: (id: number) => void; relate: (id: number) => void }

export function FileCentre() {
  const [page, setPage] = useState<Page>('overview')
  const [query, setQuery] = useState('')
  const [asked, setAsked] = useState({ q: '', n: 0 })
  const [docs, setDocs] = useState<number[]>([])
  const [focus, setFocus] = useState<number | null>(null)
  const [prog, setProg] = useState<FiProgress | null>(null)
  useEffect(() => window.jarvis.on((e) => e.type === 'files-progress' && setProg(e.progress)), [])
  const go: Go = { page: setPage, doc: (id) => (setDocs([id]), setPage('docs')), relate: (id) => (setFocus(id), setPage('relations')) }
  const search = () => query.trim() && (setAsked({ q: query.trim(), n: asked.n + 1 }), setPage('search'))
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="file-centre">
      <div className="border-b border-white/10 px-3 pt-2 pb-1.5">
        <form className="flex items-center gap-2 rounded border border-accent/30 bg-black/30 px-2.5 focus-within:border-accent/70" onSubmit={(e) => (e.preventDefault(), search())}>
          <SearchIcon size={16} className="shrink-0 text-accent" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-[14px] text-ink outline-none placeholder:text-faint" placeholder="Search all your files in plain words, such as “my latest financial spreadsheets”" aria-label="Search all files" data-testid="fi-query" />
          <button className="hud-btn primary !py-0.5 text-[12px]" type="submit" disabled={!query.trim()} data-testid="fi-go">Search</button>
        </form>
        <nav className="mt-1.5 flex flex-wrap gap-x-0.5 text-[12px]" aria-label="File Intelligence sections">
          {PAGES.map(([id, l]) => <button key={id} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined} data-testid={`fi-nav-${id}`} className={`rounded px-2 py-1 ${page === id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}>{l}</button>)}
        </nav>
      </div>
      {prog?.running && <Progress p={prog} />}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid={`fi-page-${page}`}>
        {page === 'overview' && <Overview go={go} />}
        {page === 'search' && <Results q={asked.q} n={asked.n} go={go} setQuery={(q) => (setQuery(q), setAsked({ q, n: asked.n + 1 }))} />}
        {page === 'docs' && <DocIntel ids={docs} setIds={setDocs} go={go} />}
        {page === 'dups' && <Duplicates go={go} />}
        {page === 'organize' && <Organize go={go} />}
        {page === 'relations' && <Relations focus={focus} setFocus={setFocus} go={go} />}
        {page === 'settings' && <FileSettings progress={prog} />}
      </div>
    </div>
  )
}

const PHASE: Record<FiProgress['phase'], string> = { idle: 'Up to date', finding: 'Finding files', reading: 'Reading files', images: 'Looking at pictures', meaning: 'Learning what they mean', linking: 'Connecting related files' }
export function Progress({ p }: { p: FiProgress }) {
  const known = p.total > 0
  return (
    <div className="flex items-center gap-3 border-b border-white/10 px-3 py-1.5 text-[12px] text-muted" data-testid="fi-progress" role="status">
      {p.paused ? <Pause size={13} /> : <Loader2 size={13} className="animate-spin text-accent" />}
      <span className="shrink-0 text-ink">{p.paused ? 'Paused' : PHASE[p.phase]}</span>
      <span className="shrink-0 tabular-nums">{p.done.toLocaleString()}{known ? ` of ${p.total.toLocaleString()}` : ''}</span>
      <div className="h-1 min-w-16 flex-1 overflow-hidden rounded bg-white/10">{known && <div className="h-full bg-accent" style={{ width: `${Math.min(100, (p.done / p.total) * 100)}%` }} />}</div>
      <span className="max-w-[30%] truncate">{p.current}</span>
      {p.cpu !== null && <span className="shrink-0 tabular-nums" title="JARVIS’s main process: share of one processor core, and memory">{p.cpu}% of a core · {p.memMb} MB</span>}
      <button className="hud-btn flex shrink-0 items-center gap-1 !py-0 text-[11.5px]" onClick={() => void run(call('fi.pause', !p.paused))}>{p.paused ? <><Play size={11} />Continue</> : <><Pause size={11} />Pause</>}</button>
    </div>
  )
}

const Stat = ({ label, value, note, onClick, testid }: { label: string; value: string; note?: string; onClick?: () => void; testid?: string }) => (
  <button onClick={onClick} disabled={!onClick} data-testid={testid} className="rounded border border-white/10 bg-black/20 px-3 py-2 text-left enabled:hover:border-accent/40">
    <span className="block text-[11.5px] text-muted">{label}</span>
    <span className="block font-display text-[20px] text-ink tabular-nums">{value}</span>
    <span className="block text-[11.5px] text-muted">{note ?? '\u00a0'}</span>
  </button>
)
const EVENT = { new: 'New', modified: 'Changed', moved: 'Moved', deleted: 'Deleted' } as const

function Overview({ go }: { go: Go }) {
  const [d, , err] = useFiles<FiDashboard>(() => call('fi.dashboard'))
  if (err) return <Empty>{err}</Empty>
  if (!d) return <Empty>Loading…</Empty>
  if (!d.folderCount)
    return (
      <Panel title="Start here" testid="fi-start">
        <p className="mb-3 max-w-[70ch] text-[13.5px] text-ink">Choose the folders JARVIS may read, such as Documents or Downloads. It reads them on this computer, sends nothing anywhere, and never changes a file unless you approve it.</p>
        <button className="hud-btn primary" onClick={() => void run(call('fi.addFolder'), (r) => (r ? 'Folder added. Reading it now.' : null))} data-testid="fi-first-folder">Choose a folder</button>
        <button className="hud-btn ml-2" onClick={() => go.page('settings')}>See all settings</button>
      </Panel>
    )
  const p = d.progress
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-5">
        <Stat label="Files indexed" value={d.files.toLocaleString()} note={`in ${d.folderCount} folder${d.folderCount === 1 ? '' : 's'}`} testid="fi-stat-files" />
        <Stat label="Storage they use" value={bytes(d.bytes)} note={`index uses about ${bytes(d.indexBytes)}`} />
        <Stat label="Contents read" value={d.readable.toLocaleString()} note={d.passages ? `${Math.round((d.embedded / d.passages) * 100)}% searchable by meaning` : 'no text yet'} onClick={() => go.page('settings')} />
        <Stat label="Identical copies" value={d.duplicates.copies.toLocaleString()} note={d.duplicates.copies ? `${bytes(d.duplicates.bytes)} could be freed` : 'none found'} onClick={() => go.page('dups')} testid="fi-stat-dups" />
        <Stat label="Index" value={p.running ? (p.paused ? 'Paused' : 'Working') : 'Up to date'} note={p.running ? `${p.done} of ${p.total}` : `checked ${when(p.lastRun ? Date.parse(p.lastRun) : null)}`} onClick={() => go.page('settings')} />
      </div>
      {p.lastError && <p className="text-[12.5px] text-[#e0a83a]">{p.lastError}</p>}
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <Panel title="Storage by type" testid="fi-types"><Bars rows={d.types.map((t) => ({ key: t.type, label: TYPE_LABEL[t.type], color: TYPE[t.type].color, bytes: t.bytes, n: t.n, icon: <TypeIcon t={t.type} size={13} /> }))} /></Panel>
        <Panel title="Storage by folder"><Bars rows={d.folders.map((f) => ({ key: f.path, label: base(f.path), title: f.path, color: 'rgba(var(--accent-rgb),0.75)', bytes: f.bytes, n: f.n }))} /></Panel>
        <Panel title="Recently found or changed" testid="fi-events">
          {d.events.length ? d.events.map((e) => (
            <div key={e.id} className="flex gap-2 border-t border-white/5 py-1 text-[12.5px]"><span className="w-16 shrink-0 text-accent">{EVENT[e.kind]}</span><span className="min-w-0 flex-1 truncate text-ink" title={e.from ? `${e.from} → ${e.path}` : e.path}>{e.name}{e.from ? <span className="text-muted"> from {base(e.from.replace(/[\\/][^\\/]+$/, ''))}</span> : null}</span><span className="shrink-0 text-muted">{when(Date.parse(e.at))}</span></div>
          )) : <Empty>No changes since the first indexing. New, changed, moved and deleted files appear here.</Empty>}
        </Panel>
        <Panel title="Last modified">{d.modified.length ? d.modified.map((f) => <FileLine key={f.id} f={f} onOpen={() => go.doc(f.id)} />) : <Empty>No files yet.</Empty>}</Panel>
        <Panel title="Files by category">
          <div className="flex flex-wrap gap-1.5">{d.categories.map((c) => <span key={c.category} className="rounded border border-white/10 px-2 py-0.5 text-[12px] text-ink">{c.category} <span className="text-muted tabular-nums">{c.n.toLocaleString()}</span></span>)}</div>
          {d.sensitive > 0 && <p className="mt-2 text-[12.5px] text-muted">{d.sensitive} file{d.sensitive === 1 ? ' looks' : 's look'} sensitive (passwords, cards, identity, health or banking).</p>}
          {d.unread.filter((u) => u.state !== 'no-text' && u.state !== 'withheld').map((u) => <p key={u.state} className="mt-1 text-[12.5px] text-muted">{u.n} {STATE_NOTE[u.state].toLowerCase()}</p>)}
        </Panel>
        <Panel title="What JARVIS did with files" testid="fi-activity">{d.activity.length ? d.activity.map((a) => <div key={a.id} className="flex gap-2 border-t border-white/5 py-1 text-[12.5px]"><span className="min-w-0 flex-1 truncate text-ink" title={a.detail}><span className="text-muted">{a.action}: </span>{a.detail}</span><span className="shrink-0 text-muted">{when(Date.parse(a.at))}</span></div>) : <Empty>Nothing yet.</Empty>}</Panel>
      </div>
    </div>
  )
}

function Bars({ rows }: { rows: { key: string; label: string; title?: string; color: string; bytes: number; n: number; icon?: React.ReactNode }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.bytes))
  if (!rows.length) return <Empty>No files yet.</Empty>
  return (
    <div className="space-y-1">
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[minmax(7rem,11rem)_1fr_auto] items-center gap-2 text-[12.5px]" title={`${r.title ?? r.label}: ${bytes(r.bytes)} in ${r.n.toLocaleString()} files`}>
          <span className="flex min-w-0 items-center gap-1.5 text-ink">{r.icon}<span className="truncate">{r.label}</span></span>
          <span className="h-2.5 rounded-r-[4px]" style={{ width: `${Math.max(0.5, (r.bytes / max) * 100)}%`, background: r.color }} />
          <span className="text-right text-muted tabular-nums">{bytes(r.bytes)} · {r.n.toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

const EXAMPLES = ['every document related to JARVIS', 'my latest financial spreadsheets', 'presentations about artificial intelligence', 'PDFs containing information about planetary discoveries', 'documents I modified last month']
function Results({ q, n, go, setQuery }: { q: string; n: number; go: Go; setQuery: (q: string) => void }) {
  const [types, setTypes] = useState<FileType[]>([])
  const [sort, setSort] = useState<FiSort | ''>('')
  const [range, setRange] = useState<{ from: string; to: string }>({ from: '', to: '' })
  const [by, setBy] = useState<'modified' | 'created'>('modified')
  const [folder, setFolder] = useState('')
  const [r, setR] = useState<FiSearch | null>(null)
  const [busy, setBusy] = useState(false)
  const turn = useRef(0)
  const [folders] = useFiles(() => call('fi.folders'))
  useEffect(() => {
    if (!q) return
    const me = ++turn.current
    setBusy(true)
    const f: FiFilters = { ...(types.length ? { types } : {}), ...(folder ? { folder } : {}), ...(range.from || range.to ? { dateField: by } : {}), ...(range.from ? { from: new Date(`${range.from}T00:00`).toISOString() } : {}), ...(range.to ? { to: new Date(new Date(`${range.to}T00:00`).getTime() + 864e5).toISOString() } : {}) }
    void run(call('fi.search', q, f, sort || undefined)).then((x) => { if (me === turn.current) (setR(x), setBusy(false)) })
  }, [q, n, types, sort, range, by, folder])
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
        {FILE_TYPES.map((t) => <Chip key={t} on={types.includes(t)} onClick={() => setTypes((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))} testid={`fi-type-${t}`}>{TYPE_LABEL[t]}</Chip>)}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
        <select className="hud-input !w-auto !py-0.5" value={by} onChange={(e) => setBy(e.target.value as 'modified')} aria-label="Which date"><option value="modified">Modified</option><option value="created">Created</option></select>
        <label>from <input type="date" className="hud-input !w-auto !py-0.5" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label>to <input type="date" className="hud-input !w-auto !py-0.5" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <select className="hud-input !w-auto !py-0.5" value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder"><option value="">All folders</option>{folders?.filter((f) => f.indexed).map((f) => <option key={f.path} value={f.path}>{base(f.path)}</option>)}</select>
        <select className="hud-input !w-auto !py-0.5" value={sort} onChange={(e) => setSort(e.target.value as FiSort | '')} aria-label="Order" data-testid="fi-sort"><option value="">Best order</option><option value="relevance">Most relevant</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="largest">Largest first</option><option value="name">By name</option></select>
      </div>
      {!q && <Panel title="Try one of these"><div className="flex flex-col items-start gap-1">{EXAMPLES.map((e) => <button key={e} className="text-[13px] text-accent hover:underline" onClick={() => setQuery(e)}>{e}</button>)}</div></Panel>}
      {busy && !r && <Empty>Searching…</Empty>}
      {q && r && (
        <Panel title={`Results for “${q}”`} right={<span data-testid="fi-total">{r.total.toLocaleString()} found{r.total > r.hits.length ? `, first ${r.hits.length} shown` : ''}</span>} testid="fi-results">
          {r.understood.length > 0 && <p className="mb-1 text-[12px] text-muted" data-testid="fi-understood">Looking for: {r.understood.join(', ')}</p>}
          {!r.semantic && <p className="mb-1 text-[12px] text-muted">Matched by names, words and details.</p>}
          {r.hits.map((h) => (
            <FileLine key={h.file.id} f={h.file} onOpen={() => go.doc(h.file.id)} testid="fi-hit" right={<span className="mt-0.5 shrink-0 text-[11.5px] text-muted tabular-nums" title="How well it matches, from 0 to 100">{Math.round(h.score * 100)}</span>}>
              {h.passage && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-ink/80">{h.passage}</p>}
              <p className="text-[12px] text-accent/90" data-testid="fi-why">{h.reasons.join('. ')}</p>
            </FileLine>
          ))}
          {!r.hits.length && <Empty>Nothing matches. Try fewer words, or remove a filter.</Empty>}
        </Panel>
      )}
    </div>
  )
}
export const IndexNow = () => <button className="hud-btn flex items-center gap-1.5 !py-0.5 text-[12px]" onClick={() => void run(call('fi.index'), () => 'Checking your folders.')} data-testid="fi-index"><RefreshCw size={12} /> Check now</button>
