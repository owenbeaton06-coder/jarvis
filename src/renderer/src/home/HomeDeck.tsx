// Intelligence Centre (home): Financial · Tasks · Projects · Automations · Analytics, with more tabs
// (Notes, Memory, Alerts, Activity), an expand control and Quick Access. Financial figures come only
// from the ledger, load only while the Financial tab is shown, and can be masked.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BarChart3, Bot, CalendarDays, ChevronRight, Eye, EyeOff, LineChart as LineIcon, ListPlus, Maximize2, Minimize2, MoreHorizontal, PieChart, Target, TrendingUp, Wallet } from 'lucide-react'
import type { Job } from '@shared/jobs'
import { format } from '@shared/finance/money'
import type { DeckTab } from '../state/store'
import { send, toast, useStore } from '../state/store'
import { call, errText } from '../lib/rpc'
import { ActivityLog, Intel, Memories, Notes, Tasks } from '../panels/IntelCentre'
import { Projects } from '../panels/Projects'
import { Notifications } from '../panels/Notifications'
import { openFinance } from '../finance/FinanceCard'

type Overview = Awaited<ReturnType<typeof window.jarvis.call<'finance.overview'>>>

const MAIN: { id: DeckTab; label: string }[] = [
  { id: 'financial', label: 'Financial' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'projects', label: 'Projects' },
  { id: 'automations', label: 'Automations' },
  { id: 'intel', label: 'Analytics' }
]
const MORE: { id: DeckTab; label: string }[] = [
  { id: 'notes', label: 'Notes' },
  { id: 'memory', label: 'Memory' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'activity', label: 'Activity' }
]

const MASK_KEY = 'jarvis.maskMoney'

