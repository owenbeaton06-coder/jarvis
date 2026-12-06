// Deterministic evaluation maths for Chess Academy: converting engine scores to expected scores,
// classifying moves, accuracy, and practical difficulty. Engine numbers come only from Stockfish;
// nothing here (and no AI) invents an evaluation.
//
// MOVE CLASSIFICATION METHOD (also shown in the app under "How moves are classified")
// 1. Each engine score (centipawns or mate, from the mover's point of view) becomes an expected
//    score E in [0, 1] with the logistic model Lichess publishes for its analysis:
//      E = 1 / (1 + exp(-0.00368208 · cp));  mate for the mover → 1, mate against → 0.
//    Using expected score instead of raw centipawns means losing 150 cp in a level position is
//    serious, while losing 150 cp when already +9 changes nothing practical.
// 2. Loss = E(best move) − E(played move), from the mover's point of view (never negative).
// 3. Quality: loss < 0.02 best · < 0.05 excellent · < 0.10 good · < 0.20 inaccuracy · < 0.30 mistake ·
//    otherwise blunder — then adjusted by context:
//      • decided positions: when the result is not in doubt both before and after (E ≥ 0.92 or
//        ≤ 0.08), the quality is capped at "inaccuracy" and tagged "decided";
//      • allowing a forced mate that was not there before is always a blunder;
//      • missing a forced mate while staying clearly winning is tagged "missed mate" (an inaccuracy
//        at most, unless it threw the win away);
//      • a missed opportunity is tagged when the opponent's previous move gave a chance (their loss
//        ≥ 0.15) and this move gave most of it back (loss ≥ 0.15);
//      • opening moves found in the named-openings database are "book".
// 4. Practical difficulty (separate from quality) comes from the engine's second-best move: when
//    only one move keeps the evaluation (gap ≥ 0.20 to the next) the position is "hard" (an only
//    move); finding it earns the "great" tag. Several good moves → "easy".
// 5. The concept (fork, pin, hanging piece, back rank…) is detected on the board from the engine's
//    best line, separately from quality (see motifs.ts).

export type Score = { cp: number; mate?: undefined } | { mate: number; cp?: undefined }
export const fmtScore = (s: Score | null | undefined, pov: 'w' | 'b' = 'w', mover: 'w' | 'b' = 'w'): string => {
  if (!s) return '—'
  const sign = pov === mover ? 1 : -1
  if (s.mate !== undefined) {
    const m = s.mate * sign
    return m === 0 ? '#' : m > 0 ? `#${m}` : `#-${-m}`
  }
  const v = (s.cp! * sign) / 100
  return `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 10 ? 0 : 1)}`
}

const K = 0.00368208
/** Expected score for the side the score belongs to. */
export function expected(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 1 : s.mate < 0 ? 0 : 0
  return 1 / (1 + Math.exp(-K * Math.max(-3000, Math.min(3000, s.cp!))))
}
/** Flips a score to the other side's point of view. */
export const negate = (s: Score): Score => (s.mate !== undefined ? { mate: -s.mate } : { cp: -s.cp! })
/** A score as White's centipawns, for graphs (mates clamp to ±1500). */
export function whiteCp(s: Score, mover: 'w' | 'b'): number {
  const v = s.mate !== undefined ? (s.mate > 0 ? 1500 : s.mate < 0 ? -1500 : 0) : Math.max(-1500, Math.min(1500, s.cp!))
  return mover === 'w' ? v : -v
}

