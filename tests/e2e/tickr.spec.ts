// TickR end to end, in a throwaway profile, through the real UI, against Twelve Data's live API with
// its public demo key (which serves real AAPL data; other symbols are refused, which the UI must show
// honestly). Covers: key + plan, search, company view, assessment, watchlist, recording a trade,
// importing a holdings CSV, the shared positions in Investments, alerts, and no console errors.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-tickr-e2e-'))
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  return env
}

test.beforeAll(async () => {
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...cleanEnv(), JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.setViewportSize({ width: 1520, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  // Data: the live demo key, an account with an AAPL holding, and a recorded USD→CAD rate.
  await call('secrets.set', 'twelvedata', 'demo')
  await call('tickr.connect')
  const acct = (await call('finance.createAccount', { name: 'E2E TFSA', kind: 'tfsa', currency: 'CAD' })) as { id: number }
  await call('finance.saveHolding', { accountId: acct.id, symbol: 'AAPL', exchange: 'NASDAQ', quantityMicro: 10_000_000, cost: 300_000, currency: 'USD', assetClass: 'stock' })
  await call('finance.setRate', 'USD', 'CAD', 1_390_000, new Date().toISOString().slice(0, 10))
})
test.afterAll(async () => {
  await app?.close()
})

test('TickR: market search, company view, assessment and watchlist (live Twelve Data demo)', async () => {
  await page.getByRole('tab', { name: 'Financial' }).click()
  await page.getByRole('button', { name: /Full workspace/ }).click()
  await page.getByRole('tab', { name: 'TickR' }).click()
  await expect(page.getByText(/Twelve Data · \w+ plan/)).toBeVisible()
  await page.getByLabel('Search stocks').fill('shopify')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('Shopify Inc.').first()).toBeVisible({ timeout: 20000 })
  await expect(page.getByText(/TSX · Canada/).first()).toBeVisible()
  await page.getByLabel('Search stocks').fill('apple')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('button', { hasText: 'Apple Inc.' }).filter({ hasText: 'NASDAQ' }).first().click()
  await expect(page.getByRole('heading', { name: 'Apple Inc.' })).toBeVisible({ timeout: 20000 })
  await expect(page.getByText(/End of day|Real-time|Delayed/).first()).toBeVisible()
  await expect(page.getByText('You hold 10 shares in E2E TFSA.')).toBeVisible()
  await expect(page.getByText('Market cap', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect(page.getByText(/daily closes/)).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: 'Assess', exact: true }).click()
  await expect(page.getByText(/^(HOLD \/ REVIEW|SELL REVIEW|NO SIGNAL)$/).first()).toBeVisible({ timeout: 30000 })
  await expect(page.getByText(/not personalised financial advice/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Watch', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unwatch' })).toBeVisible()
  await page.getByRole('tab', { name: 'Discover' }).click()
  await expect(page.getByText('Watchlist (1)')).toBeVisible()
  await page.getByRole('tab', { name: 'Assessments' }).click()
  await expect(page.getByText(/HOLD \/ REVIEW \(1\)|SELL REVIEW \(1\)|NO SIGNAL \(1\)/)).toBeVisible()
})

test('TickR: record a sell through the UI; Investments shows the same positions', async () => {
  await page.getByRole('tab', { name: 'Portfolio' }).click()
  await expect(page.getByText('Positions', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Record a trade' }).first().click()
  const form = page.locator('div', { hasText: 'Record a trade you made at your broker' }).last()
  await form.getByLabel('Account').selectOption({ label: 'E2E TFSA' })
  await form.getByLabel('Buy or sell').selectOption('sell')
  await form.getByLabel('Symbol').fill('AAPL')
  await form.getByLabel('Exchange').fill('NASDAQ')
  await form.getByLabel('Shares').fill('2')
  await form.getByLabel('Price per share').fill('340')
  await form.getByRole('button', { name: 'Record' }).click()
  await expect(page.getByText(/Sold 2 AAPL/)).toBeVisible({ timeout: 10000 })
  const h = (await call('finance.holdings')) as { symbol: string; quantityMicro: number; cost: number }[]
  expect(h.find((x) => x.symbol === 'AAPL')).toMatchObject({ quantityMicro: 8_000_000, cost: 240_000 })
  const t = (await call('tickr.trades')) as { realized: number }[]
  expect(t[0].realized).toBe(8_000) // (340 − 300) × 2 = US$80
  await page.getByRole('tab', { name: 'Investments' }).click()
  await expect(page.getByText(/Prices come from TickR/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'AAPL', exact: true })).toBeVisible()
})

test('TickR: import holdings from a broker CSV (preview, then commit)', async () => {
  const csv = join(mkdtempSync(join(tmpdir(), 'tickr-csv-')), 'holdings.csv')
  writeFileSync(csv, 'Symbol,Name,Quantity,Book Cost,Currency\nXEQT.TO,iShares Core Equity,100,2550.00,CAD\n')
  await page.getByRole('button', { name: 'Import holdings CSV' }).first().click()
  await page.getByLabel('Account').last().selectOption({ label: 'E2E TFSA' })
  await page.locator('input[type="file"][accept*="csv"]').last().setInputFiles(csv)
  await expect(page.getByRole('cell', { name: 'XEQT', exact: true })).toBeVisible()
  expect(((await call('finance.holdings')) as { symbol: string }[]).some((x) => x.symbol === 'XEQT')).toBe(false) // preview only
  await page.getByRole('button', { name: /^Import 1$/ }).click()
  await expect.poll(async () => ((await call('finance.holdings')) as { symbol: string; exchange: string; cost: number }[]).find((x) => x.symbol === 'XEQT')).toMatchObject({ exchange: 'TSX', cost: 255_000 })
})

test('TickR: alerts are configurable; no news is shown without a source; no console errors', async () => {
  await page.getByRole('tab', { name: 'TickR' }).click()
  await page.getByRole('tab', { name: 'Alerts' }).click()
  const box = page.getByLabel('A holding moves more than (in a day)')
  await box.fill('7.5')
  await box.blur()
  await expect.poll(async () => ((await call('tickr.alerts')) as { priceMovePct: number }).priceMovePct).toBe(7.5)
  await page.getByRole('tab', { name: 'News' }).click()
  await expect(page.getByText(/Company news needs a Tavily key/)).toBeVisible()
  await page.getByRole('tab', { name: 'Data source' }).click()
  await expect(page.getByText('Financial statements')).toBeVisible()
  expect(errors).toEqual([])
})
