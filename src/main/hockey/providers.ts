// Hockey data providers. NHL: the public, key-free endpoints used by NHL.com (cached, rate-limited,
// personal use). MoneyPuck: its published season data files (non-commercial use, credited). Elite
// Prospects and PuckPedia are licence/key-based and report "not connected" until configured. Every
// response is cached in hk_cache with a time-to-live, so repeated views cost no requests.
import type Database from 'better-sqlite3'

export interface HttpDeps {
  db: Database.Database
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  log?: (m: string, e?: unknown) => void
  /** Minimum spacing between requests (politeness); tests use 0. */
  minGapMs?: number
}

export const NHL_WEB = process.env.JARVIS_NHL_WEB_URL || 'https://api-web.nhle.com/v1'
export const NHL_STATS = process.env.JARVIS_NHL_STATS_URL || 'https://api.nhle.com/stats/rest/en'
export const MONEYPUCK = process.env.JARVIS_MONEYPUCK_URL || 'https://moneypuck.com/moneypuck/playerData/seasonSummary'
export const NHL_SEARCH = process.env.JARVIS_NHL_SEARCH_URL || 'https://search.d3.nhle.com/api/v1'
export const LIIGA = process.env.JARVIS_LIIGA_URL || 'https://liiga.fi/api/v2'
export const WIKIDATA = process.env.JARVIS_WIKIDATA_URL || ''
export const HOCKEYTECH = process.env.JARVIS_HOCKEYTECH_URL || 'https://lscluster.hockeytech.com/feed/'

export class SourceError extends Error {
  constructor(
    readonly source: string,
    message: string,
    /** HTTP status when the source answered; undefined when it could not be reached. */
    readonly status?: number
  ) {
    super(message)
  }
  /** The source itself is down, throttling or unreachable (stop this batch), as opposed to one missing item. */
  get outage(): boolean {
    return this.status === undefined || this.status === 429 || this.status >= 500
  }
}

/** A polite HTTP client: one request at a time per client, ≥300 ms apart, cached by URL. */
export class HockeyHttp {
  private chain: Promise<unknown> = Promise.resolve()
  private last = 0
  constructor(private d: HttpDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private status(id: string, ok: boolean, detail: string): void {
    this.d.db
      .prepare("INSERT INTO hk_sources (id, status, detail, last_ok, last_error, calls) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET status = excluded.status, detail = excluded.detail, last_ok = COALESCE(excluded.last_ok, hk_sources.last_ok), last_error = CASE WHEN excluded.status = 'error' THEN excluded.last_error ELSE hk_sources.last_error END, calls = hk_sources.calls + 1")
      .run(id, ok ? 'ok' : 'error', detail.slice(0, 300), ok ? this.now().toISOString() : null, ok ? null : detail.slice(0, 300))
  }

  /** GET with cache. Returns the body and when it was retrieved (cached or fresh). */
  async get(source: string, url: string, ttlMs: number, kind: 'json' | 'text' = 'json', o: { gapMs?: number } = {}): Promise<{ body: unknown; retrievedAt: string; cached: boolean }> {
    const hit = this.d.db.prepare('SELECT body, fetched_at, expires_at FROM hk_cache WHERE key = ?').get(url) as { body: string; fetched_at: string; expires_at: string } | undefined
    if (hit && Date.parse(hit.expires_at) > this.now().getTime()) return { body: kind === 'json' ? JSON.parse(hit.body) : hit.body, retrievedAt: hit.fetched_at, cached: true }
    const run = async () => {
      // Wikimedia asks for slow, polite clients: its requests are spaced further apart (tests use 0).
      const gap = this.d.minGapMs === 0 ? 0 : Math.max(this.d.minGapMs ?? 300, o.gapMs ?? 0)
      const wait = Math.max(0, this.last + gap - Date.now())
      if (wait) await new Promise((r) => setTimeout(r, wait))
      this.last = Date.now()
      let res: Response
      try {
        res = await (this.d.fetch ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'JARVIS-Hockey/1.0 (personal desktop assistant; low volume, cached)' } })
      } catch (e) {
        this.status(source, false, `unreachable: ${e instanceof Error ? e.message : String(e)}`)
        throw new SourceError(source, `${source} could not be reached.`)
      }
      if (!res.ok) {
        this.status(source, false, `HTTP ${res.status}`)
        throw new SourceError(source, `${source} returned HTTP ${res.status}.`, res.status)
      }
      const text = await res.text()
      if (kind === 'json') {
        try {
          JSON.parse(text)
        } catch {
          this.status(source, false, 'unreadable response')
          throw new SourceError(source, `${source} returned an unreadable response.`)
        }
      }
      const at = this.now().toISOString()
      this.d.db.prepare('INSERT INTO hk_cache (key, body, fetched_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at').run(url, text, at, new Date(this.now().getTime() + ttlMs).toISOString())
      this.status(source, true, 'ok')
      return { body: kind === 'json' ? JSON.parse(text) : text, retrievedAt: at, cached: false }
    }
    const p = this.chain.then(run, run)
    this.chain = p.catch(() => undefined)
    return p
  }
}

