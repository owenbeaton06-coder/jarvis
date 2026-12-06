// A scripted fake UCI engine for testing the Stockfish service without Stockfish: a real child
// process speaking UCI over stdin/stdout, with legal moves from chess.js. Modes simulate failures.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export type FakeMode = 'ok' | 'crash-on-go' | 'silent' | 'garbage' | 'hang-on-go' | 'die-at-start'

export function fakeEngine(mode: FakeMode = 'ok'): string {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-fake-uci-'))
  const chessJs = resolve('node_modules/chess.js/dist/esm/chess.js')
  const file = join(dir, `stockfish-fake-${mode}`)
  // Padded so the file passes the "size of a chess engine" check (≥ 1 KB).
  const src = `#!${process.execPath}
import { Chess } from ${JSON.stringify(chessJs)}
const mode = ${JSON.stringify(mode)}
if (mode === 'die-at-start') process.exit(3)
let fen = new Chess().fen()
const opts = {}
const out = (s) => process.stdout.write(s + '\\n')
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); handle(line) }
})
const VAL = { p: 100, n: 300, b: 310, r: 500, q: 900, k: 0 }
function handle(line) {
  if (mode === 'silent') return
  if (mode === 'garbage') { out('hello there, I am not a chess engine'); return }
  if (line === 'uci') {
    out('id name FakeFish 1.0'); out('id author JARVIS tests')
    out('option name Threads type spin default 1 min 1 max 1024')
    out('option name Hash type spin default 16 min 1 max 33554432')
    out('option name MultiPV type spin default 1 min 1 max 256')
    out('option name Skill Level type spin default 20 min 0 max 20')
    out('option name UCI_LimitStrength type check default false')
    out('option name UCI_Elo type spin default 1320 min 1320 max 3190')
    out('option name EvalFile type string default nn.nnue')
    out('uciok')
  } else if (line === 'isready') out('readyok')
  else if (line.startsWith('setoption name ')) { const m = line.match(/^setoption name (.+) value (.+)$/); if (m) opts[m[1]] = m[2]; process.stderr.write('SET ' + line + '\\n') }
  else if (line.startsWith('position fen ')) {
    const rest = line.slice(13); const [f, mv] = rest.split(' moves ')
    const c = new Chess(f.trim()); for (const u of (mv ? mv.trim().split(' ') : [])) c.move({ from: u.slice(0,2), to: u.slice(2,4), promotion: u[4] })
    fen = c.fen()
  } else if (line.startsWith('go')) {
    if (mode === 'crash-on-go') process.exit(11)
    if (mode === 'hang-on-go') return
    const c = new Chess(fen)
    const ms = c.moves({ verbose: true })
    // Deterministic "search": prefer mates, then the biggest capture, then the first move.
    const scored = ms.map((m) => { c.move(m); const mate = c.isCheckmate(); c.undo(); return { m, s: mate ? 100000 : (m.captured ? VAL[m.captured] : 0) } }).sort((a, b) => b.s - a.s)
    const n = Math.min(Number(opts.MultiPV || 1), scored.length)
    for (let k = 0; k < n; k++) {
      const x = scored[k]; c.move(x.m); const reply = c.moves({ verbose: true })[0]; c.undo()
      const score = x.s >= 100000 ? 'mate 1' : 'cp ' + (x.s - k * 10)
      out('info depth 1 seldepth 1 multipv ' + (k + 1) + ' score ' + score + ' nodes 10 pv ' + x.m.from + x.m.to + (x.m.promotion || ''))
      out('info depth 8 seldepth 9 multipv ' + (k + 1) + ' score ' + score + ' nodes 1000 nps 1000 pv ' + x.m.from + x.m.to + (x.m.promotion || '') + (reply && x.s < 100000 ? ' ' + reply.from + reply.to + (reply.promotion || '') : ''))
    }
    if (!scored.length) { out('info depth 0 score ' + (c.inCheck() ? 'mate 0' : 'cp 0')); out('bestmove (none)'); return }
    const best = scored[0].m
    out('bestmove ' + best.from + best.to + (best.promotion || ''))
  } else if (line === 'stop') {}
  else if (line === 'quit') process.exit(0)
}
${'// padding '.repeat(120)}
`
  writeFileSync(file, src)
  chmodSync(file, 0o755)
  return file
}
