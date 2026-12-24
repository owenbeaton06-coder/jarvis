// What a document says, how two compare, and answers from several at once.
import { useEffect, useState } from 'react'
import { Brain, Loader2, Plus, X } from 'lucide-react'
import { bytes, LINK_LABEL, type FiAnswer, type FiCompare, type FiFile, type FiInsight, type TableInfo } from '@shared/fileintel'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { call, errText } from '../lib/rpc'
import { useStore } from '../state/store'
import type { Go } from './FileCentre'
import { FileLine, okToSend, run, TypeIcon } from './ui'

export function Picker({ onPick, label = 'Find a file to add', skip = [] }: { onPick: (f: FiFile) => void; label?: string; skip?: number[] }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<FiFile[]>([])
  useEffect(() => {
    if (q.trim().length < 2) return setHits([])
    const t = setTimeout(() => void call('fi.search', q).then((r) => setHits(r.hits.map((h) => h.file).filter((f) => !skip.includes(f.id)).slice(0, 8)), () => undefined), 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])
  return (
    <div className="relative">
      <input className="hud-input w-full" placeholder={label} aria-label={label} value={q} onChange={(e) => setQ(e.target.value)} data-testid="fi-pick" />
      {hits.length > 0 && <div className="absolute inset-x-0 top-full z-20 mt-1 rounded border border-accent/30 bg-[#06141b] p-1 shadow-xl">{hits.map((f) => <button key={f.id} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12.5px] text-ink hover:bg-accent/10" title={f.path} onClick={() => (onPick(f), setQ(''), setHits([]))} data-testid="fi-pick-hit"><TypeIcon t={f.type} size={13} /><span className="truncate">{f.name}</span></button>)}</div>}
    </div>
  )
}

export function DocIntel({ ids, setIds, go }: { ids: number[]; setIds: (f: number[] | ((x: number[]) => number[])) => void; go: Go }) {
  const [info, setInfo] = useState<Record<number, FiInsight | string>>({})
  useEffect(() => {
    for (const id of ids) if (!info[id]) void call('fi.insight', id).then((x) => setInfo((m) => ({ ...m, [id]: x })), (e) => setInfo((m) => ({ ...m, [id]: errText(e) })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  const open = ids.map((i) => info[i]).filter((x): x is FiInsight => !!x && typeof x !== 'string')
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[320px_1fr]">
      <div className="space-y-3">
        <Panel title="Chosen documents" right={ids.length ? <button className="hover:text-ink" onClick={() => setIds([])}>Clear</button> : null} testid="fi-chosen">
          <Picker skip={ids} onPick={(f) => setIds((x) => [...x, f.id].slice(-20))} />
          {ids.map((id) => { const x = info[id]; return <div key={id} className="mt-1.5 flex items-center gap-2 text-[12.5px] text-ink">{x && typeof x !== 'string' ? <><TypeIcon t={x.file.type} size={13} /><span className="min-w-0 flex-1 truncate" title={x.file.path}>{x.file.name}</span></> : <span className="min-w-0 flex-1 text-muted">{typeof x === 'string' ? x : 'Reading…'}</span>}<button className="text-faint hover:text-ink" aria-label="Remove from the list" onClick={() => setIds((l) => l.filter((y) => y !== id))}><X size={12} /></button></div> })}
          {!ids.length && <Empty>Pick a document to see what it says. Pick two to compare them, or several to ask about them together.</Empty>}
        </Panel>
        <Ask ids={ids} names={open.map((x) => x.file.name)} go={go} />
      </div>
      <div className="min-w-0 space-y-3">
        {open.length >= 2 && <Compare a={open[0].file} b={open[1].file} />}
        {open.map((x) => <Insight key={x.file.id} x={x} go={go} add={(id) => setIds((l) => (l.includes(id) ? l : [...l, id]))} />)}
      </div>
    </div>
  )
}

function Ask({ ids, names, go }: { ids: number[]; names: string[]; go: Go }) {
  const [q, setQ] = useState('')
  const [a, setA] = useState<FiAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const ask = async (ai: boolean) => {
    if (!q.trim() || (ai && !(await okToSend(ids.length ? names : ['the best matching files'])))) return
    setBusy(true)
    setA(await run(call('fi.ask', q, ids.length ? ids : null, { ai, confirmed: ai })))
    setBusy(false)
  }
  return (
    <Panel title={ids.length ? 'Ask these documents' : 'Ask all your files'} testid="fi-ask">
      <textarea className="hud-input min-h-16 w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder="What is the monthly rent, and when does it go up?" aria-label="Question" />
      <div className="mt-1.5 flex flex-wrap gap-1.5"><button className="hud-btn primary text-[12px]" disabled={busy || !q.trim()} onClick={() => void ask(false)} data-testid="fi-ask-go">{busy ? <Loader2 size={12} className="animate-spin" /> : 'Find the answer'}</button><button className="hud-btn text-[12px]" disabled={busy || !q.trim()} onClick={() => void ask(true)}>Ask your AI</button></div>
      {a && (
        <div className="mt-2" data-testid="fi-answer">
          <p className="text-[13px] whitespace-pre-wrap text-ink">{a.answer}</p>
          <p className="mt-1 text-[11.5px] text-muted">{a.by}</p>
          {a.sources.map((s) => <button key={s.n} className="mt-1 block w-full truncate text-left text-[12px] text-accent hover:underline" title={s.passage} onClick={() => go.doc(s.file.id)}>[{s.n}] {s.file.name}</button>)}
        </div>
      )}
    </Panel>
  )
}

const Tags = ({ label, items }: { label: string; items: string[] }) => (items.length ? <div className="mt-2 text-[12.5px]"><span className="text-muted">{label}: </span><span className="text-ink">{items.join(', ')}</span></div> : null)
const fmt = (n: number) => n.toLocaleString([], { maximumFractionDigits: 2 })

function Table({ t }: { t: TableInfo }) {
  return (
    <div className="mt-2">
      <p className="text-[12.5px] text-ink">{t.name} <span className="text-muted">{t.rows.toLocaleString()} rows</span></p>
      <div className="overflow-x-auto"><table className="mt-1 w-full text-left text-[12px] tabular-nums">
        <thead className="text-muted"><tr>{['Column', 'Filled', 'Total', 'Lowest', 'Highest', 'Average'].map((h, i) => <th key={h} className={`border-b border-white/10 py-1 pr-3 font-normal ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>{t.columns.filter((c) => c.kind !== 'empty').slice(0, 20).map((c, i) => <tr key={i} className="border-b border-white/5 text-ink"><td className="py-1 pr-3">{c.name}</td><td className="pr-3 text-right">{c.filled}</td>{c.kind === 'number' && c.sum !== undefined ? [c.sum, c.min!, c.max!, c.mean!].map((v, k) => <td key={k} className="pr-3 text-right">{fmt(v)}</td>) : <td colSpan={4} className="pr-3 text-right text-muted">{c.kind}{c.distinct ? `, ${c.distinct} different` : ''}</td>}</tr>)}</tbody>
      </table></div>
      {t.notes.map((n) => <p key={n} className="mt-1 text-[12.5px] text-[#e0a83a]">{n}</p>)}
    </div>
  )
}

function Insight({ x, go, add }: { x: FiInsight; go: Go; add: (id: number) => void }) {
  const [ai, setAi] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const f = x.file
  const summarize = async () => {
    if (!(await okToSend([f.name]))) return
    setBusy(true)
    setAi(await run(call('fi.aiReport', [f.id], 'summary', true)))
    setBusy(false)
  }
  const view = (v: string) => useStore.setState({ centerView: v as 'archive', workspace: null, financeOverlay: false })
  return (
    <Panel title={f.name} right={`${x.words.toLocaleString()} words · ${bytes(f.size)} · ${f.category}${f.ocr ? ' · text recognised from a picture' : ''}`} testid="fi-insight">
      <p className="truncate text-[11.5px] text-muted" title={f.path}>{f.path}</p>
      {x.note && <p className="mt-1.5 text-[12.5px] text-[#e0a83a]" data-testid="fi-note">{x.note}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button className="hud-btn !py-0.5 text-[12px]" onClick={() => void run(call('fi.open', f.id))}>Open</button>
        <button className="hud-btn !py-0.5 text-[12px]" onClick={() => go.relate(f.id)}>Show relationships</button>
        <button className="hud-btn flex items-center gap-1 !py-0.5 text-[12px]" onClick={() => void run(call('fi.remember', f.id), () => 'JARVIS will remember what this file is about.')} data-testid="fi-remember"><Brain size={12} />Remember</button>
        {(f.type === 'image' || f.type === 'video') && <button className="hud-btn !py-0.5 text-[12px]" onClick={() => void run(call('fi.archive', f.id), (m) => m)}>Copy to Archive Centre</button>}
        {x.words > 40 && !f.sensitive.length && <button className="hud-btn !py-0.5 text-[12px]" disabled={busy} onClick={() => void summarize()}>{busy ? 'Reading…' : 'Summarise with your AI'}</button>}
      </div>
      {ai && <p className="mt-2 rounded border border-accent/20 p-2 text-[13px] whitespace-pre-wrap text-ink">{ai}</p>}
      {x.summary.length > 0 && <div className="mt-3" data-testid="fi-summary"><h4 className="text-[12px] text-muted">Summary, in the document’s own sentences</h4><p className="mt-0.5 max-w-[80ch] text-[13px] leading-relaxed text-ink">{x.summary.join(' ')}</p></div>}
      {x.keyPoints.length > 0 && <div className="mt-2"><h4 className="text-[12px] text-muted">Key points</h4><ul className="mt-0.5 max-w-[80ch] list-disc space-y-0.5 pl-4 text-[13px] text-ink">{x.keyPoints.map((k) => <li key={k}>{k}</li>)}</ul></div>}
      <Tags label="Topics" items={x.topics} />
      <Tags label="People" items={x.people} />
      <Tags label="Organizations" items={x.organizations} />
      {x.dates.length > 0 && <div className="mt-2" data-testid="fi-dates"><h4 className="text-[12px] text-muted">Dates</h4>{x.dates.slice(0, 12).map((d) => <p key={d.iso} className="mt-0.5 text-[12.5px] text-ink"><span className={d.deadline ? 'text-[#e0a83a]' : 'text-accent'}>{new Date(`${d.iso}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}{d.deadline ? ' (deadline)' : ''}</span> <span className="text-muted">{d.context}</span></p>)}</div>}
      {x.tables.map((t, i) => <Table key={i} t={t} />)}
      {x.jarvis.length > 0 && <div className="mt-2"><h4 className="text-[12px] text-muted">Elsewhere in JARVIS</h4>{x.jarvis.map((j, i) => <p key={i} className="mt-0.5 text-[12.5px] text-ink">{j.view ? <button className="text-accent hover:underline" onClick={() => view(j.view!)}>{j.area}</button> : <span className="text-accent">{j.area}</span>}: {j.label} <span className="text-muted">{j.why}</span></p>)}</div>}
      {x.related.length > 0 && <div className="mt-2" data-testid="fi-related"><h4 className="text-[12px] text-muted">Related files</h4>{[...new Set(x.related.map((r) => r.file.id))].slice(0, 10).map((id) => ({ file: x.related.find((r) => r.file.id === id)!.file, why: x.related.filter((r) => r.file.id === id) })).map((r) => <FileLine key={r.file.id} f={r.file} onOpen={() => go.doc(r.file.id)} right={<button className="mt-0.5 shrink-0 text-faint hover:text-accent" title="Add to the chosen documents" aria-label={`Add ${r.file.name}`} onClick={() => add(r.file.id)}><Plus size={13} /></button>}>{r.why.map((w) => <p key={w.link.kind} className="text-[12px] text-accent/90">{LINK_LABEL[w.link.kind]}. {w.link.why}.</p>)}</FileLine>)}</div>}
    </Panel>
  )
}

function Compare({ a, b }: { a: FiFile; b: FiFile }) {
  // The older one is the starting point, so “added” means what the newer one gained.
  const [x, y] = a.modified <= b.modified ? [a, b] : [b, a]
  const [c, setC] = useState<FiCompare | string | null>(null)
  const [ai, setAi] = useState<string | null>(null)
  useEffect(() => { setC(null); setAi(null); void call('fi.compare', x.id, y.id).then(setC, (e) => setC(errText(e))) }, [x.id, y.id])
  const lines = (title: string, l: string[], color: string) => l.length > 0 && <div className="mt-2"><h4 className="text-[12px] text-muted">{title}</h4>{l.slice(0, 25).map((s, i) => <p key={i} className="mt-0.5 border-l-2 pl-2 text-[12.5px] text-ink" style={{ borderColor: color }}>{s}</p>)}</div>
  return (
    <Panel title="Comparison" right={c && typeof c !== 'string' ? `${Math.round(c.similarity * 100)}% the same` : null} testid="fi-compare">
      <p className="text-[12.5px] text-muted">Older: <span className="text-ink">{x.name}</span>. Newer: <span className="text-ink">{y.name}</span>.</p>
      {c === null ? <Empty>Comparing…</Empty> : typeof c === 'string' ? <Empty>{c}</Empty> : <>
        <p className="mt-1 text-[13px] text-ink">{c.kind}.</p>
        {c.changedNumbers.length > 0 && <div className="mt-2"><h4 className="text-[12px] text-muted">Figures that changed</h4>{c.changedNumbers.map((n, i) => <p key={i} className="mt-0.5 text-[12.5px] text-ink"><span className="text-[#e0a83a] tabular-nums">{n.from} → {n.to}</span> <span className="text-muted">{n.label}</span></p>)}</div>}
        {lines('Only in the newer one', c.added, '#46b58a')}
        {lines('Only in the older one', c.removed, '#ef7d3c')}
        <Tags label="Shared topics" items={c.sharedTopics} />
        <button className="hud-btn mt-2 !py-0.5 text-[12px]" onClick={async () => { if (await okToSend([x.name, y.name])) setAi(await run(call('fi.aiReport', [x.id, y.id], 'compare', true))) }}>Explain with your AI</button>
        {ai && <p className="mt-2 rounded border border-accent/20 p-2 text-[13px] whitespace-pre-wrap text-ink">{ai}</p>}
      </>}
    </Panel>
  )
}