const H = 3600_000
export const RANKING_CATEGORIES = ['north-american-skater', 'international-skater', 'north-american-goalie', 'international-goalie'] as const
const name = (v: unknown): string => (v && typeof v === 'object' ? String((v as { default?: string }).default ?? '') : String(v ?? ''))

// ---------------------------------------------------------------- NHL
export interface NhlPlayerLanding {
  playerId: number
  firstName: string
  lastName: string
  position: string | null
  shoots: string | null
  heightIn: number | null
  weightLb: number | null
  birthDate: string | null
  birthCity: string | null
  birthCountry: string | null
  team: string | null
  sweater: number | null
  headshot: string | null
  active: boolean
  heroImage: string | null
  teamLogo: string | null
  birthState: string | null
  awards: { trophy: string; season: number }[]
  draft: { year: number; team: string; round: number; overall: number } | null
  seasons: { season: number; league: string; team: string; gameType: number; seq: number; gp: number | null; g: number | null; a: number | null; pts: number | null; pim: number | null; pm: number | null; shots: number | null; shPct: number | null; toi: number | null; ppg: number | null; ppp: number | null; shg: number | null; w: number | null; l: number | null; gaa: number | null; svPct: number | null; so: number | null }[]
}
const toiSec = (v: unknown): number | null => {
  if (typeof v === 'number') return v
  const m = typeof v === 'string' ? /^(\d+):(\d{2})$/.exec(v) : null
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export class NhlProvider {
  constructor(private http: HockeyHttp) {}
  private web(path: string, ttl: number) {
    return this.http.get('nhl', `${NHL_WEB}/${path}`, ttl)
  }
  private stats(path: string, ttl: number) {
    return this.http.get('nhl', `${NHL_STATS}/${path}`, ttl)
  }
  async standings() {
    const r = await this.web('standings/now', H)
    return { rows: ((r.body as { standings?: Record<string, unknown>[] }).standings ?? []).map((s) => ({ team: name(s.teamAbbrev), name: name(s.teamName), conference: String(s.conferenceName ?? ''), division: String(s.divisionName ?? ''), logo: String(s.teamLogo ?? ''), gp: num(s.gamesPlayed), w: num(s.wins), l: num(s.losses), otl: num(s.otLosses), pts: num(s.points), gf: num(s.goalFor), ga: num(s.goalAgainst), pointPct: num(s.pointPctg), l10: `${s.l10Wins ?? '?'}-${s.l10Losses ?? '?'}-${s.l10OtLosses ?? '?'}`, streak: `${s.streakCode ?? ''}${s.streakCount ?? ''}`, raw: s })), retrievedAt: r.retrievedAt, date: String(((r.body as { standings?: { date?: string }[] }).standings?.[0]?.date) ?? '') }
  }
  async roster(team: string) {
    const r = await this.web(`roster/${team}/current`, 12 * H)
    const b = r.body as Record<string, Record<string, unknown>[]>
    return { players: ['forwards', 'defensemen', 'goalies'].flatMap((k) => (b[k] ?? []).map((p) => ({ id: Number(p.id), firstName: name(p.firstName), lastName: name(p.lastName), position: String(p.positionCode ?? ''), shoots: String(p.shootsCatches ?? ''), sweater: num(p.sweaterNumber), heightIn: num(p.heightInInches), weightLb: num(p.weightInPounds), birthDate: String(p.birthDate ?? '') || null, birthCountry: String(p.birthCountry ?? '') || null, headshot: String(p.headshot ?? '') || null }))), retrievedAt: r.retrievedAt }
  }
  async prospects(team: string) {
    const r = await this.web(`prospects/${team}`, 7 * 24 * H)
    const b = r.body as Record<string, Record<string, unknown>[]>
    return { players: ['forwards', 'defensemen', 'goalies'].flatMap((k) => (b[k] ?? []).map((p) => ({ id: Number(p.id), firstName: name(p.firstName), lastName: name(p.lastName), position: String(p.positionCode ?? ''), shoots: String(p.shootsCatches ?? ''), birthDate: String(p.birthDate ?? '') || null, birthCountry: String(p.birthCountry ?? '') || null }))), retrievedAt: r.retrievedAt }
  }
  async player(id: number): Promise<{ p: NhlPlayerLanding; retrievedAt: string }> {
    const r = await this.web(`player/${id}/landing`, 24 * H)
    const b = r.body as Record<string, unknown>
    const dd = b.draftDetails as { year: number; teamAbbrev: string; round: number; overallPick: number } | undefined
    return {
      retrievedAt: r.retrievedAt,
      p: {
        playerId: Number(b.playerId),
        firstName: name(b.firstName),
        lastName: name(b.lastName),
        position: (b.position as string) ?? null,
        shoots: (b.shootsCatches as string) ?? null,
        heightIn: num(b.heightInInches),
        weightLb: num(b.weightInPounds),
        birthDate: (b.birthDate as string) ?? null,
        birthCity: name(b.birthCity) || null,
        birthCountry: (b.birthCountry as string) ?? null,
        team: (b.currentTeamAbbrev as string) ?? null,
        sweater: num(b.sweaterNumber),
        headshot: (b.headshot as string) ?? null,
        active: !!b.isActive,
        heroImage: (b.heroImage as string) ?? null,
        teamLogo: (b.teamLogo as string) ?? null,
        birthState: name(b.birthStateProvince) || null,
        awards: ((b.awards as { trophy?: unknown; seasons?: { seasonId?: number }[] }[]) ?? [])
          .flatMap((a) => (a.seasons ?? []).map((x) => ({ trophy: name(a.trophy), season: Number(x.seasonId) })))
          .filter((a) => a.trophy && a.season > 0),
        draft: dd ? { year: dd.year, team: dd.teamAbbrev, round: dd.round, overall: dd.overallPick } : null,
        seasons: ((b.seasonTotals as Record<string, unknown>[]) ?? []).map((s) => ({ season: Number(s.season), league: String(s.leagueAbbrev ?? ''), team: name(s.teamName), gameType: Number(s.gameTypeId ?? 2), seq: Number(s.sequence ?? 0), gp: num(s.gamesPlayed), g: num(s.goals), a: num(s.assists), pts: num(s.points), pim: num(s.pim), pm: num(s.plusMinus), shots: num(s.shots), shPct: num(s.shootingPctg), toi: toiSec(s.avgToi), ppg: num(s.powerPlayGoals), ppp: num(s.powerPlayPoints), shg: num(s.shorthandedGoals), w: num(s.wins), l: num(s.losses), gaa: num(s.goalsAgainstAvg), svPct: num(s.savePctg), so: num(s.shutouts) }))
      }
    }
  }
  /** A week of the NHL schedule with scores (`date` YYYY-MM-DD, or the current week). */
  async scheduleWeek(date?: string) {
    const r = await this.web(`schedule/${date ?? 'now'}`, date ? 3 * H : H / 4)
    const b = r.body as { gameWeek?: { date: string; games?: Record<string, unknown>[] }[]; previousStartDate?: string; nextStartDate?: string }
    const team = (t: unknown) => {
      const x = (t ?? {}) as Record<string, unknown>
      return { abbrev: String(x.abbrev ?? ''), name: `${name(x.placeName)} ${name(x.commonName)}`.trim(), score: num(x.score), logo: String(x.logo ?? '') || null }
    }
    const games = (b.gameWeek ?? [])
      .flatMap((d) => d.games ?? [])
      .map((g) => {
        const st = String(g.gameState ?? '')
        return {
          id: String(g.id),
          season: num(g.season),
          gameType: num(g.gameType),
          start: String(g.startTimeUTC ?? ''),
          venue: name(g.venue) || null,
          state: st === 'FINAL' || st === 'OFF' ? 'final' : st === 'LIVE' || st === 'CRIT' ? 'live' : 'scheduled',
          ending: String((g.gameOutcome as { lastPeriodType?: string } | undefined)?.lastPeriodType ?? '') || null,
          home: team(g.homeTeam),
          away: team(g.awayTeam)
        }
      })
    return { games, previous: b.previousStartDate ?? null, next: b.nextStartDate ?? null, retrievedAt: r.retrievedAt }
  }
  /** The NHL's all-time player search (active and historical players). */
  async searchPlayers(q: string, limit = 20) {
    const r = await this.http.get('nhl', `${NHL_SEARCH}/search/player?culture=en-us&limit=${limit}&q=${encodeURIComponent(q)}`, 24 * H)
    return {
      rows: ((r.body as Record<string, unknown>[]) ?? [])
        .map((x) => ({
          id: Number(x.playerId),
          name: String(x.name ?? ''),
          position: String(x.positionCode ?? '') || null,
          team: (x.teamAbbrev as string) ?? null,
          lastTeam: (x.lastTeamAbbrev as string) ?? null,
          lastSeason: x.lastSeasonId ? num(Number(x.lastSeasonId)) : null,
          active: !!x.active,
          sweater: num(x.sweaterNumber),
          heightIn: num(x.heightInInches),
          weightLb: num(x.weightInPounds),
          birthCountry: (x.birthCountry as string) ?? null,
          birthCity: (x.birthCity as string) ?? null
        }))
        .filter((x) => x.id > 0),
      retrievedAt: r.retrievedAt
    }
  }
  /** A club's season schedule (game ids, dates, state, opponent). */
  async clubSchedule(team: string) {
    const r = await this.web(`club-schedule-season/${team}/now`, 3 * H)
    return { games: ((r.body as { games?: Record<string, unknown>[] }).games ?? []).map((g) => ({ id: String(g.id), date: String(g.gameDate ?? String(g.startTimeUTC ?? '').slice(0, 10)), state: String(g.gameState ?? ''), gameType: num(g.gameType), home: String((g.homeTeam as { abbrev?: string })?.abbrev ?? ''), away: String((g.awayTeam as { abbrev?: string })?.abbrev ?? ''), homeScore: num((g.homeTeam as { score?: unknown })?.score), awayScore: num((g.awayTeam as { score?: unknown })?.score) })), retrievedAt: r.retrievedAt }
  }
  /** A game's play-by-play (finished games never change: cached for a year). */
  async playByPlay(gameId: string, final: boolean) {
    const r = await this.web(`gamecenter/${gameId}/play-by-play`, final ? 365 * 24 * H : H / 4)
    return { body: r.body as Record<string, unknown>, retrievedAt: r.retrievedAt }
  }
  /** The game centre's side panel: head coaches, scratches and officials (finished games are cached for a year). */
  async rightRail(gameId: string, final: boolean) {
    const r = await this.web(`gamecenter/${gameId}/right-rail`, final ? 365 * 24 * H : H / 4)
    const g = ((r.body as { gameInfo?: Record<string, unknown> }).gameInfo ?? {}) as Record<string, { headCoach?: unknown; scratches?: { id: number; firstName: unknown; lastName: unknown }[] }>
    const side = (k: 'homeTeam' | 'awayTeam') => ({ coach: name(g[k]?.headCoach) || null, scratches: (g[k]?.scratches ?? []).map((x) => ({ id: Number(x.id), name: `${name(x.firstName)} ${name(x.lastName)}`.trim() })) })
    return { home: side('homeTeam'), away: side('awayTeam'), retrievedAt: r.retrievedAt }
  }
  async boxscore(gameId: string, final: boolean) {
    const r = await this.web(`gamecenter/${gameId}/boxscore`, final ? 365 * 24 * H : H / 4)
    return { body: r.body as Record<string, unknown>, retrievedAt: r.retrievedAt }
  }
  /** Career NHL totals of every player drafted in a year who has played (skaters and goalies), with pick numbers. */
  async draftClassOutcomes(year: number) {
    const rows: Record<string, unknown>[] = []
    let retrievedAt = ''
    for (const kind of ['skater', 'goalie'] as const)
      for (let start = 0, page = 0; page < 5; page++, start += 100) {
        const r = await this.stats(`${kind}/bios?isAggregate=true&isGame=false&limit=100&start=${start}&sort=draftOverall&cayenneExp=gameTypeId=2%20and%20draftYear=${year}`, year < new Date().getUTCFullYear() - 1 ? 30 * 24 * H : 7 * 24 * H)
        const data = ((r.body as { data?: Record<string, unknown>[] }).data ?? []).map((x) => ({ ...x, kind }))
        rows.push(...data)
        retrievedAt ||= r.retrievedAt
        if (data.length < 100) break
      }
    return { rows, retrievedAt }
  }
  /** All-time NHL regular-season leaders (career totals) for a statistic. */
  async allTimeLeaders(kind: 'skater' | 'goalie', property: string, limit = 50) {
    const sort = encodeURIComponent(JSON.stringify([{ property, direction: 'DESC' }]))
    const r = await this.stats(`${kind}/summary?isAggregate=true&isGame=false&sort=${sort}&start=0&limit=${limit}&cayenneExp=gameTypeId=2%20and%20seasonId%3E=19171918`, 7 * 24 * H)
    return { rows: (r.body as { data?: Record<string, unknown>[] }).data ?? [], retrievedAt: r.retrievedAt }
  }
  /** The most recent Central Scouting publication: its draft year. */
  async draftRankingsLatest(): Promise<number | null> {
    const r = await this.web('draft/rankings/now', 24 * H)
    return num((r.body as { draftYear?: unknown }).draftYear)
  }
  /** Central Scouting list for a draft year; category 1–4 (NA skater, Intl skater, NA goalie, Intl goalie). */
  async draftRankings(year: number, categoryId: number) {
    const r = await this.web(`draft/rankings/${year}/${categoryId}`, 24 * H)
    const b = r.body as { draftYear?: number; categoryKey?: string; rankings?: Record<string, unknown>[] }
    return { year: b.draftYear ?? year, category: b.categoryKey ?? RANKING_CATEGORIES[categoryId - 1], rows: (b.rankings ?? []).map((x) => ({ name: `${x.firstName ?? ''} ${x.lastName ?? ''}`.trim(), position: String(x.positionCode ?? ''), shoots: String(x.shootsCatches ?? ''), heightIn: num(x.heightInInches), weightLb: num(x.weightInPounds), birthDate: String(x.birthDate ?? ''), country: String(x.birthCountry ?? ''), club: String(x.lastAmateurClub ?? ''), league: String(x.lastAmateurLeague ?? ''), midterm: num(x.midtermRank), final: num(x.finalRank) })), retrievedAt: r.retrievedAt }
  }
  async draftPicks(year: number) {
    const r = await this.web(`draft/picks/${year}/all`, year < new Date().getUTCFullYear() ? 30 * 24 * H : 24 * H)
    const b = r.body as { picks?: Record<string, unknown>[] }
    return { rows: (b.picks ?? []).map((x) => ({ round: Number(x.round), overall: Number(x.overallPick), team: String(x.teamAbbrev ?? ''), name: `${name(x.firstName)} ${name(x.lastName)}`.trim(), position: String(x.positionCode ?? ''), country: String(x.countryCode ?? ''), heightIn: num(x.height), weightLb: num(x.weight), club: String(x.amateurClubName ?? ''), league: String(x.amateurLeague ?? ''), playerId: num(x.playerId) })), retrievedAt: r.retrievedAt }
  }
  /** The stats API returns at most 100 rows per request (limit=-1 is ignored): page through with `start`. */
  private async paged(report: string, season: number, ttl: number) {
    const rows: Record<string, unknown>[] = []
    let retrievedAt = ''
    for (let start = 0, page = 0; page < 30; page++, start += 100) {
      const r = await this.stats(`${report}?limit=100&start=${start}&sort=playerId&cayenneExp=seasonId=${season}%20and%20gameTypeId=2`, ttl)
      const b = r.body as { data?: Record<string, unknown>[]; total?: number }
      const data = b.data ?? []
      rows.push(...data)
      retrievedAt ||= r.retrievedAt
      if (data.length < 100 || (typeof b.total === 'number' && rows.length >= b.total)) break
    }
    return { rows, retrievedAt }
  }
  skaterSeason(season: number) {
    return this.paged('skater/summary', season, 6 * H)
  }
  goalieSeason(season: number) {
    return this.paged('goalie/summary', season, 6 * H)
  }
  async teamSeason(season: number) {
    const r = await this.stats(`team/summary?limit=100&cayenneExp=seasonId=${season}%20and%20gameTypeId=2`, season < 20000000 ? 30 * 24 * H : 6 * H)
    return { rows: (r.body as { data?: Record<string, unknown>[] }).data ?? [], retrievedAt: r.retrievedAt }
  }
}

// ---------------------------------------------------------------- MoneyPuck
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter(Boolean)
  if (!lines.length) return []
  const head = lines[0].split(',')
  return lines.slice(1).map((l) => {
    const cells = l.split(',')
    const o: Record<string, string> = {}
    head.forEach((h, i) => (o[h] = cells[i] ?? ''))
    return o
  })
}
export class MoneyPuckProvider {
  constructor(private http: HockeyHttp) {}
  /** Season summary (`kind`: skaters | goalies | teams), season = start year (2026 for 2026–27). */
  async season(startYear: number, kind: 'skaters' | 'goalies' | 'teams' | 'lines') {
    const r = await this.http.get(kind === 'goalies' || kind === 'lines' ? `moneypuck:${kind}` : 'moneypuck', `${MONEYPUCK}/${startYear}/regular/${kind}.csv`, 24 * H, 'text')
    return { rows: parseCsv(String(r.body)), retrievedAt: r.retrievedAt }
  }
}

