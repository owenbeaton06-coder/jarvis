import { useState } from 'react'
import { Check, ExternalLink, HelpCircle, Plus, Trash2, X } from 'lucide-react'
import { CHECK_INFO, CHECKS, PROVIDERS, type CheckId } from '@shared/security'
import { call } from '../lib/rpc'
import { Empty, Panel, Sev, when } from '../anomaly/AnomalyCentre'
import { base } from '../files/ui'
import { doIt, Link, openUrl, propose, Small, useSec, type Go } from './ui'

/* eslint-disable @typescript-eslint/no-explicit-any */
const day = (t: number) => new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
const YesNo = ({ ok }: { ok: boolean | null }) => (ok === null ? <HelpCircle size={15} className="mt-0.5 shrink-0 text-muted" aria-label="Unknown" /> : ok ? <Check size={15} className="mt-0.5 shrink-0 text-[#4fd1a5]" aria-label="Yes" /> : <X size={15} className="mt-0.5 shrink-0 text-[#ff8088]" aria-label="No" />)

/** A key goes straight to the vault. The field is emptied and the value is never shown again. */
function KeyField({ name, label, on, help, onSaved }: { name: 'github' | 'hibp'; label: string; on: boolean; help: React.ReactNode; onSaved: () => void }) {
  const [v, setV] = useState('')
  return (
    <div className="space-y-1.5 text-[13px]">
      <p className="text-muted">{help}</p>
      {on ? <p className="flex flex-wrap items-center gap-2 text-ink"><Check size={14} className="text-[#4fd1a5]" />{label} is saved in the encrypted vault.<Small testid={`sec-key-${name}-remove`} onClick={() => void doIt(call('secrets.clear', name), `${label} removed.`).then(onSaved)}>Remove it</Small></p>
        : <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const k = v.trim(); setV(''); if (k) void doIt(call('secrets.set', name, k), 'Saved, encrypted. JARVIS checks it now.').then((ok) => { if (ok) void call('sec.check', [name === 'github' ? 'accounts' : 'emails']).finally(onSaved) }) }}>
          <input className="hud-input min-w-[200px] flex-1" type="password" autoComplete="off" value={v} onChange={(e) => setV(e.target.value)} placeholder={label} aria-label={label} data-testid={`sec-key-${name}`} />
          <button className="hud-btn text-[12.5px]" disabled={!v.trim()} data-testid={`sec-key-${name}-save`}>Save</button>
        </form>}
    </div>
  )
}

