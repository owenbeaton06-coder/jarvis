// Practice: (1) full games against Stockfish at a chosen strength — calibrated UCI_Elo levels from
// 1320 up, clearly-labelled approximate levels below — with hints, takebacks, saving and review;
// (2) AI-guided practice — exercises chosen for the learner, validated by the rules engine and
// Stockfish, with five-part feedback after each attempt.
import { useEffect, useRef, useState } from 'react'
import { BrainCircuit, Cpu, Flag, LineChart, Lightbulb, Play, Save, Swords, Undo2 } from 'lucide-react'
import type { PracticeExercise, PracticeKind, PracticeResult, Strength } from '@shared/chess/types'
import { Board } from './Board'
import { Feedback } from './Tactics'
import { act, call, errText, GameControls, goTo, MoveList, Section, Source, StatusLine, toast, useChess, useGame } from './ui'

export function Practice({ tab }: { tab: 'play' | 'guided' | null }) {
  const [t, setT] = useState<'play' | 'guided'>(tab ?? 'play')
  return (
    <div className="space-y-3">
      <div className="flex gap-1" role="tablist">
        {(
          [
            ['play', 'Play Stockfish', <Swords key="a" size={13} />],
            ['guided', 'AI-guided practice', <BrainCircuit key="b" size={13} />]
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={t === id} onClick={() => setT(id)} className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-[12px] ${t === id ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
            {icon} {label}
          </button>
        ))}
      </div>
      {t === 'play' ? <PlayEngine /> : <Guided />}
    </div>
  )
}

function PlayEngine() {
  const [strengths] = useChess(() => call('chess.engineStrengths'))
  const [eng] = useChess(() => call('chess.engineStatus'))
  const ready = eng && (eng.state === 'ready' || eng.state === 'busy')
  const [cfg, setCfg] = useState<{ color: 'w' | 'b' | 'random'; strength: string; takebacks: boolean; hints: boolean }>({ color: 'w', strength: 'casual', takebacks: true, hints: true })
  const [on, setOn] = useState<{ color: 'w' | 'b'; strength: Strength | undefined } | null>(null)
  const game = useGame()
  const [thinking, setThinking] = useState(false)
  const [by, setBy] = useState<'stockfish' | 'builtin' | null>(null)
  const [hint, setHint] = useState<{ from: string; to: string; san: string } | null>(null)
  const [stats, setStats] = useState({ undos: 0, hints: 0 })
  const [saved, setSaved] = useState<number | null>(null)
  const [resigned, setResigned] = useState(false)
  const busy = useRef(false)

  const start = () => {
    const color = cfg.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : cfg.color
    game.restart()
    setOn({ color, strength: strengths?.find((s) => s.id === cfg.strength) })
    setStats({ undos: 0, hints: 0 })
    setSaved(null)
    setResigned(false)
    setHint(null)
    setBy(null)
  }
  const over = game.status.over || resigned
  // Engine replies whenever it is its turn.
  useEffect(() => {
    if (!on || over || game.turn === on.color || busy.current || !game.live) return
    busy.current = true
    setThinking(true)
    call('chess.engineMove', game.fen, cfg.strength, true)
      .then(
        (r) => {
          setBy(r.by)
          game.play(r.uci)
        },
        (e) => toast(errText(e), 'error')
      )
      .finally(() => {
        busy.current = false
        setThinking(false)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.fen, on, over])
  // Save automatically when the game ends.
  useEffect(() => {
    if (on && over && !saved && game.g.moves.length) void save()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over])

  const save = async () => {
    if (!on) return
    const result = resigned ? (on.color === 'w' ? '0-1' : '1-0') : game.status.result
    const g = await act(call('chess.saveGame', { san: game.current().moves.map((m) => m.san), source: 'jarvis', userColor: on.color, strength: cfg.strength, result, undos: stats.undos, hints: stats.hints, headers: { Termination: resigned ? 'resignation' : game.status.reason ?? 'unterminated' } }), 'Game saved.')
    if (g) setSaved(g.id)
  }
  const takeback = () => {
    if (!on) return
    // Take back the engine's reply and your move (or just your move if the engine has not replied).
    game.undo(game.turn === on.color ? 2 : 1)
    setStats((s) => ({ ...s, undos: s.undos + 1 }))
    setHint(null)
  }
  const askHint = async () => {
    const h = await act(call('chess.hint', game.fen))
    if (h) {
      setHint(h)
      setStats((s) => ({ ...s, hints: s.hints + 1 }))
    }
  }
  const review = async () => {
    if (!saved) return
    if (ready) await act(call('chess.analyseGame', saved, 14))
    goTo(`analysis:${saved}`)
  }

  if (!on)
    return (
      <div className="grid gap-3 lg:grid-cols-[minmax(260px,420px)_1fr]">
        <Board fen={game.fen} label="Starting position" />
        <Section title="New game">
          {!ready && <div className="mb-3 rounded-sm border border-amber/30 bg-amber/[0.05] px-3 py-2 text-[12px] text-amber">Stockfish is not connected. You can still play JARVIS’s basic built-in opponent (roughly beginner strength, not Stockfish), or connect your Stockfish in Engine Settings for real strength levels.</div>}
          <div className="space-y-3 text-[12.5px]">
            <div>
              <div className="hud-label mb-1 !text-[9.5px]">Your colour</div>
              <div className="flex gap-1">
                {(['w', 'b', 'random'] as const).map((c) => (
                  <button key={c} onClick={() => setCfg({ ...cfg, color: c })} className={`rounded-sm border px-3 py-1 ${cfg.color === c ? 'border-[rgba(var(--accent-rgb),0.5)] bg-accent-soft text-accent' : 'border-white/10 text-muted'}`}>
                    {c === 'w' ? 'White' : c === 'b' ? 'Black' : 'Random'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="hud-label mb-1 !text-[9.5px]">Opponent strength</div>
              <div className="grid gap-1 sm:grid-cols-2">
                {(strengths ?? []).map((s) => (
                  <button key={s.id} onClick={() => setCfg({ ...cfg, strength: s.id })} title={s.how} className={`rounded-sm border px-2.5 py-1.5 text-left ${cfg.strength === s.id ? 'border-[rgba(var(--accent-rgb),0.5)] bg-accent-soft' : 'border-white/10 hover:border-white/25'}`}>
                    <div className="flex items-center justify-between">
                      <span className={cfg.strength === s.id ? 'text-accent' : 'text-ink'}>{s.label}</span>
                      <span className="data text-[11px] text-faint">{s.id === 'max' ? 'max' : `~${s.elo}`}</span>
                    </div>
                    <div className="text-[10.5px] text-faint">{s.calibrated ? 'Stockfish UCI_Elo (calibrated)' : s.id === 'max' ? 'Unrestricted' : 'Approximate — JARVIS weakening'}</div>
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[10.5px] text-faint">UCI_Elo levels are calibrated by the Stockfish developers at a 120s+1s time control (anchored to CCRL 40/4); JARVIS gives the engine about 0.7 s a move, so these levels may play a little weaker than their number. Below 1320 the levels are JARVIS’s own approximations.</p>
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.takebacks} onChange={(e) => setCfg({ ...cfg, takebacks: e.target.checked })} /> Allow takebacks</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={cfg.hints} onChange={(e) => setCfg({ ...cfg, hints: e.target.checked })} /> Allow hints</label>
            </div>
            <button className="hud-btn primary flex items-center gap-1.5" onClick={start}>
              <Play size={13} /> Start game
            </button>
          </div>
        </Section>
      </div>
    )

  const names = { [on.color]: 'You', [on.color === 'w' ? 'b' : 'w']: by === 'builtin' ? 'Built-in opponent' : `Stockfish · ${on.strength?.label ?? ''}` } as { w: string; b: string }
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(300px,580px)_1fr]">
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Cpu size={13} /> {names[on.color === 'w' ? 'b' : 'w']} {by && <Source kind={by === 'stockfish' ? 'engine' : 'builtin'} />}
          {thinking && <span className="text-faint">thinking…</span>}
        </div>
        <Board fen={game.fen} orientation={on.color} movable={over || thinking || !game.live ? null : on.color} onMove={(m) => (game.play(m.uci), setHint(null))} lastMove={game.last} arrows={hint ? [{ from: hint.from, to: hint.to, tone: 'good' }] : []} label="Game against Stockfish" />
        <div className="text-[12px] text-muted">You ({on.color === 'w' ? 'White' : 'Black'})</div>
      </div>
      <div className="space-y-3">
        <Section title="Game">
          <StatusLine game={game} names={names} />
          {resigned && <div className="text-[12.5px] text-amber">You resigned.</div>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {cfg.takebacks && !over && (
              <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={takeback} disabled={!game.g.moves.length || thinking}>
                <Undo2 size={12} /> Take back
              </button>
            )}
            {cfg.hints && !over && (
              <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={askHint} disabled={!ready || thinking || game.turn !== on.color} title={ready ? 'Stockfish’s suggestion' : 'Hints need Stockfish'}>
                <Lightbulb size={12} /> Hint
              </button>
            )}
            {!over && (
              <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={() => confirm('Resign this game?') && setResigned(true)}>
                <Flag size={12} /> Resign
              </button>
            )}
            {!saved && game.g.moves.length > 0 && (
              <button className="hud-btn flex items-center gap-1 !text-[11px]" onClick={save}>
                <Save size={12} /> Save
              </button>
            )}
            {saved && (
              <button className="hud-btn primary flex items-center gap-1 !text-[11px]" onClick={review}>
                <LineChart size={12} /> Review game
              </button>
            )}
            <button className="hud-btn !text-[11px]" onClick={() => setOn(null)}>New game</button>
          </div>
          {hint && <div className="mt-2 text-[12px] text-[#3ddc84]">Hint (Stockfish): {hint.san}</div>}
          <div className="mt-2 text-[10.5px] text-faint">Takebacks {stats.undos} · hints {stats.hints} — recorded with the game.</div>
        </Section>
        <Section title="Moves">
          <div className="max-h-64">
            <MoveList game={game} />
          </div>
          <div className="mt-2">
            <GameControls game={game} allowUndo={false} />
          </div>
        </Section>
      </div>
    </div>
  )
}

function Guided() {
  const [kinds] = useChess(() => call('chess.practiceKinds'))
  const [eng] = useChess(() => call('chess.engineStatus'))
  const ready = eng && (eng.state === 'ready' || eng.state === 'busy')
  const [kind, setKind] = useState<PracticeKind['id'] | null>(null)
  const [ex, setEx] = useState<PracticeExercise | null>(null)
  const [res, setRes] = useState<PracticeResult | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const game = useGame()
  const load = async (k: PracticeKind['id']) => {
    setKind(k)
    setEx(null)
    setRes(null)
    setText('')
    try {
      const e = await call('chess.practiceNext', k)
      setEx(e)
      game.loadFen(e.fen)
      if (e.setup) setTimeout(() => game.play(e.setup!), 500)
    } catch (err) {
      toast(errText(err), 'error')
    }
  }
  const answer = async (a: { uci?: string; option?: number; text?: string }) => {
    if (!ex || res || busy) return
    setBusy(true)
    try {
      setRes(await call('chess.practiceAnswer', ex.id, a))
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  if (!kind || !ex)
    return (
      <div className="space-y-3">
        <p className="text-[12.5px] text-muted">JARVIS picks a position for the skill you choose — from your own analysed games where possible, otherwise from the verified puzzle bank — at your level. Solutions are checked against the rules engine and Stockfish, never revealed early, and explained after you answer.</p>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {(kinds ?? []).map((k) => (
            <button key={k.id} onClick={() => load(k.id)} disabled={k.needsEngine && !ready} className="rounded-sm border border-white/[0.08] p-3 text-left hover:border-[rgba(var(--accent-rgb),0.45)] disabled:opacity-50" title={k.needsEngine && !ready ? 'Needs Stockfish' : ''}>
              <div className="text-[13.5px] text-ink">{k.label}</div>
              <div className="mt-0.5 text-[12px] text-muted">{k.description}</div>
              {k.needsEngine && !ready && <div className="mt-1 text-[10.5px] text-amber">Needs Stockfish</div>}
            </button>
          ))}
        </div>
        {kind && !ex && <p className="text-[12px] text-faint">Preparing an exercise…</p>}
      </div>
    )
  const moveKind = !ex.options && ex.kind !== 'plan'
  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(300px,540px)_1fr]">
      <Board fen={game.fen} orientation={ex.side} movable={moveKind && !res && !busy ? ex.side : null} onMove={(m) => (game.play(m.uci), answer({ uci: m.uci }))} lastMove={game.last} arrows={res && !res.correct && res.feedback.solution[0] ? [] : []} label="Practice board" />
      <div className="space-y-3">
        <Section title={kinds?.find((k) => k.id === ex.kind)?.label ?? 'Exercise'} right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => setKind(null)}>Change exercise type</button>}>
          <div className="text-[14px] text-ink">{ex.prompt}</div>
          <div className="mt-1 text-[11px] text-faint">{ex.source} · verified: {ex.verified === 'engine' ? 'Stockfish' : ex.verified === 'lichess+rules' ? 'Lichess + rules engine' : 'rules engine'}{ex.rating ? ` · difficulty ${ex.rating}` : ''}</div>
          {ex.options && !res && (
            <div className="mt-3 space-y-1.5">
              {ex.options.map((o, i) => (
                <button key={i} className="block w-full rounded-sm border border-white/10 px-3 py-2 text-left text-[13px] hover:border-[rgba(var(--accent-rgb),0.45)]" onClick={() => answer({ option: i })} disabled={busy}>
                  {o}
                </button>
              ))}
            </div>
          )}
          {ex.kind === 'plan' && !res && (
            <div className="mt-3 space-y-2">
              <textarea className="hud-input h-28 w-full !text-[13px]" placeholder="Describe the plan and why…" value={text} onChange={(e) => setText(e.target.value)} />
              <button className="hud-btn primary" onClick={() => answer({ text })} disabled={busy || text.trim().length < 10}>{busy ? 'Reviewing…' : 'Submit plan'}</button>
            </div>
          )}
          {busy && moveKind && <div className="mt-2 text-[12px] text-faint">Checking…</div>}
        </Section>
        {res && <Feedback fb={res.feedback} solved={res.correct} onNext={() => load(ex.kind)} fen={game.fen} />}
      </div>
    </div>
  )
}
