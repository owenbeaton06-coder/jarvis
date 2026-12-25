// Workflows and research on the website and phone: read from your Mac, look only. Changing them needs the Mac app.
import { useState } from 'react'
import { NODES, triggerOf } from '@shared/ops/flow'
import { EVENTS, type EventType } from '@shared/ops/events'
import type { ResFull } from '@shared/ops/research'
import { isWeb } from '../lib/platform'
import { call } from '../lib/rpc'
import { Small } from '../security/ui'
import { Box, Nothing, State, useOps } from './ui'

export const onMac = (): boolean => !isWeb()
export const LookOnlyNote = () => onMac() ? null : <p className="border-b border-white/10 px-3 py-1.5 text-[12.5px] text-muted" data-testid="look-only">Read from your Mac. You can look here; changes are made in the JARVIS Mac app.</p>
const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const RUN = { running: ['ok', 'Running'], waiting: ['warn', 'Waiting'], done: ['ok', 'Finished'], failed: ['bad', 'Failed'], cancelled: ['off', 'Stopped'] } as const

export function WorkflowsView() {
  const [fs, , err] = useOps(() => call('ops.flows'), [], 60_000)
  const [runs, , runErr] = useOps(() => call('ops.runs'), [], 60_000)
  if (!fs) return <div className="p-4"><Nothing>{err ?? 'Reading…'}</Nothing></div>
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scroll-thin" data-testid="flows-view">
      {!fs.length && <Nothing>There are no workflows on your Mac yet.</Nothing>}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {fs.map((f) => { const t = triggerOf(f.graph); return (
          <Box key={f.id} title={f.name} right={<State s={f.enabled ? 'ok' : 'off'} label={f.enabled ? 'On' : 'Off'} />}>
            {f.description && <p className="mb-1 text-[13px] text-ink">{f.description}</p>}
            <p className="text-[12.5px] text-muted">{t.on === 'manual' ? 'Starts when you press Run' : t.on === 'schedule' ? `Schedule: ${t.schedule}` : `Starts when: ${EVENTS[t.on as EventType]?.label ?? t.on}`}. {f.runs} run{f.runs === 1 ? '' : 's'}, {f.failures} failed{f.lastRunAt ? `, last ${when(f.lastRunAt)}` : ''}.</p>
            <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-[12.5px] text-ink">{f.graph.nodes.map((n) => <li key={n.id}>{n.name} <span className="text-muted">({NODES[n.type].label})</span></li>)}</ol>
          </Box>) })}
      </div>
      <Box title="Latest runs">{!runs ? <Nothing>{runErr ?? 'Reading…'}</Nothing> : !runs.length ? <Nothing>Nothing has run yet.</Nothing> : <ul className="divide-y divide-white/5">{runs.slice(0, 30).map((r) => <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5 text-[13px]"><span className="text-ink">{r.name}{r.test ? ' (test)' : ''}</span><span className="flex items-center gap-3 text-[12px] text-muted">{when(r.startedAt)}<State s={RUN[r.status][0]} label={RUN[r.status][1]} /></span>{r.ask && <p className="w-full text-[12.5px] text-muted">Waiting for your answer on the Mac: {r.ask}</p>}{r.error && <p className="w-full text-[12.5px] text-muted">{r.error}</p>}</li>)}</ul>}</Box>
    </div>
  )
}

const VERDICT = { untested: 'No evidence yet', supported: 'Supported', contested: 'Evidence disagrees', contradicted: 'Contradicted' } as const
export function ResearchView() {
  const [id, setId] = useState<number | null>(null)
  const [xs, , err] = useOps(() => call('res.list'), [], 60_000)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="research-view">
      <LookOnlyNote />
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin">
        {id !== null ? <Project id={id} back={() => setId(null)} /> : !xs ? <Nothing>{err ?? 'Reading…'}</Nothing> : !xs.length ? <Nothing>There is no research on your Mac yet.</Nothing> : (
          <ul className="divide-y divide-white/10">{xs.map((p) => <li key={p.id}><button className="block w-full py-2 text-left hover:text-accent" onClick={() => setId(p.id)}><span className="text-[13.5px] text-ink">{p.title}</span><span className="block text-[12.5px] text-muted">{p.goal ? `${p.goal} ` : ''}{p.sources} sources, {p.findings} findings, {p.hypotheses} hypotheses, {p.open} open questions</span></button></li>)}</ul>
        )}
      </div>
    </div>
  )
}
function Project({ id, back }: { id: number; back: () => void }) {
  const [r, , err] = useOps<ResFull>(() => call('res.get', id), [id])
  if (!r) return <><Small onClick={back}>All research</Small><Nothing>{err ?? 'Reading…'}</Nothing></>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3"><Small onClick={back}>All research</Small><h2 className="text-[15px] text-ink">{r.project.title}</h2></div>
      {r.project.goal && <p className="text-[13px] text-muted">{r.project.goal}</p>}
      {r.project.conclusion && <Box title="Conclusion"><p className="whitespace-pre-wrap text-[13px] text-ink">{r.project.conclusion}</p></Box>}
      <Box title="Hypotheses">{r.hypotheses.length ? r.hypotheses.map((h) => <div key={h.id} className="py-1.5 text-[13px]"><p className="text-ink">{h.text}</p><p className="text-[12.5px] text-muted">{VERDICT[h.weighing.verdict]}. {h.weighing.why}</p></div>) : <Nothing>None yet.</Nothing>}</Box>
      <Box title="Questions">{r.questions.length ? r.questions.map((q) => <div key={q.id} className="py-1 text-[13px]"><p className="text-ink">{q.text}</p><p className="text-[12.5px] text-muted">{q.answer || 'Open'}</p></div>) : <Nothing>None yet.</Nothing>}</Box>
      <Box title="Findings">{r.findings.length ? r.findings.map((f) => <div key={f.id} className="py-1 text-[13px]"><p className="text-ink">{f.text}</p><p className="text-[12.5px] text-muted">{f.basis === 'ai' ? (f.accepted ? 'Suggested by AI, accepted by you' : 'Suggested by AI, not accepted') : f.basis === 'quoted' ? 'Quoted' : 'Written by you'}{r.sources.find((s) => s.id === f.sourceId) ? `, from ${r.sources.find((s) => s.id === f.sourceId)!.title}` : ''}</p></div>) : <Nothing>None yet.</Nothing>}</Box>
      <Box title="Sources">{r.sources.length ? r.sources.map((s) => <div key={s.id} className="py-1 text-[13px]"><p className="text-ink">{s.title}</p><p className="text-[12.5px] text-muted [overflow-wrap:anywhere]">Credibility {s.score} of 100{s.authors ? `, ${s.authors}` : ''}{s.year ? `, ${s.year}` : ''}{s.doi ? `, doi ${s.doi}` : ''}</p></div>) : <Nothing>None yet.</Nothing>}</Box>
      {r.notes.length > 0 && <Box title="Notes">{r.notes.map((n) => <p key={n.id} className="whitespace-pre-wrap py-1 text-[13px] text-ink">{n.text}</p>)}</Box>}
    </div>
  )
}
