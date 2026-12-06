// Tactical motif detection on the board (deterministic, from chess.js positions). Used to name the
// concept behind an engine move, a threat or a mistake — "a knight fork", "a pin", "back rank" — so
// explanations and weakness tracking rest on what is actually on the board, not on a guess.
import { Chess, type Square } from 'chess.js'
import { FILES, moveFromUci, pieceValue } from './rules'

export type Motif =
  | 'checkmate'
  | 'back_rank'
  | 'smothered'
  | 'fork'
  | 'knight_fork'
  | 'double_check'
  | 'discovered'
  | 'pin'
  | 'skewer'
  | 'hanging'
  | 'removing_defender'
  | 'promotion'
  | 'check'
  | 'trapped'
  | 'mate_threat'

export const MOTIF_LABEL: Record<Motif, string> = {
  checkmate: 'checkmate',
  back_rank: 'back-rank mate',
  smothered: 'smothered mate',
  fork: 'fork',
  knight_fork: 'knight fork',
  double_check: 'double check',
  discovered: 'discovered attack',
  pin: 'pin',
  skewer: 'skewer',
  hanging: 'winning a loose (undefended) piece',
  removing_defender: 'removing the defender',
  promotion: 'pawn promotion',
  check: 'check',
  trapped: 'trapped piece',
  mate_threat: 'mating threat'
}

const sq = (f: number, r: number) => `${FILES[f]}${r + 1}` as Square
const coords = (s: string) => [FILES.indexOf(s[0]), Number(s[1]) - 1] as const
const opp = (c: 'w' | 'b') => (c === 'w' ? 'b' : 'w')

/** Squares of `color`'s pieces attacked by the piece standing on `from`. */
function targetsOf(c: Chess, from: Square): Square[] {
  const p = c.get(from)
  if (!p) return []
  const out: Square[] = []
  for (const row of c.board())
    for (const q of row) if (q && q.color !== p.color && c.attackers(q.square, p.color).includes(from)) out.push(q.square)
  return out
}

const defended = (c: Chess, s: Square, by: 'w' | 'b') => c.attackers(s, by).length > 0

const LINES: Record<string, [number, number][]> = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  q: [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]
}

/** Pins and skewers created by the slider on `s`: first enemy piece on a line, then the one behind. */
function lineTactics(c: Chess, s: Square): { pin: boolean; skewer: boolean } {
  const p = c.get(s)
  const res = { pin: false, skewer: false }
  if (!p || !LINES[p.type]) return res
  const [f0, r0] = coords(s)
  for (const [df, dr] of LINES[p.type]) {
    let f = f0 + df
    let r = r0 + dr
    let first: { type: string; color: string; square: Square } | null = null
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const q = c.get(sq(f, r))
      if (q) {
        if (q.color === p.color) break
        if (!first) first = { ...q, square: sq(f, r) }
        else {
          const v1 = first.type === 'k' ? 100 : pieceValue(first.type)
          const v2 = q.type === 'k' ? 100 : pieceValue(q.type)
          if (v2 > v1 && v1 < (p.type === 'q' ? 9 : 100)) res.pin = true
          else if (v1 > v2 && (first.type === 'k' || first.type === 'q' || (v1 > pieceValue(p.type) && !defended(c, sq(f, r), q.color as 'w' | 'b'))) && v2 >= 3) res.skewer = true
          break
        }
      }
      f += df
      r += dr
    }
  }
  return res
}

