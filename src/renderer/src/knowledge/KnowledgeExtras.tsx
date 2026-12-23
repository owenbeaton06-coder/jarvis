// Knowledge Graph 2.1 panels for the Knowledge Universe: Analytics, Time travel, Integrity, Add (create
// your own entities) and Curate (edit, tag, merge, retire a node). Live data from the graph.
import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { KAnalytics, KAsOf, KChange, KIntegrity, KNode, KNodeDetail } from '@shared/knowledge'
import { NODE_TYPES, relLabel, TRUST_LABEL } from '@shared/knowledge'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { typeColor } from './knowledgeScene'

const H = ({ children }: { children: React.ReactNode }) => <div className="mt-2 mb-1 font-display text-[9px] tracking-[0.18em] text-accent uppercase">{children}</div>
const day = (iso: string) => iso.slice(0, 10)

export function Analytics({ onPick }: { onPick: (id: number) => void }) {
  const [a, setA] = useState<KAnalytics | null>(null)
  useEffect(() => {
    void call('kg.analytics').then(setA, (e) => toast(errText(e), 'error'))
  }, [])
  if (!a) return <p className="text-muted">Counting…</p>
  const maxT = Math.max(...a.byType.map((t) => t.n), 1)
  return (
    <div className="text-[11px]" data-testid="kg-analytics">
      <div className="grid grid-cols-3 gap-1.5">
        {[
          ['Nodes', a.nodes],
          ['Relationships', a.edges],
          ['AI-inferred', `${Math.round(a.inferredShare * 100)}%`]
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-sm border border-white/8 px-1.5 py-1">
            <div className="font-display text-[15px] text-ink">{v}</div>
            <div className="text-[9px] tracking-wider text-faint uppercase">{k}</div>
          </div>
        ))}
      </div>
      <H>Growth (last 26 weeks)</H>
      <LineChart title="Knowledge over time" height={120} series={[{ id: 'n', label: 'Nodes', color: SERIES[0], points: a.growth.map((g) => ({ x: Date.parse(g.week), y: g.nodes })) }, { id: 'e', label: 'Links', color: SERIES[1], points: a.growth.map((g) => ({ x: Date.parse(g.week), y: g.edges })) }]} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => String(Math.round(y))} />
      <H>What the graph holds</H>
      {a.byType.map((t) => (
        <div key={t.type} className="flex items-center gap-1.5 py-[1px]">
          <span className="w-20 truncate text-muted">{t.type}</span>
          <span className="h-2 rounded-sm" style={{ width: `${(t.n / maxT) * 140}px`, background: typeColor(t.type) }} />
          <span className="text-faint">{t.n}</span>
        </div>
      ))}
      <H>Most connected</H>
      {a.topConnected.map((n) => (
        <button key={n.id} onClick={() => onPick(n.id)} className="flex w-full items-center gap-1.5 py-[1px] text-left hover:text-ink">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: typeColor(n.type) }} />
          <span className="truncate text-ink/90">{n.name}</span>
          <span className="ml-auto text-faint">{n.degree}</span>
        </button>
      ))}
      <H>Relationship types</H>
      <div className="flex flex-wrap gap-1">
        {a.byRelation.map((r) => (
          <span key={r.type} className="rounded-sm border border-white/8 px-1 text-faint">
            {relLabel(r.type)} {r.n}
          </span>
        ))}
      </div>
      <H>Where knowledge comes from</H>
      <div className="flex flex-wrap gap-1">
        {a.bySource.map((r) => (
          <span key={r.source} className="rounded-sm border border-white/8 px-1 text-faint">
            {r.source} {r.n}
          </span>
        ))}
      </div>
      <H>Recently added</H>
      {a.recentNodes.map((n) => (
        <button key={n.id} onClick={() => onPick(n.id)} className="block w-full truncate py-[1px] text-left text-muted hover:text-ink">
          <span className="text-faint">{day(n.at)}</span> {n.name} <span className="text-faint">({n.type})</span>
        </button>
      ))}
      <H>Newest connections</H>
      {a.recentEdges.map((e) => (
        <button key={e.id} onClick={() => onPick(e.src)} className="block w-full truncate py-[1px] text-left text-muted hover:text-ink" title={e.explicit ? 'From your records' : 'AI inference'}>
          {e.srcName} <span className="text-accent">{relLabel(e.type)}</span> {e.dstName} {!e.explicit && <span className="text-faint">· inferred</span>}
        </button>
      ))}
    </div>
  )
}

