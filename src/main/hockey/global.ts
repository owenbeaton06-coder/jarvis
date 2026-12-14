// HOCKEY INTELLIGENCE 2.0 — the global layer: the league registry (a table, so competitions are added
// without a rebuild), syncing each league from its connected provider (NHL schedule, Liiga, HockeyTech
// with a league-issued key, Wikidata for identity and branding), cross-league identity links, the
// global player directory with filters, league pages, Profile 2.0 and global search. What a league lacks
// is reported per league ("coverage"), never filled with placeholders.
import type Database from 'better-sqlite3'
import { draftEligible, nextDraftYear, seasonLabel } from '@shared/hockey'
import { LEAGUE_SEED, countryName, iso2, leagueAdjusted, leagueIdOf, type LeagueSeed } from '@shared/hockeyLeagues'
import { HockeyHttp, HockeyTechProvider, LiigaProvider, SourceError, WikidataProvider } from './providers'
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
/** Case- and accent-insensitive name key for identity matching. */
export const nameKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')

export interface GlobalDeps {
  db: Database.Database
  http: HockeyHttp
  base: HockeyService
  /** HockeyTech keys by league id (from the Keychain-backed vault). */
  keys?: () => Record<string, string>
  setKeys?: (k: Record<string, string>) => void
}

export interface LeagueRow {
  id: string
  name: string
  short: string
  region: string
  country: string | null
  level: string
  tier: number | null
  format: string
  aliases: string[]
  nhle: number | null
  provider: string
  config: Record<string, string>
  wikidata: string | null
  logo: string | null
  logo_source: string | null
  logo_license: string | null
  website: string | null
  founded: string | null
  teams_count: number | null
  info_at: string | null
  builtin: number
  enabled: number
}

export interface DirectoryFilter {
  q?: string
  league?: string
  team?: string
  position?: 'F' | 'C' | 'L' | 'R' | 'D' | 'G'
  nationality?: string
  ageMin?: number
  ageMax?: number
  draftEligible?: number
  minGp?: number
  minPts?: number
  minPpg?: number
  status?: 'active' | 'prospect' | 'historical'
  sort?: 'pts' | 'ppg' | 'g' | 'age' | 'name' | 'adjusted'
  limit?: number
  offset?: number
}

export class HockeyGlobal {
  readonly liiga: LiigaProvider
  readonly wikidata: WikidataProvider
  constructor(private d: GlobalDeps) {
    this.liiga = new LiigaProvider(d.http)
    this.wikidata = new WikidataProvider(d.http)
  }
  private get db() {
    return this.d.db
  }
  private iso() {
    return this.d.base.iso()
  }

