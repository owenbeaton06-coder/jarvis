// Databases with their columns and entries, and how pages connect.
import { useState } from 'react'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { NOTION_LINK_LABEL, STATED, type NotionItem, type NotionLink } from '@shared/notion'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { ItemLine, openInNotion, RoleIcon, useNotion } from './ui'

const HIDDEN = new Set(['title', 'button', 'created_by', 'last_edited_by', 'created_time', 'last_edited_time'])
export function Databases({ id, setId, show }: { id: string | null; setId: (id: string | null) => void; show: (i: NotionItem) => void }) {
  const [list, , err] = useNotion(() => call('nt.databases'))
  const d = id ? list?.find((x) => x.item.id === id || x.item.url.includes(id.replace(/-/g, ''))) : undefined
  if (err) return <Empty>{err}</Empty>
  if (!list) return <Empty>Loading…</Empty>
  if (d) return <Entries key={d.item.id} d={d} back={() => setId(null)} show={show} />
  return (
    <Panel title="Databases shared with JARVIS" testid="nt-databases">
      {list.length ? list.map((x) => <ItemLine key={x.item.id} i={x.item} onOpen={() => setId(x.item.id)} right={<span className="mt-0.5 shrink-0 text-[12px] text-muted tabular-nums">{x.entries.toLocaleString()} {x.entries === 1 ? 'entry' : 'entries'}</span>}><p className="text-[12px] text-muted">{x.schema.map((s) => s.name).join(', ')}</p></ItemLine>) : <Empty>None yet. In Notion, open a database, then ••• → Connections, and add your JARVIS connection.</Empty>}
    </Panel>
  )
}
function Entries({ d, back, show }: { d: { item: NotionItem; schema: { name: string; type: string }[]; incomplete: string | null }; back: () => void; show: (i: NotionItem) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [r, , err] = useNotion(() => call('nt.entries', d.item.id, { offset: at, open, query: q }), [d.item.id, at, open, q])
  const cols = d.schema.filter((s) => !HIDDEN.has(s.type)).slice(0, 7)
  return (
    <div className="space-y-2" data-testid="nt-entries">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn flex items-center gap-1 !py-0.5 text-[12px]" onClick={back}><ArrowLeft size={12} />All databases</button>
        <RoleIcon i={d.item} /><h2 className="text-[15px] text-ink">{d.item.title}</h2>
        <button className="text-faint hover:text-accent" aria-label="Open in Notion" title="Open in Notion" onClick={() => openInNotion(d.item.url)}><ExternalLink size={13} /></button>
        <input className="hud-input ml-auto w-56" placeholder="Filter entries" aria-label="Filter entries" value={q} onChange={(e) => (setQ(e.target.value), setAt(0))} />
        <label className="flex items-center gap-1.5 text-[12.5px] text-ink"><input type="checkbox" className="accent-[rgb(var(--accent-rgb))]" checked={open} onChange={(e) => (setOpen(e.target.checked), setAt(0))} />Hide done</label>
      </div>
      {d.incomplete && <p className="text-[12.5px] text-[#e0a83a]">{d.incomplete}</p>}
      {err && <Empty>{err}</Empty>}
      {r && !r.rows.length && <Empty>No entries match.</Empty>}
      {r && r.rows.length > 0 && (
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full text-left text-[12.5px]">
            <thead><tr className="text-muted"><th className="py-1 pr-3 font-normal">Name</th>{cols.map((c) => <th key={c.name} className="py-1 pr-3 font-normal whitespace-nowrap">{c.name}</th>)}</tr></thead>
            <tbody>{r.rows.map((x) => <tr key={x.item.id} className="border-t border-white/5 align-top"><td className="py-1 pr-3"><button className="text-left text-ink hover:text-accent" onClick={() => show(x.item)}>{x.item.title}</button></td>{cols.map((c) => { const p = x.props.find((y) => y.name === c.name); return <td key={c.name} className="max-w-[16rem] truncate py-1 pr-3 text-ink/85" title={p?.text}>{p?.unsupported ? <span className="text-faint">not readable</span> : p?.text}</td> })}</tr>)}</tbody>
          </table>
        </div>
      )}
      {r && r.total > 50 && <div className="flex items-center gap-2 text-[12px] text-muted"><button className="hud-btn !py-0.5" disabled={!at} onClick={() => setAt(at - 50)}>Previous</button><span className="tabular-nums">{at + 1} to {Math.min(at + 50, r.total)} of {r.total}</span><button className="hud-btn !py-0.5" disabled={at + 50 >= r.total} onClick={() => setAt(at + 50)}>Next</button></div>}
    </div>
  )
}

export const LinkLine = ({ l, show, from }: { l: NotionLink; show: (i: NotionItem) => void; from?: string }) => (
  <div className="border-t border-white/5 py-1.5 text-[13px]" data-testid="nt-link">
    <div className="flex flex-wrap items-center gap-x-1.5">
      {from !== l.a.id && <button className="flex items-center gap-1.5 text-ink hover:text-accent" onClick={() => show(l.a)}><RoleIcon i={l.a} size={12} />{l.a.title}</button>}
      {!from && <span className="text-faint">{STATED.includes(l.kind) ? '→' : '~'}</span>}
      {from !== l.b.id && <button className="flex items-center gap-1.5 text-ink hover:text-accent" onClick={() => show(l.b)}><RoleIcon i={l.b} size={12} />{l.b.title}</button>}
    </div>
    <p className="text-[12px] text-muted">{NOTION_LINK_LABEL[l.kind]} · {l.why}</p>
  </div>
)
export function Connections({ show }: { show: (i: NotionItem) => void }) {
  const [links, , err] = useNotion(() => call('nt.connections'))
  if (err) return <Empty>{err}</Empty>
  if (!links) return <Empty>Loading…</Empty>
  const stated = links.filter((l) => STATED.includes(l.kind)), found = links.filter((l) => !STATED.includes(l.kind))
  return (
    <div className="grid items-start gap-3 xl:grid-cols-2">
      <Panel title="Stated in Notion" testid="nt-stated">{stated.length ? stated.map((l) => <LinkLine key={`${l.a.id}${l.b.id}${l.kind}`} l={l} show={show} />) : <Empty>No relations or page links between the pages shared with JARVIS.</Empty>}</Panel>
      <Panel title="Worked out by JARVIS" testid="nt-found">{found.length ? found.map((l) => <LinkLine key={`${l.a.id}${l.b.id}${l.kind}`} l={l} show={show} />) : <Empty>Nothing yet. JARVIS looks for pages that name each other, share people or tags, or are about the same things.</Empty>}</Panel>
    </div>
  )
}
