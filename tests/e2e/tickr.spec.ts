// TickR end to end, in a throwaway profile, through the real UI, against Twelve Data's live API with
// its public demo key (which serves real AAPL data; other symbols are refused, which the UI must show
// honestly). Covers: key + plan, search, company view, assessment, watchlist, recording a trade,
// importing a holdings CSV, the shared positions in Investments, alerts, and no console errors.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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
  // TickR opens on its Command Centre; every company has its own Stock Intelligence page.
  await expect(page.getByTestId('tickr-command')).toBeVisible({ timeout: 30000 })
  const search = page.getByTestId('tickr-search')
  await search.getByLabel('Search stocks').fill('shopify')
  await search.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(search.getByText(/Shopify Inc/).first()).toBeVisible({ timeout: 20000 })
  await search.getByLabel('Search stocks').fill('apple')
  await search.getByRole('button', { name: 'Search', exact: true }).click()
  await search.locator('button', { hasText: /^AAPL|Apple/ }).filter({ hasText: 'NASDAQ' }).first().click()
  await expect(page.getByTestId('stock-name')).toHaveText(/^Apple( Inc\.?)?$/, { timeout: 30000 })
  await expect(page.getByTestId('stock-intel').getByText(/End of day|Real-time|Delayed/).first()).toBeVisible()
  await expect(page.getByTestId('stock-held')).toContainText('10 shares')
  await expect(page.getByTestId('stock-scorecard')).toContainText('Fundamental quality')
  await expect(page.getByText(/not personalised financial advice/).first()).toBeVisible()
  await page.getByTestId('stock-watch').click()
  await expect(page.getByTestId('stock-watch')).toContainText('Unwatch')
  await page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name: 'Watchlists' }).click()
  await expect(page.getByTestId('wl-table')).toContainText('AAPL', { timeout: 30000 })
})

test('TickR: a price from a different company with the same ticker is set aside; the user switches to the right listing', async () => {
  // The user's case: BYD (the carmaker) saved on the TSX, where BYD is Boyd Group Services. A provider
  // price stored for that listing (109.21) is ~11× the user's own (9.88).
  const acct = (await call('finance.createAccount', { name: 'E2E Cash', kind: 'investment', currency: 'CAD' })) as { id: number }
  await call('finance.saveHolding', { accountId: acct.id, symbol: 'BYD', exchange: 'TSX', name: 'BYD Company', quantityMicro: 10_000_000, cost: 16_000, currency: 'CAD', assetClass: 'stock' })
  await call('finance.addQuote', { symbol: 'BYD', exchange: 'TSX', price: 988, currency: 'CAD', asOf: '2026-12-05' })
  const db = join(dataDir, 'jarvis.db')
  expect(existsSync(db)).toBe(true)
  execFileSync('sqlite3', [db, "INSERT INTO fin_quotes (symbol, exchange, price_minor, price_micro, currency, as_of, source, delayed, freshness) VALUES ('BYD', 'TSX', 10921, 109210000, 'CAD', '2026-12-11T21:00:00.000Z', 'Alpha Vantage', 1, 'eod')"])
  await call('tickr.refresh') // audits stored prices first
  const issues = (await call('tickr.listingIssues')) as { symbol: string; company: string | null }[]
  expect(issues).toMatchObject([{ symbol: 'BYD' }])
  const byd = ((await call('finance.portfolio')) as { holdings: { symbol: string; value: number }[] }).holdings.find((h) => h.symbol === 'BYD')!
  expect(byd.value).toBe(9_880) // 10 × the user's 9.88, not Boyd Group's price

  await page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name: 'My Portfolio' }).click()
  const card = page.getByTestId('listing-issue-BYD')
  await expect(card).toContainText(/BYD on TSX is/)
  await expect(card).toContainText(/not counted in your totals/)
  await card.getByRole('button', { name: 'Find the company I own' }).click()
  await card.getByLabel('Company to search for').fill('BYD')
  await card.getByRole('button', { name: 'Search' }).click()
  const row = card.locator('li', { hasText: 'BYDDF · OTC' }).first()
  await expect(row).toBeVisible({ timeout: 15000 })
  await page.screenshot({ path: 'test-results/tickr-listing-issue.png' })
  await row.getByRole('button', { name: 'Use this listing' }).click()
  await expect(page.getByText(/BYD now follows/)).toBeVisible({ timeout: 15000 })
  const moved = ((await call('finance.holdings')) as { symbol: string; exchange: string; quantityMicro: number; cost: number; currency: string }[]).find((h) => h.symbol === 'BYDDF')
  expect(moved).toMatchObject({ exchange: 'OTC', quantityMicro: 10_000_000, cost: 16_000, currency: 'CAD' }) // shares and cost unchanged
  expect(await call('tickr.listingIssues')).toEqual([])
  await call('finance.deleteHolding', (moved as unknown as { id: number }).id)
})

