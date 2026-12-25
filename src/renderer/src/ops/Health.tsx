// APP HEALTH: checks of JARVIS's own parts, what could be better (with evidence), its packages, its busiest
// requests, and a map of how it is built. Nothing here changes code by itself.
import { useMemo, useState } from 'react'
import type { Check, Recommendation } from '@shared/ops/arch'
import { call } from '../lib/rpc'
import { doIt, Small } from '../security/ui'
import { Box, input, Nothing, State, useOps } from './ui'
import { go } from './nav'
import { onMac } from './LookOnly'

const GROUPS: Check['group'][] = ['Core', 'Screens', 'Background work', 'Connections']
const num = (n: number) => n.toLocaleString('en-CA')
export function Health() {
  const [h, load, err] = useOps(() => call('ops.health'), [], 60_000)
  const [busy, setBusy] = useState(false)
  if (!h) return <div className="p-4"><Nothing>{err ?? 'Checking…'}</Nothing></div>
  const packages = async () => { setBusy(true); await doIt(call('ops.checkPackages').then((r) => `Checked ${r.checked} packages. ${r.found ? `${r.found} known flaw${r.found === 1 ? '' : 's'}.` : 'No known flaw.'}`)); setBusy(false); load() }
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scroll-thin" data-testid="health-page">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {GROUPS.map((g) => { const cs = h.checks.filter((c) => c.group === g); return cs.length > 0 && <Box key={g} title={g}><ul className="space-y-2">{cs.map((c) => <li key={c.id} className="text-[13px]" data-testid={`check-${c.id}`}><div className="flex items-center justify-between gap-3">{c.open ? <button className="text-left text-ink hover:text-accent" onClick={() => go(c.open!)}>{c.label}</button> : <span className="text-ink">{c.label}</span>}<State s={c.state} /></div><p className="text-[12px] text-muted [overflow-wrap:anywhere]">{c.detail}{c.fix && c.state !== 'ok' ? ` ${c.fix}` : ''}</p></li>)}</ul></Box> })}
      </div>
      <Box title="What would make JARVIS better" testid="health-recs">{h.recommendations.length ? <ul className="divide-y divide-white/10">{h.recommendations.map((r) => <Rec key={r.id} r={r} />)}</ul> : <Nothing>Nothing stands out in what JARVIS measures.</Nothing>}</Box>
      <Box title="Known flaws in packages" testid="health-packages" right={onMac() && <Small testid="health-check-packages" disabled={busy} onClick={() => void packages()}>{busy ? 'Checking…' : 'Check packages'}</Small>}>
        <p className="mb-2 text-[12.5px] text-muted">{h.packagesAt ? `Checked ${new Date(h.packagesAt).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Not checked yet'}. Only the names and versions of the public packages JARVIS is made of are sent to osv.dev.</p>
        <Flaws xs={h.vulnerable} />
        {onMac() && <Project />}
      </Box>
      <Box title="Requests that take the most time" testid="health-methods">{!h.methods.length ? <Nothing>Nothing measured yet.</Nothing> : <div className="overflow-x-auto"><table className="w-full text-left text-[12.5px]"><thead className="text-muted"><tr>{['Request', 'Times in 7 days', 'Average', 'Longest', 'Failed'].map((t, i) => <th key={t} className={`py-1 pr-4 font-normal ${i ? 'text-right' : ''}`}>{t}</th>)}</tr></thead><tbody>{h.methods.slice(0, 15).map((m) => <tr key={m.method} className="border-t border-white/5"><td className="py-1 pr-4 text-ink" title={m.lastError ?? undefined}>{m.method}</td>{[num(m.calls), `${m.avgMs < 10 ? m.avgMs.toFixed(1) : num(Math.round(m.avgMs))} ms`, `${num(Math.round(m.maxMs))} ms`, num(m.errors)].map((v, i) => <td key={i} className="py-1 pr-4 text-right tabular-nums text-muted">{v}</td>)}</tr>)}</tbody></table></div>}</Box>
      <Architecture />
    </div>
  )
}
type Flaw = { id: string; package: string; version: string; severity: string; summary: string; fixed: string | null; direct: boolean }
const Flaws = ({ xs }: { xs: Flaw[] }) => xs.length > 0 && <ul className="divide-y divide-white/5">{xs.map((v) => <li key={v.id + v.package + v.version} className="flex flex-wrap items-baseline gap-x-3 py-1.5 text-[13px]"><span className="text-ink">{v.package} {v.version}</span><span className="min-w-0 flex-1 text-muted">{v.summary}</span><span className="text-[12px] text-muted">{v.severity === 'unknown' ? 'severity not given' : v.severity}, {v.fixed ? `fixed in ${v.fixed}` : 'no fix published'}{v.direct ? '' : ', used by another package'}</span></li>)}</ul>
/** One of your own projects, checked only when you choose it. */
function Project() {
  const [r, setR] = useState<{ name: string; checked: number; skipped: number; files: string[]; notes: string[]; flaws: Flaw[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const check = async () => { setBusy(true); await doIt(call('ops.checkProject').then((x) => { if (x) setR(x) })); setBusy(false) }
  return <div className="mt-3 border-t border-white/10 pt-3" data-testid="health-project"><div className="flex items-start gap-3"><p className="min-w-0 flex-1 text-[12.5px] text-muted">{r ? `${r.name} (${r.files.join(', ')}): checked ${r.checked} public packages, ${r.flaws.length ? `${r.flaws.length} known flaw${r.flaws.length === 1 ? '' : 's'}` : 'no known flaw'}.${r.skipped ? ` ${r.skipped} that may be private or have no exact version were left out.` : ''}${r.notes.map((n) => ` ${n}`).join('')}` : 'Check one of your own projects too: JavaScript, Python, Rust, Go, Ruby or PHP. Only its public package names and versions are sent.'}</p><Small disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Choose a project'}</Small></div>{r && <Flaws xs={r.flaws} />}</div>
}
function Rec({ r }: { r: Recommendation }) {
  const [sent, setSent] = useState<string | null>(null)
  return (
    <li className="py-2 text-[13px]" data-testid="health-rec">
      <div className="flex items-start gap-3"><p className="min-w-0 flex-1 text-ink">{r.problem}</p>{onMac() && <Small disabled={!!sent} onClick={() => void call('ops.recommend', r.id).then((id) => setSent(id), (e) => void doIt(Promise.reject(e)))}>{sent ? `Proposal ${sent}` : 'Make it a proposal'}</Small>}</div>
      <dl className="mt-1 grid grid-cols-[110px_1fr] gap-x-3 gap-y-0.5 text-[12.5px] text-muted">{[['Evidence', r.evidence.join('; ')], ['Impact', r.impact], ['Proposed', r.solution], ['Complexity', r.complexity], ['Risk', r.risk]].map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
    </li>
  )
}
const LAYER = { main: 'Engine', screen: 'Screens', shared: 'Shared rules', server: 'Server', web: 'Website' } as const
/** Pick a module: what it uses on one side, what uses it on the other. */
function Architecture() {
  const [a, , err] = useOps(() => call('ops.architecture'))
  const [sel, setSel] = useState('main/ops')
  const [q, setQ] = useState('')
  const list = useMemo(() => (a?.modules ?? []).filter((m) => m.id.includes(q.toLowerCase())).sort((x, y) => y.lines - x.lines), [a, q])
  if (!a) return <Box title="How JARVIS is built"><Nothing>{err ?? 'Reading…'}</Nothing></Box>
  const m = a.modules.find((x) => x.id === sel) ?? a.modules[0]
  const uses = Object.entries(m.uses).sort((x, y) => y[1] - x[1])
  const Link = ({ id, n }: { id: string; n?: number }) => <button className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[12.5px] text-muted hover:bg-white/5 hover:text-ink" onClick={() => setSel(id)}>{id}{n ? <span className="text-muted"> {n}</span> : ''}</button>
  const Col = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="min-w-0"><p className="mb-1 text-[12px] text-muted">{title}</p><div className="max-h-[260px] overflow-y-auto scroll-thin">{children}</div></div>
  return (
    <Box title="How JARVIS is built" testid="health-arch">
      <p className="mb-2 text-[12.5px] text-muted">Version {a.version}: {num(a.modules.length)} modules, {num(a.tables)} database tables, {num(a.methods)} requests, {num(a.testFiles)} test files, {num(a.packages.shipped)} packages inside the app. {a.cycles.length ? `${a.cycles.length} group${a.cycles.length === 1 ? '' : 's'} of modules that depend on each other in a circle.` : 'No modules depend on each other in a circle.'} Read from the source when this version was built.</p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[230px_1fr]">
        <div><input className={input} placeholder="Find a module" aria-label="Find a module" value={q} onChange={(e) => setQ(e.target.value)} /><div className="mt-1 max-h-[300px] overflow-y-auto scroll-thin">{list.map((x) => <button key={x.id} aria-pressed={x.id === m.id} onClick={() => setSel(x.id)} className={`flex w-full justify-between gap-2 rounded px-1.5 py-0.5 text-left text-[12.5px] ${x.id === m.id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`}><span className="truncate">{x.id}</span><span className="tabular-nums text-muted">{num(x.lines)}</span></button>)}</div></div>
        <div data-testid="arch-module">
          <p className="text-[13.5px] text-ink">{m.id}</p>
          <p className="mb-2 text-[12.5px] text-muted">{LAYER[m.layer]}, {m.files} file{m.files === 1 ? '' : 's'}, {num(m.lines)} lines. Largest: {m.biggest.file} ({num(m.biggest.lines)}). {m.tests ? `${m.tests} test file${m.tests === 1 ? ' uses' : 's use'} it.` : 'No test uses it directly.'}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Col title={`Uses (${uses.length})`}>{uses.map(([id, n]) => <Link key={id} id={id} n={n} />)}</Col>
            <Col title={`Used by (${m.usedBy.length})`}>{m.usedBy.map((id) => <Link key={id} id={id} />)}</Col>
            <Col title={`Tables it reads or writes (${m.tables.length})`}>{m.tables.map((t) => <p key={t} className="truncate px-1.5 text-[12.5px] text-muted">{t}</p>)}</Col>
          </div>
        </div>
      </div>
    </Box>
  )
}