export type Quality = 'book' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'
export type MoveTag = 'decided' | 'allowed_mate' | 'missed_mate' | 'missed_win' | 'missed_opportunity' | 'only_move' | 'great'
export const QUALITY_LABEL: Record<Quality, string> = { book: 'Book', best: 'Best', excellent: 'Excellent', good: 'Good', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' }
export const TAG_LABEL: Record<MoveTag, string> = { decided: 'result already decided', allowed_mate: 'allowed a forced mate', missed_mate: 'missed a forced mate', missed_win: 'let a win slip', missed_opportunity: 'missed opportunity', only_move: 'only move', great: 'found the only move' }

export interface MoveVerdict {
  quality: Quality
  tags: MoveTag[]
  /** Expected-score loss (0–1) from the mover's point of view. */
  loss: number
  before: number
  after: number
  difficulty: 'easy' | 'moderate' | 'hard' | null
}

/**
 * @param best   engine score of the position before the move (= best move), mover's POV
 * @param played engine score after the played move, mover's POV
 * @param second engine score of the second-best move (MultiPV 2), mover's POV, when known
 * @param prevOpponentLoss the opponent's loss on their previous move (for missed opportunities)
 */
export function classify(o: { best: Score; played: Score; second?: Score | null; book?: boolean; playedIsBest?: boolean; prevOpponentLoss?: number | null }): MoveVerdict {
  const before = expected(o.best)
  const after = Math.min(before, expected(o.played))
  const loss = o.playedIsBest ? 0 : Math.max(0, before - after)
  const tags: MoveTag[] = []
  let difficulty: MoveVerdict['difficulty'] = null
  if (o.second) {
    const gap = before - expected(o.second)
    difficulty = gap >= 0.2 ? 'hard' : gap >= 0.07 ? 'moderate' : 'easy'
    if (gap >= 0.2) tags.push('only_move')
  }
  if (o.book) return { quality: 'book', tags: [], loss, before, after, difficulty }
  let q: Quality = loss < 0.02 ? 'best' : loss < 0.05 ? 'excellent' : loss < 0.1 ? 'good' : loss < 0.2 ? 'inaccuracy' : loss < 0.3 ? 'mistake' : 'blunder'
  const rank = (x: Quality) => ['book', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'].indexOf(x)
  const allowedMate = o.played.mate !== undefined && o.played.mate < 0 && !(o.best.mate !== undefined && o.best.mate < 0)
  if (allowedMate) {
    q = 'blunder'
    tags.push('allowed_mate')
  } else if ((before >= 0.92 && after >= 0.92) || (before <= 0.08 && after <= 0.08)) {
    if (rank(q) > rank('inaccuracy')) q = 'inaccuracy'
    if (loss >= 0.1) tags.push('decided')
  }
  if (o.best.mate !== undefined && o.best.mate > 0 && !(o.played.mate !== undefined && o.played.mate > 0)) {
    if (after >= 0.92) {
      tags.push('missed_mate')
      if (rank(q) > rank('inaccuracy')) q = 'inaccuracy'
    } else tags.push('missed_win')
  } else if (before >= 0.8 && after < 0.6) tags.push('missed_win')
  if ((o.prevOpponentLoss ?? 0) >= 0.15 && loss >= 0.15) tags.push('missed_opportunity')
  if (tags.includes('only_move') && loss < 0.02) tags.push('great')
  return { quality: q, tags, loss, before, after, difficulty }
}

/** Per-move accuracy (0–100) from the expected-score drop, Lichess's published curve. */
export function moveAccuracy(lossFraction: number): number {
  const d = Math.max(0, lossFraction * 100)
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * d) - 3.1669))
}
export function gameAccuracy(losses: number[]): number | null {
  if (!losses.length) return null
  return Math.round((losses.reduce((a, l) => a + moveAccuracy(l), 0) / losses.length) * 10) / 10
}

/** Plain-language evaluation for a score from White's point of view. */
export function describeEval(s: Score, mover: 'w' | 'b'): string {
  const white = mover === 'w' ? s : negate(s)
  if (white.mate !== undefined) return white.mate > 0 ? `White has a forced mate in ${white.mate}` : white.mate < 0 ? `Black has a forced mate in ${-white.mate}` : 'Checkmate'
  const v = white.cp! / 100
  const a = Math.abs(v)
  const side = v > 0 ? 'White' : 'Black'
  if (a < 0.3) return 'The position is roughly equal'
  if (a < 0.9) return `${side} is slightly better`
  if (a < 2) return `${side} is clearly better`
  if (a < 4) return `${side} is winning`
  return `${side} is completely winning`
}
