// G. Research pipeline: question, sources with their reliability, findings you accept, conflicts, conclusion.
import { useState } from 'react'
import { Check, ExternalLink, X } from 'lucide-react'
import { band, SOURCE_LABEL, type SourceType } from '@shared/ops/research'
import { STAGES, type PipelineFull, type PipelineRow } from '@shared/centre/views'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, input, Nothing } from '../ops/ui'
import { doIt, openUrl, Small } from '../security/ui'
import { ago, Load, save, Text, toPage, useCentre } from './parts'

const says = (p: PipelineRow) => (p.stage === 'waiting' ? (p.asked === 'you' ? p.note || 'Waits its turn' : `Suggested by ${p.asked}. It starts when you say so`) : p.stage === 'gathering' ? 'Reading sources' : p.stage === 'extracting' ? 'Picking out findings' : p.stage === 'review' ? 'Ready for you to check' : p.stage === 'done' ? 'Finished' : p.stage === 'failed' ? `Failed: ${p.error}` : 'Stopped')
const Steps = ({ p }: { p: PipelineRow }) => { const at = STAGES.findIndex(([s]) => s === p.stage); return <ol className="flex flex-wrap gap-x-5 text-[12.5px]" aria-label="Stages">{STAGES.map(([s, l], i) => <li key={s} className={i === at ? 'text-accent' : i < at ? 'text-ink' : 'text-muted'} aria-current={i === at ? 'step' : undefined}>{i < at || p.stage === 'done' ? <Check size={12} className="mr-1 inline" aria-label="done" /> : `${i + 1}. `}{l}</li>)}</ol> }
export function Research({ id }: { id: string | null }) {
  const [xs, reload, err] = useCentre(() => call('ic.pipelines'))
  const [q, setQ] = useState('')
  if (id) return <One key={id} id={Number(id)} />
  return (
    <div className="space-y-3">
      {onMac() && <Box title="Research a question"><form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void doIt(call('ic.ask', q), 'Research is queued.').then((ok) => { if (ok) setQ(''); reload() }) }}><input className={`${input} min-w-[260px] flex-1`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="What do you want to know?" aria-label="Question" data-testid="ic-ask" /><button className="hud-btn text-[12.5px]" disabled={q.trim().length < 8} data-testid="ic-ask-go">Start</button></form><Text>JARVIS searches the web, keeps the sources, and shows you exact passages. Nothing counts until you accept it.</Text></Box>}
      <Box title="Research" right={<Small onClick={() => go({ view: 'research' })}>Research Workspace</Small>}>{!xs ? <Nothing>{err ?? 'Reading…'}</Nothing> : !xs.length ? <Nothing>None yet.</Nothing> : <ul className="divide-y divide-white/10" data-testid="ic-pipelines">{xs.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 py-2"><div className="min-w-[220px] flex-1"><button className="text-left text-[13.5px] text-ink hover:text-accent" onClick={() => toPage('research', String(p.id))}>{p.question}</button><Text>{says(p)}. {p.sources ? `${p.sources} sources, ${p.accepted} of ${p.found} findings accepted. ` : ''}{ago(p.updatedAt)}</Text></div>{onMac() && ((p.stage === 'waiting' && p.asked !== 'you') || p.stage === 'failed' || p.stage === 'stopped') && <Small onClick={() => void doIt(call('ic.begin', p.id), 'Started.').then(reload)}>{p.stage === 'waiting' ? 'Start' : 'Try again'}</Small>}{onMac() && ['waiting', 'gathering', 'extracting'].includes(p.stage) && <Small onClick={() => void doIt(call('ic.stopResearch', p.id), 'Stopped.').then(reload)}>Stop</Small>}</li>)}</ul>}</Box>
    </div>
  )
}
function One({ id }: { id: number }) {
  const [p, reload, err] = useCentre<PipelineFull>(() => call('ic.pipeline', id), [id])
  const [text, setText] = useState<string | null>(null), [busy, setBusy] = useState(false)
  if (!p) return <><Small onClick={() => toPage('research')}>All research</Small><Load err={err} /></>
  const mac = onMac(), act = (x: Promise<unknown>, ok?: string) => void doIt(x, ok).then(reload), short = (t: string) => t.replace(/\s*\(“[\s\S]*”\)$/, ''), quote = (t: string) => /\(“([\s\S]+)”\)$/.exec(t)?.[1]
  const draft = async () => { setBusy(true); try { setText(await call('ic.draft', id)) } catch (e) { toast(errText(e), 'error') } setBusy(false) }
  return (
    <div className="space-y-3" data-testid="ic-research-one">
      <div className="flex flex-wrap items-center gap-3"><Small onClick={() => toPage('research')}>All research</Small><h2 className="min-w-0 text-[16px] text-ink">{p.question}</h2></div>
      <Steps p={p} /><Text>{says(p)}. {p.stage === 'waiting' ? '' : p.note}</Text>
      <div className="ic-two grid gap-3">
        <div className="min-w-0 space-y-3">
          {p.conflicts.length > 0 && <Box title="These may disagree" testid="ic-conflicts"><ul className="divide-y divide-white/10">{p.conflicts.map((c, i) => <li key={i} className="py-2 text-[13px]"><p className="text-ink">{c.why}</p><Text>{short(p.findings.find((f) => f.id === c.a)?.text ?? '')}</Text><Text>{short(p.findings.find((f) => f.id === c.b)?.text ?? '')}</Text></li>)}</ul></Box>}
          <Box title="Findings">{p.findings.length ? <ul className="divide-y divide-white/10">{p.findings.map((f) => <li key={f.id} className="py-2" data-testid="ic-finding"><p className="text-[13.5px] text-ink">{short(f.text)}</p>{quote(f.text) && <p className="mt-0.5 text-[12.5px] text-muted">In the report: “{quote(f.text)}”</p>}<div className="mt-1 flex flex-wrap items-center gap-3"><span className="text-[12.5px] text-muted">{f.source ? <button className="text-accent hover:underline" onClick={() => f.source?.url && openUrl(f.source.url)}>{f.source.title}</button> : 'JARVIS found no source for this one'}{f.source ? `, reliability ${f.source.score} of 100` : ''}</span>{f.accepted ? <span className="text-[12.5px] text-muted"><Check size={12} className="inline" /> Accepted</span> : mac && <span className="flex gap-1.5"><Small onClick={() => act(call('ic.accept', id, f.id, true))} testid="ic-accept"><Check size={12} className="inline" /> Accept</Small><Small onClick={() => act(call('ic.accept', id, f.id, false))}><X size={12} className="inline" /> Reject</Small></span>}</div></li>)}</ul> : <Nothing>{['review', 'done'].includes(p.stage) ? 'No exact passages were found. You can add findings in the Research Workspace.' : 'They appear when the sources are read.'}</Nothing>}</Box>
        </div>
        <div className="min-w-0 space-y-3">
          {(p.stage === 'review' || p.stage === 'done') && <Box title="Conclusion"><textarea className={`${input} h-36`} value={text ?? p.conclusion} onChange={(e) => setText(e.target.value)} disabled={!mac} placeholder="What is the answer?" aria-label="Conclusion" data-testid="ic-conclusion" />{mac && <div className="mt-2 flex flex-wrap gap-2"><Small onClick={() => void draft()} disabled={busy}>{busy ? 'Writing…' : 'Draft from accepted findings'}</Small><Small onClick={() => act(call('ic.conclude', id, text ?? p.conclusion), 'Conclusion saved.')} disabled={(text ?? p.conclusion).trim().length < 10} testid="ic-conclude">Save</Small></div>}{p.stage === 'done' && <div className="mt-2 flex flex-wrap gap-2">{mac && !p.remembered && <Small onClick={() => act(call('ic.remember', id))} testid="ic-remember">Suggest to memory</Small>}<Small onClick={() => void call('ic.exportResearch', id).then((t) => save(t, `research-${id}.md`, 'text/markdown'), (e) => toast(errText(e), 'error'))}>Export with citations</Small></div>}{p.remembered && <Text>Sent to the memory review list.</Text>}</Box>}
          <Box title={`Sources${p.sourceList.length ? ` (${p.sourceList.length})` : ''}`}>{p.sourceList.length ? <ul className="divide-y divide-white/5">{p.sourceList.map((s) => <li key={s.id} className="py-1.5 text-[13px]"><button className="text-left text-ink hover:text-accent" onClick={() => s.url && openUrl(s.url)}>{s.title} {s.url && <ExternalLink size={11} className="inline" aria-label="opens in your browser" />}</button><p className="text-[12px] text-muted" title={s.why.join('. ')}>{SOURCE_LABEL[s.type as SourceType]}, reliability {s.score} of 100 ({band(s.score).toLowerCase()}){s.used ? `, ${s.used} finding${s.used === 1 ? '' : 's'}` : ''}</p></li>)}</ul> : <Nothing>None yet.</Nothing>}</Box>
          {p.resId && <Small onClick={() => go({ view: 'research', focus: String(p.resId) })}>Open in the Research Workspace</Small>}
        </div>
      </div>
    </div>
  )
}
