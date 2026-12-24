// Organization Centre: suggestions and previews. Uses Document Centre's engine, so its history and undo are shared.
import { useState } from 'react'
import { Loader2, Wand2 } from 'lucide-react'
import type { DocBatch } from '@shared/documents'
import { bytes } from '@shared/fileintel'
import { Empty, Panel, when } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import type { Go } from './FileCentre'
import { PlanView } from './Plan'
import { base, FileLine, run, useFiles } from './ui'

const DONE: Record<DocBatch['status'], string> = { planned: 'Waiting for you', running: 'Running', done: 'Done', partial: 'Partly done', failed: 'Not done', undone: 'Undone', discarded: 'Thrown away' }

export function Organize({ go }: { go: Go }) {
  const [plan, setPlan] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [names, setNames] = useState<Record<number, string>>({})
  const [folders] = useFiles(() => call('fi.folders'))
  const [finds] = useFiles(() => call('documents.findings'))
  const [old] = useFiles(() => call('fi.unneeded'))
  const [sets] = useFiles(() => call('fi.clusters'))
  const [batches] = useFiles(() => call('documents.batches'))
  const [settings] = useFiles(() => call('fi.settings'))
  const make = async (key: string, p: Promise<DocBatch | null>) => {
    setBusy(key)
    const b = await run(p)
    setBusy(null)
    if (b) setPlan(b.id)
  }
  if (plan) return <PlanView id={plan} close={() => setPlan(null)} />
  const org = folders?.filter((f) => f.organize && f.exists) ?? []
  return (
    <div className="space-y-3">
      {settings?.readOnly && <p className="text-[12.5px] text-[#e0a83a]">Read-only mode is on. You can look at suggestions, but nothing can be moved.</p>}
      <Panel title="Tidy a folder" testid="fi-tidy">
        <p className="text-[12.5px] text-muted">JARVIS suggests folders, better names and a place for loose files. You see every step first.</p>
        {org.map((f) => (
          <div key={f.path} className="flex items-center gap-2 border-t border-white/5 py-1.5"><span className="min-w-0 flex-1 truncate text-[13px] text-ink" title={f.path}>{base(f.path)}</span><button className="hud-btn flex items-center gap-1 !py-0.5 text-[12px]" disabled={!!busy} onClick={() => void make(f.path, call('fi.planOrganize', f.path))} data-testid="fi-plan-folder">{busy === f.path ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}Suggest a plan</button></div>
        ))}
        {!org.length && <Empty>JARVIS may not organize any folder yet. <button className="text-accent hover:underline" onClick={() => go.page('settings')}>Turn on “May organize” for a folder</button>.</Empty>}
      </Panel>
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <Panel title="What could be better" right={org.length ? <button className="hover:text-ink" onClick={() => void run(call('documents.monitor'), (r) => (r.length ? null : 'Everything looks tidy.'))}>Look now</button> : null} testid="fi-findings">
          {finds?.length ? finds.map((x) => <div key={x.id} className="border-t border-white/5 py-1.5"><p className="text-[13px] text-ink">{x.title}</p><p className="text-[12px] text-muted">{x.detail} ({base(x.root)})</p><div className="mt-1 flex gap-1.5"><button className="hud-btn !py-0 text-[12px]" disabled={!!busy} onClick={() => void make(`f${x.id}`, call('fi.planFinding', x.id))}>Preview a fix</button><button className="hud-btn !py-0 text-[12px]" onClick={() => void run(call('documents.resolve', x.id, 'reject'))}>Not now</button></div></div>) : <Empty>Nothing to suggest.</Empty>}
        </Panel>
        <Panel title="Files you may not need" right={old?.length ? bytes(old.reduce((t, x) => t + x.file.size, 0)) : null} testid="fi-unneeded">
          <div className="max-h-[320px] overflow-y-auto scroll-thin">{old?.length ? old.map((x) => <FileLine key={x.file.id} f={x.file} onOpen={() => go.doc(x.file.id)} checked={picked.includes(x.file.id)} onCheck={(v) => setPicked((l) => (v ? [...l, x.file.id] : l.filter((y) => y !== x.file.id)))}><p className="text-[12px] text-accent/90">{x.why}</p></FileLine>) : <Empty>Nothing stands out.</Empty>}</div>
          {!!old?.length && <button className="hud-btn mt-2 !py-0.5 text-[12px]" disabled={!picked.length || !!busy} onClick={() => void make('old', call('fi.planTrash', picked, null, 'Remove files you chose')).then(() => setPicked([]))}>Preview moving {picked.length} to the Trash</button>}
        </Panel>
        <Panel title="Related documents" testid="fi-clusters">
          {sets?.length ? sets.slice(0, 12).map((s) => { const k = s.ids[0]; return <div key={k} className="border-t border-white/5 py-1.5"><p className="text-[13px] text-ink">{s.files.slice(0, 4).map((f) => f.name).join(', ')}{s.files.length > 4 ? ` and ${s.files.length - 4} more` : ''}</p><p className="text-[12px] text-muted">{s.why}{s.scattered ? ' They are in different folders.' : ''}</p><div className="mt-1 flex gap-1.5"><input className="hud-input !w-52 !py-0" value={names[k] ?? s.name} onChange={(e) => setNames({ ...names, [k]: e.target.value })} aria-label="Folder name" /><button className="hud-btn !py-0 text-[12px]" disabled={!!busy} onClick={() => void make(`c${k}`, call('fi.planGroup', s.ids, names[k] ?? s.name))}>Preview grouping</button></div></div> }) : <Empty>No sets of related documents were found.</Empty>}
        </Panel>
        <Panel title="History" right={<button className="hover:text-ink" onClick={() => useStore.setState({ centerView: 'documents', workspace: null, financeOverlay: false })}>Document Centre</button>} testid="fi-history">
          {batches?.length ? batches.slice(0, 15).map((b) => <button key={b.id} className="flex w-full gap-2 border-t border-white/5 py-1 text-left text-[12.5px] hover:bg-white/[0.03]" onClick={() => setPlan(b.id)}><span className="min-w-0 flex-1 truncate text-ink">{b.instruction || base(b.scope[0] ?? '')} <span className="text-muted">{b.ops.length} step{b.ops.length === 1 ? '' : 's'}</span></span><span className="shrink-0 text-muted">{DONE[b.status]} · {when(Date.parse(b.createdAt))}</span></button>) : <Empty>No plans yet.</Empty>}
        </Panel>
      </div>
    </div>
  )
}
