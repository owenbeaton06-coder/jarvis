// Hockey Intelligence through the real UI, in a throwaway profile. A local server stands in for the NHL's
// public endpoints and MoneyPuck's season files (same paths and response shapes, fictional players), so the
// real providers, cache, research cycle, database, views and UI all run — and no real service is contacted.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hockeyFixture } from '../unit/hockeyFixtures'

let app: ElectronApplication
let page: Page
let server: Server
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-hockey-e2e-'))
const errors: string[] = []
const hits: string[] = []

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = decodeURIComponent(req.url ?? '').replace(/\?.*$/, '')
    hits.push(url)
    const m = /^\/(v1|stats|mp)\/(.*)$/.exec(url)
    const f = m ? hockeyFixture(m[1] === 'v1' ? 'web' : m[1] === 'stats' ? 'stats' : 'moneypuck', m[2]) : null
    if (!f) return void res.writeHead(404).end('not found')
    res.writeHead(200, { 'content-type': f.type }).end(f.body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_NHL_WEB_URL: `${base}/v1`, JARVIS_NHL_STATS_URL: `${base}/stats`, JARVIS_MONEYPUCK_URL: `${base}/mp` } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1500, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test('Hockey Intelligence: research cycle, dashboard, standings, teams, players, prospects, draft, analytics, trade, tactics, development and research activity', async () => {
  test.setTimeout(120_000)
  // Opened from the Branches section like every other branch.
  await page.getByRole('button', { name: /^Hockey Intelligence/ }).first().click()
  const hc = page.getByTestId('hockey-centre')
  await expect(hc).toBeVisible()
  await expect(page.getByTestId('hockey-dashboard')).toBeVisible()

  // A research cycle from the (fixture) sources, started from the UI.
  await page.getByTestId('hockey-update').click()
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
  await hc.getByRole('button', { name: 'NHL', exact: true }).click()
  const st = page.getByTestId('hockey-standings')
  await expect(st).toContainText('Atlantic division')
  await expect(st).toContainText('Toronto Maple Leafs')
  await expect(st).toContainText('W2')

  // Global search → player profile with career, advanced metrics (credited) and labelled sections.
  await page.getByTestId('hockey-search').fill('Korhonen')
  await page.getByTestId('hockey-search-results').getByRole('button', { name: /^Aleksi Korhonen/ }).click()
  const pl = page.getByTestId('hockey-player')
  await expect(page.getByTestId('hockey-player-name')).toContainText('Aleksi Korhonen')
  await expect(pl).toContainText('drafted 2017, round 1, #9 overall by TOR')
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

  // Prospects: the JARVIS ranking, flags and filters.
  await hc.getByRole('button', { name: 'Prospects', exact: true }).click()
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
  await hc.getByRole('button', { name: 'Analytics', exact: true }).click()
  const an = page.getByTestId('hockey-analytics')
  await an.getByRole('button', { name: 'Corsi %' }).click()
  await expect(an).toContainText('CF ÷ (CF + CA)')
  await expect(an).toContainText('Aleksi Korhonen')
  await expect(an).not.toContainText('Erik Lindqvist') // under the minimum ice time
  await expect(an).toContainText('Not computed: GAR/WAR')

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
  await hc.getByRole('button', { name: 'Research Activity' }).click()
  const rs = page.getByTestId('hockey-research')
  await expect(rs).toContainText('MoneyPuck')
  await expect(rs).toContainText('Elite Prospects')
  await expect(rs).toContainText('not configured')
  await expect(rs).toContainText('Last run')

  // A tool-driven deep link (as the chat tool would) opens a player.
  await call('hockey.follow', 'player', '8470004', true)
  expect(errors).toEqual([])
})
