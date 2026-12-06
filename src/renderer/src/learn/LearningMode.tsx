// Learning Mode: a horizontal bar of subjects/activities. Each activity opens its own workspace in
// place, inside the main JARVIS window. New activities register here.
import { lazy, Suspense, type ReactNode } from 'react'
import { Crown, Sparkles } from 'lucide-react'
import { useStore } from '../state/store'
import { LearnMode } from './LearnMode'

const ChessAcademy = lazy(() => import('../chess/ChessAcademy').then((m) => ({ default: m.ChessAcademy })))

const ACTIVITIES: { id: 'visual' | 'chess'; label: string; icon: ReactNode; blurb: string }[] = [
  { id: 'visual', label: 'Visual Lessons', icon: <Sparkles size={13} />, blurb: 'Interactive visual explanations of any topic' },
  { id: 'chess', label: 'Chess Academy', icon: <Crown size={13} />, blurb: 'Adaptive chess training with your Stockfish' }
]

export function LearningMode() {
  const act = useStore((s) => s.learnActivity)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[rgba(var(--accent-rgb),0.1)] px-3 py-1.5 scroll-thin" role="tablist" aria-label="Learning activities">
        {ACTIVITIES.map((a) => (
          <button
            key={a.id}
            role="tab"
            aria-selected={act === a.id}
            title={a.blurb}
            onClick={() => useStore.setState({ learnActivity: a.id })}
            className={`flex shrink-0 items-center gap-1.5 rounded-sm px-3 py-1.5 font-display text-[10.5px] tracking-[0.14em] uppercase transition-colors ${act === a.id ? 'bg-accent-soft text-accent shadow-[inset_0_-2px_0_rgba(var(--accent-rgb),0.8)]' : 'text-muted hover:bg-white/[0.04] hover:text-ink'}`}
          >
            {a.icon}
            {a.label}
          </button>
        ))}
      </nav>
      {act === 'chess' ? (
        <Suspense fallback={<div className="p-6 text-[13px] text-faint">Loading Chess Academy…</div>}>
          <ChessAcademy />
        </Suspense>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          <LearnMode />
        </div>
      )}
    </div>
  )
}
