// Placement assessment: adaptive questions and positions across rules, tactics, openings, positional
// play, calculation, endgames, checkmates and threat recognition. Answers are checked on the backend;
// the result is a skill profile with confidence — never presented as an official rating.
import { useEffect, useState } from 'react'
import { ArrowRight, Target } from 'lucide-react'
import { AREA_LABEL, type AssessmentAnswer, type AssessmentItemView } from '@shared/chess/types'
import { Board } from './Board'
import { call, errText, goTo, Section, toast, useGame } from './ui'

export function Assessment() {
  const [item, setItem] = useState<AssessmentItemView | null>(null)
  const [ans, setAns] = useState<AssessmentAnswer | null>(null)
  const [started, setStarted] = useState(false)
  const [busy, setBusy] = useState(false)
  const game = useGame()
  useEffect(() => {
    void call('chess.assessmentCurrent').then((c) => c && (setItem(c), setStarted(true)))
  }, [])
  useEffect(() => {
    if (!item?.fen) return
    game.loadFen(item.fen)
    if (item.setup) {
      const t = setTimeout(() => game.play(item.setup!), 500)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.index, item?.assessmentId])
  const start = async () => {
    try {
      setItem(await call('chess.assessmentStart'))
      setStarted(true)
      setAns(null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const submit = async (a: { uci?: string; option?: number }) => {
    if (!item || ans || busy) return
    setBusy(true)
    try {
      setAns(await call('chess.assessmentAnswer', item.assessmentId, a))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const next = () => {
    if (!ans) return
    if (ans.next) setItem(ans.next)
    setAns(ans.done ? ans : null)
  }
  if (!started)
    return (
      <Section title="Placement assessment">
        <div className="flex gap-3">
          <Target size={26} className="shrink-0 text-accent" />
          <div className="space-y-2 text-[13px] text-ink/90">
            <p>Your level is unknown, so JARVIS does not assume you are a beginner or an expert. This adaptive assessment has 18 items — questions and real positions — in eight areas: rules, tactics, opening principles, positional understanding, calculation, endgames, checkmate patterns and threat recognition. Questions get harder after correct answers and easier after misses.</p>
            <p className="text-muted">Take your time; there is no clock. The result is a set of training ratings with confidence ranges — JARVIS’s own estimates, not FIDE ratings — which keep updating as you train.</p>
            <button className="hud-btn primary" onClick={start}>Begin</button>
          </div>
        </div>
      </Section>
    )
  if (ans?.done && ans.result)
    return (
      <Section title="Assessment complete">
        <div className="space-y-3 text-[13px]">
          <div className="grid gap-1 md:grid-cols-2">{ans.result.summary.map((s, i) => <div key={i} className="text-ink/90">{s}</div>)}</div>
          <div>
            <div className="hud-label mb-1 !text-[9.5px]">Starting skill estimates</div>
            {ans.result.skills.map((s) => (
              <div key={s.skill} className="flex justify-between border-b border-white/5 py-0.5 text-[12.5px]">
                <span>{s.label}</span>
                <span className="data">{s.shown !== null ? `${s.shown} (±${2 * s.rd}, ${s.confidence} confidence)` : 'not enough evidence yet'}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button className="hud-btn primary" onClick={() => goTo(`lessons:${ans.result!.recommended[0]}`)}>Start the recommended lesson</button>
            <button className="hud-btn" onClick={() => goTo('overview')}>Back to overview</button>
          </div>
        </div>
      </Section>
    )
  if (!item) return <div className="text-[13px] text-faint">Preparing…</div>
  const side = item.orientation
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(300px,540px)_1fr]">
      {item.fen ? <Board fen={game.fen} orientation={side} movable={item.kind !== 'choice' && !ans && !busy ? game.turn : null} onMove={(m) => (game.play(m.uci), submit({ uci: m.uci }))} lastMove={game.last} label="Assessment position" /> : <div className="hidden xl:block" />}
      <Section title={`Question ${item.index + 1} of ${item.total} · ${AREA_LABEL[item.area]}`}>
        <div className="mb-2 h-1 rounded-full bg-white/10"><div className="h-1 rounded-full bg-accent" style={{ width: `${(item.index / item.total) * 100}%` }} /></div>
        <div className="text-[14px] text-ink">{item.prompt}</div>
        {item.kind !== 'choice' && !ans && <p className="mt-1 text-[11.5px] text-faint">Play the move on the board.</p>}
        {item.options && (
          <div className="mt-3 space-y-1.5">
            {item.options.map((o, i) => (
              <button key={i} disabled={!!ans || busy} onClick={() => submit({ option: i })} className="block w-full rounded-sm border border-white/10 px-3 py-2 text-left text-[13px] hover:border-[rgba(var(--accent-rgb),0.45)] disabled:opacity-70">
                {o}
              </button>
            ))}
          </div>
        )}
        {ans && (
          <div className={`mt-3 rounded-sm border px-3 py-2 text-[13px] ${ans.correct ? 'border-[#3ddc84]/30 text-[#3ddc84]' : 'border-amber/30 text-amber'}`}>
            {ans.correct ? 'Correct.' : `Not quite — the answer was ${ans.answer}.`}
            <div className="mt-1 text-ink/90">{ans.explain}</div>
          </div>
        )}
        {ans && (
          <button className="hud-btn primary mt-3 flex items-center gap-1" onClick={next}>
            {ans.done ? 'See results' : 'Next'} <ArrowRight size={13} />
          </button>
        )}
      </Section>
    </div>
  )
}