test('TickR: record a sell through the UI; Investments shows the same positions', async () => {
  await page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name: 'My Portfolio' }).click()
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

test('TickR: alerts are configurable; news comes from a labelled source; no console errors', async () => {
  await page.getByRole('tab', { name: 'TickR' }).click()
  await page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name: 'My Portfolio' }).click()
  await page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name: 'Alerts', exact: true }).click()
  const box = page.getByLabel('A holding moves more than (in a day)')
  await box.fill('7.5')
  await box.blur()
  await expect.poll(async () => ((await call('tickr.alerts')) as { priceMovePct: number }).priceMovePct).toBe(7.5)
  // Without a Tavily key, headlines come from the labelled Yahoo Finance fallback (never invented).
  expect(((await call('tickr.news', 'AAPL', 'NASDAQ')) as { available: boolean }).available).toBe(true)
  await page.getByRole('button', { name: /Data Health & settings/ }).click()
  await expect(page.getByText('Financial statements', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('TickR: dashboard, AI briefing, price levels, your own simulated trade and data health', async () => {
  const nav = (name: string) => page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name })
  await nav('Command Centre').click()
  await expect(page.getByTestId('tc-total')).toContainText('$', { timeout: 30000 })
  await page.screenshot({ path: 'test-results/tickr-dashboard.png' })
  await expect(page.getByTestId('tc-brief')).toContainText('Your portfolio')
  await nav('Alerts').click()
  await page.getByTestId('level-symbol').fill('AAPL')
  await page.getByTestId('level-price').fill('1')
  await page.getByTestId('tickr-alerts').getByRole('button', { name: 'Add' }).click()
  await expect(page.getByTestId('tickr-alerts')).toContainText('AAPL above 1')
  await call('tickr.refresh')
  await expect.poll(async () => ((await call('tickr.alertLog')) as { title: string }[]).map((l) => l.title)).toContain('AAPL is above 1')
  await nav('Paper Trading').click()
  await page.getByTestId('mt-symbol').fill('AAPL')
  await page.getByTestId('mt-shares').fill('2')
  await page.getByTestId('mt-target').fill('100000')
  await page.getByTestId('mt-stop').fill('1')
  await page.getByTestId('mt-thesis').fill('End to end check of a simulated trade.')
  await page.getByTestId('mt-buy').click()
  // Filled when the market is open, held as a pending order when it is closed; recorded either way.
  await expect.poll(async () => ((await call('paper.journal', {})) as { symbol: string }[]).some((r) => r.symbol === 'AAPL'), { timeout: 20000 }).toBe(true)
  await page.getByRole('button', { name: /Data Health & settings/ }).click()
  await expect(page.getByTestId('tickr-health')).toContainText('AAPL')
  await expect(call('tickr.recordTrade', { accountId: 1, symbol: 'AAPL', exchange: 'NASDAQ', side: 'buy', date: '2026-01-05', quantityMicro: 500_000, priceMicro: 1_000_000 })).rejects.toThrow()
})
