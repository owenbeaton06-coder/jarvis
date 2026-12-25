// THE AUTONOMOUS INTELLIGENCE CENTRE. Nine sections over JARVIS's real systems. Only the open section is loaded,
// and it refreshes when something changes instead of on a timer.
import { useEffect, useRef, useState } from 'react'
import { Brain, FlaskConical, Gauge, History as Past, HeartPulse, Lightbulb, Target, Users, Workflow } from 'lucide-react'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { LookOnlyNote } from '../ops/LookOnly'
import { BAD, Dot, GOOD, Load, QUIET, useCentre, WARN, type Page } from './parts'
import { Command } from './Command'
import { Team } from './Team'
import { Work } from './Work'
import { Objectives } from './Objectives'
import { Strategy } from './Strategy'
import { Research } from './Research'
import { Diagnostics, History, Improve } from './Review'

const PAGES: [Page, string, typeof Gauge][] = [['command', 'Overview', Gauge], ['workforce', 'Agents', Users], ['tasks', 'Tasks', Workflow], ['objectives', 'Objectives', Target], ['strategy', 'Strategy', Brain], ['improve', 'Improvement', Lightbulb], ['research', 'Research', FlaskConical], ['history', 'History', Past], ['diagnostics', 'Diagnostics', HeartPulse]]
const STATE = { working: ['#5fe3ff', 'Working'], waiting: [WARN, 'Needs you'], idle: [GOOD, 'Ready'], paused: [QUIET, 'Paused'], off: [BAD, 'Off'] } as const
export function IntelligenceCentre() {
  const focus = useStore((s) => s.centreFocus)
  const [page, setPage] = useState<Page>(focus?.page ?? 'command'), [id, setId] = useState<string | null>(focus?.id ?? null)
  const [o, reload, err] = useCentre(() => call('ic.overview'))
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => { if (focus) { setPage(focus.page); setId(focus.id ?? null); top.current?.scrollTo({ top: 0 }) } }, [focus])
  const st = o ? STATE[o.state] : null
  return (
    <div className="ic-room flex min-h-0 flex-1 flex-col" data-testid="ic">
      <LookOnlyNote />
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-3">
        {st && o && <><span className="inline-flex items-center gap-2 text-[13px] text-muted" data-testid="ic-state"><Dot color={st[0]} live={o.state === 'working'} />{st[1]}</span><p className="min-w-0 text-[17px] text-ink" data-testid="ic-line">{o.line}</p></>}
      </header>
      <nav className="flex gap-1 overflow-x-auto border-b border-white/10 px-3 pt-2 scroll-thin" aria-label="Intelligence Centre">
        {PAGES.map(([k, l, Icon]) => <button key={k} onClick={() => { setPage(k); setId(null); top.current?.scrollTo({ top: 0 }) }} aria-current={page === k ? 'page' : undefined} data-testid={`ic-tab-${k}`} className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-[13px] ${page === k ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink'}`}><Icon size={14} aria-hidden />{l}{k === 'command' && !!o?.pending.length && <span className="rounded bg-white/10 px-1.5 text-[11.5px] tabular-nums text-ink">{o.pending.length}</span>}</button>)}
      </nav>
      <div ref={top} className="min-h-0 flex-1 overflow-y-auto p-3 scroll-thin" data-testid={`ic-page-${page}`}>
        {page === 'command' ? (o ? <Command o={o} reload={reload} /> : <Load err={err} />) : page === 'workforce' ? <Team /> : page === 'tasks' ? <Work /> : page === 'objectives' ? <Objectives id={id} /> : page === 'strategy' ? <Strategy id={id} /> : page === 'improve' ? <Improve /> : page === 'research' ? <Research id={id} /> : page === 'history' ? <History /> : <Diagnostics />}
      </div>
    </div>
  )
}
