// World Simulator 2 end to end in a throwaway profile, on real data copied from a snapshot fetched with the
// app's own code (WSIM_SNAPSHOT2). Every page: run it, check the result, look for errors.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-wsim2-e2e-'))
const snap = process.env.WSIM_SNAPSHOT2 ?? ''
const shots = process.env.WSIM_SHOTS
const shot = async (n: string) => { if (shots) await page.screenshot({ path: join(shots, `w2-${n}.png`) }) }
const nav = (id: string) => page.getByTestId(`wsim-nav-${id}`).click()
test.describe.configure({ mode: 'serial' })
test.setTimeout(240_000)

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  if (snap && existsSync(snap)) execFileSync('sqlite3', [join(dataDir, 'jarvis.db'), `ATTACH '${snap}' AS s; ${['countries', 'values', 'sources', 'commodity', 'trade', 'long'].map((t) => `INSERT INTO wsim_${t} SELECT * FROM s.wsim_${t};`).join(' ')}`])
  else await page.evaluate(() => (window as unknown as { jarvis: { call: (m: string) => Promise<unknown> } }).jarvis.call('wsim.refresh'))
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('World Simulator')
  await page.getByTestId('feature-world-sim').first().click()
  await expect(page.getByTestId('world-sim')).toBeVisible()
})
test.afterAll(async () => {
  await app?.close()
})

test('explore: maps through time, from 1500 to the UN projection for 2100', async () => {
  await page.getByTestId('wsim-2d').click()
  await page.getByTestId('wsim-metric').selectOption('long:pop')
  await page.getByTestId('wsim-year').fill('2100')
  await expect(page.getByText('(UN projection)', { exact: false }).last()).toBeVisible()
  await expect(page.getByTestId('wsim-country-IND')).toContainText('B')
  await page.getByTestId('wsim-play').click()
  await page.waitForTimeout(900)
  await page.getByTestId('wsim-play').click()
})

