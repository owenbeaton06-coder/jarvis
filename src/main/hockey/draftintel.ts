// HOCKEY INTELLIGENCE 3.0 — draft history and all-time records from the NHL's own statistics: what each
// pick in each stored draft class became (career NHL totals by pick number), the value of a pick slot
// measured from those outcomes, class reviews (steals and picks who did not establish themselves), and
// all-time regular-season leaders. Recent classes are excluded from success rates: their players have
// not had time to establish careers.
import type Database from 'better-sqlite3'
import { SourceError } from './providers'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const DAY = 86400_000

export const PICK_BUCKETS: { label: string; from: number; to: number }[] = [
  { label: '1st overall', from: 1, to: 1 },
  { label: '2–5', from: 2, to: 5 },
  { label: '6–10', from: 6, to: 10 },
  { label: '11–20', from: 11, to: 20 },
  { label: '21–32', from: 21, to: 32 },
  { label: '2nd round', from: 33, to: 64 },
  { label: '3rd round', from: 65, to: 96 },
  { label: '4th round', from: 97, to: 128 },
  { label: '5th–7th rounds', from: 129, to: 224 }
]

export const LEADER_METRICS: { id: string; kind: 'skater' | 'goalie'; property: string; label: string }[] = [
  { id: 'points', kind: 'skater', property: 'points', label: 'Points' },
  { id: 'goals', kind: 'skater', property: 'goals', label: 'Goals' },
  { id: 'assists', kind: 'skater', property: 'assists', label: 'Assists' },
  { id: 'games', kind: 'skater', property: 'gamesPlayed', label: 'Games played' },
  { id: 'wins', kind: 'goalie', property: 'wins', label: 'Goalie wins' },
  { id: 'shutouts', kind: 'goalie', property: 'shutouts', label: 'Shutouts' }
]

export class HockeyDraftIntel {
  constructor(private d: { db: Database.Database; base: HockeyService }) {}
  private get db() {
    return this.d.db
  }

  /** Load career outcomes for stored draft classes (a few classes per call, oldest data refreshed monthly). */
  async syncOutcomes(budget = 3): Promise<string> {
    const years = (this.db.prepare('SELECT DISTINCT year FROM hk_draft_picks ORDER BY year DESC').all() as { year: number }[]).map((r) => r.year)
    const fresh = new Map((this.db.prepare('SELECT year, max(retrieved_at) AS at FROM hk_draft_outcomes GROUP BY year').all() as { year: number; at: string }[]).map((r) => [r.year, r.at]))
    const now = this.d.base.now().getTime()
    // Mature classes first (they are the ones slot success rates use), most recent of those first.
    const mature = this.d.base.now().getUTCFullYear() - 6
    const due = years
      .filter((y) => !fresh.has(y) || now - Date.parse(fresh.get(y)!) > 30 * DAY)
      .sort((a, b) => Number(a > mature) - Number(b > mature) || b - a)
      .slice(0, budget)
    const up = this.db.prepare(
      'INSERT INTO hk_draft_outcomes (year, overall, player_id, name, position, gp, g, a, pts, wins, save_pct, hof, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(year, overall) DO UPDATE SET gp = excluded.gp, g = excluded.g, a = excluded.a, pts = excluded.pts, wins = excluded.wins, save_pct = excluded.save_pct, hof = excluded.hof, retrieved_at = excluded.retrieved_at'
    )
    let ok = 0
    for (const y of due) {
      try {
        const r = await this.d.base.nhl.draftClassOutcomes(y)
        this.db.transaction(() => {
          for (const x of r.rows) {
            if (!x.draftOverall) continue
            const goalie = x.kind === 'goalie'
            up.run(
              y,
              num(x.draftOverall),
              num(x.playerId),
              String(x.skaterFullName ?? x.goalieFullName ?? ''),
              goalie ? 'G' : String(x.positionCode ?? ''),
              num(x.gamesPlayed),
              goalie ? null : num(x.goals),
              goalie ? null : num(x.assists),
              goalie ? null : num(x.points),
              goalie ? num(x.wins) : null,
              goalie && x.savePct !== undefined ? num(x.savePct) : null,
              x.isInHallOfFameYn === 'Y' ? 1 : 0,
              'nhl stats',
              r.retrievedAt
            )
          }
        })()
        ok++
      } catch (e) {
        if (e instanceof SourceError && e.outage) break
      }
    }
    return `draft outcomes (${ok} of ${due.length} classes refreshed)`
  }

