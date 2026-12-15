// HOCKEY INTELLIGENCE — the service: keeps the hockey database current from the configured sources,
// assembles player/team/prospect/draft views, runs the analytics, comparisons and trade model, detects
// developments (transactions, breakouts, ranking moves, source disagreements, gaps), and holds the
// user's personal hockey data separately. Statistics, external opinions and JARVIS projections are kept
// apart in every view; nothing is presented as live when it is not.
import type Database from 'better-sqlite3'
import type { PersonalHockey, ProspectSeason, TradeSide } from '@shared/hockey'
import { breakout, draftAge, draftEligible, EMPTY_PERSONAL, eraAdjust, evaluateTrade, METRICS, nextDraftYear, onIceMetrics, per60, prospectScore, seasonLabel, seasonOf, SOURCES, TACTICS, weaknesses, type TeamLine } from '@shared/hockey'
import { HockeyHttp, MoneyPuckProvider, NhlProvider, SourceError } from './providers'

export interface HockeyDeps {
  db: Database.Database
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  log?: (m: string, e?: unknown) => void
  /** Cited web research (Tavily): history, news, external scouting. Null when no key is configured. */
  research?: (query: string, o?: { news?: boolean }) => Promise<{ title: string; url: string; content: string; published: string | null }[]>
  researchAvailable?: () => boolean
  complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  aiReady?: () => boolean
  notify?: (title: string, body: string) => void
  changed?: () => void
  /** Elite Prospects / PuckPedia keys, when the user has them. */
  secret?: (name: 'eliteprospects' | 'puckpedia' | 'hockeytech') => string | null
  /** Request spacing for the HTTP client (default 300 ms). */
  minGapMs?: number
  /** Further research steps (global leagues, watchlists, predictions), run inside each cycle. */
  more?: (step: (k: string, every: number, f: () => Promise<string>) => Promise<void>) => Promise<void>
}

type Row = Record<string, unknown>
const DAY = 86400_000
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
/** MoneyPuck's older dotted team codes → NHL abbreviations. */
const MP_TEAM: Record<string, string> = { 'T.B': 'TBL', 'N.J': 'NJD', 'L.A': 'LAK', 'S.J': 'SJS' }
const n = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

export class HockeyService {
  readonly nhl: NhlProvider
  readonly mp: MoneyPuckProvider
  private running: Promise<string> | null = null

  readonly http: HockeyHttp
  constructor(private d: HockeyDeps) {
    const http = new HockeyHttp({ db: d.db, fetch: d.fetch, now: d.now, log: d.log, minGapMs: d.minGapMs })
    this.http = http
    this.nhl = new NhlProvider(http)
    this.mp = new MoneyPuckProvider(http)
  }

