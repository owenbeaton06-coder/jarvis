// Hockey Intelligence through the real UI, in a throwaway profile. A local server stands in for the NHL's
// public endpoints, MoneyPuck's season files, Liiga, the NHL all-time search, Wikidata/Commons, the image
// hosts and an OpenAI-compatible AI provider (same paths and response shapes, fictional players), so the
// real providers, cache, research cycle, database, scouting, video pipeline (on-device), views and UI all
// run — and no real service is contacted.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hockeyFixture } from '../unit/hockeyFixtures'

let app: ElectronApplication
let page: Page
let server: Server
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-hockey-e2e-'))
const errors: string[] = []
const hits: string[] = []
const BIN = join(import.meta.dirname, '../../resources/bin/jarvis-native')
const clip = join(dataDir, 'practice.mp4')
let base = ''
const day = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#1d4ed8"/></svg>'
const liiga = (path: string): unknown => {
  if (path.startsWith('standings'))
    return {
      season: [
        {
          teamId: '624554857:lukko',
          teamName: 'Lukko',
          teamLogos: { lightBg: `${base}/img/lukko.svg`, darkBg: null },
          ranking: 1,
          games: 31,
          wins: 19,
          losses: 7,
          overtimeWins: 4,
          overtimeLosses: 1,
          ties: 5,
          points: 66,
          goals: 99,
          goalsAgainst: 66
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
          goalsAgainst: 75
        }
      ]
    }
  if (path.startsWith('players/stats'))
    return [
      {
        playerId: 9001,
        teamId: 624554857,
        teamName: 'Lukko',
        role: 'H',
        firstName: 'Eero',
        lastName: 'Laine',
        nationality: 'FIN',
        jersey: 21,
        games: 31,
        goals: 15,
        assists: 20,
        points: 35,
        plusMinus: 9,
        penaltyMinutes: 4,
        shots: 80,
        timeOnIceAvg: 1010,
        expectedGoals: 12.4
      },
      {
        playerId: 9003,
        teamId: 397361672,
        teamName: 'Tappara',
        role: 'P',
        firstName: 'Mikko',
        lastName: 'Virta',
        nationality: 'FIN',
        jersey: 4,
        games: 29,
        goals: 3,
        assists: 9,
        points: 12,
        plusMinus: 2,
        timeOnIceAvg: 1200,
        expectedGoals: 2.1
      }
    ]
  if (path.startsWith('games'))
    return [
      {
        id: 1,
        start: day(-20),
        started: true,
        ended: true,
        finishedType: 'ENDED_DURING_REGULAR_GAME_TIME',
        homeTeam: { teamId: '624554857:lukko', teamName: 'Lukko', goals: 4 },
        awayTeam: { teamId: '397361672:tappara', teamName: 'Tappara', goals: 2 },
        iceRink: { name: 'Kivikylän Areena' }
      },
      { id: 2, start: day(26), started: false, ended: false, homeTeam: { teamId: '397361672:tappara', teamName: 'Tappara' }, awayTeam: { teamId: '624554857:lukko', teamName: 'Lukko' } }
    ]
  return null
}
const schedule = () => ({
  previousStartDate: null,
  gameWeek: [
    {
      date: day(0).slice(0, 10),
      games: [
        {
          id: 2026020500,
          season: 20262027,
          gameType: 2,
          startTimeUTC: day(-18),
          gameState: 'OFF',
          gameOutcome: { lastPeriodType: 'OT' },
          venue: { default: 'Scotiabank Arena' },
          homeTeam: { abbrev: 'TOR', placeName: { default: 'Toronto' }, commonName: { default: 'Maple Leafs' }, score: 3 },
          awayTeam: { abbrev: 'MTL', placeName: { default: 'Montréal' }, commonName: { default: 'Canadiens' }, score: 2 }
        },
        {
          id: 2026020501,
          season: 20262027,
          gameType: 2,
          startTimeUTC: day(30),
          gameState: 'FUT',
          homeTeam: { abbrev: 'EDM', placeName: { default: 'Edmonton' }, commonName: { default: 'Oilers' } },
          awayTeam: { abbrev: 'VAN', placeName: { default: 'Vancouver' }, commonName: { default: 'Canucks' } }
        }
      ]
    }
  ]
})
const GRETZKY = {
  playerId: 8447400,
  firstName: { default: 'Wayne' },
  lastName: { default: 'Gretzky' },
  position: 'C',
  shootsCatches: 'L',
  heightInInches: 72,
  weightInPounds: 185,
  birthDate: '1961-01-26',
  birthCity: { default: 'Brantford' },
  birthCountry: 'CAN',
  isActive: false,
  sweaterNumber: 99,
  headshot: '',
  awards: [{ trophy: { default: 'Hart Memorial Trophy' }, seasons: [{ seasonId: 19791980 }] }],
  seasonTotals: [
    { season: 19771978, leagueAbbrev: 'OHA-Jr.', teamName: { default: 'Sault Ste. Marie Greyhounds' }, gameTypeId: 2, sequence: 1, gamesPlayed: 64, goals: 70, assists: 112, points: 182 },
    { season: 19781979, leagueAbbrev: 'WHA', teamName: { default: 'Edmonton Oilers' }, gameTypeId: 2, sequence: 2, gamesPlayed: 72, goals: 43, assists: 61, points: 104 },
    { season: 19791980, leagueAbbrev: 'NHL', teamName: { default: 'Edmonton Oilers' }, gameTypeId: 2, sequence: 3, gamesPlayed: 79, goals: 51, assists: 86, points: 137 },
    { season: 19811982, leagueAbbrev: 'NHL', teamName: { default: 'Edmonton Oilers' }, gameTypeId: 2, sequence: 4, gamesPlayed: 80, goals: 92, assists: 120, points: 212 },
    { season: 19811982, leagueAbbrev: 'WC', teamName: { default: 'Canada' }, gameTypeId: 2, sequence: 5, gamesPlayed: 10, goals: 6, assists: 8, points: 14 }
  ]
}
const GOALIES_CSV = ['playerId,season,name,team,position,situation,games_played,icetime,xGoals,goals,unblocked_shot_attempts,ongoal,xRebounds,rebounds,lowDangerShots,mediumDangerShots,highDangerShots,lowDangerGoals,mediumDangerGoals,highDangerGoals', '8470100,2026,Finn Halvorsen,TOR,G,all,22,79200,58,48,700,600,40,34,300,200,100,10,18,20'].join('\n')
const LINES_CSV = ['lineId,season,name,team,position,situation,games_played,icetime,xGoalsPercentage,corsiPercentage,xGoalsFor,xGoalsAgainst,goalsFor,goalsAgainst', '847000184700028470009,2026,Korhonen-MacLeod-Other,TOR,line,5on5,20,18000,0.58,0.55,9,6.5,8,5', '84700028470010,2026,MacLeod-Partner,TOR,pairing,5on5,20,21000,0.52,0.51,8,7.4,6,6'].join('\n')
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Hockey</title><item><title>Maple Leafs reportedly interested in trading for Dmitri Volkov</title><link>https://example.org/news/1</link><pubDate>${new Date(Date.now() - 3600_000).toUTCString()}</pubDate><description>Sources say talks continue.</description></item><item><title>Aleksi Korhonen day-to-day with lower-body injury</title><link>https://example.org/news/2</link><pubDate>${new Date(Date.now() - 7200_000).toUTCString()}</pubDate><description>The Maple Leafs centre left Saturday's game.</description></item></channel></rss>`
const PBP = { season: 20262027, homeTeam: { id: 10, abbrev: 'TOR' }, awayTeam: { id: 8, abbrev: 'MTL' }, plays: [{ eventId: 1, typeDescKey: 'goal', homeTeamDefendingSide: 'left', periodDescriptor: { number: 1 }, timeInPeriod: '04:12', situationCode: '1551', details: { xCoord: 80, yCoord: 4, eventOwnerTeamId: 10, scoringPlayerId: 8470001, goalieInNetId: 8470200, shotType: 'wrist' } }, { eventId: 2, typeDescKey: 'shot-on-goal', homeTeamDefendingSide: 'left', periodDescriptor: { number: 2 }, situationCode: '1551', details: { xCoord: 60, yCoord: -15, eventOwnerTeamId: 10, shootingPlayerId: 8470001, goalieInNetId: 8470200, shotType: 'slap' } }, { eventId: 3, typeDescKey: 'shot-on-goal', homeTeamDefendingSide: 'left', periodDescriptor: { number: 2 }, situationCode: '1551', details: { xCoord: -75, yCoord: 10, eventOwnerTeamId: 8, shootingPlayerId: 8470003, goalieInNetId: 8470100, shotType: 'snap' } }] }
const BOX = { gameState: 'OFF', gameDate: '2026-12-12', homeTeam: { id: 10, abbrev: 'TOR', score: 3, sog: 30 }, awayTeam: { id: 8, abbrev: 'MTL', score: 2, sog: 25 }, gameOutcome: { lastPeriodType: 'OT' }, playerByGameStats: { homeTeam: { forwards: [{ playerId: 8470001, name: { default: 'A. Korhonen' }, goals: 1, assists: 1, points: 2, sog: 5, toi: '20:01', plusMinus: 1 }], defense: [], goalies: [{ playerId: 8470100, name: { default: 'F. Halvorsen' }, saveShotsAgainst: '23/25', savePctg: 0.92, toi: '63:10' }] }, awayTeam: { forwards: [], defense: [], goalies: [] } } }
/** The stand-in AI provider: the scouts and the lead answer with JSON, as a model would. */
function model(body: { messages: { role: string; content: string }[]; stream?: boolean }, res: import('node:http').ServerResponse) {
  const system = String(body.messages[0]?.content ?? '')
  const lead = /lead scout/.test(system)
  const content = lead
    ? JSON.stringify({
        summary: 'A productive OHL centre whose scoring rate rose sharply; his skating has not been documented.',
        grade: 7,
        strengths: ['Scoring rate jumped year over year [E3]'],
        weaknesses: ['Only junior evidence so far [E2]'],
        projection: 'Middle-six NHL forward if the scoring holds.',
        uncertainty: 'No viewing; skating unknown.',
        confidence: 0.55,
        disagreements: [{ topic: 'overall grade', scouts: ['offense', 'development'], positions: 'offense 8, development 5', resolution: 'The production is real; his age keeps development risk moderate.' }],
        resolution: 'Weighted the league-adjusted production.',
        predictions: [{ kind: 'role', targetSeason: 20272028, role: 'nhl-games', confidence: 0.3, statement: 'Plays NHL games in 2027–28' }]
      })
    : JSON.stringify({
        grade: /Offensive/.test(system) ? 8 : 5,
        strengths: ['Points per game well above his league [E3]'],
        weaknesses: ['Limited sample [E2]'],
        statContext: 'OHL, age 19.',
        projection: 'Upward.',
        uncertainty: 'Statistics only.',
        confidence: 0.6
      })
  if (!body.stream)
    return void res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(
        JSON.stringify({
          id: 'c',
          object: 'chat.completion',
          created: 1,
          model: 'mock-large',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400 }
        })
      )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'mock-large', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
  )
  res.end()
}