  /** Older draft classes (back to 2000), a few per run, so slot success rates rest on more history. */
  async backfillPicks(budget = 3, from = 2000): Promise<string> {
    const have = new Set((this.db.prepare('SELECT DISTINCT year FROM hk_draft_picks').all() as { year: number }[]).map((r) => r.year))
    const missing: number[] = []
    for (let y = this.d.base.now().getUTCFullYear() - 1; y >= from; y--) if (!have.has(y)) missing.push(y)
    const up = this.db.prepare(
      'INSERT OR IGNORE INTO hk_draft_picks (year, overall, round, team, name, position, country, height_in, weight_lb, amateur_club, amateur_league, player_id, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    let n = 0
    for (const y of missing.slice(0, budget)) {
      try {
        const p = await this.d.base.nhl.draftPicks(y)
        this.db.transaction(() => p.rows.forEach((x) => (up.run(y, x.overall, x.round, x.team, x.name, x.position, x.country, x.heightIn, x.weightLb, x.club, x.league, x.playerId, 'nhl', p.retrievedAt), n++)))()
      } catch (e) {
        if (e instanceof SourceError && e.outage) break
      }
    }
    return `draft history (${n} picks from ${Math.min(budget, missing.length)} older class(es); ${Math.max(0, missing.length - budget)} to go)`
  }
  /** Success by pick slot across mature classes (at least `minAge` years old). */
  history(o: { minAge?: number } = {}) {
    const maxYear = this.d.base.now().getUTCFullYear() - (o.minAge ?? 6)
    const picks = this.db
      .prepare(
        'SELECT d.year, d.overall, d.round, d.name, d.position, coalesce(o.gp, 0) AS gp, o.pts, o.player_id FROM hk_draft_picks d LEFT JOIN hk_draft_outcomes o ON o.year = d.year AND o.overall = d.overall WHERE d.year <= ? AND d.year IN (SELECT DISTINCT year FROM hk_draft_outcomes)'
      )
      .all(maxYear) as Row[]
    const classes = [...new Set(picks.map((p) => Number(p.year)))].sort()
    const buckets = PICK_BUCKETS.map((b) => {
      const xs = picks.filter((p) => num(p.overall) >= b.from && num(p.overall) <= b.to)
      const gp = xs.map((p) => num(p.gp)).sort((a, z) => a - z)
      return {
        ...b,
        picks: xs.length,
        played: xs.length ? xs.filter((p) => num(p.gp) > 0).length / xs.length : null,
        established: xs.length ? xs.filter((p) => num(p.gp) >= 200).length / xs.length : null,
        regular: xs.length ? xs.filter((p) => num(p.gp) >= 82).length / xs.length : null,
        medianGp: gp.length ? gp[Math.floor(gp.length / 2)] : null
      }
    })
    return {
      classes,
      buckets,
      note: `NHL career games by draft slot for the ${classes.length} stored classes drafted ${o.minAge ?? 6}+ years ago (${classes[0] ?? '—'}–${classes[classes.length - 1] ?? '—'}). Established = 200+ NHL games; regular = 82+. Careers still in progress make recent classes look worse; these are base rates for a slot, not a verdict on any player.`
    }
  }
  /** A slot's historical value: the chance its pick plays 82 / 200 NHL games (for trades and simulations). */
  pickValue(overall: number) {
    const h = this.history()
    const b = h.buckets.find((x) => overall >= x.from && overall <= x.to)
    return b ? { overall, bucket: b.label, regular: b.regular, established: b.established, medianGp: b.medianGp, picks: b.picks } : null
  }
  /** One class: every pick with what he became, steals (late picks with long careers) and early picks who did not establish themselves. */
  classReview(year: number) {
    const rows = this.db
      .prepare(
        'SELECT d.overall, d.round, d.team, d.name, d.position, d.amateur_league AS league, o.player_id, coalesce(o.gp, 0) AS gp, o.pts, o.wins, o.hof FROM hk_draft_picks d LEFT JOIN hk_draft_outcomes o ON o.year = d.year AND o.overall = d.overall WHERE d.year = ? ORDER BY d.overall'
      )
      .all(year) as Row[]
    const age = this.d.base.now().getUTCFullYear() - year
    const ranked = [...rows].sort((a, b) => num(b.gp) - num(a.gp))
    return {
      year,
      mature: age >= 6,
      picks: rows,
      steals: rows
        .filter((r) => num(r.overall) > 32 && num(r.gp) >= 200)
        .sort((a, b) => num(b.gp) - num(a.gp))
        .slice(0, 10),
      notEstablished: age >= 6 ? rows.filter((r) => num(r.overall) <= 10 && num(r.gp) < 82) : [],
      byGames: ranked.slice(0, 10),
      note: age >= 6 ? 'Outcomes are NHL regular-season career totals so far.' : `Drafted ${age} year(s) ago: most of this class has not had time to reach the NHL, so it is not judged yet.`
    }
  }

  // ---------------------------------------------------------------- all-time leaders
  async syncLeaders(): Promise<string> {
    const up = this.db.prepare(
      'INSERT INTO hk_history_leaders (metric, rank, player_id, name, position, value, gp, data, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(metric, rank) DO UPDATE SET player_id = excluded.player_id, name = excluded.name, position = excluded.position, value = excluded.value, gp = excluded.gp, data = excluded.data, retrieved_at = excluded.retrieved_at'
    )
    let n = 0
    for (const m of LEADER_METRICS) {
      try {
        const r = await this.d.base.nhl.allTimeLeaders(m.kind, m.property, 50)
        this.db.transaction(() =>
          r.rows.forEach((x, i) => {
            up.run(
              m.id,
              i + 1,
              num(x.playerId),
              String(x.skaterFullName ?? x.goalieFullName ?? ''),
              String(x.positionCode ?? (m.kind === 'goalie' ? 'G' : '')),
              num(x[m.property]),
              num(x.gamesPlayed),
              JSON.stringify({ goals: x.goals, assists: x.assists, points: x.points, ppg: x.pointsPerGame, wins: x.wins, savePct: x.savePct, gaa: x.goalsAgainstAverage }),
              'nhl stats',
              r.retrievedAt
            )
            n++
          })
        )()
      } catch (e) {
        if (e instanceof SourceError && e.outage) break
      }
    }
    return `all-time leaders (${n} rows)`
  }
  leaders(metric: string) {
    const m = LEADER_METRICS.find((x) => x.id === metric) ?? LEADER_METRICS[0]
    const rows = this.db.prepare('SELECT * FROM hk_history_leaders WHERE metric = ? ORDER BY rank').all(m.id) as Row[]
    return {
      metric: m,
      metrics: LEADER_METRICS,
      rows: rows.map((r): Row => ({ ...r, data: JSON.parse(String(r.data)) })),
      retrievedAt: (rows[0]?.retrieved_at as string) ?? null,
      note: 'NHL regular-season career totals since 1917–18 (official NHL statistics). Raw totals favour high-scoring eras and long careers; compare players with era adjustment in Players → Compare.'
    }
  }
}
