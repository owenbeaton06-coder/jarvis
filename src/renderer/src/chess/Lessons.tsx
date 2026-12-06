// Structured lessons and the Endgame Academy: a curriculum with prerequisites and progress, and a
// lesson player for explanations, positions, demonstrations, exercises (checked on the backend),
// questions, practice sets drawn at the learner's level, and play-it-out goals against the engine.
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Circle, CircleDot, Lightbulb, Lock, Pause, Play, RotateCcw, Sparkles } from 'lucide-react'
import type { Lesson, LessonStep } from '@shared/chess/curriculum'
import type { LessonListItem, LessonProgressView } from '@shared/chess/types'
import { fenOf, fromFen, play } from '@shared/chess/game'
import { replay, START_FEN } from '@shared/chess/rules'
import { Board } from './Board'
import { PuzzleTrainer } from './Tactics'
import { act, call, errText, Md, Section, Source, StatusLine, toast, useChess, useGame } from './ui'

export function Lessons({ endgames, open }: { endgames: boolean; open: string | null }) {
  const [list] = useChess(() => call('chess.lessons'))
  const [cur, setCur] = useState<string | null>(open)
  if (cur) return <LessonPlayer id={cur} onClose={() => setCur(null)} />
  const items = (list ?? []).filter((l) => l.endgame === endgames)
  const tracks = [...new Set(items.map((l) => l.track))]
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-muted">
        {endgames ? 'Endgame Academy: explanation, position, demonstration and an exercise you play out against the engine — judged by the actual result on the board.' : 'The structured curriculum. Recommended lessons follow your level and recurring weaknesses; prerequisites are suggestions, never locks.'}
      </p>
      {tracks.map((t) => (
        <Section key={t} title={t}>
          <div className="grid gap-2 md:grid-cols-2">
            {items.filter((l) => l.track === t).map((l) => <LessonCard key={l.id} l={l} onOpen={() => setCur(l.id)} />)}
          </div>
        </Section>
      ))}
    </div>
  )
}

function LessonCard({ l, onOpen }: { l: LessonListItem; onOpen: () => void }) {
  const st = l.progress.status
  const missing = l.prerequisites.filter((p) => !p.done)
  return (
    <button onClick={onOpen} className={`rounded-sm border p-3 text-left transition-colors hover:border-[rgba(var(--accent-rgb),0.45)] ${l.recommended ? 'border-[rgba(var(--accent-rgb),0.35)] bg-[rgba(var(--accent-rgb),0.04)]' : 'border-white/[0.07]'}`}>
      <div className="flex items-center gap-2">
        {st === 'completed' ? <CheckCircle2 size={14} className="text-[#3ddc84]" /> : st === 'in_progress' ? <CircleDot size={14} className="text-amber" /> : <Circle size={14} className="text-faint" />}
        <span className="flex-1 text-[13.5px] text-ink">{l.title}</span>
        <span className="text-[10.5px] text-faint">L{l.level} · {l.minutes} min</span>
      </div>
      <div className="mt-1 text-[12px] text-muted">{l.summary}</div>
      {l.reason && <div className="mt-1 text-[11px] text-accent">{l.reason}</div>}
      {missing.length > 0 && st !== 'completed' && (
        <div className="mt-1 flex items-center gap-1 text-[10.5px] text-faint">
          <Lock size={10} /> Recommended first: {missing.map((p) => p.title).join(', ')}
        </div>
      )}
      {st === 'completed' && l.progress.score !== null && <div className="mt-1 text-[10.5px] text-faint">Score {Math.round(l.progress.score * 100)}%</div>}
    </button>
  )
}

