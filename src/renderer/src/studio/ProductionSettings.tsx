// Video Creation Centre → Production Settings: this project's format and default providers, global
// providers and spending limits, versions, approval history, remembered creative preferences, and
// project management (duplicate, archive, trash, restore, delete).
import { useEffect, useState } from 'react'
import { Archive, BrainCircuit, Copy, History, RotateCcw, Trash2 } from 'lucide-react'
import { ASPECTS, CATEGORIES, CATEGORY_LABEL, DEFAULT_STUDIO_SETTINGS, RESOLUTIONS, STAGES, type Approval, type Aspect, type ProjectSummary, type ProjectVersion, type Resolution, type VideoCategory } from '@shared/studio'
import { call } from '../lib/rpc'
import { openSettings, updateSettings, useStore } from '../state/store'
import type { ProjectState } from './useProject'
import { act, Field, input, modelsFor, Panel, ProviderSelect, useProviders } from './ui'
import type { Section } from './Studio'

export function ProductionSettings({ ps, approvals, onClosed, onOpen }: { ps: ProjectState; approvals: Approval[]; onClosed: () => void; onOpen: (id: number, s?: Section) => void }) {
  const p = ps.project
  const settings = useStore((s) => s.settings)
  const studio = { ...DEFAULT_STUDIO_SETTINGS, ...settings?.studio }
  const { list, spend, refresh } = useProviders()
  const [versions, setVersions] = useState<ProjectVersion[]>([])
  const [other, setOther] = useState<{ archived: ProjectSummary[]; trash: ProjectSummary[] }>({ archived: [], trash: [] })
  const [pref, setPref] = useState('')
  const loadOther = () => void Promise.all([call('studio.list', { archived: true }), call('studio.list', { trash: true })]).then(([archived, trash]) => setOther({ archived, trash }), () => undefined)
  useEffect(() => {
    if (p) void call('studio.versions', p.id).then(setVersions, () => undefined)
    loadOther()
  }, [p?.id, p?.revision])
  const setGlobal = (patch: Partial<typeof studio>) => void updateSettings({ studio: { ...studio, ...patch } }).then(refresh)

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
      <div className="grid gap-3 xl:grid-cols-2">
        {p && (
          <Panel title="This project">
            <div className="grid gap-2 md:grid-cols-2">
              <div className="md:col-span-2">
                <Field label="Name">
                  <input className={input} value={p.name} onChange={(e) => ps.update(() => ({ name: e.target.value }))} />
                </Field>
              </div>
              <div className="md:col-span-2">
                <Field label="Description">
                  <textarea className={`${input} min-h-[50px]`} value={p.description} onChange={(e) => ps.update(() => ({ description: e.target.value }))} />
                </Field>
              </div>
              <Field label="Category">
                <select className={input} value={p.category} onChange={(e) => ps.update(() => ({ category: e.target.value as VideoCategory }))}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Aspect ratio">
                <select className={input} value={p.aspect} onChange={(e) => ps.update(() => ({ aspect: e.target.value as Aspect }))}>
                  {Object.entries(ASPECTS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Resolution">
                <select className={input} value={p.resolution} onChange={(e) => ps.update(() => ({ resolution: e.target.value as Resolution }))}>
                  {Object.keys(RESOLUTIONS).map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label="Frame rate">
                <select className={input} value={p.fps} onChange={(e) => ps.update(() => ({ fps: Number(e.target.value) }))}>
                  {[24, 25, 30, 50, 60].map((f) => (
                    <option key={f} value={f}>
                      {f} fps
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Default video provider">
                <ProviderSelect options={modelsFor(list, ['text-to-video', 'image-to-video'])} value={p.settings.video ?? ''} onChange={(v) => ps.update((x) => ({ settings: { ...x.settings, video: v || null } }))} />
              </Field>
              <Field label="Default image provider">
                <ProviderSelect options={modelsFor(list, ['text-to-image'])} value={p.settings.image ?? ''} onChange={(v) => ps.update((x) => ({ settings: { ...x.settings, image: v || null } }))} />
              </Field>
              <Field label="Default voice provider">
                <ProviderSelect options={modelsFor(list, ['voice'])} value={p.settings.voice} onChange={(v) => ps.update((x) => ({ settings: { ...x.settings, voice: v } }))} />
              </Field>
              <div className="md:col-span-2">
                <Field label="Project instructions (override remembered preferences)">
                  <textarea className={`${input} min-h-[50px]`} value={p.settings.notes} placeholder="e.g. no music, captions on every line, keep it under 45 seconds" onChange={(e) => ps.update((x) => ({ settings: { ...x.settings, notes: e.target.value } }))} />
                </Field>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 border-t border-white/6 pt-3">
              <button className="hud-btn flex items-center gap-1.5" onClick={() => void act(call('studio.duplicate', p.id), 'Duplicated.').then((d) => d && onOpen(d.id))}>
                <Copy size={12} /> Duplicate
              </button>
              <button className="hud-btn flex items-center gap-1.5" onClick={() => void act(call('studio.setArchived', p.id, true), 'Project archived.').then(() => (loadOther(), onClosed()))}>
                <Archive size={12} /> Archive project
              </button>
              <button className="hud-btn danger flex items-center gap-1.5" onClick={() => void act(call('studio.trash', p.id), 'Moved to the project Trash.').then(() => (loadOther(), onClosed()))}>
                <Trash2 size={12} /> Move to Trash
              </button>
            </div>
          </Panel>
        )}

        <Panel title="Providers and spending">
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="Monthly studio budget (USD)" hint={spend ? `$${spend.month.toFixed(2)} used this month (estimated from published prices).` : undefined}>
              <input className={input} type="number" min={0} step={5} value={studio.monthlyUsd} onChange={(e) => setGlobal({ monthlyUsd: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
            <div className="text-[12px] text-muted md:pt-5">Every paid generation shows its estimated cost and waits for your confirmation. JARVIS never uses another paid provider as a fallback.</div>
          </div>
          <div className="mt-3 space-y-1.5">
            {list.map((pr) => (
              <div key={pr.id} className="flex items-center gap-2 rounded-[2px] border border-white/6 bg-black/20 px-2 py-1.5 text-[12.5px]">
                <span className={`h-1.5 w-1.5 rounded-full ${pr.configured && pr.enabled ? 'bg-ok' : 'bg-white/20'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-ink/90">{pr.name}</div>
                  <div className="truncate text-[11px] text-faint" title={pr.status}>
                    {pr.status} · {pr.models.map((m) => m.label).join(', ')}
                  </div>
                </div>
                {!pr.local && (
                  <button className="text-[11.5px] text-muted underline decoration-dotted hover:text-accent" onClick={() => openSettings('plugins')}>
                    {pr.configured ? 'Key & test' : 'Add key'}
                  </button>
                )}
                <label className="flex items-center gap-1 text-[11.5px] text-muted">
                  <input type="checkbox" checked={pr.enabled} onChange={(e) => setGlobal({ disabled: e.target.checked ? studio.disabled.filter((x) => x !== pr.id) : [...studio.disabled, pr.id] })} /> On
                </label>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-faint">Not offered because the APIs were shut down: OpenAI Sora (September 2026) and Veo on the Gemini API (October 2026). Veo 3.1 is available through Runway.</p>
        </Panel>

        {p && (
          <Panel title="Version history" right={<button className="text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('studio.snapshot', p.id, 'Saved version'), 'Version saved.').then(() => call('studio.versions', p.id).then(setVersions))}>Save version</button>}>
            {!versions.length && <div className="text-[12px] text-faint">Versions are kept at each approval, every 20 edits, and when you save one.</div>}
            <div className="max-h-60 space-y-1 overflow-y-auto scroll-thin">
              {versions.map((v) => (
                <div key={v.id} className="flex items-center gap-2 text-[12px]">
                  <History size={11} className="text-faint" />
                  <span className="flex-1 text-ink/85">{v.label}</span>
                  <span className="text-faint">{new Date(v.createdAt).toLocaleString()}</span>
                  <button className="text-[11.5px] text-muted hover:text-accent" onClick={() => window.confirm('Restore this version? The current state is saved as a version first.') && void act(call('studio.restoreVersion', p.id, v.id), 'Restored.').then(() => ps.reload())}>
                    Restore
                  </button>
                </div>
              ))}
            </div>
          </Panel>
        )}

        {p && (
          <Panel title="Approval history">
            {!approvals.length && <div className="text-[12px] text-faint">No decisions yet.</div>}
            <div className="max-h-60 space-y-0.5 overflow-y-auto text-[12px] scroll-thin">
              {[...approvals].reverse().map((a) => (
                <div key={a.id} className="text-muted">
                  <span className="text-ink/85">{STAGES.find((s) => s.id === a.stage)?.label}</span> {a.decision}
                  {a.by === 'jarvis' ? ' (note from JARVIS)' : ''} · {new Date(a.at).toLocaleString()} {a.note && `— ${a.note}`}
                </div>
              ))}
            </div>
          </Panel>
        )}

        <Panel title="Creative preferences (JARVIS Memory)">
          <p className="mb-2 text-[12px] text-muted">Tell JARVIS what you like across projects. It uses these when drafting; a project’s own instructions always win. Edit or delete them anytime in Settings → Memory.</p>
          <div className="flex gap-2">
            <input className={input} value={pref} placeholder="e.g. Reels: bold white captions, fast cuts, no stock music" onChange={(e) => setPref(e.target.value)} />
            <button className="hud-btn flex shrink-0 items-center gap-1.5" disabled={pref.trim().length < 3} onClick={() => void act(call('studio.rememberPreference', pref), (m) => m).then(() => setPref(''))}>
              <BrainCircuit size={12} /> Remember
            </button>
          </div>
        </Panel>

        {(other.archived.length > 0 || other.trash.length > 0) && (
          <Panel title="Archived and deleted projects">
            {other.archived.map((x) => (
              <div key={x.id} className="flex items-center gap-2 py-0.5 text-[12.5px]">
                <span className="flex-1 text-ink/85">{x.name}</span>
                <span className="text-[11px] text-faint">archived</span>
                <button className="text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('studio.setArchived', x.id, false), 'Unarchived.').then(() => (loadOther(), onOpen(x.id)))}>
                  Unarchive
                </button>
              </div>
            ))}
            {other.trash.map((x) => (
              <div key={x.id} className="flex items-center gap-2 py-0.5 text-[12.5px]">
                <span className="flex-1 text-ink/85">{x.name}</span>
                <span className="text-[11px] text-faint">in Trash</span>
                <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-accent" onClick={() => void act(call('studio.restore', x.id), 'Restored.').then(loadOther)}>
                  <RotateCcw size={10} /> Restore
                </button>
                <button className="text-[11.5px] text-crimson/80 hover:text-crimson" onClick={() => void act(call('studio.purge', x.id), (ok) => (ok ? 'Project deleted. Its media is still in the Archive.' : null)).then(loadOther)}>
                  Delete…
                </button>
              </div>
            ))}
          </Panel>
        )}
      </div>
    </div>
  )
}
