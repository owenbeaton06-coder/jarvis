// Global power index: nine categories, the user's own weights, and why each country ranks where it does.
import { useEffect, useMemo, useState } from 'react'
import { POWER_CATEGORIES, partLabel, type PowerRow } from '@shared/wsim/power'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Page } from './Modules'
import { Map2D, Num, scale } from './parts'

const even = Object.fromEntries(POWER_CATEGORIES.map((c) => [c.id, 1]))
const STYLES: [string, Record<string, number>][] = [['Balanced', even], ['Hard economy', { ...even, economic: 3, industry: 2.5, trade: 2, human: 0.5, diplomacy: 0.5 }], ['Future potential', { ...even, technology: 3, demography: 2.5, human: 2, diplomacy: 0.5, resources: 0.5 }], ['Quality of life', { ...even, human: 4, infrastructure: 2, economic: 0.5, resources: 0, diplomacy: 0, industry: 0 }]]
export function Power() {
  const [w, setW] = useState<Record<string, number>>(even)
  const [rows, setRows] = useState<PowerRow[]>([])
  const [excluded, setExcluded] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => void call('wlab.power', w).then((r) => (setRows(r.rows), setExcluded(r.excluded)), (e) => toast(errText(e), 'error')), 150)
    return () => clearTimeout(t)
  }, [w])
  const vals = useMemo(() => new Map(rows.map((r) => [r.iso3, { v: r.score }])), [rows])
  const color = useMemo(() => scale(rows.map((r) => r.score)), [rows])
  const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 20 : 60)
  return (
    <Page
      testid="wsim-page-power"
      title="Global power index"
      intro="There is no objective measure of power. Every score here depends on which statistics are used and on the weights you choose."
      side={
        <>
          <div className="flex flex-wrap gap-1">
            {STYLES.map(([l, x]) => <button key={l} className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-accent/40 hover:text-ink" onClick={() => setW(x)} data-testid={`wsim-power-${l.split(' ')[0].toLowerCase()}`}>{l}</button>)}
          </div>
          {POWER_CATEGORIES.map((c) => (
            <div key={c.id} title={c.parts.map((p) => partLabel(p.key)).join(', ')}>
              <Num label={c.label} value={w[c.id]} onChange={(v) => setW({ ...w, [c.id]: v })} min={0} max={5} step={0.5} unit="weight" />
              <p className="text-[10.5px] text-faint">{c.why}</p>
            </div>
          ))}
        </>
      }
    >
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(220px,38%)_minmax(0,1fr)]">
        <div className="relative border-b border-white/10"><Map2D values={vals} color={color} sel={open} onPick={setOpen} unit="" routes={false} /></div>
        <div className="min-h-0 overflow-auto p-3 text-[12px] scroll-thin">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a country" className="hud-input mb-2 !w-56 !py-0.5 text-[12px]" />
          <table className="w-full min-w-[760px]" data-testid="wsim-power-table">
            <thead className="text-[10px] text-faint uppercase"><tr><th className="text-left">#</th><th className="text-left">Country</th><th className="text-right">Score</th>{POWER_CATEGORIES.map((c) => <th key={c.id} className="px-1 text-right" title={c.label}>{c.label.split(' ')[c.id === 'human' || c.id === 'economic' || c.id === 'diplomacy' || c.id === 'technology' || c.id === 'infrastructure' ? 0 : c.label.split(' ').length - 1]}</th>)}</tr></thead>
            <tbody>
              {(open && !shown.some((r) => r.iso3 === open) ? [...rows.filter((r) => r.iso3 === open), ...shown] : shown).map((r) => (
                <FragmentRow key={r.iso3} r={r} open={open === r.iso3} toggle={() => setOpen(open === r.iso3 ? null : r.iso3)} />
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[10.5px] text-faint">Scores run 0 to 100 within each statistic (5th to 95th percentile; sizes on a log scale). “—” means no data; missing statistics are skipped, not guessed. {excluded} countries lack too much data to rank. Countries under 1 million people are left out.</p>
        </div>
      </div>
    </Page>
  )
}
function FragmentRow({ r, open, toggle }: { r: PowerRow; open: boolean; toggle: () => void }) {
  return (
    <>
      <tr className="cursor-pointer border-t border-white/5 hover:bg-white/5" onClick={toggle}>
        <td className="text-faint">{r.rank}</td><td className="text-ink">{r.name}</td><td className="text-right tabular-nums text-ink">{r.score.toFixed(1)}</td>
        {POWER_CATEGORIES.map((c) => { const s = r.categories[c.id]; return <td key={c.id} className={`px-1 text-right tabular-nums ${s.coverage < 0.6 ? 'text-faint' : 'text-muted'}`} title={`${Math.round(s.coverage * 100)}% of the statistics available`}>{s.score === null ? '—' : s.score.toFixed(0)}</td> })}
      </tr>
      {open && <tr><td /><td colSpan={2 + POWER_CATEGORIES.length} className="pb-1.5 text-muted" data-testid="wsim-power-why">{r.why}</td></tr>}
    </>
  )
}
