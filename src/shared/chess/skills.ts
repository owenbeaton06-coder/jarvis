// The adaptive learning model behind Chess Academy (deterministic, explainable).
//
// SKILL RATINGS — seven separate "training ratings" (NOT FIDE or any official rating), each a
// Glicko-1 estimate with a rating deviation (RD) that expresses how unsure we are:
//   • everything starts unknown: 1200 ± RD 350;
//   • each exercise has a difficulty on the same scale (Lichess puzzle ratings for puzzles, a
//     calibrated difficulty for authored questions); solving it or not updates the skills it trains,
//     weighted by how much it trains each one;
//   • the RD shrinks with evidence and grows again with time away (about 2 years from certain to
//     unknown), so confidence is earned, not assumed;
//   • a rating is only shown once RD < 200; otherwise "not enough evidence yet".
// ADAPTIVE DIFFICULTY — exercises are chosen ~100 points below the current estimate (≈ 64% expected
// success), moved down 200 after a run of failures and up 150 after a run of successes.
import type { Motif } from './motifs'

export const SKILLS = ['tactics', 'calculation', 'openings', 'positional', 'endgames', 'defence', 'strategy'] as const
export type Skill = (typeof SKILLS)[number]
export const SKILL_LABEL: Record<Skill, string> = { tactics: 'Tactical awareness', calculation: 'Calculation', openings: 'Opening knowledge', positional: 'Positional understanding', endgames: 'Endgame knowledge', defence: 'Defensive awareness', strategy: 'Strategic planning' }

export const INITIAL_RATING = 1200
export const INITIAL_RD = 350
export const MIN_RD = 45
export const SHOW_RD = 200
const Q = Math.log(10) / 400
/** RD growth per day of inactivity: 50 → 350 in about 730 days. */
const C2 = (350 * 350 - 50 * 50) / 730

export interface SkillEstimate {
  skill: Skill
  rating: number
  rd: number
  n: number
  updatedAt: string | null
}

export const g = (rd: number) => 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI))
export const expectedScore = (r: number, rj: number, rdj: number) => 1 / (1 + Math.pow(10, (-g(rdj) * (r - rj)) / 400))

/** RD after `days` without practice. */
export const agedRd = (rd: number, days: number) => Math.min(INITIAL_RD, Math.sqrt(rd * rd + C2 * Math.max(0, days)))

/** One Glicko-1 update against an exercise of difficulty `rj` (± rdj), outcome s ∈ [0, 1], weight w ∈ (0, 1]. */
export function update(est: { rating: number; rd: number }, rj: number, rdj: number, s: number, w = 1): { rating: number; rd: number } {
  const gj = g(rdj)
  const E = expectedScore(est.rating, rj, rdj)
  const d2inv = Q * Q * gj * gj * E * (1 - E) * w
  const denom = 1 / (est.rd * est.rd) + d2inv
  const rating = est.rating + ((Q / denom) * gj * (s - E) * w)
  const rd = Math.max(MIN_RD, Math.sqrt(1 / denom))
  return { rating: Math.round(Math.max(100, Math.min(3200, rating)) * 10) / 10, rd: Math.round(rd * 10) / 10 }
}

export type Confidence = 'unknown' | 'low' | 'medium' | 'high'
export const confidenceOf = (rd: number): Confidence => (rd < 90 ? 'high' : rd < 150 ? 'medium' : rd < SHOW_RD ? 'low' : 'unknown')

/** A combined estimate (precision-weighted mean), only from skills with some evidence. */
export function overall(skills: SkillEstimate[]): { rating: number; rd: number } | null {
  const known = skills.filter((s) => s.rd < SHOW_RD + 50)
  if (known.length < 2) return null
  const w = known.map((s) => 1 / (s.rd * s.rd))
  const tot = w.reduce((a, b) => a + b, 0)
  const rating = known.reduce((a, s, i) => a + s.rating * w[i], 0) / tot
  return { rating: Math.round(rating), rd: Math.round(Math.sqrt(1 / tot) * Math.sqrt(known.length)) }
}

