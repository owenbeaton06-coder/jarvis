// D. Long-term objectives. A plan is always shown before it is saved; agents start only when you say so.
import { useEffect, useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import type { ObjectivePlan } from '@shared/centre/objective'
import type { ObjectiveFull } from '@shared/centre/views'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, input, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, Bar, day, Graph, Load, openWhere, PaceTag, Text, toPage, useCentre, words } from './parts'

type AgentName = { id: string; name: string; does: string }
export function PlanEditor({ plan, agents, decision, done }: { plan: ObjectivePlan; agents: AgentName[]; decision?: number; done: (goal: number | null) => void }) {
  const [p, setP] = useState(plan), [busy, setBusy] = useState(false)
  const ms = (i: number, x: Partial<ObjectivePlan['milestones'][number]>) => setP({ ...p, milestones: p.milestones.map((m, j) => (j === i ? { ...m, ...x } : m)) })
  const drop = (i: number) => { const k = p.milestones[i].key; setP({ ...p, milestones: p.milestones.filter((_, j) => j !== i).map((m) => ({ ...m, needs: m.needs.filter((n) => n !== k) })) }) }
  const save = async () => { setBusy(true); try { done(await call('ic.createObjective', p, decision ?? null)) } catch (e) { toast(errText(e), 'error') } setBusy(false) }
  return (
    <Box title="Look at the plan before you save it" testid="ic-plan" right={<Small onClick={() => done(null)}>Cancel</Small>}>
      {p.notes.map((n) => <Text key={n}>{n}</Text>)}
      <div className="mt-2 flex flex-wrap gap-2"><input className={`${input} min-w-[220px] flex-1`} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} aria-label="Name" /><label className="flex items-center gap-2 text-[12.5px] text-muted">Days<input type="number" min={1} max={1500} className={`${input} !w-[80px]`} value={p.days} onChange={(e) => setP({ ...p, days: Number(e.target.value) || 1 })} /></label></div>
      <textarea className={`${input} mt-2 h-16`} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} aria-label="Description" />
      <ol className="mt-2 divide-y divide-white/10">{p.milestones.map((m, i) => (
        <li key={m.key} className="py-2" data-testid="ic-plan-milestone">
          <div className="flex flex-wrap items-center gap-2"><input className={`${input} min-w-[200px] flex-1`} value={m.name} onChange={(e) => ms(i, { name: e.target.value })} aria-label={`Milestone ${i + 1}`} /><label className="flex items-center gap-1.5 text-[12.5px] text-muted">Done by day<input type="number" min={0} className={`${input} !w-[70px]`} value={m.days} onChange={(e) => ms(i, { days: Number(e.target.value) || 0 })} /></label><select className={`${input} !w-[190px]`} value={m.agent ?? ''} onChange={(e) => ms(i, { agent: e.target.value || null })} aria-label="Who does it"><option value="">Me</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select><button className="text-muted hover:text-ink" onClick={() => drop(i)} aria-label={`Remove ${m.name}`} disabled={p.milestones.length < 2}><Trash2 size={14} /></button></div>
          {m.description && <Text>{m.description}</Text>}
          {m.tasks.length > 0 && <Text>Steps: {m.tasks.join('; ')}</Text>}
          <Text>{m.needs.length ? `After ${m.needs.map((n) => p.milestones.find((x) => x.key === n)?.name).filter(Boolean).join(', ')}` : 'Can start right away'}</Text>
        </li>))}</ol>
      <h4 className="mt-2 text-[13px] text-ink">Finished when</h4><ul className="list-disc pl-5 text-[12.5px] text-muted">{p.doneWhen.map((d) => <li key={d}>{d}</li>)}</ul>
      {p.risks.length > 0 && <><h4 className="mt-2 text-[13px] text-ink">Risks</h4><ul className="list-disc pl-5 text-[12.5px] text-muted">{p.risks.map((d) => <li key={d}>{d}</li>)}</ul></>}
      <button className="hud-btn mt-3 text-[12.5px]" onClick={() => void save()} disabled={busy || !p.name.trim() || p.milestones.some((m) => !m.name.trim())} data-testid="ic-plan-save"><Check size={13} className="inline" /> Save this objective</button>
    </Box>
  )
}
export function Objectives({ id }: { id: string | null }) {
  const [xs, , err] = useCentre(() => call('ic.objectives'))
  const [agents] = useCentre(() => call('ic.agents'))
  const [text, setText] = useState(''), [days, setDays] = useState(''), [plan, setPlan] = useState<ObjectivePlan | null>(null), [busy, setBusy] = useState(false)
  if (id) return <One key={id} id={Number(id)} agents={agents ?? []} />
  const think = async () => { setBusy(true); try { setPlan(await call('ic.planObjective', text, days ? Number(days) : null)) } catch (e) { toast(errText(e), 'error') } setBusy(false) }
  if (plan) return <PlanEditor plan={plan} agents={agents ?? []} done={(g) => { setPlan(null); if (g) { setText(''); toPage('objectives', String(g)) } }} />
  return (
    <div className="space-y-3">
      {onMac() && <Box title="New objective"><form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void think() }}><textarea className={`${input} h-16`} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: research a business opportunity in used sports equipment" aria-label="Objective" data-testid="ic-objective" /><div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-[12.5px] text-muted">Finish in<input type="number" min={1} max={1500} className={`${input} !w-[80px]`} value={days} onChange={(e) => setDays(e.target.value)} placeholder="any" />days</label><button className="hud-btn text-[12.5px]" disabled={busy || text.trim().length < 8} data-testid="ic-objective-plan"><Plus size={13} className="inline" /> {busy ? 'Planning…' : 'Make a plan'}</button></div></form></Box>}
      <Box title="Your objectives" right={<Small onClick={() => go({ view: 'performance' })}>Goals and habits</Small>}>{!xs ? <Nothing>{err ?? 'Reading…'}</Nothing> : !xs.length ? <Nothing>None yet. Goals you make in Performance Intelligence appear here too.</Nothing> : <ul className="divide-y divide-white/10" data-testid="ic-objective-list">{xs.map((o) => <li key={o.id} className="py-2.5"><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><button className="min-w-0 text-left text-[14px] text-ink hover:text-accent" onClick={() => toPage('objectives', String(o.id))}>{o.name}</button><PaceTag pace={o.assessment.pace} /><span className="ml-auto text-[12.5px] tabular-nums text-muted">{o.progress}%{o.due ? `, due ${day(o.due)}` : ''}</span></div><div className="my-1.5"><Bar value={o.progress} expected={o.assessment.expected} label={o.name} /></div><Text>{o.assessment.reasons[0] ?? (o.next ? `Next: ${o.next}` : o.milestones ? 'All milestones are finished' : 'No milestones yet')}{o.milestones ? ` (${o.done} of ${o.milestones} milestones)` : ''}{o.agents ? `. ${o.agents} with the agents now` : ''}</Text></li>)}</ul>}</Box>
    </div>
  )
}
function One({ id, agents }: { id: number; agents: AgentName[] }) {
  const [o, reload, err] = useCentre<ObjectiveFull>(() => call('ic.objective', id), [id])
  const [q, setQ] = useState('')
  useEffect(() => setQ(''), [id])
  if (!o) return <><Small onClick={() => toPage('objectives')}>All objectives</Small><Load err={err} /></>
  const g = o.goal, mac = onMac(), act = (p: Promise<unknown>, ok?: string) => void doIt(p, ok).then(reload)
  const mission = (m: number) => o.links.find((l) => l.kind === 'mission' && l.milestoneId === m)
  return (
    <div className="space-y-3" data-testid="ic-objective-one">
      <div className="flex flex-wrap items-center gap-3"><Small onClick={() => toPage('objectives')}>All objectives</Small><h2 className="text-[16px] text-ink">{g.name}</h2><PaceTag pace={o.assessment.pace} />{g.status !== 'active' && <span className="text-[12.5px] text-muted">{words(g.status)}</span>}</div>
      {g.description && <p className="max-w-[75ch] text-[13px] text-muted">{g.description}</p>}
      <div className="max-w-[720px]"><Bar value={Math.round(g.progress)} expected={o.assessment.expected} label={g.name} /><Text>{Math.round(g.progress)}% done{o.assessment.expected !== null ? `, ${o.assessment.expected}% of the time has passed` : ''}{g.targetDate ? `, due ${day(g.targetDate)}` : ''}</Text></div>
      {(o.assessment.reasons.length > 0 || o.assessment.proposals.length > 0) && <Box title={['behind', 'overdue', 'slipping'].includes(o.assessment.pace) ? 'It is falling behind' : 'To know'} testid="ic-behind"><ul className="list-disc pl-5 text-[13px] text-ink">{o.assessment.reasons.map((r) => <li key={r}>{r}</li>)}</ul>{o.assessment.proposals.length > 0 && <ul className="mt-2 divide-y divide-white/5">{o.assessment.proposals.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 py-1.5"><div className="min-w-[220px] flex-1"><p className="text-[13px] text-ink">{p.title}</p><Text>{p.why}</Text></div>{p.change && mac && <Small onClick={() => act(call('ic.adjust', id, p.id))} testid={`ic-adjust-${p.id}`}>Do this</Small>}</li>)}</ul>}</Box>}
      <div className="ic-two grid gap-3">
        <div className="min-w-0 space-y-3">
          <Box title="Milestones">{g.milestones.length ? <ul className="divide-y divide-white/10">{g.milestones.map((m) => { const x = mission(m.id), wait = o.waiting.includes(m.id), done = m.status === 'completed', live = x && ['planning', 'running', 'verifying', 'paused', 'awaiting_approval'].includes(x.status); return (
            <li key={m.id} className="py-2" data-testid="ic-milestone">
              <div className="flex flex-wrap items-center gap-2"><span className={`min-w-0 flex-1 text-[13.5px] ${done ? 'text-muted line-through' : 'text-ink'}`}>{m.name}</span>{m.deadline && <span className="text-[12px] text-muted">{day(m.deadline)}</span>}{mac && !done && <select className={`${input} !w-[180px] !py-1`} value={o.agents[m.id]?.id ?? ''} onChange={(e) => act(call('ic.assign', m.id, e.target.value || null))} aria-label={`Who does ${m.name}`}><option value="">Me</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}{mac && !done && !live && !wait && <Small onClick={() => act(call('ic.startMilestone', m.id), 'The agents have it.')} testid="ic-start-milestone">Give to the agents</Small>}{mac && <Small onClick={() => act(call('ic.completeMilestone', m.id, !done))} testid="ic-milestone-done">{done ? 'Open again' : 'Finished'}</Small>}</div>
              {m.description && !done && <Text>{m.description}</Text>}
              {x && !done && <p className="text-[12.5px] text-muted"><button className="text-accent hover:underline" onClick={() => go({ view: 'workforce', focus: `mission:${x.ref}` })}>Mission</button>: {words(x.status)}{wait ? '. Look at the result, then press Finished if it is good enough' : ''}</p>}
              {m.taskCount > 0 && !done && <ul className="mt-1 space-y-0.5">{g.tasks.filter((t) => t.milestoneId === m.id).map((t) => <li key={t.id}><label className="flex items-center gap-2 text-[12.5px] text-muted"><input type="checkbox" checked={!!t.completedAt} disabled={!mac} onChange={(e) => act(call('performance.updateTask', t.id, { completed: e.target.checked }))} />{t.title}</label></li>)}</ul>}
            </li>) })}</ul> : <Nothing>No milestones. Add them in Performance Intelligence.</Nothing>}</Box>
          {o.graph.length > 1 && <Box title="What depends on what"><Graph nodes={o.graph} critical={o.critical} label="Milestones and their dependencies" testid="ic-objective-graph" /></Box>}
          <Box title="Research, decisions and missions"><ul className="divide-y divide-white/5">{o.links.map((l) => <li key={l.id} className="flex flex-wrap gap-x-3 py-1.5 text-[13px]"><button className="min-w-0 text-left text-ink hover:text-accent" onClick={() => openWhere(l.kind === 'mission' ? { view: 'workforce', focus: `mission:${l.ref}` } : { page: l.kind === 'research' ? 'research' : 'strategy', id: l.ref })}>{l.title}</button><span className="text-[12.5px] text-muted">{words(l.kind)}, {l.status}</span></li>)}</ul>{!o.links.length && <Nothing>Nothing is linked yet.</Nothing>}{mac && <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); act(call('ic.ask', q, id), 'Research is queued.'); setQ('') }}><input className={`${input} min-w-[220px] flex-1`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="A question to research for this objective" aria-label="Research question" /><button className="hud-btn text-[12.5px]" disabled={q.trim().length < 8}>Research it</button></form>}</Box>
        </div>
        <div className="min-w-0 space-y-3">
          <Box title="Finished when"><ul className="space-y-1.5">{o.doneWhen.map((c) => <li key={c.id}><label className="flex items-start gap-2 text-[13px] text-ink"><input type="checkbox" className="mt-0.5" checked={c.done} disabled={c.kind !== 'check' || !mac} onChange={(e) => act(call('ic.check', id, c.id, e.target.checked))} /><span>{c.text}{c.kind !== 'check' && <span className="text-[12px] text-muted"> (worked out by JARVIS)</span>}</span></label></li>)}</ul>{mac && g.status === 'active' && <button className="hud-btn mt-2 text-[12.5px]" disabled={!o.ready} onClick={() => act(call('ic.finish', id), 'Objective finished.')} data-testid="ic-finish">Mark the objective finished</button>}</Box>
          {mac && <Box title="Let JARVIS prepare the next steps"><label className="flex items-start gap-2 text-[13px] text-ink"><input type="checkbox" className="mt-0.5" checked={o.helping} onChange={(e) => act(call('ic.helping', id, e.target.checked))} data-testid="ic-helping" /><span>When a milestone can start and has an agent, prepare its mission. Each one still waits for your approval.</span></label></Box>}
          <Box title="Log">{o.log.length ? <ol className="max-h-[420px] divide-y divide-white/5 overflow-y-auto scroll-thin">{o.log.map((l) => <li key={l.id} className="py-1.5 text-[12.5px]"><p className="text-ink [overflow-wrap:anywhere]">{l.text}</p><p className="text-muted">{l.actor === 'you' ? 'You' : l.actor}, {ago(l.at)}</p></li>)}</ol> : <Nothing>Nothing has happened yet.</Nothing>}</Box>
        </div>
      </div>
    </div>
  )
}
