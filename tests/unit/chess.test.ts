// CHESS ACADEMY tests: rules (chess.js wrappers, game state, FEN/PGN), every authored lesson /
// endgame / opening position and answer, the puzzle bank, move classification and motifs, the
// adaptive model, the Stockfish service against a scripted fake UCI engine (handshake, analysis,
// errors), and the service on a real database (assessment, puzzles, lessons, practice, games and
// analysis, repertoire, library, tutor, memory, daily plan, sessions and Performance integration).
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Chess, nullMoveFen, parsePgn, replay, splitPgn, START_FEN, statusOf, toPgn, uciLineToSan, validateFen, validateLine } from '../../src/shared/chess/rules'
import { fenOf, fromFen, fromPgn, legalTargets, newGame, pgnOf, play, redo, restart, status, undo } from '../../src/shared/chess/game'
import { LESSONS, type Lesson } from '../../src/shared/chess/curriculum'
import { ENDGAMES } from '../../src/shared/chess/endgames'
import { OPENINGS } from '../../src/shared/chess/openings'
import { classify, expected, gameAccuracy, moveAccuracy } from '../../src/shared/chess/evaluation'
import { motifsOfMove, loosePieces } from '../../src/shared/chess/motifs'
import { agedRd, CONCEPTS, confidenceOf, overall, skillWeights, targetDifficulty, update, weaknessState } from '../../src/shared/chess/skills'
import { buildDailyPlan } from '../../src/shared/chess/daily'
import { forcedMate, scoreMoves, search } from '../../src/shared/chess/miniEngine'
import { allPuzzles, bookPlies, checkPuzzle, explorer, identifyOpening, pickPuzzle } from '../../src/main/chess/bank'
import { StockfishService, pickWeak, STRENGTHS } from '../../src/main/chess/stockfish'
import { ChessService, type ChessDeps } from '../../src/main/chess/service'
import { createRepos } from '../../src/main/db'
import { chessTools } from '../../src/main/tools/chess'
import { routeGroups } from '../../src/main/llm/toolRouter'
import type { EngineSettings } from '../../src/shared/chess/types'
import { fakeEngine } from './chessFakeEngine'

const fenOfStep = (st: { fen?: string; setup?: string[] }) => st.fen ?? replay(st.setup ?? []).fen()

// ---------------------------------------------------------------------------------------- rules