test.beforeAll(async () => {
  // A synthetic practice clip (moving title text, no people), rendered on this Mac.
  execFileSync(BIN, ['video-render', JSON.stringify({ out: clip, width: 960, height: 540, fps: 24, durationMs: 5000, text: [{ start: 0, end: 5000, body: 'PRACTICE', size: 70 }] })], { timeout: 120000 })
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const full = decodeURIComponent(req.url ?? '')
      const url = full.replace(/\?.*$/, '')
      hits.push(url)
      const js = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
      if (req.method === 'POST' && url.endsWith('/chat/completions')) return model(JSON.parse(body), res)
      if (url.endsWith('/llm/v1/models')) return js({ data: [{ id: 'mock-large' }] })
      if (url.startsWith('/img/')) return void res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(SVG)
      if (url.startsWith('/liiga/')) {
        const v = liiga(url.slice(7))
        return v ? js(v) : void res.writeHead(404).end()
      }
      if (url === '/v1/schedule/now') return js(schedule())
      if (url.startsWith('/v1/schedule/')) return js({ gameWeek: [] })
      if (url === '/v1/player/8447400/landing') return js(GRETZKY)
      if (url === '/rss') return void res.writeHead(200, { 'content-type': 'application/rss+xml' }).end(RSS)
      if (url === '/mp/2026/regular/goalies.csv') return void res.writeHead(200, { 'content-type': 'text/csv' }).end(GOALIES_CSV)
      if (url === '/mp/2026/regular/lines.csv') return void res.writeHead(200, { 'content-type': 'text/csv' }).end(LINES_CSV)
      if (/^\/v1\/club-schedule-season\/[A-Z]{3}\/now$/.test(url)) return js({ games: [{ id: 2026020500, gameDate: day(-18).slice(0, 10), gameState: 'OFF', gameType: 2, homeTeam: { abbrev: 'TOR', score: 3 }, awayTeam: { abbrev: 'MTL', score: 2 } }] })
      if (url === '/v1/gamecenter/2026020500/play-by-play') return js(PBP)
      if (url === '/v1/gamecenter/2026020500/boxscore') return js(BOX)
      if (url.startsWith('/stats/skater/bios') || url.startsWith('/stats/goalie/bios')) return js({ data: [] })
      if ((url.startsWith('/stats/skater/summary') || url.startsWith('/stats/goalie/summary')) && full.includes('isAggregate')) return js({ data: url.includes('goalie') ? [] : [{ playerId: 8447400, skaterFullName: 'Wayne Gretzky', positionCode: 'C', points: 2857, goals: 894, assists: 1963, gamesPlayed: 1487 }] })
      if (url.startsWith('/search/')) return js([{ playerId: '8447400', name: 'Wayne Gretzky', positionCode: 'C', active: false, lastTeamAbbrev: 'NYR', lastSeasonId: '19981999', birthCountry: 'CAN' }])
      if (url === '/wd/w/api.php') {
        const q = new URL(req.url ?? '', 'http://x').searchParams.get('search') ?? ''
        return js({ search: /National Hockey League|American Hockey League/.test(q) ? [{ id: q.startsWith('National') ? 'Q1215892' : 'Q464995', label: q, description: 'ice hockey league' }] : [] })
      }
      if (url === '/wd/sparql') {
        const q = new URL(req.url ?? '', 'http://x').searchParams.get('query') ?? ''
        if (q.includes('p:P118')) return js({ results: { bindings: [] } })
        return js({
          results: {
            bindings: q.includes('Q1215892')
              ? [{ c2: { value: 'CA' }, inception: { value: '1917-11-26T00:00:00Z' }, logo: { value: `${base}/img/nhl.svg` } }]
              : [{ c2: { value: 'US' }, inception: { value: '1936-01-01T00:00:00Z' } }]
          }
        })
      }
      if (url === '/wd/commons/w/api.php') return js({ query: { pages: {} } })
      const m = /^\/(v1|stats|mp)\/(.*)$/.exec(url)
      const f = m ? hockeyFixture(m[1] === 'v1' ? 'web' : m[1] === 'stats' ? 'stats' : 'moneypuck', m[2]) : null
      if (!f) return void res.writeHead(404).end('not found')
      res.writeHead(200, { 'content-type': f.type }).end(f.body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({
    args: [join(import.meta.dirname, '../../out/main/index.js')],
    env: {
      ...env,
      JARVIS_USER_DATA: dataDir,
      JARVIS_NO_MIC: '1',
      JARVIS_TEST_NO_LOGIN: '1',
      JARVIS_NHL_WEB_URL: `${base}/v1`,
      JARVIS_NHL_STATS_URL: `${base}/stats`,
      JARVIS_MONEYPUCK_URL: `${base}/mp`,
      JARVIS_LIIGA_URL: `${base}/liiga`,
      JARVIS_NHL_SEARCH_URL: `${base}/search`,
      JARVIS_WIKIDATA_URL: `${base}/wd`,
      JARVIS_ASSET_TEST_HOST: base.replace('http://', ''),
      JARVIS_TEST_PICK_VIDEO: clip,
      JARVIS_HOCKEY_FEEDS: `${base}/rss`
    }
  })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1500, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  await call('settings.update', { provider: 'custom', customBaseUrl: `${base}/llm/v1`, customModel: 'mock-large' })
})
test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test('Hockey Intelligence: research cycle, dashboard, standings, teams, players, prospects, draft, analytics, trade, tactics, development and research activity', async () => {
  test.setTimeout(120_000)
  // Opened from the Branches section like every other branch.
  // Opened from INTELLIGENCE in the Systems navigation.
  const mods = page.getByTestId('system-modules-intelligence')
  if (!(await mods.isVisible())) await page.getByTestId('system-toggle-intelligence').click()
  await page.getByTestId('system-modules-intelligence').getByRole('button', { name: /^Hockey Intelligence/ }).click()
  const hc = page.getByTestId('hockey-centre')
  await expect(hc).toBeVisible()
  await expect(page.getByTestId('hockey-dashboard')).toBeVisible()

  // A research cycle from the (fixture) sources, started from the UI.
  const before = ((await call('hockey.research')) as { lastCycle: { at: string } | null }).lastCycle?.at ?? ''
  await page.getByTestId('hockey-update').click()
  await expect.poll(async () => ((await call('hockey.research')) as { lastCycle: { at: string } | null }).lastCycle?.at ?? '', { timeout: 60_000 }).not.toBe(before)
  await expect.poll(async () => ((await call('hockey.dashboard')) as { counts: { teams: number } }).counts.teams, { timeout: 30_000 }).toBe(4)
  await expect.poll(async () => ((await call('hockey.dashboard')) as { counts: { profiles: number } }).counts.profiles, { timeout: 30_000 }).toBeGreaterThanOrEqual(5)
  expect(hits.some((u) => u === '/v1/standings/now')).toBe(true)
  expect(hits.some((u) => u.startsWith('/mp/2026/regular/skaters.csv'))).toBe(true)
  const dash = page.getByTestId('hockey-dashboard')
  await expect(dash).toContainText('2026–27 season')
  await expect(dash).toContainText('Dmitri Volkov') // a scoring leader
  await expect(dash).toContainText('Sources disagree: Dmitri Volkov goals') // NHL vs MoneyPuck, recorded
  await page.screenshot({ path: 'test-results/hockey-dashboard.png' })

  // Standings by division.
  await hc.getByRole('button', { name: 'NHL Standings', exact: true }).click()
  const st = page.getByTestId('hockey-standings')
  await expect(st).toContainText('Atlantic division')
  await expect(st).toContainText('Toronto Maple Leafs')
  await expect(st).toContainText('W2')

  // Global search → player profile with career, advanced metrics (credited) and labelled sections.
  await page.getByTestId('hockey-search').fill('Korhonen')
  await page.getByTestId('hockey-search-results').getByRole('button', { name: /^Aleksi Korhonen/ }).click()
  const pl = page.getByTestId('hockey-player')
  await expect(page.getByTestId('hockey-player-name')).toContainText('Aleksi Korhonen')
  await expect(pl).toContainText('drafted 2017 round 1, #9 by TOR')
  await expect(pl).toContainText('Liiga')
  await expect(pl).toContainText('MoneyPuck.com')
  await expect(pl).toContainText('xGF%')
  await expect(pl).toContainText('Statistics')
  await expect(pl).toContainText('External opinion')
  await expect(pl).toContainText('JARVIS projection')
  await expect(pl).toContainText('No contract data source is connected')
  // An established NHL player: career evidence, no prospect projection.
  await expect(page.getByTestId('hockey-evidence')).toContainText('NHL regular season: 182 GP, 71 G, 98 A, 169 P')
  await expect(page.getByTestId('hockey-evidence')).toContainText('an 82-game pace of 118')
  await expect(page.getByTestId('hockey-projection')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/hockey-player.png' })
  // A contract needs a source; once entered it is shown with it.
  await pl.getByPlaceholder('Cap hit $M').fill('8.5')
  await pl.getByPlaceholder('Years').fill('6')
  await pl.getByPlaceholder('Source (required)').last().fill('Team announcement')
  await pl.getByRole('button', { name: 'Save' }).last().click()
  await expect(pl).toContainText('$8.50M cap hit × 6 yr')
  await expect(pl).toContainText('source: Team announcement')
  // Compare with a second player.
  await pl.getByRole('button', { name: 'Compare' }).click()
  await page.getByTestId('hockey-search').fill('Volkov')
  await page.getByTestId('hockey-search-results').getByRole('button', { name: /^Dmitri Volkov/ }).click()
  await page.getByTestId('hockey-player').getByRole('button', { name: 'Compare' }).click()
  const cmp = page.getByTestId('hockey-compare')
  await expect(cmp).toContainText('Aleksi Korhonen')
  await expect(cmp).toContainText('Dmitri Volkov')
  await cmp.getByLabel('era-adjusted').check()
  await expect(cmp).toContainText('Adj. P/GP')
  await expect(cmp).toContainText('approximation')

  // Teams: roster and statistical weaknesses.
  await hc.getByRole('button', { name: 'Teams', exact: true }).click()
  await hc.getByRole('button', { name: 'Montréal Canadiens' }).click()
  const team = page.getByTestId('hockey-team')
  await expect(team).toContainText('Cédric Thibault')
  await expect(team).toContainText('Goals for per game')
  await expect(team).toContainText('Henrik Sundqvist') // organisation prospect
  await expect(page.getByTestId('hockey-team-history')).toContainText('2026–27')
  await expect(team).toContainText('Player movements')

  // Prospects: the JARVIS ranking, flags and filters.
  await hc.getByRole('button', { name: 'Prospect Centre', exact: true }).click()
  const pr = page.getByTestId('hockey-prospects')
  await expect(pr).toContainText('Gavin Pelletier')
  await expect(pr).toContainText('sleeper')
  await expect(pr).toContainText(/breakout \+\d+%/)
  await expect(pr).toContainText('not a scouting opinion')
  await pr.getByLabel('Position').selectOption('D')
  await expect(pr).not.toContainText('Gavin Pelletier')
  await expect(pr).toContainText('Henrik Sundqvist')
  await page.screenshot({ path: 'test-results/hockey-prospects.png' })
  // A prospect's profile carries the labelled projection.
  await pr.getByRole('button', { name: 'Henrik Sundqvist' }).click()
  await expect(page.getByTestId('hockey-projection')).toContainText('SHL, 2025–26 × league factor 0.57')
  await expect(page.getByTestId('hockey-evidence')).toContainText('No NHL games on record.')
  await expect(page.getByTestId('hockey-evidence')).toContainText('Latest outside the NHL: 8 P in 44 GP, SHL 2025–26')

  // Draft centre: Central Scouting, the labelled mock, past classes.
  await hc.getByRole('button', { name: 'Draft Centre' }).click()
  const dr = page.getByTestId('hockey-draft')
  await expect(dr).toContainText('2027 NHL Draft')
  await expect(dr).toContainText('Jacob Ouellette')
  await dr.getByRole('button', { name: 'Mock draft' }).click()
  await expect(dr).toContainText('lottery is not simulated')
  await expect(dr).toContainText('MTL')
  await dr.getByRole('button', { name: 'Past drafts' }).click()
  await dr.getByRole('button', { name: '2017' }).click()
  await expect(dr).toContainText('Aleksi Korhonen')

  // Analytics leaders with formulas.
  await hc.getByRole('button', { name: 'Analytics Lab', exact: true }).click()
  const an = page.getByTestId('hockey-analytics')
  const tc = page.getByTestId('hockey-team-compare')
  await tc.getByLabel('First team').selectOption('TOR')
  await tc.getByLabel('Second team').selectOption('MTL')
  await expect(tc).toContainText('Goals for per game')
  await expect(tc).toContainText('/4')
  await an.getByRole('button', { name: 'Corsi %' }).click()
  await expect(an).toContainText('CF ÷ (CF + CA)')
  await expect(an).toContainText('Aleksi Korhonen')
  await expect(an).not.toContainText('Erik Lindqvist') // under the minimum ice time
  await expect(an).toContainText('JARVIS xGAR')

  // Trade simulator: both sides, arguments and risks; unknown contracts are risks, not guesses.
  await hc.getByRole('button', { name: 'Trade Simulator' }).click()
  const tr = page.getByTestId('hockey-trade')
  await tr.getByLabel('Team A').selectOption('EDM')
  await tr.getByLabel('Team B').selectOption('VAN')
  await tr.getByPlaceholder('Add a player…').first().fill('Volkov')
  await tr.getByRole('button', { name: /Dmitri Volkov/ }).click()
  await tr.getByRole('button', { name: /\+ 2027 R1/ }).last().click()
  await page.getByTestId('hockey-evaluate').click()
  const res = page.getByTestId('hockey-trade-result')
  await expect(res).toContainText('Risks and unknowns')
  await expect(res).toContainText('Dmitri Volkov: contract unknown')
  await expect(res).toContainText('decline risk') // born 1993
  await page.screenshot({ path: 'test-results/hockey-trade.png' })

  // Tactics with a rink diagram.
  await hc.getByRole('button', { name: 'Tactics', exact: true }).click()
  await expect(page.getByTestId('hockey-rink')).toBeVisible()
  await expect(page.getByTestId('hockey-tactics')).toContainText('Strengths')
  await page.screenshot({ path: 'test-results/hockey-tactics.png' })

  // My development: personal data, stored separately.
  await hc.getByRole('button', { name: 'My Development' }).click()
  const dev = page.getByTestId('hockey-development')
  await dev.getByLabel('Position', { exact: true }).fill('D')
  await dev.getByLabel('Team', { exact: true }).fill('Kingston Jr. Gaels')
  await page.getByTestId('hockey-save-me').click()
  await dev.getByLabel('Opponent').fill('Brockville')
  await dev.getByLabel('Goals', { exact: true }).fill('1')
  await dev.getByLabel('Assists', { exact: true }).fill('2')
  await page.getByTestId('hockey-add-game').click()
  await expect(dev).toContainText('vs Brockville')
  await expect(dev).toContainText('1 G · 2 A')
  const me = (await call('hockey.me')) as { profile: { team: string } }
  expect(me.profile.team).toBe('Kingston Jr. Gaels')

  // Research activity: sources with their terms and status.
  await hc.getByRole('button', { name: 'Research & Data Quality' }).click()
  const rs = page.getByTestId('hockey-research')
  await expect(rs).toContainText('MoneyPuck')
  await expect(rs).toContainText('Elite Prospects')
  await expect(rs).toContainText('not configured')
  await expect(rs).toContainText('Last run')

  // A tool-driven deep link (as the chat tool would) opens a player.
  await call('hockey.follow', 'player', '8470004', true)
  expect(errors).toEqual([])
})

test('Hockey Intelligence 2.0: league centre with logos, global dashboard, directory, profile 2.0, watchlists, AI scouting, predictions, video and historical search', async () => {
  test.setTimeout(180_000)
  const hc = page.getByTestId('hockey-centre')
  if (!(await hc.isVisible())) {
    if (!(await page.getByTestId('system-modules-intelligence').isVisible())) await page.getByTestId('system-toggle-intelligence').click()
    await page.getByTestId('system-modules-intelligence').getByRole('button', { name: /^Hockey Intelligence/ }).click()
  }
  // A research cycle now also covers Liiga, the NHL schedule and league identity (Wikidata).
  await call('hockey.cycle')
  expect(hits.some((u) => u === '/liiga/standings/')).toBe(true)
  expect(hits.some((u) => u === '/v1/schedule/now')).toBe(true)
  expect(hits.some((u) => u === '/wd/sparql')).toBe(true)

  // League Centre: every competition by region, with marks from the image cache or a labelled monogram.
  await hc.getByRole('button', { name: 'League Centre', exact: true }).click()
  const lc = page.getByTestId('hockey-leagues')
  await expect(lc).toContainText('Russia and Eurasia')
  await expect(lc).toContainText('International')
  await expect(page.getByTestId('hockey-league-LIIGA')).toContainText('live data')
  await expect(page.getByTestId('hockey-league-OHL')).toContainText('needs key')
  await expect(page.getByTestId('hockey-league-KHL')).toContainText('no open feed')
  const nhlLogo = page.getByTestId('hockey-league-NHL').getByTestId('hk-logo')
  await expect(nhlLogo).toHaveAttribute('src', /^jarvis-media:\/\/hockey\/img\?u=/)
  await expect.poll(() => nhlLogo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0) // fetched, cached and served locally
  await expect(page.getByTestId('hockey-league-KHL').getByTestId('hk-logo-fallback')).toBeVisible() // no licensed logo: a monogram, not a made-up logo
  await page.screenshot({ path: 'test-results/hockey-leagues.png' })
  // Add a competition at run time.
  await page.getByTestId('hockey-add-league').click()
  await lc.getByLabel('League id').fill('ALPS')
  await lc.getByLabel('League name').fill('Alps Hockey League')
  await lc.getByLabel('Aliases').fill('AlpsHL')
  await page.getByTestId('hockey-add-league-save').click()
  await expect(page.getByTestId('hockey-league-ALPS')).toBeVisible()

  // Liiga: standings with club logos (and a fallback), results, scorers and a club page.
  await page.getByTestId('hockey-league-LIIGA').click()
  const lv = page.getByTestId('hockey-league-view')
  await expect(page.getByTestId('hockey-league-name')).toHaveText('Liiga')
  const stand = page.getByTestId('hockey-league-standings')
  await expect(stand).toContainText('Lukko')
  await expect
    .poll(() =>
      stand
        .getByTestId('hk-logo')
        .first()
        .evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)
    )
    .toBeGreaterThan(0)
  await expect(stand.getByTestId('hk-logo-fallback').first()).toBeVisible() // Tappara has no logo in the feed
  await expect(lv).toContainText('Eero Laine')
  await expect(lv.getByTestId('hockey-game').first()).toBeVisible()
  await page.screenshot({ path: 'test-results/hockey-liiga.png' })
  await stand.getByRole('button', { name: 'Tappara' }).click()
  await expect(page.getByTestId('hockey-club')).toContainText('Mikko Virta')
  await page
    .getByTestId('hockey-club')
    .getByRole('button', { name: /Mikko Virta/ })
    .click()
  await expect(page.getByTestId('hockey-league-player')).toContainText('Mikko Virta')
  await expect(page.getByTestId('hockey-league-player')).toContainText('Not available from this source')
  // A league without an open feed says so, and shows NHL-database careers from there.
  await hc.getByRole('button', { name: 'League Centre', exact: true }).click()
  await page.getByTestId('hockey-league-OHL').click()
  await expect(page.getByTestId('hockey-league-status')).toContainText('key issued by the league')
  await expect(page.getByTestId('hockey-league-missing')).toContainText('standings')
  await expect(page.getByTestId('hockey-league-view')).toContainText('Gavin Pelletier')

  // The global dashboard: league selector, games across leagues.
  await hc.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await expect(page.getByTestId('hockey-league-selector')).toContainText('Liiga')
  const dash = page.getByTestId('hockey-dashboard')
  await expect(dash).toContainText('Upcoming games')
  await expect(dash).toContainText('Lukko')
  await expect(dash).toContainText('EDM')
  await page.getByTestId('hockey-league-selector').getByRole('button', { name: 'Liiga' }).click()
  await expect(dash.getByTestId('hockey-game').filter({ hasText: 'EDM' })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/hockey-dashboard-2.png' })

  // Player database with filters.
  await hc.getByRole('button', { name: 'Players', exact: true }).click()
  const dir = page.getByTestId('hockey-directory')
  await page.getByTestId('hockey-directory-league').selectOption('LIIGA')
  await expect(page.getByTestId('hockey-directory-rows')).toContainText('Eero Laine')
  await page.getByTestId('hockey-directory-league').selectOption('')
  await page.getByTestId('hockey-directory-q').fill('Pelletier')
  await expect(page.getByTestId('hockey-directory-rows')).toContainText('OHL')
  await expect(dir).toContainText('Adj. pts/82')

  // Profile 2.0: hero, career timeline, season selector.
  await page
    .getByTestId('hockey-directory-rows')
    .getByRole('button', { name: /Gavin Pelletier/ })
    .click()
  await expect(page.getByTestId('hockey-profile-hero')).toContainText('TOR prospect')
  await expect(page.getByTestId('hockey-player-status')).toContainText('TOR prospect')
  await page.getByTestId('hockey-profile-tabs').getByRole('tab', { name: 'Career & timeline' }).click()
  await expect(page.getByTestId('hockey-timeline')).toContainText('Kingston Frontenacs')
  await page.getByTestId('hockey-season-select').selectOption({ label: '2024–25' })
  await expect(page.getByTestId('hockey-career')).toContainText('60')
  await page.screenshot({ path: 'test-results/hockey-profile-2.png' })

  // Watchlist with a note, then the AI scouting department (via the stand-in provider).
  await page.getByTestId('hockey-watch-btn').click()
  await page.getByTestId('hockey-watch-form').getByLabel('Notes').fill('Smart passer, quick hands in tight')
  await page.getByTestId('hockey-watch-add').click()
  await expect(page.getByTestId('hockey-watch-btn')).toContainText('Watching (1)')
  await page
    .getByTestId('hockey-profile-tabs')
    .getByRole('tab', { name: /Scouting & predictions/ })
    .click()
  await page.getByTestId('hockey-scout-run').click()
  const run = page.getByTestId('hockey-scout-run-view')
  await expect(run).toContainText('A productive OHL centre', { timeout: 30_000 })
  await expect(run).toContainText('insufficient evidence') // skating: no documented observation
  await expect(page.getByTestId('hockey-disagreements')).toContainText('development risk moderate')
  await expect(page.getByTestId('hockey-predictions-table')).toContainText('Plays NHL games in 2027–28')
  await expect(page.getByTestId('hockey-predictions-table')).toContainText('open')
  await page.screenshot({ path: 'test-results/hockey-scouting.png' })

  // Prospect Centre: cards and the watchlist.
  await hc.getByRole('button', { name: 'Prospect Centre', exact: true }).click()
  await page.getByTestId('hockey-prospect-tabs').getByRole('tab', { name: 'Prospect cards' }).click()
  await expect(page.getByTestId('hockey-prospect-cards')).toContainText('Gavin Pelletier')
  await page.getByTestId('hockey-prospect-tabs').getByRole('tab', { name: 'Watchlists' }).click()
  await expect(page.getByTestId('hockey-watch-item')).toContainText('Gavin Pelletier')
  await expect(page.getByTestId('hockey-watch-item')).toContainText('Smart passer')
  await page.getByTestId('hockey-watchlists').getByRole('button', { name: 'history' }).click()
  await expect(page.getByTestId('hockey-watch-history')).toContainText('OHL')

  // Scouting & Predictions: the record and its (not yet measurable) accuracy.
  await hc.getByRole('button', { name: 'Scouting & Predictions', exact: true }).click()
  await expect(page.getByTestId('hockey-scouting')).toContainText('Gavin Pelletier')
  await page.getByTestId('hockey-scouting').getByRole('tab', { name: 'Prediction tracker' }).click()
  await expect(page.getByTestId('hockey-prediction-tracker')).toContainText('No prediction has reached its horizon yet')
  await expect(page.getByTestId('hockey-prediction-tracker')).toContainText('baseline') // the statistical baseline recorded beside the lead

  // Video: upload (a synthetic clip), on-device processing with status, the report and its limits, deletion.
  expect(existsSync(clip)).toBe(true)
  await hc.getByRole('button', { name: 'Video Intelligence', exact: true }).click()
  await page.getByTestId('hockey-video').getByLabel('Video title').fill('Practice')
  await page.getByTestId('hockey-video-upload').click()
  const vd = page.getByTestId('hockey-video-detail')
  await expect(vd).toContainText('analysed', { timeout: 90_000 })
  await expect(page.getByTestId('hockey-video-report')).toContainText('Analysed 5 s')
  await expect(page.getByTestId('hockey-video-report')).toContainText('not metres')
  await expect(page.getByTestId('hockey-video-capabilities')).toContainText('Puck detection')
  await expect(page.getByTestId('hockey-video-capabilities')).toContainText('not available')
  await page.screenshot({ path: 'test-results/hockey-video.png' })
  page.once('dialog', (d) => void d.accept())
  await page.getByTestId('hockey-video-delete').click()
  await expect(page.getByTestId('hockey-video')).toContainText('No footage yet')
  expect(((await call('hockey.videos')) as unknown[]).length).toBe(0)

  // Historical players through the NHL all-time search.
  await page.getByTestId('hockey-search').fill('Gretzky')
  await page.getByTestId('hockey-search-historical').first().click()
  await expect(page.getByTestId('hockey-player-name')).toContainText('Wayne Gretzky')
  await expect(page.getByTestId('hockey-player-status')).toContainText('Retired')
  await page.getByTestId('hockey-profile-tabs').getByRole('tab', { name: 'Career & timeline' }).click()
  await expect(page.getByTestId('hockey-awards')).toContainText('Hart Memorial Trophy')
  await expect(page.getByTestId('hockey-international')).toContainText('IIHF World Championship')
  expect(errors).toEqual([])
})

test('Hockey Intelligence 3.0: goaltending, style and comparisons, analytics lab, news and briefing, coaching, front office, discovery, debate, world map, university and data quality', async () => {
  test.setTimeout(180_000)
  const hc = page.getByTestId('hockey-centre')
  if (!(await hc.isVisible())) {
    if (!(await page.getByTestId('system-modules-intelligence').isVisible())) await page.getByTestId('system-toggle-intelligence').click()
    await page.getByTestId('system-modules-intelligence').getByRole('button', { name: /^Hockey Intelligence/ }).click()
  }
  await call('hockey.cycle')
  expect(hits).toContain('/mp/2026/regular/goalies.csv')
  expect(hits).toContain('/rss')
  // Goaltending: goals saved above expected from MoneyPuck.
  await hc.getByRole('button', { name: 'Goaltending', exact: true }).click()
  const gl = page.getByTestId('hockey-goalies')
  await expect(gl).toContainText('Finn Halvorsen')
  await expect(gl).toContainText('10.0') // 58 expected − 48 allowed
  // A skater's style tab: DNA (box-score fallback here), comparables, translation, shot map from play-by-play, teammates.
  await page.getByTestId('hockey-search').fill('Korhonen')
  await page.getByTestId('hockey-search-results').getByRole('button', { name: /^Aleksi Korhonen/ }).click()
  await page.getByTestId('hockey-profile-tabs').getByRole('tab', { name: 'Style & comparisons' }).click()
  await expect(page.getByTestId('hockey-dna')).toBeVisible()
  await expect(page.getByTestId('hockey-shotmap')).toContainText('2 attempts', { timeout: 20_000 })
  await expect(page.getByTestId('hockey-chemistry')).toContainText('Korhonen-MacLeod-Other')
  await page.screenshot({ path: 'test-results/hockey-style.png' })
  // Team page: lines from MoneyPuck usage.
  await hc.getByRole('button', { name: 'Teams', exact: true }).click()
  await hc.getByRole('button', { name: 'Toronto Maple Leafs' }).click()
  await expect(page.getByTestId('hockey-team-lines')).toContainText('MacLeod-Partner')
  // Analytics lab.
  await hc.getByRole('button', { name: 'Analytics Lab', exact: true }).click()
  await expect(page.getByTestId('hockey-lab')).toBeVisible()
  await page.getByTestId('hockey-lab').getByRole('tab', { name: 'League translation' }).click()
  await expect(page.getByTestId('hockey-translation-table')).toBeVisible()
  // News and the daily briefing: rumour labelled, roster check stated, injury tracked.
  await hc.getByRole('button', { name: 'News & Briefing', exact: true }).click()
  await expect(page.getByTestId('hockey-briefing')).toContainText('Maple Leafs reportedly interested')
  await page.getByTestId('hockey-desk').getByRole('tab', { name: 'News' }).click()
  const news = page.getByTestId('hockey-news-list')
  await expect(news).toContainText('rumour')
  await expect(news).toContainText('Not confirmed by official NHL rosters yet')
  await page.getByTestId('hockey-desk').getByRole('tab', { name: 'Injury reports' }).click()
  await expect(page.getByTestId('hockey-injuries')).toContainText('Aleksi Korhonen')
  await page.screenshot({ path: 'test-results/hockey-news.png' })
  // Coaching: game preparation and post-game.
  await hc.getByRole('button', { name: 'Coaching', exact: true }).click()
  await page.getByTestId('hockey-coaching').getByLabel('Your team').selectOption('TOR')
  await page.getByTestId('hockey-coaching').getByLabel('Opponent').selectOption('MTL')
  await page.getByTestId('hockey-gameprep-run').click()
  await expect(page.getByTestId('hockey-gameprep')).toContainText('Power play')
  await page.getByTestId('hockey-coaching').getByRole('tab', { name: 'Post-game analysis' }).click()
  await page.getByTestId('hockey-coaching').getByRole('button', { name: /MTL 2–3 TOR/ }).click()
  await expect(page.getByTestId('hockey-postgame')).toContainText('A. Korhonen')
  // Front office: hypothetical plan, honest cap sheet.
  await hc.getByRole('button', { name: 'Front Office', exact: true }).click()
  await page.getByTestId('hockey-frontoffice').getByLabel('Team').selectOption('TOR')
  await expect(page.getByTestId('hockey-franchise')).toContainText('HYPOTHETICAL')
  await page.getByTestId('hockey-frontoffice').getByRole('tab', { name: 'Cap sheet' }).click()
  await expect(page.getByTestId('hockey-capsheet')).toContainText('No licensed contract source')
  // Scouting: hidden gems and the debate room (stand-in AI).
  await hc.getByRole('button', { name: 'Scouting & Predictions', exact: true }).click()
  await page.getByTestId('hockey-scouting').getByRole('tab', { name: 'Hidden gems' }).click()
  await page.getByTestId('hockey-run-discovery').click()
  await expect(page.getByTestId('hockey-discoveries')).toBeVisible()
  // World map and University.
  await hc.getByRole('button', { name: 'World Map', exact: true }).click()
  await page.getByTestId('hockey-country-CA').click()
  await expect(page.getByTestId('hockey-country')).toContainText('Canada')
  await page.screenshot({ path: 'test-results/hockey-world.png' })
  await hc.getByRole('button', { name: 'Hockey University', exact: true }).click()
  await page.getByTestId('hockey-next-lesson').click()
  await expect(page.getByTestId('hockey-lesson')).toContainText('Offside')
  for (const [i, j] of [[0, 1], [1, 1], [2, 1]] as const) await page.getByTestId('hockey-lesson').locator(`input[name="q${i}"]`).nth(j).check()
  await page.getByTestId('hockey-quiz-submit').click()
  await expect(page.getByTestId('hockey-lesson')).toContainText('lesson complete')
  // Research & data quality; history leaders.
  await hc.getByRole('button', { name: 'Research & Data Quality', exact: true }).click()
  await expect(page.getByTestId('hockey-quality')).toBeVisible()
  await hc.getByRole('button', { name: 'History', exact: true }).click()
  await expect(page.getByTestId('hockey-leaders')).toContainText('Wayne Gretzky')
  expect(errors).toEqual([])
})
