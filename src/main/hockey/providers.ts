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
  async get(source: string, url: string, ttlMs: number, kind: 'json' | 'text' = 'json'): Promise<{ body: unknown; retrievedAt: string; cached: boolean }> {
    const hit = this.d.db.prepare('SELECT body, fetched_at, expires_at FROM hk_cache WHERE key = ?').get(url) as { body: string; fetched_at: string; expires_at: string } | undefined
    if (hit && Date.parse(hit.expires_at) > this.now().getTime()) return { body: kind === 'json' ? JSON.parse(hit.body) : hit.body, retrievedAt: hit.fetched_at, cached: true }
    const run = async () => {
      const wait = Math.max(0, this.last + (this.d.minGapMs ?? 300) - Date.now())
      if (wait) await new Promise((r) => setTimeout(r, wait))
      this.last = Date.now()
      let res: Response
      try {
        res = await (this.d.fetch ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'JARVIS-Hockey/1.0 (personal use)' } })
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
        draft: dd ? { year: dd.year, team: dd.teamAbbrev, round: dd.round, overall: dd.overallPick } : null,
        seasons: ((b.seasonTotals as Record<string, unknown>[]) ?? []).map((s) => ({ season: Number(s.season), league: String(s.leagueAbbrev ?? ''), team: name(s.teamName), gameType: Number(s.gameTypeId ?? 2), seq: Number(s.sequence ?? 0), gp: num(s.gamesPlayed), g: num(s.goals), a: num(s.assists), pts: num(s.points), pim: num(s.pim), pm: num(s.plusMinus), shots: num(s.shots), shPct: num(s.shootingPctg), toi: toiSec(s.avgToi), ppg: num(s.powerPlayGoals), ppp: num(s.powerPlayPoints), shg: num(s.shorthandedGoals), w: num(s.wins), l: num(s.losses), gaa: num(s.goalsAgainstAvg), svPct: num(s.savePctg), so: num(s.shutouts) }))
      }
    }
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
  async season(startYear: number, kind: 'skaters' | 'goalies' | 'teams') {
    const r = await this.http.get('moneypuck', `${MONEYPUCK}/${startYear}/regular/${kind}.csv`, 24 * H, 'text')
    return { rows: parseCsv(String(r.body)), retrievedAt: r.retrievedAt }
  }
}
