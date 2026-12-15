// SCOUTING PREDICTION TRACKER — every projection JARVIS makes about a player is recorded once and never
// rewritten (the database refuses updates and deletes). When the target season is over, the actual result
// is looked up and an outcome is appended beside the prediction: hit or miss, absolute error and a Brier
// score for the stated confidence. Accuracy and calibration are reported overall and by forecaster (each
// scout, the lead scout, the baseline model), by league and by player type, so JARVIS's hockey judgement
// is measured rather than assumed. A result that cannot be verified from the data is recorded as such.
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyGlobal } from './global'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const DAY = 86400_000
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}

/** Roles a prediction may name: only roles the data can later verify. */
export const ROLES = {
  'nhl-games': 'Plays in the NHL (1+ regular-season games)',
  'nhl-regular': 'NHL regular (41+ regular-season games)',
  'top-six-f': 'Top-six forward by ice time on his NHL team (41+ games)',
  'top-four-d': 'Top-four defenceman by ice time on his NHL team (41+ games)',
  'no-nhl': 'Does not play in the NHL that season'
} as const
export type Role = keyof typeof ROLES

export interface NewPrediction {
  playerId: number
  by: string
  modelVersion?: string
  runId?: number | null
  kind: 'season_ppg' | 'role'
  statement: string
  targetSeason: number
  targetLeague?: string | null
  low?: number | null
  high?: number | null
  expected?: number | null
  role?: Role | null
  evidence: string[]
  confidence: number
}

/** Brier score for a binary outcome with stated probability p. */
export const brier = (p: number, hit: boolean) => (p - (hit ? 1 : 0)) ** 2

