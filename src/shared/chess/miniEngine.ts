// A small built-in chess search (alpha-beta + quiescence, material and piece-square tables) on top of
// chess.js. It is NOT Stockfish and is never presented as engine analysis: it exists so that
// lessons and endgame drills still have a (weak, clearly labelled) opponent when Stockfish is not
// connected, and so tests can sanity-check authored exercises. Strength: roughly a beginner.
import { Chess, type Move } from 'chess.js'
import { uciOf } from './rules'

const V: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }
// Piece-square tables from White's point of view (a8 … h1 order, as chess.js board()).
const PST: Record<string, number[]> = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  // King in the endgame: centralize.
  K: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50]
}
const MATE = 100000

/** Static evaluation from the side to move's point of view (centipawns). */
export function evaluate(c: Chess): number {
  let s = 0
  let nonPawn = 0
  const board = c.board()
  for (const row of board) for (const p of row) if (p && p.type !== 'p' && p.type !== 'k') nonPawn += V[p.type]
  const endgame = nonPawn <= 1600
  const kings: Record<string, [number, number]> = {}
  board.forEach((row, r) =>
    row.forEach((p, f) => {
      if (!p) return
      const idx = p.color === 'w' ? r * 8 + f : (7 - r) * 8 + f
      const table = p.type === 'k' && endgame ? PST.K : PST[p.type]
      const v = V[p.type] + table[idx]
      s += p.color === 'w' ? v : -v
      if (p.type === 'k') kings[p.color] = [f, r]
    })
  )
  // In won endings, drive the losing king to the edge and bring the winning king close.
  if (endgame && Math.abs(s) > 300) {
    const strong = s > 0 ? 'w' : 'b'
    const weak = strong === 'w' ? 'b' : 'w'
    const [wf, wr] = kings[weak]
    const [sf, sr] = kings[strong]
    const edge = Math.max(3 - wf, wf - 4) + Math.max(3 - wr, wr - 4)
    const dist = Math.abs(wf - sf) + Math.abs(wr - sr)
    const bonus = edge * 10 + (14 - dist) * 4
    s += strong === 'w' ? bonus : -bonus
  }
  return c.turn() === 'w' ? s : -s
}

function ordered(c: Chess, capturesOnly = false): Move[] {
  const ms = c.moves({ verbose: true }) as Move[]
  const list = capturesOnly ? ms.filter((m) => m.captured || m.promotion) : ms
  return list.sort((a, b) => score(b) - score(a))
}
const score = (m: Move) => (m.captured ? 10 * V[m.captured] - V[m.piece] : 0) + (m.promotion ? 800 : 0) + (m.san.includes('+') ? 50 : 0)

export interface MiniResult {
  best: string | null
  san: string | null
  score: number
  mate: number | null
  nodes: number
}

export function search(fen: string, depth = 3, o: { nodeLimit?: number; random?: number } = {}): MiniResult {
  const c = new Chess(fen)
  let nodes = 0
  const limit = o.nodeLimit ?? 200000
  const quiesce = (alpha: number, beta: number, d: number): number => {
    nodes++
    const stand = evaluate(c)
    if (stand >= beta) return beta
    if (alpha < stand) alpha = stand
    if (d > 6 || nodes > limit) return alpha
    for (const m of ordered(c, true)) {
      c.move(m)
      const v = -quiesce(-beta, -alpha, d + 1)
      c.undo()
      if (v >= beta) return beta
      if (v > alpha) alpha = v
    }
    return alpha
  }
  const ab = (d: number, alpha: number, beta: number, ply: number): number => {
    nodes++
    if (c.isCheckmate()) return -MATE + ply
    if (c.isDraw()) return 0
    if (d <= 0) return quiesce(alpha, beta, 0)
    for (const m of ordered(c)) {
      c.move(m)
      const v = -ab(d - 1 + (c.inCheck() && ply < 6 ? 1 : 0), -beta, -alpha, ply + 1)
      c.undo()
      if (v >= beta) return beta
      if (v > alpha) alpha = v
      if (nodes > limit) break
    }
    return alpha
  }
  let best: Move | null = null
  let bestScore = -Infinity
  const scored: { m: Move; v: number }[] = []
  for (const m of ordered(c)) {
    c.move(m)
    const v = -ab(depth - 1, -MATE - 1, MATE + 1, 1)
    c.undo()
    scored.push({ m, v })
    if (v > bestScore) {
      bestScore = v
      best = m
    }
  }
  if (o.random && scored.length > 1) {
    // Weakened play: pick among moves within `random` centipawns of the best.
    const near = scored.filter((x) => x.v >= bestScore - o.random!)
    const pick = near[Math.floor(Math.random() * near.length)]
    best = pick.m
    bestScore = pick.v
  }
  const mate = Math.abs(bestScore) > MATE - 100 ? Math.sign(bestScore) * Math.ceil((MATE - Math.abs(bestScore)) / 2) : null
  return { best: best ? uciOf(best) : null, san: best?.san ?? null, score: Math.round(bestScore), mate, nodes }
}

/** Scores every legal move (for tests and sanity checks). */
export function scoreMoves(fen: string, depth = 2): { san: string; uci: string; score: number }[] {
  const c = new Chess(fen)
  const out: { san: string; uci: string; score: number }[] = []
  for (const m of c.moves({ verbose: true }) as Move[]) {
    c.move(m)
    const r = c.isCheckmate() ? { score: -MATE } : search(c.fen(), Math.max(1, depth - 1))
    c.undo()
    out.push({ san: m.san, uci: uciOf(m), score: -r.score })
  }
  return out.sort((a, b) => b.score - a.score)
}

/** Exhaustive forced-mate check: can the side to move force mate within `n` of its moves? */
export function forcedMate(fen: string, n: number): string | null {
  const c = new Chess(fen)
  const attack = (k: number): boolean => {
    if (k === 0) return false
    for (const m of c.moves({ verbose: true }) as Move[]) {
      c.move(m)
      const ok = c.isCheckmate() || (k > 1 && !c.isGameOver() && defend(k - 1))
      c.undo()
      if (ok) return true
    }
    return false
  }
  const defend = (k: number): boolean => {
    const replies = c.moves({ verbose: true }) as Move[]
    if (!replies.length) return false
    for (const r of replies) {
      c.move(r)
      const ok = attack(k)
      c.undo()
      if (!ok) return false
    }
    return true
  }
  for (const m of c.moves({ verbose: true }) as Move[]) {
    c.move(m)
    const ok = c.isCheckmate() || (n > 1 && !c.isGameOver() && defend(n - 1))
    c.undo()
    if (ok) return m.san
  }
  return null
}
