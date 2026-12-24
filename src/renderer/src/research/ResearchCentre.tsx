// RESEARCH WORKSPACE. What you wrote, what a source says and what an AI suggests are always kept apart, and a
// verdict counts only findings you accepted that come from a named source.
import { useEffect, useState } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { band, SOURCE_LABEL, SOURCE_TYPES, VERDICT_LABEL, type ResFull, type ResSource, type SourceType, type Stance } from '@shared/ops/research'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'
import { useLoad } from '../anomaly/AnomalyCentre'
import { doIt, Small } from '../security/ui'
import { Box, input, Nothing } from '../ops/ui'

const useRes = <T,>(fn: () => Promise<T>, deps: unknown[] = []) => useLoad(fn, deps, 0, 'research')
export function ResearchCentre() {
  const focus = useStore((s) => s.researchFocus)
  const [id, setId] = useState<number | null>(focus?.id ?? null)
  useEffect(() => { if (focus) setId(focus.id) }, [focus])
  return id ? <Project key={id} id={id} back={() => setId(null)} open={setId} /> : <List open={setId} />
}
function List({ open }: { open: (id: number) => void }) {
  const [xs, , err] = useRes(() => call('res.list'))
  const [reports] = useRes(() => call('intel.list'))
  const [title, setTitle] = useState(''), [goal, setGoal] = useState('')
  const make = async () => { try { open(await call('res.create', { title, goal })) } catch (e) { toast(errText(e), 'error') } }
  const done = (reports ?? []).filter((r) => r.status === 'done' && r.kind !== 'document').slice(0, 12)
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scroll-thin" data-testid="research-list">
      <Box title="Start research"><form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void make() }}><input className={`${input} !w-[280px]`} placeholder="What are you researching?" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="res-title" /><input className={`${input} min-w-[220px] !w-auto flex-1`} placeholder="What do you want to find out? (optional)" aria-label="Goal" value={goal} onChange={(e) => setGoal(e.target.value)} /><button className="hud-btn primary text-[12.5px]" disabled={!title.trim()} data-testid="res-create"><Plus size={12} className="mr-1 inline" />Start</button></form></Box>
      <Box title="Your research">{err ? <Nothing>{err}</Nothing> : !xs ? <Nothing>Reading…</Nothing> : !xs.length ? <Nothing>None yet.</Nothing> : <ul className="divide-y divide-white/10">{xs.map((r) => <li key={r.id}><button className="w-full py-2 text-left hover:text-accent" onClick={() => open(r.id)} data-testid="res-row"><span className="text-[13.5px] text-ink">{r.title}</span><span className="block text-[12px] text-muted">{r.topic}{r.status === 'active' ? '' : `, ${r.status}`}. {r.sources} source{r.sources === 1 ? '' : 's'}, {r.findings} finding{r.findings === 1 ? '' : 's'}, {r.hypotheses} hypothes{r.hypotheses === 1 ? 'is' : 'es'}, {r.open} open question{r.open === 1 ? '' : 's'}</span></button></li>)}</ul>}</Box>
      {done.length > 0 && <Box title="From your finished reports"><p className="mb-1 text-[12.5px] text-muted">This takes the report’s question and sources. You decide what counts as a finding.</p><ul className="divide-y divide-white/5">{done.map((r) => <li key={r.id} className="flex items-center gap-3 py-1.5 text-[13px]"><span className="min-w-0 flex-1 truncate text-ink">{r.title}</span><Small onClick={() => void call('res.fromReport', r.id).then((x) => (toast(`${x.sources} sources taken from the report.`), open(x.id)), (e) => toast(errText(e), 'error'))}>Use it</Small></li>)}</ul></Box>}
    </div>
  )
}
/** A one-line box that adds something and empties itself. */
function Add({ label, go, testid }: { label: string; go: (t: string) => Promise<unknown>; testid?: string }) {
  const [t, setT] = useState('')
  return <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void doIt(go(t.trim()).then(() => undefined)).then((ok) => ok && setT('')) }}><input className={input} placeholder={label} aria-label={label} value={t} onChange={(e) => setT(e.target.value)} data-testid={testid} /><button className="hud-btn text-[12px]" disabled={!t.trim()}>Add</button></form>
}
const Bin = ({ what, go }: { what: string; go: () => void }) => <button className="shrink-0 p-0.5 text-faint hover:text-ink" aria-label={`Remove ${what}`} onClick={go}><Trash2 size={12} /></button>
function Project({ id, back, open }: { id: number; back: () => void; open: (id: number) => void }) {
  const [r, load, err] = useRes<ResFull>(() => call('res.get', id), [id])
  const [concl, setConcl] = useState<string | null>(null)
  const [answer, setAnswer] = useState<{ id: number; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const title = r?.project.title
  useEffect(() => { if (title) useStore.setState({ subject: { title, kind: 'research' } }); return () => useStore.setState({ subject: null }) }, [title])
  if (!r) return <div className="p-3"><Small onClick={back}>All research</Small><Nothing>{err ?? 'Reading…'}</Nothing></div>
  const act = (p: Promise<unknown>, ok?: string) => void doIt(p.then((x) => (typeof x === 'string' ? x : undefined)), ok).then(load)
  const copy = async (as: 'markdown' | 'bibtex' | 'references') => { try { await navigator.clipboard.writeText(await call('res.export', id, as)); toast('Copied.') } catch (e) { toast(errText(e), 'error') } }
  const p = r.project
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid="research-project">
      <div className="mb-3 flex flex-wrap items-center gap-2"><Small onClick={back}><ArrowLeft size={12} className="mr-1 inline" />All research</Small><h2 className="min-w-0 text-[15px] text-ink">{p.title}</h2><span className="text-[12px] text-muted">{p.topic}</span>
        <span className="ml-auto flex flex-wrap items-center gap-2"><select className={`${input} !w-auto`} aria-label="Status" value={p.status} onChange={(e) => act(call('res.update', id, { status: e.target.value as 'active' }))}><option value="active">Active</option><option value="paused">Paused</option><option value="done">Done</option></select><Small onClick={() => void copy('markdown')}>Copy as text</Small><Small onClick={() => void copy('references')}>Copy references</Small><Small onClick={() => void copy('bibtex')}>Copy BibTeX</Small>{sure ? <Small danger onClick={() => void doIt(call('res.remove', id), 'Deleted.').then((ok) => ok && back())}>Delete everything in it</Small> : <Bin what="this research" go={() => setSure(true)} />}</span></div>
      {p.goal && <p className="mb-3 max-w-[80ch] text-[13px] text-muted">{p.goal}</p>}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <div className="space-y-3">
          <Box title="Hypotheses" testid="res-hyps">{r.hypotheses.map((h) => <div key={h.id} className="border-b border-white/5 py-2 text-[13px]" data-testid="res-hyp"><div className="flex gap-2"><p className="min-w-0 flex-1 text-ink">{h.text}</p><Bin what="hypothesis" go={() => act(call('res.del', 'hypothesis', h.id))} /></div><p className="text-[12.5px] text-muted"><span className="text-ink">{VERDICT_LABEL[h.weighing.verdict]}</span>{h.weighing.strength !== 'none' ? ` (${h.weighing.strength})` : ''}. {h.weighing.why}</p><label className="mt-1 flex items-center gap-2 text-[12px] text-faint">Your decision<select className={`${input} !w-auto !py-0.5`} value={h.decided} onChange={(e) => act(call('res.decide', h.id, e.target.value as ''))}><option value="">not decided</option><option value="accepted">accepted</option><option value="rejected">rejected</option><option value="parked">parked</option></select></label></div>)}{!r.hypotheses.length && <Nothing>What do you think is true? Write it so that evidence could prove it wrong.</Nothing>}<Add label="A hypothesis" testid="res-add-hyp" go={(t) => call('res.addHypothesis', id, t).then(load)} /></Box>
          {r.contradictions.length > 0 && <Box title="Findings that disagree" testid="res-contra">{r.contradictions.map((c) => <p key={`${c.hypothesisId}-${c.a}-${c.b}`} className="py-1 text-[13px] text-muted">On “{r.hypotheses.find((h) => h.id === c.hypothesisId)?.text}”: <span className="text-ink">{r.findings.find((f) => f.id === c.a)?.text}</span> against <span className="text-ink">{r.findings.find((f) => f.id === c.b)?.text}</span></p>)}</Box>}
          <Findings r={r} act={act} load={load} />
        </div>
        <div className="space-y-3">
          <Box title="Questions" testid="res-questions">{r.questions.map((q) => <div key={q.id} className="border-b border-white/5 py-1.5 text-[13px]"><div className="flex items-start gap-2"><p className={`min-w-0 flex-1 ${q.open ? 'text-ink' : 'text-muted'}`}>{q.text}</p>{q.open && <Small onClick={() => act(call('res.questionToTask', q.id), 'Added to your tasks.')}>Make it a task</Small>}<Small onClick={() => setAnswer({ id: q.id, text: q.answer })}>{q.answer ? 'Edit answer' : 'Answer'}</Small><Bin what="question" go={() => act(call('res.del', 'question', q.id))} /></div>{answer?.id === q.id ? <div className="mt-1 flex gap-2"><textarea className={input} rows={2} aria-label="Answer" value={answer.text} onChange={(e) => setAnswer({ ...answer, text: e.target.value })} /><Small onClick={() => { act(call('res.answerQuestion', q.id, answer.text)); setAnswer(null) }}>Save</Small></div> : q.answer && <p className="text-[12.5px] text-muted">{q.answer}</p>}</div>)}<Add label="A question" testid="res-add-q" go={(t) => call('res.addQuestion', id, t).then(load)} /></Box>
          <Sources r={r} act={act} load={load} />
          <Box title="Conclusion"><textarea className={input} rows={4} aria-label="Conclusion" placeholder="What did you find out? Only you write this." value={concl ?? p.conclusion} onChange={(e) => setConcl(e.target.value)} data-testid="res-conclusion" /><div className="mt-2 flex gap-2"><Small disabled={concl === null || concl === p.conclusion} testid="res-save-conclusion" onClick={() => { act(call('res.update', id, { conclusion: concl ?? '' }), 'Saved.'); setConcl(null) }}>Save</Small><Small disabled={!p.conclusion} onClick={() => act(call('res.remember', id))}>Suggest it as a memory</Small></div></Box>
          <Box title="Notes">{r.notes.map((n) => <div key={n.id} className="flex gap-2 border-b border-white/5 py-1.5 text-[13px]"><p className="min-w-0 flex-1 whitespace-pre-wrap text-ink">{n.text}</p><Bin what="note" go={() => act(call('res.del', 'note', n.id))} /></div>)}<Add label="A note" go={(t) => call('res.addNote', id, t).then(load)} /></Box>
          {r.related.length > 0 && <Box title="Related research">{r.related.map((x) => <button key={x.id} className="block py-1 text-left text-[13px] text-ink hover:text-accent" onClick={() => open(x.id)}>{x.title}<span className="block text-[12px] text-muted">{x.why}</span></button>)}</Box>}
          <Box title="History"><ul className="max-h-[220px] overflow-y-auto text-[12.5px] scroll-thin">{r.timeline.map((t, i) => <li key={i} className="flex gap-3 py-0.5"><time className="w-[110px] shrink-0 text-faint">{new Date(t.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time><span className="text-muted">{t.text}</span></li>)}</ul></Box>
        </div>
      </div>
    </div>
  )
}
type Act = (p: Promise<unknown>, ok?: string) => void
const STANCE: [Stance, string][] = [['supports', 'supports'], ['contradicts', 'speaks against'], ['neutral', 'is about']]
function Findings({ r, act, load }: { r: ResFull; act: Act; load: () => void }) {
  const [text, setText] = useState(''), [src, setSrc] = useState(''), [hyp, setHyp] = useState(''), [st, setSt] = useState<Stance>('supports')
  const [paste, setPaste] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const id = r.project.id
  const add = () => void doIt(call('res.addFinding', id, { text, sourceId: src ? Number(src) : null, links: hyp ? [{ hypothesisId: Number(hyp), stance: st }] : [] }).then(() => undefined)).then((ok) => { if (ok) (setText(''), load()) })
  const suggest = async () => { setBusy(true); const ok = await doIt(call('res.suggest', id, { text: paste ?? '', sourceId: src ? Number(src) : null }).then((x) => `${x.added} suggested${x.dropped ? `, ${x.dropped} left out because the words were not in the text` : ''}.`)); setBusy(false); if (ok) (setPaste(null), load()) }
  return (
    <Box title="Findings" testid="res-findings" right={<Small onClick={() => setPaste(paste === null ? '' : null)}>{paste === null ? 'Suggest from text' : 'Cancel'}</Small>}>
      {paste !== null && <div className="mb-2 space-y-2"><textarea className={input} rows={5} aria-label="Text to read" placeholder="Paste a passage. The AI points out findings; each stays a suggestion until you accept it." value={paste} onChange={(e) => setPaste(e.target.value)} /><Small disabled={busy || paste.length < 60} onClick={() => void suggest()}>{busy ? 'Reading…' : 'Suggest findings'}</Small></div>}
      {r.findings.map((f) => <div key={f.id} className={`border-b border-white/5 py-2 text-[13px] ${f.accepted ? '' : 'border-l-2 border-l-[#b79cf5] pl-2'}`} data-testid="res-finding">
        <div className="flex gap-2"><p className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{f.text}</p>{f.accepted ? <Bin what="finding" go={() => act(call('res.del', 'finding', f.id))} /> : <><Small onClick={() => act(call('res.accept', f.id, true))}>Accept</Small><Small onClick={() => act(call('res.accept', f.id, false))}>Reject</Small></>}</div>
        <p className="text-[12px] text-muted">{f.basis === 'ai' ? (f.accepted ? 'Suggested by AI, accepted by you. ' : 'Suggested by AI. It does not count until you accept it. ') : ''}{f.sourceId ? `From: ${r.sources.find((s) => s.id === f.sourceId)?.title ?? 'a removed source'}` : 'No source, so it does not count as evidence'}</p>
        {f.links.map((l) => <p key={l.hypothesisId} className="flex items-center gap-2 text-[12px] text-faint"><span className="min-w-0 truncate">{STANCE.find((s) => s[0] === l.stance)![1]}: {r.hypotheses.find((h) => h.id === l.hypothesisId)?.text}</span><button className="shrink-0 hover:text-ink" onClick={() => act(call('res.link', f.id, l.hypothesisId, null))}>Unlink</button></p>)}
        {r.hypotheses.length > f.links.length && <select className={`${input} mt-1 !w-auto max-w-full !py-0.5 text-[12px]`} aria-label="Link to a hypothesis" value="" onChange={(e) => { const [h, s] = e.target.value.split('|'); act(call('res.link', f.id, Number(h), s as Stance)) }}><option value="">Link to a hypothesis</option>{r.hypotheses.filter((h) => !f.links.some((l) => l.hypothesisId === h.id)).flatMap((h) => STANCE.map(([s, l]) => <option key={h.id + s} value={`${h.id}|${s}`}>{l}: {h.text.slice(0, 60)}</option>))}</select>}
      </div>)}
      <div className="mt-2 space-y-2"><textarea className={input} rows={2} placeholder="What did you find?" aria-label="Finding" value={text} onChange={(e) => setText(e.target.value)} data-testid="res-finding-text" />
        <div className="flex flex-wrap gap-2"><select className={`${input} !w-auto max-w-[220px]`} aria-label="Source" value={src} onChange={(e) => setSrc(e.target.value)} data-testid="res-finding-src"><option value="">No source</option>{r.sources.map((s) => <option key={s.id} value={s.id}>{s.title.slice(0, 60)}</option>)}</select>{r.hypotheses.length > 0 && <><select className={`${input} !w-auto`} aria-label="How it relates" value={st} disabled={!hyp} onChange={(e) => setSt(e.target.value as Stance)} data-testid="res-finding-stance">{STANCE.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><select className={`${input} !w-auto max-w-[220px]`} aria-label="Hypothesis" value={hyp} onChange={(e) => setHyp(e.target.value)} data-testid="res-finding-hyp"><option value="">no hypothesis</option>{r.hypotheses.map((h) => <option key={h.id} value={h.id}>{h.text.slice(0, 60)}</option>)}</select></>}<button className="hud-btn text-[12px]" disabled={!text.trim()} onClick={add} data-testid="res-add-finding">Add</button></div></div>
    </Box>
  )
}
function Sources({ r, act, load }: { r: ResFull; act: Act; load: () => void }) {
  const id = r.project.id
  const [cand] = useRes(() => call('res.candidates'))
  const [edit, setEdit] = useState<number | null>(null)
  return (
    <Box title="Sources" testid="res-sources">
      {r.sources.map((s) => <Source key={s.id} s={s} edit={edit === s.id} setEdit={(on) => setEdit(on ? s.id : null)} act={act} />)}
      {!r.sources.length && <Nothing>Add a web address, a DOI, or a title.</Nothing>}
      <Add label="Web address, DOI or title" testid="res-add-source" go={(t) => call('res.addSource', id, { ref: t }).then((x) => (load(), x.note && toast(x.note)))} />
      {!!cand?.length && <label className="mt-2 block text-[12px] text-faint">Attach a signal from Scientific Intelligence (a candidate, not a discovery)<select className={input} value="" onChange={(e) => e.target.value && act(call('res.addCandidate', id, Number(e.target.value)), 'Added as an unconfirmed candidate.')}><option value="">Choose</option>{cand.map((c) => <option key={c.id} value={c.id}>{c.label}: {c.detail}</option>)}</select></label>}
    </Box>
  )
}
function Source({ s, edit, setEdit, act }: { s: ResSource; edit: boolean; setEdit: (on: boolean) => void; act: Act }) {
  const [score, setScore] = useState(String(s.score))
  return (
    <div className="border-b border-white/5 py-2 text-[13px]" data-testid="res-source">
      <div className="flex items-start gap-2"><p className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{s.title}</p><Small onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Rate'}</Small><Bin what="source" go={() => act(call('res.del', 'source', s.id))} /></div>
      <p className="text-[12px] text-muted [overflow-wrap:anywhere]">{[SOURCE_LABEL[s.type], s.publisher, s.year, s.authors].filter(Boolean).join(', ')}</p>
      {s.url && <p className="truncate text-[12px] text-faint">{s.url}</p>}
      <p className="text-[12px] text-muted">Credibility {s.score} of 100 ({band(s.score)}{s.yours ? ', your rating' : ''}): {s.why.join('; ')}</p>
      {edit && <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-faint"><select className={`${input} !w-auto`} aria-label="Kind of source" value={s.type} onChange={(e) => act(call('res.rateSource', s.id, { type: e.target.value as SourceType }))}>{SOURCE_TYPES.map((t) => <option key={t} value={t}>{SOURCE_LABEL[t]}</option>)}</select><input type="number" min={0} max={100} className={`${input} !w-[80px]`} aria-label="Your rating" value={score} onChange={(e) => setScore(e.target.value)} /><Small onClick={() => act(call('res.rateSource', s.id, { score: Number(score) }), 'Your rating is used.')}>Use my rating</Small></div>}
    </div>
  )
}
