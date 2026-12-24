// One Notion page, read live. Says plainly what could not be read.
import { useEffect, useState } from 'react'
import { ArrowLeft, Brain, CheckSquare, ExternalLink, Square } from 'lucide-react'
import type { NotionItem, NotionPageView } from '@shared/notion'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { run } from '../files/ui'
import { call, errText } from '../lib/rpc'
import { LinkLine } from './Explore'
import { day, openInNotion, RoleIcon } from './ui'

export function PageView({ id, back, show }: { id: string; back: () => void; show: (i: Pick<NotionItem, 'id' | 'object'>) => void }) {
  const [v, setV] = useState<NotionPageView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    setV(null)
    setErr(null)
    call('nt.page', id).then((x) => on && setV(x), (e) => on && setErr(errText(e)))
    return () => void (on = false)
  }, [id])
  const Back = <button className="hud-btn flex items-center gap-1 !py-0.5 text-[12px]" onClick={back} data-testid="nt-back"><ArrowLeft size={12} />Back</button>
  if (err) return <div className="space-y-2">{Back}<Empty>{err}</Empty></div>
  if (!v) return <div className="space-y-2">{Back}<Empty>Reading the page from Notion…</Empty></div>
  const props = v.props.filter((p) => p.type !== 'title' && p.type !== 'button' && (p.text || p.unsupported))
  const lost = [v.truncated ? 'This page is very long, so only the first part is shown.' : '', ...v.unreadable.map((u) => `A part could not be read (${u}).`), v.unsupported.length ? `Notion’s API does not share the contents of: ${v.unsupported.map((u) => `${u.n} ${u.type.replace(/_/g, ' ')}`).join(', ')}.` : ''].filter(Boolean)
  return (
    <div className="space-y-3" data-testid="nt-view">
      <div className="flex flex-wrap items-center gap-2">
        {Back}
        <RoleIcon i={v.item} size={16} />
        <h2 className="min-w-0 text-[17px] text-ink">{v.item.title}</h2>
        <button className="hud-btn ml-auto flex items-center gap-1 !py-0.5 text-[12px]" onClick={() => void run(call('nt.remember', v.item.id), () => 'Added to memory.')} disabled={!!v.item.sensitive.length} title="Keep one line about this page in long-term memory"><Brain size={12} />Remember</button>
        <button className="hud-btn flex items-center gap-1 !py-0.5 text-[12px]" onClick={() => openInNotion(v.item.url)}><ExternalLink size={12} />Open in Notion</button>
      </div>
      <p className="text-[12px] text-muted">{v.item.parentTitle ? `In ${v.item.parentTitle} · ` : ''}Edited {day(v.item.edited)} · {v.live ? 'Read from Notion just now' : `Notion could not be reached. This is the copy from ${when(v.item.readAt ? Date.parse(v.item.readAt) : null)}`}</p>
      {lost.map((l) => <p key={l} className="text-[12.5px] text-[#e0a83a]" data-testid="nt-lost">{l}</p>)}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title="Page" testid="nt-text">{v.text ? <Body text={v.text} /> : <Empty>This page has no text of its own.</Empty>}</Panel>
        <div className="space-y-3">
          {props.length > 0 && <Panel title="Properties" testid="nt-props"><dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[12.5px]">{props.map((p) => <div key={p.name} className="contents"><dt className="text-muted">{p.name}</dt><dd className="break-words text-ink">{p.unsupported ? 'not readable through the API' : p.text}</dd></div>)}</dl></Panel>}
          {v.children.length > 0 && <Panel title="Inside this page">{v.children.map((c) => <button key={c.id} className="flex w-full items-center gap-1.5 border-t border-white/5 py-1 text-left text-[13px] text-ink first:border-t-0 hover:text-accent" onClick={() => show(c)}><RoleIcon i={{ role: 'other', object: c.object }} size={12} />{c.title}</button>)}</Panel>}
          <Panel title="Connected pages" testid="nt-links">{v.links.length ? v.links.slice(0, 20).map((l) => <LinkLine key={`${l.a.id}${l.b.id}${l.kind}`} l={l} show={show} from={v.item.id} />) : <Empty>No connections found.</Empty>}</Panel>
        </div>
      </div>
    </div>
  )
}

function Body({ text }: { text: string }) {
  const lines = text.split('\n')
  const out: React.ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const pad = { paddingLeft: `${(lines[i].length - lines[i].trimStart().length) * 9}px` }
    const l = lines[i].trim()
    const code = l.match(/^```/)
    if (code) {
      const from = i + 1
      while (i + 1 < lines.length && lines[i + 1].trim() !== '```') i++
      out.push(<pre key={i} style={pad} className="overflow-x-auto rounded bg-black/40 p-2 font-mono text-[12px] text-ink scroll-thin">{lines.slice(from, i + 1).join('\n')}</pre>)
      i++
    } else if (l.startsWith('| ')) {
      const rows = [l]
      while (lines[i + 1]?.trim().startsWith('| ')) rows.push(lines[++i].trim())
      out.push(<div key={i} style={pad} className="overflow-x-auto scroll-thin"><table className="my-1 text-[12.5px]"><tbody>{rows.map((r, k) => <tr key={k}>{r.slice(1, -1).split(' | ').map((c, j) => <td key={j} className="border border-white/10 px-2 py-0.5 text-ink">{c.trim()}</td>)}</tr>)}</tbody></table></div>)
    } else {
      const h = l.match(/^(#{1,4}) (.*)$/), t = l.match(/^\[([ x])\] (.*)$/)
      out.push(h ? <p key={i} style={pad} className={`pt-2 text-accent ${h[1].length === 1 ? 'text-[16px]' : h[1].length === 2 ? 'text-[14.5px]' : 'text-[13.5px]'}`}>{h[2]}</p>
        : t ? <p key={i} style={pad} className={`flex items-start gap-1.5 ${t[1] === 'x' ? 'text-muted line-through' : 'text-ink'}`}>{t[1] === 'x' ? <CheckSquare size={13} className="mt-0.5 shrink-0" aria-label="Done" /> : <Square size={13} className="mt-0.5 shrink-0" aria-label="Not done" />}{t[2]}</p>
        : <p key={i} style={pad} className={l.startsWith('[Not readable') ? 'text-faint' : 'text-ink'}>{l}</p>)
    }
  }
  return <div className="max-w-[78ch] space-y-1 text-[13.5px] leading-relaxed break-words">{out}</div>
}