const PRESETS = [
  ['1 week ago', 7],
  ['1 month ago', 30],
  ['3 months ago', 90],
  ['6 months ago', 182]
] as const

export function TimeTravel({ selected, onPick }: { selected: number | null; onPick: (id: number) => void }) {
  const [date, setDate] = useState(() => new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10))
  const [asOf, setAsOf] = useState<KAsOf | null>(null)
  const [changes, setChanges] = useState<KChange[] | null>(null)
  const [scope, setScope] = useState<'node' | 'all'>(selected ? 'node' : 'all')
  useEffect(() => setScope(selected ? 'node' : 'all'), [selected])
  useEffect(() => {
    const iso = new Date(`${date}T23:59:59`).toISOString()
    if (scope === 'node' && selected) {
      void call('kg.asOf', selected, iso).then(setAsOf, (e) => toast(errText(e), 'error'))
      void call('kg.changes', iso, selected).then(setChanges, () => setChanges([]))
    } else {
      setAsOf(null)
      void call('kg.changes', iso).then(setChanges, () => setChanges([]))
    }
  }, [date, scope, selected])
  const counts = useMemo(() => {
    const c = { create: 0, update: 0, expire: 0, merge: 0 }
    for (const x of changes ?? []) if (x.action in c) c[x.action as keyof typeof c]++
    return c
  }, [changes])
  return (
    <div className="text-[11px]" data-testid="kg-travel">
      <div className="flex flex-wrap items-center gap-1">
        <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} className="hud-input !h-7 !w-36 !py-0 text-[11px]" data-testid="kg-travel-date" />
        {PRESETS.map(([l, d]) => (
          <button key={l} className="rounded-sm border border-white/8 px-1 text-faint hover:text-ink" onClick={() => setDate(new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10))}>
            {l}
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-2 text-muted">
        <label className="flex items-center gap-1">
          <input type="radio" checked={scope === 'node'} disabled={!selected} onChange={() => setScope('node')} /> Selected node
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Everything
        </label>
      </div>
      {scope === 'node' && asOf && (
        <div className="mt-2 rounded-sm border border-white/8 p-2" data-testid="kg-asof">
          <H>What JARVIS knew on {date}</H>
          {!asOf.existed ? (
            <p className="text-muted">Nothing yet — JARVIS learned about this later.</p>
          ) : (
            <>
              <div className="text-ink">
                {asOf.node.name} <span className="text-faint">({asOf.node.type}, {TRUST_LABEL[asOf.node.trust]})</span>
              </div>
              {asOf.node.description && <div className="mt-0.5 whitespace-pre-wrap text-muted">{asOf.node.description.slice(0, 600)}</div>}
              <div className="mt-1 text-faint">Connected to {asOf.relationships.length} thing(s) then:</div>
              {asOf.relationships.slice(0, 30).map((r, i) => (
                <button key={i} onClick={() => onPick(r.otherId)} className="block w-full truncate text-left text-muted hover:text-ink">
                  {r.direction === 'out' ? '→' : '←'} <span className="text-accent">{relLabel(r.type)}</span> {r.other}
                </button>
              ))}
            </>
          )}
        </div>
      )}
      <H>
        Changed since {date}: {counts.create} added · {counts.update} updated · {counts.expire} ended · {counts.merge} merged
      </H>
      {changes === null ? (
        <Loader2 size={12} className="animate-spin" />
      ) : (
        changes.slice(0, 150).map((c, i) => (
          <button key={i} onClick={() => c.nodeIds[0] && onPick(c.nodeIds[0])} className="block w-full truncate py-[1px] text-left text-muted hover:text-ink" title={c.summary}>
            <span className="text-faint">{day(c.at)}</span> {c.summary}
            {c.actor === 'user' ? <span className="text-faint"> · you</span> : null}
          </button>
        ))
      )}
    </div>
  )
}

