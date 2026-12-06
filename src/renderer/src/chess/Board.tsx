// The interactive chessboard. Every move goes through chess.js (legalTargets / play), so the board
// can never show an illegal move: select or drag a piece, legal destinations are marked, promotions
// ask which piece, and the board is fully usable from the keyboard (arrow keys, Enter, Escape).
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react'
import { Chess } from 'chess.js'
import { legalTargets } from '@shared/chess/game'
import type { Arrow } from '@shared/chess/types'

const FILES = 'abcdefgh'
// Filled glyphs for both colours (with text presentation, never emoji), styled per side.
const GLYPH: Record<string, string> = { k: '♚︎', q: '♛︎', r: '♜︎', b: '♝︎', n: '♞︎', p: '♟︎' }
const NAME: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }
const TONE: Record<string, string> = { good: 'rgba(61, 220, 132, 0.85)', bad: 'rgba(255, 92, 92, 0.85)', info: 'rgba(var(--accent-rgb), 0.85)' }

export interface BoardProps {
  fen: string
  orientation?: 'w' | 'b'
  /** Which side the user may move ('both' for free analysis, null for view-only). */
  movable?: 'w' | 'b' | 'both' | null
  onMove?: (m: { from: string; to: string; promotion?: string; uci: string }) => void
  lastMove?: { from: string; to: string } | null
  arrows?: Arrow[]
  squares?: string[]
  hint?: string | null
  className?: string
  label?: string
}

