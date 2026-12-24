// World Simulator end to end in a throwaway profile. Real World Bank data is copied in from a snapshot
// (WSIM_SNAPSHOT, a database fetched with the app’s own refresh) when available; otherwise the test fetches
// it live. Globe and map, country intelligence with years and sources, a preset run with results and
// assumptions, a scenario from words, saving, comparison and the explanation.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-wsim-e2e-'))
const snap = process.env.WSIM_SNAPSHOT ?? ''
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [m, a] as const) as Promise<T> // eslint-disable-line @typescript-eslint/no-explicit-any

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
  if (snap && existsSync(snap)) execFileSync('sqlite3', [join(dataDir, 'jarvis.db'), `ATTACH '${snap}' AS s; INSERT INTO wsim_countries SELECT * FROM s.wsim_countries; INSERT INTO wsim_values SELECT * FROM s.wsim_values; INSERT INTO wsim_sources SELECT * FROM s.wsim_sources; INSERT INTO wsim_commodity SELECT * FROM s.wsim_commodity;`])
  else await call('wsim.refresh')
})
test.afterAll(async () => {
  await app?.close()
})

test('globe, map and country intelligence on real data', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('World Simulator')
  await page.getByTestId('feature-world-sim').first().click()
  await expect(page.getByTestId('world-sim')).toBeVisible()
  await expect(page.getByTestId('wsim-status')).toContainText(/\d+ economies/, { timeout: 30_000 })
  await expect(page.getByTestId('wsim-globe')).toBeVisible()
  await page.getByTestId('wsim-2d').click()
  await expect(page.getByTestId('wsim-map').locator('path').nth(50)).toBeVisible()
  await page.getByTestId('wsim-metric').selectOption('population')
  await page.getByTestId('wsim-country-search').fill('Canada')
  await page.getByTestId('wsim-country-CAN').click()
  await expect(page.getByTestId('wsim-country')).toContainText('Canada')
  await expect(page.getByTestId('wsim-country')).toContainText('GDP')
  await expect(page.getByTestId('wsim-country')).toContainText('G7')
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-map.png` })
  await page.getByTestId('wsim-3d').click()
})

test('a preset runs with baseline vs scenario, ranges, implications and assumptions; it is saved', async () => {
  await page.getByTestId('wsim-preset-oil-40').click()
  await page.getByTestId('wsim-run').click()
  await expect(page.getByTestId('wsim-results')).toContainText('Oil price −40%', { timeout: 60_000 })
  await expect(page.getByTestId('wsim-result-table')).toContainText('Saudi Arabia')
  await expect(page.getByTestId('wsim-results')).toContainText('Assumptions')
  await expect(page.getByTestId('wsim-results')).toContainText('confidence')
  await expect(page.getByTestId('wsim-results')).toContainText(/exporters/)
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-results.png` })
  const saved = await call<{ name: string }[]>('wsim.list')
  expect(saved[0].name).toBe('Oil price −40%')
  // Saudi Arabia (net oil exporter) loses; Germany (importer) gains — model projection.
  const g = await call<{ result: { baseline: any; scenario: any; years: number[] } }>('wsim.get', (await call<{ id: number }[]>('wsim.list'))[0].id) // eslint-disable-line @typescript-eslint/no-explicit-any
  const H = g.result.years.length - 1
  expect(g.result.scenario.SAU.gdp[H].p50).toBeLessThan(g.result.baseline.SAU.gdp[H])
  expect(g.result.scenario.DEU.gdp[H].p50).toBeGreaterThan(g.result.baseline.DEU.gdp[H])
})

test('a scenario from words, a custom change, comparison and explanation', async () => {
  await page.getByTestId('wsim-tab-build').click()
  await page.getByTestId('wsim-plan-text').fill('What if the Suez Canal closed for a year?')
  await page.getByTestId('wsim-plan').click()
  await expect(page.getByTestId('wsim-name')).toHaveValue(/Suez/)
  await page.getByTestId('wsim-run').click()
  await expect(page.getByTestId('wsim-results')).toContainText('Europe & Central Asia', { timeout: 60_000 })
  // Compare the two saved scenarios.
  await page.getByTestId('wsim-tab-saved').click()
  const boxes = page.getByTestId('wsim-saved').locator('input[type=checkbox]')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  await page.getByTestId('wsim-compare-go').click()
  await expect(page.getByTestId('wsim-compare')).toContainText('World GDP')
  await expect(page.getByTestId('wsim-compare')).toContainText('Oil price −40%')
  // Explanation (deterministic without an AI provider): numbers + implications.
  const id = (await call<{ id: number }[]>('wsim.list'))[0].id
  const e = await call<{ text: string; ai: boolean }>('wsim.explain', id)
  expect(e.text).toMatch(/Suez/)
  expect(errors).toEqual([])
})
