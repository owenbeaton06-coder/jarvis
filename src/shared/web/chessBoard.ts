// Reading a chess board from a website's page structure (Chess.com marks every piece with classes such
// as "piece wp square-52": white pawn on file 5, rank 2) and mapping squares to screen points, so the
// browser operator can see the position, recognise the opponent's reply and click real moves.
import { Chess } from 'chess.js'

export type Placement = Record<string, string> // "e2" → "wP"

const FILES = 'abcdefgh'

/** Parse piece class lists ("piece wp square-52") into a placement. Unknown entries are ignored. */
export function placementFromClasses(classLists: string[]): Placement {
  const out: Placement = {}
  for (const cls of classLists) {
    const piece = cls.match(/\b([wb])([pnbrqk])\b/)
    const sq = cls.match(/\bsquare-([1-8])([1-8])\b/)
    if (!piece || !sq) continue
    out[`${FILES[+sq[1] - 1]}${sq[2]}`] = `${piece[1]}${piece[2].toUpperCase()}`
  }
  return out
}

/** The piece placement part of a FEN. */
export function placementFen(p: Placement): string {
  const rows: string[] = []
  for (let r = 8; r >= 1; r--) {
    let row = ''
    let empty = 0
    for (let f = 0; f < 8; f++) {
      const x = p[`${FILES[f]}${r}`]
      if (!x) {
        empty++
        continue
      }
      if (empty) row += empty
      empty = 0
      row += x[0] === 'w' ? x[1] : x[1].toLowerCase()
    }
    rows.push(row + (empty ? empty : ''))
  }
  return rows.join('/')
}

export function placementOf(c: Chess): Placement {
  const out: Placement = {}
  for (const row of c.board()) for (const sq of row) if (sq) out[sq.square] = `${sq.color}${sq.type.toUpperCase()}`
  return out
}

const same = (a: Placement, b: Placement) => {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k])
}

/**
 * Which legal move turns the game's position into the board now shown? Returns null when the board
 * is unchanged, or 'unknown' when no single legal move explains it (an animation in progress, a
 * reset, or the site showing something else).
 */
export function detectMove(game: Chess, shown: Placement): { san: string; uci: string } | null | 'unknown' {
  if (same(placementOf(game), shown)) return null
  for (const m of game.moves({ verbose: true })) {
    const c = new Chess(game.fen())
    c.move(m)
    if (same(placementOf(c), shown)) return { san: m.san, uci: m.from + m.to + (m.promotion ?? '') }
  }
  return 'unknown'
}

/** Centre of a square in page coordinates, for a board drawn in `rect` (white at the bottom unless flipped). */
export function squareCenter(rect: { x: number; y: number; width: number; height: number }, square: string, flipped: boolean): { x: number; y: number } {
  const f = FILES.indexOf(square[0])
  const r = Number(square[1]) - 1
  const size = rect.width / 8
  const col = flipped ? 7 - f : f
  const row = flipped ? r : 7 - r
  return { x: Math.round(rect.x + (col + 0.5) * size), y: Math.round(rect.y + (row + 0.5) * (rect.height / 8)) }
}

/** Practice and analysis pages only: JARVIS never plays for the user against people. */
export function chessPageAllowed(url: string): { ok: boolean; why: string } {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { ok: false, why: 'not a web address' }
  }
  const host = u.hostname.replace(/^www\./, '')
  const path = u.pathname
  if (host === 'chess.com' || host.endsWith('.chess.com')) {
    if (/^\/(play\/computer|analysis|practice|play\/coach|lessons|puzzles|drills)/.test(path)) return { ok: true, why: 'Chess.com computer practice' }
    if (/^\/(game\/live|game\/daily|play\/online|live|daily|tournament|arena)/.test(path)) return { ok: false, why: 'this is a game against people; JARVIS only plays computer practice games' }
    return { ok: false, why: 'JARVIS plays only on Chess.com’s “Play vs Computer” practice page' }
  }
  if (host === 'lichess.org') {
    if (/^\/(analysis|editor|practice|training|learn)/.test(path)) return { ok: true, why: 'Lichess practice' }
    return { ok: false, why: 'JARVIS only plays computer practice and analysis pages' }
  }
  return { ok: false, why: 'unsupported chess site' }
}
