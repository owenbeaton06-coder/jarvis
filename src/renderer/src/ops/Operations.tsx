// Everything JARVIS is doing right now. Each panel is read on its own: one that cannot be read says why.
import type { ReactNode } from 'react'
import type { OpsOverview, Part } from '@shared/ops/overview'
import { call } from '../lib/rpc'
import { doIt, Small } from '../security/ui'
import { Box, Line, Nothing, State, useOps, clock } from './ui'
import { go, openOps } from './nav'
import { onMac } from './LookOnly'

function Read<T>({ p, children }: { p: Part<T>; children: (v: T) => ReactNode }) { return p.ok ? <>{children(p.v)}</> : <Nothing>This could not be read: {p.why}</Nothing> }
const Fact = ({ n, label }: { n: ReactNode; label: string }) => <div className="flex items-baseline justify-between gap-3 py-0.5 text-[13px]"><span className="text-muted">{label}</span><span className="tabular-nums text-ink">{n}</span></div>
function Meter({ label, v, note }: { label: string; v: number | null; note?: string }) {
  return <div className="py-1"><div className="flex justify-between text-[13px]"><span className="text-muted">{label}</span><span className="tabular-nums text-ink">{v === null ? 'not readable' : `${Math.round(v)}%`}{note ? ` ${note}` : ''}</span></div>
    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v === null ? undefined : Math.round(v)}><div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.min(100, v ?? 0)}%` }} /></div></div>
}
export function Operations() {
  const [o, load, err] = useOps<OpsOverview>(() => call('ops.overview'), [], 15_000)
  if (err && !o) return <div className="p-4"><Nothing>{err}</Nothing></div>
  if (!o) return <div className="p-4"><Nothing>Reading…</Nothing></div>
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid="ops-page">
      {onMac() && o.automations.ok && <Questions qs={o.automations.v.questions} done={load} />}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Box title="What matters most" testid="ops-day" right={<Small onClick={() => openOps('today')}>Open today</Small>}>
          <Read p={o.day}>{(d) => <>
            {d.priorities.length ? <ol className="space-y-1.5">{d.priorities.map((p) => <li key={p.id} className="text-[13px]"><button className="text-left text-ink hover:text-accent" onClick={() => go({ deck: 'tasks' })}>{p.title}</button><p className="text-[12px] text-muted">{p.why}</p></li>)}</ol> : <Nothing>No open tasks.</Nothing>}
            {d.events.length > 0 && <div className="mt-2 border-t border-white/10 pt-2">{d.events.map((e, i) => <Fact key={i} label={e.title} n={clock(e.start)} />)}</div>}
            {d.recommendations.length > 0 && <div className="mt-2 border-t border-white/10 pt-2"><p className="mb-1 text-[12px] text-muted">JARVIS recommends</p>{d.recommendations.map((r) => <p key={r.id} className="py-0.5 text-[13px] text-ink">{r.title}<span className="block text-[12px] text-muted">{r.why}</span></p>)}</div>}
          </>}</Read>
        </Box>
        <Box title="This Mac" testid="ops-system" right={<Small onClick={() => go({ view: 'system' })}>Open</Small>}>
          <Read p={o.system}>{(s) => <><Meter label="Processor" v={s.cpu} /><Meter label="Memory" v={s.mem} /><Meter label="Disk used" v={s.disk} />{s.battery !== null && <Meter label="Battery" v={s.battery} note={s.charging ? '(charging)' : ''} />}{s.top.length > 0 && <p className="mt-1.5 text-[12px] text-muted">Busiest: {s.top.map((t) => `${t.name} ${t.cpu.toFixed(0)}%`).join(', ')}</p>}</>}</Read>
        </Box>
        <Box title="Agents" testid="ops-agents" right={<Small onClick={() => go({ view: 'workforce' })}>Open</Small>}>
          <Read p={o.agents}>{(a) => <><Fact label="Working now" n={`${a.active} of ${a.total}`} /><Fact label="Active missions" n={a.missions} /><Fact label="Waiting for your approval" n={a.approvals} />{a.working.map((w, i) => <p key={i} className="mt-1 text-[12.5px] text-ink">{w.agent}: <span className="text-muted">{w.title}</span></p>)}</>}</Read>
        </Box>
        <Box title="Automations" testid="ops-automations" right={<Small onClick={() => openOps('flows')}>Workflows</Small>}>
          <Read p={o.automations}>{(a) => <><Fact label="Workflows on" n={a.on} /><Fact label="Simple rules on" n={a.rules} /><Fact label="Running or waiting" n={a.running} /><Fact label="Failed in 7 days" n={a.failed} />{a.jobs.map((j) => <p key={j.id} className="mt-1 text-[12.5px] text-ink">{j.title} <span className="text-muted">({j.status.replace(/_/g, ' ')})</span></p>)}</>}</Read>
        </Box>
        <Box title="Projects" testid="ops-projects" right={<Small onClick={() => go({ workspace: 'projects' })}>Open</Small>}>
          <Read p={o.day}>{(d) => d.projects.length ? <>{d.projects.map((p) => <Fact key={p.id} label={p.name} n={`${p.percent === null ? 'no tasks yet' : `${Math.round(p.percent)}%`}${p.overdue ? `, ${p.overdue} overdue` : ''}`} />)}</> : <Nothing>No projects yet.</Nothing>}</Read>
        </Box>
        <Box title="Memory" testid="ops-memory" right={<Small onClick={() => go({ deck: 'memory' })}>Open</Small>}>
          <Read p={o.memory}>{(m) => <><Fact label="Memories" n={m.total.toLocaleString('en-CA')} /><Fact label="New in 7 days" n={m.week} /><Fact label="Waiting for your review" n={m.pending} /><Fact label="Inferred, not confirmed" n={m.inferred} /></>}</Read>
        </Box>
        <Box title="Security" testid="ops-security" right={<Small onClick={() => go({ view: 'security' })}>Open</Small>}>
          <Read p={o.security}>{(s) => s.score === null ? <Nothing>Not checked yet.</Nothing> : <><Fact label="Score" n={`${s.score} of 100, ${s.label.toLowerCase()}`} /><Fact label="Open findings" n={s.threats} /><Fact label="Exposed credentials" n={s.exposed} /><Fact label="How much JARVIS can see" n={`${Math.round(s.coverage * 100)}%`} /></>}</Read>
        </Box>
        <Box title="Connections" testid="ops-connections">
          <Read p={o.connections}>{(c) => <ul className="space-y-1">{c.map((x) => <li key={x.id} className="flex items-baseline justify-between gap-3 text-[13px]"><span className="text-muted" title={x.fix ? `${x.detail} ${x.fix}` : x.detail}>{x.label}</span><State s={x.state} label={x.state === 'ok' ? 'Connected' : x.state === 'off' ? 'Not connected' : x.detail} /></li>)}</ul>}</Read>
        </Box>
        <Box title="JARVIS itself" testid="ops-health" right={<Small onClick={() => openOps('health')}>App Health</Small>}>
          <Read p={o.health}>{(h) => <><Fact label="Checks that pass" n={h.ok} /><Fact label="Need attention" n={h.warn} /><Fact label="Broken" n={h.bad} />{h.worst.map((w) => <p key={w.label} className="mt-1 text-[12.5px] text-ink">{w.label}: <span className="text-muted">{w.detail}</span></p>)}</>}</Read>
        </Box>
        <Box title="Discoveries" testid="ops-discoveries"><Read p={o.discoveries}>{(d) => d.length ? <ul className="divide-y divide-white/5">{d.map((e) => <Line key={e.id} e={e} day />)}</ul> : <Nothing>Nothing new.</Nothing>}</Read></Box>
        <Box title={`Notifications (${o.unread.toLocaleString('en-CA')} unread)`} testid="ops-notices" right={onMac() && o.unread > 0 && <Small testid="ops-read-all" onClick={() => void doIt(call('notifications.markRead', null), 'All marked as read. None was deleted.').then(load)}>Mark all as read</Small>}>
          {o.notices.length ? o.notices.map((n) => <p key={n.id} className="py-1 text-[13px] text-ink">{n.title}{n.body && <span className="block text-[12px] text-muted line-clamp-2">{n.body}</span>}</p>) : <Nothing>Nothing recent besides routine jobs.</Nothing>}
        </Box>
        <Box title="Latest activity" testid="ops-recent" right={<Small onClick={() => openOps('timeline')}>Timeline</Small>}>{o.recent.length ? <ul className="divide-y divide-white/5">{o.recent.map((e) => <Line key={e.id} e={e} day />)}</ul> : <Nothing>Nothing recorded yet.</Nothing>}</Box>
      </div>
    </div>
  )
}
export function Questions({ qs, done }: { qs: { runId: number; node: string; flow: string; title: string; detail: string }[]; done: () => void }) {
  if (!qs.length) return null
  const say = (r: number, n: string, yes: boolean) => void doIt(call('ops.answer', r, n, yes), yes ? 'Approved.' : 'Declined.').then(done)
  return (
    <section className="mb-3 space-y-3 rounded border border-[#e0a83a]/60 bg-[#e0a83a]/[0.07] p-3" data-testid="ops-questions" aria-label="Workflows waiting for your answer">
      {qs.map((q) => <div key={`${q.runId}${q.node}`} className="flex flex-wrap items-start gap-3">
        <div className="min-w-[240px] flex-1 text-[13px]"><p className="text-ink">{q.title}</p><p className="whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{q.detail}</p><p className="text-[12px] text-muted">Asked by the workflow “{q.flow}”</p></div>
        <button className="hud-btn primary text-[12.5px]" data-testid="ops-yes" onClick={() => say(q.runId, q.node, true)}>Yes</button>
        <button className="hud-btn text-[12.5px]" data-testid="ops-no" onClick={() => say(q.runId, q.node, false)}>No</button>
      </div>)}
    </section>
  )
}
