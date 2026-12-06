// Immutable game state for the interactive board: legal play through chess.js, move history, undo
// and redo, restart, FEN and PGN import/export. Pure functions so the interface and tests share it.
import { Chess, moveFromUci, parsePgn, START_FEN, statusOf, toPgn, uciOf, validateFen, type GameStatus } from './rules'

export interface Ply {
  san: string
  uci: string
  fen: string
  from: string
  to: string
  captured?: string
}
export interface GameState {
  startFen: string
  moves: Ply[]
  redo: Ply[]
  headers: Record<string, string>
}

export const newGame = (startFen = START_FEN): GameState => ({ startFen, moves: [], redo: [], headers: {} })
export const fenOf = (g: GameState, ply = g.moves.length): string => (ply <= 0 ? g.startFen : g.moves[Math.min(ply, g.moves.length) - 1].fen)
export const chessOf = (g: GameState): Chess => {
  const c = new Chess(g.startFen)
  for (const m of g.moves) c.move(m.san)
  return c
}

/** Plays a move if legal; returns the new state or null. Clears the redo stack unless the move is
 *  the same as the next redo move. */
export function play(g: GameState, move: string | { from: string; to: string; promotion?: string }): GameState | null {
  const c = new Chess(fenOf(g))
  const m = typeof move === 'string' ? moveFromUci(c, move) ?? tryMove(c, move) : tryMove(c, move)
  if (!m) return null
  const ply: Ply = { san: m.san, uci: uciOf(m), fen: c.fen(), from: m.from, to: m.to, captured: m.captured }
  const redo = g.redo.length && g.redo[g.redo.length - 1].uci === ply.uci ? g.redo.slice(0, -1) : []
  return { ...g, moves: [...g.moves, ply], redo }
}
function tryMove(c: Chess, m: string | { from: string; to: string; promotion?: string }) {
  try {
    return c.move(m as never)
  } catch {
    return null
  }
}

export const undo = (g: GameState, n = 1): GameState => {
  const k = Math.min(n, g.moves.length)
  if (!k) return g
  return { ...g, moves: g.moves.slice(0, g.moves.length - k), redo: [...g.redo, ...g.moves.slice(g.moves.length - k).reverse()] }
}
export const redo = (g: GameState): GameState => (g.redo.length ? { ...g, moves: [...g.moves, g.redo[g.redo.length - 1]], redo: g.redo.slice(0, -1) } : g)
export const restart = (g: GameState): GameState => ({ ...g, moves: [], redo: [] })
export const status = (g: GameState): GameStatus => statusOf(chessOf(g))
export const turn = (g: GameState): 'w' | 'b' => fenOf(g).split(' ')[1] as 'w' | 'b'

export function fromFen(fen: string): GameState {
  const v = validateFen(fen)
  if (!v.ok) throw new Error(v.error)
  return newGame(v.fen)
}
export function fromPgn(pgn: string): GameState {
  const p = parsePgn(pgn)
  let g: GameState = { ...newGame(p.startFen), headers: p.headers }
  for (const m of p.san) {
    const next = play(g, sanToMove(fenOf(g), m))
    if (!next) throw new Error(`Illegal move in PGN: ${m}`)
    g = next
  }
  return g
}
function sanToMove(fen: string, san: string): { from: string; to: string; promotion?: string } {
  const c = new Chess(fen)
  const m = c.move(san)
  return { from: m.from, to: m.to, promotion: m.promotion }
}
export const pgnOf = (g: GameState, headers: Record<string, string> = {}): string => toPgn({ san: g.moves.map((m) => m.san), startFen: g.startFen, headers: { ...g.headers, ...headers } })

/** Legal destination squares from a square, for highlighting. */
export function legalTargets(fen: string, from: string): { to: string; promotion: boolean; capture: boolean }[] {
  const c = new Chess(fen)
  try {
    const ms = c.moves({ square: from as never, verbose: true })
    const seen = new Map<string, { to: string; promotion: boolean; capture: boolean }>()
    for (const m of ms) seen.set(m.to, { to: m.to, promotion: !!m.promotion, capture: !!m.captured })
    return [...seen.values()]
  } catch {
    return []
  }
}
