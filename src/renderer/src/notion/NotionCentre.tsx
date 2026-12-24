// NOTION INTELLIGENCE. Everything shown here was read from the user's own Notion, with a way back to the page.
import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { ROLE_LABEL, type NotionItem, type NotionOverview } from '@shared/notion'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { run } from '../files/ui'
import { call } from '../lib/rpc'
import { Ask } from './Ask'
import { Connection } from './Connection'
import { Connections, Databases } from './Explore'
import { PageView } from './PageView'
import { ItemLine, RoleIcon, useNotion } from './ui'

const PAGES = [['overview', 'Overview'], ['ask', 'Ask and search'], ['databases', 'Databases'], ['links', 'Related pages'], ['connection', 'Connection']] as const
type Page = (typeof PAGES)[number][0]

export function NotionCentre() {
  const [page, setPage] = useState<Page>('overview')
  const [open, setOpen] = useState<string | null>(null)
  const [db, setDb] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [d, , err] = useNotion<NotionOverview>(() => call('nt.overview'))
  const connected = d?.connected
  useEffect(() => { if (connected === false) setPage('connection') }, [connected])
  const show = (i: Pick<NotionItem, 'id' | 'object'>) => (i.object === 'database' ? (setDb(i.id), setOpen(null), setPage('databases')) : setOpen(i.id))
  const go = (p: Page) => (setOpen(null), setPage(p))
  if (err) return <div className="p-3"><Empty>{err}</Empty></div>
  if (!d) return <div className="p-3"><Empty>Loading…</Empty></div>
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="notion-centre">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/10 px-3 py-1.5">
        <nav className="flex flex-wrap gap-x-0.5 text-[12px]" aria-label="Notion Intelligence sections">
          {PAGES.map(([id, l]) => <button key={id} onClick={() => go(id)} aria-current={page === id && !open ? 'page' : undefined} data-testid={`nt-nav-${id}`} className={`rounded px-2 py-1 ${page === id && !open ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}>{l}</button>)}
        </nav>
        <span className="ml-auto flex items-center gap-1.5 text-[12px]" data-testid="nt-status" role="status">
          <span className={`h-2 w-2 rounded-full ${!d.connected ? 'bg-white/30' : d.progress.lastError ? 'bg-[#e0a83a]' : 'bg-[#46b58a]'}`} />
          <span className="text-ink">{!d.connected ? 'Not connected' : d.progress.lastError ? 'Last check failed' : d.workspace ? `Connected to ${d.workspace}` : 'Connected'}</span>
        </span>
      </div>
      {d.progress.running && <Progress d={d} />}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid={`nt-page-${open ? 'view' : page}`}>
        {open ? <PageView id={open} back={() => setOpen(null)} show={show} /> : (
          <>
            {page === 'overview' && <Overview d={d} show={show} go={go} ask={(q) => (setQuery(q), go('ask'))} />}
            {page === 'ask' && <Ask first={query} show={show} ai={d.ai} connected={d.connected} />}
            {page === 'databases' && <Databases id={db} setId={setDb} show={show} />}
            {page === 'links' && <Connections show={show} />}
            {page === 'connection' && <Connection d={d} show={show} />}
          </>
        )}
      </div>
    </div>
  )
}

const PHASE = { idle: 'Up to date', listing: 'Finding shared pages', databases: 'Reading databases', reading: 'Reading pages', removed: 'Checking pages that are missing', linking: 'Connecting pages' }
function Progress({ d }: { d: NotionOverview }) {
  const p = d.progress
  return (
    <div className="flex items-center gap-3 border-b border-white/10 px-3 py-1.5 text-[12px] text-muted" data-testid="nt-progress">
      <Loader2 size={13} className="animate-spin text-accent" />
      <span className="shrink-0 text-ink">{PHASE[p.phase]}</span>
      <span className="shrink-0 tabular-nums">{p.done.toLocaleString()}{p.total ? ` of ${p.total.toLocaleString()}` : ''}</span>
      <div className="h-1 min-w-16 flex-1 overflow-hidden rounded bg-white/10">{p.total > 0 && <div className="h-full bg-accent" style={{ width: `${Math.min(100, (p.done / p.total) * 100)}%` }} />}</div>
      <span className="max-w-[35%] truncate">{p.current}</span>
    </div>
  )
}

const Stat = ({ label, value, note, onClick, testid }: { label: string; value: string; note: string; onClick?: () => void; testid?: string }) => (
  <button onClick={onClick} disabled={!onClick} data-testid={testid} className="rounded border border-white/10 bg-black/20 px-3 py-2 text-left enabled:hover:border-accent/40">
    <span className="block text-[11.5px] text-muted">{label}</span>
    <span className="block truncate font-display text-[20px] text-ink tabular-nums">{value}</span>
    <span className="block text-[11.5px] text-muted">{note}</span>
  </button>
)
const EVENT = { new: 'New', updated: 'Edited', removed: 'Removed', trashed: 'In trash' } as const

function Overview({ d, show, go, ask }: { d: NotionOverview; show: (i: NotionItem) => void; go: (p: Page) => void; ask: (q: string) => void }) {
  const [ideas, reload] = useNotion(() => call('nt.memoryIdeas'))
  if (!d.connected) return <Panel title="Not connected"><p className="mb-3 text-[13.5px] text-ink">Connect your Notion workspace to search it and ask about it.</p><button className="hud-btn primary" onClick={() => go('connection')}>Connect Notion</button></Panel>
  const r = d.readable
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <Stat label="Pages JARVIS can see" value={d.pages.toLocaleString()} note={d.entries ? `${d.entries.toLocaleString()} are database entries` : 'shared with JARVIS in Notion'} testid="nt-stat-pages" />
        <Stat label="Databases" value={d.databases.toLocaleString()} note={d.databases ? 'open the list' : 'none shared'} onClick={() => go('databases')} testid="nt-stat-dbs" />
        <Stat label="Read" value={d.pages ? `${Math.round(((r.ok + r.partial) / d.pages) * 100)}%` : 'None'} note={[r.pending ? `${r.pending} waiting` : '', r.partial ? `${r.partial} partly` : '', r.error ? `${r.error} failed` : ''].filter(Boolean).join(', ') || 'everything in full'} onClick={() => go('connection')} />
        <Stat label="Last successful sync" value={d.lastSync ? when(Date.parse(d.lastSync)) : 'Not yet'} note={d.settings.every ? `checks every ${d.settings.every} minutes` : 'only when you ask'} testid="nt-stat-sync" />
      </div>
      {d.progress.lastError && <p className="text-[12.5px] text-[#e0a83a]" role="alert">{d.progress.lastError}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {['What projects am I currently working on?', 'What are my outstanding tasks?', 'What information in Notion should I prioritise?', 'Find connections between my different projects.'].map((q) => <button key={q} className="hud-btn !py-0.5 text-[12px]" onClick={() => ask(q)}>{q}</button>)}
        <button className="hud-btn ml-auto flex items-center gap-1 !py-0.5 text-[12px]" disabled={d.progress.running} onClick={() => void run(call('nt.sync'))} data-testid="nt-sync"><RefreshCw size={12} />Sync now</button>
      </div>
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <Panel title="Recently edited in Notion" testid="nt-edited">{d.edited.length ? d.edited.map((i) => <ItemLine key={i.id} i={i} onOpen={show} />) : <Empty>{d.progress.running ? 'Looking for your pages…' : 'No pages are shared with JARVIS yet. See Connection.'}</Empty>}</Panel>
        <Panel title="Recently opened here" testid="nt-recent">{d.recent.length ? d.recent.map((x) => <ItemLine key={x.item.id} i={x.item} onOpen={show} />) : <Empty>Pages you open in JARVIS appear here.</Empty>}</Panel>
        <Panel title="What your pages are" testid="nt-roles">
          {d.roles.length ? <div className="flex flex-wrap gap-1.5">{d.roles.map((x) => <span key={x.role} className="flex items-center gap-1.5 rounded border border-white/10 px-2 py-0.5 text-[12px] text-ink"><RoleIcon i={{ role: x.role, object: 'page' }} size={12} />{ROLE_LABEL[x.role]} <span className="text-muted tabular-nums">{x.n}</span></span>)}</div> : <Empty>JARVIS sorts pages by the names of your databases and pages, such as Projects, Tasks or Ideas.</Empty>}
        </Panel>
        <Panel title="Changes noticed" testid="nt-events">{d.events.length ? d.events.map((e) => <div key={e.id} className="flex gap-2 border-t border-white/5 py-1 text-[12.5px]"><span className="w-16 shrink-0 text-accent">{EVENT[e.kind]}</span><span className="min-w-0 flex-1 truncate text-ink">{e.title}</span><span className="shrink-0 text-muted">{when(Date.parse(e.at))}</span></div>) : <Empty>No changes since the first sync.</Empty>}</Panel>
        {!!ideas?.length && (
          <Panel title="Worth remembering?" className="xl:col-span-2" testid="nt-memory">
            <p className="mb-1 text-[12.5px] text-muted">Goals and current projects JARVIS could keep in its long-term memory. Nothing is added unless you press Remember.</p>
            {ideas.map((m) => <div key={m.id} className="flex items-center gap-2 border-t border-white/5 py-1.5 text-[13px]"><span className="min-w-0 flex-1 text-ink">{m.text.replace(/ \(From Notion: .*\)$/, '')}</span><button className="hud-btn !py-0.5 text-[12px]" onClick={() => void run(call('nt.remember', m.id), () => 'Added to memory.').then(reload)}>Remember</button></div>)}
          </Panel>
        )}
      </div>
    </div>
  )
}
