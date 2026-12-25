// A. Command overview: what is happening, what needs you, what went wrong. Everything links to where it lives.
import { useState } from 'react'
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react'
import type { Activity, CentreOverview, Pending } from '@shared/centre/views'
import { call } from '../lib/rpc'
import { onMac } from '../ops/LookOnly'
import { Box, clock, dayOf, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, BAD, day, Dot, GOOD, openWhere, PART, QUIET, WARN, words } from './parts'

const Open = ({ children, onClick, testid }: { children: string; onClick: () => void; testid?: string }) => <button className="block max-w-full text-left text-[13px] text-ink [overflow-wrap:anywhere] hover:text-accent" onClick={onClick} data-testid={testid}>{children}</button>
export function PendingRow({ p, reload }: { p: Pending; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const say = async (yes: boolean) => { setBusy(true); await doIt(call('ic.answer', p.id, yes)); setBusy(false); reload() }
  const [yes, no] = p.act === 'milestone' ? ['Yes, finished', 'Not yet'] : ['Approve', 'No']
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 py-2" data-testid="ic-pending">
      <div className="min-w-[200px] flex-1"><Open onClick={() => openWhere(p.open)}>{p.title}</Open><p className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{p.kind}. {p.why}</p>{p.detail && <p className="line-clamp-2 text-[12.5px] text-muted">{p.detail}</p>}</div>
      <div className="flex shrink-0 gap-1.5">{p.act && onMac() ? <><Small onClick={() => void say(true)} disabled={busy} testid="ic-yes"><Check size={12} className="inline" /> {yes}</Small><Small onClick={() => void say(false)} disabled={busy} testid="ic-no"><X size={12} className="inline" /> {no}</Small></> : <Small onClick={() => openWhere(p.open)}>Open</Small>}</div>
    </li>
  )
}
const TONE = { ok: GOOD, bad: BAD, info: QUIET, wait: WARN } as const
const SAYS = { ok: 'Done', bad: 'Problem', info: 'Note', wait: 'Waiting' } as const
export function ActivityList({ xs }: { xs: Activity[] }) {
  let last = ''
  return (
    <ol data-testid="ic-activity">
      {xs.map((a) => { const d = dayOf(a.at), head = d !== last; last = d; return (
        <li key={a.id}>
          {head && <h4 className="pt-2 text-[12.5px] text-muted">{d}</h4>}
          <div className="flex gap-3 border-l border-white/10 py-1.5 pl-3">
            <time className="w-[66px] shrink-0 text-[12px] tabular-nums text-muted" dateTime={a.at}>{clock(a.at)}</time>
            <div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 text-[12px] text-muted"><Dot color={TONE[a.state]} /><span className="sr-only">{SAYS[a.state]}</span>{a.who}{a.state === 'bad' ? ', problem' : a.state === 'wait' ? ', waiting' : ''}</p>{a.open ? <Open onClick={() => openWhere(a.open!)}>{a.what}</Open> : <p className="text-[13px] text-ink [overflow-wrap:anywhere]">{a.what}</p>}{a.why && <p className="line-clamp-2 text-[12.5px] text-muted [overflow-wrap:anywhere]">{a.why}</p>}</div>
          </div>
        </li>) })}
    </ol>
  )
}
export function Command({ o, reload }: { o: CentreOverview; reload: () => void }) {
  const c = o.counts
  const facts: [string, string][] = [['Agents working', `${c.working} of ${c.agents}`], ['Tasks running', `${c.running}, ${c.queued} queued`], ['Blocked', String(c.blocked)], ['Finished today', String(c.doneToday)], ['Failed this week', String(c.failedWeek)], ['Objectives', `${c.objectives}${c.behind ? `, ${c.behind} behind` : ''}`], ['This Mac', `processor ${o.load.cpu}%, memory ${o.load.mem}%`]]
  return (
    <div className="ic-two grid gap-3">
      <div className="min-w-0 space-y-3">
        <dl className="flex flex-wrap gap-x-7 gap-y-2 px-1" data-testid="ic-facts">{facts.map(([k, v]) => <div key={k}><dt className="text-[12px] text-muted">{k}</dt><dd className="text-[14px] tabular-nums text-ink">{v}</dd></div>)}</dl>
        {o.load.resting && <p className="px-1 text-[12.5px] text-muted">{o.load.resting}, so background agents rest for now. Urgent work continues.</p>}
        {o.alerts.length > 0 && <Box title="Alerts" testid="ic-alerts"><ul className="divide-y divide-white/5">{o.alerts.map((a, i) => <li key={i} className="flex gap-2 py-1.5"><AlertTriangle size={14} className="mt-0.5 shrink-0" style={{ color: a.state === 'bad' ? BAD : WARN }} aria-label={a.state === 'bad' ? 'Serious' : 'Warning'} /><div className="min-w-0"><Open onClick={() => openWhere(a.open)}>{a.title}</Open><p className="line-clamp-2 text-[12.5px] text-muted">{a.detail}</p></div></li>)}</ul></Box>}
        <Box title={o.pending.length ? `Needs you (${o.pending.length})` : 'Needs you'} testid="ic-needs">{o.pending.length ? <ul className="max-h-[380px] divide-y divide-white/5 overflow-y-auto scroll-thin">{o.pending.map((p) => <PendingRow key={p.id} p={p} reload={reload} />)}</ul> : <Nothing>Nothing. Approvals, results to check and research to review appear here.</Nothing>}</Box>
        <Box title="Happening now">{o.now.length || o.background.length ? <ul className="divide-y divide-white/5">{o.now.map((n) => <li key={n.id} className="flex gap-2.5 py-1.5"><span className="pt-1.5"><Dot color="#5fe3ff" live /></span><div className="min-w-0"><Open onClick={() => openWhere(n.open)}>{n.what}</Open><p className="text-[12.5px] text-muted">{n.who}. {n.why}{n.since ? `. Started ${ago(n.since)}` : ''}</p></div></li>)}{o.background.map((b) => <li key={b.id} className="flex items-center gap-2.5 py-1.5 text-[13px]"><Dot color={b.status === 'running' ? '#5fe3ff' : QUIET} live={b.status === 'running'} /><span className="min-w-0 flex-1 truncate text-ink">{b.title}</span><span className="text-[12px] text-muted">{words(b.status)}</span></li>)}</ul> : <Nothing>No agent or background job is running.</Nothing>}</Box>
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <Box title="Finished lately">{o.done.length ? <ul className="divide-y divide-white/5">{o.done.map((d) => <li key={d.id} className="py-1.5"><Open onClick={() => openWhere(d.open)}>{d.title}</Open><p className="text-[12px] text-muted">{d.by}, {ago(d.at)}</p></li>)}</ul> : <Nothing>No finished missions yet.</Nothing>}</Box>
          <Box title="Failed in the last 7 days">{o.failed.length ? <ul className="divide-y divide-white/5">{o.failed.map((f) => <li key={f.id} className="flex gap-2 py-1.5"><div className="min-w-0 flex-1"><Open onClick={() => openWhere(f.open)}>{f.title}</Open><p className="line-clamp-2 text-[12px] text-muted">{f.why || 'No reason was recorded.'} {ago(f.at)}</p></div>{f.retry && onMac() && <Small onClick={() => void doIt(call('ic.retry', f.retry!), 'Trying again.').then(reload)}><RotateCcw size={12} className="inline" /> Retry</Small>}</li>)}</ul> : <Nothing>Nothing failed.</Nothing>}</Box>
        </div>
      </div>
      <div className="min-w-0 space-y-3">
        <Box title="Coming up">{o.upcoming.length ? <ul className="divide-y divide-white/5">{o.upcoming.map((u, i) => <li key={i} className="flex gap-3 py-1.5 text-[13px]"><span className="w-[92px] shrink-0 text-[12.5px] text-muted">{day(u.when)}</span><span className="min-w-0 text-ink [overflow-wrap:anywhere]">{u.title} <span className="text-[12px] text-muted">{u.kind}</span></span></li>)}</ul> : <Nothing>Nothing is due in the next 7 days.</Nothing>}</Box>
        <Box title="JARVIS’s own health" right={o.health.score !== null && <span className="text-[12.5px] tabular-nums text-muted">{o.health.score} of 100</span>}><ul className="space-y-1">{o.health.parts.map((p) => <li key={p.label} className="flex items-center gap-2 text-[13px] text-ink"><Dot color={PART[p.state][0]} />{p.label}<span className="ml-auto text-[12px] text-muted">{PART[p.state][1]}</span></li>)}</ul></Box>
        <Box title="What JARVIS is doing, and why"><div className="max-h-[620px] overflow-y-auto scroll-thin">{o.activity.length ? <ActivityList xs={o.activity} /> : <Nothing>No activity yet.</Nothing>}</div></Box>
      </div>
    </div>
  )
}