/** Calibration table: predictions grouped by stated confidence, with the observed hit rate in each band. */
export function calibration(rows: { confidence: number; hit: number }[]) {
  const bands = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
  return bands.map((hi, i) => {
    const lo = i === 0 ? 0 : bands[i - 1]
    const inBand = rows.filter((r) => r.hit >= 0 && r.confidence > lo && r.confidence <= hi)
    return {
      band: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`,
      n: inBand.length,
      stated: inBand.length ? inBand.reduce((a, r) => a + r.confidence, 0) / inBand.length : null,
      observed: inBand.length ? inBand.filter((r) => r.hit === 1).length / inBand.length : null
    }
  })
}

export class HockeyPredictions {
  constructor(private d: { db: Database.Database; base: HockeyService; global: HockeyGlobal }) {}
  private get db() {
    return this.d.db
  }

  /** Record a prediction (append-only). The horizon is the end of the target season (July 1). */
  record(p: NewPrediction): number {
    if (!(p.confidence > 0 && p.confidence < 1)) throw new Error('Confidence must be a probability between 0 and 1.')
    if (p.kind === 'season_ppg' && (p.low === null || p.low === undefined || p.high === null || p.high === undefined || p.low > p.high)) throw new Error('A points prediction needs a range.')
    if (p.kind === 'role' && (!p.role || !(p.role in ROLES))) throw new Error('Unknown role.')
    const pl = this.db.prepare('SELECT full_name, position, is_prospect_of, team FROM hk_players WHERE id = ?').get(p.playerId) as Row | undefined
    if (!pl) throw new Error(`No player ${p.playerId}.`)
    const latest = this.db.prepare('SELECT league FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 ORDER BY season DESC, gp DESC LIMIT 1').get(p.playerId) as { league: string } | undefined
    const pos = String(pl.position ?? '')
    const type = `${pos === 'G' ? 'G' : pos === 'D' ? 'D' : 'F'}-${pl.team ? 'pro' : pl.is_prospect_of ? 'prospect' : 'other'}`
    const horizon = `${String(p.targetSeason).slice(4, 8)}-07-01T00:00:00.000Z`
    return Number(
      this.db
        .prepare(
          'INSERT INTO hk_predictions (player_id, player_name, made_at, by, run_id, kind, statement, metric, target_season, target_league, low, high, expected, role, evidence, confidence, horizon, league_at, player_type, model_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          p.playerId,
          String(pl.full_name),
          this.d.base.iso(),
          p.by,
          p.runId ?? null,
          p.kind,
          p.statement,
          p.kind === 'season_ppg' ? 'points per game' : 'role',
          p.targetSeason,
          p.targetLeague ?? null,
          p.low ?? null,
          p.high ?? null,
          p.expected ?? null,
          p.role ?? null,
          JSON.stringify(p.evidence),
          p.confidence,
          horizon,
          p.targetLeague ?? (pl.team ? 'NHL' : (latest?.league ?? null)),
          type,
          p.modelVersion ?? null
        ).lastInsertRowid
    )
  }

  /** The actual result for a prediction, or null when the data cannot answer it (yet). */
  private actual(p: Row): { value: number | null; hit: boolean; text: string; source: string } | null {
    const id = Number(p.player_id)
    const season = Number(p.target_season)
    if (p.kind === 'season_ppg') {
      const league = String(p.target_league ?? '')
      const ids = (() => {
        const lid = this.d.global.idOf(league)
        return lid ? [lid, ...this.d.global.leagueRow(lid).aliases] : [league]
      })()
      const r = this.db
        .prepare(`SELECT sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND season = ? AND game_type = 2 AND seq >= 0 AND league IN (${ids.map(() => '?').join(',')})`)
        .get(id, season, ...ids) as { gp: number | null; pts: number | null }
      let gp = r.gp ?? 0
      let pts = r.pts ?? 0
      let source = 'NHL player record'
      if (!gp) {
        const x = this.db
          .prepare(
            `SELECT sum(s.gp) AS gp, sum(s.pts) AS pts FROM hk_league_players lp JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id WHERE lp.player_id = ? AND s.season = ? AND lp.league IN (${ids.map(() => '?').join(',')})`
          )
          .get(id, season, ...ids) as { gp: number | null; pts: number | null }
        gp = x.gp ?? 0
        pts = x.pts ?? 0
        source = 'league feed'
      }
      if (gp < 10) return null // too few games in that league to judge (or the player went elsewhere)
      const v = pts / gp
      return { value: v, hit: v >= Number(p.low) && v <= Number(p.high), text: `${pts} points in ${gp} games (${v.toFixed(2)} per game) in ${league} ${seasonLabel(season)}`, source }
    }
    const nhl = this.db
      .prepare("SELECT sum(gp) AS gp, max(toi_per_game) AS toi, max(team) AS team FROM hk_player_seasons WHERE player_id = ? AND season = ? AND league = 'NHL' AND game_type = 2 AND seq >= 0")
      .get(id, season) as { gp: number | null; toi: number | null; team: string | null }
    const gp = nhl.gp ?? 0
    const role = String(p.role) as Role
    const pl = this.db.prepare('SELECT profile_at FROM hk_players WHERE id = ?').get(id) as { profile_at: string | null }
    // The career record must have been refreshed after the season ended, or "no NHL games" could just be stale data.
    if (!pl.profile_at || pl.profile_at < String(p.horizon)) return null
    if (role === 'nhl-games') return { value: gp, hit: gp >= 1, text: `${gp} NHL games in ${seasonLabel(season)}`, source: 'NHL player record' }
    if (role === 'nhl-regular') return { value: gp, hit: gp >= 41, text: `${gp} NHL games in ${seasonLabel(season)}`, source: 'NHL player record' }
    if (role === 'no-nhl') return { value: gp, hit: gp === 0, text: `${gp} NHL games in ${seasonLabel(season)}`, source: 'NHL player record' }
    if (gp < 41 || !nhl.team || nhl.toi === null) return { value: gp, hit: false, text: `${gp} NHL games in ${seasonLabel(season)} (fewer than 41)`, source: 'NHL player record' }
    // Ice-time rank among teammates of the same position group with 20+ games that season.
    const mates = this.db
      .prepare(
        `SELECT s.player_id, s.toi_per_game FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.season = ? AND s.league = 'NHL' AND s.team = ? AND s.game_type = 2 AND s.seq >= 0 AND s.gp >= 20 AND ${role === 'top-four-d' ? "p.position = 'D'" : "p.position IN ('C','L','R')"} ORDER BY s.toi_per_game DESC`
      )
      .all(season, nhl.team) as { player_id: number; toi_per_game: number }[]
    const rank = mates.findIndex((m) => m.player_id === id) + 1
    if (!rank) return null
    const cut = role === 'top-four-d' ? 4 : 6
    return { value: rank, hit: rank <= cut, text: `${gp} NHL games; ice-time rank ${rank} among ${role === 'top-four-d' ? 'defencemen' : 'forwards'} on ${nhl.team}`, source: 'NHL player record (ice time per game)' }
  }

  /** Resolve every prediction whose horizon has passed: outcomes are appended, never changed. */
  resolve(): { resolved: number; unverifiable: number; waiting: number } {
    const now = this.d.base.iso()
    const due = this.db.prepare('SELECT p.* FROM hk_predictions p LEFT JOIN hk_prediction_outcomes o ON o.prediction_id = p.id WHERE o.prediction_id IS NULL AND p.horizon <= ?').all(now) as Row[]
    let resolved = 0
    let unverifiable = 0
    let waiting = 0
    const ins = this.db.prepare('INSERT INTO hk_prediction_outcomes (prediction_id, resolved_at, actual, actual_value, hit, abs_error, brier, note, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (const p of due) {
      const a = this.actual(p)
      if (a) {
        const err = p.kind === 'season_ppg' && a.value !== null && p.expected !== null ? Math.abs(Number(p.expected) - a.value) : null
        ins.run(p.id, now, JSON.stringify({ text: a.text }), a.value, a.hit ? 1 : 0, err, brier(Number(p.confidence), a.hit), a.hit ? 'Correct' : 'Missed', a.source)
        resolved++
      } else if (Date.parse(now) - Date.parse(String(p.horizon)) > 180 * DAY) {
        ins.run(p.id, now, JSON.stringify({ text: 'No usable record of the target season was found within six months of the horizon.' }), null, -1, null, null, 'Could not be verified from the available data', 'none')
        unverifiable++
      } else waiting++
    }
    return { resolved, unverifiable, waiting }
  }

  list(o: { playerId?: number; by?: string; status?: 'open' | 'resolved'; limit?: number } = {}) {
    const where: string[] = []
    const args: unknown[] = []
    if (o.playerId) {
      where.push('p.player_id = ?')
      args.push(o.playerId)
    }
    if (o.by) {
      where.push('p.by = ?')
      args.push(o.by)
    }
    if (o.status === 'open') where.push('o.prediction_id IS NULL')
    if (o.status === 'resolved') where.push('o.prediction_id IS NOT NULL')
    return (
      this.db
        .prepare(
          `SELECT p.*, o.resolved_at, o.actual, o.actual_value, o.hit, o.abs_error, o.brier, o.note, o.source AS outcome_source FROM hk_predictions p LEFT JOIN hk_prediction_outcomes o ON o.prediction_id = p.id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.id DESC LIMIT ?`
        )
        .all(...args, o.limit ?? 200) as Row[]
    ).map((r): Row & { evidence: string[]; actual: { text: string } | null; roleLabel: string | null } => ({
      ...r,
      evidence: J<string[]>(r.evidence, []),
      actual: J<{ text: string } | null>(r.actual, null),
      roleLabel: r.role ? ROLES[r.role as Role] : null
    }))
  }

  /** Accuracy and calibration, overall and by forecaster, league and player type. */
  performance() {
    const rows = this.db.prepare('SELECT p.by, p.league_at, p.player_type, p.kind, p.confidence, o.hit, o.abs_error, o.brier FROM hk_predictions p JOIN hk_prediction_outcomes o ON o.prediction_id = p.id').all() as {
      by: string
      league_at: string | null
      player_type: string | null
      kind: string
      confidence: number
      hit: number
      abs_error: number | null
      brier: number | null
    }[]
    const total = (this.db.prepare('SELECT count(*) AS n FROM hk_predictions').get() as { n: number }).n
    const summarize = (list: typeof rows) => {
      const v = list.filter((r) => r.hit >= 0)
      const errs = v.map((r) => r.abs_error).filter((x): x is number => x !== null)
      return {
        n: list.length,
        verified: v.length,
        accuracy: v.length ? v.filter((r) => r.hit === 1).length / v.length : null,
        brier: v.length ? v.reduce((a, r) => a + (r.brier ?? 0), 0) / v.length : null,
        meanConfidence: v.length ? v.reduce((a, r) => a + r.confidence, 0) / v.length : null,
        meanAbsError: errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : null
      }
    }
    const group = (k: (r: (typeof rows)[number]) => string) => {
      const m = new Map<string, typeof rows>()
      for (const r of rows) m.set(k(r), [...(m.get(k(r)) ?? []), r])
      return [...m.entries()].map(([key, list]) => ({ key, ...summarize(list) })).sort((a, b) => b.n - a.n)
    }
    return {
      total,
      open: total - rows.length,
      overall: summarize(rows),
      byForecaster: group((r) => r.by),
      byLeague: group((r) => r.league_at ?? 'unknown'),
      byPlayerType: group((r) => r.player_type ?? 'unknown'),
      byKind: group((r) => r.kind),
      calibration: calibration(rows),
      note: rows.length
        ? 'Brier score: 0 is perfect; 0.25 is what always saying 50% scores. Calibration compares stated confidence with how often predictions at that confidence came true.'
        : 'No prediction has reached its horizon yet: predictions resolve after the target season ends (July 1). Accuracy will appear then.'
    }
  }
}
