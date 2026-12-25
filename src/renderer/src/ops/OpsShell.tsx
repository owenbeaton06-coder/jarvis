// COMMAND CENTRE: today, everything running, everything that happened, workflows and JARVIS's own health.
import { lazy, Suspense, useEffect, useState } from 'react'
import { useStore } from '../state/store'
import { CommandCentre } from '../command/CommandCentre'
import type { OpsTab } from './nav'
const Operations = lazy(() => import('./Operations').then((m) => ({ default: m.Operations })))
const TimelineView = lazy(() => import('./TimelineView').then((m) => ({ default: m.TimelineView })))
import { LookOnlyNote, onMac, WorkflowsView } from './LookOnly'

const Workflows = lazy(() => import('./Workflows').then((m) => ({ default: m.Workflows })))
const Health = lazy(() => import('./Health').then((m) => ({ default: m.Health })))

const TABS: [OpsTab, string][] = [['today', 'Today'], ['ops', 'Operations'], ['timeline', 'Timeline'], ['flows', 'Workflows'], ['health', 'App Health']]
export function OpsShell() {
  const focus = useStore((s) => s.commandFocus)
  const tab = ((focus?.tab ?? 'today').split(':')[0] as OpsTab)
  const [arg, setArg] = useState<string | null>(null)
  useEffect(() => { setArg(focus?.tab.includes(':') ? focus.tab.slice(focus.tab.indexOf(':') + 1) : null) }, [focus])
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="ops-shell">
      <nav className="flex shrink-0 flex-wrap gap-x-0.5 border-b border-white/10 px-3 py-1.5 text-[12px]" aria-label="Command Centre sections">
        {TABS.map(([id, l]) => <button key={id} data-testid={`ops-tab-${id}`} aria-current={tab === id ? 'page' : undefined} className={`rounded px-2 py-1 ${tab === id ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'}`} onClick={() => useStore.setState({ commandFocus: { tab: id, at: Date.now() } })}>{l}</button>)}
      </nav>
      {tab !== 'today' && <LookOnlyNote />}
      {tab === 'today' ? <CommandCentre /> : (
        <Suspense fallback={<div className="p-6 text-[13px] text-muted">Loading…</div>}>
          {tab === 'ops' ? <Operations /> : tab === 'timeline' ? <TimelineView /> : tab === 'flows' ? (onMac() ? <Workflows open={arg} /> : <WorkflowsView />) : <Health />}
        </Suspense>
      )}
    </div>
  )
}
