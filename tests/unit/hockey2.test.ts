// Hockey Intelligence 2.0: the league registry and providers (NHL schedule, Liiga, Wikidata, HockeyTech)
// against fixtures, cross-league identity links, the directory (filters and speed), Profile 2.0 extras,
// watchlist monitoring, the scouting department (evidence, citations, insufficiency, disagreements),
// the immutable prediction record and its scoring, the video tracker and pipeline, the image cache, and
// the knowledge-graph adapters.
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { HockeyAssets } from '../../src/main/hockey/assets'
import { HockeyGlobal, nameKey } from '../../src/main/hockey/global'
import { HockeyPredictions, brier, calibration } from '../../src/main/hockey/predictions'
import { HockeyHttp, HockeyTechProvider, SourceError, WikidataProvider } from '../../src/main/hockey/providers'
import { citedOnly, gradeDisagreements, HockeyScouting, jsonOf } from '../../src/main/hockey/scouting'
import { HockeyService } from '../../src/main/hockey/service'
import { HockeyVideo, samplingPlan, type VideoNative } from '../../src/main/hockey/video'
import { compareStates, HockeyWatch, type WatchState } from '../../src/main/hockey/watch'
import { ingestAll } from '../../src/main/knowledge/ingest'
import { KnowledgeStore } from '../../src/main/knowledge/store'
import { assetAllowed, assetSrc, flag, iso2, LEAGUE_SEED, leagueAdjusted, leagueIdOf } from '@shared/hockeyLeagues'
import { boxesAt, buildTracks, heatmap, trackMetrics, type Sample } from '@shared/hockeyVideo'
import { hockeyFixture, LANDINGS } from './hockeyFixtures'

// ---------------------------------------------------------------- fixtures
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const LIIGA_STANDINGS = {
  season: [
    {
      teamId: '624554857:lukko',
      teamName: 'Lukko',
      teamLogos: { lightBg: 'https://cdn.builder.io/api/v1/image/lukko-light', darkBg: 'https://cdn.builder.io/api/v1/image/lukko-dark' },
      ranking: 1,
      games: 31,
      wins: 19,
      losses: 7,
      overtimeWins: 4,
      overtimeLosses: 1,
      ties: 5,
      points: 66,
      goals: 99,
      goalsAgainst: 66,
      powerPlayPercentage: '0.2',
      shortHandedPercentage: '0.8'
    },
    {
      teamId: '397361672:tappara',
      teamName: 'Tappara',
      teamLogos: { lightBg: null, darkBg: null },
      ranking: 2,
      games: 31,
      wins: 17,
      losses: 10,
      overtimeWins: 2,
      overtimeLosses: 2,
      ties: 4,
      points: 58,
      goals: 90,
      goalsAgainst: 75,
      powerPlayPercentage: '0.18',
      shortHandedPercentage: '0.81'
    }
  ]
}
const liigaPlayer = (id: number, first: string, last: string, team: number, nat: string, gp: number, g: number, a: number, extra: Record<string, unknown> = {}) => ({
  playerId: id,
  teamId: team,
  teamName: team === 624554857 ? 'Lukko' : 'Tappara',
  teamShortName: 'X',
  role: 'H',
  firstName: first,
  lastName: last,
  nationality: nat,
  pictureUrl: `https://liiga-backend-prod.s3.eu-north-1.amazonaws.com/2027/${id}.png`,
  injured: false,
  jersey: 10,
  goalkeeper: false,
  games: gp,
  goals: g,
  assists: a,
  points: g + a,
  plusMinus: 3,
  penaltyMinutes: 4,
  shots: 40,
  timeOnIceAvg: 960,
  powerplayGoals: 2,
  penaltykillGoals: 0,
  winningGoals: 1,
  expectedGoals: 6.5,
  ...extra
})
const LIIGA_PLAYERS = [
  liigaPlayer(9001, 'Eero', 'Laine', 624554857, 'FIN', 31, 15, 20),
  liigaPlayer(9002, 'Aleksi', 'Korhonen', 397361672, 'FIN', 30, 10, 12), // same name as an NHL-database player: linked only with a confirming fact
  liigaPlayer(9003, 'Mikko', 'Virta', 397361672, 'FIN', 29, 3, 4)
]
const LIIGA_GAMES = [
  {
    id: 1,
    start: '2026-12-12T16:00:00Z',
    started: true,
    ended: true,
    finishedType: 'ENDED_DURING_REGULAR_GAME_TIME',
    homeTeam: { teamId: '624554857:lukko', teamName: 'Lukko', goals: 4 },
    awayTeam: { teamId: '397361672:tappara', teamName: 'Tappara', goals: 2 },
    iceRink: { name: 'Kivikylän Areena' }
  },
  { id: 2, start: '2026-12-14T16:00:00Z', started: false, ended: false, homeTeam: { teamId: '397361672:tappara', teamName: 'Tappara', goals: 0 }, awayTeam: { teamId: '624554857:lukko', teamName: 'Lukko', goals: 0 } }
]
const SCHEDULE = {
  previousStartDate: '2026-12-06',
  gameWeek: [
    {
      date: '2026-12-13',
      games: [
        {
          id: 2026020500,
          season: 20262027,
          gameType: 2,
          startTimeUTC: '2026-12-12T23:00:00Z',
          gameState: 'OFF',
          venue: { default: 'Scotiabank Arena' },
          gameOutcome: { lastPeriodType: 'OT' },
          homeTeam: { abbrev: 'TOR', placeName: { default: 'Toronto' }, commonName: { default: 'Maple Leafs' }, score: 3 },
          awayTeam: { abbrev: 'MTL', placeName: { default: 'Montréal' }, commonName: { default: 'Canadiens' }, score: 2 }
        },
        {
          id: 2026020501,
          season: 20262027,
          gameType: 2,
          startTimeUTC: '2026-12-14T00:00:00Z',
          gameState: 'FUT',
          venue: { default: 'Rogers Place' },
          homeTeam: { abbrev: 'EDM', placeName: { default: 'Edmonton' }, commonName: { default: 'Oilers' } },
          awayTeam: { abbrev: 'VAN', placeName: { default: 'Vancouver' }, commonName: { default: 'Canucks' } }
        },
        { id: 2026010001, season: 20262027, gameType: 1, startTimeUTC: '2026-12-13T00:00:00Z', gameState: 'OFF', homeTeam: { abbrev: 'TOR' }, awayTeam: { abbrev: 'EDM' } }
      ]
    }
  ]
}
/** Korhonen with a Finnish birth country and a Liiga season, so the Liiga record can be linked to him. */
const LANDINGS2: Record<number, unknown> = {
  ...LANDINGS,
  8470001: {
    ...(LANDINGS[8470001] as object),
    birthCountry: 'FIN',
    awards: [{ trophy: { default: 'Calder Memorial Trophy' }, seasons: [{ seasonId: 20182019 }] }],
    seasonTotals: [
      ...((LANDINGS[8470001] as { seasonTotals: unknown[] }).seasonTotals as object[]),
      { season: 20262027, leagueAbbrev: 'Liiga', teamName: { default: 'Tappara' }, gameTypeId: 2, sequence: 2, gamesPlayed: 5, goals: 1, assists: 1, points: 2 },
      { season: 20182019, leagueAbbrev: 'WC', teamName: { default: 'Finland' }, gameTypeId: 2, sequence: 3, gamesPlayed: 8, goals: 3, assists: 2, points: 5 }
    ]
  }
}