export function Integrity({ onChanged }: { onChanged: () => void }) {
  const [r, setR] = useState<KIntegrity | null>(null)
  const [sync, setSync] = useState<string | null>(null)
  const run = (fix: boolean) => void call('kg.integrity', fix).then((x) => (setR(x), fix && (toast(`Repaired ${x.fixed} item(s).`), onChanged())), (e) => toast(errText(e), 'error'))
  useEffect(() => run(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="text-[11px]" data-testid="kg-integrity">
      <div className="flex flex-wrap gap-1">
        <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => run(false)}>
          Check again
        </button>
        {r?.issues.some((i) => i.kind === 'dangling-relationships' || i.kind === 'relationships-without-evidence') && (
          <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => window.confirm('End relationships that point at nodes which are no longer current, or have no supporting source? They stay in history.') && run(true)} data-testid="kg-repair">
            Repair…
          </button>
        )}
        <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => void call('kg.syncNow').then((x) => setSync(`Synced ${x.sources} records in ${x.ms} ms: ${x.changed} changed, ${x.expired} ended.`), (e) => toast(errText(e), 'error'))} title="Bring memories, contacts, tasks, notes and projects in now (it also happens within ~15 s of any change)">
          Sync records now
        </button>
      </div>
      {sync && <p className="mt-1 text-muted">{sync}</p>}
      {!r ? (
        <p className="mt-2 text-muted">Checking…</p>
      ) : r.issues.length ? (
        r.issues.map((i) => (
          <div key={i.kind} className="mt-2 rounded-sm border border-white/8 p-1.5">
            <div className="text-ink">
              {i.kind.replace(/-/g, ' ')} <span className="text-amber">{i.count}</span>
            </div>
            <div className="text-muted">{i.detail}</div>
            {i.sample.length > 0 && <div className="text-faint">e.g. {i.sample.join(' · ')}</div>}
          </div>
        ))
      ) : (
        <p className="mt-2 text-ok">No integrity problems found.</p>
      )}
      {r && <p className="mt-2 text-faint">Checked {new Date(r.checkedAt).toLocaleString()}. Every change to the graph is recorded in an append-only history (the source of time travel and undo).</p>}
    </div>
  )
}