export function HomeDeck({ className = '' }: { className?: string }) {
  const tab = useStore((s) => s.deckTab)
  const expanded = useStore((s) => s.deckExpanded)
  const memPending = useStore((s) => s.memPending)
  const unread = useStore((s) => s.notifications.filter((n) => !n.readAt).length)
  const [more, setMore] = useState(false)
  const inMore = MORE.find((m) => m.id === tab)
  return (
    <section className={`hud-panel flex min-h-0 flex-col ${className}`}>
      <header className="flex items-center gap-2 border-b border-[rgba(var(--accent-rgb),0.12)] px-3 py-2">
        <h2 className="shrink-0 font-display text-[12px] tracking-[0.14em] whitespace-nowrap text-accent uppercase glow-text">Intelligence centre</h2>
        <nav className="ml-1 flex min-w-0 items-center overflow-x-auto rounded-sm border border-white/10 scroll-thin" role="tablist">
          {MAIN.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => useStore.setState({ deckTab: t.id })} className={`deck-tab shrink-0 border-r border-white/[0.06] px-2 py-1.5 font-display text-[9.5px] tracking-[0.1em] uppercase last:border-r-0 ${tab === t.id ? 'is-active' : 'text-muted hover:text-ink'}`}>
              {t.label}
            </button>
          ))}
          {inMore && (
            <button role="tab" aria-selected className="deck-tab is-active shrink-0 px-3.5 py-1.5 font-display text-[10.5px] tracking-[0.14em] uppercase">
              {inMore.label}
            </button>
          )}
        </nav>
        <div className="relative ml-auto flex items-center gap-1">
          <button className="rounded-sm p-1.5 text-muted hover:text-accent" onClick={() => setMore((m) => !m)} aria-label="More sections" aria-expanded={more} title="Notes, Memory, Alerts, Activity">
            <MoreHorizontal size={15} />
            {(memPending > 0 || unread > 0) && <span className="absolute top-1 right-8 h-1.5 w-1.5 rounded-full bg-amber" />}
          </button>
          {more && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMore(false)} />
              <div role="menu" className="hud-panel absolute top-8 right-8 z-50 w-40 p-1">
                {MORE.map((m) => (
                  <button key={m.id} role="menuitem" onClick={() => (useStore.setState({ deckTab: m.id }), setMore(false))} className={`flex w-full justify-between rounded-sm px-2 py-1 text-left text-[12.5px] ${tab === m.id ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
                    {m.label}
                    {m.id === 'memory' && memPending > 0 && <span className="text-amber">{memPending}?</span>}
                    {m.id === 'alerts' && unread > 0 && <span className="text-amber">{unread}</span>}
                  </button>
                ))}
              </div>
            </>
          )}
          <button className="rounded-sm p-1.5 text-muted hover:text-accent" onClick={() => useStore.setState({ deckExpanded: !expanded })} aria-label={expanded ? 'Restore' : 'Expand'} title={expanded ? 'Restore' : 'Expand'}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(220px,280px)] gap-3 p-3">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-sm border border-white/[0.07] bg-black/10">
          {tab === 'financial' && <FinancialSummary />}
          {tab === 'tasks' && <Tasks />}
          {tab === 'projects' && <Projects />}
          {tab === 'automations' && <Automations />}
          {tab === 'intel' && <Intel />}
          {tab === 'notes' && <Notes />}
          {tab === 'memory' && <Memories />}
          {tab === 'alerts' && <Notifications />}
          {tab === 'activity' && <ActivityLog />}
        </div>
        <QuickAccess />
      </div>
    </section>
  )
}

function QuickAccess() {
  const items: { icon: ReactNode; label: string; run: () => void }[] = [
    { icon: <TrendingUp size={16} />, label: 'Check stock prices', run: () => useStore.setState({ draft: 'What is the latest price of ' }) },
    { icon: <CalendarDays size={16} />, label: 'View calendar', run: () => void send("What's on my schedule this week?") },
    { icon: <ListPlus size={16} />, label: 'Add task', run: () => useStore.setState({ deckTab: 'tasks' }) },
    { icon: <BarChart3 size={16} />, label: 'Run analysis', run: () => useStore.setState({ deckTab: 'intel' }) },
    { icon: <PieChart size={16} />, label: 'Calculate budget', run: () => openFinance('budgets') }
  ]
  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-sm border border-white/[0.07] bg-black/10">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2">
        <span className="font-display text-[11.5px] tracking-[0.16em] text-ink uppercase">Quick access</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {items.map((i) => (
          <button key={i.label} onClick={i.run} className="group flex w-full items-center gap-3 border-b border-white/[0.05] px-3 py-2.5 text-left text-[13px] text-ink/90 transition last:border-b-0 hover:bg-[rgba(var(--accent-rgb),0.06)]">
            <span className="text-accent">{i.icon}</span>
            <span className="flex-1">{i.label}</span>
            <ChevronRight size={14} className="text-muted group-hover:text-accent" />
          </button>
        ))}
      </div>
    </div>
  )
}

/** Changes in net worth from the daily snapshots (null when there is no snapshot that far back). */
function changes(hist: Overview['history']) {
  if (!hist.length) return { today: null, week: null, month: null }
  const last = hist.at(-1)!
  const at = (days: number) => {
    const d = new Date(Date.parse(last.date) - days * 86400_000).toISOString().slice(0, 10)
    const prior = [...hist].reverse().find((h) => h.date <= d)
    return prior ? last.net - prior.net : null
  }
  return { today: at(1), week: at(7), month: at(30) }
}

function FinancialSummary() {
  const [ov, setOv] = useState<Overview | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [mask, setMask] = useState(() => localStorage.getItem(MASK_KEY) === '1')
  useEffect(() => {
    const load = () => void call('finance.overview').then((o) => (setOv(o), setErr(null)), (e) => setErr(errText(e)))
    load()
    return window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'finance' && load())
  }, [])
  const toggleMask = () => {
    localStorage.setItem(MASK_KEY, mask ? '0' : '1')
    setMask(!mask)
  }
  const nw = ov?.netWorth
  const money = (minor: number | null, signed = false) => (minor === null ? '—' : mask ? '•••••' : `${signed && minor > 0 ? '+' : ''}${format({ minor, currency: nw?.currency ?? 'CAD' })}`)
  const hist = (ov?.history ?? []).slice(-90)
  const ch = changes(ov?.history ?? [])
  const first = hist[0]?.net
  const pct = nw && first !== undefined && first !== 0 && hist.length >= 2 ? ((nw.net.amount - first) / Math.abs(first)) * 100 : null
  const goals = ov?.goals.length ?? 0
  const hasData = !!nw?.accounts.length
  const tiles: { icon: ReactNode; label: string; sub?: string; tab: string }[] = [
    { icon: <LineIcon size={20} />, label: 'Portfolio overview', tab: 'investments' },
    { icon: <PieChart size={20} />, label: 'Budget tracker', tab: 'budgets' },
    { icon: <Wallet size={20} />, label: 'Spending insights', tab: 'reports' },
    { icon: <Target size={20} />, label: 'Goals', sub: `(${goals} active)`, tab: 'goals' }
  ]
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 scroll-thin">
      <div className="flex items-center gap-2">
        <Wallet size={16} className="text-accent" />
        <span className="font-display text-[11.5px] tracking-[0.14em] whitespace-nowrap text-ink uppercase">Financial intelligence</span>
        <span className={`flex items-center gap-1 font-display text-[9.5px] tracking-[0.12em] whitespace-nowrap uppercase ${hasData ? 'text-[#3ddc84]' : 'text-faint'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${hasData ? 'bg-[#3ddc84]' : 'bg-faint'}`} />
          {err ? 'Unavailable' : !ov ? '…' : hasData ? 'Active' : 'No data'}
        </span>
        {hasData && (
        <button className="ml-auto rounded-sm p-1 text-muted hover:text-accent" onClick={toggleMask} title={mask ? 'Show amounts' : 'Hide amounts'} aria-label={mask ? 'Show amounts' : 'Hide amounts'}>
          {mask ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        )}
        {hasData && (
        <button className="flex shrink-0 items-center gap-1 rounded-sm border border-white/15 px-2 py-1 text-[11.5px] whitespace-nowrap text-ink/90 hover:border-[rgba(var(--accent-rgb),0.45)] hover:text-accent" onClick={() => openFinance('investments')}>
          Portfolio <ChevronRight size={13} />
        </button>
        )}
      </div>
      {err ? (
        <p className="text-[12.5px] text-crimson">{err}</p>
      ) : !hasData ? (
        <div className="rounded-sm border border-white/[0.07] p-3 text-[12.5px] text-muted">
          {ov ? 'No accounts yet. Add an account or import a statement and your net worth, trend and changes appear here, calculated from your own records.' : 'Loading…'}
          {ov && (
            <button className="hud-btn primary mt-2 block" onClick={() => openFinance('accounts')}>
              Add an account
            </button>
          )}
        </div>
      ) : (
        <div className="grid min-h-[120px] grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2.5">
          <div className="relative overflow-hidden rounded-sm border border-white/[0.07] p-3">
            <div className="flex items-baseline gap-2">
              <span className="data text-[26px] text-ink">{money(nw!.net.amount)}</span>
              {pct !== null && !mask && <span className={`text-[13px] ${pct >= 0 ? 'text-[#3ddc84]' : 'text-crimson'}`}>{`${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%`}</span>}
            </div>
            <div className="text-[10.5px] text-faint">net worth · {nw!.net.basis === 'confirmed' ? 'reported' : nw!.net.basis === 'manual' ? 'entered by you' : nw!.net.basis}</div>
            {hist.length >= 2 ? <Area values={hist.map((h) => h.net)} /> : <p className="mt-3 text-[11px] text-faint">The trend appears after two daily snapshots.</p>}
          </div>
          <div className="flex flex-col justify-center divide-y divide-white/[0.06] rounded-sm border border-white/[0.07] px-3">
            {(
              [
                ['Today', ch.today],
                ['This week', ch.week],
                ['This month', ch.month]
              ] as const
            ).map(([l, v]) => (
              <div key={l} className="flex justify-between py-2 text-[13px]">
                <span className="text-muted">{l}</span>
                <span className={`data ${v === null ? 'text-faint' : v >= 0 ? 'text-[#3ddc84]' : 'text-crimson'}`}>{money(v, true)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-4 gap-2">
        {tiles.map((t) => (
          <button key={t.label} onClick={() => openFinance(t.tab)} className="flex flex-col items-center gap-1.5 rounded-sm border border-white/[0.08] px-2 py-3 text-center text-[12.5px] text-ink/90 transition hover:border-[rgba(var(--accent-rgb),0.45)] hover:bg-[rgba(var(--accent-rgb),0.05)]">
            <span className="text-accent">{t.icon}</span>
            <span className="leading-tight">
              {t.label}
              {t.sub && <span className="block text-muted">{t.sub}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Small area chart of net worth (single series: no legend needed; values are the real snapshots). */
function Area({ values }: { values: number[] }) {
  const ref = useRef<SVGSVGElement>(null)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 46 - ((v - min) / span) * 40] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  return (
    <svg ref={ref} viewBox="0 0 100 50" preserveAspectRatio="none" className="mt-1 block h-16 w-full" aria-label="Net worth trend">
      <defs>
        <linearGradient id="nwfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,50 L0,50 Z`} fill="url(#nwfill)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Automations() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  useEffect(() => {
    const load = () => void call('jobs.list').then(setJobs, (e) => toast(errText(e), 'error'))
    load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [])
  const open = jobs?.filter((j) => !['completed', 'failed', 'cancelled'].includes(j.status)) ?? []
  const recent = jobs?.filter((j) => ['completed', 'failed'].includes(j.status)).slice(0, 5) ?? []
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-[13px] scroll-thin">
      <div className="mb-2 flex items-center">
        <Bot size={15} className="mr-2 text-accent" />
        <span className="font-display text-[12px] tracking-[0.16em] uppercase">Scheduled and background work</span>
        <button className="ml-auto text-[12px] text-muted hover:text-accent" onClick={() => useStore.setState({ workspace: 'intelligence' })}>
          Task Center →
        </button>
      </div>
      {!jobs ? (
        <p className="text-muted">Loading…</p>
      ) : !open.length && !recent.length ? (
        <p className="text-muted">No automations yet. Ask JARVIS to do something on a schedule, e.g. “every weekday at 8, summarise my unread email”.</p>
      ) : (
        <>
          {open.map((j) => (
            <div key={j.id} className="flex items-center gap-2 border-b border-white/5 py-1.5">
              <span className="min-w-0 flex-1 truncate">{j.title}</span>
              <span className={`text-[11px] uppercase ${j.status === 'awaiting_approval' ? 'text-amber' : j.status === 'running' ? 'text-accent' : 'text-muted'}`}>{j.status.replace(/_/g, ' ')}</span>
              <span className="data w-32 text-right text-[11.5px] text-faint">{j.runAt ? new Date(j.runAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>
            </div>
          ))}
          {recent.length > 0 && <div className="mt-2 mb-1 text-[11px] tracking-wider text-muted uppercase">Recent</div>}
          {recent.map((j) => (
            <div key={j.id} className="flex items-center gap-2 py-1 text-[12.5px]">
              <span className="min-w-0 flex-1 truncate text-ink/80">{j.title}</span>
              <span className={j.status === 'failed' ? 'text-crimson' : 'text-[#3ddc84]'}>{j.status}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