export function Accounts() {
  const [xs, load, err] = useSec<any[]>(() => call('sec.accounts'))
  const [prov, setProv] = useState('google')
  const [name, setName] = useState('')
  const [ident, setIdent] = useState('')
  if (err) return <Empty>{err}</Empty>
  if (!xs) return <Empty>Reading…</Empty>
  const github = xs.find((a) => a.provider === 'github' && a.source === 'connected')
  const add = async () => { if (await doIt(call('sec.addAccount', { provider: prov, ...(name.trim() ? { name } : {}), ...(ident.trim() ? { ident } : {}) }), 'Added. Now answer the questions on its card.')) (setName(''), setIdent(''), load()) }
  return (
    <div className="space-y-3">
      <p className="max-w-[80ch] text-[13px] text-muted">Start with the email account that can reset all your others. Companies don’t let apps read these settings for personal accounts, so for most of them you look once on their page and tick the answer here. JARVIS reminds you to look again.</p>
      <div className="grid gap-3 xl:grid-cols-2">
        {xs.map((a) => <Account key={a.id} a={a} reload={load} />)}
        <Panel title="Add an account" testid="sec-add-account">
          <form className="grid gap-2 text-[13px] sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
            <select className="hud-input" value={prov} onChange={(e) => setProv(e.target.value)} aria-label="Company" data-testid="sec-prov">{PROVIDERS.filter((p) => p.id !== 'jarvis').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="other">Something else</option></select>
            {prov === 'other' && <input className="hud-input" placeholder="Name, such as My bank" value={name} onChange={(e) => setName(e.target.value)} aria-label="Account name" data-testid="sec-prov-name" />}
            <input className="hud-input" placeholder="Username or email (optional, encrypted)" value={ident} onChange={(e) => setIdent(e.target.value)} aria-label="Username or email" data-testid="sec-ident" />
            <button className="hud-btn flex items-center justify-center gap-1.5 text-[12.5px]" data-testid="sec-add-go" disabled={prov === 'other' && !name.trim()}><Plus size={13} /> Add</button>
          </form>
          <p className="mt-2 text-[12.5px] text-muted">Never type a password here. JARVIS does not need one.</p>
        </Panel>
        <Panel title="Connect GitHub, read-only" testid="sec-github">
          <KeyField name="github" label="GitHub token" on={!!github} onSaved={load} help={<>JARVIS can then read two-step status, your keys, and GitHub’s own alerts about leaked keys and unsafe packages. Make a classic token with only <b className="text-ink">read:user, user:email, read:public_key</b> ticked. Code alerts also need <b className="text-ink">security_events</b> (or <b className="text-ink">public_repo</b> for public code). <Link url="https://github.com/settings/tokens/new">Open the token page</Link></>} />
          {github?.facts.missing?.length > 0 && <p className="mt-2 text-[12.5px] text-muted">Not readable with this token: {github.facts.missing.join('; ')}.</p>}
        </Panel>
      </div>
    </div>
  )
}
function Account({ a, reload }: { a: any; reload: () => void }) {
  const answer = (c: CheckId, ok: boolean | null) => void doIt(call('sec.answer', a.id, c, ok).then(() => undefined)).then(reload)
  return (
    <Panel title={a.label} testid={`sec-acc-${a.provider}`} right={<>{a.hint && <span className="mr-2">{a.hint}</span>}{a.score === null ? 'Not checked' : `${a.score} of 100`}</>}>
      {CHECKS.map((id) => {
        const c = a.checks.find((x: any) => x.check === id)
        const url = a.links[id] ?? a.links.home
        return (
          <div key={id} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-1.5 first:border-0" data-testid={`sec-chk-${a.provider}-${id}`}>
            <YesNo ok={c.ok} />
            <div className="min-w-[170px] flex-1"><p className="text-[13px] text-ink">{CHECK_INFO[id].label}</p><p className="text-[12px] text-muted">{c.basis === 'verified' ? `Read from ${a.label} ${when(c.at)}` : c.basis === 'you' ? `You said so ${day(c.at)}${c.stale ? '. Time to look again' : ''}` : CHECK_INFO[id].why}</p></div>
            {c.basis !== 'verified' && <span className="flex gap-1">{url && <Small onClick={() => openUrl(url)}><ExternalLink size={11} className="mr-1 inline" />Look</Small>}<Small testid="yes" onClick={() => answer(id, c.ok === true ? null : true)}>{c.ok === true ? 'Clear' : 'Yes'}</Small><Small testid="no" onClick={() => answer(id, c.ok === false ? null : false)}>{c.ok === false ? 'Clear' : 'No'}</Small></span>}
          </div>
        )
      })}
      <div className="mt-2 flex flex-wrap items-end gap-2 text-[12px] text-muted"><p className="min-w-[200px] flex-1">{a.api}{a.facts.keys?.length ? ` ${a.facts.keys.length} SSH key${a.facts.keys.length > 1 ? 's' : ''}: ${a.facts.keys.map((k: any) => `${k.title}${k.lastUsed ? ` (last used ${k.lastUsed.slice(0, 10)})` : ' (never used)'}`).join(', ')}.` : ''}</p>{a.source === 'you' && <Small onClick={() => void doIt(call('sec.removeAccount', a.id), 'Removed from your list. The account itself was not touched.').then(reload)}><Trash2 size={11} className="mr-1 inline" />Remove</Small>}</div>
    </Panel>
  )
}

const LEAK = ['#f0525f', '#f0525f', '#e0a83a', '#4cc3ff', '#4fd1a5']
function PasswordCheck() {
  const [v, setV] = useState('')
  const [r, setR] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const go = async () => { const p = v; setV(''); setBusy(true); try { setR(await call('sec.checkPassword', p)) } catch { setR({ error: 'It could not be checked.', leaks: null, advice: null }) } setBusy(false) }
  return (
    <Panel title="Has this password leaked?" testid="sec-pw">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (v) void go() }}>
        <input className="hud-input min-w-[180px] flex-1" type="password" autoComplete="off" value={v} onChange={(e) => (setV(e.target.value), setR(null))} placeholder="Type a password" aria-label="Password to check" data-testid="sec-pw-in" />
        <button className="hud-btn text-[12.5px]" disabled={!v || busy} data-testid="sec-pw-go">{busy ? 'Checking…' : 'Check'}</button>
      </form>
      {r && <div className="mt-2 text-[13px]" data-testid="sec-pw-out" aria-live="polite">
        {r.leaks > 0 && <p className="text-[#ffb3b9]">Found {r.leaks.toLocaleString()} times in known leaks. Stop using it everywhere.</p>}
        {r.leaks === 0 && <p className="text-ink">Not in any known leak.</p>}
        {r.error && <p className="text-ink">{r.error}</p>}
        {r.advice && <p className="mt-1 flex items-center gap-2 text-ink"><span className="flex gap-[3px]" aria-hidden>{[0, 1, 2, 3, 4].map((i) => <i key={i} className="h-1.5 w-6 rounded-sm" style={{ background: i <= r.advice.score ? LEAK[r.advice.score] : 'rgba(255,255,255,0.1)' }} />)}</span>{r.advice.label}</p>}
        {r.advice?.tips.map((t: string) => <p key={t} className="text-muted">{t}</p>)}
      </div>}
      <p className="mt-2 text-[12.5px] text-muted">It is checked and forgotten: never saved, logged or given to the AI. Only 5 of the 40 characters of its fingerprint leave this Mac.</p>
    </Panel>
  )
}
export function Credentials() {
  const [c, load, err] = useSec<any>(() => call('sec.credentials'))
  const [mail, setMail] = useState('')
  const [rot, setRot] = useState({ label: '', days: 180 })
  const [all, setAll] = useState(false)
  if (err) return <Empty>{err}</Empty>
  if (!c) return <Empty>Reading…</Empty>
  const ex = c.exposures.filter((e: any) => (all ? true : e.status === 'open' && e.severity !== 'info'))
  const decide = (id: number, s: 'open' | 'fixed' | 'ignored', m: string) => void doIt(call('sec.decide', id, s), m).then(load)
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Exposed" className="xl:col-span-2" testid="sec-exposed" right={<label className="flex items-center gap-1"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} data-testid="sec-exp-all" /> Show handled and harmless</label>}>
        {ex.length ? ex.map((e: any) => (
          <div key={e.id} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-2 first:border-0 first:pt-0" data-testid="sec-exposure">
            <Sev s={e.severity} />
            <div className="min-w-[220px] flex-1 text-[12.5px] text-muted">
              <p className="text-[13.5px] text-ink">{e.title}</p>
              {(e.kind === 'secret') && <><p>Line {e.detail.line}. {e.detail.hint}</p><p>{e.detail.why}</p>{e.severity !== 'info' && <p>To fix: {e.detail.rotate}</p>}</>}
              {e.kind === 'breach' && <><p>{e.detail.date ? `Leaked ${e.detail.date}. ` : ''}What leaked: {e.detail.data.join(', ') || 'not stated'}.</p><p>To fix: change that password, and any other account that uses the same one.</p></>}
              {(e.kind === 'github' || e.kind === 'flaw') && <p>Reported by GitHub. {e.detail.url && <Link url={e.detail.url}>Open the alert</Link>}</p>}
            </div>
            {e.status === 'open' ? <span className="flex flex-wrap gap-1">
              {e.kind === 'secret' && !e.detail.tracked && e.severity !== 'info' && <Small testid="sec-gitignore" onClick={() => propose('gitignore', String(e.id))}>Keep it out of git</Small>}
              <Small testid="sec-fixed" onClick={() => decide(e.id, 'fixed', 'Good. JARVIS stops counting it.')}>{e.kind === 'breach' ? 'I changed it' : 'Fixed'}</Small><Small onClick={() => decide(e.id, 'ignored', 'Ignored.')}>Ignore</Small>
            </span> : <span className="flex items-center gap-2 text-[12px] text-muted">{e.status === 'gone' ? 'Gone' : e.status === 'fixed' ? 'Fixed' : 'Ignored'}<Small onClick={() => decide(e.id, 'open', 'Opened again.')}>Reopen</Small></span>}
          </div>
        )) : <Empty>{c.folders.some((f: any) => f.scannedAt) || c.emails.some((e: any) => e.checkedAt) ? 'Nothing exposed was found.' : 'Nothing has been checked yet. Add a project folder or an address below.'}</Empty>}
      </Panel>
      <PasswordCheck />
      <Panel title="Addresses watched for breaches" testid="sec-emails">
        {c.emails.map((e: any) => <div key={e.id} className="flex items-center gap-2 border-t border-white/5 py-1.5 text-[13px] first:border-0"><span className="text-ink">{e.hint}</span><span className="flex-1 text-[12.5px] text-muted">{e.note ?? (e.checkedAt ? `Checked ${when(e.checkedAt)}` : 'Not looked up yet')}</span><Small onClick={() => void doIt(call('sec.removeEmail', e.id), 'Removed.').then(load)}>Remove</Small></div>)}
        <form className="mb-3 mt-1 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void doIt(call('sec.addEmail', mail).then(() => undefined), 'Added, encrypted.').then((ok) => { if (ok) (setMail(''), load()) }) }}><input className="hud-input min-w-[180px] flex-1" type="email" value={mail} onChange={(e) => setMail(e.target.value)} placeholder="you@example.com" aria-label="Email address to watch" data-testid="sec-email" /><button className="hud-btn text-[12.5px]" disabled={!mail.trim()} data-testid="sec-email-add">Watch it</button></form>
        <KeyField name="hibp" label="Have I Been Pwned key" on={c.hibp} onSaved={load} help={<>Looking up an address needs your own key from Have I Been Pwned, which is a paid subscription. Without it you can check one for free on <Link url="https://haveibeenpwned.com/">their website</Link>. <Link url="https://haveibeenpwned.com/API/Key">See the plans</Link></>} />
      </Panel>
      <Panel title="Keys left in code" testid="sec-folders" right={<Small testid="sec-folder-add" onClick={() => void doIt(call('sec.addFolder').then((id) => { if (id) { load(); void call('sec.check', ['folders']).finally(load) } }))}>Choose a folder</Small>}>
        {c.folders.length ? c.folders.map((f: any) => <div key={f.id} className="flex items-center gap-2 border-t border-white/5 py-1.5 text-[13px] first:border-0"><div className="min-w-0 flex-1"><p className="truncate text-ink" title={f.path}>{base(f.path)}</p><p className="text-[12.5px] text-muted">{f.note ?? (f.scannedAt ? `${f.files.toLocaleString()} files read ${when(f.scannedAt)}${f.skipped ? `, ${f.skipped} too large or not readable` : ''}. ${f.open} found` : 'Not checked yet')}</p></div><Small onClick={() => void doIt(call('sec.removeFolder', f.id), 'JARVIS no longer reads this folder.').then(load)}>Stop</Small></div>) : <Empty>JARVIS looks only inside project folders you choose.</Empty>}
        <p className="mt-2 text-[12.5px] text-muted">Checks today’s files, not old versions in git. A found key is never copied, tried or shown: JARVIS keeps only where it is.</p>
      </Panel>
      <Panel title="Companies you use that were breached" testid="sec-company">
        {c.company.length ? c.company.map((b: any) => <div key={b.title} className="border-t border-white/5 py-1.5 first:border-0"><p className="text-[13px] text-ink">{b.title}, {b.date.slice(0, 4)}</p><p className="text-[12.5px] text-muted">{b.count.toLocaleString()} accounts. Leaked: {b.data.slice(0, 6).join(', ')}.</p></div>) : <Empty>{c.catalogue ? 'None of the accounts on your list has a listed breach.' : 'The breach list has not been downloaded yet.'}</Empty>}
        <p className="mt-2 text-[12.5px] text-muted">This does not mean your account was included. If your password is older than the breach, change it. {c.catalogue > 0 && <>Breach data: <Link url="https://haveibeenpwned.com/">Have I Been Pwned</Link>, CC BY 4.0.</>}</p>
      </Panel>
      <Panel title="Time to change" className="xl:col-span-2" testid="sec-rotation">
        {c.rotation.map((r: any) => <div key={r.label} className="flex flex-wrap items-center gap-2 border-t border-white/5 py-1.5 text-[13px] first:border-0"><span className="min-w-[160px] flex-1 text-ink">{r.label}</span><span className={`text-[12.5px] ${r.due ? 'text-[#f2c56b]' : 'text-muted'}`}>{r.due ? `Due since ${day(r.dueAt)}` : `Changed ${day(r.changedAt)}, next ${day(r.dueAt)}`}</span><span className="text-[12px] text-muted">{r.source}</span>{r.id && <><Small onClick={() => void doIt(call('sec.saveRotation', { label: r.label, everyDays: r.everyDays }), 'Marked as changed today.').then(load)}>Changed today</Small><Small onClick={() => void doIt(call('sec.removeRotation', r.id)).then(load)}>Remove</Small></>}</div>)}
        <form className="mt-2 flex flex-wrap items-center gap-2 text-[13px]" onSubmit={(e) => { e.preventDefault(); void doIt(call('sec.saveRotation', { label: rot.label, everyDays: rot.days }), 'JARVIS will remind you.').then((ok) => { if (ok) (setRot({ ...rot, label: '' }), load()) }) }}>
          <input className="hud-input min-w-[200px] flex-1" value={rot.label} onChange={(e) => setRot({ ...rot, label: e.target.value })} placeholder="Name only, such as Bank password" aria-label="What to remember" data-testid="sec-rot" />
          <select className="hud-input" value={rot.days} onChange={(e) => setRot({ ...rot, days: Number(e.target.value) })} aria-label="How often">{[[90, 'Every 3 months'], [180, 'Every 6 months'], [365, 'Every year']].map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select>
          <button className="hud-btn text-[12.5px]" disabled={!rot.label.trim()} data-testid="sec-rot-add">Remind me</button>
        </form>
      </Panel>
    </div>
  )
}

