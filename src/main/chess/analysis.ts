// Game analysis: every position of a game is analysed by Stockfish (MultiPV 2), each move is
// classified with the documented method in evaluation.ts, the concept behind each error is found on
// the board, and a post-game report is built. All numbers come from the engine; nothing is invented.
import { classify, expected, gameAccuracy, negate, QUALITY_LABEL, TAG_LABEL, whiteCp, type Quality, type Score } from '@shared/chess/evaluation'
import { mainMotif, motifsOfLine, motifsOfMove, MOTIF_LABEL, type Motif } from '@shared/chess/motifs'
import { Chess, moveLabel, sideName } from '@shared/chess/rules'
import { CONCEPT, conceptsOfMotifs } from '@shared/chess/skills'
import type { GameReport, MoveAnalysis, PositionAnalysis } from '@shared/chess/types'
import { OPENINGS } from '@shared/chess/openings'

export const METHOD = 'Stockfish evaluates every position (MultiPV 2). Scores become expected scores with the logistic model Lichess publishes; a move’s loss is the drop in the mover’s expected score versus the best move. Quality bands: best < 2%, excellent < 5%, good < 10%, inaccuracy < 20%, mistake < 30%, blunder ≥ 30% — adjusted for context: decided positions are capped at inaccuracy, allowing a forced mate is always a blunder, missed mates and missed opportunities are tagged, and opening-book moves are “book”. Practical difficulty comes from the gap to the second-best move; the concept is detected on the board.'

export interface AnalyseInput {
  startFen: string
  san: string[]
  uci: string[]
  fens: string[]
  bookPlies: number
  depth: number
  analyse: (fen: string) => Promise<PositionAnalysis>
  onProgress?: (done: number, total: number, partial: MoveAnalysis[]) => void
  signal?: AbortSignal
}

const terminal = (fen: string): Score | null => {
  const c = new Chess(fen)
  if (c.isCheckmate()) return { mate: 0 }
  if (c.isDraw()) return { cp: 0 }
  return null
}
const score0 = (a: PositionAnalysis, i: number): Score | null => a.lines[i]?.score ?? null

export async function analyseMoves(i: AnalyseInput): Promise<MoveAnalysis[]> {
  const positions = [i.startFen, ...i.fens]
  const evals: (PositionAnalysis | null)[] = []
  for (let k = 0; k < positions.length; k++) {
    if (i.signal?.aborted) throw new Error('Analysis cancelled.')
    evals.push(terminal(positions[k]) ? null : await i.analyse(positions[k]))
    i.onProgress?.(k + 1, positions.length, [])
  }
  const out: MoveAnalysis[] = []
  let prevLoss: number | null = null
  for (let p = 0; p < i.san.length; p++) {
    const before = evals[p]
    const fenBefore = positions[p]
    const mover = fenBefore.split(' ')[1] as 'w' | 'b'
    if (!before) break
    const best = score0(before, 0) ?? { cp: 0 }
    const second = score0(before, 1)
    const afterTerm = terminal(positions[p + 1])
    // The score after the move, from the mover's point of view.
    const played: Score = afterTerm ? (afterTerm.mate === 0 ? { mate: 1 } : { cp: 0 }) : negate(score0(evals[p + 1]!, 0) ?? { cp: 0 })
    const playedIsBest = before.bestmove === i.uci[p]
    const v = classify({ best, played: playedIsBest ? best : played, second, book: p < i.bookPlies, playedIsBest, prevOpponentLoss: prevLoss })
    prevLoss = v.loss
    const bestLine = before.lines[0]?.pv ?? []
    let concept: string | null = null
    let missed: string | null = null
    if (['inaccuracy', 'mistake', 'blunder'].includes(v.quality)) {
      // What the move allowed (the opponent's best reply) and what it missed (our best line).
      const allowed = evals[p + 1]?.lines[0]?.pv ?? []
      const allowedM = allowed.length ? motifsOfLine(positions[p + 1], allowed, 3) : []
      const missedM = bestLine.length ? motifsOfLine(fenBefore, bestLine, 3) : []
      concept = mainMotif(allowedM)
      missed = mainMotif(missedM)
    } else if (v.tags.includes('great')) concept = mainMotif(motifsOfMove(fenBefore, i.uci[p]))
    out.push({
      ply: p,
      san: i.san[p],
      uci: i.uci[p],
      mover,
      fenBefore,
      best,
      bestUci: before.bestmove,
      bestSan: before.bestSan,
      bestLine: before.lines[0]?.san ?? [],
      played: playedIsBest ? best : played,
      second,
      quality: v.quality,
      tags: v.tags,
      loss: Math.round(v.loss * 1000) / 1000,
      difficulty: v.difficulty,
      concept,
      missed,
      whiteCp: whiteCp(playedIsBest ? best : played, mover),
      depth: before.depth
    })
  }
  return out
}

const motifConcept = (m: string | null) => (m ? conceptsOfMotifs([m as Motif])[0] ?? null : null)

