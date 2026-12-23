import { useEffect, useState } from 'react'
import type { DevUsage, DevUsageRow } from '@shared/devusage'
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
const tokens = (r: DevUsageRow) => r.input + r.cacheWrite + r.cacheRead + r.output
function Chart({ title, points }: { title: string; points: { x: string; y: number; label: string }[] }) {
  const top = Math.max(...points.map((p) => p.y), 1e-9)
  return (
    <div className="hud-panel p-3">
      <div className="mb-2 text-[10px] tracking-[0.18em] text-muted uppercase">{title}</div>
      {points.length ? (
        <div className="flex h-24 items-end gap-px">
          {points.map((p, i) => (
            <div key={i} className="min-w-[2px] flex-1 rounded-t-sm bg-[#338ced] hover:bg-[#9cc9ff]" style={{ height: `${Math.max(2, (p.y / top) * 100)}%` }} title={`${p.x}: ${p.label}`} />
          ))}
        </div>
      ) : (
        <div className="flex h-24 items-center text-[11.5px] text-faint">Nothing in this range.</div>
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
  const { d } = useUsage()
  const [range, setRange] = useState<(typeof RANGES)[number]>('Last 30 days')
  const [group, setGroup] = useState<(typeof GROUPS)[number]>('Day')
  const [project, setProject] = useState('All')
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
  const btn = (on: boolean) => `hud-btn !py-1 !text-[11px] ${on ? 'primary' : ''}`
  return (
    <div className="space-y-3 p-4" data-testid="dev-analytics">
      <div className="flex flex-wrap gap-1">
        {RANGES.map((r) => <button key={r} className={btn(range === r)} onClick={() => setRange(r)}>{r}</button>)}
        <span className="w-3" />
        {['All', 'JARVIS', 'ULTRON', 'Other'].map((p) => <button key={p} className={btn(project === p)} onClick={() => setProject(p)}>{p}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        {[
          ['Total tokens', n(total[0] + total[1] + total[2] + total[3]), `${(total[0] + total[1] + total[2] + total[3]).toLocaleString()} · ${rows.reduce((a, r) => a + r.responses, 0).toLocaleString()} responses`],
          ['Input', n(total[0]), `${usd(total[5])}`],
          ['Cache write', n(total[1]), usd(total[6])],
          ['Cache read', n(total[2]), usd(total[7])],
          ['Output', n(total[3]), usd(total[8])],
          ['API-equivalent', usd(total[4]), 'at list price']
        ].map(([a, b, c]) => (
          <div key={a} className="hud-panel p-3" data-testid={a === 'Total tokens' ? 'usage-total-tokens' : undefined}>
            <div className="text-[10px] tracking-[0.16em] text-muted uppercase">{a}</div>
            <div className="font-display text-[20px] text-ink tabular-nums">{b}</div>
            <div className="text-[11px] text-faint">{c}</div>
          </div>
        ))}
      </div>
      <div className="text-[11px] text-faint">
        API-equivalent cost is what these tokens would cost at list price, not what your subscription charged. Last 7 days {usd(d.forecast.week)} (before that {usd(d.forecast.previousWeek)}); at this rate {usd(d.forecast.month)} a month.
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Chart title="API-equivalent cost per day" points={[...byDay].map(([x, y]) => ({ x, y, label: usd(y) }))} />
        <div className="hud-panel p-3 text-[12px] text-muted">
          <div className="mb-1 text-[10px] tracking-[0.18em] uppercase">What JARVIS notices</div>
          {d.tips.map((t) => <div key={t}>· {t}</div>)}
        </div>
      </div>
      <div className="hud-panel p-3">
        <div className="mb-2 flex flex-wrap gap-1">{GROUPS.map((g) => <button key={g} className={btn(group === g)} onClick={() => setGroup(g)}>{g}</button>)}</div>
        <table className="w-full text-right text-[12px] tabular-nums" data-testid="usage-table">
          <thead className="text-[10px] text-faint">
            <tr>{[group, 'Input', 'Cache write', 'Cache read', 'Output', 'Total', 'Responses', 'Cost'].map((h, i) => <th key={h} className={`font-normal ${i ? '' : 'text-left'}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {list.map(([k, v]) => (
              <tr key={k} className="border-b border-white/[0.05]">
                <td className="py-0.5 text-left text-ink">{k}</td>
                <td>{n(v[0])}</td><td>{n(v[1])}</td><td>{n(v[2])}</td><td>{n(v[3])}</td><td className="text-ink">{n(v[0] + v[1] + v[2] + v[3])}</td><td>{v[5]}</td><td className="text-ink">{usd(v[4])}</td>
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
  const today = new Date().toLocaleDateString('en-CA')
  const todayTokens = d.rows.filter((r) => r.day === today).reduce((a, r) => a + tokens(r), 0)
  return (
    <button className="mb-3 block w-full text-left" data-testid="usage-widget" onClick={() => useStore.setState({ centerView: 'engineering', workspace: null, engFocus: 'analytics' })}>
      <div className="hud-panel p-3 text-[10px] tracking-[0.18em] text-accent uppercase">Development analytics · Claude Code · today {n(todayTokens)} tokens · {usd(d.forecast.today)} API-equivalent</div>
    </button>
  )
}
