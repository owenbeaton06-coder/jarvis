// Game Analysis Centre: import PGN or review games played in JARVIS. Stockfish analyses every position
// in the background; each move is classified with the documented expected-score method (quality,
// practical difficulty and concept are kept separate); the report lists critical moments, the opening,
// recurring concepts and the lessons that address them.
import { useEffect, useMemo, useRef, useState } from 'react'
import { BrainCircuit, ChevronLeft, ChevronRight, FileUp, Info, LineChart, Trash2, Upload } from 'lucide-react'
import type { GameDetail, GameSummary, MoveAnalysis } from '@shared/chess/types'
import { fmtScore, QUALITY_LABEL, TAG_LABEL, type Quality } from '@shared/chess/evaluation'
import { MOTIF_LABEL, type Motif } from '@shared/chess/motifs'
import { fenOf, fromFen, play } from '@shared/chess/game'
import { moveLabel } from '@shared/chess/rules'
import { Board } from './Board'
import { act, call, Empty, errText, goTo, Md, Section, Source, toast, useChess } from './ui'

const Q_TONE: Record<Quality, string> = { book: 'text-faint', best: 'text-[#3ddc84]', excellent: 'text-[#3ddc84]', good: 'text-ink/80', inaccuracy: 'text-[#ffd24d]', mistake: 'text-[#ff9f43]', blunder: 'text-[#ff5c5c]' }
const Q_MARK: Partial<Record<Quality, string>> = { inaccuracy: '?!', mistake: '?', blunder: '??' }

export function Analysis({ openId }: { openId: number | null }) {
  const [games, reload] = useChess(() => call('chess.games'))
  const [cur, setCur] = useState<number | null>(openId)
  if (cur) return <GameView id={cur} onClose={() => (setCur(null), reload())} />
  return (
    <div className="space-y-3">
      <Import onDone={reload} />
      <Section title={`Games (${games?.length ?? 0})`}>
        {!games?.length ? (
          <Empty icon={<LineChart size={20} />} title="No games yet" body="Play Stockfish in Practice, or import PGN games from Lichess, Chess.com or anywhere else." />
        ) : (
          games.map((g) => <GameRow key={g.id} g={g} onOpen={() => setCur(g.id)} onDelete={() => confirm('Delete this game and its analysis?') && act(call('chess.deleteGame', g.id)).then(reload)} />)
        )}
      </Section>
    </div>
  )
}

function GameRow({ g, onOpen, onDelete }: { g: GameSummary; onOpen: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-white/5 py-1.5 text-[12.5px] last:border-0">
      <button className="min-w-0 flex-1 text-left hover:text-accent" onClick={onOpen}>
        <span className="block truncate">
          {g.white} – {g.black} <span className="data ml-1">{g.result}</span>
        </span>
        <span className="text-[11px] text-faint">
          {g.date} · {g.source === 'import' ? 'imported' : 'played in JARVIS'}
          {g.opening ? ` · ${g.opening}` : ''} · {Math.ceil(g.plies / 2)} moves
        </span>
      </button>
      <span className="w-28 text-right text-[11px] text-faint">{g.analysed === 'done' ? (g.userColor ? `your accuracy ${g.accuracy?.[g.userColor] ?? '—'}%` : 'analysed') : g.analysed === 'running' ? 'analysing…' : g.analysed === 'failed' ? 'analysis failed' : 'not analysed'}</span>
      <button className="p-1 text-muted hover:text-crimson" onClick={onDelete} aria-label="Delete game">
        <Trash2 size={13} />
      </button>
    </div>
  )
}

function Import({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const go = async () => {
    const r = await act(call('chess.importPgn', text, { userName: name || undefined }))
    if (!r) return
    toast(`Imported ${r.imported.length} game${r.imported.length === 1 ? '' : 's'}${r.errors.length ? `; ${r.errors.length} skipped` : ''}.`, r.errors.length ? 'info' : 'info')
    for (const e of r.errors.slice(0, 3)) toast(e, 'error')
    setText('')
    setOpen(false)
    onDone()
  }
  return (
    <Section title="Import games" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => setOpen((x) => !x)}>{open ? 'Close' : 'Import PGN'}</button>}>
      {open ? (
        <div className="space-y-2">
          <textarea className="hud-input h-32 w-full font-mono !text-[11.5px]" placeholder="Paste one or more PGN games…" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <input className="hud-input w-56 !py-1 !text-[12px]" placeholder="Your name in the PGN (to know your side)" value={name} onChange={(e) => setName(e.target.value)} />
            <input
              ref={file}
              type="file"
              accept=".pgn,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void f.text().then(setText)
              }}
            />
            <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => file.current?.click()}>
              <FileUp size={12} /> Choose .pgn file
            </button>
            <button className="hud-btn primary flex items-center gap-1 !text-[11px]" onClick={go} disabled={!text.trim()}>
              <Upload size={12} /> Import
            </button>
          </div>
        </div>
      ) : (
        <p className="text-[12px] text-muted">Every imported move is replayed with the rules engine; games with an illegal move are reported and skipped.</p>
      )}
    </Section>
  )
}