describe('chess rules', () => {
  it('validates legal and illegal moves, check, mate, stalemate, castling, en passant and promotion', () => {
    expect(validateLine(START_FEN, ['e4', 'e5', 'Nf3']).valid).toBe(true)
    const bad = validateLine(START_FEN, ['e4', 'e4'])
    expect(bad.valid).toBe(false)
    expect(bad.badAt).toBe(1)
    expect(validateLine(START_FEN, ['Ke2']).valid).toBe(false) // king blocked
    expect(validateLine(START_FEN, ['e2e4', 'e7e5']).san).toEqual(['e4', 'e5']) // UCI accepted
    // Check and checkmate (Fool's mate)
    const fool = replay(['f3', 'e5', 'g4', 'Qh4#'])
    expect(statusOf(fool)).toMatchObject({ over: true, result: '0-1', reason: 'checkmate', check: true })
    // Stalemate
    expect(statusOf(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'))).toMatchObject({ over: true, result: '1/2-1/2', reason: 'stalemate' })
    // Castling through an attacked square is illegal; when clear it is legal.
    expect(new Chess('4kr2/8/8/8/8/8/8/4K2R w K - 0 1').moves()).not.toContain('O-O')
    expect(new Chess('4k3/8/8/8/8/8/8/4K2R w K - 0 1').moves()).toContain('O-O')
    // En passant: only immediately.
    expect(replay(['e4', 'a6', 'e5', 'd5']).moves()).toContain('exd6')
    expect(validateLine(replay(['e4', 'a6', 'e5', 'd5', 'Nf3', 'Nf6']).fen(), ['exd6']).valid).toBe(false)
    // Promotion (and under-promotion).
    const pr = validateLine('8/4P1k1/8/8/8/8/5K2/8 w - - 0 1', ['e8=Q'])
    expect(pr.san).toEqual(['e8=Q'])
    expect(validateLine('8/4P1k1/8/8/8/8/5K2/8 w - - 0 1', ['e7e8n']).san).toEqual(['e8=N+'])
    // Insufficient material
    expect(statusOf(new Chess('8/8/4k3/8/8/3NK3/8/8 w - - 0 1'))).toMatchObject({ over: true, reason: 'insufficient' })
  })

  it('validates FENs (including the side not to move being in check) and makes null-move positions', () => {
    expect(validateFen(START_FEN).ok).toBe(true)
    expect(validateFen('not a fen').ok).toBe(false)
    expect(validateFen('8/8/8/8/8/8/8/8 w - - 0 1').ok).toBe(false)
    // Black king in check from the rook but White to move: impossible.
    expect(validateFen('4k3/8/8/8/8/8/8/4RK2 w - - 0 1').ok).toBe(false)
    const n = nullMoveFen('r5k1/5ppp/8/1N6/8/8/5PPP/6K1 w - - 0 1')!
    expect(n.split(' ')[1]).toBe('b')
    expect(nullMoveFen(replay(['e4', 'f5', 'Qh5+']).fen())).toBeNull() // in check: no null move
  })

  it('game state: play, undo, redo, restart, FEN and PGN import/export, legal targets', () => {
    let g = newGame()
    for (const m of ['e2e4', 'e7e5', 'g1f3']) g = play(g, m)!
    expect(play(g, 'e1e3')).toBeNull()
    expect(g.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3'])
    g = undo(g, 2)
    expect(g.moves.map((m) => m.san)).toEqual(['e4'])
    g = redo(g)
    expect(g.moves.map((m) => m.san)).toEqual(['e4', 'e5'])
    g = redo(g)
    expect(fenOf(g)).toBe(replay(['e4', 'e5', 'Nf3']).fen())
    // A different move clears the redo stack.
    g = undo(g)
    g = play(g, { from: 'b1', to: 'c3' })!
    expect(g.redo).toEqual([])
    expect(restart(g).moves).toEqual([])
    const pgn = pgnOf(g, { White: 'Me', Black: 'You' })
    expect(pgn).toMatch(/\[White "Me"\]/)
    const back = fromPgn(pgn)
    expect(back.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nc3'])
    expect(status(fromPgn('1. f3 e5 2. g4 Qh4# 0-1'))).toMatchObject({ reason: 'checkmate' })
    const f = fromFen('8/4P1k1/8/8/8/8/5K2/8 w - - 0 1')
    expect(legalTargets(fenOf(f), 'e7')).toEqual([{ to: 'e8', promotion: true, capture: false }])
    expect(() => fromFen('garbage')).toThrow()
    // PGN with a custom start position round-trips.
    const custom = pgnOf(play(fromFen('8/4P1k1/8/8/8/8/5K2/8 w - - 0 1'), 'e7e8q')!)
    expect(custom).toMatch(/\[SetUp "1"\]/)
    expect(fromPgn(custom).moves[0].san).toBe('e8=Q')
  })

  it('parses and splits PGN files with several games, comments and variations', () => {
    const text = `[Event "A"]\n[White "Ann"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 {best by test} e5 (1... c5) 2. Qh5 Nc6 3. Bc4 Nf6?? 4. Qxf7# 1-0\n\n[Event "B"]\n[White "Bob"]\n[Black "Ann"]\n[Result "*"]\n\n1. d4 d5 *\n`
    const parts = splitPgn(text)
    expect(parts).toHaveLength(2)
    const a = parsePgn(parts[0])
    expect(a.san).toEqual(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'])
    expect(a.headers.White).toBe('Ann')
    expect(() => parsePgn('1. e4 e4')).toThrow()
    expect(toPgn({ san: ['d4'] })).toMatch(/1\. d4/)
    expect(uciLineToSan(START_FEN, ['e2e4', 'e7e5', 'e1e3'])).toEqual({ san: ['e4', 'e5'], valid: false })
  })
})

// ---------------------------------------------------------------------------------------- content

const allLessons: Lesson[] = [...LESSONS, ...ENDGAMES]

describe('chess curriculum content (every authored position and answer is checked)', () => {
  it('has unique ids, valid prerequisites and concepts', () => {
    const ids = allLessons.map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const l of allLessons) for (const p of l.prerequisites) expect(ids, `${l.id} → ${p}`).toContain(p)
    for (const c of CONCEPTS) expect(ids, c.key).toContain(c.lesson)
  })

  it('every position, demonstration and exercise is legal; answers are correct', () => {
    for (const l of allLessons)
      for (const [i, st] of l.steps.entries()) {
        const where = `${l.id} step ${i}`
        if (st.kind === 'position' || st.kind === 'demo' || st.kind === 'exercise' || st.kind === 'quiz') {
          if (st.fen || st.setup) expect(validateFen(fenOfStep(st)).ok, where).toBe(true)
        }
        if (st.kind === 'demo') {
          const r = validateLine(fenOfStep(st), st.moves)
          expect(r.valid, `${where}: ${st.moves[r.badAt ?? 0]}`).toBe(true)
          expect(st.captions.length, where).toBe(st.moves.length)
        }
        if (st.kind === 'exercise') {
          const fen = fenOfStep(st)
          if (st.answer.mate) expect(forcedMate(fen, 1), where).not.toBeNull()
          if (st.answer.moves) {
            for (const m of st.answer.moves) expect(validateLine(fen, [m]).valid, `${where}: ${m}`).toBe(true)
            // The accepted move must be the built-in search's best (material-winning) choice.
            const scored = scoreMoves(fen, 2)
            expect(st.answer.moves, `${where}: search prefers ${scored[0].san}`).toContain(scored[0].san)
          }
          if (st.answer.noMateIn1) {
            const n = nullMoveFen(fen)!
            expect(forcedMate(n, 1), where).not.toBeNull() // the threat is real
          }
          if (st.continuation) expect(validateLine(fen, st.continuation).valid, where).toBe(true)
        }
        if (st.kind === 'quiz') {
          expect(st.answer).toBeGreaterThanOrEqual(0)
          expect(st.answer).toBeLessThan(st.options.length)
        }
        if (st.kind === 'play') {
          expect(validateFen(st.fen).ok, where).toBe(true)
          expect(st.fen.split(' ')[1], where).toBe(st.side)
        }
      }
  })

  it('quiz facts hold on the board', () => {
    const q = (id: string, i: number) => allLessons.find((l) => l.id === id)!.steps[i] as Extract<Lesson['steps'][number], { kind: 'quiz' }>
    // Knight on d5 has 8 moves.
    expect(new Chess(fenOfStep(q('rules-basics', 3))).moves({ square: 'd5' })).toHaveLength(8)
    expect(new Chess(fenOfStep(q('rules-check', 2))).isCheckmate()).toBe(true)
    expect(new Chess(fenOfStep(q('rules-check', 4))).isStalemate()).toBe(true)
    expect(new Chess(fenOfStep(q('rules-special', 2))).moves()).not.toContain('O-O')
    expect(new Chess(fenOfStep(q('rules-special', 4))).moves()).toContain('exd6')
    expect(new Chess(fenOfStep(q('rules-draws', 1))).isInsufficientMaterial()).toBe(true)
    // Scholar's-mate defence: after g6 there is no mate in one; after the other options there is.
    const sch = q('open-principles', 3)
    const base = fenOfStep(sch)
    sch.options.forEach((o, i) => {
      const c = new Chess(base)
      c.move(o)
      expect(!!forcedMate(c.fen(), 1), `${o}`).toBe(i !== sch.answer)
    })
    // The threat question: Black's Ra1 is mate if it were Black's move.
    const th = q('defence-threats', 1)
    expect(forcedMate(nullMoveFen(fenOfStep(th))!, 1)).toBe('Ra1#')
    // Isolated d-pawn.
    const iqp = new Chess(fenOfStep(q('pos-pawns', 2)))
    const blackPawnFiles = iqp.board().flat().filter((p) => p && p.type === 'p' && p.color === 'b').map((p) => p!.square[0])
    expect(blackPawnFiles).toContain('d')
    expect(blackPawnFiles).not.toContain('c')
    expect(blackPawnFiles).not.toContain('e')
  })

  it('endgame demonstrations reach their goals', () => {
    const eg = (id: string) => ENDGAMES.find((l) => l.id === id)!
    const demo = (id: string) => eg(id).steps.find((s) => s.kind === 'demo') as Extract<Lesson['steps'][number], { kind: 'demo' }>
    const end = (d: ReturnType<typeof demo>) => {
      const c = new Chess(fenOfStep(d))
      for (const m of d.moves) c.move(m)
      return c
    }
    expect(end(demo('eg-basic-mates')).isCheckmate()).toBe(true)
    expect(demo('eg-passed-pawns').moves.at(-1)).toBe('a8=Q')
    expect(end(demo('eg-rook-basics')).fen().split(' ')[0]).toContain('P') // Lucena: pawn still there, checks blocked
    const opp = end(demo('eg-opposition'))
    for (const reply of opp.moves()) {
      const t = new Chess(opp.fen())
      t.move(reply)
      expect(t.moves().some((m) => m.startsWith('e8=Q')), reply).toBe(true)
    }
  })

  it('opening courses, traps and mistakes are legal; traps end where they claim', () => {
    for (const o of OPENINGS) {
      expect(validateLine(START_FEN, o.moves).valid, o.id).toBe(true)
      for (const k of Object.keys(o.why)) expect(Number(k), o.id).toBeLessThan(o.moves.length)
      for (const t of o.traps) expect(validateLine(START_FEN, t.moves).valid, `${o.id} trap ${t.name}`).toBe(true)
      for (const m of o.mistakes) expect(validateLine(START_FEN, m.moves).valid, `${o.id} mistake`).toBe(true)
      expect(identifyOpening(o.moves), o.id).not.toBeNull()
    }
    expect(replay(OPENINGS.find((o) => o.id === 'italian')!.traps[0].moves).isCheckmate()).toBe(true)
    expect(replay(OPENINGS.find((o) => o.id === 'caro-kann')!.traps[0].moves).isCheckmate()).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------- puzzle bank and openings db

describe('puzzle bank and openings database', () => {
  it('every bundled puzzle replays legally and is filed under real themes', () => {
    const all = allPuzzles()
    expect(all.length).toBeGreaterThan(2000)
    let bad = 0
    for (const p of all) if (!checkPuzzle(p)) bad++
    expect(bad).toBe(0)
    const themes = new Set(all.flatMap((p) => p.themes))
    for (const t of ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'deflection', 'attraction', 'intermezzo', 'capturingDefender', 'backRankMate', 'mateIn1', 'mateIn2', 'defensiveMove', 'rookEndgame', 'pawnEndgame']) expect(themes, t).toContain(t)
  })

  it('picks puzzles near the target rating with the requested themes', () => {
    const p = pickPuzzle({ themes: ['fork'], rating: 1500, exclude: new Set(), rnd: () => 0 })!
    expect(p.themes).toContain('fork')
    expect(Math.abs(p.rating - 1500)).toBeLessThanOrEqual(100)
    const easy = pickPuzzle({ themes: ['mateIn1'], rating: 600, exclude: new Set(), rnd: () => 0.5 })!
    expect(easy.rating).toBeLessThan(900)
  })

  it('names openings, counts book moves and builds the explorer tree', () => {
    expect(identifyOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])?.name).toMatch(/Ruy Lopez/)
    expect(identifyOpening(['e4', 'c5'])?.name).toMatch(/Sicilian/)
    expect(bookPlies(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'h4', 'h5'])).toBeGreaterThanOrEqual(6)
    const root = explorer(START_FEN)
    expect(root.moves.map((m) => m.san)).toEqual(expect.arrayContaining(['e4', 'd4', 'c4', 'Nf3']))
    const afterE4 = explorer(replay(['e4']).fen())
    expect(afterE4.name).toMatch(/King's Pawn/)
    expect(afterE4.moves.find((m) => m.san === 'c5')?.name).toMatch(/Sicilian/)
  })
})

// ---------------------------------------------------------------------------------------- evaluation and motifs

describe('move classification and motifs', () => {
  it('uses expected score, with context rules beyond centipawn thresholds', () => {
    expect(expected({ cp: 0 })).toBeCloseTo(0.5)
    expect(expected({ mate: 3 })).toBe(1)
    expect(expected({ mate: -2 })).toBe(0)
    expect(classify({ best: { cp: 30 }, played: { cp: 25 } }).quality).toBe('best')
    expect(classify({ best: { cp: 30 }, played: { cp: -300 } }).quality).toBe('mistake')
    expect(classify({ best: { cp: 30 }, played: { cp: -600 } }).quality).toBe('blunder')
    expect(classify({ best: { cp: 20 }, played: { cp: -80 } }).quality).toBe('good')
    expect(classify({ best: { cp: 20 }, played: { cp: -150 } }).quality).toBe('inaccuracy')
    // Same 400 cp drop, but the position is decided either way: capped at inaccuracy.
    const decided = classify({ best: { cp: 1200 }, played: { cp: 800 } })
    expect(decided.quality).not.toBe('blunder')
    // Allowing mate is always a blunder, even from a "lost" position.
    expect(classify({ best: { cp: -700 }, played: { mate: -3 } })).toMatchObject({ quality: 'blunder', tags: expect.arrayContaining(['allowed_mate']) })
    // Missing a mate while still winning: tagged, not a blunder.
    const mm = classify({ best: { mate: 2 }, played: { cp: 900 } })
    expect(mm.tags).toContain('missed_mate')
    expect(['inaccuracy', 'good', 'excellent', 'best']).toContain(mm.quality)
    // Missed opportunity after the opponent's mistake.
    expect(classify({ best: { cp: 300 }, played: { cp: -20 }, prevOpponentLoss: 0.25 }).tags).toContain('missed_opportunity')
    // Only move found → great; difficulty from the second-best gap.
    const great = classify({ best: { cp: 0 }, played: { cp: 0 }, second: { cp: -400 }, playedIsBest: true })
    expect(great.difficulty).toBe('hard')
    expect(great.tags).toContain('great')
    expect(classify({ best: { cp: 0 }, played: { cp: -500 }, book: true }).quality).toBe('book')
    expect(moveAccuracy(0)).toBeGreaterThan(99)
    expect(moveAccuracy(0.3)).toBeLessThan(moveAccuracy(0.1))
    expect(gameAccuracy([])).toBeNull()
  })

  it('detects forks, pins, skewers, discovered attacks, back-rank and smothered mates, loose pieces', () => {
    expect(motifsOfMove('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'b5c7')).toContain('knight_fork')
    expect(motifsOfMove('4k3/8/8/4q3/8/8/3K4/R7 w - - 0 1', 'a1e1')).toContain('pin')
    expect(motifsOfMove('8/8/2k4q/8/8/8/8/R5K1 w - - 0 1', 'a1a6')).toContain('skewer')
    expect(motifsOfMove('4k3/8/q7/8/8/8/4B3/4R1K1 w - - 0 1', 'e2a6')).toContain('discovered')
    expect(motifsOfMove('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'd1d8')).toEqual(expect.arrayContaining(['checkmate', 'back_rank']))
    expect(motifsOfMove('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'g5f7')).toEqual(expect.arrayContaining(['checkmate', 'smothered']))
    expect(motifsOfMove('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 'd1d5')).toContain('hanging')
    expect(loosePieces('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 'b').map((p) => p.square)).toEqual(['d5'])
  })
})

// ---------------------------------------------------------------------------------------- adaptive model

describe('adaptive learning model', () => {
  it('updates ratings with uncertainty, ages them, and gates display on confidence', () => {
    const start = { rating: 1200, rd: 350 }
    const win = update(start, 1500, 80, 1)
    expect(win.rating).toBeGreaterThan(1200)
    expect(win.rd).toBeLessThan(350)
    const loss = update(start, 900, 80, 0)
    expect(loss.rating).toBeLessThan(1200)
    // A weighted update moves less.
    expect(update(start, 1500, 80, 1, 0.3).rating - 1200).toBeLessThan(win.rating - 1200)
    expect(agedRd(60, 0)).toBe(60)
    expect(agedRd(60, 365)).toBeGreaterThan(200)
    expect(confidenceOf(350)).toBe('unknown')
    expect(confidenceOf(80)).toBe('high')
    expect(overall([{ skill: 'tactics', rating: 1400, rd: 100, n: 10, updatedAt: null }])).toBeNull()
    expect(skillWeights(['rookEndgame']).endgames).toBe(1)
    expect(skillWeights(['defensiveMove']).defence).toBe(1)
  })

  it('adapts difficulty to recent results and detects/resolves weaknesses', () => {
    const est = { rating: 1500, rd: 100 }
    expect(targetDifficulty(est, []).rating).toBe(1400)
    expect(targetDifficulty(est, Array(6).fill({ ok: false, rating: 1400 })).adjust).toBe('easier')
    expect(targetDifficulty(est, Array(6).fill({ ok: true, rating: 1400 })).adjust).toBe('harder')
    expect(targetDifficulty({ rating: 1200, rd: 350 }, []).rating).toBe(1100)
    expect(weaknessState([false, false, true, false])).toBe('active')
    expect(weaknessState([true, true, false, true])).toBe('none')
    expect(weaknessState([false, false, false, true, true, true, true, true, true])).toBe('resolved')
  })

  it('builds a daily plan within the available time and never forces anything', () => {
    const base = { date: '2026-12-06', available: 30, assessed: true, dueReviews: [], activeWeaknesses: [], nextLesson: { id: 'tactic-forks', title: 'Forks', minutes: 15 }, nextEndgame: null, repertoireDue: [], unreviewedGames: [], puzzleRating: 1300, goals: [], done: [] }
    const p = buildDailyPlan(base)
    expect(p.items[0].id).toBe('lesson:tactic-forks')
    expect(p.note).toMatch(/pick any/)
    expect(buildDailyPlan({ ...base, assessed: false }).items[0].kind).toBe('assessment')
    expect(buildDailyPlan({ ...base, available: 0 }).items).toEqual([])
    const due = buildDailyPlan({ ...base, dueReviews: [{ concept: 'fork', label: 'Forks' }], done: ['review:fork'] })
    expect(due.items[0]).toMatchObject({ id: 'review:fork', done: true })
    expect(buildDailyPlan({ ...base, available: 120 }).items.some((i) => i.kind === 'practice_game')).toBe(true)
  })

  it('the built-in search finds mates and material, and is labelled separately from Stockfish', () => {
    expect(forcedMate('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 1)).toBe('Rd8#')
    expect(search('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 2).san).toBe('Rxd5')
  })
})

// ---------------------------------------------------------------------------------------- Stockfish service (fake UCI engine)

const memSettings = (init: Partial<EngineSettings> = {}) => {
  let s: EngineSettings = { path: null, threads: 1, hashMb: 16, depth: 8, movetimeMs: 200, multiPv: 2, autoConnect: false, ...init }
  return { settings: () => s, save: (x: EngineSettings) => void (s = x), get: () => s }
}

describe('Stockfish service (UCI over a real child process)', () => {
  it('detects candidates, rejects unsafe paths, and connects with the UCI handshake', async () => {
    const exe = fakeEngine('ok')
    const m = memSettings()
    const sf = new StockfishService({ ...m, homeDir: tmpdir(), allowScripts: true, searchRoots: [join(exe, '..')], spotlight: false })
    const found = await sf.detect()
    expect(found.some((c) => c.path.endsWith('stockfish-fake-ok') && c.plausible)).toBe(true)
    expect(sf.inspect('relative/path').plausible).toBe(false)
    expect(sf.inspect('/definitely/not/here').note).toMatch(/No file/)
    expect(sf.inspect(tmpdir()).plausible).toBe(false)
    // A source file that only shares the name is "not a Mac program" (never "chmod +x it"), and is not offered.
    const src = join(exe, '..', 'stockfish.ts')
    writeFileSync(src, `// ${'source code '.repeat(200)}\nexport const x = 1\n`)
    expect(sf.inspect(src).note).toBe('That file is not a Mac program.')
    expect((await sf.detect()).some((c) => c.path.endsWith('stockfish.ts'))).toBe(false)
    // Production never runs scripts.
    const strict = new StockfishService({ ...memSettings(), homeDir: tmpdir(), spotlight: false })
    expect(strict.inspect(exe)).toMatchObject({ plausible: false })
    expect(strict.inspect(exe).note).toMatch(/script/)
    const st = await sf.connect(exe)
    expect(st.state).toBe('ready')
    expect(st.name).toBe('FakeFish 1.0')
    expect(st.options.map((o) => o.name)).toEqual(expect.arrayContaining(['Threads', 'Hash', 'UCI_Elo']))
    expect(m.get().path).toContain('stockfish-fake-ok') // remembered
    const t = await sf.test()
    expect(t.ok).toBe(true)
    expect(t.detail).toMatch(/best move/)
    await sf.shutdown()
    expect(sf.status().state).toBe('disconnected')
  })

  it('analyses positions: legal SAN lines, MultiPV, best move, evaluation; validates input', async () => {
    const sf = new StockfishService({ ...memSettings(), homeDir: tmpdir(), allowScripts: true, spotlight: false })
    await sf.connect(fakeEngine('ok'))
    // White can capture a loose knight: the fake engine prefers captures.
    const a = await sf.analyse('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', { depth: 8, multipv: 2 })
    expect(a.bestmove).toBe('d1d5')
    expect(a.bestSan).toBe('Rxd5')
    expect(a.lines).toHaveLength(2)
    expect(a.lines[0].score).toEqual({ cp: 300 })
    expect(a.lines[0].san[0]).toBe('Rxd5')
    expect(a.depth).toBe(8)
    // Mates are reported as mate scores.
    const m = await sf.analyse('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', { depth: 8, multipv: 1 })
    expect(m.lines[0].score).toEqual({ mate: 1 })
    await expect(sf.analyse('garbage')).rejects.toThrow(/Invalid position/)
    // Engine moves at every strength are legal.
    for (const s of STRENGTHS.slice(0, 4)) {
      const r = await sf.playMove(START_FEN, s.id)
      expect(new Chess().moves()).toContain(r.san)
    }
    await expect(sf.playMove(replay(['f3', 'e5', 'g4', 'Qh4#']).fen(), 'casual')).rejects.toThrow(/over/)
    await sf.shutdown()
  })

  it('serializes requests through one engine process (interactive before background)', async () => {
    const sf = new StockfishService({ ...memSettings(), homeDir: tmpdir(), allowScripts: true, spotlight: false })
    await sf.connect(fakeEngine('ok'))
    const order: string[] = []
    const bg = [1, 2, 3].map((n) => sf.analyse(START_FEN, { depth: 4, priority: 5 }).then(() => order.push(`bg${n}`)))
    const fg = sf.analyse(START_FEN, { depth: 4, priority: 0 }).then(() => order.push('fg'))
    await Promise.all([...bg, fg])
    expect(order.indexOf('fg')).toBeLessThan(order.indexOf('bg3'))
    await sf.shutdown()
  })

  it('handles errors: missing, not-UCI, silent, crash during search, hang, death at start', async () => {
    const mk = () => new StockfishService({ ...memSettings(), homeDir: tmpdir(), allowScripts: true, spotlight: false, timeouts: { handshakeMs: 1500, searchMs: 1500 } })
    const a = mk()
    await expect(a.connect('/no/such/stockfish')).rejects.toThrow(/No file/)
    expect(a.status().state).toBe('error')
    const b = mk()
    await expect(b.connect(fakeEngine('garbage'))).rejects.toThrow(/not with the UCI protocol/)
    const c = mk()
    await expect(c.connect(fakeEngine('silent'))).rejects.toThrow(/did not answer the UCI handshake/)
    const d = mk()
    await d.connect(fakeEngine('crash-on-go'))
    await expect(d.analyse(START_FEN, { depth: 4 })).rejects.toThrow(/stopped unexpectedly/)
    expect(d.status().state).toBe('error')
    expect(d.status().error).toMatch(/Reconnect/)
    await expect(d.analyse(START_FEN, { depth: 4 })).rejects.toThrow(/not connected/)
    const e = mk()
    await e.connect(fakeEngine('hang-on-go'))
    await expect(e.analyse(START_FEN, { depth: 4 })).rejects.toThrow(/stopped responding|too long/)
    const f = mk()
    await expect(f.connect(fakeEngine('die-at-start'))).rejects.toThrow(/stopped unexpectedly|macOS stopped/)
    // Not connected at all: a clear message, not a crash.
    await expect(mk().analyse(START_FEN)).rejects.toThrow(/not connected/)
  }, 30_000)

  it('weakened sub-1320 levels pick among near-best candidates, deterministically with a seeded rng', () => {
    const r = { bestmove: 'e2e4', ponder: null, depth: 3, timeMs: 1, lines: [{ multipv: 1, depth: 3, score: { cp: 50 }, pv: ['e2e4'], san: ['e4'], nodes: 1 }, { multipv: 2, depth: 3, score: { cp: 20 }, pv: ['d2d4'], san: ['d4'], nodes: 1 }, { multipv: 3, depth: 3, score: { cp: -400 }, pv: ['g2g4'], san: ['g4'], nodes: 1 }] }
    expect(pickWeak(r, 100, 0, () => 0.99)).toBe('d2d4')
    expect(pickWeak(r, 100, 0, () => 0)).toBe('e2e4')
    expect(pickWeak(r, 100, 1, () => 0)).toBe('g2g4') // the "blunder" branch
    expect(STRENGTHS.filter((s) => s.calibrated).every((s) => s.elo >= 1320 && s.elo <= 3190)).toBe(true)
    expect(STRENGTHS.filter((s) => s.elo < 1320).every((s) => !s.calibrated)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------- service on a real database

function setup(o: { engine?: boolean; complete?: ChessDeps['complete']; clock?: { t: Date } } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-chess-')), 'db.sqlite'))
  const mem = new Map<number, { id: number; content: string; status: string }>()
  let nextMem = 1
  const goals: { id: number; name: string; kind: string; status: string; targetDate: string | null; progress: number; tags: string[]; metric: { start: number; target: number; current: number; unit: string } | null }[] = []
  const time: { goalId: number; start: string; minutes: number; note: string }[] = []
  const events: string[] = []
  const clock = o.clock
  const svc = new ChessService({
    db: repos.db.$raw,
    emit: (e) => events.push(e.type),
    log: () => undefined,
    homeDir: tmpdir(),
    complete: o.complete,
    now: clock ? () => clock.t : undefined,
    memory: {
      get: (id) => mem.get(id) ?? null,
      add: async (text) => {
        const id = nextMem++
        mem.set(id, { id, content: text, status: 'active' })
        return id
      },
      update: (id, text) => {
        const m = mem.get(id)
        if (m) m.content = text
      }
    },
    performance: {
      createGoal: (i) => {
        const g = { id: goals.length + 1, name: i.name, kind: i.kind ?? 'long', status: 'active', targetDate: i.targetDate ?? null, progress: 0, tags: i.tags ?? [], metric: i.metric ? { start: i.metric.start ?? 0, target: i.metric.target, current: i.metric.current ?? 0, unit: i.metric.unit ?? '' } : null }
        goals.push(g)
        return g
      },
      goals: () => goals,
      setMetric: (id, metric) => void (goals.find((g) => g.id === id)!.metric = metric),
      addTime: (i) => (time.push(i), { id: time.length })
    },
    engine: { allowScripts: true, spotlight: false, searchRoots: [] }
  })
  return { svc, db: repos.db.$raw, mem, goals, time, events }
}
const connect = async (svc: ChessService) => svc.engine.connect(fakeEngine('ok'))
const until = async (fn: () => boolean, ms = 20_000) => {
  const t0 = Date.now()
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}

describe('Chess Academy service', () => {
  it('works without Stockfish: overview, lessons, puzzles, built-in opponent, clear engine messages', async () => {
    const { svc } = setup()
    const o = svc.overview()
    expect(o.engine.state).toBe('disconnected')
    expect(o.profile.assessed).toBe(false)
    expect(o.plan.items[0].kind).toBe('assessment')
    expect(o.profile.skills.every((s) => s.shown === null && s.confidence === 'unknown')).toBe(true)
    expect(o.profile.note).toMatch(/not FIDE/)
    const pz = await svc.puzzleNext({ set: 'forks' })
    expect(pz.source).toMatch(/rules-checked/)
    const mv = await svc.engineMove(START_FEN, 'casual')
    expect(mv.by).toBe('builtin')
    expect(mv.strength).toMatch(/not Stockfish/)
    await expect(svc.engineMove(START_FEN, 'casual', false)).rejects.toThrow(/not connected/)
    expect(() => svc.analyseGame(svc.saveGame({ san: ['e4', 'e5'] }).id)).toThrow(/needs Stockfish/)
    await expect(svc.practiceNext('evaluate')).rejects.toThrow(/need Stockfish/)
  })

  it('runs the adaptive placement assessment and builds a skill profile with confidence', async () => {
    const { svc, db, mem } = setup()
    let item = svc.assessmentStart()
    expect(item.total).toBeGreaterThanOrEqual(16)
    expect(item.area).toBe('rules')
    // The view never carries the answer.
    expect(JSON.stringify(item)).not.toMatch(/"answer"|"solution"/)
    let res = null
    const areas = new Set<string>()
    for (let i = 0; i < item.total; i++) {
      areas.add(item.area)
      const st = JSON.parse((db.prepare('SELECT state FROM chess_assessments WHERE id = ?').get(item.assessmentId) as { state: string }).state)
      const it = st.items[st.answers.length]
      const good = i % 3 !== 2 // answer two in three correctly
      const a = it.kind === 'choice' ? { option: good ? it.answer : (it.answer + 1) % it.options.length } : { uci: good ? it.solution : '0000' }
      const r = svc.assessmentAnswer(item.assessmentId, a)
      expect(r.correct).toBe(good)
      expect(r.explain.length).toBeGreaterThan(5)
      if (r.done) {
        res = r.result
        break
      }
      item = r.next!
    }
    expect(areas.size).toBe(8)
    expect(res).not.toBeNull()
    expect(res!.summary.length).toBe(8)
    expect(res!.recommended.length).toBeGreaterThan(0)
    const p = svc.profile()
    expect(p.assessed).toBe(true)
    expect(p.rulesKnown).toBe(true)
    expect(p.skills.filter((s) => s.shown !== null).length).toBeGreaterThanOrEqual(2)
    expect(p.skills.find((s) => s.skill === 'tactics')!.rd).toBeLessThan(350)
    await until(() => [...mem.values()].some((m) => /training ratings/.test(m.content)))
    expect(() => svc.assessmentAnswer(item.assessmentId, { option: 0 })).toThrow(/not in progress/)
  })

  it('serves puzzles without solutions, checks moves server-side, gives five-part feedback and adapts', async () => {
    const { svc, db } = setup()
    const pz = await svc.puzzleNext({ set: 'forks' })
    expect(Object.keys(pz)).not.toContain('moves')
    expect(pz.objective).toMatch(/to move/)
    const row = db.prepare('SELECT puzzle_id FROM chess_puzzle_attempts WHERE id = ?').get(pz.attemptId) as { puzzle_id: string }
    const p = allPuzzles().find((x) => x.id === row.puzzle_id)!
    // Solve it move by move.
    let r = null
    for (let k = 1; k < p.moves.length; k += 2) {
      r = await svc.puzzleMove(pz.attemptId, p.moves[k])
      expect(r.correct).toBe(true)
      if (r.done) break
      expect(r.reply).toBe(p.moves[k + 1])
    }
    expect(r!.solved).toBe(true)
    expect(r!.feedback!.principle).toMatch(/fork|two/i)
    expect(r!.feedback!.next?.concept).toBeTruthy()
    expect(r!.ratingChange!.find((x) => x.skill === 'tactics')!.after).toBeGreaterThan(1200 - 1)
    await expect(svc.puzzleMove(pz.attemptId, p.moves[1])).rejects.toThrow(/already finished/)
    // A wrong move ends the attempt and reveals the solution with an explanation of the learner's move.
    const pz2 = await svc.puzzleNext({ set: 'pins' })
    const p2 = allPuzzles().find((x) => x.id === (db.prepare('SELECT puzzle_id FROM chess_puzzle_attempts WHERE id = ?').get(pz2.attemptId) as { puzzle_id: string }).puzzle_id)!
    const c = new Chess(p2.fen)
    c.move({ from: p2.moves[0].slice(0, 2), to: p2.moves[0].slice(2, 4), promotion: p2.moves[0][4] })
    const wrong = c.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? '')).find((u) => u !== p2.moves[1] && (() => { const t = new Chess(c.fen()); t.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); return !t.isCheckmate() })())!
    const w = await svc.puzzleMove(pz2.attemptId, wrong)
    expect(w).toMatchObject({ correct: false, done: true, solved: false })
    expect(w.solution!.uci[0]).toBe(p2.moves[1])
    expect(w.feedback!.yourMove).toMatch(/not the solution/)
    await expect(svc.puzzleMove(pz2.attemptId, 'e2e4')).rejects.toThrow()
    // Hints: first the square, then the move (which counts as not solved).
    const pz3 = await svc.puzzleNext({ set: 'mates' })
    const h1 = svc.puzzleHint(pz3.attemptId)
    expect(h1.level).toBe(1)
    expect(h1.square).toMatch(/^[a-h][1-8]$/)
    const h2 = svc.puzzleHint(pz3.attemptId)
    expect(h2.move).toBeTruthy()
    const gu = await svc.puzzleGiveUp(pz3.attemptId)
    expect(gu.solved).toBe(false)
    // After repeated failures, the next puzzle is easier.
    const before = await svc.puzzleNext({ set: 'skewers' })
    await svc.puzzleGiveUp(before.attemptId)
    for (let i = 0; i < 6; i++) await svc.puzzleGiveUp((await svc.puzzleNext({ set: 'skewers' })).attemptId)
    const after = await svc.puzzleNext({ set: 'skewers' })
    expect(after.why).toMatch(/Easier/)
    expect(after.rating).toBeLessThan(before.rating)
  })

  it('records recurring weaknesses, writes them to shared memory, and respects edits and deletions', async () => {
    const { svc, mem } = setup()
    for (let i = 0; i < 5; i++) await svc.puzzleGiveUp((await svc.puzzleNext({ concept: 'fork' })).attemptId)
    const w = svc.weaknesses().find((x) => x.concept === 'fork')!
    expect(w.status).toBe('active')
    expect(w.nextReview).toBeTruthy()
    await until(() => [...mem.values()].some((m) => /recurring weakness — forks/.test(m.content)))
    const memId = [...mem.values()].find((m) => /forks/.test(m.content))!.id
    expect(svc.memories().map((m) => m.id)).toContain(memId)
    // A targeted lesson exists for it, with practice at the adapted level.
    const tl = svc.targetedLesson('fork')
    expect(tl.steps.some((s) => s.kind === 'puzzles')).toBe(true)
    expect(svc.lessons().find((l) => l.id === 'tactic-forks')!.recommended).toBe(true)
    // The tutor-facing memory reflects the user's edit, and JARVIS stops overwriting it.
    mem.get(memId)!.content = 'Chess: I miss knight forks, especially backwards ones.'
    expect(svc.memories().find((m) => m.id === memId)!.content).toMatch(/backwards/)
    // Deleting it in the Memory panel: never recreated, and the weakness is dismissed.
    mem.delete(memId)
    for (let i = 0; i < 6; i++) await svc.puzzleNext({ concept: 'fork' }).then((p) => svc.puzzleMove(p.attemptId, 'a1a1').catch(() => svc.puzzleGiveUp(p.attemptId)))
    await new Promise((r) => setTimeout(r, 50))
    expect([...mem.values()].some((m) => /forks/.test(m.content))).toBe(false)
  })

  it('teaches structured lessons: hidden answers, server-checked exercises, quizzes, play goals, completion', () => {
    const { svc } = setup()
    const l = svc.lesson('tactic-forks')
    const exIdx = l.lesson.steps.findIndex((s) => s.kind === 'exercise')
    const ex = l.lesson.steps[exIdx] as Extract<Lesson['steps'][number], { kind: 'exercise' }>
    expect(ex.answer).toEqual({})
    expect(ex.explain).toBe('')
    expect(ex.fen).toBeTruthy()
    svc.lessonStart('tactic-forks')
    const wrong = svc.lessonCheck('tactic-forks', exIdx, 'b5d6')
    expect(wrong.correct).toBe(false)
    const right = svc.lessonCheck('tactic-forks', exIdx, 'b5c7')
    expect(right.solution).toEqual(['Nc7+'])
    expect(() => svc.lessonCheck('tactic-forks', exIdx, 'e1e5')).toThrow(/not legal/)
    // Mate-in-one exercises accept any mate.
    expect(svc.lessonCheck('mate-patterns', 2, 'a1a8').correct).toBe(true)
    // Threat exercises: any move that removes the mate threat.
    const thIdx = LESSONS.find((x) => x.id === 'defence-threats')!.steps.findIndex((s) => s.kind === 'exercise')
    expect(svc.lessonCheck('defence-threats', thIdx, 'h2h3').correct).toBe(true)
    expect(svc.lessonCheck('defence-threats', thIdx, 'b5c7').correct).toBe(false)
    // Quiz
    const q = svc.lessonQuiz('rules-basics', 3, 2)
    expect(q).toMatchObject({ correct: true, answer: 2 })
    // Play goals are judged from the real moves.
    const pass = ENDGAMES.find((x) => x.id === 'eg-passed-pawns')!
    const playIdx = pass.steps.findIndex((s) => s.kind === 'play')
    const demo = pass.steps.find((s) => s.kind === 'demo') as Extract<Lesson['steps'][number], { kind: 'demo' }>
    expect(svc.lessonPlay('eg-passed-pawns', playIdx, demo.moves)).toMatchObject({ success: true, reason: 'Promoted.' })
    expect(svc.lessonPlay('eg-passed-pawns', playIdx, demo.moves.slice(0, 3)).success).toBe(false)
    expect(() => svc.lessonPlay('eg-passed-pawns', playIdx, ['b6', 'b6'])).toThrow(/illegal/)
    // Completing the last step completes the lesson with a score.
    const done = svc.lessonAdvance('tactic-forks', l.lesson.steps.length - 1)
    expect(done.status).toBe('completed')
    expect(done.score).toBeGreaterThanOrEqual(0)
    expect(svc.lessons().find((x) => x.id === 'tactic-forks')!.progress.status).toBe('completed')
  })

  it('saves and imports games (validated), identifies openings, and analyses with the engine', async () => {
    const { svc } = setup()
    expect(() => svc.saveGame({ san: ['e4', 'e4'] })).toThrow(/illegal/)
    const g = svc.saveGame({ san: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], userColor: 'b', strength: 'casual' })
    expect(g.result).toBe('1-0')
    expect(g.opening).toBeTruthy()
    expect(g.black).toBe('You')
    const imp = svc.importPgn(`[White "Owen"]\n[Black "Bot"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1\n\n[White "X"]\n[Black "Owen"]\n\n1. e4 e4 *\n`, { userName: 'owen' })
    expect(imp.imported).toHaveLength(1)
    expect(imp.imported[0].userColor).toBe('w')
    expect(imp.errors[0]).toMatch(/Game 2/)
    const d = svc.game(g.id)
    expect(d.fens).toHaveLength(7)
    expect(d.pgn).toMatch(/Qxf7#/)
    await connect(svc)
    svc.analyseGame(g.id, 8)
    await until(() => svc.game(g.id).analysis?.status === 'done')
    const a = svc.game(g.id).analysis!
    expect(a.moves).toHaveLength(7)
    expect(a.method).toMatch(/expected score/)
    expect(a.report!.accuracy.w).not.toBeNull()
    expect(a.report!.summary.join(' ')).toMatch(/accuracy/)
    expect(a.moves.every((m) => m.bestSan === null || typeof m.bestSan === 'string')).toBe(true)
    expect(a.moves[0].quality).toBe('book')
    // Game review recommends lessons for the concepts behind the user's errors.
    expect(Array.isArray(a.report!.recommendations)).toBe(true)
    svc.deleteGame(g.id)
    expect(() => svc.game(g.id)).toThrow(/no longer exists/)
    await svc.stop()
  }, 40_000)

  it('repertoire: memorization and familiarity tracked separately; explorer and quiz', () => {
    const { svc, mem } = setup()
    expect(() => svc.saveRepertoire({ color: 'w', name: 'x', moves: ['e4', 'e4'] })).toThrow(/illegal/)
    const r = svc.saveRepertoire({ color: 'w', name: '', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], courseId: 'italian' })
    expect(r.name).toMatch(/Italian/)
    expect(r.memorization).toBeNull()
    const d1 = svc.drillResult(r.id, { correct: 3, total: 3 })
    expect(d1.memorization).toBe(1)
    expect(d1.familiarity).toBeNull() // studying the course is separate
    svc.openingStudy('italian', 'moves')
    svc.openingStudy('italian', 'plans')
    const quiz = svc.openingQuiz('italian')
    expect(quiz.options).toHaveLength(3)
    const ans = svc.openingQuizAnswer('italian', 0)
    expect(ans.explain).toMatch(/Italian/)
    const after = svc.repertoire()[0]
    expect(after.familiarity).toBeGreaterThan(0)
    expect(after.memorization).toBe(1)
    expect(svc.explorer(START_FEN).moves.length).toBeGreaterThan(10)
    expect(svc.searchOpenings('najdorf').length).toBeGreaterThan(0)
    return until(() => [...mem.values()].some((m) => /repertoire: as White Italian/.test(m.content)))
  })

  it('Chess Library: save, search by text, kind, position, opening and date; delete', () => {
    const { svc } = setup()
    expect(() => svc.librarySave({ kind: 'position', title: 'bad', fen: 'nope' })).toThrow(/Invalid position/)
    const a = svc.librarySave({ kind: 'position', title: 'Knight fork pattern', body: 'Royal fork on c7', fen: 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', tags: ['fork'], concept: 'fork' })
    svc.librarySave({ kind: 'game', title: 'Scholar', pgn: '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0' })
    svc.librarySave({ kind: 'note', title: 'Endgame idea', body: 'Opposition matters' })
    expect(svc.librarySearch({ text: 'royal fork' }).map((x) => x.id)).toEqual([a.id])
    expect(svc.librarySearch({ kind: 'note' })).toHaveLength(1)
    expect(svc.librarySearch({ fen: 'r3k3/8/8/1N6/8/8/8/4K3 b - - 0 1' })).toHaveLength(1)
    expect(svc.librarySearch({ concept: 'fork' })).toHaveLength(1)
    expect(svc.librarySearch({ opening: 'Italian' }).length + svc.librarySearch({ opening: 'Bishop' }).length).toBeGreaterThan(0)
    expect(svc.librarySearch({ from: '2999-01-01' })).toHaveLength(0)
    svc.libraryDelete(a.id)
    expect(svc.librarySearch({ text: 'royal' })).toHaveLength(0)
  })

  it('tutor: grounded in engine facts, validates AI moves and exercises, falls back without AI', async () => {
    let prompt = ''
    let exercise: unknown = { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', prompt: 'Mate', solution: ['Rd8#'] }
    const ai: ChessDeps['complete'] = async (p) => {
      prompt = `${p.system}\n${p.prompt}`
      return JSON.stringify({ exercise, answer: 'Take the knight.', arrows: [{ from: 'd1', to: 'd5', tone: 'good' }, { from: 'z9', to: 'd5' }], squares: ['d5', 'x1'], variations: [{ label: 'Win it', san: ['Rxd5', 'Ke7'] }, { label: 'Nonsense', san: ['Rxd5', 'Qh4'] }] })
    }
    const { svc } = setup({ complete: ai })
    // Without the engine: says so in the facts given to the AI.
    const r0 = await svc.tutorAsk({ question: 'What should I play?', fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1' })
    expect(prompt).toMatch(/ENGINE FACTS: none/)
    expect(r0.source).toBe('ai')
    expect(r0.arrows).toEqual([{ from: 'd1', to: 'd5', tone: 'good' }])
    expect(r0.squares).toEqual(['d5'])
    expect(r0.variations[0]).toMatchObject({ san: ['Rxd5', 'Ke7'], valid: true })
    expect(r0.variations[1].valid).toBe(false)
    expect(r0.warnings.join(' ')).toMatch(/illegal move/)
    expect(r0.exercise).toMatchObject({ solution: ['Rd8#'], verified: 'rules' })
    // With the engine: engine facts and threats are included and attributed.
    await connect(svc)
    const r1 = await svc.tutorAsk({ question: 'What is my opponent threatening?', fen: 'r5k1/5ppp/8/1N6/8/8/5PPP/6K1 w - - 0 1' })
    expect(prompt).toMatch(/ENGINE FACTS \(FakeFish/)
    expect(r1.engine?.source).toBe('stockfish')
    expect(r1.threat?.san).toBe('Ra1#')
    expect(r1.exercise).toMatchObject({ solution: ['Rd8#'], verified: 'engine' })
    // Engine disagrees with the AI's exercise → discarded with a warning.
    exercise = { fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', prompt: 'Best move?', solution: ['Ke2'] }
    const r1b = await svc.tutorAsk({ question: 'Give me an exercise', fen: START_FEN })
    expect(r1b.exercise).toBeNull()
    expect(r1b.warnings.join(' ')).toMatch(/Stockfish does not agree/)
    await svc.stop()
    // No AI: rule-based reply, clearly labelled.
    const { svc: plain } = setup()
    const r2 = await plain.tutorAsk({ question: 'Explain', fen: 'r5k1/5ppp/8/1N6/8/8/5PPP/6K1 w - - 0 1' })
    expect(r2.source).toBe('rules')
    expect(r2.text).toMatch(/Engine analysis is unavailable/)
    expect(r2.text).toMatch(/Ra1#/)
    // AI failure → rule-based with a warning.
    const { svc: broken } = setup({ complete: async () => { throw new Error('no key') } })
    const r3 = await broken.tutorAsk({ question: 'Explain', fen: START_FEN })
    expect(r3.source).toBe('rules')
    expect(r3.warnings[0]).toMatch(/unavailable/)
  }, 30_000)

  it('AI-guided practice: bank exercises with hidden solutions, engine-judged evaluation, AI plan review', async () => {
    const { svc, db } = setup({ complete: async () => JSON.stringify({ verdict: 'partly', solution: 'Minority attack', why: 'b4-b5 creates a weak c-pawn', yourMove: 'You saw the queenside', principle: 'Play where the structure points' }) })
    const ex = await svc.practiceNext('tactic')
    expect(Object.keys(ex)).not.toContain('solution')
    const sol = JSON.parse((db.prepare('SELECT solution FROM chess_practice WHERE id = ?').get(ex.id) as { solution: string }).solution)
    const r = await svc.practiceAnswer(ex.id, { uci: sol.uci })
    expect(r.correct).toBe(true)
    expect(r.feedback.solution.length).toBeGreaterThan(0)
    await expect(svc.practiceAnswer(ex.id, { uci: sol.uci })).rejects.toThrow(/already answered/)
    const th = await svc.practiceNext('threat')
    expect(th.prompt).toMatch(/threatening/)
    const plan = await svc.practiceNext('plan')
    const pr = await svc.practiceAnswer(plan.id, { text: 'Push b4 and b5 to attack the queenside.' })
    expect(pr.feedback.source).toBe('ai')
    expect(pr.feedback.why).toMatch(/weak c-pawn/)
    await connect(svc)
    const ev = await svc.practiceNext('evaluate')
    expect(ev.options).toHaveLength(3)
    const evAns = JSON.parse((db.prepare('SELECT solution FROM chess_practice WHERE id = ?').get(ev.id) as { solution: string }).solution).answer
    expect((await svc.practiceAnswer(ev.id, { option: evAns })).correct).toBe(true)
    await svc.stop()
  }, 30_000)

  it('daily plan, training sessions, Performance goals/time, reports and data reset', async () => {
    const clock = { t: new Date('2026-12-07T10:00:00') }
    const { svc, goals, time } = setup({ clock })
    svc.setPrefs({ availability: [0, 45, 45, 45, 45, 45, 0] })
    const plan = svc.dailyPlan()
    expect(plan.available).toBe(45) // Monday
    expect(plan.items[0].kind).toBe('assessment')
    expect(() => svc.setPrefs({ availability: [1, 2] })).toThrow(/7 values/)
    // Goals through Performance Intelligence (ordinary goals tagged chess); rating targets need evidence.
    expect(() => svc.createGoal({ name: 'Reach 1600 tactics', metric: { skill: 'tactics', target: 1600 } })).toThrow(/not established/)
    const g = svc.createGoal({ name: 'Improve at chess', targetDate: '2027-06-01' })
    expect(goals[0]).toMatchObject({ id: g.id, tags: ['chess'] })
    expect(svc.profile()).toMatchObject({ tracking: true, goalId: g.id })
    // Activity 0, +4 min, +8 min → one session; a 30-minute gap closes it into a time entry.
    await svc.puzzleNext({ set: 'forks' })
    clock.t = new Date('2026-12-07T10:04:00')
    svc.lessonStart('tactic-forks')
    clock.t = new Date('2026-12-07T10:08:00')
    svc.lessonQuiz('rules-basics', 3, 2)
    clock.t = new Date('2026-12-07T10:40:00')
    svc.tick()
    expect(time).toHaveLength(1)
    expect(time[0]).toMatchObject({ goalId: g.id, minutes: 8 })
    expect(time[0].note).toMatch(/Chess Academy/)
    const st = svc.stats(7)
    expect(st.totals.minutes).toBe(8)
    expect(st.totals.sessions).toBe(1)
    const sec = svc.reportSection(new Date('2026-12-07T00:00:00'), new Date('2026-12-07T00:00:00'))!
    expect(sec.name).toBe('Chess Academy')
    expect(sec.lines[0]).toMatch(/8 min of training on 1 day/)
    expect(svc.reportSection(new Date('2026-11-01T00:00:00'), new Date('2026-11-07T00:00:00'))).toBeNull()
    // Summary for the main overview.
    expect(svc.summary()).toMatchObject({ active: true, engine: 'disconnected' })
    svc.resetAll()
    expect(svc.stats(30).totals.puzzles).toBe(0)
    expect(svc.profile().assessed).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------- tools and routing

describe('chess tools and routing', () => {
  it('routes chess requests to the chess tools', () => {
    for (const t of ['Why is this move bad in my chess game?', 'Explain the Sicilian Defence', 'Give me some tactics puzzles', 'Connect Stockfish', 'teach me endgames']) expect(routeGroups(t, 'assistant' as never).has('chess'), t).toBe(true)
    expect(routeGroups('what is the weather', 'assistant' as never).has('chess')).toBe(false)
    expect(chessTools.map((t) => t.name)).toEqual(['chess_status', 'chess_analyse', 'chess_open', 'chess_library', 'chess_goal'])
  })

  it('tools report facts and never invent evaluations', async () => {
    const { svc } = setup()
    const nav: unknown[] = []
    const ctx = { chess: svc, emit: (e: unknown) => nav.push(e) } as never
    const run = (name: string, input: unknown) => chessTools.find((t) => t.name === name)!.run(input as never, ctx)
    expect(String(await run('chess_status', {}))).toMatch(/not taken yet[\s\S]*not official[\s\S]*Stockfish: not connected/)
    expect(String(await run('chess_analyse', { moves: ['e4'] }))).toMatch(/not connected, so there is no engine evaluation/)
    expect(String(await run('chess_analyse', { fen: 'bad' }))).toMatch(/not a legal position/)
    await run('chess_open', { section: 'tactics' })
    expect(nav[0]).toMatchObject({ type: 'navigate', target: 'view:learn', tab: 'chess:tactics' })
    expect(String(await run('chess_library', { action: 'save', title: 'Note', body: 'x' }))).toMatch(/Saved/)
    await connect(svc)
    const out = String(await run('chess_analyse', { fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', depth: 8 }))
    expect(out).toMatch(/Stockfish \(FakeFish 1\.0, depth 8\)/)
    expect(out).toMatch(/Rxd5/)
    await svc.stop()
  }, 20_000)
})
