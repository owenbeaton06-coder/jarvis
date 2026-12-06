// Home screen: a compact Performance Intelligence summary (not the dashboard) — active goals, overall
// progress, today's priorities, the next deadlines and the most important insight.
import { useEffect, useState } from 'react'
import { ArrowUpRight, CircleDot, Crown, Target } from 'lucide-react'
import type { PerformanceOverview, Recommendation } from '@shared/performance'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'

const open = (focus?: string) => useStore.setState({ centerView: 'performance', workspace: null, financeOverlay: false, performanceFocus: focus ?? null })

export function PerformanceWidget() {
  const [o, setO] = useState<PerformanceOverview | null>(null)
  const [rec, setRec] = useState<Recommendation | null>(null)
  const [chess, setChess] = useState<Awaited<ReturnType<typeof window.jarvis.call<'chess.summary'>>> | null>(null)
  const load = () => {
    void call('chess.summary').then(setChess, () => undefined)
    void call('performance.overview').then(setO, () => undefined)
    void call('performance.recommendations', 'open').then((r) => setRec(r[0] ?? null), () => undefined)
  }
  useEffect(load, [])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && (e.entity === 'performance' || e.entity === 'tasks' || e.entity === 'chess') && load()), [])
  if (!o) return <div className="p-3 text-[12px] text-faint">Loading…</div>
  if (!o.counts.total)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center">
        <Target size={18} className="text-accent" />
        <div className="text-[12.5px] text-muted">No goals yet. Tell JARVIS what you want to achieve, or</div>
        <button className="hud-btn !text-[11px]" onClick={() => open('goals')}>Create a goal</button>
      </div>
    )
  const at = o.goals.filter((g) => g.risk.level === 'at_risk' || g.risk.level === 'overdue')
  const insight = rec ? rec.title : at[0] ? `“${at[0].name}” is at risk: ${at[0].risk.reasons[0] ?? ''}` : o.overdue[0] ? `Milestone “${o.overdue[0].name}” is overdue.` : null
  return (
    <div className="flex h-full flex-col gap-2 p-2.5 text-[12px]">
      <div className="flex items-center gap-3">
        <div>
          <div className="data text-[20px] leading-none text-ink">{o.overallProgress === null ? '—' : `${Math.round(o.overallProgress)}%`}</div>
          <div className="text-[10px] tracking-[0.1em] text-faint uppercase">overall</div>
        </div>
        <div className="h-8 w-px bg-white/10" />
        <div>
          <div className="data text-[16px] leading-none text-ink">{o.counts.active}</div>
          <div className="text-[10px] tracking-[0.1em] text-faint uppercase">active goals</div>
        </div>
        {o.counts.atRisk > 0 && (
          <div>
            <div className="data text-[16px] leading-none text-crimson">{o.counts.atRisk}</div>
            <div className="text-[10px] tracking-[0.1em] text-faint uppercase">at risk</div>
          </div>
        )}
        <button className="ml-auto flex items-center gap-1 text-[11px] text-muted hover:text-accent" onClick={() => open()}>
          Dashboard <ArrowUpRight size={11} />
        </button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
        <div className="min-h-0">
          <div className="mb-1 text-[10px] tracking-[0.12em] text-faint uppercase">Today</div>
          {o.priorities.slice(0, 3).map((p, i) => (
            <div key={i} className="flex items-start gap-1.5 py-0.5">
              <CircleDot size={10} className="mt-[3px] shrink-0 text-accent" />
              <div className="min-w-0">
                <div className="truncate text-ink/90">{p.title}</div>
                <div className="truncate text-[10.5px] text-faint">{p.why}</div>
              </div>
            </div>
          ))}
          {!o.priorities.length && <div className="text-faint">Nothing urgent.</div>}
        </div>
        <div className="min-h-0">
          <div className="mb-1 text-[10px] tracking-[0.12em] text-faint uppercase">Deadlines</div>
          {o.upcoming.slice(0, 3).map((u, i) => (
            <div key={i} className="flex gap-1.5 py-0.5">
              <span className="data w-14 shrink-0 whitespace-nowrap text-faint">{new Date(`${u.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
              <span className="truncate text-ink/85">{u.name}</span>
            </div>
          ))}
          {!o.upcoming.length && <div className="text-faint">None coming up.</div>}
        </div>
      </div>
      {chess?.active && (
        <button className="flex items-center gap-1.5 truncate text-left text-[11.5px] text-muted hover:text-accent" onClick={() => useStore.setState({ centerView: 'learn', workspace: null, financeOverlay: false, learnActivity: 'chess', chessFocus: 'overview' })} title="Chess Academy">
          <Crown size={11} className="shrink-0 text-accent" />
          <span className="truncate">
            Chess: {chess.week.minutes} min this week · {chess.week.solved}/{chess.week.puzzles} puzzles{chess.streak > 1 ? ` · ${chess.streak}-day streak` : ''}{chess.nextItem ? ` · next: ${chess.nextItem}` : ''}
          </span>
        </button>
      )}
      {insight && (
        <button className="truncate rounded-sm border border-amber/25 bg-amber/[0.05] px-2 py-1 text-left text-[11.5px] text-amber" onClick={() => open('coach')} title={insight}>
          {insight}
        </button>
      )}
    </div>
  )
}