export function buildReport(moves: MoveAnalysis[], o: { startFen: string; userColor: 'w' | 'b' | null; opening: { eco: string; name: string } | null; bookPlies: number }): GameReport {
  const counts = { w: {} as Record<Quality, number>, b: {} as Record<Quality, number> }
  for (const side of ['w', 'b'] as const) for (const q of Object.keys(QUALITY_LABEL) as Quality[]) counts[side][q] = 0
  for (const m of moves) counts[m.mover][m.quality]++
  const losses = (side: 'w' | 'b') => moves.filter((m) => m.mover === side && m.quality !== 'book').map((m) => m.loss)
  const accuracy = { w: gameAccuracy(losses('w')), b: gameAccuracy(losses('b')) }
  // Critical moments: the biggest swings, plus decisive turning points.
  const critical = [...moves]
    .filter((m) => ['mistake', 'blunder'].includes(m.quality) || m.tags.includes('missed_mate') || m.tags.includes('missed_opportunity') || m.tags.includes('great'))
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 6)
    .sort((a, b) => a.ply - b.ply)
    .map((m) => {
      const label = `${moveLabel(m.ply, m.san, o.startFen)} — ${m.tags.includes('great') ? 'found the only move' : QUALITY_LABEL[m.quality].toLowerCase()}`
      const parts: string[] = []
      if (m.tags.includes('great')) parts.push(`${sideName(m.mover)} found the only good move${m.concept ? ` (${MOTIF_LABEL[m.concept as Motif]})` : ''}.`)
      else {
        if (m.bestSan) parts.push(`Stockfish preferred ${m.bestSan}${m.bestLine.length > 1 ? ` (${m.bestLine.slice(0, 4).join(' ')})` : ''}.`)
        if (m.concept) parts.push(`It allowed a tactic for the opponent (${MOTIF_LABEL[m.concept as Motif]}).`)
        if (m.missed && m.missed !== m.concept) parts.push(`It missed a chance (${MOTIF_LABEL[m.missed as Motif]}).`)
        for (const t of m.tags) if (t !== 'only_move') parts.push(`(${TAG_LABEL[t]})`)
      }
      parts.push(`Expected score ${Math.round(expected(m.best) * 100)}% → ${Math.round(Math.min(expected(m.best), expected(m.played)) * 100)}% for ${sideName(m.mover)}.`)
      return { ply: m.ply, label, why: parts.join(' ') }
    })
  // Concepts behind the user's errors (both sides when the user's colour is unknown).
  const mine = moves.filter((m) => (o.userColor ? m.mover === o.userColor : true) && ['inaccuracy', 'mistake', 'blunder'].includes(m.quality))
  const cc = new Map<string, number>()
  for (const m of mine)
    for (const c of [motifConcept(m.concept), motifConcept(m.missed)]) if (c) cc.set(c, (cc.get(c) ?? 0) + 1)
  const concepts = [...cc.entries()].sort((a, b) => b[1] - a[1]).map(([concept, count]) => ({ concept, label: CONCEPT[concept]?.label ?? concept, count }))
  // Opening: where the game left the named-openings database, and how the user stood then.
  const leftBookAt = o.bookPlies < moves.length ? o.bookPlies : null
  const afterOpening = moves.filter((m) => m.ply >= o.bookPlies && m.ply < o.bookPlies + 6)
  const userOpeningLoss = afterOpening.filter((m) => !o.userColor || m.mover === o.userColor).reduce((a, m) => a + m.loss, 0)
  const openingVerdict = !o.opening ? 'The opening was not found in the named-openings database.' : userOpeningLoss >= 0.2 ? `Trouble soon after leaving known theory (${Math.round(userOpeningLoss * 100)}% expected score lost in the next few moves) — worth studying this opening.` : 'The opening phase went without serious errors.'
  const recommendations: GameReport['recommendations'] = []
  for (const c of concepts.slice(0, 3)) {
    const def = CONCEPT[c.concept]
    if (def) recommendations.push({ kind: 'lesson', id: def.lesson, label: `Lesson: ${def.label}`, why: `${c.count} error${c.count > 1 ? 's' : ''} in this game involved ${def.label.toLowerCase()}.` }, { kind: 'puzzles', id: c.concept, label: `Puzzles: ${def.label}`, why: 'Targeted practice of the same pattern.' })
  }
  if (o.opening && userOpeningLoss >= 0.2) {
    const course = OPENINGS.find((x) => o.opening!.name.toLowerCase().startsWith(x.name.split(/[,(]/)[0].trim().toLowerCase()))
    recommendations.push({ kind: 'opening', id: course?.id ?? o.opening.name, label: `Opening: ${course?.name ?? o.opening.name}`, why: 'The game went wrong shortly after the opening.' })
  }
  const summary: string[] = []
  for (const side of ['w', 'b'] as const) {
    const c = counts[side]
    summary.push(`${sideName(side)}${o.userColor === side ? ' (you)' : ''}: accuracy ${accuracy[side] ?? '—'}% · ${c.blunder} blunder${c.blunder === 1 ? '' : 's'}, ${c.mistake} mistake${c.mistake === 1 ? '' : 's'}, ${c.inaccuracy} inaccurac${c.inaccuracy === 1 ? 'y' : 'ies'}.`)
  }
  if (concepts[0]) summary.push(`Most frequent theme in ${o.userColor ? 'your' : 'the'} errors: ${concepts[0].label.toLowerCase()}.`)
  return { accuracy, counts, critical, opening: { name: o.opening?.name ?? null, eco: o.opening?.eco ?? null, leftBookAt, verdict: openingVerdict }, concepts, recommendations, summary }
}
