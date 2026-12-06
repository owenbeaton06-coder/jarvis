// CHESS ACADEMY — a Learning Mode activity. A workspace inside JARVIS with its own sections; the
// overview shows what matters today (the plan, the next lesson, weaknesses), not every statistic.
import { useEffect, useState, type ReactNode } from 'react'
import { BookOpen, BrainCircuit, CalendarCheck, ChevronRight, Cpu, Crown, Flag, Gauge, GraduationCap, Library, LineChart, Puzzle, Swords, Target, Trophy } from 'lucide-react'
import type { ChessOverview, DailyItem } from '@shared/chess/types'
import { useStore } from '../state/store'
import { act, call, EngineChip, goTo, Section, useChess } from './ui'
import { Tutor } from './Tutor'
import { Lessons } from './Lessons'
import { Openings } from './Openings'
import { Tactics } from './Tactics'
import { Practice } from './Practice'
import { Analysis } from './Analysis'
import { LibraryView } from './Library'
import { Progress } from './Progress'
import { EngineSettings } from './Engine'
import { Assessment } from './Assessment'

export type ChessSection = 'overview' | 'tutor' | 'lessons' | 'openings' | 'tactics' | 'practice' | 'analysis' | 'endgames' | 'library' | 'progress' | 'engine' | 'assessment' | 'play'

const NAV: { id: ChessSection; label: string; icon: ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <Gauge size={15} /> },
  { id: 'tutor', label: 'Chess Tutor', icon: <BrainCircuit size={15} /> },
  { id: 'lessons', label: 'Lessons', icon: <GraduationCap size={15} /> },
  { id: 'openings', label: 'Openings', icon: <BookOpen size={15} /> },
  { id: 'tactics', label: 'Tactics & Puzzles', icon: <Puzzle size={15} /> },
  { id: 'practice', label: 'Practice', icon: <Swords size={15} /> },
  { id: 'analysis', label: 'Game Analysis', icon: <LineChart size={15} /> },
  { id: 'endgames', label: 'Endgames', icon: <Flag size={15} /> },
  { id: 'library', label: 'Chess Library', icon: <Library size={15} /> },
  { id: 'progress', label: 'Progress & Stats', icon: <Trophy size={15} /> },
  { id: 'engine', label: 'Engine Settings', icon: <Cpu size={15} /> }
]

export function ChessAcademy() {
  const focus = useStore((s) => s.chessFocus)
  const [sec, setSec] = useState<ChessSection>('overview')
  const [arg, setArg] = useState<string | null>(null)
  const [eng] = useChess(() => call('chess.engineStatus'))
  useEffect(() => {
    if (!focus) return
    const [s, ...rest] = focus.split(':')
    const a = rest.join(':') || null
    if (NAV.some((n) => n.id === s) || s === 'assessment' || s === 'play') {
      setSec(s as ChessSection)
      setArg(a)
    }
    useStore.setState({ chessFocus: null })
  }, [focus])
  const section = sec === 'play' ? 'practice' : sec
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="flex w-[196px] shrink-0 flex-col border-r border-[rgba(var(--accent-rgb),0.1)] px-2 py-3" aria-label="Chess Academy">
        <div className="flex items-center gap-2 px-2 pb-3">
          <Crown size={18} className="text-accent" />
          <div>
            <div className="font-display text-[11px] tracking-[0.24em] text-accent uppercase">Chess</div>
            <div className="text-[10.5px] text-faint">Academy</div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => (setSec(n.id), setArg(null))} data-active={section === n.id} className="arc-nav-item" aria-current={section === n.id ? 'page' : undefined}>
              {n.icon}
              <span className="flex-1">{n.label}</span>
            </button>
          ))}
        </div>
        <div className="px-1 pt-2">
          <EngineChip st={eng} onOpen={() => setSec('engine')} />
        </div>
      </nav>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 scroll-thin" key={`${sec}:${arg ?? ''}`} style={{ animation: 'fadeIn .18s ease-out' }}>
        {sec === 'overview' && <Overview />}
        {sec === 'tutor' && <Tutor initialFen={arg} />}
        {sec === 'lessons' && <Lessons endgames={false} open={arg} />}
        {sec === 'endgames' && <Lessons endgames open={arg} />}
        {sec === 'openings' && <Openings />}
        {sec === 'tactics' && <Tactics concept={arg?.startsWith('concept=') ? arg.slice(8) : null} set={arg && !arg.startsWith('concept=') ? arg : null} />}
        {(sec === 'practice' || sec === 'play') && <Practice tab={sec === 'play' ? 'play' : (arg as 'play' | 'guided' | null)} />}
        {sec === 'analysis' && <Analysis openId={arg ? Number(arg) : null} />}
        {sec === 'library' && <LibraryView />}
        {sec === 'progress' && <Progress />}
        {sec === 'engine' && <EngineSettings />}
        {sec === 'assessment' && <Assessment />}
      </div>
    </div>
  )
}

