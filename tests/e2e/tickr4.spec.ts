// TICKR 4.0 end to end in a throwaway profile with made-up holdings and no keys (live, delayed Yahoo
// Finance data): adding a stock finds its real listing; a holding filed under the wrong exchange is
// found and fixed; positions show trend, data quality and update times; edits and removals are confirmed
// only once saved and survive a restart with their history; the stock page loads progressively with the
// trend engine; the Data Health Centre labels every listing.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-tickr4-e2e-'))
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any
const nav = (name: string) => page.getByRole('navigation', { name: 'TickR' }).getByRole('button', { name, exact: true })
type H = { id: number; symbol: string; exchange: string; quantityMicro: number }

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

async function launch() {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  page = undefined as unknown as Page
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
}
const openPortfolio = async () => {
  await page.getByRole('tab', { name: 'Financial' }).click()
  await page.getByRole('button', { name: /Full workspace/ }).click()
  await page.getByRole('tab', { name: 'TickR' }).click()
  await nav('My Portfolio').click()
}

test.beforeAll(launch)
test.afterAll(async () => {
  await app?.close()
})

test('adding a stock on the home screen files it under the exchange where it really trades', async () => {
  const inv = page.locator('form', { has: page.getByLabel('Current price per share') })
  await inv.getByLabel('Symbol').fill('IONQ')
  await inv.getByLabel('Shares').fill('3')
  await inv.getByLabel('Currency').selectOption('CAD') // paid in CAD: this used to file it under TSX
  await inv.locator('button[class*="primary"]').click()
  await expect.poll(async () => ((await call('finance.holdings')) as H[]).map((h) => `${h.symbol}:${h.exchange}`), { timeout: 30_000 }).toEqual(['IONQ:NYSE'])
  // Priced straight away from the market, not at the next scheduled refresh.
  await expect.poll(async () => ((await call('finance.portfolio')) as { holdings: { symbol: string; quote: { source: string } | null }[] }).holdings[0].quote?.source, { timeout: 60_000 }).toBe('Yahoo Finance')
})

test('a holding filed under the wrong exchange is found and fixed in one click', async () => {
  const acct = (await call('finance.accounts')) as { id: number }[]
  await call('finance.saveHolding', { accountId: acct[0].id, symbol: 'BYDDY', exchange: 'TSX', quantityMicro: 4_000_000, cost: 12_000, currency: 'CAD', assetClass: 'stock' })
  await openPortfolio()
  const fixes = page.getByTestId('listing-fixes')
  await expect(fixes).toContainText('BYDDY', { timeout: 60_000 })
  await expect(fixes).toContainText('OTC')
  await page.getByTestId('fix-listings').click()
  await expect.poll(async () => ((await call('finance.holdings')) as H[]).find((h) => h.symbol === 'BYDDY')?.exchange, { timeout: 30_000 }).toBe('OTC')
  const byddy = ((await call('finance.holdings')) as (H & { cost: number })[]).find((h) => h.symbol === 'BYDDY')!
  expect(byddy).toMatchObject({ quantityMicro: 4_000_000, cost: 12_000 }) // shares and cost untouched
  await expect(fixes).toHaveCount(0)
})

test('positions show trend, data quality and update time; edits are confirmed only once saved', async () => {
  const table = page.getByTestId('positions')
  await expect(table.locator('[data-quality]')).toHaveCount(2, { timeout: 60_000 })
  await expect.poll(async () => table.locator('[data-trend]').count(), { timeout: 60_000 }).toBe(2)
  await expect(table.locator('[data-price-kind]').first()).toBeVisible()
  await table.getByRole('button', { name: 'Edit IONQ' }).click()
  await table.getByLabel('Shares').fill('5')
  await table.getByTestId('holding-save').click()
  await expect(page.getByText(/Saved: IONQ — 5 shares/)).toBeVisible({ timeout: 15_000 })
  expect(((await call('finance.holdings')) as H[]).find((h) => h.symbol === 'IONQ')!.quantityMicro).toBe(5_000_000)
  // A duplicate is refused with a reason, and nothing changes.
  const acct = (await call('finance.accounts')) as { id: number }[]
  const dup = await page.evaluate(([id]) => (window as any).jarvis.call('finance.saveHolding', { accountId: id, symbol: 'IONQ', exchange: 'NYSE', quantityMicro: 1_000_000 }).then(() => 'saved', (e: Error) => e.message), [acct[0].id] as const) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(dup).toMatch(/already in/)
  expect(((await call('finance.holdings')) as H[]).length).toBe(2)
})

test('the stock page shows each part as it arrives, with the rule-based trend', async () => {
  await page.getByTestId('positions').getByRole('button', { name: 'IONQ', exact: true }).click()
  await expect(page.getByTestId('analysis-pipeline')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('stage-quote')).toHaveAttribute('data-state', 'done', { timeout: 60_000 })
  await expect(page.getByTestId('stage-trend')).toHaveAttribute('data-state', 'done', { timeout: 60_000 })
  await expect(page.getByTestId('trend-overall').locator('[data-trend]')).toBeVisible()
  await expect(page.getByTestId('trend-short')).toBeVisible()
  await expect(page.getByTestId('trend-long')).toBeVisible()
  await expect(page.getByTestId('stock-risk')).toContainText('Max drawdown', { timeout: 60_000 })
  await expect(page.getByTestId('stage-ai')).toHaveAttribute('data-state', 'idle')
  await page.getByRole('group', { name: 'Time range' }).getByRole('button', { name: '1D' }).click()
  await page.getByRole('group', { name: 'Time range' }).getByRole('button', { name: 'MAX' }).click()
  await expect(page.getByTestId('stock-intel').getByRole('alert')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/tickr4-stock.png', fullPage: true })
})

test('the Data Health Centre labels every tracked security and refreshes on request', async () => {
  await page.getByRole('button', { name: /Data Health & settings/ }).click()
  const h = page.getByTestId('data-health')
  await expect(h).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('health-tracked')).toContainText('2')
  await expect(page.getByTestId('health-listings')).toContainText('IONQ')
  await expect(page.getByTestId('health-listings')).toContainText('BYDDY')
  await expect(page.getByTestId('provider-Yahoo Finance')).toContainText('ok')
  await page.getByRole('button', { name: 'Refresh IONQ' }).click()
  await expect(page.getByText(/IONQ: (Healthy|Delayed|Partial data)/)).toBeVisible({ timeout: 60_000 })
  await page.screenshot({ path: 'test-results/tickr4-health.png', fullPage: true })
})

test('removing a holding takes it out of the portfolio; everything survives a restart with its history', async () => {
  await nav('My Portfolio').click()
  await page.getByTestId('positions').getByRole('button', { name: 'Remove BYDDY' }).click()
  await expect(page.getByTestId('positions').getByRole('button', { name: 'BYDDY', exact: true })).toHaveCount(0, { timeout: 15_000 })
  const intel = (await call('tickr.intel')) as { holdings: { symbol: string }[] }
  expect(intel.holdings.map((x) => x.symbol)).toEqual(['IONQ'])
  await app.close()
  await launch()
  const hs = (await call('finance.holdings')) as H[]
  expect(hs.map((x) => `${x.symbol}:${x.exchange}:${x.quantityMicro}`)).toEqual(['IONQ:NYSE:5000000'])
  const ev = (await call('tickr4.holdingEvents')) as { action: string; symbol: string }[]
  expect(ev.map((e) => `${e.action}:${e.symbol}`)).toEqual(['remove:BYDDY', 'edit:IONQ', 'edit:BYDDY', 'add:BYDDY', 'add:IONQ'])
  expect(errors).toEqual([])
})
