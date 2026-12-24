// Questions and search. Facts carry the page they came from; conclusions sit apart and say who drew them.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Search as SearchIcon, Sparkles } from 'lucide-react'
import { ROLE_LABEL, ROLES, type NotionAnswer, type NotionFilters, type NotionItem, type NotionOverview, type NotionRole, type NotionSearchResult } from '@shared/notion'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { Chip, run } from '../files/ui'
import { call } from '../lib/rpc'
import { toast } from '../state/store'
import { ItemLine } from './ui'

const EXAMPLES = ['What projects am I currently working on?', 'What are my outstanding tasks?', 'Summarise my latest ideas.', 'What goals have I set?', 'Find connections between my different projects.', 'What information in Notion should I prioritise?']

export function Ask({ first, show, ai, connected }: { first: string; show: (i: NotionItem) => void; ai: NotionOverview['ai']; connected: boolean }) {
  const [q, setQ] = useState(first)
  const [busy, setBusy] = useState<'ask' | 'search' | 'ai' | null>(null)
  const [a, setA] = useState<NotionAnswer | null>(null)
  const [r, setR] = useState<{ q: string; f: NotionFilters; d: NotionSearchResult } | null>(null)
  const [f, setF] = useState<NotionFilters>({})
  const seq = useRef(0)
  const go = async <T,>(kind: 'ask' | 'search' | 'ai', p: () => Promise<T>, done: (x: T) => void) => {
    const n = ++seq.current
    setBusy(kind)
    const x = await run(p())
    if (n !== seq.current) return
    setBusy(null)
    if (x) done(x)
  }
  const ask = (text: string) => { if (text.trim()) (setQ(text), void go('ask', () => call('nt.ask', text), (x) => (setA(x), setR(null)))) }
  const search = (g = f) => void go('search', () => call('nt.search', q, g, 0), (d) => (setR({ q, f: g, d }), setA(null)))
  const more = () => r && r.d.next !== null && void go('search', () => call('nt.search', r.q, r.f, r.d.next!), (d) => setR({ ...r, d: { ...d, hits: [...r.d.hits, ...d.hits], total: r.d.total } }))
  const filter = (g: NotionFilters) => (setF(g), r && search(g))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (first) ask(first) }, [first])
  const think = () => {
    if (!a) return
    if (!ai.ready) return toast('Connect an AI provider in Settings first.', 'error')
    const pages = a.sources.filter((s) => !s.item.sensitive.length).slice(0, 14)
    if (!window.confirm(`Send parts of ${pages.length === 1 ? 'this Notion page' : `these ${pages.length} Notion pages`} to ${ai.label} for this one question?\n\n${pages.map((s) => s.item.title).join('\n')}\n\nPages that look sensitive are left out.`)) return
    void go('ai', () => call('nt.ask', a.question, { ai: true, confirmed: true }), setA)
  }
  return (
    <div className="space-y-3">
      <form className="flex items-center gap-2 rounded border border-accent/30 bg-black/30 px-2.5 focus-within:border-accent/70" onSubmit={(e) => (e.preventDefault(), ask(q))}>
        <SearchIcon size={16} className="shrink-0 text-accent" />
        <input value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-[14px] text-ink outline-none placeholder:text-faint" placeholder="Ask a question, or type words to search for" aria-label="Ask or search Notion" data-testid="nt-query" />
        <button className="hud-btn primary !py-0.5 text-[12px]" type="submit" disabled={!q.trim() || !!busy} data-testid="nt-ask">Ask</button>
        <button className="hud-btn !py-0.5 text-[12px]" type="button" disabled={!!busy} onClick={() => search()} data-testid="nt-search">Search</button>
      </form>
      {!a && <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
        <span>Search in</span>
        <Chip on={!f.role && !f.object} onClick={() => filter({ ...f, role: undefined, object: undefined })}>Everything</Chip>
        <Chip on={f.object === 'database'} onClick={() => filter({ ...f, role: undefined, object: f.object === 'database' ? undefined : 'database' })}>Databases</Chip>
        {ROLES.filter((x) => x !== 'other').map((x: NotionRole) => <Chip key={x} on={f.role === x} onClick={() => filter({ ...f, object: undefined, role: f.role === x ? undefined : x })}>{ROLE_LABEL[x]}</Chip>)}
        <Chip on={!!f.open} onClick={() => filter({ ...f, open: f.open ? undefined : true })}>Not done</Chip>
      </div>}
      {busy && <p className="flex items-center gap-2 text-[12.5px] text-muted"><Loader2 size={13} className="animate-spin text-accent" />{busy === 'ai' ? `Asking ${ai.label}…` : 'Looking through your Notion…'}</p>}
      {!a && !r && !busy && (
        <Panel title="Try asking">
          {!connected && <Empty>Notion is not connected yet, so there is nothing to find.</Empty>}
          <div className="flex flex-col items-start gap-1">{EXAMPLES.map((x) => <button key={x} className="text-left text-[13px] text-ink hover:text-accent" onClick={() => ask(x)}>{x}</button>)}</div>
        </Panel>
      )}
      {a && <Answer a={a} show={show} think={think} busy={busy === 'ai'} />}
      {r && (
        <Panel title={`${r.d.total} result${r.d.total === 1 ? '' : 's'}${r.q ? ` for “${r.q}”` : ', newest first'}`} testid="nt-results">
          {r.d.note && <p className="mb-1 text-[12.5px] text-[#e0a83a]">{r.d.note}</p>}
          {!r.d.hits.length && <Empty>No shared page matches. Notion only shows JARVIS pages you connected it to.</Empty>}
          {r.d.hits.map((h) => (
            <ItemLine key={h.item.id} i={h.item} onOpen={show}>
              {h.passage && <p className="mt-0.5 text-[12.5px] leading-snug text-ink/85">{h.passage}</p>}
              {h.reasons.length > 0 && <p className="text-[11.5px] text-accent">{h.reasons.join(' · ')}</p>}
            </ItemLine>
          ))}
          {r.d.next !== null && <button className="hud-btn mt-2 text-[12px]" disabled={!!busy} onClick={more}>Show more</button>}
        </Panel>
      )}
    </div>
  )
}