  now(): Date {
    return this.d.now?.() ?? new Date()
  }
  iso(): string {
    return this.now().toISOString()
  }
  kv(k: string): string | null {
    return (this.d.db.prepare('SELECT value FROM hk_kv WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null
  }
  setKv(k: string, v: string): void {
    this.d.db.prepare('INSERT INTO hk_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)
  }
  due(k: string, everyMs: number): boolean {
    const last = this.kv(`last:${k}`)
    return !last || this.now().getTime() - Date.parse(last) >= everyMs
  }
  done(k: string): void {
    this.setKv(`last:${k}`, this.iso())
  }
  season(): number {
    return seasonOf(this.now())
  }
  nhleOverrides(): Record<string, number> {
    return J(this.kv('nhle'), {})
  }

  // ================================================================ synchronisation
  async syncStandings(): Promise<string> {
    const r = await this.nhl.standings()
    const day = r.date || this.iso().slice(0, 10)
    const tx = this.d.db.transaction(() => {
      for (const t of r.rows) {
        this.d.db.prepare('INSERT INTO hk_teams (abbrev, name, conference, division, logo, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(abbrev) DO UPDATE SET name = excluded.name, conference = excluded.conference, division = excluded.division, logo = excluded.logo, retrieved_at = excluded.retrieved_at').run(t.team, t.name, t.conference, t.division, t.logo, 'nhl', r.retrievedAt)
        this.d.db.prepare('INSERT OR IGNORE INTO hk_standings (day, team, payload, source, retrieved_at) VALUES (?, ?, ?, ?, ?)').run(day, t.team, JSON.stringify({ ...t, raw: undefined }), 'nhl', r.retrievedAt)
      }
    })
    tx()
    return `standings (${r.rows.length} teams, ${day})`
  }

  /** Every NHL skater's and goalie's current-season totals and team stats (3 requests). */
  async syncSeasonStats(season = this.season()): Promise<string> {
    const [sk, gk, tm] = await Promise.all([this.nhl.skaterSeason(season), this.nhl.goalieSeason(season), this.nhl.teamSeason(season)])
    const at = sk.retrievedAt
    const upP = this.d.db.prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, shoots, team, league, source, retrieved_at) VALUES (@id, @first, @last, @full, @pos, @shoots, @team, 'NHL', 'nhl', @at) ON CONFLICT(id) DO UPDATE SET team = COALESCE(hk_players.team, excluded.team), league = 'NHL', position = COALESCE(hk_players.position, excluded.position), shoots = COALESCE(hk_players.shoots, excluded.shoots), retrieved_at = excluded.retrieved_at")
    const upS = this.d.db.prepare('INSERT INTO hk_player_seasons (player_id, season, league, team, game_type, seq, gp, g, a, pts, pim, plus_minus, shots, shooting_pct, toi_per_game, pp_goals, pp_points, sh_goals, wins, losses, gaa, save_pct, shutouts, source, retrieved_at) VALUES (@id, @season, \'NHL\', @team, 2, -1, @gp, @g, @a, @pts, @pim, @pm, @shots, @shp, @toi, @ppg, @ppp, @shg, @w, @l, @gaa, @sv, @so, \'nhl\', @at) ON CONFLICT(player_id, season, league, team, game_type, seq) DO UPDATE SET gp = excluded.gp, g = excluded.g, a = excluded.a, pts = excluded.pts, pim = excluded.pim, plus_minus = excluded.plus_minus, shots = excluded.shots, shooting_pct = excluded.shooting_pct, toi_per_game = excluded.toi_per_game, pp_goals = excluded.pp_goals, pp_points = excluded.pp_points, sh_goals = excluded.sh_goals, wins = excluded.wins, losses = excluded.losses, gaa = excluded.gaa, save_pct = excluded.save_pct, shutouts = excluded.shutouts, retrieved_at = excluded.retrieved_at')
    const split = (full: string) => {
      const i = full.indexOf(' ')
      return i < 0 ? [full, ''] : [full.slice(0, i), full.slice(i + 1)]
    }
    const tx = this.d.db.transaction(() => {
      for (const r of sk.rows) {
        const full = String(r.skaterFullName ?? '')
        const [first, last] = split(full)
        const team = String(r.teamAbbrevs ?? '').split(',').pop()!.trim()
        upP.run({ id: r.playerId, first, last: String(r.lastName ?? last), full, pos: r.positionCode ?? null, shoots: r.shootsCatches ?? null, team, at })
        upS.run({ id: r.playerId, season, team: String(r.teamAbbrevs ?? ''), gp: n(r.gamesPlayed), g: n(r.goals), a: n(r.assists), pts: n(r.points), pim: n(r.penaltyMinutes), pm: n(r.plusMinus), shots: n(r.shots), shp: n(r.shootingPct), toi: n(r.timeOnIcePerGame), ppg: n(r.ppGoals), ppp: n(r.ppPoints), shg: n(r.shGoals), w: null, l: null, gaa: null, sv: null, so: null, at })
      }
      for (const r of gk.rows) {
        const full = String(r.goalieFullName ?? '')
        const [first, last] = split(full)
        const team = String(r.teamAbbrevs ?? '').split(',').pop()!.trim()
        upP.run({ id: r.playerId, first, last: String(r.lastName ?? last), full, pos: 'G', shoots: r.shootsCatches ?? null, team, at })
        upS.run({ id: r.playerId, season, team: String(r.teamAbbrevs ?? ''), gp: n(r.gamesPlayed), g: n(r.goals), a: n(r.assists), pts: n(r.points), pim: n(r.penaltyMinutes), pm: null, shots: null, shp: null, toi: n(r.timeOnIce) !== null && n(r.gamesPlayed) ? Number(r.timeOnIce) / Number(r.gamesPlayed) : null, ppg: null, ppp: null, shg: null, w: n(r.wins), l: n(r.losses), gaa: n(r.goalsAgainstAverage), sv: n(r.savePct), so: n(r.shutouts), at })
      }
      for (const r of tm.rows) {
        const team = this.abbrevOf(String(r.teamFullName ?? ''))
        if (!team) continue
        this.d.db.prepare('INSERT INTO hk_team_seasons (team, season, gp, w, l, otl, pts, gf, ga, pp_pct, pk_pct, shots_for_pg, shots_against_pg, faceoff_pct, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(team, season) DO UPDATE SET gp = excluded.gp, w = excluded.w, l = excluded.l, otl = excluded.otl, pts = excluded.pts, gf = excluded.gf, ga = excluded.ga, pp_pct = excluded.pp_pct, pk_pct = excluded.pk_pct, shots_for_pg = excluded.shots_for_pg, shots_against_pg = excluded.shots_against_pg, faceoff_pct = excluded.faceoff_pct, retrieved_at = excluded.retrieved_at').run(team, season, n(r.gamesPlayed), n(r.wins), n(r.losses), n(r.otLosses), n(r.points), n(r.goalsFor), n(r.goalsAgainst), n(r.powerPlayPct), n(r.penaltyKillPct), n(r.shotsForPerGame), n(r.shotsAgainstPerGame), n(r.faceoffWinPct), 'nhl', tm.retrievedAt)
      }
    })
    tx()
    return `season stats (${sk.rows.length} skaters, ${gk.rows.length} goalies, ${tm.rows.length} teams)`
  }

  private abbrevOf(fullName: string): string | null {
    return (this.d.db.prepare('SELECT abbrev FROM hk_teams WHERE name = ?').get(fullName) as { abbrev: string } | undefined)?.abbrev ?? null
  }
  teams(): string[] {
    return (this.d.db.prepare('SELECT abbrev FROM hk_teams ORDER BY abbrev').all() as { abbrev: string }[]).map((r) => r.abbrev)
  }

  /** Rosters for every team; a player now on a different team than last recorded is a detected transaction. */
  async syncRosters(): Promise<string> {
    let players = 0
    let moves = 0
    const fetched: string[] = []
    const seen = new Set<number>()
    for (const team of this.teams()) {
      let r: Awaited<ReturnType<NhlProvider['roster']>>
      try {
        r = await this.nhl.roster(team)
      } catch {
        continue
      }
      fetched.push(team)
      for (const p of r.players) {
        players++
        seen.add(p.id)
        const prev = this.d.db.prepare('SELECT team, full_name FROM hk_players WHERE id = ?').get(p.id) as { team: string | null; full_name: string } | undefined
        if (prev?.team && prev.team !== team && this.kv('rostersSeeded')) {
          moves++
          this.d.db.prepare("INSERT INTO hk_transactions (player_id, player_name, from_team, to_team, kind, detected_at, source, detail) VALUES (?, ?, ?, ?, 'roster change', ?, 'nhl roster', ?)").run(p.id, `${p.firstName} ${p.lastName}`, prev.team, team, this.iso(), `Listed on the ${team} roster (previously ${prev.team}). Detected from official rosters; the type of move (trade, waiver, signing) is not stated by the source.`)
          this.finding('transaction', `${p.firstName} ${p.lastName}: ${prev.team} → ${team}`, 'Detected from the official NHL rosters.', { player: p.id, team, importance: this.followed('player', String(p.id)) || this.followed('team', team) || this.followed('team', prev.team) ? 3 : 1, dedupe: `tx:${p.id}:${team}:${this.iso().slice(0, 10)}` })
        }
        this.d.db
          .prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, shoots, height_in, weight_lb, birth_date, birth_country, team, league, sweater, headshot, active, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NHL', ?, ?, 1, 'nhl', ?) ON CONFLICT(id) DO UPDATE SET team = excluded.team, league = 'NHL', position = excluded.position, shoots = excluded.shoots, height_in = excluded.height_in, weight_lb = excluded.weight_lb, birth_date = excluded.birth_date, birth_country = excluded.birth_country, sweater = excluded.sweater, headshot = excluded.headshot, active = 1, retrieved_at = excluded.retrieved_at")
          .run(p.id, p.firstName, p.lastName, `${p.firstName} ${p.lastName}`, p.position, p.shoots, p.heightIn, p.weightLb, p.birthDate, p.birthCountry, team, p.sweater, p.headshot, r.retrievedAt)
      }
    }
    // Off every roster that was read (sent down, released, retired): no longer listed with that NHL team.
    const off = this.d.db.prepare(`SELECT id FROM hk_players WHERE team IN (${fetched.map(() => '?').join(',') || "''"})`).all(...fetched) as { id: number }[]
    const clear = this.d.db.prepare('UPDATE hk_players SET team = NULL WHERE id = ?')
    for (const r of off) if (!seen.has(r.id)) clear.run(r.id)
    this.setKv('rostersSeeded', '1')
    return `rosters (${players} players${moves ? `, ${moves} move(s) detected` : ''})`
  }

  /** Every organisation's prospects (drafted / signed, not on the NHL roster). */
  async syncProspects(): Promise<string> {
    let count = 0
    for (const team of this.teams()) {
      let r: Awaited<ReturnType<NhlProvider['prospects']>>
      try {
        r = await this.nhl.prospects(team)
      } catch {
        continue
      }
      const ids = r.players.map((p) => p.id)
      this.d.db.prepare(`UPDATE hk_players SET is_prospect_of = NULL WHERE is_prospect_of = ? AND id NOT IN (${ids.map(() => '?').join(',') || '0'})`).run(team, ...ids)
      for (const p of r.players) {
        count++
        this.d.db.prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, shoots, birth_date, birth_country, is_prospect_of, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'nhl', ?) ON CONFLICT(id) DO UPDATE SET is_prospect_of = excluded.is_prospect_of, birth_date = COALESCE(excluded.birth_date, hk_players.birth_date), retrieved_at = excluded.retrieved_at").run(p.id, p.firstName, p.lastName, `${p.firstName} ${p.lastName}`, p.position, p.shoots, p.birthDate, p.birthCountry, team, r.retrievedAt)
      }
    }
    return `prospects (${count} in NHL organisations)`
  }

  /** NHL Central Scouting rankings for the next draft (a dated snapshot each day) and recent draft results. */
  async syncDraft(): Promise<string> {
    const year = nextDraftYear(this.now())
    const day = this.iso().slice(0, 10)
    let ranked = 0
    let publishedYear: number | null = null
    // The upcoming draft's lists when Central Scouting has published them; otherwise its latest publication.
    const fetchYear = async (y: number) => {
      let got = 0
      for (let cat = 1; cat <= 4; cat++) {
        let r: Awaited<ReturnType<NhlProvider['draftRankings']>>
        try {
          r = await this.nhl.draftRankings(y, cat)
        } catch {
          continue
        }
        publishedYear = r.year
        for (const x of r.rows) {
          got++
          this.d.db.prepare('INSERT OR IGNORE INTO hk_draft_rankings (draft_year, category, day, name, position, shoots, height_in, weight_lb, birth_date, country, club, league, midterm_rank, final_rank, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.year, r.category, day, x.name, x.position, x.shoots, x.heightIn, x.weightLb, x.birthDate, x.country, x.club, x.league, x.midterm, x.final, 'NHL Central Scouting', r.retrievedAt)
        }
      }
      return got
    }
    ranked = await fetchYear(year)
    if (!ranked) {
      const latest = await this.nhl.draftRankingsLatest().catch(() => null)
      if (latest && latest !== year) ranked = await fetchYear(latest)
    }
    // Past drafts (cached a month): the historical record for draft comparisons.
    const first = this.now().getUTCFullYear() - (this.kv('draftHistoryLoaded') ? 1 : 12)
    let picks = 0
    for (let y = first; y < year; y++) {
      try {
        const p = await this.nhl.draftPicks(y)
        for (const x of p.rows) {
          picks++
          this.d.db.prepare('INSERT INTO hk_draft_picks (year, overall, round, team, name, position, country, height_in, weight_lb, amateur_club, amateur_league, player_id, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(year, overall) DO UPDATE SET team = excluded.team, name = excluded.name, player_id = COALESCE(excluded.player_id, hk_draft_picks.player_id), retrieved_at = excluded.retrieved_at').run(y, x.overall, x.round, x.team, x.name, x.position, x.country, x.heightIn, x.weightLb, x.club, x.league, x.playerId, 'nhl', p.retrievedAt)
        }
      } catch {
        /* a missing year is not fatal */
      }
    }
    this.setKv('draftHistoryLoaded', '1')
    this.rankingMoves(publishedYear ?? year)
    return `draft (${ranked} ranked for ${publishedYear ?? year}${publishedYear && publishedYear !== year ? ` — Central Scouting has not published ${year} rankings yet` : ''}, ${picks} historical picks)`
  }

  /** MoneyPuck season data: on-ice and individual advanced stats for skaters, team shot-share and xG. */
  async syncMoneyPuck(season = this.season()): Promise<string> {
    const start = Math.floor(season / 10000)
    const [sk, tm] = await Promise.all([this.mp.season(start, 'skaters'), this.mp.season(start, 'teams')])
    // Goalies and line combinations: files of their own; a failure here does not lose the skater data.
    const gl = await this.mp.season(start, 'goalies').catch(() => null)
    const ln = await this.mp.season(start, 'lines').catch(() => null)
    const up = this.d.db.prepare('INSERT INTO hk_advanced (player_id, season, situation, kind, data, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(player_id, season, situation, kind) DO UPDATE SET data = excluded.data, retrieved_at = excluded.retrieved_at')
    const keep = ['games_played', 'icetime', 'I_F_xGoals', 'I_F_shotsOnGoal', 'I_F_points', 'I_F_goals', 'I_F_highDangerShots', 'I_F_highDangerGoals', 'OnIce_F_xGoals', 'OnIce_A_xGoals', 'OnIce_F_shotAttempts', 'OnIce_A_shotAttempts', 'OnIce_F_unblockedShotAttempts', 'OnIce_A_unblockedShotAttempts', 'OnIce_F_goals', 'OnIce_A_goals', 'OnIce_F_shotsOnGoal', 'OnIce_A_shotsOnGoal', 'OnIce_F_highDangerShots', 'OnIce_A_highDangerShots', 'gameScore', 'I_F_primaryAssists', 'I_F_secondaryAssists', 'I_F_shotAttempts', 'I_F_unblockedShotAttempts', 'I_F_hits', 'I_F_takeaways', 'I_F_giveaways', 'I_F_dZoneGiveaways', 'shotsBlockedByPlayer', 'I_F_penalityMinutes', 'penaltiesDrawn', 'faceoffsWon', 'faceoffsLost', 'I_F_rebounds', 'I_F_lowDangerShots', 'I_F_mediumDangerShots', 'I_F_oZoneShiftStarts', 'I_F_dZoneShiftStarts', 'I_F_neutralZoneShiftStarts', 'onIce_xGoalsPercentage', 'OnIce_F_reboundGoals', 'OffIce_F_xGoals', 'OffIce_A_xGoals', 'penalties']
    const tx = this.d.db.transaction(() => {
      for (const r of sk.rows) {
        if (!['all', '5on5', '5on4'].includes(r.situation)) continue
        const data: Record<string, number | null> = {}
        for (const k of keep) data[k] = n(r[k])
        up.run(Number(r.playerId), season, r.situation, 'moneypuck', JSON.stringify(data), 'moneypuck', sk.retrievedAt)
      }
      for (const r of tm.rows) {
        if (!['all', '5on5'].includes(r.situation)) continue
        this.d.db.prepare('INSERT INTO hk_team_advanced (team, season, situation, data, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(team, season, situation) DO UPDATE SET data = excluded.data, retrieved_at = excluded.retrieved_at').run(MP_TEAM[r.team] ?? r.team, season, r.situation, JSON.stringify({ icetime: n(r.iceTime), xgfPct: n(r.xGoalsPercentage), cfPct: n(r.corsiPercentage), ffPct: n(r.fenwickPercentage), xgf: n(r.xGoalsFor), xga: n(r.xGoalsAgainst), gf: n(r.goalsFor), ga: n(r.goalsAgainst), sf: n(r.shotsOnGoalFor), sa: n(r.shotsOnGoalAgainst), hdf: n(r.highDangerShotsFor), hda: n(r.highDangerShotsAgainst) }), 'moneypuck', tm.retrievedAt)
      }
    })
    tx()
    const gkeep = ['games_played', 'icetime', 'xGoals', 'goals', 'unblocked_shot_attempts', 'ongoal', 'xOnGoal', 'xRebounds', 'rebounds', 'xFreeze', 'freeze', 'lowDangerShots', 'mediumDangerShots', 'highDangerShots', 'lowDangerxGoals', 'mediumDangerxGoals', 'highDangerxGoals', 'lowDangerGoals', 'mediumDangerGoals', 'highDangerGoals']
    if (gl)
      this.d.db.transaction(() => {
        for (const r of gl.rows) {
          if (!['all', '5on5', '4on5'].includes(r.situation)) continue
          const data: Record<string, number | null> = { team: null }
          for (const k of gkeep) data[k] = n(r[k])
          up.run(Number(r.playerId), season, r.situation, 'moneypuck-goalie', JSON.stringify({ ...data, team: undefined, teamAbbrev: MP_TEAM[r.team] ?? r.team }), 'moneypuck', gl.retrievedAt)
        }
      })()
    if (ln) {
      const lup = this.d.db.prepare('INSERT INTO hk_lines (team, season, line_id, kind, players, names, gp, icetime, xgf_pct, cf_pct, xgf, xga, gf, ga, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(team, season, line_id) DO UPDATE SET gp = excluded.gp, icetime = excluded.icetime, xgf_pct = excluded.xgf_pct, cf_pct = excluded.cf_pct, xgf = excluded.xgf, xga = excluded.xga, gf = excluded.gf, ga = excluded.ga, retrieved_at = excluded.retrieved_at')
      this.d.db.transaction(() => {
        for (const r of ln.rows) {
          if (r.situation !== '5on5' || !r.lineId) continue
          // MoneyPuck's line id is the players' NHL ids concatenated (7 digits each).
          const ids = String(r.lineId).match(/\d{7}/g) ?? []
          lup.run(MP_TEAM[r.team] ?? r.team, season, String(r.lineId), r.position === 'pairing' ? 'pairing' : 'line', JSON.stringify(ids.map(Number)), String(r.name ?? ''), n(r.games_played), n(r.icetime), n(r.xGoalsPercentage), n(r.corsiPercentage), n(r.xGoalsFor), n(r.xGoalsAgainst), n(r.goalsFor), n(r.goalsAgainst), 'moneypuck', ln.retrievedAt)
        }
      })()
    }
    this.reconcile(season)
    return `MoneyPuck (${sk.rows.length} skater rows, ${tm.rows.length} team rows, ${gl?.rows.length ?? 0} goalie rows, ${ln?.rows.length ?? 0} line rows)`
  }

  /** Fill or refresh player profiles (bio and full career across leagues), prospects and followed players first. */
  async refreshProfiles(limit: number): Promise<string> {
    const misses = J<Record<string, string>>(this.kv('profileMisses'), {})
    const ids = (
      this.d.db
        .prepare(
          `SELECT p.id FROM hk_players p LEFT JOIN hk_follows f ON f.kind = 'player' AND f.ref = CAST(p.id AS TEXT)
           WHERE p.profile_at IS NULL OR p.profile_at < ?
           ORDER BY (f.ref IS NOT NULL) DESC, (p.is_prospect_of IS NOT NULL) DESC, p.profile_at IS NOT NULL, p.id DESC LIMIT ?`
        )
        .all(new Date(this.now().getTime() - 3 * DAY).toISOString(), limit * 3) as { id: number }[]
    )
      .map((r) => r.id)
      // Profiles the source did not have (404) are retried weekly, not every cycle, so they cannot crowd out the rest.
      .filter((id) => !misses[id] || this.now().getTime() - Date.parse(misses[id]) > 7 * DAY)
      .slice(0, limit)
    let ok = 0
    for (const id of ids) {
      try {
        await this.loadProfile(id)
        delete misses[id]
        ok++
      } catch (e) {
        if (e instanceof SourceError && e.outage) break // the source is down: stop this batch
        misses[id] = this.iso() // one missing player does not stop the batch
      }
    }
    this.setKv('profileMisses', JSON.stringify(misses))
    return `profiles (${ok} of ${ids.length} refreshed)`
  }

  async loadProfile(id: number): Promise<void> {
    const { p, retrievedAt } = await this.nhl.player(id)
    const before = this.d.db.prepare("SELECT season, league, gp, pts FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND source = 'nhl' AND seq >= 0").all(id) as ProspectSeason[]
    this.d.db
      .prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, shoots, height_in, weight_lb, birth_date, birth_city, birth_country, team, sweater, headshot, active, draft_year, draft_team, draft_round, draft_overall, profile_at, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nhl', ?) ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, full_name = excluded.full_name, position = excluded.position, shoots = excluded.shoots, height_in = excluded.height_in, weight_lb = excluded.weight_lb, birth_date = excluded.birth_date, birth_city = excluded.birth_city, birth_country = excluded.birth_country, team = COALESCE(excluded.team, hk_players.team), sweater = excluded.sweater, headshot = excluded.headshot, active = excluded.active, draft_year = excluded.draft_year, draft_team = excluded.draft_team, draft_round = excluded.draft_round, draft_overall = excluded.draft_overall, profile_at = excluded.profile_at, retrieved_at = excluded.retrieved_at")
      .run(id, p.firstName, p.lastName, `${p.firstName} ${p.lastName}`, p.position, p.shoots, p.heightIn, p.weightLb, p.birthDate, p.birthCity, p.birthCountry, p.team, p.sweater, p.headshot, p.active ? 1 : 0, p.draft?.year ?? null, p.draft?.team ?? null, p.draft?.round ?? null, p.draft?.overall ?? null, retrievedAt, retrievedAt)
    const up = this.d.db.prepare("INSERT INTO hk_player_seasons (player_id, season, league, team, game_type, seq, gp, g, a, pts, pim, plus_minus, shots, shooting_pct, toi_per_game, pp_goals, pp_points, sh_goals, wins, losses, gaa, save_pct, shutouts, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nhl', ?) ON CONFLICT(player_id, season, league, team, game_type, seq) DO UPDATE SET gp = excluded.gp, g = excluded.g, a = excluded.a, pts = excluded.pts, pim = excluded.pim, plus_minus = excluded.plus_minus, shots = excluded.shots, shooting_pct = excluded.shooting_pct, toi_per_game = excluded.toi_per_game, wins = excluded.wins, losses = excluded.losses, gaa = excluded.gaa, save_pct = excluded.save_pct, shutouts = excluded.shutouts, retrieved_at = excluded.retrieved_at")
    for (const s of p.seasons) up.run(id, s.season, s.league, s.team, s.gameType, s.seq, s.gp, s.g, s.a, s.pts, s.pim, s.pm, s.shots, s.shPct, s.toi, s.ppg, s.ppp, s.shg, s.w, s.l, s.gaa, s.svPct, s.so, retrievedAt)
    this.d.db.prepare('UPDATE hk_players SET hero = ?, birth_state = ? WHERE id = ?').run(p.heroImage, p.birthState, id)
    const aw = this.d.db.prepare(
      "INSERT INTO hk_awards (player_id, trophy, season, source, retrieved_at) VALUES (?, ?, ?, 'nhl', ?) ON CONFLICT(player_id, trophy, season) DO UPDATE SET retrieved_at = excluded.retrieved_at"
    )
    for (const a of p.awards) aw.run(id, a.trophy, a.season, retrievedAt)
    // Breakout detection on the junior/college/pro record (meaningful only when the profile changed).
    const seasons = this.careerSeasons(id)
    const nonNhl = seasons.filter((s) => s.league !== 'NHL' && s.gp >= 15).sort((a, b) => a.season - b.season)
    if (nonNhl.length >= 2 && before.length) {
      const cur = nonNhl[nonNhl.length - 1]
      const prev = nonNhl[nonNhl.length - 2]
      const b = breakout(prev, cur)
      if (b.breakout) this.finding('breakout', `${p.firstName} ${p.lastName}: production up ${Math.round((b.change ?? 0) * 100)}%`, `${(prev.pts / prev.gp).toFixed(2)} → ${(cur.pts / cur.gp).toFixed(2)} points per game (${prev.league} ${seasonLabel(prev.season)} → ${cur.league} ${seasonLabel(cur.season)}). Statistical change; not a scouting judgement.`, { player: id, importance: this.followed('player', String(id)) ? 3 : 2, dedupe: `breakout:${id}:${cur.season}` })
    }
  }

  careerSeasons(id: number): ProspectSeason[] {
    // Aggregate split seasons (traded mid-season) per league.
    return (this.d.db.prepare("SELECT season, league, sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 GROUP BY season, league").all(id) as { season: number; league: string; gp: number | null; pts: number | null }[]).map((r) => ({ season: r.season, league: r.league, gp: r.gp ?? 0, pts: r.pts ?? 0 }))
  }

  /** NHL official vs MoneyPuck goals for the same player-season: disagreements are recorded (NHL is preferred). */
  reconcile(season: number): number {
    const rows = this.d.db.prepare("SELECT s.player_id, s.g, a.data, p.full_name FROM hk_player_seasons s JOIN hk_advanced a ON a.player_id = s.player_id AND a.season = s.season AND a.situation = 'all' JOIN hk_players p ON p.id = s.player_id WHERE s.season = ? AND s.league = 'NHL' AND s.seq = -1").all(season) as { player_id: number; g: number | null; data: string; full_name: string }[]
    let conflicts = 0
    for (const r of rows) {
      const mpGoals = J<Record<string, number | null>>(r.data, {}).I_F_goals ?? null
      if (r.g !== null && mpGoals !== null && Math.abs(r.g - mpGoals) >= 2) {
        conflicts++
        this.finding('conflict', `Sources disagree: ${r.full_name} goals`, `NHL official: ${r.g}; MoneyPuck: ${mpGoals} (${seasonLabel(season)}). JARVIS uses the NHL figure; the difference is usually timing between updates.`, { player: r.player_id, importance: 1, dedupe: `conflict:${r.player_id}:${season}:${r.g}:${mpGoals}` })
      }
    }
    return conflicts
  }

  private rankingMoves(year: number): void {
    const days = (this.d.db.prepare('SELECT DISTINCT day FROM hk_draft_rankings WHERE draft_year = ? ORDER BY day DESC LIMIT 2').all(year) as { day: string }[]).map((r) => r.day)
    if (days.length < 2) return
    const rank = (day: string) => new Map((this.d.db.prepare('SELECT category, name, birth_date, coalesce(final_rank, midterm_rank) AS r FROM hk_draft_rankings WHERE draft_year = ? AND day = ?').all(year, day) as { category: string; name: string; birth_date: string; r: number | null }[]).map((x) => [`${x.category}|${x.name}|${x.birth_date}`, x.r]))
    const cur = rank(days[0])
    const prev = rank(days[1])
    for (const [k, r] of cur) {
      const p = prev.get(k)
      if (r !== null && r !== undefined && p !== null && p !== undefined && Math.abs(p - r) >= 10) {
        const [cat, nm] = k.split('|')
        this.finding('ranking', `${nm}: Central Scouting rank ${p} → ${r}`, `${cat.replace(/-/g, ' ')} list, ${year} draft (NHL Central Scouting).`, { importance: 2, dedupe: `rank:${k}:${days[0]}` })
      }
    }
  }

  /** Cited news (only with a web-search key): the latest transactions and injury announcements. */
  async researchNews(): Promise<string> {
    if (!this.d.research || !this.d.researchAvailable?.()) return 'news skipped (no web-search key)'
    const items = await this.d.research('NHL transactions trades injuries announced today', { news: true })
    let added = 0
    for (const it of items.slice(0, 8)) {
      const exists = this.d.db.prepare('SELECT 1 FROM hk_notes WHERE url = ?').get(it.url)
      if (exists) continue
      added++
      this.d.db.prepare("INSERT INTO hk_notes (subject, kind, title, body, source, url, published_at, retrieved_at, confidence) VALUES ('news', 'external', ?, ?, ?, ?, ?, ?, 'reported')").run(it.title.slice(0, 200), it.content.slice(0, 1200), (() => { try { return new URL(it.url).hostname.replace(/^www\./, '') } catch { return 'web' } })(), it.url, it.published, this.iso())
    }
    return `news (${added} new item(s))`
  }

  /** Gaps the research agent should fill. */
  gaps(): { missingProfiles: number; prospectsWithoutStats: number; noAdvanced: number } {
    const q = (sql: string) => (this.d.db.prepare(sql).get() as { n: number }).n
    return { missingProfiles: q('SELECT count(*) AS n FROM hk_players WHERE profile_at IS NULL'), prospectsWithoutStats: q("SELECT count(*) AS n FROM hk_players p WHERE is_prospect_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hk_player_seasons s WHERE s.player_id = p.id AND s.league != 'NHL')"), noAdvanced: q(`SELECT count(*) AS n FROM hk_player_seasons s WHERE s.season = ${this.season()} AND s.league = 'NHL' AND s.seq = -1 AND NOT EXISTS (SELECT 1 FROM hk_advanced a WHERE a.player_id = s.player_id AND a.season = s.season)`) }
  }

  /** One research cycle: what is due runs, within limits; failures are recorded per source, never fatal. */
  cycle(o: { force?: boolean; profiles?: number } = {}): Promise<string> {
    this.running ??= this.runCycle(o).finally(() => (this.running = null))
    return this.running
  }
  private async runCycle(o: { force?: boolean; profiles?: number }): Promise<string> {
    const out: string[] = []
    const step = async (k: string, every: number, f: () => Promise<string>) => {
      if (!o.force && !this.due(k, every)) return
      try {
        out.push(await f())
        this.done(k)
      } catch (e) {
        out.push(`${k} failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    await step('standings', 3 * 3600_000, () => this.syncStandings())
    await step('stats', 6 * 3600_000, () => this.syncSeasonStats())
    await step('rosters', DAY, () => this.syncRosters())
    await step('prospects', 7 * DAY, () => this.syncProspects())
    await step('draft', DAY, () => this.syncDraft())
    await step('moneypuck', DAY, () => this.syncMoneyPuck())
    await step('news', 12 * 3600_000, () => this.researchNews())
    try {
      out.push(await this.refreshProfiles(o.profiles ?? 120))
    } catch (e) {
      out.push(`profiles failed: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (this.d.more) {
      try {
        await this.d.more(step)
      } catch (e) {
        out.push(`global steps failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    const g = this.gaps()
    out.push(`gaps: ${g.missingProfiles} profiles to load, ${g.prospectsWithoutStats} prospects without league stats`)
    this.setKv('lastCycle', JSON.stringify({ at: this.iso(), summary: out }))
    // Only meaningful developments notify: followed players/teams.
    const important = this.d.db.prepare('SELECT title FROM hk_findings WHERE importance >= 3 AND at >= ? ORDER BY id DESC LIMIT 3').all(new Date(this.now().getTime() - 3600_000).toISOString()) as { title: string }[]
    if (important.length) this.d.notify?.('Hockey', important.map((x) => x.title).join(' · '))
    this.d.changed?.()
    return out.join('; ')
  }

  finding(kind: string, title: string, detail: string, o: { player?: number; team?: string; importance: number; dedupe: string }): void {
    this.d.db
      .prepare('INSERT OR IGNORE INTO hk_findings (at, kind, title, detail, player_id, team, importance, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(this.iso(), kind, title.slice(0, 200), detail.slice(0, 1000), o.player ?? null, o.team ?? null, o.importance, o.dedupe)
  }
  followed(kind: 'player' | 'team', ref: string): boolean {
    return !!this.d.db.prepare('SELECT 1 FROM hk_follows WHERE kind = ? AND ref = ?').get(kind, ref)
  }
  follow(kind: 'player' | 'team', ref: string, on: boolean): void {
    if (on) this.d.db.prepare('INSERT OR IGNORE INTO hk_follows (kind, ref, created_at) VALUES (?, ?, ?)').run(kind, ref, this.iso())
    else this.d.db.prepare('DELETE FROM hk_follows WHERE kind = ? AND ref = ?').run(kind, ref)
    this.d.changed?.()
  }

  // ================================================================ views
  private freshness(at: string | null, ttlMs: number): { asOf: string | null; stale: boolean } {
    return { asOf: at, stale: !at || this.now().getTime() - Date.parse(at) > ttlMs }
  }

  dashboard() {
    const season = this.season()
    const standings = this.standings()
    const leaders = (col: string) => this.d.db.prepare(`SELECT p.id, p.full_name AS name, s.team, s.${col} AS v, s.gp FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.season = ? AND s.league = 'NHL' AND s.seq = -1 AND s.${col} IS NOT NULL ORDER BY s.${col} DESC LIMIT 5`).all(season) as { id: number; name: string; team: string; v: number; gp: number }[]
    const last = J<{ at: string; summary: string[] } | null>(this.kv('lastCycle'), null)
    return {
      season,
      standings: standings.rows.slice(0, 32),
      standingsAsOf: standings.asOf,
      leaders: { points: leaders('pts'), goals: leaders('g'), assists: leaders('a') },
      findings: this.findings(10),
      transactions: this.transactions(8),
      lastCycle: last,
      counts: this.counts(),
      sources: this.sources()
    }
  }
  counts() {
    const q = (sql: string) => (this.d.db.prepare(sql).get() as { n: number }).n
    return { players: q('SELECT count(*) AS n FROM hk_players'), profiles: q('SELECT count(*) AS n FROM hk_players WHERE profile_at IS NOT NULL'), prospects: q('SELECT count(*) AS n FROM hk_players WHERE is_prospect_of IS NOT NULL'), seasons: q('SELECT count(*) AS n FROM hk_player_seasons'), ranked: q('SELECT count(DISTINCT name) AS n FROM hk_draft_rankings'), picks: q('SELECT count(*) AS n FROM hk_draft_picks'), teams: q('SELECT count(*) AS n FROM hk_teams') }
  }
  sources() {
    const st = new Map((this.d.db.prepare('SELECT * FROM hk_sources').all() as Row[]).map((r) => [r.id as string, r]))
    return SOURCES.map((s) => {
      if (s.id === 'hockeytech') {
        const n = Object.keys(J<Record<string, string>>(this.d.secret?.('hockeytech') ?? null, {})).length
        const rows = [...st.entries()].filter(([k]) => k.startsWith('hockeytech:')).map(([, v]) => v)
        const bad = rows.find((r) => r.status === 'error')
        return {
          ...s,
          connected: n > 0,
          status: !n ? 'not configured (no league key)' : bad ? `${n} league key(s) — last sync failed` : rows.length ? `${n} league key(s) — working` : `${n} league key(s) — not synced yet`,
          lastOk:
            (rows
              .map((r) => r.last_ok as string)
              .filter(Boolean)
              .sort()
              .pop() as string) ?? null,
          lastError: bad ? (bad.last_error as string) : null,
          calls: rows.reduce((a, r) => a + Number(r.calls ?? 0), 0)
        }
      }
      const r = st.get(s.id)
      const keyed = s.id === 'eliteprospects' ? !!this.d.secret?.('eliteprospects') : s.id === 'puckpedia' ? !!this.d.secret?.('puckpedia') : s.id === 'web' ? !!this.d.researchAvailable?.() : true
      return { ...s, connected: keyed && (s.id === 'eliteprospects' || s.id === 'puckpedia' ? false : true), status: !keyed ? 'not configured' : s.id === 'eliteprospects' || s.id === 'puckpedia' ? 'key saved — integration not built yet' : r ? String(r.status) : 'not used yet', lastOk: (r?.last_ok as string) ?? null, lastError: (r?.last_error as string) ?? null, calls: (r?.calls as number) ?? 0 }
    })
  }

  standings() {
    const day = (this.d.db.prepare('SELECT max(day) AS d FROM hk_standings').get() as { d: string | null }).d
    const rows = day ? (this.d.db.prepare('SELECT payload, retrieved_at FROM hk_standings WHERE day = ?').all(day) as { payload: string; retrieved_at: string }[]) : []
    const list = rows.map((r) => J<Row>(r.payload, {})).sort((a, b) => Number(b.pts ?? 0) - Number(a.pts ?? 0) || Number(b.pointPct ?? 0) - Number(a.pointPct ?? 0))
    return { day, rows: list, ...this.freshness(rows[0]?.retrieved_at ?? null, 6 * 3600_000) }
  }

  search(q: string, limit = 25) {
    const like = `%${q.trim()}%`
    const players = this.d.db.prepare('SELECT id, full_name AS name, position, team, league, is_prospect_of AS prospectOf, birth_date AS birthDate FROM hk_players WHERE full_name LIKE ? ORDER BY (team IS NOT NULL) DESC, full_name LIMIT ?').all(like, limit) as Row[]
    const teams = this.d.db.prepare('SELECT abbrev, name FROM hk_teams WHERE name LIKE ? OR abbrev LIKE ? LIMIT 8').all(like, like) as Row[]
    const ranked = this.d.db.prepare('SELECT DISTINCT name, position, club, league, draft_year AS draftYear FROM hk_draft_rankings WHERE name LIKE ? LIMIT 10').all(like) as Row[]
    const picks = this.d.db.prepare('SELECT d.year, d.overall, d.team, d.name, coalesce(d.player_id, (SELECT p.id FROM hk_players p WHERE p.draft_year = d.year AND p.draft_overall = d.overall LIMIT 1)) AS playerId FROM hk_draft_picks d WHERE d.name LIKE ? ORDER BY d.year DESC LIMIT 10').all(like) as Row[]
    return { players, teams, ranked, picks }
  }

  async player(id: number, o: { refresh?: boolean } = {}) {
    let p = this.d.db.prepare('SELECT * FROM hk_players WHERE id = ?').get(id) as Row | undefined
    if (!p || !p.profile_at || o.refresh) {
      try {
        await this.loadProfile(id)
      } catch (e) {
        if (!p) throw new Error(`No player ${id} (${e instanceof Error ? e.message : String(e)}).`)
      }
      p = this.d.db.prepare('SELECT * FROM hk_players WHERE id = ?').get(id) as Row
    }
    const seasons = this.d.db.prepare('SELECT * FROM hk_player_seasons WHERE player_id = ? AND seq >= 0 ORDER BY season, game_type, seq').all(id) as Row[]
    const current = this.d.db.prepare("SELECT * FROM hk_player_seasons WHERE player_id = ? AND league = 'NHL' AND seq = -1 ORDER BY season DESC LIMIT 1").get(id) as Row | undefined
    const adv = (this.d.db.prepare('SELECT season, situation, data, retrieved_at FROM hk_advanced WHERE player_id = ? ORDER BY season DESC').all(id) as { season: number; situation: string; data: string; retrieved_at: string }[]).map((r) => {
      const x = J<Record<string, number | null>>(r.data, {})
      const on = { icetime: x.icetime ?? 0, cf: x.OnIce_F_shotAttempts ?? 0, ca: x.OnIce_A_shotAttempts ?? 0, ff: x.OnIce_F_unblockedShotAttempts ?? 0, fa: x.OnIce_A_unblockedShotAttempts ?? 0, xgf: x.OnIce_F_xGoals ?? 0, xga: x.OnIce_A_xGoals ?? 0, gf: x.OnIce_F_goals ?? 0, ga: x.OnIce_A_goals ?? 0, sf: x.OnIce_F_shotsOnGoal ?? 0, sa: x.OnIce_A_shotsOnGoal ?? 0, hdf: x.OnIce_F_highDangerShots ?? 0, hda: x.OnIce_A_highDangerShots ?? 0 }
      return { season: r.season, situation: r.situation, retrievedAt: r.retrieved_at, toiMin: (x.icetime ?? 0) / 60, gp: x.games_played, ixG: x.I_F_xGoals, goals: x.I_F_goals, points: x.I_F_points, p60: per60(x.I_F_points ?? 0, x.icetime ?? 0), hdShots: x.I_F_highDangerShots, ...onIceMetrics(on) }
    })
    const notes = this.d.db.prepare('SELECT * FROM hk_notes WHERE player_id = ? ORDER BY retrieved_at DESC').all(id) as Row[]
    const contracts = this.d.db.prepare('SELECT * FROM hk_contracts WHERE player_id = ? ORDER BY id DESC').all(id) as Row[]
    const career = this.careerSeasons(id)
    const proj = prospectScore((p.birth_date as string) ?? null, career, this.nhleOverrides())
    return {
      player: p,
      seasons,
      current: current ?? null,
      advanced: adv,
      notes: { statistical: notes.filter((x) => x.kind === 'statistical'), external: notes.filter((x) => x.kind === 'external'), jarvis: notes.filter((x) => x.kind === 'jarvis') },
      contracts,
      projection: proj,
      transactions: this.d.db.prepare('SELECT * FROM hk_transactions WHERE player_id = ? ORDER BY id DESC').all(id) as Row[],
      followed: this.followed('player', String(id)),
      sources: [{ what: 'Biography and career', source: 'NHL', retrievedAt: (p.profile_at as string) ?? (p.retrieved_at as string) }, ...(adv.length ? [{ what: 'Advanced stats', source: 'MoneyPuck.com', retrievedAt: adv[0].retrievedAt }] : [])],
      metrics: METRICS
    }
  }

  team(abbrev: string) {
    const season = this.season()
    const t = this.d.db.prepare('SELECT * FROM hk_teams WHERE abbrev = ?').get(abbrev) as Row | undefined
    if (!t) throw new Error(`No team ${abbrev}.`)
    const roster = this.d.db.prepare("SELECT p.id, p.full_name AS name, p.position, p.shoots, p.sweater, p.birth_date AS birthDate, s.gp, s.g, s.a, s.pts, s.plus_minus AS pm, s.toi_per_game AS toi, s.save_pct AS sv, s.gaa FROM hk_players p LEFT JOIN hk_player_seasons s ON s.player_id = p.id AND s.season = ? AND s.league = 'NHL' AND s.seq = -1 WHERE p.team = ? AND p.league = 'NHL' ORDER BY CASE p.position WHEN 'G' THEN 2 WHEN 'D' THEN 1 ELSE 0 END, s.pts DESC").all(season, abbrev) as Row[]
    const prospects = this.d.db.prepare('SELECT id, full_name AS name, position, birth_date AS birthDate FROM hk_players WHERE is_prospect_of = ? ORDER BY full_name').all(abbrev) as Row[]
    const lines = this.teamLines(season)
    const me = lines.find((x) => x.team === abbrev)
    const ts = this.d.db.prepare('SELECT * FROM hk_team_seasons WHERE team = ? ORDER BY season DESC').all(abbrev) as Row[]
    const moves = this.d.db.prepare('SELECT * FROM hk_transactions WHERE from_team = ? OR to_team = ? ORDER BY id DESC LIMIT 20').all(abbrev, abbrev) as Row[]
    return {
      team: t,
      roster,
      prospects,
      seasons: ts,
      moves,
      weaknesses: me ? weaknesses(me, lines) : [],
      line: me ?? null,
      followed: this.followed('team', abbrev),
      method: 'Weaknesses: areas where the team ranks in the bottom third of the league this season (NHL official stats and MoneyPuck 5v5 shares). A ranking, not a diagnosis of causes.'
    }
  }
  /** Two teams side by side on the same measures, each with its league rank (1 = best). */
  teamCompare(a: string, b: string) {
    const season = this.season()
    const lines = this.teamLines(season)
    const keys: { k: keyof TeamLine; label: string; better: 'high' | 'low'; fmt: 'pct' | 'num' }[] = [
      { k: 'gfpg', label: 'Goals for per game', better: 'high', fmt: 'num' },
      { k: 'gapg', label: 'Goals against per game', better: 'low', fmt: 'num' },
      { k: 'ppPct', label: 'Power play', better: 'high', fmt: 'pct' },
      { k: 'pkPct', label: 'Penalty kill', better: 'high', fmt: 'pct' },
      { k: 'sfpg', label: 'Shots for per game', better: 'high', fmt: 'num' },
      { k: 'sapg', label: 'Shots against per game', better: 'low', fmt: 'num' },
      { k: 'xgfPct', label: '5v5 expected-goals share', better: 'high', fmt: 'pct' },
      { k: 'cfPct', label: '5v5 shot-attempt share (Corsi)', better: 'high', fmt: 'pct' },
      { k: 'savePct', label: 'Team save %', better: 'high', fmt: 'pct' }
    ]
    const rank = (team: string, k: keyof TeamLine, better: 'high' | 'low') => {
      const vals = lines.filter((l) => typeof l[k] === 'number').sort((x, y) => (better === 'high' ? (y[k] as number) - (x[k] as number) : (x[k] as number) - (y[k] as number)))
      const i = vals.findIndex((l) => l.team === team)
      return i < 0 ? null : i + 1
    }
    const la = lines.find((l) => l.team === a)
    const lb = lines.find((l) => l.team === b)
    if (!la || !lb) throw new Error('Team statistics for this season are not loaded yet.')
    return {
      season,
      of: lines.length,
      rows: keys.map((x) => ({ label: x.label, fmt: x.fmt, better: x.better, a: la[x.k], b: lb[x.k], rankA: rank(a, x.k, x.better), rankB: rank(b, x.k, x.better) })),
      method: 'NHL official team statistics and MoneyPuck 5v5 shares, this season; rank 1 = best in the league.'
    }
  }
  teamLines(season: number): TeamLine[] {
    const ts = this.d.db.prepare('SELECT * FROM hk_team_seasons WHERE season = ?').all(season) as Row[]
    return ts.map((r) => {
      const a = J<Record<string, number | null>>((this.d.db.prepare("SELECT data FROM hk_team_advanced WHERE team = ? AND season = ? AND situation = '5on5'").get(r.team, season) as { data: string } | undefined)?.data, {})
      const all = J<Record<string, number | null>>((this.d.db.prepare("SELECT data FROM hk_team_advanced WHERE team = ? AND season = ? AND situation = 'all'").get(r.team, season) as { data: string } | undefined)?.data, {})
      const gp = Number(r.gp) || 1
      return { team: String(r.team), gfpg: n(r.gf) !== null ? Number(r.gf) / gp : null, gapg: n(r.ga) !== null ? Number(r.ga) / gp : null, ppPct: n(r.pp_pct), pkPct: n(r.pk_pct), sfpg: n(r.shots_for_pg), sapg: n(r.shots_against_pg), xgfPct: a.xgfPct ?? null, cfPct: a.cfPct ?? null, savePct: all.sa && all.ga !== null && all.ga !== undefined ? 1 - (all.ga as number) / (all.sa as number) : null }
    })
  }

  /** Prospects in NHL organisations, ranked by the JARVIS projection, with filters and flags. */
  prospects(o: { position?: string; shoots?: string; league?: string; team?: string; flag?: 'sleeper' | 'breakout' | 'underrated' | 'overrated'; limit?: number } = {}) {
    type PRow = {
      id: number
      name: string
      position: string | null
      shoots: string | null
      birthDate: string | null
      country: string | null
      org: string
      draftYear: number | null
      draftOverall: number | null
      draftRound: number | null
      heightIn: number | null
      weightLb: number | null
      headshot: string | null
    }
    const rows = this.d.db
      .prepare(
        'SELECT id, full_name AS name, position, shoots, birth_date AS birthDate, birth_country AS country, is_prospect_of AS org, draft_year AS draftYear, draft_overall AS draftOverall, draft_round AS draftRound, height_in AS heightIn, weight_lb AS weightLb, headshot FROM hk_players WHERE is_prospect_of IS NOT NULL'
      )
      .all() as PRow[]
    const scored = rows.map((r) => {
      const career = this.careerSeasons(r.id)
      const proj = prospectScore(r.birthDate ?? null, career, this.nhleOverrides())
      const nonNhl = career.filter((s) => s.league !== 'NHL' && s.gp >= 15).sort((a, b) => a.season - b.season)
      const b = nonNhl.length >= 2 ? breakout(nonNhl[nonNhl.length - 2], nonNhl[nonNhl.length - 1]) : { breakout: false, change: null }
      const latest = nonNhl[nonNhl.length - 1] ?? null
      // Development graph: points per game in his main league each season (10+ games), oldest first.
      const trend = career
        .filter((s) => s.league !== 'NHL' && s.gp >= 10)
        .sort((a, c) => a.season - c.season || c.gp - a.gp)
        .filter((s, i, arr) => i === arr.findIndex((x) => x.season === s.season))
        .slice(-5)
        .map((s) => ({ season: s.season, league: s.league, ppg: s.pts / s.gp }))
      return { ...r, projection: proj, breakout: b.breakout, ppgChange: b.change, latest, trend }
    })
    const ranked = scored.filter((x) => x.projection.score !== null).sort((a, b) => b.projection.score! - a.projection.score!)
    ranked.forEach((x, i) => ((x as { jarvisRank?: number }).jarvisRank = i + 1))
    const total = ranked.length
    let out = ranked as (typeof ranked[number] & { jarvisRank?: number; flag?: string })[]
    // Flags compare JARVIS's rank with draft position, which only means something once most prospects are profiled.
    const coverage = rows.length ? total / rows.length : 0
    for (const x of coverage >= 0.6 ? out : []) {
      const pick = x.draftOverall ?? null
      if (pick && x.jarvisRank) {
        const expected = Math.round((pick / 224) * total)
        if (x.jarvisRank < expected * 0.5 && pick > 64) x.flag = 'underrated'
        else if (x.jarvisRank > expected * 2 && pick <= 32) x.flag = 'overrated'
      }
      if (!x.flag && (!pick || pick > 100) && x.jarvisRank && x.jarvisRank <= Math.max(25, total * 0.15)) x.flag = 'sleeper'
    }
    if (o.position) out = out.filter((x) => (o.position === 'F' ? ['C', 'L', 'R', 'LW', 'RW'].includes(String(x.position)) : String(x.position).startsWith(o.position!)))
    if (o.shoots) out = out.filter((x) => x.shoots === o.shoots)
    if (o.league) out = out.filter((x) => x.latest?.league.toLowerCase() === o.league!.toLowerCase())
    if (o.team) out = out.filter((x) => x.org === o.team)
    if (o.flag === 'breakout') out = out.filter((x) => x.breakout)
    else if (o.flag) out = out.filter((x) => x.flag === o.flag)
    return { rows: out.slice(0, o.limit ?? 200), total, unranked: scored.length - ranked.length, flagsReady: coverage >= 0.6, coverage, method: 'JARVIS projection (not a scouting opinion): NHL-equivalent points per 82 games from the latest 15+ game season, using approximate league equivalency factors, adjusted for age. Underrated = JARVIS ranks them well ahead of where they were drafted (after round 2); overrated = a first-rounder ranked far behind; sleeper = late or undrafted but in JARVIS’s top 15%. Statistical only: skating, hockey sense and defence are not measured.' }
  }

  /** The next draft: Central Scouting lists (external opinion), eligibility, and a labelled JARVIS mock draft. */
  draft(year?: number) {
    const upcoming = nextDraftYear(this.now())
    const y = year ?? (this.d.db.prepare('SELECT max(draft_year) AS y FROM hk_draft_rankings').get() as { y: number | null }).y ?? upcoming
    const day = (this.d.db.prepare('SELECT max(day) AS d FROM hk_draft_rankings WHERE draft_year = ?').get(y) as { d: string | null }).d
    const rows = day ? (this.d.db.prepare('SELECT * FROM hk_draft_rankings WHERE draft_year = ? AND day = ? ORDER BY category, coalesce(final_rank, midterm_rank)').all(y, day) as Row[]) : []
    const lists: Record<string, Row[]> = {}
    for (const r of rows) (lists[String(r.category)] ??= []).push({ ...r, eligible: r.birth_date ? draftEligible(String(r.birth_date), y) : null, age: r.birth_date ? draftAge(String(r.birth_date), y) : null })
    // Mock draft: picks in reverse order of the current standings (no lottery simulated), best available by
    // interleaving the two skater lists by rank. A JARVIS projection, labelled.
    const order = [...this.standings().rows].reverse().map((t) => String(t.team))
    const na = (lists['north-american-skater'] ?? []).filter((x) => x.final_rank ?? x.midterm_rank)
    const intl = (lists['international-skater'] ?? []).filter((x) => x.final_rank ?? x.midterm_rank)
    const pool: Row[] = []
    for (let i = 0; pool.length < 32 && (i < na.length || i < Math.ceil(intl.length / 2)); i++) {
      if (na[i]) pool.push(na[i])
      if (i % 2 === 1 && intl[Math.floor(i / 2)]) pool.push(intl[Math.floor(i / 2)])
    }
    // A mock draft only for the upcoming draft (never for one that has already happened).
    const mock = y === upcoming && pool.length ? order.slice(0, 32).map((team, i) => ({ pick: i + 1, team, prospect: pool[i] ?? null })) : []
    const notice = y < upcoming ? `NHL Central Scouting has not published rankings for the ${upcoming} draft yet. Showing its latest lists (${y} draft, which has taken place — results under Past drafts). JARVIS checks daily.` : !rows.length ? `No Central Scouting rankings stored for the ${y} draft yet.` : null
    const history = this.d.db.prepare('SELECT year, count(*) AS picks, sum(player_id IS NOT NULL) AS withIds FROM hk_draft_picks GROUP BY year ORDER BY year DESC').all() as Row[]
    return { year: y, upcoming, notice, day, lists, mock, history, method: 'Rankings: NHL Central Scouting (external opinion), as published on the date shown. Mock draft: JARVIS projection — teams in reverse order of today’s standings (the lottery is not simulated), taking the best-ranked available prospect, alternating the North American and International lists 2:1. Not a prediction of what teams will do.' }
  }

  draftClass(year: number) {
    const picks = this.d.db.prepare('SELECT d.year, d.overall, d.round, d.team, d.name, d.position, d.country, d.amateur_club, d.amateur_league, coalesce(d.player_id, (SELECT p.id FROM hk_players p WHERE p.draft_year = d.year AND p.draft_overall = d.overall LIMIT 1)) AS player_id FROM hk_draft_picks d WHERE d.year = ? ORDER BY d.overall').all(year) as { year: number; overall: number; round: number; team: string; name: string; position: string; country: string; amateur_club: string; amateur_league: string; player_id: number | null }[]
    // How the class has turned out, from NHL games played (available for picks whose profiles are loaded).
    const out = picks.map((p) => {
      const nhl = p.player_id ? (this.d.db.prepare("SELECT sum(gp) AS gp, sum(pts) AS pts FROM hk_player_seasons WHERE player_id = ? AND league = 'NHL' AND game_type = 2 AND seq >= 0").get(p.player_id) as { gp: number | null; pts: number | null }) : null
      return { ...p, nhlGp: nhl?.gp ?? null, nhlPts: nhl?.pts ?? null }
    })
    return { year, picks: out, note: 'NHL games/points are counted for picks whose NHL profile is loaded; others show “—”.' }
  }

  /** Compare players, optionally era-adjusted to 3.0 goals per team-game. */
  async compare(ids: number[], o: { eraAdjust?: boolean } = {}) {
    const players = await Promise.all(ids.slice(0, 4).map((id) => this.player(id)))
    const gpgCache = new Map<number, number | null>()
    const gpg = async (season: number) => {
      if (gpgCache.has(season)) return gpgCache.get(season)!
      let v: number | null = null
      try {
        const t = await this.nhl.teamSeason(season)
        const gf = t.rows.reduce((s, r) => s + Number(r.goalsFor ?? 0), 0)
        const gp = t.rows.reduce((s, r) => s + Number(r.gamesPlayed ?? 0), 0)
        v = gp ? gf / gp : null
      } catch {
        v = null
      }
      gpgCache.set(season, v)
      return v
    }
    const rows = []
    for (const p of players) {
      const nhl = p.seasons.filter((s) => s.league === 'NHL' && s.game_type === 2)
      const totals = { gp: 0, g: 0, a: 0, pts: 0, adjPts: 0 }
      let adjKnown = true
      for (const s of nhl) {
        totals.gp += Number(s.gp ?? 0)
        totals.g += Number(s.g ?? 0)
        totals.a += Number(s.a ?? 0)
        totals.pts += Number(s.pts ?? 0)
        if (o.eraAdjust) {
          const env = await gpg(Number(s.season))
          if (env === null) adjKnown = false
          totals.adjPts += env ? eraAdjust(Number(s.pts ?? 0), env) : Number(s.pts ?? 0)
        }
      }
      const best = [...nhl].sort((a, b) => Number(b.pts ?? 0) - Number(a.pts ?? 0))[0] ?? null
      rows.push({ id: p.player.id, name: p.player.full_name, position: p.player.position, birthDate: p.player.birth_date, nhl: totals, ppg: totals.gp ? totals.pts / totals.gp : null, adjustedPpg: o.eraAdjust && totals.gp ? totals.adjPts / totals.gp : null, adjustmentComplete: adjKnown, best, advanced: p.advanced.find((x) => x.situation === '5on5') ?? null, projection: p.projection })
    }
    return { rows, method: o.eraAdjust ? 'Era adjustment scales each season’s points to 3.0 goals per team-game using that season’s league scoring (NHL team totals). It does not adjust for roster size, schedule length, ice time or competition — an approximation.' : 'Raw NHL regular-season totals; advanced stats from MoneyPuck (5v5, latest season).' }
  }

  async trade(a: TradeSide & { playerIds?: number[] }, b: TradeSide & { playerIds?: number[] }, o: { narrative?: boolean } = {}) {
    const season = this.season()
    const load = async (side: TradeSide & { playerIds?: number[] }): Promise<TradeSide> => {
      const players = []
      for (const id of side.playerIds ?? side.players.map((p) => p.id)) {
        const v = await this.player(id)
        const cur = (v.seasons.filter((s) => s.league === 'NHL' && s.game_type === 2).sort((x, y) => Number(y.season) - Number(x.season))[0] ?? v.current) as Row | null
        const c = v.contracts[0] as Row | undefined
        const given = side.players.find((p) => p.id === id)
        const adv = v.advanced.find((x) => x.situation === '5on5')
        players.push({ id, name: String(v.player.full_name), position: String(v.player.position ?? ''), age: v.player.birth_date ? (this.now().getTime() - Date.parse(String(v.player.birth_date))) / (365.2425 * DAY) : null, gp: Number(cur?.gp ?? 0), pts: Number(cur?.pts ?? 0), toiSec: Number(cur?.toi_per_game ?? 0) * Number(cur?.gp ?? 0), xgfPct: adv?.xgfPct ?? null, savePct: n(cur?.save_pct), capHit: given?.capHit ?? (c ? Number(c.cap_hit) : null), years: given?.years ?? (c ? Number(c.years) : null) })
      }
      // Pick positions from the current standings when the year is this season's draft.
      const order = [...this.standings().rows].reverse().map((t) => String(t.team))
      const picks = side.picks.map((p) => ({ ...p, expectedOverall: p.expectedOverall ?? (p.year === nextDraftYear(this.now()) && order.indexOf(side.team) >= 0 ? (p.round - 1) * 32 + order.indexOf(side.team) + 1 : null) }))
      return { team: side.team, players, picks }
    }
    const A = await load(a)
    const B = await load(b)
    const ev = evaluateTrade(A, B)
    let narrative: string | null = null
    if (o.narrative && this.d.complete && this.d.aiReady?.()) narrative = await this.d.complete({ system: 'You are a hockey front-office analyst. From the structured evaluation only, write 4–6 sentences: the case for each side, the main risks, and what information is missing. Do not invent statistics, contracts or injuries.', prompt: JSON.stringify(ev), maxTokens: 500 }).catch(() => null)
    return { ...ev, season, narrative, narrativeBy: narrative ? 'AI-written from the evaluation above' : null }
  }

  /** League leaders for an advanced metric (MoneyPuck 5v5, minimum ice time). */
  analytics(metric: 'xgfPct' | 'cfPct' | 'ffPct' | 'pdo' | 'p60' | 'ixG' | 'hdcfPct', o: { minToiMin?: number; position?: string; limit?: number } = {}) {
    const season = this.season()
    const rows = this.d.db.prepare("SELECT a.player_id, a.data, a.retrieved_at, p.full_name AS name, p.position, p.team FROM hk_advanced a JOIN hk_players p ON p.id = a.player_id WHERE a.season = ? AND a.situation = '5on5'").all(season) as { player_id: number; data: string; retrieved_at: string; name: string; position: string; team: string }[]
    const out = rows
      .map((r) => {
        const x = J<Record<string, number | null>>(r.data, {})
        const m = onIceMetrics({ icetime: x.icetime ?? 0, cf: x.OnIce_F_shotAttempts ?? 0, ca: x.OnIce_A_shotAttempts ?? 0, ff: x.OnIce_F_unblockedShotAttempts ?? 0, fa: x.OnIce_A_unblockedShotAttempts ?? 0, xgf: x.OnIce_F_xGoals ?? 0, xga: x.OnIce_A_xGoals ?? 0, gf: x.OnIce_F_goals ?? 0, ga: x.OnIce_A_goals ?? 0, sf: x.OnIce_F_shotsOnGoal ?? 0, sa: x.OnIce_A_shotsOnGoal ?? 0, hdf: x.OnIce_F_highDangerShots ?? 0, hda: x.OnIce_A_highDangerShots ?? 0 })
        const v = metric === 'p60' ? per60(x.I_F_points ?? 0, x.icetime ?? 0) : metric === 'ixG' ? x.I_F_xGoals : m[metric]
        return { id: r.player_id, name: r.name, position: r.position, team: r.team, toiMin: (x.icetime ?? 0) / 60, value: v ?? null, retrievedAt: r.retrieved_at }
      })
      .filter((r) => r.value !== null && r.toiMin >= (o.minToiMin ?? 200) && (!o.position || (o.position === 'F' ? r.position !== 'D' && r.position !== 'G' : r.position === o.position)))
      .sort((a, b) => b.value! - a.value!)
    return { metric: METRICS.find((m) => m.id === metric) ?? null, season, rows: out.slice(0, o.limit ?? 50), source: 'MoneyPuck.com (5v5), minimum ice time applied', asOf: rows[0]?.retrieved_at ?? null }
  }

  /** History: the stored record first (drafts, seasons), then cited web research. */
  async history(q: string) {
    const local = this.search(q, 10)
    let web: { title: string; url: string; content: string; published: string | null }[] = []
    let note: string | null = null
    if (this.d.research && this.d.researchAvailable?.()) web = (await this.d.research(`${q} hockey history`).catch(() => [])).slice(0, 6)
    else note = 'Web research needs a Tavily key (Settings → AI Providers); only JARVIS’s stored records are shown.'
    return { local, web, note }
  }

  tactics() {
    return TACTICS
  }

  findings(limit = 50) {
    return this.d.db.prepare('SELECT * FROM hk_findings ORDER BY id DESC LIMIT ?').all(limit) as Row[]
  }
  transactions(limit = 50) {
    return this.d.db.prepare('SELECT * FROM hk_transactions ORDER BY id DESC LIMIT ?').all(limit) as Row[]
  }
  news(limit = 30) {
    return this.d.db.prepare("SELECT * FROM hk_notes WHERE subject = 'news' ORDER BY coalesce(published_at, retrieved_at) DESC LIMIT ?").all(limit) as Row[]
  }
  researchStatus() {
    return { lastCycle: J<{ at: string; summary: string[] } | null>(this.kv('lastCycle'), null), gaps: this.gaps(), counts: this.counts(), sources: this.sources(), findings: this.findings(30), transactions: this.transactions(20), news: this.news(15) }
  }

  addNote(o: { playerId?: number | null; team?: string | null; kind: 'external' | 'statistical'; title: string; body: string; source: string; url?: string | null; publishedAt?: string | null }) {
    if (o.kind === 'external' && !o.source.trim()) throw new Error('External scouting notes need their source.')
    this.d.db.prepare('INSERT INTO hk_notes (player_id, team, kind, title, body, source, url, published_at, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(o.playerId ?? null, o.team ?? null, o.kind, o.title.slice(0, 200), o.body.slice(0, 4000), o.source.slice(0, 200), o.url ?? null, o.publishedAt ?? null, this.iso())
    this.d.changed?.()
  }
  addContract(o: { playerId: number; capHit: number; years: number; expires?: number | null; status?: string | null; source: string; url?: string | null }) {
    if (!o.source.trim()) throw new Error('A contract needs its source (e.g. a team announcement or PuckPedia).')
    this.d.db.prepare("INSERT INTO hk_contracts (player_id, cap_hit, years, expires, status, source, url, entered_by, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?)").run(o.playerId, o.capHit, o.years, o.expires ?? null, o.status ?? null, o.source, o.url ?? null, this.iso())
    this.d.changed?.()
  }

  /** A JARVIS scouting summary for a player, from the stored statistics only (labelled AI-written). */
  async scoutingSummary(id: number) {
    if (!this.d.complete || !this.d.aiReady?.()) throw new Error('A written summary needs an AI provider.')
    const v = await this.player(id)
    const text = await this.d.complete({ system: 'You write a short JARVIS statistical profile of a hockey player from the data given ONLY. Never describe skating, hands, hockey sense, defence or physicality — those need observation and are not in the data. Say what the numbers show, the development trend across seasons/leagues, and what is unknown. 120–180 words.', prompt: JSON.stringify({ player: v.player, seasons: v.seasons.slice(-12), advanced: v.advanced.slice(0, 3), projection: v.projection }), maxTokens: 450 })
    this.d.db.prepare("INSERT INTO hk_notes (player_id, kind, title, body, source, retrieved_at, confidence) VALUES (?, 'jarvis', 'JARVIS statistical profile', ?, 'JARVIS (AI-written from the stored statistics)', ?, 'projection')").run(id, text.trim().slice(0, 4000), this.iso())
    this.d.changed?.()
    return text
  }

  // ================================================================ personal hockey (separate, private)
  me() {
    const r = this.d.db.prepare('SELECT data, updated_at FROM hk_me WHERE id = 1').get() as { data: string; updated_at: string } | undefined
    return {
      profile: r ? { ...EMPTY_PERSONAL, ...J<PersonalHockey>(r.data, EMPTY_PERSONAL) } : null,
      games: this.d.db.prepare('SELECT * FROM hk_me_games ORDER BY date DESC, id DESC').all() as Row[],
      goals: this.d.db.prepare('SELECT * FROM hk_me_goals ORDER BY status, id DESC').all() as Row[],
      log: this.d.db.prepare('SELECT * FROM hk_me_log ORDER BY at DESC LIMIT 100').all() as Row[],
      reports: this.d.db.prepare('SELECT * FROM hk_me_reports ORDER BY at DESC').all() as Row[],
      totals: this.d.db.prepare('SELECT count(*) AS gp, sum(goals) AS g, sum(assists) AS a, sum(shots) AS s FROM hk_me_games').get() as Row
    }
  }
  saveMe(p: PersonalHockey): void {
    this.d.db.prepare('INSERT INTO hk_me (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(JSON.stringify({ ...EMPTY_PERSONAL, ...p }), this.iso())
    this.d.changed?.()
  }
  addGame(g: { date: string; opponent?: string; result?: string | null; goals?: number | null; assists?: number | null; shots?: number | null; plusMinus?: number | null; toiMin?: number | null; saves?: number | null; shotsAgainst?: number | null; notes?: string; selfRating?: number | null }): number {
    const id = Number(this.d.db.prepare('INSERT INTO hk_me_games (date, opponent, result, goals, assists, shots, plus_minus, toi_min, saves, shots_against, notes, self_rating, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(g.date, g.opponent ?? '', g.result ?? null, g.goals ?? null, g.assists ?? null, g.shots ?? null, g.plusMinus ?? null, g.toiMin ?? null, g.saves ?? null, g.shotsAgainst ?? null, g.notes ?? '', g.selfRating ?? null, this.iso()).lastInsertRowid)
    this.d.changed?.()
    return id
  }
  deleteGame(id: number): void {
    this.d.db.prepare('DELETE FROM hk_me_games WHERE id = ?').run(id)
    this.d.changed?.()
  }
  addGoal(skill: string, goal: string, target?: string | null): number {
    const id = Number(this.d.db.prepare('INSERT INTO hk_me_goals (skill, goal, target, created_at) VALUES (?, ?, ?, ?)').run(skill, goal, target ?? null, this.iso()).lastInsertRowid)
    this.d.changed?.()
    return id
  }
  setGoal(id: number, status: 'active' | 'done' | 'dropped'): void {
    this.d.db.prepare('UPDATE hk_me_goals SET status = ? WHERE id = ?').run(status, id)
    this.d.changed?.()
  }
  addLog(kind: 'training' | 'note' | 'equipment', text: string, goalId?: number | null, rating?: number | null): void {
    this.d.db.prepare('INSERT INTO hk_me_log (at, kind, text, goal_id, rating) VALUES (?, ?, ?, ?, ?)').run(this.iso(), kind, text.slice(0, 2000), goalId ?? null, rating ?? null)
    this.d.changed?.()
  }
  /** A development report from a watched video: observed actions kept apart from coaching judgments. */
  saveReport(r: { videoId: number | null; title: string; observed: string[]; judgments: string[]; drills: string[]; by: string }): number {
    const id = Number(this.d.db.prepare('INSERT INTO hk_me_reports (at, video_id, title, observed, judgments, drills, by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(this.iso(), r.videoId, r.title, JSON.stringify(r.observed), JSON.stringify(r.judgments), JSON.stringify(r.drills), r.by).lastInsertRowid)
    this.d.changed?.()
    return id
  }
  /** Short context about the user's own hockey for the assistant (only what they recorded). */
  personalContext(): string | null {
    const m = this.me()
    if (!m.profile && !m.games.length) return null
    const p = m.profile
    return `The user's own hockey (recorded by them): ${p ? [p.position && `position ${p.position}`, p.shoots && `shoots ${p.shoots}`, p.team && `team ${p.team}`, p.league && `league ${p.league}`, p.style && `style: ${p.style}`].filter(Boolean).join(', ') : 'no profile'}; ${m.games.length} game(s) logged (${m.totals.g ?? 0} G, ${m.totals.a ?? 0} A); active goals: ${m.goals.filter((g) => g.status === 'active').map((g) => `${g.skill}: ${g.goal}`).join('; ') || 'none'}.`
  }
}
