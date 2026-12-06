// Tactics & Puzzles: themed sets from the bundled Lichess puzzle database, chosen at the learner's
// level. The solution stays on the backend until the attempt is over; the board accepts only legal
// moves; feedback explains the solution, why it works, what the learner's move did, the principle,
// and offers another position for the same concept.
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BrainCircuit, Flag, Lightbulb, Puzzle as PuzzleIcon, Sparkles, TrendingDown, TrendingUp } from 'lucide-react'
import type { ExerciseFeedback, PuzzleStepResult, PuzzleView } from '@shared/chess/types'
import { fenOf, fromFen, play } from '@shared/chess/game'
import { SKILL_LABEL } from '@shared/chess/skills'
import { Board } from './Board'
import { act, call, errText, goTo, Section, Source, toast, useChess, useGame } from './ui'

type Req = { set?: string; concept?: string; themes?: string[]; source?: 'puzzles' | 'lesson' | 'practice' | 'review' | 'daily'; context?: string; mode?: 'solve' | 'threat' }

export function Tactics({ concept, set }: { concept: string | null; set: string | null }) {
  const [sets] = useChess(() => call('chess.puzzleSets'))
  const [cur, setCur] = useState<Req>(concept ? { concept, source: 'review' } : { set: set ?? 'mixed' })
  const label = cur.concept ? `Review: ${cur.concept.replace(/_/g, ' ')}` : sets?.find((s) => s.id === cur.set)?.label ?? 'Mixed'
  return (
    <div className="grid gap-3 xl:grid-cols-[230px_1fr]">
      <Section title="Tactical training centre">
        <div className="space-y-0.5">
          {(sets ?? []).map((s) => (
            <button key={s.id} onClick={() => setCur({ set: s.id })} className={`flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-[12.5px] ${cur.set === s.id && !cur.concept ? 'bg-accent-soft text-accent' : 'text-ink/85 hover:bg-white/5'}`}>
              <span>{s.label}</span>
              <span className="text-[10.5px] text-faint" title={`${s.count} puzzles in the bank`}>{s.attempts ? `${s.solved}/${s.attempts}` : ''}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[10.5px] text-faint">Puzzles: Lichess open database (CC0), engine-verified by Lichess and re-checked by JARVIS’s rules engine (and your Stockfish when connected) before display.</p>
      </Section>
      <PuzzleTrainer key={JSON.stringify(cur)} req={cur} title={label} />
    </div>
  )
}

export function PuzzleTrainer({ req, title, onFinished, compact }: { req: Req; title?: string; onFinished?: (r: PuzzleStepResult) => void; compact?: boolean }) {
  const [pz, setPz] = useState<PuzzleView | null>(null)
  const [res, setRes] = useState<PuzzleStepResult | null>(null)
  const [hint, setHint] = useState<{ square: string; text: string; move?: string } | null>(null)
  const [wrongAt, setWrongAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const game = useGame()
  const timers = useRef<NodeJS.Timeout[]>([])
  const load = (r: Req = req) => {
    setRes(null)
    setHint(null)
    setWrongAt(null)
    setErr(null)
    setPz(null)
    call('chess.puzzleNext', r).then(
      (p) => {
        setPz(p)
        game.loadFen(p.fen)
        // The opponent's set-up move is played on the board first.
        timers.current.push(setTimeout(() => game.play(p.setup), 550))
      },
      (e) => setErr(errText(e))
    )
  }
  useEffect(() => {
    load()
    return () => timers.current.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const onMove = async (m: { uci: string }) => {
    if (!pz || res || busy) return
    const before = game.current()
    if (!game.play(m.uci)) return
    setBusy(true)
    try {
      const r = await call('chess.puzzleMove', pz.attemptId, m.uci)
      if (r.reply) timers.current.push(setTimeout(() => game.play(r.reply!), 380))
      if (!r.correct) {
        setWrongAt(m.uci.slice(2, 4))
        timers.current.push(setTimeout(() => game.load(before), 900))
      }
      if (r.done) {
        setRes(r)
        onFinished?.(r)
      }
    } catch (e) {
      toast(errText(e), 'error')
      game.load(before)
    } finally {
      setBusy(false)
    }
  }
  const askHint = async () => {
    if (!pz) return
    const h = await act(call('chess.puzzleHint', pz.attemptId))
    if (h) setHint(h)
  }
  const giveUp = async () => {
    if (!pz) return
    const r = await act(call('chess.puzzleGiveUp', pz.attemptId))
    if (r) {
      setRes(r)
      onFinished?.(r)
    }
  }
  const showSolution = () => {
    if (!pz || !res?.solution) return
    game.loadFen(pz.fen)
    game.play(pz.setup)
    res.solution.uci.forEach((u, i) => timers.current.push(setTimeout(() => game.play(u), 700 * (i + 1))))
  }
  if (err) return <Section title={title ?? 'Puzzle'}><p className="text-[13px] text-amber">{err}</p></Section>
  if (!pz) return <Section title={title ?? 'Puzzle'}><p className="text-[13px] text-faint">Choosing a puzzle at your level…</p></Section>
  return (
    <div className={`grid gap-3 ${compact ? '' : 'lg:grid-cols-[minmax(280px,560px)_1fr]'}`}>
      <div className="mx-auto w-full max-w-[560px]">
        <Board fen={game.fen} orientation={pz.side} movable={res ? null : pz.side} onMove={onMove} lastMove={game.last} squares={[...(hint ? [hint.square] : []), ...(wrongAt ? [wrongAt] : [])]} arrows={hint?.move ? [{ from: hint.move.slice(0, 2), to: hint.move.slice(2, 4), tone: 'info' }] : res?.solution && !res.solved ? [{ from: res.solution.uci[0].slice(0, 2), to: res.solution.uci[0].slice(2, 4), tone: 'good' }] : []} label="Puzzle board" />
      </div>
      <div className="space-y-3">
        <Section title={title ?? 'Puzzle'} right={<span className="data text-[11px] text-faint" title="Lichess puzzle rating (difficulty)">{pz.rating}</span>}>
          <div className="text-[14px] text-ink">{pz.objective}</div>
          <div className="mt-1 text-[11.5px] text-faint">{pz.why}</div>
          <div className="mt-1 text-[11px] text-faint">
            After {pz.setupSan}. {res ? `Themes: ${pz.themes.join(', ') || '—'}` : 'Theme hidden until you finish.'}
          </div>
          {hint && <div className="mt-2 rounded-sm border border-amber/30 bg-amber/[0.06] px-2 py-1.5 text-[12.5px] text-amber">{hint.text}</div>}
          {!res && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button className="hud-btn flex items-center gap-1" onClick={askHint} disabled={busy || (hint?.move !== undefined)}>
                <Lightbulb size={13} /> {hint ? 'Show the move' : 'Hint'}
              </button>
              <button className="hud-btn flex items-center gap-1" onClick={giveUp} disabled={busy}>
                <Flag size={13} /> Show solution
              </button>
            </div>
          )}
          <p className="mt-2 text-[10.5px] text-faint">{pz.source}</p>
        </Section>
        {res && res.feedback && (
          <Feedback fb={res.feedback} solved={!!res.solved} rating={res.ratingChange} onReplay={showSolution} onNext={() => load(res.feedback!.next ? { concept: res.feedback!.next.concept, source: req.source } : req)} onSame={() => load()} fen={(() => { const g = play(fromFen(pz.fen), pz.setup); return g ? fenOf(g) : pz.fen })()} />
        )}
      </div>
    </div>
  )
}

export function Feedback({ fb, solved, rating, onReplay, onNext, onSame, fen }: { fb: ExerciseFeedback; solved: boolean; rating?: { skill: keyof typeof SKILL_LABEL; before: number; after: number }[]; onReplay?: () => void; onNext?: () => void; onSame?: () => void; fen?: string }) {
  return (
    <Section title={solved ? 'Solved' : 'Not solved'} right={<Source kind={fb.source === 'engine' ? 'engine' : fb.source === 'ai' ? 'ai' : 'board'} />}>
      <div className={`mb-2 flex items-center gap-2 text-[14px] ${solved ? 'text-[#3ddc84]' : 'text-amber'}`}>
        <Sparkles size={15} /> {solved ? 'Correct.' : 'Not this time.'}
      </div>
      <dl className="space-y-2 text-[12.5px]">
        <div>
          <dt className="hud-label !text-[9.5px]">1 · The correct continuation</dt>
          <dd className="font-mono text-ink">{fb.solution.join(' ')}</dd>
        </div>
        <div>
          <dt className="hud-label !text-[9.5px]">2 · Why it works</dt>
          <dd className="text-ink/90">{fb.why}</dd>
          {fb.engine && (fb.engine.score || fb.engine.bestSan) && <dd className="mt-0.5 text-[11.5px] text-faint">Stockfish: best {fb.engine.bestSan ?? '—'}{fb.engine.score ? ` (${fb.engine.score})` : ''}{fb.engine.yourScore ? ` · after your move ${fb.engine.yourScore}` : ''}</dd>}
        </div>
        {fb.yourMove && (
          <div>
            <dt className="hud-label !text-[9.5px]">3 · Your move</dt>
            <dd className="text-ink/90">{fb.yourMove}</dd>
          </div>
        )}
        {fb.principle && (
          <div>
            <dt className="hud-label !text-[9.5px]">4 · Remember</dt>
            <dd className="text-ink/90">{fb.principle}</dd>
          </div>
        )}
      </dl>
      {rating && rating.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-faint">
          {rating.map((r) => (
            <span key={r.skill} className="flex items-center gap-1" title="Training rating — JARVIS estimate, not official">
              {r.after >= r.before ? <TrendingUp size={11} className="text-[#3ddc84]" /> : <TrendingDown size={11} className="text-amber" />}
              {SKILL_LABEL[r.skill]} {r.before} → {r.after}
            </span>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {onReplay && <button className="hud-btn !text-[11px]" onClick={onReplay}>Replay solution</button>}
        {onNext && (
          <button className="hud-btn primary flex items-center gap-1 !text-[11px]" onClick={onNext}>
            <ArrowRight size={12} /> {fb.next ? `5 · ${fb.next.label}` : 'Next puzzle'}
          </button>
        )}
        {onSame && fb.next && <button className="hud-btn !text-[11px]" onClick={onSame}>Different theme</button>}
        {fen && (
          <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => goTo(`tutor:${fen}`)}>
            <BrainCircuit size={12} /> Ask the tutor
          </button>
        )}
      </div>
    </Section>
  )
}

export const PuzzleIconEl = PuzzleIcon
