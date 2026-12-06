// DOCUMENT CENTRE: authorized folders and suggestions, organizing with judgment or by instruction
// (every step reviewable, editable, skippable; risky steps held for approval), reports, activity with
// undo, and learned preferences.
import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowRight, Check, Eye, EyeOff, FileText, FolderOpen, FolderPlus, History, Loader2, RefreshCw, RotateCcw, Scale, Sparkles, Trash2, Undo2, Wand2, X } from 'lucide-react'
import { DOC_CATEGORIES, type DocBatch, type DocFinding, type DocFolder, type DocOp, type DocPreference } from '@shared/documents'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'

type Tab = 'overview' | 'organize' | 'activity' | 'preferences'
const short = (p: string) => p.replace(/^\/Users\/[^/]+/, '~')
const base = (p: string | null) => (p ?? '').split('/').pop() ?? ''

async function act<T>(p: Promise<T>, ok?: string | ((v: T) => string | null)): Promise<T | null> {
  try {
    const v = await p
    const m = typeof ok === 'function' ? ok(v) : ok
    if (m) toast(m)
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

export function DocumentCentre({ focusBatch }: { focusBatch?: number | null }) {
  const [tab, setTab] = useState<Tab>(focusBatch ? 'organize' : 'overview')
  const [folders, setFolders] = useState<DocFolder[]>([])
  const [findings, setFindings] = useState<DocFinding[]>([])
  const [batch, setBatch] = useState<DocBatch | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = () => {
    void call('documents.folders').then(setFolders, () => undefined)
    void call('documents.findings').then(setFindings, () => undefined)
  }
  useEffect(load, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'documents' && load()), [])
  useEffect(() => {
    if (focusBatch) void call('documents.batch', focusBatch).then((b) => (setBatch(b), setTab('organize')), () => undefined)
  }, [focusBatch])

  const resolve = async (f: DocFinding, d: 'approve' | 'reject' | 'delegate') => {
    setBusy(`f${f.id}`)
    const b = await act(call('documents.resolve', f.id, d), d === 'reject' ? 'Dismissed. JARVIS will only raise it again if it grows.' : d === 'delegate' ? 'Done with JARVIS’s judgment; anything risky is waiting for you.' : 'Plan ready for your review.')
    setBusy(null)
    if (b) {
      setBatch(b)
      setTab('organize')
    }
    load()
  }

  const tabBtn = (id: Tab, label: string, icon: ReactNode, n?: number) => (
    <button onClick={() => setTab(id)} data-active={tab === id} className="arc-nav-item">
      {icon}
      <span className="flex-1">{label}</span>
      {n ? <span className="data rounded-full bg-amber/20 px-1.5 text-[10.5px] text-amber">{n}</span> : null}
    </button>
  )

  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[196px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] px-2 py-3" aria-label="Document Centre">
        <div className="px-2 pb-3">
          <div className="font-display text-[11px] tracking-[0.26em] text-accent uppercase">Document Centre</div>
          <div className="text-[10.5px] text-faint">Intelligent organization</div>
        </div>
        {tabBtn('overview', 'Overview', <FolderOpen size={15} />, findings.length)}
        {tabBtn('organize', 'Organize', <Wand2 size={15} />)}
        {tabBtn('activity', 'Activity & undo', <History size={15} />)}
        {tabBtn('preferences', 'Preferences', <Scale size={15} />)}
        <div className="mt-auto px-2 text-[11px] text-faint">JARVIS never deletes or overwrites files. Anything removed goes to the Trash, only with your approval.</div>
      </nav>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 scroll-thin">
        {tab === 'overview' && <Overview folders={folders} findings={findings} busy={busy} onResolve={resolve} onChanged={load} onOrganize={() => setTab('organize')} />}
        {tab === 'organize' && <Organize folders={folders} batch={batch} setBatch={setBatch} />}
        {tab === 'activity' && <Activity onOpen={(b) => (setBatch(b), setTab('organize'))} />}
        {tab === 'preferences' && <Preferences />}
      </div>
    </div>
  )
}

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-3 rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)]">
      <header className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <h3 className="hud-label flex-1 !text-[10px]">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}