// ---------------------------------------------------------------- Liiga (Finland)
/** Liiga's season id is the year the season ends (2027 = 2026–27); JARVIS uses the NHL form (20262027). */
export const liigaSeason = (nhlSeason: number) => nhlSeason % 10000
/** Liiga team ids look like "624554857:lukko" in standings and games, and bare numbers in player stats: the number is the key. */
const liigaTeam = (teamId: unknown) => String(teamId ?? '').split(':')[0]
export class LiigaProvider {
  constructor(private http: HockeyHttp) {}
  private get(path: string, ttl: number) {
    return this.http.get('liiga', `${LIIGA}/${path}`, ttl)
  }
  async standings(nhlSeason: number) {
    const r = await this.get(`standings/?season=${liigaSeason(nhlSeason)}`, 3 * H)
    const rows = ((r.body as { season?: Record<string, unknown>[] }).season ?? []).map((x) => {
      const logos = (x.teamLogos ?? {}) as { darkBg?: string; lightBg?: string }
      return {
        key: liigaTeam(x.teamId),
        name: String(x.teamName ?? ''),
        logo: logos.lightBg ?? null,
        logoDark: logos.darkBg ?? null,
        rank: num(x.ranking),
        gp: num(x.games),
        w: num(x.wins),
        l: num(x.losses),
        otw: num(x.overtimeWins),
        otl: num(x.overtimeLosses),
        t: num(x.ties),
        pts: num(x.points),
        gf: num(x.goals),
        ga: num(x.goalsAgainst),
        ppPct: num(Number(x.powerPlayPercentage)),
        pkPct: num(Number(x.shortHandedPercentage))
      }
    })
    return { rows, retrievedAt: r.retrievedAt }
  }
  /** Regular-season player totals (skaters and goalies) with Liiga's own expected-goals and ice-time figures. */
  async players(nhlSeason: number) {
    const y = liigaSeason(nhlSeason)
    const r = await this.get(`players/stats/summed/${y}/${y}/runkosarja/false?dataType=basicStats`, 6 * H)
    const rows = ((r.body as Record<string, unknown>[]) ?? []).map((x) => ({
      id: String(x.playerId),
      firstName: String(x.firstName ?? ''),
      lastName: String(x.lastName ?? ''),
      team: liigaTeam(x.teamId),
      teamName: String(x.teamName ?? ''),
      teamShort: String(x.teamShortName ?? ''),
      position: x.goalkeeper ? 'G' : x.role === 'H' ? 'F' : x.role === 'P' ? 'D' : null,
      nationality: (x.nationality as string) ?? null,
      jersey: num(x.jersey),
      headshot: (x.pictureUrl as string) ?? null,
      status: x.injured ? 'injured' : x.suspended ? 'suspended' : x.removed ? 'left the league' : 'active',
      u20: x.isU20 === true,
      gp: num(x.games),
      g: num(x.goals),
      a: num(x.assists),
      pts: num(x.points),
      pim: num(x.penaltyMinutes),
      pm: num(x.plusMinus),
      shots: num(x.shots),
      toiAvg: num(x.timeOnIceAvg),
      ppg: num(x.powerplayGoals),
      shg: num(x.penaltykillGoals),
      gwg: num(x.winningGoals),
      xg: num(x.expectedGoals)
    }))
    return { rows, retrievedAt: r.retrievedAt }
  }
  async games(nhlSeason: number) {
    const r = await this.get(`games?tournament=runkosarja&season=${liigaSeason(nhlSeason)}`, H / 2)
    const rows = ((r.body as Record<string, unknown>[]) ?? []).map((g) => {
      const h = (g.homeTeam ?? {}) as Record<string, unknown>
      const a = (g.awayTeam ?? {}) as Record<string, unknown>
      return {
        id: String(g.id),
        start: String(g.start ?? ''),
        home: liigaTeam(h.teamId),
        away: liigaTeam(a.teamId),
        homeName: String(h.teamName ?? ''),
        awayName: String(a.teamName ?? ''),
        homeScore: g.started ? num(h.goals) : null,
        awayScore: g.started ? num(a.goals) : null,
        state: g.ended ? 'final' : g.started ? 'live' : 'scheduled',
        ending: g.ended ? String(g.finishedType ?? '') : null,
        venue: String(((g.iceRink ?? {}) as { name?: string }).name ?? '') || null
      }
    })
    return { rows, retrievedAt: r.retrievedAt }
  }
}