  // ================================================================ registry
  /** Insert built-in leagues that are missing; refresh built-in aliases (user changes to other fields stay). */
  seed(): void {
    const ins = this.db.prepare(
      'INSERT OR IGNORE INTO hk_leagues (id, name, short, region, country, level, tier, format, aliases, nhle, provider, config, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
    )
    const upd = this.db.prepare('UPDATE hk_leagues SET aliases = ? WHERE id = ? AND builtin = 1')
    this.db.transaction(() => {
      for (const l of LEAGUE_SEED) {
        ins.run(l.id, l.name, l.short, l.region, l.country, l.level, l.tier, l.format, JSON.stringify(l.aliases), l.nhle, l.provider, JSON.stringify(l.config ?? {}), this.iso())
        upd.run(JSON.stringify(l.aliases), l.id)
      }
    })()
  }
  registry(): LeagueRow[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM hk_leagues ORDER BY CASE region WHEN 'north-america' THEN 0 WHEN 'eurasia' THEN 1 WHEN 'europe' THEN 2 ELSE 3 END, CASE level WHEN 'pro' THEN 0 WHEN 'junior' THEN 1 WHEN 'college' THEN 2 ELSE 3 END, coalesce(tier, 9), builtin DESC, name"
        )
        .all() as Row[]
    ).map((r) => ({ ...(r as unknown as LeagueRow), aliases: J<string[]>(r.aliases, []), config: J<Record<string, string>>(r.config, {}) }))
  }
  leagueRow(id: string): LeagueRow {
    const l = this.registry().find((x) => x.id === id)
    if (!l) throw new Error(`No league ${id}.`)
    return l
  }
  /** Registry id for a source's league name (NHL career rows use names like "J20 Nationell"). */
  idOf(name: string): string | null {
    return leagueIdOf(name, this.registry())
  }
  private aliasList(l: LeagueRow): string[] {
    return [...new Set([l.id, ...l.aliases])]
  }
  nhleMap(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const l of this.registry()) if (l.nhle !== null) for (const a of this.aliasList(l)) out[a] = l.nhle
    return out
  }

  /** Whether a league's provider can be used now, and why not. */
  providerStatus(l: LeagueRow): { connected: boolean; status: string } {
    if (l.provider === 'nhl' || l.provider === 'liiga') {
      const src = this.db.prepare('SELECT status, last_error, last_ok FROM hk_sources WHERE id = ?').get(l.provider) as { status: string; last_error: string | null; last_ok: string | null } | undefined
      return { connected: true, status: !src ? 'open public feed (not used yet)' : src.status === 'ok' ? 'open public feed — working' : `open public feed — last request failed (${src.last_error ?? 'error'})` }
    }
    if (l.provider === 'hockeytech') {
      const key = this.d.keys?.()[l.id]
      if (!key) return { connected: false, status: 'Needs a HockeyTech key issued by the league (none bundled). Data stays unavailable until you add one.' }
      const src = this.db.prepare('SELECT status, last_error FROM hk_sources WHERE id = ?').get(`hockeytech:${l.config.clientCode ?? ''}`) as { status: string; last_error: string | null } | undefined
      return {
        connected: true,
        status: !src ? 'key saved — not synced yet (connector unverified until the first sync)' : src.status === 'ok' ? 'key saved — syncing' : `key saved — last sync failed (${src.last_error ?? 'error'})`
      }
    }
    return { connected: false, status: 'No open data source is available for this league. Identity comes from Wikidata; statistics only from career records of players in the NHL database.' }
  }

  addLeague(o: {
    id: string
    name: string
    short?: string
    region: LeagueSeed['region']
    country?: string | null
    level: LeagueSeed['level']
    tier?: number | null
    aliases?: string[]
    nhle?: number | null
    provider?: 'hockeytech' | 'none'
    clientCode?: string
  }): LeagueRow {
    if (this.db.prepare('SELECT 1 FROM hk_leagues WHERE id = ?').get(o.id)) throw new Error(`A league with id ${o.id} already exists.`)
    this.db
      .prepare('INSERT INTO hk_leagues (id, name, short, region, country, level, tier, format, aliases, nhle, provider, config, builtin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
      .run(
        o.id,
        o.name,
        o.short ?? o.id,
        o.region,
        o.country ?? null,
        o.level,
        o.tier ?? null,
        o.level === 'international' ? 'Tournament' : 'Regular season and playoffs',
        JSON.stringify(o.aliases ?? []),
        o.nhle ?? null,
        o.provider ?? 'none',
        JSON.stringify(o.clientCode ? { clientCode: o.clientCode } : {}),
        this.iso()
      )
    return this.leagueRow(o.id)
  }
  updateLeague(id: string, p: { aliases?: string[]; nhle?: number | null; enabled?: boolean; provider?: string; clientCode?: string }): LeagueRow {
    const l = this.leagueRow(id)
    if (p.provider && !['nhl', 'liiga', 'hockeytech', 'none'].includes(p.provider)) throw new Error('Unknown provider.')
    if (p.provider === 'nhl' && id !== 'NHL') throw new Error('The NHL provider serves only the NHL.')
    if (p.provider === 'liiga' && id !== 'LIIGA') throw new Error('The Liiga provider serves only Liiga.')
    const config = { ...l.config, ...(p.clientCode !== undefined ? { clientCode: p.clientCode } : {}) }
    this.db
      .prepare('UPDATE hk_leagues SET aliases = ?, nhle = ?, enabled = ?, provider = ?, config = ? WHERE id = ?')
      .run(JSON.stringify(p.aliases ?? l.aliases), p.nhle === undefined ? l.nhle : p.nhle, p.enabled === undefined ? l.enabled : p.enabled ? 1 : 0, p.provider ?? l.provider, JSON.stringify(config), id)
    return this.leagueRow(id)
  }
  /** Save (or clear, with an empty key) a league's HockeyTech key in the Keychain-backed vault. */
  setLeagueKey(id: string, key: string): { connected: boolean; status: string } {
    const l = this.leagueRow(id)
    if (l.provider !== 'hockeytech') throw new Error(`${l.short} does not use a HockeyTech feed.`)
    if (!this.d.setKeys) throw new Error('Key storage is not available.')
    const all = { ...(this.d.keys?.() ?? {}) }
    if (key.trim()) all[id] = key.trim()
    else delete all[id]
    this.d.setKeys(all)
    return this.providerStatus(this.leagueRow(id))
  }

  // ================================================================ synchronisation
  /** NHL schedule: this week and last week (upcoming games and recent results). */
  async syncSchedule(): Promise<string> {
    const now = await this.d.base.nhl.scheduleWeek()
    const prev = now.previous ? await this.d.base.nhl.scheduleWeek(now.previous).catch(() => null) : null
    const up = this.db.prepare(
      "INSERT INTO hk_games (league, id, season, start, home, away, home_name, away_name, home_score, away_score, state, ending, venue, source, retrieved_at) VALUES ('NHL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nhl', ?) ON CONFLICT(league, id) DO UPDATE SET start = excluded.start, home_score = excluded.home_score, away_score = excluded.away_score, state = excluded.state, ending = excluded.ending, retrieved_at = excluded.retrieved_at"
    )
    let n = 0
    this.db.transaction(() => {
      for (const w of [prev, now])
        for (const g of w?.games ?? []) {
          if (g.gameType !== null && g.gameType !== 2 && g.gameType !== 3) continue
          up.run(g.id, g.season, g.start, g.home.abbrev, g.away.abbrev, g.home.name, g.away.name, g.home.score, g.away.score, g.state, g.ending, g.venue, w!.retrievedAt)
          n++
        }
    })()
    return `NHL schedule (${n} games)`
  }

  /** Liiga: standings and clubs, player totals, schedule and results; then identity links to the NHL database. */
  async syncLiiga(season = this.d.base.season()): Promise<string> {
    const st = await this.liiga.standings(season)
    const teamUp = this.db.prepare(
      "INSERT INTO hk_league_teams (league, key, name, logo, logo_dark, logo_source, country, source, retrieved_at) VALUES ('LIIGA', ?, ?, ?, ?, 'Liiga (liiga.fi)', 'FI', 'liiga', ?) ON CONFLICT(league, key) DO UPDATE SET name = excluded.name, logo = excluded.logo, logo_dark = excluded.logo_dark, logo_source = excluded.logo_source, active = 1, source = excluded.source, retrieved_at = excluded.retrieved_at"
    )
    const stUp = this.db.prepare(
      "INSERT INTO hk_league_standings (league, season, team_key, rank, gp, w, l, otw, otl, t, pts, gf, ga, pp_pct, pk_pct, source, retrieved_at) VALUES ('LIIGA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'liiga', ?) ON CONFLICT(league, season, team_key) DO UPDATE SET rank = excluded.rank, gp = excluded.gp, w = excluded.w, l = excluded.l, otw = excluded.otw, otl = excluded.otl, t = excluded.t, pts = excluded.pts, gf = excluded.gf, ga = excluded.ga, pp_pct = excluded.pp_pct, pk_pct = excluded.pk_pct, retrieved_at = excluded.retrieved_at"
    )
    this.db.transaction(() => {
      for (const t of st.rows) {
        teamUp.run(t.key, t.name, t.logo, t.logoDark, st.retrievedAt)
        stUp.run(season, t.key, t.rank, t.gp, t.w, t.l, t.otw, t.otl, t.t, t.pts, t.gf, t.ga, t.ppPct, t.pkPct, st.retrievedAt)
      }
    })()
    const pl = await this.liiga.players(season)
    this.storeLeaguePlayers(
      'LIIGA',
      'liiga',
      season,
      pl.rows.map((p) => ({ ...p, birthDate: null, shoots: null })),
      pl.retrievedAt
    )
    // Liiga marks under-20 players (it publishes no birth dates): kept for prospect discovery.
    const u20 = this.db.prepare("UPDATE hk_league_players SET u20 = ? WHERE league = 'LIIGA' AND ext_id = ?")
    this.db.transaction(() => pl.rows.forEach((p) => u20.run(p.u20 ? 1 : 0, p.id)))()
    let games = 0
    try {
      const g = await this.liiga.games(season)
      games = this.storeGames('LIIGA', 'liiga', season, g.rows, g.retrievedAt)
    } catch (e) {
      if (e instanceof SourceError && e.outage) throw e
    }
    const linked = this.linkPlayers('LIIGA')
    return `Liiga (${st.rows.length} clubs, ${pl.rows.length} players, ${games} games, ${linked} newly linked to NHL records)`
  }

  /** A HockeyTech league with a saved key: clubs, scorers and identity links. */
  async syncHockeyTech(id: string): Promise<string> {
    const l = this.leagueRow(id)
    const key = this.d.keys?.()[id]
    if (l.provider !== 'hockeytech' || !key || !l.config.clientCode) return `${l.short}: not connected`
    const ht = new HockeyTechProvider(this.d.http, key, l.config.clientCode)
    const s = await ht.currentSeason()
    if (!s) throw new SourceError(`hockeytech:${l.config.clientCode}`, 'No current season in the feed.')
    const season = this.d.base.season()
    const teams = await ht.teams(s.id)
    const up = this.db.prepare(
      "INSERT INTO hk_league_teams (league, key, name, city, logo, logo_source, source, retrieved_at) VALUES (?, ?, ?, ?, ?, 'HockeyTech (league feed)', 'hockeytech', ?) ON CONFLICT(league, key) DO UPDATE SET name = excluded.name, city = excluded.city, logo = excluded.logo, logo_source = excluded.logo_source, source = excluded.source, retrieved_at = excluded.retrieved_at"
    )
    for (const t of teams.rows) up.run(id, t.key, t.name, t.city, t.logo, teams.retrievedAt)
    const sc = await ht.scorers(s.id)
    this.storeLeaguePlayers(
      id,
      `hockeytech:${l.config.clientCode}`,
      season,
      sc.rows.map((p) => ({ ...p, team: p.team ?? '', status: 'active', shoots: null, toiAvg: null, gwg: null, xg: null })),
      sc.retrievedAt
    )
    const linked = this.linkPlayers(id)
    return `${l.short} (${teams.rows.length} clubs, ${sc.rows.length} players, ${linked} linked)`
  }

  private storeLeaguePlayers(
    league: string,
    source: string,
    season: number,
    rows: {
      id: string
      firstName: string
      lastName: string
      position: string | null
      shoots: string | null
      birthDate: string | null
      nationality: string | null
      team: string
      jersey: number | null
      headshot: string | null
      status: string
      gp: number | null
      g: number | null
      a: number | null
      pts: number | null
      pim: number | null
      pm: number | null
      shots: number | null
      toiAvg: number | null
      ppg: number | null
      shg: number | null
      gwg: number | null
      xg: number | null
    }[],
    at: string
  ): void {
    const pUp = this.db.prepare(
      'INSERT INTO hk_league_players (league, ext_id, first_name, last_name, full_name, position, shoots, birth_date, nationality, team_key, jersey, headshot, status, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(league, ext_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, full_name = excluded.full_name, position = COALESCE(excluded.position, hk_league_players.position), shoots = COALESCE(excluded.shoots, hk_league_players.shoots), birth_date = COALESCE(excluded.birth_date, hk_league_players.birth_date), nationality = COALESCE(excluded.nationality, hk_league_players.nationality), team_key = excluded.team_key, jersey = excluded.jersey, headshot = COALESCE(excluded.headshot, hk_league_players.headshot), status = excluded.status, retrieved_at = excluded.retrieved_at'
    )
    const sUp = this.db.prepare(
      'INSERT INTO hk_league_player_seasons (league, ext_id, season, team_key, gp, g, a, pts, pim, plus_minus, shots, toi_avg_sec, pp_goals, sh_goals, gw_goals, xg, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(league, ext_id, season, team_key) DO UPDATE SET gp = excluded.gp, g = excluded.g, a = excluded.a, pts = excluded.pts, pim = excluded.pim, plus_minus = excluded.plus_minus, shots = excluded.shots, toi_avg_sec = excluded.toi_avg_sec, pp_goals = excluded.pp_goals, sh_goals = excluded.sh_goals, gw_goals = excluded.gw_goals, xg = excluded.xg, retrieved_at = excluded.retrieved_at'
    )
    this.db.transaction(() => {
      for (const p of rows) {
        if (!p.id || !p.lastName) continue
        pUp.run(league, p.id, p.firstName, p.lastName, `${p.firstName} ${p.lastName}`.trim(), p.position, p.shoots, p.birthDate, p.nationality, p.team, p.jersey, p.headshot, p.status, source, at)
        sUp.run(league, p.id, season, p.team, p.gp, p.g, p.a, p.pts, p.pim, p.pm, p.shots, p.toiAvg, p.ppg, p.shg, p.gwg, p.xg, source, at)
      }
    })()
  }
  private storeGames(
    league: string,
    source: string,
    season: number,
    rows: { id: string; start: string; home: string; away: string; homeName: string; awayName: string; homeScore: number | null; awayScore: number | null; state: string; ending: string | null; venue: string | null }[],
    at: string
  ): number {
    const up = this.db.prepare(
      'INSERT INTO hk_games (league, id, season, start, home, away, home_name, away_name, home_score, away_score, state, ending, venue, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(league, id) DO UPDATE SET start = excluded.start, home_score = excluded.home_score, away_score = excluded.away_score, state = excluded.state, ending = excluded.ending, venue = COALESCE(excluded.venue, hk_games.venue), retrieved_at = excluded.retrieved_at'
    )
    this.db.transaction(() => {
      for (const g of rows) if (g.start) up.run(league, g.id, season, g.start, g.home, g.away, g.homeName, g.awayName, g.homeScore, g.awayScore, g.state, g.ending, g.venue, source, at)
    })()
    return rows.length
  }

  /**
   * Cross-league identity: link a league's players to NHL-database players. A link needs the same name
   * (accents and case ignored) and one confirming fact — the same birth date, or the same nationality plus
   * a career row in that league. Ambiguous names (two candidates) are never linked.
   */
  linkPlayers(league: string): number {
    const l = this.leagueRow(league)
    const aliases = this.aliasList(l)
    const cands = this.db.prepare('SELECT id, full_name, birth_date, birth_country FROM hk_players').all() as { id: number; full_name: string; birth_date: string | null; birth_country: string | null }[]
    const byName = new Map<string, typeof cands>()
    for (const c of cands) {
      const k = nameKey(c.full_name)
      byName.set(k, [...(byName.get(k) ?? []), c])
    }
    const hasRow = this.db.prepare(`SELECT 1 FROM hk_player_seasons WHERE player_id = ? AND league IN (${aliases.map(() => '?').join(',')}) LIMIT 1`)
    const set = this.db.prepare('UPDATE hk_league_players SET player_id = ?, link_method = ?, link_confidence = ? WHERE league = ? AND ext_id = ?')
    const rows = this.db.prepare('SELECT ext_id, full_name, birth_date, nationality FROM hk_league_players WHERE league = ? AND player_id IS NULL').all(league) as {
      ext_id: string
      full_name: string
      birth_date: string | null
      nationality: string | null
    }[]
    let n = 0
    this.db.transaction(() => {
      for (const r of rows) {
        const list = byName.get(nameKey(r.full_name)) ?? []
        const byDob = r.birth_date ? list.filter((c) => c.birth_date === r.birth_date) : []
        if (byDob.length === 1) {
          set.run(byDob[0].id, 'name + birth date', 0.99, league, r.ext_id)
          n++
          continue
        }
        const nat = iso2(r.nationality)
        const byNat = list.filter((c) => (!nat || iso2(c.birth_country) === nat) && (!r.birth_date || !c.birth_date || c.birth_date === r.birth_date) && hasRow.get(c.id, ...aliases))
        if (byNat.length === 1 && nat) {
          set.run(byNat[0].id, 'name + nationality + career in this league', 0.93, league, r.ext_id)
          n++
        }
      }
    })()
    return n
  }

  /** Identity and branding from Wikidata for leagues not refreshed in 30 days (a few per cycle). */
  async syncIdentity(budget = 6): Promise<string> {
    // The NHL and leagues with a data feed first, then by tier: the leagues most often viewed get their identity soonest.
    const rank = (l: LeagueRow) => (l.id === 'NHL' ? 0 : l.provider !== 'none' ? 1 : 2) * 10 + (l.tier ?? 9)
    const due = this.registry()
      .filter((l) => l.enabled && (!l.info_at || Date.parse(l.info_at) < this.d.base.now().getTime() - 30 * DAY))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, budget)
    let ok = 0
    for (const l of due) {
      const seed = LEAGUE_SEED.find((s) => s.id === l.id)
      if (seed && seed.wiki === '') {
        this.db.prepare('UPDATE hk_leagues SET info_at = ? WHERE id = ?').run(this.iso(), l.id)
        continue // umbrella entries with no single Wikidata item
      }
      try {
        let qid = l.wikidata
        if (!qid) qid = (await this.wikidata.findLeague(seed?.wiki || l.name))?.qid ?? null
        if (!qid) {
          this.db.prepare('UPDATE hk_leagues SET info_at = ? WHERE id = ?').run(this.iso(), l.id)
          continue
        }
        const info = await this.wikidata.leagueInfo(qid)
        this.db
          .prepare(
            "UPDATE hk_leagues SET wikidata = ?, logo = COALESCE(?, logo), logo_source = CASE WHEN ? IS NOT NULL THEN 'Wikimedia Commons (via Wikidata)' ELSE logo_source END, website = COALESCE(?, website), founded = COALESCE(?, founded), teams_count = COALESCE(?, teams_count), country = COALESCE(country, ?), info_at = ? WHERE id = ?"
          )
          .run(qid, info.logo, info.logo, info.website, info.founded, info.teams, info.countries.join(',') || null, this.iso(), l.id)
        if (l.level !== 'international') {
          const teams = await this.wikidata.leagueTeams(qid)
          const existing = this.db.prepare('SELECT key, name FROM hk_league_teams WHERE league = ?').all(l.id) as { key: string; name: string }[]
          // A league fed by a provider keeps the provider's club list; Wikidata only adds arena, city and founding year.
          const fed = !!this.db.prepare("SELECT 1 FROM hk_league_teams WHERE league = ? AND source != 'wikidata' LIMIT 1").get(l.id)
          const enrich = this.db.prepare(
            "UPDATE hk_league_teams SET arena = COALESCE(arena, ?), city = COALESCE(city, ?), founded = COALESCE(founded, ?), wikidata = ?, country = COALESCE(country, ?), logo_source = CASE WHEN logo IS NULL AND ? IS NOT NULL THEN 'Wikimedia Commons (via Wikidata)' ELSE logo_source END, logo = COALESCE(logo, ?) WHERE league = ? AND key = ?"
          )
          const ins = this.db.prepare(
            "INSERT OR IGNORE INTO hk_league_teams (league, key, name, city, country, arena, founded, logo, logo_source, wikidata, source, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'wikidata', ?)"
          )
          for (const t of teams.rows) {
            const k = nameKey(t.name)
            const match = existing.find((e) => nameKey(e.name) === k || (nameKey(e.name).length >= 4 && (k.includes(nameKey(e.name)) || nameKey(e.name).includes(k))))
            if (match) enrich.run(t.arena, t.city, t.founded, t.qid, t.country, t.logo, t.logo, l.id, match.key)
            else if (!fed) ins.run(l.id, t.qid, t.name, t.city, t.country, t.arena, t.founded, t.logo, t.logo ? 'Wikimedia Commons (via Wikidata)' : null, t.qid, teams.retrievedAt)
          }
        }
        ok++
      } catch (e) {
        if (e instanceof SourceError && e.outage) break
      }
    }
    return `league identity (${ok} of ${due.length} refreshed from Wikidata)`
  }

  /** NHL clubs into the shared team table (logos from the NHL's own asset host). */
  mirrorNhlTeams(): void {
    this.db
      .prepare(
        "INSERT INTO hk_league_teams (league, key, name, logo, logo_source, source, retrieved_at) SELECT 'NHL', abbrev, name, logo, 'NHL (assets.nhle.com)', 'nhl', retrieved_at FROM hk_teams WHERE true ON CONFLICT(league, key) DO UPDATE SET name = excluded.name, logo = excluded.logo, logo_source = excluded.logo_source, retrieved_at = excluded.retrieved_at"
      )
      .run()
  }

  // ================================================================ views
  /** Career rows (from NHL player records) per league alias, for leagues without their own feed. */
  private careerCounts(): Map<string, number> {
    const rows = this.db.prepare('SELECT league, count(DISTINCT player_id) AS n FROM hk_player_seasons WHERE game_type = 2 GROUP BY league').all() as { league: string; n: number }[]
    const out = new Map<string, number>()
    for (const r of rows) {
      const id = this.idOf(r.league)
      if (id) out.set(id, (out.get(id) ?? 0) + r.n)
    }
    return out
  }

  leagues() {
    const teams = new Map((this.db.prepare('SELECT league, count(*) AS n FROM hk_league_teams GROUP BY league').all() as { league: string; n: number }[]).map((r) => [r.league, r.n]))
    const players = new Map((this.db.prepare('SELECT league, count(*) AS n FROM hk_league_players GROUP BY league').all() as { league: string; n: number }[]).map((r) => [r.league, r.n]))
    const games = new Map((this.db.prepare('SELECT league, count(*) AS n FROM hk_games GROUP BY league').all() as { league: string; n: number }[]).map((r) => [r.league, r.n]))
    const careers = this.careerCounts()
    const nhlPlayers = (this.db.prepare("SELECT count(*) AS n FROM hk_players WHERE league = 'NHL' AND team IS NOT NULL").get() as { n: number }).n
    return this.registry().map((l) => {
      const ps = this.providerStatus(l)
      return {
        ...l,
        countryName: l.country
          ? l.country
              .split(',')
              .map((c) => countryName(c) ?? c)
              .join(' / ')
          : 'International',
        ...ps,
        coverage: {
          teams: l.id === 'NHL' ? (this.db.prepare('SELECT count(*) AS n FROM hk_teams').get() as { n: number }).n : (teams.get(l.id) ?? 0),
          players: l.id === 'NHL' ? nhlPlayers : (players.get(l.id) ?? 0),
          games: games.get(l.id) ?? 0,
          careerPlayers: careers.get(l.id) ?? 0,
          standings: l.id === 'NHL' ? !!this.db.prepare('SELECT 1 FROM hk_standings LIMIT 1').get() : !!this.db.prepare('SELECT 1 FROM hk_league_standings WHERE league = ? LIMIT 1').get(l.id)
        }
      }
    })
  }

  league(id: string, season = this.d.base.season()) {
    const l = this.leagues().find((x) => x.id === id)
    if (!l) throw new Error(`No league ${id}.`)
    const aliases = this.aliasList(l)
    const teams =
      id === 'NHL'
        ? (this.db
            .prepare(
              "SELECT t.abbrev AS key, t.name, t.logo, t.conference, t.division, lt.arena, lt.city, lt.founded, 'NHL (assets.nhle.com)' AS logo_source FROM hk_teams t LEFT JOIN hk_league_teams lt ON lt.league = 'NHL' AND lt.key = t.abbrev ORDER BY t.name"
            )
            .all() as Row[])
        : (this.db.prepare('SELECT * FROM hk_league_teams WHERE league = ? AND active = 1 ORDER BY name').all(id) as Row[])
    const standings =
      id === 'NHL'
        ? this.d.base.standings().rows.map((r) => ({ team_key: r.team, name: r.name, logo: r.logo, gp: r.gp, w: r.w, l: r.l, otl: r.otl, pts: r.pts, gf: r.gf, ga: r.ga, conference: r.conference, division: r.division }))
        : (this.db
            .prepare(
              'SELECT s.*, t.name, t.logo FROM hk_league_standings s LEFT JOIN hk_league_teams t ON t.league = s.league AND t.key = s.team_key WHERE s.league = ? AND s.season = (SELECT max(season) FROM hk_league_standings WHERE league = ?) ORDER BY s.rank, s.pts DESC'
            )
            .all(id, id) as Row[])
    const now = this.d.base.iso()
    const upcoming = this.db.prepare("SELECT * FROM hk_games WHERE league = ? AND state != 'final' AND start >= ? ORDER BY start LIMIT 20").all(id, new Date(Date.parse(now) - 4 * 3600_000).toISOString()) as Row[]
    const results = this.db.prepare("SELECT * FROM hk_games WHERE league = ? AND state = 'final' ORDER BY start DESC LIMIT 20").all(id) as Row[]
    const scorers =
      id === 'NHL'
        ? (this.db
            .prepare(
              "SELECT p.id AS playerId, p.full_name AS name, s.team AS team, s.gp, s.g, s.a, s.pts, p.headshot FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.league = 'NHL' AND s.seq = -1 AND s.season = ? ORDER BY s.pts DESC LIMIT 25"
            )
            .all(season) as Row[])
        : (this.db
            .prepare(
              'SELECT lp.ext_id AS extId, lp.player_id AS playerId, lp.full_name AS name, lp.team_key AS team, t.name AS teamName, lp.position, lp.nationality, lp.headshot, s.gp, s.g, s.a, s.pts, s.xg, s.toi_avg_sec AS toi FROM hk_league_player_seasons s JOIN hk_league_players lp ON lp.league = s.league AND lp.ext_id = s.ext_id LEFT JOIN hk_league_teams t ON t.league = s.league AND t.key = s.team_key WHERE s.league = ? AND s.season = (SELECT max(season) FROM hk_league_player_seasons WHERE league = ?) ORDER BY s.pts DESC, s.g DESC LIMIT 25'
            )
            .all(id, id) as Row[])
    // Players in the NHL database who played in this league (their own career records), most recent first.
    const alumni = this.db
      .prepare(
        `SELECT p.id, p.full_name AS name, p.position, p.birth_country AS country, p.headshot, s.season, s.team, s.gp, s.g, s.a, s.pts, s.league FROM hk_player_seasons s JOIN hk_players p ON p.id = s.player_id WHERE s.league IN (${aliases.map(() => '?').join(',')}) AND s.game_type = 2 AND s.seq >= 0 ORDER BY s.season DESC, s.pts DESC LIMIT 60`
      )
      .all(...aliases) as Row[]
    const missing: string[] = []
    if (!l.coverage.standings) missing.push('standings')
    if (!l.coverage.games) missing.push('schedule and results')
    if (!l.coverage.players) missing.push('full player statistics')
    if (!l.coverage.teams) missing.push('club list')
    const fromWd = teams.filter((t) => t.source === 'wikidata').length
    const teamsNote = fromWd
      ? `Club list from Wikidata (league membership as recorded there${l.teams_count ? `; the league has ${l.teams_count} participants` : ''}). ${l.teams_count && fromWd > l.teams_count ? 'It lists more clubs than the league has, so it includes former members whose departure is not recorded.' : 'It may include former members whose departure is not recorded.'}`
      : null
    return {
      league: l,
      teams,
      teamsNote,
      standings,
      upcoming,
      results,
      scorers,
      alumni,
      missing,
      season: seasonLabel(season),
      nhleNote:
        l.nhle !== null
          ? `NHL-equivalency factor ${l.nhle} (approximate, from public research): ${Math.round(l.nhle * 100)}% of this league's scoring rate typically carries over to the NHL.`
          : 'No established NHL-equivalency factor: production here is shown raw and not translated.'
    }
  }

  /** A club of a non-NHL league: identity and its players with their season totals. */
  leagueTeam(league: string, key: string) {
    if (league === 'NHL') return { nhl: this.d.base.team(key) }
    const team = this.db.prepare('SELECT * FROM hk_league_teams WHERE league = ? AND key = ?').get(league, key) as Row | undefined
    if (!team) throw new Error('No such club.')
    const players = this.db
      .prepare(
        "SELECT lp.ext_id AS extId, lp.player_id AS playerId, lp.full_name AS name, lp.position, lp.nationality, lp.jersey, lp.headshot, lp.status, s.gp, s.g, s.a, s.pts, s.plus_minus AS pm, s.xg, s.toi_avg_sec AS toi FROM hk_league_players lp LEFT JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id AND s.team_key = lp.team_key AND s.season = (SELECT max(season) FROM hk_league_player_seasons WHERE league = lp.league) WHERE lp.league = ? AND lp.team_key = ? ORDER BY CASE lp.position WHEN 'G' THEN 2 WHEN 'D' THEN 1 ELSE 0 END, s.pts DESC"
      )
      .all(league, key) as Row[]
    const standing = this.db.prepare('SELECT * FROM hk_league_standings WHERE league = ? AND team_key = ? ORDER BY season DESC LIMIT 1').get(league, key) as Row | undefined
    const games = this.db.prepare('SELECT * FROM hk_games WHERE league = ? AND (home = ? OR away = ?) ORDER BY start DESC LIMIT 12').all(league, key, key) as Row[]
    return { team, players, standing: standing ?? null, games, league: this.leagueRow(league) }
  }

  /** A player known only from a non-NHL league feed (no NHL record), or the link to their NHL record. */
  leaguePlayer(league: string, extId: string) {
    const p = this.db
      .prepare('SELECT lp.*, t.name AS team_name, t.logo AS team_logo FROM hk_league_players lp LEFT JOIN hk_league_teams t ON t.league = lp.league AND t.key = lp.team_key WHERE lp.league = ? AND lp.ext_id = ?')
      .get(league, extId) as Row | undefined
    if (!p) throw new Error('No such player.')
    const seasons = this.db
      .prepare('SELECT s.*, t.name AS team_name FROM hk_league_player_seasons s LEFT JOIN hk_league_teams t ON t.league = s.league AND t.key = s.team_key WHERE s.league = ? AND s.ext_id = ? ORDER BY s.season')
      .all(league, extId) as Row[]
    const l = this.leagueRow(league)
    return {
      player: p,
      seasons: seasons.map((s) => ({ ...s, adjusted82: leagueAdjusted(Number(s.pts ?? 0), Number(s.gp ?? 0), l.nhle) })),
      league: l,
      linkedTo: p.player_id ?? null,
      missing: ['birth date', 'height and weight', 'handedness', 'career before this league'].filter((k) => !(k === 'birth date' && p.birth_date))
    }
  }

  // ---------------------------------------------------------------- directory
  directory(f: DirectoryFilter = {}) {
    const today = this.d.base.now()
    const ref = today.toISOString().slice(0, 10)
    const limit = Math.min(f.limit ?? 100, 500)
    const where: string[] = []
    const args: unknown[] = []
    if (f.q) {
      where.push('name LIKE ?')
      args.push(`%${f.q.trim()}%`)
    }
    if (f.league) {
      const l = this.registry().find((x) => x.id === f.league)
      const al = l ? this.aliasList(l) : [f.league]
      where.push(`league IN (${al.map(() => '?').join(',')})`)
      args.push(...al)
    }
    if (f.team) {
      where.push('team = ?')
      args.push(f.team)
    }
    if (f.position) {
      if (f.position === 'F') where.push("position IN ('C','L','R','F','LW','RW')")
      else {
        where.push('position = ?')
        args.push(f.position)
      }
    }
    if (f.ageMin !== undefined) {
      where.push('birth_date IS NOT NULL AND birth_date <= ?')
      args.push(`${today.getUTCFullYear() - f.ageMin}${ref.slice(4)}`)
    }
    if (f.ageMax !== undefined) {
      where.push('birth_date IS NOT NULL AND birth_date > ?')
      args.push(`${today.getUTCFullYear() - f.ageMax - 1}${ref.slice(4)}`)
    }
    if (f.minGp) {
      where.push('gp >= ?')
      args.push(f.minGp)
    }
    if (f.minPts) {
      where.push('pts >= ?')
      args.push(f.minPts)
    }
    if (f.minPpg) {
      where.push('gp > 0 AND CAST(pts AS REAL) / gp >= ?')
      args.push(f.minPpg)
    }
    if (f.status === 'active') where.push("status = 'active'")
    if (f.status === 'prospect') where.push("status = 'prospect'")
    if (f.status === 'historical') where.push("status = 'historical'")
    // NHL-database players with their latest regular-season league row; league-feed players not linked to one.
    const sql = `WITH latest AS (
        SELECT s.player_id, s.league, s.team, sum(s.gp) AS gp, sum(s.g) AS g, sum(s.a) AS a, sum(s.pts) AS pts, s.season
        FROM hk_player_seasons s
        JOIN (SELECT player_id, max(season) AS season FROM hk_player_seasons WHERE game_type = 2 AND seq >= 0 GROUP BY player_id) m ON m.player_id = s.player_id AND m.season = s.season
        WHERE s.game_type = 2 AND s.seq >= 0 GROUP BY s.player_id, s.league
      ), best AS (SELECT * FROM latest l1 WHERE NOT EXISTS (SELECT 1 FROM latest l2 WHERE l2.player_id = l1.player_id AND (l2.gp > l1.gp OR (l2.gp = l1.gp AND l2.league < l1.league))))
      SELECT * FROM (
        SELECT 'nhl' AS kind, CAST(p.id AS TEXT) AS key, p.id AS player_id, NULL AS ext_league, NULL AS ext_id, p.full_name AS name, p.position, p.birth_date, p.birth_country AS nationality,
          coalesce(CASE WHEN p.team IS NOT NULL THEN 'NHL' END, b.league) AS league, coalesce(p.team, p.is_prospect_of, b.team) AS team, p.headshot,
          b.gp, b.g, b.a, b.pts, b.season, b.league AS stat_league,
          CASE WHEN p.team IS NOT NULL THEN 'active' WHEN p.is_prospect_of IS NOT NULL THEN 'prospect' WHEN p.active = 0 THEN 'historical' ELSE 'active' END AS status,
          p.draft_year, p.draft_overall
        FROM hk_players p LEFT JOIN best b ON b.player_id = p.id
        UNION ALL
        SELECT 'league', lp.league || ':' || lp.ext_id, NULL, lp.league, lp.ext_id, lp.full_name, lp.position, lp.birth_date, lp.nationality,
          lp.league, lp.team_key, lp.headshot, s.gp, s.g, s.a, s.pts, s.season, lp.league, CASE WHEN lp.status = 'left the league' THEN 'historical' ELSE 'active' END, NULL, NULL
        FROM hk_league_players lp LEFT JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id AND s.team_key = lp.team_key AND s.season = (SELECT max(season) FROM hk_league_player_seasons x WHERE x.league = lp.league)
        WHERE lp.player_id IS NULL
      ) ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`
    let rows = this.db.prepare(sql).all(...args) as Row[]
    if (f.nationality) {
      const c = iso2(f.nationality)
      rows = rows.filter((r) => iso2(String(r.nationality ?? '')) === c)
    }
    if (f.draftEligible) rows = rows.filter((r) => typeof r.birth_date === 'string' && draftEligible(r.birth_date, f.draftEligible!) && !r.draft_year)
    const nhle = this.nhleMap()
    const enrich = rows.map((r): Row & { age: number | null; ppg: number | null; adjusted82: number | null } => {
      const gp = Number(r.gp ?? 0)
      const pts = Number(r.pts ?? 0)
      const age = typeof r.birth_date === 'string' ? Math.floor((today.getTime() - Date.parse(`${r.birth_date}T00:00:00Z`)) / (365.2425 * DAY)) : null
      const factor = r.stat_league ? (nhle[String(r.stat_league)] ?? null) : null
      return {
        ...r,
        age,
        ppg: gp > 0 ? pts / gp : null,
        adjusted82: leagueAdjusted(pts, gp, factor),
        leagueId: r.stat_league ? this.idOf(String(r.stat_league)) : r.league ? this.idOf(String(r.league)) : null,
        countryName: countryName(String(r.nationality ?? ''))
      }
    })
    const key = f.sort ?? 'pts'
    const val = (r: (typeof enrich)[number]): number =>
      key === 'pts'
        ? Number(r.pts ?? -1)
        : key === 'g'
          ? Number(r.g ?? -1)
          : key === 'ppg'
            ? Number(r.gp ?? 0) >= 5
              ? (r.ppg ?? -1)
              : -1
            : key === 'adjusted'
              ? Number(r.gp ?? 0) >= 10
                ? (r.adjusted82 ?? -1)
                : -1
              : key === 'age'
                ? -(r.age ?? 99)
                : 0
    enrich.sort((a, b) => (key === 'name' ? String(a.name).localeCompare(String(b.name)) : val(b) - val(a) || String(a.name).localeCompare(String(b.name))))
    return {
      total: enrich.length,
      rows: enrich.slice(f.offset ?? 0, (f.offset ?? 0) + limit),
      method:
        'Stats are each player’s most recent regular season (the league where he played most games that season). “Adj. pts/82” translates production with the league’s NHL-equivalency factor; leagues without a factor are not translated.'
    }
  }
  nationalities(): { code: string; name: string; n: number }[] {
    const m = new Map<string, number>()
    for (const r of this.db
      .prepare('SELECT birth_country AS c, count(*) AS n FROM hk_players GROUP BY birth_country UNION ALL SELECT nationality, count(*) FROM hk_league_players WHERE player_id IS NULL GROUP BY nationality')
      .all() as { c: string | null; n: number }[]) {
      const two = iso2(r.c)
      if (two) m.set(two, (m.get(two) ?? 0) + r.n)
    }
    return [...m.entries()].map(([code, n]) => ({ code, name: countryName(code) ?? code, n })).sort((a, b) => b.n - a.n)
  }

  // ---------------------------------------------------------------- Profile 2.0
  /** Extras for a player's profile: career timeline across leagues with transfers, international play, awards, league-adjusted production, linked league records. */
  profileExtras(id: number) {
    const p = this.db.prepare('SELECT * FROM hk_players WHERE id = ?').get(id) as Row | undefined
    if (!p) throw new Error(`No player ${id}.`)
    const rows = this.db
      .prepare(
        'SELECT season, league, team, game_type, seq, gp, g, a, pts, pim, plus_minus, shots, toi_per_game, pp_goals, pp_points, save_pct, gaa, wins FROM hk_player_seasons WHERE player_id = ? AND seq >= 0 ORDER BY season, seq'
      )
      .all(id) as Row[]
    const reg = this.registry()
    const lev = (name: string) => reg.find((l) => l.id === this.idOf(name))
    const nhle = this.nhleMap()
    const regular = rows.filter((r) => Number(r.game_type) === 2)
    const career = regular.map((r): Row & { leagueId: string | null; leagueName: string; level: string; adjusted82: number | null } => {
      const l = lev(String(r.league))
      return { ...r, leagueId: l?.id ?? null, leagueName: l?.name ?? String(r.league), level: l?.level ?? 'other', adjusted82: leagueAdjusted(Number(r.pts ?? 0), Number(r.gp ?? 0), nhle[String(r.league)] ?? null) }
    })
    const club = career.filter((r) => r.level !== 'international')
    const international = career.filter((r) => r.level === 'international' || /^(WJC|WC|OG|WJ18|WHC|Hlinka|4 Nations|WCup)/i.test(String(r.league)))
    // Timeline: consecutive stints at the same club/league collapsed; a change of club or league is a move.
    const stints: { from: number; to: number; team: string; league: string; leagueId: string | null; gp: number; pts: number }[] = []
    for (const r of club) {
      const last = stints[stints.length - 1]
      if (last && last.team === r.team && last.league === r.league && Number(r.season) - last.to <= 10001) {
        last.to = Number(r.season)
        last.gp += Number(r.gp ?? 0)
        last.pts += Number(r.pts ?? 0)
      } else stints.push({ from: Number(r.season), to: Number(r.season), team: String(r.team), league: String(r.league), leagueId: r.leagueId, gp: Number(r.gp ?? 0), pts: Number(r.pts ?? 0) })
    }
    const transfers = stints.slice(1).map((s, i) => ({ season: s.from, from: `${stints[i].team} (${stints[i].league})`, to: `${s.team} (${s.league})`, crossLeague: stints[i].league !== s.league }))
    const awards = this.db.prepare('SELECT trophy, season, source FROM hk_awards WHERE player_id = ? ORDER BY season DESC').all(id) as Row[]
    const linked = this.db
      .prepare(
        'SELECT lp.league, lp.ext_id, lp.link_method, lp.link_confidence, lp.headshot, s.season, s.gp, s.g, s.a, s.pts, s.xg, s.toi_avg_sec AS toi, t.name AS team FROM hk_league_players lp LEFT JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id LEFT JOIN hk_league_teams t ON t.league = lp.league AND t.key = s.team_key WHERE lp.player_id = ? ORDER BY s.season DESC'
      )
      .all(id) as Row[]
    const bd = typeof p.birth_date === 'string' ? p.birth_date : null
    const age = bd ? Math.floor((this.d.base.now().getTime() - Date.parse(`${bd}T00:00:00Z`)) / (365.2425 * DAY)) : null
    const nhlGp = regular.filter((r) => r.league === 'NHL').reduce((a, r) => a + Number(r.gp ?? 0), 0)
    const latest = club[club.length - 1]
    const status = p.team ? 'NHL roster' : p.is_prospect_of ? `${p.is_prospect_of} prospect` : p.active === 0 ? 'Retired / inactive' : latest ? `Playing in ${latest.leagueName}` : 'Status unknown'
    const teamLogo = p.team ? ((this.db.prepare('SELECT logo FROM hk_teams WHERE abbrev = ?').get(p.team) as { logo: string } | undefined)?.logo ?? null) : null
    const curLeagueId = p.team ? 'NHL' : (latest?.leagueId ?? null)
    const curLeague = curLeagueId ? (reg.find((l) => l.id === curLeagueId) ?? null) : null
    const eligible = bd && !p.draft_year ? nextDraftYear(this.d.base.now()) : null
    return {
      identity: {
        age,
        status,
        nationality: countryName(String(p.birth_country ?? '')),
        nat2: iso2(String(p.birth_country ?? '')),
        birthPlace: [p.birth_city, p.birth_state, countryName(String(p.birth_country ?? ''))].filter(Boolean).join(', ') || null,
        hero: (p.hero as string) ?? null,
        teamLogo,
        league: curLeague ? { id: curLeague.id, name: curLeague.name, short: curLeague.short, logo: curLeague.logo } : null,
        draftEligibleNext: eligible && bd && draftEligible(bd, eligible) ? eligible : null,
        nhlGp
      },
      career,
      stints,
      transfers,
      international,
      awards,
      linked,
      playoffs: rows.filter((r) => Number(r.game_type) === 3)
    }
  }

  // ---------------------------------------------------------------- dashboard and search
  games(o: { hours?: number } = {}) {
    const now = this.d.base.now().getTime()
    const h = (o.hours ?? 48) * 3600_000
    const name = (league: string, key: string, fallback: unknown) => (league === 'NHL' ? key : String(fallback ?? key))
    const logo = (league: string, key: string) =>
      league === 'NHL'
        ? ((this.db.prepare('SELECT logo FROM hk_teams WHERE abbrev = ?').get(key) as { logo: string } | undefined)?.logo ?? null)
        : ((this.db.prepare('SELECT logo FROM hk_league_teams WHERE league = ? AND key = ?').get(league, key) as { logo: string } | undefined)?.logo ?? null)
    const shape = (g: Row): Row => ({
      ...g,
      homeLabel: name(String(g.league), String(g.home), g.home_name),
      awayLabel: name(String(g.league), String(g.away), g.away_name),
      homeLogo: logo(String(g.league), String(g.home)),
      awayLogo: logo(String(g.league), String(g.away))
    })
    const upcoming = (
      this.db.prepare("SELECT * FROM hk_games WHERE state != 'final' AND start >= ? AND start <= ? ORDER BY start LIMIT 40").all(new Date(now - 4 * 3600_000).toISOString(), new Date(now + h).toISOString()) as Row[]
    ).map(shape)
    const results = (this.db.prepare("SELECT * FROM hk_games WHERE state = 'final' AND start >= ? ORDER BY start DESC LIMIT 40").all(new Date(now - h).toISOString()) as Row[]).map(shape)
    return { upcoming, results }
  }

  async searchAll(q: string) {
    const base = this.d.base.search(q, 20)
    const like = `%${q.trim()}%`
    const leaguePlayers = this.db
      .prepare(
        'SELECT lp.league, lp.ext_id AS extId, lp.player_id AS playerId, lp.full_name AS name, lp.position, lp.team_key AS team, t.name AS teamName, lp.nationality FROM hk_league_players lp LEFT JOIN hk_league_teams t ON t.league = lp.league AND t.key = lp.team_key WHERE lp.full_name LIKE ? AND lp.player_id IS NULL LIMIT 12'
      )
      .all(like) as Row[]
    const ql = q.trim().toLowerCase()
    const exact = (l: LeagueRow) => [l.id, l.short, l.name, ...l.aliases].some((x) => x.toLowerCase() === ql)
    const leagues = this.registry()
      .filter((l) => `${l.name} ${l.short} ${l.aliases.join(' ')}`.toLowerCase().includes(ql))
      .sort((a, b) => Number(exact(b)) - Number(exact(a)) || (a.tier ?? 9) - (b.tier ?? 9))
      .slice(0, 6)
      .map((l) => ({ id: l.id, name: l.name, short: l.short, logo: l.logo }))
    const clubs = this.db.prepare("SELECT league, key, name, logo FROM hk_league_teams WHERE league != 'NHL' AND name LIKE ? LIMIT 8").all(like) as Row[]
    // The NHL's all-time search fills in historical players not yet in the local database.
    let historical: Row[] = []
    if (q.trim().length >= 3 && base.players.length < 8) {
      try {
        const local = new Set(base.players.map((p) => Number(p.id)))
        historical = (await this.d.base.nhl.searchPlayers(q.trim(), 12)).rows.filter((r) => !local.has(r.id)).map((r) => ({ ...r }))
      } catch {
        historical = []
      }
    }
    return { ...base, leaguePlayers, leagues, clubs, historical }
  }
}