export function CreateNode({ onCreated }: { onCreated: (id: number) => void }) {
  const [type, setType] = useState('person')
  const [custom, setCustom] = useState('')
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [tags, setTags] = useState('')
  const create = async () => {
    try {
      const n = await call('kg.create', { type: type === 'custom…' ? custom : type, name, description: desc, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) })
      toast(`Added “${n.name}”.`)
      setName('')
      setDesc('')
      setTags('')
      onCreated(n.id)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  return (
    <div className="flex flex-col gap-1.5 text-[11px]" data-testid="kg-create">
      <p className="text-muted">Add something JARVIS should know about. It is stored as confirmed by you; link it to other things from its panel.</p>
      <select value={type} onChange={(e) => setType(e.target.value)} className="hud-input !h-7 !py-0 text-[11px]">
        {[...NODE_TYPES.filter((t) => !['memory', 'conversation', 'note', 'video'].includes(t)), 'custom…'].map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
      {type === 'custom…' && <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Your type (e.g. recipe, car)" className="hud-input !h-7 !py-0 text-[11px]" />}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className="hud-input !h-7 !py-0 text-[11px]" data-testid="kg-create-name" />
      <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} placeholder="Description (optional)" className="hud-input text-[11px]" />
      <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, comma-separated" className="hud-input !h-7 !py-0 text-[11px]" />
      <button className="hud-btn primary" disabled={name.trim().length < 2} onClick={() => void create()} data-testid="kg-create-go">
        Add to the graph
      </button>
    </div>
  )
}

/** Edit / tag / merge / retire, in the node panel. */
export function Curate({ d, onPick, onTravel, onDone }: { d: KNodeDetail; onPick: (id: number) => void; onTravel: () => void; onDone: () => void }) {
  const n = d.node
  const [edit, setEdit] = useState(false)
  const [name, setName] = useState(n.name)
  const [desc, setDesc] = useState(n.description)
  const [tags, setTags] = useState(((n.meta.tags as string[] | undefined) ?? []).join(', '))
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<KNode[]>([])
  useEffect(() => {
    setName(n.name)
    setDesc(n.description)
    setTags(((n.meta.tags as string[] | undefined) ?? []).join(', '))
    setEdit(false)
  }, [n.id, n.name, n.description, n.meta.tags])
  useEffect(() => {
    if (q.trim().length < 2) return setHits([])
    const t = setTimeout(() => void call('kg.search', q).then((r) => setHits(r.filter((x) => x.id !== n.id).slice(0, 6)), () => undefined), 200)
    return () => clearTimeout(t)
  }, [q, n.id])
  const go = async (p: Promise<unknown>, msg: string) => {
    try {
      await p
      toast(msg)
      onDone()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const current = !n.validTo && !d.mergedInto
  const tagList = (n.meta.tags as string[] | undefined) ?? []
  return (
    <section className="rounded-sm border border-white/8 p-2" data-testid="kg-curate">
      <div className="mb-1 flex items-center gap-2 font-display text-[9px] tracking-[0.18em] text-accent uppercase">
        Curate
        <button className="ml-auto font-sans text-[10.5px] tracking-normal text-faint normal-case hover:text-ink" onClick={onTravel}>
          Time travel →
        </button>
      </div>
      {tagList.length > 0 && !edit && (
        <div className="mb-1 flex flex-wrap gap-1">
          {tagList.map((t) => (
            <span key={t} className="rounded-sm bg-white/5 px-1 text-[10.5px] text-muted">
              #{t}
            </span>
          ))}
        </div>
      )}
      {current && !edit && (
        <div className="flex flex-wrap gap-1">
          <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => setEdit(true)} data-testid="kg-edit">
            Edit / tag
          </button>
          <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => window.confirm(`Retire “${n.name}”? It stops being current knowledge but stays in history and time travel.`) && void go(call('kg.retire', n.id, 'Retired by you'), 'Retired.')} data-testid="kg-retire">
            Retire…
          </button>
        </div>
      )}
      {edit && (
        <div className="flex flex-col gap-1">
          <input value={name} onChange={(e) => setName(e.target.value)} className="hud-input !h-7 !py-0 text-[11px]" data-testid="kg-edit-name" />
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={4} className="hud-input text-[11px]" />
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, comma-separated" className="hud-input !h-7 !py-0 text-[11px]" data-testid="kg-edit-tags" />
          <div className="flex gap-1">
            <button className="hud-btn primary !py-0.5 text-[10.5px]" onClick={() => void go(call('kg.update', n.id, { name, description: desc, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) }), 'Saved — the previous version is in its history.')} data-testid="kg-edit-save">
              Save
            </button>
            <button className="hud-btn !py-0.5 text-[10.5px]" onClick={() => setEdit(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {current && (
        <div className="mt-1.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Same as… (find a duplicate to merge in)" className="hud-input !h-7 !py-0 text-[11px]" data-testid="kg-merge-search" />
          {hits.map((h) => (
            <div key={h.id} className="flex items-center gap-1 py-[1px] text-[11px]">
              <button className="min-w-0 flex-1 truncate text-left text-muted hover:text-ink" onClick={() => onPick(h.id)}>
                {h.name} <span className="text-faint">({h.type})</span>
              </button>
              <button className="text-[10.5px] text-accent hover:underline" onClick={() => window.confirm(`Merge “${h.name}” into “${n.name}”? Its relationships move here. You can undo this from its history.`) && (setQ(''), setHits([]), void go(call('kg.merge', n.id, h.id), 'Merged (undo from the merged node’s history).'))} data-testid="kg-merge-go">
                Merge in
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
