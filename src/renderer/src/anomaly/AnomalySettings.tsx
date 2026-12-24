// Settings: what is monitored, how sensitive it is, your own rules, watched folders, notifications,
// what JARVIS learned from your decisions, how long records are kept, and the permanent audit record.
import { useState } from 'react'
import { FolderPlus, Trash2 } from 'lucide-react'
import { RULE_METRICS, SEVERITIES, type CustomRule } from '@shared/anomaly'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Learning } from './Insight'
import { Empty, Panel, Sev, useLoad, when } from './AnomalyCentre'

/* eslint-disable @typescript-eslint/no-explicit-any */
const NEW: Omit<CustomRule, 'id'> = { name: '', metric: 'cpu', op: '>', threshold: 80, minutes: 10, severity: 'medium', enabled: true }

export function AnomalySettingsView() {
  const [o, load] = useLoad<any>(() => call('anom.overview'), [])
  const [folders, loadF] = useLoad(() => call('anom.folders'), [])
  const [rules, loadR] = useLoad(() => call('anom.rules'), [])
  const [learned, loadL] = useLoad(() => call('anom.learned'), [])
  const [audit, loadA] = useLoad(() => call('anom.audit'), [])
  const [r, setR] = useState(NEW)
  if (!o) return <Empty>Reading…</Empty>
  const s = o.settings
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    try {
      await f()
      if (ok) toast(ok, 'info')
    } catch (e) {
      toast(errText(e), 'error')
    }
    load(); loadF(); loadR(); loadL(); loadA()
  }
  const set = (p: Record<string, unknown>) => void run(() => call('anom.setSettings', p))
  const Toggle = ({ k, label }: { k: string; label: string }) => <label className="flex items-center gap-2 py-0.5 text-[12.5px] text-ink/90"><input type="checkbox" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} />{label}</label>
  const m = RULE_METRICS.find((x) => x.id === r.metric)!
  return (
    <div className="grid gap-3 lg:grid-cols-2" data-testid="anom-settings">
      <Panel title="Monitoring">
        <Toggle k="enabled" label="Watch this Mac in the background" />
        <div className="mt-2 grid gap-x-4 sm:grid-cols-2">{o.coverage.filter((c: any) => c.mode !== 'unavailable').map((c: any) => <label key={c.id} className="flex items-center gap-2 py-0.5 text-[12.5px] text-ink/85"><input type="checkbox" checked={!s.off.includes(c.id)} onChange={(e) => set({ off: e.target.checked ? s.off.filter((x: string) => x !== c.id) : [...s.off, c.id] })} />{c.label}</label>)}</div>
        <div className="mt-3 border-t border-white/10 pt-2">
          <Toggle k="threatLists" label="Compare connections with public threat lists" />
          <p className="text-[12px] text-muted">The lists are downloaded once a day and compared on this Mac. Your connections are not sent anywhere. {o.lists.filter((l: any) => l.entries).map((l: any) => `${l.name}: ${l.entries.toLocaleString()}`).join('; ') || 'Not downloaded yet.'}</p>
        </div>
      </Panel>
      <Panel title="How sensitive" testid="anom-sensitivity">
        <div className="seg w-fit" role="group" aria-label="Sensitivity">{(['low', 'normal', 'high'] as const).map((x) => <button key={x} data-active={s.sensitivity === x} aria-pressed={s.sensitivity === x} onClick={() => set({ sensitivity: x })}>{x === 'low' ? 'Only big changes' : x === 'normal' ? 'Balanced' : 'Small changes too'}</button>)}</div>
        <p className="mt-2 text-[12.5px] text-muted">JARVIS has {Math.round(o.learning.minutes / 60)} hours of this Mac’s history. Starting again clears what it learned about normal use, not your records or decisions.</p>
        <div className="mt-3 space-y-2 border-t border-white/10 pt-2 text-[12.5px] text-ink/90">
          <label className="flex items-center gap-2">Check<select className="hud-input !w-52 !py-0.5 text-[12px]" value={s.pace} onChange={(e) => set({ pace: e.target.value })}><option value="normal">at the normal pace</option><option value="light">a third as often (saves battery)</option></select></label>
          <label className="flex items-center gap-2">Investigate by itself from<select className="hud-input !w-28 !py-0.5 text-[12px]" value={s.investigateFrom} onChange={(e) => set({ investigateFrom: e.target.value })}>{SEVERITIES.map((x) => <option key={x}>{x}</option>)}</select>severity</label>
          <label className="flex items-center gap-2">Automatic AI readings a day<select className="hud-input !w-20 !py-0.5 text-[12px]" value={s.aiPerDay} onChange={(e) => set({ aiPerDay: Number(e.target.value) })}>{[...new Set([0, 1, 3, 10, s.aiPerDay])].map((x) => <option key={x} value={x}>{x || 'None'}</option>)}</select></label>
          <p className="text-muted">AI readings are only for high and critical findings, and use your AI provider’s credit. Investigations work without them.</p>
        </div>
        <button className="hud-btn mt-2 text-[12px]" onClick={() => window.confirm('Clear what JARVIS learned about normal use and start again?') && void run(() => call('anom.resetBaselines', true), 'Learning again.')}>Learn normal use again</button>
        <label className="mt-3 flex items-center gap-2 border-t border-white/10 pt-2 text-[12.5px] text-ink/90">Keep closed anomalies for<select className="hud-input !w-32 !py-0.5 text-[12px]" value={s.retentionDays} onChange={(e) => set({ retentionDays: Number(e.target.value) })}>{[...new Set([90, 180, 365, 730, s.retentionDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
      </Panel>
      <Panel title="Watched folders" testid="anom-folders" right={<button className="hud-btn flex items-center gap-1 !py-0 text-[12px]" onClick={() => void run(() => call('anom.addFolder'))}><FolderPlus size={12} /> Add folder</button>}>
        {folders?.length ? folders.map((f) => <div key={f.id} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 truncate text-ink" title={f.path}>{f.path}</span><span className="shrink-0 text-muted">{f.files.toLocaleString()} files · {when(f.scannedAt)}</span><button aria-label={`Stop watching ${f.path}`} className="text-muted hover:text-crimson" onClick={() => void run(() => call('anom.removeFolder', f.id), 'No longer watched. Your files were not touched.')}><Trash2 size={13} /></button>{f.note && <span className="text-[11.5px] text-muted">{f.note}</span>}</div>) : <Empty>Choose folders that matter to you, such as Documents. JARVIS only reads them.</Empty>}
      </Panel>
      <Panel title="Notifications">
        <Toggle k="notifyCritical" label="Critical: right away" />
        <Toggle k="notifyHigh" label="High: right away" />
        <Toggle k="notifyGrouped" label={`Medium: grouped, at most every ${s.groupMinutes} minutes`} />
        <Toggle k="notifyPredictions" label="Predictions: when a problem may be under 3 days away" />
        <Toggle k="daily" label={`Daily health summary (after ${s.dailyHour}:00)`} />
        <Toggle k="weekly" label="Weekly report (Sunday evening)" />
        <p className="mt-1 text-[12px] text-muted">Low and info items never notify you. They are in the summaries.</p>
      </Panel>
      <Panel title="Your own rules" className="lg:col-span-2" testid="anom-rules">
        {rules?.map((x) => <div key={x.id} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0"><input type="checkbox" aria-label={`Use rule ${x.name}`} checked={x.enabled} onChange={(e) => void run(() => call('anom.saveRule', { ...x, enabled: e.target.checked }))} /><Sev s={x.severity} /><span className="text-ink">{x.name}</span><span className="text-muted">{RULE_METRICS.find((q) => q.id === x.metric)?.label} {x.op === '>' ? 'above' : 'below'} {x.threshold} {RULE_METRICS.find((q) => q.id === x.metric)?.unit} for {x.minutes} min</span><button aria-label={`Delete rule ${x.name}`} className="ml-auto text-muted hover:text-crimson" onClick={() => void run(() => call('anom.deleteRule', x.id))}><Trash2 size={13} /></button></div>)}
        <form className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted" onSubmit={(e) => (e.preventDefault(), void run(async () => { await call('anom.saveRule', { ...r, name: r.name.trim() || `${m.label} ${r.op === '>' ? 'above' : 'below'} ${r.threshold}${m.unit === '%' ? '%' : ` ${m.unit}`}` }); setR(NEW) }, 'Rule saved.'))}>
          Tell me when
          <select className="hud-input !w-40 !py-0.5 text-[12px]" value={r.metric} aria-label="What to measure" onChange={(e) => setR({ ...r, metric: e.target.value })}>{RULE_METRICS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
          is
          <select className="hud-input !w-24 !py-0.5 text-[12px]" value={r.op} aria-label="Above or below" onChange={(e) => setR({ ...r, op: e.target.value as '>' })}><option value=">">above</option><option value="<">below</option></select>
          <input type="number" step="any" className="hud-input !w-20 !py-0.5 text-[12px]" value={r.threshold} aria-label="Limit" onChange={(e) => setR({ ...r, threshold: Number(e.target.value) })} data-testid="anom-rule-limit" />{m.unit} for
          <input type="number" min={1} max={240} className="hud-input !w-16 !py-0.5 text-[12px]" value={r.minutes} aria-label="Minutes" onChange={(e) => setR({ ...r, minutes: Number(e.target.value) })} />min, as
          <select className="hud-input !w-28 !py-0.5 text-[12px]" value={r.severity} aria-label="Severity" onChange={(e) => setR({ ...r, severity: e.target.value as 'low' })}>{SEVERITIES.map((x) => <option key={x}>{x}</option>)}</select>
          <button className="hud-btn primary text-[12px]" data-testid="anom-rule-save">Add rule</button>
        </form>
      </Panel>
      <Learning />
      <Panel title="What you taught JARVIS">{learned?.length ? learned.slice(0, 20).map((l) => <div key={l.key} className="flex items-center gap-2 border-t border-white/5 py-1 text-[12.5px] first:border-0"><span className="min-w-0 flex-1 truncate text-ink">{l.title}</span><span className="text-muted">{l.verdict === 'false_positive' ? 'normal' : 'real problem'}</span><button className="text-muted underline hover:text-accent" onClick={() => void run(() => call('anom.forget', l.key), 'Forgotten. JARVIS will report it again.')}>Forget</button></div>) : <Empty>When you mark something as normal, it is listed here and stays quiet unless it gets worse.</Empty>}</Panel>
      <Panel title="Permanent record" testid="anom-audit" right={audit ? (audit.intact ? `${audit.total} entries, intact` : 'Changed outside JARVIS!') : ''}>
        <div className="max-h-52 overflow-y-auto scroll-thin">{audit?.rows.length ? audit.rows.map((x: any) => <p key={x.id} className="border-t border-white/5 py-1 text-[12px] first:border-0"><span className="data text-muted">{when(x.at)}</span> <span className="text-ink">{x.action}</span> <span className="text-muted">{x.target}: {x.result}</span></p>) : <Empty>Every action and decision is recorded here and can’t be edited.</Empty>}</div>
      </Panel>
    </div>
  )
}