function Answer({ a, show, think, busy }: { a: NotionAnswer; show: (i: NotionItem) => void; think: () => void; busy: boolean }) {
  const cite = (n: number) => { const s = a.sources.find((x) => x.n === n); return s && <button key={n} className="ml-1 text-[12px] text-accent hover:underline" title={s.item.title} onClick={() => show(s.item)}>[{n}]</button> }
  return (
    <div className="space-y-3" data-testid="nt-answer">
      <Panel title="From your Notion pages" testid="nt-facts">
        {a.facts.length ? a.facts.map((f, i) => (
          <div key={i} className="border-t border-white/5 py-1.5 first:border-t-0">
            <p className="text-[13.5px] leading-snug text-ink">{f.text}{cite(f.n)}</p>
            {f.detail && <p className="text-[12px] text-muted">{f.detail}</p>}
          </div>
        )) : <Empty>Nothing found.</Empty>}
        {a.more > 0 && <p className="mt-1 text-[12.5px] text-muted">and {a.more} more. Use Search to see them all.</p>}
      </Panel>
      {a.conclusions.length > 0 && (
        <section className="rounded border border-dashed border-[#b48ae0]/50 bg-[#b48ae0]/5 px-3 py-2" data-testid="nt-conclusions" aria-label="Conclusions, not stated in Notion">
          <h3 className="mb-1 text-[12.5px] text-[#cdb3ec]">Conclusions, not stated in Notion</h3>
          {a.conclusions.map((c, i) => <p key={i} className="py-0.5 text-[13px] leading-snug text-ink">{c.text.replace(/\s*\[[\d, ]+\]/g, '')}{c.sources.map(cite)} <span className="text-[11.5px] text-muted">{c.sources.length ? `by ${c.by}` : `by ${c.by}, no page given`}</span></p>)}
        </section>
      )}
      {a.notes.map((n) => <p key={n} className="text-[12.5px] text-[#e0a83a]">{n}</p>)}
      {a.facts.length > 0 && <button className="hud-btn flex items-center gap-1.5 text-[12.5px]" disabled={busy} onClick={think} data-testid="nt-think"><Sparkles size={13} />Analyse with your AI</button>}
      {a.sources.length > 0 && <Panel title="Pages used" testid="nt-sources">{a.sources.map((s) => <ItemLine key={s.n} i={s.item} n={s.n} onOpen={show} />)}</Panel>}
    </div>
  )
}