export function LessonPlayer({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<{ lesson: Lesson; progress: LessonProgressView; simpler: boolean; missingPrereqs: string[] } | null>(null)
  const [step, setStep] = useState(0)
  const [simple, setSimple] = useState(false)
  const [done, setDone] = useState<Record<number, boolean>>({})
  useEffect(() => {
    call('chess.lesson', id).then(
      (d) => {
        setData(d)
        setSimple(d.simpler)
        setStep(d.progress.status === 'in_progress' ? Math.min(d.progress.step, d.lesson.steps.length - 1) : 0)
        void call('chess.lessonStart', id)
      },
      (e) => toast(errText(e), 'error')
    )
  }, [id])
  if (!data) return <div className="text-[13px] text-faint">Loading lesson…</div>
  const L = data.lesson
  const st = L.steps[step]
  const graded = st.kind === 'exercise' || st.kind === 'quiz' || st.kind === 'puzzles' || st.kind === 'play'
  const next = async () => {
    const p = await act(call('chess.lessonAdvance', id, step))
    if (!p) return
    if (step >= L.steps.length - 1) {
      toast(`Lesson complete${p.score !== null ? ` — ${Math.round(p.score * 100)}% of exercises correct` : ''}.`, 'info')
      onClose()
    } else setStep(step + 1)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn flex items-center gap-1" onClick={onClose}>
          <ArrowLeft size={13} /> All lessons
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">{L.title}</div>
          <div className="text-[11.5px] text-faint">{L.summary}</div>
        </div>
        <button className={`hud-btn flex items-center gap-1 !text-[11px] ${simple ? '!text-accent' : ''}`} onClick={() => setSimple((x) => !x)} aria-pressed={simple} title="Show simpler explanations where available">
          <Lightbulb size={12} /> Simpler
        </button>
      </div>
      {data.missingPrereqs.length > 0 && step === 0 && <div className="rounded-sm border border-amber/30 bg-amber/[0.05] px-3 py-2 text-[12px] text-amber">This lesson builds on: {data.missingPrereqs.join(', ')}. You can continue, but if it feels hard, those come first.</div>}
      <div className="flex items-center gap-1" aria-label="Lesson steps">
        {L.steps.map((s, i) => (
          <button key={i} onClick={() => setStep(i)} className={`h-1.5 flex-1 rounded-full ${i === step ? 'bg-accent' : i < step || done[i] ? 'bg-accent/40' : 'bg-white/10'}`} aria-label={`Step ${i + 1}: ${s.kind}`} aria-current={i === step} />
        ))}
      </div>
      <StepView key={`${id}:${step}`} id={id} idx={step} st={st} simple={simple} onDone={() => setDone((d) => ({ ...d, [step]: true }))} />
      <div className="flex items-center gap-2">
        <button className="hud-btn flex items-center gap-1" disabled={step === 0} onClick={() => setStep(step - 1)}>
          <ChevronLeft size={13} /> Back
        </button>
        <span className="flex-1 text-center text-[11px] text-faint">
          Step {step + 1} of {L.steps.length}
        </span>
        <button className="hud-btn primary flex items-center gap-1" onClick={next} title={graded && !done[step] ? 'You can skip — skipped exercises are not counted as correct' : ''}>
          {step >= L.steps.length - 1 ? 'Finish' : graded && !done[step] ? 'Skip' : 'Continue'} <ChevronRight size={13} />
        </button>
      </div>
    </div>
  )
}

const fenFor = (st: { fen?: string; setup?: string[] }) => st.fen ?? (st.setup ? replay(st.setup).fen() : START_FEN)

function StepView({ id, idx, st, simple, onDone }: { id: string; idx: number; st: LessonStep; simple: boolean; onDone: () => void }) {
  switch (st.kind) {
    case 'text':
      return (
        <Section title={st.title ?? 'Explanation'}>
          <Md text={st.body} />
          {simple && st.simpler && (
            <div className="mt-3 rounded-sm border border-[rgba(var(--accent-rgb),0.25)] bg-[rgba(var(--accent-rgb),0.05)] px-3 py-2 text-[13px] text-ink/90">
              <span className="hud-label !text-[9.5px]">In simpler words</span>
              <div className="mt-1">{st.simpler}</div>
            </div>
          )}
        </Section>
      )
    case 'position':
      return (
        <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
          <Board fen={fenFor(st)} orientation={st.orientation ?? 'w'} arrows={st.arrows} squares={st.squares} label="Lesson position" />
          <Section title="Position">
            <Md text={st.body} />
          </Section>
        </div>
      )
    case 'demo':
      return <Demo st={st} />
    case 'exercise':
      return <Exercise id={id} idx={idx} st={st} onDone={onDone} />
    case 'quiz':
      return <Quiz id={id} idx={idx} st={st} onDone={onDone} />
    case 'puzzles':
      return <PuzzleSet id={id} st={st} onDone={onDone} />
    case 'play':
      return <PlayGoal id={id} idx={idx} st={st} onDone={onDone} />
  }
}

function Demo({ st }: { st: Extract<LessonStep, { kind: 'demo' }> }) {
  const start = fenFor(st)
  const [n, setN] = useState(0)
  const [auto, setAuto] = useState(false)
  const states = useMemo(() => {
    const out = [fromFen(start)]
    for (const m of st.moves) out.push(play(out[out.length - 1], m)!)
    return out
  }, [start, st.moves])
  useEffect(() => {
    if (!auto) return
    if (n >= st.moves.length) return setAuto(false)
    const t = setTimeout(() => setN((x) => x + 1), 1400)
    return () => clearTimeout(t)
  }, [auto, n, st.moves.length])
  const g = states[n]
  const last = n > 0 ? g.moves[n - 1] : null
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
      <Board fen={fenOf(g)} orientation={start.split(' ')[1] === 'b' && st.moves.length < 2 ? 'b' : 'w'} lastMove={last ? { from: last.from, to: last.to } : null} label="Demonstration" />
      <Section title="Demonstration">
        <Md text={st.body} />
        <div className="mt-3 min-h-[3.2rem] rounded-sm bg-white/[0.03] px-3 py-2 text-[13px] text-ink">{n === 0 ? 'Press play or step through the moves.' : <><b className="font-mono text-accent">{last?.san}</b> — {st.captions[n - 1]}</>}</div>
        <div className="mt-2 flex gap-1">
          <button className="hud-btn !px-2" onClick={() => (setAuto(false), setN(0))} aria-label="Back to start"><RotateCcw size={13} /></button>
          <button className="hud-btn !px-2" onClick={() => (setAuto(false), setN((x) => Math.max(0, x - 1)))} aria-label="Previous move"><ChevronLeft size={13} /></button>
          <button className="hud-btn !px-2" onClick={() => setAuto((a) => !a)} aria-label={auto ? 'Pause' : 'Play'}>{auto ? <Pause size={13} /> : <Play size={13} />}</button>
          <button className="hud-btn !px-2" onClick={() => (setAuto(false), setN((x) => Math.min(st.moves.length, x + 1)))} aria-label="Next move"><ChevronRight size={13} /></button>
          <span className="ml-2 self-center text-[11px] text-faint">{n}/{st.moves.length}</span>
        </div>
      </Section>
    </div>
  )
}

