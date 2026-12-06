// The bundled puzzle bank (Lichess puzzle database, CC0 — every puzzle engine-verified by Lichess and
// replayed with chess.js when the data was built and again before display) and the named-openings
// database (Lichess chess-openings, CC0) used to name positions and power the opening explorer.
import puzzleRows from '@shared/chess/data/puzzles.json'
import openingRows from '@shared/chess/data/openings.json'
import { Chess, positionKey, uciOf, validateLine, START_FEN } from '@shared/chess/rules'
import { conceptsOfThemes } from '@shared/chess/skills'
import type { ExplorerNode } from '@shared/chess/types'

export interface Puzzle {
  id: string
  fen: string
  /** First move is the opponent's set-up move; the rest alternate solver / opponent. */
  moves: string[]
  rating: number
  themes: string[]
  url: string
}

let puzzles: Puzzle[] | null = null
export function allPuzzles(): Puzzle[] {
  if (!puzzles) puzzles = (puzzleRows as [string, string, string, number, string, string][]).map(([id, fen, moves, rating, themes, url]) => ({ id, fen, moves: moves.split(' '), rating, themes: themes.split(' '), url: `https://lichess.org/${url}` }))
  return puzzles
}
export const puzzleById = (id: string) => allPuzzles().find((p) => p.id === id) ?? null

/** Replays a puzzle with the rules engine; null if anything is illegal (never shown then). */
export function checkPuzzle(p: Puzzle): { solverSide: 'w' | 'b'; setupSan: string; san: string[] } | null {
  const r = validateLine(p.fen, p.moves)
  if (!r.valid || r.san.length < 2) return null
  return { solverSide: p.fen.split(' ')[1] === 'w' ? 'b' : 'w', setupSan: r.san[0], san: r.san }
}

export const THEME_LABEL: Record<string, string> = {
  fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredAttack: 'Discovered attack', doubleCheck: 'Double check', deflection: 'Deflection', attraction: 'Decoy', intermezzo: 'In-between move', capturingDefender: 'Removing the defender', backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate', mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', defensiveMove: 'Defensive move', hangingPiece: 'Loose piece', trappedPiece: 'Trapped piece', xRayAttack: 'X-ray', interference: 'Interference', clearance: 'Clearance', zugzwang: 'Zugzwang', promotion: 'Promotion', pawnEndgame: 'Pawn ending', rookEndgame: 'Rook ending', queenEndgame: 'Queen ending', bishopEndgame: 'Bishop ending', knightEndgame: 'Knight ending', quietMove: 'Quiet move', sacrifice: 'Sacrifice', opening: 'Opening tactic'
}
/** Tactical-centre categories (themes per category). */
export const PUZZLE_SETS: { id: string; label: string; themes: string[] }[] = [
  { id: 'forks', label: 'Forks', themes: ['fork'] },
  { id: 'pins', label: 'Pins', themes: ['pin'] },
  { id: 'skewers', label: 'Skewers', themes: ['skewer', 'xRayAttack'] },
  { id: 'discovered', label: 'Discovered attacks', themes: ['discoveredAttack'] },
  { id: 'double-check', label: 'Double checks', themes: ['doubleCheck'] },
  { id: 'deflection', label: 'Deflection', themes: ['deflection'] },
  { id: 'decoy', label: 'Decoys', themes: ['attraction'] },
  { id: 'zwischenzug', label: 'Zwischenzug', themes: ['intermezzo'] },
  { id: 'defender', label: 'Removing the defender', themes: ['capturingDefender'] },
  { id: 'back-rank', label: 'Back-rank tactics', themes: ['backRankMate'] },
  { id: 'mates', label: 'Checkmate patterns', themes: ['mateIn1', 'mateIn2', 'mateIn3', 'smotheredMate'] },
  { id: 'defence', label: 'Defensive tactics', themes: ['defensiveMove'] },
  { id: 'loose', label: 'Loose and trapped pieces', themes: ['hangingPiece', 'trappedPiece'] },
  { id: 'quiet', label: 'Quiet moves and sacrifices', themes: ['quietMove', 'sacrifice', 'clearance', 'interference'] },
  { id: 'endgame', label: 'Endgame tactics', themes: ['pawnEndgame', 'rookEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame', 'promotion', 'zugzwang'] },
  { id: 'mixed', label: 'Mixed', themes: [] }
]

/** Picks a puzzle near `rating` with any of `themes` (any theme if empty), avoiding `exclude`.
 *  Widens the rating window until something fits; random among the closest few. */
