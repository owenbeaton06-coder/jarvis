import { useEffect, useState } from 'react'
import type { DevUsage, DevUsageLimit, DevUsageRow, LimitWindow } from '@shared/devusage'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

function useUsage() {
  const [d, setD] = useState<DevUsage | null>(null)
  const load = () => void call('devusage.data').then(setD, (e) => toast(errText(e), 'warn'))
  useEffect(() => {
    load()
    const t = setInterval(load, 60_000)
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'devusage' && load())
    return () => (off(), clearInterval(t))
  }, [])
  return { d, load }
}
const n = (x: number) => (x >= 1e9 ? `${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `${(x / 1e3).toFixed(1)}k` : `${Math.round(x)}`)
const usd = (x: number) => `$${x.toFixed(2)}`
const cost = (r: DevUsageRow) => r.cInput + r.cWrite + r.cRead + r.cOutput
const until = (iso: string | null) => {
  if (!iso) return 'reset time unknown'
  const m = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000))
  return `resets in ${m >= 1440 ? `${Math.floor(m / 1440)}d ` : ''}${Math.floor((m % 1440) / 60)}h ${m % 60}m`
}
const BADGE = { verified: ['Live · Claude Code', 'text-ok'], entered: ['Entered by you', 'text-accent'], historical: ['Historical', 'text-amber'], unavailable: ['Unavailable', 'text-faint'] }

function LimitCard({ title, l, compact }: { title: string; l: DevUsageLimit; compact?: boolean }) {
  const r = l.current ?? l.last
  const [label, tone] = BADGE[l.status]
  return (
    <div className="hud-panel min-w-0 flex-1 p-3.5" data-testid={`limit-${title}`}>
      <div className="flex justify-between text-[10px] tracking-[0.18em] uppercase">
        <span className="text-muted">{title}</span>
        <span className={tone}>{label}</span>
      </div>
      <div className={`font-display text-ink tabular-nums ${compact ? 'text-[24px]' : 'text-[40px]'}`}>{r ? `${Math.round(r.pct)}%` : '—'}</div>
      <div className="h-1.5 rounded-full bg-white/10">
        <div className="h-1.5 rounded-full" style={{ width: `${r?.pct ?? 0}%`, background: (r?.pct ?? 0) >= 85 ? '#eb6263' : '#338ced' }} />
      </div>
      <div className="mt-1.5 text-[11.5px] text-muted">
        {r ? (l.current ? `${Math.round(100 - r.pct)}% remaining · ${until(r.resetsAt)}` : 'That window has reset; no newer reading.') : 'No reading yet.'}
        {r && <span className="block text-faint">read {new Date(r.ts).toLocaleString()}</span>}
        {l.runsOutAt && <span className="block text-amber">At this pace: full {new Date(l.runsOutAt).toLocaleString()}</span>}
      </div>
    </div>
  )
}

function Chart({ title, points, max, testid }: { title: string; points: { x: string; y: number; label: string }[]; max?: number; testid?: string }) {
  const top = max ?? Math.max(...points.map((p) => p.y), 1e-9)
  return (
    <div className="hud-panel p-3" data-testid={testid}>
      <div className="mb-2 text-[10px] tracking-[0.18em] text-muted uppercase">{title}</div>
      {points.length ? (
        <div className="flex h-24 items-end gap-px">
          {points.map((p, i) => (
            <div key={i} className="min-w-[2px] flex-1 rounded-t-sm bg-[#338ced] hover:bg-[#9cc9ff]" style={{ height: `${Math.max(2, (p.y / top) * 100)}%` }} title={`${p.x}: ${p.label}`} />
          ))}
        </div>
      ) : (
        <div className="flex h-24 items-center text-[11.5px] text-faint">No readings stored yet.</div>
      )}
    </div>
  )
}

const RANGES = ['Today', 'Yesterday', 'Last 7 days', 'Last 30 days', 'All time'] as const
const GROUPS = ['Day', 'Week', 'Month', 'Model', 'Project', 'Session'] as const
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-CA')
const weekOf = (s: string) => {
  const d = new Date(`${s}T12:00`)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return `Week of ${d.toLocaleDateString('en-CA')}`
}

export function DevAnalytics() {
  const { d, load } = useUsage()
  const [range, setRange] = useState<(typeof RANGES)[number]>('Last 30 days')
  const [group, setGroup] = useState<(typeof GROUPS)[number]>('Day')
  const [project, setProject] = useState('All')
  const [entry, setEntry] = useState({ window: '5h' as LimitWindow, pct: '', resetsAt: '' })
  if (!d) return <div className="p-6 text-[13px] text-faint">Reading Claude Code logs…</div>
  const [from, to] = { Today: [day(0), '9999'], Yesterday: [day(1), day(0)], 'Last 7 days': [day(6), '9999'], 'Last 30 days': [day(29), '9999'], 'All time': ['', '9999'] }[range]
  const rows = d.rows.filter((r) => r.day >= from && r.day < to && (project === 'All' || r.project === project))
  const key = (r: DevUsageRow) => ({ Day: r.day, Week: weekOf(r.day), Month: r.day.slice(0, 7), Model: r.model, Project: r.project, Session: r.session.slice(0, 8) })[group]
  const groups = new Map<string, number[]>()
  const total = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const r of rows) {
    const v = [r.input, r.cacheWrite, r.cacheRead, r.output, cost(r), r.cInput, r.cWrite, r.cRead, r.cOutput]
    const g = groups.get(key(r)) ?? [0, 0, 0, 0, 0, 0]
    v.slice(0, 5).forEach((x, i) => (g[i] += x))
    g[5] += r.responses
    groups.set(key(r), g)
    v.forEach((x, i) => (total[i] += x))
  }
  const list = [...groups].sort((a, b) => (['Day', 'Week', 'Month'].includes(group) ? b[0].localeCompare(a[0]) : b[1][4] - a[1][4])).slice(0, 100)
  const byDay = new Map<string, number>()
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) ?? 0) + cost(r))
  const pct = (w: LimitWindow) => d.dailyPct[w].filter((x) => x.day >= from && x.day < to)
  const readings = (w: LimitWindow) => d.limits[w].history.filter((r) => new Date(r.ts).toLocaleDateString('en-CA') >= from && new Date(r.ts).toLocaleDateString('en-CA') < to)
  const top = pct('week').reduce((a, b) => (b.pct > a.pct ? b : a), { day: '', pct: 0 })
  const avg = pct('week').length ? pct('week').reduce((a, b) => a + b.pct, 0) / pct('week').length : 0
  const btn = (on: boolean) => `hud-btn !py-1 !text-[11px] ${on ? 'primary' : ''}`
  return (
    <div className="space-y-3 p-4" data-testid="dev-analytics">
      <div className="flex flex-wrap gap-3">
        <LimitCard title="5-hour usage" l={d.limits['5h']} />
        <LimitCard title="Weekly usage" l={d.limits.week} />
      </div>
      <div className="hud-panel flex flex-wrap items-center gap-2 p-3 text-[12px] text-muted">
        <span>Add a reading from /usage:</span>
        <select className="hud-input !w-auto !py-1" value={entry.window} onChange={(e) => setEntry({ ...entry, window: e.target.value as LimitWindow })}>
          <option value="5h">5-hour</option>
          <option value="week">Weekly</option>
        </select>
        <input className="hud-input !w-20 !py-1" type="number" min={0} max={100} placeholder="% used" value={entry.pct} onChange={(e) => setEntry({ ...entry, pct: e.target.value })} data-testid="usage-pct" />
        <span>resets</span>
        <input className="hud-input !w-auto !py-1" type="datetime-local" value={entry.resetsAt} onChange={(e) => setEntry({ ...entry, resetsAt: e.target.value })} />
        <button className="hud-btn primary !py-1" disabled={entry.pct === ''} data-testid="usage-save" onClick={() => void call('devusage.enter', { window: entry.window, pct: Number(entry.pct), resetsAt: entry.resetsAt || null }).then(() => (setEntry({ ...entry, pct: '' }), load()), (e) => toast(errText(e), 'warn'))}>
          Save
        </button>
        <span className="ml-auto">
          {d.statusline === 'installed' ? (
            'Automatic readings on (terminal Claude Code).'
          ) : d.statusline === 'other' ? (
            'Claude Code already has its own status line.'
          ) : (
            <button className="hud-btn !py-1" onClick={() => void call('devusage.installStatusline').then(() => (load(), toast('Added to Claude Code settings', 'info')), (e) => toast(errText(e), 'warn'))}>
              Record automatically (terminal)
            </button>
          )}
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        {RANGES.map((r) => <button key={r} className={btn(range === r)} onClick={() => setRange(r)}>{r}</button>)}
        <span className="w-3" />
        {['All', 'JARVIS', 'ULTRON', 'Other'].map((p) => <button key={p} className={btn(project === p)} onClick={() => setProject(p)}>{p}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        {[
          ['Input', n(total[0]), `${usd(total[5])}`],
          ['Cache write', n(total[1]), usd(total[6])],
          ['Cache read', n(total[2]), usd(total[7])],
          ['Output', n(total[3]), usd(total[8])],
          ['API-equivalent', usd(total[4]), `${n(total[0] + total[1] + total[2] + total[3])} tokens`]
        ].map(([a, b, c]) => (
          <div key={a} className="hud-panel p-3">
            <div className="text-[10px] tracking-[0.16em] text-muted uppercase">{a}</div>
            <div className="font-display text-[20px] text-ink tabular-nums">{b}</div>
            <div className="text-[11px] text-faint">{c}</div>
          </div>
        ))}
      </div>
      <div className="text-[11px] text-faint">
        API-equivalent cost is what these tokens would cost at list price, not what your subscription charged. Last 7 days {usd(d.forecast.week)} (before that {usd(d.forecast.previousWeek)}); at this rate {usd(d.forecast.month)} a month.
        {avg > 0 && ` Weekly allowance: ${avg.toFixed(1)}% a day on recorded days, most on ${top.day} (${top.pct.toFixed(0)}%).`}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Chart title="API-equivalent cost per day" points={[...byDay].map(([x, y]) => ({ x, y, label: usd(y) }))} />
        <Chart title="5-hour limit readings" max={100} points={readings('5h').map((r) => ({ x: new Date(r.ts).toLocaleString(), y: r.pct, label: `${r.pct}% used, ${100 - r.pct}% left` }))} />
        <Chart title="Weekly limit readings" max={100} points={readings('week').map((r) => ({ x: new Date(r.ts).toLocaleString(), y: r.pct, label: `${r.pct}% used, ${100 - r.pct}% left` }))} />
        <Chart title="Weekly allowance consumed per day" points={pct('week').map((x) => ({ x: x.day, y: x.pct, label: `${x.pct.toFixed(1)}%` }))} />
        <Chart title="5-hour windows: allowance consumed per day" points={pct('5h').map((x) => ({ x: x.day, y: x.pct, label: `${x.pct.toFixed(1)}%` }))} />
        <div className="hud-panel p-3 text-[12px] text-muted">
          <div className="mb-1 text-[10px] tracking-[0.18em] uppercase">What JARVIS notices</div>
          {d.tips.map((t) => <div key={t}>· {t}</div>)}
        </div>
      </div>
      <div className="hud-panel p-3">
        <div className="mb-2 flex flex-wrap gap-1">{GROUPS.map((g) => <button key={g} className={btn(group === g)} onClick={() => setGroup(g)}>{g}</button>)}</div>
        <table className="w-full text-right text-[12px] tabular-nums" data-testid="usage-table">
          <thead className="text-[10px] text-faint">
            <tr>{[group, 'Input', 'Cache write', 'Cache read', 'Output', 'Responses', 'Cost'].map((h, i) => <th key={h} className={`font-normal ${i ? '' : 'text-left'}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {list.map(([k, v]) => (
              <tr key={k} className="border-b border-white/[0.05]">
                <td className="py-0.5 text-left text-ink">{k}</td>
                <td>{n(v[0])}</td><td>{n(v[1])}</td><td>{n(v[2])}</td><td>{n(v[3])}</td><td>{v[5]}</td><td className="text-ink">{usd(v[4])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Intelligence Centre widget. */
export function UsageWidget() {
  const { d } = useUsage()
  if (!d) return null
  return (
    <button className="mb-3 block w-full text-left" data-testid="usage-widget" onClick={() => useStore.setState({ centerView: 'engineering', workspace: null, engFocus: 'analytics' })}>
      <div className="mb-1 text-[10px] tracking-[0.18em] text-accent uppercase">Development analytics · Claude Code · today {usd(d.forecast.today)} API-equivalent</div>
      <div className="flex gap-3">
        <LimitCard title="5-hour" l={d.limits['5h']} compact />
        <LimitCard title="Weekly" l={d.limits.week} compact />
      </div>
    </button>
  )
}