export function Devices() {
  const [v, load, err] = useSec<any>(() => call('sec.devices'))
  const [all, setAll] = useState(false)
  if (err) return <Empty>{err}</Empty>
  if (!v) return <Empty>Reading…</Empty>
  const st = v.startup.filter((s: any) => all || (s.severity !== 'info' && !s.ok))
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      {v.untested && <p className="text-[13px] text-[#f2c56b] xl:col-span-2">{v.untested}</p>}
      <Panel title="This Mac’s protections" testid="sec-checks" right={v.checks.length ? `${v.checks.filter((c: any) => c.ok).length} of ${v.checks.length} on` : ''}>
        {v.checks.length ? v.checks.map((c: any) => <div key={c.id} className={`flex items-start gap-2 border-t border-white/5 py-1.5 first:border-0 ${c.ok === false ? 'sec-alert pl-2' : ''}`} data-testid={`sec-check-${c.id}`}><YesNo ok={c.ok} /><div className="min-w-0 flex-1"><p className="text-[13px] text-ink">{c.label}</p><p className="text-[12.5px] text-muted">{c.detail}{c.ok === false ? ` ${c.fix}` : ''}</p></div>{c.ok === false && c.pane && <Small onClick={() => openUrl(c.pane)}>Open the setting</Small>}</div>) : <Empty>Press “Check now” to read them.</Empty>}
      </Panel>
      <div className="space-y-3">
        <Panel title="Signed in to your JARVIS account" testid="sec-devices" right={v.signedIn && v.devices.length > 1 ? <Small onClick={() => propose('signout-others', 'all')}>Sign out everywhere else</Small> : null}>
          {v.devices.length ? v.devices.map((d: any) => <div key={d.key} className="flex flex-wrap items-center gap-2 border-t border-white/5 py-1.5 first:border-0"><div className="min-w-[180px] flex-1"><p className="text-[13px] text-ink">{d.name}{d.current ? ' (this one)' : ''}</p><p className="text-[12.5px] text-muted">{[d.os, d.where && `from ${d.where}`, `last seen ${when(d.lastSeen)}`].filter(Boolean).join(', ')}</p></div>
            {!d.current && <span className="flex items-center gap-1 text-[12px] text-muted">{d.trust === 'trusted' ? 'Yours' : <Small onClick={() => void doIt(call('sec.trust', d.key, true), 'Saved as yours.').then(load)}>It’s mine</Small>}{d.ref && <Small onClick={() => propose(d.kind === 'session' ? 'revoke-session' : 'revoke-device', d.ref)}>Sign out</Small>}</span>}</div>) : <Empty>No device read yet.</Empty>}
          {!v.signedIn && <p className="mt-1 text-[12.5px] text-muted">Sign in to your JARVIS account to see its other devices.</p>}
        </Panel>
        <Panel title="Apps that may need an update" testid="sec-vuln">
          {v.vuln.length ? v.vuln.map((a: any) => <div key={a.key} className="border-t border-white/5 py-1.5 first:border-0"><p className="text-[13px] text-ink">{a.label} {a.detail.app.version}</p><p className="text-[12.5px] text-muted">Installed {day(a.detail.app.updatedAt)}. Flaws used in real attacks since then: {a.detail.flaws.map((f: any) => f.cve).join(', ')}.</p></div>) : <Empty>No app here is older than a flaw on CISA’s list of real attacks.</Empty>}
          <p className="mt-1 text-[12.5px] text-muted">Covers browsers, Office, Zoom, Acrobat and a few others.</p>
        </Panel>
      </div>
      <Panel title="Starts by itself" className="xl:col-span-2" testid="sec-startup" right={<label className="flex items-center gap-1"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} data-testid="sec-startup-all" /> Show all {v.startup.length}</label>}>
        {st.length ? st.map((s: any) => <div key={s.key} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-1.5 first:border-0"><Sev s={s.severity} /><div className="min-w-[220px] flex-1"><p className="break-all text-[13px] text-ink">{s.label}</p><p className="break-all text-[12.5px] text-muted">{[...s.detail.reasons, s.detail.by && `Signed by ${s.detail.by}`, s.detail.program ?? s.detail.args].filter(Boolean).join('. ')}</p></div>{s.severity !== 'info' && <Small onClick={() => void doIt(call('sec.review', 'startup', s.key, !s.ok)).then(load)}>{s.ok ? 'Check again' : 'I know this one'}</Small>}{s.detail.editable && <Small onClick={() => propose('disable-startup', s.key)}>Stop it</Small>}</div>) : <Empty>{v.startup.length ? 'Nothing unusual starts with this Mac.' : 'Not checked yet.'}</Empty>}
      </Panel>
    </div>
  )
}