export function Board({ fen, orientation = 'w', movable = null, onMove, lastMove, arrows = [], squares = [], hint, className = '', label = 'Chessboard' }: BoardProps) {
  const chess = useMemo(() => {
    try {
      return new Chess(fen)
    } catch {
      return new Chess()
    }
  }, [fen])
  const turn = chess.turn()
  const [sel, setSel] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string>(orientation === 'w' ? 'e2' : 'e7')
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null)
  const [drag, setDrag] = useState<{ from: string; x: number; y: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setSel(null)
    setPromo(null)
  }, [fen])

  const canMove = (sq: string) => {
    const p = chess.get(sq as never)
    if (!p || !movable || !onMove) return false
    if (p.color !== turn) return false
    return movable === 'both' || movable === p.color
  }
  const targets = useMemo(() => (sel ? legalTargets(fen, sel) : []), [fen, sel])
  const coord = (sq: string) => {
    const f = FILES.indexOf(sq[0])
    const r = Number(sq[1]) - 1
    return orientation === 'w' ? { x: f, y: 7 - r } : { x: 7 - f, y: r }
  }
  const squareAt = (x: number, y: number) => (orientation === 'w' ? `${FILES[x]}${8 - y}` : `${FILES[7 - x]}${y + 1}`)
  const kingInCheck = chess.inCheck() ? chess.findPiece({ type: 'k', color: turn })[0] : null

  const attempt = (from: string, to: string) => {
    const t = legalTargets(fen, from).find((x) => x.to === to)
    if (!t) return false
    if (t.promotion) {
      setPromo({ from, to })
      return true
    }
    onMove?.({ from, to, uci: `${from}${to}` })
    setSel(null)
    return true
  }
  const pressed = useRef<{ sq: string; wasSelected: boolean } | null>(null)
  const click = (sq: string) => {
    if (promo) return
    const pr = pressed.current
    pressed.current = null
    if (sel && sel !== sq && attempt(sel, sq)) return
    // A press that just selected this piece keeps it selected; a second press deselects it.
    if (pr && pr.sq === sq && sel === sq) {
      if (pr.wasSelected) setSel(null)
      return
    }
    setSel(canMove(sq) && sel !== sq ? sq : null)
  }
  const choosePromotion = (p: string) => {
    if (!promo) return
    onMove?.({ ...promo, promotion: p, uci: `${promo.from}${promo.to}${p}` })
    setPromo(null)
    setSel(null)
  }

  // Drag and drop (pointer events: mouse, pen and touch).
  const pointerSquare = (clientX: number, clientY: number) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return null
    const x = Math.floor(((clientX - r.left) / r.width) * 8)
    const y = Math.floor(((clientY - r.top) / r.height) * 8)
    return x >= 0 && x < 8 && y >= 0 && y < 8 ? squareAt(x, y) : null
  }
  const down = (e: RPE, sq: string) => {
    if (!canMove(sq) || promo) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    pressed.current = { sq, wasSelected: sel === sq }
    setSel(sq)
    setDrag({ from: sq, x: e.clientX, y: e.clientY })
  }
  const move = (e: RPE) => drag && setDrag({ ...drag, x: e.clientX, y: e.clientY })
  const up = (e: RPE) => {
    if (!drag) return
    const to = pointerSquare(e.clientX, e.clientY)
    setDrag(null)
    if (to && to !== drag.from) attempt(drag.from, to)
  }

  const key = (e: React.KeyboardEvent) => {
    const c = coord(cursor)
    const mv: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
    if (mv[e.key]) {
      e.preventDefault()
      const nx = Math.max(0, Math.min(7, c.x + mv[e.key][0]))
      const ny = Math.max(0, Math.min(7, c.y + mv[e.key][1]))
      setCursor(squareAt(nx, ny))
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      click(cursor)
    } else if (e.key === 'Escape') {
      setSel(null)
      setPromo(null)
    }
  }
  const pieceAt = (sq: string) => chess.get(sq as never)
  const describe = (sq: string) => {
    const p = pieceAt(sq)
    return `${sq}${p ? `, ${p.color === 'w' ? 'white' : 'black'} ${NAME[p.type]}` : ''}`
  }

  const cells = []
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const sq = squareAt(x, y)
      const light = (FILES.indexOf(sq[0]) + Number(sq[1])) % 2 === 1
      const p = pieceAt(sq)
      const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq)
      const tgt = targets.find((t) => t.to === sq)
      cells.push(
        <div
          key={sq}
          role="gridcell"
          aria-label={describe(sq)}
          aria-selected={sel === sq}
          onClick={() => click(sq)}
          onPointerDown={(e) => down(e, sq)}
          className="relative select-none"
          style={{ background: light ? 'var(--board-light, #3a4b5c)' : 'var(--board-dark, #1d2a36)', cursor: canMove(sq) || tgt ? 'pointer' : 'default' }}
        >
          {isLast && <div className="absolute inset-0" style={{ background: 'rgba(255, 196, 77, 0.22)' }} />}
          {squares.includes(sq) && <div className="absolute inset-0" style={{ background: 'rgba(var(--accent-rgb), 0.22)', boxShadow: 'inset 0 0 0 2px rgba(var(--accent-rgb),0.6)' }} />}
          {hint === sq && <div className="absolute inset-0 animate-pulse" style={{ boxShadow: 'inset 0 0 0 3px rgba(61,220,132,0.9)' }} />}
          {sel === sq && <div className="absolute inset-0" style={{ background: 'rgba(var(--accent-rgb), 0.35)' }} />}
          {kingInCheck === sq && <div className="absolute inset-0" style={{ background: 'radial-gradient(circle, rgba(255,70,70,0.85) 0%, rgba(255,70,70,0.25) 55%, transparent 75%)' }} />}
          {cursor === sq && <div className="pointer-events-none absolute inset-[2px] rounded-[2px] opacity-0 ring-2 ring-[rgba(var(--accent-rgb),0.9)] group-focus-visible/board:opacity-100" />}
          {p && !(drag && drag.from === sq) && <Piece color={p.color} type={p.type} />}
          {tgt && (tgt.capture ? <div className="pointer-events-none absolute inset-[6%] rounded-full border-[3px] border-[rgba(var(--accent-rgb),0.55)]" /> : <div className="pointer-events-none absolute top-1/2 left-1/2 h-[26%] w-[26%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[rgba(var(--accent-rgb),0.5)]" />)}
          {x === 0 && <span className="pointer-events-none absolute top-0.5 left-1 font-mono text-[9px]" style={{ color: light ? '#1d2a36' : '#7d93a6' }}>{sq[1]}</span>}
          {y === 7 && <span className="pointer-events-none absolute right-1 bottom-0 font-mono text-[9px]" style={{ color: light ? '#1d2a36' : '#7d93a6' }}>{sq[0]}</span>}
        </div>
      )
    }

  return (
    <div className={`relative aspect-square w-full ${className}`}>
      <div
        ref={ref}
        role="grid"
        aria-label={`${label}. ${turn === 'w' ? 'White' : 'Black'} to move. Use arrow keys and Enter to move pieces.`}
        tabIndex={0}
        onKeyDown={key}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(null)}
        className="group/board grid h-full w-full touch-none grid-cols-8 grid-rows-8 overflow-hidden rounded-[3px] shadow-[0_0_0_1px_rgba(var(--accent-rgb),0.25),0_8px_30px_rgba(0,0,0,0.45)] outline-none"
      >
        {cells}
      </div>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 8 8" aria-hidden>
        <defs>
          {Object.entries(TONE).map(([k, c]) => (
            <marker key={k} id={`ah-${k}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={c} />
            </marker>
          ))}
        </defs>
        {arrows.map((a, i) => {
          const f = coord(a.from)
          const t = coord(a.to)
          const tone = a.tone ?? 'good'
          const dx = t.x - f.x
          const dy = t.y - f.y
          const len = Math.hypot(dx, dy) || 1
          const shorten = 0.32
          return <line key={i} x1={f.x + 0.5} y1={f.y + 0.5} x2={t.x + 0.5 - (dx / len) * shorten} y2={t.y + 0.5 - (dy / len) * shorten} stroke={TONE[tone]} strokeWidth={0.16} strokeLinecap="round" markerEnd={`url(#ah-${tone})`} opacity={0.9} />
        })}
      </svg>
      {drag && (() => {
        const p = pieceAt(drag.from)
        const r = ref.current?.getBoundingClientRect()
        if (!p || !r) return null
        const s = r.width / 8
        return (
          <div className="pointer-events-none fixed z-50" style={{ left: drag.x - s / 2, top: drag.y - s / 2, width: s, height: s }}>
            <Piece color={p.color} type={p.type} lifted />
          </div>
        )
      })()}
      {promo && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/55" role="dialog" aria-label="Choose a promotion piece">
          <div className="hud-panel flex gap-1 p-2">
            {['q', 'r', 'b', 'n'].map((p) => (
              <button key={p} autoFocus={p === 'q'} className="h-14 w-14 rounded-sm hover:bg-accent-soft" onClick={() => choosePromotion(p)} aria-label={`Promote to ${NAME[p]}`} title={NAME[p]}>
                <Piece color={turn} type={p} />
              </button>
            ))}
            <button className="px-2 text-[11px] text-muted hover:text-ink" onClick={() => setPromo(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Piece({ color, type, lifted }: { color: string; type: string; lifted?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" className={`pointer-events-none absolute inset-0 h-full w-full ${lifted ? 'drop-shadow-[0_8px_10px_rgba(0,0,0,0.6)]' : ''}`} aria-hidden>
      <text
        x="50"
        y="54"
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize="78"
        fontFamily="'Apple Symbols','Segoe UI Symbol','Noto Sans Symbols 2','DejaVu Sans',serif"
        fill={color === 'w' ? '#f1f6fa' : '#0e161d'}
        stroke={color === 'w' ? '#0b1118' : '#a9bccb'}
        strokeWidth={color === 'w' ? 3.2 : 2.6}
        paintOrder="stroke"
        style={{ filter: color === 'w' ? 'drop-shadow(0 1px 1px rgba(0,0,0,0.5))' : 'drop-shadow(0 0 2px rgba(var(--accent-rgb),0.25))' }}
      >
        {GLYPH[type]}
      </text>
    </svg>
  )
}

/** Evaluation bar from White's point of view (centipawns; mates clamp to the ends). */
export function EvalBar({ cp, mate, orientation = 'w', label }: { cp: number | null; mate?: number | null; orientation?: 'w' | 'b'; label?: string }) {
  const v = mate !== undefined && mate !== null ? (mate > 0 ? 1 : 0) : cp === null ? 0.5 : 1 / (1 + Math.exp(-0.00368208 * cp))
  const white = Math.round(v * 100)
  const text = mate !== undefined && mate !== null ? `#${mate}` : cp === null ? '—' : `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`
  return (
    <div className={`relative w-3 shrink-0 overflow-hidden rounded-sm bg-[#0e161d] ${orientation === 'b' ? 'rotate-180' : ''}`} title={label ?? `Stockfish evaluation ${text} (White’s view)`} aria-label={`Evaluation ${text}`}>
      <div className="absolute bottom-0 w-full bg-[#e9eff4] transition-all duration-500" style={{ height: `${white}%` }} />
    </div>
  )
}
