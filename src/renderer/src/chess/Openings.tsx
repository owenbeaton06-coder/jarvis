// Openings: courses (main line with the reason for each move, plans, traps, common mistakes, a plan
// question), the opening explorer over the named-openings database (with Stockfish when connected),
// and the repertoire with drills. Memorization (recalling moves) and familiarity (understanding the
// plans) are tracked separately.
import { useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, Compass, Dumbbell, Plus, Search, Trash2 } from 'lucide-react'
import type { OpeningCourse } from '@shared/chess/openings'
import type { ExplorerNode, PositionAnalysis, RepertoireLine } from '@shared/chess/types'
import { fmtScore } from '@shared/chess/evaluation'
import { fenOf, fromFen, newGame, play } from '@shared/chess/game'
import { Board } from './Board'
import { act, call, Empty, GameControls, MoveList, Section, Source, toast, useChess, useGame } from './ui'

type Course = OpeningCourse & { study: { status: string; score: number | null }; inRepertoire: boolean }

export function Openings() {
  const [tab, setTab] = useState<'courses' | 'explorer' | 'repertoire'>('courses')
  return (
    <div className="space-y-3">
      <div className="flex gap-1" role="tablist">
        {(
          [
            ['courses', 'Opening lessons', <BookOpen key="a" size={13} />],
            ['explorer', 'Explorer', <Compass key="b" size={13} />],
            ['repertoire', 'My repertoire', <Dumbbell key="c" size={13} />]
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-[12px] ${tab === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {icon} {label}
          </button>
        ))}
      </div>
      {tab === 'courses' && <Courses />}
      {tab === 'explorer' && <Explorer />}
      {tab === 'repertoire' && <Repertoire />}
    </div>
  )
}

function Courses() {
  const [list] = useChess<Course[]>(() => call('chess.openingCourses'))
  const [open, setOpen] = useState<string | null>(null)
  const c = list?.find((x) => x.id === open)
  if (c) return <CourseView c={c} onClose={() => setOpen(null)} />
  return (
    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
      {(list ?? []).map((x) => (
        <button key={x.id} onClick={() => setOpen(x.id)} className="rounded-sm border border-white/[0.08] p-3 text-left hover:border-[rgba(var(--accent-rgb),0.45)]">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[13.5px] text-ink">{x.name}</span>
            <span className="data text-[10.5px] text-faint">{x.eco}</span>
          </div>
          <div className="mt-0.5 text-[12px] text-muted">{x.summary}</div>
          <div className="mt-1 text-[10.5px] text-faint">
            For {x.side === 'w' ? 'White' : 'Black'} · level {x.level}
            {x.study.score !== null ? ` · familiarity ${Math.round(x.study.score * 100)}%` : ''}
            {x.inRepertoire ? ' · in your repertoire' : ''}
          </div>
        </button>
      ))}
    </div>
  )
}

function CourseView({ c, onClose }: { c: Course; onClose: () => void }) {
  const [n, setN] = useState(0)
  const [part, setPart] = useState<'moves' | 'plans' | 'traps' | 'quiz' | 'drill'>('moves')
  const [line, setLine] = useState<string[]>(c.moves)
  const [quiz, setQuiz] = useState<{ question: string; options: string[] } | null>(null)
  const [qres, setQres] = useState<{ correct: boolean; answer: number; explain: string; chosen: number } | null>(null)
  const states = useMemo(() => {
    const out = [newGame()]
    for (const m of line) out.push(play(out[out.length - 1], m)!)
    return out
  }, [line])
  useEffect(() => {
    if (part !== 'drill' && part !== 'quiz') void call('chess.openingStudy', c.id, part).catch(() => undefined)
    if (part === 'quiz' && !quiz) void call('chess.openingQuiz', c.id).then(setQuiz)
  }, [part, c.id, quiz])
  const g = states[Math.min(n, states.length - 1)]
  const last = n > 0 ? g.moves[n - 1] : null
  const addRep = () => act(call('chess.saveRepertoire', { color: c.side, name: c.name, moves: c.moves, courseId: c.id }), 'Added to your repertoire.')
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn flex items-center gap-1" onClick={onClose}><ChevronLeft size={13} /> Openings</button>
        <div className="flex-1">
          <div className="font-display text-[12px] tracking-[0.16em] text-accent uppercase">{c.name}</div>
          <div className="text-[11.5px] text-faint">{c.eco} · {c.summary}</div>
        </div>
        {!c.inRepertoire && <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={addRep}><Plus size={12} /> Add to repertoire</button>}
      </div>
      <div className="flex flex-wrap gap-1">
        {(['moves', 'plans', 'traps', 'quiz', 'drill'] as const).map((p) => (
          <button key={p} onClick={() => (setPart(p), p === 'moves' && (setLine(c.moves), setN(0)))} className={`rounded-sm px-2.5 py-1 text-[11.5px] capitalize ${part === p ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {p === 'moves' ? 'Main line & why' : p === 'traps' ? 'Traps & mistakes' : p === 'quiz' ? 'Plan question' : p === 'drill' ? 'Drill from memory' : 'Typical plans'}
          </button>
        ))}
      </div>
      {part === 'drill' ? (
        <Drill moves={c.moves} color={c.side} onDone={() => undefined} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
          <div className="space-y-2">
            <Board fen={fenOf(g)} orientation={c.side} lastMove={last ? { from: last.from, to: last.to } : null} label="Opening board" />
            <div className="flex items-center justify-center gap-1">
              <button className="hud-btn !px-2" onClick={() => setN(0)}>«</button>
              <button className="hud-btn !px-2" onClick={() => setN((x) => Math.max(0, x - 1))} aria-label="Previous"><ChevronLeft size={13} /></button>
              <span className="data w-16 text-center text-[11px] text-faint">{n}/{line.length}</span>
              <button className="hud-btn !px-2" onClick={() => setN((x) => Math.min(line.length, x + 1))} aria-label="Next"><ChevronRight size={13} /></button>
            </div>
          </div>
          {part === 'moves' && (
            <Section title="Why each move is played">
              <div className="space-y-1">
                {c.moves.map((m, i) => (
                  <button key={i} onClick={() => setN(i + 1)} className={`block w-full rounded-sm px-2 py-1 text-left text-[12.5px] ${n === i + 1 ? 'bg-accent-soft' : 'hover:bg-white/[0.03]'}`}>
                    <span className="font-mono text-accent">{i % 2 === 0 ? `${i / 2 + 1}.` : `${Math.floor(i / 2) + 1}…`} {m}</span>
                    {c.why[i] && <span className="ml-2 text-ink/85">{c.why[i]}</span>}
                  </button>
                ))}
              </div>
            </Section>
          )}
          {part === 'plans' && (
            <Section title="Typical plans">
              {(['w', 'b'] as const).map((s) => (
                <div key={s} className="mb-2">
                  <div className="hud-label !text-[9.5px]">{s === 'w' ? 'White' : 'Black'}</div>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] text-ink/90">{c.plans[s].map((p, i) => <li key={i}>{p}</li>)}</ul>
                </div>
              ))}
              <p className="text-[10.5px] text-faint">Authored explanations. Ask the Chess Tutor to go deeper — with Stockfish connected it checks the lines.</p>
            </Section>
          )}
          {part === 'traps' && (
            <Section title="Traps and common mistakes">
              {!c.traps.length && !c.mistakes.length && <p className="text-[12.5px] text-muted">No classic traps recorded for this line.</p>}
              {c.traps.map((t, i) => (
                <button key={i} className="mb-2 block w-full rounded-sm border border-white/[0.07] p-2 text-left hover:border-[rgba(var(--accent-rgb),0.4)]" onClick={() => (setLine(t.moves), setN(t.moves.length))}>
                  <div className="text-[13px] text-amber">{t.name}</div>
                  <div className="font-mono text-[11px] text-faint">{t.moves.join(' ')}</div>
                  <div className="mt-1 text-[12.5px] text-ink/90">{t.explain}</div>
                </button>
              ))}
              {c.mistakes.map((t, i) => (
                <button key={i} className="mb-2 block w-full rounded-sm border border-white/[0.07] p-2 text-left hover:border-[rgba(var(--accent-rgb),0.4)]" onClick={() => (setLine(t.moves), setN(t.moves.length))}>
                  <div className="text-[13px] text-[#ff9f43]">Common mistake</div>
                  <div className="font-mono text-[11px] text-faint">{t.moves.join(' ')}</div>
                  <div className="mt-1 text-[12.5px] text-ink/90">{t.explain}</div>
                </button>
              ))}
            </Section>
          )}
          {part === 'quiz' && (
            <Section title="Plan question">
              {!quiz ? <p className="text-[12px] text-faint">Loading…</p> : (
                <>
                  <div className="text-[13.5px] text-ink">{quiz.question}</div>
                  <div className="mt-2 space-y-1.5">
                    {quiz.options.map((o, i) => (
                      <button key={i} disabled={!!qres} onClick={async () => { const r = await act(call('chess.openingQuizAnswer', c.id, i)); if (r) setQres({ ...r, chosen: i }) }} className={`block w-full rounded-sm border px-3 py-2 text-left text-[12.5px] ${qres ? (i === qres.answer ? 'border-[#3ddc84]/50 text-[#3ddc84]' : i === qres.chosen ? 'border-amber/50 text-amber' : 'border-white/[0.06] text-muted') : 'border-white/10 hover:border-[rgba(var(--accent-rgb),0.45)]'}`}>
                        {o}
                      </button>
                    ))}
                  </div>
                  {qres && <p className="mt-2 text-[12.5px] text-ink/90">{qres.correct ? 'Correct. ' : 'Not quite. '}{qres.explain}</p>}
                </>
              )}
            </Section>
          )}
        </div>
      )}
    </div>
  )
}

/** Play your side of a line from memory; the other side's book moves are played for you. */
export function Drill({ moves, color, repId, onDone }: { moves: string[]; color: 'w' | 'b'; repId?: number; onDone: () => void }) {
  const [g, setG] = useState(newGame())
  const [mistakes, setMistakes] = useState(0)
  const [wrong, setWrong] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const own = moves.filter((_, i) => (i % 2 === 0) === (color === 'w')).length
  const i = g.moves.length
  useEffect(() => {
    if (finished) return
    if (i >= moves.length) {
      setFinished(true)
      if (repId) void act(call('chess.drillResult', repId, { correct: own - Math.min(own, mistakes), total: own }))
      onDone()
      return
    }
    if ((i % 2 === 0) !== (color === 'w')) {
      const t = setTimeout(() => setG((x) => play(x, moves[i]) ?? x), 450)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, finished])
  const onMove = (m: { uci: string }) => {
    const n = play(g, m.uci)
    if (!n) return
    if (n.moves.at(-1)!.san === moves[i]) {
      setG(n)
      setWrong(null)
    } else {
      setMistakes((x) => x + 1)
      setWrong(`${n.moves.at(-1)!.san} is not in the line — the move is ${moves[i]}.`)
      setG(play(g, moves[i])!)
    }
  }
  const restart = () => (setG(newGame()), setMistakes(0), setWrong(null), setFinished(false))
  const last = g.moves.at(-1)
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(260px,480px)_1fr]">
      <Board fen={fenOf(g)} orientation={color} movable={finished || (i % 2 === 0) !== (color === 'w') ? null : color} onMove={onMove} lastMove={last ? { from: last.from, to: last.to } : null} label="Drill board" />
      <Section title="Drill">
        <p className="text-[13px] text-ink">Play {color === 'w' ? 'White' : 'Black'}’s moves from memory. {own} moves to recall.</p>
        {wrong && <p className="mt-2 text-[12.5px] text-amber">{wrong}</p>}
        <p className="mt-2 text-[12px] text-faint">Progress {Math.min(i, moves.length)}/{moves.length} · mistakes {mistakes}</p>
        {finished && <p className="mt-2 text-[13px] text-[#3ddc84]">Line complete — {own - Math.min(own, mistakes)} of {own} recalled correctly.{repId ? ' Recorded; JARVIS schedules the next review.' : ''}</p>}
        <button className="hud-btn mt-2 !text-[11px]" onClick={restart}>Restart drill</button>
      </Section>
    </div>
  )
}

function Explorer() {
  const game = useGame()
  const [node, setNode] = useState<ExplorerNode | null>(null)
  const [an, setAn] = useState<PositionAnalysis | null>(null)
  const [eng] = useChess(() => call('chess.engineStatus'))
  const ready = eng && (eng.state === 'ready' || eng.state === 'busy')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<{ eco: string; name: string; moves: string[] }[]>([])
  const [flip, setFlip] = useState<'w' | 'b'>('w')
  useEffect(() => {
    void call('chess.explorer', game.fen).then(setNode, () => setNode(null))
    setAn(null)
    if (!ready) return
    const t = setTimeout(() => void call('chess.engineAnalyse', game.fen, { depth: 16, multipv: 3 }).then(setAn, () => undefined), 400)
    return () => clearTimeout(t)
  }, [game.fen, ready])
  useEffect(() => {
    const t = setTimeout(() => void call('chess.searchOpenings', q).then(setHits, () => setHits([])), 200)
    return () => clearTimeout(t)
  }, [q])
  const load = (moves: string[]) => {
    let g = fromFen(game.g.startFen)
    for (const m of moves) g = play(g, m) ?? g
    game.load(g)
  }
  const save = () => {
    const moves = game.g.moves.map((m) => m.san)
    if (!moves.length) return toast('Play some moves first.', 'info')
    void act(call('chess.saveRepertoire', { color: flip, name: node?.name ?? '', moves }), 'Saved to your repertoire.')
  }
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(300px,520px)_1fr]">
      <div className="space-y-2">
        <Board fen={game.fen} orientation={flip} movable="both" onMove={(m) => game.play(m.uci)} lastMove={game.last} arrows={an?.bestmove ? [{ from: an.bestmove.slice(0, 2), to: an.bestmove.slice(2, 4), tone: 'info' }] : []} label="Explorer board" />
        <GameControls game={game} flip={flip} onFlip={() => setFlip((f) => (f === 'w' ? 'b' : 'w'))} extra={<button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={save}><Plus size={12} /> Save line for {flip === 'w' ? 'White' : 'Black'}</button>} />
        <Section title="Moves"><div className="max-h-28"><MoveList game={game} /></div></Section>
      </div>
      <div className="space-y-3">
        <Section title={node?.name ? `${node.name}${node.eco ? ` · ${node.eco}` : ''}` : node?.book ? 'Known position' : 'Out of the named-openings database'}>
          {node?.moves.length ? (
            <div className="space-y-0.5">
              {node.moves.map((m) => (
                <button key={m.san} onClick={() => game.play(m.uci)} className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[12.5px] hover:bg-white/[0.04]">
                  <span className="w-14 font-mono text-accent">{m.san}</span>
                  <span className="flex-1 truncate text-ink/85">{m.name ?? ''}</span>
                  <span className="text-[10.5px] text-faint" title="Named lines continuing with this move">{m.count} lines</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-muted">No named continuations from here. You have left opening theory as recorded in the database.</p>
          )}
          <p className="mt-2 text-[10.5px] text-faint">Lichess chess-openings database (CC0): names and ECO codes, not game statistics.</p>
        </Section>
        <Section title="Engine" right={an && <Source kind="engine" detail={`${an.engine}, depth ${an.depth}`} />}>
          {!ready ? <p className="text-[12px] text-muted">Connect Stockfish to see evaluations of each line.</p> : !an ? <p className="text-[12px] text-faint">Analysing…</p> : an.lines.map((l) => (
            <div key={l.multipv} className="flex gap-2 text-[12px]"><span className="data w-12 text-right">{fmtScore(l.score, 'w', an.turn)}</span><span className="truncate font-mono text-muted">{l.san.slice(0, 8).join(' ')}</span></div>
          ))}
        </Section>
        <Section title="Find an opening">
          <div className="relative">
            <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
            <input className="hud-input w-full !py-1.5 !pl-8" placeholder="e.g. Najdorf, King's Gambit, B12" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="mt-2 max-h-56 overflow-y-auto scroll-thin">
            {hits.map((h, i) => (
              <button key={i} className="block w-full py-1 text-left text-[12.5px] hover:text-accent" onClick={() => load(h.moves)}>
                <span className="data mr-2 text-[11px] text-faint">{h.eco}</span>{h.name}
              </button>
            ))}
          </div>
        </Section>
      </div>
    </div>
  )
}

function Repertoire() {
  const [lines, reload] = useChess<RepertoireLine[]>(() => call('chess.repertoire'))
  const [drill, setDrill] = useState<RepertoireLine | null>(null)
  if (drill) return (
    <div className="space-y-2">
      <button className="hud-btn flex items-center gap-1" onClick={() => (setDrill(null), reload())}><ChevronLeft size={13} /> Repertoire</button>
      <div className="text-[13px] text-ink">{drill.name}</div>
      <Drill moves={drill.moves} color={drill.color} repId={drill.id} onDone={() => undefined} />
    </div>
  )
  if (!lines?.length) return <Empty icon={<Dumbbell size={20} />} title="No repertoire yet" body="Add an opening course to your repertoire, or play a line in the Explorer and save it for White or Black." />
  const now = Date.now()
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {(['w', 'b'] as const).map((c) => (
        <Section key={c} title={c === 'w' ? 'As White' : 'As Black'}>
          {lines.filter((l) => l.color === c).map((l) => (
            <div key={l.id} className="border-b border-white/5 py-2 last:border-0">
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[13px] text-ink">{l.name}</span>
                {l.nextDue && Date.parse(l.nextDue) <= now && <span className="text-[10.5px] text-amber">review due</span>}
                <button className="hud-btn !py-0.5 !text-[11px]" onClick={() => setDrill(l)}>Drill</button>
                <button className="p-1 text-muted hover:text-crimson" aria-label="Remove" onClick={() => confirm(`Remove “${l.name}” from your repertoire?`) && act(call('chess.deleteRepertoire', l.id)).then(reload)}><Trash2 size={12} /></button>
              </div>
              <div className="font-mono text-[11px] text-faint">{l.moves.join(' ')}</div>
              <div className="mt-0.5 text-[11px] text-muted" title="Memorization = recalling the moves in drills; familiarity = understanding the ideas from the opening course">
                Memorization {l.memorization === null ? '—' : `${Math.round(l.memorization * 100)}%`} · Familiarity {l.familiarity === null ? '— (study the course)' : `${Math.round(l.familiarity * 100)}%`} · {l.drills} drills
              </div>
            </div>
          ))}
          {!lines.some((l) => l.color === c) && <p className="text-[12px] text-muted">Nothing yet.</p>}
        </Section>
      ))}
    </div>
  )
}