function Exercise({ id, idx, st, onDone }: { id: string; idx: number; st: Extract<LessonStep, { kind: 'exercise' }>; onDone: () => void }) {
  const start = fenFor(st)
  const game = useGame(start)
  const [res, setRes] = useState<{ correct: boolean; explain: string; solution: string[]; continuation: string[]; reason: string } | null>(null)
  const [hint, setHint] = useState(false)
  const side = start.split(' ')[1] as 'w' | 'b'
  const onMove = async (m: { uci: string }) => {
    if (res?.correct) return
    if (!game.play(m.uci)) return
    try {
      const r = await call('chess.lessonCheck', id, idx, m.uci)
      setRes(r)
      onDone()
      if (!r.correct) setTimeout(() => game.loadFen(start), 1200)
      else if (r.continuation.length > 1) r.continuation.slice(1).forEach((mv, i) => setTimeout(() => game.play(mv), 700 * (i + 1)))
    } catch (e) {
      toast(errText(e), 'error')
      game.loadFen(start)
    }
  }
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
      <Board fen={game.fen} orientation={side} movable={res?.correct ? null : side} onMove={onMove} lastMove={game.last} label="Exercise board" />
      <Section title="Your turn">
        <div className="text-[14px] text-ink">{st.prompt}</div>
        <StatusLine game={game} />
        {!res && (
          <button className="hud-btn mt-3 flex items-center gap-1 !text-[11px]" onClick={() => setHint(true)} disabled={hint}>
            <Lightbulb size={12} /> Hint
          </button>
        )}
        {hint && !res?.correct && <div className="mt-2 text-[12.5px] text-amber">{st.hint}</div>}
        {res && (
          <div className={`mt-3 rounded-sm border px-3 py-2 text-[13px] ${res.correct ? 'border-[#3ddc84]/30 text-[#3ddc84]' : 'border-amber/30 text-amber'}`}>
            <div className="flex items-center gap-1.5">{res.correct ? <Sparkles size={13} /> : null}{res.reason}</div>
            {res.explain && <div className="mt-1 text-ink/90">{res.explain}</div>}
            {!res.correct && <div className="mt-1 text-[11.5px] text-muted">Try again — the first answer is what counts toward your score.</div>}
          </div>
        )}
      </Section>
    </div>
  )
}

