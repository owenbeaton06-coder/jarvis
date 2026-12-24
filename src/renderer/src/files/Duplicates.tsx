// Copies and near-copies. Nothing is removed here without a plan you see and approve.
import { useState } from 'react'
import type { DocBatch } from '@shared/documents'
import { bytes, type DupKind, type FiDup } from '@shared/fileintel'
import { Empty, Panel } from '../anomaly/AnomalyCentre'
import { call } from '../lib/rpc'
import type { Go } from './FileCentre'
import { PlanView } from './Plan'
import { Chip, FileLine, run, useFiles } from './ui'

const KINDS: [DupKind, string][] = [['exact', 'Identical'], ['near', 'Nearly the same text'], ['image', 'Similar pictures'], ['version', 'Versions'], ['name', 'Same name, different contents']]

export function Duplicates({ go }: { go: Go }) {
  const [kind, setKind] = useState<DupKind>('exact')
  const [plan, setPlan] = useState<DocBatch | null>(null)
  const [all] = useFiles(() => call('fi.duplicates'))
  if (plan) return <PlanView id={plan.id} close={() => setPlan(null)} />
  if (!all) return <Empty>Comparing files…</Empty>
  const list = all.filter((g) => g.kind === kind)
  const n = (k: DupKind) => all.filter((g) => g.kind === k).length
  const free = all.filter((g) => g.kind === 'exact').reduce((t, g) => t + g.wasted, 0)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {KINDS.map(([k, l]) => <Chip key={k} on={kind === k} onClick={() => setKind(k)} testid={`fi-dup-${k}`}>{l} {n(k)}</Chip>)}
        <span className="ml-auto text-[12.5px] text-muted">{bytes(free)} used by identical copies</span>
      </div>
      {list.slice(0, 60).map((g) => <Group key={g.key} g={g} go={go} onPlan={setPlan} />)}
      {!list.length && <Empty>None found.</Empty>}
      {list.length > 60 && <p className="text-[12.5px] text-muted">The 60 largest of {list.length} groups are shown.</p>}
    </div>
  )
}

function Group({ g, go, onPlan }: { g: FiDup; go: Go; onPlan: (b: DocBatch | null) => void }) {
  const [keep, setKeep] = useState(g.keep)
  const [drop, setDrop] = useState<number[]>(g.kind === 'exact' ? g.files.filter((f) => f.id !== g.keep).map((f) => f.id) : [])
  const chosen = drop.filter((d) => d !== keep)
  return (
    <Panel title={`${g.files.length} files`} right={g.kind === 'exact' ? `${bytes(g.wasted)} could be freed` : bytes(g.files.reduce((t, f) => t + f.size, 0))} testid="fi-dup-group">
      <p className="text-[12.5px] text-muted">{g.note}</p>
      {g.files.map((f) => (
        <FileLine key={f.id} f={f} onOpen={() => go.doc(f.id)} checked={chosen.includes(f.id)} onCheck={f.id === keep ? undefined : (v) => setDrop((d) => (v ? [...d, f.id] : d.filter((x) => x !== f.id)))}
          right={<label className="mt-0.5 flex shrink-0 items-center gap-1 text-[12px] text-muted"><input type="radio" name={g.key} checked={keep === f.id} onChange={() => (setKeep(f.id), g.kind === 'exact' && setDrop(g.files.filter((x) => x.id !== f.id).map((x) => x.id)))} />Keep</label>} />
      ))}
      <div className="mt-2 flex gap-1.5">
        <button className="hud-btn !py-0.5 text-[12px]" disabled={!chosen.length} onClick={async () => onPlan(await run(call('fi.planTrash', chosen, keep, g.kind === 'exact' ? 'Remove identical copies' : 'Remove files you chose')))} data-testid="fi-dup-plan">Preview moving {chosen.length} to the Trash</button>
        <button className="hud-btn !py-0.5 text-[12px]" onClick={() => void run(call('fi.dismissDup', g.key), () => 'Kept. This group will not be shown again.')}>Keep them all</button>
      </div>
    </Panel>
  )
}
