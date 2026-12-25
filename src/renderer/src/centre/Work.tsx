// C. Tasks: several objectives at once, what runs now, what waits and why, and controls that act on the real engine.
import { useEffect, useMemo, useRef, useState } from 'react'
import { criticalPath, type GNode } from '@shared/centre/graph'
import type { ParallelTask, ParallelView } from '@shared/parallel'
import { call } from '../lib/rpc'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, Bar, Graph, Load, Tabs, Text, useCentre, words } from './parts'
import { AgentPick, Composer, Deadline, Priority, type Who } from './parallel/Composer'
import { Log } from './parallel/Log'
import { Report } from './parallel/Report'
import { len, Timeline } from './parallel/Timeline'

type Kind = 'active' | 'queued' | 'paused' | 'done' | 'failed'
const kindOf = (t: ParallelTask, paused: Set<string>): Kind => (t.status === 'running' || t.status === 'review' ? 'active' : t.status === 'completed' || t.status === 'skipped' ? 'done' : t.status === 'failed' || t.status === 'cancelled' ? 'failed' : t.held || paused.has(t.missionId) ? 'paused' : 'queued')
const OVER = ['completed', 'failed', 'cancelled']
function node(t: ParallelTask, by: Map<string, ParallelTask>): GNode {
  const open = t.needs.map((n) => by.get(n)).filter((x) => x && x.status !== 'completed' && x.status !== 'skipped')
  const state: GNode['state'] = t.status === 'completed' || t.status === 'skipped' ? 'done' : t.status === 'running' || t.status === 'review' ? 'running' : t.status === 'failed' || t.status === 'cancelled' ? 'failed' : t.held || t.status === 'awaiting_approval' || open.some((x) => x!.status === 'failed' || x!.status === 'cancelled') ? 'blocked' : open.length ? 'waiting' : 'ready'
  return { id: t.id, title: t.title, sub: t.agent, state, needs: t.needs }
}
export function Work() {
  const [v, reload, err] = useCentre(() => call('wf.parallel')), [agents] = useCentre(() => call('ic.agents'))
  const [group, setGroup] = useState(''), [kind, setKind] = useState<Kind | 'all'>('all'), [open, setOpen] = useState<string | null>(null)
  const live = !!v?.engine.running, seen = useRef<string | null>(null)
  // While something runs, the clock and the load move without a saved change.
  useEffect(() => { if (!live) return; const t = setInterval(() => document.visibilityState === 'visible' && reload(), 5000); return () => clearInterval(t) }, [live, reload])
  const now = v?.groups.find((g) => g.id === group) ?? v?.groups.find((g) => !OVER.includes(g.status)) ?? v?.groups[0]
  const shown = useMemo(() => v?.tasks.filter((t) => t.missionId === now?.id) ?? [], [v, now?.id])
  const graph = useMemo(() => { const by = new Map(shown.map((t) => [t.id, t])); return shown.map((t) => node(t, by)) }, [shown])
  if (!v) return <Load err={err} />
  const paused = new Set(v.groups.filter((g) => g.status === 'paused').map((g) => g.id)), who: Who = agents ?? []
  const count = (k: Kind) => v.tasks.filter((t) => kindOf(t, paused) === k).length, list = v.tasks.filter((t) => kind === 'all' || kindOf(t, paused) === kind)
  const control = (a: 'pause' | 'resume' | 'cancel' | 'retry') => void doIt(call('wf.missionControl', now!.id, a)).then(reload)
  return (
    <div className="space-y-3">
      {onMac() && <Composer agents={who} most={v.engine.max} started={() => { setGroup(''); reload() }} />}
      <div className="ic-two grid gap-3">
        <div className="min-w-0 space-y-3">
          <Box title="Tasks" right={<Tabs value={kind} set={setKind} label="Which tasks" options={[['all', `All ${v.tasks.length}`], ['active', `Running ${count('active')}`], ['queued', `Waiting ${count('queued')}`], ['paused', `Paused ${count('paused')}`], ['done', `Finished ${count('done')}`], ['failed', `Failed or cancelled ${count('failed')}`]]} />}>
            {list.length ? <ul className="max-h-[520px] divide-y divide-white/5 overflow-y-auto scroll-thin" data-testid="ic-queue">{list.map((t) => <Row key={t.id} t={t} over={OVER.includes(v.groups.find((g) => g.id === t.missionId)?.status ?? '')} group={v.groups.find((g) => g.id === t.missionId)} agents={who} open={open === t.id} show={() => setOpen(open === t.id ? null : t.id)} reload={reload} />)}</ul> : <Nothing>{kind === 'all' ? 'No tasks in the last day.' : 'None right now.'}</Nothing>}
          </Box>
          {now && <Box title={now.title} right={v.groups.length > 1 ? <select className="max-w-[260px] rounded border border-white/15 bg-black/30 px-2 py-1 text-[12.5px] text-ink" value={now.id} onChange={(e) => setGroup(e.target.value)} aria-label="Task group">{v.groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select> : undefined}>
            <div className="space-y-3" data-testid="pl-group">
              <Bar value={now.progress} label={`${now.title} progress`} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-muted">
                <span>{words(now.status)}, {now.done} of {now.total} finished</span>
                {now.parallel.peak > 0 && <span data-testid="pl-measured">Up to {now.parallel.peak} at the same time: {len(now.parallel.workMs)} of work in {len(now.parallel.busyMs)}{now.parallel.speedup && now.parallel.speedup >= 1.05 ? `, ${now.parallel.speedup.toFixed(1)} times as fast as one by one` : ''}</span>}
                {onMac() && <span className="ml-auto flex gap-1.5">{['running', 'planning', 'verifying'].includes(now.status) && <Small onClick={() => control('pause')} testid="pl-group-pause">Pause all</Small>}{now.status === 'paused' && <Small onClick={() => control('resume')} testid="pl-group-resume">Continue all</Small>}{now.status === 'failed' && <Small onClick={() => control('retry')}>Try again</Small>}{!OVER.includes(now.status) && <Small danger onClick={() => control('cancel')} testid="pl-group-cancel">Cancel all</Small>}</span>}
              </div>
              {now.pausedReason && now.status === 'paused' && <Text>{now.pausedReason}</Text>}
              {graph.length > 0 && <Graph nodes={graph} critical={criticalPath(graph)} label="Tasks of this group and what they wait for" testid="ic-task-graph" onOpen={setOpen} />}
              <h4 className="text-[13px] text-ink">When each task ran</h4>
              <Timeline runs={v.runs.filter((r) => r.missionId === now.id)} now={Date.parse(v.at)} onOpen={setOpen} />
            </div>
          </Box>}
          {now?.result && <Report id={now.id} onOpen={setOpen} />}
        </div>
        <div className="min-w-0 space-y-3">
          {open && <div ref={(el) => { if (el && seen.current !== open) { seen.current = open; el.scrollIntoView({ block: 'nearest' }) } }}><Log key={open} id={open} close={() => { seen.current = null; setOpen(null) }} /></div>}
          <Resources v={v} />
          <Box title="Agents at work">{v.agents.length ? <table className="w-full text-left text-[13px]" data-testid="pl-agents"><thead className="text-[12px] text-muted"><tr><th className="py-1 font-normal">Agent</th><th className="text-right font-normal">Running</th><th className="text-right font-normal">Waiting</th><th className="text-right font-normal">Finished</th></tr></thead><tbody>{v.agents.slice(0, 14).map((a) => <tr key={a.id} className="border-t border-white/5"><td className="py-1.5 pr-2 text-ink">{a.name}</td><td className="text-right tabular-nums text-muted">{a.running}</td><td className="text-right tabular-nums text-muted">{a.queued}</td><td className="text-right tabular-nums text-muted">{a.done}</td></tr>)}</tbody></table> : <Nothing>No agent has a task.</Nothing>}</Box>
        </div>
      </div>
    </div>
  )
}

function Row({ t, group, over, agents, open, show, reload }: { t: ParallelTask; group?: ParallelView['groups'][number]; over: boolean; agents: Who; open: boolean; show: () => void; reload: () => void }) {
  const act = (p: Parameters<typeof change>[1]) => void doIt(change(t.id, p)).then(reload)
  const ended = ['completed', 'skipped', 'failed', 'cancelled'].includes(t.status), says = t.error && t.status === 'failed' ? t.error : (t.waitsFor ?? (ended && t.completedAt ? `${t.stage}, ${ago(t.completedAt)}` : t.stage)), again = t.status === 'failed' && (!over || group?.status === 'failed' || (group?.status === 'completed' && group.shape === 'group'))
  return (
    <li className="py-2" data-testid="pl-task" data-status={t.held ? 'paused' : t.status}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <button className="min-w-0 flex-1 text-left text-[13px] text-ink hover:text-accent" onClick={show} aria-expanded={open}>{t.title}</button>
        <span className="text-[12.5px] text-muted">{t.held ? 'Paused' : words(t.status)}</span>
      </div>
      <Text>{says.startsWith(t.agent) && !t.delegated ? '' : `${t.agent}${t.delegated ? ', asked by another agent' : ''}. `}{says}{/[.!?]$/.test(says) ? '' : '.'}{t.attempts > 1 ? ` Try ${t.attempts} of ${t.maxAttempts}.` : ''}</Text>
      {onMac() && (!ended || again) && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {t.status === 'awaiting_approval' && <Small onClick={() => go({ view: 'workforce', focus: `mission:${t.missionId}` })}>Decide</Small>}
        {!ended && !t.held && t.status !== 'awaiting_approval' && <Small onClick={() => act({ action: 'pause' })} testid="pl-pause">Pause</Small>}
        {t.held && <Small onClick={() => act({ action: 'resume' })} testid="pl-resume">Continue</Small>}
        {again && <Small onClick={() => act({ action: 'retry' })} testid="pl-retry">Try again</Small>}
        {!ended && !t.final && <Small danger onClick={() => act({ action: 'cancel' })} testid="pl-cancel">Cancel</Small>}
        {!ended && <Priority value={t.priority} set={(v) => v && act({ priority: v })} label={`Priority of ${t.title}`} />}
        {!t.final && <AgentPick value={t.agentId ?? ''} set={(v) => v && act({ agentId: v })} agents={agents.some((a) => a.id === t.agentId) || !t.agentId ? agents : [{ id: t.agentId, name: t.agent }, ...agents]} label={`Agent for ${t.title}`} empty={t.agentId ? undefined : 'Nobody'} />}
        {!ended && open && <label className="flex items-center gap-1.5 text-[12.5px] text-muted">Until<Deadline value={t.deadline} set={(v) => act({ deadline: v })} label={`Deadline of ${t.title}`} /></label>}
      </div>}
    </li>
  )
}
const change = (id: string, p: { action?: 'pause' | 'resume' | 'cancel' | 'retry'; priority?: number; agentId?: string; deadline?: string | null }) => call('wf.updateTask', id, p)

function Resources({ v }: { v: ParallelView }) {
  const e = v.engine, cooling = e.coolingUntil && Date.parse(e.coolingUntil) > Date.now()
  const line = (l: string, value: string, pct: number | null, why: string) => <div className="py-1.5"><dt className="flex justify-between text-[13px] text-ink">{l}<span className="tabular-nums">{value}</span></dt>{pct !== null && <div className="my-1"><Bar value={Math.round(Math.min(100, pct))} label={l} /></div>}<dd className="text-[12.5px] text-muted">{why}</dd></div>
  return (
    <Box title="Resources" testid="pl-resources" right={onMac() ? <Small onClick={() => go({ view: 'workforce' })}>Limits</Small> : undefined}>
      <dl className="divide-y divide-white/5">
        {line('Agents working', `${e.running} of ${e.limit}`, (e.running / Math.max(1, e.limit)) * 100, e.why ? `Lowered from ${e.max}: ${e.why}.` : `${e.queued} in the queue. ${e.adaptive ? 'JARVIS lowers this when the Mac is busy.' : 'Fixed; it does not follow the load.'}`)}
        {line('AI requests', `${e.modelActive} of ${e.modelLimit}`, (e.modelActive / Math.max(1, e.modelLimit)) * 100, cooling ? `Your AI provider asked to slow down. Next try in ${len(Date.parse(e.coolingUntil!) - Date.now())}.` : e.modelLimit < e.modelMax ? `Lowered from ${e.modelMax} because the provider asked to slow down. ${e.modelWaiting} waiting.` : `All agents share one connection to your AI provider. ${e.modelWaiting} waiting.`)}
        {line('Processor', e.cpu === null ? 'not measured' : `${Math.round(e.cpu)}%`, e.cpu, v.processes.length ? `Most used by ${v.processes.slice(0, 3).map((p) => `${p.name} (${p.cpu}%)`).join(', ')}.` : 'Of the whole Mac.')}
        {line('Memory', e.memory === null ? 'not measured' : `${Math.round(e.memory)}%`, e.memory, 'Of the whole Mac.')}
        {v.measured.runs > 0 && line('Last 24 hours', `${v.measured.runs} runs`, null, `At most ${v.measured.peak} at the same time, ${len(v.measured.workMs)} of work in ${len(v.measured.busyMs)}.`)}
      </dl>
    </Box>
  )
}