function Quiz({ id, idx, st, onDone }: { id: string; idx: number; st: Extract<LessonStep, { kind: 'quiz' }>; onDone: () => void }) {
  const [res, setRes] = useState<{ correct: boolean; answer: number; explain: string; chosen: number } | null>(null)
  const fen = st.fen || st.setup ? fenFor(st) : null
  const pick = async (i: number) => {
    if (res) return
    const r = await act(call('chess.lessonQuiz', id, idx, i))
    if (r) {
      setRes({ ...r, chosen: i })
      onDone()
    }
  }
  return (
    <div className={`grid gap-3 ${fen ? 'lg:grid-cols-[minmax(260px,480px)_1fr]' : ''}`}>
      {fen && <Board fen={fen} orientation={fen.split(' ')[1] as 'w' | 'b'} label="Question position" />}
      <Section title="Question">
        <div className="text-[14px] text-ink">{st.question}</div>
        <div className="mt-3 space-y-1.5">
          {st.options.map((o, i) => (
            <button key={i} onClick={() => pick(i)} disabled={!!res} className={`block w-full rounded-sm border px-3 py-2 text-left text-[13px] ${res ? (i === res.answer ? 'border-[#3ddc84]/50 bg-[#3ddc84]/[0.06] text-[#3ddc84]' : i === res.chosen ? 'border-amber/50 text-amber' : 'border-white/[0.06] text-muted') : 'border-white/10 text-ink hover:border-[rgba(var(--accent-rgb),0.45)]'}`}>
              {o}
            </button>
          ))}
        </div>
        {res && <div className="mt-3 text-[13px] text-ink/90">{res.correct ? 'Correct. ' : 'Not quite. '}{res.explain}</div>}
      </Section>
    </div>
  )
}