/** Motifs created by playing `uci` in `fen`. */
export function motifsOfMove(fen: string, uci: string): Motif[] {
  const before = new Chess(fen)
  const mover = before.turn()
  const enemy = opp(mover)
  const c = new Chess(fen)
  const m = moveFromUci(c, uci)
  if (!m) return []
  const out = new Set<Motif>()
  if (m.promotion) out.add('promotion')
  if (c.isCheckmate()) {
    out.add('checkmate')
    const k = c.findPiece({ type: 'k', color: enemy })[0]
    const [, kr] = coords(k)
    const backRank = enemy === 'w' ? 0 : 7
    if (kr === backRank && (m.piece === 'r' || m.piece === 'q') && Number(m.to[1]) - 1 === backRank) out.add('back_rank')
    if (m.piece === 'n') {
      const [kf] = coords(k)
      let boxed = true
      for (let df = -1; df <= 1; df++)
        for (let dr = -1; dr <= 1; dr++) {
          if (!df && !dr) continue
          const f = kf + df
          const r = kr + dr
          if (f < 0 || f > 7 || r < 0 || r > 7) continue
          const q = c.get(sq(f, r))
          if (!q || q.color !== enemy) boxed = false
        }
      if (boxed) out.add('smothered')
    }
  }
  const king = c.findPiece({ type: 'k', color: enemy })[0]
  const checkers = king ? c.attackers(king, mover) : []
  if (checkers.length >= 2) out.add('double_check')
  else if (checkers.length === 1) out.add('check')
  if (checkers.length && !checkers.includes(m.to as Square)) out.add('discovered')
  // Captures of a loose piece.
  if (m.captured) {
    const wasDefended = before.attackers(m.to as Square, enemy).length > 0
    if (!wasDefended || pieceValue(m.captured) > pieceValue(m.piece)) out.add('hanging')
    // Removing the defender: something the captured piece defended is now loose and attacked.
    const b2 = new Chess(fen)
    for (const row of b2.board())
      for (const q of row) {
        if (!q || q.color !== enemy || q.square === m.to || q.type === 'k') continue
        const defs = b2.attackers(q.square, enemy)
        if (defs.length === 1 && defs[0] === m.to && c.attackers(q.square, mover).length > 0 && c.attackers(q.square, enemy).length === 0 && pieceValue(q.type) >= 3) out.add('removing_defender')
      }
  }
  // Forks: the moved piece attacks two or more valuable or loose targets (or the king and another).
  const targets = targetsOf(c, m.to as Square).filter((t) => {
    const q = c.get(t)!
    return q.type === 'k' || pieceValue(q.type) > pieceValue(m.piece) || (!defended(c, t, enemy) && pieceValue(q.type) >= 3)
  })
  const movedSafe = c.attackers(m.to as Square, enemy).length === 0 || pieceValue(m.piece) <= Math.min(...targets.map((t) => (c.get(t)!.type === 'k' ? 99 : pieceValue(c.get(t)!.type))))
  if (targets.length >= 2 && movedSafe) out.add(m.piece === 'n' ? 'knight_fork' : 'fork')
  // Discovered attacks on valuable pieces (not only checks).
  if (!out.has('discovered')) {
    for (const row of c.board())
      for (const q of row) {
        if (!q || q.color !== mover || q.square === m.to || !LINES[q.type]) continue
        const now = targetsOf(c, q.square).filter((t) => pieceValue(c.get(t)!.type) >= 5 || c.get(t)!.type === 'k')
        const then = targetsOf(before, q.square)
        if (now.some((t) => !then.includes(t))) out.add('discovered')
      }
  }
  const lt = lineTactics(c, m.to as Square)
  if (lt.pin) out.add('pin')
  if (lt.skewer) out.add('skewer')
  // Mating threat: if it were the mover's turn again, could they mate in one?
  if (!c.isCheckmate() && !c.inCheck()) {
    const p = c.fen().split(' ')
    p[1] = mover
    p[3] = '-'
    try {
      const t = new Chess(p.join(' '))
      if (t.moves({ verbose: true }).some((mv) => (t.move(mv), (t.isCheckmate() ? (t.undo(), true) : (t.undo(), false))))) out.add('mate_threat')
    } catch {
      /* illegal flip */
    }
  }
  return [...out]
}

/** Motifs along a line (the first move matters most; later ones are context). */
export function motifsOfLine(fen: string, uciLine: string[], depth = 3): Motif[] {
  const c = new Chess(fen)
  const found: Motif[] = []
  for (let i = 0; i < Math.min(depth, uciLine.length); i++) {
    if (i % 2 === 0) for (const m of motifsOfMove(c.fen(), uciLine[i])) if (!found.includes(m)) found.push(m)
    if (!moveFromUci(c, uciLine[i])) break
  }
  return found
}

/** The headline concept of a set of motifs (most instructive first). */
export function mainMotif(ms: Motif[]): Motif | null {
  const order: Motif[] = ['smothered', 'back_rank', 'checkmate', 'double_check', 'knight_fork', 'fork', 'skewer', 'pin', 'discovered', 'removing_defender', 'mate_threat', 'promotion', 'hanging', 'trapped', 'check']
  return order.find((o) => ms.includes(o)) ?? null
}

/** Pieces of `color` that are attacked and undefended (or attacked by something cheaper). */
export function loosePieces(fen: string, color: 'w' | 'b'): { square: Square; type: string }[] {
  const c = new Chess(fen)
  const out: { square: Square; type: string }[] = []
  for (const row of c.board())
    for (const q of row) {
      if (!q || q.color !== color || q.type === 'k' || q.type === 'p') continue
      const att = c.attackers(q.square, opp(color))
      if (!att.length) continue
      const cheapest = Math.min(...att.map((a) => pieceValue(c.get(a)!.type)))
      if (!defended(c, q.square, color) || cheapest < pieceValue(q.type)) out.push({ square: q.square, type: q.type })
    }
  return out
}
