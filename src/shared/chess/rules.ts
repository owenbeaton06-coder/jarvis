// Chess rules for Chess Academy, shared by the interface and the backend so both always agree.
// Every rule (legal moves, check, mate, stalemate, castling, en passant, promotion, repetition, the
// fifty-move rule, insufficient material) comes from chess.js, a validated rules engine; nothing
// here re-implements piece movement. These helpers turn engine/AI move lists into validated SAN and
// never accept a move chess.js rejects.
import { Chess, type Move, type Square } from 'chess.js'

export { Chess }
export type { Move, Square }
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export type Color = 'w' | 'b'
export const FILES = 'abcdefgh'

/** A UCI move string (e2e4, e7e8q). */
export const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/

export function validateFen(fen: string): { ok: true; fen: string } | { ok: false; error: string } {
  const f = String(fen ?? '').trim().replace(/\s+/g, ' ')
  if (!f || f.length > 100) return { ok: false, error: 'Empty or overlong FEN.' }
  try {
    const c = new Chess(f)
    // chess.js accepts positions where the side not to move is in check; such a position is illegal.
    const flip = f.split(' ')
    flip[1] = flip[1] === 'w' ? 'b' : 'w'
    flip[3] = '-'
    try {
      const o = new Chess(flip.join(' '), { skipValidation: true })
      if (o.inCheck()) return { ok: false, error: 'The side not to move is in check, which cannot happen in a real game.' }
    } catch {
      /* ignore */
    }
    if (c.findPiece({ type: 'k', color: 'w' }).length !== 1 || c.findPiece({ type: 'k', color: 'b' }).length !== 1) return { ok: false, error: 'Each side needs exactly one king.' }
    return { ok: true, fen: c.fen() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Invalid FEN.' }
  }
}

/** The board-and-side part of a FEN (ignores move counters), for comparing positions. */
export const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

export function moveFromUci(c: Chess, uci: string): Move | null {
  if (!UCI_RE.test(uci)) return null
  try {
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined })
  } catch {
    return null
  }
}
export const uciOf = (m: { from: string; to: string; promotion?: string }) => `${m.from}${m.to}${m.promotion ?? ''}`

/** Converts a UCI line to SAN from `fen`, stopping at the first illegal move. */
export function uciLineToSan(fen: string, line: string[]): { san: string[]; valid: boolean } {
  const c = new Chess(fen)
  const san: string[] = []
  for (const u of line) {
    const m = moveFromUci(c, u)
    if (!m) return { san, valid: false }
    san.push(m.san)
  }
  return { san, valid: true }
}

/** Validates a SAN (or UCI) sequence from `fen`. Returns the legal prefix and whether all of it was legal. */
export function validateLine(fen: string, moves: string[]): { san: string[]; uci: string[]; fens: string[]; valid: boolean; badAt: number | null } {
  const c = new Chess(fen)
  const san: string[] = []
  const uci: string[] = []
  const fens: string[] = []
  for (let i = 0; i < moves.length; i++) {
    const raw = String(moves[i] ?? '').trim().replace(/^\d+\.+\s*/, '').replace(/[!?]+$/, '')
    let m: Move | null = null
    if (UCI_RE.test(raw)) m = moveFromUci(c, raw)
    if (!m) {
      try {
        m = c.move(raw)
      } catch {
        m = null
      }
    }
    if (!m) return { san, uci, fens, valid: false, badAt: i }
    san.push(m.san)
    uci.push(uciOf(m))
    fens.push(c.fen())
  }
  return { san, uci, fens, valid: true, badAt: null }
}

export type GameStatus = { over: boolean; result: '1-0' | '0-1' | '1/2-1/2' | '*'; reason: 'checkmate' | 'stalemate' | 'insufficient' | 'threefold' | 'fifty' | null; check: boolean; turn: Color }

export function statusOf(c: Chess): GameStatus {
  const turn = c.turn()
  const check = c.inCheck()
  if (c.isCheckmate()) return { over: true, result: turn === 'w' ? '0-1' : '1-0', reason: 'checkmate', check, turn }
  if (c.isStalemate()) return { over: true, result: '1/2-1/2', reason: 'stalemate', check, turn }
  if (c.isInsufficientMaterial()) return { over: true, result: '1/2-1/2', reason: 'insufficient', check, turn }
  if (c.isThreefoldRepetition()) return { over: true, result: '1/2-1/2', reason: 'threefold', check, turn }
  if (c.isDrawByFiftyMoves()) return { over: true, result: '1/2-1/2', reason: 'fifty', check, turn }
  return { over: false, result: '*', reason: null, check, turn }
}
export const REASON_TEXT: Record<NonNullable<GameStatus['reason']>, string> = {
  checkmate: 'Checkmate',
  stalemate: 'Stalemate',
  insufficient: 'Draw: insufficient material',
  threefold: 'Draw: threefold repetition',
  fifty: 'Draw: fifty-move rule'
}