test('development: a policy mix with its domino effect, map, analysis, and a comparison', async () => {
  await nav('develop')
  await page.getByRole('button', { name: 'Build and research' }).click()
  await page.getByTestId('wsim-module-run').click()
  await expect(page.getByTestId('wsim-results')).toContainText('Budget change', { timeout: 30_000 })
  await expect(page.getByTestId('wsim-derived')).toContainText('Output per worker')
  await expect(page.getByTestId('wsim-sensitivity')).toBeVisible()
  await shot('develop')
  await page.getByTestId('wsim-view-domino').click()
  await page.getByTestId('wsim-node-dCAN').click()
  await expect(page.getByTestId('wsim-node-detail')).toContainText('confidence')
  await shot('domino-small')
  await page.getByTestId('wsim-view-map').click()
  await shot('effect-map')
  await page.getByTestId('wsim-view-analysis').click()
  await expect(page.getByTestId('wsim-analysis')).toContainText('Reality check')
  await page.getByTestId('wsim-alternative').first().click()
  await expect(page.getByTestId('wsim-results')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('wsim-module-compare').click()
  await expect(page.getByTestId('wsim-compare')).toContainText('Canada GDP', { timeout: 60_000 })
  await expect(page.getByTestId('wsim-compare').locator('th')).toHaveCount(6)
  await shot('compare')
})

test('technology, disasters and resources', async () => {
  for (const [p, text] of [['tech', 'Most ready to benefit'], ['disasters', 'People exposed'], ['resources', 'Resource dependency']]) {
    await nav(p)
    await page.getByTestId('wsim-module-run').click()
    await expect(page.getByTestId('wsim-results')).toContainText(text, { timeout: 30_000 })
    await shot(p)
  }
})

test('trade: real dependencies, world flows, and cutting a supply link', async () => {
  await nav('trade')
  await expect(page.getByTestId('wsim-dependencies')).toContainText('United States')
  await page.waitForTimeout(500)
  await shot('trade')
  await page.getByTestId('wsim-trade-world').click()
  await page.getByRole('button', { name: 'Globe', exact: true }).click()
  await page.waitForTimeout(1200)
  await shot('trade-globe')
  await page.getByTestId('wsim-cut-supplier').selectOption('SAU')
  await page.getByTestId('wsim-cut-run').click()
  await page.getByTestId('wsim-view-domino').click({ timeout: 30_000 })
  await expect(page.getByTestId('wsim-domino')).toContainText('Saudi Arabia')
  await shot('domino')
})

test('power index: weights change the ranking and each place is explained', async () => {
  await nav('power')
  const first = page.getByTestId('wsim-power-table').locator('tbody tr')
  await expect(first.first()).toContainText(/China|United States/)
  const before = await first.allInnerTexts()
  await page.getByTestId('wsim-power-quality').click()
  await expect.poll(async () => (await first.allInnerTexts())[0]).not.toBe(before[0])
  await first.first().click()
  await expect(page.getByTestId('wsim-power-why')).toContainText('Lifted by')
  await shot('power')
})

test('futures, alternative history and the timeline', async () => {
  await nav('futures')
  await page.getByTestId('wsim-future-run').click()
  await expect(page.getByTestId('wsim-future-table')).toContainText('Green cooperation', { timeout: 30_000 })
  await page.getByTestId('wsim-future-year').fill('2100')
  await shot('futures')
  await nav('history')
  await page.getByTestId('wsim-hist-1').click()
  await page.getByTestId('wsim-hist-run').click()
  await expect(page.getByTestId('wsim-hist-result')).toContainText('United Kingdom')
  await expect(page.getByTestId('wsim-hist-result')).toContainText('speculative')
  await shot('history')
  await nav('timeline')
  await expect(page.getByText('Projected from here on, not recorded')).toBeVisible()
  await shot('timeline')
  await page.getByTestId('wsim-event').filter({ hasText: 'Oil crisis' }).getByTestId('wsim-event-sim').click()
  await expect(page.getByTestId('wsim-view')).toContainText('Oil price doubles', { timeout: 30_000 })
})

test('world builder: create, paint, save, simulate, reopen', async () => {
  await nav('worlds')
  await page.getByTestId('wsim-world-new').click()
  await page.getByTestId('wsim-world-name').fill('Test world')
  await page.getByTestId('wsim-fc-name').fill('Zandia')
  await page.getByTestId('wsim-paint').click()
  await page.getByTestId('wsim-world-map').click({ position: { x: 60, y: 60 } })
  await page.getByTestId('wsim-world-add').click()
  await page.getByTestId('wsim-world-run').click()
  await expect(page.getByTestId('wsim-results')).toContainText('fictional world', { timeout: 30_000 })
  await expect(page.getByTestId('wsim-results')).toContainText('Country 4')
  await shot('worlds')
  await nav('explore')
  await nav('worlds')
  await page.getByRole('button', { name: /Test world/ }).first().click()
  await expect(page.getByTestId('wsim-world-name')).toHaveValue('Test world')
})

test('lab: projects, notes, duplicate, suggestions, history; and plain-language commands', async () => {
  await nav('lab')
  await page.getByTestId('wsim-lab-saved').click()
  await page.getByTestId('wsim-project-name').fill('Energy')
  await page.getByTestId('wsim-project-add').click()
  await page.getByRole('button', { name: /^Everything/ }).click()
  const n = await page.getByTestId('wsim-lab-row').count()
  await page.getByTestId('wsim-lab-row').first().locator('button').first().click()
  await page.getByTestId('wsim-lab-project').selectOption({ label: 'Energy' })
  await page.getByTestId('wsim-lab-notes').fill('Look at this again')
  await page.getByTestId('wsim-lab-duplicate').click()
  await expect(page.getByTestId('wsim-lab-row')).toHaveCount(n + 1)
  await expect(page.getByRole('button', { name: 'Energy (2)' })).toBeVisible()
  await shot('lab')
  await page.getByTestId('wsim-lab-ideas').click()
  await expect(page.getByTestId('wsim-idea').first()).toBeVisible()
  await shot('ideas')
  await page.getByTestId('wsim-lab-history').click()
  await expect(page.getByText('2.0').first()).toBeVisible()
  await page.getByTestId('wsim-command').fill('Compare three different energy policies for Germany')
  await page.getByTestId('wsim-command-run').click()
  await expect(page.getByTestId('wsim-command')).toHaveValue('', { timeout: 40_000 })
  await page.getByTestId('wsim-lab-compare').click()
  await expect(page.getByTestId('wsim-compare')).toContainText('nuclear build-out')
  await page.getByTestId('wsim-command').fill("Simulate Canada's economic development over the next 20 years")
  await page.getByTestId('wsim-command-run').click()
  await expect(page.getByTestId('wsim-view')).toContainText('the next 20 years', { timeout: 30_000 })
  await shot('baseline')
  await page.setViewportSize({ width: 1180, height: 760 })
  await nav('develop')
  await shot('narrow')
  expect(errors).toEqual([])
})