export function Permissions() {
  const [p, load, err] = useSec<any>(() => call('sec.permissions'))
  if (err) return <Empty>{err}</Empty>
  if (!p) return <Empty>Reading…</Empty>
  const by = new Map<string, any[]>()
  for (const g of p.grants) by.set(g.detail.permission, [...(by.get(g.detail.permission) ?? []), g])
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="What apps may do on this Mac" testid="sec-grants">
        {p.restricted && <p className="mb-2 text-[13px] text-muted">macOS shows this list only to apps with Full Disk Access. JARVIS works without it. If you want the list, turn JARVIS on there. <Link url={p.fullDisk}>Open Full Disk Access</Link></p>}
        {[...by].map(([perm, gs]) => <div key={perm} className="border-t border-white/5 py-2 first:border-0"><p className="flex items-center text-[13px] text-accent">{perm}<span className="ml-auto"><Small onClick={() => openUrl(gs[0].pane)}>Open the setting</Small></span></p>{gs.map((g) => <div key={g.key} className="flex items-center gap-2 py-0.5 text-[13px]"><span className="min-w-0 flex-1 truncate text-ink" title={g.label}>{g.label}</span><Small onClick={() => propose('reset-permission', g.key)}>Take away</Small></div>)}</div>)}
        {!by.size && !p.restricted && <Empty>No app has one of these permissions, or it has not been checked yet.</Empty>}
      </Panel>
      <div className="space-y-3">
        <Panel title="Browser extensions" testid="sec-ext">
          {p.extensions.map((e: any) => <div key={e.key} className="flex flex-wrap items-start gap-2 border-t border-white/5 py-1.5 first:border-0"><Sev s={e.severity} /><div className="min-w-[190px] flex-1"><p className="text-[13px] text-ink">{e.label}</p><p className="text-[12.5px] text-muted">{e.detail.browser}{e.detail.enabled === false ? ', switched off' : ''}. {e.detail.browser === 'Safari' ? 'Safari does not say what it can read; look in Safari → Settings → Extensions.' : e.detail.reasons.join('. ') || 'No wide access.'}</p></div>{e.severity !== 'info' && <Small onClick={() => void doIt(call('sec.review', 'extension', e.key, !e.ok)).then(load)}>{e.ok ? 'Check again' : 'I need it'}</Small>}</div>)}
          {!p.extensions.length && <Empty>{p.note ? `None found (${p.note}).` : 'Not checked yet.'}</Empty>}
        </Panel>
        <Panel title="Services JARVIS can use" testid="sec-connected">
          {p.connected.length ? p.connected.map((c: any) => <div key={c.name} className="border-t border-white/5 py-1.5 text-[13px] first:border-0"><p className="flex text-ink">{c.name}{c.manage && <span className="ml-auto"><Small onClick={() => openUrl(c.manage)}>Manage</Small></span>}</p><p className="text-[12.5px] text-muted">{c.can.join('. ')}.</p></div>) : <Empty>JARVIS is not connected to any outside account.</Empty>}
        </Panel>
        <Panel title="Apps connected to your accounts" testid="sec-oauth">
          <p className="mb-2 text-[13px] text-muted">These companies show their list only on their own page. Remove anything you don’t recognise or no longer use.</p>
          <div className="flex flex-wrap gap-1.5">{p.pages.map((x: any) => <Small key={x.name} onClick={() => openUrl(x.url)}><ExternalLink size={11} className="mr-1 inline" />{x.name}</Small>)}</div>
        </Panel>
      </div>
    </div>
  )
}

