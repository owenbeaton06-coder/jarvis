// The Chess Tutor: a board you can play on freely plus a conversation with JARVIS about the position.
// Replies are grounded in facts from Stockfish (labelled) and the board; the AI's own explanations are
// labelled as such; every variation, arrow and exercise it proposes was validated by the backend.
import { useEffect, useRef, useState } from 'react'
import { BookmarkPlus, BrainCircuit, Cpu, Play, Send, Target, TriangleAlert } from 'lucide-react'
import type { PositionAnalysis, TutorReply, TutorTurn, TutorVariation } from '@shared/chess/types'
import { fmtScore } from '@shared/chess/evaluation'
import { validateFen } from '@shared/chess/rules'
import { Board, EvalBar } from './Board'
import { act, call, errText, GameControls, Md, MoveList, Section, Source, StatusLine, toast, useChess, useGame } from './ui'

const EXAMPLES = ['What should I play here?', 'What is my opponent threatening?', 'Why is this move bad?', 'Explain the plan for both sides', 'Show me a better continuation', 'Give me another example to practise']

type Msg = { role: 'user'; text: string } | { role: 'tutor'; reply: TutorReply; question: string; fen: string }

export function Tutor({ initialFen }: { initialFen?: string | null }) {
  const game = useGame()
  const [flip, setFlip] = useState<'w' | 'b'>('w')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [overlay, setOverlay] = useState<{ arrows: TutorReply['arrows']; squares: string[] }>({ arrows: [], squares: [] })
  const [ex, setEx] = useState<{ fen: string; prompt: string; solution: string[]; verified: string } | null>(null)
  const [profile] = useChess(() => call('chess.profile'))
  const [eng] = useChess(() => call('chess.engineStatus'))
  const [live, setLive] = useState(true)
  const [an, setAn] = useState<PositionAnalysis | null>(null)
  const ready = eng && (eng.state === 'ready' || eng.state === 'busy')
  const bottom = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (initialFen && validateFen(initialFen).ok) game.loadFen(initialFen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFen])
  // Live engine evaluation of the position on the board (debounced).
  useEffect(() => {
    setAn(null)
    if (!live || !ready) return
    const t = setTimeout(() => void call('chess.engineAnalyse', game.fen, { multipv: 3, depth: 16 }).then(setAn, () => undefined), 350)
    return () => clearTimeout(t)
  }, [game.fen, live, ready])
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' })
  }, [msgs.length])

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || busy) return
    setQ('')
    setMsgs((m) => [...m, { role: 'user', text }])
    setBusy(true)
    const turns: TutorTurn[] = msgs.slice(-8).map((m) => (m.role === 'user' ? { role: 'user', text: m.text } : { role: 'tutor', text: m.reply.text }))
    try {
      const fromStart = game.g.startFen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w')
      const reply = await call('chess.tutorAsk', { question: text, fen: game.fen, history: fromStart ? game.g.moves.slice(0, game.view ?? undefined).map((m) => m.san) : [], turns })
      setMsgs((m) => [...m, { role: 'tutor', reply, question: text, fen: game.fen }])
      setOverlay({ arrows: reply.arrows, squares: reply.squares })
      if (reply.exercise) setEx(reply.exercise)
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const playVariation = (fen: string, v: TutorVariation) => {
    game.loadFen(fen)
    v.san.forEach((m, i) => setTimeout(() => game.play(m), 500 * (i + 1)))
  }
  const onMove = (m: { uci: string }) => {
    if (ex && game.fen === ex.fen) {
      const ok = game.play(m.uci)
      const played = ok?.moves.at(-1)?.san
      if (played && played.replace(/[+#]/g, '') === ex.solution[0].replace(/[+#]/g, '')) toast('Correct — that is the solution.', 'info')
      else if (played) toast(`Not quite. The intended move was ${ex.solution[0]}.`, 'info')
      setEx(null)
      return
    }
    game.play(m.uci)
    setOverlay({ arrows: [], squares: [] })
  }
  const engineArrows = an?.bestmove && live ? [{ from: an.bestmove.slice(0, 2), to: an.bestmove.slice(2, 4), tone: 'info' as const }] : []
  const top = an?.lines[0]
  const whiteCp = top ? (top.score.mate !== undefined ? null : an!.turn === 'w' ? top.score.cp! : -top.score.cp!) : null
  const whiteMate = top?.score.mate !== undefined ? (an!.turn === 'w' ? top.score.mate : -top.score.mate) : null

  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(300px,560px)_1fr]">
      <div className="space-y-2">
        <div className="mx-auto flex w-full max-w-[580px] gap-2">
          {ready && live && <EvalBar cp={whiteCp} mate={whiteMate} orientation={flip} />}
          <Board fen={game.fen} orientation={flip} movable="both" onMove={onMove} lastMove={game.last} arrows={[...overlay.arrows, ...engineArrows]} squares={overlay.squares} label="Tutor board" />
        </div>
        <StatusLine game={game} />
        <GameControls game={game} flip={flip} onFlip={() => setFlip((f) => (f === 'w' ? 'b' : 'w'))} />
        <Section title="Moves">
          <div className="max-h-40">
            <MoveList game={game} />
          </div>
        </Section>
        <Section title="Engine" right={<label className="flex items-center gap-1 text-[11px] text-muted"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> live analysis</label>}>
          {!ready ? (
            <p className="text-[12px] text-muted">Engine analysis is unavailable — Stockfish is not connected. The tutor still explains using the board, but without objective evaluations.</p>
          ) : !live ? (
            <p className="text-[12px] text-faint">Live analysis is off.</p>
          ) : !an ? (
            <p className="text-[12px] text-faint">Analysing…</p>
          ) : (
            <div className="space-y-1">
              {an.lines.map((l) => (
                <div key={l.multipv} className="flex gap-2 text-[12px]">
                  <span className="data w-12 shrink-0 text-right text-ink">{fmtScore(l.score, 'w', an.turn)}</span>
                  <span className="truncate font-mono text-muted">{l.san.slice(0, 8).join(' ')}</span>
                </div>
              ))}
              <div className="pt-1 text-[10.5px] text-faint">
                <Source kind="engine" /> {an.engine}, depth {an.depth}. Scores from White’s point of view.
              </div>
            </div>
          )}
        </Section>
      </div>

      <Section
        title="Chess tutor"
        className="flex min-h-[520px] flex-col"
        right={
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Teaching mode">
            {(['structured', 'interactive'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={profile?.mode === m} onClick={() => act(call('chess.setPrefs', { mode: m }))} className={`rounded-sm px-2 py-0.5 text-[10.5px] capitalize ${profile?.mode === m ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} title={m === 'structured' ? 'Follow a planned curriculum (Lessons)' : 'Play, ask and explore freely'}>
                {m}
              </button>
            ))}
          </div>
        }
      >
        <div className="flex min-h-[440px] flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 scroll-thin" aria-live="polite">
            {!msgs.length && (
              <div className="space-y-2 text-[12.5px] text-muted">
                <p>Set up or play any position on the board, then ask about it. The tutor sees the position, the moves, Stockfish’s analysis (when connected), your skill profile and what JARVIS remembers about your chess.</p>
                <p className="text-faint">{profile?.mode === 'structured' ? 'Structured mode: the tutor follows your curriculum — open Lessons for the planned course.' : 'Interactive mode: ask anything, any time.'} Explanation depth: {profile?.explanation ?? '…'}.</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {EXAMPLES.map((e) => (
                    <button key={e} className="rounded-sm border border-white/10 px-2 py-1 text-[11.5px] text-ink/85 hover:border-[rgba(var(--accent-rgb),0.4)] hover:text-accent" onClick={() => ask(e)}>
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="ml-8 rounded-sm bg-accent-soft px-3 py-2 text-[13px] text-ink">
                  {m.text}
                </div>
              ) : (
                <TutorMessage key={i} m={m} onVariation={(v) => playVariation(m.fen, v)} onShow={() => (game.loadFen(m.fen), setOverlay({ arrows: m.reply.arrows, squares: m.reply.squares }))} onExercise={() => m.reply.exercise && (game.loadFen(m.reply.exercise.fen), setEx(m.reply.exercise), setOverlay({ arrows: [], squares: [] }))} />
              )
            )}
            {busy && <div className="text-[12px] text-faint">The tutor is thinking{ready ? ' (with Stockfish)' : ''}…</div>}
            <div ref={bottom} />
          </div>
          {ex && (
            <div className="mt-2 flex items-center gap-2 rounded-sm border border-[#3ddc84]/30 bg-[#3ddc84]/[0.05] px-2 py-1.5 text-[12px] text-[#3ddc84]">
              <Target size={13} /> Exercise on the board: {ex.prompt} <span className="text-faint">({ex.verified === 'engine' ? 'checked by Stockfish' : ex.verified === 'rules' ? 'checked by the rules engine' : 'legal, not engine-checked'})</span>
            </div>
          )}
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void ask(q)
            }}
          >
            <input className="hud-input flex-1" placeholder="Ask about this position…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Question for the chess tutor" disabled={busy} />
            <button className="hud-btn primary flex items-center gap-1" disabled={busy || !q.trim()}>
              <Send size={13} /> Ask
            </button>
          </form>
        </div>
      </Section>
    </div>
  )
}

function TutorMessage({ m, onVariation, onShow, onExercise }: { m: Extract<Msg, { role: 'tutor' }>; onVariation: (v: TutorVariation) => void; onShow: () => void; onExercise: () => void }) {
  const r = m.reply
  const save = () => act(call('chess.librarySave', { kind: 'explanation', title: m.question.slice(0, 120), body: r.text, fen: m.fen, source: r.source === 'ai' ? 'ai' : 'jarvis', tags: ['tutor'] }), 'Saved to the Chess Library.')
  return (
    <div className="rounded-sm border border-white/[0.07] bg-black/20 px-3 py-2">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
        <Source kind={r.source === 'ai' ? 'ai' : 'rules'} detail={r.source === 'ai' ? 'Written by the AI from the facts below; evaluations come only from Stockfish.' : 'Deterministic summary (no AI provider).'} />
        {r.engine ? <Source kind="engine" detail={`${r.engine.engine}, depth ${r.engine.depth}`} /> : <span className="flex items-center gap-1 text-[10.5px] text-amber"><Cpu size={11} /> {r.engineNote ?? 'No engine analysis'}</span>}
        <button className="ml-auto text-[10.5px] text-muted hover:text-accent" onClick={onShow}>Show position</button>
        <button className="flex items-center gap-1 text-[10.5px] text-muted hover:text-accent" onClick={save} title="Save to the Chess Library">
          <BookmarkPlus size={11} /> Save
        </button>
      </div>
      <Md text={r.text} />
      {r.engine?.lines[0] && (
        <div className="mt-2 rounded-sm bg-white/[0.03] px-2 py-1 text-[11.5px] text-muted">
          <span className="text-[#3ddc84]">Stockfish</span>: {fmtScore(r.engine.lines[0].score, 'w', r.engine.turn)} · {r.engine.lines[0].san.slice(0, 6).join(' ')}
          {r.threat && <span className="ml-2">· threat: <b className="text-amber">{r.threat.san}</b></span>}
        </div>
      )}
      {!r.engine && r.threat && <div className="mt-2 text-[11.5px] text-muted">Board check — opponent’s threat: <b className="text-amber">{r.threat.san}</b></div>}
      {r.variations.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.variations.map((v, i) => (
            <button key={i} onClick={() => onVariation(v)} className={`flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11.5px] ${v.valid ? 'border-[rgba(var(--accent-rgb),0.35)] text-accent hover:bg-accent-soft' : 'border-amber/40 text-amber'}`} title={v.valid ? 'Play this line on the board' : 'Only the legal part of this line is kept'}>
              <Play size={10} /> {v.label}: <span className="font-mono">{v.san.slice(0, 6).join(' ')}</span>
            </button>
          ))}
        </div>
      )}
      {r.exercise && (
        <button className="mt-2 flex items-center gap-1 rounded-sm border border-[#3ddc84]/40 px-2 py-1 text-[11.5px] text-[#3ddc84] hover:bg-[#3ddc84]/[0.06]" onClick={onExercise}>
          <Target size={11} /> Try the exercise: {r.exercise.prompt}
        </button>
      )}
      {r.warnings.map((w, i) => (
        <div key={i} className="mt-1.5 flex items-start gap-1 text-[11px] text-amber">
          <TriangleAlert size={11} className="mt-[2px] shrink-0" /> {w}
        </div>
      ))}
      <div className="mt-1 flex items-center gap-1 text-[10px] text-faint">
        <BrainCircuit size={10} /> {r.source === 'ai' ? 'AI explanation — engine numbers are Stockfish’s, ideas are the tutor’s.' : 'Rule-based summary.'}
      </div>
    </div>
  )
}
