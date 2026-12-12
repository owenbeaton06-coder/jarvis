// LIVE: the user's real Stockfish. Runs only when the executable can actually start on this Mac
// (set STOCKFISH_PATH, or it is looked for in ~/Downloads). Skipped — with the reason printed — when
// it is missing or macOS blocks it, so the suite never pretends Stockfish works.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { StockfishService, STRENGTHS } from '../../src/main/chess/stockfish'
import { LESSONS } from '../../src/shared/chess/curriculum'
import { allPuzzles } from '../../src/main/chess/bank'
import { Chess, replay, START_FEN, validateLine } from '../../src/shared/chess/rules'
import { expected } from '../../src/shared/chess/evaluation'
import type { EngineSettings } from '../../src/shared/chess/types'

function findStockfish(): string | null {
  if (process.env.STOCKFISH_PATH) return process.env.STOCKFISH_PATH
  const dir = join(homedir(), 'Downloads', 'stockfish')
  if (!existsSync(dir)) return null
  const f = readdirSync(dir).find((x) => /^stockfish/i.test(x) && !/\.(md|txt|tar)$/.test(x))
  return f ? join(dir, f) : null
}
const PATH = findStockfish()
const probe = PATH ? spawnSync(PATH, [], { input: 'uci\nquit\n', timeout: 8000, encoding: 'utf8' }) : null
const RUNNABLE = !!probe && /uciok/.test(probe.stdout ?? '')
if (!RUNNABLE) console.warn(`[live] Stockfish tests skipped: ${!PATH ? 'no executable found' : probe?.signal === 'SIGKILL' ? `macOS stopped ${PATH} (Gatekeeper/quarantine)` : `${PATH} did not answer "uciok"`}`)

describe.skipIf(!RUNNABLE)('LIVE Stockfish', () => {
  // One thread: a fixed-depth search is then deterministic, so the result never depends on how busy the Mac is.
  let s: EngineSettings = { path: null, threads: 1, hashMb: 64, depth: 14, movetimeMs: 500, multiPv: 3, autoConnect: false }
  const sf = new StockfishService({ settings: () => s, save: (x) => void (s = x), homeDir: tmpdir(), spotlight: false })

  it('connects with the UCI handshake and reports its identity and options', async () => {
    const st = await sf.connect(PATH!)
    expect(st.state).toBe('ready')
    expect(st.name).toMatch(/^Stockfish/)
    const elo = st.options.find((o) => o.name === 'UCI_Elo')!
    expect(elo.min).toBe(1320)
    console.info(`[live] ${st.name} at ${PATH}`)
  })

  it('analyses: best move, principal variations, evaluations and mates', async () => {
    const a = await sf.analyse(START_FEN, { depth: 14, multipv: 3 })
    expect(a.lines).toHaveLength(3)
    expect(new Chess().moves()).toContain(a.bestSan)
    expect(Math.abs(a.lines[0].score.cp ?? 999)).toBeLessThan(100)
    expect(validateLine(START_FEN, a.lines[0].san).valid).toBe(true)
    const m = await sf.analyse('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', { depth: 10, multipv: 1 })
    expect(m.lines[0].score).toEqual({ mate: 1 })
    expect(m.bestSan).toBe('Rd8#')
  })

  it('plays legal moves at every strength', async () => {
    const fen = replay(['e4', 'e5', 'Nf3']).fen()
    for (const st of STRENGTHS) {
      const r = await sf.playMove(fen, st.id)
      expect(new Chess(fen).moves(), st.id).toContain(r.san)
    }
  }, 60_000)

  it('agrees with every authored best-move exercise and opening question', async () => {
    for (const l of LESSONS)
      for (const st of l.steps) {
        if (st.kind !== 'exercise' || !st.answer.moves) continue
        const fen = st.fen ?? replay(st.setup ?? []).fen()
        const a = await sf.analyse(fen, { depth: 16, multipv: 4 })
        const ok = st.answer.moves.includes(a.bestSan!) || a.lines.some((ln) => st.answer.moves!.includes(ln.san[0]) && expected(a.lines[0].score) - expected(ln.score) < 0.03)
        expect(ok, `${l.id}: Stockfish prefers ${a.bestSan} (depth ${a.depth}, lines ${a.lines.map((x) => x.san[0]).join(' ')}, fen ${fen})`).toBe(true)
      }
    const q = LESSONS.find((l) => l.id === 'open-principles')!.steps.find((x) => x.kind === 'quiz')!
    if (q.kind === 'quiz') {
      const a = await sf.analyse(replay(q.setup!).fen(), { depth: 16, multipv: 4 })
      const right = a.lines.find((ln) => ln.san[0] === q.options[q.answer])
      expect(right, 'Bc4 among the top moves').toBeTruthy()
    }
  }, 120_000)

  it('confirms a sample of bundled puzzles', async () => {
    const sample = allPuzzles().filter((_, i) => i % 90 === 0).slice(0, 30)
    let agree = 0
    for (const p of sample) {
      const c = new Chess(p.fen)
      c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] })
      const a = await sf.analyse(c.fen(), { depth: 16, multipv: 2 })
      if (a.bestmove === p.moves[1] || (a.lines[0].score.mate ?? 0) > 0) agree++
    }
    expect(agree / sample.length).toBeGreaterThan(0.85)
  }, 180_000)

  it('shuts down cleanly', async () => {
    await sf.shutdown()
    expect(sf.status().state).toBe('disconnected')
  })
})