function harness(o: { failLiiga?: boolean } = {}) {
  const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-hk2-')), 'db.sqlite'))
  const db = repos.db.$raw
  const calls: string[] = []
  let clock = new Date('2026-12-13T12:00:00Z')
  const fetch = async (url: string) => {
    calls.push(url)
    const u = new URL(url)
    if (u.hostname === 'liiga.fi') {
      if (o.failLiiga) return new Response('down', { status: 503 })
      if (u.pathname.includes('/standings')) return json(LIIGA_STANDINGS)
      if (u.pathname.includes('/players/stats')) return json(LIIGA_PLAYERS)
      if (u.pathname.includes('/games')) return json(LIIGA_GAMES)
      return new Response('nf', { status: 404 })
    }
    if (u.hostname === 'api-web.nhle.com' && u.pathname.startsWith('/v1/schedule/')) return json(u.pathname.endsWith('/now') ? SCHEDULE : { gameWeek: [] })
    if (u.hostname === 'search.d3.nhle.com') return json([{ playerId: '8447400', name: 'Wayne Gretzky', positionCode: 'C', active: false, lastTeamAbbrev: 'NYR', lastSeasonId: '19981999', birthCountry: 'CAN' }])
    const kind = u.hostname === 'api-web.nhle.com' ? 'web' : u.hostname === 'api.nhle.com' ? 'stats' : 'moneypuck'
    const path =
      kind === 'web' ? u.pathname.replace(/^\/v1\//, '') + u.search : kind === 'stats' ? u.pathname.replace(/^\/stats\/rest\/en\//, '') + u.search : u.pathname.replace(/^\/moneypuck\/playerData\/seasonSummary\//, '')
    const f = hockeyFixture(kind, decodeURIComponent(path), { landings: LANDINGS2 })
    return f ? new Response(f.body, { status: 200, headers: { 'content-type': f.type } }) : new Response('not found', { status: 404 })
  }
  let keys: Record<string, string> = {}
  const hk = new HockeyService({ db, fetch: fetch as never, now: () => clock, minGapMs: 0 })
  const g = new HockeyGlobal({ db, http: hk.http, base: hk, keys: () => keys, setKeys: (k) => (keys = k) })
  g.seed()
  const watch = new HockeyWatch({ db, base: hk, global: g })
  const preds = new HockeyPredictions({ db, base: hk, global: g })
  return { db, hk, g, watch, preds, calls, keys: () => keys, setClock: (d: Date) => (clock = d) }
}
async function loaded() {
  const h = harness()
  await h.hk.syncStandings()
  await h.hk.syncSeasonStats()
  await h.hk.syncRosters()
  await h.hk.syncProspects()
  await h.hk.syncDraft()
  for (const id of [8470001, 8470004, 8490001, 8490002, 8490003]) await h.hk.loadProfile(id)
  h.g.mirrorNhlTeams()
  return h
}

// ---------------------------------------------------------------- registry and helpers
describe('hockey 2.0 — the league registry', () => {
  it('covers every competition the specification names, and resolves the names other sources use', () => {
    const ids = LEAGUE_SEED.map((l) => l.id)
    for (const id of [
      'NHL',
      'AHL',
      'ECHL',
      'OHL',
      'WHL',
      'QMJHL',
      'NCAA',
      'USHL',
      'BCHL',
      'NAHL',
      'KHL',
      'VHL',
      'MHL',
      'SHL',
      'HA',
      'LIIGA',
      'MESTIS',
      'DEL',
      'DEL2',
      'NL',
      'SL',
      'CZE',
      'SVK',
      'ICEHL',
      'NOR',
      'DEN',
      'EIHL',
      'FRA',
      'POL',
      'WC',
      'WC-D',
      'WJC',
      'OG',
      'U18'
    ])
      expect(ids).toContain(id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(leagueIdOf('J20 Nationell')).toBe('J20')
    expect(leagueIdOf('WJC-20')).toBe('WJC')
    expect(leagueIdOf('czechia')).toBe('CZE')
    expect(leagueIdOf('HockeyAllsvenskan')).toBe('HA')
    expect(leagueIdOf('QC Int PW')).toBeNull()
  })
  it('translates production only where a league factor exists', () => {
    expect(leagueAdjusted(41 + 52, 64, 0.14)).toBeCloseTo((93 / 64) * 82 * 0.14)
    expect(leagueAdjusted(30, 30, null)).toBeNull()
    expect(leagueAdjusted(30, 0, 0.5)).toBeNull()
  })
  it('makes flags from either country-code length and allows images only from official hosts', () => {
    expect(iso2('FIN')).toBe('FI')
    expect(iso2('se')).toBe('SE')
    expect(flag('CAN')).toBe('🇨🇦')
    expect(flag(null)).toBe('')
    expect(assetAllowed('https://assets.nhle.com/logos/nhl/svg/TOR_light.svg')).toBe(true)
    expect(assetAllowed('http://assets.nhle.com/x.svg')).toBe(false)
    expect(assetAllowed('https://evil.example/logo.svg')).toBe(false)
    expect(assetSrc('ftp://x/logo.svg')).toBeNull() // only web URLs; the main process enforces the allowed hosts
    expect(assetSrc('https://assets.nhle.com/a b.svg')).toBe(`jarvis-media://hockey/img?u=${encodeURIComponent('https://assets.nhle.com/a b.svg')}`)
  })
  it('is data, not code: competitions are added and edited at run time; keys go to the vault', () => {
    const h = harness()
    const n = h.g.registry().length
    h.g.addLeague({ id: 'ALPS', name: 'Alps Hockey League', region: 'europe', country: 'IT,AT', level: 'pro', tier: 2, aliases: ['AlpsHL'] })
    expect(h.g.registry()).toHaveLength(n + 1)
    expect(h.g.idOf('AlpsHL')).toBe('ALPS')
    expect(() => h.g.addLeague({ id: 'ALPS', name: 'x', region: 'europe', level: 'pro' })).toThrow(/already exists/)
    expect(h.g.updateLeague('ALPS', { nhle: 0.2 }).nhle).toBe(0.2)
    expect(() => h.g.updateLeague('SHL', { provider: 'liiga' })).toThrow(/only Liiga/)
    // Seeding again keeps user edits and adds nothing twice.
    h.g.updateLeague('KHL', { nhle: 0.8 })
    h.g.seed()
    expect(h.g.registry()).toHaveLength(n + 1)
    expect(h.g.leagueRow('KHL').nhle).toBe(0.8)
    // HockeyTech: unavailable until a league-issued key is saved; the key is stored, not returned.
    expect(h.g.providerStatus(h.g.leagueRow('OHL')).connected).toBe(false)
    const st = h.g.setLeagueKey('OHL', 'abc123')
    expect(st.connected).toBe(true)
    expect(JSON.stringify(st)).not.toContain('abc123')
    expect(h.keys()).toEqual({ OHL: 'abc123' })
    h.g.setLeagueKey('OHL', '')
    expect(h.keys()).toEqual({})
    expect(() => h.g.setLeagueKey('SHL', 'x')).toThrow(/does not use/)
  })
})

// ---------------------------------------------------------------- providers and sync
describe('hockey 2.0 — league data', () => {
  it('syncs Liiga standings, clubs, players and games, and the NHL schedule', async () => {
    const h = await loaded()
    const r = await h.g.syncLiiga()
    expect(r).toMatch(/2 clubs, 3 players, 2 games/)
    const lg = h.g.league('LIIGA')
    expect(lg.standings.map((s) => s.name)).toEqual(['Lukko', 'Tappara'])
    expect(lg.teams.find((t) => t.name === 'Lukko')?.logo).toBe('https://cdn.builder.io/api/v1/image/lukko-light')
    expect(lg.scorers[0]).toMatchObject({ name: 'Eero Laine', pts: 35, teamName: 'Lukko' })
    expect(lg.results[0]).toMatchObject({ home_name: 'Lukko', home_score: 4, away_score: 2, state: 'final', venue: 'Kivikylän Areena' })
    expect(lg.upcoming[0]).toMatchObject({ home_score: null, state: 'scheduled' })
    expect(lg.league.connected).toBe(true)
    expect(lg.missing).toEqual([])
    expect(await h.g.syncSchedule()).toMatch(/2 games/) // the preseason game is left out
    const nhl = h.g.league('NHL')
    expect(nhl.results[0]).toMatchObject({ home: 'TOR', home_score: 3, away_score: 2, ending: 'OT' })
    expect(nhl.upcoming[0]).toMatchObject({ home: 'EDM', state: 'scheduled' })
    const games = h.g.games()
    expect(games.results.some((x) => x.league === 'LIIGA')).toBe(true)
    expect(games.upcoming.find((x) => x.league === 'NHL')?.homeLabel).toBe('EDM')
  })
  it('links a league player to an NHL record only with a confirming fact, never on name alone', async () => {
    const h = await loaded()
    await h.g.syncLiiga()
    const kor = h.db.prepare("SELECT player_id, link_method FROM hk_league_players WHERE league = 'LIIGA' AND ext_id = '9002'").get() as { player_id: number; link_method: string }
    expect(kor.player_id).toBe(8470001)
    expect(kor.link_method).toMatch(/nationality/)
    // The same name with a different nationality and no career row is not linked.
    h.db
      .prepare("INSERT INTO hk_league_players (league, ext_id, first_name, last_name, full_name, nationality, source, retrieved_at) VALUES ('LIIGA', '9100', 'Gavin', 'Pelletier', 'Gavin Pelletier', 'SWE', 'liiga', 'x')")
      .run()
    expect(h.g.linkPlayers('LIIGA')).toBe(0)
    // Two NHL-database players with the same name: ambiguous, not linked even with a birth date match missing.
    h.db
      .prepare(
        "INSERT INTO hk_players (id, first_name, last_name, full_name, birth_country, source, retrieved_at) VALUES (1, 'Mikko', 'Virta', 'Mikko Virta', 'FIN', 'nhl', 'x'), (2, 'Mikko', 'Virta', 'Mikko Virta', 'FIN', 'nhl', 'x')"
      )
      .run()
    expect(h.g.linkPlayers('LIIGA')).toBe(0)
    // A birth-date match links with high confidence.
    h.db.prepare("UPDATE hk_players SET birth_date = '2001-01-01' WHERE id = 2").run()
    h.db.prepare("UPDATE hk_league_players SET birth_date = '2001-01-01' WHERE ext_id = '9003'").run()
    expect(h.g.linkPlayers('LIIGA')).toBe(1)
    expect(nameKey('Patrik Laine')).toBe(nameKey('PÁTRIK  laine'))
  })
  it('reports a league without a feed honestly, with the careers of players who played there', async () => {
    const h = await loaded()
    const v = h.g.league('OHL')
    expect(v.league.connected).toBe(false)
    expect(v.league.status).toMatch(/key issued by the league/)
    expect(v.missing).toEqual(expect.arrayContaining(['standings', 'schedule and results', 'full player statistics']))
    expect(v.alumni.map((a) => a.name)).toContain('Gavin Pelletier')
    expect(v.nhleNote).toMatch(/0.14/)
    expect(h.g.league('EIHL').nhleNote).toMatch(/not translated/)
    const ls = h.g.leagues().find((l) => l.id === 'SHL')!
    expect(ls.coverage.careerPlayers).toBe(1)
  })
  it('records a source outage without breaking the cycle', async () => {
    const h = harness({ failLiiga: true })
    await expect(h.g.syncLiiga()).rejects.toBeInstanceOf(SourceError)
    const src = h.db.prepare("SELECT status FROM hk_sources WHERE id = 'liiga'").get() as { status: string }
    expect(src.status).toBe('error')
    expect(h.g.providerStatus(h.g.leagueRow('LIIGA')).status).toMatch(/failed/)
  })
  it('finds historical players through the NHL all-time search', async () => {
    const h = await loaded()
    const r = await h.g.searchAll('Gretzky')
    expect(r.historical[0]).toMatchObject({ id: 8447400, name: 'Wayne Gretzky', active: false, lastSeason: 19981999 })
    expect((await h.g.searchAll('Liiga')).leagues[0].id).toBe('LIIGA')
  })
  it('parses Wikidata identity (hockey items only) and Commons licences', async () => {
    const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-hk2w-')), 'db.sqlite'))
    const db = repos.db.$raw
    const fetch = async (url: string) => {
      const u = new URL(url)
      if (u.pathname.endsWith('/w/api.php') && u.hostname === 'www.wikidata.org')
        return json({
          search: [
            { id: 'Q1', label: 'Kontinental Hockey League season', description: '2019–20 season' },
            { id: 'Q190001', label: 'Kontinental Hockey League', description: 'Russia-based ice hockey league' }
          ]
        })
      if (u.hostname === 'query.wikidata.org') {
        const q = u.searchParams.get('query') ?? ''
        if (q.includes('p:P118'))
          return json({
            results: {
              bindings: [
                { t: { value: 'http://www.wikidata.org/entity/Q2' }, tLabel: { value: 'Ak Bars Kazan' }, venueLabel: { value: 'Tatneft Arena' }, cityLabel: { value: 'Kazan' }, c2: { value: 'RU' } },
                { t: { value: 'http://www.wikidata.org/entity/Q3' }, tLabel: { value: 'Q3' } }
              ]
            }
          })
        return json({
          results: {
            bindings: [{ c2: { value: 'RU' }, inception: { value: '2008-01-01T00:00:00Z' }, logo: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/KHL%20logo.svg' }, website: { value: 'http://en.khl.ru' } }]
          }
        })
      }
      if (u.hostname === 'commons.wikimedia.org') return json({ query: { pages: { '1': { imageinfo: [{ extmetadata: { LicenseShortName: { value: 'Public domain' }, Artist: { value: '<a href="x">KHL</a>' } } }] } } } })
      return new Response('nf', { status: 404 })
    }
    const wd = new WikidataProvider(new HockeyHttp({ db, fetch: fetch as never, minGapMs: 0 }))
    expect((await wd.findLeague('Kontinental Hockey League'))?.qid).toBe('Q190001')
    const info = await wd.leagueInfo('Q190001')
    expect(info).toMatchObject({ countries: ['RU'], founded: '2008', logo: 'https://commons.wikimedia.org/wiki/Special:FilePath/KHL%20logo.svg' })
    const teams = await wd.leagueTeams('Q190001')
    expect(teams.rows).toEqual([expect.objectContaining({ name: 'Ak Bars Kazan', arena: 'Tatneft Arena', city: 'Kazan', country: 'RU' })])
    expect(await wd.commonsLicence(info.logo!)).toEqual({ license: 'Public domain', attribution: 'KHL' })
    await expect(wd.leagueInfo('Q1; DROP')).rejects.toThrow()
  })
  it('reads the HockeyTech feed shape and refuses an answer without SiteKit data', async () => {
    const repos = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-hk2h-')), 'db.sqlite'))
    const db = repos.db.$raw
    let bad = false
    const fetch = async (url: string) => {
      const v = new URL(url).searchParams.get('view')
      if (bad) return json({ error: 'Invalid key' })
      if (v === 'seasons')
        return json({
          SiteKit: {
            Seasons: [
              { season_id: '80', season_name: '2026-27 Regular Season', career: '1', playoff: '0', start_date: '2026-09-25' },
              { season_id: '79', season_name: '2025-26 Playoffs', career: '1', playoff: '1', start_date: '2026-03-20' }
            ]
          }
        })
      if (v === 'teamsbyseason') return json({ SiteKit: { Teamsbyseason: [{ id: '1', code: 'KGN', name: 'Kingston Frontenacs', city: 'Kingston', team_logo_url: 'https://assets.leaguestat.com/ohl/logos/1.png' }] } })
      return json({
        SiteKit: {
          Statviewtype: [{ player_id: '77', first_name: 'Jacob', last_name: 'Ouellette', position: 'C', team_code: 'KGN', games_played: '30', goals: '20', assists: '25', points: '45', birthdate: '2009-02-11' }]
        }
      })
    }
    const ht = new HockeyTechProvider(new HockeyHttp({ db, fetch: fetch as never, minGapMs: 0 }), 'k', 'ohl')
    expect((await ht.currentSeason())?.id).toBe('80')
    expect((await ht.teams('80')).rows[0]).toMatchObject({ key: 'KGN', logo: 'https://assets.leaguestat.com/ohl/logos/1.png' })
    expect((await ht.scorers('80')).rows[0]).toMatchObject({ id: '77', pts: 45, birthDate: '2009-02-11' })
    bad = true
    db.prepare('DELETE FROM hk_cache').run()
    await expect(ht.seasons()).rejects.toThrow(/SiteKit/)
  })
})

// ---------------------------------------------------------------- directory and profiles
describe('hockey 2.0 — directory and profiles', () => {
  it('filters by league (aliases), position, nationality, age, draft eligibility and statistics', async () => {
    const h = await loaded()
    await h.g.syncLiiga()
    const all = h.g.directory({ limit: 500 })
    expect(all.total).toBeGreaterThan(10)
    const liiga = h.g.directory({ league: 'LIIGA' })
    // Liiga players without an NHL link, plus NHL-database players whose latest season was in Liiga.
    expect(liiga.rows.map((r) => r.name)).toEqual(expect.arrayContaining(['Eero Laine', 'Mikko Virta']))
    expect(liiga.rows.find((r) => r.name === 'Aleksi Korhonen')).toBeUndefined() // linked: shown once, as the NHL record
    expect(h.g.directory({ league: 'OHL' }).rows.map((r) => r.name)).toContain('Gavin Pelletier')
    expect(h.g.directory({ nationality: 'FI' }).rows.every((r) => iso2(String(r.nationality)) === 'FI')).toBe(true)
    expect(h.g.directory({ nationality: 'FIN' }).total).toBe(h.g.directory({ nationality: 'FI' }).total)
    expect(h.g.directory({ position: 'D' }).rows.every((r) => r.position === 'D')).toBe(true)
    const young = h.g.directory({ ageMax: 20 })
    expect(young.rows.length).toBeGreaterThan(0)
    expect(young.rows.every((r) => r.age !== null && Number(r.age) <= 20)).toBe(true)
    expect(h.g.directory({ ageMin: 30 }).rows.every((r) => Number(r.age) >= 30)).toBe(true)
    expect(h.g.directory({ minPpg: 1.2, minGp: 20 }).rows.every((r) => Number(r.ppg) >= 1.2)).toBe(true)
    const adj = h.g.directory({ sort: 'adjusted', minGp: 10 })
    const vals = adj.rows.map((r) => r.adjusted82 ?? -1)
    expect(vals).toEqual([...vals].sort((a, b) => b - a))
    // Draft eligibility uses the calendar rule: only undrafted players of eligible age.
    h.db.prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, birth_date, source, retrieved_at) VALUES (5, 'Draft', 'Kid', 'Draft Kid', '2009-05-01', 'nhl', 'x')").run()
    expect(h.g.directory({ draftEligible: 2027 }).rows.map((r) => r.name)).toEqual(['Draft Kid'])
  })
  it('answers directory queries over thousands of players quickly', async () => {
    const h = harness()
    const ins = h.db.prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, birth_date, birth_country, source, retrieved_at) VALUES (?, 'P', ?, ?, ?, ?, ?, 'nhl', 'x')")
    const sea = h.db.prepare("INSERT INTO hk_player_seasons (player_id, season, league, team, game_type, seq, gp, g, a, pts, source, retrieved_at) VALUES (?, ?, ?, 'T', 2, 1, ?, ?, ?, ?, 'nhl', 'x')")
    h.db.transaction(() => {
      for (let i = 1; i <= 6000; i++) {
        ins.run(i, `N${i}`, `P N${i}`, ['C', 'L', 'R', 'D', 'G'][i % 5], `${1990 + (i % 18)}-0${1 + (i % 9)}-1${i % 9}`, ['CAN', 'USA', 'SWE', 'FIN'][i % 4])
        for (const s of [20242025, 20252026]) sea.run(i, s, ['NHL', 'OHL', 'SHL', 'KHL'][i % 4], 40, i % 20, i % 25, (i % 20) + (i % 25))
      }
    })()
    const t0 = performance.now()
    const r = h.g.directory({ league: 'SHL', position: 'F', ageMax: 30, minGp: 10, sort: 'adjusted' })
    const ms = performance.now() - t0
    expect(r.total).toBeGreaterThan(100)
    expect(ms).toBeLessThan(1500)
  })
  it('compares two teams on the same measures with league ranks', async () => {
    const h = await loaded()
    const c = h.hk.teamCompare('TOR', 'MTL')
    const gf = c.rows.find((r) => r.label === 'Goals for per game')!
    expect(gf.rankA).toBeLessThan(gf.rankB!)
    expect(c.of).toBe(4)
    expect(() => h.hk.teamCompare('TOR', 'XYZ')).toThrow(/not loaded/)
    expect(h.hk.team('TOR').seasons.length).toBeGreaterThan(0)
  })
  it('builds the career timeline across leagues, moves, international play and awards', async () => {
    const h = await loaded()
    const x = h.g.profileExtras(8470001)
    expect(x.stints.map((s) => `${s.league}:${s.team}`)).toEqual(['Liiga:Tappara', 'NHL:Toronto Maple Leafs', 'NHL:Toronto Maple Leafs', 'Liiga:Tappara'])
    expect(x.transfers.filter((t) => t.crossLeague)).toHaveLength(2)
    expect(x.international).toEqual([expect.objectContaining({ league: 'WC', leagueName: 'IIHF World Championship', gp: 8 })])
    expect(x.awards).toEqual([expect.objectContaining({ trophy: 'Calder Memorial Trophy', season: 20182019 })])
    expect(x.identity).toMatchObject({ nat2: 'FI', nationality: 'Finland', status: 'NHL roster' })
    expect(x.identity.age).toBe(27)
    const liigaRow = x.career.find((r) => r.league === 'Liiga' && r.season === 20172018)!
    expect(liigaRow.adjusted82).toBeCloseTo((34 / 50) * 82 * 0.44)
    expect(h.g.profileExtras(8490002).identity.status).toBe('MTL prospect')
  })
})

// ---------------------------------------------------------------- watchlists
const st = (o: Partial<WatchState>): WatchState => ({
  name: 'P',
  team: 'A',
  league: 'OHL',
  season: 20262027,
  gp: 10,
  g: 5,
  a: 5,
  pts: 10,
  rank: null,
  rankCategory: null,
  scoutRun: null,
  scoutSummary: null,
  asOf: '2026-12-13',
  source: 'NHL',
  ...o
})
describe('hockey 2.0 — watchlist monitoring', () => {
  it('turns meaningful changes into alerts with evidence, and ignores noise', () => {
    expect(compareStates(st({}), st({ gp: 11, pts: 11 }), '2026-12-01')).toEqual([])
    expect(compareStates(st({}), st({ gp: 11, pts: 15 }), '2026-12-01')[0]).toMatchObject({ kind: 'big-game', evidence: [{ label: 'Points', before: 10, after: 15 }, expect.anything()] })
    expect(compareStates(st({}), st({ gp: 14, pts: 18 }), '2026-12-01').map((a) => a.kind)).toEqual(['streak'])
    expect(compareStates(st({}), st({ gp: 16, pts: 22 }), '2026-12-01').map((a) => a.kind)).toEqual(['streak', 'production'])
    expect(compareStates(st({}), st({ gp: 20, pts: 11 }), '2026-12-01')[0]).toMatchObject({ kind: 'production', title: expect.stringMatching(/down 90%/) })
    expect(compareStates(st({}), st({ team: 'B' }), '2026-12-01')[0].kind).toBe('team')
    expect(compareStates(st({}), st({ league: 'AHL', team: 'B', gp: 2, pts: 1 }), '2026-12-01')[0].kind).toBe('league')
    expect(compareStates(st({ rank: 20, rankCategory: 'na' }), st({ rank: 9, rankCategory: 'na' }), '2026-12-01')[0]).toMatchObject({ kind: 'ranking', title: expect.stringMatching(/20 → 9/) })
    expect(compareStates(st({ rank: 20, rankCategory: 'na' }), st({ rank: 17, rankCategory: 'na' }), '2026-12-01')).toEqual([])
    expect(compareStates(st({}), st({ scoutRun: 4, scoutSummary: 'x' }), '2026-12-01')[0].kind).toBe('scouting')
  })
  it('keeps custom lists with priorities and notes, snapshots changes and alerts once', async () => {
    const h = await loaded()
    const list = h.watch.createList('OHL targets')
    const item = h.watch.add({ kind: 'player', id: 8490001 }, { listId: list, priority: 1, notes: 'quick feet, great edges' })
    h.watch.add({ kind: 'ranked', year: 2027, name: 'Jacob Ouellette', birthDate: '2009-02-11' })
    // Without a list, a player goes to the first list (a default "Watchlist" is created only when none exists).
    expect(h.watch.lists().map((l) => [l.name, l.items.length])).toEqual([['OHL targets', 2]])
    expect(h.watch.monitor()).toEqual({ checked: 2, alerts: 0 }) // nothing changed since the baseline
    // A week later he has scored 9 points in 3 new games: a scoring run, alerted with evidence, at high priority.
    h.setClock(new Date('2026-12-20T12:00:00Z'))
    h.db.prepare('UPDATE hk_player_seasons SET gp = gp + 3, pts = pts + 9 WHERE player_id = 8490001 AND season = 20252026').run()
    expect(h.watch.monitor().alerts).toBe(1)
    const a = h.watch.alerts()[0]
    expect(a).toMatchObject({ kind: 'watch:streak', importance: 3, player_id: 8490001 })
    expect((a.evidence as { label: string }[]).map((e) => e.label)).toEqual(['Points', 'Games played'])
    expect(h.watch.monitor().alerts).toBe(0) // not repeated
    expect(h.watch.history('p:8490001')).toHaveLength(2)
    h.watch.update(item, { priority: 3, notes: 'edges improving' })
    expect(h.watch.lists()[0].items.find((i) => i.id === item)).toMatchObject({ priority: 3, notes: 'edges improving' })
    h.watch.remove(item)
    expect(h.watch.lists()[0].items.map((i) => i.name)).toEqual(['Jacob Ouellette'])
    expect(() => h.watch.add({ kind: 'player', id: 123 })).toThrow(/not in the hockey database/)
  })
  it('finds trending players from daily season snapshots', async () => {
    const h = await loaded()
    expect(h.watch.trending().rows).toEqual([])
    expect(h.watch.snapshotSeasons()).toBeGreaterThan(0)
    expect(h.watch.snapshotSeasons()).toBe(0) // once a day
    h.setClock(new Date('2026-12-21T12:00:00Z'))
    h.db.prepare('UPDATE hk_player_seasons SET gp = gp + 4, pts = pts + 8 WHERE player_id = 8470004 AND seq = -1').run()
    h.watch.snapshotSeasons()
    const t = h.watch.trending()
    expect(t.rows[0]).toMatchObject({ name: 'Dmitri Volkov', pts: 8, gp: 4, league: 'NHL' })
  })
})

// ---------------------------------------------------------------- predictions
describe('hockey 2.0 — the prediction record', () => {
  it('is permanent: the database refuses to change or delete a prediction or its outcome', async () => {
    const h = await loaded()
    const id = h.preds.record({ playerId: 8490001, by: 'lead', kind: 'season_ppg', statement: 'x', targetSeason: 20252026, targetLeague: 'OHL', low: 1, high: 1.6, expected: 1.3, evidence: ['e'], confidence: 0.6 })
    expect(() => h.db.prepare('UPDATE hk_predictions SET confidence = 0.9 WHERE id = ?').run(id)).toThrow(/permanent/)
    expect(() => h.db.prepare('DELETE FROM hk_predictions WHERE id = ?').run(id)).toThrow(/permanent/)
    expect(() => h.preds.record({ playerId: 8490001, by: 'lead', kind: 'season_ppg', statement: 'x', targetSeason: 20252026, low: 2, high: 1, evidence: [], confidence: 0.5 })).toThrow(/range/)
    expect(() => h.preds.record({ playerId: 8490001, by: 'lead', kind: 'role', statement: 'x', targetSeason: 20252026, role: 'superstar' as never, evidence: [], confidence: 0.5 })).toThrow(/Unknown role/)
    expect(() => h.preds.record({ playerId: 8490001, by: 'lead', kind: 'role', statement: 'x', targetSeason: 20252026, role: 'nhl-games', evidence: [], confidence: 1 })).toThrow(/probability/)
    h.preds.resolve()
    expect(() => h.db.prepare('UPDATE hk_prediction_outcomes SET hit = 0').run()).toThrow(/permanent/)
  })
  it('resolves predictions against the actual season, scores them and reports calibration', async () => {
    const h = await loaded()
    // Pelletier, OHL 2025–26: 93 points in 64 games = 1.45 per game.
    const hit = h.preds.record({ playerId: 8490001, by: 'lead', kind: 'season_ppg', statement: 'hit', targetSeason: 20252026, targetLeague: 'OHL', low: 1.2, high: 1.6, expected: 1.4, evidence: [], confidence: 0.7 })
    const miss = h.preds.record({
      playerId: 8490001,
      by: 'model:baseline-v1',
      kind: 'season_ppg',
      statement: 'miss',
      targetSeason: 20252026,
      targetLeague: 'OHL',
      low: 0.5,
      high: 0.9,
      expected: 0.7,
      evidence: [],
      confidence: 0.6
    })
    const role = h.preds.record({ playerId: 8490001, by: 'lead', kind: 'role', statement: 'no NHL', targetSeason: 20252026, role: 'no-nhl', evidence: [], confidence: 0.9 })
    const future = h.preds.record({ playerId: 8490001, by: 'lead', kind: 'season_ppg', statement: 'later', targetSeason: 20262027, targetLeague: 'OHL', low: 1, high: 2, expected: 1.5, evidence: [], confidence: 0.5 })
    // The profile was refreshed before the 2026 horizon (July 1): the role cannot be judged on stale data yet.
    h.db.prepare("UPDATE hk_players SET profile_at = '2026-09-01T00:00:00Z' WHERE id = 8490001").run()
    expect(h.preds.resolve()).toEqual({ resolved: 3, unverifiable: 0, waiting: 0 })
    const rows = h.preds.list()
    const by = (id: number) => rows.find((r) => r.id === id)!
    expect(by(hit)).toMatchObject({ hit: 1, note: 'Correct' })
    expect(by(hit).brier).toBeCloseTo(0.09)
    expect(by(hit).abs_error).toBeCloseTo(Math.abs(1.4 - 93 / 64))
    expect(by(miss)).toMatchObject({ hit: 0 })
    expect(by(miss).brier).toBeCloseTo(0.36)
    expect(by(role)).toMatchObject({ hit: 1 })
    expect(by(future).hit).toBeNull()
    const p = h.preds.performance()
    expect(p).toMatchObject({ total: 4, open: 1 })
    expect(p.overall.accuracy).toBeCloseTo(2 / 3)
    expect(p.byForecaster.find((f) => f.key === 'lead')?.accuracy).toBe(1)
    expect(p.byForecaster.find((f) => f.key === 'model:baseline-v1')?.accuracy).toBe(0)
    expect(p.byLeague[0].key).toBe('OHL')
    expect(p.byPlayerType[0].key).toBe('F-prospect')
    // A target season with no usable record becomes "unverifiable" six months after the horizon.
    const gone = h.preds.record({ playerId: 8490003, by: 'lead', kind: 'season_ppg', statement: 'gone', targetSeason: 20262027, targetLeague: 'NCAA', low: 1, high: 2, expected: 1.5, evidence: [], confidence: 0.5 })
    h.setClock(new Date('2028-02-01T00:00:00Z'))
    h.preds.resolve()
    expect(h.preds.list().find((r) => r.id === gone)).toMatchObject({ hit: -1, brier: null })
  })
  it('scores and calibrates correctly', () => {
    expect(brier(0.8, true)).toBeCloseTo(0.04)
    expect(brier(0.8, false)).toBeCloseTo(0.64)
    const c = calibration([
      { confidence: 0.55, hit: 1 },
      { confidence: 0.58, hit: 0 },
      { confidence: 0.85, hit: 1 },
      { confidence: 0.7, hit: -1 }
    ])
    expect(c.find((b) => b.band === '0–50%')?.n).toBe(0)
    expect(c.find((b) => b.band === '50–60%')).toMatchObject({ n: 2, observed: 0.5 })
    expect(c.find((b) => b.band === '80–90%')).toMatchObject({ n: 1, observed: 1 })
    expect(c.find((b) => b.band === '60–70%')?.n).toBe(0) // the unverifiable one is excluded
  })
  it('measures top-six roles by ice time among teammates', async () => {
    const h = await loaded()
    const ins = h.db.prepare(
      "INSERT INTO hk_player_seasons (player_id, season, league, team, game_type, seq, gp, toi_per_game, source, retrieved_at) VALUES (?, 20252026, 'NHL', 'Toronto Maple Leafs', 2, 9, 70, ?, 'nhl', 'x')"
    )
    const pl = h.db.prepare("INSERT INTO hk_players (id, first_name, last_name, full_name, position, source, retrieved_at) VALUES (?, 'F', ?, ?, 'C', 'nhl', 'x')")
    for (let i = 0; i < 7; i++) (pl.run(100 + i, `F${i}`, `F F${i}`), ins.run(100 + i, 1300 - i * 10))
    const id = h.preds.record({ playerId: 8470001, by: 'lead', kind: 'role', statement: 'top six', targetSeason: 20252026, role: 'top-six-f', evidence: [], confidence: 0.6 })
    h.db.prepare("UPDATE hk_players SET profile_at = '2026-08-01T00:00:00Z' WHERE id = 8470001").run()
    h.preds.resolve()
    const r = h.preds.list().find((x) => x.id === id)!
    // Korhonen's 20:30 (1230 s) ranks 8th among Toronto forwards here: not top six.
    expect(r.hit).toBe(0)
    expect(r.actual?.text).toMatch(/rank 8/)
  })
})

// ---------------------------------------------------------------- scouting
describe('hockey 2.0 — the AI scouting department', () => {
  it('keeps only cited claims, reads model JSON and detects grade disagreements', () => {
    const ids = new Set(['E1', 'E2'])
    expect(citedOnly(['Strong shot [E1]', 'Great skater', 'Fast [E9]', 'Both [E1][E2]'], ids)).toEqual({ kept: ['Strong shot [E1]', 'Both [E1][E2]'], dropped: 2 })
    expect(jsonOf('Here: {"a": 1} done')).toEqual({ a: 1 })
    expect(jsonOf('no json')).toBeNull()
    expect(
      gradeDisagreements([
        { scout: 'offense', grade: 8 },
        { scout: 'defense', grade: 4 },
        { scout: 'skating', grade: null }
      ])
    ).toEqual([{ topic: 'overall grade', scouts: ['offense', 'defense'], positions: 'offense grades 8/10, defense grades 4/10' }])
  })
  it('routes evidence by area; a scout without evidence files "insufficient", with no model call', async () => {
    const h = await loaded()
    const prompts: string[] = []
    const complete = async (p: { system: string; prompt: string }) => {
      prompts.push(p.system)
      if (/lead scout/.test(p.system))
        return JSON.stringify({
          summary: 'A productive junior centre; skating unknown.',
          grade: 7,
          strengths: ['Production [E2]', 'Invented claim'],
          weaknesses: ['Small sample [E3]'],
          projection: 'Top-nine NHL forward if production holds.',
          uncertainty: 'No viewing.',
          confidence: 0.55,
          disagreements: [{ topic: 'overall grade', scouts: ['offense', 'development'], positions: 'offense 8 vs development 4', resolution: 'Production is real; development risk is age-relative.' }],
          resolution: 'Weighted the statistics.',
          predictions: [
            { kind: 'season_ppg', targetSeason: 20262027, league: 'OHL', low: 1.2, high: 1.7, expected: 1.45, confidence: 0.6, statement: '1.2–1.7 P/GP in the OHL' },
            { kind: 'role', targetSeason: 20272028, role: 'nhl-games', confidence: 0.35 },
            { kind: 'season_ppg', targetSeason: 20302031, league: 'NHL', low: 0.5, high: 0.9, confidence: 0.5 },
            { kind: 'role', targetSeason: 20272028, role: 'franchise player', confidence: 0.5 }
          ]
        })
      const grade = /Offensive/.test(p.system) ? 8 : /Development/.test(p.system) ? 4 : 6
      return `Report: ${JSON.stringify({ grade, strengths: ['Scoring rate [E2]', 'Uncited opinion'], weaknesses: ['Limited data [E1]'], statContext: 'OHL scoring at 18.', projection: 'Upward.', uncertainty: 'One league only.', confidence: 0.7 })}`
    }
    const sc = new HockeyScouting({ db: h.db, base: h.hk, global: h.g, predictions: h.preds, complete, aiReady: () => true, modelLabel: () => 'test-model' })
    const ev = sc.evidence(8490001)
    expect(ev.byScout.skating).toEqual(['E1']) // identity only: no skating observation
    expect(ev.items.some((i) => i.kind === 'model' && /JARVIS prospect model/.test(i.text))).toBe(true)
    const runId = await sc.scout(8490001)
    const v = sc.run_(runId)
    expect(v.run).toMatchObject({ status: 'done', summary: 'A productive junior centre; skating unknown.', model: 'test-model' })
    const rep = (s: string) => v.reports.find((r) => r.scout === s)!
    expect(rep('skating')).toMatchObject({ insufficient: 1, grade: null, model: 'none (no model call)' })
    expect(String(rep('skating').uncertainty)).toMatch(/Skating cannot be judged from statistics/)
    expect(rep('offense')).toMatchObject({ insufficient: 0, grade: 8, strengths: ['Scoring rate [E2]'] })
    expect(String(rep('offense').uncertainty)).toMatch(/1 uncited claim removed/)
    expect(rep('lead').strengths).toEqual(['Production [E2]'])
    expect(prompts.filter((s) => /Skating scout/.test(s))).toHaveLength(0)
    // Disagreements: the lead's own plus detected grade gaps it did not discuss.
    expect((v.run.disagreements as { scouts: string[]; resolution: string }[]).find((d) => d.scouts.includes('development'))?.resolution).toMatch(/age-relative/)
    // Only valid, checkable predictions are recorded (the 2030 season and the unknown role are skipped), plus the baseline.
    const preds = h.preds.list({ playerId: 8490001 })
    expect(preds.map((p) => `${p.by}:${p.kind}:${p.target_season}`).sort()).toEqual(['lead:role:20272028', 'lead:season_ppg:20262027', 'model:baseline-v1:season_ppg:20262027'])
    expect(() => h.db.prepare("UPDATE hk_scout_reports SET grade = 10 WHERE scout = 'offense'").run()).toThrow(/permanent record/)
    // A documented skating observation (the user's own note) gives the skating scout something to evaluate.
    h.watch.add({ kind: 'player', id: 8490001 }, { notes: 'Quick hands in tight, smart passer' })
    expect(sc.evidence(8490001).byScout.skating).toEqual(['E1']) // "quick hands" is not a skating observation
    h.db.prepare("UPDATE hk_watch_items SET notes = 'Explosive first three strides, strong edges' WHERE player_id = 8490001").run()
    expect(sc.evidence(8490001).byScout.skating.length).toBe(2)
  })
  it('needs an AI provider, and records a failed run instead of an evaluation', async () => {
    const h = await loaded()
    expect(() => new HockeyScouting({ db: h.db, base: h.hk, global: h.g, predictions: h.preds }).start(8490001)).toThrow(/AI provider/)
    const sc = new HockeyScouting({ db: h.db, base: h.hk, global: h.g, predictions: h.preds, complete: async () => 'not json at all', aiReady: () => true })
    const id = await sc.scout(8490001)
    expect(sc.run_(id).run).toMatchObject({ status: 'failed', error: expect.stringMatching(/did not return readable/) })
    expect(sc.run_(id).reports.every((r) => r.insufficient === 1)).toBe(true)
  })
})

// ---------------------------------------------------------------- video
const box = (x: number, y = 0.4, w = 0.05, h = 0.15, c = 0.8) => [x, y, w, h, c]
describe('hockey 2.0 — video tracking', () => {
  it('links detections into tracks with camera-pan compensation, and a cut ends every track', () => {
    // A skater moving right at 0.02 frame widths per sample while the camera pans right by 0.01 (content moves left).
    const samples: Sample[] = []
    for (let i = 0; i < 10; i++) samples.push({ t: i * 0.2, dx: i ? -0.01 : 0, dy: 0, people: [box(0.3 + i * 0.01), box(0.7 - i * 0.01, 0.6)] })
    samples.push({ t: 2.0, dx: 0.6, dy: 0, people: [box(0.5)] }) // a camera cut
    for (let i = 1; i < 6; i++) samples.push({ t: 2 + i * 0.2, dx: 0, dy: 0, people: [box(0.5 + i * 0.005)] })
    const { tracks, cuts } = buildTracks(samples)
    expect(cuts).toEqual([2.0])
    expect(tracks).toHaveLength(3)
    const m = trackMetrics(tracks[0])
    expect(m.detections).toBe(10)
    // Stabilised motion = frame motion + camera pan: 0.01 + 0.01 per sample → 0.18 over 9 steps in 1.8 s.
    expect(m.path).toBeCloseTo(0.18, 2)
    expect(m.speed).toBeCloseTo(0.1, 2)
    expect(trackMetrics(tracks[1]).path).toBeLessThan(0.01) // moving with the camera: still in the world
    expect(boxesAt(tracks, 0.4, 0.05).map((b) => b.label)).toEqual(['#1', '#2'])
    const hm = heatmap(tracks)
    expect(hm.cells.reduce((a, b) => a + b, 0)).toBe(tracks.reduce((a, t) => a + t.points.length, 0))
  })
  it('ignores low-confidence detections and short blips', () => {
    const s: Sample[] = [0, 1, 2, 3, 4, 5].map((i) => ({ t: i * 0.2, dx: 0, dy: 0, people: [box(0.2, 0.4, 0.05, 0.15, 0.1), ...(i < 2 ? [box(0.8)] : [])] }))
    expect(buildTracks(s).tracks).toHaveLength(0)
  })
  it('samples long footage more coarsely', () => {
    expect(samplingPlan(60)).toEqual({ fps: 5, maxSeconds: 60 })
    expect(samplingPlan(400)).toEqual({ fps: 3, maxSeconds: 400 })
    expect(samplingPlan(7200)).toEqual({ fps: 2, maxSeconds: 1200 })
  })
  it('uploads privately, processes in stages, recommends from your track, and deletes everything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-hk2v-'))
    const repos = createRepos(join(dir, 'db.sqlite'))
    const db = repos.db.$raw
    const src = join(dir, 'game.mp4')
    writeFileSync(src, Buffer.alloc(2048, 7))
    const samples: Sample[] = []
    for (let i = 0; i < 40; i++) samples.push({ t: i * 0.2, dx: 0, dy: 0, people: [box(0.1 + i * 0.01), box(0.5 + i * 0.003, 0.6), box(0.8, 0.3), box(0.3 + (i % 10) * 0.002, 0.2)] })
    const native: VideoNative = {
      probe: async (p) => (p.endsWith('.mp4') ? { duration: 8, width: 1280, height: 720, fps: 30, codec: 'avc1' } : { duration: 0, width: 0, height: 0, fps: 0, codec: '', error: 'unreadable' }),
      track: async (_p, o, progress) => (progress(0.5), { samples, width: 1280, height: 720, fps: o.fps, detector: 'test', analysedSeconds: 8 }),
      annotate: async (_p, out, frames) => ({ files: frames.map((f) => (writeFileSync(join(out, f.name), 'jpg'), join(out, f.name))) }),
      clip: async (_p, out, _fps, frames) => (writeFileSync(out, 'mp4'), { path: out, frames: frames.length })
    }
    let changed = 0
    const v = new HockeyVideo({ db, dir: join(dir, 'video'), native: () => native, changed: () => changed++ })
    await expect(v.upload(join(dir, 'clip.webm'))).rejects.toThrow(/MP4, MOV and M4V/)
    const id = await v.upload(src, { title: 'Saturday game', subject: 'me' })
    expect(await v.upload(src)).toBe(id) // the same file is not stored twice
    for (let i = 0; i < 50 && (v.list()[0].status as string) !== 'done'; i++) await new Promise((r) => setTimeout(r, 10))
    const d = v.detail(id)
    expect(d.video).toMatchObject({ status: 'done', progress: 1, title: 'Saturday game' })
    const stored = join(dir, 'video', String(id), 'video.mp4')
    expect(statSync(stored).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'video', String(id))).mode & 0o777).toBe(0o700)
    const rep = d.report as { summary: string; metrics: { id: number; seconds: number }[]; limits: string[]; heatmap: { cells: number[] } }
    expect(rep.summary).toMatch(/4 tracks formed/)
    expect(rep.limits.join(' ')).toMatch(/not metres/)
    expect((d.annotated as { keyframes: unknown[]; clip: { name: string } }).clip.name).toBe('annotated.mp4')
    expect(v.frame(id, 'annotated.mp4')).toBeTruthy()
    expect(v.frame(id, '../db.sqlite')).toBeNull()
    expect(d.capabilities.find((c) => c.id === 'puck')?.status).toBe('not available')
    const fastest = [...rep.metrics].sort((a, b) => b.seconds - a.seconds)[0]
    const mine = v.claimTrack(id, rep.metrics.find((m) => m.id === 1)!.id)
    expect(mine.recommendations.join(' ')).toMatch(/burst/)
    expect(fastest).toBeTruthy()
    expect(() => v.claimTrack(id, 999)).toThrow(/No such track/)
    expect(changed).toBeGreaterThan(0)
    v.delete(id)
    expect(existsSync(join(dir, 'video', String(id)))).toBe(false)
    expect(db.prepare('SELECT count(*) AS n FROM hk_video_results').get()).toEqual({ n: 0 })
    expect(readdirSync(join(dir, 'video'))).toEqual([])
  })
})