function GameView({ id, onClose }: { id: number; onClose: () => void }) {
  const [g, reload] = useChess<GameDetail>(() => call('chess.game', id), [id])
  const [eng] = useChess(() => call('chess.engineStatus'))
  const ready = eng && (eng.state === 'ready' || eng.state === 'busy')
  const [ply, setPly] = useState(0)
  const [depth, setDepth] = useState(14)
  const [explain, setExplain] = useState<Record<number, { text: string; source: 'ai' | 'rules' }>>({})
  const [showMethod, setShowMethod] = useState(false)
  const states = useMemo(() => {
    if (!g) return []
    const out = [fromFen(g.startFen)]
    for (const m of g.uci) out.push(play(out[out.length - 1], m)!)
    return out
  }, [g])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, p - 1))
      if (e.key === 'ArrowRight') setPly((p) => Math.min(g?.san.length ?? 0, p + 1))
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [g])
  if (!g) return <div className="text-[13px] text-faint">Loading game…</div>
  const a = g.analysis
  const moves = a?.status === 'done' ? a.moves : []
  const cur: MoveAnalysis | undefined = ply > 0 ? moves[ply - 1] : undefined
  const st = states[ply]
  const last = ply > 0 ? st.moves[ply - 1] : null
  const run = async () => {
    await act(call('chess.analyseGame', id, depth))
    reload()
  }
  const askWhy = async (m: MoveAnalysis) => {
    try {
      const r = await call('chess.tutorAsk', { question: `In this game ${m.mover === 'w' ? 'White' : 'Black'} played ${m.san} here. Why was it ${QUALITY_LABEL[m.quality].toLowerCase()}, what does Stockfish’s ${m.bestSan ?? 'choice'} achieve, and what principle should I remember?`, fen: m.fenBefore, context: `Game analysis: played ${m.san} (${QUALITY_LABEL[m.quality]}), Stockfish best ${m.bestSan} line ${m.bestLine.join(' ')}; evaluation before ${fmtScore(m.best, 'w', m.mover)}, after ${fmtScore(m.played, 'w', m.mover)} (White’s view); concept allowed: ${m.concept ?? 'none'}; missed: ${m.missed ?? 'none'}.` })
      setExplain((x) => ({ ...x, [m.ply]: { text: r.text, source: r.source } }))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }
  const setColor = async (c: 'w' | 'b' | null) => {
    await act(call('chess.setGameColor', id, c))
    reload()
  }
  const arrows = cur?.bestUci && cur.quality !== 'best' && cur.quality !== 'book' ? [{ from: cur.bestUci.slice(0, 2), to: cur.bestUci.slice(2, 4), tone: 'good' as const }] : []
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="hud-btn flex items-center gap-1" onClick={onClose}>
          <ChevronLeft size={13} /> Games
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] text-ink">
            {g.white} – {g.black} <span className="data">{g.result}</span>
          </div>
          <div className="text-[11.5px] text-faint">
            {g.date} · {g.opening ?? 'Opening not in the database'}
            {g.eco ? ` (${g.eco})` : ''}
          </div>
        </div>
        <label className="flex items-center gap-1 text-[11.5px] text-muted">
          You were
          <select className="hud-input !py-0.5 !text-[11.5px]" value={g.userColor ?? ''} onChange={(e) => setColor((e.target.value || null) as 'w' | 'b' | null)}>
            <option value="">not in this game</option>
            <option value="w">White</option>
            <option value="b">Black</option>
          </select>
        </label>
        <button className="hud-btn !text-[11px]" onClick={() => act(call('chess.librarySave', { kind: 'game', title: `${g.white} – ${g.black} (${g.result})`, pgn: g.pgn, gameId: g.id, body: a?.report?.summary.join(' ') ?? '' }), 'Saved to the Chess Library.')}>
          Save to library
        </button>
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(300px,540px)_1fr]">
        <div className="space-y-2">
          <Board fen={fenOf(st)} orientation={g.userColor ?? 'w'} lastMove={last ? { from: last.from, to: last.to } : null} arrows={arrows} label="Game position" />
          <div className="flex items-center justify-center gap-1">
            <button className="hud-btn !px-2" onClick={() => setPly(0)} aria-label="Start">«</button>
            <button className="hud-btn !px-2" onClick={() => setPly((p) => Math.max(0, p - 1))} aria-label="Previous move"><ChevronLeft size={13} /></button>
            <span className="data w-24 text-center text-[11.5px] text-faint">{ply ? moveLabel(ply - 1, g.san[ply - 1], g.startFen) : 'start'}</span>
            <button className="hud-btn !px-2" onClick={() => setPly((p) => Math.min(g.san.length, p + 1))} aria-label="Next move"><ChevronRight size={13} /></button>
            <button className="hud-btn !px-2" onClick={() => setPly(g.san.length)} aria-label="End">»</button>
          </div>
          {moves.length > 0 && <EvalGraph moves={moves} ply={ply} onPly={setPly} />}
        </div>
        <div className="space-y-3">
          {!a || a.status === 'failed' ? (
            <Section title="Engine analysis">
              {a?.status === 'failed' && <p className="mb-2 text-[12px] text-amber">The last analysis failed: {a.error}</p>}
              {ready ? (
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <span className="text-muted">Analyse every position with Stockfish at depth</span>
                  <select className="hud-input !py-0.5 !text-[12px]" value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
                    {[10, 12, 14, 16, 18, 20].map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                  <button className="hud-btn primary" onClick={run}>Analyse game</button>
                  <span className="text-[11px] text-faint">≈ {Math.round((g.plies + 1) * (depth <= 14 ? 0.35 : 0.9))} s</span>
                </div>
              ) : (
                <p className="text-[12.5px] text-muted">Engine analysis is unavailable — connect Stockfish in Engine Settings. You can still replay the game and ask the tutor about any position.</p>
              )}
            </Section>
          ) : a.status === 'running' ? (
            <Section title="Analysing">
              <div className="h-1.5 rounded-full bg-white/10">
                <div className="h-1.5 rounded-full bg-accent transition-all" style={{ width: `${Math.round(a.progress * 100)}%` }} />
              </div>
              <p className="mt-2 text-[12px] text-faint">Stockfish is analysing {g.plies + 1} positions at depth {a.depth} in the background ({Math.round(a.progress * 100)}%). Interactive requests (tutor, hints) still go first.</p>
              <button className="hud-btn mt-2 !text-[11px]" onClick={() => act(call('chess.cancelAnalysis', id))}>Cancel</button>
            </Section>
          ) : (
            <>
              {cur ? (
                <Section title={moveLabel(cur.ply, cur.san, g.startFen)} right={<Source kind="engine" detail={`${a.engine}, depth ${cur.depth}`} />}>
                  <div className={`text-[15px] ${Q_TONE[cur.quality]}`}>
                    {QUALITY_LABEL[cur.quality]} {cur.tags.filter((t) => t !== 'only_move').map((t) => <span key={t} className="ml-1 text-[11px] text-faint">· {TAG_LABEL[t]}</span>)}
                  </div>
                  <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-y-1 text-[12.5px]">
                    <dt className="text-faint">Played</dt>
                    <dd className="font-mono">{cur.san} <span className="text-faint">({fmtScore(cur.played, 'w', cur.mover)})</span></dd>
                    <dt className="text-faint">Stockfish best</dt>
                    <dd className="font-mono">{cur.bestSan ?? '—'} <span className="text-faint">({fmtScore(cur.best, 'w', cur.mover)})</span></dd>
                    {cur.bestLine.length > 1 && (
                      <>
                        <dt className="text-faint">Best line</dt>
                        <dd className="font-mono text-muted">{cur.bestLine.slice(0, 8).join(' ')}</dd>
                      </>
                    )}
                    {cur.second && (
                      <>
                        <dt className="text-faint">Alternative</dt>
                        <dd className="text-muted">second-best scores {fmtScore(cur.second, 'w', cur.mover)}</dd>
                      </>
                    )}
                    <dt className="text-faint">Expected score lost</dt>
                    <dd>{Math.round(cur.loss * 100)}%</dd>
                    <dt className="text-faint">Practical difficulty</dt>
                    <dd>{cur.difficulty ?? '—'}{cur.difficulty === 'hard' ? ' (only one good move)' : ''}</dd>
                    {(cur.concept || cur.missed) && (
                      <>
                        <dt className="text-faint">Concept</dt>
                        <dd>
                          {cur.concept && <span>allowed {MOTIF_LABEL[cur.concept as Motif]}</span>}
                          {cur.concept && cur.missed && '; '}
                          {cur.missed && <span>missed {MOTIF_LABEL[cur.missed as Motif]}</span>}
                        </dd>
                      </>
                    )}
                  </dl>
                  <p className="mt-2 text-[10.5px] text-faint">Scores from White’s point of view. Quality is the objective engine verdict; difficulty and concept are separate.</p>
                  <div className="mt-2">
                    {explain[cur.ply] ? (
                      <div className="rounded-sm border border-white/[0.07] bg-black/20 p-2">
                        <Source kind={explain[cur.ply].source === 'ai' ? 'ai' : 'rules'} />
                        <div className="mt-1">
                          <Md text={explain[cur.ply].text} />
                        </div>
                      </div>
                    ) : (
                      <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => askWhy(cur)}>
                        <BrainCircuit size={12} /> Explain this move
                      </button>
                    )}
                  </div>
                </Section>
              ) : (
                <Section title="Move by move">
                  <p className="text-[12.5px] text-muted">Step through the game (← →) or click the graph or a move. Critical moments are listed in the report.</p>
                </Section>
              )}
              <MoveTable g={g} moves={moves} ply={ply} onPly={setPly} />
              {a.report && <Report g={g} r={a.report} onPly={setPly} />}
              <button className="flex items-center gap-1 text-[11px] text-muted hover:text-accent" onClick={() => setShowMethod((x) => !x)}>
                <Info size={11} /> How moves are classified
              </button>
              {showMethod && <p className="text-[11.5px] leading-relaxed text-faint">{a.method}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function MoveTable({ g, moves, ply, onPly }: { g: GameDetail; moves: MoveAnalysis[]; ply: number; onPly: (p: number) => void }) {
  const rows: { no: number; w?: number; b?: number }[] = []
  const blackFirst = g.startFen.split(' ')[1] === 'b'
  g.san.forEach((_, i) => {
    const p = i + (blackFirst ? 1 : 0)
    const no = Math.floor(p / 2) + 1
    let r = rows.find((x) => x.no === no)
    if (!r) rows.push((r = { no }))
    if (p % 2 === 0) r.w = i
    else r.b = i
  })
  const cell = (i?: number) => {
    if (i === undefined) return <span />
    const m = moves[i]
    return (
      <button onClick={() => onPly(i + 1)} className={`rounded-sm px-1 text-left font-mono text-[12.5px] ${ply === i + 1 ? 'bg-accent-soft' : 'hover:bg-white/5'} ${m ? Q_TONE[m.quality] : 'text-ink/90'}`} title={m ? `${QUALITY_LABEL[m.quality]}${m.bestSan && m.bestSan !== m.san ? ` — best ${m.bestSan}` : ''}` : undefined}>
        {g.san[i]}
        {m && Q_MARK[m.quality]}
      </button>
    )
  }
  return (
    <Section title="Moves">
      <div className="max-h-56 overflow-y-auto scroll-thin">
        {rows.map((r) => (
          <div key={r.no} className="grid grid-cols-[2.2rem_1fr_1fr] gap-1 py-[1px]">
            <span className="font-mono text-[11px] text-faint">{r.no}.</span>
            {cell(r.w)}
            {cell(r.b)}
          </div>
        ))}
      </div>
    </Section>
  )
}

function Report({ g, r, onPly }: { g: GameDetail; r: NonNullable<GameDetail['analysis']>['report'] & object; onPly: (p: number) => void }) {
  const side = (c: 'w' | 'b') => `${c === 'w' ? 'White' : 'Black'}${g.userColor === c ? ' (you)' : ''}`
  return (
    <Section title="Post-game report" right={<Source kind="engine" />}>
      <div className="grid grid-cols-2 gap-2">
        {(['w', 'b'] as const).map((c) => (
          <div key={c} className="rounded-sm bg-white/[0.03] p-2">
            <div className="text-[11px] text-faint">{side(c)}</div>
            <div className="data text-[20px] text-ink">{r.accuracy[c] ?? '—'}<span className="text-[11px] text-faint">% accuracy</span></div>
            <div className="text-[11px]">
              <span className="text-[#ff5c5c]">{r.counts[c].blunder} blunders</span> · <span className="text-[#ff9f43]">{r.counts[c].mistake} mistakes</span> · <span className="text-[#ffd24d]">{r.counts[c].inaccuracy} inaccuracies</span>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 text-[12.5px] text-muted">
        <b className="text-ink/90">Opening.</b> {r.opening.name ?? 'Not identified'}{r.opening.leftBookAt !== null ? `; left the named-openings database after ${Math.ceil(r.opening.leftBookAt / 2)} moves` : ''}. {r.opening.verdict}
      </div>
      {r.critical.length > 0 && (
        <div className="mt-3">
          <div className="hud-label mb-1 !text-[9.5px]">Critical moments</div>
          {r.critical.map((c) => (
            <button key={c.ply} onClick={() => onPly(c.ply + 1)} className="block w-full py-1 text-left text-[12.5px] hover:text-accent">
              <span className="text-ink">{c.label}</span>
              <span className="block text-[11.5px] text-faint">{c.why}</span>
            </button>
          ))}
        </div>
      )}
      {r.concepts.length > 0 && (
        <div className="mt-3 text-[12.5px] text-muted">
          <b className="text-ink/90">Recurring themes in {g.userColor ? 'your' : 'the'} errors:</b> {r.concepts.map((c) => `${c.label} (${c.count})`).join(', ')}
        </div>
      )}
      {r.recommendations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {r.recommendations.map((x, i) => (
            <button key={i} className="hud-btn !text-[11px]" title={x.why} onClick={() => goTo(x.kind === 'lesson' ? `lessons:${x.id}` : x.kind === 'puzzles' ? `tactics:concept=${x.id}` : 'openings')}>
              {x.label}
            </button>
          ))}
        </div>
      )}
    </Section>
  )
}

/** Evaluation graph (White's view, clamped to ±10 pawns) with hover tooltip and click-to-jump. */
function EvalGraph({ moves, ply, onPly }: { moves: MoveAnalysis[]; ply: number; onPly: (p: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 600
  const H = 110
  const clamp = (v: number) => Math.max(-1000, Math.min(1000, v))
  const x = (i: number) => (i / Math.max(1, moves.length)) * W
  const y = (cp: number) => H / 2 - (clamp(cp) / 1000) * (H / 2 - 4)
  const pts = [`0,${y(0)}`, ...moves.map((m, i) => `${x(i + 1)},${y(m.whiteCp)}`)]
  const area = `M0,${H / 2} L${pts.join(' L')} L${x(moves.length)},${H / 2} Z`
  const h = hover !== null ? moves[hover] : null
  return (
    <div className="relative rounded-sm border border-white/[0.07] bg-black/20 p-1" aria-label="Evaluation graph">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" preserveAspectRatio="none" onMouseLeave={() => setHover(null)}>
        <rect x="0" y="0" width={W} height={H / 2} fill="rgba(233,239,244,0.05)" />
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="rgba(255,255,255,0.15)" strokeWidth="1" />
        <path d={area} fill="rgba(233,239,244,0.18)" />
        <polyline points={pts.join(' ')} fill="none" stroke="rgba(var(--accent-rgb),0.9)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {moves.map((m, i) =>
          m.quality === 'blunder' || m.quality === 'mistake' ? <circle key={i} cx={x(i + 1)} cy={y(m.whiteCp)} r={4} fill={m.quality === 'blunder' ? '#ff5c5c' : '#ff9f43'} stroke="#0b1118" strokeWidth={2} vectorEffect="non-scaling-stroke" /> : null
        )}
        {ply > 0 && <line x1={x(ply)} x2={x(ply)} y1="0" y2={H} stroke="rgba(var(--accent-rgb),0.6)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {hover !== null && <line x1={x(hover + 1)} x2={x(hover + 1)} y1="0" y2={H} stroke="rgba(255,255,255,0.4)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        {moves.map((_, i) => (
          <rect key={i} x={x(i + 0.5)} y={0} width={W / Math.max(1, moves.length)} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => onPly(i + 1)} style={{ cursor: 'pointer' }} />
        ))}
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-1 rounded-sm border border-white/10 bg-[#0b1118] px-2 py-1 text-[11px] shadow-lg" style={{ left: `min(calc(${((hover! + 1) / moves.length) * 100}% + 6px), calc(100% - 10rem))` }}>
          <div className="text-ink">{moveLabel(h.ply, h.san)}</div>
          <div className={Q_TONE[h.quality]}>{QUALITY_LABEL[h.quality]}</div>
          <div className="text-faint">{(h.whiteCp / 100).toFixed(1)} (White)</div>
        </div>
      )}
      <div className="flex justify-between px-1 text-[10px] text-faint">
        <span>White better ↑</span>
        <span>Stockfish evaluation per move (clamped ±10)</span>
      </div>
    </div>
  )
}
