// CYBERSECURITY CENTRE. Every number here is read from the service. Something that has not been checked says so
// and never counts as safe. Verified facts and suspicions are always labelled apart.
import { useState } from 'react'
import { ArrowRight, Loader2, RefreshCw, ShieldAlert } from 'lucide-react'
import type { Severity } from '@shared/anomaly'
import { call } from '../lib/rpc'
import { LineChart, SERIES } from '../finance/charts'
import { Empty, Panel, Sev, SEV, when } from '../anomaly/AnomalyCentre'
import { Accounts, Credentials, Devices, Network, Permissions } from './Sections'
import { Incidents, Reports, SecurityMap, SettingsPage, Threats } from './Response'
import { doIt, openUrl, propose, Small, useSec, type Go, type SecPage } from './ui'

/* eslint-disable @typescript-eslint/no-explicit-any */
const PAGES: [SecPage, string][] = [['overview', 'Overview'], ['accounts', 'Accounts'], ['credentials', 'Credentials'], ['devices', 'Devices'], ['permissions', 'Permissions'], ['network', 'Network'], ['threats', 'Threats'], ['incidents', 'Incident Response'], ['map', 'Connections'], ['reports', 'Reports'], ['settings', 'Settings']]

export function SecurityCentre() {
  const [page, setPage] = useState<SecPage>('overview')
  const [incident, setIncident] = useState<number | null>(null)
  const [o, , err] = useSec<any>(() => call('sec.overview'), [], 60_000)
  const go: Go = (p, i) => { setPage(p); if (i !== undefined) setIncident(i) }
  const busy = !!o?.running
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="security-centre">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5">
        <nav className="flex min-w-0 flex-wrap gap-x-0.5 text-[12px]" aria-label="Cybersecurity Centre sections">
          {PAGES.map(([id, l]) => <button key={id} onClick={() => go(id)} aria-current={page === id ? 'page' : undefined} data-testid={`sec-nav-${id}`} className={`rounded px-2 py-1 ${page === id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}>{l}{id === 'threats' && o?.counts.threats ? <span className="data ml-1 text-[#ff9aa3]">{o.counts.threats}</span> : null}</button>)}
        </nav>
        <span className="ml-auto text-[12px] text-muted" data-testid="sec-progress">{busy ? `${o.running.step} (${o.running.done + 1} of ${o.running.total})` : o?.checkedAt ? `Checked ${when(o.checkedAt)}` : ''}</span>
        <button className="hud-btn flex items-center gap-1.5 !py-0.5 text-[12px]" onClick={() => void doIt(call('sec.check').then((r) => (r.ran ? `Finished ${r.ran} checks.${r.failed ? ` ${r.failed} could not finish; see “What JARVIS can see”.` : ''}` : 'A check is already running.')))} disabled={busy} data-testid="sec-check">{busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Check now</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid="sec-scroll">
        {o?.waiting > 0 && <Approvals />}
        <div key={page} className="sec-page" data-testid={`sec-page-${page}`}>
          {err && page === 'overview' ? <Empty>{err}</Empty> : !o ? <Empty>Reading…</Empty> : <>
            {page === 'overview' && <Overview o={o} go={go} />}
            {page === 'accounts' && <Accounts />}
            {page === 'credentials' && <Credentials />}
            {page === 'devices' && <Devices />}
            {page === 'permissions' && <Permissions />}
            {page === 'network' && <Network go={go} />}
            {page === 'threats' && <Threats go={go} />}
            {page === 'incidents' && <Incidents open={incident} go={go} />}
            {page === 'map' && <SecurityMap go={go} />}
            {page === 'reports' && <Reports />}
            {page === 'settings' && <SettingsPage coverage={o.coverage} />}
          </>}
        </div>
      </div>
    </div>
  )
}

/** Changes wait here, whatever page you are on, until you decide. */
function Approvals() {
  const [xs, load] = useSec<any[]>(() => call('sec.actions'))
  const [busy, setBusy] = useState(false)
  const wait = xs?.filter((a) => a.state === 'waiting') ?? []
  const decide = async (id: number, yes: boolean) => { setBusy(true); await doIt(yes ? call('sec.approve', id, true) : call('sec.decline', id), yes ? undefined : 'Nothing was changed.'); setBusy(false); load() }
  if (!wait.length) return null
  return (
    <section className="mb-3 space-y-2 rounded border border-[#e0a83a]/60 bg-[#e0a83a]/[0.07] p-3" data-testid="sec-approvals" aria-label="Changes waiting for your approval">
      {wait.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-3">
          <div className="min-w-[240px] flex-1 text-[13px]"><p className="text-ink">{a.label}?</p><p className="text-muted">{a.effect} To undo: {a.undo.charAt(0).toLowerCase() + a.undo.slice(1)}</p>{a.by !== 'you' && <p className="text-[12px] text-muted">Suggested by: {a.by}</p>}</div>
          <button className="hud-btn primary text-[12.5px]" disabled={busy} onClick={() => void decide(a.id, true)} data-testid="sec-approve">Approve</button>
          <button className="hud-btn text-[12.5px]" disabled={busy} onClick={() => void decide(a.id, false)} data-testid="sec-decline">Not now</button>
        </div>
      ))}
    </section>
  )
}

const tone = (v: number | null) => (v === null ? '#5f7885' : v >= 85 ? '#4fd1a5' : v >= 70 ? '#4cc3ff' : v >= 50 ? '#e0a83a' : '#f0525f')
const arc = (r: number, a: number, b: number) => { const p = (d: number) => `${160 + r * Math.cos(((d - 90) * Math.PI) / 180)},${160 + r * Math.sin(((d - 90) * Math.PI) / 180)}`; return `M${p(a)} A${r},${r} 0 ${b - a > 180 ? 1 : 0} 1 ${p(b)}` }
/** The score, with one arc per area. An arc's length is its weight, its fill is its own score, a dashed arc is not checked. */
function Core({ posture, threats, sel, pick }: { posture: any; threats: { severity: Severity; suspected: number; fact: number; confirmed: number }[]; sel: string; pick: (id: string) => void }) {
  const total = posture.parts.reduce((a: number, p: any) => a + p.weight, 0)
  let at = 0
  const blips = threats.filter((t) => ['medium', 'high', 'critical'].includes(t.severity)).flatMap((t) => Array.from({ length: Math.min(6, t.suspected + t.fact + t.confirmed) }, (_, i) => ({ s: t.severity, i })))
  return (
    <svg viewBox="0 0 320 320" className="mx-auto w-full max-w-[320px]" role="group" aria-label={posture.score === null ? 'Security not checked yet' : `Security score ${posture.score} out of 100`} data-testid="sec-core">
      <defs><radialGradient id="secg"><stop offset="0" stopColor={tone(posture.score)} stopOpacity="0.16" /><stop offset="1" stopColor={tone(posture.score)} stopOpacity="0" /></radialGradient><linearGradient id="secs" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#4cc3ff" stopOpacity="0" /><stop offset="1" stopColor="#4cc3ff" stopOpacity="0.28" /></linearGradient></defs>
      <circle cx="160" cy="160" r="108" fill="url(#secg)" />
      <path d="M160,160 L160,58 A102,102 0 0 1 232,88 Z" fill="url(#secs)" className="sec-sweep" />
      {[48, 75, 102].map((r) => <circle key={r} cx="160" cy="160" r={r} fill="none" stroke="rgba(120,205,255,0.13)" />)}
      <circle cx="160" cy="160" r="150" fill="none" stroke="rgba(120,205,255,0.3)" strokeDasharray="1 7" className="sec-ring" />
      {posture.parts.map((p: any) => {
        const a = at + 2.5
        const b = (at += (p.weight / total) * 360) - 2.5
        const on = sel === p.id
        return (
          <g key={p.id} role="button" tabIndex={0} className="cursor-pointer outline-none" aria-label={`${p.label}: ${p.score === null ? 'not checked' : `${p.score} out of 100`}`} aria-pressed={on} onClick={() => pick(p.id)} onMouseEnter={() => pick(p.id)} onFocus={() => pick(p.id)} data-testid={`sec-part-${p.id}`}>
            <path d={arc(128, a, b)} fill="none" stroke="transparent" strokeWidth="30" />
            <path d={arc(128, a, b)} fill="none" stroke={p.score === null ? '#5f7885' : 'rgba(150,215,255,0.14)'} strokeWidth={on ? 15 : 11} strokeDasharray={p.score === null ? '2 5' : undefined} />
            {p.score !== null && p.score > 0 && <path d={arc(128, a, a + ((b - a) * p.score) / 100)} fill="none" stroke={tone(p.score)} strokeWidth={on ? 15 : 11} strokeOpacity={on ? 1 : 0.8} className="sec-seg" />}
          </g>
        )
      })}
      {blips.map((b, i) => { const r = b.s === 'critical' ? 52 : b.s === 'high' ? 70 : 90; const d = (i * 137.5 + 40) * (Math.PI / 180); return <circle key={i} cx={160 + r * Math.cos(d)} cy={160 + r * Math.sin(d)} r={b.s === 'medium' ? 3 : 4} fill={SEV[b.s].color} className="sec-blip" style={{ animationDelay: `${i * 0.35}s` }}><title>One open {b.s} finding</title></circle> })}
      <text x="160" y="170" textAnchor="middle" fontSize="54" fill="#e2f8ff" className="font-display">{posture.score ?? '–'}</text>
      <text x="160" y="192" textAnchor="middle" fontSize="13" fill={tone(posture.score)}>{posture.label}</text>
    </svg>
  )
}
const Stat = ({ v, l, sub, red, onClick, testid }: { v: number; l: string; sub: string; red?: boolean; onClick: () => void; testid: string }) => (
  <button onClick={onClick} data-testid={testid} className={`min-w-0 rounded border border-white/10 bg-black/20 p-3 text-left hover:border-accent/50 ${red && v ? 'sec-alert' : ''}`}><span className="block font-display text-[26px] leading-8 text-ink">{v}</span><span className="block text-[12.5px] text-ink">{l}</span><span className="block text-[12px] text-muted">{sub}</span></button>
)
function Overview({ o, go }: { o: any; go: Go }) {
  const [sel, setSel] = useState('devices')
  const p = o.posture.parts.find((x: any) => x.id === sel)
  const c = o.counts
  const to: Record<string, SecPage> = { devices: 'devices', accounts: 'accounts', credentials: 'credentials', permissions: 'permissions', network: 'network', threats: 'threats' }
  const max = Math.max(1, ...o.severity.map((s: any) => s.confirmed + s.fact + s.suspected))
  const pts = (k: 'score' | 'threats' | 'exposed') => o.trend.filter((t: any) => t[k] !== null).map((t: any) => ({ x: t.day, y: t[k] }))
  const blind = o.coverage.filter((x: any) => x.state !== 'on' && x.state !== 'starting')
  const hot = o.counts.threats > 0
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(300px,360px)_1fr] 2xl:grid-cols-[380px_1fr_400px]">
      <Panel title="Security score" right={`Seeing ${Math.round(o.posture.coverage * 100)}%`} testid="sec-score">
        <Core posture={o.posture} threats={o.severity} sel={sel} pick={setSel} />
        {o.posture.cap && <p className="mb-2 flex items-start gap-1.5 text-[12.5px] text-[#ffb3b9]"><ShieldAlert size={14} className="mt-0.5 shrink-0" />{o.posture.cap}</p>}
        <div className="border-t border-white/10 pt-2 text-[13px]" aria-live="polite" data-testid="sec-part">
          <p className="flex items-center gap-2 text-ink"><i className="h-2 w-2 rounded-full" style={{ background: tone(p.score) }} />{p.label}: {p.score === null ? 'not checked yet' : `${p.score} of 100`}<button className="ml-auto text-[12px] text-accent" onClick={() => go(to[p.id])}>Open</button></p>
          {p.reasons.map((r: string) => <p key={r} className="mt-1 text-[12.5px] text-muted">{r}</p>)}
        </div>
        {o.posture.score === null && <p className="mt-2 text-[12.5px] text-muted">Press “Check now” for the first look. It only reads; nothing is changed.</p>}
      </Panel>
      <div className="min-w-0 space-y-3">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat v={c.threats} l={c.threats === 1 ? 'Open finding' : 'Open findings'} sub={c.threats ? `${c.confirmed} confirmed, ${c.suspected} suspected` : 'Nothing to look at'} red onClick={() => go('threats')} testid="sec-stat-threats" />
          <Stat v={c.exposed} l={c.exposed === 1 ? 'Exposed credential' : 'Exposed credentials'} sub="Leaks and keys in code" red onClick={() => go('credentials')} testid="sec-stat-exposed" />
          <Stat v={c.accounts} l={c.accounts === 1 ? 'Account' : 'Accounts'} sub="On your watch list" onClick={() => go('accounts')} testid="sec-stat-accounts" />
          <Stat v={c.devices} l={c.devices === 1 ? 'Device' : 'Devices'} sub="Monitored" onClick={() => go('devices')} testid="sec-stat-devices" />
        </div>
        <Panel title="What to do next" testid="sec-recs">
          {o.recommendations.length ? o.recommendations.slice(0, 7).map((r: any) => (
            <div key={r.id} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-2 first:border-0 first:pt-0">
              <Sev s={r.severity} />
              <div className="min-w-[180px] flex-1"><p className="text-[13.5px] text-ink">{r.title}</p><p className="text-[12.5px] text-muted">{r.why}</p></div>
              {r.url ? <Small onClick={() => openUrl(r.url)}>Open the setting</Small> : r.section ? <Small onClick={() => go(r.section)}>Show me</Small> : null}
              {r.act && <Small onClick={() => propose(r.act.kind, r.act.target)}>{r.act.label}</Small>}
            </div>
          )) : <Empty>{o.checkedAt ? 'Nothing to do right now.' : 'Advice appears after the first check.'}</Empty>}
        </Panel>
        <Panel title="Over time" testid="sec-trend">
          {pts('score').length > 1 ? <div className="grid gap-4 xl:grid-cols-2">
            <LineChart title="Security score by day" height={150} series={[{ id: 'score', label: 'Score', color: SERIES[0], points: pts('score') } as any]} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => String(Math.round(y))} />
            <LineChart title="Open findings and exposed credentials by day" height={150} series={[{ id: 'threats', label: 'Open findings', color: SERIES[1], points: pts('threats') }, { id: 'exposed', label: 'Exposed credentials', color: SERIES[2], points: pts('exposed') }] as any} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => String(Math.round(y))} />
          </div> : <Empty>The chart starts once there are two days of checks.</Empty>}
        </Panel>
      </div>
      <div className="min-w-0 space-y-3 lg:col-span-2 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0 2xl:col-span-1 2xl:block 2xl:space-y-3">
        <Panel title="Open findings by severity" testid="sec-severity">
          {[...o.severity].reverse().map((s: any) => {
            const n = s.confirmed + s.fact + s.suspected
            const w = (k: number) => ({ width: `${(k / max) * 100}%` })
            return (
              <div key={s.severity} className="flex items-center gap-2 py-[4px]" title={`${s.confirmed} confirmed by you, ${s.fact} verified facts, ${s.suspected} suspected`}>
                <span className="w-[84px]"><Sev s={s.severity} /></span>
                <span className="flex h-2.5 flex-1 gap-[2px]"><i className="block rounded-sm" style={{ ...w(s.confirmed + s.fact), background: SEV[s.severity as Severity].color }} /><i className="block rounded-sm border border-dashed" style={{ ...w(s.suspected), borderWidth: s.suspected ? 1 : 0, borderColor: SEV[s.severity as Severity].color }} /></span>
                <span className="data w-6 text-right text-[12.5px] text-ink">{n}</span>
              </div>
            )
          })}
          <p className="mt-2 text-[12px] text-muted">Filled: verified. Dashed: only suspected.{hot ? '' : ' Nothing is open.'}</p>
        </Panel>
        <Panel title="Recent events" right={<button className="text-accent" onClick={() => go('threats')}>All</button>} testid="sec-events">
          {o.events.length ? o.events.slice(0, 7).map((e: any) => (
            <button key={e.id} className="block w-full border-t border-white/5 py-1.5 text-left first:border-0 hover:bg-white/[0.03]" onClick={() => (e.incidentId ? go('incidents', e.incidentId) : go('threats'))}>
              <span className="block text-[13px] text-ink">{e.title}</span><span className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-muted"><Sev s={e.severity} />{when(e.at)}<span>{e.source}</span></span>
            </button>
          )) : <Empty>No security event yet.</Empty>}
        </Panel>
        <Panel title="What JARVIS can’t see" right={<button className="text-accent" onClick={() => go('settings')}>{o.coverage.filter((x: any) => x.state === 'on').length} of {o.coverage.length} working</button>} testid="sec-blind">
          {blind.length ? blind.slice(0, 6).map((b: any) => <div key={b.id} className="border-t border-white/5 py-1.5 first:border-0"><p className="text-[13px] text-ink">{b.label}</p><p className="text-[12.5px] text-muted">{b.why}</p></div>) : <Empty>Everything it can watch is on.</Empty>}
          <button className="mt-1 flex items-center gap-1 text-[12.5px] text-accent" onClick={() => go('settings')}>See everything <ArrowRight size={12} /></button>
        </Panel>
      </div>
    </div>
  )
}
