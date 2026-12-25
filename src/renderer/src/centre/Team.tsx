// B. Agent workforce: the ten core roles with their real records, and a map of who works and who talks to whom.
import { useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { CentreAgent, CentreTeam } from '@shared/centre/views'
import { AGENT_STATE_LABEL, LEVEL_LABEL } from '@shared/workforce'
import { call } from '../lib/rpc'
import { go } from '../ops/nav'
import { onMac } from '../ops/LookOnly'
import { Box, input, Nothing } from '../ops/ui'
import { doIt, Small } from '../security/ui'
import { ago, Dot, lasts, Load, QUIET, Text, useCentre, WARN, words } from './parts'

const LIVE = '#5fe3ff'
const busy = (a: CentreAgent) => a.queue.some((q) => q.status === 'running' || q.status === 'review')
const asks = (a: CentreAgent) => a.queue.some((q) => q.status === 'awaiting_approval')
const colour = (a: CentreAgent) => (busy(a) ? LIVE : asks(a) ? WARN : QUIET)
const state = (a: CentreAgent) => (busy(a) ? 'Working' : asks(a) ? 'Waits for you' : a.queue.length ? `${a.queue.length} waiting` : AGENT_STATE_LABEL[a.agent.state] ?? 'Idle')

function Map({ t, sel, pick }: { t: CentreTeam; sel: string | null; pick: (id: string) => void }) {
  const W = 880, H = 460, cx = W / 2, cy = H / 2
  const at = useMemo(() => { const m: Record<string, [number, number]> = { jarvis: [cx, cy], mission: [cx, cy] }; t.core.forEach((a, i) => { const r = (i / t.core.length) * Math.PI * 2 - Math.PI / 2; m[a.agent.id] = [cx + Math.cos(r) * 335, cy + Math.sin(r) * 172] }); return m }, [t.core, cx, cy])
  // Messages between other agents end at JARVIS, who passes them on; both ends are shown where they are known.
  const links = useMemo(() => { const m: Record<string, { a: string; b: string; n: number; last: string; types: Set<string> }> = {}; for (const l of t.links) { const a = at[l.from] ? l.from : 'jarvis', b = at[l.to] ? l.to : 'jarvis'; const [x, y] = [a === 'mission' ? 'jarvis' : a, b === 'mission' ? 'jarvis' : b].sort(); if (x === y) continue; const k = `${x}>${y}`; m[k] ??= { a: x, b: y, n: 0, last: '', types: new Set() }; m[k].n += l.n; if (l.last > m[k].last) m[k].last = l.last; l.types.forEach((z) => m[k].types.add(z)) } return Object.values(m) }, [t.links, at])
  const on = (id: string) => !!t.core.find((c) => c.agent.id === id && busy(c)), any = t.core.some(busy) || t.others.length > 0
  return (
    <div data-testid="ic-map">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="JARVIS in the middle with the ten core agents around it. Lines are messages from the last 14 days.">
        <defs><radialGradient id="ic-core"><stop offset="0" stopColor="#5fe3ff" stopOpacity="0.45" /><stop offset="1" stopColor="#5fe3ff" stopOpacity="0" /></radialGradient></defs>
        {t.core.map((c) => { const [x, y] = at[c.agent.id]; return <line key={c.agent.id} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(120,170,200,0.13)" /> })}
        {links.map((l) => { const [x1, y1] = at[l.a], [x2, y2] = at[l.b], live = on(l.a) || on(l.b), hot = sel === l.a || sel === l.b; const mx = (x1 + x2) / 2 + (cy - (y1 + y2) / 2) * 0.12, my = (y1 + y2) / 2 + ((x1 + x2) / 2 - cx) * 0.12; return <path key={`${l.a}>${l.b}`} d={`M${x1},${y1} Q${mx},${my} ${x2},${y2}`} fill="none" stroke={live || hot ? LIVE : 'rgba(110,185,220,0.5)'} strokeWidth={Math.min(5, 1 + Math.log2(l.n + 1) * 0.7)} strokeDasharray={live ? '6 4' : undefined} className={live ? 'wf-flow' : undefined}><title>{`${t.names[l.a] ?? 'JARVIS'} and ${t.names[l.b] ?? 'JARVIS'}: ${l.n} message${l.n === 1 ? '' : 's'} (${[...l.types].join(', ')}), last ${ago(l.last)}`}</title></path> })}
        <circle cx={cx} cy={cy} r="78" fill="url(#ic-core)" className={any ? 'ic-breathe' : undefined} />
        <circle cx={cx} cy={cy} r="34" fill="#07131e" stroke={LIVE} strokeWidth="1.5" />
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize="12.5" fill="#d5f5ff">JARVIS</text>
        {t.core.map((c) => { const [x, y] = at[c.agent.id], col = colour(c), me = sel === c.agent.id; return (
          <g key={c.agent.id} className="cursor-pointer" role="button" tabIndex={0} aria-label={`${c.role}: ${state(c)}`} onClick={() => pick(c.agent.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), pick(c.agent.id))}>
            {busy(c) && <circle cx={x} cy={y} r="27" fill="none" stroke={LIVE} strokeOpacity="0.4" className="ic-breathe" />}
            <circle cx={x} cy={y} r="20" fill="#081826" stroke={me ? '#fff' : col} strokeWidth={me ? 2 : 1.5} />
            <text x={x} y={y + 4} textAnchor="middle" fontSize="12" fill="#d5f5ff">{c.role!.split(' ').map((w) => w[0]).join('').slice(0, 2)}</text>
            <text x={x} y={y + 36} textAnchor="middle" fontSize="12.5" fill="#d5f5ff">{c.role}</text>
            <text x={x} y={y + 51} textAnchor="middle" fontSize="11.5" fill="#9db7c3">{state(c)}</text>
          </g>) })}
      </svg>
      {t.others.length > 0 && <p className="mb-1 text-[13px]" data-testid="ic-others">Also working: {t.others.map((o) => `${o.name} (${o.title})`).join(', ')}</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted"><span className="inline-flex items-center gap-1.5"><Dot color={LIVE} />Working</span><span className="inline-flex items-center gap-1.5"><Dot color={WARN} />Waits for you</span><span className="inline-flex items-center gap-1.5"><Dot color={QUIET} />Idle</span><span>A line is real messages from the last 14 days; thicker means more. {links.length ? '' : 'There are none yet.'}</span></p>
    </div>
  )
}
export function Team() {
  const [t, reload, err] = useCentre(() => call('ic.team'))
  const [sel, setSel] = useState<string | null>(null), [job, setJob] = useState('')
  if (!t) return <Load err={err} />
  const a = t.core.find((c) => c.agent.id === sel) ?? null
  const give = () => { if (!a || job.trim().length < 8) return; void doIt(call('wf.createMission', { objective: `${job.trim()}\nLed by ${a.agent.name} (${a.agent.id}).`, title: job.trim().slice(0, 110) }), 'JARVIS is planning it.').then((ok) => { if (ok) setJob(''); reload() }) }
  return (
    <div className="ic-two grid gap-3">
      <div className="min-w-0 space-y-3">
        <Box title="Who works, and who talks to whom" right={<Small onClick={() => go({ view: 'workforce' })}>All agents and departments</Small>}><Map t={t} sel={sel} pick={(id) => setSel(sel === id ? null : id)} /></Box>
        <Box title="The core team">
          <div className="overflow-x-auto scroll-thin"><table className="w-full min-w-[640px] text-left text-[13px]" data-testid="ic-team"><thead className="text-[12px] text-muted"><tr><th className="py-1 font-normal">Agent</th><th className="font-normal">Now</th><th className="text-right font-normal">Done</th><th className="text-right font-normal">Failed</th><th className="text-right font-normal">Per task</th><th className="pl-4 font-normal">Reliability</th></tr></thead>
            <tbody>{t.core.map((c) => <tr key={c.agent.id} className={`cursor-pointer border-t border-white/5 hover:bg-white/5 ${sel === c.agent.id ? 'bg-white/5' : ''}`} onClick={() => setSel(c.agent.id)}><td className="py-1.5 pr-3"><button className="text-left text-ink hover:text-accent" onClick={() => setSel(c.agent.id)}>{c.role}</button><p className="text-[12px] text-muted">{c.does}</p></td><td className="whitespace-nowrap pr-3 text-[12.5px] text-muted"><Dot color={colour(c)} live={busy(c)} /> {state(c)}</td><td className="text-right tabular-nums">{c.stats.completed}</td><td className="text-right tabular-nums">{c.stats.failed}</td><td className="whitespace-nowrap text-right text-[12.5px] tabular-nums text-muted">{c.stats.completed ? lasts(c.stats.avgMs) : ''}</td><td className="whitespace-nowrap pl-4 text-[12.5px] text-muted" title={c.reliability.explain}>{c.reliability.score === null ? 'Too little data' : `${Math.round(c.reliability.score * 100)}%`}</td></tr>)}</tbody></table></div>
        </Box>
      </div>
      <div className="min-w-0">
        {!a ? <Box title="One agent"><Nothing>Choose an agent on the map or in the list to see its work, its permissions and its record.</Nothing></Box> : (
          <Box title={`${a.role}`} right={<Small onClick={() => setSel(null)}>Close</Small>} testid="ic-agent">
            <p className="text-[13px] text-ink">{a.agent.specialization}</p>
            <Text>{a.agent.departmentName}{a.agent.supervisorName ? `, reports to ${a.agent.supervisorName}` : ''}</Text>
            <h4 className="mt-3 text-[13px] text-ink">Can do</h4><Text>{a.agent.capabilities.join(', ')}</Text>
            <h4 className="mt-3 text-[13px] text-ink">Permissions</h4><Text>Highest level: {LEVEL_LABEL[a.agent.maxLevel]}. {a.can.alone} tool{a.can.alone === 1 ? '' : 's'} on its own, {a.can.ask} only after you approve, {a.can.never} not allowed. No agent can use the screen, camera, terminal or your files directly.</Text>
            <h4 className="mt-3 text-[13px] text-ink">Its queue</h4>{a.queue.length ? <ul>{a.queue.map((q) => <li key={q.id} className="py-1 text-[13px]"><button className="text-left text-ink hover:text-accent" onClick={() => go({ view: 'workforce', focus: `mission:${q.missionId}` })}>{q.title}</button><p className="text-[12px] text-muted">{words(q.status)}, for “{q.mission}”</p></li>)}</ul> : <Text>Empty.</Text>}
            <h4 className="mt-3 text-[13px] text-ink">Record</h4><Text>{a.stats.finished ? `${a.stats.completed} of ${a.stats.finished} tasks completed, ${a.stats.retries} retries, ${a.stats.revisions} revisions, ${a.stats.tokens.toLocaleString('en-CA')} tokens. Last active ${a.lastAt ? ago(a.lastAt) : 'never'}.` : 'It has not worked yet.'} {a.reliability.explain}</Text>
            {a.lastError && <><h4 className="mt-3 text-[13px] text-ink">Last error</h4><Text>{a.lastError}</Text></>}
            <h4 className="mt-3 text-[13px] text-ink">Talks to</h4>{t.links.some((l) => l.from === a.agent.id || l.to === a.agent.id) ? <ul>{t.links.filter((l) => l.from === a.agent.id || l.to === a.agent.id).slice(0, 8).map((l, i) => <li key={i} className="flex items-center gap-1.5 py-0.5 text-[12.5px] text-muted"><span className="text-ink">{t.names[l.from]}</span><ArrowRight size={11} aria-label="to" /><span className="text-ink">{t.names[l.to]}</span><span>{l.n} ({l.types.join(', ')})</span></li>)}</ul> : <Text>No messages in 14 days.</Text>}
            {onMac() && <form className="mt-3 space-y-1.5" onSubmit={(e) => { e.preventDefault(); give() }}><label className="block text-[13px] text-ink" htmlFor="ic-job">Give it work</label><textarea id="ic-job" className={`${input} h-16`} value={job} onChange={(e) => setJob(e.target.value)} placeholder="Say what you want back." data-testid="ic-job" /><button className="hud-btn text-[12.5px]" disabled={job.trim().length < 8}>Start a mission</button></form>}
          </Box>)}
      </div>
    </div>
  )
}
