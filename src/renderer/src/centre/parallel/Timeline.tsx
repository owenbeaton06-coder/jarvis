// When each task really ran, from the recorded start and end times. Bars above each other in time ran at the same time.
import { useState } from 'react'
import type { ParallelView } from '@shared/parallel'
import { Tabs, words } from '../parts'
import { Nothing } from '../../ops/ui'

type Run = ParallelView['runs'][number]
const LOOK: [string, string, (o: string) => boolean][] = [['Running', '#5fe3ff', (o) => o === 'running'], ['Finished', '#4fd1a5', (o) => o === 'completed'], ['Failed', '#f0525f', (o) => o.startsWith('failed')], ['Stopped or waiting', '#7d97a3', () => true]]
const look = (o: string) => LOOK.find((l) => l[2](o))!
const time = (ms: number, sec: boolean) => new Date(ms).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) })
const len = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`)
export function Timeline({ runs, now, onOpen }: { runs: Run[]; now: number; onOpen: (taskId: string) => void }) {
  const [table, setTable] = useState<'chart' | 'table'>('chart'), [tip, setTip] = useState<{ r: Run; x: number; y: number } | null>(null)
  if (!runs.length) return <Nothing>No task of this group has run yet.</Nothing>
  const end = (r: Run) => (r.endedAt ? Date.parse(r.endedAt) : now), rows = [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt)).slice(-40)
  const from = Math.min(...rows.map((r) => Date.parse(r.startedAt))), to = Math.max(...rows.map(end), from + 1000), wide = to - from
  const at = (ms: number) => ((ms - from) / wide) * 100, used = LOOK.filter((l) => rows.some((r) => look(r.outcome) === l))
  return (
    <div data-testid="pl-timeline">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="flex flex-wrap gap-x-4 text-[12px] text-muted">{used.map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="h-2 w-4 rounded-sm" style={{ background: c }} aria-hidden />{l}</span>)}</p><Tabs value={table} set={setTable} label="Timeline view" options={[['chart', 'Chart'], ['table', 'Table']]} /></div>
      {table === 'table' ? <div className="max-h-[320px] overflow-auto scroll-thin"><table className="w-full min-w-[520px] text-left text-[12.5px] text-muted"><thead className="text-[12px]"><tr><th className="py-1 font-normal">Task</th><th className="font-normal">Agent</th><th className="font-normal">Started</th><th className="text-right font-normal">Took</th><th className="pl-4 font-normal">Outcome</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id} className="border-t border-white/5"><td className="py-1 pr-3 text-ink">{r.title}</td><td className="pr-3">{r.agent}</td><td className="tabular-nums">{time(Date.parse(r.startedAt), true)}</td><td className="text-right tabular-nums">{len(end(r) - Date.parse(r.startedAt))}</td><td className="pl-4">{words(r.outcome)}</td></tr>)}</tbody></table></div>
        : <div className="relative max-h-[360px] overflow-y-auto scroll-thin" onMouseLeave={() => setTip(null)}>
            {rows.map((r) => { const s = Date.parse(r.startedAt), w = at(end(r)) - at(s); return (
              <div key={r.id} className="grid grid-cols-[minmax(90px,210px)_1fr] items-center gap-3 py-[3px]">
                <span className="truncate text-[12.5px] text-muted" title={r.title}>{r.title}</span>
                <div className="relative h-4 border-l border-white/10">
                  <button className="absolute inset-y-0.5 rounded-sm outline-offset-2" style={{ left: `${Math.min(at(s), 99.4)}%`, width: `max(4px, ${w}%)`, background: look(r.outcome)[1] }} onClick={() => onOpen(r.taskId)} onMouseMove={(e) => setTip({ r, x: e.clientX, y: e.clientY })} onFocus={(e) => { const b = e.currentTarget.getBoundingClientRect(); setTip({ r, x: b.left, y: b.bottom }) }} onBlur={() => setTip(null)} aria-label={`${r.title}, ${r.agent}: ${time(s, true)}, ${len(end(r) - s)}, ${words(r.outcome)}`} />
                </div>
              </div>) })}
            <div className="grid grid-cols-[minmax(90px,210px)_1fr] gap-3 pt-1 text-[12px] tabular-nums text-muted"><span /><span className="flex justify-between"><span>{time(from, wide < 3600_000)}</span><span>{time(from + wide / 2, wide < 3600_000)}</span><span>{time(to, wide < 3600_000)}</span></span></div>
          </div>}
      {tip && <div className="pointer-events-none fixed z-50 max-w-[280px] rounded border border-white/15 bg-[#081521] px-2.5 py-1.5 text-[12px] text-muted" style={{ left: Math.min(tip.x + 12, window.innerWidth - 290), top: Math.min(tip.y + 12, window.innerHeight - 90) }} role="tooltip"><p className="text-ink">{tip.r.title}</p><p>{tip.r.agent}, {words(tip.r.outcome)}</p><p className="tabular-nums">{time(Date.parse(tip.r.startedAt), true)}, {len(end(tip.r) - Date.parse(tip.r.startedAt))}</p></div>}
    </div>
  )
}
export { len }
