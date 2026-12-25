// Scenario lab: every saved simulation, organised into projects, with notes, copies, comparison, exports, the
// full run history, and JARVIS's own suggestions of what to test next.
import { useEffect, useState } from 'react'
import { Copy, FolderPlus, GitCompare, Lightbulb, Pencil, Trash2 } from 'lucide-react'
import type { CountryMeta, ScenarioSpec } from '@shared/wsim/core'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Section } from './parts'
import { Compare, ExportButtons } from './Results'

type Row = { id: number; name: string; summary: string; notes: string; createdAt: string; kind: string; projectId: number | null; description: string; modelVersion: string }
const KIND: Record<string, string> = { scenario: 'Scenario', future: 'Future', history: 'Alternative history', world: 'Fictional world' }
export function Lab({ countries, open, edit, runSpec, cmp, setCmp }: { countries: CountryMeta[]; open: (id: number) => void; edit: (s: ScenarioSpec) => void; runSpec: (s: ScenarioSpec) => void; cmp: number[]; setCmp: (f: (c: number[]) => number[]) => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [projects, setProjects] = useState<{ id: number; name: string; description: string; n: number }[]>([])
  const [runs, setRuns] = useState<{ id: number; scenarioId: number | null; kind: string; name: string; seed: number; modelVersion: string; summary: string; ranAt: string }[]>([])
  const [ideas, setIdeas] = useState<{ title: string; why: string; spec?: ScenarioSpec }[]>([])
  const [tab, setTab] = useState<'saved' | 'compare' | 'history' | 'ideas'>(cmp.length >= 2 ? 'compare' : 'saved')
  const [proj, setProj] = useState<number | 'all' | 'none'>('all')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<number | null>(null)
  const [np, setNp] = useState('')
  const load = () => {
    void call('wsim.list').then(setRows, () => undefined)
    void call('wlab.projects').then(setProjects, () => undefined)
    void call('wlab.runs').then(setRuns, () => undefined)
  }
  useEffect(() => {
    load()
    void call('wlab.suggest').then(setIdeas, () => undefined)
  }, [])
  const act = async (f: () => Promise<unknown>) => { try { await f() } catch (e) { toast(errText(e), 'error') } load() }
  const s = rows.find((r) => r.id === sel)
  const shown = rows.filter((r) => (proj === 'all' || (proj === 'none' ? !r.projectId : r.projectId === proj)) && (!q || `${r.name} ${r.summary} ${r.notes} ${r.description}`.toLowerCase().includes(q.toLowerCase())))
  const P = projects.find((p) => p.id === proj)
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto text-[12px] lg:grid-cols-[230px_minmax(0,1fr)_320px] lg:overflow-hidden" data-testid="wsim-page-lab">
      <div className="min-h-0 space-y-2 border-white/10 p-3 scroll-thin lg:overflow-y-auto lg:border-r">
        <div className="font-display text-[15px] text-ink">Scenario lab</div>
        {([['all', `Everything (${rows.length})`], ['none', `Unfiled (${rows.filter((r) => !r.projectId).length})`], ...projects.map((p) => [p.id, `${p.name} (${p.n})`])] as [number | 'all' | 'none', string][]).map(([k, l]) => <button key={k} onClick={() => (setProj(k), setTab('saved'))} className={`block w-full truncate rounded px-1.5 py-1 text-left ${proj === k ? 'bg-accent/15 text-ink' : 'text-muted hover:bg-white/5'}`}>{l}</button>)}
        <div className="flex gap-1">
          <input value={np} onChange={(e) => setNp(e.target.value)} placeholder="New project" className="hud-input w-full min-w-0 !py-0.5 text-[12px]" data-testid="wsim-project-name" />
          <button className="hud-btn !px-1.5 !py-0" disabled={!np.trim()} aria-label="Create project" data-testid="wsim-project-add" onClick={() => void act(async () => { setProj(await call('wlab.saveProject', np)); setNp('') })}><FolderPlus size={13} /></button>
        </div>
        {P && <><textarea key={P.id} defaultValue={P.description} placeholder="What is this project about?" className="hud-input w-full min-w-0 text-[11.5px]" rows={3} onBlur={(e) => e.target.value !== P.description && void act(() => call('wlab.saveProject', P.name, e.target.value, P.id))} /><button className="text-[11px] text-faint hover:text-crimson" onClick={() => window.confirm(`Delete the project “${P.name}”? Its scenarios are kept.`) && void act(async () => { await call('wlab.deleteProject', P.id); setProj('all') })}>Delete project (keeps its scenarios)</button></>}
      </div>
      <div className="flex min-h-0 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1.5">
          <div className="seg">{([['saved', 'Saved'], ['compare', `Compare (${cmp.length})`], ['ideas', 'JARVIS suggests'], ['history', 'Run history']] as [typeof tab, string][]).map(([k, l]) => <button key={k} data-active={tab === k} onClick={() => setTab(k)} data-testid={`wsim-lab-${k}`}>{l}</button>)}</div>
          {tab === 'saved' && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="hud-input ml-auto !w-44 !py-0.5 text-[12px]" />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin">
          {tab === 'saved' && (shown.length ? shown.slice(0, 300).map((r) => (
            <div key={r.id} className={`flex items-start gap-2 border-t border-white/5 py-1.5 ${sel === r.id ? 'bg-white/5' : ''}`} data-testid="wsim-lab-row">
              {r.kind === 'scenario' || r.kind === 'world' ? <input type="checkbox" className="mt-1" checked={cmp.includes(r.id)} onChange={(e) => setCmp((c) => (e.target.checked ? [...c, r.id].slice(-6) : c.filter((x) => x !== r.id)))} aria-label={`Compare ${r.name}`} /> : <span className="w-[13px]" />}
              <button className="min-w-0 flex-1 text-left" onClick={() => setSel(r.id)} onDoubleClick={() => open(r.id)}>
                <span className="text-ink">{r.name}</span> <span className="ml-1 rounded-sm border border-white/15 px-1 text-[10px] text-muted">{KIND[r.kind] ?? r.kind}</span>
                <span className="line-clamp-2 text-[11px] text-muted">{r.summary}</span>
              </button>
              <button className="hud-btn !px-1.5 !py-0 text-[11px]" onClick={() => open(r.id)} data-testid="wsim-lab-open">Open</button>
            </div>
          )) : <p className="text-muted">Nothing here yet. Every simulation you run is saved in this list.</p>)}
          {tab === 'saved' && shown.length > 300 && <p className="mt-2 text-faint">Showing the newest 300 of {shown.length}. Search to find older ones.</p>}
          {tab === 'compare' && (cmp.length >= 2 ? <Compare ids={cmp} countries={countries} /> : <p className="flex items-center gap-1 text-muted"><GitCompare size={13} /> Tick two to six scenarios under “Saved”.</p>)}
          {tab === 'ideas' && (ideas.length ? ideas.map((x) => <div key={x.title} className="mb-2 rounded border border-white/10 p-2" data-testid="wsim-idea"><div className="flex items-start gap-1.5 text-ink"><Lightbulb size={13} className="mt-0.5 shrink-0 text-amber" />{x.title}</div><p className="mb-1 text-muted">{x.why}</p>{x.spec && <button className="hud-btn primary !py-0.5 text-[11px]" onClick={() => runSpec(x.spec!)}>Run it</button>}</div>) : <p className="text-muted">Suggestions come from the downloaded data. Press “Refresh data” first.</p>)}
          {tab === 'history' && (runs.length ? <table className="w-full min-w-[560px]"><thead className="text-left text-[10px] text-faint uppercase"><tr><th>When</th><th>Simulation</th><th>Model</th><th>Seed</th><th /></tr></thead><tbody>{runs.map((r) => <tr key={r.id} className="border-t border-white/5 align-top"><td className="pr-2 whitespace-nowrap text-faint">{new Date(r.ranAt).toLocaleString()}</td><td className="text-ink/90">{r.name}<div className="line-clamp-1 text-[11px] text-muted">{r.summary}</div></td><td className="text-muted">{r.modelVersion}</td><td className="text-muted">{r.seed}</td><td>{r.scenarioId && rows.some((x) => x.id === r.scenarioId) && <button className="text-accent" onClick={() => open(r.scenarioId!)}>Open</button>}</td></tr>)}</tbody></table> : <p className="text-muted">No runs yet.</p>)}
        </div>
      </div>
      <div className="min-h-0 space-y-2 border-white/10 p-3 scroll-thin lg:overflow-y-auto lg:border-l">
        {!s ? <p className="text-muted">Choose a simulation to rename it, add notes, file it in a project, copy or export it.</p> : (
          <div key={s.id} className="space-y-2" data-testid="wsim-lab-detail">
            <input defaultValue={s.name} onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && void act(() => call('wlab.update', s.id, { name: e.target.value }))} className="hud-input w-full min-w-0 !py-1 text-[12.5px]" aria-label="Name" />
            <textarea defaultValue={s.description} placeholder="Description" rows={2} onBlur={(e) => e.target.value !== s.description && void act(() => call('wlab.update', s.id, { description: e.target.value }))} className="hud-input w-full min-w-0 text-[12px]" data-testid="wsim-lab-description" />
            <textarea defaultValue={s.notes} placeholder="Notes" rows={4} onBlur={(e) => e.target.value !== s.notes && void act(() => call('wlab.update', s.id, { notes: e.target.value }))} className="hud-input w-full min-w-0 text-[12px]" data-testid="wsim-lab-notes" />
            <label className="block text-muted">Project<select value={s.projectId ?? ''} onChange={(e) => void act(() => call('wlab.update', s.id, { projectId: e.target.value ? Number(e.target.value) : null }))} className="hud-input !py-0.5 text-[12px]" data-testid="wsim-lab-project"><option value="">Unfiled</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <div className="flex flex-wrap gap-1">
              <button className="hud-btn primary !py-0.5 text-[11px]" onClick={() => open(s.id)}>Open result</button>
              {s.kind === 'scenario' && <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void call('wsim.get', s.id).then((g) => edit(g.spec))}><Pencil size={11} className="mr-0.5 inline" />Change and re-run</button>}
              <button className="hud-btn !py-0.5 text-[11px]" onClick={() => void act(() => call('wlab.duplicate', s.id))} data-testid="wsim-lab-duplicate"><Copy size={11} className="mr-0.5 inline" />Duplicate</button>
              <button className="hud-btn !py-0.5 text-[11px]" onClick={() => window.confirm(`Delete “${s.name}”?`) && void act(async () => { await call('wsim.delete', s.id); setCmp((c) => c.filter((x) => x !== s.id)); setSel(null) })}><Trash2 size={11} className="mr-0.5 inline" />Delete</button>
            </div>
            <ExportButtons id={s.id} />
            <Section title="Record"><div className="text-muted">Created {new Date(s.createdAt).toLocaleString()} with model version {s.modelVersion}. Inputs, seed and assumptions are stored with it, so the result can be reproduced.</div></Section>
          </div>
        )}
      </div>
    </div>
  )
}
