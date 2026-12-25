// F, H and I: what JARVIS learns from its own work, what it did (with the daily and weekly reports), and how it is.
import { useState } from 'react'
import { headline, reportCsv, reportMarkdown, type OpsReport } from '@shared/centre/report'
import { SYSTEMS, type System } from '@shared/centre/bus'
import type { CentreSettings } from '@shared/centre/views'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { go, openOps } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, dayOf, input, Line, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, BAD, day, Dot, GOOD, lasts, Load, PART, save, Tabs, Text, useCentre, words } from './parts'

function Days({ xs }: { xs: { day: string; completed: number; failed: number }[] }) {
  const max = Math.max(1, ...xs.map((x) => x.completed + x.failed))
  return (
    <figure>
      <div className="flex h-28 items-end gap-1 border-b border-white/15" role="img" aria-label={`Finished agent tasks per day: ${xs.map((x) => `${x.day}, ${x.completed} completed and ${x.failed} failed`).join('; ')}`}>
        {xs.map((x) => <div key={x.day} className="flex h-full max-w-[22px] flex-1 flex-col justify-end gap-0.5" title={`${day(x.day)}: ${x.completed} completed, ${x.failed} failed`}>{x.failed > 0 && <span className="rounded-t" style={{ height: `${(x.failed / max) * 100}%`, background: BAD }} />}{x.completed > 0 && <span className={x.failed ? '' : 'rounded-t'} style={{ height: `${(x.completed / max) * 100}%`, background: GOOD }} />}</div>)}
      </div>
      <figcaption className="mt-1 flex flex-wrap gap-4 text-[12px] text-muted"><span>{day(xs[0].day)} to {day(xs.at(-1)!.day)}, most in a day: {max}</span><span className="inline-flex items-center gap-1.5"><Dot color={GOOD} />Completed</span><span className="inline-flex items-center gap-1.5"><Dot color={BAD} />Failed</span></figcaption>
    </figure>
  )
}
export function Improve() {
  const [m, reload, err] = useCentre(() => call('ic.improve'))
  if (!m) return <Load err={err} />
  const x = m.measured, act = (p: Promise<unknown>, ok?: string) => void doIt(p, ok).then(reload)
  const facts: [string, string][] = [['Missions', String(x.missions)], ['Tasks finished', String(x.tasks)], ['Completed', x.completion === null ? 'no data yet' : `${Math.round(x.completion * 100)}%`], ['Time per task', lasts(x.avgMs)], ['Errors', String(x.errors)], ['Second tries', String(x.retries)], ['Tokens', x.tokens.toLocaleString('en-CA')]]
  return (
    <div className="ic-two grid gap-3">
      <div className="min-w-0 space-y-3">
        <Box title={`Measured over ${x.days} days`}><dl className="mb-3 flex flex-wrap gap-x-7 gap-y-2" data-testid="ic-measured">{facts.map(([k, v]) => <div key={k}><dt className="text-[12px] text-muted">{k}</dt><dd className="text-[14px] tabular-nums text-ink">{v}</dd></div>)}</dl>{m.byDay.length ? <Days xs={m.byDay} /> : <Nothing>The chart appears after the agents finish their first tasks.</Nothing>}</Box>
        <Box title="Proposals" right={<>{onMac() && <Small onClick={() => void doIt(call('ic.look').then((r) => (r.created || r.updated ? `${r.created} new, ${r.updated} updated.` : 'Nothing stands out.'))).then(reload)} testid="ic-look">Look now</Small>}<Small onClick={() => go({ view: 'evolution' })}>JARVIS Evolution</Small></>}>
          <Text>JARVIS never changes itself. Each proposal needs your approval, and a code change needs a second one before it is used.{m.lastLook ? ` Last looked ${ago(m.lastLook)}.` : ''}</Text>
          {m.proposals.length ? <ul className="mt-1 divide-y divide-white/10" data-testid="ic-proposals">{m.proposals.map((p) => <li key={p.id} className="py-2.5"><p className="text-[13.5px] text-ink">{p.title}</p>{p.evidence.map((e) => <Text key={e}>Evidence: {e}</Text>)}<p className="mt-1 text-[13px] text-ink">{p.solution}</p><Text>{p.benefit ? `Expected: ${p.benefit} ` : ''}Difficulty: {p.difficulty}.{p.risks ? ` Risk: ${p.risks}` : ''}</Text><div className="mt-1 flex flex-wrap items-center gap-2"><span className="text-[12.5px] text-muted">{words(p.status)}</span>{onMac() && ['proposed', 'identified'].includes(p.status) && <><Small onClick={() => act(call('ic.submitImprovement', p.id), 'It now waits for your approval in JARVIS Evolution.')}>Ask for approval</Small><Small onClick={() => act(call('ic.rejectImprovement', p.id), 'Rejected. It will not come back.')}>Not now</Small></>}{p.needsApproval && <Small onClick={() => go({ view: 'evolution' })}>Decide</Small>}</div></li>)}</ul> : <Nothing>No open proposals.</Nothing>}
        </Box>
      </div>
      <div className="min-w-0 space-y-3">
        <Box title="Mistakes that repeat">{m.mistakes.length ? <ul className="divide-y divide-white/5">{m.mistakes.map((e, i) => <li key={i} className="py-1.5"><p className="text-[13px] text-ink">{e.where}, {e.n} times</p><Text>{e.error}</Text></li>)}</ul> : <Nothing>No failure happened twice.</Nothing>}</Box>
        <Box title="Not used"><Text>{m.unused.tools.length} of {m.unused.toolsTotal} tools in 90 days, and {m.unused.agents.length} agents in {x.days} days.</Text><details className="mt-1"><summary className="cursor-pointer text-[12.5px] text-muted">Show them</summary><Text>Agents: {m.unused.agents.join(', ') || 'none'}</Text><Text>Tools: {m.unused.tools.map((t) => t.replace(/_/g, ' ')).join(', ') || 'none'}</Text></details></Box>
      </div>
    </div>
  )
}
export function ReportView({ r, name }: { r: OpsReport; name: string }) {
  const L = ({ title, xs, none }: { title: string; xs: string[]; none: string }) => <section><h4 className="mt-3 text-[13.5px] text-ink">{title}</h4>{xs.length ? <ul className="list-disc pl-5 text-[13px] text-muted">{xs.map((x, i) => <li key={i} className="[overflow-wrap:anywhere]">{x}</li>)}</ul> : <Text>{none}</Text>}</section>
  return (
    <div data-testid="ic-report">
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-[15px] text-ink">{r.label}</h3><span className="ml-auto flex gap-1.5"><Small onClick={() => save(reportMarkdown(r), `${name}.md`, 'text/markdown')} testid="ic-export-md">Save as text</Small><Small onClick={() => save(reportCsv(r), `${name}.csv`, 'text/csv')}>Save as table</Small></span></div>
      <p className="mt-1 text-[13.5px] text-ink">{headline(r)}</p>
      <L title="Accomplished" xs={r.accomplished.map((x) => `${x.title} (${x.by})`)} none="Nothing was finished." />
      <L title="Discoveries" xs={r.discoveries.map((x) => `${x.title} (${x.source})`)} none="None." />
      <L title="Objectives" xs={r.objectives.map((o) => `${o.name}: ${o.progress}%, ${o.pace}. ${o.reasons.join(' ')}`)} none="No open objectives." />
      <L title="Agents" xs={r.agents.map((a) => `${a.name}: ${a.completed} completed, ${a.failed} failed, ${a.tokens.toLocaleString('en-CA')} tokens`)} none="No agent worked." />
      <L title="Failed" xs={r.failures.map((f) => `${f.title}${f.why ? `: ${f.why}` : ''}`)} none="Nothing." />
      <L title="Problems in JARVIS" xs={r.problems.map((p) => `${p.title}: ${p.detail}`)} none="None found." />
      <L title="Suggested improvements" xs={r.improvements.map((i) => `${i.title} (${i.status})`)} none="None." />
      <L title="Coming up" xs={r.next.map((x) => `${x.title} (${x.when})`)} none="Nothing is scheduled." />
    </div>
  )
}
const KINDS = [['work', 'Agents and automations'], ['reports', 'Daily and weekly reports']] as const
export function History() {
  const [tab, setTab] = useState<'work' | 'reports'>('work')
  return <div className="space-y-3"><Tabs value={tab} set={setTab} options={KINDS as unknown as ['work' | 'reports', string][]} label="History" />{tab === 'work' ? <Executions /> : <Reports />}</div>
}
function Executions() {
  const [text, setText] = useState(''), [bad, setBad] = useState(false), [until, setUntil] = useState<string[]>([])
  const before = until.at(-1)
  const [t, , err] = useCentre(() => call('ops.timeline', { categories: ['agent', 'automation', 'research'], text: text.trim() || undefined, before, limit: 100 }), [text, before])
  const xs = (t?.entries ?? []).filter((e) => !bad || e.ok === false)
  let last = ''
  return (
    <Box title="Everything that ran" right={<Small onClick={() => openOps('timeline')}>The full timeline</Small>}>
      <div className="mb-2 flex flex-wrap items-center gap-3"><input className={`${input} !w-[240px]`} value={text} onChange={(e) => { setText(e.target.value); setUntil([]) }} placeholder="Search" aria-label="Search the history" /><label className="flex items-center gap-2 text-[12.5px] text-muted"><input type="checkbox" checked={bad} onChange={(e) => setBad(e.target.checked)} />Only failures</label></div>
      {!t ? <Nothing>{err ?? 'Reading…'}</Nothing> : xs.length ? <ul data-testid="ic-history">{xs.map((e) => { const d = dayOf(e.at), h = d !== last; last = d; return <div key={`${e.source}${e.id}`}>{h && <h4 className="pt-2 text-[12.5px] text-muted">{d}</h4>}<Line e={e} /></div> })}</ul> : <Nothing>Nothing found.</Nothing>}
      <div className="mt-2 flex gap-2">{until.length > 0 && <Small onClick={() => setUntil(until.slice(0, -1))}>Newer</Small>}{t?.more && t.entries.length > 0 && <Small onClick={() => setUntil([...until, t.entries.at(-1)!.at])}>Older</Small>}</div>
    </Box>
  )
}
function Reports() {
  const [xs, reload, err] = useCentre(() => call('ic.reports'))
  const [show, setShow] = useState<{ r: OpsReport; name: string } | null>(null)
  const open = (p: Promise<OpsReport>, name: string) => void p.then((r) => setShow({ r, name }), (e) => toast(errText(e), 'error'))
  return (
    <div className="ic-side grid gap-3">
      <Box title="Reports"><div className="mb-2 flex flex-wrap gap-1.5"><Small onClick={() => open(call('ic.liveReport', 'daily'), 'today')} testid="ic-live-daily">Today so far</Small><Small onClick={() => open(call('ic.liveReport', 'weekly'), 'this-week')}>This week so far</Small>{onMac() && <Small onClick={() => void call('ic.makeReport', 'daily').then((id) => { reload(); open(call('ic.report', id).then((x) => x.report), `daily-${id}`) }, (e) => toast(errText(e), 'error'))} testid="ic-make-daily">Yesterday</Small>}{onMac() && <Small onClick={() => void call('ic.makeReport', 'weekly').then((id) => { reload(); open(call('ic.report', id).then((x) => x.report), `weekly-${id}`) }, (e) => toast(errText(e), 'error'))}>Last week</Small>}</div>{!xs ? <Nothing>{err ?? 'Reading…'}</Nothing> : xs.length ? <ul className="divide-y divide-white/5">{xs.map((r) => <li key={r.id} className="py-1.5"><button className="text-left text-[13px] text-ink hover:text-accent" onClick={() => open(call('ic.report', r.id).then((x) => x.report), `${r.kind}-${r.period}`)}>{r.kind === 'daily' ? 'Day' : 'Week'}: {r.label}</button><Text>{r.headline}</Text></li>)}</ul> : <Nothing>The first one is made at 7:30 tomorrow morning.</Nothing>}</Box>
      <Box title="Report">{show ? <ReportView r={show.r} name={show.name} /> : <Nothing>Choose a report.</Nothing>}</Box>
    </div>
  )
}
const SET: [keyof CentreSettings, string, string][] = [['daily', 'Daily report', 'Made every morning at 7:30 for the day before'], ['weekly', 'Weekly report', 'Made on Monday morning for the week before'], ['restWhenBusy', 'Rest when this Mac is busy', 'Background agents wait while the processor is above 90% or the battery is below 15%'], ['shareFindings', 'Share findings with all agents', 'Findings you accepted and discoveries become available to every agent, marked as not verified']]
export function Diagnostics() {
  const [d, reload, err] = useCentre(() => call('ic.diagnostics'))
  if (!d) return <Load err={err} />
  const name = (s: string) => SYSTEMS[s as System] ?? s
  return (
    <div className="ic-two grid gap-3">
      <div className="min-w-0 space-y-3">
        <Box title="Health" right={<Small onClick={() => openOps('health')}>App Health</Small>}><ul className="divide-y divide-white/5" data-testid="ic-health">{d.health.parts.map((p) => <li key={p.label} className="py-1.5"><p className="flex items-center gap-2 text-[13px] text-ink"><Dot color={PART[p.state][0]} />{p.label}<span className="ml-auto text-[12px] text-muted">{PART[p.state][1]}</span></p><Text>{p.detail}</Text></li>)}</ul></Box>
        <Box title="The intelligence bus">
          <Text>How JARVIS’s systems hand things to each other. A message not listed here is refused and written down. Counts are for 7 days.</Text>
          <div className="mt-2 overflow-x-auto scroll-thin"><table className="w-full min-w-[560px] text-left text-[13px]" data-testid="ic-bus"><thead className="text-[12px] text-muted"><tr><th className="py-1 font-normal">Message</th><th className="font-normal">From</th><th className="font-normal">To</th><th className="text-right font-normal">Delivered</th><th className="text-right font-normal">Refused</th><th className="text-right font-normal">Failed</th></tr></thead><tbody>{d.bus.counts.map((c) => <tr key={c.topic} className="border-t border-white/5 align-top"><td className="py-1.5 pr-3 text-ink">{c.label}</td><td className="pr-3 text-[12.5px] text-muted">{c.from.join(', ')}</td><td className="pr-3 text-muted">{c.to}</td><td className="text-right tabular-nums">{c.delivered}</td><td className="text-right tabular-nums">{c.refused}</td><td className="text-right tabular-nums">{c.failed}</td></tr>)}</tbody></table></div>
          <h4 className="mt-3 text-[13px] text-ink">Latest messages</h4>{d.bus.messages.length ? <ul className="max-h-[300px] divide-y divide-white/5 overflow-y-auto scroll-thin">{d.bus.messages.map((m) => <li key={m.id} className="py-1.5"><p className="text-[13px] text-ink">{m.subject}</p><Text>{name(m.sender)}{m.recipient ? ` to ${name(m.recipient)}` : ''}, {m.status}, {ago(m.at)}. {m.note}</Text></li>)}</ul> : <Nothing>No messages yet.</Nothing>}
        </Box>
      </div>
      <div className="min-w-0 space-y-3">
        <Box title="Settings">{SET.map(([k, l, w]) => <label key={k} className="flex items-start gap-2 py-1.5 text-[13px] text-ink"><input type="checkbox" className="mt-0.5" checked={d.settings[k]} disabled={!onMac()} onChange={(e) => void doIt(call('ic.saveSettings', { [k]: e.target.checked })).then(reload)} /><span>{l}<span className="block text-[12.5px] text-muted">{w}</span></span></label>)}</Box>
        <Box title="Limits that protect you" right={<Small onClick={() => go({ view: 'workforce' })}>Change</Small>}><dl className="divide-y divide-white/5">{d.limits.map((l) => <div key={l.label} className="py-1.5"><dt className="flex gap-3 text-[13px] text-ink">{l.label}<span className="ml-auto text-right tabular-nums">{l.value}</span></dt><dd className="text-[12.5px] text-muted">{l.why}</dd></div>)}</dl></Box>
      </div>
    </div>
  )
}