// ---------------------------------------------------------------- image cache
describe('hockey 2.0 — image assets', () => {
  it('serves allowed images from a local cache, remembers failures, refuses unsafe SVG and locks video', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-hk2a-'))
    const repos = createRepos(join(dir, 'db.sqlite'))
    const db = repos.db.$raw
    const fetched: string[] = []
    let clock = new Date('2026-12-13T12:00:00Z')
    const fetch = async (url: string) => {
      fetched.push(url)
      if (url.endsWith('bad.svg')) return new Response('<svg onload="alert(1)"></svg>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })
      if (url.endsWith('missing.png')) return new Response('nf', { status: 404 })
      return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })
    }
    let locked = false
    const a = new HockeyAssets({ db, dir: join(dir, 'assets'), fetch: fetch as never, now: () => clock, locked: () => locked, videoFile: () => null })
    const req = (u: string) => new Request(`jarvis-media://hockey/img?u=${encodeURIComponent(u)}`)
    const ok = await a.serve(req('https://assets.nhle.com/logos/nhl/svg/TOR_light.svg'))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/svg+xml')
    expect(ok.headers.get('content-security-policy')).toMatch(/sandbox/)
    await a.serve(req('https://assets.nhle.com/logos/nhl/svg/TOR_light.svg'))
    expect(fetched).toHaveLength(1) // cached
    expect((await a.serve(req('https://evil.example/x.svg'))).status).toBe(404)
    expect(fetched).toHaveLength(1) // never fetched
    expect((await a.serve(req('https://assets.nhle.com/bad.svg'))).status).toBe(404)
    expect((await a.serve(req('https://assets.nhle.com/missing.png'))).status).toBe(404)
    await a.serve(req('https://assets.nhle.com/missing.png'))
    expect(fetched.filter((u) => u.endsWith('missing.png'))).toHaveLength(1) // remembered for a day
    clock = new Date('2026-12-15T12:00:00Z')
    await a.serve(req('https://assets.nhle.com/missing.png'))
    expect(fetched.filter((u) => u.endsWith('missing.png'))).toHaveLength(2)
    expect(a.stats()).toMatchObject({ total: 3, ok: 1, missing: 2 })
    locked = true
    expect((await a.serve(new Request('jarvis-media://hockey/video/1'))).status).toBe(403)
    expect((await a.serve(req('https://assets.nhle.com/logos/nhl/svg/TOR_light.svg'))).status).toBe(200) // logos stay visible on the lock screen
  })
})

