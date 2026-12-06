// Shared Chess Academy interface pieces: data loading, a game hook (legal play, undo/redo, FEN/PGN),
// the move list, source badges that distinguish engine facts from AI text, and small layout helpers.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BrainCircuit, Cpu, FlipVertical2, Redo2, RotateCcw, ScrollText, Undo2 } from 'lucide-react'
import { fenOf, fromFen, fromPgn, newGame, pgnOf, play, redo, restart, status, turn, undo, type GameState } from '@shared/chess/game'
import { REASON_TEXT, START_FEN } from '@shared/chess/rules'
import type { EngineStatus } from '@shared/chess/types'
import { call, errText } from '../lib/rpc'
import { toast, useStore } from '../state/store'

export { call, errText, toast }

/** Loads with `load` and reloads whenever chess data changes. */
export function useChess<T>(load: () => Promise<T>, deps: unknown[] = []): [T | null, () => void, string | null] {
  const [v, setV] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const reload = useCallback(() => {
    load().then(
      (x) => (setV(x), setErr(null)),
      (e) => setErr(errText(e))
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(reload, [reload])
  useEffect(() => window.jarvis.on((e) => e.type === 'data-changed' && e.entity === 'chess' && reload()), [reload])
  return [v, reload, err]
}

export async function act<T>(p: Promise<T>, ok?: string): Promise<T | null> {
  try {
    const v = await p
    if (ok) toast(ok, 'info')
    return v
  } catch (e) {
    toast(errText(e), 'error')
    return null
  }
}

/** Game state on the interface side: every move is validated by chess.js. */
export function useGame(start = START_FEN) {
  const [g, setGState] = useState<GameState>(() => newGame(start))
  const ref = useRef(g)
  const [view, setView] = useState<number | null>(null) // ply being viewed (null = live)
  const setG = (n: GameState) => {
    ref.current = n
    setGState(n)
    setView(null)
  }
  const fen = fenOf(g, view ?? g.moves.length)
  const api = useMemo(
    () => ({
      /** Plays a legal move on the live position; returns the new state (null if illegal). */
      play: (m: string | { from: string; to: string; promotion?: string }): GameState | null => {
        const n = play(ref.current, m)
        if (n) setG(n)
        return n
      },
      undo: (n = 1) => setG(undo(ref.current, n)),
      redo: () => setG(redo(ref.current)),
      restart: () => setG(restart(ref.current)),
      load: (s: GameState) => setG(s),
      loadFen: (f: string) => setG(fromFen(f)),
      loadPgn: (p: string) => setG(fromPgn(p)),
      current: () => ref.current,
      setView
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const last = (view ?? g.moves.length) > 0 ? g.moves[(view ?? g.moves.length) - 1] : null
  return { g, fen, view, live: view === null || view === g.moves.length, status: status(g), turn: turn(g), last: last ? { from: last.from, to: last.to } : null, pgn: (h?: Record<string, string>) => pgnOf(g, h), ...api }
}
export type GameApi = ReturnType<typeof useGame>

export function MoveList({ game, onPly, marks }: { game: GameApi; onPly?: (ply: number) => void; marks?: Record<number, ReactNode> }) {
  const g = game.g
  const blackFirst = g.startFen.split(' ')[1] === 'b'
  const startNo = Number(g.startFen.split(' ')[5] ?? 1) || 1
  const rows: { no: number; w?: number; b?: number }[] = []
  g.moves.forEach((_, i) => {
    const p = i + (blackFirst ? 1 : 0)
    const no = startNo + Math.floor(p / 2)
    let row = rows.find((r) => r.no === no)
    if (!row) rows.push((row = { no }))
    if (p % 2 === 0) row.w = i
    else row.b = i
  })
  const cur = game.view ?? g.moves.length
  const cell = (i?: number) =>
    i === undefined ? (
      <span className="text-faint">…</span>
    ) : (
      <button className={`rounded-sm px-1 text-left font-mono text-[12.5px] ${cur === i + 1 ? 'bg-accent-soft text-accent' : 'text-ink/90 hover:bg-white/5'}`} onClick={() => (onPly ? onPly(i + 1) : game.setView(i + 1))}>
        {g.moves[i].san}
        {marks?.[i]}
      </button>
    )
  return (
    <div className="max-h-full overflow-y-auto scroll-thin" aria-label="Move list">
      {!rows.length && <div className="text-[12px] text-faint">No moves yet.</div>}
      {rows.map((r) => (
        <div key={r.no} className="grid grid-cols-[2.2rem_1fr_1fr] items-center gap-1 py-[1px]">
          <span className="font-mono text-[11px] text-faint">{r.no}.</span>
          {cell(r.w)}
          {cell(r.b)}
        </div>
      ))}
    </div>
  )
}

export function GameControls({ game, flip, onFlip, allowUndo = true, extra }: { game: GameApi; flip?: 'w' | 'b'; onFlip?: () => void; allowUndo?: boolean; extra?: ReactNode }) {
  const [io, setIo] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-1">
      {allowUndo && (
        <>
          <button className="hud-btn !px-2" onClick={() => game.undo()} disabled={!game.g.moves.length} title="Undo (←)" aria-label="Undo">
            <Undo2 size={13} />
          </button>
          <button className="hud-btn !px-2" onClick={() => game.redo()} disabled={!game.g.redo.length} title="Redo" aria-label="Redo">
            <Redo2 size={13} />
          </button>
        </>
      )}
      <button className="hud-btn !px-2" onClick={() => confirm('Restart from the starting position?') && game.restart()} title="Restart" aria-label="Restart">
        <RotateCcw size={13} />
      </button>
      {onFlip && (
        <button className="hud-btn !px-2" onClick={onFlip} title={`Flip board (showing ${flip === 'b' ? 'Black' : 'White'} at the bottom)`} aria-label="Flip board">
          <FlipVertical2 size={13} />
        </button>
      )}
      <button className="hud-btn flex items-center gap-1 !px-2 !text-[11px]" onClick={() => setIo((x) => !x)} title="Import or export FEN / PGN" aria-expanded={io}>
        <ScrollText size={13} /> FEN/PGN
      </button>
      {extra}
      {io && <FenPgn game={game} onClose={() => setIo(false)} />}
    </div>
  )
}

function FenPgn({ game, onClose }: { game: GameApi; onClose: () => void }) {
  const [text, setText] = useState('')
  const load = () => {
    const t = text.trim()
    try {
      if (/^\s*([rnbqkpRNBQKP1-8]+\/){7}/.test(t)) game.loadFen(t)
      else game.loadPgn(t)
      toast('Loaded.', 'info')
      onClose()
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const copy = (s: string, what: string) => void navigator.clipboard.writeText(s).then(() => toast(`${what} copied.`, 'info'))
  return (
    <div className="mt-2 w-full space-y-1.5 rounded-sm border border-white/10 bg-black/30 p-2">
      <div className="flex flex-wrap gap-1">
        <button className="hud-btn !text-[11px]" onClick={() => copy(game.fen, 'FEN')}>Copy FEN</button>
        <button className="hud-btn !text-[11px]" onClick={() => copy(game.pgn(), 'PGN')}>Copy PGN</button>
        <button className="hud-btn !text-[11px]" onClick={() => {
          const blob = new Blob([game.pgn()], { type: 'application/x-chess-pgn' })
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = 'jarvis-game.pgn'
          a.click()
          URL.revokeObjectURL(a.href)
        }}>Download PGN</button>
      </div>
      <textarea className="hud-input h-20 w-full font-mono !text-[11.5px]" placeholder="Paste a FEN or a PGN to load it" value={text} onChange={(e) => setText(e.target.value)} aria-label="FEN or PGN" />
      <div className="flex gap-1">
        <button className="hud-btn primary !text-[11px]" onClick={load} disabled={!text.trim()}>Load</button>
        <button className="hud-btn !text-[11px]" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}

export function StatusLine({ game, names }: { game: GameApi; names?: { w: string; b: string } }) {
  const s = game.status
  const who = (c: 'w' | 'b') => names?.[c] ?? (c === 'w' ? 'White' : 'Black')
  return (
    <div className="text-[12.5px]" aria-live="polite">
      {s.over ? (
        <span className="text-amber">
          {REASON_TEXT[s.reason!]} — {s.result === '1/2-1/2' ? 'draw' : `${who(s.result === '1-0' ? 'w' : 'b')} wins`}
        </span>
      ) : (
        <span className="text-ink/90">
          <span className={`mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle ${game.turn === 'w' ? 'bg-[#eef3f7]' : 'border border-white/40 bg-[#0e161d]'}`} />
          {who(game.turn)} to move{s.check && <span className="ml-1 text-crimson">— check</span>}
          {!game.live && <span className="ml-1 text-faint">(viewing an earlier move)</span>}
        </span>
      )}
    </div>
  )
}

/** Where a piece of information came from — engine facts, AI explanation or JARVIS rules. */
export function Source({ kind, detail }: { kind: 'engine' | 'ai' | 'rules' | 'board' | 'builtin'; detail?: string }) {
  const map = {
    engine: { icon: <Cpu size={11} />, text: 'Stockfish', cls: 'border-[#3ddc84]/40 text-[#3ddc84]' },
    ai: { icon: <BrainCircuit size={11} />, text: 'AI explanation', cls: 'border-[rgba(var(--accent-rgb),0.4)] text-accent' },
    rules: { icon: <ScrollText size={11} />, text: 'JARVIS rules', cls: 'border-white/20 text-muted' },
    board: { icon: <ScrollText size={11} />, text: 'Board check', cls: 'border-white/20 text-muted' },
    builtin: { icon: <Cpu size={11} />, text: 'Built-in opponent (not Stockfish)', cls: 'border-amber/40 text-amber' }
  }[kind]
  return (
    <span className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-[1px] text-[10px] tracking-[0.04em] ${map.cls}`} title={detail}>
      {map.icon}
      {map.text}
    </span>
  )
}

export function EngineChip({ st, onOpen }: { st: EngineStatus | null; onOpen?: () => void }) {
  const ready = st && (st.state === 'ready' || st.state === 'busy')
  return (
    <button onClick={onOpen} className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[11px] ${ready ? 'border-[#3ddc84]/30 text-[#3ddc84]' : st?.state === 'connecting' ? 'border-amber/30 text-amber' : 'border-white/15 text-muted'}`} title={ready ? `${st!.name} — ${st!.path}` : st?.error ?? 'Stockfish not connected'}>
      <Cpu size={12} />
      {ready ? (st!.state === 'busy' ? 'Stockfish · thinking' : 'Stockfish ready') : st?.state === 'connecting' ? 'Connecting…' : 'Engine offline'}
    </button>
  )
}

export function Section({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] ${className}`}>
      <header className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2">
        <h3 className="hud-label flex-1 !text-[10px]">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  )
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <div className="text-accent">{icon}</div>
      <div className="text-[13.5px] text-ink">{title}</div>
      <div className="max-w-md text-[12.5px] text-muted">{body}</div>
      {action}
    </div>
  )
}

export const goTo = (section: string) => useStore.setState({ chessFocus: section })
/** Minimal markdown (bold, italics, line breaks) for tutor text — no HTML from the model is rendered. */
export function Md({ text }: { text: string }) {
  const parts = text.split(/\n{2,}/)
  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-ink/90">
      {parts.map((p, i) => (
        <p key={i}>
          {p.split(/(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/g).map((t, j) =>
            /^\*\*.+\*\*$/.test(t) ? <b key={j} className="text-ink">{t.slice(2, -2)}</b> : /^(_.+_|\*.+\*)$/.test(t) ? <i key={j}>{t.slice(1, -1)}</i> : t.split('\n').map((ln, k, arr) => (
              <span key={`${j}-${k}`}>
                {ln}
                {k < arr.length - 1 && <br />}
              </span>
            ))
          )}
        </p>
      ))}
    </div>
  )
}