// ---------------------------------------------------------------- Wikidata (identity and branding; CC0 data)
const WD_API = () => (WIKIDATA ? `${WIKIDATA}/w/api.php` : 'https://www.wikidata.org/w/api.php')
const WD_SPARQL = () => (WIKIDATA ? `${WIKIDATA}/sparql` : 'https://query.wikidata.org/sparql')
const COMMONS_API = () => (WIKIDATA ? `${WIKIDATA}/commons/w/api.php` : 'https://commons.wikimedia.org/w/api.php')
/** Wikidata gives Commons files as http Special:FilePath links; JARVIS fetches them over https. */
export const commonsFile = (v: string | undefined | null): string | null => (v ? v.replace(/^http:\/\/commons\.wikimedia\.org\//, 'https://commons.wikimedia.org/') : null)
type Binding = Record<string, { value: string } | undefined>
export class WikidataProvider {
  constructor(private http: HockeyHttp) {}
  private sparql(query: string, ttl: number) {
    return this.http.get('wikidata', `${WD_SPARQL()}?format=json&query=${encodeURIComponent(query)}`, ttl, 'json', { gapMs: WIKIDATA ? 0 : 2000 })
  }
  /** The Wikidata item for an ice-hockey competition, found by name (only items described as hockey). */
  async findLeague(search: string): Promise<{ qid: string; label: string; description: string } | null> {
    const r = await this.http.get('wikidata', `${WD_API()}?action=wbsearchentities&format=json&language=en&type=item&limit=20&search=${encodeURIComponent(search)}`, 30 * 24 * H, 'json', { gapMs: WIKIDATA ? 0 : 2000 })
    const hit = ((r.body as { search?: { id: string; label?: string; description?: string }[] }).search ?? []).find(
      (x) => /hockey/i.test(x.description ?? '') && !/\bseason\b|all-star|draft|award|history|division of/i.test(`${x.label} ${x.description}`)
    )
    return hit ? { qid: hit.id, label: hit.label ?? '', description: hit.description ?? '' } : null
  }
  async leagueInfo(qid: string) {
    if (!/^Q\d+$/.test(qid)) throw new SourceError('wikidata', 'Invalid Wikidata id.')
    const r = await this.sparql(
      `SELECT ?c2 ?logo ?inception ?website ?n WHERE { OPTIONAL { wd:${qid} wdt:P17 ?c. ?c wdt:P297 ?c2 } OPTIONAL { wd:${qid} wdt:P154 ?logo } OPTIONAL { wd:${qid} wdt:P571 ?inception } OPTIONAL { wd:${qid} wdt:P856 ?website } OPTIONAL { wd:${qid} wdt:P1132 ?n } } LIMIT 20`,
      14 * 24 * H
    )
    const b = (r.body as { results?: { bindings?: Binding[] } }).results?.bindings ?? []
    const first = (k: string) => b.map((x) => x[k]?.value).find(Boolean) ?? null
    return {
      countries: [...new Set(b.map((x) => x.c2?.value).filter(Boolean) as string[])],
      logo: commonsFile(first('logo')),
      founded: first('inception')?.slice(0, 4) ?? null,
      website: first('website'),
      teams: first('n') ? Number(first('n')) : null,
      retrievedAt: r.retrievedAt
    }
  }
  /** Current member clubs (ice-hockey teams whose league membership has no end date) with arena, city, country and logo. */
  async leagueTeams(qid: string) {
    if (!/^Q\d+$/.test(qid)) throw new SourceError('wikidata', 'Invalid Wikidata id.')
    const r = await this.sparql(
      `SELECT ?t ?tLabel ?logo ?venueLabel ?cityLabel ?c2 ?inception WHERE { ?t p:P118 ?st. ?st ps:P118 wd:${qid}. FILTER NOT EXISTS { ?st pq:P582 ?end } ?t wdt:P31/wdt:P279* wd:Q4498974. FILTER NOT EXISTS { ?t wdt:P576 ?dissolved } OPTIONAL { ?t wdt:P154 ?logo } OPTIONAL { ?t wdt:P115 ?venue } OPTIONAL { ?t wdt:P159 ?city } OPTIONAL { ?t wdt:P17 ?c. ?c wdt:P297 ?c2 } OPTIONAL { ?t wdt:P571 ?inception } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 200`,
      7 * 24 * H
    )
    const by = new Map<string, { qid: string; name: string; logo: string | null; arena: string | null; city: string | null; country: string | null; founded: string | null }>()
    for (const x of (r.body as { results?: { bindings?: Binding[] } }).results?.bindings ?? []) {
      const id = (x.t?.value ?? '').split('/').pop() ?? ''
      if (!id || by.has(id)) continue
      const label = x.tLabel?.value ?? id
      if (/^Q\d+$/.test(label)) continue // no English label
      by.set(id, {
        qid: id,
        name: label,
        logo: commonsFile(x.logo?.value),
        arena: x.venueLabel?.value && !/^Q\d+$/.test(x.venueLabel.value) ? x.venueLabel.value : null,
        city: x.cityLabel?.value && !/^Q\d+$/.test(x.cityLabel.value) ? x.cityLabel.value : null,
        country: x.c2?.value ?? null,
        founded: x.inception?.value?.slice(0, 4) ?? null
      })
    }
    return { rows: [...by.values()], retrievedAt: r.retrievedAt }
  }
  /** Licence and author of a Wikimedia Commons file (for attribution beside the image). */
  async commonsLicence(fileUrl: string): Promise<{ license: string | null; attribution: string | null }> {
    const file = decodeURIComponent(fileUrl.split('/Special:FilePath/')[1] ?? fileUrl.split('/').pop() ?? '')
    if (!file) return { license: null, attribution: null }
    const r = await this.http.get('wikidata', `${COMMONS_API()}?action=query&format=json&prop=imageinfo&iiprop=extmetadata&titles=${encodeURIComponent(`File:${file}`)}`, 30 * 24 * H, 'json', {
      gapMs: WIKIDATA ? 0 : 2000
    })
    const pages = Object.values((r.body as { query?: { pages?: Record<string, { imageinfo?: { extmetadata?: Record<string, { value?: string }> }[] }> } }).query?.pages ?? {})
    const m = pages[0]?.imageinfo?.[0]?.extmetadata ?? {}
    const strip = (s?: string) => (s ?? '').replace(/<[^>]+>/g, '').trim() || null
    return { license: strip(m.LicenseShortName?.value), attribution: strip(m.Artist?.value) ?? strip(m.Credit?.value) }
  }
}

// ---------------------------------------------------------------- HockeyTech (league-issued key required)
/**
 * HockeyTech's "modulekit" feed, which several North American leagues use for their own sites. A key is
 * issued by each league; JARVIS bundles none. Written to the feed's documented JSON shape but NOT verified
 * against the live service (no key was available when it was built); the first sync reports any mismatch.
 */
export class HockeyTechProvider {
  constructor(
    private http: HockeyHttp,
    private key: string,
    private clientCode: string
  ) {}
  private async kit(view: string, extra: Record<string, string | number>, ttl: number) {
    const q = new URLSearchParams({ feed: 'modulekit', view, key: this.key, client_code: this.clientCode, fmt: 'json', lang: 'en', ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) })
    const r = await this.http.get(`hockeytech:${this.clientCode}`, `${HOCKEYTECH}?${q}`, ttl)
    const kit = (r.body as { SiteKit?: Record<string, unknown> }).SiteKit
    if (!kit) throw new SourceError(`hockeytech:${this.clientCode}`, 'The feed answered without SiteKit data (key or client code not accepted, or the format differs).')
    return { kit, retrievedAt: r.retrievedAt }
  }
  async seasons() {
    const { kit } = await this.kit('seasons', {}, 24 * H)
    return ((kit.Seasons as Record<string, unknown>[]) ?? []).map((s) => ({
      id: String(s.season_id),
      name: String(s.season_name ?? ''),
      career: String(s.career ?? '') === '1',
      playoff: String(s.playoff ?? '') === '1',
      start: String(s.start_date ?? ''),
      end: String(s.end_date ?? '')
    }))
  }
  /** The current regular season: the latest non-playoff "career" season. */
  async currentSeason() {
    const list = (await this.seasons()).filter((s) => s.career && !s.playoff)
    return list.sort((a, b) => b.start.localeCompare(a.start))[0] ?? null
  }
  async teams(seasonId: string) {
    const { kit, retrievedAt } = await this.kit('teamsbyseason', { season_id: seasonId }, 24 * H)
    return {
      rows: ((kit.Teamsbyseason as Record<string, unknown>[]) ?? []).map((t) => ({
        key: String(t.code ?? t.id),
        id: String(t.id),
        name: String(t.name ?? ''),
        city: String(t.city ?? '') || null,
        logo: String(t.team_logo_url ?? '') || null
      })),
      retrievedAt
    }
  }
  async scorers(seasonId: string, limit = 500) {
    const { kit, retrievedAt } = await this.kit('statviewtype', { type: 'topscorers', season_id: seasonId, first: 0, limit }, 6 * H)
    return {
      rows: ((kit.Statviewtype as Record<string, unknown>[]) ?? []).map((p) => ({
        id: String(p.player_id),
        firstName: String(p.first_name ?? ''),
        lastName: String(p.last_name ?? ''),
        position: String(p.position ?? '') || null,
        team: String(p.team_code ?? '') || null,
        birthDate: String(p.birthdate ?? '') || null,
        nationality: null as string | null,
        jersey: num(Number(p.jersey_number)),
        headshot: String(p.player_image ?? p.headshot ?? '') || null,
        gp: num(Number(p.games_played)),
        g: num(Number(p.goals)),
        a: num(Number(p.assists)),
        pts: num(Number(p.points)),
        pim: num(Number(p.penalty_minutes)),
        pm: num(Number(p.plus_minus)),
        shots: num(Number(p.shots)),
        ppg: num(Number(p.power_play_goals)),
        shg: num(Number(p.short_handed_goals))
      })),
      retrievedAt
    }
  }
}
