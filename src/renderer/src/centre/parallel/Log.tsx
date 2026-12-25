// Everything recorded about one task: its runs, AI requests, messages and result.
import { X } from 'lucide-react'
import { call } from '../../lib/rpc'
import { Box, Nothing } from '../../ops/ui'
import { Load, Text, useCentre, words } from '../parts'
import { len } from './Timeline'

const at = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', second: '2-digit' })
export function Log({ id, close }: { id: string; close: () => void }) {
  const [l, , err] = useCentre(() => call('wf.taskLog', id), [id])
  return (
    <Box title={l?.task.title ?? 'Task'} testid="pl-log" right={<button onClick={close} aria-label="Close the log" className="text-muted hover:text-ink"><X size={15} /></button>}>
      {!l ? <Load err={err} /> : <div className="max-h-[620px] space-y-4 overflow-y-auto pr-1 scroll-thin">
        <div><Text>{l.task.agent}, {words(l.task.status).toLowerCase()}. {l.task.waitsFor ?? l.task.stage}{l.task.attachment ? ` Works with ${l.task.attachment}.` : ''}</Text>{l.task.error && <p className="text-[12.5px] text-crimson">{l.task.error}</p>}<p className="mt-1 whitespace-pre-wrap text-[13px] text-ink [overflow-wrap:anywhere]">{l.task.objective}</p></div>
        {l.task.result && <section><h4 className="text-[13px] text-ink">Result</h4><p className="mt-1 whitespace-pre-wrap text-[13px] text-muted [overflow-wrap:anywhere]" data-testid="pl-result">{l.task.result}</p></section>}
        <section><h4 className="text-[13px] text-ink">Runs</h4>{l.runs.length ? <ul className="divide-y divide-white/5">{l.runs.map((r) => <li key={r.id} className="py-1.5 text-[12.5px] text-muted"><span className="text-ink">{words(r.outcome)}</span>, {r.agent}, {at(r.startedAt)}{r.endedAt ? `, ${len(Date.parse(r.endedAt) - Date.parse(r.startedAt))}` : ''}. Waited {len(r.queuedMs)} before it started. {r.modelCalls} AI request{r.modelCalls === 1 ? '' : 's'}, {len(r.modelMs)}{r.heldBackMs > 500 ? `, held back ${len(r.heldBackMs)} by the request limit` : ''}.{r.note && <span className="block">{r.note}</span>}</li>)}</ul> : <Nothing>It has not run yet.</Nothing>}</section>
        {l.calls.length > 0 && <section><h4 className="text-[13px] text-ink">AI requests</h4><ul className="divide-y divide-white/5">{l.calls.map((c, i) => <li key={i} className="py-1 text-[12.5px] tabular-nums text-muted">{at(c.at)}, {c.model}, {c.input + c.output} tokens, {len(c.ms)}{c.ok ? '' : `, failed: ${c.error ?? 'no reason given'}`}</li>)}</ul></section>}
        {l.messages.length > 0 && <section><h4 className="text-[13px] text-ink">Messages</h4><ul className="divide-y divide-white/5">{l.messages.map((m, i) => <li key={i} className="py-1.5"><p className="text-[12.5px] text-ink">{m.subject}</p><Text>{at(m.at)}, {m.from} to {m.to}. {m.body}</Text></li>)}</ul></section>}
        {l.job.length > 0 && <section><h4 className="text-[13px] text-ink">Queue</h4><ul>{l.job.map((j, i) => <li key={i} className="py-0.5 text-[12.5px] text-muted">{at(j.at)}, {j.message}</li>)}</ul></section>}
      </div>}
    </Box>
  )
}