/** Opens what a daily-plan item points at. */
export function openTarget(t: string) {
  if (t === 'assessment') return goTo('assessment')
  if (t === 'puzzles') return goTo('tactics')
  if (t === 'play') return goTo('play')
  if (t.startsWith('concept:')) return goTo(`tactics:concept=${t.slice(8)}`)
  if (t.startsWith('lesson:')) return goTo(`${t.slice(7).startsWith('eg-') ? 'endgames' : 'lessons'}:${t.slice(7)}`)
  if (t.startsWith('game:')) return goTo(`analysis:${t.slice(5)}`)
  if (t.startsWith('repertoire:')) return goTo('openings')
}

function Overview() {
  const [o] = useChess<ChessOverview>(() => call('chess.overview'))
  if (!o) return <div className="text-[13px] text-faint">Loading…</div>
  const p = o.profile
  const known = p.skills.filter((s) => s.shown !== null)
  const ready = o.engine.state === 'ready' || o.engine.state === 'busy'
  return (
    <div className="space-y-3">
      {!p.assessed && (
        <div className="flex flex-wrap items-center gap-3 rounded-[3px] border border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.06)] p-4">
          <Target size={22} className="text-accent" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">Your level is not known yet</div>
            <div className="mt-0.5 text-[13px] text-muted">A short adaptive assessment (about 15 minutes, 18 questions and positions) sets your starting skill estimates for rules, tactics, openings, positional play, calculation, endgames, checkmates and threats. Everything else adapts from there.</div>
          </div>
          <button className="hud-btn primary" onClick={() => goTo('assessment')}>
            Start the assessment
          </button>
        </div>
      )}
      <div className="grid gap-3 xl:grid-cols-[1.25fr_1fr]">
        <Section title="Today’s training" right={<span className="text-[11px] text-faint">{o.plan.available ? `${o.plan.available} min available` : 'rest day'}</span>}>
          <p className="mb-2 text-[12px] text-faint">{o.plan.note}</p>
          {o.plan.items.map((it) => (
            <PlanItem key={it.id} it={it} />
          ))}
          {!o.plan.items.length && <p className="text-[13px] text-muted">Nothing planned. Set your training time in Progress → Availability.</p>}
        </Section>
        <Section title="Skill profile" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => goTo('progress')}>Details</button>}>
          {known.length ? (
            <div className="space-y-1.5">
              {p.skills.map((s) => (
                <div key={s.skill} className="grid grid-cols-[1fr_auto] items-center gap-2 text-[12.5px]" title={s.range ? `95% range ${s.range[0]}–${s.range[1]} from ${s.n} exercises` : 'Not enough evidence yet'}>
                  <div>
                    <div className="text-ink/90">{s.label}</div>
                    <div className="mt-0.5 h-1 rounded-full bg-white/[0.06]">
                      {s.shown !== null && <div className="h-1 rounded-full bg-accent" style={{ width: `${Math.max(4, Math.min(100, ((s.shown - 400) / 2200) * 100))}%`, opacity: s.confidence === 'high' ? 1 : s.confidence === 'medium' ? 0.75 : 0.5 }} />}
                    </div>
                  </div>
                  <div className="data w-20 text-right text-[13px]">{s.shown !== null ? <>{s.shown}<span className="text-[10px] text-faint"> ±{2 * s.rd}</span></> : <span className="text-[11px] text-faint">—</span>}</div>
                </div>
              ))}
              <p className="pt-1 text-[10.5px] text-faint">{p.note}</p>
            </div>
          ) : (
            <p className="text-[13px] text-muted">No estimates yet — they appear after the assessment or a few exercises. Training ratings are JARVIS’s own estimates, not FIDE ratings.</p>
          )}
        </Section>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Section title="Continue learning">
          {o.continueLesson ? (
            <button className="w-full text-left" onClick={() => goTo(`${o.continueLesson!.endgame ? 'endgames' : 'lessons'}:${o.continueLesson!.id}`)}>
              <div className="text-[13.5px] text-ink hover:text-accent">{o.continueLesson.title}</div>
              <div className="text-[11.5px] text-faint">
                {o.continueLesson.track} · {o.continueLesson.minutes} min · {o.continueLesson.progress.status === 'in_progress' ? 'in progress' : o.continueLesson.reason}
              </div>
            </button>
          ) : (
            <p className="text-[12.5px] text-muted">All caught up.</p>
          )}
        </Section>
        <Section title="Recurring weaknesses">
          {o.weaknesses.filter((w) => w.status === 'active').slice(0, 3).map((w) => (
            <button key={w.concept} className="block w-full py-0.5 text-left text-[12.5px]" onClick={() => goTo(`tactics:concept=${w.concept}`)}>
              <span className="text-amber">{w.label}</span> <span className="text-faint">· {w.recent}</span>
            </button>
          ))}
          {!o.weaknesses.some((w) => w.status === 'active') && <p className="text-[12.5px] text-muted">None detected yet. JARVIS flags a concept after repeated misses.</p>}
        </Section>
        <Section title="This week">
          <div className="grid grid-cols-2 gap-y-1 text-[12.5px]">
            <span className="text-faint">Training</span>
            <span className="data text-right">{o.week.minutes} min</span>
            <span className="text-faint">Puzzles</span>
            <span className="data text-right">
              {o.week.solved}/{o.week.puzzles}
            </span>
            <span className="text-faint">Lessons</span>
            <span className="data text-right">{o.week.lessons}</span>
            <span className="text-faint">Games</span>
            <span className="data text-right">{o.week.games}</span>
          </div>
        </Section>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Section title="Quick start">
          <div className="grid grid-cols-2 gap-2">
            {[
              { l: 'Play Stockfish', s: 'play', i: <Swords size={14} /> },
              { l: 'Solve puzzles', s: 'tactics', i: <Puzzle size={14} /> },
              { l: 'Ask the tutor', s: 'tutor', i: <BrainCircuit size={14} /> },
              { l: 'Analyse a game', s: 'analysis', i: <LineChart size={14} /> }
            ].map((q) => (
              <button key={q.s} className="hud-btn flex items-center justify-center gap-1.5" onClick={() => goTo(q.s)}>
                {q.i} {q.l}
              </button>
            ))}
          </div>
        </Section>
        <Section title="Engine">
          {ready ? (
            <p className="text-[12.5px] text-muted">
              <span className="text-[#3ddc84]">{o.engine.name}</span> is connected. Engine analysis, game review and evaluation exercises are available.
            </p>
          ) : (
            <div className="space-y-2 text-[12.5px]">
              <p className="text-muted">Stockfish is not connected. Lessons, puzzles and the tutor still work; engine analysis is unavailable until you connect your Stockfish.</p>
              {o.engine.error && <p className="text-amber">{o.engine.error}</p>}
              <button className="hud-btn !text-[11px]" onClick={() => goTo('engine')}>
                Open Engine Settings
              </button>
            </div>
          )}
        </Section>
      </div>
      {o.recentGames.length > 0 && (
        <Section title="Recent games">
          {o.recentGames.map((g) => (
            <button key={g.id} className="flex w-full items-center gap-2 border-b border-white/5 py-1.5 text-left text-[12.5px] last:border-0 hover:text-accent" onClick={() => goTo(`analysis:${g.id}`)}>
              <span className="flex-1 truncate">
                {g.white} – {g.black}
              </span>
              <span className="data">{g.result}</span>
              <span className="w-28 truncate text-faint">{g.opening ?? ''}</span>
              <span className="w-24 text-right text-[11px] text-faint">{g.analysed === 'done' ? `acc ${g.userColor ? g.accuracy?.[g.userColor] ?? '—' : '—'}%` : g.analysed === 'running' ? 'analysing…' : 'not analysed'}</span>
              <ChevronRight size={13} />
            </button>
          ))}
        </Section>
      )}
    </div>
  )
}

function PlanItem({ it }: { it: DailyItem }) {
  return (
    <button onClick={() => openTarget(it.target)} className={`group flex w-full items-start gap-2.5 rounded-sm px-1.5 py-1.5 text-left hover:bg-white/[0.03] ${it.done ? 'opacity-60' : ''}`}>
      <CalendarCheck size={14} className={`mt-0.5 shrink-0 ${it.done ? 'text-[#3ddc84]' : 'text-accent'}`} />
      <div className="min-w-0 flex-1">
        <div className={`text-[13px] ${it.done ? 'text-muted line-through' : 'text-ink group-hover:text-accent'}`}>{it.title}</div>
        <div className="text-[11.5px] text-faint">{it.why}</div>
      </div>
      <span className="shrink-0 text-[11px] text-faint">{it.minutes} min</span>
    </button>
  )
}

export const refreshPlan = () => act(call('chess.dailyPlan', true))
