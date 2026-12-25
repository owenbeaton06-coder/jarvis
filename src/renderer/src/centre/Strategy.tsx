// E. Strategic intelligence: decisions compared by fixed arithmetic you can change, opportunities, risks and time.
import { useMemo, useState } from 'react'
import { allocate, analyse, type Option } from '@shared/centre/decide'
import type { DecisionFull } from '@shared/centre/views'
import type { ObjectivePlan } from '@shared/centre/objective'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, input, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, day, Load, openWhere, Text, toPage, useCentre } from './parts'
import { PlanEditor } from './Objectives'

const SURE = { clear: 'A clear lead', close: 'A narrow lead', 'too close': 'Too close to call' } as const
export function Strategy({ id }: { id: string | null }) {
  const [s, , err] = useCentre(() => call('ic.strategy'))
  const [q, setQ] = useState(''), [ctx, setCtx] = useState(''), [own, setOwn] = useState(''), [busy, setBusy] = useState(false), [hours, setHours] = useState(10)
  const time = useMemo(() => (s ? allocate(hours, s.work) : null), [s, hours])
  if (id) return <Decision key={id} id={Number(id)} />
  if (!s || !time) return <Load err={err} />
  const make = async (ai: boolean) => { setBusy(true); try { toPage('strategy', String(ai ? await call('ic.think', { question: q, context: ctx }) : await call('ic.addDecision', { question: q, context: ctx, options: own.split('\n').map((x) => x.trim()).filter(Boolean) }))) } catch (e) { toast(errText(e), 'error') } setBusy(false) }
  return (
    <div className="ic-two grid gap-3">
      <div className="min-w-0 space-y-3">
        {onMac() && <Box title="Compare options for a decision"><div className="space-y-2"><input className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Should I …, or …?" aria-label="Decision" data-testid="ic-question" /><textarea className={`${input} h-16`} value={ctx} onChange={(e) => setCtx(e.target.value)} placeholder="What matters here? Limits, budget, what you already know." aria-label="Background" /><div className="flex flex-wrap items-center gap-3"><button className="hud-btn text-[12.5px]" disabled={busy || q.trim().length < 8} onClick={() => void make(true)} data-testid="ic-think">{busy ? 'Thinking…' : 'Let JARVIS find options'}</button></div><details><summary className="cursor-pointer text-[12.5px] text-muted">Or write the options yourself</summary><textarea className={`${input} mt-2 h-20`} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="One option on each line" aria-label="Your options" data-testid="ic-own" /><button className="hud-btn mt-2 text-[12.5px]" disabled={busy || q.trim().length < 8 || own.split('\n').filter((x) => x.trim()).length < 2} onClick={() => void make(false)} data-testid="ic-own-go">Compare these</button></details></div></Box>}
        <Box title="Decisions">{s.decisions.length ? <ul className="divide-y divide-white/10" data-testid="ic-decisions">{s.decisions.map((d) => <li key={d.id} className="py-2"><button className="text-left text-[13.5px] text-ink hover:text-accent" onClick={() => toPage('strategy', String(d.id))}>{d.question}</button><Text>{d.status === 'decided' ? `You chose “${d.chosen}”` : d.status === 'dropped' ? 'Dropped' : d.pick ? `Open. JARVIS leans to “${d.pick}”` : 'Open. Too close to call'}, {ago(d.at)}{d.due ? '. Time to look back on it' : ''}</Text></li>)}</ul> : <Nothing>No decisions yet.</Nothing>}</Box>
      </div>
      <div className="min-w-0 space-y-3">
        <Box title="Where your time does the most" right={<label className="flex items-center gap-1.5 text-[12.5px] text-muted">Hours<input type="number" min={1} max={100} className={`${input} !w-[64px] !py-1`} value={hours} onChange={(e) => setHours(Math.max(0, Number(e.target.value)))} /></label>}>{s.work.length ? <><ul className="divide-y divide-white/5">{time.chosen.slice(0, 12).map((w) => <li key={w.id} className="flex gap-3 py-1.5 text-[13px]"><span className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{w.title}</span><span className="shrink-0 text-[12.5px] text-muted">{w.hours} h. {w.why}</span></li>)}</ul><Text>{time.used} of {hours} hours used. {time.left.length ? `${time.left.length} other task${time.left.length === 1 ? ' does' : 's do'} not fit.` : 'Everything fits.'} A task without an estimate counts as 1 hour.</Text></> : <Nothing>Add tasks to an objective and JARVIS shows which to do first in the hours you have.</Nothing>}</Box>
        <Box title="Risks">{s.risks.length ? <ul className="divide-y divide-white/5">{s.risks.map((r) => <li key={r.title} className="py-1.5"><button className="text-left text-[13px] text-ink hover:text-accent" onClick={() => openWhere(r.open)}>{r.title}</button><Text>{r.detail}</Text></li>)}</ul> : <Nothing>No objective is at risk.</Nothing>}</Box>
        <Box title="Opportunities" right={<Small onClick={() => go({ view: 'strategy' })}>All</Small>}>{s.opportunities.length ? <ul className="divide-y divide-white/5">{s.opportunities.map((o) => <li key={o.id} className="py-1.5"><p className="text-[13px] text-ink">{o.title}</p><Text>{o.why}</Text></li>)}</ul> : <Nothing>Strategic Intelligence has not found any yet.</Nothing>}</Box>
      </div>
    </div>
  )
}
function Decision({ id }: { id: number }) {
  const [d, reload, err] = useCentre<DecisionFull>(() => call('ic.decision', id), [id])
  const [agents] = useCentre(() => call('ic.agents'))
  const [draft, setDraft] = useState<Pick<DecisionFull, 'criteria' | 'options'> | null>(null)
  const [pick, setPick] = useState<string | null>(null), [why, setWhy] = useState(''), [review, setReview] = useState(''), [out, setOut] = useState<string | null>(null), [plan, setPlan] = useState<ObjectivePlan | null>(null)
  if (!d) return <><Small onClick={() => toPage('strategy')}>All decisions</Small><Load err={err} /></>
  if (plan) return <PlanEditor plan={plan} agents={agents ?? []} decision={id} done={(g) => { setPlan(null); if (g) toPage('objectives', String(g)) }} />
  const v = draft ?? d, a = draft ? analyse(draft) : d.analysis, open = d.status === 'open' && onMac(), choice = pick ?? d.chosen ?? a.pick
  const score = (o: Option, c: string, n: number) => setDraft({ criteria: v.criteria, options: v.options.map((x) => (x.id === o.id ? { ...x, scores: { ...x.scores, [c]: { low: Math.min(n, x.scores[c].low), likely: n, high: Math.max(n, x.scores[c].high) } } } : x)) })
  const act = (p: Promise<unknown>, ok?: string) => void doIt(p, ok).then((y) => { if (y) setDraft(null); reload() })
  return (
    <div className="space-y-3" data-testid="ic-decision">
      <div className="flex flex-wrap items-center gap-3"><Small onClick={() => toPage('strategy')}>All decisions</Small><h2 className="min-w-0 text-[16px] text-ink">{d.question}</h2></div>
      {d.status === 'decided' && <Box title="Your decision"><p className="text-[13.5px] text-ink">{d.options.find((o) => o.id === d.chosen)?.name}</p>{d.reason && <Text>{d.reason}</Text>}<Text>{d.decidedAt ? ago(d.decidedAt) : ''}{d.reviewAt ? `. Look back on ${day(d.reviewAt)}` : ''}</Text>{onMac() && <div className="mt-2 space-y-2"><textarea className={`${input} h-16`} value={out ?? d.outcome} onChange={(e) => setOut(e.target.value)} placeholder="How did it turn out? JARVIS uses this in later decisions." aria-label="Outcome" /><div className="flex gap-2"><Small onClick={() => act(call('ic.outcome', id, out ?? ''), 'Saved.')} disabled={out === null}>Save outcome</Small><Small onClick={() => void call('ic.decisionPlan', id).then(setPlan, (e) => toast(errText(e), 'error'))} testid="ic-to-objective">Make it an objective</Small></div></div>}</Box>}
      <Box title={a.pick ? `JARVIS recommends “${v.options.find((o) => o.id === a.pick)?.name}”` : 'JARVIS does not recommend one'} right={<span className="text-[12.5px] text-muted">{SURE[a.confidence]}</span>} testid="ic-recommend"><ul className="list-disc pl-5 text-[13px] text-ink">{a.why.map((w) => <li key={w}>{w}</li>)}{a.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        <div className="mt-3 space-y-2">{a.ranked.map((r) => <div key={r.id} className="grid grid-cols-[minmax(110px,220px)_1fr_88px] items-center gap-3 text-[12.5px]"><span className="truncate text-ink" title={r.name}>{r.name}</span><div className="relative h-3 rounded-sm bg-white/5" title={`Worst ${r.worst.toFixed(1)}, expected ${r.final.toFixed(1)}, best ${r.best.toFixed(1)}`}><span className="absolute top-1 h-1 rounded bg-accent/40" style={{ left: `${Math.max(0, r.worst) * 10}%`, width: `${Math.max(0.5, (r.best - Math.max(0, r.worst)) * 10)}%` }} /><span className="absolute top-0 h-3 w-1 rounded bg-accent" style={{ left: `calc(${Math.max(0, r.final) * 10}% - 2px)` }} /></div><span className="text-right tabular-nums text-muted">{r.final.toFixed(1)} of 10</span></div>)}</div>
        <Text>The mark is the expected score after risk; the bar runs from the worst case to the best.</Text>
      </Box>
      <Box title="How each option scores" right={draft && <><Small onClick={() => setDraft(null)}>Undo</Small><Small onClick={() => act(call('ic.editDecision', id, draft), 'Saved.')} testid="ic-save-scores">Save changes</Small></>}>
        {d.notes.map((n) => <Text key={n}>{n}</Text>)}
        <div className="mt-2 overflow-x-auto scroll-thin"><table className="w-full min-w-[520px] text-left text-[13px]"><thead><tr className="text-[12.5px] text-muted"><th className="py-1 font-normal">What matters</th><th className="font-normal">Weight</th>{v.options.map((o) => <th key={o.id} className="px-2 font-normal text-ink">{o.name}</th>)}</tr></thead><tbody>{v.criteria.map((c, i) => <tr key={c.id} className="border-t border-white/5"><td className="py-1.5 pr-3 text-ink">{c.name}</td><td>{open ? <select className={`${input} !w-[60px] !py-1`} value={Math.round(c.weight)} aria-label={`Weight of ${c.name}`} onChange={(e) => setDraft({ options: v.options, criteria: v.criteria.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select> : c.weight}</td>{v.options.map((o) => <td key={o.id} className="px-2 tabular-nums">{open ? <input type="number" min={0} max={10} step={0.5} className={`${input} !w-[64px] !py-1`} value={o.scores[c.id].likely} aria-label={`${o.name}: ${c.name}`} onChange={(e) => score(o, c.id, Math.min(10, Math.max(0, Number(e.target.value))))} /> : o.scores[c.id].likely}</td>)}</tr>)}</tbody></table></div>
      </Box>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{v.options.map((o) => <Box key={o.id} title={o.name} right={!o.reversible && <span className="text-[12px] text-muted">Hard to undo</span>}>{o.summary && <p className="text-[13px] text-ink">{o.summary}</p>}<Text>{o.hours !== null ? `About ${o.hours} hours. ` : ''}{o.cost !== null ? `About $${o.cost.toLocaleString('en-CA')}.` : ''}</Text>{([['For', o.pros], ['Against', o.cons], ['Opens up', o.opportunities], ['First steps', o.steps]] as const).map(([h, l]) => l.length > 0 && <div key={h} className="mt-1.5 text-[12.5px]"><p className="text-ink">{h}</p><ul className="list-disc pl-5 text-muted">{l.map((x) => <li key={x}>{x}</li>)}</ul></div>)}{o.risks.length > 0 && <div className="mt-1.5 text-[12.5px]"><p className="text-ink">Risks</p><ul className="list-disc pl-5 text-muted">{o.risks.map((r) => <li key={r.text}>{r.text} (likelihood {r.likelihood}, impact {r.impact} of 5){r.answer ? `. What helps: ${r.answer}` : ''}</li>)}</ul></div>}</Box>)}</div>
      {open && !draft && <Box title="Decide"><div className="space-y-2"><select className={input} value={choice ?? ''} onChange={(e) => setPick(e.target.value)} aria-label="Your choice" data-testid="ic-choice"><option value="" disabled>Choose an option</option>{d.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select><textarea className={`${input} h-16`} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why? You will be glad you wrote it down." aria-label="Reason" /><label className="flex items-center gap-2 text-[12.5px] text-muted">Look back on it on<input type="date" className={`${input} !w-auto`} value={review} onChange={(e) => setReview(e.target.value)} /></label><div className="flex gap-2"><button className="hud-btn text-[12.5px]" disabled={!choice} onClick={() => act(call('ic.decide', id, choice!, why, review || null), 'Decision saved.')} data-testid="ic-decide">Save my decision</button><Small onClick={() => { act(call('ic.dropDecision', id)); toPage('strategy') }}>Drop it</Small></div></div></Box>}
      {d.context && <Box title="Background"><p className="whitespace-pre-wrap text-[13px] text-muted">{d.context}</p></Box>}
    </div>
  )
}
