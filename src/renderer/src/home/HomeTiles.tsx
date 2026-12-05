// Compact home-screen tiles: System Intelligence (health beyond the CPU/RAM/battery readouts already
// on screen), the Financial Intelligence shortcut (never shows balances), and Automations.
import { useEffect, useState, type ReactNode } from 'react'
import { Bot, ChevronRight, Cpu, Maximize2, Wallet } from 'lucide-react'
import type { Job } from '@shared/jobs'
import type { SystemDetail } from '@shared/system'
import { fmtBytes } from '../lib/format'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { openFinance } from '../finance/FinanceCard'

export const openSystem = () => useStore.setState({ centerView: 'system', workspace: null, financeOverlay: false })

function Tile({ icon, title, status, tone, children, onClick, actions }: { icon: ReactNode; title: string; status?: string; tone?: 'ok' | 'warn' | 'bad' | 'off'; children?: ReactNode; onClick: () => void; actions?: ReactNode }) {
  const color = tone === 'bad' ? 'var(--color-crimson)' : tone === 'warn' ? 'var(--color-amber)' : tone === 'off' ? 'var(--color-faint)' : 'var(--accent)'
  return (
    <section className="hud-panel group flex min-h-0 flex-col px-3 py-2">
      <button className="flex w-full items-center gap-2 text-left" onClick={onClick}>
        <span className="text-accent">{icon}</span>
        <span className="font-display text-[10.5px] tracking-[0.18em] text-ink uppercase">{title}</span>
        {status && (
          <span className="ml-auto flex items-center gap-1 text-[10px] tracking-wider uppercase" style={{ color }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
            {status}
          </span>
        )}
        <ChevronRight size={13} className={`text-muted transition group-hover:text-accent ${status ? '' : 'ml-auto'}`} />
      </button>
      {children && <div className="mt-1 min-w-0 text-[11.5px] text-muted">{children}</div>}
      {actions && <div className="mt-1.5 flex gap-1.5">{actions}</div>}
    </section>
  )
}

export function SystemTile() {
  const [d, setD] = useState<SystemDetail | null>(null)
  const paused = useStore((s) => s.settings?.monitor.paused)
  useEffect(() => {
    let alive = true
    const load = () => void call('system.detail').then((x) => alive && setD(x), () => undefined)
    load()
    const t = setInterval(load, 30_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  const warn = d && (d.memory.pressure === 'warning' || (d.thermal.pressure !== null && d.thermal.pressure !== 'nominal') || (d.storage.available !== null && d.storage.available < 10 * 1024 ** 3))
  const bad = d?.memory.pressure === 'critical'
  return (
    <Tile icon={<Cpu size={13} />} title="System Intelligence" status={paused ? 'Paused' : !d ? '…' : bad ? 'Critical' : warn ? 'Check' : 'Normal'} tone={paused ? 'off' : bad ? 'bad' : warn ? 'warn' : 'ok'} onClick={openSystem}>
      {d ? (
        <div className="grid grid-cols-2 gap-x-2">
          <span className="truncate">Pressure {d.memory.pressure ?? '—'}</span>
          <span className="truncate">GPU {d.gpu.utilization ?? '—'}%</span>
          <span className="truncate">{d.storage.available !== null ? `${fmtBytes(d.storage.available)} free` : 'storage —'}</span>
          <span className="truncate">Thermal {d.thermal.pressure ?? '—'}</span>
        </div>
      ) : (
        'Reading…'
      )}
    </Tile>
  )
}

/** Shortcut only: no balances on the home screen; data loads when you open a view. */
export function FinanceTile() {
  return (
    <Tile
      icon={<Wallet size={13} />}
      title="Financial Intelligence"
      onClick={() => useStore.setState({ financeOverlay: true })}
      actions={
        <>
          <button className="rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" onClick={() => useStore.setState({ financeOverlay: true })}>
            Quick view
          </button>
          <button className="flex items-center gap-1 rounded-sm border border-white/10 px-1.5 py-0.5 text-[11px] text-muted hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" onClick={() => openFinance()}>
            <Maximize2 size={10} /> Full workspace
          </button>
        </>
      }
    >
      Accounts, spending, budgets, investments, reports.
    </Tile>
  )
}

export function AutomationTile() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => {
      void call('jobs.list', ['awaiting_approval', 'scheduled', 'queued', 'running', 'waiting_external', 'waiting_mac']).then((j) => alive && setJobs(j), () => undefined)
      void call('jobs.status').then((s) => alive && setPaused(s.paused), () => undefined)
    }
    load()
    const t = setInterval(load, 30_000)
    const off = window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'branches' && load())
    return () => {
      alive = false
      clearInterval(t)
      off()
    }
  }, [])
  const waiting = jobs?.filter((j) => j.status === 'awaiting_approval').length ?? 0
  const running = jobs?.filter((j) => j.status === 'running').length ?? 0
  const next = jobs?.filter((j) => j.runAt && j.status === 'scheduled').sort((a, b) => a.runAt!.localeCompare(b.runAt!))[0]
  return (
    <Tile
      icon={<Bot size={13} />}
      title="Automations"
      status={paused ? 'Paused' : waiting ? `${waiting} waiting` : running ? 'Running' : jobs ? `${jobs.length} scheduled` : '…'}
      tone={paused ? 'off' : waiting ? 'warn' : 'ok'}
      onClick={() => useStore.setState({ workspace: 'intelligence' })}
    >
      {next ? (
        <span className="block truncate">
          Next: {next.title} · {new Date(next.runAt!).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
        </span>
      ) : (
        'No scheduled jobs.'
      )}
    </Tile>
  )
}