/** Which skills a Lichess puzzle trains, from its themes. */
export function skillWeights(themes: string[]): Partial<Record<Skill, number>> {
  const t = new Set(themes)
  const w: Partial<Record<Skill, number>> = {}
  const add = (s: Skill, x: number) => (w[s] = Math.max(w[s] ?? 0, x))
  const endgame = ['endgame', 'pawnEndgame', 'rookEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame', 'queenRookEndgame', 'zugzwang', 'promotion', 'advancedPawn'].some((x) => t.has(x))
  if (t.has('defensiveMove')) add('defence', 1)
  if (endgame) add('endgames', 1)
  if (t.has('quietMove')) (add('calculation', 0.6), add('positional', 0.4))
  if (t.has('opening')) (add('openings', 0.5), add('tactics', 0.7))
  if (['mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'backRankMate', 'smotheredMate', 'mate'].some((x) => t.has(x))) add('tactics', 0.7)
  if (['mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'long', 'veryLong'].some((x) => t.has(x))) add('calculation', 0.6)
  if (['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'deflection', 'attraction', 'intermezzo', 'capturingDefender', 'hangingPiece', 'trappedPiece', 'xRayAttack', 'interference', 'clearance', 'sacrifice'].some((x) => t.has(x))) add('tactics', 1)
  if (!Object.keys(w).length) add('tactics', 0.8)
  return w
}

// ---------------------------------------------------------------- concepts (weakness tracking)

export interface Concept {
  key: string
  label: string
  skill: Skill
  /** Lichess puzzle themes that train it. */
  themes: string[]
  /** Board motifs (from analysis) that count as this concept. */
  motifs: Motif[]
  /** The structured lesson that teaches it. */
  lesson: string
  /** The principle to remember (shown after an exercise). */
  principle: string
}

export const CONCEPTS: Concept[] = [
  { key: 'fork', label: 'Forks', skill: 'tactics', themes: ['fork'], motifs: ['fork', 'knight_fork'], lesson: 'tactic-forks', principle: 'Look for squares where one piece attacks two targets at once — especially an unprotected piece and the king. Knights fork best because nothing can block them.' },
  { key: 'pin', label: 'Pins', skill: 'tactics', themes: ['pin'], motifs: ['pin'], lesson: 'tactic-pins', principle: 'A pinned piece is a poor defender: attack it again, or attack what it is supposed to protect.' },
  { key: 'skewer', label: 'Skewers', skill: 'tactics', themes: ['skewer', 'xRayAttack'], motifs: ['skewer'], lesson: 'tactic-skewers', principle: 'When a valuable piece and a weaker one stand on the same line, attack the valuable one — it must move and expose the piece behind it.' },
  { key: 'discovered', label: 'Discovered attacks', skill: 'tactics', themes: ['discoveredAttack'], motifs: ['discovered'], lesson: 'tactic-discovered', principle: 'Moving one piece can unmask another. Make the moving piece do something useful too — a check or a capture — so the opponent cannot answer both.' },
  { key: 'double_check', label: 'Double checks', skill: 'tactics', themes: ['doubleCheck'], motifs: ['double_check'], lesson: 'tactic-discovered', principle: 'Against double check the king must move — no capture or block helps. That makes it the most forcing move in chess.' },
  { key: 'deflection', label: 'Deflection', skill: 'tactics', themes: ['deflection'], motifs: [], lesson: 'tactic-deflection', principle: 'If one enemy piece has two jobs, force it to do one of them and the other collapses.' },
  { key: 'decoy', label: 'Decoys (attraction)', skill: 'tactics', themes: ['attraction'], motifs: [], lesson: 'tactic-deflection', principle: 'A sacrifice can lure a piece — often the king — onto a square where a tactic works.' },
  { key: 'zwischenzug', label: 'In-between moves', skill: 'calculation', themes: ['intermezzo'], motifs: [], lesson: 'tactic-zwischenzug', principle: 'Before recapturing automatically, check for a stronger in-between move — a check or a bigger threat.' },
  { key: 'removing_defender', label: 'Removing the defender', skill: 'tactics', themes: ['capturingDefender'], motifs: ['removing_defender'], lesson: 'tactic-deflection', principle: 'Ask what each enemy piece defends. Capture or chase the defender and its charge falls.' },
  { key: 'back_rank', label: 'Back-rank weakness', skill: 'tactics', themes: ['backRankMate'], motifs: ['back_rank'], lesson: 'mate-back-rank', principle: 'A king behind an unmoved pawn wall can be mated on its back rank. Give your king “luft” (a flight square) when the position allows, and watch for the trick yourself.' },
  { key: 'checkmate', label: 'Checkmate patterns', skill: 'tactics', themes: ['mateIn1', 'mateIn2', 'mateIn3', 'smotheredMate'], motifs: ['checkmate', 'smothered'], lesson: 'mate-patterns', principle: 'Checks first: consider every check, then captures, then threats. Many mates come from a checking sequence that removes the king’s flight squares.' },
  { key: 'hanging', label: 'Loose (undefended) pieces', skill: 'tactics', themes: ['hangingPiece'], motifs: ['hanging'], lesson: 'tactic-loose-pieces', principle: 'Before every move: what did my opponent’s last move attack, and are any of my pieces — or theirs — unprotected? “Loose pieces drop off.”' },
  { key: 'trapped', label: 'Trapped pieces', skill: 'tactics', themes: ['trappedPiece'], motifs: ['trapped'], lesson: 'tactic-loose-pieces', principle: 'A piece with no safe squares can be won by simply attacking it. Count a piece’s escape squares before sending it deep into enemy territory.' },
  { key: 'defensive', label: 'Defensive resources', skill: 'defence', themes: ['defensiveMove'], motifs: [], lesson: 'defence-threats', principle: 'After every opponent move ask: what does it threaten? Find the move that meets the threat while keeping your position together.' },
  { key: 'mate_threat', label: 'Spotting mating threats', skill: 'defence', themes: [], motifs: ['mate_threat'], lesson: 'defence-threats', principle: 'When your king is short of squares, check every enemy check and sacrifice first — the opponent will.' },
  { key: 'pawn_endgame', label: 'King and pawn endings', skill: 'endgames', themes: ['pawnEndgame', 'zugzwang'], motifs: ['promotion'], lesson: 'eg-opposition', principle: 'In pawn endings the king is a fighting piece: take the opposition, count tempi, and remember the rule of the square.' },
  { key: 'rook_endgame', label: 'Rook endings', skill: 'endgames', themes: ['rookEndgame'], motifs: [], lesson: 'eg-rook-basics', principle: 'Rooks belong behind passed pawns, and an active rook is worth more than a pawn.' },
  { key: 'minor_endgame', label: 'Minor-piece and queen endings', skill: 'endgames', themes: ['bishopEndgame', 'knightEndgame', 'queenEndgame'], motifs: [], lesson: 'eg-minor-pieces', principle: 'Activate the king, create a passed pawn, and keep pawns on the colour your bishop does not control.' },
  { key: 'promotion', label: 'Passed pawns and promotion', skill: 'endgames', themes: ['promotion', 'advancedPawn'], motifs: ['promotion'], lesson: 'eg-passed-pawns', principle: 'Passed pawns must be pushed — and blockaded when they are the opponent’s.' },
  { key: 'quiet', label: 'Quiet (non-forcing) moves', skill: 'calculation', themes: ['quietMove', 'clearance', 'interference'], motifs: [], lesson: 'calc-candidates', principle: 'Not every strong move is a capture or check. When forcing moves fail, look for a quiet move that creates two threats.' },
  { key: 'sacrifice', label: 'Sacrifices', skill: 'calculation', themes: ['sacrifice'], motifs: [], lesson: 'calc-candidates', principle: 'A sacrifice must be calculated to a clear result — material back, mate, or a decisive attack.' },
  { key: 'opening_traps', label: 'Opening tactics and traps', skill: 'openings', themes: ['opening'], motifs: [], lesson: 'open-principles', principle: 'In the opening, develop, castle, and do not grab material if it costs you development — but punish an opponent who does.' }
]
export const CONCEPT = Object.fromEntries(CONCEPTS.map((c) => [c.key, c])) as Record<string, Concept>
export const conceptsOfThemes = (themes: string[]) => CONCEPTS.filter((c) => c.themes.some((t) => themes.includes(t))).map((c) => c.key)
export const conceptsOfMotifs = (ms: Motif[]) => CONCEPTS.filter((c) => c.motifs.some((m) => ms.includes(m))).map((c) => c.key)

// ---------------------------------------------------------------- adaptivity

export interface RecentResult {
  ok: boolean
  rating: number
}

export function targetDifficulty(est: { rating: number; rd: number }, recent: RecentResult[]): { rating: number; adjust: 'easier' | 'harder' | 'steady'; reason: string } {
  const last = recent.slice(-6)
  const rate = last.length ? last.filter((r) => r.ok).length / last.length : null
  let adj: 'easier' | 'harder' | 'steady' = 'steady'
  let r = est.rating - 100
  let reason = 'Chosen a little below your estimate, so most are solvable but stretch you.'
  if (rate !== null && last.length >= 4 && rate < 0.4) {
    r -= 200
    adj = 'easier'
    reason = `Easier: you solved ${last.filter((x) => x.ok).length} of the last ${last.length}.`
  } else if (rate !== null && last.length >= 4 && rate >= 0.8) {
    r += 150
    adj = 'harder'
    reason = `Harder: you solved ${last.filter((x) => x.ok).length} of the last ${last.length}.`
  }
  // When we know little, start close to the middle and move fast.
  if (est.rd >= 300 && !last.length) r = 1100
  return { rating: Math.round(Math.max(400, Math.min(2700, r))), adjust: adj, reason }
}

/** How much the tutor explains, from the estimate and whether the learner is struggling. */
export function explanationDepth(rating: number | null, struggling: boolean): 'detailed' | 'standard' | 'concise' {
  if (struggling || rating === null || rating < 1100) return 'detailed'
  if (rating >= 1800) return 'concise'
  return 'standard'
}

/** Weakness rule: ≥ 3 misses and a miss rate ≥ 50% over the last 10 attempts of a concept. Resolved
 *  when ≥ 5 of the last 6 are correct. */
export function weaknessState(history: boolean[]): 'active' | 'resolved' | 'none' {
  const last10 = history.slice(-10)
  const misses = last10.filter((x) => !x).length
  const last6 = history.slice(-6)
  if (last6.length >= 6 && last6.filter(Boolean).length >= 5) return 'resolved'
  if (misses >= 3 && misses / last10.length >= 0.5) return 'active'
  return 'none'
}
/** Spaced review: 1, 3, 7, 14, 30 days. */
export const REVIEW_DAYS = [1, 3, 7, 14, 30]
