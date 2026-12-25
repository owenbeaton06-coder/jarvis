// C. Task orchestration: every open agent task, what it waits for, and the graph of what depends on what.
import { useState } from 'react'
import { call } from '../lib/rpc'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, input, Nothing } from '../ops/ui'
import { doIt } from '../security/ui'
import { ago, Graph, Load, useCentre, words } from './parts'

export function Work() {
  const [t, reload, err] = useCentre(() => call('ic.tasks'))
  const [text, setText] = useState(''), [prio, setPrio] = useState(3)
  if (!t) return <Load err={err} />
  const byId = new Map(t.queue.map((q) => [q.id, q.missionId]))
  const start = () => void doIt(call('wf.createMission', { objective: text.trim(), priority: prio }), 'JARVIS is planning the tasks.').then((ok) => { if (ok) setText(''); reload() })
  return (
    <div className="space-y-3">
      {onMac() && <Box title="Give the agents an objective"><form className="space-y-2" onSubmit={(e) => { e.preventDefault(); start() }}><textarea className={`${input} h-20`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Describe the result you want. JARVIS splits it into tasks, runs what it can side by side, checks the results and writes a report." aria-label="Objective" data-testid="ic-mission" /><div className="flex flex-wrap items-center gap-3"><button className="hud-btn text-[12.5px]" disabled={text.trim().length < 8} data-testid="ic-mission-go">Plan and start</button><label className="flex items-center gap-2 text-[12.5px] text-muted">Priority<select className={`${input} !w-auto`} value={prio} onChange={(e) => setPrio(Number(e.target.value))}><option value={1}>Urgent</option><option value={2}>High</option><option value={3}>Normal</option><option value={4}>Low</option></select></label><span className="text-[12.5px] text-muted">Anything that sends, spends, deletes or changes settings still asks you first.</span></div></form></Box>}
      <Box title="What depends on what" right={<span className="text-[12.5px] text-muted">{t.parallel} running side by side, at most {t.limit}</span>}>{t.graph.length ? <Graph nodes={t.graph} critical={t.critical} label="Tasks of the active missions and their dependencies" testid="ic-task-graph" onOpen={(id) => { const m = byId.get(id); if (m) go({ view: 'workforce', focus: `mission:${m}` }) }} /> : <Nothing>No mission is active. The graph appears as soon as one is planned.</Nothing>}</Box>
      <Box title="Queue">{t.queue.length ? <div className="overflow-x-auto scroll-thin"><table className="w-full min-w-[680px] text-left text-[13px]" data-testid="ic-queue"><thead className="text-[12px] text-muted"><tr><th className="py-1 font-normal">Task</th><th className="font-normal">Agent</th><th className="font-normal">Status</th><th className="font-normal">Held up by</th><th className="text-right font-normal">Try</th></tr></thead><tbody>{t.queue.map((q) => <tr key={q.id} className="border-t border-white/5 align-top"><td className="py-1.5 pr-3"><button className="text-left text-ink hover:text-accent" onClick={() => go({ view: 'workforce', focus: `mission:${q.missionId}` })}>{q.title}</button><p className="text-[12px] text-muted">{q.mission}</p></td><td className="pr-3 text-muted">{q.agent}</td><td className="pr-3 text-muted">{words(q.status)}{q.stage ? <span className="block text-[12px]">{q.stage}{q.startedAt ? `, since ${ago(q.startedAt)}` : ''}</span> : null}</td><td className="pr-3 text-muted">{q.blocked ?? q.error ?? ''}</td><td className="whitespace-nowrap text-right tabular-nums text-muted">{q.attempts} of {q.maxAttempts}</td></tr>)}</tbody></table></div> : <Nothing>The queue is empty.</Nothing>}</Box>
    </div>
  )
}
