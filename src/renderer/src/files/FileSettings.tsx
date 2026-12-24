// Which folders JARVIS may read or organize, how it keeps up, and what it keeps out of the index.
import { useState, type ReactNode } from 'react'
import { FolderPlus, X } from 'lucide-react'
import { bytes, type FiProgress, type FiSettings } from '@shared/fileintel'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { IndexNow } from './FileCentre'
import { base, run, useFiles } from './ui'

const Toggle = ({ label, note, on, set, testid }: { label: string; note: string; on: boolean; set: (v: boolean) => void; testid?: string }) => (
  <label className="flex items-start gap-2 border-t border-white/5 py-1.5 text-[13px] text-ink"><input type="checkbox" className="mt-1 accent-[rgb(var(--accent-rgb))]" checked={on} onChange={(e) => set(e.target.checked)} data-testid={testid} /><span>{label}<span className="block text-[12px] text-muted">{note}</span></span></label>
)
const Line = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex items-center justify-between gap-2 border-t border-white/5 py-1.5 text-[13px] text-ink"><span>{label}</span>{children}</div>

export function FileSettings({ progress }: { progress: FiProgress | null }) {
  const [folders] = useFiles(() => call('fi.folders'))
  const [s, reload] = useFiles<FiSettings>(() => call('fi.settings'))
  const [dash] = useFiles(() => call('fi.dashboard'))
  const [bad] = useFiles(() => call('fi.problems'))
  const [log] = useFiles(() => call('fi.audit'))
  const [ex, setEx] = useState('')
  if (!s || !folders) return <Empty>Loading…</Empty>
  const save = (p: Partial<FiSettings>) => void run(call('fi.setSettings', p)).then(reload)
  const p = progress ?? dash?.progress
  return (
    <div className="grid items-start gap-3 xl:grid-cols-2">
      <Panel title="Folders" className="xl:col-span-2" right={<button className="flex items-center gap-1 text-accent" onClick={() => void run(call('fi.addFolder'), (r) => (r ? 'Folder added. Reading it now.' : null))}><FolderPlus size={12} />Add a folder</button>} testid="fi-folders">
        {folders.map((f) => (
          <div key={f.path} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/5 py-1.5 text-[13px]" data-testid="fi-folder">
            <div className="min-w-48 flex-1"><p className="truncate text-ink" title={f.path}>{base(f.path)}</p><p className="truncate text-[12px] text-muted">{f.exists ? `${f.files.toLocaleString()} files, ${bytes(f.bytes)}${f.watching ? ', following changes' : ''}` : 'Not available right now. What is known about it is kept.'}</p></div>
            <label className="flex items-center gap-1.5 text-[12.5px] text-ink"><input type="checkbox" checked={f.indexed} onChange={(e) => (e.target.checked || window.confirm(`Stop reading “${base(f.path)}”? Its entries leave the index. The files stay as they are.`)) && void run(call('fi.setFolder', f.path, { indexed: e.target.checked }))} />May read</label>
            <label className="flex items-center gap-1.5 text-[12.5px] text-ink"><input type="checkbox" checked={f.organize} onChange={(e) => void run(call('fi.setFolder', f.path, { organize: e.target.checked }))} data-testid="fi-may-organize" />May organize, with your approval</label>
            <button className="hud-btn !py-0 text-[12px]" disabled={!f.indexed} onClick={() => void run(call('fi.watch', f.path), () => 'Anomaly Detection now watches this folder for unusual changes.')}>Watch for unusual changes</button>
          </div>
        ))}
        {!folders.length && <Empty>No folders yet. JARVIS reads only what you add here.</Empty>}
      </Panel>
      <Panel title="Keeping up to date" right={<IndexNow />}>
        <Line label="Last full check"><span className="text-muted">{when(p?.lastRun ? Date.parse(p.lastRun) : null)}</span></Line>
        <Line label="Working now"><span className="text-muted">{p?.running ? `${p.done.toLocaleString()} of ${p.total.toLocaleString()}${p.perMinute ? `, ${p.perMinute.toLocaleString()} a minute` : ''}` : 'No'}</span></Line>
        <Line label="Memory JARVIS uses"><span className="text-muted">{p ? `${p.memMb} MB` : ''}</span></Line>
        <Line label="Size of the index"><span className="text-muted">about {bytes(dash?.indexBytes ?? 0)}</span></Line>
        <Line label="Full check"><select className="hud-input !w-auto !py-0.5" value={s.schedule} onChange={(e) => save({ schedule: Number(e.target.value) })} aria-label="Full check schedule"><option value={0}>Only when I ask</option><option value={30}>Every 30 minutes</option><option value={120}>Every 2 hours</option><option value={720}>Twice a day</option><option value={1440}>Once a day</option></select></Line>
        <Line label="Read files up to"><select className="hud-input !w-auto !py-0.5" value={s.maxMb} onChange={(e) => save({ maxMb: Number(e.target.value) })} aria-label="Largest file to read">{[10, 25, 50, 100, 250].map((n) => <option key={n} value={n}>{n} MB</option>)}</select></Line>
        <Toggle label="Follow changes as they happen" note="New, changed, moved and deleted files show up within seconds." on={s.watch} set={(watch) => save({ watch })} />
        <Toggle label="Work gently" note="Takes breaks so the computer stays quiet. The first indexing takes longer." on={s.gentle} set={(gentle) => save({ gentle })} />
        <Toggle label="Recognise text in scans and pictures" note="Done on this computer." on={s.ocr} set={(ocr) => save({ ocr })} />
      </Panel>
      <Panel title="Privacy and safety">
        <Toggle label="Read-only mode" note="JARVIS may look, but cannot move, rename or remove any file." on={s.readOnly} set={(readOnly) => save({ readOnly })} testid="fi-readonly" />
        <Toggle label="Keep sensitive text out of the index" note="Files that look like passwords, cards, identity, health or banking are listed by name only." on={s.withholdSensitive} set={(withholdSensitive) => save({ withholdSensitive })} testid="fi-withhold" />
        <p className="border-t border-white/5 py-1.5 text-[12.5px] text-muted">The index stays on this computer, in JARVIS’s own database. It is not encrypted separately: FileVault (System Settings, Privacy &amp; Security) encrypts it together with everything else on the disk. File text goes to an AI only when you ask for an AI answer, or ask JARVIS about your files in chat. Document Centre’s own organizer may also ask your AI about unclear file names, with a short excerpt, but only the name for files that look sensitive.</p>
        <h4 className="mt-1 text-[12px] text-muted">Never look at</h4>
        {s.exclude.map((x) => <div key={x} className="flex items-center gap-2 py-0.5 text-[12.5px] text-ink"><span className="min-w-0 flex-1 truncate">{x}</span><button aria-label={`Remove ${x}`} className="text-faint hover:text-ink" onClick={() => save({ exclude: s.exclude.filter((y) => y !== x) })}><X size={12} /></button></div>)}
        <form className="mt-1 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (ex.trim()) (save({ exclude: [...new Set([...s.exclude, ex.trim()])] }), setEx('')) }}><input className="hud-input min-w-0 flex-1 !py-0.5" placeholder="A folder name, *.tmp, or a full path" value={ex} onChange={(e) => setEx(e.target.value)} aria-label="Exclude" data-testid="fi-exclude" /><button className="hud-btn !py-0.5 text-[12px]" disabled={!ex.trim()}>Add</button></form>
      </Panel>
      <Panel title="Files that could not be read" testid="fi-problems">
        {bad?.length ? bad.map((g) => <details key={g.state} className="border-t border-white/5 py-1.5 text-[12.5px]"><summary className="cursor-pointer text-ink">{g.note} <span className="text-muted">{g.files.length}</span></summary>{g.files.slice(0, 60).map((f) => <p key={f.id} className="mt-0.5 truncate pl-3 text-muted" title={f.path}><span className="text-ink">{f.name}</span> {f.error}</p>)}</details>) : <Empty>Everything could be read.</Empty>}
      </Panel>
      <Panel title="Log" testid="fi-log"><div className="max-h-[320px] overflow-y-auto scroll-thin">{log?.length ? log.map((a) => <div key={a.id} className="flex gap-2 border-t border-white/5 py-1 text-[12.5px]"><span className="min-w-0 flex-1 break-words text-ink"><span className="text-muted">{a.action}: </span>{a.detail}</span><span className="shrink-0 text-muted">{when(Date.parse(a.at))}</span></div>) : <Empty>Nothing yet.</Empty>}</div></Panel>
    </div>
  )
}
