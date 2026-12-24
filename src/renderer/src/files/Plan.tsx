// The preview of a batch: every step, before anything happens. Only ticked steps run.
import { useEffect, useState } from 'react'
import { ArrowRight, FolderPlus, FolderX, Pencil, Trash2, Undo2 } from 'lucide-react'
import type { DocBatch, DocOp } from '@shared/documents'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { base, run, useFiles } from './ui'

const ICON: Record<DocOp['kind'], typeof Pencil> = { mkdir: FolderPlus, move: ArrowRight, rename: Pencil, trash: Trash2, rmdir: FolderX }
const VERB: Record<DocOp['kind'], string> = { mkdir: 'New folder', move: 'Move', rename: 'Rename', trash: 'To the Trash', rmdir: 'Remove empty folder' }
const STATE: Record<DocOp['status'], string> = { proposed: 'Waiting for you', approved: 'Approved', skipped: 'Left out', done: 'Done', failed: 'Not done', undone: 'Put back' }
const rel = (p: string | null, root: string) => (p ? (p.startsWith(root) ? p.slice(root.length + 1) || base(root) : p) : '')

export function PlanView({ id, close }: { id: number; close: () => void }) {
  const [b, reload] = useFiles<DocBatch>(() => call('documents.batch', id), [id])
  const [off, setOff] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // In a suggested tidy-up, steps JARVIS is unsure about, and anything for the Trash, start unticked.
  // When you chose the files yourself, they start ticked.
  useEffect(() => { if (b && b.ops.some((o) => !o.needsApproval)) setOff(b.ops.filter((o) => o.needsApproval && o.status === 'proposed').map((o) => o.id)) }, [b?.id, b === null]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return <Empty>Loading the plan…</Empty>
  const root = b.scope[0] ?? ''
  const open = b.ops.filter((o) => o.status === 'proposed')
  const yes = open.filter((o) => !off.includes(o.id))
  // A folder is only made when something goes into it.
  const needed = yes.filter((o) => o.kind !== 'mkdir' || yes.some((x) => x.kind !== 'mkdir' && x.to?.startsWith(`${o.to}/`)))
  const act = needed.filter((o) => o.kind !== 'mkdir')
  const trash = act.filter((o) => o.kind === 'trash').length
  const approve = async () => {
    if (!window.confirm(`Go ahead with ${act.length} change${act.length === 1 ? '' : 's'}?${trash ? ` ${trash} file${trash === 1 ? ' goes' : 's go'} to the Trash, where you can still get ${trash === 1 ? 'it' : 'them'} back.` : ''}`)) return
    setBusy(true)
    await run(call('documents.execute', b.id, { delegated: false, approve: needed.map((o) => o.id) }), (r) => { const f = r.ops.filter((o) => o.status === 'failed').length; return f ? `${f} step${f === 1 ? ' was' : 's were'} not done. The reasons are listed.` : 'Done.' })
    setBusy(false)
    reload()
    void run(call('fi.index'))
  }
  const undoable = b.ops.some((o) => o.status === 'done') && !b.undoneAt
  return (
    <Panel title={b.instruction || 'Plan'} right={<button className="hover:text-ink" onClick={close} data-testid="fi-plan-close">Back</button>} testid="fi-plan">
      <p className="text-[12.5px] text-muted">{open.length ? 'Nothing has changed yet. Only ticked steps run.' : b.undoneAt ? 'This was undone.' : 'This plan has run.'}</p>
      {!b.ops.length && <Empty>Everything is already tidy here.</Empty>}
      <div className="mt-1 max-h-[52vh] overflow-y-auto scroll-thin">
        {b.ops.map((o) => {
          const I = ICON[o.kind]
          return (
            <div key={o.id} className="flex items-start gap-2 border-t border-white/5 py-1.5 text-[12.5px]" data-testid="fi-op">
              {o.status === 'proposed' ? <input type="checkbox" className="mt-0.5 accent-[rgb(var(--accent-rgb))]" checked={!off.includes(o.id)} onChange={(e) => setOff((l) => (e.target.checked ? l.filter((x) => x !== o.id) : [...l, o.id]))} aria-label={`${VERB[o.kind]} ${base(o.from ?? o.to ?? '')}`} /> : <span className="w-3" />}
              <I size={13} className={`mt-0.5 shrink-0 ${o.kind === 'trash' ? 'text-[#ef7d3c]' : 'text-accent'}`} />
              <div className="min-w-0 flex-1"><p className="break-words text-ink"><span className="text-muted">{VERB[o.kind]}: </span>{rel(o.from ?? o.to, root)}{o.from && o.to ? <> <ArrowRight size={11} className="inline text-muted" /> {rel(o.to, root)}</> : null}</p><p className="text-muted">{o.reason}{off.includes(o.id) && o.approval ? ` (left out: ${o.approval})` : ''}{o.keep ? `. Keeping ${rel(o.keep, root)}` : ''}{o.error ? `. ${o.error}` : ''}</p></div>
              <span className={`shrink-0 text-[11.5px] ${o.status === 'failed' ? 'text-[#ef7d3c]' : 'text-muted'}`}>{STATE[o.status]}</span>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {open.length > 0 && <button className="hud-btn primary text-[12px]" disabled={busy || !act.length} onClick={() => void approve()} data-testid="fi-approve">Approve {act.length} change{act.length === 1 ? '' : 's'}</button>}
        {b.status === 'planned' && <button className="hud-btn text-[12px]" onClick={() => void run(call('documents.discard', b.id), () => 'Plan thrown away. Nothing changed.').then(close)}>Throw the plan away</button>}
        {undoable && <button className="hud-btn flex items-center gap-1 text-[12px]" onClick={() => void run(call('documents.undo', b.id), (r) => `${r.restored} put back.${r.problems.length ? ` ${r.problems[0]}` : ''}`).then(() => (reload(), void run(call('fi.index'))))} data-testid="fi-undo"><Undo2 size={12} />Undo</button>}
      </div>
    </Panel>
  )
}
