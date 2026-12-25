// The global timeline: filters in one row, then days. It reads every module's own records.
import { useEffect, useMemo, useState } from 'react'
import { CATEGORIES, type Category, type Entry } from '@shared/ops/timeline'
import { call, errText } from '../lib/rpc'
import { Small } from '../security/ui'
import { onMac } from './LookOnly'
import { dayOf, input, Line, Nothing, useOps } from './ui'

const RANGE = [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['all', 'Everything']] as const
const startOf = (days: number) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return d.toISOString() }
export function TimelineView() {
  const [cat, setCat] = useState<Category | ''>('')
  const [range, setRange] = useState('7')
  const [on, setOn] = useState('')
  const [project, setProject] = useState('')
  const [source, setSource] = useState('')
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [older, setOlder] = useState<Entry[]>([])
  const [moreLeft, setMoreLeft] = useState<boolean | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [projects] = useOps(() => call('projects.list'))
  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t) }, [text])
  const query = useMemo(() => {
    const d = on ? new Date(`${on}T00:00`) : null
    return { ...(cat ? { categories: [cat] } : {}), ...(d ? { from: d.toISOString(), to: new Date(new Date(d).setDate(d.getDate() + 1)).toISOString() } : range === 'all' ? {} : { from: startOf(Number(range)) }), ...(project ? { project: Number(project) } : {}), ...(source ? { source } : {}), ...(q ? { text: q } : {}), limit: 80 }
  }, [cat, range, on, project, source, q])
  const [r, , e] = useOps(() => call('ops.timeline', query), [query], 30_000)
  useEffect(() => { setOlder([]); setMoreLeft(null) }, [query])
  const all = [...(r?.entries ?? []), ...older.filter((x) => !r?.entries.some((y) => y.id === x.id))]
  const days: [string, Entry[]][] = []
  for (const x of all) { const d = dayOf(x.at); if (days.at(-1)?.[0] === d) days.at(-1)![1].push(x); else days.push([d, [x]]) }
  const more = async () => { try { const n = await call('ops.timeline', { ...query, before: all.at(-1)!.at }); setOlder([...older, ...n.entries]); setMoreLeft(n.more); setErr(null) } catch (x) { setErr(errText(x)) } }
  const sel = `${input} !w-auto`
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="ops-timeline">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 p-3">
        <input className={`${input} !w-[220px]`} placeholder="Words to look for" aria-label="Words to look for" value={text} onChange={(x) => setText(x.target.value)} data-testid="tl-text" />
        <select className={sel} aria-label="Kind" value={cat} onChange={(x) => setCat(x.target.value as Category | '')} data-testid="tl-cat"><option value="">All kinds</option>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className={sel} aria-label="Part of JARVIS" value={source} onChange={(x) => setSource(x.target.value)}><option value="">All parts of JARVIS</option>{r?.sources.map((s) => <option key={s}>{s}</option>)}</select>
        {/* The website numbers projects its own way, so this filter only fits on the Mac. */}
        {onMac() && <select className={sel} aria-label="Project" value={project} onChange={(x) => setProject(x.target.value)}><option value="">All projects</option>{projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <select className={sel} aria-label="Period" value={range} disabled={!!on} onChange={(x) => setRange(x.target.value)} data-testid="tl-range">{RANGE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input type="date" className={sel} aria-label="One day" value={on} onChange={(x) => setOn(x.target.value)} />
        {(cat || source || project || text || on || range !== '7') && <Small onClick={() => { setCat(''); setSource(''); setProject(''); setText(''); setOn(''); setRange('7') }}>Clear</Small>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 scroll-thin">
        {(e || err) && <p className="pt-3 text-[13px] text-[#f0525f]">{e ?? err}</p>}
        {r && r.missing.length > 0 && <p className="pt-3 text-[12.5px] text-muted">Could not be read: {r.missing.join(', ')}.</p>}
        {!r ? !e && <div className="pt-4"><Nothing>Reading…</Nothing></div> : !all.length ? <div className="pt-4"><Nothing>Nothing is recorded that fits.</Nothing></div> : days.map(([d, xs]) => (
          <section key={d + xs[0].id}><h3 className="sticky top-0 z-10 bg-[#050d14] py-2 text-[13px] font-medium text-accent">{d}</h3><ul className="divide-y divide-white/5">{xs.map((x) => <Line key={x.id} e={x} />)}</ul></section>
        ))}
        {(moreLeft ?? r?.more) && <div className="pt-3"><Small onClick={() => void more()} testid="tl-more">Show older</Small></div>}
      </div>
    </div>
  )
}