function PuzzleSet({ id, st, onDone }: { id: string; st: Extract<LessonStep, { kind: 'puzzles' }>; onDone: () => void }) {
  const [n, setN] = useState(0)
  const [ok, setOk] = useState(0)
  const [k, setK] = useState(0)
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <span className="flex-1">{st.body}</span>
        <span className="data">{n}/{st.count} done · {ok} solved</span>
        {n > 0 && n < st.count && <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => setK((x) => x + 1)}>Next <ArrowRight size={11} /></button>}
      </div>
      {n < st.count ? (
        <PuzzleTrainer
          key={k}
          compact={false}
          req={{ themes: st.themes, source: 'lesson', context: id }}
          title={`Practice ${Math.min(n + 1, st.count)} of ${st.count}`}
          onFinished={(r) => {
            setN((x) => {
              if (x + 1 >= st.count) onDone()
              return x + 1
            })
            if (r.solved) setOk((x) => x + 1)
          }}
        />
      ) : (
        <Section title="Practice complete">
          <p className="text-[13px] text-ink">You solved {ok} of {st.count}. {ok / st.count >= 0.8 ? 'Great — the next sets will be harder.' : ok / st.count < 0.4 ? 'Those were tough; the next ones will be easier, and JARVIS will bring this idea back for review.' : 'Good work.'}</p>
        </Section>
      )}
    </div>
  )
}

function PlayGoal({ id, idx, st, onDone }: { id: string; idx: number; st: Extract<LessonStep, { kind: 'play' }>; onDone: () => void }) {
  const game = useGame(st.fen)
  const [strength] = useState('max')
  const [by, setBy] = useState<'stockfish' | 'builtin' | null>(null)
  const [result, setResult] = useState<{ success: boolean; reason: string } | null>(null)
  const [thinking, setThinking] = useState(false)
  const own = game.g.moves.filter((_, i) => (i % 2 === 0) === (st.fen.split(' ')[1] === st.side)).length
  const submit = async () => {
    const r = await act(call('chess.lessonPlay', id, idx, game.current().moves.map((m) => m.san)))
    if (r) {
      setResult(r)
      if (r.success) onDone()
    }
  }
  useEffect(() => {
    const s = game.status
    const cur = game.current()
    const promoted = cur.moves.some((m, i) => m.san.includes('=') && (i % 2 === 0) === (st.fen.split(' ')[1] === st.side))
    if (!result && (s.over || own >= st.maxMoves || ((st.goal === 'promote' || st.goal === 'win') && promoted))) void submit()
    if (s.over || result || game.turn === st.side || thinking) return
    setThinking(true)
    call('chess.engineMove', game.fen, strength, true).then(
      (r) => {
        setBy(r.by)
        game.play(r.uci)
      },
      (e) => toast(errText(e), 'error')
    ).finally(() => setThinking(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.fen])
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
      <Board fen={game.fen} orientation={st.side} movable={result || thinking ? null : st.side} onMove={(m) => game.play(m.uci)} lastMove={game.last} label="Endgame exercise" />
      <Section title="Play it out" right={by && <Source kind={by === 'stockfish' ? 'engine' : 'builtin'} />}>
        <div className="text-[14px] text-ink">{st.body}</div>
        <div className="mt-1 text-[12px] text-faint">
          Goal: {st.goal === 'mate' ? 'checkmate' : st.goal === 'promote' ? 'promote a pawn' : st.goal === 'draw' ? `hold the draw for ${st.maxMoves} moves` : 'win (mate or promote)'} · your moves: {own}/{st.maxMoves}
        </div>
        <StatusLine game={game} />
        {thinking && <div className="mt-1 text-[12px] text-faint">The engine is replying…</div>}
        {by === 'builtin' && <div className="mt-1 text-[11.5px] text-amber">Stockfish is not connected, so the defender is JARVIS’s basic built-in opponent — weaker than real defence.</div>}
        {result && <div className={`mt-2 text-[13px] ${result.success ? 'text-[#3ddc84]' : 'text-amber'}`}>{result.success ? 'Goal reached: ' : 'Not yet: '}{result.reason}</div>}
        <div className="mt-3 flex gap-1.5">
          <button className="hud-btn !text-[11px]" onClick={() => (game.loadFen(st.fen), setResult(null))}>Restart</button>
          {!result && <button className="hud-btn !text-[11px]" onClick={submit}>Check result now</button>}
        </div>
      </Section>
    </div>
  )
}