// ---------------------------------------------------------------- knowledge graph
describe('hockey 2.0 — JARVIS knowledge integration', () => {
  it('puts watched players, scouting reports and predictions into the one knowledge graph', async () => {
    const h = await loaded()
    h.watch.add({ kind: 'player', id: 8490001 }, { notes: 'great edges' })
    const sc = new HockeyScouting({
      db: h.db,
      base: h.hk,
      global: h.g,
      predictions: h.preds,
      complete: async (p) =>
        /lead scout/.test(p.system)
          ? JSON.stringify({
              summary: 'Productive OHL centre.',
              strengths: ['Scoring [E2]'],
              weaknesses: [],
              confidence: 0.6,
              predictions: [{ kind: 'role', targetSeason: 20272028, role: 'nhl-games', confidence: 0.3, statement: 'Plays NHL games in 2027–28' }]
            })
          : JSON.stringify({ grade: 6, strengths: ['x [E2]'], weaknesses: [], confidence: 0.5 }),
      aiReady: () => true
    })
    await sc.scout(8490001)
    const kg = new KnowledgeStore(h.db)
    ingestAll(kg)
    const nodes = h.db.prepare("SELECT key, type, name, description FROM kg_nodes WHERE key LIKE 'hockey_%'").all() as { key: string; type: string; name: string; description: string }[]
    expect(nodes.find((n) => n.key === 'hockey_player:8490001')).toMatchObject({ type: 'person', name: 'Gavin Pelletier' })
    expect(nodes.find((n) => n.key === 'hockey_player:8490001')?.description).toMatch(/great edges/)
    expect(nodes.find((n) => n.key.startsWith('hockey_scouting:'))?.description).toMatch(/Productive OHL centre/)
    expect(nodes.find((n) => n.key.startsWith('hockey_scouting:'))?.description).not.toMatch(/\[E2\]/)
    expect(nodes.some((n) => n.key.startsWith('hockey_prediction:') && /2027–28/.test(n.name))).toBe(true)
    // The rest of the hockey database is not copied into the graph.
    expect(nodes.filter((n) => n.key.startsWith('hockey_player:'))).toHaveLength(1)
  })
})