export function Network({ go }: { go: Go }) {
  const [n, , err] = useSec<any>(() => call('sec.network'), [], 30_000)
  const [q, setQ] = useState('')
  if (err) return <Empty>{err}</Empty>
  if (!n) return <Empty>Reading…</Empty>
  const xs = n.apps.filter((a: any) => a.app.toLowerCase().includes(q.toLowerCase()))
  const bad = n.apps.filter((a: any) => a.remotes.some((r: any) => r.listed))
  const max = Math.max(1, ...n.apps.map((a: any) => a.remotes.length))
  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_340px]">
      <Panel title="Who your apps are talking to" testid="sec-net" right={<input className="hud-input !py-0.5 text-[12px]" placeholder="Find an app" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an app" />}>
        {xs.length ? xs.slice(0, 60).map((a: any) => <details key={a.app} className={`border-t border-white/5 py-1.5 first:border-0 ${a.remotes.some((r: any) => r.listed) ? 'sec-alert pl-2' : ''}`}>
          <summary className="flex cursor-pointer items-center gap-2 text-[13px]"><span className="w-[34%] truncate text-ink">{a.app}</span><span className="h-2 flex-1"><i className="block h-2 rounded-sm bg-[#338ced]" style={{ width: `${(a.remotes.length / max) * 100}%` }} /></span><span className="w-40 text-right text-[12px] text-muted">{a.remotes.length} address{a.remotes.length === 1 ? '' : 'es'}{a.open.length ? `, open to others` : ''}</span></summary>
          <div className="mt-1 pl-3 text-[12.5px] text-muted">{a.open.length > 0 && <p>Accepts connections from your network on port {a.open.join(', ')}.</p>}{a.remotes.map((r: any) => <p key={r.ip} className="data">{r.ip}{r.port ? `:${r.port}` : ''}{r.listed ? <span className="text-[#ffb3b9]"> is on {r.listed}</span> : ''}</p>)}</div>
        </details>) : <Empty>{n.at ? 'No app has a connection right now.' : 'Anomaly Detection reads this every 5 minutes. Nothing yet.'}</Empty>}
      </Panel>
      <div className="space-y-3">
        <Panel title="Threat lists" testid="sec-lists">
          <p className="mb-2 text-[13px] text-ink">{bad.length ? `${bad.length} app${bad.length > 1 ? 's are' : ' is'} connected to a listed address.` : n.at ? 'No connection to a listed address.' : 'Not compared yet.'}</p>
          {bad.length > 0 && <Small onClick={() => go('threats')}>See the finding</Small>}
          {n.lists.map((l: any) => <p key={l.name} className="border-t border-white/5 py-1 text-[12.5px] text-muted first:border-0">{l.name}: {l.entries ? `${l.entries.toLocaleString()} entries, ${when(l.at)}` : 'not downloaded'}</p>)}
          <p className="mt-2 text-[12.5px] text-muted">The comparison happens on this Mac. A listed address can also be a shared server, so it is a reason to look, not proof.</p>
        </Panel>
        <Panel title="What this covers"><p className="text-[12.5px] text-muted">Connections of your own apps, read every 5 minutes. macOS hides those of system processes. JARVIS doesn’t open the traffic, and doesn’t scan other devices on your network.</p></Panel>
      </div>
    </div>
  )
}
