#!/usr/bin/env node
// Builds Chess Academy's bundled data from the Lichess open databases (both CC0, public domain):
//   - openings: https://github.com/lichess-org/chess-openings  (a.tsv … e.tsv: eco, name, pgn)
//   - puzzles:  https://database.lichess.org/#puzzles          (lichess_db_puzzle.csv, engine-verified by Lichess)
// Usage: node scripts/build-chess-data.mjs <dir with a.tsv…e.tsv> <lichess_db_puzzle.csv (or a prefix of it)>
// Every opening line and puzzle is replayed with chess.js; anything illegal is dropped (and counted).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'

const [openDir, puzzleCsv] = process.argv.slice(2)
if (!openDir || !puzzleCsv) {
  console.error('usage: build-chess-data.mjs <openings dir> <puzzle csv>')
  process.exit(1)
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'shared', 'chess', 'data')
mkdirSync(out, { recursive: true })

// ---------------------------------------------------------------- openings
const openings = []
let badOpenings = 0
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(join(openDir, `${f}.tsv`), 'utf8').trim().split('\n').slice(1)
  for (const l of lines) {
    const [eco, name, pgn] = l.split('\t')
    const c = new Chess()
    try {
      c.loadPgn(pgn)
    } catch {
      badOpenings++
      continue
    }
    openings.push([eco, name, c.history().join(' ')])
  }
}
writeFileSync(join(out, 'openings.json'), JSON.stringify(openings))
console.log(`openings: ${openings.length} (${badOpenings} rejected)`)

// ---------------------------------------------------------------- puzzles
// Themes the Academy trains, in priority order (a puzzle is filed under its first matching theme).
const THEMES = ['doubleCheck', 'skewer', 'intermezzo', 'capturingDefender', 'discoveredAttack', 'deflection', 'attraction', 'backRankMate', 'smotheredMate', 'xRayAttack', 'interference', 'clearance', 'pin', 'fork', 'trappedPiece', 'defensiveMove', 'zugzwang', 'promotion', 'pawnEndgame', 'rookEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame', 'mateIn1', 'mateIn2', 'mateIn3', 'hangingPiece', 'quietMove', 'sacrifice', 'opening']
const BANDS = []
for (let r = 400; r < 2800; r += 200) BANDS.push(r)
const PER = 9
const rows = readFileSync(puzzleCsv, 'utf8').split('\n').slice(1)
const buckets = new Map()
let badPuzzles = 0
for (const row of rows) {
  const p = row.split(',')
  if (p.length < 9) continue
  const [id, fen, moves, rating, rd, pop, plays, themes, url] = p
  const R = +rating
  if (+rd > 90 || +pop < 80 || +plays < 300) continue
  const tags = themes.split(' ')
  const theme = THEMES.find((t) => tags.includes(t))
  if (!theme) continue
  const band = BANDS.findLast((b) => R >= b)
  if (band === undefined) continue
  const key = `${theme}:${band}`
  const list = buckets.get(key) ?? []
  list.push({ id, fen, moves, R, tags, url, score: +pop * Math.log10(+plays) })
  buckets.set(key, list)
}
const chosen = []
for (const [, list] of buckets) {
  list.sort((a, b) => b.score - a.score)
  let n = 0
  for (const x of list) {
    if (n >= PER) break
    // Replay: the first move is the opponent's set-up move, then the solution alternates.
    const c = new Chess(x.fen)
    let ok = true
    for (const u of x.moves.split(' ')) {
      try {
        c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
      } catch {
        ok = false
        break
      }
    }
    if (!ok) {
      badPuzzles++
      continue
    }
    chosen.push([x.id, x.fen, x.moves, x.R, x.tags.join(' '), x.url.replace('https://lichess.org/', '')])
    n++
  }
}
chosen.sort((a, b) => a[3] - b[3])
writeFileSync(join(out, 'puzzles.json'), JSON.stringify(chosen))
console.log(`puzzles: ${chosen.length} from ${rows.length} rows (${badPuzzles} rejected)`)
const counts = {}
for (const c of chosen) {
  const t = THEMES.find((t) => c[4].split(' ').includes(t))
  counts[t] = (counts[t] ?? 0) + 1
}
console.log(counts)
