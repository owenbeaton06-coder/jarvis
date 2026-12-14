// FRONT-OFFICE INTELLIGENCE (hypothetical simulations, labelled as such) built on measured inputs:
//   Franchise planner: a five-year view of a team's NHL skaters projected along the empirical aging curve,
//     its prospect pipeline translated to the NHL, and its own draft picks valued by historical outcomes
//     for their likely slots. Three strategies (contend, balance, rebuild) show which players each relies on.
//   Cap sheet: only contracts the user has entered with a source (no licensed contract feed is connected),
//     against a salary-cap figure the user can edit.
//   Team predictions: final standings points projected from the current pace with regression to the
//     league average, recorded once a month per team in the permanent prediction record.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyDraftIntel } from './draftintel'
import type { HockeyIntel } from './intel'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
/** League-average points percentage (NHL with overtime loser points sits a little above .500). */
export const LEAGUE_PTS_PCT = 0.555

/** Projected final points: current pace regressed toward the league average by `k` games of prior (pure; tested). */
export function projectPoints(pts: number, gp: number, games = 82, k = 20): { expected: number; low: number; high: number; remaining: number } {
  const remaining = Math.max(0, games - gp)
  const pace = gp ? pts / (2 * gp) : LEAGUE_PTS_PCT
  const est = (pace * gp + LEAGUE_PTS_PCT * k) / (gp + k)
  const expected = pts + 2 * est * remaining
  // Per-game points have a standard deviation near 0.9; an 80% band is ±1.28 sd over the remaining games.
  const sd = 0.9 * Math.sqrt(remaining)
  return { expected, low: expected - 1.28 * sd, high: expected + 1.28 * sd, remaining }
}

export class HockeyFrontOffice {
  constructor(private d: { db: Database.Database; base: HockeyService; intel: HockeyIntel; draft: HockeyDraftIntel }) {}
  private get db() {
    return this.d.db
  }

  /** A five-year hypothetical plan for an NHL team. */
  franchise(team: string, years = 5) {
    const season = this.d.base.season()
    const curve = this.d.intel.agingCurve().curve
    const year0 = Math.floor(season / 10000)
    const roster = this.db
      .prepare(
        "SELECT p.id, p.full_name AS name, p.position, p.birth_date, s.gp, s.pts FROM hk_players p LEFT JOIN hk_player_seasons s ON s.player_id = p.id AND s.season = ? AND s.league = 'NHL' AND s.seq = -1 WHERE p.team = ? AND p.position != 'G'"
      )
      .all(season, team) as Row[]
    const age = (b: unknown, y: number) => (b ? y - Number(String(b).slice(0, 4)) : null)
    const players = roster.map((r) => {
      const a = age(r.birth_date, year0)
      const ppg = num(r.gp) >= 10 ? num(r.pts) / num(r.gp) : null
      const proj = Array.from({ length: years }, (_, i) => (ppg !== null && a !== null ? Math.max(0, ppg + this.d.intel.ageDelta(a, a + i, curve)) * 82 : null))
      return { id: Number(r.id), name: String(r.name), position: String(r.position), age: a, ppg, projected82: proj }
    })
    const prospects = (this.db.prepare('SELECT id, full_name AS name, position, birth_date FROM hk_players WHERE is_prospect_of = ?').all(team) as Row[])
      .map((r) => {
        const t = this.d.intel.translate(Number(r.id))
        return {
          id: Number(r.id),
          name: String(r.name),
          position: String(r.position),
          age: age(r.birth_date, year0),
          translation: t?.empirical ? { low: t.empirical.low, mid: t.empirical.mid, high: t.empirical.high, confidence: t.confidence, from: `${t.from.league} ${seasonLabel(t.from.season)}` } : null
        }
      })
      .sort((a, b) => (b.translation?.mid ?? -1) - (a.translation?.mid ?? -1))
    // Own picks for the next three drafts, valued at the slot their current standing implies.
    const st = this.d.base.standings().rows as Row[]
    const rank = st.findIndex((r) => r.team === team) + 1
    const slot = rank ? st.length - rank + 1 : 16
    const picks = [1, 2, 3].map((i) => ({ year: year0 + i, round: 1, likelySlot: slot, value: this.d.draft.pickValue(slot) }))
    const totals = Array.from({ length: years }, (_, i) => players.reduce((s, p) => s + (p.projected82[i] ?? 0), 0))
    const core = (from: number, to: number) => players.filter((p) => p.age !== null && p.age >= from && p.age <= to && (p.ppg ?? 0) >= 0.5).map((p) => p.name)
    const strategies = [
      { id: 'contend', title: 'Contend now', relies: core(27, 40), detail: 'Builds around the productive veterans while their projected output holds; prospects and picks are the currency for additions.' },
      {
        id: 'balance',
        title: 'Balanced',
        relies: [...core(22, 30), ...prospects.filter((p) => (p.translation?.mid ?? 0) >= 30).map((p) => p.name)],
        detail: 'Keeps the prime-age core and graduates prospects whose translation suggests NHL-level production.'
      },
      { id: 'rebuild', title: 'Rebuild', relies: [...core(18, 25), ...prospects.slice(0, 5).map((p) => p.name)], detail: 'Centres the plan on players under 25 and the pipeline; veterans become trade assets.' }
    ]
    return {
      team,
      years: Array.from({ length: years }, (_, i) => seasonLabel((year0 + i) * 10000 + year0 + i + 1)),
      players: players.sort((a, b) => (b.ppg ?? 0) - (a.ppg ?? 0)),
      prospects,
      picks,
      totals,
      strategies,
      label: 'HYPOTHETICAL — a simulation, not a forecast.',
      method:
        'Skaters with 10+ games this season are projected along the empirical aging curve measured from NHL careers in the database (average year-to-year change by age; survivor bias flattens late decline). Prospects use the league-translation engine (next-season NHL equivalent, middle half of past jumps). Picks are the team’s own first-rounders valued by how players from that slot have turned out — pick trades are not tracked by any connected source, so ownership is assumed. Contracts, injuries and roster moves are not modelled.'
    }
  }

