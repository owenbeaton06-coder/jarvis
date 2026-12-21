// TickR 3.0 end to end, in a throwaway profile with NO market-data keys: everything runs on the labelled
// Yahoo Finance fallback (live network). Holdings mirror the real-world problem cases — a CSE penny stock,
// an OTC ADR and a NASDAQ stock — and every section is opened and used through the real UI.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any
const nav = (name: string) => page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name, exact: true })

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-tickr3-e2e-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  const acct = (await call('finance.createAccount', { name: 'E2E Investments', kind: 'investment', currency: 'CAD' })) as { id: number }
  await call('finance.saveHolding', { accountId: acct.id, symbol: 'MSFT', exchange: 'NASDAQ', quantityMicro: 5_000_000, cost: 200_000, currency: 'USD', assetClass: 'stock' })
  await call('finance.saveHolding', { accountId: acct.id, symbol: 'BYDDY', exchange: 'OTC', quantityMicro: 17_000_000, cost: 27_512, currency: 'USD', assetClass: 'stock' })
  await call('finance.saveHolding', { accountId: acct.id, symbol: 'CACR', exchange: 'CSE', quantityMicro: 12_000_000_000, cost: 13_000, currency: 'CAD', assetClass: 'stock' })
  await page.getByRole('tab', { name: 'Financial' }).click()
  await page.getByRole('button', { name: /Full workspace/ }).click()
  await page.getByRole('tab', { name: 'TickR' }).click()
})
test.afterAll(async () => {
  await app?.close()
})

test('Command Centre: keyless prices for CSE/OTC/NASDAQ, provider health, briefing', async () => {
  await expect(page.getByTestId('tickr-command')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('quick-refresh').click()
  await expect.poll(async () => ((await call('finance.portfolio')) as { holdings: { symbol: string; value: number | null }[] }).holdings.filter((h) => h.value !== null).length, { timeout: 60_000 }).toBe(3)
  const q = (await call('tickr.quote', 'CACR', 'CSE')) as { stamp: { source: string; freshness: string } }
  expect(q.stamp).toMatchObject({ source: 'Yahoo Finance' })
  expect(['delayed', 'stale']).toContain(q.stamp.freshness)
  await page.getByTestId('tc-refresh').click()
  await expect(page.getByTestId('tc-total')).toContainText('$', { timeout: 60_000 })
  await expect(page.getByTestId('tc-total')).not.toContainText('$0.00', { timeout: 60_000 })
  await expect(page.getByTestId('tc-health')).toContainText('Yahoo Finance')
  await expect(page.getByTestId('tc-health')).toContainText('healthy')
  await expect(page.getByTestId('tc-brief')).toContainText('Your portfolio')
  await page.screenshot({ path: 'test-results/tickr3-command.png' })
})

test('My Portfolio: answers, risk, correlation and per-holding profiles', async () => {
  await nav('My Portfolio').click()
  await expect(page.getByTestId('pi-answers')).toContainText('How diversified am I?', { timeout: 90_000 })
  await expect(page.getByTestId('pi-answers')).toContainText('How correlated are my holdings?')
  await expect(page.getByTestId('pi-risk')).toContainText('Beta')
  await page.getByTestId('pi-analyse').click()
  await expect(page.getByTestId('portfolio-intel').getByText(/Favourable|Mixed|Strong|Weak|Poor/).first()).toBeVisible({ timeout: 120_000 })
  await page.screenshot({ path: 'test-results/tickr3-portfolio.png', fullPage: true })
})

test('Markets: regime with evidence, indices, sectors and news', async () => {
  await nav('Markets').click()
  await expect(page.getByTestId('market-regime')).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('markets')).toContainText('S&P 500')
  await expect(page.getByTestId('markets')).toContainText('Technology')
  await expect(page.getByTestId('markets')).toContainText('no verified economic-data source')
})