/** Replays a game from a start FEN and a SAN/UCI list; throws on the first illegal move. */
export function replay(moves: string[], startFen = START_FEN): Chess {
  const c = new Chess(startFen)
  for (let i = 0; i < moves.length; i++) {
    const r = validateLine(c.fen(), [moves[i]])
    if (!r.valid) throw new Error(`Move ${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${moves[i]} is illegal.`)
    c.move(r.san[0])
  }
  return c
}

export interface ParsedGame {
  headers: Record<string, string>
  startFen: string
  san: string[]
  result: string
}

/** Parses one PGN game (headers, optional SetUp/FEN, comments and variations ignored by chess.js). */
export function parsePgn(pgn: string): ParsedGame {
  const text = String(pgn ?? '').trim()
  if (!text) throw new Error('The PGN is empty.')
  if (text.length > 400_000) throw new Error('That PGN is too large for one game.')
  const c = new Chess()
  try {
    c.loadPgn(text)
  } catch (e) {
    throw new Error(`Could not read the PGN: ${e instanceof Error ? e.message : String(e)}`)
  }
  const headers = Object.fromEntries(Object.entries(c.getHeaders()).filter(([, v]) => typeof v === 'string')) as Record<string, string>
  const san = c.history()
  const startFen = headers.SetUp === '1' && headers.FEN ? headers.FEN : START_FEN
  return { headers, startFen, san, result: headers.Result ?? statusOf(c).result }
}

/** Splits a PGN file containing several games. */
export function splitPgn(text: string): string[] {
  const games: string[] = []
  let cur: string[] = []
  let inMoves = false
  for (const line of String(text).replace(/\r/g, '').split('\n')) {
    const isHeader = /^\s*\[/.test(line)
    if (isHeader && inMoves) {
      games.push(cur.join('\n'))
      cur = []
      inMoves = false
    }
    if (!isHeader && line.trim()) inMoves = true
    cur.push(line)
  }
  if (cur.join('').trim()) games.push(cur.join('\n'))
  return games.filter((g) => /\d\./.test(g) || /\[FEN/.test(g)).slice(0, 200)
}

export function toPgn(o: { san: string[]; startFen?: string; headers?: Record<string, string> }): string {
  const c = new Chess(o.startFen && o.startFen !== START_FEN ? o.startFen : undefined)
  if (o.startFen && o.startFen !== START_FEN) {
    c.setHeader('SetUp', '1')
    c.setHeader('FEN', o.startFen)
  }
  for (const [k, v] of Object.entries(o.headers ?? {})) if (v) c.setHeader(k, v)
  for (const m of o.san) c.move(m)
  return c.pgn()
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
export const pieceValue = (t: string) => VALUE[t] ?? 0
/** Material balance in pawns (positive = White ahead). */
export function material(c: Chess): number {
  let s = 0
  for (const row of c.board()) for (const p of row) if (p) s += (p.color === 'w' ? 1 : -1) * VALUE[p.type]
  return s
}

/** A FEN with the side to move flipped (en passant cleared) — "what if it were the opponent's move?",
 *  used to find threats. Null when the side to move is in check (the flip would be illegal). */
export function nullMoveFen(fen: string): string | null {
  const c = new Chess(fen)
  if (c.inCheck()) return null
  const p = fen.split(' ')
  p[1] = p[1] === 'w' ? 'b' : 'w'
  p[3] = '-'
  const f = p.join(' ')
  const v = validateFen(f)
  return v.ok ? v.fen : null
}

export const sideName = (c: Color) => (c === 'w' ? 'White' : 'Black')
/** "12. Nf3" / "12… Nf6" for a ply index (0-based) in a game that starts with White to move. */
export function moveLabel(ply: number, san: string, startFen = START_FEN): string {
  const blackFirst = startFen.split(' ')[1] === 'b'
  const startNo = Number(startFen.split(' ')[5] ?? 1) || 1
  const p = ply + (blackFirst ? 1 : 0)
  const no = startNo + Math.floor(p / 2)
  return `${no}${p % 2 ? '…' : '.'} ${san}`
}
