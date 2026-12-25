// Alternative history (recorded path against a speculative one) and the timeline of documented events.
import { useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { CountryMeta, ScenarioSpec } from '@shared/wsim/core'
import type { EventCategory, WorldEvent } from '@shared/wsim/events'
import { HISTORY_PRESETS, type HistoryChange, type HistoryInput, type HistoryResult } from '@shared/wsim/history'
import { LineChart, SERIES } from '../finance/charts'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Empty, Page, RunButton, useRun } from './Modules'
import { CountryPicker, Map2D, Num, Pick, Section, fmt, scale, sign, useName } from './parts'
import { ExportButtons } from './Results'

export type RanHistory = { id: number | null; result: HistoryResult; summary: string }
const CHANGE: Record<HistoryChange['kind'], HistoryChange> = { earlier: { kind: 'earlier', years: 20 }, growth: { kind: 'growth', pp: 0.5, years: 25 }, level: { kind: 'level', pct: -5, phase: 20 } }
export function History({ countries, ran, setRan, start }: { countries: CountryMeta[]; ran: RanHistory | null; setRan: (r: RanHistory | null) => void; start: HistoryInput | null }) {
  const name = useName()
  const [s, setS] = useState<HistoryInput>(start ?? ran?.result.input ?? HISTORY_PRESETS[0])
  const [c, setC] = useState(0)
  const [rows, setRows] = useState<{ iso3: string; name: string; year: number; gdppc: number; pop: number | null }[]>([])
  useEffect(() => { if (start) setS(start) }, [start])
  useEffect(() => {
    const t = setTimeout(() => void call('wlab.historyYear', s.start).then(setRows, (e) => toast(errText(e), 'warn')), 200)
    return () => clearTimeout(t)
  }, [s.start])
  const [busy, run] = useRun(async () => (setC(0), setRan(await call('wlab.history', { ...s, name: s.name.trim() || 'Alternative history' }))))
  const vals = useMemo(() => new Map(rows.map((r) => [r.iso3, { v: r.gdppc, year: r.year }])), [rows])
  const color = useMemo(() => scale(rows.map((r) => r.gdppc)), [rows])
  const h = ran?.result
  const k = h?.countries[Math.min(c, h.countries.length - 1)]
  const pts = (f: (i: number) => number | null) => (h?.years ?? []).flatMap((x, i) => { const y = f(i); return y === null || Number.isNaN(y) ? [] : [{ x, y }] })
  const ch = s.change
  return (
    <Page
      testid="wsim-page-history"
      title="Alternative history"
      intro="Pick a year, change one assumption, and compare with the recorded past. The alternative is always speculation."
      side={
        <>
          <div className="flex flex-col gap-1">
            {HISTORY_PRESETS.map((p, i) => <button key={p.name} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-left text-[11px] text-muted hover:border-accent/40 hover:text-ink" onClick={() => (setS(p), setRan(null))} data-testid={`wsim-hist-${i}`}>{p.question}</button>)}
          </div>
          <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} className="hud-input w-full min-w-0 !py-0.5 text-[12px]" aria-label="Name" />
          <CountryPicker value={s.countries} onChange={(v) => setS({ ...s, countries: v })} countries={countries} label="Countries" />
          <Num label="Change begins" value={s.start} onChange={(v) => setS({ ...s, start: Math.round(v) })} min={1500} max={2015} unit="" />
          <Num label="Compare until" value={s.end} onChange={(v) => setS({ ...s, end: Math.round(v) })} min={1550} max={2022} unit="" />
          <Pick label="What changes" value={ch.kind} onChange={(v) => setS({ ...s, change: CHANGE[v as 'growth'] })} options={[['earlier', 'Its development comes sooner or later'], ['growth', 'Growth is faster or slower for a while'], ['level', 'Income ends up higher or lower']]} />
          {ch.kind === 'earlier' && <Num label="Sooner by (− = later)" value={ch.years} onChange={(v) => setS({ ...s, change: { ...ch, years: v } })} min={-100} max={100} unit="years" />}
          {ch.kind === 'growth' && <><Num label="Growth change" value={ch.pp} onChange={(v) => setS({ ...s, change: { ...ch, pp: v } })} min={-5} max={5} step={0.1} unit="pp/yr" /><Num label="For" value={ch.years} onChange={(v) => setS({ ...s, change: { ...ch, years: v } })} min={1} max={200} unit="years" /></>}
          {ch.kind === 'level' && <><Num label="Income change" value={ch.pct} onChange={(v) => setS({ ...s, change: { ...ch, pct: v } })} min={-60} max={100} step={0.5} unit="%" /><Num label="Phased in over" value={ch.phase} onChange={(v) => setS({ ...s, change: { ...ch, phase: v } })} min={1} max={100} unit="years" /></>}
          <RunButton busy={busy} onClick={() => void run()} label="Rewrite history" disabled={!s.countries.length || s.start >= s.end} testid="wsim-hist-run" />
        </>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[12px] scroll-thin">
        {h && k ? (
          <div data-testid="wsim-hist-result">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <span className="font-display text-[14px] text-ink">{h.input.name}</span>
              <span className="rounded-sm border border-amber/60 px-1 text-[10px] text-amber uppercase">speculative</span>
              {h.countries.length > 1 && <select value={c} onChange={(e) => setC(Number(e.target.value))} className="hud-input !w-40 !py-0.5 text-[11.5px]" aria-label="Country">{h.countries.map((x, i) => <option key={x.iso3} value={i}>{name(x.iso3)}</option>)}</select>}
              {ran!.id && <span className="ml-auto"><ExportButtons id={ran!.id} /></span>}
            </div>
            <p className="mb-2 text-muted">{ran!.summary}</p>
            <LineChart title={`${name(k.iso3)}: income per person (international $, 2011 prices)`} height={260} series={[{ id: 'r', label: 'Recorded', color: '#c3c2b7', points: pts((i) => k.recorded[i]) }, { id: 'm', label: 'Alternative', color: SERIES[0], points: pts((i) => (h.years[i] < h.input.start ? null : k.alt[i].p50)) }, { id: 'l', label: 'Low', color: '#2a5f86', points: pts((i) => (h.years[i] < h.input.start ? null : k.alt[i].p10)) }, { id: 'h', label: 'High', color: '#2a5f86', points: pts((i) => (h.years[i] < h.input.start ? null : k.alt[i].p90)) }]} formatX={(x) => String(x)} formatY={(y) => fmt(y)} />
            <div className="mt-2 grid gap-3 lg:grid-cols-2">
              <Section title="Side by side">
                <table className="w-full"><thead className="text-left text-[10px] text-faint uppercase"><tr><th>Year</th><th className="text-right">Recorded</th><th className="text-right">Alternative</th><th className="text-right">Difference</th></tr></thead><tbody>
                  {h.years.map((y, i) => [y, i] as const).filter(([y, i]) => (y % 10 === 0 || y === h.input.end) && y >= h.input.start && k.recorded[i] !== null).slice(-18).map(([y, i]) => <tr key={y} className="border-t border-white/5"><td>{y}</td><td className="text-right tabular-nums">{fmt(k.recorded[i])}{k.observedYears.includes(y) ? '' : <span className="text-faint" title="No record for this exact year; filled between records">*</span>}</td><td className="text-right tabular-nums">{fmt(k.alt[i].p50)}</td><td className="text-right tabular-nums">{sign((k.alt[i].p50 / k.recorded[i]! - 1) * 100, 0)}%</td></tr>)}
                </tbody></table>
                <p className="mt-1 text-[10.5px] text-faint">* filled between two recorded years</p>
              </Section>
              <Section title="What is record and what is assumption">{h.assumptions.map((a) => <div key={a.label} className="mb-0.5 text-muted"><span className={`mr-1 text-[10px] uppercase ${a.kind === 'data' ? 'text-ok' : 'text-amber'}`}>{a.kind === 'data' ? 'documented' : 'assumption'}</span><span className="text-ink/90">{a.label}.</span> {a.detail}</div>)}{h.skipped.length > 0 && <p className="text-amber">No record for {h.skipped.map(name).join(', ')} in {h.input.start}, so they were left out.</p>}</Section>
            </div>
          </div>
        ) : (
          <Empty>Run a change to compare it with the record.</Empty>
        )}
        <div className="mt-3">
          <Section title={`The recorded world in ${s.start}: ${rows.length} countries with an income record within 15 years`}>
            <div className="grid gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <div className="relative h-[280px] rounded border border-white/10"><Map2D values={vals} color={color} sel={null} onPick={(x) => setS({ ...s, countries: s.countries.includes(x) ? s.countries : [...s.countries, x].slice(-8) })} unit="" routes={false} /></div>
              <div>{rows.slice(0, 12).map((r, i) => <div key={r.iso3} className="flex"><span className="w-6 text-faint">{i + 1}</span><span className="text-ink/90">{r.name}</span><span className="ml-auto tabular-nums text-muted">${fmt(r.gdppc)} <span className="text-faint">({r.year})</span></span></div>)}<p className="mt-1 text-[10.5px] text-faint">Maddison Project Database 2023. Modern borders. Grey: no record. Click a country to add it.</p></div>
            </div>
          </Section>
        </div>
      </div>
    </Page>
  )
}

const CATS: Record<EventCategory, [string, string]> = { economy: ['Economy', '#3987e5'], technology: ['Technology', '#199e70'], politics: ['Politics', '#d55181'], demography: ['Population', '#c98500'], environment: ['Environment', '#9085e9'], trade: ['Trade', '#d95926'] }
export function Timeline({ onHistory, onScenario }: { onHistory: (h: HistoryInput) => void; onScenario: (s: ScenarioSpec) => void }) {
  const name = useName()
  const [ev, setEv] = useState<WorldEvent[]>([])
  const [off, setOff] = useState<Set<EventCategory>>(new Set())
  const [from, setFrom] = useState(1750)
  useEffect(() => void call('wlab.timeline').then(setEv, (e) => toast(errText(e), 'error')), [])
  const shown = ev.filter((e) => !off.has(e.cat) && e.year >= from)
  const now = new Date().getFullYear()
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[12px] scroll-thin" data-testid="wsim-page-timeline">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-display text-[15px] text-ink">World timeline</span>
        {(Object.keys(CATS) as EventCategory[]).map((c) => (
          <button key={c} onClick={() => setOff((o) => { const n = new Set(o); if (n.has(c)) n.delete(c); else n.add(c); return n })} aria-pressed={!off.has(c)} className={`flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] ${off.has(c) ? 'border-white/5 text-faint' : 'border-white/20 text-ink'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: CATS[c][1], opacity: off.has(c) ? 0.3 : 1 }} /> {CATS[c][0]}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-1 text-muted">From <input type="range" min={1300} max={2020} step={10} value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="First year" /> <span className="w-9 tabular-nums text-ink">{from}</span></label>
      </div>
      <div className="relative ml-14 border-l border-white/15 pl-4">
        {shown.map((e, i) => (
          <div key={`${e.year}${e.title}`} className="relative pb-3" data-testid="wsim-event">
            {i > 0 && shown[i - 1].year <= now && e.year > now && <div className="mb-3 border-t border-dashed border-amber/50 pt-1 text-[10.5px] text-amber uppercase">Projected from here on, not recorded</div>}
            <span className="absolute -left-[72px] w-12 text-right font-display text-[12px] text-ink">{e.year}</span>
            <span className={`absolute -left-[21px] mt-1 h-2.5 w-2.5 rounded-full ${e.projected ? 'border-2 bg-transparent' : ''}`} style={e.projected ? { borderColor: CATS[e.cat][1] } : { background: CATS[e.cat][1] }} />
            <div className="text-ink">{e.title} {e.projected && <span className="ml-1 rounded-sm border border-amber/60 px-1 text-[10px] text-amber uppercase">projection</span>}</div>
            <div className="text-muted">{e.text}{e.countries?.length ? ` (${e.countries.map(name).join(', ')})` : ''}</div>
            <div className="flex gap-3 text-[11px]">
              {e.sim && <button className="text-accent hover:underline" onClick={() => (e.sim!.kind === 'history' ? onHistory(e.sim!.input) : onScenario(e.sim!.spec))} data-testid="wsim-event-sim">{e.sim.kind === 'history' ? 'What if it had gone differently?' : 'Simulate something like it today'}</button>}
              <a href={e.ref} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-faint hover:text-ink">Source <ExternalLink size={10} /></a>
            </div>
          </div>
        ))}
        {!shown.length && <p className="text-muted">No events match these filters.</p>}
      </div>
    </div>
  )
}
