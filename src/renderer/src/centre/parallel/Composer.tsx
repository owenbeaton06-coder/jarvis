// Several objectives in one go: write them as a list, then say who, how urgent, what waits for what and what must not run together.
import { useEffect, useState } from 'react'
import { Paperclip, Plus, X } from 'lucide-react'
import { groupProblems, MAX_ATTACHMENT, MAX_ITEMS, splitObjectives, type GroupItem } from '@shared/parallel'
import { call } from '../../lib/rpc'
import { toast } from '../../state/store'
import { Box, input } from '../../ops/ui'
import { doIt } from '../../security/ui'

const PRIO: [number, string][] = [[1, 'Urgent'], [2, 'High'], [3, 'Normal'], [4, 'Low'], [5, 'Whenever']]
export const Priority = ({ value, set, label, empty }: { value: number | null; set: (v: number | null) => void; label: string; empty?: string }) => <select className={`${input} !w-auto !py-1`} value={value ?? ''} aria-label={label} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)}>{empty && <option value="">{empty}</option>}{PRIO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
export type Who = { id: string; name: string }[]
export const AgentPick = ({ value, set, agents, label, empty }: { value: string; set: (v: string) => void; agents: Who; label: string; empty?: string }) => <select className={`${input} !w-auto max-w-[220px] !py-1`} value={value} aria-label={label} onChange={(e) => set(e.target.value)}>{empty && <option value="">{empty}</option>}{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
/** What a date field shows for a saved moment, in local time. */
const local = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }
export const Deadline = ({ value, set, label }: { value: string | null | undefined; set: (v: string | null) => void; label: string }) => <input type="datetime-local" className={`${input} !w-auto !py-1`} value={local(value)} aria-label={label} onChange={(e) => set(e.target.value ? new Date(e.target.value).toISOString() : null)} />

export function Composer({ agents, most, started }: { agents: Who; most: number; started: () => void }) {
  const [text, setText] = useState(''), [items, setItems] = useState<GroupItem[]>([]), [breakdown, setBreakdown] = useState(false), [atOnce, setAtOnce] = useState(''), [busy, setBusy] = useState(false)
  // Who and how urgent stay with a line while you go on writing.
  useEffect(() => { setItems((old) => splitObjectives(text).map((x, i) => ({ ...old[i], text: x.text, after: x.after ?? old[i]?.after }))) }, [text])
  const set = (i: number, p: Partial<GroupItem>) => setItems((a) => a.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const bad = items.length ? groupProblems(items) : []
  const attach = async (i: number, f?: File) => {
    if (!f) return
    const t = f.size <= MAX_ATTACHMENT * 2 ? await f.text() : ''
    if (!t.trim() || t.length > MAX_ATTACHMENT || t.includes('\u0000')) return toast(`“${f.name}” must be a text or table file of at most ${MAX_ATTACHMENT / 1000} thousand characters.`, 'error')
    set(i, { attachment: { name: f.name, text: t } })
  }
  const start = async () => {
    setBusy(true)
    // One objective is planned by JARVIS as before; several become one group.
    const one = items.length === 1 && !items[0].agentId && !items[0].attachment
    const ok = await doIt(one ? call('wf.createMission', { objective: items[0].text, priority: items[0].priority ?? 3 }) : call('wf.createGroup', { items, breakdown, maxParallel: atOnce ? Number(atOnce) : null }), one ? 'JARVIS is planning the tasks.' : `${items.length} tasks handed to the agents.`)
    setBusy(false)
    if (ok) { setText(''); started() }
  }
  return (
    <Box title="Give the agents work">
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void start() }}>
        <textarea className={`${input} h-24`} value={text} onChange={(e) => setText(e.target.value)} placeholder={'One result, or several, one per line:\n1. Compare three hosting offers\n2. Add up last month’s table\n3. Write a summary (after 1, 2)'} aria-label="Objectives" data-testid="ic-mission" />
        {items.length > 0 && <ul className="divide-y divide-white/5" data-testid="pl-items">{items.map((x, i) => (
          <li key={i} className="space-y-1.5 py-2">
            <p className="text-[13px] text-ink">{i + 1}. {x.text}</p>
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
              <AgentPick value={x.agentId ?? ''} set={(v) => set(i, { agentId: v || null })} agents={agents} label={`Agent for ${i + 1}`} empty="JARVIS chooses" />
              <Priority value={x.priority ?? null} set={(v) => set(i, { priority: v })} label={`Priority of ${i + 1}`} empty="Normal priority" />
              {items.length > 1 && <label className="flex items-center gap-1.5">Waits for<input className={`${input} !w-20 !py-1`} defaultValue={(x.after ?? []).map((a) => a + 1).join(', ')} key={(x.after ?? []).join()} placeholder="nothing" aria-label={`${i + 1} waits for`} onBlur={(e) => set(i, { after: [...new Set((e.target.value.match(/\d+/g) ?? []).map((n) => Number(n) - 1))] })} /></label>}
              {items.length > 1 && <label className="flex items-center gap-1.5" title="Tasks with the same word here never run at the same time">Never together with<input className={`${input} !w-24 !py-1`} value={x.lock ?? ''} maxLength={40} placeholder="a word" aria-label={`Lock of ${i + 1}`} onChange={(e) => set(i, { lock: e.target.value || null })} /></label>}
              <label className="flex items-center gap-1.5">Until<Deadline value={x.deadline} set={(v) => set(i, { deadline: v })} label={`Deadline of ${i + 1}`} /></label>
              {x.attachment ? <span className="inline-flex items-center gap-1 text-ink"><Paperclip size={12} aria-hidden />{x.attachment.name}<button type="button" aria-label={`Remove ${x.attachment.name}`} onClick={() => set(i, { attachment: null })}><X size={13} /></button></span> : <label className="inline-flex cursor-pointer items-center gap-1 hover:text-ink"><Plus size={13} aria-hidden />Table or text<input type="file" className="sr-only" accept=".csv,.tsv,.json,.txt,.md" onChange={(e) => { void attach(i, e.target.files?.[0]); e.target.value = '' }} /></label>}
            </div>
          </li>))}</ul>}
        {bad.length > 0 && <p className="text-[12.5px] text-amber" role="alert">{bad.join(' ')}</p>}
        <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
          <button className="hud-btn text-[12.5px]" disabled={busy || !items.length || bad.length > 0} data-testid="ic-mission-go">{items.length > 1 ? `Start ${items.length} tasks` : 'Plan and start'}</button>
          {items.length > 1 && <><label className="flex items-center gap-1.5"><input type="checkbox" checked={breakdown} onChange={(e) => setBreakdown(e.target.checked)} data-testid="pl-breakdown" />Split each one into smaller tasks first</label><label className="flex items-center gap-1.5">At most<select className={`${input} !w-auto !py-1`} value={atOnce} onChange={(e) => setAtOnce(e.target.value)} aria-label="Most at once"><option value="">{most}</option>{Array.from({ length: most - 1 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>at once</label></>}
          <span>{items.length >= MAX_ITEMS ? `At most ${MAX_ITEMS}. ` : ''}Anything that sends, spends, deletes or changes settings still asks you first.</span>
        </div>
      </form>
    </Box>
  )
}