function Overview({ folders, findings, busy, onResolve, onChanged, onOrganize }: { folders: DocFolder[]; findings: DocFinding[]; busy: string | null; onResolve: (f: DocFinding, d: 'approve' | 'reject' | 'delegate') => void; onChanged: () => void; onOrganize: () => void }) {
  const [checking, setChecking] = useState(false)
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="font-display text-[15px] tracking-[0.28em] text-accent uppercase">Document Centre</h1>
          <p className="mt-0.5 text-[12.5px] text-muted">Say “organize my Downloads, do what you think is best” and JARVIS uses its judgment. Give specific instructions and it follows them exactly. It also watches for clutter and suggests fixes.</p>
        </div>
        <button className="hud-btn primary flex items-center gap-1.5" onClick={onOrganize} disabled={!folders.length}>
          <Wand2 size={13} /> Organize a folder
        </button>
      </div>
      <Panel
        title="Folders JARVIS may organize"
        right={
          <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('documents.addFolder'), (r) => (r ? 'Folder authorized for organizing.' : null)).then(onChanged)}>
            <FolderPlus size={12} /> Add folder
          </button>
        }
      >
        {!folders.length ? (
          <div className="py-4 text-center text-[13px] text-muted">
            No folders yet. Add Downloads, Desktop or Documents — only folders you choose here can be reorganized (reading access in Settings is separate).
            <div className="mt-2">
              <button className="hud-btn primary" onClick={() => void act(call('documents.addFolder')).then(onChanged)}>
                Choose a folder
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {folders.map((f) => (
              <div key={f.path} className="flex items-center gap-2 rounded-[2px] border border-white/6 bg-black/20 px-2.5 py-1.5 text-[12.5px]">
                <FolderOpen size={13} className="text-accent" />
                <span className="flex-1 truncate text-ink/90" title={f.path}>
                  {short(f.path)}
                  {!f.exists && <span className="ml-2 text-crimson">missing</span>}
                </span>
                <span className="text-[11px] text-faint">
                  {f.files ?? '—'} files · {f.lastScan ? `checked ${new Date(f.lastScan).toLocaleString()}` : 'not checked yet'}
                </span>
                <button className={f.watch ? 'text-accent' : 'text-faint'} title={f.watch ? 'Watching for clutter (click to stop)' : 'Not watched (click to watch)'} aria-label="Watch folder" onClick={() => void act(call('documents.setWatch', f.path, !f.watch)).then(onChanged)}>
                  {f.watch ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
                <button className="text-faint hover:text-crimson" title="Stop letting JARVIS organize this folder" aria-label="Remove folder" onClick={() => void act(call('documents.removeFolder', f.path), 'Removed. Files there are not touched.').then(onChanged)}>
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Panel
        title="Suggestions"
        right={
          <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent disabled:opacity-40" disabled={checking || !folders.length} onClick={async () => (setChecking(true), await act(call('documents.monitor')), setChecking(false), onChanged())}>
            <RefreshCw size={11} className={checking ? 'animate-spin' : ''} /> Check now
          </button>
        }
      >
        {!findings.length ? (
          <div className="text-[12.5px] text-faint">{folders.length ? 'Nothing needs attention. JARVIS checks watched folders every few hours and when they change.' : 'Add a folder to get suggestions.'}</div>
        ) : (
          <div className="space-y-2">
            {findings.map((f) => (
              <div key={f.id} className="rounded-[2px] border border-amber/25 bg-amber/[0.04] p-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] text-ink">{f.title}</div>
                    <div className="text-[12px] text-muted">
                      {short(f.root)} · {f.detail}
                    </div>
                    <div className="mt-1 truncate text-[11px] text-faint" title={f.paths.join('\n')}>
                      {f.paths.slice(0, 5).map(base).join(', ')}
                      {f.paths.length > 5 ? ` and ${f.paths.length - 5} more` : ''}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  {busy === `f${f.id}` && <Loader2 size={14} className="animate-spin text-accent" />}
                  <button className="hud-btn !text-[11px]" disabled={!!busy} onClick={() => onResolve(f, 'reject')}>
                    Dismiss
                  </button>
                  <button className="hud-btn !text-[11px]" disabled={!!busy} onClick={() => onResolve(f, 'approve')} title="Make a plan you can review first">
                    Review a fix
                  </button>
                  <button className="hud-btn primary !text-[11px]" disabled={!!busy} onClick={() => onResolve(f, 'delegate')} title="JARVIS fixes it with its judgment; risky steps still wait for you">
                    Fix it for me
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

const KIND_ICON: Record<DocOp['kind'], ReactNode> = { mkdir: <FolderPlus size={12} />, move: <ArrowRight size={12} />, rename: <FileText size={12} />, trash: <Trash2 size={12} />, rmdir: <X size={12} /> }

function Organize({ folders, batch, setBatch }: { folders: DocFolder[]; batch: DocBatch | null; setBatch: (b: DocBatch | null) => void }) {
  const [root, setRoot] = useState(folders[0]?.path ?? '')
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [held, setHeld] = useState<string[]>([])
  useEffect(() => {
    if (!root && folders[0]) setRoot(folders[0].path)
  }, [folders])
  const run = async (label: string, p: Promise<DocBatch | null>) => {
    setBusy(label)
    const b = await act(p)
    setBusy(null)
    if (b) setBatch(b)
  }
  const planned = batch?.status === 'planned' || batch?.status === 'partial'
  const proposed = batch?.ops.filter((o) => o.status === 'proposed') ?? []
  const ordinary = proposed.filter((o) => !o.needsApproval)
  const waiting = proposed.filter((o) => o.needsApproval)

  return (
    <div className="mx-auto max-w-6xl">
      <Panel title="Organize">
        {!folders.length ? (
          <div className="text-[12.5px] text-muted">Add a folder on the Overview first.</div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="mb-1 block text-[10.5px] tracking-[0.12em] text-faint uppercase">Folder</span>
              <select className="hud-input !w-auto !py-1.5 !text-[13px]" value={root} onChange={(e) => setRoot(e.target.value)}>
                {folders.map((f) => (
                  <option key={f.path} value={f.path}>
                    {short(f.path)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-[260px] flex-1">
              <span className="mb-1 block text-[10.5px] tracking-[0.12em] text-faint uppercase">Instructions (optional)</span>
              <input className="hud-input w-full !py-1.5 !text-[13px]" value={words} placeholder="e.g. keep school by course; never touch the Clients folder" onChange={(e) => setWords(e.target.value)} />
            </label>
            <button className="hud-btn flex items-center gap-1.5" disabled={!!busy || !root} onClick={() => void run('plan', call('documents.plan', root, words))} title="Propose a plan; nothing changes until you run it">
              {busy === 'plan' ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />} Plan for review
            </button>
            <button className="hud-btn primary flex items-center gap-1.5" disabled={!!busy || !root} onClick={() => void run('judge', call('documents.organize', root, `Use your judgment and organize this. ${words}`))} title="JARVIS decides and carries out ordinary changes; deletions and uncertain moves wait for you">
              {busy === 'judge' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Use your judgment
            </button>
          </div>
        )}
      </Panel>

      {batch && (
        <>
          {batch.report && <ReportView b={batch} />}
          <Panel
            title={`Batch #${batch.id} · ${batch.mode} · ${batch.status}${batch.planner === 'ai' ? ' · with JARVIS’s judgment' : ''}`}
            right={
              <div className="flex gap-1.5">
                {batch.status === 'planned' && (
                  <button className="hud-btn !text-[11px]" onClick={() => void act(call('documents.discard', batch.id), 'Plan discarded.').then(() => setBatch(null))}>
                    Discard
                  </button>
                )}
                {(batch.status === 'done' || batch.status === 'partial') && !batch.undoneAt && (
                  <button className="hud-btn !text-[11px] flex items-center gap-1" onClick={() => void act(call('documents.undo', batch.id), (r) => `Restored ${r.restored}.${r.problems.length ? ` ${r.problems.join(' ')}` : ''}`).then(() => call('documents.batch', batch.id).then(setBatch))}>
                    <Undo2 size={11} /> Undo batch
                  </button>
                )}
                {planned && ordinary.length > 0 && (
                  <button className="hud-btn primary !text-[11px]" disabled={!!busy} onClick={() => void run('exec', call('documents.execute', batch.id, { delegated: true }))}>
                    {busy === 'exec' ? 'Working…' : `Do the ${ordinary.length} ordinary step${ordinary.length === 1 ? '' : 's'}`}
                  </button>
                )}
                {planned && held.length > 0 && (
                  <button className="hud-btn danger !text-[11px]" disabled={!!busy} onClick={() => void run('held', call('documents.execute', batch.id, { delegated: false, approve: held })).then(() => setHeld([]))}>
                    Approve {held.length} held step{held.length === 1 ? '' : 's'}
                  </button>
                )}
              </div>
            }
          >
            {batch.instruction && <div className="mb-2 text-[12px] text-muted">“{batch.instruction}”</div>}
            {!batch.ops.length && <div className="text-[12.5px] text-faint">Nothing to change.</div>}
            {waiting.length > 0 && (
              <div className="mb-2 text-[12px] text-amber">
                {waiting.length} step{waiting.length === 1 ? '' : 's'} need{waiting.length === 1 ? 's' : ''} your approval even under delegated judgment (Trash, removing folders, uncertain or high-impact moves). Tick them and press Approve.
              </div>
            )}
            <div className="space-y-0.5">
              {batch.ops.map((o) => (
                <OpRow key={o.id} o={o} root={batch.scope[0]} editable={batch.status === 'planned'} held={held.includes(o.id)} onHold={(v) => setHeld((h) => (v ? [...h, o.id] : h.filter((x) => x !== o.id)))} onEdit={(patch) => void act(call('documents.editOp', batch.id, o.id, patch), patch.to ? 'Changed. JARVIS will remember this destination for similar files.' : undefined).then((b) => b && setBatch(b))} />
              ))}
            </div>
          </Panel>
        </>
      )}
    </div>
  )
}

function OpRow({ o, root, editable, held, onHold, onEdit }: { o: DocOp; root: string; editable: boolean; held: boolean; onHold: (v: boolean) => void; onEdit: (p: { to?: string; skip?: boolean }) => void }) {
  const [to, setTo] = useState(o.to ?? '')
  useEffect(() => setTo(o.to ?? ''), [o.to])
  // Paths are shown relative to the folder being organized; the full path is in the tooltip.
  const rel = (p: string) => (p.startsWith(`${root}/`) ? p.slice(root.length + 1) : short(p))
  const tone = o.status === 'done' ? 'text-ok' : o.status === 'failed' ? 'text-crimson' : o.status === 'skipped' || o.status === 'undone' ? 'text-faint' : o.needsApproval ? 'text-amber' : 'text-muted'
  return (
    <div className={`grid grid-cols-[22px_minmax(0,1fr)_auto] items-start gap-2 rounded-[2px] px-1.5 py-1 text-[12px] hover:bg-white/[0.03] ${o.status === 'skipped' ? 'opacity-50' : ''}`}>
      <span className={`mt-0.5 ${tone}`}>{o.status === 'done' ? <Check size={12} /> : KIND_ICON[o.kind]}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {o.from && <span className="truncate text-ink/90" title={o.from}>{base(o.from)}</span>}
          {o.from && o.to && <ArrowRight size={11} className="text-faint" />}
          {o.to &&
            (editable && o.kind !== 'mkdir' && o.status === 'proposed' ? (
              <input className="min-w-[260px] flex-1 border-b border-white/10 bg-transparent text-ink outline-none focus:border-[rgba(var(--accent-rgb),0.6)]" value={rel(to)} title={to} onChange={(e) => setTo(e.target.value.startsWith('/') || e.target.value.startsWith('~') ? e.target.value.replace(/^~/, o.to!.match(/^\/Users\/[^/]+/)?.[0] ?? '~') : `${root}/${e.target.value}`)} onBlur={() => to !== o.to && onEdit({ to })} aria-label="Destination (relative to the folder)" />
            ) : (
              <span className="truncate text-ink/80" title={o.to}>
                {rel(o.to)}
              </span>
            ))}
        </div>
        <div className="text-[11px] text-faint">
          {o.kind} · {o.reason}
          {o.confidence < 1 ? ` · ${Math.round(o.confidence * 100)}% sure` : ''}
          {o.approval ? <span className="text-amber"> · needs approval: {o.approval}</span> : null}
          {o.error ? <span className="text-crimson"> · {o.error}</span> : null}
        </div>
      </div>
      <div className="flex items-center gap-2 pt-0.5">
        <span className={`text-[10.5px] ${tone}`}>{o.status}</span>
        {editable && o.status === 'proposed' && o.needsApproval && (
          <label className="flex items-center gap-1 text-[11px] text-amber" title="Approve this step">
            <input type="checkbox" checked={held} onChange={(e) => onHold(e.target.checked)} /> approve
          </label>
        )}
        {editable && (o.status === 'proposed' || o.status === 'skipped') && (
          <button className="text-[11px] text-faint hover:text-accent" onClick={() => onEdit({ skip: o.status === 'proposed' })}>
            {o.status === 'skipped' ? 'include' : 'skip'}
          </button>
        )}
      </div>
    </div>
  )
}

function ReportView({ b }: { b: DocBatch }) {
  const r = b.report!
  const stat = (label: string, n: number, tone = 'text-ink') => (
    <div className="rounded-[2px] border border-white/6 bg-black/20 px-2.5 py-1.5">
      <div className="text-[10px] tracking-[0.12em] text-faint uppercase">{label}</div>
      <div className={`data text-[17px] ${tone}`}>{n}</div>
    </div>
  )
  const Lines = ({ title, items }: { title: string; items: string[] }) =>
    items.length ? (
      <details className="mt-2">
        <summary className="cursor-pointer text-[12px] text-muted hover:text-accent">
          {title} ({items.length})
        </summary>
        <div className="mt-1 max-h-40 overflow-y-auto pl-3 text-[11.5px] text-faint scroll-thin">
          {items.map((x, i) => (
            <div key={i}>{x}</div>
          ))}
        </div>
      </details>
    ) : null
  return (
    <Panel title="Report (verified on disk)">
      <div className="grid grid-cols-4 gap-2 xl:grid-cols-8">
        {stat('Analyzed', r.analyzed)}
        {stat('Organized', r.organized, 'text-ok')}
        {stat('Folders created', r.foldersCreated.length)}
        {stat('Renamed', r.renamed.length)}
        {stat('Duplicates', r.duplicates.reduce((t, d) => t + d.copies.length, 0))}
        {stat('Awaiting you', r.awaitingApproval, r.awaitingApproval ? 'text-amber' : 'text-ink')}
        {stat('Untouched', r.untouched.length)}
        {stat('Errors', r.errors.length, r.errors.length ? 'text-crimson' : 'text-ink')}
      </div>
      <Lines title="Folders created" items={r.foldersCreated.map(short)} />
      <Lines title="Renamed" items={r.renamed.map((x) => `${base(x.from)} → ${base(x.to)}`)} />
      <Lines title="Moved" items={r.moved.map((x) => `${short(x.from)} → ${short(x.to)}`)} />
      <Lines title="Duplicates" items={r.duplicates.map((d) => `${base(d.keep)} (kept) · ${d.copies.map(base).join(', ')}`)} />
      <Lines title="Several versions" items={r.versions.map((v) => `${base(v.latest)} (newest) · older: ${v.older.map(base).join(', ')}`)} />
      <Lines title="Needs attention" items={r.attention.map((a) => `${short(a.path)} — ${a.reason}`)} />
      <Lines title="Left untouched" items={r.untouched.map((u) => `${short(u.path)} — ${u.reason}`)} />
      <Lines title="Errors and permission problems" items={r.errors.map((e) => `${short(e.path)} — ${e.error}`)} />
    </Panel>
  )
}

function Activity({ onOpen }: { onOpen: (b: DocBatch) => void }) {
  const [list, setList] = useState<DocBatch[] | null>(null)
  const load = () => void call('documents.batches').then(setList, () => setList([]))
  useEffect(load, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'documents' && load()), [])
  return (
    <div className="mx-auto max-w-5xl">
      <Panel title="Activity">
        {!list ? (
          <Loader2 className="animate-spin text-accent" />
        ) : !list.length ? (
          <div className="text-[12.5px] text-faint">No organization yet.</div>
        ) : (
          <div className="space-y-1">
            {list.map((b) => (
              <div key={b.id} className="flex items-center gap-2 rounded-[2px] px-1.5 py-1.5 text-[12.5px] hover:bg-white/[0.03]">
                <span className="data w-10 text-faint">#{b.id}</span>
                <span className="w-[86px] text-muted">{b.mode}</span>
                <span className="min-w-0 flex-1 truncate text-ink/90" title={b.instruction}>
                  {b.scope.map(short).join(', ')} {b.instruction && <span className="text-faint">— “{b.instruction.slice(0, 80)}”</span>}
                </span>
                <span className="text-[11.5px] text-faint">
                  {b.report?.organized ?? 0} organized · {b.status} · {new Date(b.createdAt).toLocaleString()}
                </span>
                <button className="text-[11.5px] text-muted hover:text-accent" onClick={() => onOpen(b)}>
                  Open
                </button>
                {(b.status === 'done' || b.status === 'partial') && !b.undoneAt && (
                  <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('documents.undo', b.id), (r) => `Restored ${r.restored}.${r.problems.length ? ` ${r.problems.join(' ')}` : ''}`).then(load)}>
                    <RotateCcw size={11} /> Undo
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}

function Preferences() {
  const [prefs, setPrefs] = useState<DocPreference[]>([])
  const [kind, setKind] = useState<DocPreference['kind']>('destination')
  const [match, setMatch] = useState<string>('receipts')
  const [value, setValue] = useState('')
  const load = () => void call('documents.prefs').then(setPrefs, () => undefined)
  useEffect(load, [])
  const naming = prefs.find((p) => p.kind === 'naming')?.value ?? 'date-title'
  return (
    <div className="mx-auto max-w-4xl">
      <Panel title="How JARVIS names files">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['date-title', '2026-03-04 Parking Permit.pdf'],
              ['title-date', 'Parking Permit 2026-03-04.pdf'],
              ['title', 'Parking Permit.pdf'],
              ['keep', 'Never rename']
            ] as const
          ).map(([v, ex]) => (
            <button key={v} className={`arc-chip !cursor-pointer ${naming === v ? 'on' : ''}`} onClick={() => void act(call('documents.setPref', { kind: 'naming', match: '*', value: v })).then(load)}>
              {ex}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11.5px] text-faint">Only files whose names say nothing (IMG_1234, Untitled, scan0001…) are renamed. Your own descriptive names are kept.</p>
      </Panel>
      <Panel
        title="Learned and set preferences"
        right={
          prefs.length ? (
            <button className="text-[11.5px] text-muted hover:text-crimson" onClick={() => window.confirm('Forget all organization preferences?') && void act(call('documents.resetPrefs'), 'Preferences reset.').then(load)}>
              Reset all
            </button>
          ) : undefined
        }
      >
        {!prefs.filter((p) => p.kind !== 'naming').length && <div className="mb-2 text-[12px] text-faint">None yet. When you change where something goes, JARVIS remembers it for similar files.</div>}
        <div className="space-y-1">
          {prefs
            .filter((p) => p.kind !== 'naming')
            .map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-[12.5px]">
                <span className="w-24 text-faint">{p.kind}</span>
                <span className="text-ink/90">{p.match}</span>
                {p.kind !== 'keep' && (
                  <>
                    <ArrowRight size={11} className="text-faint" />
                    <span className="text-ink/90">{p.value}</span>
                  </>
                )}
                <span className="flex-1 truncate text-[11px] text-faint">
                  {p.source}
                  {p.note ? ` · ${p.note}` : ''}
                </span>
                <button className="text-faint hover:text-crimson" aria-label="Remove preference" onClick={() => void act(call('documents.deletePref', p.id)).then(load)}>
                  <X size={12} />
                </button>
              </div>
            ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/6 pt-3">
          <select className="hud-input !w-auto !py-1 !text-[12.5px]" value={kind} onChange={(e) => (setKind(e.target.value as DocPreference['kind']), setMatch(e.target.value === 'destination' ? 'receipts' : ''))}>
            <option value="destination">Always put…</option>
            <option value="keep">Never reorganize folder…</option>
            <option value="classify">Files named like… are…</option>
          </select>
          {kind === 'destination' ? (
            <select className="hud-input !w-auto !py-1 !text-[12.5px]" value={match} onChange={(e) => setMatch(e.target.value)}>
              {DOC_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          ) : (
            <input className="hud-input !w-64 !py-1 !text-[12.5px]" value={match} placeholder={kind === 'keep' ? '/Users/you/Documents/Clients' : '^invoice'} onChange={(e) => setMatch(e.target.value)} />
          )}
          {kind !== 'keep' &&
            (kind === 'classify' ? (
              <select className="hud-input !w-auto !py-1 !text-[12.5px]" value={value} onChange={(e) => setValue(e.target.value)}>
                <option value="">category…</option>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            ) : (
              <input className="hud-input !w-56 !py-1 !text-[12.5px]" value={value} placeholder="in folder (e.g. Finance/Receipts)" onChange={(e) => setValue(e.target.value)} />
            ))}
          <button className="hud-btn !text-[11px]" disabled={!match.trim() || (kind !== 'keep' && !value.trim())} onClick={() => void act(call('documents.setPref', { kind, match: match.trim(), value: kind === 'keep' ? 'keep' : value.trim() }), 'Saved.').then(() => (load(), setValue('')))}>
            Add
          </button>
        </div>
      </Panel>
    </div>
  )
}
