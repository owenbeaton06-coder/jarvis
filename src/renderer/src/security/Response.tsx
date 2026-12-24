import { useMemo, useState } from 'react'
import { Check, ClipboardCopy, Search } from 'lucide-react'
import type { AlertKind, PlanStep, SecSettings } from '@shared/security'
import { SEVERITIES, sevRank, type Severity } from '@shared/anomaly'
import { call } from '../lib/rpc'
import { toast } from '../state/store'
import { Case, Empty, Panel, Sev, when } from '../anomaly/AnomalyCentre'
import { RelationMap, type MapLook } from '../anomaly/RelationMap'
import { doIt, Link, Small, Stand, useSec, type Go } from './ui'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function Threats({ go }: { go: Go }) {
  const [t, load, err] = useSec<any>(() => call('sec.threats'), [], 60_000)
  const [min, setMin] = useState<Severity>('low')
  const [q, setQ] = useState('')
  if (err) return <Empty>{err}</Empty>
  if (!t) return <Empty>Reading…</Empty>
  const open = t.open.filter((x: any) => sevRank(x.severity) >= sevRank(min))
  const hist = t.history.filter((h: any) => `${h.title} ${h.source}`.toLowerCase().includes(q.toLowerCase()))
  const decide = (id: number, s: 'false_positive' | 'confirmed' | 'resolved', m: string) => void doIt(call('anom.decide', id, s), m).then(load)
  return (
    <div className="space-y-3">
      <Panel title="Open findings" testid="sec-threats" right={<label>From <select className="hud-input !py-0 text-[12px]" value={min} onChange={(e) => setMin(e.target.value as Severity)} aria-label="Lowest severity shown">{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</select></label>}>
        {open.length ? open.map((x: any) => (
          <article key={x.id} className={`border-t border-white/5 py-2.5 first:border-0 first:pt-0 ${sevRank(x.severity) >= 3 ? 'sec-alert pl-2.5' : ''}`} data-testid="sec-threat">
            <div className="flex flex-wrap items-center gap-2"><Sev s={x.severity} /><Stand s={x.standing} /><span className="text-[12px] text-muted">{Math.round(x.confidence * 100)}% sure</span><span className="ml-auto text-[12px] text-muted">{when(x.detectedAt)}</span></div>
            <h4 className="mt-1 text-[14.5px] text-ink">{x.title}</h4>
            <p className="text-[13px] text-muted">{x.observed}. Expected: {x.expected}.</p>
            <details className="mt-1 text-[13px]"><summary className="cursor-pointer text-accent">Why it was flagged</summary><ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink/90">{x.evidence.map((e: string) => <li key={e}>{e}</li>)}</ul><p className="mt-1 text-muted">It could be: {x.explanations.join('; ')}.</p></details>
            <div className="mt-1.5 flex flex-wrap gap-1.5">{x.incidentId && <Small testid="sec-open-incident" onClick={() => go('incidents', x.incidentId)}>Investigate</Small>}<Small testid="sec-was-me" onClick={() => decide(x.id, 'false_positive', 'Marked as expected. JARVIS speaks up again only if it gets worse.')}>That was me</Small><Small onClick={() => decide(x.id, 'confirmed', 'Marked as a real problem.')}>It’s a real problem</Small><Small onClick={() => decide(x.id, 'resolved', 'Resolved.')}>Resolved</Small></div>
          </article>
        )) : <Empty>{t.open.length ? 'Nothing at this severity.' : 'Nothing is open.'}</Empty>}
      </Panel>
      <Panel title="Security history, 90 days" testid="sec-history" right={<span className="flex items-center gap-1"><Search size={12} /><input className="hud-input !py-0.5 text-[12px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search history" /></span>}>
        {hist.length ? hist.slice(0, 100).map((h: any) => <div key={h.id} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-1.5 text-[13px] first:border-0"><span className="w-[120px] shrink-0 text-[12px] text-muted">{when(h.at)}</span><Sev s={h.severity} /><div className="min-w-[200px] flex-1"><p className="text-ink">{h.title}</p><p className="break-words text-[12.5px] text-muted">{[h.source, h.detail].filter(Boolean).join('. ')}</p></div><Stand s={h.basis} /></div>) : <Empty>Nothing recorded.</Empty>}
      </Panel>
    </div>
  )
}

const PHASE: Record<PlanStep['phase'], string> = { check: 'Check', contain: 'Stop the damage', fix: 'Fix it', prevent: 'Prevent it' }
export function Incidents({ open, go }: { open: number | null; go: Go }) {
  const [xs, , err] = useSec<any[]>(() => call('sec.incidents'))
  const [all, setAll] = useState(false)
  if (err) return <Empty>{err}</Empty>
  if (!xs) return <Empty>Reading…</Empty>
  const list = xs.filter((i) => all || ['open', 'investigating', 'confirmed'].includes(i.status) || i.id === open)
  const id = open ?? list[0]?.id ?? null
  return (
    <div className="grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)]">
      <Panel title="Incidents" testid="sec-incidents" right={<label className="flex items-center gap-1"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Closed too</label>}>
        {list.length ? list.map((i) => <button key={i.id} onClick={() => go('incidents', i.id)} className={`block w-full border-t border-white/5 px-1 py-2 text-left first:border-0 ${i.id === id ? 'bg-accent/10' : 'hover:bg-white/[0.03]'}`}><span className="flex items-center gap-2"><Sev s={i.severity} /><span className="text-[12px] text-muted">{when(i.updatedAt)}</span></span><span className="mt-1 block text-[13px] text-ink">{i.title}</span>{i.steps > 0 && <span className="block text-[12px] text-muted">{i.done} of {i.steps} steps done</span>}</button>) : <Empty>No open incident.</Empty>}
      </Panel>
      {id ? <Incident key={id} id={id} /> : <Empty>When something needs a response, the steps appear here.</Empty>}
    </div>
  )
}
function Incident({ id }: { id: number }) {
  const [c, load, err] = useSec<any>(() => call('sec.case', id), [id])
  const [busy, setBusy] = useState(false)
  const [rep, setRep] = useState<{ title: string; body: string } | null>(null)
  if (err) return <Empty>{err}</Empty>
  if (!c) return <Empty>Reading…</Empty>
  const go = async (f: () => Promise<unknown>) => { setBusy(true); await doIt(f().then(() => undefined)); setBusy(false); load() }
  const a = c.agent
  return (
    <div className="min-w-0 space-y-3" data-testid="sec-incident">
      <Panel title="Response plan" testid="sec-plan" right={<span className="flex gap-1.5"><Small disabled={busy} testid="sec-investigate" onClick={() => void go(() => call('sec.investigate', id))}>{a ? 'Investigate again' : 'Investigate'}</Small><Small disabled={busy} testid="sec-report" onClick={() => void go(async () => setRep(await call('sec.incidentReport', id)))}>Write the report</Small></span>}>
        <h2 className="text-[17px] text-ink">{c.title}</h2>
        <div className="mt-1 flex flex-wrap gap-1.5">{c.standings.map((s: any) => <span key={s.id} className="inline-flex items-center gap-1 text-[12px] text-muted"><Stand s={s.standing} />{c.standings.length > 1 && s.title}</span>)}</div>
        {a ? <>
          <p className="mt-2 max-w-[75ch] text-[13.5px] text-ink">{a.verdict}</p>
          <ol className="mt-2">{a.plan.map((s: PlanStep, i: number) => {
            const done = a.done.includes(s.id)
            return <li key={s.id} className="flex items-start gap-2 border-t border-white/5 py-1.5"><button role="checkbox" aria-checked={done} aria-label={s.text} onClick={() => void go(() => call('sec.stepDone', id, s.id, !done))} className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${done ? 'border-[#4fd1a5] bg-[#4fd1a5]/20 text-[#4fd1a5]' : 'border-white/30'}`} data-testid={`sec-step-${s.id}`}>{done && <Check size={12} />}</button><div className="min-w-0 flex-1 text-[13px]">{a.plan[i - 1]?.phase !== s.phase && <p className="text-[12px] text-accent">{PHASE[s.phase]}</p>}<p className={done ? 'text-muted line-through' : 'text-ink'}>{s.text}</p></div>{s.url && !done && <Link url={s.url}>Open</Link>}</li>
          })}</ol>
          <details className="mt-2 text-[13px]"><summary className="cursor-pointer text-accent">What the security agent checked ({a.steps.length})</summary><ol className="mt-1 space-y-1.5" data-testid="sec-agent">{a.steps.map((s: any) => <li key={s.title}><p className="text-ink">{s.title}</p><p className="break-words text-[12.5px] text-muted">{s.result}</p></li>)}</ol></details>
        </> : <p className="mt-2 text-[13px] text-muted">The security agent has not looked at this yet.</p>}
      </Panel>
      {rep && <ReportView r={rep} />}
      <Case id={id} />
    </div>
  )
}
const ReportView = ({ r }: { r: { title: string; body: string } }) => (
  <Panel title="Report" testid="sec-report-view" right={<Small onClick={() => void navigator.clipboard.writeText(`${r.title}\n\n${r.body}`).then(() => toast('Copied.', 'info'))}><ClipboardCopy size={11} className="mr-1 inline" />Copy</Small>}><h3 className="text-[15px] text-ink">{r.title}</h3><pre className="mt-2 max-w-[90ch] font-sans text-[13px] leading-[1.55] break-words whitespace-pre-wrap text-ink/90">{r.body}</pre></Panel>
)

const LOOK = { cols: [{ types: ['incident', 'threat'], label: 'Incidents and findings' }, { types: ['credential', 'event'], label: 'Credentials and events' }, { types: ['account', 'app'], label: 'Accounts and apps' }, { types: ['device'], label: 'Devices' }, { types: ['ip'], label: 'Addresses' }], color: { incident: '#ef7d3c', threat: '#ef7d3c', credential: '#e0a83a', event: '#b08be0', account: '#4cc3ff', app: '#5b9bd5', device: '#4fd1a5', ip: '#e08bb0' } }
export function SecurityMap({ go }: { go: Go }) {
  const look = useMemo<MapLook>(() => ({ ...LOOK, load: () => call('sec.graph'), opens: ['incident', 'threat'], also: 'security', below: (sel, m) => <Explain key={sel} sel={sel} m={m} /> }), [])
  return <div data-testid="sec-map"><RelationMap show={(i) => i && go('incidents', i)} look={look} /></div>
}
function Explain({ sel, m }: { sel: string | null; m: { nodes: { id: string; label: string }[]; edges: { a: string; b: string; why: string }[] } }) {
  const [out, setOut] = useState<string[] | null | undefined>(undefined)
  if (!sel) return <p className="mt-2 text-[13px] text-muted">Click a box to see why it is linked, then ask how it connects to anything else.</p>
  const name = (id: string) => m.nodes.find((n) => n.id === id)?.label
  const mine = m.edges.filter((e) => e.a === sel || e.b === sel)
  return (
    <Panel title={name(sel) ?? ''} className="mt-3" testid="sec-explain" right={<select className="hud-input !py-0.5 text-[12px]" defaultValue="" aria-label="Explain the connection to" onChange={(e) => e.target.value && void call('sec.explain', sel, e.target.value).then(setOut)}><option value="">How is it connected to…</option>{m.nodes.filter((n) => n.id !== sel).map((n) => <option key={n.id} value={n.id}>{n.label.slice(0, 60)}</option>)}</select>}>
      {out !== undefined && <div className="mb-2 border-b border-white/10 pb-2 text-[13px] text-ink">{out ? out.map((l) => <p key={l}>{l}</p>) : <p>JARVIS knows of no connection between these two.</p>}</div>}
      {mine.length ? mine.map((e) => <p key={e.a + e.b} className="text-[13px] text-muted"><span className="text-ink">{name(e.a === sel ? e.b : e.a)}</span>: {e.why}</p>) : <Empty>Nothing is linked to it.</Empty>}
    </Panel>
  )
}

export function Reports() {
  const [xs, load] = useSec<any[]>(() => call('sec.reports'))
  const [open, setOpen] = useState<number | null>(null)
  const [aud] = useSec<any>(() => call('sec.audit'))
  const r = xs?.find((x) => x.id === open) ?? xs?.[0]
  const make = (k: 'daily' | 'weekly') => void doIt(call('sec.report', k).then(() => (setOpen(null), load())))
  return (
    <div className="grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)]">
      <div className="space-y-3">
        <Panel title="Reports" testid="sec-reports" right={<span className="flex gap-1"><Small testid="sec-make-daily" onClick={() => make('daily')}>Today</Small><Small testid="sec-make-weekly" onClick={() => make('weekly')}>This week</Small></span>}>
          {xs?.length ? xs.map((x) => <button key={x.id} onClick={() => setOpen(x.id)} className={`block w-full border-t border-white/5 px-1 py-1.5 text-left text-[13px] first:border-0 ${x.id === r?.id ? 'bg-accent/10' : ''}`}><span className="block text-ink">{x.title}</span><span className="text-[12px] text-muted">{when(x.at)}</span></button>) : <Empty>No report yet.</Empty>}
        </Panel>
        <Panel title="Audit log" testid="sec-audit" right={aud ? (aud.intact ? 'Sealed, unchanged' : 'WARNING: it was altered') : ''}>
          <div className="max-h-[340px] overflow-y-auto scroll-thin">{aud?.rows.slice(0, 60).map((a: any) => <p key={a.id} className="border-t border-white/5 py-1 text-[12px] break-words text-muted first:border-0"><span className="text-ink">{a.actor}: {a.action}</span> {a.target}. {a.result}. {when(a.at)}</p>)}</div>
          <p className="mt-2 text-[12px] text-muted">Shared with Anomaly Detection. Each line seals the one before it, so a change would show.</p>
        </Panel>
      </div>
      {r ? <ReportView r={r} /> : <Empty>Press “Today” or “This week”.</Empty>}
    </div>
  )
}

const ALERTS: [AlertKind, string][] = [['breach', 'New data breaches'], ['signin', 'Suspicious sign-ins and new devices'], ['permission', 'New extensions with wide access'], ['vulnerability', 'Serious flaws and missing updates'], ['secret', 'Keys left in code']]
const STATE: Record<string, [string, string]> = { on: ['Working', '#4fd1a5'], starting: ['Starting', '#7fa6b8'], needs: ['Needs you', '#e0a83a'], off: ['Off', '#7fa6b8'], error: ['Problem', '#ef7d3c'], impossible: ['Not possible', '#7fa6b8'] }
export function SettingsPage({ coverage }: { coverage: any[] }) {
  const [s, load] = useSec<SecSettings>(() => call('sec.settings'))
  if (!s) return <Empty>Reading…</Empty>
  const set = (p: Partial<SecSettings>) => void doIt(call('sec.setSettings', p).then(() => undefined)).then(load)
  const Tick = ({ k, label, help }: { k: 'enabled' | 'daily' | 'weekly' | 'mailAlerts' | 'feeds' | 'fullAddress'; label: string; help: string }) => <label className="flex items-start gap-2 border-t border-white/5 py-1.5 first:border-0"><input type="checkbox" className="mt-1" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} data-testid={`sec-set-${k}`} /><span><span className="block text-[13px] text-ink">{label}</span><span className="block text-[12.5px] text-muted">{help}</span></span></label>
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="What JARVIS can see" testid="sec-coverage" className="xl:row-span-2">
        {coverage.map((c) => <div key={c.id} className="flex items-start gap-2 border-t border-white/5 py-1.5 first:border-0"><i className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: STATE[c.state][1] }} /><div className="min-w-0 flex-1"><p className="text-[13px] text-ink">{c.label}</p><p className="text-[12.5px] text-muted">{c.why}</p></div><span className="shrink-0 text-right text-[12px] text-muted">{STATE[c.state][0]}{c.at ? <><br />{when(c.at)}</> : null}</span></div>)}
      </Panel>
      <Panel title="Checks" testid="sec-settings">
        <Tick k="enabled" label="Watch in the background" help="Checks run by themselves while JARVIS is open." />
        <Tick k="daily" label="Full check every day" help="All checks, one after another." />
        <Tick k="weekly" label="Weekly report" help="What changed, what is open and what to do." />
        <div className="flex flex-wrap items-center gap-2 border-t border-white/5 py-2 text-[13px] text-ink">From<select className="hud-input !py-0.5" value={s.dailyHour} onChange={(e) => set({ dailyHour: Number(e.target.value) })} aria-label="Hour of the daily check">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}</option>)}</select>and the report on<select className="hud-input !py-0.5" value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} aria-label="Day of the weekly report">{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
        <Tick k="mailAlerts" label="Look for sign-in alerts in my email" help="Reads only the sender and subject in the mailbox already connected to JARVIS. Emails are not opened and their links are never followed." />
        <Tick k="feeds" label="Download public security lists" help="Known breaches, flaws used in attacks and Apple’s releases. Nothing about you is sent." />
        <Tick k="fullAddress" label="Send my full address to Have I Been Pwned" help="Only if your plan does not include private lookups. Normally JARVIS sends 6 characters of its fingerprint." />
      </Panel>
      <Panel title="Tell me about" testid="sec-notify">
        {ALERTS.map(([k, l]) => <label key={k} className="flex items-center gap-2 py-1 text-[13px] text-ink"><input type="checkbox" checked={s.notify[k]} onChange={(e) => set({ notify: { ...s.notify, [k]: e.target.checked } })} data-testid={`sec-notify-${k}`} />{l}</label>)}
        <p className="mt-1 text-[12.5px] text-muted">Findings are still recorded when an alert is off. New app permissions, threats and other unusual activity are announced by Anomaly Detection.</p>
        <label className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink">Remind me to change saved keys every<select className="hud-input !py-0.5" value={s.rotationDays} onChange={(e) => set({ rotationDays: Number(e.target.value) })}>{[90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
      </Panel>
    </div>
  )
}