  // ---------------------------------------------------------------- cap sheet (user-entered contracts only)
  capSettings(): { cap: number; source: string } {
    return J(this.d.base.kv('capSettings'), { cap: 104, source: 'NHL-announced upper limit for 2026–27 ($104.0M); edit if it changes' })
  }
  setCap(cap: number, source: string): void {
    this.d.base.setKv('capSettings', JSON.stringify({ cap, source }))
  }
  capSheet(team: string) {
    const rows = this.db
      .prepare(
        'SELECT p.id, p.full_name AS name, p.position, c.cap_hit, c.years, c.expires, c.status, c.source FROM hk_players p LEFT JOIN hk_contracts c ON c.id = (SELECT max(id) FROM hk_contracts WHERE player_id = p.id) WHERE p.team = ? ORDER BY c.cap_hit DESC'
      )
      .all(team) as Row[]
    const known = rows.filter((r) => r.cap_hit !== null)
    const used = known.reduce((s, r) => s + num(r.cap_hit), 0)
    const s = this.capSettings()
    return {
      team,
      cap: s.cap,
      capSource: s.source,
      rows,
      known: known.length,
      unknown: rows.length - known.length,
      used,
      space: known.length === rows.length ? s.cap - used : null,
      note:
        known.length === rows.length
          ? 'All contracts entered.'
          : `${rows.length - known.length} of ${rows.length} contracts are not recorded, so cap space cannot be computed. No licensed contract source (e.g. PuckPedia) is connected; enter contracts with their source on player profiles.`
    }
  }

  // ---------------------------------------------------------------- team predictions
  /** Record this month's standings projection for every team (once per team per month). */
  recordTeamPredictions(): number {
    const season = this.d.base.season()
    const month = this.d.base.iso().slice(0, 7)
    const st = this.d.base.standings().rows as Row[]
    const ins = this.db.prepare(
      "INSERT INTO hk_team_predictions (team, season, made_at, by, model_version, statement, low, high, expected, confidence, evidence, horizon) VALUES (?, ?, ?, 'model:standings', 'standings-v1', ?, ?, ?, ?, 0.8, ?, ?)"
    )
    let n = 0
    this.db.transaction(() => {
      for (const r of st) {
        const gp = num(r.gp)
        if (gp < 5 || gp >= 82) continue
        if (this.db.prepare('SELECT 1 FROM hk_team_predictions WHERE team = ? AND season = ? AND substr(made_at, 1, 7) = ?').get(r.team, season, month)) continue
        const p = projectPoints(num(r.pts), gp)
        ins.run(
          r.team,
          season,
          this.d.base.iso(),
          `${r.team} finishes ${seasonLabel(season)} with ${Math.round(p.low)}–${Math.round(p.high)} points (expected ${Math.round(p.expected)})`,
          p.low,
          p.high,
          p.expected,
          JSON.stringify([`${r.pts} points in ${gp} games on ${String(r.raw && (r.raw as Row).date ? (r.raw as Row).date : '').slice(0, 10)}`, 'pace regressed toward the league average by 20 games']),
          `${String(season).slice(4, 8)}-07-01T00:00:00.000Z`
        )
        n++
      }
    })()
    return n
  }
  /** Resolve team predictions after the season, from the final team totals. */
  resolveTeams(): number {
    const due = this.db.prepare('SELECT p.* FROM hk_team_predictions p LEFT JOIN hk_team_prediction_outcomes o ON o.prediction_id = p.id WHERE o.prediction_id IS NULL AND p.horizon <= ?').all(this.d.base.iso()) as Row[]
    let n = 0
    for (const p of due) {
      const t = this.db.prepare('SELECT pts, gp FROM hk_team_seasons WHERE team = ? AND season = ?').get(p.team, p.season) as { pts: number; gp: number } | undefined
      if (!t || num(t.gp) < 82) continue
      const hit = num(t.pts) >= num(p.low) && num(t.pts) <= num(p.high)
      this.db
        .prepare('INSERT INTO hk_team_prediction_outcomes (prediction_id, resolved_at, actual, hit, abs_error, brier) VALUES (?, ?, ?, ?, ?, ?)')
        .run(p.id, this.d.base.iso(), num(t.pts), hit ? 1 : 0, Math.abs(num(t.pts) - num(p.expected)), (num(p.confidence) - (hit ? 1 : 0)) ** 2)
      n++
    }
    return n
  }
  teamPredictions(team?: string) {
    const rows = this.db
      .prepare(
        `SELECT p.*, o.actual, o.hit, o.abs_error, o.brier FROM hk_team_predictions p LEFT JOIN hk_team_prediction_outcomes o ON o.prediction_id = p.id ${team ? 'WHERE p.team = ?' : ''} ORDER BY p.id DESC LIMIT 300`
      )
      .all(...(team ? [team] : [])) as Row[]
    const done = rows.filter((r) => r.hit !== null && r.hit !== undefined)
    return {
      rows,
      verified: done.length,
      accuracy: done.length ? done.filter((r) => r.hit === 1).length / done.length : null,
      meanAbsError: done.length ? done.reduce((s, r) => s + num(r.abs_error), 0) / done.length : null,
      note: 'Projected final points (80% band) recorded once a month per team; resolved after the season. Model: standings-v1 (pace regressed toward the league average).'
    }
  }
}