export function pickPuzzle(o: { themes: string[]; rating: number; exclude: Set<string>; rnd?: () => number }): Puzzle | null {
  const rnd = o.rnd ?? Math.random
  const pool = allPuzzles().filter((p) => !o.exclude.has(p.id) && (!o.themes.length || p.themes.some((t) => o.themes.includes(t))))
  if (!pool.length) return null
  for (const w of [100, 200, 350, 600, 3000]) {
    const near = pool.filter((p) => Math.abs(p.rating - o.rating) <= w)
    if (near.length) {
      const sorted = near.sort((a, b) => Math.abs(a.rating - o.rating) - Math.abs(b.rating - o.rating)).slice(0, 8)
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[Math.floor(rnd() * sorted.length)]
        if (checkPuzzle(p)) return p
      }
    }
  }
  return null
}
export const conceptsOf = (p: Puzzle) => conceptsOfThemes(p.themes)

// ---------------------------------------------------------------- openings

type ORow = [string, string, string]
let bySan: Map<string, { eco: string; name: string }> | null = null
let byPos: Map<string, { eco: string; name: string; plies: number }> | null = null
let children: Map<string, Map<string, { san: string; uci: string; count: number }>> | null = null

function buildOpenings(): void {
  if (bySan) return
  bySan = new Map()
  byPos = new Map()
  children = new Map()
  for (const [eco, name, moves] of openingRows as ORow[]) {
    const san = moves.split(' ')
    bySan.set(moves, { eco, name })
    const c = new Chess()
    let key = positionKey(START_FEN)
    for (let i = 0; i < san.length; i++) {
      const m = c.move(san[i])
      const next = positionKey(c.fen())
      const kids = children.get(key) ?? new Map()
      const k = kids.get(m.san) ?? { san: m.san, uci: uciOf(m), count: 0 }
      k.count++
      kids.set(m.san, k)
      children.set(key, kids)
      key = next
    }
    const prev = byPos.get(key)
    // Prefer the shortest (most general) name for a position reached by several lines.
    if (!prev || san.length < prev.plies) byPos.set(key, { eco, name, plies: san.length })
  }
}

/** The named opening of a game (longest named prefix of its moves). */
export function identifyOpening(san: string[], startFen = START_FEN): { eco: string; name: string; plies: number } | null {
  if (startFen !== START_FEN) return null
  buildOpenings()
  const c = new Chess()
  let found: { eco: string; name: string; plies: number } | null = null
  for (let i = 0; i < Math.min(san.length, 40); i++) {
    try {
      c.move(san[i])
    } catch {
      break
    }
    const hit = byPos!.get(positionKey(c.fen()))
    if (hit) found = { eco: hit.eco, name: hit.name, plies: i + 1 }
  }
  return found
}

/** How many plies of a game stay inside the named-openings database ("book"). */
export function bookPlies(san: string[], startFen = START_FEN): number {
  if (startFen !== START_FEN) return 0
  buildOpenings()
  const c = new Chess()
  let n = 0
  for (let i = 0; i < Math.min(san.length, 40); i++) {
    const key = positionKey(c.fen())
    if (!children!.get(key)?.has(san[i])) break
    c.move(san[i])
    n = i + 1
  }
  return n
}

export function explorer(fen: string): ExplorerNode {
  buildOpenings()
  const key = positionKey(fen)
  const kids = children!.get(key)
  const here = byPos!.get(key)
  const c = new Chess(fen)
  const moves = [...(kids?.values() ?? [])]
    .map((k) => {
      c.move(k.san)
      const n = byPos!.get(positionKey(c.fen()))
      c.undo()
      return { san: k.san, uci: k.uci, count: k.count, name: n?.name ?? null, eco: n?.eco ?? null }
    })
    .sort((a, b) => b.count - a.count)
  return { fen, name: here?.name ?? null, eco: here?.eco ?? null, moves, book: !!kids || !!here }
}

/** Opening names matching a search (for the explorer search box). */
export function searchOpenings(q: string, limit = 30): { eco: string; name: string; moves: string[] }[] {
  const t = q.trim().toLowerCase()
  if (!t) return []
  return (openingRows as ORow[])
    .filter(([eco, name]) => name.toLowerCase().includes(t) || eco.toLowerCase() === t)
    .slice(0, limit)
    .map(([eco, name, moves]) => ({ eco, name, moves: moves.split(' ') }))
}