test('Stock Intelligence: search, chart ranges, scorecard, technicals, statements, watch, research', async () => {
  const search = page.getByTestId('tickr-search')
  await search.getByLabel('Search stocks').fill('microsoft')
  await search.getByRole('button', { name: 'Search', exact: true }).click()
  await search.locator('button', { hasText: 'Microsoft' }).first().click()
  await expect(page.getByTestId('stock-name')).toContainText('Microsoft', { timeout: 60_000 })
  await expect(page.getByTestId('stock-price')).not.toHaveText('—')
  await expect(page.getByTestId('stock-held')).toContainText('5 shares')
  await page.getByRole('button', { name: '5Y', exact: true }).click()
  await expect(page.getByRole('img', { name: /Price chart/ })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: '1Y', exact: true }).click()
  const sc = page.getByTestId('stock-scorecard')
  for (const d of ['Fundamental quality', 'Growth', 'Valuation', 'Financial risk', 'Technical momentum', 'Sentiment']) await expect(sc).toContainText(d)
  await sc.getByText('Fundamental quality').click()
  await expect(sc.getByText(/Average of: operating margin/)).toBeVisible()
  await expect(page.getByTestId('stock-technical')).toContainText('RSI (14)')
  await expect(page.getByTestId('stock-fundamental')).toContainText('Return on invested capital')
  await expect(page.getByTestId('stock-news')).toContainText(/\d{4}|undated/)
  await page.getByTestId('stock-watch').click()
  await expect(page.getByTestId('stock-watch')).toContainText('Unwatch')
  await page.getByTestId('stock-full-profile').click()
  await expect(page.getByTestId('stock-report')).toBeVisible({ timeout: 120_000 })
  await expect(page.getByTestId('stock-conclusion')).toContainText(/confidence/)
  await page.screenshot({ path: 'test-results/tickr3-stock.png', fullPage: true })
})

test('AI Research: comparison report, history, and what changed since', async () => {
  await page.getByTestId('stock-research').click()
  const rc = page.getByTestId('research-centre')
  await expect(rc).toContainText('MSFT')
  const pick = page.getByTestId('research-picker')
  await pick.getByLabel('Search stocks').fill('apple')
  await pick.getByRole('button', { name: 'Search', exact: true }).click()
  await pick.locator('button', { hasText: 'Apple' }).first().click()
  await page.getByTestId('research-question').fill('Compare these companies: which is the stronger business?')
  await page.getByTestId('research-run').click()
  await expect(page.getByTestId('research-comparison')).toContainText('Revenue growth', { timeout: 120_000 })
  await expect(page.getByTestId('research-history')).toContainText('Compare these companies')
  await page.getByTestId('research-compare-now').click()
  await expect(page.getByTestId('research-diff')).toContainText('Price', { timeout: 120_000 })
})

test('Watchlists: custom list, sorting; Discover: screen runs and explains itself', async () => {
  await nav('Watchlists').click()
  await expect(page.getByTestId('wl-table')).toContainText('MSFT', { timeout: 60_000 })
  await page.getByLabel('New list name').fill('Quantum')
  await page.getByTestId('wl-create').click()
  await expect(page.getByRole('button', { name: /Quantum/ })).toBeVisible()
  await nav('Discover').click()
  await page.getByTestId('discover-run').click()
  await expect(page.getByTestId('discover-results')).toBeVisible({ timeout: 150_000 })
  await expect(page.getByTestId('discover')).toContainText(/scorecard of 58\+/)
})

test('Alerts, Performance, Paper Trading and data settings; no page errors', async () => {
  await nav('Alerts').click()
  await page.getByTestId('alerts-scan').click()
  await expect(page.getByTestId('alerts-view')).toBeVisible()
  await nav('Performance Analytics').click()
  await expect(page.getByTestId('perf-hit')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('perf-resolve').click()
  await nav('Paper Trading').click()
  await expect(page.getByTestId('paper-lab')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /Settings & data health/ }).click()
  await expect(page.getByTestId('fallback-toggle')).toBeChecked()
  // Every research report and call is stored; none was edited.
  expect(((await call('tickr3.researchHistory')) as unknown[]).length).toBeGreaterThanOrEqual(2)
  expect(errors).toEqual([])
})
